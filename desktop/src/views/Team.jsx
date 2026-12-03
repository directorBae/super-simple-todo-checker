import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useWork } from '../work/work-state.jsx';
import { incomingDive } from '../../../shared/work-alerts.mjs';
import { ring } from '../work/ring.js';
import { missedDives } from '../../../shared/work-alerts.mjs';
import { recordingSupported } from '../work/recorder.js';
import { boardDays, daysBetween } from '../../../shared/multi-day.js';
import { PetSprite, DEFAULT_PET } from '../focus/Pet.jsx';
import { storeLabel, STORE_OPTIONS } from '../../../shared/memo-store.mjs';

/*
 * 팀버전 (Work) — the Team tab: teams and invites, who is online, and the dive button in the middle. A dive is a group
 * call one member opens for the teammates they pick, with an agenda of up to 50 characters; the picked people get an
 * important alert, everyone else in the team an ordinary one, and anyone can join or answer "카톡 가능" / "지금 연락 불가".
 */
const AGENDA_MAX = 50;
const ANSWER = { join: '참여', left: '나감', kakao: '카톡 가능', busy: '지금 연락 불가' };
function sinceLabel(ms) { const s = Math.max(0, Math.floor((Date.now() - ms) / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; }
// A room's second line: who is in it, or how long until an empty one goes away (6 hours after the last one left).
const ROOM_IDLE_MS = 6 * 3600_000;
function roomNote(d, nameOf) {
  const inside = d.replies.filter((r) => r.answer === 'join').map((r) => nameOf(r.id));
  if (inside.length) return `안에 ${inside.length}명: ${inside.join(', ')}`;
  if (!d.emptySince) return '비어 있음';
  const left = Math.max(0, d.emptySince ? Date.parse(d.emptySince) + ROOM_IDLE_MS - Date.now() : 0), h = Math.floor(left / 3600_000), m = Math.ceil((left % 3600_000) / 60_000);
  return `비어 있음 · ${h ? h + '시간 ' : ''}${m}분 후 삭제`;
}
const HUES = [222, 262, 192, 152, 32, 340, 12, 282];
const hueOf = (id = '') => HUES[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % HUES.length];
const ago = (iso) => { const m = Math.floor((Date.now() - Date.parse(iso)) / 60000); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : `${Math.floor(m / 60)}시간 전`; };

// "Diving in": a portal of rings with an arrow going into it.
export function DiveIcon({ size = 72 }) {
  return <svg className="dive-icon" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
    <defs><radialGradient id="dive-core" cx="50%" cy="55%" r="55%"><stop offset="0" stopColor="#a5f3fc" stopOpacity=".95" /><stop offset=".6" stopColor="#818cf8" stopOpacity=".55" /><stop offset="1" stopColor="#6366f1" stopOpacity=".1" /></radialGradient></defs>
    <circle className="dive-ring r3" cx="32" cy="36" r="27" fill="none" stroke="currentColor" strokeWidth="1.5" />
    <circle className="dive-ring r2" cx="32" cy="36" r="19" fill="none" stroke="currentColor" strokeWidth="1.8" />
    <circle cx="32" cy="36" r="11" fill="url(#dive-core)" stroke="currentColor" strokeWidth="2" />
    <path className="dive-arrow" d="M32 4v22m-7-7 7 7 7-7" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

export function Avatar({ person, size = 34 }) {
  const name = person?.name || '?';
  return <span className={'work-avatar' + (person?.online ? ' online' : '') + (person?.inDive ? ' in-dive' : '')} style={{ '--hue': hueOf(person?.id || person?.email || name), width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">{Array.from(name)[0]}</span>;
}

const statusOf = (m) => (m.status === 'invited' ? '초대 중' : m.inDive ? '다이브 중' : m.online ? '온라인' : '오프라인');

function CreateTeam({ onDone }) {
  const w = useWork(), [name, setName] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const make = async (e) => { e.preventDefault(); setBusy(true); setError(''); try { const r = await w.createTeam(name); onDone?.(r.team.id); setName(''); } catch (x) { setError(x.message); } finally { setBusy(false); } };
  return <form className="work-card team-create" onSubmit={make}>
    <h3>팀 만들기</h3>
    <p className="desc">팀을 만들고 팀원을 이메일로 초대하세요. 초대받은 사람은 같은 이메일로 로그인해 수락하면 함께해요.</p>
    <div className="work-row"><input value={name} maxLength={40} placeholder="팀 이름" aria-label="팀 이름" onChange={(e) => setName(e.target.value)} /><button className="primary" disabled={busy || !name.trim()}>만들기</button></div>
    {error && <p className="work-error" role="alert">{error}</p>}
  </form>;
}

function Invites() {
  const w = useWork(), invites = w.state?.invites || [], [error, setError] = useState('');
  if (!invites.length) return null;
  const go = (f) => f().catch((e) => setError(e.message));
  return <section className="work-card work-invites" aria-label="팀 초대">
    {invites.map((i) => <div key={i.team} className="work-invite"><span><b>{i.name}</b>{i.from && <small> · {i.from}님의 초대</small>}</span>
      <button className="primary" onClick={() => go(() => w.acceptInvite(i.team))}>수락</button><button className="ghost" onClick={() => go(() => w.declineInvite(i.team))}>거절</button></div>)}
    {error && <p className="work-error" role="alert">{error}</p>}
  </section>;
}

/*
 * A teammate's window: their to-do board (read only — the days ahead, grouped by their own 체커 teams, multi-day ones
 * as n일차) in a glass window with their name on the title bar, as if looking at their screen. On a computer their
 * pet wanders around inside it. Their private (👁) to-dos never come here. Refreshed every 15 s while open.
 */
const WIN_DAYS = 14, DOW_SHORT = ['일', '월', '화', '수', '목', '금', '토'];
function WindowPet({ pet }) {
  const box = useRef(null), [s, setS] = useState({ x: 40, y: 40, dir: 1, walking: false, frame: 0, ms: 0 });
  useEffect(() => {
    let alive = true, walkTimer = null;
    const wander = () => {
      if (!alive || !box.current) return;
      const W = box.current.clientWidth - 60, H = box.current.clientHeight - 64;
      setS((p) => { const x = 10 + Math.random() * Math.max(10, W), y = 10 + Math.random() * Math.max(10, H), d = Math.hypot(x - p.x, y - p.y); return { ...p, x, y, dir: x >= p.x ? 1 : -1, walking: true, ms: Math.max(600, d * 14) }; });
      setTimeout(() => alive && setS((p) => ({ ...p, walking: false })), 1400);
      setTimeout(wander, 3200 + Math.random() * 3000);
    };
    const t = setTimeout(wander, 800);
    walkTimer = setInterval(() => setS((p) => (p.walking ? { ...p, frame: p.frame + 1 } : p)), 140);
    return () => { alive = false; clearTimeout(t); clearInterval(walkTimer); };
  }, []);
  return <div className="window-pet-room" ref={box} aria-hidden="true">
    <div className="window-pet" style={{ transform: `translate(${s.x}px, ${s.y}px)`, transitionDuration: s.ms + 'ms' }}>
      <PetSprite pet={{ ...DEFAULT_PET, ...Object.fromEntries(Object.entries(pet || {}).filter(([, v]) => v != null)) }} pose={s.walking ? 'walk' : 'idle'} frame={s.frame} direction={s.dir} />
    </div>
  </div>;
}
function MemberWindow({ team, member, onClose }) {
  const w = useWork(), [board, setBoard] = useState(null), [error, setError] = useState(''), [pastOpen, setPastOpen] = useState(true);
  const phone = typeof matchMedia === 'function' && matchMedia('(max-width: 700px)').matches;
  useEffect(() => {
    let alive = true;
    const load = () => w.memberBoard(team.id, member.id).then((b) => alive && (setBoard(b), setError('')), (e) => alive && setError(e.message));
    load(); const t = setInterval(load, 15000);
    const key = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key);
    return () => { alive = false; clearInterval(t); window.removeEventListener('keydown', key); };
  }, [member.id]);
  // The days before today that had to-dos come first (the server sends a week back), under a 지난 할 일 line that folds.
  const { past, ahead } = board ? boardDays(board, WIN_DAYS) : { past: [], ahead: [] }, pastCount = past.reduce((n, x) => n + x.list.length, 0);
  const teamOf = (t) => board.teams.find((x) => x.id === t.teamId) || null;
  const dayView = ({ day, list }) => {
    const [, m, d] = day.split('-').map(Number), dow = new Date(day + 'T12:00:00').getDay();
    const groups = [null, ...board.teams].map((tm) => ({ tm, items: list.filter((t) => (teamOf(t)?.id || null) === (tm?.id || null)) })).filter((g) => g.items.length);
    return <section key={day} className={'member-day' + (day === board.today ? ' today' : day < board.today ? ' past' : '')}>
      <h4>{m}월 {d}일 <span className={dow === 0 ? 'sun' : dow === 6 ? 'sat' : ''}>{DOW_SHORT[dow]}</span>{day === board.today && <em>오늘</em>}</h4>
      {!list.length && <p className="desc">할 일이 없어요</p>}
      {groups.map((g) => <div key={g.tm?.id || 'none'} className="member-group">
        {g.tm && <div className="member-team"><i style={{ background: g.tm.color }} />{g.tm.name}</div>}
        {g.items.map((t) => <div key={t.id + day} className={'member-todo' + (t.status === 'done' ? ' done' : '')}>
          <span className="member-check" aria-label={t.status === 'done' ? '완료' : '할 일'}>{t.status === 'done' ? '✓' : ''}</span>
          <span className="member-title">{t.title}{t.span && <small> ({t.span.n}일차)</small>}</span>
          {(t.startTime || t.span?.allDay) && <time>{t.span?.allDay ? '종일' : t.startTime}{t.endTime ? '~' + t.endTime : ''}</time>}
        </div>)}
      </div>)}
    </section>;
  };
  return createPortal(<div className="popup-overlay member-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="member-window" role="dialog" aria-modal="true" aria-label={member.name + '의 할 일'}>
      <header className="member-window-bar">
        <span className="member-window-dots" aria-hidden="true"><i /><i /><i /></span>
        <Avatar person={member} size={22} />
        <b>{member.name}의 Work</b>
        <small>{member.online ? '온라인' : '오프라인'}{board?.hidden ? ` · 숨긴 할 일 ${board.hidden}개` : ''}</small>
        <button className="icon-btn" aria-label="닫기" onClick={onClose}>✕</button>
      </header>
      <div className="member-window-body">
        {!board ? <p className="desc">{error || '불러오는 중…'}</p> : <>
          {past.length > 0 && <button type="button" className={'member-past-toggle' + (pastOpen ? ' open' : '')} aria-expanded={pastOpen} onClick={() => setPastOpen((v) => !v)}>
            지난 할 일 <small>{pastCount}개 · 지난 {daysBetween(board.from, board.today)}일</small><span aria-hidden="true">{pastOpen ? '접기 ▴' : '펼치기 ▾'}</span>
          </button>}
          {pastOpen && past.map(dayView)}
          {ahead.map(dayView)}
        </>}
      </div>
      {board && !phone && <WindowPet pet={board.pet} />}
    </section>
  </div>, document.body);
}

// 부재중: dives that called me and I did not answer in time. "확인" puts one away; "들어가기" joins while the room is open.
function Missed({ team, db }) {
  const w = useWork(), seen = db?.settings?.missedSeen || [], [error, setError] = useState('');
  const list = missedDives(w.state, seen).filter((m) => m.team === team.id);
  if (!list.length) return null;
  const nameOf = (id) => team.members.find((m) => m.id === id)?.name || '팀원';
  const dismiss = (ids) => window.api.updateSettings({ missedSeen: [...new Set([...seen, ...ids])].slice(-200) });
  return <section className="work-card work-missed" aria-label="부재중 다이브">
    <h3>📵 부재중 다이브 <small>{list.length}</small><button className="ghost" onClick={() => dismiss(list.map((m) => m.id))}>모두 확인</button></h3>
    <ul>{list.map((m) => <li key={m.id}>
      <div><b>{nameOf(m.by)}</b> · {ago(m.createdAt)}<br /><span>{m.agenda}</span>{!m.open && <small> · 방은 닫혔어요</small>}</div>
      <div className="work-row">
        {m.open && <button className="primary" onClick={() => w.joinDive(m.id).then(() => dismiss([m.id]), (e) => setError(e.message))}>들어가기</button>}
        <button className="ghost" onClick={() => dismiss([m.id])}>확인</button>
      </div>
    </li>)}</ul>
    {error && <p className="work-error" role="alert">{error}</p>}
  </section>;
}

// 메모: what was recorded in the team's calls — written down and summed up by the server — and sending one to Notion.
// With onPick(result) it picks a place for something else (the team's 회의록 저장소) instead of sending a memo.
function NotionPicker({ memo, title: heading = '노션에 보내기', desc, onPick, onClose }) {
  const w = useWork(), [q, setQ] = useState(''), [results, setResults] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const search = async (e) => { e?.preventDefault(); setBusy(true); setError(''); try { setResults(await w.notionSearch(q)); } catch (x) { setError(x.message); } finally { setBusy(false); } };
  useEffect(() => { search(); }, []);
  const send = async (r) => { setBusy(true); setError(''); try { if (onPick) { await onPick(r); onClose(true); } else { const made = await w.memoToNotion(memo.id, r.id, r.type, r.connection); onClose(made.url); } } catch (x) { setError(x.message); setBusy(false); } };
  return <div className="popup-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <form className="popup-panel notion-picker" role="dialog" aria-modal="true" aria-label={heading} onSubmit={search}>
      <div className="popup-head"><h2>{heading}</h2><button type="button" className="icon-btn" aria-label="닫기" onClick={() => onClose()}>✕</button></div>
      <div className="popup-body">
        <p className="desc">{desc || `메모 "${memo?.title || memo?.summary?.title}"를 어디에 넣을까요? 페이지 아래에 새 페이지로, DB면 새 행으로 들어가요.`}</p>
        <div className="work-row"><input value={q} placeholder="페이지·DB 이름으로 찾기" aria-label="노션에서 찾기" onChange={(e) => setQ(e.target.value)} autoFocus /><button className="ghost" disabled={busy}>찾기</button></div>
        {results && <ul className="notion-results">{results.map((r) => <li key={r.connection + r.id}><button type="button" disabled={busy} onClick={() => send(r)}>{r.icon ? r.icon + ' ' : ''}{r.title}<small>{r.type === 'database' ? 'DB' : '페이지'}{r.workspace ? ' · ' + r.workspace : ''}</small></button></li>)}
          {!results.length && <li className="desc">찾은 게 없어요. 노션에서 연결 권한을 준 페이지만 보여요.</li>}</ul>}
        {error && <p className="work-error" role="alert">{error}</p>}
      </div>
    </form>
  </div>;
}
// 회의록 저장소 — where this team's dive notes go. One choice for the whole team (so one dive makes one note, in one
// place); anyone in the team may change it. Picking Notion goes through the Notion picker (this person's connection).
export function MemoStorePicker({ team, onClose }) {
  const w = useWork(), store = team.memoStore, [notion, setNotion] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const choose = async (value) => { setBusy(true); setError(''); try { await w.setMemoStore(team.id, value); onClose(); } catch (x) { setError(x.message); setBusy(false); } };
  if (notion) return <NotionPicker title="노션 DB 고르기" desc={`'${team.name}'의 다이브 회의록이 들어갈 노션 데이터베이스(또는 페이지)를 골라 주세요. 다이브가 끝나면 새 행으로 들어가요.`} onPick={(r) => w.setMemoStore(team.id, { kind: 'notion', page: r.id, type: r.type, connection: r.connection })} onClose={(done) => (done === true ? onClose() : setNotion(false))} />;
  const current = store?.kind || null;
  return <div className="popup-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="popup-panel memo-store-picker" role="dialog" aria-modal="true" aria-label="회의록 저장소">
      <div className="popup-head"><h2>dive 회의록이 기록될 데이터베이스를 선택하세요</h2><button className="icon-btn" aria-label="닫기" onClick={onClose}>✕</button></div>
      <div className="popup-body">
        <p className="desc"><b>{team.name}</b> 팀 전체에 하나로 정해져요 (팀원 누구나 바꿀 수 있어요). 저장소가 정해진 팀의 다이브는 PC·웹에서 자동으로 녹음되고, 끝나면 받아쓰기 → 요약 → 여기에 저장돼요. 지금: <b>{storeLabel(store)}</b>{store?.byName ? ` (${store.byName}님이 정함)` : ''}</p>
        <div className="memo-store-options" role="radiogroup" aria-label="저장소">
          {STORE_OPTIONS.map((o) => <button key={String(o.kind)} type="button" role="radio" aria-checked={current === o.kind} className={'memo-store-option' + (current === o.kind ? ' on' : '')} disabled={busy}
            onClick={() => (o.kind === 'notion' ? setNotion(true) : choose(o.kind ? { kind: o.kind } : null))}>
            <b>{o.kind === 'local' ? '📁 ' : o.kind === 'notion' ? '📝 ' : '— '}{o.label}{o.kind === 'notion' && current === 'notion' ? ` · ${store.title}` : ''}</b><small>{o.desc}</small>
          </button>)}
        </div>
        {error && <p className="work-error" role="alert">{error}</p>}
      </div>
    </section>
  </div>;
}
// The store as a line: in the dive hub, and (compact) in Settings → 도구 연결 for every team.
export function MemoStoreLine({ team, compact = false }) {
  const store = team.memoStore, [picking, setPicking] = useState(false);
  const picker = picking && <MemoStorePicker team={team} onClose={() => setPicking(false)} />;
  if (compact && !store) return <div className="memo-store compact"><button type="button" className="ghost memo-store-change" onClick={() => setPicking(true)}>dive 회의록이 기록될 데이터베이스를 선택하세요</button>{picker}</div>;
  return <div className={'memo-store' + (compact ? ' compact' : '')} role="group" aria-label="회의록 저장소">
    <span className="memo-store-label">📝 회의록</span>
    <span className="memo-store-value">
      {store ? <>{store.kind === 'notion' && store.url ? <button type="button" className="link-btn" title="노션에서 열기" onClick={() => window.api.openExternal(store.url)}>{storeLabel(store)}</button> : <b>{storeLabel(store)}</b>}
        <small>{store.byName ? `${store.byName}님이 정함 · ` : ''}다이브가 끝나면 받아쓰고 요약해 여기에 저장해요</small></>
        : <small>저장소를 정하면 다이브가 자동으로 녹음·요약돼요 (PC·웹에서)</small>}
    </span>
    <button type="button" className="ghost memo-store-change" onClick={() => setPicking(true)}>{store ? '바꾸기' : '정하기'}</button>
    {picker}
  </div>;
}
export function MemoStoreSettings() {
  const w = useWork(), teams = w?.state?.teams || [];
  return <div className="memo-store-settings">
    {!teams.length && <p className="desc">{w?.state ? 'Team 탭에서 팀을 만들면 여기서 회의록 저장소를 정할 수 있어요.' : (w?.error || '팀을 불러오는 중…')}</p>}
    {teams.map((t) => <div key={t.id} className="memo-store-team"><b>{t.name}</b><MemoStoreLine team={t} compact /></div>)}
  </div>;
}

function Memos({ team }) {
  const w = useWork(), me = w.state.me, [open, setOpen] = useState(null), [picker, setPicker] = useState(null), [error, setError] = useState('');
  useEffect(() => { w.loadMemos(team.id).catch((e) => setError(e.message)); }, [team.id]);
  // The pet's bubble ("'…'에 정리했어요!") opens the memo here.
  useEffect(() => { const h = (e) => setOpen(e.detail?.memo || null); window.addEventListener('checker:open-memo', h); return () => window.removeEventListener('checker:open-memo', h); }, []);
  const list = (w.memos || []).filter((m) => m.team === team.id);
  const nameOf = (id) => team.members.find((m) => m.id === id)?.name || '팀원';
  // 로컬 저장소 on this computer: every done memo of the team as a file (the same memo → the same file, so this is cheap).
  const local = team.memoStore?.kind === 'local' && !!window.api.saveMemoFile;
  useEffect(() => { if (local) for (const m of list) if (m.state === 'done') w.saveMemoLocal(team.id, m); }, [local, list.map((m) => m.id + m.state).join()]);
  const openFolder = async (m) => { const r = await w.saveMemoLocal(team.id, m); if (r?.ok) window.api.showInFolder(r.path); else setError(r?.error || '폴더를 열지 못했어요.'); };
  const where = (m) => (m.state === 'summarizing' ? ' · 요약 중' : m.state !== 'done' ? ' · 녹음 중' : m.notionUrl ? ` · ${m.stored?.kind === 'notion' ? storeLabel(m.stored) : '노션'}에 있음` : m.stored?.kind === 'local' ? ' · 로컬 저장소' : '');
  if (!list.length && !w.recording) return null;
  return <section className="work-card work-memos" aria-label="메모">
    <h3>📝 메모 <small>{list.length}</small></h3>
    {w.recording && <p className="desc">⏺ 녹음 중 · 조각 {w.recording.sent}/{w.recording.pieces} 받아쓰는 중{w.recording.stopping ? ' · 정리하는 중…' : ''}</p>}
    {list.map((m) => <article key={m.id} className={'work-memo' + (open === m.id ? ' open' : '')}>
      <button type="button" className="work-memo-head" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
        <b>{m.title || m.summary?.title || '메모'}</b><small>{nameOf(m.by)} · {ago(m.createdAt)}{where(m)}</small>
      </button>
      {open === m.id && <div className="work-memo-body">
        {m.summary?.summary && <p>{m.summary.summary}</p>}
        {m.summary?.decisions?.length > 0 && <><h4>정해진 것</h4><ul>{m.summary.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul></>}
        {m.summary?.todos?.length > 0 && <><h4>할 일</h4><ul>{m.summary.todos.map((d, i) => <li key={i}>☐ {d}</li>)}</ul></>}
        {m.transcript && <details><summary>전체 기록</summary><p className="work-memo-transcript">{m.transcript}</p></details>}
        <div className="work-row">
          {m.state === 'done' && <button className="primary" onClick={() => setPicker(m)}>📝 노션에 보내기</button>}
          {m.notionUrl && <button className="ghost" onClick={() => window.api.openExternal(m.notionUrl)}>노션에서 열기</button>}
          {m.state === 'done' && !!window.api.saveMemoFile && (local || m.stored?.kind === 'local') && <button className="ghost" onClick={() => openFolder(m)}>📁 폴더 열기</button>}
          {(m.by === me.id || team.mine) && <button className="ghost danger" onClick={() => { if (confirm('이 메모를 지울까요?')) w.deleteMemo(m.id).catch((e) => setError(e.message)); }}>지우기</button>}
        </div>
      </div>}
    </article>)}
    {error && <p className="work-error" role="alert">{error}</p>}
    {picker && <NotionPicker memo={picker} onClose={() => setPicker(null)} />}
  </section>;
}

function Members({ team }) {
  const w = useWork(), me = w.state.me, [emails, setEmails] = useState(''), [note, setNote] = useState(''), [error, setError] = useState(''), [peek, setPeek] = useState(null);
  const send = async (e) => {
    e.preventDefault(); setError(''); setNote('');
    try {
      const r = await w.invite(team.id, emails.split(/[\s,;]+/).filter(Boolean));
      setEmails(''); setNote(r.invited.length ? `${r.invited.length}명을 초대했어요.` : '이미 초대한 이메일이에요.');
    } catch (x) { setError(x.message); }
  };
  const remove = (m) => { if (confirm(`${m.name}님을 팀에서 내보낼까요?`)) w.removeMember(team.id, m.email).catch((x) => setError(x.message)); };
  const sorted = [...team.members].sort((a, b) => (b.online - a.online) || (a.status === 'invited') - (b.status === 'invited'));
  return <section className="work-card work-members" aria-label="팀원">
    <h3>팀원 <small>{team.members.filter((m) => m.online).length}명 온라인</small></h3>
    <ul>{sorted.map((m) => <li key={m.email} className={'work-member ' + (m.status === 'invited' ? 'invited' : m.online ? 'online' : 'offline') + (m.status === 'active' && m.id !== me.id ? ' peekable' : '')}
      title={m.status === 'active' && m.id !== me.id ? m.name + '의 할 일 보기' : undefined}
      onClick={(e) => { if (m.status === 'active' && m.id !== me.id && !e.target.closest('button')) setPeek(m); }}>
      <Avatar person={m} /><span className="work-member-name"><b>{m.name}{m.id === me.id && <em> (나)</em>}</b><small>{m.email}</small></span>
      <span className="work-status"><i />{statusOf(m)}</span>
      {team.mine && m.id !== me.id && <button className="icon-btn work-remove" aria-label={m.name + ' 내보내기'} title="내보내기" onClick={() => remove(m)}>✕</button>}
    </li>)}</ul>
    {peek && <MemberWindow team={team} member={peek} onClose={() => setPeek(null)} />}
    <p className="desc work-peek-hint">팀원을 누르면 그 사람의 할 일을 볼 수 있어요. 👁로 숨긴 할 일은 보이지 않아요.</p>
    {team.mine && <form className="work-row work-invite-form" onSubmit={send}><input value={emails} placeholder="초대할 이메일 (쉼표로 여러 명)" aria-label="초대할 이메일" onChange={(e) => setEmails(e.target.value)} /><button className="ghost" disabled={!emails.trim()}>초대</button></form>}
    {note && <p className="desc">{note}</p>}
    {error && <p className="work-error" role="alert">{error}</p>}
  </section>;
}

export function DiveComposer({ team, onClose }) {
  const w = useWork(), me = w.state.me;
  const people = team.members.filter((m) => m.status === 'active' && m.id !== me.id).sort((a, b) => b.online - a.online);
  const [picked, setPicked] = useState([]), [agenda, setAgenda] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const length = Array.from(agenda).length;
  const start = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await w.startDive(team.id, picked, agenda); onClose(); } catch (x) { setError(x.message); setBusy(false); }
  };
  return <div className="popup-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <form className="popup-panel dive-composer" role="dialog" aria-modal="true" aria-label="새 방" onSubmit={start}>
      <div className="popup-head"><h2><DiveIcon size={22} /> 새 방</h2><button type="button" className="icon-btn" aria-label="닫기" onClick={onClose}>✕</button></div>
      <div className="popup-body">
        <p className="desc">안건이 방 이름이에요. 고른 팀원에게는 전화처럼 울리고, 나머지에겐 방이 열렸다고 알려요. 방은 아무도 없는 채 6시간이 지나면 저절로 사라져요.</p>
        {people.length ? <ul className="dive-pick">{people.map((m) => <li key={m.id}><label className={(picked.includes(m.id) ? 'on' : '') + (m.online ? ' online' : '')}>
          <input type="checkbox" checked={picked.includes(m.id)} onChange={() => toggle(m.id)} /><Avatar person={m} size={30} /><span className="dive-pick-name">{m.name}</span><span className="work-status"><i />{statusOf(m)}</span>
        </label></li>)}</ul> : <p className="desc">아직 함께할 팀원이 없어요. 먼저 팀원을 초대해 주세요.</p>}
        <label className="dive-agenda"><span>안건</span><input value={agenda} maxLength={AGENDA_MAX} placeholder="방 이름이 돼요 · 예: 내일 발표 자료 5분만 맞춰봐요" onChange={(e) => setAgenda(e.target.value)} autoFocus /><small>{length}/{AGENDA_MAX}</small></label>
        {error && <p className="work-error" role="alert">{error}</p>}
        <div className="dive-actions"><button type="button" className="ghost" onClick={onClose}>취소</button><button className="primary" disabled={busy || !picked.length || !agenda.trim()}>{busy ? '여는 중…' : `방 만들기 (${picked.length}명 부르기)`}</button></div>
      </div>
    </form>
  </div>;
}

function Dives({ team }) {
  const w = useWork(), me = w.state.me, [error, setError] = useState('');
  const dives = w.state.dives.filter((d) => d.team === team.id);
  if (!dives.length) return null;
  const nameOf = (id) => team.members.find((m) => m.id === id)?.name || '팀원';
  const go = (f) => f().catch((e) => setError(e.message));
  return <section className="work-card work-dives" aria-label="열린 방">
    <h3>열린 방 <small>{dives.length}</small></h3>
    {dives.map((d) => {
      const mine = d.replies.find((r) => r.id === me.id), inIt = w.call?.dive === d.id, picked = d.targets.includes(me.id), opened = d.by === me.id;
      const answers = d.replies.filter((r) => r.answer === 'kakao' || r.answer === 'busy');
      return <article key={d.id} className={'work-dive' + (picked ? ' picked' : '') + (inIt ? ' in' : '')}>
        <div className="work-dive-head"><DiveIcon size={26} /><div><b>{d.agenda}</b><small>{nameOf(d.by)}님이 엶 · {ago(d.createdAt)}{d.targets.length ? ' · ' + d.targets.map(nameOf).join(', ') + ' 부름' : ''}</small><small className="room-note">{roomNote(d, nameOf)}</small></div></div>
        {answers.length > 0 && <ul className="work-replies">{answers.map((r) => <li key={r.id} className={'answer-' + r.answer}>{nameOf(r.id)} <span>{ANSWER[r.answer]}</span></li>)}</ul>}
        <div className="work-row">
          {inIt ? <span className="desc">통화 중</span> : <button className="primary" onClick={() => go(() => w.joinDive(d.id))}>들어가기</button>}
          {!inIt && picked && !opened && mine?.answer !== 'kakao' && <button className="ghost" onClick={() => go(() => w.reply(d.id, 'kakao'))}>카톡 가능</button>}
          {!inIt && picked && !opened && mine?.answer !== 'busy' && <button className="ghost" onClick={() => go(() => w.reply(d.id, 'busy'))}>지금 연락 불가</button>}
          {opened && !inIt && <button className="ghost danger" onClick={() => { if (confirm(`'${d.agenda}' 방을 없앨까요? 안에 있는 사람도 나가게 돼요.`)) go(() => w.deleteDive(d.id)); }}>방 삭제</button>}
        </div>
      </article>;
    })}
    {error && <p className="work-error" role="alert">{error}</p>}
  </section>;
}

// Optional tags: any of the person's own 체커 teams (to-do groups) for this Work team, tapped on and off.
// Only links — nothing is shared. A tag whose 체커 team was deleted shows until it is tapped off.
function CheckerLink({ team, checkerTeams = [] }) {
  const w = useWork(), links = team.links || [];
  const toggle = (id) => w.setLink(team.id, links.includes(id) ? links.filter((x) => x !== id) : [...links, id]);
  const gone = links.filter((id) => !checkerTeams.some((t) => t.id === id));
  return <div className="work-link" role="group" aria-label="연결할 체커 팀">
    <span>체커 팀</span>
    <div className="work-link-chips">
      {checkerTeams.map((t) => { const on = links.includes(t.id); return <button key={t.id} type="button" className={'work-link-chip' + (on ? ' on' : '')} aria-pressed={on} style={{ '--team': t.color || 'var(--accent)' }} onClick={() => toggle(t.id)}><i />{t.name}</button>; })}
      {gone.map((id) => <button key={id} type="button" className="work-link-chip on gone" aria-pressed="true" title="지워진 체커 팀 — 눌러서 빼기" onClick={() => toggle(id)}><i />(지워진 팀)</button>)}
      {!checkerTeams.length && !gone.length && <small>체커에 팀이 아직 없어요</small>}
    </div>
  </div>;
}

function MyName() {
  const w = useWork(), [name, setName] = useState(w.state.me.name), [edit, setEdit] = useState(false);
  useEffect(() => { if (!edit) setName(w.state.me.name); }, [w.state.me.name, edit]);
  const save = () => { setEdit(false); if (name.trim() && name.trim() !== w.state.me.name) w.setName(name).catch(() => setName(w.state.me.name)); };
  return edit ? <input className="work-my-name" value={name} maxLength={20} autoFocus aria-label="팀에 보이는 내 이름" onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setName(w.state.me.name); setEdit(false); } }} />
    : <button className="work-my-name ghost" title="팀에 보이는 이름 바꾸기" onClick={() => setEdit(true)}>나: {w.state.me.name} ✎</button>;
}

