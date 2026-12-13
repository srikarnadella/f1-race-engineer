// The app demo on the website (demo/?app): the Windows app's own places - Home,
// Race analysis, Driver profile, Setups, Storage, Connect - running in a browser
// on the recorded Barcelona race. The app talks to its PC through window.undercut
// (desktop/preload.js); here a stand-in answers what a recording can answer and
// says plainly that the rest (recording, replays, files, the local model) needs
// the app. The bridge's HTTP answers were saved at build time (scripts/build-demo-site.js,
// --app-only) under demo-data/api/app/, named by appDemoKey.
(function (root) {
  'use strict';

  // The saved file for a bridge request: /api/debrief/field?session=x -> 'debrief-field-x';
  // a track name becomes a slug ('Barcelona' -> 'barcelona'). null for requests the demo doesn't save.
  const SAVED = ['debrief/field', 'debrief/review', 'debrief/battles', 'debrief/older', 'trends', 'profile', 'corners', 'setups', 'outline'];
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  function appDemoKey(pathname, params) {
    const what = pathname.replace(/^.*\/api\//, '');
    if (!SAVED.includes(what)) return null;
    const session = params.get('session');
    const track = params.get('track');
    return [what.replace(/\//g, '-'), session && slug(session), track && slug(track)].filter(Boolean).join('-');
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { appDemoKey, slug };
  if (typeof window === 'undefined') return;
  root.RaceDemoApp = { appDemoKey };

  const q = new URLSearchParams(location.search);
  if (!q.has('app') || root.undercut) return;

  const NOT_HERE = 'This is the web demo: download Undercut for Windows to do this on your own races.';
  const no = () => Promise.reject(new Error(NOT_HERE));
  const status = {
    mode: 'replay',
    replay: { label: 'the Barcelona race' },
    recording: false,
    clients: 1,
    pairUrl: null,
    addresses: [],
    certStale: false,
    version: '(web demo)',
    dataDir: 'nowhere: the web demo saves nothing',
    settings: { httpPort: 8080, udpPort: 20777, easyOnGame: false, share: false },
  };
  // Ask the race shows as it does in the app (the demo's sessions and the default model), but there's no model
  // on the web: webDemo makes its box say so, and anything that would ask is refused.
  const llm = {
    status: () => Promise.resolve({ installed: true, live: false, busy: false }),
    catalog: () => Promise.resolve([{ id: 'qwen3:4b', name: 'Qwen3 4B', maker: 'Alibaba Qwen', sizeBytes: 2.5e9 }]),
    models: () => Promise.resolve([{ name: 'qwen3:4b' }]),
    downloads: () => Promise.resolve([]),
    sessions: () => fetch('demo-data/debrief.json').then((r) => r.json()).then(({ sessions: all }) => all.map((x, i) => ({ session_id: i + 1, track: x.track, type: x.sessionName, is_race: !!x.isRace, finish: x.finish }))),
    results: () => Promise.resolve([]),
    ask: no, chart: no, insight: no, pull: no, cancelPull: no, remove: no, clearDownloads: no, stop: () => Promise.resolve(),
  };
  // Only what the app's screens call without checking first; anything else they check for (diskUse,
  // importSetups, checkUpdate, backfillSetups...) is left out, so its button doesn't show.
  root.undercut = {
    on: () => () => {},
    status: () => Promise.resolve(status),
    captures: () => Promise.resolve([]),
    replay: no, live: no, record: no, stopRecording: no, openInBrowser: no, setSettings: no, unpair: no,
    openDataFolder: no, deleteSession: no, analyze: no, showCapture: no, deleteCapture: no, openReport: no, openUpdate: no,
    speech: { start: no, stop: () => Promise.resolve() },
    llm,
    webDemo: true,
  };
})(typeof window !== 'undefined' ? window : globalThis);
