const test = require('node:test');
const assert = require('node:assert');
const { auditCalls } = require('../src/analysis/callsAudit');

// The calls audit (roadmap A2): after the race, each call is graded against
// what then happened, on the lap dataset's rows. A call claims something, and
// is right or wrong by the one thing it claims:
//   PUSH (tyres OK)     the tyres hold: no two green laps in a row 1.5 s+ off the pace before
//   HOLD manage tyres   the cliff is near: a lap 1.5 s+ off within 3 laps after
//   BOX damage          the damage costs more to the flag than a stop does
//   BOX safety car/VSC  the stop costs less than one under green
//   BOX weather         the tyre it called for is quicker over the 3 laps after
// Following the rules (in the pits, under a safety car, a penalty) isn't graded.

const PACE = 80000;

// A race of `cars` cars, `totalLaps` laps, everyone at PACE. `player(lap)`
// overrides the player's (car 0) lap; `field(car, lap)` anyone else's.
function race({ cars = 5, totalLaps = 20, player = () => ({}), field = () => ({}) } = {}) {
  const rows = [];
  for (let c = 0; c < cars; c++) {
    for (let lap = 1; lap <= totalLaps; lap++) {
      rows.push({ raceId: 'r', totalLaps, carIndex: c, isPlayer: c === 0, lapNum: lap, lapMs: PACE, pit: false, neutralised: false, compound: 17, tyreAge: lap - 1, ...(c === 0 ? player(lap) : field(c, lap)) });
    }
  }
  return rows;
}

const call = (lapNum, action, kind) => ({ lapNum, action, kind, reason: '' });
const only = (laps, calls) => auditCalls(calls, laps).calls;

test('calls audit: PUSH is right while the tyres hold', () => {
  const [c] = only(race({ player: (lap) => ({ lapMs: PACE + 100 * lap }) }), [call(1, 'PUSH', 'ok')]);
  assert.strictEqual(c.verdict, 'right', c.why);
});

test('calls audit: PUSH is wrong when two green laps in a row fall 1.5 s off the pace before', () => {
  const [c] = only(race({ player: (lap) => ({ lapMs: lap >= 12 ? PACE + 2000 : PACE }) }), [call(1, 'PUSH', 'ok')]);
  assert.strictEqual(c.verdict, 'wrong');
  assert.match(c.why, /lap 12/);
});

test('calls audit: two slow laps that come back to pace on the same tyres were a fight, not the tyres (Spa, 20 Oct 2026)', () => {
  // Laps 13-14 ~2.5 s off while wheel to wheel with HADJAR and VERSTAPPEN, then lap 15 quicker than before.
  const [c] = only(race({ totalLaps: 15, player: (lap) => ({ lapMs: lap === 13 || lap === 14 ? PACE + 2500 : PACE }) }), [call(8, 'PUSH', 'ok')]);
  assert.notStrictEqual(c.verdict, 'wrong', c.why);
});

test('calls audit: one slow lap (traffic, a mistake) does not make PUSH wrong', () => {
  const [c] = only(race({ player: (lap) => ({ lapMs: lap === 12 ? PACE + 3000 : PACE }) }), [call(1, 'PUSH', 'ok')]);
  assert.strictEqual(c.verdict, 'right', c.why);
});

test('calls audit: a call answers only for its own laps, up to the next call', () => {
  const laps = race({ player: (lap) => ({ lapMs: lap >= 12 ? PACE + 2000 : PACE }) });
  const [push, hold] = only(laps, [call(1, 'PUSH', 'ok'), call(11, 'HOLD', 'tyres')]);
  assert.strictEqual(push.verdict, 'right', push.why);
  assert.strictEqual(hold.verdict, 'right', hold.why);
});

test('calls audit: pit laps, neutralised laps and a new set are not judged against the old best', () => {
  // Stop on laps 8-9, a safety car 10-11, and a harder, slower set after.
  const [c] = only(race({
    player: (lap) => ({
      lapMs: lap <= 7 ? PACE : lap <= 11 ? PACE + 20000 : PACE + 1600,
      pit: lap === 8 || lap === 9,
      neutralised: lap === 10 || lap === 11,
      compound: lap >= 9 ? 18 : 17,
    }),
  }), [call(1, 'PUSH', 'ok')]);
  assert.strictEqual(c.verdict, 'right', c.why);
});

