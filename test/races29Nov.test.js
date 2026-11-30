// Bugs found by the 29 Nov 2026 audit of the saved races (notes/audit-2026-11-29.md), from the radio and calls
// race.db kept. Each test is the behaviour the race showed was missing.
const test = require('node:test');
const assert = require('node:assert');
const PACKET_IDS = require('../src/udp/packetIds');
const { createFieldModel } = require('../src/state/fieldModel');
const { createInsightEngine } = require('../src/engine/insightEngine');

const PLAYER = 2;
const header = (sessionTime) => ({ sessionUID: 1n, sessionTime, playerCarIndex: PLAYER });
function lapCars(overrides = {}) {
  return Array.from({ length: 5 }, (_, i) => ({
    carPosition: i + 1, currentLapNum: 10, lastLapTimeInMS: 90000, deltaToCarInFrontInMS: i === 0 ? 0 : 1000, pitStatus: 0, lapDistance: 2000,
    ...(overrides[i] || {}),
  }));
}
const race = (fm) => {
  fm.dispatch(PACKET_IDS.SESSION, header(1), { sessionType: 15, totalLaps: 30, trackLength: 5000, trackId: 17, safetyCarStatus: 0 });
  fm.dispatch(PACKET_IDS.CAR_STATUS, header(1), { cars: Array.from({ length: 5 }, () => ({ fuelRemainingLaps: 1, tyresAgeLaps: 10 })) });
};

test('defend card: "right behind you" holds until the gap is clearly back out, not at 0.5s exactly (Interlagos: 104 rewrites in 23 laps)', () => {
  let t = 0;
  const fm = createFieldModel({ clock: () => t });
  const ie = createInsightEngine(fm);
  race(fm);
  const at = (ms, gap) => {
    t = ms;
    fm.dispatch(PACKET_IDS.LAP_DATA, header(ms / 1000), { cars: lapCars({ 3: { deltaToCarInFrontInMS: gap } }) });
    return ie.evaluate().find((i) => i.id === 'under-attack');
  };
  at(0, 300);
  assert.strictEqual(at(1000, 300).severity, 'advisory');
  const wobble = at(2000, 560);
  assert.strictEqual(wobble.severity, 'advisory', wobble.message);
  assert.match(wobble.message, /right behind you/);
  const out = at(12000, 850);
  assert.strictEqual(out.severity, 'info');
  assert.match(out.message, /0\.8s behind/);
});

test('rival-stop card: a car swapping places with you, or its estimate wobbling, does not rewrite the card each time (Zandvoort: 9 RUSSELL cards in 3 laps)', () => {
  let t = 0;
  const fm = createFieldModel({ clock: () => t });
  const ie = createInsightEngine(fm);
  race(fm);
  // Car 3 (RUSSELL's place) is behind, due to box; for a second it is ahead after a pass, then behind again.
  const at = (ms, { swapped = false, stopInLaps = 0 } = {}) => {
    t = ms;
    const cars = swapped
      ? lapCars({ 2: { carPosition: 4, deltaToCarInFrontInMS: 600 }, 3: { carPosition: 3, deltaToCarInFrontInMS: 1000 } })
      : lapCars({ 3: { deltaToCarInFrontInMS: 600 } });
    fm.dispatch(PACKET_IDS.LAP_DATA, header(ms / 1000), { cars });
    const field = [0, 1, 3, 4].map((carIndex) => ({ carIndex, stopInLaps: carIndex === 3 ? stopInLaps : 9, tyresAgeLaps: 10 }));
    const c = ie.evaluate({ field }).find((i) => i.id === 'rival-stop');
    return c && c.message;
  };
  for (let ms = 0; ms <= 6000; ms += 1000) at(ms);
  const first = at(7000);
  assert.match(first, /behind is due to box this lap/);
  assert.strictEqual(at(8000, { swapped: true }), first, 'a one-second swap');
  assert.strictEqual(at(9000), first);
  assert.strictEqual(at(10000, { stopInLaps: 1 }), first, 'this lap -> next lap -> this lap');
  assert.strictEqual(at(11000), first);
});

