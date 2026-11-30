// One tactical call from the cars either side of you: cover a stop behind, undercut the car ahead, or overcut a car that
// just stopped. Barcelona, Zandvoort and Interlagos (Nov 2026) showed the gap: the radio said "cover the undercut" while
// the headline call stayed PUSH, and the driver made every stop alone (notes/audit-2026-11-29.md, bug 3).
//
// Fresh-tyre gain over n laps = your wear rate x your tyre age x n (the estimate the undercut card already uses).
const COVER_GAP_MS = 2500; // a car further back than this is not an undercut threat
const COVER_LAPS = 2; // if you don't box with them: their out lap against your in lap and the lap after
const UNDERCUT_GAP_MS = 1500;
const STOP_WORTH_IT_TYRE_AGE = 8;
const NEAR_STOP_LAPS = 3; // your own stop must be this close for a cut call to make sense
const MIN_LAPS_LEFT = 5;

// ahead / behind: { name, gapMs, stopInLaps, tyresAgeLaps, justPitted, stopsMade } or null.
// myStopDueInLaps: pit timing's best lap to box, in laps from now (null: stay out, or no answer yet).
function cutCall({ lapsLeft, myTyreAge, myDegMsPerLap, myStopDueInLaps, ahead, behind }) {
  if (lapsLeft != null && lapsLeft < MIN_LAPS_LEFT) return null;
  if (myStopDueInLaps == null || !(myDegMsPerLap > 0)) return null;
  const gain = (laps) => myDegMsPerLap * myTyreAge * laps;
  const near = myStopDueInLaps <= NEAR_STOP_LAPS;
  if (near && behind && behind.stopInLaps === 0 && behind.gapMs > 0 && behind.gapMs <= COVER_GAP_MS && gain(COVER_LAPS) >= behind.gapMs) {
    return { kind: 'cover', target: behind.name, gainS: 0, reason: `Cover ${behind.name} - box this lap, they stop now` };
  }
  if (near && ahead && myTyreAge >= STOP_WORTH_IT_TYRE_AGE && ahead.gapMs > 0 && ahead.gapMs <= UNDERCUT_GAP_MS
    && ahead.stopInLaps != null && ahead.stopInLaps >= 1 && ahead.stopInLaps <= NEAR_STOP_LAPS && gain(ahead.stopInLaps) > ahead.gapMs) {
    const gainS = Math.round((gain(ahead.stopInLaps) - ahead.gapMs) / 100) / 10;
    return { kind: 'undercut', target: ahead.name, gainS, reason: `Undercut ${ahead.name} - box this lap, ~${gainS.toFixed(1)}s ahead after their stop` };
  }
  if (ahead && ahead.justPitted && myStopDueInLaps >= 1) {
    const n = myStopDueInLaps;
    return { kind: 'overcut', target: ahead.name, gainS: 0, reason: `Overcut ${ahead.name} - push, ${n} lap${n === 1 ? '' : 's'} then box` };
  }
  return null;
}

module.exports = { cutCall, COVER_GAP_MS, UNDERCUT_GAP_MS };
