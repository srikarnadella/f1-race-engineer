const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { createDebrief } = require('../src/engine/debrief');

// Just the FieldModel surface the debrief reads: the player (car 0) and one
// rival, a finished race, and the official result.
function fakeField({ classified, playerTraces = [], rivalTraces = [], sessionType = 15 }) {
  const lapData = (pos) => ({ carPosition: pos, currentLapNum: 3, gridPosition: 4, numPitStops: 1, resultStatus: 3, sector1TimeInMS: 0, sector2TimeInMS: 0 });
  const sh = (s1, s2, s3) => ({ laps: [{ lapMs: s1 + s2 + s3, s1, s2, s3, valid: true }, { lapMs: 99000, s1: 1, s2: 1, s3: 1, valid: false }] });
  const cars = [
    { carIndex: 0, participant: { name: 'ME' }, lapData: lapData(2), status: { visualTyreCompound: 17, tyresAgeLaps: 3, fuelInTank: 5, ersStoreEnergy: 2e6 }, damage: { tyresWear: [10, 10, 10, 10] }, lapHistory: [{ lapNum: 1, lapMs: 80000 }, { lapNum: 2, lapMs: 79000 }], sessionHistory: sh(20000, 30000, 29000) },
    { carIndex: 1, participant: { name: 'RIVAL' }, lapData: lapData(1), status: { visualTyreCompound: 16 }, lapHistory: [{ lapNum: 2, lapMs: 78500 }], sessionHistory: sh(20500, 29500, 28500) },
  ];
  return {
    getGeneration: () => 1,
    getSession: () => ({ sessionType, trackId: 13, totalLaps: 3, trackLength: 5800 }),
    takePlayerLapTraces: () => playerTraces.splice(0),
    takeRivalLapTraces: () => rivalTraces.splice(0),
    playerIndex: () => 0,
    getCar: (i) => cars[i],
    orderedByPosition: () => [cars[1], cars[0]],
    getRecentEvents: () => [],
    getClassification: () => (classified ? { cars: [{ position: 3, gridPosition: 5, points: 15 }, { position: 1, gridPosition: 1, points: 25 }] } : null),
    getLapPositions: () => ({ lapStart: 0, laps: [[4, 1], [3, 1], [2, 1]] }),
  };
}

