import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { tools } from './store.js';
import { incomingDive, ringbackWanted } from '../../shared/work-alerts.mjs';
import { available as voipAvailable, watchVoip, callState, answerCall, endCall, onCall, ringback, noteCall } from './voip.js';

/*
 * 팀버전 (Work) on the phone: the team state (looked at every 8 s while the app is open — that also shows the person
 * as online), the actions, and the dive call (LiveKit). While the app is closed the server's pushes bring dives in:
 * the picked people's is time-sensitive. Tapping one opens the Team screen on that dive.
 */
const WorkContext = createContext(null);
export const useWork = () => useContext(WorkContext);
const EVERY_MS = 8000;

// The call: LiveKit's room with the phone's audio session (speaker/earpiece, other audio ducked) and the mic on.
async function connect({ url, token }, onChange) {
  const { AudioSession } = require('@livekit/react-native');
  const { Room, RoomEvent, Track } = require('livekit-client');
  // Answered through CallKit, the system activates the audio session itself (didActivate → onAudioSession below);
  // activating it here then fails — which is no reason to drop the call. Without CallKit this is what turns audio on.
  try { await AudioSession.startAudioSession(); } catch (e) { noteCall('오디오 세션을 직접 켜지 못함 (CallKit이 켠 것을 씀): ' + (e?.message || e)); }
  const room = new Room({ adaptiveStream: true, dynacast: true });
  const people = () => [room.localParticipant, ...room.remoteParticipants.values()].map((p) => ({
    id: p.identity, name: p.name || '팀원', me: p === room.localParticipant, speaking: p.isSpeaking, muted: !p.isMicrophoneEnabled,
  }));
  // What there is to see: every camera and shared screen that is on, the screens first. ref is what LiveKit's
  // <VideoTrack> takes (screens/Team.js shows them).
  const videos = () => [room.localParticipant, ...room.remoteParticipants.values()].flatMap((p) => [...p.videoTrackPublications.values()]
    .filter((pub) => pub.track && !pub.isMuted)
    .map((pub) => ({ key: pub.trackSid || p.identity + ':' + pub.source, id: p.identity, name: p.name || '팀원', me: p === room.localParticipant, screen: pub.source === Track.Source.ScreenShare, ref: { participant: p, publication: pub, source: pub.source } })))
    .sort((a, b) => b.screen - a.screen);
  const update = () => onChange({ people: people(), videos: videos(), state: room.state, camera: room.localParticipant.isCameraEnabled });
  for (const e of [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.ActiveSpeakersChanged, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackUnpublished, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.ConnectionStateChanged]) room.on(e, update);
  room.on(RoomEvent.Disconnected, (reason) => { noteCall('통화 끊김: ' + (reason ?? '?')); AudioSession.stopAudioSession().catch(() => {}); onChange({ people: [], state: 'disconnected', ended: true }); });
  // The first connection is tried again before giving up.
  try { for (let i = 0; ; i++) { try { await room.connect(url, token); break; } catch (e) { if (i >= 2) throw e; noteCall('통화 서버 다시 연결 ' + (i + 1)); await new Promise((r) => setTimeout(r, 600 * (i + 1))); } } }
  catch (e) { noteCall('통화 서버 연결 실패: ' + (e?.message || e)); AudioSession.stopAudioSession().catch(() => {}); throw e; }
  await room.localParticipant.setMicrophoneEnabled(true).catch(() => onChange({ micError: '마이크를 쓸 수 없어요. 설정에서 마이크 권한을 켜 주세요.' }));
  update();
  return {
    mute: async (muted) => { await room.localParticipant.setMicrophoneEnabled(!muted); update(); },
    camera: async (on) => { try { await room.localParticipant.setCameraEnabled(on); } finally { update(); } },
    leave: () => { room.disconnect(); AudioSession.stopAudioSession().catch(() => {}); },
  };
}