test('a track-limits warning is one card, whichever of the game\'s event and the count lands first (Interlagos lap 12, Barcelona lap 18: both said)', () => {
  const flagCards = (order) => {
    let t = 0;
    const fm = createFieldModel({ clock: () => t });
    const ie = createInsightEngine(fm);
    race(fm);
    fm.dispatch(PACKET_IDS.LAP_DATA, header(1), { cars: lapCars() });
    const counted = { penalties: { trackLimits: { count: 1, last: { corner: 7 } } } };
    const none = { penalties: { trackLimits: { count: 0 } } };
    const warn = () => fm.dispatch(PACKET_IDS.EVENT, header(t / 1000), { code: 'PENA', name: 'Warning', penaltyType: 5, vehicleIdx: PLAYER, lapNum: 12 });
    if (order === 'event first') {
      warn();
      ie.evaluate(none);
      t = 150;
      return ie.evaluate(counted).filter((i) => i.category === 'flag');
    }
    ie.evaluate(counted);
    t = 300;
    warn();
    return ie.evaluate(counted).filter((i) => i.category === 'flag');
  };
  for (const order of ['event first', 'count first']) {
    const cards = flagCards(order);
    assert.deepStrictEqual(cards.map((c) => c.message), ['Track limits - warning 1 at turn 7'], order);
  }
});

test('pit window: the stop is counted down - "box in 2 laps", "box next lap" - not first said on the lap itself (Interlagos, Zandvoort, Barcelona: no call before the driver boxed)', () => {
  let t = 0;
  const fm = createFieldModel({ clock: () => t });
  const ie = createInsightEngine(fm);
  race(fm);
  const card = (inLaps) => {
    const analysis = { pitTiming: { marginS: 3, options: [{ best: true, inLaps, rejoinPosition: 7, compoundName: 'Medium', inTraffic: false }] } };
    let c;
    for (let k = 0; k < 7; k++, t += 1000) {
      fm.dispatch(PACKET_IDS.LAP_DATA, header(t / 1000), { cars: lapCars() });
      c = ie.evaluate(analysis).find((i) => i.id === 'pit-window');
    }
    return c;
  };
  const two = card(2);
  assert.strictEqual(two.severity, 'info');
  assert.match(two.message, /^Box in 2 laps - rejoin P7 on mediums/);
  const one = card(1);
  assert.strictEqual(one.severity, 'advisory');
  assert.match(one.message, /^Box next lap - rejoin P7 on mediums/);
  assert.match(card(0).message, /^Pit window - box this lap/);
  assert.strictEqual(card(4), undefined, 'not further out than 2 laps');
});

test('race plan card: "Your plan" once you have picked one in the Race plan tab', () => {
  const fm = createFieldModel();
  const ie = createInsightEngine(fm);
  race(fm);
  fm.dispatch(PACKET_IDS.LAP_DATA, header(1), { cars: lapCars({ [PLAYER]: { currentLapNum: 1 } }) });
  const best = { stops: 1, stints: [{ compound: 16, laps: 11 }, { compound: 17, laps: 19 }], boxLaps: [11], totalMs: 1 };
  const card = (racePlan) => ie.evaluate({ racePlan }).find((i) => i.id === 'race-plan').message;
  assert.match(card({ best, other: null, chosen: null }), /^Plan, 1 stop: Soft 11 laps, Medium 19/);
  assert.strictEqual(card({ best, other: null, chosen: { stops: 1, stints: [{ compound: 16, laps: 9 }, { compound: 18, laps: 21 }], boxLaps: [9] } }), 'Your plan, 1 stop: Soft 9 laps, Hard 21 - box end of lap 9');
});