// ⚙ next to the team's name: the team's name (the maker renames it), leaving it, and — set apart, behind a typed
// confirmation — deleting it (the maker only).
function TeamSettings({ team, onClose }) {
  const w = useWork(), me = w.state.me, [name, setName] = useState(team.name), [typed, setTyped] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const go = async (f, close = true) => { setBusy(true); setError(''); try { await f(); if (close) onClose(); } catch (x) { setError(x.message); } finally { setBusy(false); } };
  const myEmail = (me.email || '').toLowerCase();
  return <div className="popup-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="popup-panel team-settings" role="dialog" aria-modal="true" aria-label="팀 설정">
      <div className="popup-head"><h2>팀 설정</h2><button className="icon-btn" aria-label="닫기" onClick={onClose}>✕</button></div>
      <div className="popup-body">
        <label className="team-settings-row"><span>팀 이름</span>
          <input value={name} maxLength={40} disabled={!team.mine} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim() && name.trim() !== team.name) go(() => w.renameTeam(team.id, name), false); }} />
          {team.mine && <button className="ghost" disabled={busy || !name.trim() || name.trim() === team.name} onClick={() => go(() => w.renameTeam(team.id, name), false)}>저장</button>}
        </label>
        {!team.mine && <p className="desc">팀 이름은 팀을 만든 사람이 바꿀 수 있어요.</p>}
        {!team.mine && <div className="team-settings-row"><span>팀 나가기</span><p className="desc">나가면 이 팀의 다이브 알림을 더 받지 않아요. 다시 들어오려면 초대를 받아야 해요.</p>
          <button className="ghost danger" disabled={busy} onClick={() => { if (confirm(`'${team.name}'에서 나갈까요?`)) go(() => w.removeMember(team.id, myEmail)); }}>나가기</button></div>}
        {team.mine && <div className="team-danger">
          <b>팀 없애기</b>
          <p className="desc">팀원, 초대, 다이브 기록이 모두 지워지고 되돌릴 수 없어요. 없애려면 팀 이름 <b>{team.name}</b>을(를) 그대로 적어 주세요.</p>
          <div className="work-row"><input value={typed} placeholder={team.name} aria-label="없앨 팀 이름 확인" onChange={(e) => setTyped(e.target.value)} />
            <button className="ghost danger" disabled={busy || typed.trim() !== team.name} onClick={() => go(() => w.deleteTeam(team.id))}>팀 없애기</button></div>
        </div>}
        {error && <p className="work-error" role="alert">{error}</p>}
      </div>
    </section>
  </div>;
}

