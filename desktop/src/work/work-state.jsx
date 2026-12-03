import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { workAlerts, ringbackWanted } from '../../../shared/work-alerts.mjs';
import { ringback } from './ring.js';
import { startRecording, toBase64, recordingSupported } from './recorder.js';
import { memoOutcome, MEMO_STEPS } from '../../../shared/memo-store.mjs';

/*
 * 팀버전 (Work) in the window: the team state (teams, invites, who is online, open dives), the actions, and the dive
 * call itself (LiveKit, loaded only when a call starts).
 *   desktop app — the main process looks every 10 s (electron/work.cjs) and sends the state; it also shows the
 *                 system notifications, so this only listens and asks for a fresh look after a change.
 *   web         — the page looks every 8 s itself and shows browser notifications (while it is open).
 */
const WorkContext = createContext(null);
export const useWork = () => useContext(WorkContext);
const WEB_EVERY_MS = 8000;

function webNotify(a, onOpen) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(a.title, { body: a.body, tag: a.key, requireInteraction: !!a.important, icon: './icon.png' });
    n.onclick = () => { window.focus(); n.close(); onOpen(a.dive ? (a.important ? 'join:' : 'dive:') + a.dive : 'team'); };
  } catch { /* some browsers only notify from a service worker */ }
}

