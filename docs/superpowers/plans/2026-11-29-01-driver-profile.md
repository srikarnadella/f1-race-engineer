# Driver Profile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Driver profile" place in the Windows app that says, from every saved session, how you drive compared with the field: pace, consistency, tyre wear, starts, racecraft, habits, wet vs dry, and your three strengths and three things to work on.

**Architecture:** One pure reader `src/data/driverProfile.js` (`driverProfile(db)`) over race.db, served at `/api/profile`, drawn by a new place widget `public/profile.js`. Ask the race gets a `driver_profile` tool over the same reader. Every figure carries how many races it rests on; anything under 2 races says "not enough races yet".

**Tech Stack:** Node `node:sqlite` (already used by the store), vanilla JS widgets.

**Spec:** [overview](2026-11-29-00-overview.md) (user opted out of a design doc).

## Global Constraints
See the overview. Plus: compare you with the field **in the same sessions only** (same car physics, same weather) (call).

## Review Focus
1. A store with only qualifying sessions, or one race: each section says what's missing, nothing divides by zero.
2. Sessions where you retired on lap 1 (Madrid 69, Montreal 52): no pace figures from them, but they count as races started.
3. Safety-car, pit, lap-1 and invalid laps must never enter pace, consistency or wear (use `pit=0 AND neutralised=0 AND lap_num>1 AND valid IS NOT 0`).
4. Wet laps (compound 7/8) kept out of dry pace and shown separately.
5. A track name that is NULL (old rows): grouped as "Unknown track", not dropped silently.

---

### Task 1: Pace, consistency and tyre wear vs the field

**Files:**
- Create: `src/data/driverProfile.js`
- Test: `test/driverProfile.test.js`