test('calls audit: PUSH with no green lap after it cannot be judged', () => {
  const [c] = only(race({ totalLaps: 3, player: () => ({ neutralised: true }) }), [call(1, 'PUSH', 'ok')]);
  assert.strictEqual(c.verdict, 'unclear');
});

test('calls audit: HOLD for the tyres is wrong when three more green laps on the set stay on pace', () => {
  const [c] = only(race(), [call(5, 'HOLD', 'tyres')]);
  assert.strictEqual(c.verdict, 'wrong');
});

test('calls audit: following the rules is not graded', () => {
  const graded = only(race(), ['pit', 'neutralised', 'red-flag', 'penalty', 'too-late'].map((k, i) => call(i + 1, 'HOLD', k)));
  assert.deepStrictEqual(graded.map((c) => c.verdict), ['rule', 'rule', 'rule', 'rule', 'rule']);
});

// Damage on lap 6 costs 3 s a lap; the field's green stops (in + out lap) cost 20 s.
const damaged = (extra) => race({
  totalLaps: 20,
  player: (lap) => ({ lapMs: lap >= 6 ? PACE + 3000 : PACE }),
  // Car 1 stops on laps 10-11 under green, 20 s over the two laps.
  field: (c, lap) => (c === 1 && (lap === 10 || lap === 11) ? { pit: true, lapMs: PACE + 10000 } : {}),
  ...extra,
});

test('calls audit: BOX for damage is right when the loss to the flag beats a stop', () => {
  // 3 s a lap for 14 laps (call on lap 6 of 20) = 42 s > 20 s.
  const [c] = only(damaged(), [call(6, 'BOX', 'damage')]);
  assert.strictEqual(c.verdict, 'right', c.why);
  assert.match(c.why, /20(\.0)?s/, 'names the stop cost it compared against');
});

test('calls audit: BOX for damage is wrong when too few laps are left to win the stop back', () => {
  // 3 s a lap for 4 laps = 12 s < 20 s.
  const [c] = only(damaged(), [call(16, 'BOX', 'damage')]);
  assert.strictEqual(c.verdict, 'wrong', c.why);
});

test('calls audit: BOX for damage with no clean lap before it cannot be judged', () => {
  const [c] = only(damaged({ player: () => ({ lapMs: PACE + 3000 }) }), [call(1, 'BOX', 'damage')]);
  assert.strictEqual(c.verdict, 'unclear');
});

// A safety car on laps 8-10: everyone's laps 30 s slower.
const sc = (lap) => lap >= 8 && lap <= 10;
const scRace = (stopCost) => race({
  player: (lap) => ({ neutralised: sc(lap), pit: lap === 8 || lap === 9, lapMs: (sc(lap) ? PACE + 30000 : PACE) + (lap === 8 || lap === 9 ? stopCost / 2 : 0) }),
  field: (c, lap) => ({ neutralised: sc(lap), lapMs: sc(lap) ? PACE + 30000 : PACE, ...(c === 1 && (lap === 14 || lap === 15) ? { pit: true, lapMs: PACE + 10000 } : {}) }),
});

test('calls audit: BOX under a safety car is right when the stop costs less than a green one', () => {
  const [c] = only(scRace(9000), [call(8, 'BOX', 'cheap-stop')]);
  assert.strictEqual(c.verdict, 'right', c.why);
  assert.match(c.why, /9(\.0)?s/);
});

test('calls audit: BOX under a safety car is wrong when the stop cost as much as a green one', () => {
  const [c] = only(scRace(24000), [call(8, 'BOX', 'cheap-stop')]);
  assert.strictEqual(c.verdict, 'wrong', c.why);
});

test('calls audit: a cheap stop not taken cannot be judged from the laps', () => {
  const laps = scRace(9000).map((r) => (r.isPlayer ? { ...r, pit: false } : r));
  const [c] = only(laps, [call(8, 'BOX', 'cheap-stop')]);
  assert.strictEqual(c.verdict, 'unclear');
});