export function WorkProvider({ onOpen, children }) {
  const [state, setState] = useState(null), [error, setError] = useState(''), [call, setCall] = useState(null), live = useRef(null), [memos, setMemos] = useState(null);
  const openRef = useRef(onOpen); openRef.current = onOpen;
  const actionsRef = useRef(null);
  const callRef = useRef(null);
  // Tags tapped but not yet confirmed: shown at once, kept over older answers until the server says the same.
  const tags = useRef(new Map()), saving = useRef(new Map());
  const same = (a = [], b = []) => a.length === b.length && a.every((x, i) => x === b[i]);
  const overlay = (r) => (!r?.teams || !tags.current.size ? r : { ...r, teams: r.teams.map((t) => (tags.current.has(t.id) ? { ...t, links: tags.current.get(t.id), link: tags.current.get(t.id)[0] || null } : t)) });
  // The call screen (CallKit) rings for a dive: hang it up when the dive is no longer waiting for this person —
  // answered on another device (elsewhere) or over.
  const hangUpIfGone = (r) => {
    if (!voipAvailable) return;
    const cs = callState();
    if (!cs.uuid || cs.test || cs.answered || incomingDive(r)?.id === cs.dive) return;
    const d = (r.dives || []).find((x) => x.id === cs.dive);
    endCall(cs.uuid, d && d.replies?.some((x) => x.id === r.me?.id) ? 'elsewhere' : 'remote');
  };
  const refresh = async () => {
    if (!tools) return null;
    try {
      const r = await tools.work('/state');
      hangUpIfGone(r);
      for (const t of r.teams || []) if (tags.current.has(t.id) && !saving.current.has(t.id) && same(t.links, tags.current.get(t.id))) tags.current.delete(t.id);
      setState(overlay({ ok: true, ...r })); setError(''); return r;
    } catch (e) { setError(e.message); return null; }
  };
  useEffect(() => {
    if (!tools) return undefined;
    let timer = null;
    const run = () => { clearInterval(timer); refresh(); timer = setInterval(refresh, EVERY_MS); };
    run();
    // In a call the looks go on in the background too (the call keeps the app alive): the server counts a quiet
    // app as having left the room.
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') run(); else if (!callRef.current) clearInterval(timer); });
    return () => { clearInterval(timer); sub.remove(); };
  }, []);
  // A tapped dive / invite push opens the Team screen (on that dive).
  useEffect(() => {
    if (Platform.OS === 'web') return undefined;
    const take = (r) => {
      const data = r?.notification?.request?.content?.data;
      if (data?.kind === 'dive' || data?.kind === 'dive-reply') {
        openRef.current?.('dive:' + data.dive);
        // A dive that picked you is a call: tapping its push answers it — if it is still calling (an old push seen
        // again at the next start does nothing once you have answered or it is over).
        refresh().then((r) => { if (data.picked && r && incomingDive(r)?.id === data.dive) return actionsRef.current.joinDive(data.dive); }).catch((e) => setError(e.message));
      }
      else if (data?.kind === 'work-invite') { openRef.current?.('team'); refresh(); }
    };
    Notifications.getLastNotificationResponseAsync().then(take).catch(() => {});
    const sub = Notifications.addNotificationResponseReceivedListener(take);
    return () => sub.remove();
  }, []);

  // 다이브를 전화처럼 (iPhone, CallKit — src/voip.js): answer → join; decline → "지금 연락 불가"; mute from the call
  // screen; a test call just hangs up. The regular look (hangUpIfGone) ends the screen when the dive moved on.
  useEffect(() => {
    if (!voipAvailable) return undefined;
    const stop = watchVoip();
    const subs = [
      onCall('onIncomingCall', () => refresh()),
      onCall('onAnswerCall', ({ uuid, dive, test }) => {
        if (test) { setTimeout(() => endCall(uuid, 'remote'), 1500); return; }
        openRef.current?.('dive:' + dive);
        actionsRef.current.join(dive).catch((e) => { setError(e.message); endCall(uuid, 'remote'); });
      }),
      onCall('onEndCall', ({ dive, test, reason }) => {
        if (test) return;
        if (reason === 'declined') actionsRef.current.reply(dive, 'busy').catch(() => {});
        else if (reason === 'hangup') actionsRef.current.leaveDive(false);
      }),
      onCall('onMute', ({ muted }) => actionsRef.current.setMuted(muted)),
      // CallKit activates (and later deactivates) the audio session: WebRTC is told, so its audio unit starts on it.
      onCall('onAudioSession', ({ active }) => {
        try { const { RTCAudioSession } = require('@livekit/react-native-webrtc'); if (active) RTCAudioSession.audioSessionDidActivate(); else RTCAudioSession.audioSessionDidDeactivate(); noteCall(active ? '오디오 세션 켜짐 (CallKit)' : '오디오 세션 꺼짐 (CallKit)'); }
        catch (e) { noteCall('오디오 세션 연동 실패: ' + (e?.message || e)); }
      }),
    ];
    return () => { stop(); subs.forEach((s) => s.remove()); };
  }, []);

  // A few tries before giving up (a call answered on a shaky network; a server that was just restarted).
  const retry = async (f, n = 3) => { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= n - 1 || /찾을 수 없|사라진|팀원이 아니|끝난/.test(e?.message || '')) throw e; noteCall(`다시 시도 ${i + 1}: ${e?.message || e}`); await new Promise((r) => setTimeout(r, 700 * (i + 1))); } } };
  const act = async (path, body = {}) => { const r = await tools.work(path, body); refresh(); return r; };
  const enter = async (dive, r) => {
    live.current?.leave();
    setCall({ dive, people: [], state: 'connecting', muted: false });
    openRef.current?.('dive:' + dive); // into the room: the Team tab shows the live call in place of the Dive button
    try { live.current = await connect(r.call, (patch) => setCall((c) => (c && c.dive === dive ? { ...c, ...patch } : c))); }
    catch (e) { noteCall('방에 들어가지 못함: ' + (e?.message || e)); setCall(null); live.current = null; await act('/dive/leave', { dive }).catch(() => {}); throw new Error('통화에 연결하지 못했어요: ' + (e.message || e)); }
  };
  const actions = {
    refresh,
    setName: (name) => act('/name', { name }),
    createTeam: (name) => act('/team', { name }),
    deleteTeam: (team) => act('/team/delete', { team }),
    setLink: (team, checkerTeams) => {
      tags.current.set(team, checkerTeams);
      setState((s) => overlay(s));
      clearTimeout(saving.current.get(team));
      saving.current.set(team, setTimeout(async () => {
        try { await act('/link', { team, checkerTeams: tags.current.get(team) }); }
        catch (e) { tags.current.delete(team); setError(e.message); refresh(); }
        finally { saving.current.delete(team); }
      }, 350));
    },
    renameTeam: (team, name) => act('/team/rename', { team, name }),
    memberBoard: (team, member) => tools.work('/member', { team, member }),
    invite: (team, emails) => act('/invite', { team, emails }),
    acceptInvite: (team) => act('/invite/accept', { team }),
    declineInvite: (team) => act('/invite/decline', { team }),
    removeMember: (team, email) => act('/member/remove', { team, email }),
    reply: (dive, answer) => act('/dive/reply', { dive, answer }),
    startDive: async (team, targets, agenda) => { const r = await act('/dive', { team, targets, agenda }); await enter(r.dive.id, r); return r; },
    join: async (dive) => { const r = await retry(() => act('/dive/join', { dive })); await enter(dive, r); },
    // 메모 (recorded on a computer; read and sent to Notion here).
    loadMemos: async (team) => { const r = await tools.work('/memos', { team }); setMemos(r.memos || []); return r.memos; },
    deleteMemo: async (memo) => { await act('/memo/delete', { memo }); setMemos((m) => (m || []).filter((x) => x.id !== memo)); },
    notionSearch: (q) => tools.work('/memo/notion/search', { q }).then((r) => r.results || []),
    memoToNotion: async (memo, page, type, connection) => { const r = await act('/memo/notion', { memo, page, type, connection }); setMemos((m) => (m || []).map((x) => (x.id === memo ? { ...x, notionUrl: r.url } : x))); return r; },
    // 회의록 저장소: one for the whole team; anyone in it may change it (null clears). Recording itself happens on PCs.
    setMemoStore: (team, store) => act('/team/memo-store', { team, store }),
    deleteDive: (dive) => act('/dive/delete', { dive }),
    // Joining while the call screen still rings for this dive: answer it there (the answer comes back as onAnswerCall
    // and joins), so the system knows the call is on.
    joinDive: async (dive) => { const cs = voipAvailable ? callState() : null; if (cs?.uuid && cs.dive === dive && !cs.answered) { await answerCall(cs.uuid); return; } await actions.join(dive); },
    leaveDive: async (end = false) => {
      const dive = call?.dive; live.current?.leave(); live.current = null; setCall(null);
      if (voipAvailable) { const cs = callState(); if (cs.uuid && cs.dive === dive) endCall(cs.uuid, 'local'); }
      if (dive) await act('/dive/leave', { dive, end }).catch(() => {});
    },
    mute: async () => { if (!live.current || !call) return; const muted = !call.muted; await live.current.mute(muted); setCall((c) => c && { ...c, muted }); },
    setMuted: async (muted) => { if (!live.current || !call) return; await live.current.mute(muted); setCall((c) => c && { ...c, muted }); },
    // 영상 (off when the call starts). Teammates' cameras and shared screens are shown either way; sharing this
    // phone's own screen is for the PC and the web.
    camera: async () => {
      if (!live.current || !call) return;
      setCall((c) => c && { ...c, mediaError: '' });
      try { await live.current.camera(!call.camera); }
      catch (e) { noteCall('카메라를 켜지 못함: ' + (e?.message || e)); setCall((c) => c && { ...c, mediaError: '카메라를 쓸 수 없어요. 설정에서 카메라 권한을 켜 주세요.' }); }
    },
  };
  actionsRef.current = actions;
  callRef.current = call;
  useEffect(() => { if (call?.ended) actions.leaveDive(); }, [call?.ended]);
  // 연결음 for the caller while nobody has come into the room yet (the rule is shared: work-alerts.mjs).
  const remote = (call?.people || []).filter((p) => !p.me).length;
  useEffect(() => {
    if (!voipAvailable) return undefined;
    const d = state?.dives?.find((x) => x.id === call?.dive);
    if (!ringbackWanted(call, d, state?.me?.id)) { ringback(false); return undefined; }
    ringback(true);
    return () => ringback(false);
  }, [call?.dive, call?.state, remote, state?.dives, state?.me?.id]);
  return <WorkContext.Provider value={{ state, error, call, memos, available: !!tools, ...actions }}>{children}</WorkContext.Provider>;
}
