# Undercut and Overcut Calls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The headline call says BOX to make or cover an undercut and PUSH for an overcut, with the target and the expected gain, instead of leaving it to info cards.

**Architecture:** A pure `src/analysis/cutCall.js` decides one of `cover | undercut | overcut | null` from the cars around you, their stop estimates, your tyre deg, the pit loss and pit timing. `src/engine/rules/strategy.js` computes it each tick (settled 5 s on `kind:target`) into `out.cutCall`; `raceCall` in `src/engine/calls.js` turns it into the call. The calls audit grades the new kinds.

**Tech Stack:** existing engine.

**Spec:** [overview](2026-11-29-00-overview.md). Data behind it: notes/audit-2026-11-29.md bug 3 (driver made every stop alone; plan lap 11, driver lap 9).

## Global Constraints
See the overview. Calls stay one at a time: priority in `raceCall` — penalty, weather, damage, cheap stop, cliff, pit window, **cut call**, neutralised, fuel, tyres (call: a cut call is a tactical choice, below anything forced).

## Review Focus
1. Under SC/VSC/red flag: no cut call (cheap stop owns that).
2. The target car is in the pit lane already, or has already made its stop this race (`numPitStops` > 0 and no stop due): no undercut on it.
3. Fewer than 5 laps left, or your own stop already made and no second stop planned: no call.
4. The call flickering when the gap hovers at the threshold: settled 5 s on `kind:target`, and once BOX is called it holds until you pit or the target pits.
5. Sprints / no-stop races (`noStopRule`): never.

---

### Task 1: `cutCall()`

**Files:** Create `src/analysis/cutCall.js`; Test `test/cutCall.test.js`.

**Interfaces:**
- Produces: `cutCall({ lapsLeft, myTyreAge, myDegMsPerLap, pitLossMs, myStopDueInLaps, ahead, behind }) -> { kind: 'cover'|'undercut'|'overcut', target: string, gainS: number, reason: string } | null`
  - `ahead` / `behind`: `{ name, gapMs, stopInLaps, tyresAgeLaps, justPitted: boolean, stopsMade }` or null.
  - `myStopDueInLaps`: pit timing's best `inLaps` (null = staying out / no answer).
- Rules (call; constants exported for tests):
  - Fresh-tyre gain over N laps `G(N) = myDegMsPerLap * myTyreAge * N` (the existing undercut estimate in strategy.js `undercutWindow`).
  - **cover**: behind.gapMs ≤ `COVER_GAP_MS = 2500`, behind.stopInLaps === 0, `myStopDueInLaps != null && myStopDueInLaps <= 3`, G(1) ≥ behind.gapMs → `{ kind: 'cover', reason: 'Cover NORRIS - box this lap, they stop now' }`.
  - **undercut**: ahead.gapMs ≤ `UNDERCUT_GAP_MS = 1500`, ahead.stopInLaps 1..3, myTyreAge ≥ 8, `G(ahead.stopInLaps) > ahead.gapMs`, myStopDueInLaps ≤ 3 → `gainS = (G - gap)/1000`, reason `Undercut LECLERC - box this lap, ~1.2s ahead after their stop`.
  - **overcut**: ahead.justPitted, myStopDueInLaps ≥ 1, lapsLeft ≥ 5, not on the cliff → `{ kind: 'overcut', reason: 'Overcut LECLERC - push, 2 laps then box' }` with laps = myStopDueInLaps.
  - cover beats undercut beats overcut; null otherwise.

- [ ] **Step 1: Failing tests:** one per rule with the Interlagos/Zandvoort shapes (Russell behind 1.8 s due this lap, deg 90, age 10 → cover); undercut refused when G ≤ gap; overcut only when the car ahead just pitted; null with 4 laps left; null when myStopDueInLaps is null.
- [ ] **Step 2–4.** **Step 5:** Commit `Undercut, cover and overcut: one tactical call from the cars around you`.

### Task 2: Wire into the engine and the headline call

**Files:** Modify `src/engine/rules/strategy.js` (new rule `cutCallRule` before `pitWindow` in `RULES` in `src/engine/insightEngine.js`; settled on `${kind}:${target}`; holds a BOX until `inPits` or the target pits), `src/engine/calls.js` (`raceCall` param `cutCall`: `cover|undercut` → `{ action: 'BOX', kind, reason }`, `overcut` → `{ action: 'PUSH', kind: 'overcut', reason }`; the old `undercutOn` PUSH stays only when there is no pit timing), `src/engine/insightEngine.js` (pass `out.cutCall`; `freshMemory`), `src/engine/rules/cards.js` (typedefs). Remove the now-duplicate `undercut-N` advisory card text only if the call says the same thing (keep the card when no call) (call).
**Test:** `test/races29Nov.test.js` additions (insight-engine level, `analysis.field` rows with `stopInLaps`, `analysis.pitTiming` best inLaps 2, `analysis.tyreModel.mine.degMsPerLap`).

- [ ] **Step 1: Failing tests:** cover scenario → `ie.getStrategy().call` is `BOX`/`cover` after 5 s settle; reason names the car; under VSC → not cover; the BOX holds when the gap wobbles to 2.6 s for a second; overcut → `PUSH`/`overcut`.
- [ ] **Step 2–4.** Voice: BOX changes are already spoken (`public/voice.js` lastSpokenCall) — assert in a dashboard test that a `cover` BOX is said once ("Box, box. Cover NORRIS...").
- [ ] **Step 5:** Commit `The call boxes to cover or make an undercut, and pushes for an overcut`.

### Task 3: Grade the new calls

**Files:** Modify `src/analysis/callsAudit.js` (replace the `shortcut:` at line ~152: grade `cover`/`undercut` right when, two laps after both cars stopped, you are ahead of the target; wrong when behind; unclear when either didn't stop; `overcut` likewise after both stops), `public/debrief.js` / `public/analysis.js` rule labels if they list kinds. Test: `test/callsAudit.test.js` (find the file).

- [ ] **Step 1: Failing tests** for right / wrong / unclear on each kind. **Step 2–4.** **Step 5:** docs (`docs/how-it-works.md` call list), commit `Calls audit grades the undercut, cover and overcut calls`.