test('calls audit: the summary counts each verdict', () => {
  const { summary } = auditCalls([call(1, 'PUSH', 'ok'), call(10, 'HOLD', 'neutralised'), call(12, 'HOLD', 'tyres')], race());
  assert.deepStrictEqual(summary, { calls: 3, graded: 2, right: 1, wrong: 1, unclear: 0 });
});

test('calls audit: slow laps after a damage call are the damage, not the tyres', () => {
  // Suzuka: wing damage on lap 2, the call went back to PUSH, laps 4-5 were 2 s off.
  const laps = race({ player: (lap) => ({ lapMs: lap >= 4 ? PACE + 2000 : PACE }) });
  const [, , push] = only(laps, [call(1, 'PUSH', 'ok'), call(2, 'BOX', 'damage'), call(2, 'PUSH', 'ok')]);
  assert.notStrictEqual(push.verdict, 'wrong', push.why);
});

// BOX weather (inters or slicks) claims that tyre is quicker now: on the laps
// after the call, cars on it against cars on the other one, lap by lap.
const weatherCall = (lapNum, tyre) => ({ lapNum, action: 'BOX', kind: 'weather', reason: `Rain within ~1 lap - box for ${tyre}` });
// From lap 11 it rains: cars 1-2 are on inters at 78s, cars 3-4 stay on slicks at 82s.
const wetRace = () => race({
  field: (c, lap) => (lap >= 11 ? (c <= 2 ? { compound: 7, lapMs: 78000 } : { lapMs: 82000 }) : {}),
});

test('calls audit: BOX for inters is right when the cars on inters are quicker after it', () => {
  const [c] = only(wetRace(), [weatherCall(10, 'inters')]);
  assert.strictEqual(c.verdict, 'right', c.why);
  assert.match(c.why, /4\.0s/);
});

test('calls audit: BOX for slicks is wrong when the cars on inters are quicker (Austria, 19 Oct 2026)', () => {
  const [c] = only(wetRace(), [weatherCall(12, 'slicks')]);
  assert.strictEqual(c.verdict, 'wrong', c.why);
});

test('calls audit: a weather call with no reason (datasets/calls.csv) is read from the tyre you were on', () => {
  // On slicks the call can only be for inters, on inters only for slicks.
  const noReason = (lapNum) => ({ lapNum, action: 'BOX', kind: 'weather' });
  const [toInters] = only(wetRace(), [noReason(10)]);
  assert.strictEqual(toInters.verdict, 'right', toInters.why);
  assert.match(toInters.why, /^Inters/);
  const onInters = wetRace().map((r) => (r.isPlayer && r.lapNum >= 11 ? { ...r, compound: 7 } : r));
  const [toSlicks] = only(onInters, [noReason(12)]);
  assert.strictEqual(toSlicks.verdict, 'wrong', toSlicks.why);
  assert.match(toSlicks.why, /^Slicks/);
});

test('calls audit: a weather call with nobody on the other tyre to compare is unclear', () => {
  const [c] = only(race(), [weatherCall(10, 'inters')]);
  assert.strictEqual(c.verdict, 'unclear');
  assert.notStrictEqual(c.why, 'No test for this call yet');
});

test('calls audit: the standing-start lap 1 is not a clean lap to judge damage against (Silverstone sprint, 19 Oct 2026)', () => {
  // Damage called on lap 2; lap 1 was 3 s slower only because of the start.
  const [c] = only(damaged({ player: (lap) => ({ lapMs: lap === 1 ? PACE + 3000 : PACE }) }), [call(2, 'BOX', 'damage')]);
  assert.strictEqual(c.verdict, 'unclear', c.why);
});

// ---- Fuel calls (HOLD fuel-tight / fuel-short): was the saving needed? ----
// Judged on the fuel left at the flag in laps (kg at the flag / the car's use a lap), and whether the car
// actually used less after the call (then a roomy finish may be the saving working, so it can't be called wrong).
const fuelRace = (burn, start, { saveFrom = null, saveBurn = burn } = {}) => race({
  totalLaps: 10,
  player: (lap) => {
    let used = 0;
    for (let n = 1; n <= lap; n++) used += saveFrom != null && n >= saveFrom ? saveBurn : burn;
    return { fuelKg: start - used };
  },
});

