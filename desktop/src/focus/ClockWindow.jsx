import React, { useEffect, useRef, useState } from 'react';
import { todayStr, localDateStr } from '../util.js';
import { clockTimeAt, compactTitle, TODO_DRAG_TYPE } from '../focus-utils.mjs';
import { LENS, arcPath, at, inWindow, lensAngle, lensPath, timeAngle } from './clock-lens.js';
import { todosOn, spanPatch, addDay } from '../../../shared/multi-day.js';
import { toRange, fromRange, dayOf } from '../../../shared/schedule-span.js';
import { slice, onHalf, arcD, pointAt, angleAt, gripStart, gripMove, gripAt, movedTo, placeOf, lensItems, sproutStart, HOLD_MS, HOLD_PX, gripInfo, DAY_MIN } from '../../../shared/clock-span.js';

const pad = n => String(n).padStart(2, '0');
const DOW = ['일', '월', '화', '수', '목', '금', '토'];
const dateLabel = date => { const [y, mo, d] = date.split('-').map(Number); return `${mo}월 ${d}일 (${DOW[new Date(y, mo - 1, d).getDay()]})`; };
const FLIP_MS = 500;
const HALVES = [0, 1]; // 오전 (0–12) and 오후 (12–24), side by side
const halfOf = time => Math.floor(Number(time.slice(0, 2)) / 12);

// While a to-do is dragged over the clock: its own date sits above the dials. Over that date a month calendar opens;
// dropping on a day moves the to-do there (time unchanged), and holding at ◀ / ▶ turns the month, like Notion Calendar.
function DragCalendar({ month, date, hover }) {
  const [y, m] = month, first = new Date(y, m, 1), cells = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  for (let d = 1, n = new Date(y, m + 1, 0).getDate(); d <= n; d++) cells.push(localDateStr(new Date(y, m, d)));
  const today = todayStr();
  return <div className="clock-drag-cal" role="grid" aria-label="날짜로 옮기기">
    <div className="clock-drag-cal-nav"><span data-clock-flip="-1" aria-label="지난달">◀</span><b>{y}년 {m + 1}월</b><span data-clock-flip="1" aria-label="다음 달">▶</span></div>
    <div className="clock-drag-cal-grid">
      {DOW.map((w, i) => <i key={w} className={i === 0 ? 'sun' : i === 6 ? 'sat' : ''}>{w}</i>)}
      {cells.map((c, i) => c ? <span key={c} data-clock-day={c} className={(c === today ? ' today' : '') + (c === date ? ' current' : '') + (c === hover ? ' hover' : '')}>{Number(c.slice(8))}</span> : <span key={'b' + i} className="blank" />)}
    </div>
  </div>;
}

// Brushed-metal hands: a gradient across each hand's width reads as a curved steel surface.
function Hands({ h, m, seconds }) {
  return <svg className="clock-hands" viewBox="0 0 280 280" aria-hidden="true">
    <defs>
      <linearGradient id="hand-steel" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#4a5263" /><stop offset=".32" stopColor="#f5f7fb" /><stop offset=".5" stopColor="#c7ccd8" /><stop offset=".72" stopColor="#8b94a6" /><stop offset="1" stopColor="#363d4c" /></linearGradient>
      <linearGradient id="hand-violet" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#3b2c75" /><stop offset=".35" stopColor="#ece6ff" /><stop offset=".55" stopColor="#b9a8f6" /><stop offset="1" stopColor="#4c3a8a" /></linearGradient>
      <radialGradient id="hand-cap" cx=".35" cy=".3" r=".75"><stop offset="0" stopColor="#ffffff" /><stop offset=".45" stopColor="#c9cfdb" /><stop offset="1" stopColor="#4a5263" /></radialGradient>
      <filter id="hand-shadow" x="-50%" y="-20%" width="200%" height="140%"><feDropShadow dx="0" dy="1.6" stdDeviation="1.5" floodColor="#0a0f24" floodOpacity=".35" /></filter>
    </defs>
    <g filter="url(#hand-shadow)">
      <rect className="hand-hour" x="136.4" y="80" width="7.2" height="72" rx="3.6" fill="url(#hand-steel)" transform={`rotate(${h % 12 * 30 + m / 2} 140 140)`} />
      <rect className="hand-minute" x="137.6" y="50" width="4.8" height="102" rx="2.4" fill="url(#hand-steel)" transform={`rotate(${m * 6 + seconds / 10} 140 140)`} />
      <g className="hand-second" transform={`rotate(${seconds * 6} 140 140)`}><rect x="139.15" y="42" width="1.7" height="128" rx=".85" fill="url(#hand-violet)" /><circle cx="140" cy="160" r="3" fill="url(#hand-violet)" /></g>
      <circle cx="140" cy="140" r="6.5" fill="url(#hand-cap)" stroke="#20263a" strokeOpacity=".25" strokeWidth=".6" /><circle cx="140" cy="140" r="2" fill="#8b5cf6" />
    </g>
  </svg>;
}

