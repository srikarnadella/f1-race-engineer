# Strategy Sandbox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Strategy" tab in the garage before a race where you try stop laps and compounds and see each plan priced lap by lap with your own pace, against the engineer's best plan, then pick one that the engineer follows.

**Architecture:** `src/analysis/racePlan.js` gains `pricePlan()` (the same cost model the best-plan search uses, applied to a plan you choose, plus lap-by-lap times from a base lap). `raceAnalysis` exposes the plan's inputs; `/api/plan` prices a plan from the URL; `POST /api/plan/choose` saves your pick for the session. A garage screen `strategy` hosts widget `sandbox` in `public/widgets-strategy.js`.

**Tech Stack:** existing race plan model, vanilla JS, inline SVG.

**Spec:** [overview](2026-11-29-00-overview.md).

## Global Constraints
See the overview. Plus: the sandbox prices only what the model knows (sets' pace offsets, wear rate per compound, pit loss); it does not model traffic or the safety car — say so under the chart (call).

## Review Focus
1. A stint longer than its set's rated life: priced, but flagged "past the set's life (N laps)" rather than refused.
2. One compound only (dry race): flagged "a dry race needs two compounds", total shown.
3. Stints that don't add up to the race distance: the last stint takes the remainder; ≤ 0 laps is refused with a message.
4. No base lap known (new track, no practice): times shown as deltas to the best plan, no absolute lap times.
5. Not a race session, or the race already started: the tab is hidden (gate like Briefing, race sessions only, `currentLapNum <= 1`).

---

### Task 1: `pricePlan` in the race plan model

**Files:** Modify `src/analysis/racePlan.js`; Test `test/racePlan.test.js` (create if the race plan tests live elsewhere: `grep -l racePlan test`).

**Interfaces:**
- Produces: `pricePlan({ totalLaps, pitLossMs, sets, deg, baseLapMs }, stints: [{ compound, laps }]) -> { ok: true, stops, boxLaps: number[], totalMs, laps: [{ lap, compound, age, ms }], warnings: string[] } | { ok: false, error }`.
  - Set per stint: the freshest available set of that compound not already used (same pool rule as `candidates()`; extract `poolOf(sets)` and reuse it in both).
  - Lap ms = `baseLapMs + set.offsetMs + degOf(deg, compound) * age`, age starting at the set's `startAge`; with `baseLapMs == null` use 0 (deltas only).
  - `totalMs` = sum of laps (without base: same as the search's `priced`) + `stops * pitLossMs` — must equal `racePlan().best.totalMs` for the best plan's own stints (test pins this).
  - `boxLaps` as in `racePlan` view.

- [ ] **Step 1: Failing tests:** for the fixture sets used by existing racePlan tests, `pricePlan(inputs, best.stints)` totalMs === `racePlan(inputs).best.totalMs`; a 30-lap soft stint on a 20-lap set → `warnings` includes `Soft stint past the set's life (20 laps)`; all-medium → warnings includes `A dry race needs two compounds`; stints summing to 22 of 25 → last stint extended to fill (assert laps.length === 25); a 0-lap stint → `{ ok: false }`; lap 1 of stint 2 has `age` = that set's startAge.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** pass (all existing racePlan tests too).
- [ ] **Step 5:** Commit `Race plan: price any plan you choose, lap by lap`.

### Task 2: Plan inputs and your base lap in the analysis; `/api/plan`

**Files:**
- Modify: `src/engine/raceAnalysis.js:829-850` (add `inputs: { totalLaps, pitLossMs, sets, deg, baseLapMs }` to `racePlanNow`), `src/data/store.js` (prepared `typicalRaceLap`: median clean player race lap at a track, dry, from the last 3 races there), `src/pipeline.js` (pass `store.typicalRaceLapMs(trackId)` into the analysis like the briefing's track history — find how `bests`/briefing are injected and do the same), `src/index.js` (`api()`: `/api/plan?stints=16:11,18:14`).
- Test: `test/raceAnalysis.test.js`, `test/store.test.js`, `test/server.test.js` (or wherever `/api/` routes are tested: `grep -l "/api/trends" test`).

**Interfaces:**
- `store.typicalRaceLapMs(trackId) -> number | null`.
- `analysis.racePlan.inputs.baseLapMs`: typical race lap minus the fitted set's `lapDeltaTimeMs` (so base + offset ≈ your lap) (call); null when unknown.
- `/api/plan` → `pricePlan(inputs, parsed)` plus `best: racePlan best` and `vsBestMs`; `{ error: 'No race plan yet - it is made in the garage before a race' }` without inputs; stints parsed as `compound:laps` pairs, compounds limited to 16/17/18, laps integers 1..totalLaps (trust boundary: reject anything else with an error).

- [ ] **Step 1: Failing tests:** store returns the median of the player's clean dry race laps at the track; analysis before a race exposes `racePlan.inputs.totalLaps`; `/api/plan?stints=16:11,18:14` returns `ok: true` and `vsBestMs >= 0`; `stints=99:5` and `stints=16:abc` return `{ error }`.
- [ ] **Step 2–4.** **Step 5:** Commit `Strategy sandbox: plan inputs and your typical race lap, priced at /api/plan`.

### Task 3: The garage Strategy tab

**Files:** Modify `public/widgets-strategy.js` (widget `sandbox`), `public/app.js` (`GARAGE_PRESETS` add `{ id: 'strategy', group: 'garage', label: 'Strategy', layout: 'single', widgets: ['sandbox'] }`; gate: shown when `gate.brief` and the session is a race with `racePlan` in the analysis), `public/style.css` (`.sbx` rules). Test: `test/sandbox.test.js` (dashboard helper; fake fetch for `/api/plan`).

What it shows (call):
```
 Strategy                         25 laps · pit loss 22.4s · your lap ~1:11.5
 Engineer's plan  1 stop  Soft 11 → Medium 14   box end of lap 11      1:02:11
 Yours            [Soft ▾][ 9 ]  [Hard ▾][16 ]  [+ stop]               +3.2s
 ▁▂▃▄▅▆ lap-time chart, both plans, box laps marked ▏
 Past the set's life · needs two compounds (warnings)
 [Use my plan]    The model knows tyre pace, wear and pit loss - not traffic or safety cars.
```
- Edits debounce 250 ms then fetch `/api/plan`; chart is inline SVG, two lines, colors from the existing palette.

- [ ] **Step 1: Failing tests:** in a garage snapshot of a race (build from `raceSnapshots()` with `setup.inGarage` true and `racePlan` set) the Strategy tab is listed; not listed in qualifying; editing the laps input requests `/api/plan?stints=16:9,18:16`; the delta cell shows `+3.2s`; warnings render; `app.errors` empty.
- [ ] **Step 2–4.** Load the taste skill before Step 3. Golden: garage screens aren't in it (check).
- [ ] **Step 5:** Commit `Strategy tab in the garage: try your own plan, priced with your pace`.

### Task 4: "Use my plan" — the engineer follows it

**Files:** Modify `src/index.js` (`post`: `/api/plan/choose` body `{ stints }`, validated as in Task 2; stored in the pipeline for the session uid; cleared on a new session), `src/engine/raceAnalysis.js` (`racePlan.chosen` = priced chosen plan), `src/engine/rules/strategy.js` `racePlan` rule (message `Your plan, 1 stop: Soft 9 laps, Hard 16 - box end of lap 9` when chosen), `src/data/sessionRecorder.js` (nothing: the radio row keeps it — plan 6 reads it). Test: `test/races29Nov.test.js` style rule test + a server test.

- [ ] **Step 1: Failing tests:** after choosing, the race-plan card starts `Your plan, 1 stop: Soft 9 laps`; a new session uid forgets it; a POST without the pairing key from a phone is refused (existing `servePost` rules — assert 401/403 as they do).
- [ ] **Step 2–4.** **Step 5:** docs (`docs/dashboard.md` garage screens). Commit `Use my plan: the engineer's race plan card follows the plan you picked`.
