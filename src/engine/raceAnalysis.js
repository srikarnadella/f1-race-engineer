// Field-wide numbers the game's own HUD never shows: each car's clean-lap
// pace, whether gaps are growing or shrinking per lap, what a pit stop
// actually costs at this track today, and where the player would rejoin if
// they boxed now. Recomputed on every snapshot tick from FieldModel.

const { createWeatherAnalysis, groupOf, RAIN_IMMINENT_LAPS } = require('./weather');
const { raceLapsLeft, RACE_SESSION_TYPES } = require('../state/race');
const { withoutSlowLaps } = require('../lib/laps');
const { median } = require('../lib/stats');
const { createTrackMemory } = require('../state/trackMemory');
const { fitDegradation, stopPayback } = require('../ml/tyreModel');
const { pairFeatures, featureSpread } = require('../ml/overtakeFeatures');
const { passRange } = require('../ml/passRange');
const { forecastAttack } = require('../analysis/attackForecast');
const { strategyOptions, intersNowGain } = require('../analysis/strategyOptions');
const { battleCall } = require('../analysis/battleCall');
const { projectBattery, lineBatteryPct } = require('../analysis/batteryProjection');
const { pitTiming, wearRange } = require('../analysis/pitTiming');
const { expectedStopIn, learned, maxWear } = require('../analysis/rivalStops');
const { damageLoss, MINI_SECTORS } = require('../analysis/damageLoss');
const { qualifying } = require('../analysis/qualifying');
const { createTyreTempTracker } = require('../analysis/tyreTemps');
const { racePlan, planOdds, planUncertainty, pricePlan, parseStints } = require('../analysis/racePlan');

// The overtake model (LightGBM trained on recorded races, ml/overtake_lgbm.py) and its range live in ml/passRange.js.
const MIN_DEG_CARS = 5;
const MIN_DEG_LAPS = 25;
const PRACTICE_TYPES = new Set([1, 2, 3, 4]);
const SHOOTOUT_TYPES = new Set([10, 11, 12, 13, 14]);
// The game's 5-lap race length: three had no AI stops (15 Oct 2026). 25% races and longer do have the stop.
const SHORT_RACE_LAPS = 5;
const GAME_RULES = 'game'; // track-memory key for what holds at every track
function passChance(attacker, defender) {
  const f = attacker && defender && pairFeatures(attacker, defender);
  if (!f || f.gapS > 3) return null;
  const r = passRange(f, featureSpread(attacker, defender));
  if (!r) return null;
  return { p: r.p, level: r.level, horizonS: r.horizonS, range: { lo: r.lo, hi: r.hi, levelLo: r.levelLo, levelHi: r.levelHi } };
}

// Where passes happen at each track, learned from recorded races
// (npm run train:overtake) - the prior for the attack forecast, topped up
// live with this session's own passes.
let PASS_HOTSPOTS = {};
try {
  PASS_HOTSPOTS = require('../ml/models/pass-hotspots.json').tracks || {};
} catch (_) {
  PASS_HOTSPOTS = {};
}
function knownPassesAt(trackId, trackLength, sessionPasses, usePrior = true) {
  const prior = usePrior ? PASS_HOTSPOTS[trackId] : null;
  const out = sessionPasses.map((p) => p.atM);
  // Only trust the stored map if it's for this layout (same length).
  if (prior && trackLength && Math.abs(prior.lengthM - trackLength) < 50) {
    prior.counts.forEach((n, i) => {
      for (let k = 0; k < n; k++) out.push((i + 0.5) * prior.binM);
    });
  }
  return out;
}

// Fuel used per lap across the field (median of lap-to-lap drops).
function fieldBurnKgPerLap(cars) {
  const drops = [];
  for (const car of cars) {
    const h = car.lapHistory.filter((l) => l.fuelKg != null);
    for (let k = 1; k < h.length; k++) if (h[k].lapNum === h[k - 1].lapNum + 1 && h[k - 1].fuelKg > h[k].fuelKg) drops.push(h[k - 1].fuelKg - h[k].fuelKg);
  }
  return drops.length >= 3 ? median(drops) : 1.6;
}

const PACE_LAPS = 3;
const RECENT_LAPS = 5;
const DRS_RANGE_MS = 1000;
const MAX_PROJECTION_LAPS = 30;
const TRAFFIC_MS = 1500;
// The prediction is judged 25 s after the stop (scripts/accuracy.js), when the out-lap has hardly begun and
// about a quarter of the stop's loss is still to come. On 79 recorded stops charging the whole loss put the
// car 1.66 places too far back (error 3.13); charging three quarters of it, to the player and to the cars
// due to stop alike, gives 0.11 (2.80), and 0.54 (2.90) held out race by race. Single races still range
// from 3.5 places too optimistic to 3 too pessimistic: the recorded races differ more than the model.
const REJOIN_LOSS_SHARE = 0.75;
// How far a stop's cost could be from the typical one, a robust standard deviation of the stops measured
// this session (1.4826 x the median absolute deviation); under three of them it is a guess, wider for a
// track estimate than for one measurement. First guesses: the recorded stops measured 18 to 24 s.
const LOSS_SPREAD_FEW_MS = 2500;
const LOSS_SPREAD_GUESS_MS = 3500;
function lossSpreadMs(samples, few) {
  if (samples.length < 3) return few;
  const m = median(samples);
  return Math.max(500, Math.round(1.4826 * median(samples.map((x) => Math.abs(x - m)))));
}
const RANGE_Z = 1.28; // 80%
const PIT_LOSS_SANE_RANGE_MS = [8000, 45000];
// A new best lap to box on must hold this long before it's shown.
const PICK_SETTLE_MS = 5000;

// Rough pit-lane time loss by F1 trackId (pit entry to exit vs. a racing
// lap, stationary time included). Only a starting point: as soon as anyone
// completes a stop this session, the measured figure replaces it.
const PIT_LOSS_ESTIMATE_MS = {
  0: 19000, 2: 22000, 3: 23000, 4: 21000, 5: 19000, 6: 18000, 7: 20000, 9: 20000,
  10: 18000, 11: 23000, 12: 28000, 13: 22000, 14: 21000, 15: 20000, 16: 21000, 17: 20000,
  19: 22000, 20: 19000, 26: 21000, 27: 27000, 29: 20000, 30: 20000, 31: 20000, 32: 25000,
};
const PIT_LOSS_FALLBACK_MS = 22000;

// Bodywork the Car Damage packet reports, in %. Only the front wing can be
// changed at a stop in the F1 games. Below DAMAGE_MIN_PCT it's a scratch.
/** @type {[string, string, boolean][]} */
const DAMAGE_PARTS = [
  ['frontLeftWingDamage', 'Front-left wing', true],
  ['frontRightWingDamage', 'Front-right wing', true],
  ['rearWingDamage', 'Rear wing', false],
  ['floorDamage', 'Floor', false],
  ['diffuserDamage', 'Diffuser', false],
  ['sidepodDamage', 'Sidepod', false],
];
const DAMAGE_MIN_PCT = 10;
// More damage than this on top counts as a new hit: measure from there.
const DAMAGE_STEP_PCT = 10;
const DAMAGE_LAPS = 3;
// The field crawls under a safety car (1) or VSC (2) while the pit lane
// speed limit doesn't change, so a stop costs a fraction of its usual time.
// Rough real-world ratios; the reason a stop under yellow is "cheap".
const NEUTRALISED_PIT_LOSS_FACTOR = { 1: 0.55, 2: 0.65 };
const NEUTRALISED_LABEL = { 1: 'SC', 2: 'VSC' };

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const DRY = new Set([16, 17, 18]);
// Resamples for the tyre fit's 90% range: 100 is ~10 ms a refit, and the 5th/95th
// percentiles of 100 are steady to a few ms/lap.
const TYRE_FIT_RESAMPLES = 100;

