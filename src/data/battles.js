// Battles after the race: every car you were within a second of at the line for two laps or more, with the passes each
// way and how it ended. Read from race.db: the gap between two cars at a line is the difference of their gaps to the
// leader, on the same lap. Lap 1 (the whole field is close) and safety-car laps are not fighting; a lap whose gap the game
// didn't send (pit laps) is skipped without ending the fight.
const CLOSE_MS = 1000;
const MIN_LAPS = 2;

function battles(db, sessionId) {
  const s = db.prepare('SELECT player_car_idx FROM session WHERE session_id = ?').get(sessionId);
  if (!s) return { battles: [] };
  const me = Number(s.player_car_idx);
  const rows = db.prepare('SELECT car_idx, lap_num, pit, neutralised, position, gap_to_leader_ms FROM lap WHERE session_id = ? ORDER BY lap_num').all(sessionId);
  const names = new Map(db.prepare('SELECT car_idx, driver FROM car WHERE session_id = ?').all(sessionId).map((c) => [Number(c.car_idx), String(c.driver)]));
  const events = db.prepare("SELECT lap_num, car_idx, other_car_idx FROM event WHERE session_id = ? AND code = 'OVTK' ORDER BY event_id").all(sessionId);
  const byCar = new Map();
  for (const r of rows) {
    if (!byCar.has(r.car_idx)) byCar.set(r.car_idx, new Map());
    byCar.get(r.car_idx).set(r.lap_num, r);
  }
  const mine = byCar.get(me);
  if (!mine) return { battles: [] };
  const lastLap = Math.max(...mine.keys());
  const out = [];
  for (const [idx, theirs] of byCar) {
    if (idx === me) continue;
    // Per lap: the gap (+ they are behind you), null when it wasn't sent, or 'off' when not fighting.
    const gapAt = (n) => {
      const a = mine.get(n);
      const b = theirs.get(n);
      if (!a || !b || n === 1 || a.neutralised || b.neutralised) return 'off';
      if (a.gap_to_leader_ms == null || b.gap_to_leader_ms == null) return null;
      const g = b.gap_to_leader_ms - a.gap_to_leader_ms;
      return Math.abs(g) <= CLOSE_MS ? g : 'off';
    };
    let run = null;
    const close = () => {
      if (run && run.gaps.length >= MIN_LAPS) out.push(finish(idx, run));
      run = null;
    };
    for (let n = 1; n <= lastLap; n++) {
      const g = gapAt(n);
      if (g === 'off') close();
      else if (g === null) continue;
      else if (!run) run = { from: n, to: n, gaps: [g] };
      else {
        run.to = n;
        run.gaps.push(g);
      }
    }
    close();
  }
  function finish(idx, run) {
    const theirs = byCar.get(idx);
    let made = 0;
    let lost = 0;
    const net = new Map();
    for (const e of events) {
      if (e.lap_num < run.from || e.lap_num > run.to) continue;
      const sign = e.car_idx === me && e.other_car_idx === idx ? 1 : e.car_idx === idx && e.other_car_idx === me ? -1 : 0;
      const pit = (mine.get(e.lap_num) || {}).pit || (theirs.get(e.lap_num) || {}).pit;
      if (sign && !pit) net.set(e.lap_num, (net.get(e.lap_num) || 0) + sign);
    }
    for (const v of net.values()) {
      if (v > 0) made++;
      else if (v < 0) lost++;
    }
    const a = mine.get(run.to);
    const b = theirs.get(run.to);
    const endedAhead = !!(a && b && a.position > 0 && b.position > 0 && a.position < b.position);
    const next = run.to + 1;
    const pitEnd = [run.to, next].some((n) => (mine.get(n) || {}).pit || (theirs.get(n) || {}).pit);
    const ended = run.to >= lastLap ? 'flag' : pitEnd ? 'pit stop' : endedAhead ? 'pulled away' : 'dropped back';
    const sides = new Set(run.gaps.map((g) => (g > 0 ? 'behind' : 'ahead')));
    return {
      driver: names.get(idx) || `Car ${idx}`, carIdx: idx, side: sides.size > 1 ? 'both' : [...sides][0],
      fromLap: run.from, toLap: run.to, laps: run.gaps.length, closestMs: Math.min(...run.gaps.map(Math.abs)),
      passesMade: made, passesLost: lost, endedAhead, ended,
    };
  }
  return { battles: out.sort((x, y) => y.laps - x.laps || x.fromLap - y.fromLap) };
}

module.exports = { battles };
