// The driver profile: how you drive against the field, from every session in race.db. You are compared only with
// the cars in the same sessions (same car, track and weather), and every figure says how many races it rests on.
const { median, mean } = require('../lib/stats');
const { sessionStart } = require('../lib/sessionTime');
const { trends } = require('./trends');

const DRY = new Set([16, 17, 18]);
const WET = new Set([7, 8]);
const MIN_CLEAN_LAPS = 3; // fewer clean laps than this say nothing about a car's pace in a race
const MIN_WET_LAPS = 5; // of yours, across races, before wet pace is worth a figure
const MIN_RACES_FOR_LINES = 2; // strengths and things to work on
const HABIT_KINDS = ['front_lock', 'rear_lock', 'wheelspin', 'understeer'];
const HABIT_NAME = { front_lock: 'Front locking', rear_lock: 'Rear locking', wheelspin: 'Wheelspin', understeer: 'Understeer' };
const COMPOUND_NAME = { 16: 'softs', 17: 'mediums', 18: 'hards', 7: 'inters', 8: 'wets' };
const CORNER_M = 50; // corner issues this close together are one corner
const round2 = (v) => (v == null ? null : Math.round(v * 100) / 100);
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

function spreadPct(xs) {
  const m = mean(xs);
  return (Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) / median(xs)) * 100;
}
// Wear a lap: the steps in max wear between consecutive laps on one set (no stop between them).
function wearSteps(laps) {
  const out = [];
  for (let i = 1; i < laps.length; i++) {
    const a = laps[i - 1];
    const b = laps[i];
    if (a.pit || b.pit || a.compound !== b.compound || b.lap_num !== a.lap_num + 1 || a.wear_max_pct == null || b.wear_max_pct == null) continue;
    out.push(b.wear_max_pct - a.wear_max_pct);
  }
  return out;
}