// Average of the last few laps that weren't pit or safety-car laps.
function cleanPaceMs(car) {
  // Slow against the recent laps, not the whole race: when rain slows everyone,
  // the slow laps are the pace now. Only laps on the kind of tyre fitted now
  // (slicks or wets): a dry slick lap averaged into a wet stint is no pace at all.
  // And only this stint: worn-set laps averaged with fresh-set ones lag the pace for laps after a stop.
  // A stint starts after a pit lap, or where tyre age drops (a change under a red flag has no pit lap).
  const now = groupOf(car.status && car.status.visualTyreCompound);
  const sameKind = (l) => !now || !groupOf(l.compound) || groupOf(l.compound) === now;
  const h = car.lapHistory;
  let from = 0;
  for (let k = 0; k < h.length; k++) {
    if (h[k].pit) from = k + 1;
    else if (k > 0 && h[k].tyreAge != null && h[k - 1].tyreAge != null && h[k].tyreAge < h[k - 1].tyreAge) from = k;
  }
  const stint = h.slice(from);
  const clean = withoutSlowLaps(stint.filter((l) => !l.neutralised && l.lapNum > 1 && sameKind(l)).slice(-RECENT_LAPS)).slice(-PACE_LAPS);
  return clean.length ? Math.round(avg(clean.map((l) => l.lapMs))) : null;
}

// Signed gap between two cars in an ordered list, summing the intervals in
// between (each car only reports its interval to the car directly ahead).
// Negative = `theirIdx` is ahead of `myIdx`.
// After a pass the game keeps the old interval for a second or two: a car alongside read 5.0 s, and one
// 400 m up the road 0.1 s (Spa, 20 Oct 2026). When the interval contradicts the distance on track
// (over 2 s for under 100 m, under 0.5 s for over 300 m), use distance / speed.
function intervalMs(ahead, car) {
  const ms = car.lapData.deltaToCarInFrontInMS || 0;
  const dM = ahead.lapData.totalDistance - car.lapData.totalDistance;
  const stale = (ms > 2000 && dM >= 0 && dM < 100) || (ms < 500 && dM > 300);
  if (!stale || car.lapData.pitStatus || ahead.lapData.pitStatus) return ms;
  const mps = car.telemetry && car.telemetry.speed > 50 ? car.telemetry.speed / 3.6 : 60;
  return Math.round((dM / mps) * 1000);
}

function gapBetweenMs(ordered, myIdx, theirIdx) {
  const [from, to] = theirIdx < myIdx ? [theirIdx, myIdx] : [myIdx, theirIdx];
  let sum = 0;
  for (let k = from + 1; k <= to; k++) sum += intervalMs(ordered[k - 1], ordered[k]);
  return theirIdx < myIdx ? -sum : sum;
}

const fittedSet = (car) => (car.tyreSets || []).find((x) => x.fitted) || null;

// When this car is expected to box (laps from now), from its tyres and
// whether it still owes the compulsory stop. Dry races only.
function stopInLapsOf(car, session, dry, stopShare, stopWear, startWear, noStopRule) {
  if (!car.lapData || !isRunning(car)) return null;
  // In the pit lane: the stop is happening now (its gap reads as the car ahead's until it rejoins).
  if (car.lapData.pitStatus !== 0) return 0;
  if (!dry || !car.status || !DRY.has(car.status.visualTyreCompound)) return null;
  const set = fittedSet(car);
  return expectedStopIn({
    compound: car.status.visualTyreCompound,
    age: car.status.tyresAgeLaps,
    usableLife: set ? set.usableLife : null,
    owesStop: !noStopRule && !car.lapData.numPitStops,
    lapsLeft: raceLapsLeft(session, car.lapData),
    stopShare,
    wear: maxWear(car),
    startWear,
    stopWear,
  });
}

const isRunning = (car) => car.lapData && (car.lapData.resultStatus == null || car.lapData.resultStatus === 2);
// Driver name from the Participants packet, which may not have arrived yet.
const nameOf = (car, fallback = `Car ${car.carIndex}`) => (car.participant && car.participant.name) || fallback;

// If the player boxed now: their time behind the leader grows by the pit
// loss; so do the cars already in the pit lane and the ones due to stop this lap,
// and everyone else stays out. Where does that slot in?
// The game reports a gap to the leader of 0 while a car is in the pit lane
// and for ~8s after it rejoins (seen on a real F1 26 race). Taken literally,
// every car mid-stop counts as leading the race, which put a rejoin in a
// pit cycle 8 places out (npm run accuracy) - so an unknown gap takes the
// time of the car ahead in the running order instead.
function timesBehindLeader(ordered) {
  const t = new Map();
  let prev = 0;
  for (const c of ordered) {
    const d = c.lapData.deltaToRaceLeaderInMS;
    prev = c.lapData.carPosition === 1 ? 0 : d > 0 ? d : prev;
    t.set(c.carIndex, prev);
  }
  return t;
}