// The call: a LiveKit room with the microphone on; remote voices play through <audio> elements kept off screen.
async function connect({ url, token }, onChange) {
  const { Room, RoomEvent, Track } = await import('livekit-client');
  const room = new Room({ adaptiveStream: true, dynacast: true, audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const people = () => [room.localParticipant, ...room.remoteParticipants.values()].map((p) => ({
    id: p.identity, name: p.name || '팀원', me: p === room.localParticipant, speaking: p.isSpeaking, muted: !p.isMicrophoneEnabled,
  }));
  // What there is to see: every camera and shared screen that is on, the screens first (the call panel shows them).
  const videos = () => [room.localParticipant, ...room.remoteParticipants.values()].flatMap((p) => [...p.videoTrackPublications.values()]
    .filter((pub) => pub.track && !pub.isMuted)
    .map((pub) => ({ key: pub.trackSid || p.identity + ':' + pub.source, id: p.identity, name: p.name || '팀원', me: p === room.localParticipant, screen: pub.source === Track.Source.ScreenShare, track: pub.track })))
    .sort((a, b) => b.screen - a.screen);
  const update = () => onChange({ people: people(), videos: videos(), state: room.state, camera: room.localParticipant.isCameraEnabled, sharing: room.localParticipant.isScreenShareEnabled });
  room.on(RoomEvent.TrackSubscribed, (track) => {
    if (track.kind !== Track.Kind.Audio) { update(); return; } // video is shown by the call panel (VideoTile)
    const el = track.attach(); el.className = 'dive-audio'; document.body.appendChild(el); update();
  });
  room.on(RoomEvent.TrackUnsubscribed, (track) => { const els = track.detach(); if (track.kind === Track.Kind.Audio) els.forEach((el) => el.remove()); update(); });
  for (const e of [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.ActiveSpeakersChanged, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.TrackUnpublished, RoomEvent.ConnectionStateChanged]) room.on(e, update);
  room.on(RoomEvent.Disconnected, () => onChange({ people: [], state: 'disconnected', ended: true }));
  // The first connection is tried again before giving up (a call answered on a shaky network).
  for (let i = 0; ; i++) { try { await room.connect(url, token); break; } catch (e) { if (i >= 2) throw e; await new Promise((r) => setTimeout(r, 600 * (i + 1))); } }
  await room.localParticipant.setMicrophoneEnabled(true).catch(() => onChange({ micError: '마이크를 쓸 수 없어요. 권한을 확인해 주세요.' }));
  await room.startAudio().catch(() => {});
  update();
  // The sound of the call, for the recorder: the microphone and every remote voice (asked again as people join).
  const audioTracks = () => {
    const t = [], mic = room.localParticipant.getTrackPublication?.(Track.Source.Microphone)?.track?.mediaStreamTrack;
    if (mic) t.push(mic);
    for (const p of room.remoteParticipants.values()) for (const pub of (p.audioTrackPublications || p.trackPublications).values()) { const mt = pub.track?.mediaStreamTrack; if (mt && pub.kind !== Track.Kind.Video) t.push(mt); }
    return t;
  };
  return {
    mute: async (muted) => { await room.localParticipant.setMicrophoneEnabled(!muted); update(); },
    camera: async (on) => { try { await room.localParticipant.setCameraEnabled(on); } finally { update(); } },
    // Sharing a screen: the browser's own picker on the web; in the app the one picked beforehand (screenPick).
    screen: async (on) => { try { await room.localParticipant.setScreenShareEnabled(on, { audio: false }); } finally { update(); } },
    leave: () => room.disconnect(),
    audioTracks,
  };
}

export function WorkProvider({ children, onOpen, pet }) {
  const petRef = useRef(pet); petRef.current = pet;
  const [state, setState] = useState(null), [error, setError] = useState('');
  // call: { dive, people, state, muted, micError } while in a dive; null otherwise.
  const [call, setCall] = useState(null), live = useRef(null);
  // recording: { memo, since, pieces, sent, team } while the call is being recorded; memos: the team's memos (Team tab).
  const [recording, setRecording] = useState(null), rec = useRef(null), [memos, setMemos] = useState(null);
  const openRef = useRef(onOpen); openRef.current = onOpen;
  const desktop = !!window.api.workRefresh;
  // The pet tells how the note is coming along (전사 중 → 요약 중 → "'…'에 정리했어요!"; a click opens it) — App.jsx listens.
  const petWork = (job) => window.dispatchEvent(new CustomEvent('checker:pet-work', { detail: job }));
  const petSay = (say) => window.dispatchEvent(new CustomEvent('checker:pet-say', { detail: say }));
  const openOutcome = (out) => {
    const l = out.link; if (!l) return;
    if (l.kind === 'notion') window.api.openExternal(l.url);
    else if (l.kind === 'local') window.api.showInFolder?.(l.path);
    else { openRef.current?.('team'); setTimeout(() => window.dispatchEvent(new CustomEvent('checker:open-memo', { detail: { memo: l.memo } })), 80); }
  };
  const teamOf = (id) => state?.teams.find((t) => t.id === id) || null;
  // 로컬 저장소 on this computer: a done memo as a markdown file (nothing on the web — the memo stays in the Team tab).
  const saveLocal = async (teamId, memo) => {
    const team = teamOf(teamId); if (!team || !window.api.saveMemoFile) return null;
    return window.api.saveMemoFile({ team: team.name, memo, names: Object.fromEntries(team.members.map((m) => [m.id, m.name])) }).catch(() => null);
  };
  // Recording stopped by hand (■) stays off for that room, store or not.
  const stoppedByHand = useRef(null);
  // Tags tapped but not yet confirmed by the server, per team: shown at once and kept over any older answer that
  // comes in meanwhile (a regular look that started before the save) until the server says the same.
  const tags = useRef(new Map()), saving = useRef(new Map());
  const same = (a = [], b = []) => a.length === b.length && a.every((x, i) => x === b[i]);
  const overlay = (r) => (!r?.teams || !tags.current.size ? r : { ...r, teams: r.teams.map((t) => (tags.current.has(t.id) ? { ...t, links: tags.current.get(t.id), link: tags.current.get(t.id)[0] || null } : t)) });
  const take = (r) => {
    if (r?.ok && r.me) {
      for (const t of r.teams) if (tags.current.has(t.id) && !saving.current.has(t.id) && same(t.links, tags.current.get(t.id))) tags.current.delete(t.id);
      setState(overlay(r)); setError('');
    } else if (r?.error) setError(r.error);
    return r;
  };
  const refresh = () => (desktop ? window.api.workRefresh() : window.api.tools('work', { path: '/state' })).then(take, (e) => setError(e.message));
  useEffect(() => {
    if (desktop) { window.api.onWorkState((s) => take(s)); refresh(); return undefined; }
    const seen = new Set(); let first = true, who = null;
    const look = async () => {
      const r = take(await window.api.tools('work', { path: '/state', body: { pet: petRef.current || null } }).catch(() => null));
      if (!r?.ok || !r.me) return;
      if (r.me.id !== who) { who = r.me.id; seen.clear(); first = true; }
      for (const a of workAlerts(r, seen, { first })) webNotify(a, (v) => openRef.current?.(v));
      first = false;
    };
    look();
    const timer = setInterval(look, WEB_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  // A few tries before giving up (a call answered on a shaky network; a server that was just restarted).
  const retry = async (f, n = 3) => { for (let i = 0; ; i++) { try { return await f(); } catch (e) { if (i >= n - 1 || /찾을 수 없|사라진|팀원이 아니|끝난/.test(e?.message || '')) throw e; await new Promise((r) => setTimeout(r, 700 * (i + 1))); } } };
  const tools = async (path, body = {}) => { const r = await window.api.tools('work', { path, body }); if (!r?.ok) throw new Error(r?.error || '서버에 닿지 못했어요.'); return r; };
  const act = async (path, body = {}) => {
    const r = await window.api.tools('work', { path, body });
    if (!r?.ok) throw new Error(r?.error || '요청하지 못했어요.');
    refresh();
    return r;
  };
  // Into a call with the token the server gave (starting a dive or joining one).
  const enter = async (dive, r) => {
    live.current?.leave();
    setCall({ dive, people: [], state: 'connecting', muted: false });
    openRef.current?.('team'); // into the room: the Team tab shows the live call in place of the Dive button
    try {
      live.current = await connect(r.call, (patch) => setCall((c) => (c && c.dive === dive ? { ...c, ...patch } : c)));
    } catch (e) {
      setCall(null); live.current = null;
      await act('/dive/leave', { dive }).catch(() => {});
      throw new Error('통화에 연결하지 못했어요: ' + (e.message || e));
    }
  };
  const actions = {
    refresh,
    setName: (name) => act('/name', { name }),
    createTeam: (name) => act('/team', { name }),
    deleteTeam: (team) => act('/team/delete', { team }),
    // Tapping tags: the screen follows at once; quick taps are saved together (the last set) a moment later.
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
    invite: (team, emails) => act('/invite', { team, emails }),
    acceptInvite: (team) => act('/invite/accept', { team }),
    declineInvite: (team) => act('/invite/decline', { team }),
    removeMember: (team, email) => act('/member/remove', { team, email }),
    reply: (dive, answer) => act('/dive/reply', { dive, answer }),
    // A teammate's board (read only): their to-dos except private ones, their 체커 teams, their pet.
    memberBoard: async (team, member) => { const r = await window.api.tools('work', { path: '/member', body: { team, member } }); if (!r?.ok) throw new Error(r?.error || '불러오지 못했어요.'); return r; },
    startDive: async (team, targets, agenda) => { const r = await act('/dive', { team, targets, agenda }); await enter(r.dive.id, r); return r; },
    joinDive: async (dive) => { const r = await retry(() => act('/dive/join', { dive })); await enter(dive, r); },
    // 녹음 → 회의록: pieces of the call's sound go to the server as they come; stopping sums the memo up and puts it
    // where the team's 회의록 저장소 says. One recording per room: `auto` (started by the app itself) quietly gets
    // null when someone else already records; by hand it is an error.
    recordStart: async (team, dive, title, { auto = false } = {}) => {
      if (!live.current?.audioTracks || !recordingSupported()) { if (auto) return null; throw new Error('이 환경에서는 녹음할 수 없어요.'); }
      if (rec.current) return null;
      const r = await act('/memo/start', { team, dive, title, auto });
      if (!r.memo) return null;
      let chain = Promise.resolve(), pieces = 0, sent = 0;
      const h = startRecording({ tracks: () => live.current?.audioTracks?.() || [], onPiece: (blob, index) => {
        pieces++; setRecording((x) => x && { ...x, pieces });
        chain = chain.then(async () => {
          try { await act('/memo/chunk', { memo: r.memo.id, index, audio: await toBase64(blob), mime: blob.type || h.mime }); sent++; setRecording((x) => x && { ...x, sent }); }
          catch (e) { setError('녹음 조각을 보내지 못했어요: ' + e.message); if (/끝난 메모/.test(e.message)) h.stop(); } // finished by the server meanwhile
        });
      } });
      rec.current = { h, done: () => chain, memo: r.memo.id, team, dive };
      setRecording({ memo: r.memo.id, since: h.since, pieces: 0, sent: 0, team, dive });
      return r.memo;
    },
    recordStop: async ({ byHand = false } = {}) => {
      const x = rec.current; if (!x) return null;
      rec.current = null; if (byHand) stoppedByHand.current = x.dive;
      setRecording((s) => s && { ...s, stopping: true });
      petWork({ id: x.memo, ...MEMO_STEPS.transcribing });
      try {
        await x.h.stop(); await x.done();
        petWork({ id: x.memo, ...MEMO_STEPS.summarizing });
        const r = await retry(() => act('/memo/finish', { memo: x.memo }));
        if (r.memo) setMemos((m) => [r.memo, ...(m || []).filter((y) => y.id !== r.memo.id)]);
        else setMemos((m) => (m || []).filter((y) => y.id !== x.memo));
        const local = r.memo && r.stored?.kind === 'local' ? await saveLocal(x.team, r.memo) : null;
        const out = memoOutcome(r, { local, teamName: teamOf(x.team)?.name || '' });
        petSay({ id: x.memo, ...out, onOpen: out.link ? () => openOutcome(out) : null });
        return r.memo;
      } catch (e) { petSay({ id: x.memo, mood: 'error', text: '회의록을 정리하지 못했어요: ' + e.message }); throw e; }
      finally { setRecording(null); petWork(null); }
    },
    // 회의록 저장소: one for the whole team; anyone in it may change it (null clears).
    setMemoStore: (team, store) => act('/team/memo-store', { team, store }),
    saveMemoLocal: saveLocal,
    loadMemos: async (team) => { const r = await tools('/memos', { team }); setMemos(r.memos || []); return r.memos; },
    deleteMemo: async (memo) => { await act('/memo/delete', { memo }); setMemos((m) => (m || []).filter((x) => x.id !== memo)); },
    notionSearch: (q) => tools('/memo/notion/search', { q }).then((r) => r.results || []),
    memoToNotion: async (memo, page, type, connection) => { const r = await act('/memo/notion', { memo, page, type, connection }); setMemos((m) => (m || []).map((x) => (x.id === memo ? { ...x, notionUrl: r.url } : x))); return r; },
    deleteDive: (dive) => act('/dive/delete', { dive }),
    leaveDive: async (end = false) => {
      const dive = call?.dive; live.current?.leave(); live.current = null; setCall(null);
      if (dive) await act('/dive/leave', { dive, end }).catch(() => {});
    },
    mute: async () => { if (!live.current || !call) return; const muted = !call.muted; await live.current.mute(muted); setCall((c) => c && { ...c, muted }); },
    // 영상 · 화면 공유 (both off when the call starts). A refusal or a closed picker is told in the panel (mediaError).
    camera: async () => {
      if (!live.current || !call) return;
      setCall((c) => c && { ...c, mediaError: '' });
      try { await live.current.camera(!call.camera); }
      catch { setCall((c) => c && { ...c, mediaError: '카메라를 쓸 수 없어요. 권한과 연결을 확인해 주세요.' }); }
    },
    // source: in the desktop app, the id of the screen or window picked in the call panel's own picker.
    shareScreen: async (source) => {
      if (!live.current || !call) return;
      setCall((c) => c && { ...c, mediaError: '' });
      try {
        if (!call.sharing && window.api.screenPick) await window.api.screenPick(source || null);
        await live.current.screen(!call.sharing);
      } catch (e) {
        // Closing the browser's picker is not an error worth telling.
        if (!/NotAllowed|Permission denied|cancel/i.test((e?.name || '') + ' ' + (e?.message || '')) || window.api.screenPick) setCall((c) => c && { ...c, mediaError: '화면을 공유하지 못했어요. 화면 기록 권한을 확인해 주세요.' });
      }
    },
    screenSources: () => (window.api.screenSources ? window.api.screenSources() : Promise.resolve(null)),
  };
  // Left by the server (or the network): tidy up once.
  useEffect(() => { if (call?.ended) actions.leaveDive(); }, [call?.ended]);
  useEffect(() => { if (!call && rec.current) actions.recordStop().catch(() => {}); }, [call]);
  // 연결음 for the caller while nobody has come into the room yet (the rule is shared: work-alerts.mjs).
  const remote = (call?.people || []).filter((p) => !p.me).length;
  // 회의록 저장소가 정해진 팀: the room records itself — on the first computer in it, once someone else is there — and the
  // note is made when the recording ends. Someone else recording (state.dives[].recording) or ■ by hand: not here.
  const dive = state?.dives?.find((x) => x.id === call?.dive), autoStore = !!teamOf(dive?.team)?.memoStore;
  useEffect(() => {
    if (!call || call.state !== 'connected' || remote < 1 || rec.current || recording || !dive || !autoStore || !recordingSupported()) return undefined;
    if (stoppedByHand.current === dive.id || (dive.recording && dive.recording !== state?.me?.id)) return undefined;
    const t = setTimeout(() => actions.recordStart(dive.team, dive.id, dive.agenda, { auto: true }).catch(() => {}), 500 + Math.random() * 1000);
    return () => clearTimeout(t);
  }, [call?.dive, call?.state, remote, dive?.recording, autoStore, !!recording]);
  useEffect(() => {
    const d = state?.dives?.find((x) => x.id === call?.dive);
    if (!ringbackWanted(call, d, state?.me?.id)) return undefined;
    return ringback();
  }, [call?.dive, call?.state, remote, state?.dives, state?.me?.id]);
  return <WorkContext.Provider value={{ state, error, call, ...actions, recording, memos}}>{children}</WorkContext.Provider>;
}