export default function Team({ checkerTeams = [], db }) {
  const w = useWork(), s = w.state;
  const [teamId, setTeamId] = useState(null), [composer, setComposer] = useState(false), [adding, setAdding] = useState(false), [settings, setSettings] = useState(false);
  if (!s) return <main className="content team-view"><p className="team-empty">{w.error || '팀을 불러오는 중…'}</p></main>;
  const team = s.teams.find((t) => t.id === teamId) || s.teams[0];
  const others = team ? team.members.filter((m) => m.status === 'active' && m.id !== s.me.id) : [];
  return <main className="content team-view">
    <div className="team-head">
      <nav className="team-tabs" aria-label="팀">
        {s.teams.map((t) => <React.Fragment key={t.id}><button className={'team-chip' + (t.id === team?.id && !adding ? ' active' : '')} onClick={() => { setTeamId(t.id); setAdding(false); }}>{t.name}</button>
          {t.id === team?.id && !adding && <button className="team-gear" aria-label={t.name + ' 팀 설정'} title="팀 설정" onClick={() => setSettings(true)}><svg viewBox="0 0 20 20" aria-hidden="true"><path fill="currentColor" d="M11.3 1.5l.4 2.1c.6.2 1.1.5 1.6.9l2-.8 1.3 2.3-1.6 1.4c.1.6.1 1.2 0 1.8l1.6 1.4-1.3 2.3-2-.8c-.5.4-1 .7-1.6.9l-.4 2.1H8.7l-.4-2.1c-.6-.2-1.1-.5-1.6-.9l-2 .8-1.3-2.3L5 9.2c-.1-.6-.1-1.2 0-1.8L3.4 6l1.3-2.3 2 .8c.5-.4 1-.7 1.6-.9l.4-2.1h2.6zM10 6.7a3.3 3.3 0 100 6.6 3.3 3.3 0 000-6.6z" /></svg></button>}</React.Fragment>)}
        {s.teams.length > 0 && <button className={'team-chip add' + (adding ? ' active' : '')} onClick={() => setAdding(true)}>+ 새 팀</button>}
      </nav>
      <MyName />
    </div>
    <Invites />
    {team && !adding && <Missed team={team} db={db} />}
    {!team || adding ? <CreateTeam onDone={(id) => { setTeamId(id); setAdding(false); }} /> : <div className="team-grid">
      <Members team={team} />
      <section className="work-card dive-hub" aria-label="다이브">
        <CheckerLink team={team} checkerTeams={checkerTeams} />
        <MemoStoreLine team={team} />
        {w.call ? <CallPanel inline /> : <>
          <button className="dive-button" disabled={!others.length} onClick={() => setComposer(true)} aria-label="다이브 시작">
            <DiveIcon size={96} /><span>Dive</span>
          </button>
          <p className="desc">{others.length ? '안건으로 방을 열고 팀원을 불러요. 방은 비어 있는 채 6시간이 지나면 사라져요.' : '팀원을 초대하면 다이브할 수 있어요.'}</p>
        </>}
      </section>
      <Dives team={team} />
      <Memos team={team} />
    </div>}
    {composer && team && <DiveComposer team={team} onClose={() => setComposer(false)} />}
    {settings && team && <TeamSettings team={team} onClose={() => setSettings(false)} />}
  </main>;
}