function driverProfile(db) {
  const sessions = db.prepare(`SELECT s.session_id, s.track, s.is_race, s.started_at_ms, s.player_car_idx, k.name AS capture
    FROM session s JOIN capture k USING (capture_id) ORDER BY s.session_id`).all();
  const lapsOf = db.prepare('SELECT car_idx, lap_num, lap_ms, valid, pit, neutralised, compound, wear_max_pct FROM lap WHERE session_id = ? ORDER BY car_idx, lap_num');
  const races = sessions.filter((s) => s.is_race === 1);

  const pace = [];
  const spreads = { you: [], field: [] };
  const wear = new Map(); // compound -> { races, you: [], field: [] }
  const wet = []; // per race: { laps, vsFieldPct }
  for (const s of races) {
    const byCar = new Map();
    for (const l of lapsOf.all(s.session_id)) {
      if (!byCar.has(l.car_idx)) byCar.set(l.car_idx, []);
      byCar.get(l.car_idx).push(l);
    }
    const clean = (laps, set = DRY) => laps.filter((l) => l.lap_num > 1 && !l.pit && !l.neutralised && l.valid !== 0 && l.lap_ms > 0 && set.has(l.compound)).map((l) => l.lap_ms);
    const others = (set) => [...byCar].filter(([idx]) => idx !== s.player_car_idx).map(([, laps]) => clean(laps, set)).filter((xs) => xs.length >= MIN_CLEAN_LAPS);
    const myWet = clean(byCar.get(s.player_car_idx) || [], WET);
    const theirWet = others(WET);
    if (myWet.length >= MIN_CLEAN_LAPS && theirWet.length) wet.push({ laps: myWet.length, vsFieldPct: (median(myWet) / median(theirWet.map(median)) - 1) * 100 });
    const mine = clean(byCar.get(s.player_car_idx) || []);
    const dryOthers = others(DRY);
    if (mine.length >= MIN_CLEAN_LAPS && dryOthers.length) {
      const fieldMs = median(dryOthers.map(median));
      const at = sessionStart(Number(s.started_at_ms), String(s.capture)) ?? Number(s.started_at_ms);
      pace.push({ track: s.track == null ? 'Unknown track' : String(s.track), at, vsFieldPct: (median(mine) / fieldMs - 1) * 100 });
      spreads.you.push(spreadPct(mine));
      spreads.field.push(median(dryOthers.map(spreadPct)));
    }
    const perCompound = new Map(); // compound -> { you: [], field: [] } for this race
    for (const [idx, laps] of byCar) {
      for (const c of new Set(laps.map((l) => l.compound))) {
        if (!DRY.has(c) && !WET.has(c)) continue;
        const steps = wearSteps(laps.filter((l) => l.compound === c && !l.neutralised));
        if (!steps.length) continue;
        if (!perCompound.has(c)) perCompound.set(c, { you: [], field: [] });
        perCompound.get(c)[idx === s.player_car_idx ? 'you' : 'field'].push(median(steps));
      }
    }
    for (const [c, w] of perCompound) {
      if (!w.you.length || !w.field.length) continue;
      if (!wear.has(c)) wear.set(c, { races: 0, you: [], field: [] });
      const t = wear.get(c);
      t.races++;
      t.you.push(w.you[0]);
      t.field.push(median(w.field));
    }
  }

  const tracks = new Map();
  for (const p of pace) {
    if (!tracks.has(p.track)) tracks.set(p.track, []);
    tracks.get(p.track).push(p.vsFieldPct);
  }
  const out = {
    races: races.length,
    sessions: sessions.length,
    pace: {
      races: pace.length,
      vsFieldPct: pace.length ? round2(median(pace.map((p) => p.vsFieldPct))) : null,
      byTrack: [...tracks].map(([track, xs]) => ({ track, races: xs.length, vsFieldPct: round2(median(xs)) })),
      trend: [...pace].sort((a, b) => a.at - b.at).map((p) => ({ date: day(p.at), track: p.track, vsFieldPct: round2(p.vsFieldPct) })),
    },
    consistency: {
      races: spreads.you.length,
      yourSpreadPct: spreads.you.length ? round2(median(spreads.you)) : null,
      fieldSpreadPct: spreads.field.length ? round2(median(spreads.field)) : null,
    },
    tyres: {
      byCompound: [...wear].sort((a, b) => a[0] - b[0]).map(([compound, t]) => ({ compound, races: t.races, yourWearPerLap: round2(median(t.you)), fieldWearPerLap: round2(median(t.field)) })),
    },
    starts: trends(db).starts.summary,
    racecraft: racecraft(db, races),
    habits: habits(db, sessions),
    wet: {
      laps: wet.reduce((n, w) => n + w.laps, 0),
      vsFieldPct: wet.reduce((n, w) => n + w.laps, 0) >= MIN_WET_LAPS ? round2(median(wet.map((w) => w.vsFieldPct))) : null,
    },
  };
  return { ...out, ...lines(out) };
}

// Passes: the net of the swaps with each car on a lap (side by side swaps back and forth), leaving out lap 1 (that is the
// start), pit laps (a pit cycle swaps a dozen places) and safety-car laps. Interlagos logged ~40 raw swaps in one race.
function racecraft(db, races) {
  const ovtk = db.prepare(`SELECT e.lap_num, e.car_idx, e.other_car_idx FROM event e
    JOIN lap a ON a.session_id = e.session_id AND a.car_idx = e.car_idx AND a.lap_num = e.lap_num
    JOIN lap b ON b.session_id = e.session_id AND b.car_idx = e.other_car_idx AND b.lap_num = e.lap_num
    WHERE e.session_id = ? AND e.code = 'OVTK' AND e.lap_num > 1 AND a.pit = 0 AND b.pit = 0 AND a.neutralised = 0 AND b.neutralised = 0
    ORDER BY e.event_id`);
  let made = 0;
  let lost = 0;
  for (const s of races) {
    const net = new Map(); // lap|other car -> +1 a pass made, -1 lost
    for (const e of ovtk.all(s.session_id)) {
      const sign = e.car_idx === s.player_car_idx ? 1 : e.other_car_idx === s.player_car_idx ? -1 : 0;
      if (!sign) continue;
      const key = `${e.lap_num}|${sign > 0 ? e.other_car_idx : e.car_idx}`;
      net.set(key, (net.get(key) || 0) + sign);
    }
    for (const n of net.values()) {
      if (n > 0) made++;
      else if (n < 0) lost++;
    }
  }
  return { races: races.length, passesMade: made, passesLost: lost };
}

