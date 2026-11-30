const test = require('node:test');
const assert = require('node:assert');
const { openStore } = require('../src/data/store');
const { driverProfile } = require('../src/data/driverProfile');

// The driver profile (docs/superpowers/plans/2026-11-29-01-driver-profile.md): how you drive against the field, from
// every session in race.db, compared only with the cars in the same sessions.
let uid = 0;
// cars: [{ idx, player, laps: [{ ms, compound = 17, wear, pit, neutralised, valid }] }]
function session(db, { track = 'Spa', day = 1, isRace = true, sessionType = 15, cars, events = [], issues = [] }) {
  uid++;
  const cap = db.prepare("INSERT INTO capture (name) VALUES ('live') ON CONFLICT (name) DO UPDATE SET name = name RETURNING capture_id").get().capture_id;
  const at = Date.UTC(2026, 9, day, 18);
  const player = cars.find((c) => c.player).idx;
  const sid = db.prepare(`INSERT INTO session (session_uid, capture_id, track_id, track, session_type, session_name, is_race, total_laps, track_length_m, player_car_idx, started_at_ms, ended_at_ms, official)
    VALUES (?, ?, 0, ?, ?, 'Race', ?, 10, 5000, ?, ?, ?, 1)`).run(String(uid), cap, track, sessionType, isRace ? 1 : 0, player, at, at + 3600e3).lastInsertRowid;
  for (const c of cars) {
    db.prepare('INSERT INTO car (session_id, car_idx, driver, is_player, grid_position, finish_position, laps_completed, num_pit_stops) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
      .run(sid, c.idx, c.player ? 'YOU' : `AI${c.idx}`, c.player ? 1 : 0, c.grid ?? null, c.finish ?? null, c.laps.length);
    c.laps.forEach((l, i) => db.prepare('INSERT INTO lap (session_id, car_idx, lap_num, lap_ms, valid, pit, neutralised, compound, tyre_age, position, num_pit_stops, wear_max_pct) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 5, 0, ?)')
      .run(sid, c.idx, i + 1, l.ms, l.valid === false ? 0 : 1, l.pit ? 1 : 0, l.neutralised ? 1 : 0, l.compound ?? 17, i, l.wear ?? null));
  }
  events.forEach((e, k) => db.prepare('INSERT INTO event (session_id, session_time_s, lap_num, code, description, car_idx, other_car_idx) VALUES (?, ?, ?, ?, ?, ?, ?)').run(sid, k, e.lap, e.code, e.code, e.car, e.other));
  issues.forEach((x, k) => db.prepare('INSERT INTO corner_issue (session_id, session_time_s, lap_num, distance_m, kind) VALUES (?, ?, ?, ?, ?)').run(sid, k, x.lap, x.atM, x.kind));
  return sid;
}
// Laps 2..n around `ms` alternating by ±swing, a 200 s lap 1, and a 200 s pit lap and safety-car lap that must not count.
function laps(ms, { swing = 0, wear = 2, n = 10, compound = 17, junk = true } = {}) {
  return Array.from({ length: n }, (_, i) => {
    const lap = i + 1;
    if (lap === 1) return { ms: 200000, wear: 0, compound };
    if (junk && lap === 5) return { ms: 200000, pit: true, wear: 4 * wear, compound };
    if (junk && lap === 6) return { ms: 200000, neutralised: true, wear: 5 * wear, compound };
    return { ms: ms + (lap % 2 ? swing : -swing), wear: i * wear, compound };
  });
}
const field = (base, opts = {}) => [1, 2, 3].map((idx) => ({ idx, laps: laps(base, { swing: 100, ...opts }) }));
const store = () => openStore(':memory:');

test('profile: race pace against the field in the same sessions, the median over races, with pit, safety-car and lap-1 laps left out', () => {
  const s = store();
  session(s.db, { track: 'Spa', day: 1, cars: [{ idx: 0, player: true, laps: laps(90450) }, ...field(90000, { swing: 0 })] });
  session(s.db, { track: 'Monza', day: 2, cars: [{ idx: 0, player: true, laps: laps(89550) }, ...field(90000, { swing: 0 })] });
  const p = driverProfile(s.db);
  assert.strictEqual(p.races, 2);
  assert.ok(Math.abs(p.pace.vsFieldPct) < 0.05, `median of +0.5 and -0.5: ${p.pace.vsFieldPct}`);
  assert.deepStrictEqual(p.pace.byTrack.map((t) => [t.track, t.vsFieldPct]).sort(), [['Monza', -0.5], ['Spa', 0.5]]);
  assert.strictEqual(p.pace.trend.length, 2);
});

test('profile: consistency is the lap-time spread against the AI\'s in the same races', () => {
  const s = store();
  session(s.db, { cars: [{ idx: 0, player: true, laps: laps(90000, { swing: 300 }) }, ...field(90000)] });
  const p = driverProfile(s.db);
  assert.ok(p.consistency.yourSpreadPct > p.consistency.fieldSpreadPct, JSON.stringify(p.consistency));
  assert.ok(p.consistency.yourSpreadPct < 1, 'the 200 s laps were left out');
});

test('profile: tyre wear a lap on each compound, yours against the field\'s', () => {
  const s = store();
  session(s.db, { cars: [{ idx: 0, player: true, laps: laps(90000, { wear: 3 }) }, ...field(90000, { wear: 2 })] });
  const p = driverProfile(s.db);
  assert.deepStrictEqual(p.tyres.byCompound, [{ compound: 17, races: 1, yourWearPerLap: 3, fieldWearPerLap: 2 }]);
});

test('profile: qualifying sessions are not races, and an empty store says so without failing', () => {
  const s = store();
  assert.strictEqual(driverProfile(s.db).races, 0);
  assert.strictEqual(driverProfile(s.db).pace.vsFieldPct, null);
  session(s.db, { isRace: false, sessionType: 8, cars: [{ idx: 0, player: true, laps: laps(90000) }, ...field(90000)] });
  const p = driverProfile(s.db);
  assert.strictEqual(p.races, 0);
  assert.strictEqual(p.sessions, 1);
});

test('profile: wet laps stay out of dry pace', () => {
  const s = store();
  session(s.db, { cars: [{ idx: 0, player: true, laps: laps(95000, { compound: 7 }) }, ...field(90000)] });
  assert.strictEqual(driverProfile(s.db).pace.vsFieldPct, null);
});

test('profile: passes made and lost, from the overtakes in each race', () => {
  const s = store();
  session(s.db, { cars: [{ idx: 0, player: true, laps: laps(90000) }, ...field(90000)], events: [{ lap: 3, code: 'OVTK', car: 0, other: 1 }, { lap: 4, code: 'OVTK', car: 0, other: 2 }, { lap: 7, code: 'OVTK', car: 3, other: 0 }, { lap: 8, code: 'OVTK', car: 1, other: 2 }] });
  assert.deepStrictEqual(driverProfile(s.db).racecraft, { races: 1, passesMade: 2, passesLost: 1 });
});

test('profile: corner habits per 10 clean laps, the worst corner named, and a thing to work on', () => {
  const s = store();
  const twenty = { junk: false, n: 11 }; // 10 clean laps a race
  session(s.db, { day: 1, cars: [{ idx: 0, player: true, laps: laps(90000, twenty) }, ...field(90000, twenty)], issues: [{ lap: 3, atM: 1200, kind: 'front_lock' }, { lap: 5, atM: 1210, kind: 'front_lock' }] });
  session(s.db, { day: 2, cars: [{ idx: 0, player: true, laps: laps(90000, twenty) }, ...field(90000, twenty)], issues: [{ lap: 4, atM: 3000, kind: 'front_lock' }] });
  const p = driverProfile(s.db);
  assert.strictEqual(p.habits.laps, 20);
  assert.strictEqual(p.habits.per10Laps.front_lock, 1.5);
  assert.deepStrictEqual(p.habits.worstCorners[0], { track: 'Spa', distanceM: 1200, kind: 'front_lock', count: 2 });
  assert.ok(p.workOn.some((x) => /^Front locking: 1\.5 every 10 laps, most at Spa 1\.2 km$/.test(x)), JSON.stringify(p.workOn));
});

test('profile: wet pace needs five wet laps of yours', () => {
  const s = store();
  session(s.db, { cars: [{ idx: 0, player: true, laps: laps(95000, { compound: 7, n: 5, junk: false }) }, ...field(94000, { compound: 7, n: 5, junk: false })] });
  assert.strictEqual(driverProfile(s.db).wet.vsFieldPct, null);
  session(s.db, { day: 2, cars: [{ idx: 0, player: true, laps: laps(95000, { compound: 7, n: 8, junk: false }) }, ...field(94000, { compound: 7, n: 8, junk: false, swing: 0 })] });
  assert.ok(driverProfile(s.db).wet.vsFieldPct > 1);
});

test('profile: strengths and things to work on need two races, biggest first', () => {
  const s = store();
  const quick = { idx: 0, player: true, grid: 6, laps: laps(89190) }; // 0.9% quicker
  session(s.db, { day: 1, cars: [quick, ...field(90000, { swing: 0 })] });
  assert.deepStrictEqual(driverProfile(s.db).strengths, [], 'one race is not enough');
  session(s.db, { day: 2, cars: [quick, ...field(90000, { swing: 0 })] });
  const p = driverProfile(s.db);
  assert.strictEqual(p.starts.avgGained, 1);
  assert.match(p.strengths[0], /^Race pace: 0\.9% quicker than the field$/);
  assert.ok(p.strengths.includes('Starts: 1 place gained on average on lap 1'), JSON.stringify(p.strengths));
  assert.ok(p.strengths.length <= 3 && p.workOn.length <= 3);
});

test('profile: a pass is the last swap with a car on a lap, not on lap 1, a pit lap or a safety-car lap (Interlagos: 40 "passes" in one race)', () => {
  const s = store();
  session(s.db, {
    cars: [{ idx: 0, player: true, laps: laps(90000) }, ...field(90000)],
    events: [
      { lap: 1, code: 'OVTK', car: 0, other: 3 }, // the start: counted in starts
      { lap: 3, code: 'OVTK', car: 0, other: 1 }, { lap: 3, code: 'OVTK', car: 1, other: 0 }, { lap: 3, code: 'OVTK', car: 0, other: 1 }, // side by side: one pass
      { lap: 5, code: 'OVTK', car: 2, other: 0 }, // your pit lap
      { lap: 6, code: 'OVTK', car: 0, other: 2 }, // safety-car lap
      { lap: 7, code: 'OVTK', car: 2, other: 0 }, { lap: 7, code: 'OVTK', car: 0, other: 2 }, // lost and taken back: nothing
    ],
  });
  assert.deepStrictEqual(driverProfile(s.db).racecraft, { races: 1, passesMade: 1, passesLost: 0 });
});
