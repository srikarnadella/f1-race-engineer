const test = require('node:test');
const assert = require('node:assert');
const enc = require('../src/sim/encoders');
const { parsePacket } = require('../src/udp/parsePacket');
const { createCarBalanceTracker } = require('../src/state/carBalance');
const { computeAdjustments, batteryTrend } = require('../src/engine/adjustments');

const H = { sessionUID: 1n, sessionTime: 1, frameIdentifier: 1, playerCarIndex: 0 };

test('car setups: differential and brake bias read per car', () => {
  const { data } = parsePacket(enc.encodeCarSetups(H, [{ onThrottle: 65, offThrottle: 50, brakeBias: 57, engineBraking: 40 }]));
  assert.strictEqual(data.cars.length, 22);
  assert.deepStrictEqual(
    [data.cars[0].onThrottle, data.cars[0].offThrottle, data.cars[0].brakeBias, data.cars[0].engineBraking],
    [65, 50, 57, 40],
  );
});

test('motion ex: wheel slip ratio and angle in RL, RR, FL, FR order', () => {
  const { data } = parsePacket(enc.encodeMotionEx(H, { wheelSlipRatio: [0.1, 0.2, -0.3, 0], wheelSlipAngle: [0, 0, 0.15, 0.15] }));
  assert.deepStrictEqual(data.wheelSlipRatio.map((v) => +v.toFixed(2)), [0.1, 0.2, -0.3, 0]);
  assert.deepStrictEqual(data.wheelSlipAngle.map((v) => +v.toFixed(2)), [0, 0, 0.15, 0.15]);
});

// Drives one lap through a single corner: braking from 1000m, released at
// 1100m, back on the power to 1300m. `entry`/`exit` override wheel slip.
function driveCorner(tracker, lapNum, { entrySlip, exitSlip, exitAngle, neutralised = false } = {}) {
  const zero = [0, 0, 0, 0];
  for (let d = 900; d <= 1300; d += 10) {
    const braking = d >= 1000 && d < 1100;
    tracker.update({
      lapData: { lapDistance: d, currentLapNum: lapNum, pitStatus: 0 },
      telemetry: { brake: braking ? 0.9 : 0, throttle: braking ? 0 : 1, speed: braking ? 200 : 150, steer: d > 1100 && d < 1200 ? 0.4 : 0 },
      motionEx: {
        wheelSlipRatio: braking && entrySlip ? entrySlip : !braking && d > 1100 && exitSlip ? exitSlip : zero,
        wheelSlipAngle: !braking && d > 1100 && exitAngle ? exitAngle : [0.02, 0.02, 0.02, 0.02],
      },
      trackLengthM: 5000,
      neutralised,
    });
  }
}

test('balance: a lockup on one lap is noise, on two of three laps it is an issue', () => {
  const t = createCarBalanceTracker();
  driveCorner(t, 5, { entrySlip: [0, 0, -0.6, 0] });
  assert.deepStrictEqual(t.issues(), []);
  driveCorner(t, 6);
  driveCorner(t, 7, { entrySlip: [0, 0, -0.6, 0] });
  assert.deepStrictEqual(t.issues(), [{ corner: 1, distM: 1000, type: 'frontLock', wheel: 'FL', laps: 2 }]);
});

test('balance: a fixed issue ages out even if that corner records nothing new', () => {
  const t = createCarBalanceTracker();
  driveCorner(t, 3, { entrySlip: [0, 0, -0.6, 0] });
  driveCorner(t, 4, { entrySlip: [0, 0, -0.6, 0] });
  assert.strictEqual(t.issues().length, 1);
  // Bias moved - laps 5 and 6 are clean through that corner.
  driveCorner(t, 5);
  driveCorner(t, 6);
  assert.deepStrictEqual(t.issues(), []);
});

test('balance: exit wheelspin and understeer, and nothing learned under a safety car', () => {
  const t = createCarBalanceTracker();
  for (const lap of [1, 2]) driveCorner(t, lap, { exitSlip: [0.6, 0.6, 0, 0] });
  assert.strictEqual(t.issues()[0].type, 'spin');

  const u = createCarBalanceTracker();
  for (const lap of [1, 2]) driveCorner(u, lap, { exitAngle: [0.03, 0.03, 0.15, 0.15] });
  assert.strictEqual(u.issues()[0].type, 'understeer');

  const sc = createCarBalanceTracker();
  for (const lap of [1, 2]) driveCorner(sc, lap, { entrySlip: [-0.6, -0.6, -0.6, -0.6], neutralised: true });
  assert.deepStrictEqual(sc.issues(), []);
});

const player = (ersPct, { mode = 1, bias = 56, diff = 60, history = [] } = {}) => ({
  status: { frontBrakeBias: bias, ersStoreEnergy: (ersPct / 100) * 4e6, ersDeployMode: mode },
  setup: { onThrottle: diff, brakeBias: bias },
  ersHistory: history,
});
const ers = (args) => computeAdjustments({ issues: [], ...args }).suggestions.find((s) => s.kind === 'ers');

