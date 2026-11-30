// The command line: live (UDP from the game), --demo (replay a recording),
// --record / --capture (save the session). Wires the UDP listener or the
// replayer into the one pipeline (pipeline.js) and serves the dashboard.
const fs = require('fs');
const path = require('path');
const { parseArgs } = require('util');
const { startUdpListener } = require('./udp/listener');
const { createIntake } = require('./udp/intake');
const { createOutlines } = require('./state/trackOutline');
const { TRACKS } = require('./udp/gameIds');
const { loadPairKey, newPairKey } = require('./server/pairKey');
const { buildLibrary } = require('./analysis/setupLibrary');
const { cornerTrends, cornerTracks } = require('./data/cornerTrends');
const { startReplay } = require('./capture/replay');
const { createRecorder } = require('./capture/recorder');
const { createCaptureSession, defaultCaptureDir } = require('./capture/session');
const { createTrackMemory } = require('./state/trackMemory');
const { RIVAL_ID } = require('./engine/debrief');
const { createPipeline } = require('./pipeline');
const { openStore } = require('./data/store');
const { parseSetupSheet } = require('./data/setupSheet');
const { findStoreSession, auditFromStore } = require('./data/storeAudit');
const { trends } = require('./data/trends');
const { driverProfile } = require('./data/driverProfile');
const { battles } = require('./data/battles');
const { planVsActual, radioScorecard, homework } = require('./data/raceReview');
const { sandboxAnswer } = require('./analysis/racePlan');
const { startServer } = require('./server/httpServer');

const USAGE = `Usage: node src/index.js [options]

  --demo <file.f1log>   Replay a recorded session (.f1log or .f1log.gz) instead of listening for live UDP
  --speed <n>           Replay speed multiplier for --demo (default 1)
  --record <file>       Capture raw live packets to a .f1log file (live mode only)
  --capture             Live mode, saving a full capture session for validation: raw
                        packets, every dashboard call, and driver marks (Mark button / M key)
  --capture-dir <dir>   Where to save it (default captures/<date_time>)
  --port <n>            Dashboard HTTP/WebSocket port (default 8080)
  --udp-port <n>        F1 telemetry UDP port (default 20777)
  --udp-host <addr>     Interface to bind UDP on (default 0.0.0.0, so console/LAN senders work too)
  --https-cert <file>   Serve the dashboard over https with this certificate (PEM), with
  --https-key <file>    its key - needed for voice questions on a phone or tablet
  -h, --help            Show this help`;

function parseCli(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      demo: { type: 'string' },
      speed: { type: 'string', default: '1' },
      record: { type: 'string' },
      capture: { type: 'boolean', default: false },
      'capture-dir': { type: 'string' },
      port: { type: 'string', default: '8080' },
      'udp-port': { type: 'string', default: '20777' },
      'udp-host': { type: 'string', default: '0.0.0.0' },
      'https-cert': { type: 'string' },
      'https-key': { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  const httpPort = Number(values.port);
  const udpPort = Number(values['udp-port']);
  /** @type {[string, number][]} */
  const ports = [['--port', httpPort], ['--udp-port', udpPort]];
  for (const [flag, n] of ports) {
    if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${flag} must be a port number (1-65535)`);
  }
  if (values.demo && values.record) throw new Error('--record only applies to live mode, not --demo');
  const capture = values.capture || !!values['capture-dir'];
  if (values.demo && capture) throw new Error('--capture only applies to live mode, not --demo');
  if (values.record && capture) throw new Error('use either --record or --capture (a capture already records the packets)');
  if (!values['https-cert'] !== !values['https-key']) throw new Error('--https-cert and --https-key go together');
  let tls = null;
  if (values['https-cert']) {
    try {
      tls = { cert: fs.readFileSync(path.resolve(values['https-cert'])), key: fs.readFileSync(path.resolve(values['https-key'])) };
    } catch (err) {
      throw new Error(`can't read the https certificate or key: ${err.message}`);
    }
  }

  return {
    help: values.help,
    demoFile: values.demo ? path.resolve(values.demo) : null,
    recordFile: values.record ? path.resolve(values.record) : null,
    captureDir: capture ? path.resolve(values['capture-dir'] || defaultCaptureDir(path.resolve(__dirname, '..'))) : null,
    httpPort,
    udpPort,
    udpHost: values['udp-host'],
    tls,
    speed: Math.max(0.1, Number(values.speed) || 1),
  };
}

