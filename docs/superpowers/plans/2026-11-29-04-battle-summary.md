# Battle Summary Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Live: one calm line when two cars are fighting just behind or just ahead of you. After the race: every battle you were in — who, laps, how close, passes each way, how it ended.

**Architecture:** Live: a rule `battleNearby` in `src/engine/rules/battle.js` reading positions and gaps (card id `battle-near`), which also pins the defend card's name to the closer car while they swap. After: a pure reader `src/data/battles.js` (`battles(db, sessionId)`) over per-lap gaps and OVTK events, served at `/api/debrief/battles?session=`, drawn as a "Battles" view in Race analysis (`public/analysis.js`).

**Spec:** [overview](2026-11-29-00-overview.md). Data: Interlagos lap 3 (NORRIS/HULKENBERG swapping behind, 4 defend rewrites in 6 s).

## Global Constraints
See the overview.

## Review Focus
1. Lapped cars and cars on a different lap: never a "battle" (same lap only: gap from `gap_to_leader_ms` difference only when both on the lead lap or same lap count).
2. A pass during a pit stop (one car in the pit lane) is not a pass in the battle.
3. Safety-car laps: not counted as battle laps (bunched field).
4. Null gaps (pit laps; plan bug 7 fix fills new sessions, old rows stay null): skip that lap, don't end the battle.
5. Lap 1: not counted (the whole field is close).

---

### Task 1: Live "fighting behind / ahead" card

**Files:** Modify `src/engine/rules/battle.js` (new `battleNearby`, export; add to `RULES` after `underAttack`), `src/engine/insightEngine.js`. Test: `test/races29Nov.test.js`.

**Interfaces:**
- Card `battle-near`, severity INFO, expires 8 s, settled 5 s on the pair:
  - behind: car P+1 gap to you ≤ 1500 ms and P+2 gap to P+1 ≤ 600 ms → `NORRIS and HULKENBERG fighting behind you - they're costing each other time`.
  - ahead: P−1 gap to P−2 ≤ 600 ms and your gap to P−1 ≤ 2000 ms → `LECLERC and SAINZ fighting ahead - you're 1.4s back, closing`. ("closing" only when the existing closing-ahead rule says so; else "1.4s back") (call).
- While `battle-near` (behind) is up, `underAttack` names the car that was P+1 when the card went up, until the pair splits (gap between them > 1000 ms) (call) — stops the name flipping.

- [ ] **Step 1: Failing tests:** cars 3 and 4 behind at 0.8 s and 0.3 s apart → after 5 s the card reads `P4 and P5 fighting behind you`; swapping them twice in 4 s leaves the defend card's name unchanged; pair 1.2 s apart → no card; under SC → no card.
- [ ] **Step 2–4.** **Step 5:** Commit `Two cars fighting behind or ahead: one line, and the defend call stops swapping names`.

### Task 2: Battles after the race

**Files:** Create `src/data/battles.js`; Modify `src/index.js` (`/api/debrief/battles`: resolve the debrief id to the store session exactly as `auditWithStore` does with `findStoreSession`); Test `test/battles.test.js`.

**Interfaces:**
- Produces: `battles(db, sessionId) -> { battles: [{ driver, carIdx, side: 'ahead'|'behind'|'both', fromLap, toLap, laps, closestMs, passesMade, passesLost, endedAhead: boolean, ended: 'passed'|'pulled away'|'dropped back'|'pit stop'|'flag' }] }`
  - gap between you and car X at lap N = `X.gap_to_leader_ms − you.gap_to_leader_ms` (leader = 0) when both rows exist and same `lap_num`.
  - a battle: ≥ 2 consecutive racing laps (not lap 1, not neutralised) with |gap| ≤ 1000 ms; a null-gap lap doesn't break it.
  - passes: OVTK events between you and X within the battle laps, excluding laps where either has `pit=1`.
  - sorted by laps desc.

- [ ] **Step 1: Failing tests** from a fixture session: a 4-lap battle with 1 pass each way ending with you ahead (`ended: 'flag'` on the last lap); a pass on a pit lap not counted; a null-gap lap inside the battle keeps it one battle.
- [ ] **Step 2–4.** Then run against race.db session 73 (Interlagos) read-only and check the Norris/Hulkenberg/Alonso battles of laps 3–6 come out. **Step 5:** Commit `Battles after the race: who you fought, for how long, and how it ended`.

### Task 3: Battles view in Race analysis

**Files:** Modify `public/analysis.js` (`VIEWS` add `['battles', 'Battles']` for races; fetch `/api/debrief/battles?session=`), `public/style.css` (`.btl`). Test: `test/desktopAnalysis.test.js`.

Rows (call): `NORRIS · laps 3-8 · closest 0.2s · passes 1 / 1 · ended: you pulled away`, a strip of laps with the gap as a small bar per lap.

- [ ] **Step 1: Failing tests:** view listed for a race only; renders one row per battle with that text; empty state `No battles - nobody within a second for two laps`.
- [ ] **Step 2–4** (taste skill first). **Step 5:** docs, commit `Race analysis: Battles`.