// What your car did at corners (corner_issue), per 10 of your clean laps in the same sessions, and where it did it most.
function habits(db, sessions) {
  const cleanLaps = db.prepare('SELECT count(*) AS n FROM lap WHERE session_id = ? AND car_idx = ? AND lap_num > 1 AND pit = 0 AND neutralised = 0 AND valid IS NOT 0');
  const issues = db.prepare('SELECT distance_m, kind FROM corner_issue WHERE session_id = ?');
  let laps = 0;
  const count = Object.fromEntries(HABIT_KINDS.map((k) => [k, 0]));
  const corners = []; // { track, distanceM, kind, count }
  for (const s of sessions) {
    laps += Number(cleanLaps.get(s.session_id, s.player_car_idx).n);
    const track = s.track == null ? 'Unknown track' : String(s.track);
    for (const x of issues.all(s.session_id)) {
      if (!(x.kind in count)) continue;
      count[x.kind]++;
      const near = corners.find((c) => c.track === track && c.kind === x.kind && Math.abs(c.distanceM - x.distance_m) <= CORNER_M);
      if (near) near.count++;
      else corners.push({ track, distanceM: Number(x.distance_m), kind: String(x.kind), count: 1 });
    }
  }
  return {
    laps,
    per10Laps: Object.fromEntries(HABIT_KINDS.map((k) => [k, laps ? round2((count[k] / laps) * 10) : null])),
    worstCorners: corners.sort((a, b) => b.count - a.count).slice(0, 3),
  };
}

// Up to three strengths and three things to work on, from fixed thresholds, the biggest effect first.
function lines(p) {
  if (p.races < MIN_RACES_FOR_LINES) return { strengths: [], workOn: [] };
  const good = [];
  const bad = [];
  const ratioEffect = (r, t) => Math.abs(Math.log(r)) / Math.abs(Math.log(t));
  const v = p.pace.vsFieldPct;
  if (v != null && v <= -0.3) good.push([Math.abs(v) / 0.3, `Race pace: ${Math.abs(v).toFixed(1)}% quicker than the field`]);
  if (v != null && v >= 0.3) bad.push([v / 0.3, `Race pace: ${v.toFixed(1)}% slower than the field`]);
  const c = p.consistency;
  if (c.yourSpreadPct > 0 && c.fieldSpreadPct > 0) {
    const r = c.yourSpreadPct / c.fieldSpreadPct;
    const figs = `(${c.yourSpreadPct.toFixed(1)}% vs ${c.fieldSpreadPct.toFixed(1)}%)`;
    if (r <= 0.8) good.push([ratioEffect(r, 0.8), `Consistent: your laps vary less than the AI's ${figs}`]);
    if (r >= 1.3) bad.push([ratioEffect(r, 1.3), `Consistency: your laps vary more than the AI's ${figs}`]);
  }
  const w = [...p.tyres.byCompound].sort((a, b) => b.races - a.races)[0];
  if (w && w.fieldWearPerLap > 0) {
    const r = w.yourWearPerLap / w.fieldWearPerLap;
    const figs = `${COMPOUND_NAME[w.compound] || 'tyres'} ${w.yourWearPerLap}% a lap vs ${w.fieldWearPerLap}%`;
    if (r <= 0.85) good.push([ratioEffect(r, 0.85), `Easy on the tyres: ${figs}`]);
    if (r >= 1.15) bad.push([ratioEffect(r, 1.15), `Tyre wear: ${figs}`]);
  }
  const st = p.starts;
  const places = (n) => `${n} place${n === 1 ? '' : 's'}`;
  if (st && st.avgGained >= 1) good.push([st.avgGained, `Starts: ${places(st.avgGained)} gained on average on lap 1`]);
  if (st && st.avgGained <= -1) bad.push([-st.avgGained, `Starts: ${places(-st.avgGained)} lost on average on lap 1`]);
  const [kind, per10] = Object.entries(p.habits.per10Laps).filter(([, n]) => n != null).sort((a, b) => b[1] - a[1])[0] || [];
  if (per10 >= 1) {
    const at = p.habits.worstCorners.find((x) => x.kind === kind);
    bad.push([per10, `${HABIT_NAME[kind]}: ${per10.toFixed(1)} every 10 laps${at ? `, most at ${at.track} ${(at.distanceM / 1000).toFixed(1)} km` : ''}`]);
  }
  const top = (xs) => xs.sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, text]) => text);
  return { strengths: top(good), workOn: top(bad) };
}

module.exports = { driverProfile };