// Starts the bridge: the packet source (UDP or a replay), the engine and the
// dashboard server. The command line (main below) and the desktop app
// (desktop/main.js) both call it. opts: parseCli's result, plus dataDir (where
// race.db, tracks.json and sessions/ go), onPortInUse (see startServer) and
// onReplayError (a replay that can't be read; the command line exits).
// Returns the running bridge (see the end); stop() resolves once the capture
// files are written.
function start({ dataDir = path.resolve(__dirname, '..', 'data'), onPortInUse = null, onReplayError = /** @type {(err: Error) => void} */ (() => process.exit(1)), ...opts }) {
  // Live and demo share everything from here down - only the packet source
  // differs, which is the whole point of the single parsePacket() path.
  // Live races teach the next race at the same track (pit loss, when the AI
  // stops); a demo replay would only teach it the same race again.
  const memory = createTrackMemory(opts.demoFile ? null : path.join(dataDir, 'tracks.json'));
  // The capture in progress (--capture, or the desktop app's Record button).
  let capture = null;
  // Every live session also goes to the race store (race.db, see data/store.js).
  // Without it the bridge still runs: the dashboard doesn't need it.
  let store = null;
  if (!opts.demoFile) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      store = openStore(path.join(dataDir, 'race.db'));
    } catch (err) {
      console.error(`[store] race database unavailable, sessions won't be stored: ${err.message}`);
    }
  }

  // The engine runs on its own 10Hz tick, whether or not a dashboard is
  // connected - pit-loss measurement, wear history and weather memory must
  // keep going while a device sleeps. Clients only ever read the latest
  // result, so a reconnect can't trigger an extra, out-of-step evaluation.
  // Live sessions' debriefs are saved to <dataDir>/sessions and reloaded on
  // the next start; a demo replay would only fill it with copies of itself.
  // The community setup sheet, imported once into <dataDir>/setups.json (importSetups below).
  const setupsFile = path.join(dataDir, 'setups.json');
  let setups = null;
  try {
    if (fs.existsSync(setupsFile)) setups = JSON.parse(fs.readFileSync(setupsFile, 'utf8'));
  } catch (err) {
    console.warn(`[setups] ${setupsFile} could not be read (${err.message}); import the spreadsheet again`);
  }
  const intake = createIntake();
  const outlines = createOutlines(opts.demoFile ? {} : { file: path.join(dataDir, 'outlines.json'), legacyFile: path.join(dataDir, 'tracks.json') });
  const pipeline = createPipeline({
    memory,
    intake: opts.demoFile ? null : intake,
    outlines,
    setups,
    debriefDir: opts.demoFile ? null : path.join(dataDir, 'sessions'),
    source: opts.demoFile ? 'demo' : 'live',
    udpPort: opts.demoFile ? null : opts.udpPort, // the no-telemetry banner names it
    store,
  });
  const { fieldModel, debrief, dispatch: onPacket } = pipeline;
  // Ask the race (desktop app) unloads the local model when a live session starts (onSessionStart).
  let sessionUID = null;
  const engineTick = setInterval(() => {
    try {
      const latest = pipeline.tick();
      const uid = fieldModel.getSessionUID();
      if (uid != null && uid !== sessionUID) {
        sessionUID = uid;
        if (!opts.demoFile && opts.onSessionStart) opts.onSessionStart();
      }
      server.broadcast();
      if (capture) capture.logOutputs(latest);
    } catch (err) {
      console.error('[engine] snapshot failed:', err);
    }
  }, 100);

  // A driver's Mark from the dashboard, stamped with where they were.
  function onClientMessage(msg) {
    // The Race plan tab's pick (parsed strictly in choosePlan: anyone on the Wi-Fi can send this).
    if (msg.type === 'plan') return void pipeline.raceAnalysis.choosePlan(typeof msg.stints === 'string' ? msg.stints : null);
    if (msg.type === 'map-driver') return void pipeline.setMapDriver(msg.name);
    if (msg.type !== 'mark' || !capture) return;
    const idx = fieldModel.playerIndex();
    const car = idx == null ? null : fieldModel.getCar(idx);
    const lap = car && car.lapData;
    const ok = capture.addMarker(msg, {
      sessionTime: Math.round(fieldModel.getSessionTime() * 1000) / 1000,
      lap: lap ? lap.currentLapNum : null,
      lapDistance: lap ? Math.round(lap.lapDistance) : null,
      position: lap ? lap.carPosition : null,
      speed: car && car.telemetry ? car.telemetry.speed : null,
    });
    // Only a plain word reaches the terminal: anyone on the Wi-Fi can send this.
    if (ok && typeof msg.tag === 'string' && msg.tag !== 'mark' && /^[\w-]{1,20}$/.test(msg.tag)) console.log(`[capture] mark tagged: ${msg.tag}`);
    else if (ok) console.log(`[capture] mark at lap ${lap ? lap.currentLapNum : '?'}, ${lap ? Math.round(lap.lapDistance) : '?'} m`);
  }

  // Debrief screens fetch these on demand.
  const MODEL_INFO = (() => {
    try {
      return { overtake: require('./ml/modelInfo').overtakeInfo() };
    } catch (_) {
      return { overtake: null };
    }
  })();
  // A saved debrief from before the calls were kept with it: grade them from race.db instead, where
  // every car's laps and the calls are (re-processing a recording fills them for old races).
  // The race.db session behind a saved debrief (by its id), or null.
  function storeSessionOf(id) {
    const s = store && [...debrief.view().sessions, ...debrief.older().sessions].find((x) => x.id === id);
    return s ? findStoreSession(store.db, { uid: s.uid, track: s.track, sessionType: s.sessionType, startedAt: s.startedAt }) : null;
  }
  function auditWithStore(id) {
    const a = /** @type {any} */ (debrief.audit(id));
    if (a.error || a.calls.length || (a.stops || []).length || !store) return a;
    try {
      const sid = storeSessionOf(id);
      return sid ? auditFromStore(store.db, sid) : a;
    } catch (err) {
      console.warn(`[store] couldn't grade the calls from race.db: ${err.message}`);
      return a;
    }
  }

  function api(pathname, params) {
    const lap = (k) => (params.get(k) ? Number(params.get(k)) : null);
    // b: a lap number, or a rival's best lap ('r<carIndex>').
    const b = params.get('b');
    if (pathname === '/api/debrief/compare') return debrief.compare(params.get('session'), lap('a'), b && RIVAL_ID.test(b) ? b : lap('b'));
    if (pathname === '/api/debrief/rivals') return debrief.rivals(params.get('session'));
    if (pathname === '/api/debrief/audit') return auditWithStore(params.get('session'));
    if (pathname === '/api/debrief/field') return debrief.fieldLaps(params.get('session'));
    if (pathname === '/api/debrief/review') {
      const sid = storeSessionOf(params.get('session'));
      return sid ? { plan: planVsActual(store.db, sid), radio: radioScorecard(store.db, sid), homework: homework(store.db, sid) } : { error: 'This race is not in the race store.' };
    }
    if (pathname === '/api/debrief/battles') {
      const sid = storeSessionOf(params.get('session'));
      return sid ? battles(store.db, sid) : { error: 'This race is not in the race store.' };
    }
    if (pathname === '/api/debrief/older') return debrief.older();
    if (pathname === '/api/setups') return setupLibrary();
    // The outline of a track by its name, as the map in Race analysis needs it (null until a clean lap has drawn it).
    if (pathname === '/api/outline') {
      const id = Object.entries(TRACKS).find(([, name]) => name === params.get('track'));
      return { outline: id ? outlines.get(Number(id[0])) : null };
    }
    // Corner trends: the tracks a trend can be drawn for, or one track's corners across your sessions there.
    if (pathname === '/api/corners') {
      if (!store) return { error: 'Corner trends come from the race store, which a replay doesn\'t use.' };
      return params.get('track') ? cornerTrends(store.db, params.get('track')) : { tracks: cornerTracks(store.db) };
    }
    if (pathname === '/api/trends') return store ? trends(store.db) : { error: 'Across-race trends come from the race store, which a replay doesn\'t use.' };
    if (pathname === '/api/profile') return store ? driverProfile(store.db) : { error: 'The driver profile comes from the race store, which a replay doesn\'t use.' };
    const { analysis } = pipeline.snapshot();
    if (pathname === '/api/plan') return sandboxAnswer(analysis && analysis.racePlan, params.get('stints'));
    if (pathname === '/api/models') return { ...MODEL_INFO, tyre: analysis ? analysis.tyreModel : null };
    return null;
  }

  // A phone that scanned the pairing QR code can save setup names, stars and notes (src/server/httpServer.js); a replay has nothing to save to.
  const pairKey = opts.demoFile ? null : loadPairKey(dataDir);
  const post = (pathname, body) => {
    if (pathname === '/api/setups/note') {
      saveSetupNote(body);
      return { ok: true };
    }
    return null;
  };
  const server = startServer({ httpPort: opts.httpPort, host: opts.httpHost, getSnapshot: pipeline.snapshot, onClientMessage, api, tls: opts.tls, onPortInUse, pairKey, post });

  let socket = null;
  let recorder = null;
  const replay = new AbortController();

  // Live only: a replay has nothing new to record.
  function record(dir) {
    if (opts.demoFile) return null;
    if (capture) return capture.dir;
    capture = createCaptureSession({ dir, meta: { version: require('../package.json').version, udpPort: opts.udpPort, node: process.version } });
    pipeline.setCapture(path.basename(dir));
    console.log(`[capture] saving this session to ${capture.dir}`);
    console.log('[capture] tap MARK on the dashboard (or press M) whenever a call looks wrong, is missing, or you lock up / spin');
    return dir;
  }
  async function stopRecording() {
    const c = capture;
    if (!c) return;
    capture = null;
    pipeline.setCapture(null);
    await c.close();
    console.log(`[capture] saved ${c.dir}`);
  }

  if (opts.demoFile) {
    console.log(`[demo] replaying ${opts.demoFile} (looping)`);
    // Each loop replays the same sessionUID, so FieldModel can't detect the
    // restart on its own - reset explicitly before every pass.
    startReplay({ filePath: opts.demoFile, onPacket, onLoopStart: fieldModel.reset, speed: opts.speed, signal: replay.signal }).catch((err) => {
      console.error(`[demo] replay failed: ${err.message}`);
      onReplayError(err);
    });
  } else {
    if (opts.recordFile) {
      recorder = createRecorder(opts.recordFile);
      console.log(`[record] capturing raw packets to ${opts.recordFile}`);
    }
    if (opts.captureDir) record(opts.captureDir);
    socket = startUdpListener({
      port: opts.udpPort,
      host: opts.udpHost,
      onPacket,
      onError: (err) => intake.fail(err),
      onRawPacket: (buf) => {
        intake.note(buf);
        if (capture) capture.recordPacket(buf);
        else if (recorder) recorder.record(buf);
      },
    });
  }

  // The desktop Library's Delete: the session's debrief, and its rows in the race store.
  function deleteSession(id) {
    const gone = debrief.remove(id);
    if (!gone) return false;
    if (gone.uid && store) store.deleteSession(gone.uid);
    if (gone.uid) memory.forget(gone.uid); // what the race taught the track goes with it
    return true;
  }

  // The "learn from this race" switch of a saved session. Off: what it taught the tracks is forgotten (turning
  // it back on does not bring that back). False if the session isn't in the race store.
  const learns = (id) => {
    const uid = debrief.uidOf(id);
    return uid && store ? store.learns(uid) : null;
  };
  function setLearn(id, on) {
    const uid = debrief.uidOf(id);
    if (!uid || !store || !store.setLearn(uid, on)) return false;
    if (!on) memory.forget(uid);
    return true;
  }

  // Reads the setup spreadsheet and keeps its F1 26 tab as setups.json. A file that can't be read changes nothing.
  async function importSetups(file) {
    let sheet;
    try {
      sheet = parseSetupSheet(file);
    } catch (err) {
      if (/F1 26|no circuits/i.test(err.message)) throw err;
      throw new Error(`That is not a spreadsheet Undercut can read (${err.message}). Choose the setups .xlsx.`);
    }
    if (!sheet.circuits.length) throw new Error('The F1 26 tab has no circuits in it');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(`${setupsFile}.tmp`, JSON.stringify(sheet));
    fs.renameSync(`${setupsFile}.tmp`, setupsFile);
    setups = sheet;
    pipeline.setSetups(sheet);
    return { game: sheet.game, circuits: sheet.circuits.length };
  }
  // The setup library: every setup run at each track, with its stats and your names and stars (analysis/setupLibrary.js).
  function setupLibrary() {
    if (!store) return { error: 'The setup library comes from the race store, which a replay does not use.' };
    return { sheet: setups ? setups.game : null, tracks: buildLibrary({ sessions: store.setupLibrarySessions(), notes: store.setupNotes(), sheet: setups }) };
  }
  const saveSetupNote = (input) => {
    if (!store) throw new Error('The race store is not available');
    store.saveSetupNote(input);
    pipeline.invalidateNotes(); // the garage screen shows the name and star at once
  };
  const setupsInfo = () => (setups ? { game: setups.game, circuits: setups.circuits.length } : null);

  let stopped = null;
  function stop() {
    if (stopped) return stopped;
    clearInterval(engineTick);
    replay.abort();
    pipeline.flush();
    if (store) store.close();
    if (socket) socket.close();
    server.close();
    // The capture files finish writing (gzip trailer) before this resolves.
    stopped = (async () => {
      if (recorder) await recorder.close();
      if (capture) await capture.close();
    })();
    return stopped;
  }

  return {
    server: server.server,
    udp: socket,
    snapshot: pipeline.snapshot,
    clients: server.clients,
    record,
    stopRecording,
    recording: () => (capture ? capture.dir : null),
    // The game is sending telemetry right now (a replay isn't racing).
    live: () => !opts.demoFile && !!pipeline.snapshot().connected,
    deleteSession,
    importSetups,
    setupsInfo,
    setupLibrary,
    saveSetupNote,
    invalidateHistory: pipeline.invalidateHistory,
    learns,
    setLearn,
    // Forget paired phones: a new key, at once (a replay saves nothing, so it keeps none, but the next live start uses it).
    unpair: () => {
      const key = newPairKey(dataDir);
      if (pairKey) server.setPairKey(key);
    },
    stop,
  };
}

function main() {
  let opts;
  try {
    opts = parseCli(process.argv.slice(2));
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(1);
  }
  if (opts.help) {
    console.log(USAGE);
    return;
  }
  const bridge = start(opts);

  let shuttingDown = false;
  async function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\n[main] shutting down');
    // Replay's pending setTimeout would otherwise keep the process alive.
    const exit = setTimeout(() => process.exit(0), 3000);
    try {
      await bridge.stop();
    } finally {
      clearTimeout(exit);
      process.exit(0);
    }
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // Closing the Windows terminal with the X sends SIGHUP, about 10 s before the kill.
  process.on('SIGHUP', shutdown);
}

if (require.main === module) main();

module.exports = { parseCli, start };