test('ERS: attack, defend, harvest, empty it on the last lap', () => {
  assert.match(ers({ player: player(70), gapAheadMs: 800 }).why, /^Attack - 0\.8s to the car ahead, battery ~70%/);
  assert.strictEqual(ers({ player: player(70), gapAheadMs: 800 }).action, 'ERS: Overtake');
  // Already in Overtake: nothing to change.
  assert.strictEqual(ers({ player: player(70, { mode: 3 }), gapAheadMs: 800 }), undefined);
  assert.strictEqual(ers({ player: player(30), gapAheadMs: 800 }).action, 'ERS: Medium');
  assert.match(ers({ player: player(50), gapBehindMs: 600 }).why, /^Defend/);
  assert.match(ers({ player: player(40), lapsLeft: 0.8 }).radio, /Last lap - empty the battery/);
  // 1.1 laps left is the end of the lap before: it's the last lap next, not now (Barcelona lap 22 of 23 said "Last lap").
  assert.match(ers({ player: player(40), lapsLeft: 1.1 }).radio, /^Last lap next - /);
  assert.match(ers({ player: player(60), neutralised: 'VSC' }).radio, /VSC - ERS to None and recharge/);
});

test('balance: changing the setting forgets the laps driven before it', () => {
  const t = createCarBalanceTracker();
  driveCorner(t, 3, { exitSlip: [0.6, 0.6, 0, 0], entrySlip: [0, 0, -0.6, 0] });
  driveCorner(t, 4, { exitSlip: [0.6, 0.6, 0, 0], entrySlip: [0, 0, -0.6, 0] });
  assert.deepStrictEqual(t.issues().map((i) => i.type).sort(), ['frontLock', 'spin']);
  t.forget(['spin', 'understeer']); // diff changed
  assert.deepStrictEqual(t.issues().map((i) => i.type), ['frontLock']);
});

test('ERS: a draining battery that will not last to the flag', () => {
  const history = [{ lapNum: 10, energyJ: 2.8e6 }, { lapNum: 11, energyJ: 2.4e6 }]; // -10%/lap
  assert.strictEqual(batteryTrend(history), -10);
  const s = ers({ player: player(60, { mode: 2, history }), lapsLeft: 12 });
  assert.strictEqual(s.action, 'ERS: Medium');
  assert.match(s.why, /Dropping 10%\/lap - empty in ~6 laps/);
  // Enough battery for the laps that are left: no call.
  assert.strictEqual(ers({ player: player(60, { mode: 2, history }), lapsLeft: 4 }), undefined);
  // A lap that ended under the VSC (recharging) isn't a deployment trend.
  assert.strictEqual(batteryTrend([...history, { lapNum: 12, energyJ: 3.2e6, neutralised: true }]), -10);
});

test('balance suggestions: which way to move bias and diff, and by how much', () => {
  const issue = (corner, type, wheel = null) => ({ corner, distM: corner * 1000, type, wheel, laps: 2 });
  const sugg = (issues) => computeAdjustments({ player: player(60), issues }).suggestions;
  assert.deepStrictEqual(sugg([issue(2, 'frontLock', 'FL')]).map((s) => [s.action, s.where]), [['Bias 56 → 54%', 'Corner 2 (2.0 km)']]);
  assert.strictEqual(sugg([issue(4, 'rearLock', 'Rears')])[0].action, 'Bias 56 → 58%');
  assert.strictEqual(sugg([issue(1, 'spin')])[0].action, 'Diff 60 → 65%');
  assert.strictEqual(sugg([issue(3, 'understeer')])[0].action, 'Diff 60 → 55%');
  // One corner wants less diff, another more: both are marked per-corner.
  const mixed = sugg([issue(1, 'spin'), issue(3, 'understeer')]);
  assert.deepStrictEqual(mixed.map((s) => s.where), ['Corner 1 (1.0 km) exit only', 'Corner 3 (3.0 km) exit only']);
  // Front locking everywhere: move the base bias once instead of per corner.
  const all = sugg([issue(1, 'frontLock'), issue(2, 'frontLock'), issue(5, 'frontLock')]);
  assert.deepStrictEqual(all.map((s) => s.action), ['Base bias 56 → 55%']);
});

test('ERS: low battery is judged at the line, not on the swing inside a lap (Boost <-> save every 10-20 s at Barcelona)', () => {
  // 2026: the store drains on every straight and refills in the corners.
  const atLine = (pct) => [{ lapNum: 10, energyJ: (pct / 100) * 4e6 }];
  const midLapDip = ers({ player: player(15, { history: atLine(50) }), gapBehindMs: 600 });
  assert.match(midLapDip.why, /^Defend/, 'started the lap at 50%: a dip on a straight is not a flat battery');
  const lowAtLine = ers({ player: player(30, { history: atLine(15) }), gapBehindMs: 600 });
  assert.match(lowAtLine.radio, /^Battery low/, 'started the lap at 15%');
  assert.strictEqual(ers({ player: player(60, { history: atLine(15) }), gapAheadMs: 800 }).action, 'ERS: Medium', 'attack waits for a charge, judged at the line too');
});