// The important one: someone picked you for a dive. Stays until you join or answer (or the dive ends).
// Like a phone call: it rings (src/work/ring.js) while it is new, and clicking the dive's notification answers it
// (answer: that dive's id — joined as soon as the card for it is there).
export function IncomingDive({ focus, onSeen, answer, onAnswered }) {
  const w = useWork(), [gone, setGone] = useState(() => new Set()), [error, setError] = useState('');
  const d = incomingDive(w.state), showing = !!d && !w.call && !gone.has(d.id);
  const go = (f) => f().then(() => setGone((g) => new Set(g).add(d.id)), (e) => setError(e.message));
  useEffect(() => { if (focus && d?.id === focus) onSeen?.(); }, [focus, d?.id]);
  useEffect(() => { if (answer && !d) w.refresh?.(); }, [answer, d?.id]);
  useEffect(() => { if (showing && answer === d.id) { onAnswered?.(); go(() => w.joinDive(d.id)); } }, [showing, answer, d?.id]);
  useEffect(() => { if (!showing || answer === d.id || Date.now() - Date.parse(d.createdAt) > 60_000) return undefined; return ring(); }, [showing, d?.id]);
  if (!showing) return null;
  const team = w.state.teams.find((t) => t.id === d.team), by = team?.members.find((m) => m.id === d.by);
  return <section className="dive-incoming ringing" role="alertdialog" aria-label="다이브 요청">
    <div className="dive-incoming-head"><DiveIcon size={40} /><div><small>{team?.name} · 다이브 요청</small><b>{by?.name || '팀원'}님이 불러요</b></div></div>
    <p className="dive-incoming-agenda">{d.agenda}</p>
    <div className="dive-incoming-actions">
      <button className="primary" onClick={() => go(() => w.joinDive(d.id))}>참여</button>
      <button className="ghost" onClick={() => go(() => w.reply(d.id, 'kakao'))}>카톡 가능</button>
      <button className="ghost" onClick={() => go(() => w.reply(d.id, 'busy'))}>지금 연락 불가</button>
    </div>
    {error && <p className="work-error" role="alert">{error}</p>}
  </section>;
}

