const test = require('node:test');
const assert = require('node:assert');
const { racePlan, pricePlan } = require('../src/analysis/racePlan');

// The strategy sandbox (docs/superpowers/plans/2026-11-29-02-strategy-sandbox.md): any plan you choose, priced by the
// same model that picks the engineer's plan, lap by lap with your own pace.
const set = (index, c, life, deltaMs, wear = 0) => ({ index, visualTyreCompound: c, usableLife: life, lifeSpan: life, lapDeltaTimeMs: deltaMs, wear, available: true });
const SETS = [set(0, 16, 15, -600), set(1, 16, 15, -600), set(2, 17, 20, 0), set(3, 18, 25, 400)];
const INPUTS = { totalLaps: 30, pitLossMs: 25000, sets: SETS, deg: { 16: 150, 17: 90, 18: 60 }, baseLapMs: 90000 };

test('sandbox: the engineer\'s own plan, priced, costs what the plan search said it costs', () => {
  const best = racePlan(INPUTS).best;
  const p = pricePlan(INPUTS, best.stints.map((s) => ({ compound: s.compound, laps: s.laps })));
  assert.strictEqual(p.ok, true);
  assert.strictEqual(p.totalMs - 30 * 90000, best.totalMs, 'the same model, plus 30 base laps');
  assert.deepStrictEqual(p.boxLaps, best.boxLaps);
  assert.strictEqual(p.laps.length, 30);
});

test('sandbox: each lap is your base lap plus the set\'s pace offset plus wear for its age', () => {
  const p = pricePlan(INPUTS, [{ compound: 16, laps: 10 }, { compound: 18, laps: 20 }]);
  assert.deepStrictEqual(p.laps[0], { lap: 1, compound: 16, age: 0, ms: 90000 - 600 });
  assert.deepStrictEqual(p.laps[9], { lap: 10, compound: 16, age: 9, ms: 90000 - 600 + 150 * 9 });
  assert.deepStrictEqual(p.laps[10], { lap: 11, compound: 18, age: 0, ms: 90000 + 400 });
  assert.strictEqual(p.stops, 1);
  assert.deepStrictEqual(p.boxLaps, [10]);
});

test('sandbox: a stint past its set\'s life and a one-compound race are priced but flagged', () => {
  assert.ok(pricePlan(INPUTS, [{ compound: 16, laps: 20 }, { compound: 17, laps: 10 }]).warnings.includes('Soft stint past the set\'s life (15 laps)'));
  assert.ok(pricePlan(INPUTS, [{ compound: 16, laps: 15 }, { compound: 16, laps: 15 }]).warnings.includes('A dry race needs two compounds'));
});

test('sandbox: stints short of the distance are filled by the last one; a stint of no laps or a tyre you have none of is refused', () => {
  const p = pricePlan(INPUTS, [{ compound: 16, laps: 10 }, { compound: 18, laps: 12 }]);
  assert.strictEqual(p.laps.length, 30);
  assert.strictEqual(p.laps[29].compound, 18);
  assert.strictEqual(pricePlan(INPUTS, [{ compound: 16, laps: 0 }, { compound: 18, laps: 30 }]).ok, false);
  assert.strictEqual(pricePlan(INPUTS, [{ compound: 16, laps: 31 }]).ok, false, 'longer than the race');
  assert.strictEqual(pricePlan({ ...INPUTS, sets: SETS.filter((s) => s.visualTyreCompound !== 18) }, [{ compound: 16, laps: 10 }, { compound: 18, laps: 20 }]).ok, false);
});

test('sandbox: with no base lap the laps are the offsets and wear alone (deltas against another plan still hold)', () => {
  const p = pricePlan({ ...INPUTS, baseLapMs: null }, [{ compound: 16, laps: 10 }, { compound: 18, laps: 20 }]);
  assert.strictEqual(p.laps[0].ms, -600);
});

const { sandboxAnswer } = require('../src/analysis/racePlan');

test('sandbox answer: stints from the address, priced against the engineer\'s plan; anything else in the address is refused', () => {
  const plan = { ...racePlan(INPUTS), inputs: INPUTS };
  const a = sandboxAnswer(plan, '16:10,18:20');
  assert.strictEqual(a.ok, true);
  assert.strictEqual(a.vsBestMs, a.totalMs - (plan.best.totalMs + 30 * 90000));
  assert.ok(a.vsBestMs >= 0, 'the engineer\'s is the best the model knows');
  assert.deepStrictEqual(a.best.boxLaps, plan.best.boxLaps);
  for (const bad of ['99:5', '16:abc', '16', '', '16:10;DROP', '16:10,'.repeat(10)]) assert.ok(sandboxAnswer(plan, bad).error, bad);
  assert.match(sandboxAnswer(null, '16:10,18:20').error, /garage before a race/);
});
