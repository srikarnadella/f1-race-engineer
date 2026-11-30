// After the race, from race.db: the plan against the stops you made (planVsActual), what the radio said (radioScorecard)
// and three things to work on (homework). The plan is read back from the race-plan radio card, our own wording
// (analysis/racePlan.js planText). shortcut: parsed from radio text; store the plan as data if its wording changes.
const NAME_TO_COMPOUND = { Soft: 16, Medium: 17, Hard: 18 };
const WORDS = { 1: 'one lap', 2: 'two laps', 3: 'three laps' };
const AFTER_STOP_LAPS = 2; // places are counted this many laps after the out lap
const UNDERCUT_WITHIN = 3; // a car just ahead that stopped this many laps after you
const NEAR_PLACES = 3; // the cars around you at your stop
const CYCLE_LAPS = 10; // their stops this soon after yours finish the pit cycle

const lapsWord = (n) => WORDS[n] || `${n} laps`;
const placesText = (d) => (d > 0 ? `gained ${d} place${d === 1 ? '' : 's'}` : d < 0 ? `lost ${-d} place${d === -1 ? '' : 's'}` : 'kept your place');

function readPlan(db, sid) {
  const row = db.prepare("SELECT message FROM radio_message WHERE session_id = ? AND topic = 'race-plan' AND lap_num <= 1 ORDER BY seq DESC LIMIT 1").get(sid);
  if (!row) return null;
  const m = /^(Your plan|Plan), (.+?)(?: \(|$)/.exec(String(row.message));
  if (!m) return null;
  const text = m[2];
  const box = /box end of lap (.+)$/.exec(text);
  return {
    text,
    boxLaps: box ? (box[1].match(/\d+/g) || []).map(Number) : [],
    compounds: (text.match(/Soft|Medium|Hard/g) || []).map((n) => NAME_TO_COMPOUND[n]),
    chosen: m[1] === 'Your plan',
  };
}

function planVsActual(db, sid) {
  const s = db.prepare('SELECT player_car_idx FROM session WHERE session_id = ?').get(sid);
  if (!s) return { plan: null, stops: [], undercuts: [], verdict: 'No such race' };
  const me = Number(s.player_car_idx);
  const posAt = db.prepare('SELECT position, pit FROM lap WHERE session_id = ? AND car_idx = ? AND lap_num = ?');
  const position = (car, lap) => { const r = posAt.get(sid, car, lap); return r && r.position > 0 ? Number(r.position) : null; };
  const stintsOf = (car) => db.prepare('SELECT compound, start_lap, end_lap FROM stint WHERE session_id = ? AND car_idx = ? ORDER BY stint_num').all(sid, car);
  const mine = stintsOf(me);
  const calls = db.prepare("SELECT lap_num FROM engineer_call WHERE session_id = ? AND action = 'BOX'").all(sid).map((c) => Number(c.lap_num));
  const countdown = db.prepare("SELECT lap_num FROM radio_message WHERE session_id = ? AND topic = 'pit-window'").all(sid).map((c) => Number(c.lap_num));
  const others = db.prepare('SELECT car_idx, driver FROM car WHERE session_id = ? AND car_idx != ?').all(sid, me);
  const inLaps = (car) => stintsOf(car).slice(1).map((st) => Number(st.start_lap) - 1);
  const late = []; // per stop: whether the count waited for the cars around you to stop
  const stops = mine.slice(1).map((st, k) => {
    const lap = Number(st.start_lap) - 1; // the in lap: the stint before ends there
    const called = calls.some((l) => l >= lap - 2 && l <= lap) ? 'BOX' : countdown.some((l) => l >= lap - 3 && l <= lap) ? 'countdown' : 'none';
    const before = position(me, lap - 1);
    // Places once the cars around you (within three places) have stopped too, if they did within CYCLE_LAPS.
    const theirs = before == null ? [] : others.filter((o) => { const p = position(o.car_idx, lap - 1); return p != null && Math.abs(p - before) <= NEAR_PLACES; })
      .map((o) => inLaps(o.car_idx).find((l) => l > lap && l <= lap + CYCLE_LAPS)).filter((l) => l != null);
    const judge = Math.max(lap, ...theirs) + 1 + AFTER_STOP_LAPS;
    late.push(theirs.length > 0);
    return { lap, from: Number(mine[k].compound), to: Number(st.compound), positionBefore: before, positionAfter: position(me, judge), called };
  });
  // Cars just ahead before your stop that stopped soon after it and were behind you once both had stopped.
  const undercuts = [];
  for (const stop of stops) {
    if (stop.positionBefore == null) continue;
    for (const o of others) {
      const before = position(o.car_idx, stop.lap - 1);
      if (!(before < stop.positionBefore && before >= stop.positionBefore - 2)) continue;
      const theirIn = inLaps(o.car_idx).find((l) => l > stop.lap && l <= stop.lap + UNDERCUT_WITHIN);
      if (theirIn == null) continue;
      const judge = Math.max(stop.lap, theirIn) + 1 + AFTER_STOP_LAPS;
      const a = position(me, judge);
      const b = position(o.car_idx, judge);
      if (a != null && b != null && a < b) undercuts.push({ lap: stop.lap, target: String(o.driver) });
    }
  }
  const plan = readPlan(db, sid);
  const first = stops[0];
  let verdict;
  if (!first) verdict = plan ? `The plan said box end of lap ${plan.boxLaps.join(' and ')}; you made no stop` : 'No plan was made for this race, and you made no stop';
  else {
    const places = first.positionBefore != null && first.positionAfter != null ? placesText(first.positionBefore - first.positionAfter) : null;
    const tail = places ? `, and ${places}${late[0] ? ' once the cars around you had stopped' : ''}` : '';
    if (!plan || !plan.boxLaps.length) verdict = `No plan was made for this race; you boxed on lap ${first.lap}${places ? ` and ${places}` : ''}`;
    else {
      const d = plan.boxLaps[0] - first.lap;
      verdict = `You boxed on lap ${first.lap}, ${d === 0 ? 'as planned' : `${lapsWord(Math.abs(d))} ${d > 0 ? 'before' : 'after'} the plan`}${tail}`;
    }
  }
  return { plan, stops, undercuts, verdict };
}

// What the radio said, the way the voice says it (public/voice.js): a card is heard when its topic is new or its level
// rose against what was last said within 45 s; anything else is a rewrite of a card already heard. "heard" counts the key
// calls (advisory and critical, Voice: key), "heardAll" every level (Voice: all).
const REPEAT_S = 45;
const RANK = { info: 0, advisory: 1, critical: 2 };
function radioScorecard(db, sid) {
  const s = db.prepare('SELECT total_laps, player_car_idx FROM session WHERE session_id = ?').get(sid);
  const rows = db.prepare('SELECT session_time_s, lap_num, topic, severity FROM radio_message WHERE session_id = ? ORDER BY seq').all(sid);
  const lastLap = Number((db.prepare('SELECT max(lap_num) AS n FROM lap WHERE session_id = ? AND car_idx = ?').get(sid, s ? s.player_car_idx : -1) || {}).n || (s && s.total_laps) || 0);
  const said = new Map(); // topic -> { rank, t }
  const perLap = Array.from({ length: lastLap }, (_, i) => ({ lap: i + 1, heard: 0, rewrites: 0 }));
  const churn = new Map();
  let heard = 0;
  let heardAll = 0;
  for (const r of rows) {
    const rank = RANK[r.severity] ?? 0;
    const prev = said.get(r.topic);
    const fresh = !prev || r.session_time_s - prev.t > REPEAT_S || rank > prev.rank;
    const lap = perLap[Math.min(lastLap, Math.max(1, r.lap_num)) - 1];
    if (fresh) {
      said.set(r.topic, { rank, t: r.session_time_s });
      heardAll++;
      if (rank >= 1) {
        heard++;
        if (lap) lap.heard++;
      }
    } else {
      churn.set(r.topic, (churn.get(r.topic) || 0) + 1);
      if (lap) lap.rewrites++;
    }
  }
  const busiest = perLap.reduce((a, b) => (b.heard > a.heard ? b : a), { lap: null, heard: 0 });
  return {
    cards: rows.length, heard, heardAll, perLap,
    busiestLap: busiest.lap ? { lap: busiest.lap, heard: busiest.heard } : null,
    churn: [...churn].map(([topic, rewrites]) => ({ topic, rewrites })).sort((a, b) => b.rewrites - a.rewrites).slice(0, 3),
    quietLaps: perLap.filter((l) => !l.heard).length,
  };
}

// Up to three things to work on, from this race: the sector you lost most in a lap against your own best one, the corner
// your car kept doing something at, and a fight you lost. Each only with the laps behind it.
const { median } = require('../lib/stats');
const { battles } = require('./battles');
const SECTOR_LOSS_MS = 300;
const MIN_CLEAN = 3;
const CORNER_M = 50;
const HABIT = { front_lock: 'Front locking', rear_lock: 'Rear locking', wheelspin: 'Wheelspin', understeer: 'Understeer' };
function homework(db, sid) {
  const s = db.prepare('SELECT player_car_idx FROM session WHERE session_id = ?').get(sid);
  if (!s) return [];
  const out = [];
  const clean = db.prepare(`SELECT s1_ms, s2_ms, s3_ms FROM lap WHERE session_id = ? AND car_idx = ? AND lap_num > 1 AND pit = 0 AND neutralised = 0
    AND valid IS NOT 0 AND s1_ms > 0 AND s2_ms > 0 AND s3_ms > 0`).all(sid, s.player_car_idx);
  if (clean.length >= MIN_CLEAN) {
    const loss = ['s1_ms', 's2_ms', 's3_ms'].map((k) => { const xs = clean.map((l) => Number(l[k])); return median(xs) - Math.min(...xs); });
    const k = loss.indexOf(Math.max(...loss));
    if (loss[k] >= SECTOR_LOSS_MS) out.push(`S${k + 1}: ${(loss[k] / 1000).toFixed(1)}s a lap off your best S${k + 1}`);
  }
  const corners = [];
  for (const x of db.prepare('SELECT distance_m, kind FROM corner_issue WHERE session_id = ? ORDER BY session_time_s').all(sid)) {
    const near = corners.find((c) => c.kind === x.kind && Math.abs(c.atM - x.distance_m) <= CORNER_M);
    if (near) near.n++;
    else corners.push({ kind: String(x.kind), atM: Number(x.distance_m), n: 1 });
  }
  const worst = corners.filter((c) => c.n >= 2 && HABIT[c.kind]).sort((a, b) => b.n - a.n)[0];
  if (worst) out.push(`${HABIT[worst.kind]} at ${(worst.atM / 1000).toFixed(1)} km (${worst.n} times)`);
  const lost = battles(db, sid).battles.find((b) => !b.endedAhead && b.passesLost > b.passesMade);
  if (lost) out.push(`Lost out to ${lost.driver} on laps ${lost.fromLap}-${lost.toLap}`);
  return out.slice(0, 3);
}

module.exports = { planVsActual, radioScorecard, homework };