test('calls audit: a fuel call is right when the car finished with the tank nearly empty (Silverstone sprint, 19 Oct 2026: 0.2 kg left)', () => {
  const [c] = only(fuelRace(1.3, 13.2), [call(1, 'HOLD', 'fuel-tight')]);
  assert.strictEqual(c.verdict, 'right', c.why);
  assert.match(c.why, /laps of fuel/);
});

test('calls audit: a fuel call is wrong when the car finished with plenty left and never used less', () => {
  const [c] = only(fuelRace(1.3, 30), [call(2, 'HOLD', 'fuel-short')]);
  assert.strictEqual(c.verdict, 'wrong', c.why);
  assert.match(c.why, /spare/);
});

test('calls audit: a roomy finish after the car used less fuel from the call is the saving working, not a wrong call', () => {
  const [c] = only(fuelRace(1.3, 30, { saveFrom: 4, saveBurn: 0.9 }), [call(3, 'HOLD', 'fuel-tight')]);
  assert.strictEqual(c.verdict, 'unclear', c.why);
  assert.match(c.why, /used less/);
});

test('calls audit: a finish between tight and roomy cannot settle a fuel call', () => {
  const [c] = only(fuelRace(1.3, 14.5), [call(1, 'HOLD', 'fuel-tight')]); // ~0.9 laps left
  assert.strictEqual(c.verdict, 'unclear');
});

test('calls audit: a fuel call with no fuel readings cannot be judged', () => {
  const [c] = only(race({ totalLaps: 10 }), [call(1, 'HOLD', 'fuel-tight')]);
  assert.strictEqual(c.verdict, 'unclear');
  assert.match(c.why, /fuel/i);
});

// Cut calls (docs/superpowers/plans/2026-11-29-03-undercut-overcut-calls.md): right when you are ahead of the car two laps
// after you have both stopped. The car is the one beside you in the order when the call was made.
test('calls audit: a cover is right when you are still ahead of the car behind once you have both stopped, wrong when it got by', () => {
  // You P3, car 1 P4 behind; both stop: you on lap 10, it on lap 10 too.
  const laps = (endAhead) => race({
    player: (lap) => ({ position: endAhead || lap < 12 ? 3 : 4, pit: lap === 10 || lap === 11 }),
    field: (c, lap) => ({ position: c === 1 ? (endAhead || lap < 12 ? 4 : 3) : c === 2 ? 1 : c === 3 ? 2 : 5, pit: c === 1 && (lap === 10 || lap === 11) }),
  });
  const [right] = only(laps(true), [call(10, 'BOX', 'cover')]);
  assert.strictEqual(right.verdict, 'right', right.why);
  assert.match(right.why, /P3 against their P4/);
  assert.strictEqual(only(laps(false), [call(10, 'BOX', 'cover')])[0].verdict, 'wrong');
});

test('calls audit: an undercut BOX and an overcut PUSH are graded on the car ahead; a car that never stopped leaves it unclear', () => {
  // You P4, car 1 P3 ahead. You stop lap 8, it stops lap 10; after both you are P3, it P4.
  const laps = race({
    player: (lap) => ({ position: lap < 12 ? 4 : 3, pit: lap === 8 || lap === 9 }),
    field: (c, lap) => ({ position: c === 1 ? (lap < 12 ? 3 : 4) : c === 2 ? 1 : c === 3 ? 2 : 5, pit: c === 1 && (lap === 10 || lap === 11) }),
  });
  assert.strictEqual(only(laps, [call(8, 'BOX', 'undercut-box')])[0].verdict, 'right');
  const never = race({ player: (lap) => ({ position: 4, pit: lap === 8 || lap === 9 }), field: (c) => ({ position: c === 1 ? 3 : c === 2 ? 1 : c === 3 ? 2 : 5 }) });
  assert.strictEqual(only(never, [call(8, 'BOX', 'undercut-box')])[0].verdict, 'unclear');
});
