const test = require('node:test');
const assert = require('node:assert');
const { open, raceSnapshots } = require('./helpers/dashboard');

// Abu Dhabi, 11 Dec 2026: the Battle card read "Pace: needs a clean lap" for over a lap. Until there is clean-lap pace it
// shows the estimate from how the gap moved (marked ~ and est.), and, like the broadcast, "on pace to attack in 2.3 laps".
const base = () => raceSnapshots().find((s) => s.player && s.analysis);
const withAhead = (over) => {
  const s = base();
  const id = s.nearby.filter((n) => n.gapToPlayerMs < 0).sort((a, b) => b.gapToPlayerMs - a.gapToPlayerMs)[0].carIndex;
  const patch = (c) => (c.carIndex === id ? { ...c, gapToPlayerMs: -3300, ...over } : c);
  return { ...s, connected: true, nearby: s.nearby.map(patch), field: s.field.map(patch) };
};
const battleText = (app) => {
  [...app.window.document.querySelectorAll('.tab')].find((b) => b.lastChild.textContent === 'Battle').click();
  return app.window.document.body.textContent;
};

test('battle card: before a clean lap, the estimated closing rate and the laps until you can attack', (t) => {
  const app = open(t);
  app.connect();
  app.send(withAhead({ gapTrendMsPerLap: null, gapTrendEstMsPerLap: -1000, lapsToDrs: 2.3 }));
  const text = battleText(app);
  assert.match(text, /~Closing 1\.0s\/lap \(est\.\)/);
  assert.match(text, /On pace to attack in ~2\.3 laps/);
  assert.doesNotMatch(text, /needs a clean lap/);
  assert.deepStrictEqual(app.errors, []);
});

test('battle card: with clean-lap pace the rate is shown plain, and with neither it says it is measuring', (t) => {
  const app = open(t);
  app.connect();
  app.send(withAhead({ gapTrendMsPerLap: -500, gapTrendEstMsPerLap: null, lapsToDrs: 4.6 }));
  let text = battleText(app);
  assert.match(text, /Closing 0\.5s\/lap/);
  assert.doesNotMatch(text, /~Closing|est\./);
  assert.match(text, /On pace to attack in ~4\.6 laps/);
  app.send(withAhead({ gapTrendMsPerLap: null, gapTrendEstMsPerLap: null, lapsToDrs: null }));
  text = app.window.document.body.textContent;
  assert.match(text, /Pace: measuring the gap/);
  assert.doesNotMatch(text, /On pace to attack/);
});
