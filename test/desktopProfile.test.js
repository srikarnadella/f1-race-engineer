const test = require('node:test');
const assert = require('node:assert');
const { open, raceSnapshots } = require('./helpers/dashboard');

// The Driver profile place (public/profile.js): it draws what /api/profile (src/data/driverProfile.js) answers and
// decides nothing itself.
const PROFILE = {
  races: 16, sessions: 27,
  pace: { races: 13, vsFieldPct: -0.52, byTrack: [{ track: 'Monaco', races: 1, vsFieldPct: -2.35 }, { track: 'Suzuka', races: 1, vsFieldPct: 0.37 }], trend: [] },
  consistency: { races: 13, yourSpreadPct: 1, fieldSpreadPct: 0.76 },
  tyres: { byCompound: [{ compound: 16, races: 10, yourWearPerLap: 4, fieldWearPerLap: 3.1 }] },
  starts: { races: 16, avgGained: 2.5, lostTwoOrMore: 1, gainedAny: 11, best: 11, worst: -21 },
  racecraft: { races: 16, passesMade: 40, passesLost: 16 },
  habits: { laps: 176, per10Laps: { front_lock: 2.44, rear_lock: 0.51, wheelspin: 0.51, understeer: 2.05 }, worstCorners: [{ track: 'Zandvoort', distanceM: 778, kind: 'front_lock', count: 9 }] },
  wet: { laps: 4, vsFieldPct: null },
  strengths: ['Starts: 2.5 places gained on average on lap 1', 'Race pace: 0.5% quicker than the field'],
  workOn: ['Front locking: 2.4 every 10 laps, most at Zandvoort 0.8 km'],
};

async function openProfile(t, profile = PROFILE) {
  const calls = { fetches: 0 };
  const app = open(t, { before: (w) => {
    // The app's bridge (desktop/preload.js), just enough for Home to draw.
    const status = { version: '0.1.0', mode: 'live', replay: null, recording: null, settings: { httpPort: 8080, udpPort: 20777, share: false }, pairUrl: null, addresses: [], clients: 1, dataDir: 'C:/data', analyzing: [], backfill: null };
    const ok = async () => status;
    w.undercut = { status: ok, setSettings: ok, record: ok, stopRecording: ok, replay: ok, live: ok, captures: async () => [], analyze: ok, deleteCapture: ok, deleteSession: ok, showCapture: ok, openReport: ok, openDataFolder: ok, openInBrowser: ok, speech: { start: ok, stop: ok }, on: () => () => {} };
    w.fetch = async (url) => {
      if (String(url).includes('/api/profile')) { calls.fetches++; return { ok: true, json: async () => profile }; }
      return { ok: true, json: async () => ({}) };
    };
  } });
  await new Promise((r) => setTimeout(r, 10));
  app.connect();
  app.send(raceSnapshots()[200]);
  const doc = app.window.document;
  const dest = [...doc.querySelectorAll('.home__dest')].find((b) => b.textContent.startsWith('Driver profile'));
  assert.ok(dest, 'Home lists the Driver profile');
  dest.click();
  await new Promise((r) => setTimeout(r, 30));
  const text = (sel) => [...doc.querySelectorAll(sel)].map((e) => e.textContent);
  return { ...app, doc, text, calls };
}

test('profile place: the headline figures, strengths and things to work on, read once from /api/profile', async (t) => {
  const app = await openProfile(t);
  assert.strictEqual(app.calls.fetches, 1);
  const tiles = app.text('.prf__tile').join(' | ');
  assert.match(tiles, /Race pace.*0\.5% quicker than the field.*over 13 races/);
  assert.match(tiles, /Passes.*40 made, 16 lost/);
  assert.match(tiles, /Starts.*2\.5 places gained/);
  assert.deepStrictEqual(app.text('.prf__strengths li'), PROFILE.strengths);
  assert.deepStrictEqual(app.text('.prf__workon li'), PROFILE.workOn);
  assert.deepStrictEqual(app.text('.prf__tracks tbody tr td:first-child'), ['Monaco', 'Suzuka']);
  assert.deepStrictEqual(app.errors, []);
});

test('profile place: one race is not enough for strengths, and an error is said as it came', async (t) => {
  const one = await openProfile(t, { ...PROFILE, races: 1, strengths: [], workOn: [] });
  assert.match(one.text('.prf__lines')[0], /Two races needed for strengths and things to work on/);
  const err = await openProfile(t, { error: 'The driver profile comes from the race store, which a replay doesn\'t use.' });
  assert.match(err.text('.prf')[0], /which a replay doesn't use/);
  assert.deepStrictEqual(err.errors, []);
});
