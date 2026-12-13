---
name: Undercut
description: A race engineer for F1 26
colors:
  asphalt: "#0f1113"
  asphalt-raised: "#181b1e"
  asphalt-high: "#22262a"
  track-white: "#eef0f1"
  pit-lane-grey: "#a3a9b0"
  kerb-red: "#d42318"
  kerb-red-bright: "#ff4b40"
  pure-white: "#ffffff"
  app-black: "#0a0a0a"
  app-panel: "#1a1a1a"
  app-label: "#c8c8c8"
  status-go: "#3ef08a"
  status-watch: "#ffd23f"
  status-act: "#f2554a"
  status-info: "#62c3ff"
typography:
  display:
    fontFamily: "Saira Condensed, Arial Narrow, sans-serif"
    fontSize: "clamp(3.25rem, 1.4rem + 5.8vw, 6rem)"
    fontWeight: 800
    lineHeight: 0.88
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Saira Condensed, Arial Narrow, sans-serif"
    fontSize: "clamp(2.5rem, 1.6rem + 3.6vw, 5rem)"
    fontWeight: 800
    lineHeight: 0.92
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Saira, system-ui, sans-serif"
    fontSize: "clamp(1.25rem, 1.1rem + 0.6vw, 1.5rem)"
    fontWeight: 600
    lineHeight: 1.2
  lead:
    fontFamily: "Saira, system-ui, sans-serif"
    fontSize: "clamp(1.25rem, 1.1rem + 0.6vw, 1.5rem)"
    fontWeight: 400
    lineHeight: 1.4
  body:
    fontFamily: "Saira, system-ui, sans-serif"
    fontSize: "clamp(1.0625rem, 1rem + 0.25vw, 1.1875rem)"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "Saira, system-ui, sans-serif"
    fontSize: "clamp(0.875rem, 0.85rem + 0.1vw, 0.9375rem)"
    fontWeight: 500
    lineHeight: 1.4
  app-call:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "3.2rem"
    fontWeight: 800
    lineHeight: 0.9
    letterSpacing: "-0.02em"
  code:
    fontFamily: "ui-monospace, Cascadia Mono, Consolas, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  none: "0px"
  rail: "30px"
  dot: "50%"
spacing:
  gap-tone: "4px"
  gutter: "16px"
  margin: "clamp(16px, 2.6vw, 40px)"
  rail-width: "84px"
  section: "200px"
  section-mobile: "140px"
components:
  button-primary:
    backgroundColor: "{colors.kerb-red}"
    textColor: "{colors.pure-white}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0 28px"
    height: "56px"
  button-primary-hover:
    backgroundColor: "{colors.track-white}"
    textColor: "{colors.asphalt}"
  button-alt:
    backgroundColor: "{colors.track-white}"
    textColor: "{colors.asphalt}"
    rounded: "{rounded.none}"
    padding: "0 28px"
    height: "56px"
  button-alt-hover:
    backgroundColor: "{colors.kerb-red}"
    textColor: "{colors.pure-white}"
  button-dark:
    backgroundColor: "{colors.asphalt}"
    textColor: "{colors.track-white}"
    rounded: "{rounded.none}"
    padding: "0 28px"
    height: "56px"
  rail:
    backgroundColor: "rgba(24, 26, 29, 0.22)"
    textColor: "{colors.track-white}"
    rounded: "{rounded.rail}"
    width: "60px"
  rail-open:
    width: "256px"
  rail-tab:
    backgroundColor: "transparent"
    textColor: "{colors.pit-lane-grey}"
    typography: "{typography.body}"
    height: "44px"
  rail-tab-selected:
    textColor: "{colors.track-white}"
  segment-tab:
    backgroundColor: "{colors.asphalt-raised}"
    textColor: "{colors.pit-lane-grey}"
    padding: "0 22px"
    height: "48px"
  segment-tab-selected:
    backgroundColor: "{colors.track-white}"
    textColor: "{colors.asphalt}"
  panel:
    backgroundColor: "{colors.asphalt-raised}"
    textColor: "{colors.track-white}"
    rounded: "{rounded.none}"
    padding: "32px"
  drive-card:
    backgroundColor: "{colors.app-black}"
    textColor: "{colors.status-go}"
    typography: "{typography.app-call}"
    rounded: "{rounded.none}"
    width: "min(300px, 40%)"
---

# Design System: Undercut

## Overview

**Creative North Star: "The Track Guide"**

The site reads like a circuit guide for one real race. Its center is the Barcelona circuit, drawn from Undercut's own telemetry recording, with two cars replaying laps 21 and 22 on it and the app's Drive card calling the battle beside the main straight. Everything else sits on the same asphalt: a dark grey ground, surfaces that rise one tone step at a time, the track and the type in near-white, and kerb red kept for the one thing to do.

Two voices share the page and never mix. The site speaks in Saira: condensed, heavy, uppercase for display, plain Saira for reading. The app speaks in its own Archivo and its own black panels and status colors, and only inside fragments of the real interface (marked `data-ui`), so a visitor can always tell the product from the page about it. The look refuses the category's two defaults: the neon-striped esports page and the white SaaS page of screenshots in rounded cards. The earlier beige ground, flat yellow fields, green button and rainbow footer were rejected and nothing of them carries over.