const atLineOf = (pct, extra = {}) => [{ lapNum: 10, energyJ: (pct / 100) * 4e6, ...extra }];

test('ERS: after a stop or a VSC the line figure is stale - the battery charged since (Silverstone, 19 Oct 2026)', () => {
  // Out of the pits on 90%: "Battery low, battery ~90%" was on screen.
  assert.match(ers({ player: player(90, { history: atLineOf(15, { pit: true }) }), gapBehindMs: 600 }).why, /^Defend/);
  // Restart after a VSC on 90%: "harvest this lap in Medium" was.
  assert.strictEqual(ers({ player: player(90, { history: atLineOf(15, { neutralised: true }) }), gapAheadMs: 800 }).action, 'ERS: Overtake');
});

test('ERS: "low" and "harvest" quote the battery at the line, the figure they are judged on', () => {
  assert.strictEqual(ers({ player: player(50, { history: atLineOf(15) }), gapBehindMs: 600 }).radio, 'Battery low, ~15% at the line - save it for the main straight to defend');
  assert.strictEqual(ers({ player: player(60, { history: atLineOf(15) }), gapAheadMs: 800 }).radio, 'Battery ~15% at the line - harvest this lap in Medium, attack on the next');
});

test('ERS: no "harvest this lap" while Overtake mode is ready - the battle card says use it', () => {
  const p = { ...player(30, { history: atLineOf(15) }), telemetry2: { overtakeAvailable: true } };
  assert.strictEqual(ers({ player: p, gapAheadMs: 800 }), undefined);
});

test('ERS: a battery that runs out this lap, in words', () => {
  // -25%/lap; laps of battery are counted from the line figure (20% here, then 50%).
  // "empty in ~0 laps - None for a sector to save it" in the Silverstone sprint.
  const low = [{ lapNum: 10, energyJ: 1.8e6 }, { lapNum: 11, energyJ: 0.8e6 }];
  const half = [{ lapNum: 10, energyJ: 3.0e6 }, { lapNum: 11, energyJ: 2.0e6 }];
  assert.strictEqual(ers({ player: player(20, { mode: 1, history: low }), lapsLeft: 5 }).radio, 'Battery dropping 25% a lap, empty this lap - ERS to None for a sector to save it');
  assert.strictEqual(ers({ player: player(60, { mode: 2, history: half }), lapsLeft: 5 }).radio, 'Battery dropping 25% a lap, empty in ~2 laps - ERS to Medium to save it');
});

test('ERS: laps of battery hold still inside a lap - the live store swings (Interlagos lap 3: ~4 -> 3 -> 2 -> 4 -> 1 in 25 s)', () => {
  const history = [{ lapNum: 2, energyJ: 2.44e6 }, { lapNum: 3, energyJ: 2.0e6 }]; // -11%/lap, 50% at the line
  const said = [60, 35, 20, 45, 12].map((live) => ers({ player: player(live, { history }), lapsLeft: 20 }).radio);
  assert.deepStrictEqual(new Set(said).size, 1, said.join(' | '));
  assert.match(said[0], /empty in ~4 laps/);
});

test('ERS: no drain trend across a pit lap - the store charges in the pit lane (Silverstone, "dropping 41% a lap" after the stop)', () => {
  assert.strictEqual(batteryTrend([{ lapNum: 9, energyJ: 3.0e6 }, { lapNum: 10, energyJ: 1.4e6, pit: true }]), null);
  assert.strictEqual(batteryTrend([{ lapNum: 9, energyJ: 3.0e6 }, { lapNum: 10, energyJ: 1.4e6, pit: true }, { lapNum: 11, energyJ: 1.0e6 }]), -10);
});

test('ERS and the battle card agree: never "Attack" beside "harvest this lap" (Silverstone, 19 Oct 2026)', () => {
  const { battleCall } = require('../src/analysis/battleCall');
  const { lineBatteryPct } = require('../src/analysis/batteryProjection');
  const atLine = (pct) => [{ lapNum: 10, energyJ: (pct / 100) * 4e6 }];
  for (let line = 0; line <= 100; line += 5) {
    for (const live of [line, Math.min(100, line + 30)]) {
      const p = player(live, { history: atLine(line) });
      const harvest = ers({ player: p, gapAheadMs: 600 });
      const bc = battleCall({ ahead: { name: 'NORRIS', gapTrendMsPerLap: 0, pitStatus: 0 }, gapAheadS: 0.6, battle: { attack: { p: 0.15, level: 'medium' } }, batteryPct: lineBatteryPct(p) });
      assert.ok(!(bc.mode === 'ATTACK' && harvest && harvest.action === 'ERS: Medium'), `line ${line}%, live ${live}%: ${bc.mode} beside "${harvest && harvest.radio}"`);
    }
  }
});
