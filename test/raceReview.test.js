const test = require('node:test');
const assert = require('node:assert');
const { openStore } = require('../src/data/store');
const { planVsActual, radioScorecard, homework } = require('../src/data/raceReview');

// After the race (docs/superpowers/plans/2026-11-29-06-after-the-race.md): the plan against the stops you made, what the
// radio said, and three things to work on - read from race.db.
// cars: { [idx]: { name, laps: [{ pos, pit, c, ms, s }] } } from lap 1; radio: [{ lap, topic, sev, msg, t }]; calls: [{ lap, action, kind }]
function race({ cars, radio = [], calls = [], issues = [], total = 25 }) {
  const s = openStore(':memory:');
  const cap = s.db.prepare("INSERT INTO capture (name) VALUES ('live') RETURNING capture_id").get().capture_id;
  const sid = s.db.prepare(`INSERT INTO session (session_uid, capture_id, track_id, track, session_type, session_name, is_race, total_laps, player_car_idx, started_at_ms, ended_at_ms, official)
    VALUES ('1', ?, 17, 'Interlagos', 15, 'Race', 1, ?, 0, 1, 2, 1)`).run(cap, total).lastInsertRowid;
  for (const [idx, car] of Object.entries(cars)) {
    s.db.prepare('INSERT INTO car (session_id, car_idx, driver, is_player) VALUES (?, ?, ?, ?)').run(sid, Number(idx), car.name, idx === '0' ? 1 : 0);
    car.laps.forEach((l, i) => s.db.prepare('INSERT INTO lap (session_id, car_idx, lap_num, lap_ms, s1_ms, s2_ms, s3_ms, valid, pit, neutralised, compound, position) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 0, ?, ?)')
      .run(sid, Number(idx), i + 1, l.ms || 72000, (l.s || [20000, 32000, 20000])[0], (l.s || [20000, 32000, 20000])[1], (l.s || [20000, 32000, 20000])[2], l.pit ? 1 : 0, l.c ?? 16, l.pos));
    // Stints from the compound changes after a pit lap.
    let st = null;
    const stints = [];
    car.laps.forEach((l, i) => {
      if (!st || (l.c ?? 16) !== st.c) stints.push((st = { c: l.c ?? 16, from: i + 1, to: i + 1 }));
      else st.to = i + 1;
    });
    stints.forEach((x, k) => s.db.prepare('INSERT INTO stint VALUES (?, ?, ?, ?, ?, ?)').run(sid, Number(idx), k + 1, x.c, x.from, x.to));
  }
  radio.forEach((r, k) => s.db.prepare('INSERT INTO radio_message VALUES (?, ?, ?, ?, ?, ?, ?)').run(sid, k + 1, r.t ?? k, r.lap, r.topic, r.sev || 'info', r.msg || r.topic));
  calls.forEach((c, k) => s.db.prepare('INSERT INTO engineer_call VALUES (?, ?, ?, ?, ?, ?, ?)').run(sid, k + 1, k, c.lap, c.action, c.kind, null));
  issues.forEach((x, k) => s.db.prepare('INSERT INTO corner_issue (session_id, session_time_s, lap_num, distance_m, kind) VALUES (?, ?, ?, ?, ?)').run(sid, k, x.lap, x.atM, x.kind));
  return { db: s.db, sid, store: s };
}
const laps = (n, f) => Array.from({ length: n }, (_, i) => f(i + 1));
// Interlagos 20 Nov: P7 on softs, boxed lap 9 (in) / 10 (out) onto hards, P4 two laps later; plan said lap 11.
const me = laps(25, (n) => ({ pos: n <= 8 ? 7 : n <= 11 ? 9 : 4, pit: n === 9 || n === 10, c: n <= 9 ? 16 : 18 }));
const plan = { lap: 1, topic: 'race-plan', msg: 'Plan, 1 stop: Soft 11 laps, Medium 14 - box end of lap 11 (2 stops ~14s slower)' };

test('review: the plan read back from the radio, your stop against it, and the places it made', () => {
  const { db, sid } = race({ cars: { 0: { name: 'YOU', laps: me } }, radio: [plan] });
  const r = planVsActual(db, sid);
  assert.deepStrictEqual(r.plan, { text: '1 stop: Soft 11 laps, Medium 14 - box end of lap 11', boxLaps: [11], compounds: [16, 17], chosen: false });
  assert.deepStrictEqual(r.stops, [{ lap: 9, from: 16, to: 18, positionBefore: 7, positionAfter: 4, called: 'none' }]);
  assert.strictEqual(r.verdict, 'You boxed on lap 9, two laps before the plan, and gained 3 places');
});

test('review: a stop the engineer called or counted down says so; "Your plan" is read as your pick', () => {
  const { db, sid } = race({ cars: { 0: { name: 'YOU', laps: me } }, radio: [{ ...plan, msg: 'Your plan, 1 stop: Soft 9 laps, Hard 16 - box end of lap 9' }, { lap: 8, topic: 'pit-window', msg: 'Box next lap - rejoin P8 on hards' }] });
  const r = planVsActual(db, sid);
  assert.strictEqual(r.plan.chosen, true);
  assert.strictEqual(r.stops[0].called, 'countdown');
  assert.strictEqual(r.verdict, 'You boxed on lap 9, as planned, and gained 3 places');
  const boxed = race({ cars: { 0: { name: 'YOU', laps: me } }, radio: [plan], calls: [{ lap: 9, action: 'BOX', kind: 'cover' }] });
  assert.strictEqual(planVsActual(boxed.db, boxed.sid).stops[0].called, 'BOX');
});