Motion is the track being drawn once (1.6 s), the cars and card fading in after it, and the replay at four times speed. Content rises 24px into place on reveal. All of it stops under reduced motion.

**Key Characteristics:**
- Asphalt-grey ground with tone-step surfaces; no shadows, no gradients, no rounded corners.
- One action color, kerb red, as the button and the closing field; brighter kerb for marks on dark.
- Saira Condensed 800 uppercase headlines set tight (line height 0.88 to 0.92).
- Real interface fragments keep the app's Archivo and status colors.
- The circuit, the cars and the call come from a real recording, never an illustration.

## Colors

A near-black asphalt palette lit by one red, with the app's status colors confined to the app's own fragments.

### Primary
- **Kerb Red** (#d42318): the primary button, the full-bleed closing field, and nothing else of that size. It is the one thing to do.
- **Bright Kerb** (#ff4b40): small marks on dark: your car dot and label, the start-finish line, the focus ring, text selection, the set-up progress fill, the "us" bar in each prediction duel, the Next/Later status labels and case deltas.

### Neutral
- **Asphalt** (#0f1113): the page ground, the rail's solid form beside a demo, the stroke that separates car dots from the track.
- **Asphalt Raised** (#181b1e): the first tone step; panels, session rows (odd rows), tables, the set-up band, idle segment tabs.
- **Asphalt High** (#22262a): the second tone step; the track's run-off band, table headers and row dividers, chips and idle bars, inline code.
- **Track White** (#eef0f1): text, the track line, Hamilton's dot, selected segment tabs, the inverted button.
- **Pit-Lane Grey** (#a3a9b0): secondary text, notes, idle tabs, the corner number on the circuit.
- **Pure White** (#ffffff): text on kerb red only.

### App colors (inside `data-ui` fragments only)
- **App Black** (#0a0a0a) and **App Panel** (#1a1a1a): the dashboard's own surfaces, also behind screenshots and code blocks.
- **App Label** (#c8c8c8): the dashboard's secondary text.
- **Go** (#3ef08a), **Watch** (#ffd23f), **Act** (#f2554a), **Info** (#62c3ff): the app's status language. On the site they appear in app fragments, as the stage and layer color keys, and as "better" / "tie" marks in the accuracy table.

### Named Rules
**The One Red Rule.** Kerb red marks the action and your car; if a second thing on screen is red at field size, one of them is wrong.

**The Two Voices Rule.** Archivo, app black and the status colors belong to the app; the site never borrows them for its own headings, buttons or grounds.

## Typography

**Display Font:** Saira Condensed (Arial Narrow fallback), weight 800, uppercase, tight tracking. Narrow and heavy like a timing board or a pit board.
**Body Font:** Saira (system-ui fallback), 400 for reading, 500 for tabs and labels, 600 for emphasis and buttons.
**App Font:** Archivo, self-hosted, only inside `data-ui` fragments.
**Code Font:** the system monospace stack, only for real code, file paths and packet fields.

All numerals are tabular (`font-variant-numeric: tabular-nums` on the body).

### Hierarchy
- **Display** (800, clamp 3.25 to 6rem, line height 0.88, -0.025em, uppercase): the hero headline and each page's h1, broken into lines with block spans.
- **Headline** (800, clamp 2.5 to 5rem, line height 0.92, -0.02em, uppercase): section h2s, session names, fact figures. The closing h2 scales further, up to 10rem.
- **Title** (Saira 600, clamp 1.25 to 1.5rem, line height 1.2): h3s.
- **Lead** (400, the title size, line height 1.4, about 30 to 46ch): ledes under headlines.
- **Body** (400, clamp 1.0625 to 1.1875rem, line height 1.55): running text, kept to 34 to 64ch.
- **Label** (500, clamp 0.875 to 0.9375rem): notes, captions, table headers, segment tabs.

**The Condensed Shout Rule.** Saira Condensed is set at 800 and uppercase or not at all; sentence-case text is always plain Saira.

## Layout

A 12-column grid (16px gutters) inside a fluid side margin (clamp 16px to 40px), to the right of the 84px the side rail takes (60px of glass and 12px of air each side). The hero follows Linear: a short two-line headline with the actions beside it, then the product large underneath, the Barcelona track map beside the live dashboard replaying the same race in step. In the race weekend, each session's text runs down columns 1 to 3 while one picture, columns 4 to 12 and 32px short of the window's edge, stays centered on screen and changes with the session (1101px and up). Sections sit 200px apart on desktop and 140px under 800px; full-bleed bands (the set-up band, the closing red field, the Spa photo) break the margin. Grouped items (stages, facts, panels, shots, list rows, tabs) sit 4px apart so the ground shows between them as the separator.

Breakpoints: 1100px (the stage flow goes to three columns, sessions restack) and 800px (single column; the rail becomes a 60px bar across the top with a menu button that opens a full-screen drawer with a curved edge; the live dashboard frame gives way to a phone screenshot, tables become stacked label/value rows).

## Elevation & Depth

Flat, with one exception: the side rail, the one thing that floats over the page, is liquid glass (a light tint, a 20px blur with saturation, a refraction filter at its rim in Chromium, an inset rim light) and casts one soft shadow while it is open. Nothing else has a shadow. Depth is a tone step: asphalt, then raised (#181b1e), then high (#22262a), and an inverted track-white fill for the selected or open item. App fragments read as a different material by being app black, not by lifting.

**The Tone Step Rule.** To separate two things, raise one a tone or leave 4px of ground between them; never add a shadow, an outline box or a gradient.

## Shapes

Square everywhere: buttons, tabs, panels, cards, bars and app fragments have no corner radius. The exceptions are the floating side rail (30px radius closed, 26px open; square when it docks beside a demo) and its lens and download button (fully rounded), and the two car dots on the circuit (10px radius with a 4px asphalt stroke) and the set-up slider's thumb, a 32px white disc (40px on touch). The track is drawn with round joins and caps, 15 units wide over a 44-unit run-off band. Hairlines appear only as row dividers inside data tables (1px, asphalt high).

## Components

### Buttons
Square, flat, 56px tall, 0 28px padding, Saira 600. **Primary** is kerb red with white text and inverts to track white on hover. **Alt** is track white on asphalt (hover goes red); **Dark** is asphalt on the red closing field. Press scales to 0.97 in 120ms. The nav and footer use a compact 44px version. Secondary actions next to a button are plain underlined links, not ghost buttons.

### Navigation
A side rail floating 12px in from the left, top and bottom edges: 60px of liquid glass showing icons, opening to 256px on hover (after 160ms, so a passing pointer leaves it shut) or at once on keyboard focus, with a springy width change and labels that slide in one after another. From the top: the U mark and wordmark; the four pages as vertical tabs (the selected one's icon in kerb red; arrow keys move between them); "On this page", links to the current page's sections that follow the scroll; then App demo, Dashboard demo, Source on GitHub and a kerb-red Download. A lens glides behind whatever the pointer is on and comes home to the selected item. Under prefers-reduced-transparency the glass is solid.

### Demos
App demo and Dashboard demo (in the rail, the hero and the footer) open the demo inside the site, filling the window beside the rail, which docks as a solid square bar on the left edge (76px, asphalt raised) with the open demo marked; any page tab closes it, and Back returns to it (#try-app, #try-dashboard). A new tab or no script opens the plain demo page.

### Segment tabs
The demo's screen switcher and the explorer's tabs: 44 to 48px tall flat blocks 4px apart, raised or high when idle, inverted to track white when selected.

### Panels and rows
Asphalt-raised blocks with 20 to 32px padding: the "How it works" stages (with a 24 by 6px status-colored key on top, inverting to track white when open), facts, loops, layers, case rows, the Next/Later list. Session rows alternate raised and ground.

### Prediction bars
Each duel draws Undercut's error against the obvious guess as 44px horizontal bars: the guess in asphalt high, Undercut's in bright kerb, the figure beside it in Saira Condensed 800. Bars grow from zero when revealed.

### Tables
Raised table, header row on asphalt high in muted label type, 14px by 16px cells, 1px asphalt-high row dividers. Under 800px each row stacks as label: value pairs.

### Signature: the track and the live app, side by side
The Barcelona layout traced from a real F1 26 recording, drawn as track white over an asphalt-high run-off band, with every car where the recording had it: you in bright kerb, the cars just ahead and behind named, the rest of the field in grey. A bar above it gives the lap and your position. Beside it the real dashboard replays the same race in a frame, and the map follows it frame by frame (the app posts each frame to the page). A dock under the frame switches its screens (Drive, Battle, Strategy, Debrief) or leaves it on Auto, and the app's latest call runs as a caption.

### App fragments
Pieces of the real interface (Drive card, qualifying sectors, set-up settings, connect panel, call card, code blocks) in app black and app panel with Archivo, app labels and status colors, all square.

## Do's and Don'ts

### Do:
- **Do** keep the ground asphalt (#0f1113) and separate surfaces by tone steps (#181b1e, #22262a) or 4px of ground.
- **Do** use kerb red (#d42318) only for the primary action and the closing field, and bright kerb (#ff4b40) for small marks on dark.
- **Do** set every headline in Saira Condensed 800 uppercase with line height under 1.
- **Do** show the product through real interface fragments in Archivo and app colors, or real screenshots, inside `data-ui`.
- **Do** draw anything on the circuit from recorded data, with real lap numbers and real radio lines.
- **Do** keep the focus ring a 3px bright-kerb outline with 3px offset.

### Don't:
- **Don't** add shadows, gradients, rounded corners or outline boxes around site content; the floating rail is the only exception.
- **Don't** put eyebrows or kickers above headlines.
- **Don't** use Archivo, app black or the status colors for the site's own headings, buttons or grounds.
- **Don't** use monospace for anything that is not real code, a file path or a packet field.
- **Don't** bring back the rejected beige ground, flat yellow fields, green button or rainbow footer.
- **Don't** use neon stripes or esports-style glow; this is a track guide, not a gaming poster.
