# Undercut

**A race engineer for F1 26.** It reads every car's telemetry while you drive and calls your race out
loud, one thing at a time: when to box, who to attack, when the rain is coming. After the flag, ask the
race in plain words ("Where did I lose time on lap 12?") and a model on your own PC answers from the
recording, every number checked. A Windows app, plus any phone or tablet on your Wi-Fi.

I built it because the in-game engineer doesn't tell you much, and everything it would need is
already in the data the game sends out. It's a student project: free, open source, and everything
runs on your own PC.

**Try it in your browser, no install needed**, on a race I recorded at Barcelona (chasing Leclerc, then passing
Hamilton for P7 and holding him off): the [dashboard demo](https://srikarnadella.github.io/f1-race-engineer/#try-dashboard)
replays it live, and the [app demo](https://srikarnadella.github.io/f1-race-engineer/#try-app) opens the Windows app's
Home, Race analysis, Driver profile and Setups on it. Recording, replays and Ask the race need the Windows app.

![The Drive screen: the call, the cars either side, the radio and four projections](docs/screenshots/drive.png)

| Battle | Strategy | Weather | Debrief |
|---|---|---|---|
| ![Battle](docs/screenshots/battle.png) | ![Strategy](docs/screenshots/strategy.png) | ![Weather](docs/screenshots/weather.png) | ![Debrief](docs/screenshots/debrief.png) |

## How it fits together

```mermaid
flowchart LR
    GAME["F1 26<br/>(PC or console)"] -->|"telemetry over Wi-Fi<br/>(UDP, ~330 packets a second)"| BRIDGE["Undercut on your PC<br/>works out the calls"]
    BRIDGE -->|"one update, 10 times a second"| SCREEN["Any browser<br/>phone, tablet, laptop"]
    BRIDGE --> STORE["Saved races<br/>for the debrief"]
```

The game already sends data for **every car**, not just yours. Undercut keeps track of all of it,
works out things like pit loss, tyre wear and who is about to stop, and turns that into one call:
**PUSH, HOLD or BOX**, plus short radio messages ("Defend from Albon, watch turn 1").

## Try it

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
git clone https://github.com/srikarnadella/f1-race-engineer.git
cd f1-race-engineer
npm install
npm run demo        # a made-up five-lap race, no game needed
```

Then open **http://localhost:8080**. Number keys **1–9** switch screens.

**With the game:** run `npm start` instead, then in F1 26 go to *Settings → Telemetry Settings* and
turn **UDP Telemetry On** (port **20777**, format **2025** or later). Scan the QR code it prints with
your phone or tablet. Full steps, options and voice setup: [docs/setup.md](docs/setup.md).

**As a Windows app:** [download the installer](https://github.com/srikarnadella/f1-race-engineer/releases/latest)
(Windows 10 or 11, 64-bit; or build it with `npm run app:build`). It puts Undercut on any Windows PC with no Node and no terminal. It opens on a full-window **Home** with a way
into each part: the live dashboard (in the garage, your setup against your setups library, your tyre sets and a **Race plan**
tab that prices your own strategy; in qualifying, the knockout line, your ideal lap and a **Map** of where the time went; in the race,
**undercut, cover and overcut** calls, graded afterwards); **Race analysis** (every saved session in depth: a **Review** of your plan against your stops,
the radio and three things to work on that return in the next Briefing at that track; **Battles**; pace, lap vs lap
telemetry, head to head with any car, the strategy calls graded, and every race together: pace per track, tyre wear, the calls); the **Driver profile**
(your pace, consistency, tyre wear, starts and passes against the cars in the same races); **Ask the race**, a chat about your
races answered by a small model on your own PC through [Ollama](https://ollama.com/download), with charts,
the evidence behind each answer, a summary of the race, your stops priced against the field's, tyre pace stint by stint, the laps that cost time and why, race pace across the field, the engineer's calls graded, and coaching (corners, lift and coast, brake bias and diff, battery),
never while you race; **Storage** for saved sessions and recordings (replay, analyze, delete, disk use);
and **Connect** (game setup, a QR code for phones and tablets, and a Record button). Voice questions work in the app window through Windows' own offline speech
recognition, and on phones that open the dashboard from Connect's QR code (sharing is served over https). Everything stays on the PC, in
`%APPDATA%\Undercut\data`. `npm run app` runs it from the code. The installer isn't code-signed yet, so
Windows SmartScreen asks first: *More info → Run anyway*. More in [docs/setup.md](docs/setup.md#the-windows-app).

| Home | Race analysis | Ask the race |
|---|---|---|
| ![Home](site/img/app-home.jpg) | ![Race analysis: lap 22 against lap 14 at Barcelona](docs/screenshots/app-analysis.png) | ![Ask the race: where lap 22 lost time, with the speed chart](docs/screenshots/app-ask.png) |

## Does it actually work?

I recorded 11 race sessions in F1 26 and replayed them through the engine, scoring each prediction against
what really happened, next to the obvious guess:

| Prediction | Undercut | Obvious guess |
|---|---|---|
| Tyre wear per lap (2,194 laps) | **396 ms off** | 505 ms ("no wear") |
| Where you rejoin after a stop (79 stops) | **2.80 places off** | 6.37 ("keep your place") |
| A rival's battery at the line | **10.7 points off** | 14.7 ("stays where it is") |
| Will the car behind pass in 10 s? (LightGBM, 11 race sessions) | **0.866 AUC** | 0.837 (gap only), better on all 11 races |

Five of the six models I score beat the obvious guess and one doesn't yet, and the app says so
instead of pretending. Every number is in [docs/accuracy.md](docs/accuracy.md); the LightGBM comparison is in
[docs/ml-overtake-lightgbm.md](docs/ml-overtake-lightgbm.md).

## Read more

| | |
|---|---|
| [Setup](docs/setup.md) | Using it with the game, options, voice on a tablet, recording a race |
| [The dashboard](docs/dashboard.md) | Every screen, voice questions, and everything it works out for you |
| [Models and accuracy](docs/models.md) | The machine learning, how it's scored, the calls audit, lap compare |
| [How it's built](docs/development.md) | The architecture, the tests, and every command |
| [Status and what's next](docs/status.md) | What's verified, what's still open, and what I'm building next |
| [One call, end to end](docs/how-it-works.md) | A single call followed through the code |
| [Saved race data](docs/race-store.md) | The SQL tables every session is kept in |
| [Ask the race](docs/ask-the-race.md) | The local model: how an answer is made and checked, and how well it answers |
| [Roadmap](docs/roadmap.md) | The work plan, and what the tests found |

## Built with

Node.js (no framework, no build step), Electron for the Windows app, WebSockets, SQLite, and plain HTML/CSS/JavaScript for the
dashboard. The models are written from scratch in JavaScript, except the overtake model: LightGBM, trained in
Python and run in the app from its exported trees. 1,048 tests, ESLint and a TypeScript check run on every push.

Fan project. Not affiliated with Formula 1, the FIA or Electronic Arts. MIT license.