test('review: the cars your stop undercut - just ahead before it, behind you once they had stopped too', () => {
  const ahead = laps(25, (n) => ({ pos: n <= 8 ? 6 : n <= 11 ? 4 : 5, pit: n === 11 || n === 12, c: n <= 11 ? 16 : 17 }));
  const { db, sid } = race({ cars: { 0: { name: 'YOU', laps: me }, 1: { name: 'STROLL', laps: ahead } }, radio: [plan] });
  assert.deepStrictEqual(planVsActual(db, sid).undercuts, [{ lap: 9, target: 'STROLL' }]);
});

test('review: no plan, and no stop, are said plainly', () => {
  const none = race({ cars: { 0: { name: 'YOU', laps: laps(8, () => ({ pos: 3, c: 16 })) } }, total: 8 });
  const r = planVsActual(none.db, none.sid);
  assert.strictEqual(r.plan, null);
  assert.deepStrictEqual(r.stops, []);
  assert.strictEqual(r.verdict, 'No plan was made for this race, and you made no stop');
});

test('review: places are counted once the cars around you have stopped too, not while they are still out (Interlagos: "lost 7" mid-cycle)', () => {
  // You P5 stop lap 9 and drop to P10 while the cars around you are still out; they stop on lap 13 and you end up P3.
  const you = laps(25, (n) => ({ pos: n <= 8 ? 5 : n <= 14 ? 10 : 3, pit: n === 9 || n === 10, c: n <= 9 ? 16 : 18 }));
  const near = (p) => laps(25, (n) => ({ pos: n <= 12 ? p : p + 1, pit: n === 13 || n === 14, c: n <= 13 ? 16 : 17 }));
  const { db, sid } = race({ cars: { 0: { name: 'YOU', laps: you }, 1: { name: 'A', laps: near(4) }, 2: { name: 'B', laps: near(6) } }, radio: [plan] });
  const r = planVsActual(db, sid);
  assert.strictEqual(r.stops[0].positionAfter, 3);
  assert.strictEqual(r.verdict, 'You boxed on lap 9, two laps before the plan, and gained 2 places once the cars around you had stopped');
});

test('radio scorecard: a card rewritten at the same level is heard once; a rise is heard again; churn names the topic', () => {
  const radio = [
    ...[0, 2, 4, 6, 8].map((t) => ({ lap: 3, topic: 'under-attack', sev: 'advisory', msg: `Defend ${t}`, t: 100 + t })),
    { lap: 3, topic: 'ers', sev: 'info', msg: 'Battery', t: 101 },
    { lap: 4, topic: 'ers', sev: 'info', msg: 'Battery 2', t: 160 }, // 59 s later: said again
    { lap: 4, topic: 'yellow', sev: 'advisory', msg: 'Yellow', t: 170 },
    { lap: 4, topic: 'yellow', sev: 'critical', msg: 'Yellow!', t: 172 }, // a rise
  ];
  const { db, sid } = race({ cars: { 0: { name: 'YOU', laps: laps(5, () => ({ pos: 3 })) } }, radio, total: 5 });
  const r = radioScorecard(db, sid);
  assert.strictEqual(r.cards, 9);
  assert.strictEqual(r.heardAll, 5, 'under-attack once, ers twice, yellow twice');
  assert.strictEqual(r.heard, 3, 'key calls (advisory and critical): under-attack, yellow twice');
  assert.deepStrictEqual(r.perLap.map((l) => [l.lap, l.heard, l.rewrites]), [[1, 0, 0], [2, 0, 0], [3, 1, 4], [4, 2, 0], [5, 0, 0]]);
  assert.deepStrictEqual(r.churn[0], { topic: 'under-attack', rewrites: 4 });
  assert.deepStrictEqual(r.busiestLap, { lap: 4, heard: 2 });
  assert.strictEqual(r.quietLaps, 3);
});

test('homework: the sector you lost most in a lap, the corner your car kept doing something at; no item without the laps for it', () => {
  // S2 typically 0.4 s off your best S2; three front locks at 2.27 km.
  const you = laps(12, (n) => ({ pos: 3, c: 16, s: [20000, n === 5 ? 32000 : 32400, 20000] }));
  const { db, sid } = race({ cars: { 0: { name: 'YOU', laps: you } }, total: 12, issues: [{ lap: 4, atM: 2268, kind: 'front_lock' }, { lap: 7, atM: 2275, kind: 'front_lock' }, { lap: 9, atM: 2260, kind: 'front_lock' }, { lap: 9, atM: 900, kind: 'wheelspin' }] });
  assert.deepStrictEqual(homework(db, sid), ['S2: 0.4s a lap off your best S2', 'Front locking at 2.3 km (3 times)']);
  const short = race({ cars: { 0: { name: 'YOU', laps: laps(2, () => ({ pos: 3 })) } }, total: 2 });
  assert.deepStrictEqual(homework(short.db, short.sid), []);
});

test('homework comes back: the store gives the last race\'s homework at a track for the Briefing', () => {
  const you = laps(12, (n) => ({ pos: 3, c: 16, s: [20000, n === 5 ? 32000 : 32400, 20000] }));
  const { store } = race({ cars: { 0: { name: 'YOU', laps: you } }, total: 12 });
  assert.deepStrictEqual(store.lastHomework(17), ['S2: 0.4s a lap off your best S2']);
  assert.deepStrictEqual(store.lastHomework(3), []);
});