// fieldLossMs: what a stop costs the others (loss can carry the player's own penalty).
// stopIn: carIndex -> laps until each rival's predicted stop (rivalStops), if known.
function predictRejoin(ordered, player, loss, { fieldLossMs = loss, stopIn = null, share = 1, extraMs = 0, spreadMs = 0 } = {}) {
  if (!player.lapData || player.lapData.pitStatus !== 0) return null;
  // Our own gap unknown (just out of the pits, or a red flag): no guess beats a wrong one.
  if (player.lapData.carPosition !== 1 && !(player.lapData.deltaToRaceLeaderInMS > 0)) return null;
  const times = timesBehindLeader(ordered);
  // share: how much of the stop's loss has been paid at the moment the prediction is judged; extraMs (a
  // penalty served in the box) is paid in full. The cars due to stop pay the same share.
  const myTime = (times.get(player.carIndex) || 0) + loss * share + extraMs;
  // A car already in the pit lane still has its stop to pay: it comes out at its time going in plus
  // the loss, not where the road has it now. Counted where the road had it, AI pit waves put ~3 such
  // cars ahead of every stop and the rejoin read 4 places too far back (npm run accuracy).
  // The same for a car due to stop this lap: AI cars stop in waves, and charging the ones due this
  // lap took the error from 4.2 to 2.7 places (due within a lap: 3.2 - most of those stop after you're out).
  const midStop = (c) => c.lapData.pitStatus > 0 && c.pitEntryBehindLeaderMs != null;
  const dueNow = (c) => c.lapData.pitStatus === 0 && !!stopIn && stopIn.get(c.carIndex) === 0;
  const timeOf = (c) => {
    if (midStop(c)) return c.pitEntryBehindLeaderMs + fieldLossMs * share;
    return (times.get(c.carIndex) || 0) + (dueNow(c) ? fieldLossMs * share : 0);
  };
  const others = ordered
    .filter((c) => c.carIndex !== player.carIndex && isRunning(c))
    .map((c) => ({ car: c, t: timeOf(c) }))
    .sort((a, b) => a.t - b.t);
  // Most of the field without a gap is a red flag or a restart, not a race order.
  const known = others.filter((o) => o.car.lapData.carPosition === 1 || o.car.lapData.deltaToRaceLeaderInMS > 0 || midStop(o.car)).length;
  if (known < others.length / 2) return null;
  const aheadList = others.filter((o) => o.t < myTime);
  const ahead = aheadList[aheadList.length - 1];
  const behind = others.find((o) => o.t >= myTime);
  const summary = (o, gapMs) => o && {
    carIndex: o.car.carIndex,
    name: nameOf(o.car),
    gapMs: Math.round(gapMs),
    tyreCompound: o.car.status ? o.car.status.visualTyreCompound : null,
    tyresAgeLaps: o.car.status ? o.car.status.tyresAgeLaps : null,
  };
  const placeAt = (t) => others.filter((o) => o.t < t).length + 1;
  const position = aheadList.length + 1;
  const reach = RANGE_Z * spreadMs * share;
  return {
    position,
    positionsLost: position - player.lapData.carPosition,
    // The places a stop that ran short or long (spreadMs: the scatter of measured stops) would give.
    range: { best: placeAt(myTime - reach), worst: placeAt(myTime + reach) },
    // Rejoining within this of the car ahead means a stint stuck in its dirty air.
    inTraffic: !!ahead && myTime - ahead.t < TRAFFIC_MS,
    ahead: summary(ahead, ahead ? myTime - ahead.t : 0),
    behind: summary(behind, behind ? behind.t - myTime : 0),
  };
}

// Builds pitTiming()'s inputs from the field. Only called once the player's
// degradation is trusted (the same bar as the stop pay-back).
/** @param {{ ordered: any, player: any, myPace: any, myDeg: any, tyreModel: any, lapsLeft: any, pitLossMs: any, stopIn: any, wingLossMs: any, prefer?: any, hold?: boolean, noStopRule: any }} args */
function pitTimingFor({ ordered, player, myPace, myDeg, tyreModel, lapsLeft, pitLossMs, stopIn, wingLossMs, prefer, hold, noStopRule }) {
  const degOf = (compound) => (tyreModel.compounds[compound] ? tyreModel.compounds[compound].degMsPerLap : 0);
  const age = player.status.tyresAgeLaps;
  const fitted = fittedSet(player);
  // The freshest dry set of each compound you have left.
  const freshest = new Map();
  for (const x of player.tyreSets || []) {
    if (!x.available || x.fitted || !DRY.has(x.visualTyreCompound)) continue;
    const b = freshest.get(x.visualTyreCompound);
    if (!b || x.lifeSpan > b.lifeSpan) freshest.set(x.visualTyreCompound, x);
  }
  // No Tyre Sets packet (older games, the synthetic demo): a new set of the same compound.
  const sets = freshest.size
    ? [...freshest.values()].map((x) => ({ compound: x.visualTyreCompound, gainMs: x.lapDeltaTimeMs ? -x.lapDeltaTimeMs : myDeg.degMsPerLap * age, degMs: degOf(x.visualTyreCompound) || myDeg.degMsPerLap, life: x.lifeSpan }))
    : [{ compound: player.status.visualTyreCompound, gainMs: myDeg.degMsPerLap * age, degMs: myDeg.degMsPerLap, life: Infinity }];
  const times = timesBehindLeader(ordered);
  const rivals = ordered
    .filter((c) => c.carIndex !== player.carIndex && isRunning(c))
    .map((c) => {
      const pace = cleanPaceMs(c);
      return {
        name: nameOf(c),
        position: c.lapData.carPosition,
        t: times.get(c.carIndex) || 0,
        paceDeltaMs: pace == null ? 0 : pace - myPace,
        degMs: c.status ? degOf(c.status.visualTyreCompound) : 0,
        age: c.status ? c.status.tyresAgeLaps : 0,
        stopIn: stopIn.get(c.carIndex) ?? null,
      };
    });
  return pitTiming({
    me: { t: times.get(player.carIndex) || 0, position: player.lapData.carPosition, compound: player.status.visualTyreCompound, degMs: myDeg.degMsPerLap, lifeLeft: fitted ? fitted.lifeSpan : null, stopped: noStopRule || player.lapData.numPitStops > 0, wingLossMs },
    sets,
    rivals,
    laps: Math.ceil(lapsLeft),
    pitLossMs,
    prefer,
    hold,
  });
}