test('debrief: official result, sector gaps and position chart; saved and reloaded', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debrief-'));
  try {
    const d = createDebrief(fakeField({ classified: true }), { dir });
    d.tick();
    const [s] = d.view().sessions;
    // The Final Classification wins over the live position (P2 on track).
    assert.deepStrictEqual([s.finish, s.grid, s.positionsGained, s.points, s.official], [3, 5, 2, 15, true]);
    // Fastest valid sectors across the field - the invalid 1 ms lap is ignored.
    assert.deepStrictEqual(s.fieldBestSectors.map((x) => [x.ms, x.name]), [[20000, 'You'], [29500, 'RIVAL'], [28500, 'RIVAL']]);
    assert.deepStrictEqual(s.positionChart.cars.find((c) => c.isPlayer).positions, [4, 3, 2]);

    // The classification ends the session, so it's on disk already...
    const files = fs.readdirSync(dir);
    assert.strictEqual(files.length, 1);
    assert.match(files[0], /_Suzuka_Race\.json\.gz$/);
    // ...and a fresh start (no live session yet) brings it back.
    const reloaded = createDebrief(fakeField({ classified: false }), { dir }).view().sessions;
    assert.strictEqual(reloaded.length, 1);
    assert.deepStrictEqual([reloaded[0].finish, reloaded[0].live, reloaded[0].laps.length], [3, false, 1]); // one tick records the newest lap
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('debrief in qualifying: each best is the game best valid lap, not the laps seen in passing (Spa, 20 Oct 2026)', () => {
  // The Field showed LECLERC 1:56.780 against his 1:45.950: the game drops cars on track mid-lap there.
  const f = fakeField({ classified: false, sessionType: 8 });
  f.getCar(1).lapHistory = [{ lapNum: 2, lapMs: 116780 }];
  f.getCar(1).sessionHistory.bestLapNum = 1;
  const d = createDebrief(f);
  d.tick();
  const rival = d.view().sessions[0].field.find((x) => x.name === 'RIVAL');
  assert.strictEqual(rival.bestMs, 78500);
});

test('debrief: every car\'s laps for the head to head, each lap\'s time the sum of its mini-sectors', () => {
  const f = fakeField({ classified: true });
  f.getCar(0).miniSectors = [{ lapNum: 2, splits: [20000, 30000, 29000] }, { lapNum: 3, splits: [20100, 30100, 29100] }];
  f.getCar(1).miniSectors = [{ lapNum: 2, splits: [19900, 29900, 28900] }];
  const d = createDebrief(f);
  d.tick();
  const id = d.view().sessions[0].id;
  const out = d.fieldLaps(id);
  assert.strictEqual(out.trackLength, 5800);
  const me = out.cars.find((c) => c.isPlayer);
  const rival = out.cars.find((c) => c.name === 'RIVAL');
  assert.deepStrictEqual(me.laps.map((l) => [l.lap, l.ms]), [[2, 79000], [3, 79300]]);
  assert.deepStrictEqual(rival.laps, [{ lap: 2, ms: 78700, splits: [19900, 29900, 28900] }]);
  assert.deepStrictEqual([rival.position, rival.carIndex, rival.isPlayer], [1, 1, false]);
  assert.deepStrictEqual(d.fieldLaps('nope'), { error: 'No such session' });
});

test('debrief: nothing is written without a directory', () => {
  const d = createDebrief(fakeField({ classified: true }));
  d.tick();
  d.flush();
  assert.strictEqual(d.view().sessions[0].official, true);
});

test('debrief: your best lap against a rival best lap, kept with the session', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debrief-'));
  // 5.8 km at a steady speed, a point every 2 m: [d, tMs, speed, throttle, brake, steer, gear].
  const trace = (lapNum, kmh, extra = {}) => ({
    lapNum, startedAtLine: true, invalid: false, lapMs: Math.round((5800 / (kmh / 3.6)) * 1000),
    points: Array.from({ length: 2900 }, (_, k) => [k * 2, Math.round(((k * 2) / (kmh / 3.6)) * 1000), kmh, 1, 0, 0, 7]),
    ...extra,
  });
  try {
    const field = fakeField({ classified: false, playerTraces: [trace(2, 264)], rivalTraces: [{ carIndex: 1, ...trace(2, 266) }, { carIndex: 1, ...trace(1, 300) }] });
    const d = createDebrief(field, { dir });
    d.tick();
    const [s] = d.view().sessions;
    const c = d.compare(s.id, null, 'r1');
    // Their lap is the reference: the gap is yours to them (0.6 s slower over 5.8 km).
    assert.strictEqual(c.lapA.rival, 'RIVAL');
    assert.strictEqual(c.lapB.lapNum, 2);
    assert.ok(c.totalS > 0.5 && c.totalS < 0.7, c.totalS);
    assert.deepStrictEqual(c.rivals.map((r) => [r.id, r.name, r.lapNum]), [['r1', 'RIVAL', 2]]); // lap 1 (the start) isn't a best lap
    d.flush();
    const again = createDebrief(fakeField({ classified: false }), { dir });
    assert.strictEqual(again.compare(again.view().sessions.find((x) => !x.live).id, null, 'r1').lapA.rival, 'RIVAL');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('debrief: a rival lap whose trace stops short of the line is not a best lap (Interlagos qualifying, 20 Nov 2026)', () => {
  // Hamilton's "81.483" stopped at 3.9 of 4.3 km, 78.25 s in: the comparison then called a 1.2 s slower lap 0.13 s faster.
  const kmh = 280;
  const full = (lapNum) => ({
    lapNum, startedAtLine: true, invalid: false, lapMs: Math.round((5800 / (kmh / 3.6)) * 1000),
    points: Array.from({ length: 2900 }, (_, k) => [k * 2, Math.round(((k * 2) / (kmh / 3.6)) * 1000), kmh, 1, 0, 0, 7]),
  });
  const cutShort = { ...full(2), points: full(2).points.filter((p) => p[0] <= 5000) };
  // Reaches the line, but its clock says another lap's time.
  const wrongTime = { ...full(2), lapMs: full(2).lapMs - 2000 };
  for (const t of [cutShort, wrongTime]) {
    const d = createDebrief(fakeField({ classified: false, playerTraces: [full(2)], rivalTraces: [{ carIndex: 1, ...t }] }));
    d.tick();
    const c = d.compare(d.view().sessions[0].id, null, 'r1');
    assert.ok(!c.lapA || c.lapA.rival !== 'RIVAL', JSON.stringify(c.rivals)); // no rival lap to compare against
  }
  const d = createDebrief(fakeField({ classified: false, playerTraces: [full(2)], rivalTraces: [{ carIndex: 1, ...full(2) }] }));
  d.tick();
  assert.deepStrictEqual(d.compare(d.view().sessions[0].id, null, 'r1').rivals.map((r) => r.name), ['RIVAL']);
});

test('debrief: the session store keeps the newest 50 on disk (roadmap D5)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debrief-'));
  try {
    // 55 older sessions (named by start time, as saved), plus a stray file that isn't a session.
    for (let k = 0; k < 55; k++) fs.writeFileSync(path.join(dir, `2020-01-01-00-00-${String(k).padStart(2, '0')}_Old_Race.json.gz`), 'x');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'keep me');
    const d = createDebrief(fakeField({ classified: true }), { dir });
    d.tick(); // the classification saves this session
    const sessions = fs.readdirSync(dir).filter((n) => n.endsWith('.json.gz')).sort();
    assert.strictEqual(sessions.length, 50);
    assert.match(sessions[49], /_Suzuka_Race\.json\.gz$/); // the new one is kept
    assert.strictEqual(sessions[0], '2020-01-01-00-00-06_Old_Race.json.gz'); // the six oldest went
    assert.ok(fs.existsSync(path.join(dir, 'notes.txt')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('debrief: every saved session is listed and opens, not just the 10 kept in memory (roadmap G3)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debrief-'));
  try {
    const f = fakeField({ classified: true });
    f.getCar(0).miniSectors = [{ lapNum: 2, splits: [20000, 30000, 29000] }];
    createDebrief(f, { dir }).tick();
    // Eleven more copies, each its own session (id and start time), as twelve races saved over a week.
    const [file] = fs.readdirSync(dir);
    const rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, file))).toString());
    for (let k = 1; k < 12; k++) {
      fs.writeFileSync(path.join(dir, `2026-10-${String(10 + k).padStart(2, '0')}-00-00-00_Suzuka_Race.json.gz`), zlib.gzipSync(JSON.stringify({ ...rec, id: `s${k}`, startedAt: rec.startedAt - k * 864e5 })));
    }
    const d = createDebrief(fakeField({ classified: false }), { dir });
    const inMemory = d.view().sessions.map((s) => s.id);
    const older = d.older().sessions;
    assert.strictEqual(inMemory.length, 10);
    assert.strictEqual(older.length, 2);
    assert.deepStrictEqual(new Set([...inMemory, ...older.map((s) => s.id)]).size, 12);
    // An older session opens like any other, and can be deleted.
    const old = older[older.length - 1];
    assert.strictEqual(old.track, 'Suzuka');
    assert.strictEqual(d.fieldLaps(old.id).cars.find((c) => c.isPlayer).laps[0].ms, 79000);
    assert.deepStrictEqual(d.remove(old.id), { uid: null });
    assert.strictEqual(d.older().sessions.length, 1);
    assert.strictEqual(fs.readdirSync(dir).length, 11);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('debrief: a penalty a flashback undid is not on the record (Barcelona, 17 Oct 2026)', () => {
  // A crash, a stop-go, then a flashback to before it: the race went on without the penalty.
  const f = fakeField({ classified: false });
  let now = 100;
  const events = [];
  f.getSessionTime = () => now;
  f.getRecentEvents = () => events;
  const d = createDebrief(f);
  events.push({ seq: 1, code: 'PENA', vehicleIdx: 0, penaltyType: 0, name: 'Stop-go penalty', lapNum: 3, timeS: 10, sessionTime: 100 });
  d.tick();
  assert.strictEqual(d.current().penalties.length, 1);
  now = 101;
  d.tick();
  assert.strictEqual(d.current().penalties.length, 1, 'still there as time goes on');
  now = 95; // the flashback
  d.tick();
  assert.deepStrictEqual(d.current().penalties, []);
});

test('debrief: removing a session drops it from the list and from disk, and names its race-store session', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debrief-'));
  try {
    const field = { ...fakeField({ classified: true }), getSessionUID: () => 42n };
    const d = createDebrief(field, { dir });
    d.tick(); // the classification ends the session: saved
    const reloaded = createDebrief(fakeField({ classified: false }), { dir });
    const [s] = reloaded.view().sessions;
    assert.deepStrictEqual(reloaded.remove(s.id), { uid: '42' });
    assert.strictEqual(reloaded.view().sessions.length, 0);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    assert.strictEqual(reloaded.remove('nope'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('debrief: leaving a qualifying before its time is up is recorded with the lap and the time left; a race or a session run out is not', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debrief-'));
  try {
    const f = fakeField({ classified: false, sessionType: 8 });
    f.getSession = () => ({ sessionType: 8, trackId: 13, totalLaps: 3, trackLength: 5800, sessionTimeLeft: 552 });
    f.getCar(0).lapData.resultStatus = 7; // retired: the driver left the session
    const d = createDebrief(f, { dir });
    d.tick();
    assert.deepStrictEqual(d.view().sessions[0].leftEarly, { lap: 3, timeLeftS: 552 });
    const r = fakeField({ classified: false });
    r.getCar(0).lapData.resultStatus = 7;
    const dr = createDebrief(r, { dir: fs.mkdtempSync(path.join(os.tmpdir(), 'debrief-')) });
    dr.tick();
    assert.strictEqual(dr.view().sessions[0].leftEarly, null, 'a race has its own result for that');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
