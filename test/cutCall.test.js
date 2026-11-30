const test = require('node:test');
const assert = require('node:assert');
const { cutCall } = require('../src/analysis/cutCall');

// Undercut, cover and overcut as one tactical call (docs/superpowers/plans/2026-11-29-03-undercut-overcut-calls.md).
// In Barcelona, Zandvoort and Interlagos the driver made every stop alone: the radio said "cover the undercut" and the
// call stayed PUSH (notes/audit-2026-11-29.md, bug 3).
const car = (o) => ({ name: 'RUSSELL', gapMs: 1800, stopInLaps: 5, tyresAgeLaps: 10, justPitted: false, stopsMade: 0, ...o });
const base = { lapsLeft: 15, myTyreAge: 10, myDegMsPerLap: 90, pitLossMs: 22000, myStopDueInLaps: 2, ahead: null, behind: null };

test('cover: the car close behind stops this lap and your own stop is near - box with it (Zandvoort lap 10, Russell)', () => {
  const c = cutCall({ ...base, behind: car({ stopInLaps: 0 }) });
  assert.strictEqual(c.kind, 'cover');
  assert.strictEqual(c.target, 'RUSSELL');
  assert.strictEqual(c.reason, 'Cover RUSSELL - box this lap, they stop now');
});

test('cover: not when the car behind is too far back for fresh tyres to bring it past, or your stop is far off', () => {
  assert.strictEqual(cutCall({ ...base, behind: car({ stopInLaps: 0, gapMs: 3200 }) }), null);
  assert.strictEqual(cutCall({ ...base, myStopDueInLaps: 6, behind: car({ stopInLaps: 0 }) }), null);
  assert.strictEqual(cutCall({ ...base, myStopDueInLaps: null, behind: car({ stopInLaps: 0 }) }), null);
});

test('undercut: the car ahead is close and due soon, and fresh tyres gain more than the gap before they stop', () => {
  const c = cutCall({ ...base, ahead: car({ name: 'LECLERC', gapMs: 1200, stopInLaps: 2 }) });
  assert.strictEqual(c.kind, 'undercut');
  // 90 ms/lap x 10 laps old x 2 laps = 1.8 s gained, 1.2 s to find: ~0.6 s ahead after their stop.
  assert.strictEqual(c.gainS, 0.6);
  assert.strictEqual(c.reason, 'Undercut LECLERC - box this lap, ~0.6s ahead after their stop');
  assert.strictEqual(cutCall({ ...base, ahead: car({ name: 'LECLERC', gapMs: 1400, stopInLaps: 1 }) }), null, '0.9 s gained is not 1.4 s');
  assert.strictEqual(cutCall({ ...base, myTyreAge: 5, ahead: car({ name: 'LECLERC', gapMs: 300, stopInLaps: 2 }) }), null, 'your tyres too new to stop');
});

test('overcut: the car ahead just pitted and your stop is a lap or more away - push, then box', () => {
  const c = cutCall({ ...base, ahead: car({ name: 'HADJAR', justPitted: true, gapMs: 900 }) });
  assert.strictEqual(c.kind, 'overcut');
  assert.strictEqual(c.reason, 'Overcut HADJAR - push, 2 laps then box');
  assert.strictEqual(cutCall({ ...base, myStopDueInLaps: 0, ahead: car({ justPitted: true }) }), null, 'your stop is now: no overcut');
});

test('cover beats undercut beats overcut; nothing with under five laps left or once you have stopped and no stop is due', () => {
  const both = cutCall({ ...base, behind: car({ stopInLaps: 0 }), ahead: car({ name: 'LECLERC', gapMs: 1200, stopInLaps: 2 }) });
  assert.strictEqual(both.kind, 'cover');
  assert.strictEqual(cutCall({ ...base, lapsLeft: 4, behind: car({ stopInLaps: 0 }) }), null);
  assert.strictEqual(cutCall({ ...base, ahead: car({ name: 'LECLERC', gapMs: 1200, stopsMade: 1, stopInLaps: null }) }), null, 'they have stopped and are not due');
});
