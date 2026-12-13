// The website's app demo (demo/?app): the Windows app's places answered from files saved at build time.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { appDemoKey } = require('../public/demo-bridge');

const q = (o) => new URLSearchParams(o);

test('app demo: a bridge request names its saved file', () => {
  assert.strictEqual(appDemoKey('/api/debrief/field', q({ session: 'mgj6k3cw' })), 'debrief-field-mgj6k3cw');
  assert.strictEqual(appDemoKey('/api/debrief/review', q({ session: 'mgj6k3cw' })), 'debrief-review-mgj6k3cw');
  assert.strictEqual(appDemoKey('/api/outline', q({ track: 'Red Bull Ring' })), 'outline-red-bull-ring');
  assert.strictEqual(appDemoKey('/api/corners', q({})), 'corners');
  assert.strictEqual(appDemoKey('/api/corners', q({ track: 'Barcelona' })), 'corners-barcelona');
  assert.strictEqual(appDemoKey('/api/profile', q({})), 'profile');
});

test('app demo: requests it does not save fall through (the dashboard demo answers or refuses them)', () => {
  assert.strictEqual(appDemoKey('/api/debrief/compare', q({ session: 'x' })), null);
  assert.strictEqual(appDemoKey('/api/plan', q({})), null);
  assert.strictEqual(appDemoKey('/api/setups/note', q({})), null);
});

const RACE = path.join(__dirname, '..', 'site', 'race-data');
const APP = path.join(RACE, 'api', 'app');
test('app demo: every session the demo lists has its Race analysis answers, and its track its outline', { skip: !fs.existsSync(APP) && 'no app demo data built' }, () => {
  const sessions = JSON.parse(fs.readFileSync(path.join(RACE, 'sessions.json'), 'utf8'));
  assert.ok(sessions.length, 'sessions in the demo');
  for (const x of sessions) {
    for (const what of ['field', 'review', 'battles']) {
      assert.ok(fs.existsSync(path.join(APP, `${appDemoKey(`/api/debrief/${what}`, q({ session: x.id }))}.json`)), `${what} for ${x.track} ${x.sessionName}`);
    }
    assert.ok(fs.existsSync(path.join(APP, `${appDemoKey('/api/outline', q({ track: x.track }))}.json`)), `outline of ${x.track}`);
  }
});

test('app demo: you are "You", never the game\'s name for your seat', { skip: !fs.existsSync(APP) && 'no app demo data built' }, () => {
  for (const f of fs.readdirSync(APP).filter((n) => n.startsWith('debrief-field-'))) {
    const me = JSON.parse(fs.readFileSync(path.join(APP, f), 'utf8')).cars.find((c) => c.isPlayer);
    assert.ok(me, `a player in ${f}`);
    assert.strictEqual(me.name, 'You', f);
  }
});

test('app demo: only the demo\'s own tracks leave the PC', { skip: !fs.existsSync(APP) && 'no app demo data built' }, () => {
  const tracks = new Set(JSON.parse(fs.readFileSync(path.join(RACE, 'sessions.json'), 'utf8')).map((x) => x.track));
  const profile = JSON.parse(fs.readFileSync(path.join(APP, 'profile.json'), 'utf8'));
  for (const t of (profile.pace && profile.pace.byTrack) || []) assert.ok(tracks.has(t.track), `profile track ${t.track}`);
  for (const t of JSON.parse(fs.readFileSync(path.join(APP, 'corners.json'), 'utf8')).tracks) assert.ok(tracks.has(t.track), `corner track ${t.track}`);
});

test('the site\'s track map names you "You" too', { skip: !fs.existsSync(path.join(__dirname, '..', 'site', 'track.json')) && 'no track map' }, () => {
  const d = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'site', 'track.json'), 'utf8'));
  assert.strictEqual(d.names[d.you], 'You');
});