// Screen sharing needs getDisplayMedia (not on phone browsers).
const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;

// One camera or shared screen in a call. Clicking it opens it large over the window (Esc or a click closes).
function VideoTile({ v, large = false, onClick }) {
  const el = useRef(null);
  useEffect(() => { const node = el.current; if (!node) return undefined; v.track.attach(node); return () => { v.track.detach(node); }; }, [v.track]);
  const label = (v.me ? '나' : v.name) + (v.screen ? '의 화면' : '');
  return <button type="button" className={'dive-video' + (v.screen ? ' screen' : '') + (v.me && !v.screen ? ' mirror' : '') + (large ? ' large' : '')} onClick={onClick} aria-label={label + (large ? ' 닫기' : ' 크게 보기')}>
    <video ref={el} autoPlay playsInline muted />
    <span>{label}</span>
  </button>;
}

// The desktop app's own picker for a screen share: the screens and the open windows, each with a small picture.
function ScreenPicker({ onPick, onClose }) {
  const w = useWork(), [sources, setSources] = useState(null), [error, setError] = useState('');
  useEffect(() => { w.screenSources().then((s) => setSources(s || []), (e) => setError(e.message || '화면 목록을 불러오지 못했어요.')); }, []);
  useEffect(() => { const key = (e) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, []);
  return createPortal(<div className="dive-stage" role="dialog" aria-label="공유할 화면 고르기" onClick={onClose}>
    <div className="screen-picker" onClick={(e) => e.stopPropagation()}>
      <h3>공유할 화면을 골라 주세요</h3>
      {error ? <p className="work-error" role="alert">{error}</p> : !sources ? <p className="desc">불러오는 중…</p> : !sources.length ? <p className="desc">공유할 수 있는 화면이 없어요. 화면 기록 권한을 확인해 주세요.</p>
        : <ul>{sources.map((s) => <li key={s.id}><button type="button" onClick={() => onPick(s.id)}>{s.thumb ? <img src={s.thumb} alt="" /> : <i aria-hidden="true" />}<span>{s.screen ? '🖥 ' : ''}{s.name}</span></button></li>)}</ul>}
      <div className="dive-call-actions"><button className="ghost" onClick={onClose}>취소</button></div>
    </div>
  </div>, document.body);
}

// In a dive: who is in it (a ring while they speak), who answered what, mute, leave, and end for everyone (caller).
// inline: in the Team tab's hub, as the room itself (the floating one is hidden there); hidden: not at all.
export function CallPanel({ inline = false, hidden = false }) {
  const w = useWork(), c = w.call, [big, setBig] = useState(null), [picking, setPicking] = useState(false);
  const videos = c?.videos || [], shown = videos.find((v) => v.key === big);
  useEffect(() => { if (!shown) return undefined; const key = (e) => { if (e.key === 'Escape') setBig(null); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, [!!shown]);
  if (!c || hidden) return null;
  const d = w.state?.dives.find((x) => x.id === c.dive), team = w.state?.teams.find((t) => t.id === d?.team);
  const nameOf = (id) => team?.members.find((m) => m.id === id)?.name || '팀원';
  const away = (d?.replies || []).filter((r) => r.answer === 'kakao' || r.answer === 'busy');
  return <section className={'dive-call' + (inline ? ' inline' : '')} aria-label="다이브 통화">
    <div className="dive-call-head"><DiveIcon size={24} /><b>{d?.agenda || '다이브'}</b><small>{c.state === 'connected' ? `${c.people.length}명` : '연결 중…'}</small></div>
    {videos.length > 0 && <div className={'dive-videos' + (videos.length === 1 ? ' one' : '')}>{videos.map((v) => <VideoTile key={v.key} v={v} onClick={() => setBig(v.key)} />)}</div>}
    {shown && createPortal(<div className="dive-stage" onClick={() => setBig(null)}><VideoTile v={shown} large onClick={() => setBig(null)} /></div>, document.body)}
    {picking && <ScreenPicker onClose={() => setPicking(false)} onPick={(id) => { setPicking(false); w.shareScreen(id); }} />}
    <ul className="dive-people">{c.people.map((p) => <li key={p.id} className={(p.speaking ? 'speaking' : '') + (p.muted ? ' muted' : '')}><Avatar person={{ id: p.id, name: p.name, online: true }} size={36} /><span>{p.me ? '나' : p.name}</span>{p.muted && <i aria-label="음소거">🔇</i>}</li>)}</ul>
    {away.length > 0 && <ul className="work-replies">{away.map((r) => <li key={r.id} className={'answer-' + r.answer}>{nameOf(r.id)} <span>{ANSWER[r.answer]}</span></li>)}</ul>}
    {c.micError && <p className="work-error">{c.micError}</p>}
    {c.mediaError && <p className="work-error" role="alert">{c.mediaError}</p>}
    <div className="dive-call-actions">
      <button className={'ghost' + (c.muted ? ' on' : '')} aria-pressed={c.muted} onClick={() => w.mute()}>{c.muted ? '🔇 음소거 중' : '🎤 마이크 켜짐'}</button>
      <button className={'ghost' + (c.camera ? ' live' : '')} aria-pressed={!!c.camera} disabled={c.state !== 'connected'} onClick={() => w.camera()}>{c.camera ? '📷 영상 켜짐' : '📷 영상'}</button>
      {canShareScreen() && <button className={'ghost' + (c.sharing ? ' live' : '')} aria-pressed={!!c.sharing} disabled={c.state !== 'connected'} onClick={() => (c.sharing || !window.api.screenSources ? w.shareScreen() : setPicking(true))}>{c.sharing ? '🖥 공유 끝내기' : '🖥 화면 공유'}</button>}
      {recordingSupported() && (w.recording ? <button className="ghost on rec" onClick={() => w.recordStop({ byHand: true }).catch(() => {})} title={team?.memoStore ? `끝나면 ${storeLabel(team.memoStore)}에 회의록으로 정리돼요` : '녹음을 끝내면 받아쓴 글이 메모로 정리돼요'}>■ 녹음 끝 · {sinceLabel(w.recording.since)}</button>
        : d?.recording && d.recording !== w.state?.me.id ? <span className="desc rec-other" title="방은 한 사람만 녹음해요 (회의록이 겹치지 않게)">⏺ {nameOf(d.recording)}님이 녹음 중</span>
        : <button className="ghost rec" onClick={() => w.recordStart(team?.id, d?.id, d?.agenda).catch((e) => alert(e.message))} title={team?.memoStore ? '팀원이 들어오면 저절로 녹음돼요. 지금 바로 시작하려면 누르세요' : '통화를 녹음해 메모로 남겨요 (받아쓰기 + 요약)'}>⏺ 녹음</button>)}
      <button className="ghost danger" onClick={() => w.leaveDive(false)}>나가기</button>
      {d?.by === w.state?.me.id && <button className="ghost" onClick={() => { if (confirm('방을 없앨까요? 모두 나가게 돼요.')) w.leaveDive(true); }}>방 삭제</button>}
    </div>
  </section>;
}
