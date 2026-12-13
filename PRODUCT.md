# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

F1 26 players (PC or console) who race offline or online and want a real race engineer: someone in the middle of a race weekend who wants a call (box, attack, defend, rain) without reading numbers, and after the flag wants to know where the time went. Secondary: recruiters arriving from LinkedIn who judge the engineering, but the site is written for the player.

## Product Purpose

Undercut is a race engineer for F1 26. It reads every car's UDP telemetry while you drive and calls the race out loud, one thing at a time (PUSH / HOLD / BOX plus short radio lines). After the race, "Ask the race" answers plain questions from the recording with a small model on your own PC, every number checked against the data. Success for the site: players download the Windows app or try one of the browser demos.

## Positioning

It uses data for every car the game sends, not just yours, and everything runs on your own PC: free, open source (MIT), no account. Accuracy is measured against 11 recorded race sessions and published next to the obvious guess (docs/accuracy.md).

## Operating Context

Played on a PC or console with a phone or tablet on the same Wi-Fi showing the dashboard; the Windows app runs on the PC. Players glance at the screen mid-race, so the product speaks in one call at a time.

## Capabilities and Constraints

- Windows app (Windows 10/11, 64-bit), installer at releases/latest/download/Undercut-Setup.exe, not code-signed (SmartScreen warning).
- Two browser demos of a real recorded Barcelona race (site/race-data, built into site/demo-data): the dashboard replaying it (demo/?recorded), and the Windows app's own screens on it (demo/?app; recording, replays and Ask the race need the app). Only the demo's two tracks are published, the player is "You", and no IP address appears anywhere.
- Dashboard screens: Drive, Battle, Strategy, Weather, Custom, Debrief, Setup, Briefing, Tyres, Race plan, Setups (number keys 1-9 reach the first nine); app: Home, Race analysis, Driver profile, Setups, Ask the race, Storage, Connect and record.
- Site has four pages in one file: Overview, How it works, Engineering, Next steps. Content stays; look and layout are open.

## Brand Commitments

- Name: Undercut. Tagline: "A race engineer for F1 26". Repo and URL stay f1-race-engineer.
- American English, except "tyre". Radio lines quoted verbatim from recordings.
- Fan project, not affiliated with Formula 1, the FIA or Electronic Arts; must say so.
- User verdict 12 Dec 2026: the previous site (beige ground, flat yellow fields, green button, rainbow footer) is rejected. It must read as a tech product and a racing product.

## Evidence on Hand

- Accuracy figures: docs/accuracy.md (2,194 laps, 79 stops, 11 sessions).
- Real screenshots: docs/screenshots/*.png, site/img/app-home.jpg, site/img/ideal-lap.png.
- Credited Wikimedia photos in site/img (Spa, Suzuka, pit wall), optional.
- No testimonials, user counts, press or download numbers exist. Do not invent them.

## Product Principles

- One call at a time: say the thing that matters now.
- Every number traceable to the data.
- Everything on your own PC.
- Honest about what is measured and what is not.
