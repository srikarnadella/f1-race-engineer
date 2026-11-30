// Collects one session for the race store (data/store.js) as it is driven:
// the cars, every car's laps (the lap dataset's own recorder), the game's
// events, the engineer's calls and radio cards, the weather, and the lap
// traces the debrief kept. A flashback takes back whatever it undid. The
// session is handed to `write` at each lap you complete, when the game sends its final classification, when the next one starts,
// and on flush() (writing the same session again replaces it).
const { createLapRecorder } = require('./laps');
const { setupValues, setupExtras } = require('../analysis/setupCompare');

const NO_CAR = 255;
const SKIP_EVENTS = new Set(['BUTN']); // button presses: many a second, nothing happened
const REWIND_S = 0.5;
const ISSUE_KIND = { frontLock: 'front_lock', rearLock: 'rear_lock', spin: 'wheelspin', understeer: 'understeer' };
const idx = (v) => (v == null || v === NO_CAR ? null : v);

function createSessionRecorder(fieldModel, { write, debrief = null }) {
  const clock = fieldModel.clock || (() => Date.now());
  let rec = null;

  function start() {
    return {
      generation: fieldModel.getGeneration(), uid: null, session: null, playerIdx: null, startedAt: clock(), endedAt: clock(),
      laps: createLapRecorder(fieldModel, { raceId: null }), cars: new Map(), history: new Map(), classification: null,
      events: [], lastEventSeq: 0, calls: [], radio: [], radioSeen: new Map(), weather: [], lastTime: 0, debriefRecord: null,
      settings: [], issues: [], setups: [], lapSeen: null,
    };
  }

  // Everything after game time t never happened (a flashback to t).
  function rewind(t) {
    const kept = (xs) => xs.filter((x) => x.sessionTime <= t);
    rec.events = kept(rec.events);
    rec.calls = kept(rec.calls);
    rec.radio = kept(rec.radio);
    rec.weather = kept(rec.weather);
    rec.settings = kept(rec.settings);
    rec.setups = kept(rec.setups);
    rec.issues = kept(rec.issues);
    rec.radioSeen = new Map(rec.radio.map((r) => [r.topic, `${r.severity}|${r.message}`]));
  }

  // Once per engine tick, with the snapshot it built.
  function sync(snap) {
    // A new session: the field has already moved on, so the old one goes as it was last seen.
    if (rec && rec.generation !== fieldModel.getGeneration()) {
      save();
      rec = null;
    }
    if (!rec) rec = start();
    const session = fieldModel.getSession();
    if (!session) return;
    const t = fieldModel.getSessionTime();
    if (t < rec.lastTime - REWIND_S) rewind(t);
    rec.lastTime = t;
    rec.endedAt = clock();
    rec.session = session;
    rec.uid = String(fieldModel.getSessionUID());
    rec.playerIdx = fieldModel.playerIndex();
    const cl = fieldModel.getClassification();
    rec.classification = cl || rec.classification;
    if (debrief) rec.debriefRecord = debrief.current();
    rec.laps.sync();
    // The result is in: the race is over, so keep it now, not when the next session starts or the app closes.
    const resultIn = !!cl && !rec.savedResult;

    for (const car of fieldModel.orderedByPosition()) {
      const p = car.participant || {};
      const ld = car.lapData;
      rec.cars.set(car.carIndex, {
        carIdx: car.carIndex, driver: p.name || `Car ${car.carIndex}`, teamId: p.teamId ?? null, raceNumber: p.raceNumber ?? null,
        isPlayer: car.carIndex === rec.playerIdx, isAi: p.aiControlled ?? null, grid: ld.gridPosition || null, finish: ld.carPosition,
        resultStatus: ld.resultStatus, numPitStops: ld.numPitStops,
      });
      if (car.sessionHistory) rec.history.set(car.carIndex, car.sessionHistory);
    }

    const player = rec.playerIdx == null ? null : fieldModel.getCar(rec.playerIdx);
    const playerLap = player && player.lapData ? player.lapData.currentLapNum : 0;
    const lapOf = (i) => {
      const c = i == null ? null : fieldModel.getCar(i);
      return c && c.lapData ? c.lapData.currentLapNum : playerLap;
    };

    for (const e of fieldModel.getRecentEvents()) {
      if (e.seq <= rec.lastEventSeq) continue;
      rec.lastEventSeq = e.seq;
      if (SKIP_EVENTS.has(e.code)) continue;
      const carIdx = idx(e.vehicleIdx ?? e.overtakerIdx);
      rec.events.push({
        sessionTime: e.sessionTime ?? t, lapNum: e.code === 'PENA' && e.lapNum > 0 ? e.lapNum : lapOf(carIdx), code: e.code, description: e.name,
        carIdx, otherCarIdx: idx(e.otherVehicleIdx ?? e.overtakenIdx), value: e.timeS ?? e.lapTimeS ?? (e.speedKmh != null ? Math.round(e.speedKmh * 10) / 10 : null),
      });
    }

    const call = snap && snap.strategy && snap.strategy.call;
    const last = rec.calls[rec.calls.length - 1];
    if (call && (!last || last.action !== call.action || last.kind !== (call.kind ?? null))) {
      rec.calls.push({ sessionTime: t, lapNum: playerLap, action: call.action, kind: call.kind ?? null, reason: call.reason ?? null });
    } else if (call && call.kind == null) {
      // A qualifying call (no kind) is a live reading: keep the last, not the lap start's "0.001 up on your best".
      last.reason = call.reason ?? null;
    }
    for (const i of (snap && snap.insights) || []) {
      const sig = `${i.severity}|${i.message}`;
      if (rec.radioSeen.get(i.id) === sig) continue;
      rec.radioSeen.set(i.id, sig);
      rec.radio.push({ sessionTime: t, lapNum: playerLap, topic: String(i.id), severity: i.severity ?? null, message: i.message });
    }

    const now = (session.forecast || []).find((f) => f.timeOffsetMin === 0 && f.sessionType === session.sessionType);
    const w = { weather: session.weather, trackTemp: session.trackTemperature, airTemp: session.airTemperature, rainPct: now ? now.rainPercentage : null };
    const lw = rec.weather[rec.weather.length - 1];
    if (!lw || ['weather', 'trackTemp', 'airTemp', 'rainPct'].some((k) => lw[k] !== w[k])) rec.weather.push({ sessionTime: t, lapNum: playerLap, ...w });

    // The player's settings when they change (bias and diff can move mid-race from the wheel), and
    // what the car did at each corner (locks, wheelspin, understeer) with the settings at the time.
    const me = rec.playerIdx != null ? fieldModel.getCar(rec.playerIdx) : null;
    const st = (me && me.status) || {};
    const su = (me && me.setup) || {};
    const setting = { brakeBias: st.frontBrakeBias ?? su.brakeBias ?? null, diffOn: su.onThrottle ?? null, diffOff: su.offThrottle ?? null, engineBraking: su.engineBraking ?? null, ersMode: st.ersDeployMode ?? null };
    const ls = rec.settings[rec.settings.length - 1];
    if (Object.values(setting).some((v) => v != null) && (!ls || Object.keys(setting).some((k) => ls[k] !== setting[k]))) rec.settings.push({ sessionTime: t, lapNum: playerLap, ...setting });
    // The whole setup, whenever any of it changes: what the car ran, for the setup history.
    if (me && me.setup) {
      const values = { ...setupValues(me.setup), ...setupExtras(me.setup) };
      const lastRun = rec.setups[rec.setups.length - 1];
      if (!lastRun || Object.keys(values).some((k) => lastRun.values[k] !== values[k])) rec.setups.push({ sessionTime: t, lapNum: playerLap, values });
    }
    for (const e of fieldModel.takePlayerBalanceEvents ? fieldModel.takePlayerBalanceEvents() : []) {
      rec.issues.push({ sessionTime: t, lapNum: e.lapNum, distM: e.distM, kind: ISSUE_KIND[e.type] || e.type, wheel: e.wheel, brakeBias: setting.brakeBias, diffOn: setting.diffOn });
    }
    // A lap of yours completed: write the session so far (it replaces the last copy), so a crash loses one lap, not the race.
    // Without the lap traces: with them the write took 250-300 ms on the engine's thread late in a 23-lap race, without
    // them ~10 ms. The full session (traces too) is written at the result, the next session and on close.
    const lapDone = rec.lapSeen != null && playerLap > rec.lapSeen;
    rec.lapSeen = playerLap;
    if (resultIn) {
      rec.savedResult = true;
      save();
    } else if (lapDone) save({ traces: false });
  }

  // The session as the store writes it, or null if no lap was completed.
  function finished({ traces: withTraces = true } = {}) {
    if (!rec || !rec.session) return null;
    const official = rec.classification ? rec.classification.cars : null;
    const laps = rec.laps.rows().map((l) => {
      const h = rec.history.get(l.carIndex);
      const hl = h && h.laps[l.lapNum - 1];
      return { ...l, s1: hl ? hl.s1 || null : null, s2: hl ? hl.s2 || null : null, s3: hl ? hl.s3 || null : null, valid: hl ? hl.valid : null };
    });
    if (!laps.length) return null;
    const lapsOf = new Map();
    for (const l of laps) lapsOf.set(l.carIndex, [...(lapsOf.get(l.carIndex) || []), l]);

    const cars = [...rec.cars.values()].map((c) => {
      const mine = lapsOf.get(c.carIdx) || [];
      const fc = official && official[c.carIdx];
      const best = mine.reduce((m, l) => (m == null || l.lapMs < m ? l.lapMs : m), null);
      return {
        ...c,
        grid: (fc && fc.gridPosition) || c.grid,
        finish: (fc && fc.position) || c.finish,
        resultStatus: fc ? fc.resultStatus : c.resultStatus,
        points: fc ? fc.points : null,
        lapsCompleted: fc ? fc.numLaps : mine.length,
        bestLapMs: (fc && fc.bestLapTimeInMS) || best,
        raceTimeMs: fc && fc.totalRaceTimeS > 0 ? Math.round(fc.totalRaceTimeS * 1000) : null,
        penaltiesS: fc ? fc.penaltiesTimeS : null,
        numPitStops: fc ? fc.numPitStops : c.numPitStops,
      };
    });

    // A new stint where the compound changes or the tyres get younger (a stop).
    const stints = [];
    for (const [carIdx, ls] of lapsOf) {
      let cur = null;
      for (const l of ls) {
        if (!cur || (l.compound != null && l.compound !== cur.compound) || (l.tyreAge != null && cur.lastAge != null && l.tyreAge < cur.lastAge)) {
          cur = { carIdx, stintNum: (cur ? cur.stintNum : 0) + 1, compound: l.compound, startLap: l.lapNum, endLap: l.lapNum, lastAge: l.tyreAge };
          stints.push(cur);
        } else Object.assign(cur, { endLap: l.lapNum, lastAge: l.tyreAge ?? cur.lastAge });
      }
    }

    const d = rec.debriefRecord;
    const traces = [];
    if (d && withTraces) {
      // Laps traced from the line: an out-lap is only traced from the pit exit.
      for (const [lapNum, t] of d.traces) if (t.startedAtLine) traces.push({ carIdx: d.playerIdx ?? rec.playerIdx, lapNum, points: t.points });
      for (const [carIdx, t] of d.rivalBest || []) traces.push({ carIdx, lapNum: t.lapNum, points: t.points });
    }

    return {
      uid: rec.uid, session: rec.session, playerIdx: rec.playerIdx, startedAt: rec.startedAt, endedAt: rec.endedAt, official: !!official,
      cars, laps, stints, traces: traces.filter((t) => rec.cars.has(t.carIdx)),
      events: rec.events, calls: rec.calls, radio: rec.radio, weather: rec.weather, settings: rec.settings, issues: rec.issues, setups: rec.setups,
    };
  }

  function save(opts) {
    const s = finished(opts);
    if (s) write(s);
  }

  // The session so far, up to the last packet (on shutdown, or the end of a replay).
  function flush() {
    if (rec && rec.session && rec.generation === fieldModel.getGeneration()) rec.laps.sync();
    save();
  }

  return { sync, flush };
}

module.exports = { createSessionRecorder };
