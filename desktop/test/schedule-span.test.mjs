// The schedule card's math: a to-do's span as instants and back, the banner's ticks/snap, and the zoom-in on wobble.
import test from 'node:test';
import assert from 'node:assert/strict';
import { toRange, fromRange, tickStep, snapStep, snap, wobble, HOUR, MIN, DAY } from '../../shared/schedule-span.js';

test('spans round-trip through instants; an end at midnight belongs to the day before', () => {
  const multi = { date: '2026-11-03', endDate: '2026-11-05', startTime: '22:00', endTime: '02:00' };
  assert.deepEqual(fromRange(toRange(multi)), multi);
  const untimed = { date: '2026-11-03', endDate: '2026-11-04', startTime: null, endTime: null };
  assert.deepEqual(fromRange(toRange(untimed)), untimed);
  // One old-style day 22:00–02:00 means into the next morning.
  assert.deepEqual(fromRange(toRange({ date: '2026-11-03', startTime: '22:00', endTime: '02:00' })), { date: '2026-11-03', endDate: '2026-11-04', startTime: '22:00', endTime: '02:00' });
  const r = toRange({ date: '2026-11-03', startTime: '22:00', endTime: '23:00' });
  assert.deepEqual(fromRange({ ...r, end: r.start + 2 * HOUR }), { date: '2026-11-03', endDate: null, startTime: '22:00', endTime: '24:00' });
  assert.deepEqual(fromRange(toRange({ date: '2026-11-03', startTime: '09:00' })), { date: '2026-11-03', endDate: null, startTime: '09:00', endTime: '10:00' });
});

test('the banner: coarser ticks and snapping as it zooms out; quick back-and-forth asks to zoom in', () => {
  assert.deepEqual(tickStep(MIN / 4), { tick: 5 * MIN, label: 30 * MIN });
  assert.equal(tickStep(10 * MIN).label, 12 * HOUR); // 72px apart
  assert.equal(snapStep(MIN / 2), 10 * MIN, 'never finer than 10 minutes');
  assert.equal(snapStep(20 * MIN), 3 * HOUR);
  assert.equal(snapStep(MIN, false), DAY);
  const t = new Date(2026, 10, 3, 10, 7).getTime();
  assert.equal(new Date(snap(t, 15 * MIN)).getMinutes(), 0);
  assert.equal(new Date(snap(new Date(2026, 10, 3, 14).getTime(), DAY)).getDate(), 4);
  let w = { x: 0 };
  w = wobble(w, 10, 0); w = wobble(w, 20, 50); w = wobble(w, 12, 100); assert.equal(w.zoomIn, false, 'one turn is just a correction');
  w = wobble(w, 25, 300); assert.equal(w.zoomIn, true, 'a second quick turn zooms in');
  w = wobble(w, 30, 350); w = wobble(w, 20, 2000); assert.equal(w.zoomIn, false, 'slow turns do not');
});

test('dragging: a handle moves in 10-minute steps and sticks right next to a rounder time; swings zoom in', async () => {
  const { magnet, swing, MIN } = await import('../../shared/schedule-span.js');
  const base = new Date(2026, 10, 7, 14, 0).getTime(), zoom = 3 * MIN; // 3 minutes a pixel: round times every 30 min
  assert.equal(magnet(base + 13 * MIN, zoom), base + 10 * MIN, 'between round times: to 10 minutes, never to the minute');
  assert.equal(magnet(base + 16 * MIN, MIN / 4), base + 20 * MIN, 'zoomed right in: still 10 minutes');
  for (const z of [MIN / 6, MIN / 2, MIN, 3 * MIN]) for (let m = 0; m < 60; m += 1) assert.equal(new Date(magnet(base + m * MIN + 7000, z)).getMinutes() % 10, 0, 'every timed handle position is on a 10-minute mark');
  assert.equal(magnet(base + 13 * MIN + 7000, zoom, false), base + 13 * MIN + 7000, 'days only (no times): unchanged');
  assert.equal(magnet(base + 30 * MIN + 4 * MIN, zoom), base + 30 * MIN, 'a pixel or so from 14:30: sticks to it');
  assert.equal(magnet(base + 30 * MIN + 20 * 1000, zoom), base + 30 * MIN);
  let s = {}, z = false;
  for (const [x, t] of [[0, 0], [20, 50], [0, 120], [20, 200], [0, 280]]) { const r = swing(s, x, t); s = r.state; z = z || r.zoomIn; }
  assert.equal(z, true, 'three quick turns zoom in');
  s = {}; z = false;
  for (const [x, t] of [[0, 0], [20, 50], [0, 900], [20, 1900]]) { const r = swing(s, x, t); s = r.state; z = z || r.zoomIn; }
  assert.equal(z, false, 'slow back-and-forth does not');
  s = {}; z = false;
  for (const [x, t] of [[0, 0], [3, 30], [0, 60], [3, 90], [0, 120]]) { const r = swing(s, x, t); s = r.state; z = z || r.zoomIn; }
  assert.equal(z, false, 'a trembling hand does not');
});