// options.hotspotPrior: use the pass map learned from recorded races (off when
// evaluating on those same races, so they can't leak into the score).
// memory: earlier races' measurements by track (state/trackMemory.js); none by default.
// typicalLap(trackId): your typical race lap there from the race store (or null), the strategy sandbox's base lap.
/** @param {any} fieldModel @param {{ hotspotPrior?: boolean, memory?: any, typicalLap?: (trackId: number) => number | null }} [opts] */
function createRaceAnalysis(fieldModel, { hotspotPrior = true, memory = createTrackMemory(), typicalLap = (_trackId) => null } = {}) {
  const { clock } = fieldModel;
  const measuredLosses = new Map(); // `${carIndex}:${inLapNum}` -> ms; survives lapHistory rolling over
  const weatherAnalysis = createWeatherAnalysis();
  let seenGeneration = fieldModel.getGeneration();
  // The pit-timing pick (a lap number, or 'stay') and a different best lap
  // waiting to settle - it replaces the pick once it has held PICK_SETTLE_MS.
  // The plan you picked in the Race plan tab, for one session: { uid, stints } (choosePlan).
  let chosenPlan = null;
  let pitPick = null;
  let pitNext = { lap: null, since: 0 };
  // The tyre fit, with its 90% range, changes only when a lap completes: refit
  // then (~10 ms with the range), not on every 10 Hz tick. The key ignores
  // track order: a third of refits in a race were only an overtake.
  let tyreFit = { key: null, model: null };
  function tyreModelFor(ordered) {
    const key = ordered.map((c) => {
      const l = c.lapHistory && c.lapHistory[c.lapHistory.length - 1];
      return l ? `${c.carIndex}:${l.lapNum}:${l.lapMs}:${l.compound}` : '';
    }).sort().join('|');
    if (key !== tyreFit.key) tyreFit = { key, model: fitDegradation(ordered, fieldBurnKgPerLap(ordered), { bootstrap: TYRE_FIT_RESAMPLES }) };
    return tyreFit.model;
  }
  // The share of its set's rated life each car had used when it made its
  // first green-flag stop - how this race's AI is actually running it - and
  // the wear on its most-worn tyre then.
  const stopShares = [];
  const stopWears = []; // { compound, wear }
  // Cars whose first stop is already counted: a flashback to before it
  // brings the same stop round again with a new pit-entry time.
  const learnedFrom = new Set();
  // Each car's wear when its current set went on: carIndex -> { stops, wear }
  // (the lowest reading in the set's first lap - the damage packet can lag
  // the tyre change). Unknown (joined mid-stint) counts as a new set.
  const stintStart = new Map();
  // Each rival's gap to you by your distance travelled: carIndex -> [{ d, gap }], the last lap's worth. Until both cars have
  // a clean lap (lap 1, after a stop) the closing rate is estimated from how this gap moved.
  const gapSamples = new Map();
  // The player's damage: { firstLap, lap, atM, total, base } - the lap and
  // point of the first hit and of the latest, and the clean laps before it
  // (kept here: a long stint would otherwise roll them out of lap history).
  let damageHit = null;
  // Seen the car undamaged this session: damage there from the first look
  // (the dashboard started mid-race) has no clean laps we know of.
  let sawUndamaged = false;
  const seenPitEntry = new Map(); // carIndex -> pitEntryAtMs already counted
  // Where each of the player's track-limit warnings came (a corner, a
  // distance, or null if it was already on the counter when we joined).
  const trackLimitLog = [];
  let trackLimitsSeen = false;
  // Whether a stop serves a time penalty is learned, not assumed: a real
  // F1 26 race kept a 5s penalty through three stops, but those served
  // stop-gos, so it settles nothing. A normal stop with a penalty on the
  // books records the answer (a game rule, so not per track) for every
  // session after. pitVisit: the player's current trip down the pit lane.
  let pitVisit = null;
  // Qualifying: when the player last left the garage (session s), and how long that took to a push lap.
  let outLap = { from: null, ms: null };
  const tyreTemps = createTyreTempTracker();
  // The last trusted wear fit this session: { trackId, compounds }, saved to
  // the track's memory when the session ends - practice laps feed the race plan.
  let lastFit = null;
  let plan = { key: null, value: null };
  // Weekends with a sprint shootout (by the game's weekend ID): their "Race"
  // is the sprint. Kept across sessions.
  const sprintWeekends = new Set();
  // No compulsory stop: a sprint, or the game's 5-lap race length.
  let noStopRule = false;

  // A stop splits across two laps (pit entry before the line, box after it),
  // so loss = in-lap + out-lap - 2 x the car's clean pace around it.
  // A measurement from a race goes into the track's memory too.
  // Samples carry their session's id, so deleting the race can take them back.
  const sessionUid = () => (fieldModel.getSessionUID ? String(fieldModel.getSessionUID()) : null);
  const remember = (session, kind, value) => {
    if (session && RACE_SESSION_TYPES.has(session.sessionType)) memory.add(session.trackId, kind, value, sessionUid());
  };

  function measurePitLosses(car, session) {
    const h = car.lapHistory;
    for (let k = 0; k < h.length - 1; k++) {
      const inLap = h[k];
      const outLap = h[k + 1];
      if (!inLap.pit || !outLap.pit || outLap.lapNum !== inLap.lapNum + 1) continue;
      if (inLap.neutralised || outLap.neutralised) continue; // a stop under SC/VSC is cheaper, not typical
      const key = `${car.carIndex}:${inLap.lapNum}`;
      if (measuredLosses.has(key)) continue;
      const around = [...h.slice(0, k), ...h.slice(k + 2)].filter((l) => !l.pit && !l.neutralised && l.lapNum > 1); // not the standing start
      if (!around.length) continue;
      const loss = inLap.lapMs + outLap.lapMs - 2 * avg(around.slice(-PACE_LAPS).map((l) => l.lapMs));
      if (loss >= PIT_LOSS_SANE_RANGE_MS[0] && loss <= PIT_LOSS_SANE_RANGE_MS[1]) {
        measuredLosses.set(key, { ms: Math.round(loss), by: nameOf(car) });
        remember(session, 'pitLossMs', Math.round(loss));
      }
    }
  }

  // ms is what a stop costs right now; normalMs is the green-flag figure; spreadMs is how far a stop
  // could be from it (the scatter of the measured stops, or a guess while there are too few).
  function pitLoss(session) {
    let base;
    if (measuredLosses.size) {
      const samples = [...measuredLosses.values()];
      base = {
        normalMs: Math.round(median(samples.map((s) => s.ms))),
        spreadMs: lossSpreadMs(samples.map((s) => s.ms), LOSS_SPREAD_FEW_MS),
        source: 'measured',
        samples: samples.length,
        lastMeasuredFrom: samples[samples.length - 1].by,
      };
    } else if (session && memory.get(session.trackId, 'pitLossMs').length) {
      const samples = memory.get(session.trackId, 'pitLossMs');
      base = { normalMs: Math.round(median(samples)), spreadMs: lossSpreadMs(samples, LOSS_SPREAD_FEW_MS), source: 'earlier races here', samples: samples.length, lastMeasuredFrom: null };
    } else {
      const est = session && PIT_LOSS_ESTIMATE_MS[session.trackId];
      base = { normalMs: est || PIT_LOSS_FALLBACK_MS, spreadMs: LOSS_SPREAD_GUESS_MS, source: est ? 'track estimate' : 'generic estimate', samples: 0, lastMeasuredFrom: null };
    }
    const sc = session && session.safetyCarStatus;
    const factor = NEUTRALISED_PIT_LOSS_FACTOR[sc];
    return { ms: factor ? Math.round(base.normalMs * factor) : base.normalMs, neutralised: NEUTRALISED_LABEL[sc] || null, ...base, spreadMs: factor ? Math.round(base.spreadMs * factor) : base.spreadMs };
  }

  // What the damage on the player's car costs per lap, from mini-sectors.
  function damageFor({ player, session, tyreModel, myDeg, lapsLeft, pitLossMs }) {
    const d = player.damage;
    const parts = d ? DAMAGE_PARTS.map(([k, label, fixable]) => ({ label, pct: d[k], fixable })).filter((x) => x.pct >= DAMAGE_MIN_PCT) : [];
    const lap = player.lapData.currentLapNum;
    const total = parts.reduce((a, x) => a + x.pct, 0);
    // Repaired - or a flashback to before the hit.
    if (!parts.length || (damageHit && lap < damageHit.firstLap)) damageHit = null;
    if (!parts.length) {
      sawUndamaged = true;
      return null;
    }
    const atM = Math.max(0, player.lapData.lapDistance);
    if (!damageHit) damageHit = { firstLap: lap, lap, atM, total };
    else if (total >= damageHit.total + DAMAGE_STEP_PCT || lap < damageHit.lap) damageHit = { ...damageHit, lap, atM, total };
    else damageHit.total = Math.min(damageHit.total, total);

    const byLap = new Map(player.lapHistory.map((l) => [l.lapNum, l]));
    // Not lap 1: the standing start would read as damage costing nothing.
    const clean = (n) => n > 1 && byLap.has(n) && !byLap.get(n).pit && !byLap.get(n).neutralised;
    const ms = player.miniSectors || [];
    if (!damageHit.base && !sawUndamaged) damageHit.base = [];
    if (!damageHit.base) {
      damageHit.base = ms.filter((m) => m.lapNum < damageHit.firstLap && clean(m.lapNum)).slice(-DAMAGE_LAPS)
        .map((m) => ({ splits: m.splits, ...byLap.get(m.lapNum) }));
    }
    const hitLaps = ms.filter((m) => m.lapNum > damageHit.lap && clean(m.lapNum)).slice(-DAMAGE_LAPS);
    const L = session && session.trackLength;
    let partial = null;
    const p = fieldModel.getPlayerPartialSectors();
    if (!hitLaps.length && p && L && p.lapNum >= damageHit.lap && !player.lapTouchedPit && !player.lapNeutralised) {
      partial = { splits: p.splits, fromSector: p.lapNum === damageHit.lap ? Math.floor(damageHit.atM / (L / MINI_SECTORS)) + 1 : 0 };
    }
    // What fuel burn and tyre wear alone would have done to the lap time.
    const meanOf = (xs, f) => xs.reduce((a, x) => a + f(x), 0) / xs.length;
    const baseEntries = damageHit.base;
    const nowEntries = hitLaps.length
      ? hitLaps.map((m) => byLap.get(m.lapNum))
      : [{ lapNum: lap, tyreAge: player.status ? player.status.tyresAgeLaps : null, compound: player.status ? player.status.visualTyreCompound : null }];
    let driftMs = 0;
    if (baseEntries.length) {
      driftMs -= tyreModel.fuelMsPerLap * (meanOf(nowEntries, (l) => l.lapNum) - meanOf(baseEntries, (l) => l.lapNum));
      const sameSet = myDeg && nowEntries.concat(baseEntries).every((l) => l.compound === nowEntries[0].compound && l.tyreAge != null);
      if (sameSet) driftMs += myDeg.degMsPerLap * (meanOf(nowEntries, (l) => l.tyreAge) - meanOf(baseEntries, (l) => l.tyreAge));
    }
    const loss = L ? damageLoss({
      baseline: damageHit.base.map((m) => m.splits),
      damaged: hitLaps.map((m) => m.splits),
      partial,
      driftMs: Math.round(driftMs),
      corners: fieldModel.getPlayerCorners(),
      trackLength: L,
      lapsLeft,
      pitLossMs,
      fixable: parts.some((x) => x.fixable),
      fixableShare: Math.round((parts.filter((x) => x.fixable).reduce((a, x) => a + x.pct, 0) / total) * 100) / 100,
      stopAnyway: !noStopRule && !player.lapData.numPitStops && lapsLeft != null,
    }) : null;
    return {
      parts,
      sinceLap: damageHit.firstLap,
      // The share of the loss a new nose gets back: the wing's part of the damage.
      fixableShare: Math.round((parts.filter((x) => x.fixable).reduce((a, x) => a + x.pct, 0) / total) * 100) / 100,
      ...(loss || { lossPerLapMs: null, basis: 'no-baseline', lapsMeasured: 0, where: [] }),
    };
  }

  // The player's penalties and track-limit warnings. A time penalty is
  // served at the next stop (it goes into every stop's cost, so rejoin
  // positions are where you'd really come out), or added at the flag (set
  // against the gap to the car behind).
  function penaltiesFor({ player, behind, corners, neutralised }) {
    const l = player.lapData;
    const cc = l.cornerCuttingWarnings || 0;
    while (trackLimitLog.length > cc) trackLimitLog.pop(); // a flashback took one back
    while (trackLimitLog.length < cc) {
      const d = l.lapDistance;
      const before = corners.filter((c) => c.startM <= d);
      trackLimitLog.push(!trackLimitsSeen ? null : before.length ? { corner: before[before.length - 1].corner } : { atM: Math.max(0, Math.round(d)) });
    }
    trackLimitsSeen = true;
    const timeS = l.penalties || 0;
    const driveThroughs = l.numUnservedDriveThroughPens || 0;
    const stopGos = l.numUnservedStopGoPens || 0;
    if (l.pitStatus !== 0 && !pitVisit) pitVisit = { timeS, stops: l.numPitStops || 0, serving: driveThroughs + stopGos > 0 };
    if (l.pitStatus === 0 && pitVisit) {
      if (!pitVisit.serving && pitVisit.timeS > 0 && (l.numPitStops || 0) > pitVisit.stops) memory.add(GAME_RULES, 'penaltyServedAtStop', timeS < pitVisit.timeS ? 1 : 0, sessionUid());
      pitVisit = null;
    }
    if (!cc && !timeS && !driveThroughs && !stopGos) return null;
    const last = trackLimitLog[trackLimitLog.length - 1];
    const sameAgain = last && last.corner != null && trackLimitLog.slice(0, -1).some((x) => x && x.corner === last.corner);
    // shortcut: "served at a stop" = still owes the compulsory stop, unless a
    // stop has been seen leaving a penalty in place; a wet race or a planned
    // second stop reads as "the flag".
    const rule = memory.get(GAME_RULES, 'penaltyServedAtStop');
    const stopsServe = rule.length ? rule[rule.length - 1] === 1 : true;
    const servedAt = timeS && !noStopRule && !l.numPitStops && stopsServe ? 'stop' : 'flag';
    const gapMs = behind ? behind.lapData.deltaToCarInFrontInMS : null;
    return {
      timeS,
      servedAt,
      driveThroughs,
      stopGos,
      trackLimits: { count: cc, last: last || null, sameAgain: !!sameAgain },
      // Under a safety car or red flag the gaps are bunched or zero: no verdict.
      flag: timeS && servedAt === 'flag' && !neutralised && behind && gapMs > 0 ? { name: nameOf(behind), gapMs, covered: gapMs > timeS * 1000 } : null,
    };
  }

  // The session's wear rates into the track's memory: at the next session, or on shutdown.
  function saveFit() {
    if (lastFit) for (const [c, d] of Object.entries(lastFit.compounds)) memory.add(lastFit.trackId, `deg${c}`, d.degMsPerLap, lastFit.uid);
    lastFit = null;
  }

  // Garage -> push lap, in game time. A flashback can rewind past the start: no reading then.
  function measureOutLap(player) {
    if (!player || !player.lapData) return outLap.ms;
    const ds = player.lapData.driverStatus;
    const t = fieldModel.getSessionTime();
    if (ds === 0) outLap.from = 'garage';
    else if (outLap.from === 'garage') outLap.from = t;
    if (ds === 1 && typeof outLap.from === 'number') {
      const ms = (t - outLap.from) * 1000;
      if (ms > 0) outLap.ms = ms;
      outLap.from = null;
    }
    return outLap.ms;
  }

  function compute() {
    if (fieldModel.getGeneration() !== seenGeneration) {
      seenGeneration = fieldModel.getGeneration();
      saveFit();
      plan = { key: null, value: null };
      measuredLosses.clear();
      weatherAnalysis.reset();
      pitPick = null;
      pitNext = { lap: null, since: 0 };
      stopShares.length = 0;
      stopWears.length = 0;
      learnedFrom.clear();
      stintStart.clear();
      gapSamples.clear();
      seenPitEntry.clear();
      damageHit = null;
      sawUndamaged = false;
      trackLimitLog.length = 0;
      trackLimitsSeen = false;
      pitVisit = null;
      outLap = { from: null, ms: null };
      tyreTemps.reset();
    }
    const playerIdx = fieldModel.playerIndex();
    const ordered = fieldModel.orderedByPosition();
    const session = fieldModel.getSession();
    const weekend = session && session.weekendLinkIdentifier;
    if (weekend && SHOOTOUT_TYPES.has(session.sessionType)) sprintWeekends.add(weekend);
    const sprint = !!(weekend && session.sessionType === 15 && sprintWeekends.has(weekend));
    noStopRule = sprint || !!(session && session.totalLaps > 0 && session.totalLaps <= SHORT_RACE_LAPS);
    for (const car of ordered) measurePitLosses(car, session);
    const loss = pitLoss(session);

    const neutralisedNow = fieldModel.isRedFlag() || !!(session && session.safetyCarStatus);
    for (const car of ordered) {
      if (!car.pitEntryAtMs || seenPitEntry.get(car.carIndex) === car.pitEntryAtMs) continue;
      seenPitEntry.set(car.carIndex, car.pitEntryAtMs);
      const set = fittedSet(car);
      // A stop under a safety car is opportunism, not the plan; one with no stop owed is damage.
      if (!neutralisedNow && !noStopRule && car.carIndex !== playerIdx && !car.lapData.numPitStops && set && set.usableLife && car.status && DRY.has(car.status.visualTyreCompound) && !learnedFrom.has(car.carIndex)) {
        learnedFrom.add(car.carIndex);
        const share = car.status.tyresAgeLaps / set.usableLife;
        stopShares.push(share);
        remember(session, 'stopShare', share);
        // Wear reads 0 if the new set is already on; a set this young hasn't a steady rate.
        const wear = maxWear(car);
        if (wear > 0 && car.status.tyresAgeLaps >= 2) {
          const compound = car.status.visualTyreCompound;
          stopWears.push({ compound, wear });
          remember(session, `stopWear${compound}`, wear);
        }
      }
    }

    const myPos = ordered.findIndex((c) => c.carIndex === playerIdx);
    const playerCar = myPos === -1 ? null : ordered[myPos];
    const myPace = playerCar ? cleanPaceMs(playerCar) : null;
    const weather = weatherAnalysis.compute({
      session,
      sessionTime: fieldModel.getSessionTime(),
      lapMs: myPace || (playerCar && playerCar.lapData.lastLapTimeInMS),
      lapsLeft: playerCar ? raceLapsLeft(session, playerCar.lapData) : null,
      cars: ordered,
      player: playerCar,
    });

    if (myPos === -1) return { field: [], playerPaceMs: null, pitLoss: loss, rejoin: null, weather };
    const player = playerCar;

    const dry = !weather || weather.trackState === 'dry';
    // This race's own stops first, then earlier races at this track.
    const track = session && session.trackId;
    const stopShare = learned(stopShares) || learned(memory.get(track, 'stopShare'));
    // The wear the AI boxes at, per compound: this race, earlier races here,
    // then any compound (shortcut: assumes the AI stops at one wear on all of them).
    const stopWearFor = (c) => learned(stopWears.filter((x) => x.compound === c).map((x) => x.wear))
      || learned(memory.get(track, `stopWear${c}`))
      || learned(stopWears.map((x) => x.wear));
    const stopWear = Object.fromEntries([...DRY].map((c) => [c, stopWearFor(c)]));
    for (const car of ordered) {
      const wear = maxWear(car);
      if (wear == null || !car.status || !car.lapData) continue;
      const stops = car.lapData.numPitStops || 0;
      const had = stintStart.get(car.carIndex);
      const young = car.status.tyresAgeLaps <= 1;
      if (!had || had.stops !== stops) stintStart.set(car.carIndex, { stops, wear: young ? wear : null });
      else if (young && had.wear != null) had.wear = Math.min(had.wear, wear);
    }
    const startWearOf = (car) => (stintStart.get(car.carIndex) || {}).wear || 0;
    const stopIn = new Map(ordered.map((car) => [car.carIndex, stopInLapsOf(car, session, dry, stopShare, car.status ? stopWear[car.status.visualTyreCompound] : null, startWearOf(car), noStopRule)]));
    // The gap's change per lap from its samples over the last lap of your distance; null under half a lap of
    // samples. A pit stop (either car) or a safety car starts the samples over.
    const lapM = session && session.trackLength;
    const myD = player.lapData.totalDistance;
    const neutral = !!(session && session.safetyCarStatus);
    function gapEstimate(car, absGap) {
      if (!(lapM > 0) || !Number.isFinite(myD) || car.lapData.pitStatus || player.lapData.pitStatus || neutral) {
        gapSamples.delete(car.carIndex);
        return null;
      }
      let s = gapSamples.get(car.carIndex);
      if (!s) gapSamples.set(car.carIndex, (s = []));
      if (s.length && myD < s[s.length - 1].d) s.length = 0; // a flashback
      if (!s.length || myD - s[s.length - 1].d >= 50) s.push({ d: myD, gap: absGap });
      while (s.length > 1 && myD - s[0].d > lapM) s.shift();
      const span = myD - s[0].d;
      return span >= lapM / 2 ? Math.round(((absGap - s[0].gap) / span) * lapM) : null;
    }
    const field = ordered.map((car, j) => {
      const pace = cleanPaceMs(car);
      const gap = gapBetweenMs(ordered, myPos, j);
      const isPlayer = j === myPos;
      // Change in the size of the gap per lap: negative = it's shrinking.
      let gapTrend = null;
      if (!isPlayer && pace != null && myPace != null) gapTrend = j < myPos ? myPace - pace : pace - myPace;
      // Sampled every tick (so it is ready when needed), shown only while there is no clean-lap trend. The calls never use it.
      const estimate = isPlayer ? null : gapEstimate(car, Math.abs(gap));
      const gapTrendEst = gapTrend == null ? estimate : null;
      const trend = gapTrend != null ? gapTrend : gapTrendEst;
      // A projection 75 laps out is noise, not information.
      const closing = trend != null && trend < 0 && Math.abs(gap) / -trend <= MAX_PROJECTION_LAPS;
      const absGap = Math.abs(gap);
      return {
        carIndex: car.carIndex,
        position: car.lapData.carPosition,
        name: nameOf(car),
        teamId: car.participant ? car.participant.teamId : null,
        isPlayer,
        gapToPlayerMs: isPlayer ? 0 : gap,
        intervalMs: j === 0 ? null : car.lapData.deltaToCarInFrontInMS,
        lastLapTimeInMS: car.lapData.lastLapTimeInMS,
        paceMs: pace,
        gapTrendMsPerLap: gapTrend,
        gapTrendEstMsPerLap: gapTrendEst, // from the gap's movement on track, until there is clean-lap pace
        // Laps until within 1 s (DRS, or Overtake mode in 2026): the broadcast's "on pace to attack in 2.3 laps".
        lapsToDrs: closing && absGap > DRS_RANGE_MS ? (absGap - DRS_RANGE_MS) / -trend : null,
        lapsToCatch: closing ? absGap / -trend : null,
        tyreCompound: car.status ? car.status.visualTyreCompound : null,
        tyresAgeLaps: car.status ? car.status.tyresAgeLaps : null,
        numPitStops: car.lapData.numPitStops,
        // Laps until this car is expected to box (0 = this lap), or null.
        stopInLaps: stopIn.get(car.carIndex),
        topSpeedKmh: car.topSpeedKmh || null, // last green lap's
        pitStatus: car.lapData.pitStatus,
        running: isRunning(car),
        // F1 26 Overtake mode: this car has it available right now.
        overtakeAvailable: car.telemetry2 ? car.telemetry2.overtakeAvailable : null,
        // Car Telemetry 2's per-car flag: this car runs the 2026 rules (false: the 2025 rules, an online mix).
        regs2026: car.telemetry2 ? car.telemetry2.regulations2026 : null,
      };
    });

    // ML: pass / threat chance for the battles either side of the player.
    const ahead = myPos > 0 ? ordered[myPos - 1] : null;
    const behind = myPos < ordered.length - 1 ? ordered[myPos + 1] : null;
    const battle = { attack: passChance(player, ahead), defend: passChance(behind, player) };

    // When and where the car behind is likely to attack - and your best
    // chance on the car ahead. Closing rate from clean-lap pace (field rows).
    const corners = fieldModel.getPlayerCorners();
    const passesAtM = knownPassesAt(session && session.trackId, session && session.trackLength, fieldModel.getPassLog(), hotspotPrior);
    const rowOf = (car) => car && field.find((r) => r.carIndex === car.carIndex);
    const closing = (row) => (row && row.gapTrendMsPerLap != null ? -row.gapTrendMsPerLap / 1000 : 0);
    const trackLength = session && session.trackLength;
    // The player's own history this session: where they've been passed, and
    // where they've passed others.
    const log = fieldModel.getPassLog();
    const passedAt = log.filter((p) => p.overtakenIdx === player.carIndex).map((p) => p.atM);
    const passingAt = log.filter((p) => p.overtakerIdx === player.carIndex).map((p) => p.atM);
    // Not on lap 1: the corner map is still being learned, and nobody has a
    // clean lap of mini-sectors yet.
    const ready = player.lapData.currentLapNum >= 2 && player.lapData.pitStatus === 0;
    battle.defendForecast = ready && behind && behind.lapData.pitStatus === 0
      ? forecastAttack({ attacker: behind, defender: player, corners, trackLength, passesAtM, personalPassesAtM: passedAt, gapS: behind.lapData.deltaToCarInFrontInMS / 1000, closingSPerLap: closing(rowOf(behind)), role: 'defend' })
      : null;
    battle.attackForecast = ready && ahead && ahead.lapData.pitStatus === 0
      ? forecastAttack({ attacker: player, defender: ahead, corners, trackLength, passesAtM, personalPassesAtM: passingAt, gapS: player.lapData.deltaToCarInFrontInMS / 1000, closingSPerLap: closing(rowOf(ahead)), role: 'attack' })
      : null;
    // Where each battery will be at the line - who has the energy when it counts.
    battle.battery = {
      you: projectBattery(player, trackLength),
      ahead: ahead ? projectBattery(ahead, trackLength) : null,
      behind: behind ? projectBattery(behind, trackLength) : null,
    };

    // ML: field-wide tyre degradation, and whether a stop would pay off now.
    const tyreModel = tyreModelFor(ordered);
    const myCompound = player.status ? player.status.visualTyreCompound : null;
    const myDeg = tyreModel.compounds[myCompound];
    const trusted = Object.fromEntries(Object.entries(tyreModel.compounds).filter(([, d]) => d.cars >= MIN_DEG_CARS && d.laps >= MIN_DEG_LAPS && d.degMsPerLap > 0));
    // Practice and race laps only: qualifying is fresh tyres, low fuel and cool-down laps.
    if (session && Object.keys(trusted).length && (PRACTICE_TYPES.has(session.sessionType) || RACE_SESSION_TYPES.has(session.sessionType))) lastFit = { trackId: session.trackId, compounds: trusted, uid: sessionUid() };
    // Only trusted with enough of the field behind it: at Monaco a fit from
    // 4 cars / 16 laps read 0.21 s per lap of age - traffic, not tyres.
    const payback = myDeg && myDeg.cars >= MIN_DEG_CARS && myDeg.laps >= MIN_DEG_LAPS && player.status
      ? stopPayback({ degMsPerLap: myDeg.degMsPerLap, tyreAge: player.status.tyresAgeLaps, pitLossMs: loss.ms, lapsLeft: raceLapsLeft(session, player.lapData) })
      : null;

    const temps = tyreTemps.update(player, !neutralisedNow && player.lapData.pitStatus === 0, session && session.trackLength);
    const penalties = penaltiesFor({ player, behind: ordered[myPos + 1] || null, corners: fieldModel.getPlayerCorners(), neutralised: neutralisedNow });
    // A time penalty served at the stop: you come out that much later -
    // in every stop prediction, so the cards agree.
    const stopPenaltyMs = penalties && penalties.servedAt === 'stop' ? penalties.timeS * 1000 : 0;
    const rejoin = predictRejoin(ordered, player, loss.ms, { fieldLossMs: loss.ms, stopIn, share: REJOIN_LOSS_SHARE, extraMs: stopPenaltyMs, spreadMs: loss.spreadMs });
    const damage = damageFor({ player, session, tyreModel, myDeg, lapsLeft: raceLapsLeft(session, player.lapData), pitLossMs: loss.ms });

    // ATTACK / DEFEND / CLOSE IN / CLEAR.
    // Nothing to fight for once you've taken the flag.
    battle.call = player.lapData.pitStatus === 0 && isRunning(player) ? battleCall({
      ahead: rowOf(ahead),
      behind: rowOf(behind),
      gapAheadS: ahead ? player.lapData.deltaToCarInFrontInMS / 1000 : null,
      gapBehindS: behind ? behind.lapData.deltaToCarInFrontInMS / 1000 : null,
      battle,
      overtakeAvailable: !!(player.telemetry2 && player.telemetry2.overtakeAvailable),
      batteryPct: lineBatteryPct(player), // judged as the ERS card judges it, so the two agree
      neutralised: neutralisedNow,
      lapsLeft: raceLapsLeft(session, player.lapData),
    }) : null;

    // Under a safety car, VSC or red flag: the options, side by side.
    // Not for a car that's out of the race: there's nothing left to choose.
    const situation = player.lapData.resultStatus >= 4 ? null : fieldModel.isRedFlag() ? 'Red flag' : session && session.safetyCarStatus === 1 ? 'Safety car' : session && session.safetyCarStatus === 2 ? 'VSC' : null;
    // Rain due under a safety car / VSC on slicks: inters now, or later under green?
    // The same window the BOX-for-inters call uses, so the card and the call agree.
    const nc = weather && weather.nextChange;
    const interSet = (player.tyreSets || []).filter((s) => s.available && !s.fitted && s.visualTyreCompound === 7)
      .sort((a, b) => a.lapDeltaTimeMs - b.lapDeltaTimeMs)[0];
    const rainStop = situation && situation !== 'Red flag' && weather && weather.playerOnSlicks && interSet
      && nc && nc.to === 'rain' && !nc.afterFlag && Math.round(nc.inLaps) <= RAIN_IMMINENT_LAPS
      ? {
        rainInLaps: nc.inLaps,
        ...intersNowGain({
          rainInLaps: nc.inLaps,
          lapFractionLeft: session.trackLength ? 1 - Math.max(0, Math.min(1, player.lapData.lapDistance / session.trackLength)) : 1,
          stopLossMs: loss.ms + stopPenaltyMs,
          normalLossMs: loss.normalMs + stopPenaltyMs,
          interDeltaMs: interSet.lapDeltaTimeMs,
        }),
      }
      : null;
    const options = situation
      ? strategyOptions({
        situation,
        lapsLeft: raceLapsLeft(session, player.lapData) ?? (session && session.totalLaps ? session.totalLaps - player.lapData.currentLapNum + 1 : null),
        player,
        tyreSets: player.tyreSets,
        rejoin,
        stopLossMs: loss.ms + stopPenaltyMs,
        normalLossMs: loss.normalMs + stopPenaltyMs,
        wetConditions: !!(weather && (weather.trackState === 'raining' || (weather.trackState === 'drying' && weather.playerOnWets))),
        rainStop,
      })
      : null;

    // Green flag, dry, a race with laps to go: which lap to box on.
    const lapsLeftNow = raceLapsLeft(session, player.lapData);
    const lap = player.lapData.currentLapNum;
    const toLap = (k) => (k === 'stay' || k == null ? k : lap + k);
    const wingLossMs = damage && damage.lossPerLapMs > 0 ? Math.round(damage.lossPerLapMs * damage.fixableShare) : 0;
    const timingInputs = { ordered, player, myPace, myDeg, tyreModel, lapsLeft: lapsLeftNow, pitLossMs: loss.ms + stopPenaltyMs, stopIn, wingLossMs, noStopRule };
    let timing = !situation && dry && payback && rejoin && myPace != null && lapsLeftNow != null
      ? pitTimingFor({ ...timingInputs, prefer: pitPick === 'stay' ? 'stay' : pitPick != null ? pitPick - lap : null, hold: true })
      : null;
    if (timing) {
      const cheapest = toLap(timing.cheapestInLaps);
      const shown = toLap(timing.bestInLaps == null ? 'stay' : timing.bestInLaps);
      if (cheapest === shown) pitNext = { lap: null, since: 0 };
      else if (pitNext.lap !== cheapest) pitNext = { lap: cheapest, since: clock() };
      else if (clock() - pitNext.since >= PICK_SETTLE_MS) timing = pitTimingFor({ ...timingInputs, prefer: timing.cheapestInLaps });
      pitPick = toLap(timing.bestInLaps == null ? 'stay' : timing.bestInLaps);
      // How sure: the same pick at both ends of the wear rates' 90% ranges?
      if (myDeg && myDeg.ciMs) {
        const atEnd = (k) => {
          const tm = { ...tyreModel, compounds: Object.fromEntries(Object.entries(tyreModel.compounds).map(([c, d]) => [c, d.ciMs ? { ...d, degMsPerLap: d.ciMs[k] } : d])) };
          return pitTimingFor({ ...timingInputs, tyreModel: tm, myDeg: tm.compounds[myCompound] });
        };
        timing = { ...timing, wear: wearRange(timing.bestInLaps, atEnd(0), atEnd(1)) };
      }
    }

    // Before the start: one stop or two. Wear rates from this session, then
    // earlier sessions at the track (practice included), then a default.
    let racePlanNow = null;
    if (session && RACE_SESSION_TYPES.has(session.sessionType) && player.lapData.currentLapNum <= 1 && dry && !noStopRule) {
      const deg = {};
      for (const c of [16, 17, 18]) {
        const remembered = memory.get(session.trackId, `deg${c}`);
        deg[c] = trusted[c] ? trusted[c].degMsPerLap : remembered.length ? Math.round(median(remembered)) : null;
      }
      const inputs = { totalLaps: session.totalLaps, pitLossMs: loss.normalMs, sets: player.tyreSets, deg };
      // Not the sets' wear or pace deltas: the fitted set wears on the formation
      // lap and lap 1, and recomputing on that flipped "Soft 10" / "Soft 11" on a real race.
      const key = JSON.stringify([inputs.totalLaps, inputs.pitLossMs, deg, (player.tyreSets || []).map((s) => [s.index, s.available])]);
      if (plan.key !== key) {
        const value = racePlan(inputs);
        // The same plan as odds, with each input drawn as widely as it is uncertain.
        const remembered = Object.fromEntries([16, 17, 18].map((c) => [c, trusted[c] ? [] : memory.get(session.trackId, `deg${c}`)]));
        const odds = value && planOdds(inputs, planUncertainty({ fitted: trusted, remembered, lossSource: loss.source }));
        plan = { key, value: value && { ...value, odds } };
      }
      // The sandbox's base: your typical lap less the fitted set's pace offset, so base + a set's offset is your lap on it.
      const typical = typicalLap(session.trackId);
      const fitted = (player.tyreSets || []).find((x) => x.fitted);
      const baseLapMs = typical > 0 ? typical - (fitted ? fitted.lapDeltaTimeMs || 0 : 0) : null;
      const mine = chosenPlan && chosenPlan.uid === String(fieldModel.getSessionUID()) ? pricePlan({ ...inputs, baseLapMs }, chosenPlan.stints) : null;
      const chosen = mine && mine.ok ? { stops: mine.stops, stints: mine.stints, boxLaps: mine.boxLaps, totalMs: mine.totalMs } : null;
      racePlanNow = plan.value && { ...plan.value, inputs: { ...inputs, baseLapMs }, chosen, degSource: Object.fromEntries([16, 17, 18].map((c) => [c, trusted[c] ? 'this session' : deg[c] ? 'earlier sessions here' : 'estimate'])) };
    }

    return {
      field,
      playerPaceMs: myPace,
      racePlan: racePlanNow,
      pitLoss: loss,
      rejoin,
      options,
      rainStop,
      pitTiming: timing,
      damage,
      penalties,
      tyreTemps: temps,
      // Practice / qualifying: the lap-by-lap view instead of the race calls.
      quali: qualifying({ session, cars: ordered, player, delta: fieldModel.getPlayerDelta(), outLapMs: measureOutLap(player) }),
      weather,
      battle,
      tyreModel: { ...tyreModel, mine: myDeg ? { compound: myCompound, ...myDeg } : null, payback },
      regs2026: !!(player.telemetry2 && player.telemetry2.regulations2026),
      overtake: player.telemetry2 ? { available: player.telemetry2.overtakeAvailable, active: player.telemetry2.overtakeActive, activationM: player.telemetry2.overtakeActivationDistance, aeroStraight: player.telemetry2.activeAeroMode === 1 } : null,
    };
  }

  // '16:9,18:21' from the Race plan tab (any device on the Wi-Fi can send it: parsed strictly), or null for the engineer's.
  function choosePlan(param) {
    if (param == null) {
      chosenPlan = null;
      return true;
    }
    const stints = parseStints(param);
    if (!stints) return false;
    chosenPlan = { uid: String(fieldModel.getSessionUID()), stints };
    return true;
  }

  return { compute, flush: saveFit, choosePlan };
}

module.exports = { predictRejoin, createRaceAnalysis, nameOf, PIT_LOSS_ESTIMATE_MS, REJOIN_LOSS_SHARE };
