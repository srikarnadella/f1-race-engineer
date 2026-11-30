const test = require('node:test');
const assert = require('node:assert');
const { openStore } = require('../src/data/store');
const { battles } = require('../src/data/battles');

// Battles after the race (docs/superpowers/plans/2026-11-29-04-battle-summary.md): every car you were within a second of
// at the line for two laps or more, with passes each way and how it ended.
// rows: { [carIdx]: [{ gap, pos, pit, sc }] } per lap from lap 1; gap = seconds behind the leader (null: not sent).
function race(rows, events = []) {
  const s = openStore(':memory:');
  const cap = s.db.prepare("INSERT INTO capture (name) VALUES ('live') RETURNING capture_id").get().capture_id;
  const sid = s.db.prepare(`INSERT INTO session (session_uid, capture_id, track_id, track, session_type, session_name, is_race, total_laps, player_car_idx, started_at_ms, ended_at_ms, official)
    VALUES ('1', ?, 17, 'Interlagos', 15, 'Race', 1, 10, 0, 1, 2, 1)`).run(cap).lastInsertRowid;
  for (const [idx, laps] of Object.entries(rows)) {
    s.db.prepare('INSERT INTO car (session_id, car_idx, driver, is_player) VALUES (?, ?, ?, ?)').run(sid, Number(idx), ['YOU', 'NORRIS', 'LEADER', 'ALONSO'][idx], idx === '0' ? 1 : 0);
    laps.forEach((l, i) => s.db.prepare('INSERT INTO lap (session_id, car_idx, lap_num, lap_ms, valid, pit, neutralised, compound, position, gap_to_leader_ms) VALUES (?, ?, ?, 80000, 1, ?, ?, 17, ?, ?)')
      .run(sid, Number(idx), i + 1, l.pit ? 1 : 0, l.sc ? 1 : 0, l.pos, l.gap == null ? null : Math.round(l.gap * 1000)));
  }
  events.forEach((e, k) => s.db.prepare("INSERT INTO event (session_id, session_time_s, lap_num, code, description, car_idx, other_car_idx) VALUES (?, ?, ?, 'OVTK', 'Overtake', ?, ?)").run(sid, k, e.lap, e.by, e.on));
  return { db: s.db, sid };
}
const lapsOf = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
const leader = lapsOf(10, () => ({ gap: 0, pos: 1 }));

test('battles: a fight with a pass each way, a lap with no gap inside it, and you pulling away at the end', () => {
  // You run 10 s behind the leader. NORRIS: lap 1 (the start) close, then 0.5 s behind, no gap sent, 0.3 s ahead after passing
  // you, 0.4 s behind after you take it back, then 3 s back.
  const me = lapsOf(10, () => ({ gap: 10, pos: 3 }));
  const nor = lapsOf(10, (n) => ({ 1: { gap: 10.2, pos: 4 }, 2: { gap: 10.5, pos: 4 }, 3: { gap: null, pos: 4 }, 4: { gap: 9.7, pos: 2 }, 5: { gap: 10.4, pos: 4 } }[n] || { gap: 13, pos: 4 }));
  me[3].pos = 3;
  const { db, sid } = race({ 0: me, 1: nor, 2: leader }, [{ lap: 4, by: 1, on: 0 }, { lap: 5, by: 0, on: 1 }]);
  const [b, ...rest] = battles(db, sid).battles;
  assert.strictEqual(rest.length, 0);
  assert.deepStrictEqual(b, { driver: 'NORRIS', carIdx: 1, side: 'both', fromLap: 2, toLap: 5, laps: 3, closestMs: 300, passesMade: 1, passesLost: 1, endedAhead: true, ended: 'pulled away' });
});

test('battles: a pass on a pit lap is not a pass, a fight to the last lap ended at the flag, and safety-car laps are not fighting', () => {
  const me = lapsOf(10, () => ({ gap: 10, pos: 3 }));
  const alo = lapsOf(10, (n) => (n >= 7 ? { gap: 10.6, pos: 4, pit: n === 8 } : n <= 3 ? { gap: 10.3, pos: 4, sc: true } : { gap: 15, pos: 4 }));
  me.forEach((l, i) => { if (i < 3) l.sc = true; });
  const { db, sid } = race({ 0: me, 3: alo, 2: leader }, [{ lap: 8, by: 0, on: 3 }]);
  const all = battles(db, sid).battles;
  assert.strictEqual(all.length, 1, JSON.stringify(all));
  assert.deepStrictEqual([all[0].driver, all[0].fromLap, all[0].toLap, all[0].passesMade, all[0].ended], ['ALONSO', 7, 10, 0, 'flag']);
});

test('battles: nobody within a second for two laps is no battles', () => {
  const me = lapsOf(10, () => ({ gap: 10, pos: 3 }));
  const { db, sid } = race({ 0: me, 1: lapsOf(10, (n) => ({ gap: n === 5 ? 10.5 : 14, pos: 4 })), 2: leader });
  assert.deepStrictEqual(battles(db, sid).battles, []);
});