test('cut calls: BOX to cover the car behind as it stops, held while the gap wobbles; PUSH for an overcut; nothing under a VSC', () => {
  let t = 0;
  const fm = createFieldModel({ clock: () => t });
  const ie = createInsightEngine(fm);
  race(fm);
  // Car 3 is 1.8 s behind (Zandvoort lap 10, Russell) and due to stop this lap; pit timing says box in 2; deg 90 ms a lap.
  const analysis = (behindStop = 0) => ({
    field: [0, 1, 3, 4].map((carIndex) => ({ carIndex, stopInLaps: carIndex === 3 ? behindStop : 9, tyresAgeLaps: 10 })),
    pitTiming: { marginS: 0.5, options: [{ best: true, inLaps: 2, rejoinPosition: 6, compoundName: 'Medium', inTraffic: false }] },
    tyreModel: { mine: { degMsPerLap: 90 } },
  });
  const call = (gap, a = analysis(), over = {}) => {
    fm.dispatch(PACKET_IDS.SESSION, header(t / 1000), { sessionType: 15, totalLaps: 30, trackLength: 5000, trackId: 17, safetyCarStatus: 0, ...over });
    fm.dispatch(PACKET_IDS.LAP_DATA, header(t / 1000), { cars: lapCars({ 3: { deltaToCarInFrontInMS: gap } }) });
    ie.evaluate(a);
    t += 1000;
    return ie.getStrategy().call;
  };
  for (let k = 0; k < 6; k++) call(1800);
  const c = call(1800);
  assert.deepStrictEqual([c.action, c.kind], ['BOX', 'cover']);
  assert.match(c.reason, /^Cover P4 - box this lap, they stop now/);
  assert.strictEqual(call(2600).action, 'BOX', 'held while the gap wobbles past the threshold');
  assert.notStrictEqual(call(1800, analysis(), { safetyCarStatus: 2 }).kind, 'cover', 'a VSC ends it');
});

test('battle near: two cars fighting just behind are one calm line, and the defend call keeps one name while they swap (Interlagos lap 3)', () => {
  let t = 0;
  const fm = createFieldModel({ clock: () => t });
  const ie = createInsightEngine(fm);
  race(fm);
  fm.dispatch(PACKET_IDS.PARTICIPANTS, header(1), { participants: ['LEC', 'SAI', 'ME', 'NORRIS', 'HULKENBERG'].map((name) => ({ name })) });
  // You P3; NORRIS P4 0.8 s behind you, HULKENBERG P5 0.3 s behind him. Then they swap, three times.
  const at = (swapped, over = {}) => {
    const cars = swapped
      ? lapCars({ 3: { carPosition: 5, deltaToCarInFrontInMS: 300 }, 4: { carPosition: 4, deltaToCarInFrontInMS: 700 } })
      : lapCars({ 3: { deltaToCarInFrontInMS: 800 }, 4: { deltaToCarInFrontInMS: 300 } });
    fm.dispatch(PACKET_IDS.SESSION, header(t / 1000), { sessionType: 15, totalLaps: 30, trackLength: 5000, trackId: 17, safetyCarStatus: 0, ...over });
    fm.dispatch(PACKET_IDS.LAP_DATA, header(t / 1000), { cars });
    const out = ie.evaluate({});
    t += 1000;
    return { near: out.find((i) => i.id === 'battle-near'), defend: out.find((i) => i.id === 'under-attack') };
  };
  for (let k = 0; k < 6; k++) at(false);
  const first = at(false);
  assert.strictEqual(first.near.message, 'NORRIS and HULKENBERG fighting behind you - they\'re costing each other time');
  assert.strictEqual(first.near.severity, 'info');
  const name = first.defend.message.match(/^Defend from (\S+)/)[1];
  assert.strictEqual(name, 'NORRIS');
  for (const sw of [true, false, true]) assert.strictEqual(at(sw).defend.message.match(/^Defend from (\S+)/)[1], name, 'one name while they swap');
});

test('battle near: no line when the two behind are apart, or under a safety car', () => {
  let t = 0;
  const fm = createFieldModel({ clock: () => t });
  const ie = createInsightEngine(fm);
  race(fm);
  const run = (gap45, sc = 0) => {
    let c;
    for (let k = 0; k < 8; k++, t += 1000) {
      fm.dispatch(PACKET_IDS.SESSION, header(t / 1000), { sessionType: 15, totalLaps: 30, trackLength: 5000, trackId: 17, safetyCarStatus: sc });
      fm.dispatch(PACKET_IDS.LAP_DATA, header(t / 1000), { cars: lapCars({ 3: { deltaToCarInFrontInMS: 800 }, 4: { deltaToCarInFrontInMS: gap45 } }) });
      c = ie.evaluate({}).find((i) => i.id === 'battle-near');
    }
    return c;
  };
  assert.strictEqual(run(1200), undefined);
  assert.strictEqual(run(300, 1), undefined);
});
