const test = require('node:test');
const assert = require('node:assert');
const { racePlan, sandboxAnswer } = require('../src/analysis/racePlan');
const { open, raceSnapshots } = require('./helpers/dashboard');

// The Strategy tab in the garage before a race (docs/superpowers/plans/2026-11-29-02-strategy-sandbox.md): the engineer's
// plan, and yours priced against it by /api/plan. The page decides nothing: it shows what the bridge priced.
const set = (index, c, life, deltaMs) => ({ index, visualTyreCompound: c, usableLife: life, lifeSpan: life, lapDeltaTimeMs: deltaMs, wear: 0, available: true, fitted: index === 0 });
const INPUTS = { totalLaps: 30, pitLossMs: 22400, sets: [set(0, 16, 15, -600), set(1, 16, 15, -600), set(2, 17, 20, 0), set(3, 18, 25, 400)], deg: { 16: 150, 17: 90, 18: 60 }, baseLapMs: 71500 };
const PLAN = { ...racePlan(INPUTS), inputs: INPUTS };
const base = () => raceSnapshots().find((s) => s.player && s.analysis);
const garage = { available: false, track: 'Spa', circuit: null, kind: 'r', editable: false, inGarage: true, rows: [], off: 0, notes: null, source: null };
const snap = (plan = PLAN, setup = garage) => ({ ...base(), connected: true, setup, analysis: { ...base().analysis, racePlan: plan } });
const tabs = (app) => [...app.window.document.querySelectorAll('.tab')].map((b) => b.lastChild.textContent);
const settle = () => new Promise((r) => setTimeout(r, 320));

function openSandbox(t) {
  const asked = [];
  const app = open(t, { storage: { 'raceEngineer.setupAuto': false }, before: (w) => {
    w.fetch = async (url) => {
      const u = new URL(String(url), 'http://x');
      if (u.pathname === '/api/plan') {
        asked.push(u.searchParams.get('stints'));
        return { ok: true, json: async () => sandboxAnswer(PLAN, u.searchParams.get('stints')) };
      }
      return { ok: true, json: async () => ({}) };
    };
  } });
  app.connect();
  return { app, asked, doc: app.window.document };
}

test('race plan tab: listed before a race while there is a race plan, not in a session without one', (t) => {
  const { app } = openSandbox(t);
  app.send(snap(null));
  assert.ok(!tabs(app).includes('Race plan'), 'no race plan: no tab');
  app.send(snap());
  assert.ok(tabs(app).includes('Race plan'));
});

test('race plan tab: the engineer\'s plan, yours starting as a copy of it, and an edit priced by the bridge', async (t) => {
  const { app, asked, doc } = openSandbox(t);
  app.send(snap());
  [...doc.querySelectorAll('.tab')].find((b) => b.lastChild.textContent === 'Race plan').click();
  app.send(snap());
  await settle();
  const text = (sel) => (doc.querySelector(sel) || {}).textContent || '';
  assert.match(text('.sbx__head'), /30 laps · pit loss 22\.4s · your lap ~1:11\.500/);
  assert.match(text('.sbx__engineer'), /1 stop: Soft \d+ → (Medium|Hard) \d+/);
  const laps = [...doc.querySelectorAll('.sbx__laps')];
  assert.strictEqual(laps.length, PLAN.best.stints.length, 'your plan starts as the engineer\'s');
  assert.match(text('.sbx__delta'), /Same as the engineer's plan|\+0\.0s/);
  // Make the first stint 2 laps shorter: the bridge prices it and the gap shows.
  laps[0].value = String(PLAN.best.stints[0].laps - 2);
  laps[0].dispatchEvent(new app.window.Event('input', { bubbles: true }));
  await settle();
  const want = `${PLAN.best.stints[0].compound}:${PLAN.best.stints[0].laps - 2},${PLAN.best.stints[1].compound}:${PLAN.best.stints[1].laps}`;
  assert.strictEqual(asked[asked.length - 1], want);
  const answer = sandboxAnswer(PLAN, want);
  assert.strictEqual(text('.sbx__delta'), `+${(answer.vsBestMs / 1000).toFixed(1)}s against the engineer's plan`);
  assert.strictEqual(doc.querySelectorAll('.sbx__chart polyline').length, 2, 'both plans on the chart');
  assert.deepStrictEqual(app.errors, []);
});

test('race plan tab: the bridge\'s warnings and refusals are shown as it said them', async (t) => {
  const { app, doc } = openSandbox(t);
  app.send(snap());
  [...doc.querySelectorAll('.tab')].find((b) => b.lastChild.textContent === 'Race plan').click();
  app.send(snap());
  await settle();
  const comps = [...doc.querySelectorAll('.sbx__tyre')];
  for (const c of comps) {
    c.value = '16';
    c.dispatchEvent(new app.window.Event('change', { bubbles: true }));
  }
  await settle();
  assert.match(doc.querySelector('.sbx__warnings').textContent, /A dry race needs two compounds/);
  assert.deepStrictEqual(app.errors, []);
});

test('race plan tab: "Use my plan" sends your stints to the bridge, and once the engineer follows it the tab says so', async (t) => {
  const { app, doc } = openSandbox(t);
  const sent = [];
  app.send(snap());
  app.bridge().send = (m) => sent.push(JSON.parse(m));
  [...doc.querySelectorAll('.tab')].find((b) => b.lastChild.textContent === 'Race plan').click();
  app.send(snap());
  await settle();
  const laps = doc.querySelector('.sbx__laps');
  laps.value = '9';
  laps.dispatchEvent(new app.window.Event('input', { bubbles: true }));
  await settle();
  doc.querySelector('.sbx__use').click();
  assert.deepStrictEqual(sent[sent.length - 1], { type: 'plan', stints: `${PLAN.best.stints[0].compound}:9,${PLAN.best.stints[1].compound}:${PLAN.best.stints[1].laps}` });
  const chosen = { stops: 1, stints: [{ compound: PLAN.best.stints[0].compound, laps: 9 }, PLAN.best.stints[1]], boxLaps: [9], totalMs: 1 };
  app.send(snap({ ...PLAN, chosen }));
  assert.match(doc.querySelector('.sbx__chosen').textContent, /The engineer follows your plan: box at the end of lap 9/);
  doc.querySelector('.sbx__use').click();
  assert.deepStrictEqual(sent[sent.length - 1], { type: 'plan', stints: null }, 'the same button goes back to the engineer\'s');
  assert.deepStrictEqual(app.errors, []);
});