// Hover lens: a big glass torus slice reaching past the dial. ±35 minutes are spread over its 70°,
// with a minute ruler and each to-do as a clear dot and title.
function Lens({ lens, half, todos, teams }) {
  const clockLabel = minutes => { const v = ((Math.round(minutes) % 720) + 720) % 720 + half * 720; return `${pad(Math.floor(v / 60))}:${pad(v % 60)}`; };
  const centreMinutes = lens.angle * 2, windowMinutes = LENS.span / LENS.zoom * 2;
  const inLens = todos.filter(t => inWindow(timeAngle(t.startTime), lens.angle)).sort((a, b) => a.startTime.localeCompare(b.startTime));
  // Pills alternate lanes when their times sit close together so the titles never overlap.
  const lanes = inLens.map((t, i) => (i && lensAngle(timeAngle(t.startTime), lens.angle) - lensAngle(timeAngle(inLens[i - 1].startTime), lens.angle) < 11 ? [LENS.pill, LENS.pill - 0.13, LENS.pill + 0.13][i % 3] : LENS.pill));
  // Pills grow outward from their anchor (away from the dial centre) so they never cover the dot.
  const outward = deg => { const dx = Math.sin(deg * Math.PI / 180), dy = -Math.cos(deg * Math.PI / 180); return `translate(${dx < -0.4 ? '-100%' : dx > 0.4 ? '0%' : '-50%'}, ${dy < -0.4 ? '-100%' : dy > 0.4 ? '0%' : '-50%'})`; };
  // The lens layer is 1.6× the dial, centred on it; positions are in % of that layer.
  const SCALE = 1.6, pos = (deg, r) => ({ left: `${50 + 50 / SCALE * r * Math.sin(deg * Math.PI / 180)}%`, top: `${50 - 50 / SCALE * r * Math.cos(deg * Math.PI / 180)}%` });
  const L = lens.size * SCALE, c = L / 2, R = lens.size / 2, shape = lensPath(c, R, lens.angle), first = Math.ceil((centreMinutes - windowMinutes / 2) / 5) * 5;
  const ticks = Array.from({ length: Math.floor(windowMinutes / 5) + 1 }, (_, i) => first + i * 5).filter(mm => mm <= centreMinutes + windowMinutes / 2);
  const color = t => teams.find(x => x.id === t.teamId)?.color || 'var(--accent)', id = `lens-inside-${half}`;
  return <div className="clock-lens-layer" aria-hidden="true">
    <div className="clock-lens" style={{ clipPath: `path('${shape}')` }} />
    <svg className="clock-lens-glass" viewBox={`0 0 ${L} ${L}`}>
      <defs>
        <clipPath id={id}><path d={shape} /></clipPath>
        <linearGradient id={`lens-rim-${half}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity="1" /><stop offset=".45" stopColor="#fff" stopOpacity=".35" /><stop offset="1" stopColor="#fff" stopOpacity=".85" /></linearGradient>
        <filter id={`lens-soft-${half}`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation={L / 300} /></filter>
      </defs>
      <path d={shape} fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth={L * 0.025} clipPath={`url(#${id})`} filter={`url(#lens-soft-${half})`} />
      <path d={arcPath(c, R, lens.angle, LENS.outer - 0.07, 8)} fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth={L * 0.006} strokeLinecap="round" filter={`url(#lens-soft-${half})`} />
      {ticks.map(mm => { const deg = lensAngle(mm / 2, lens.angle), major = mm % 15 === 0, [x1, y1] = at(c, R, deg, major ? 1.0 : 1.04), [x2, y2] = at(c, R, deg, 1.1); return <line key={mm} x1={x1} y1={y1} x2={x2} y2={y2} className={'lens-tick' + (major ? ' major' : '')} />; })}
      <path d={arcPath(c, R, lens.angle, LENS.track, 4)} fill="none" className="lens-track" />
      {inLens.map((t, i) => { const deg = lensAngle(timeAngle(t.startTime), lens.angle), [x, y] = at(c, R, deg, LENS.track), [lx, ly] = at(c, R, deg, lanes[i] - 0.1); return <g key={t.id}><line x1={x} y1={y} x2={lx} y2={ly} className="lens-lead" /><circle cx={x} cy={y} r={L * 0.011} style={{ fill: color(t) }} className="lens-dot" opacity={t.status === 'done' ? 0.45 : 1} /></g>; })}
      <path d={shape} fill="none" stroke={`url(#lens-rim-${half})`} strokeWidth="1.4" />
    </svg>
    {ticks.filter(mm => mm % 15 === 0).map(mm => <span key={mm} className="lens-time" style={pos(lensAngle(mm / 2, lens.angle), 1.17)}>{clockLabel(mm)}</span>)}
    <span className="lens-range" style={pos(lens.angle - LENS.span / 2 + 7, LENS.inner + 0.12)}>{clockLabel(centreMinutes - windowMinutes / 2)} – {clockLabel(centreMinutes + windowMinutes / 2)}</span>
    {inLens.map((t, i) => { const deg = lensAngle(timeAngle(t.startTime), lens.angle); return <div key={t.id} className={'clock-lens-task' + (t.status === 'done' ? ' done' : '')} style={{ ...pos(deg, lanes[i] - 0.12), transform: outward(deg), '--team': color(t) }}><time>{t.label || t.startTime}</time>{compactTitle(t.title, 28)}</div>; })}
  </div>;
}

export default function ClockWindow({ db, embedded = false, onClose, selectedTodoId = '' }) {
  const [now, setNow] = useState(new Date()), [selectedDate, setSelectedDate] = useState('');
  // The day on the dials: today, or the days around it (◀ ▶ in the head, ← → keys); a dragged to-do's own day wins.
  const [dayOffset, setDayOffset] = useState(0);
  // hover: { half, time } where a drop / click would land; lens: { half, angle, size } under the pointer.
  const [hover, setHover] = useState(null), [lens, setLens] = useState(null);
  const [pending, setPending] = useState(() => new URLSearchParams(location.search).get('todo') || '');
  const [notice, setNotice] = useState('');
  const dials = useRef([]);
  // A pointer drag of to-dos over the clock: their ids, and the date calendar state while over the date label.
  const [drag, setDrag] = useState(null), [cal, setCal] = useState(null); // cal: { month: [y, m], hover }
  const flip = useRef(null);
  const h = now.getHours(), m = now.getMinutes(), seconds = now.getSeconds(), current = h >= 12 ? 1 : 0;
  const draggedTodos = (drag?.ids || []).map(id => db.todos.find(t => t.id === id)).filter(Boolean);
  // The clock works on the dragged to-dos' own day (their dots are shown) instead of always today.
  const dragDate = draggedTodos[0]?.date || null;
  const day = dragDate || selectedDate || addDay(todayStr(), dayOffset);
  const pendingTodo = db.todos.find(t => t.id === pending && t.status === 'todo');
  // A grip on a to-do's torus arc — its end knob (stretch), its start dot (move the start) or its body (move the whole
  // thing, length kept): { id, todo, mode, noEnd, baseDay, ref, cx, cy, st, place, flash }. While it runs the clock
  // shows the day the gripped point has reached (into the next days, or back).
  const [stretch, setStretch] = useState(null);
  // A start-only to-do's dot held still for HOLD_MS sprouts an end (see `grab`).
  const hold = useRef(null);
  const shownDay = stretch ? addDay(stretch.baseDay, stretch.place.days) : day;
  // The hands (and "지금") only on today's dial of the half we are in.
  const nowHere = shownDay === todayStr();
  const gripFields = s => ({ ...fromRange({ start: s.st.start, end: s.st.end, timed: true }), ...(s.noEnd ? { endTime: null, endDate: null } : {}) });
  // A to-do dragged in from the list (or picked for the clock) previews where it would land — with its length kept.
  const previewTodos = drag ? draggedTodos : pendingTodo ? [pendingTodo] : [];
  const live = stretch ? db.todos.map(t => (t.id === stretch.id ? { ...t, ...gripFields(stretch) } : t))
    : hover && previewTodos.length ? db.todos.map(t => (previewTodos.some(p => p.id === t.id) ? { ...t, ...movedTo(t, t.date || day, hover.time) } : t)) : db.todos;
  const previewRange = hover && previewTodos.length === 1 && previewTodos[0].endTime ? movedTo(previewTodos[0], previewTodos[0].date || day, hover.time) : null;
  const scheduled = todosOn(live.filter(t => t.status !== 'bucket'), shownDay).filter(t => t.startTime || t.span?.allDay).sort((a,b) => (a.startTime || '00:00').localeCompare(b.startTime || '00:00'));
  const sliceOf = v => (v.span?.allDay ? { s: 0, e: DAY_MIN } : slice(v));
  // ← → (without Ctrl, which switches rooms) step the day shown.
  useEffect(() => {
    const k = (e) => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable]')) return;
      if (embedded && !document.querySelector('.clock-dock.is-open')) return;
      e.preventDefault(); setDayOffset((n) => n + (e.key === 'ArrowRight' ? 1 : -1));
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [embedded]);
  useEffect(() => {
    if (!embedded) { document.title = '시계'; document.documentElement.dataset.clock = 'true'; }
    const timer = setInterval(() => setNow(new Date()), 1000);
    const opened = view => { if (view.startsWith('clock-task:')) setPending(view.slice(11)); };
    window.api.onOpenView(opened);
    return () => { clearInterval(timer); if (!embedded) delete document.documentElement.dataset.clock; };
  }, []);
  useEffect(() => {
    if (!selectedTodoId) return;
    setPending(selectedTodoId); setNotice('');
    const todo = db.todos.find(t=>t.id===selectedTodoId);
    if (todo?.date) setSelectedDate(todo.date);
  }, [selectedTodoId]);
  // Several selected to-dos dropped together all get the same time. (Ctrl+Z undoes it, like any other change.)
  const assign = async (ids, time) => {
    const todos = [].concat(ids).map(id => db.todos.find(t => t.id === id && t.status === 'todo')).filter(Boolean); if (!todos.length) return;
    try {
      // The time only: each to-do keeps its own day (a to-do without one takes the day shown) and its length (an end
      // as long after the new start as before — like grabbing the arc's body).
      await Promise.all(todos.map(todo => window.api.updateTodo(todo.id, { ...spanPatch(todo, movedTo(todo, todo.date || day, time)), timeZone: todo.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone })));
      const f = movedTo(todos[0], todos[0].date || day, time);
      setNotice(`${todos.length > 1 ? `${todos.length}개` : compactTitle(todos[0].title, 20)} · ${time}${todos.length === 1 && f.endTime ? '–' + f.endTime : ''}`); setPending('');
    } catch { setNotice('시간을 저장하지 못했습니다.'); }
  };
  const moveTo = async (ids, date) => {
    const todos = [].concat(ids).map(id => db.todos.find(t => t.id === id)).filter(Boolean); if (!todos.length) return;
    try {
      await Promise.all(todos.map(todo => window.api.updateTodo(todo.id, { date, ...(todo.endDate && todo.endDate < date ? { endDate: null } : {}) })));
      setNotice(`${todos.length > 1 ? `${todos.length}개` : compactTitle(todos[0].title, 20)} → ${dateLabel(date)}`);
    } catch { setNotice('날짜를 옮기지 못했습니다.'); }
  };
  // Grabbing a to-do's arc — the knob at its end (stretch), the dot at its start (the start moves) or its body (the
  // whole thing moves, its length kept): from there the pointer's turning around that dial's centre adds (or takes
  // away) time — 12 hours a full turn — past 12 into the afternoon and past midnight into the next (or previous) days.
  const grab = (v, half, mode) => e => {
    if (e.button != null && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const todo = db.todos.find(t => t.id === v.id); if (!todo) return;
    const r = dials.current[half].getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, range = toRange(todo), angle = angleAt(e.clientX, e.clientY, cx, cy);
    // The body is grabbed somewhere along the arc: that instant is what the dial and the day follow.
    const anchor = mode === 'move' && todo.endTime ? Math.min(range.end, Math.max(range.start, toRange({ date: day }, day).start + Math.round(angle * 2 + half * 720) * 60_000)) : null;
    setLens(null);
    const st = gripStart(range, angle, mode, anchor);
    setStretch({ id: todo.id, todo, mode, noEnd: !todo.endTime, baseDay: day, ref: half, cx, cy, st, place: placeOf(gripAt(st), day), flash: null, x0: e.clientX, y0: e.clientY, moved: false });
    // A dot (a start only) held still: it turns into a short bar with two dots, and the pointer from there pulls its
    // END round the dial — the start stays where it was. Moving before then just moves the dot, as before.
    clearTimeout(hold.current);
    if (mode === 'move' && !todo.endTime && todo.startTime) hold.current = setTimeout(() => setStretch(s => {
      if (!s || s.id !== todo.id || s.moved) return s;
      const sp = sproutStart(range.start, s.st.last);
      return { ...s, mode: 'end', noEnd: false, sprouted: true, st: sp, place: placeOf(gripAt(sp), s.baseDay) };
    }), HOLD_MS);
  };
  useEffect(() => {
    if (!stretch) return undefined;
    const move = e => setStretch(s => {
      if (!s) return s;
      let { ref, cx, cy, st } = s;
      // Still waiting to see if a dot is being held: a small wobble neither moves it nor cancels the hold.
      const moved = s.moved || Math.hypot(e.clientX - s.x0, e.clientY - s.y0) > HOLD_PX;
      if (!moved) return s;
      if (!s.moved) clearTimeout(hold.current);
      const over = dialAt(e.clientX, e.clientY);
      if (over && over.half !== ref) {
        const r = dials.current[over.half].getBoundingClientRect();
        ref = over.half; cx = r.left + r.width / 2; cy = r.top + r.height / 2;
        st = { ...st, last: angleAt(e.clientX, e.clientY, cx, cy) }; // no jump: turning carries on from here
      }
      st = gripMove(st, angleAt(e.clientX, e.clientY, cx, cy));
      const place = placeOf(gripAt(st), s.baseDay);
      // The highlight shows on the dial being turned.
      const flash = place.days !== s.place.days ? { kind: 'day', at: Date.now(), days: place.days, on: ref, back: place.days < s.place.days } : place.half !== s.place.half ? { kind: 'half', half: place.half, at: Date.now(), on: ref } : s.flash;
      return { ...s, ref, cx, cy, st, place, flash, moved: true };
    });
    const up = () => setStretch(s => {
      clearTimeout(hold.current);
      if (s) {
        const f = gripFields(s);
        window.api.updateTodo(s.id, spanPatch(s.todo, f));
        setNotice(`${compactTitle(s.todo.title, 18)} · ${s.sprouted ? `${f.startTime}–${f.endTime}` : s.mode === 'end' ? `${f.endDate ? dateLabel(f.endDate) + ' ' : ''}${f.endTime}까지` : s.mode === 'start' ? `${f.startTime}부터` : `${dateLabel(f.date)} ${f.startTime}${f.endTime ? '–' + f.endTime : ''}`}`);
      }
      return null;
    });
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    return () => { clearTimeout(hold.current); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
  }, [!!stretch]);
  const flashing = stretch?.flash && Date.now() - stretch.flash.at < 1200 ? stretch.flash : null;

  // Which dial (오전 / 오후) a point is over, and the time there.
  const dialAt = (x, y) => {
    for (const half of HALVES) { const r = dials.current[half]?.getBoundingClientRect(); if (r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { half, time: clockTimeAt(x, y, r, half) }; }
    return null;
  };
  // Hover lens follows the pointer's angle anywhere around a dial, including over the lens itself.
  const aim = (e, half) => {
    const r = dials.current[half].getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
    if (Math.hypot(x, y) > r.width / 2 * LENS.outer) { setLens(l => (l?.half === half ? null : l)); return; }
    setLens({ half, angle: (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360, size: r.width });
  };
  const isTodoDrag = e => Array.from(e.dataTransfer.types).includes(TODO_DRAG_TYPE);
  const stopFlip = () => { clearInterval(flip.current?.timer); clearTimeout(flip.current?.timer); flip.current = null; };
  useEffect(() => stopFlip, []);
  useEffect(() => {
    // What the pointer is over in the date part of the clock. The pill, the calendar and the gap between them are one
    // area, so moving from the pill down to a day never passes "back over the dial" and closes the calendar.
    const dateHit = (x, y) => { const el = document.elementFromPoint(x, y); return { label: el?.closest('[data-clock-date]'), day: el?.closest('[data-clock-day]')?.dataset.clockDay, flipBy: Number(el?.closest('[data-clock-flip]')?.dataset.clockFlip || 0), inDate: !!el?.closest('.clock-date-ui') }; };
    const dropped = e => {
      const { id, ids, x, y } = e.detail, hit = dateHit(x, y), on = dialAt(x, y);
      setHover(null); setDrag(null); setCal(null); stopFlip();
      if (hit.day) moveTo(ids || id, hit.day);
      else if (on && !hit.inDate) assign(ids || id, on.time);
    };
    // A row dragged with the pointer (mouse or touch) shows the time it would get, like a native drag.
    const dragging = e => {
      if (!e.detail) { setHover(null); setDrag(null); setCal(null); stopFlip(); return; }
      const { x, y, ids } = e.detail, hit = dateHit(x, y), on = dialAt(x, y);
      setDrag(d => (d && d.ids.join() === (ids || []).join() ? d : { ids: ids || [] }));
      if (hit.label || (cal && hit.inDate)) {
        setHover(null);
        const base = draggedTodos[0]?.date || todayStr(), [by, bm] = base.split('-').map(Number);
        setCal(c => { const month = c?.month || [by, bm - 1]; return c && c.hover === hit.day ? c : { month, hover: hit.day || null }; });
        // Holding on ◀ / ▶ turns the month, and keeps turning while held.
        if (hit.flipBy && flip.current?.by !== hit.flipBy) {
          stopFlip();
          const turn = () => setCal(c => c && { ...c, month: [new Date(c.month[0], c.month[1] + hit.flipBy, 1).getFullYear(), new Date(c.month[0], c.month[1] + hit.flipBy, 1).getMonth()] });
          flip.current = { by: hit.flipBy, timer: setTimeout(() => { turn(); flip.current.timer = setInterval(turn, FLIP_MS + 150); }, FLIP_MS) };
        } else if (!hit.flipBy) stopFlip();
        return;
      }
      stopFlip();
      // Back on a dial (outside the date area): the calendar closes and the dials work as before.
      if (cal && on) setCal(null);
      setHover(on);
    };
    window.addEventListener('checker:clock-pointer-drop',dropped); window.addEventListener('checker:clock-pointer-move',dragging);
    return ()=>{ window.removeEventListener('checker:clock-pointer-drop',dropped); window.removeEventListener('checker:clock-pointer-move',dragging); };
  });

  const dial = half => {
    const own = scheduled.filter(t => t.startTime && halfOf(t.startTime) === half), here = hover?.half === half ? hover.time : '', point = e => clockTimeAt(e.clientX, e.clientY, dials.current[half].getBoundingClientRect(), half);
    const endHere = stretch && stretch.place.half === half, turning = stretch?.ref === half;
    return <div key={half} className={'clock-half' + ((half === current && nowHere) ? ' is-now' : '') + (endHere ? ' is-stretching' : '') + (turning ? ' is-turning' : '')}>
      <div className="clock-half-name">{half ? '오후' : '오전'}{(half === current && nowHere) && <small>지금</small>}</div>
      {/* On the dial being turned: a ring of light and what just changed (오전 ↔ 오후, or the day). */}
      {flashing && flashing.on === half && <>
        <div key={flashing.at} className={'clock-half-flash' + (flashing.kind === 'day' ? ' day' : '')} aria-hidden="true" />
        <div key={'b' + flashing.at} className={'clock-half-badge' + (flashing.kind === 'day' ? ' day' : '')} role="status">{flashing.kind === 'day' ? `${dateLabel(shownDay)} · ${flashing.back ? '전날로' : '다음 날'}` : flashing.half ? '오후로 넘어갔어요' : '오전으로'}</div>
      </>}
      <div className="clock-stage" onMouseMove={e => { if (!pendingTodo && !hover && !stretch) aim(e, half); }} onMouseLeave={() => setLens(l => (l?.half === half ? null : l))}>
        <div className={'clock-dial' + (here ? ' drag-over' : '') + (pendingTodo ? ' is-picking' : '')} data-half={half} ref={el => { dials.current[half] = el; }}
          onDragOver={e => { if (!isTodoDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setHover({ half, time: point(e) }); }}
          onDragLeave={() => setHover(v => (v?.half === half ? null : v))}
          onDrop={e => { if (!isTodoDrag(e)) return; e.preventDefault(); setHover(null); assign(e.dataTransfer.getData(TODO_DRAG_TYPE), point(e)); }}
          onMouseMove={e => { if (pendingTodo) setHover({ half, time: point(e) }); }} onMouseLeave={() => { if (pendingTodo) setHover(null); }}
          onClick={e => { if (pendingTodo) { setHover(null); assign(pendingTodo.id, point(e)); } }}>
          <svg viewBox="0 0 280 280" aria-label={(half ? '오후' : '오전') + ' 시계 · 할 일을 끌어 놓을 수 있어요'}>
            {Array.from({ length: 60 }, (_, i) => { const a = i * Math.PI / 30, r = i % 5 ? 122 : 116; return <line key={i} className={i % 5 ? 'dial-tick' : 'dial-tick major'} x1={140 + Math.sin(a) * r} y1={140 - Math.cos(a) * r} x2={140 + Math.sin(a) * 126} y2={140 - Math.cos(a) * 126} />; })}
            {[12, 3, 6, 9].map(n => <text key={n} className="dial-num" x={140 + Math.sin(n * Math.PI / 6) * 102} y={145 - Math.cos(n * Math.PI / 6) * 102} textAnchor="middle">{half ? n % 12 + 12 + (n === 12 ? 12 : 0) : n}</text>)}
            {/* Each timed to-do as a torus arc over the time it takes (a dot when it only has a start). Grabbed and turned:
                the knob at its end stretches it, the dot at its start moves the start, the body moves the whole thing. */}
            {scheduled.map((t, i) => {
              const sl = sliceOf(t), piece = sl && onHalf(sl, half); if (!piece) return null;
              const team = db.teams.find(x => x.id === t.teamId), color = team?.color || 'var(--accent)', r = 91 - i % 3 * 8, faded = t.status === 'done' ? .32 : 1, timed = !!(t.startTime || t.endTime) && !t.span?.allDay;
              const label = <title>{t.startTime || '종일'}{t.endTime ? '–' + t.endTime : ''} {compactTitle(t.title)}{t.span ? ` (${t.span.n}일차)` : ''}{timed ? ' · 잡고 돌리면 옮겨져요' : ''}</title>;
              if (piece.b == null) { const [x, y] = pointAt(140, 140, r, piece.a), held = stretch?.id === t.id && !stretch.moved; return <circle key={t.id} className={'torus-dot' + (held ? ' holding' : '')} cx={x} cy={y} r={stretch?.id === t.id ? 6 : 4} style={{ fill: color, '--arc': color }} opacity={faded} onPointerDown={grab(t, half, 'move')} onContextMenu={e => e.preventDefault()}><title>{t.startTime} {compactTitle(t.title)} · 잡고 돌리면 옮겨져요 · 꾹 누르면 끝 시간을 정해요</title></circle>; }
              const isEnd = sl.e != null && (!t.span || t.span.last) && sl.e > half * 720 && sl.e <= (half + 1) * 720, [kx, ky] = pointAt(140, 140, r, piece.b), startsHere = sl.s >= half * 720 && sl.s < (half + 1) * 720;
              const active = stretch?.id === t.id, [sx, sy] = pointAt(140, 140, r, piece.a), startGrip = startsHere && timed && (!t.span || t.span.n === 1);
              return <g key={t.id} className={'dial-arc' + (active ? ' active' : '') + (active ? ' mode-' + stretch.mode : '') + (active && stretch.sprouted ? ' sprouted' : '')} style={{ '--arc': color }} opacity={faded}>
                <path className="torus" d={arcD(140, 140, r, piece.a, piece.b)} onPointerDown={timed ? grab(t, half, 'move') : undefined} />
                <path className="torus-shine" d={arcD(140, 140, r + 1.6, piece.a, piece.b)} />
                {label}
                {startsHere && <circle className={'torus-start' + (startGrip ? ' grip' : '')} cx={sx} cy={sy} r={startGrip ? (active && stretch.mode === 'start' ? 6 : 4.2) : 2.4} onPointerDown={startGrip ? grab(t, half, 'start') : undefined}>{startGrip && <title>시작을 잡고 돌리면 시작 시간이 옮겨져요</title>}</circle>}
                {isEnd && <circle className="torus-knob" cx={kx} cy={ky} r={active && stretch.mode === 'end' ? 7 : 5.5} onPointerDown={grab(t, half, 'end')}><title>끝을 잡고 시계를 돌리면 늘어나요</title></circle>}
              </g>;
            })}
          </svg>
          {/* Hands only on the dial of the half we are in; the other dial stays clear for picking a time. */}
          {(half === current && nowHere) && <Hands h={h} m={m} seconds={seconds} />}
          {here && <div className="drop-time">{previewTodos.length > 0 && <em className="drop-time-title">{previewTodos.length > 1 ? `${previewTodos.length}개` : compactTitle(previewTodos[0].title, 18)}</em>}{here}{previewRange ? '–' + previewRange.endTime : ''}<small>{previewRange ? gripInfo(previewRange).length + ' · ' : ''}{pendingTodo ? '눌러서 시간 배정' : '놓으면 시간 배정'}{previewRange ? ' · 길이는 그대로' : ''}</small></div>}
        </div>
        {lens?.half === half && !hover && <Lens lens={lens} half={half} todos={lensItems(scheduled, half, lens.angle * 2, sliceOf)} teams={db.teams} />}
      </div>
    </div>;
  };

  return <div className="clock-window" aria-label={embedded?'시계':'별도 시계 창'}>
    <header className="clock-window-head"><span>시계</span>
      <nav className="clock-day-nav" aria-label="보는 날">
        <button type="button" aria-label="전날" title="←" onClick={() => setDayOffset((n) => n - 1)}>◀</button>
        <button type="button" className={'clock-day-label' + (dayOffset ? ' off' : '')} title="오늘로" onClick={() => setDayOffset(0)}>{dayOffset === 0 ? '오늘 · ' : dayOffset === 1 ? '내일 · ' : dayOffset === -1 ? '어제 · ' : ''}{dateLabel(addDay(todayStr(), dayOffset))}</button>
        <button type="button" aria-label="다음 날" title="→" onClick={() => setDayOffset((n) => n + 1)}>▶</button>
      </nav>
      <button aria-label="시계 닫기" title="Ctrl + ← 또는 Esc" onClick={() => onClose ? onClose() : window.close()}>×</button></header>
    {drag && dragDate && <div className="clock-date-ui">
      <div className={'clock-date-pill' + (cal ? ' open' : '')} data-clock-date={dragDate}>{dragDate === todayStr() ? '오늘 · ' : ''}{dateLabel(dragDate)}<small>{cal ? '날짜에 놓으면 그날로 옮겨요' : '여기로 가져가면 다른 날로'}</small></div>
      {cal && <DragCalendar month={cal.month} date={dragDate} hover={cal.hover} />}
    </div>}
    {/* While a time is moved: which to-do (team colour, title, team), its whole range on its day, and how long it is. */}
    {stretch && (() => {
      const f = gripFields(stretch), info = gripInfo(f), team = db.teams.find(x => x.id === stretch.todo.teamId);
      const where = stretch.place.days > 0 ? `+${stretch.place.days}일 · 다음 날로 넘어갔어요` : stretch.place.days < 0 ? `${stretch.place.days}일 · 전날로` : stretch.place.half ? '오후' : '오전';
      const doing = stretch.sprouted ? '끝 시간 정하는 중 (시작은 그대로)' : stretch.mode === 'move' ? (stretch.noEnd && !stretch.moved ? '꾹 누르면 끝 시간' : '통째로 옮기는 중') : stretch.mode === 'start' ? '시작만' : '끝 늘리는 중';
      return <div className={'clock-stretch-label' + (flashing?.kind === 'day' ? ' new-day' : '')} key={flashing?.kind === 'day' ? flashing.at : 'label'} role="status">
        <span className="clock-stretch-title" style={{ '--team': team?.color || 'var(--accent)' }}><i aria-hidden="true" />{compactTitle(stretch.todo.title, 26)}{team && <em>{team.name}</em>}</span>
        <b><span className="clock-stretch-date">{dateLabel(f.date)}</span> {info.range}</b>
        <small>{[info.length, where, doing].filter(Boolean).join(' · ')}</small>
      </div>;
    })()}
    <section className="clock-card" aria-label="날짜와 시계">
      <div className="clock-dials">{HALVES.map(dial)}</div>
    </section>
    {pendingTodo ? <div role="status" className="clock-toast clock-pending"><span>{compactTitle(pendingTodo.title, 24)}</span><small>시계를 눌러 시간 배정</small><button aria-label="배정 취소" onClick={() => setPending('')}>×</button></div>
      : notice && <div role="status" className="clock-toast">{notice}</div>}
  </div>;
}
