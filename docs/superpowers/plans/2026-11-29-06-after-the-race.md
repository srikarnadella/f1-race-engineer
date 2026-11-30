# After the Race Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After every race, a Review that closes the loop: the plan against what happened (stops, calls, what the undercut gained), how the radio behaved, and three things to work on that come back in the next Briefing at that track.

**Architecture:** Pure readers over race.db in `src/data/raceReview.js`: `planVsActual(db, sid)`, `radioScorecard(db, sid)`, `homework(db, sid)`. Served at `/api/debrief/review?session=` (one call, three parts). Race analysis gets a "Review" view (battles come from plan 4). The briefing (`src/analysis/briefing.js`) shows the last homework at the track.

**Spec:** [overview](2026-11-29-00-overview.md). Data: audit 29 Nov (plan said lap 11, driver boxed lap 9 and gained; 277 radio cards at Interlagos).

## Global Constraints
See the overview. The plan is read back from the stored `race-plan` radio text (our own format, `planText()`): `shortcut: parsed from radio text; store the plan as data if its wording changes`.

## Review Focus
1. Races with no race-plan card (sprints, plans not made, old sessions): the plan part says "No plan was made for this race" and the rest still works.
2. Retired races: stops after the retirement don't exist; the review says where it ended.
3. A chosen plan (plan 2's "Your plan") vs the engineer's: read whichever was last on the radio before lap 2.
4. Radio rows that are updates of the same card: counted as rewrites, not as separate messages heard.
5. Homework with < 2 usable laps: no sector item; never an empty bullet.

---

### Task 1: Plan vs what happened

**Files:** Create `src/data/raceReview.js`; Test `test/raceReview.test.js`.

**Interfaces:**
- `planVsActual(db, sid) -> { plan: { text, boxLaps: number[], compounds: number[], chosen: boolean } | null, stops: [{ lap, from, to, positionBefore, positionAfter, called: 'BOX'|'countdown'|'none', calledKind }], undercuts: [{ lap, target, gainedPlaces }], verdict: string }`
  - plan from the last `radio_message` with topic `race-plan` before lap 2 (`/box end of laps? ([\d, and]+)/`, compounds from the names).
  - stops from the player's `stint` rows; `called` = a BOX `engineer_call` within the 2 laps before, else a `pit-window` radio row ("Box in" / "Box next lap"), else none.
  - positionBefore = position at the lap before the in-lap; positionAfter = position two laps after the out-lap (lap rows).
  - undercuts: cars within 2 places ahead before your stop who stopped within 3 laps after you and were behind you after both stops.
  - verdict (call): `You boxed on lap 9, two laps before the plan, and gained 3 places on the undercut` / `On plan: boxed lap 11 as planned`.

- [ ] **Step 1: Failing tests** with a fixture shaped like Interlagos 73 (plan 11, stop 9, P7 → P4 after), a no-plan sprint, and a retired race. Then run against race.db 73 read-only and check the verdict reads right.
- [ ] **Step 2–4.** **Step 5:** Commit `Review: the race plan against the stops you made and what they gained`.

### Task 2: Radio scorecard

**Files:** Modify `src/data/raceReview.js` (`radioScorecard(db, sid) -> { cards, heard, perLap: [{ lap, heard, rewrites }], busiestLap, churn: [{ topic, rewrites }], quietLaps }`). "Heard" (call) = a row whose topic is new or whose severity rose versus the last row of that topic within 45 s (the voice rule in `public/voice.js`), counting only advisory+critical (Voice: key) and separately all. Test: same file.

- [ ] **Step 1: Failing tests:** an under-attack card rewritten 5 times at the same severity → 1 heard, 4 rewrites; churn lists the topic; perLap length = laps.
- [ ] **Step 2–4.** **Step 5:** Commit `Review: what the radio said, lap by lap, and where it churned`.

### Task 3: Homework, and it comes back in the Briefing

**Files:** Modify `src/data/raceReview.js` (`homework(db, sid) -> string[]` up to 3, from: the sector you lost most vs your best sector over clean laps, median > 0.3 s → `S2: 0.4s a lap off your best, from lap 14 on`; the corner habit with ≥ 2 issues → `Front locking into 1.2 km (3 times)`; a battle lost from plan 4 → `Lost P3 to NORRIS on lap 18 - they were 0.3s a lap quicker in S1`), `src/data/store.js` (`lastHomework(trackId)`: computes homework for the most recent race at the track, no new table) (call), `src/analysis/briefing.js` + `public/widgets-setup.js` Briefing (a "Last time here" list). Test: `test/raceReview.test.js`, briefing tests (`grep -l briefing test`).

- [ ] **Step 1: Failing tests:** Interlagos-shaped fixture gives the S2 item; the Briefing for that track lists it under "Last time here"; a track with no race → no section.
- [ ] **Step 2–4.** **Step 5:** Commit `Homework after each race, back in the Briefing next time at that track`.

### Task 4: Review view in Race analysis

**Files:** Modify `src/index.js` (`/api/debrief/review`, store session resolved like `auditWithStore`), `public/analysis.js` (`VIEWS` add `['review', 'Review']` first for races, before Overview) (call), `public/style.css` (`.rvw`). Test: `test/desktopAnalysis.test.js`.

Layout (call):
```
 Review · Interlagos Race · P14 → P2
 Plan   1 stop Soft 11 → Medium 14      You: boxed lap 9 (no call)   +3 places on the undercut
 Stops  lap 9  Soft → Hard  P7 → P4
 Radio  277 cards, 31 heard (key) · busiest lap 3 (9) · churn: under-attack 104, ers 68
 Work on next time
   · S2: 0.4s a lap off your best, from lap 14 on
   · Lost time on corner exits ...
```
- [ ] **Step 1: Failing tests:** view listed first for a race; plan line and verdict render from a fake `/api/debrief/review`; no-plan race shows `No plan was made for this race`; `app.errors` empty.
- [ ] **Step 2–4** (taste skill first). **Step 5:** docs (`docs/dashboard.md`, `docs/race-store.md` if a view is added), commit `Race analysis: Review`.