**Interfaces:**
- Produces: `driverProfile(db) -> { races: number, sessions: number, pace, consistency, tyres, starts, racecraft, habits, wet, strengths: string[], workOn: string[] }` where
  - `pace = { races, vsFieldPct, byTrack: [{ track, races, vsFieldPct, bestLapMs }], trend: [{ date, track, vsFieldPct }] }` — `vsFieldPct` = (your median clean dry race lap / median of the field's median clean dry race laps in that session − 1) × 100; negative = faster. Median across races for the headline.
  - `consistency = { races, yourSpreadPct, fieldSpreadPct }` — spread = stdev / median of clean laps, per car per session, then median.
  - `tyres = { byCompound: [{ compound, races, yourWearPerLap, fieldWearPerLap }] }` — wear per lap = step in `wear_max_pct` between consecutive laps on the same set (same rule as `src/data/trends.js` wear), per car; field = median over AI cars.

- [ ] **Step 1: Write the failing tests** in `test/driverProfile.test.js`, building an in-memory db with `require('../src/data/store').openStore({ file: ':memory:' })` (check the actual opener name in store.js) and `writeSession` of two race sessions: player 0.5% slower than the field median in race A and 0.5% faster in race B; one pit lap, one neutralised lap and lap 1 at 200 s each (must be ignored).
  - `assert.strictEqual(p.races, 2)`; `assert.ok(Math.abs(p.pace.vsFieldPct) < 0.05)` (median of +0.5 and −0.5); `byTrack` has both tracks.
  - consistency: player laps alternating ±300 ms vs AI ±100 ms → `yourSpreadPct > fieldSpreadPct`.
  - tyres: player wear steps 3%/lap on mediums, AI 2%/lap → `{ compound: 17, yourWearPerLap: 3, fieldWearPerLap: 2 }`.
  - One race only → `p.pace.races === 1` and `p.pace.vsFieldPct === null`? No: one race is enough to report a figure; `strengths`/`workOn` need ≥ 2 (call). Assert `p.strengths.length === 0` with one race.
- [ ] **Step 2:** `node --test test/driverProfile.test.js` → FAIL (module not found).
- [ ] **Step 3:** Implement with SQL per session: player car row, all cars' clean laps; medians from `src/lib/stats` (`median`). Dry = compound in (16,17,18).
- [ ] **Step 4:** Tests pass.
- [ ] **Step 5:** Commit `Driver profile: pace, consistency and tyre wear against the field`.

### Task 2: Starts, racecraft, habits, wet, strengths and work-on lines

**Files:** Modify `src/data/driverProfile.js`; Test `test/driverProfile.test.js`

**Interfaces:**
- `starts = { races, avgGained, best, worst }` — reuse `trends(db).starts`/`summary` logic: call `trends(db)` from `src/data/trends.js` and copy its `starts.summary` (don't duplicate the SQL).
- `racecraft = { races, passesMade, passesLost, perRace }` — `event` rows `code='OVTK'`: made = `car_idx` is player (overtaker), lost = `other_car_idx` is player. Check column names in store.js `event` table and `v_event`.
- `habits = { laps, per10Laps: { front_lock, rear_lock, wheelspin, understeer }, worstCorners: [{ track, distanceM, kind, count }] }` from `corner_issue`, laps = your clean race + quali laps in those sessions (top 3 corners).
- `wet = { laps, vsFieldPct }` — same as pace on compounds 7/8; null with < 5 wet laps.
- `strengths`/`workOn`: up to 3 each, plain sentences, from fixed rules (call):
  - pace vsFieldPct ≤ −0.3 → strength "Race pace: 0.4% quicker than the field"; ≥ +0.3 → work-on.
  - spread ratio your/field ≤ 0.8 strength "Consistent: laps vary less than the AI's"; ≥ 1.3 work-on.
  - wear ratio ≤ 0.85 strength "Easy on the tyres (softs: 2.1% a lap vs 2.6%)"; ≥ 1.15 work-on.
  - starts avgGained ≥ 1 strength; ≤ −1 work-on.
  - habits: the kind with the highest per10Laps ≥ 1.0 → work-on "Front locking: 1.4 every 10 laps, most at Barcelona 1.2 km".
  - Order by size of the effect; needs ≥ 2 races.

- [ ] **Step 1: Failing tests:** OVTK events (2 made, 1 lost) → `racecraft.passesMade === 2`; 3 `front_lock` in 20 clean laps → `per10Laps.front_lock === 1.5` and a work-on line matching `/^Front locking: 1\.5 every 10 laps/`; wet laps 4 → `wet.vsFieldPct === null`; strengths ordered by effect.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** pass.
- [ ] **Step 5:** Run the reader against the user's race.db read-only (scratch script) and sanity-check every number against queries; note any surprise in the commit message. Commit `Driver profile: starts, racecraft, habits, wet laps, strengths and things to work on`.

### Task 3: `/api/profile` and the Driver profile place

**Files:**
- Modify: `src/index.js` (`api()`: `if (pathname === '/api/profile') return store ? driverProfile(store.db) : { error: 'The driver profile comes from the race store, which a replay doesn\'t use.' };`)
- Create: `public/profile.js` (widget `widgets.profile`, IIFE like `public/setups.js`)
- Modify: `public/index.html` (script tag after `setups.js`), `test/helpers/dashboard.js` (`SCRIPTS`), `public/desktop.js` (`screens`: `{ id: 'profile', group: 'place', label: 'Driver profile', layout: 'single', widgets: ['profile'] }`; Home destination `dest('Driver profile', () => go('profile'))`), `public/style.css` (reuse `.tbl`, `.pace__note`, `.lvl__gained/.lvl__lost`; new rules only under `.prf`)
- Test: `test/desktopProfile.test.js` (pattern: `test/desktopSetups.test.js`, fake `fetch` serving `/api/profile`)

Layout (call), top to bottom: headline row of tiles (Race pace vs field, Consistency, Tyre wear, Starts, Passes); "Strengths" and "Work on" lists side by side; Pace by track table; Habits (per 10 laps + worst corners); Wet. Each tile's small print: "over N races".

- [ ] **Step 1: Failing tests:** opening the place fetches `/api/profile` once; tile text `Race pace` shows `0.4% quicker than the field` for `vsFieldPct: -0.4`; with `{ races: 1 }` the strengths area says `Two races needed for strengths and things to work on`; `{ error }` shows the error text; Home lists "Driver profile"; `app.errors` empty.
- [ ] **Step 2:** FAIL. **Step 3:** implement (load the taste skill first). **Step 4:** pass; golden unchanged (place screens aren't in it — check).
- [ ] **Step 5:** Commit `Driver profile place: how you drive against the field, from every race`.

### Task 4: Ask the race reads the profile

**Files:** Modify `src/llm/tools.js` (tool `driver_profile`, no params, description "How the driver compares with the field across every saved race: pace, consistency, tyre wear, starts, passes, habits, strengths and things to work on."); Test `test/llmTools.test.js` (or the existing tools test file — find with `grep -l "tools.run" test`).

- [ ] **Step 1: Failing test:** `run('driver_profile', {})` returns an object with `pace.vsFieldPct` and `strengths` from a fixture db.
- [ ] **Step 2–4:** implement by calling `driverProfile(db)`; pass.
- [ ] **Step 5:** `docs/ask-the-race.md` tool list + `docs/dashboard.md` place list updated. Commit `Ask the race: the driver profile as a tool`.
