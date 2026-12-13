// Dashboard shell: connection, screens/layouts, the custom-screen editor,
// and the global radio band + toasts. Widgets live in widgets.js (the Debrief in debrief.js). Nothing
// here judges race state - it arrives decided in each snapshot.
(function () {
  'use strict';

  const { widgets: WIDGETS, order: WIDGET_ORDER, setText, setTone, lapsTxt } = window.RaceWidgets;
  // Loosely typed: which element an id names (input, select, img) is known only from index.html.
  /** @type {(id: string) => any} */
  const $ = (id) => document.getElementById(id);
  // A key typed into a form field is text, not a shortcut.
  const inField = (e) => /^(SELECT|INPUT|TEXTAREA)$/.test(/** @type {HTMLElement} */ (e.target).tagName);
  const STALE_AFTER_MS = 3000;
  const LOSSY_FEED_PCT = 2;
  const TOAST_MS = 6000;
  const CRITICAL_BAND_MS = 6000;
  const STORE = { screen: 'raceEngineer.screen', custom: 'raceEngineer.custom', voice: 'raceEngineer.voice', auto: 'raceEngineer.auto', handsFree: 'raceEngineer.handsFree', commands: 'raceEngineer.commands', spotter: 'raceEngineer.spotter', customs: 'raceEngineer.customs', setupAuto: 'raceEngineer.setupAuto', imperial: 'raceEngineer.imperial', keepAwake: 'raceEngineer.keepAwake' };

  function load(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (_) {
      return fallback;
    }
  }
  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* private mode: just don't persist */ }
  }

  // ---------- Recorded demo (the public website) ----------
  // On GitHub Pages there's no bridge to talk to: the page plays a recording
  // the real engine made (npm run site) instead. The debrief's on-demand
  // requests are answered from files saved alongside it.
  const RECORDED = location.hostname.endsWith('.github.io') || new URLSearchParams(location.search).has('recorded') || new URLSearchParams(location.search).has('app');
  // The app demo (demo/?app): the Windows app's own places on the same recording, opening on Home (public/demo-bridge.js).
  const APP_DEMO = RECORDED && !!window.RaceDemoApp && new URLSearchParams(location.search).has('app');
  const DEMO_DATA = 'demo-data/';
  // The recorded demo's grid snapshot (briefing, setup, tyre sets, race plan), shown on the Garage screens; null without one.
  let recordedGarage = null;
  if (RECORDED) {
    const realFetch = window.fetch.bind(window);
    window.fetch = (url, ...rest) => {
      const u = new URL(/** @type {string | URL} */ (url), location.href);
      if (!u.pathname.includes('/api/')) return realFetch(url, ...rest);
      const p = u.searchParams;
      const file = u.pathname.endsWith('/api/models') ? 'models'
        : u.pathname.endsWith('/rivals') ? `rivals-${p.get('session')}`
          : u.pathname.endsWith('/audit') ? `audit-${p.get('session')}`
          : u.pathname.endsWith('/compare') && !p.has('a') && !p.has('b') ? `compare-${p.get('session')}`
            // Your best lap against a rival's: saved for each rival lap offered.
            : u.pathname.endsWith('/compare') && !p.has('a') && /^r\d+$/.test(p.get('b') || '') ? `compare-${p.get('session')}-${p.get('b')}` : null;
      if (file) return realFetch(`${DEMO_DATA}api/${file}.json`);
      // The app's places: their answers were saved at build time; one that wasn't falls through to the error below.
      const saved = APP_DEMO && window.RaceDemoApp.appDemoKey(u.pathname, p);
      if (saved) return realFetch(`${DEMO_DATA}api/app/${saved}.json`).then((r) => (r.ok ? r : new Response(JSON.stringify({ error: 'Not saved in the app demo.' }), { headers: { 'Content-Type': 'application/json' } })));
      // The Race plan tab: priced in the browser by the bridge's own code, from the race plan on the grid.
      const plan = recordedGarage && recordedGarage.analysis && recordedGarage.analysis.racePlan;
      if (u.pathname.endsWith('/api/plan') && plan && window.RacePlan) {
        return Promise.resolve(new Response(JSON.stringify(window.RacePlan.sandboxAnswer(plan, p.get('stints'))), { headers: { 'Content-Type': 'application/json' } }));
      }
      const error = u.pathname.endsWith('/compare') ? 'This recorded demo compares the best lap with the latest one, or with a rival\'s best - the full app compares any two.' : 'Not available in the recorded demo.';
      return Promise.resolve(new Response(JSON.stringify({ error }), { headers: { 'Content-Type': 'application/json' } }));
    };
  }

  // ---------- Layouts ----------
  // Slots are [col, row, colSpan, rowSpan] on a grid that fills the screen.
  const LAYOUTS = {
    'banner-3x2': { label: 'Banner + 3×2', cols: 3, rows: '0.55fr 1fr 1fr', slots: [[1, 1, 3, 1], [1, 2], [2, 2], [3, 2], [1, 3], [2, 3], [3, 3]] },
    'banner-feature': { label: 'Banner + wide + 4', cols: 3, rows: '0.5fr 1fr 1fr', slots: [[1, 1, 3, 1], [1, 2, 2, 1], [3, 2], [1, 3], [2, 3], [3, 3]] },
    'wide-side-3': { label: 'Wide + tall + side ×3', cols: 3, rows: '1fr 1fr 1fr', slots: [[1, 1, 2, 1], [3, 1], [1, 2, 2, 2], [3, 2], [3, 3]] },
    'wide-side': { label: 'Two wide + side', cols: 3, rows: '1fr 1fr', slots: [[1, 1, 2, 1], [3, 1], [1, 2, 2, 1], [3, 2]] },
    'banner-2x2': { label: 'Banner + 2×2', cols: 2, rows: '0.55fr 1fr 1fr', slots: [[1, 1, 2, 1], [1, 2], [2, 2], [1, 3], [2, 3]] },
    'big-3': { label: 'Big + 3', cols: 3, rows: '1fr 1fr 1fr', slots: [[1, 1, 2, 3], [3, 1], [3, 2], [3, 3]] },
    'big-4': { label: 'Big + 4', cols: 4, rows: '1fr 1fr', slots: [[1, 1, 2, 2], [3, 1], [4, 1], [3, 2], [4, 2]] },
    '2x2': { label: '2×2', cols: 2, rows: '1fr 1fr', slots: [[1, 1], [2, 1], [1, 2], [2, 2]] },
    '3x2': { label: '3×2', cols: 3, rows: '1fr 1fr', slots: [[1, 1], [2, 1], [3, 1], [1, 2], [2, 2], [3, 2]] },
    '2x3': { label: '2×3', cols: 2, rows: '1fr 1fr 1fr', slots: [[1, 1], [2, 1], [1, 2], [2, 2], [1, 3], [2, 3]] },
    '3x3': { label: '3×3', cols: 3, rows: '1fr 1fr 1fr', slots: [[1, 1], [2, 1], [3, 1], [1, 2], [2, 2], [3, 2], [1, 3], [2, 3], [3, 3]] },
    'split': { label: 'Side by side', cols: 2, rows: '1fr', slots: [[1, 1], [2, 1]] },
    'single': { label: 'Single', cols: 1, rows: '1fr', slots: [[1, 1]] },
  };

  // ---------- Screens ----------
  // Rule: nothing the game's HUD or MFD already shows (wear %, temperatures,
  // fuel, ERS %, damage, the timing tower, delta) - only what it can't: the
  // engineer's calls, where the fight is heading, projections, ML. The
  // bridge still tracks all of it; the models need it.
  //   Live:  Drive (the one screen to leave up), Battle (the fight either
  //          side), Strategy ("should I box?"), Weather (rain, in laps),
  //          Custom (your own pick of the same widgets).
  //   After: Debrief (recap, lap-vs-lap telemetry, rivals, the models).
  // Battle, Strategy, Weather and Debrief are where auto-switch goes.
  const PRESETS = [
    { id: 'drive', group: 'live', label: 'Drive', layout: 'single', widgets: ['drive'] },
    { id: 'battle', group: 'live', label: 'Battle', layout: 'big-3', widgets: ['battle', 'call', 'radio', 'pace'] },
    { id: 'strategy', group: 'live', label: 'Strategy', layout: 'wide-side-3', widgets: ['rejoin', 'call', 'options', 'tyrecall', 'weather'] },
    { id: 'weather', group: 'live', label: 'Weather', layout: 'wide-side-3', widgets: ['tyrecall', 'call', 'weather', 'rejoin', 'radio'] },
    { id: 'debrief', group: 'after', label: 'Debrief', layout: 'single', widgets: ['debrief'] },
  ];
  // While the session is qualifying (or a sprint shootout) the live screens are these instead: nothing about a
  // race (gaps, defending, pit timing) means anything when the order is by best lap. They swap in and out with
  // the session (updateMode); Custom and the Debrief stay.
  const QUALI_PRESETS = [
    { id: 'qlap', group: 'live', label: 'Lap', layout: 'big-3', widgets: ['qlap', 'laptime', 'qplan', 'radio'] },
    { id: 'qorder', group: 'live', label: 'Order', layout: 'big-3', widgets: ['qorder', 'laptime', 'radio', 'qplan'] },
    { id: 'qplan', group: 'live', label: 'Plan', layout: 'wide-side-3', widgets: ['qplan', 'radio', 'weather', 'adjust', 'qorder'] },
    { id: 'qmap', group: 'live', label: 'Map', layout: 'wide-side-3', widgets: ['map', 'qlap', 'radio', 'qorder', 'laptime'] },
  ];
  const ALL_PRESETS = [...PRESETS, ...QUALI_PRESETS];
  // The Setup screen: your car's setup against the sheet's for the track. It comes up by itself in the garage (maybeSetup).
  const GARAGE_PRESETS = [{ id: 'setup', group: 'garage', label: 'Setup', layout: 'single', widgets: ['setup'] }, { id: 'brief', group: 'garage', label: 'Briefing', layout: 'single', widgets: ['brief'] },
    { id: 'tyres', group: 'garage', label: 'Tyres', layout: 'single', widgets: ['tyresets'] },
    // Before a race, while the race plan exists: try your own plan against it.
    { id: 'plan', group: 'garage', label: 'Race plan', layout: 'single', widgets: ['sandbox'] },
    // On a phone or tablet the setups library is a screen here; in the app it is a place of its own (Home).
    ...(window.RaceDesktop && window.RaceDesktop.placeFrame ? [] : [{ id: 'setups', group: 'garage', label: 'Setups', layout: 'single', widgets: ['setups'] }])];
  let qualiMode = false;
  // In the desktop app (public/desktop.js): Connect and Library, last in the rail.
  const PC_SCREENS = (window.RaceDesktop && window.RaceDesktop.screens) || [];
  // Screens from earlier versions, so a saved choice still lands somewhere sensible.
  const RENAMED = { engineer: 'drive', race: 'drive', adjust: 'drive', car: 'drive', timing: 'drive', pit: 'strategy' };
  const FILLER = ['battle', 'radio', 'call', 'rejoin', 'laptime', 'options', 'pittiming', 'tyrecall', 'adjust', 'weather', 'nearby', 'pace'];
  const CUSTOM_DEFAULT = { layout: 'banner-feature', widgets: ['radio', 'battle', 'call', 'rejoin', 'tyrecall', 'adjust'] };

  function sanitizeCustom(c) {
    const layout = LAYOUTS[c && c.layout] ? c.layout : CUSTOM_DEFAULT.layout;
    const n = LAYOUTS[layout].slots.length;
    const chosen = (c && Array.isArray(c.widgets) ? c.widgets : []).filter((w) => WIDGETS[w]).slice(0, n);
    for (const w of FILLER) if (chosen.length < n && !chosen.includes(w)) chosen.push(w);
    return { layout, widgets: chosen };
  }
  // Up to three custom screens (Custom, Custom 2, Custom 3), kept on this device. Until one has been saved the
  // single Custom is the unused default, which the first Customize replaces, as it always did.
  const CUSTOM_IDS = ['custom', 'custom2', 'custom3'];
  const MAX_CUSTOM = CUSTOM_IDS.length;
  function loadCustoms() {
    const raw = load(STORE.customs, null);
    const list = Array.isArray(raw) ? raw.filter((x) => x && typeof x === 'object').slice(0, MAX_CUSTOM).map(sanitizeCustom) : [];
    if (list.length) return { list, saved: true };
    const old = load(STORE.custom, null); // a single Custom saved before there could be three
    return old ? { list: [sanitizeCustom(old)], saved: true } : { list: [sanitizeCustom(CUSTOM_DEFAULT)], saved: false };
  }
  const loadedCustoms = loadCustoms();
  /** @type {{ layout: string, widgets: string[] }[]} */
  const customs = loadedCustoms.list;
  let customsSaved = loadedCustoms.saved;
  const saveCustoms = () => { customsSaved = true; save(STORE.customs, customs); };
  const customIndex = (id) => { const i = CUSTOM_IDS.indexOf(id); return i >= 0 && i < customs.length ? i : -1; };
  const isCustom = (id) => customIndex(id) >= 0;
  const customLabel = (i) => (i ? `Custom ${i + 1}` : 'Custom');
  // Custom sits with the live screens; Debrief after them. In the app, Home
  // comes first and Connect and Library last.
  const screens = () => [...PC_SCREENS.filter((p) => p.group === 'home'), ...(qualiMode ? QUALI_PRESETS : PRESETS.filter((p) => p.group === 'live')), ...customs.map((c, i) => ({ id: CUSTOM_IDS[i], group: 'live', label: customLabel(i), ...c })), ...PRESETS.filter((p) => p.group === 'after'), ...GARAGE_PRESETS, ...PC_SCREENS.filter((p) => p.group === 'place')];
  // Home and the app's places (Race analysis, Storage, Connect) fill the window on their own: no rail, no number key.
  const standalone = (id) => ['home', 'place'].includes((screens().find((s) => s.id === id) || {}).group);
  // Setup is listed only in the garage of a session where the car can be changed, Briefing in any garage, and the Debrief only
  // once the session is over (the recorded demo lists them always). The screen you are on keeps its tab, so it never vanishes under you.
  const gate = { setup: false, brief: false, over: false, plan: false };
  const listed = (s) => RECORDED || s.id === currentId
    || (s.id === 'setup' ? gate.setup : s.id === 'plan' ? gate.plan : s.id === 'brief' || s.id === 'tyres' || (s.id === 'setups' && s.group === 'garage') ? gate.brief : s.id === 'debrief' ? gate.over : true);
  const listedScreens = () => screens().filter(listed);
  // Number keys skip Home, so Drive is 1 in the app as in a browser.
  const numbered = () => listedScreens().filter((s) => !standalone(s.id));
  // The recorded demo always opens on Drive: a screen picked on an earlier visit isn't what a first-time visitor should land on.
  // The app opens on Home - or, after it reloaded itself (a replay, a settings change), where it was.
  function appScreen() {
    try {
      const next = sessionStorage.getItem('raceEngineer.next');
      sessionStorage.removeItem('raceEngineer.next');
      return next || 'home';
    } catch (_) {
      return 'home';
    }
  }
  let currentId = RECORDED && !APP_DEMO ? 'drive' : PC_SCREENS.length ? appScreen() : load(STORE.screen, 'drive');
  currentId = RENAMED[currentId] || currentId;
  if (!screens().some((s) => s.id === currentId)) currentId = 'drive';
  let editing = false;
  let mounted = []; // [{ id, update }]
  let lastSnapshot = null;

  // ---------- Tabs ----------
  const GROUP_LABEL = { live: 'Live', after: 'After the race', garage: 'Garage' };
  function renderTabs() {
    const items = [];
    let group = null;
    const all = listedScreens();
    const keys = all.filter((s) => !standalone(s.id));
    all.filter((s) => s.group !== 'place').forEach((s) => {
      if (s.group !== group && GROUP_LABEL[s.group]) {
        group = s.group;
        const h = document.createElement('div');
        h.className = 'tabs__group';
        h.textContent = GROUP_LABEL[group];
        items.push(h);
      }
      items.push(tabButton(s, keys.indexOf(s) + 1));
    });
    $('tabs').replaceChildren(...items);
    if (RECORDED && window.parent !== window) window.parent.postMessage({ type: 'screen', id: currentId, auto: autoOn }, location.origin);
    const btn = $('customize');
    setText(btn, isCustom(currentId) ? (editing ? 'Done' : 'Edit') : 'Customize');
    // Three is the limit: from a screen that is not a custom one, Customize would need a fourth.
    const full = !isCustom(currentId) && customsSaved && customs.length >= MAX_CUSTOM;
    btn.disabled = full;
    btn.title = full ? `You have ${MAX_CUSTOM} custom screens: open one to edit it, or delete one first` : '';
    btn.classList.toggle('is-active', editing);
    btn.hidden = (screens().find((s) => s.id === currentId) || {}).group !== 'live';
  }

  function tabButton(s, i) {
    {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `tab${s.id === currentId ? ' is-active' : ''}`;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(s.id === currentId));
      const key = document.createElement('span');
      key.className = 'tab__key';
      key.textContent = i ? String(i) : '';
      const label = document.createElement('span');
      label.textContent = s.label;
      b.append(key, label);
      // pointerdown, not click: switches on touch, without waiting for the
      // finger to lift - and a slightly sloppy tap still counts.
      b.addEventListener('pointerdown', (e) => {
        if (e.button) return;
        e.preventDefault();
        showScreen(s.id);
      });
      b.addEventListener('click', () => showScreen(s.id)); // keyboard activation
      return b;
    }
  }

  // auto: put up by auto-switch, not the driver - so it isn't remembered,
  // and "home" (where auto-switch returns once the moment passes) stays put.
  function showScreen(id, auto = false) {
    // A screen that is not in the set in view (Drive while the session is qualifying: Home's Live dashboard and Connect's Go to
    // Drive still ask for it) means the first live screen of the set that is.
    if (!screens().some((x) => x.id === id)) id = (screens().find((x) => x.group === 'live' && !isCustom(x.id)) || screens()[0]).id;
    if (!auto) {
      homeId = id;
      save(STORE.screen, id);
      // The driver picked a screen: auto-switch stands back for a while.
      if (autoOn) autoPausedUntil = Date.now() + AUTO_PAUSE_MS;
      renderAutoChip();
    }
    if (id === currentId) return;
    if (!isCustom(id)) editing = false;
    currentId = id;
    renderTabs();
    renderScreen();
  }

  // Home and the desktop places switch screens with this event (Storage's "Open in Race analysis" too).
  document.addEventListener('undercut:show', (e) => showScreen(/** @type {CustomEvent} */ (e).detail));

  $('customize').addEventListener('click', () => {
    if (isCustom(currentId)) {
      editing = !editing;
    } else {
      // Start a custom screen from the preset on screen - except Drive, which is one composite card: start
      // from its parts instead. The first one replaces the unused default; after that each makes a new one.
      const preset = ALL_PRESETS.find((p) => p.id === currentId);
      const from = sanitizeCustom(preset.id === 'drive' ? CUSTOM_DEFAULT : { layout: preset.layout, widgets: preset.widgets });
      if (!customsSaved) customs[0] = from;
      else if (customs.length < MAX_CUSTOM) customs.push(from);
      else return;
      saveCustoms();
      showScreen(CUSTOM_IDS[customsSaved && customs.length > 1 ? customs.length - 1 : 0]);
      editing = true;
    }
    renderTabs();
    renderScreen();
  });

  // ---------- Grid rendering ----------
  // Wide screens use the layout as designed; narrower ones reflow the same
  // slots into 2 or 1 columns with fixed-height rows (and page scroll).
  function mode() {
    const w = $('grid').clientWidth || window.innerWidth;
    if (w >= 860 && w > window.innerHeight * 0.85) return 'wide';
    return w >= 600 ? 'medium' : 'narrow';
  }

  function renderScreen() {
    const screen = screens().find((s) => s.id === currentId);
    const layout = LAYOUTS[screen.layout];
    const grid = $('grid');
    const m = mode();
    grid.className = `grid grid--${m}${editing ? ' is-editing' : ''}`;
    grid.style.gridTemplateColumns = m === 'wide' ? `repeat(${layout.cols}, minmax(0, 1fr))` : '';
    grid.style.gridTemplateRows = m === 'wide' ? layout.rows : '';

    /** @type {HTMLElement} */ (document.querySelector('.rail')).hidden = standalone(currentId);
    $('editbar').hidden = !editing;
    if (editing) renderEditbar();

    mounted = [];
    grid.replaceChildren(...layout.slots.map(([c, r, w = 1, h = 1], i) => {
      const id = screen.widgets[i];
      const def = WIDGETS[id];
      const slot = document.createElement('section');
      slot.className = `card card--${id}${def.bare ? ' card--bare' : ''}`;
      if (m === 'wide') {
        slot.style.gridArea = `${r} / ${c} / span ${h} / span ${w}`;
      } else {
        const span = m === 'medium' && (w > 1 || def.tall) ? 2 : 1;
        slot.style.gridColumn = `span ${span}`;
        if (def.tall || h > 1) slot.classList.add('card--tall');
      }
      const title = document.createElement('div');
      title.className = 'card__title';
      title.textContent = def.title;
      const body = document.createElement('div');
      body.className = 'card__body';
      if (def.bare) slot.append(body); // it draws its own cards: no title bar, no outer panel
      else slot.append(title, body);
      mounted.push({ id, update: def.mount(body) });
      if (editing) slot.appendChild(slotPicker(i, id));
      return slot;
    }));
    if (lastSnapshot) updateWidgets(lastSnapshot);
  }

  function updateWidgets(s) {
    for (const w of mounted) {
      // Widgets that need the player's car wait until it exists.
      if (!s.player && !['radio', 'session', 'debrief', 'home', 'connect', 'library', 'analysis', 'askrace', 'setups'].includes(w.id)) continue;
      try {
        w.update(s);
      } catch (err) {
        console.error(`widget ${w.id} failed`, err);
      }
    }
  }

  // ---------- Custom-screen editor ----------
  function slotPicker(index, current) {
    const wrap = document.createElement('label');
    wrap.className = 'slot-picker';
    const sel = document.createElement('select');
    for (const id of [...WIDGET_ORDER, ...Object.keys(WIDGETS).filter((k) => !WIDGET_ORDER.includes(k))]) {
      const def = WIDGETS[id];
      if (!def) continue;
      const o = document.createElement('option');
      o.value = id;
      o.textContent = def.title;
      o.selected = id === current;
      sel.appendChild(o);
    }
    const desc = document.createElement('span');
    desc.textContent = WIDGETS[current].description;
    sel.addEventListener('change', () => {
      customs[customIndex(currentId)].widgets[index] = sel.value;
      saveCustoms();
      renderScreen();
    });
    wrap.append(sel, desc);
    return wrap;
  }

  let editbarWired = false;
  function renderEditbar() {
    const sel = $('layout-select');
    if (!editbarWired) {
      editbarWired = true;
      for (const [id, l] of Object.entries(LAYOUTS)) {
        const o = document.createElement('option');
        o.value = id;
        o.textContent = `${l.label} (${l.slots.length})`;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => {
        const i = customIndex(currentId);
        customs[i] = sanitizeCustom({ layout: sel.value, widgets: customs[i].widgets });
        saveCustoms();
        renderScreen();
      });
      $('reset-custom').addEventListener('click', () => {
        customs[customIndex(currentId)] = sanitizeCustom(CUSTOM_DEFAULT);
        saveCustoms();
        renderScreen();
      });
      // A copy of the screen being edited, in the next free slot.
      $('new-custom').addEventListener('click', () => {
        const i = customIndex(currentId);
        if (i < 0 || customs.length >= MAX_CUSTOM) return;
        customs.push(sanitizeCustom(customs[i]));
        saveCustoms();
        showScreen(CUSTOM_IDS[customs.length - 1]);
        editing = true;
        renderTabs();
        renderScreen();
      });
      // The rest renumber; the last one left cannot go (it can be reset).
      $('delete-custom').addEventListener('click', () => {
        const i = customIndex(currentId);
        if (i < 0 || customs.length <= 1) return;
        customs.splice(i, 1);
        saveCustoms();
        currentId = CUSTOM_IDS[Math.min(i, customs.length - 1)];
        homeId = currentId;
        save(STORE.screen, currentId);
        editing = false;
        renderTabs();
        renderScreen();
      });
      $('done-custom').addEventListener('click', () => {
        editing = false;
        renderTabs();
        renderScreen();
      });
    }
    sel.value = customs[customIndex(currentId)].layout;
    $('new-custom').hidden = customs.length >= MAX_CUSTOM;
    $('delete-custom').hidden = customs.length <= 1;
  }

  // Swipe left/right cycles screens (not while editing - that's for selects).
  let touchStart = null;
  $('grid').addEventListener('touchstart', (e) => { touchStart = e.touches[0]; }, { passive: true });
  $('grid').addEventListener('touchend', (e) => {
    if (!touchStart || editing) return;
    const dx = e.changedTouches[0].clientX - touchStart.clientX;
    const dy = e.changedTouches[0].clientY - touchStart.clientY;
    touchStart = null;
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const all = listedScreens();
    const i = all.findIndex((s) => s.id === currentId);
    showScreen(all[(i + (dx < 0 ? 1 : all.length - 1)) % all.length].id);
  }, { passive: true });

  // Number keys 1-6 switch screens: a keyboard (or a button box mapped to
  // keys) beside the wheel, when the dashboard is on a PC monitor.
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || inField(e) || !$('settings-sheet').hidden) return;
    const s = numbered()[Number(e.key) - 1];
    if (s) showScreen(s.id);
  });

  let lastMode = mode();
  window.addEventListener('resize', () => {
    if (mode() !== lastMode) {
      lastMode = mode();
      renderScreen();
    }
  });

  // ---------- Auto-switch ----------
  // The bridge decides which screen matters (snapshot.focus: Battle in a
  // fight, Strategy at a pit call or under a safety car, Weather when rain is
  // close, Debrief after the flag - with hold times so it doesn't flap).
  // Here it's only obeyed, and only when the driver has turned it on. When
  // the moment passes it goes back to the screen the driver last picked.
  const AUTO_PAUSE_MS = 30000;
  let autoOn = load(STORE.auto, false) === true;
  let autoPausedUntil = 0;
  let homeId = currentId;
  const labelOf = (id) => (screens().find((x) => x.id === id) || {}).label || id;

  // The session is qualifying: the live screens become Lap, Order and Plan; back to Drive and the race screens
  // afterwards. A live screen of the other set means nothing now, so the page moves to this set's first.
  function updateMode(s) {
    const q = s.analysis && s.analysis.quali;
    if (!s.analysis) return; // no session yet: keep whatever is up
    const now = !!(q && q.kind === 'qualifying');
    if (now === qualiMode) return;
    qualiMode = now;
    const live = screens().filter((x) => x.group === 'live' && !isCustom(x.id));
    const isLive = (id) => ALL_PRESETS.some((p) => p.id === id && p.group === 'live');
    if (isLive(currentId) && !live.some((x) => x.id === currentId)) {
      currentId = live[0].id;
      editing = false;
    }
    if (isLive(homeId) && !live.some((x) => x.id === homeId)) homeId = live[0].id;
    renderTabs();
    renderScreen();
  }

  // In the garage or the pit lane in practice or qualifying (never a race: the car can't be changed), the Setup screen
  // comes up, and the screen you were on returns when you leave. Off in Settings; needs the setup sheet imported or an earlier session at the track.
  let setupAutoOn = load(STORE.setupAuto, true) !== false;
  window.RaceWidgets.units.imperial = load(STORE.imperial, false) === true;
  let wasInGarage = false;
  let setupShown = false;
  let setupBack = null;
  // Which of the contextual tabs the rail lists now; the rail is redrawn only when that changes.
  function updateTabGate(s) {
    const su = s.setup;
    const garage = !!(s.connected && su && su.inGarage);
    const next = { setup: garage && !!su.editable, brief: garage || !!(s.connected && su && su.preStart), over: !!(s.focus && s.focus.reason === 'Session over'), plan: !!(s.connected && s.analysis && s.analysis.racePlan && s.analysis.racePlan.inputs) };
    if (next.setup === gate.setup && next.brief === gate.brief && next.over === gate.over && next.plan === gate.plan) return;
    Object.assign(gate, next);
    renderTabs();
  }
  function maybeSetup(s) {
    const su = s.setup;
    const inGarage = !!(s.connected && su && (su.available || su.history) && su.editable && su.inGarage);
    if (inGarage && !wasInGarage) {
      wasInGarage = true;
      if (setupAutoOn && !editing && !standalone(currentId) && currentId !== 'setup') {
        setupBack = currentId;
        setupShown = true;
        showScreen('setup', true);
      }
    } else if (!inGarage && wasInGarage) {
      wasInGarage = false;
      if (setupShown && currentId === 'setup') showScreen(setupBack && screens().some((x) => x.id === setupBack) ? setupBack : homeId, true);
      setupShown = false;
    }
  }

  function applyFocus(s) {
    if (!autoOn || editing || standalone(currentId) || Date.now() < autoPausedUntil || !s.focus || !s.connected) return;
    const target = s.focus.screen === 'drive' ? homeId : s.focus.screen;
    if (target !== currentId && screens().some((x) => x.id === target)) showScreen(target, true);
  }

  function renderAutoChip() {
    const chip = $('auto-chip');
    chip.hidden = !autoOn;
    if (!autoOn) return;
    const paused = Date.now() < autoPausedUntil;
    const f = lastSnapshot && lastSnapshot.focus;
    const why = f && f.screen !== 'drive' ? `${labelOf(f.screen)} · ${f.reason || ''}` : 'Watching';
    setText($('auto-chip-text'), paused ? `Paused ${Math.ceil((autoPausedUntil - Date.now()) / 1000)}s - tap to resume` : why);
    chip.classList.toggle('is-paused', paused);
  }
  $('auto-chip').addEventListener('click', () => {
    autoPausedUntil = 0;
    if (lastSnapshot) applyFocus(lastSnapshot);
    renderAutoChip();
  });
  setInterval(renderAutoChip, 1000); // the pause countdown

  // ---------- Keep the screen on (a phone or tablet beside the wheel) ----------
  // The browser's screen wake lock: given only to a secure page, dropped whenever the page is hidden, so it is asked for again when
  // the page comes back. The desktop window sits on the PC and needs none.
  let keepAwakeOn = !window.undercut && load(STORE.keepAwake, true) !== false;
  let wakeLock = null;
  async function applyWakeLock() {
    try {
      if (wakeLock && !keepAwakeOn) {
        const held = wakeLock;
        wakeLock = null;
        await held.release();
      }
      if (keepAwakeOn && !wakeLock && navigator.wakeLock && document.visibilityState === 'visible') {
        const lock = await navigator.wakeLock.request('screen');
        wakeLock = lock;
        lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
      }
    } catch (_) {
      wakeLock = null; // refused (battery saver, a page that is not secure): the screen just sleeps as it would
    }
  }
  document.addEventListener('visibilitychange', applyWakeLock);
  document.addEventListener('pointerdown', applyWakeLock, { passive: true }); // some browsers want a tap first
  applyWakeLock();

  // ---------- Settings ----------
  const closeSettings = () => { $('settings-sheet').hidden = true; };
  $('settings').addEventListener('click', () => {
    $('set-auto').checked = autoOn;
    $('set-setup-auto').checked = setupAutoOn;
    $('set-imperial').checked = window.RaceWidgets.units.imperial;
    $('set-awake').checked = keepAwakeOn;
    $('awake-hint').hidden = !!navigator.wakeLock;
    $('settings-sheet').hidden = false;
  });
  $('settings-close').addEventListener('click', closeSettings);
  $('settings-sheet').addEventListener('click', (e) => { if (e.target === $('settings-sheet')) closeSettings(); });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const sheetOpen = !$('settings-sheet').hidden || !$('ask-sheet').hidden;
    closeSettings();
    closeAsk();
    // Esc leaves a place for Home, once nothing is open over it.
    if (!sheetOpen && (screens().find((x) => x.id === currentId) || {}).group === 'place') showScreen('home');
  });
  $('set-awake').closest('label').hidden = !!window.undercut;
  $('set-awake').addEventListener('change', () => {
    keepAwakeOn = $('set-awake').checked;
    save(STORE.keepAwake, keepAwakeOn);
    applyWakeLock();
  });
  $('set-imperial').addEventListener('change', () => {
    window.RaceWidgets.units.imperial = $('set-imperial').checked;
    save(STORE.imperial, window.RaceWidgets.units.imperial);
    if (lastSnapshot) render(lastSnapshot);
  });
  $('set-setup-auto').addEventListener('change', () => {
    setupAutoOn = $('set-setup-auto').checked;
    save(STORE.setupAuto, setupAutoOn);
  });
  $('set-auto').addEventListener('change', (e) => {
    autoOn = $('set-auto').checked;
    save(STORE.auto, autoOn);
    autoPausedUntil = 0;
    homeId = currentId;
    if (autoOn && lastSnapshot) applyFocus(lastSnapshot);
    renderAutoChip();
    renderTabs();
  });
  // Pairing: this bridge's LAN address, and a QR code of it, for another device.
  fetch('/api/pair').then((r) => r.json()).then((p) => {
    if (!p || !p.url) return;
    setText($('pair-url'), p.url);
    $('pair-qr').src = '/api/qr';
    $('pair').hidden = false;
  }).catch(() => { /* no bridge to pair with (static page) */ });

  // ---------- Top bar ----------
  const SAFETY_CAR = { 1: 'SAFETY CAR', 2: 'VSC', 3: 'FORMATION' };
  function renderTopbar(s) {
    const sess = s.session;
    // Not once the session is over for you (retired under a safety car, the game's flag stays up).
    const over = !!(s.focus && s.focus.reason === 'Session over');
    const sc = !over && sess && SAFETY_CAR[sess.safetyCarStatus];
    $('flag').hidden = !sc;
    setText($('flag'), sc || '');
    const q = s.analysis && s.analysis.quali;
    $('sess').hidden = !q;
    setText($('sess'), q ? q.name.toUpperCase() : '');

    // An online lobby that mixes the 2025 and 2026 cars (the game flags each car): say so.
    const rl = s.rules;
    $('rules').hidden = !(rl && rl.mixed);
    if (rl && rl.mixed) {
      setText($('rules'), "Mixed '25/'26");
      $('rules').title = `${rl.cars2026} cars on the 2026 rules, ${rl.cars2025} on the 2025 rules (DRS, no Overtake mode)`;
    }

    const wx = s.analysis && s.analysis.weather;
    const nc = wx && wx.nextChange;
    let chip = null;
    if (wx && wx.trackState === 'rain-coming') chip = [`Rain ${lapsTxt(nc.inLaps)}`, Math.round(nc.inLaps) <= 3 ? 'is-act' : 'is-watch'];
    else if (wx && wx.trackState === 'raining') chip = [nc && !nc.afterFlag ? `Dry ${lapsTxt(nc.inLaps)}` : 'Wet', 'is-info'];
    else if (wx && wx.trackState === 'drying') chip = ['Drying', 'is-watch'];
    $('wx').hidden = !chip;
    if (chip) {
      setText($('wx'), chip[0]);
      setTone($('wx'), chip[1]);
    }
  }

  // ---------- Radio: critical band + toasts (global, any screen) ----------
  const seenInsights = new Set();
  const criticalFirstSeen = new Map();
  function toast(insight) {
    const el = document.createElement('div');
    el.className = `toast toast--${insight.severity}`;
    el.textContent = insight.message;
    $('toasts').appendChild(el);
    // Fixed lifetime: this device's and the PC's clocks needn't agree.
    setTimeout(() => {
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 320);
    }, TOAST_MS);
  }
  function renderRadio(insights) {
    const now = Date.now();
    for (const i of insights) if (i.severity === 'critical' && !criticalFirstSeen.has(i.id)) criticalFirstSeen.set(i.id, now);
    for (const id of criticalFirstSeen.keys()) if (!insights.some((i) => i.id === id)) criticalFirstSeen.delete(id);
    // The band is an interrupt: a few seconds when a critical call lands.
    // No band or toasts where the radio is already shown (Drive, a Radio
    // widget) - the band would cover Drive's mode banner - or over the Debrief.
    const radioOnScreen = mounted.some((w) => w.id === 'radio' || w.id === 'drive' || w.id === 'debrief');
    const interrupting = !radioOnScreen && insights.find((i) => i.severity === 'critical' && now - criticalFirstSeen.get(i.id) < CRITICAL_BAND_MS);
    $('critical-band').hidden = !interrupting;
    if (interrupting) setText($('critical-band-msg'), interrupting.message);

    const present = new Set();
    for (const i of insights) {
      present.add(i.id);
      if (!seenInsights.has(i.id) && i.severity !== 'critical' && !radioOnScreen) toast(i);
      seenInsights.add(i.id);
    }
    for (const id of seenInsights) if (!present.has(id)) seenInsights.delete(id);
  }

  // Voice, Ask the engineer, your voice commands and hands-free: voice.js.
  const { voiceInsights, voiceSpotter, closeAsk } = window.RaceVoice.create({ $, inField, STORE, load, save, snapshot: () => lastSnapshot });

  // ---------- Capture markers ----------
  // While the bridge is capturing, MARK (or the M key) stamps "this moment"
  // into the capture so it can be lined up with the data afterwards. The
  // tap is saved at once; the optional tag sheet just labels it.
  const MARK_SHEET_MS = 5000;
  let activeSocket = null;
  let markSheetTimer = null;
  let lastMarkId = null;
  function send(msg) {
    if (activeSocket && activeSocket.readyState === WebSocket.OPEN) activeSocket.send(JSON.stringify(msg));
  }
  window.RaceWidgets.sendToBridge = send; // widgets that talk back (the Race plan tab's "Use my plan")
  function hideMarkSheet() {
    clearTimeout(markSheetTimer);
    $('mark-sheet').hidden = true;
  }
  function mark() {
    if (!lastSnapshot || !lastSnapshot.capturing) return;
    lastMarkId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    send({ type: 'mark', id: lastMarkId, tag: 'mark' });
    const p = lastSnapshot.player;
    setText($('mark-where'), p ? `lap ${p.currentLapNum}, ${(p.lapDistance / 1000).toFixed(2)} km` : '');
    $('mark').classList.add('is-flash');
    setTimeout(() => $('mark').classList.remove('is-flash'), 400);
    $('mark-sheet').hidden = false;
    clearTimeout(markSheetTimer);
    markSheetTimer = setTimeout(hideMarkSheet, MARK_SHEET_MS);
  }
  $('mark').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    mark();
  });
  $('mark-sheet').addEventListener('pointerdown', (e) => {
    const { dataset } = /** @type {HTMLElement} */ (e.target);
    const tag = dataset && dataset.tag;
    if (!tag) return;
    e.preventDefault();
    send({ type: 'mark', id: lastMarkId, tag });
    hideMarkSheet();
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'm' || e.key === 'M') && !inField(e)) mark();
  });

  // ---------- Connection + waiting states ----------
  let lastMessageAt = 0;
  let socketOpen = false;

  function renderLink() {
    const fresh = socketOpen && Date.now() - lastMessageAt < STALE_AFTER_MS;
    const live = fresh && lastSnapshot && lastSnapshot.connected;
    const demo = live && lastSnapshot.source === 'demo';
    const link = $('link');
    link.classList.toggle('is-live', !!live && !demo);
    link.classList.toggle('is-demo', !!demo);
    // Packets lost between the game and the bridge (Wi-Fi from a console): calls run on less.
    const loss = live && lastSnapshot.feed && lastSnapshot.feed.lossPct >= LOSSY_FEED_PCT ? Math.round(lastSnapshot.feed.lossPct) : null;
    link.classList.toggle('is-lossy', loss != null);
    link.title = loss != null ? `${loss}% of telemetry packets lost in the last 10 s (${lastSnapshot.feed.rateHz} a second arriving). A wired connection or a closer router helps.` : 'Connection to the bridge';
    setText($('link-text'), !socketOpen ? 'Bridge offline' : !fresh ? 'Stalled' : demo ? (RECORDED ? 'Recorded demo' : 'Demo replay') : live ? (loss != null ? `Live · ${loss}% lost` : 'Live') : 'No telemetry');

    let title = null;
    let body = '';
    if (!socketOpen) {
      title = 'Bridge offline.';
      body = window.undercut ? 'Close Undercut and open it again.' : 'Make sure Undercut is running on the PC and this device is on the same network.';
    } else if (!lastSnapshot || !lastSnapshot.player) {
      const port = (lastSnapshot && lastSnapshot.udpPort) || 20777;
      const it = lastSnapshot && lastSnapshot.intake; // what reached the UDP port (src/udp/intake.js)
      title = 'No telemetry.';
      body = `In F1 26: Settings → Telemetry → UDP On, port ${port}, format 2025 or later - then get on track.`;
      if (it && it.error) {
        body = `Undercut could not listen on port ${port}: another program is using it. Close it, or pick a different UDP port in Settings and in the game.`;
      } else if (it && it.packets > 0 && it.format != null && it.format < 2025) {
        title = 'Telemetry is in an old format.';
        body = `The game is sending format ${it.format}. In F1 26: Settings → Telemetry → UDP Format, choose 2025 or later.`;
      } else if (it && it.packets > 0 && it.format != null) {
        title = 'Telemetry is arriving.';
        body = 'The game is sending data. Waiting for a session: get on track.';
      }
    } else if (!lastSnapshot.connected) {
      title = 'Telemetry paused.';
      body = 'Nothing from the game for a few seconds - paused, in a menu, or the session ended. Showing the last data.';
    }
    // Home, Connect and Library say it themselves, in full.
    $('status-banner').hidden = !title || standalone(currentId);
    if (title) {
      setText($('status-title'), title);
      setText($('status-body'), body);
    }
  }

  // A new call is read out by a screen reader; its live numbers ticking are not.
  let announcedAction = null;
  function announceCall(strategy) {
    const call = strategy && strategy.call;
    if (!call || call.action === announcedAction) return;
    announcedAction = call.action;
    setText($('call-announcer'), `${call.action}: ${call.reason}`);
  }

  let lastDebrief = null;
  let lastOutline = null;
  // In the Windows app the window sits beside the game: with "easy on the game" (desktop.js sets
  // RaceTuning.drawMinMs) it is drawn at most every 250 ms. The voice, the calls and the auto-switch
  // still see every snapshot. A phone or a browser draws them all.
  let lastDrawAt = 0;
  const DRAWN = new Set(['topbar', 'toasts', 'widgets', 'link']);
  function render(s) {
    // The debrief arrives once a second; other snapshots reuse the last one.
    if (s.debrief) lastDebrief = s.debrief;
    else s.debrief = lastDebrief;
    // The map's outline rides once a second; keep it for this track between those.
    if (s.map) {
      if (s.map.outline) lastOutline = { trackId: s.map.trackId, outline: s.map.outline, loss: s.map.loss };
      else if (lastOutline && lastOutline.trackId === s.map.trackId) Object.assign(s.map, { outline: lastOutline.outline, loss: lastOutline.loss });
    }
    lastSnapshot = s;
    lastMessageAt = Date.now();
    s.nearby = s.nearby || [];
    $('mark').hidden = !s.capturing;
    // Each step on its own: one failure must not stop the screen or the voice
    // for the rest of the race.
    /** @type {[string, () => void][]} */
    const steps = [
      ['topbar', () => renderTopbar(s)],
      ['toasts', () => renderRadio(s.insights || [])],
      ['mode', () => updateMode(s)],
      ['tabs', () => updateTabGate(s)],
      ['setup', () => maybeSetup(s)],
      ['voice', () => voiceInsights(s.insights || [], s.strategy)],
      ['spotter', () => voiceSpotter(s.spotter)],
      ['announce', () => announceCall(s.strategy)],
      ['widgets', () => updateWidgets(s)],
      ['auto', () => { applyFocus(s); renderAutoChip(); }],
      ['link', renderLink],
    ];
    // Hidden (minimized, behind the game, a locked tablet): only the voice runs. Drawing a screen
    // nobody sees cost the PC as much as everything else together (docs/performance.md).
    const hidden = document.visibilityState === 'hidden';
    const drawMin = (window.RaceTuning && window.RaceTuning.drawMinMs) || 0;
    const drawNow = Date.now() - lastDrawAt >= drawMin;
    if (drawNow && !hidden) lastDrawAt = Date.now();
    for (const [name, step] of steps) {
      if (hidden && name !== 'voice') continue;
      if (!drawNow && DRAWN.has(name)) continue;
      try {
        step();
      } catch (err) {
        console.error(`render step ${name} failed`, err);
      }
    }
  }

  // A connection can stay "open" while delivering nothing (a tablet waking
  // from sleep, a backgrounded tab). The bridge sends 10 snapshots a second,
  // so 6 s of silence means the link is dead: drop it and reconnect.
  const DEAD_LINK_MS = 6000;
  setInterval(() => {
    if (socketOpen && activeSocket && Date.now() - lastMessageAt > DEAD_LINK_MS) {
      const dead = activeSocket;
      dead.onclose = dead.onmessage = dead.onerror = null;
      try { dead.close(); } catch (_) { /* already gone */ }
      socketOpen = false;
      renderLink();
      connect();
    }
  }, 2000);

  // Back in view: draw the latest race straight away, not at the next snapshot.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && lastSnapshot) render(lastSnapshot); });

  let retryMs = 500;
  function connect() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
    activeSocket = ws;
    lastMessageAt = Date.now(); // a fresh socket gets the full grace period
    ws.onopen = () => {
      socketOpen = true;
      retryMs = 500;
      renderLink();
    };
    ws.onmessage = (e) => {
      try {
        render(JSON.parse(e.data));
      } catch (err) {
        console.error('Bad snapshot', err);
      }
    };
    ws.onclose = () => {
      socketOpen = false;
      renderLink();
      setTimeout(connect, retryMs);
      retryMs = Math.min(5000, retryMs * 2);
    };
    ws.onerror = () => ws.close();
  }

  // Plays the recording on a loop, at the pace it was recorded.
  function playRecording() {
    const plan = document.createElement('script');
    plan.src = DEMO_DATA + 'race-plan.js';
    document.head.append(plan);
    const garage = fetch(DEMO_DATA + 'garage.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
    Promise.all([...[DEMO_DATA + 'snapshots.json', DEMO_DATA + 'debrief.json'].map((u) => fetch(u).then((r) => r.json())), garage])
      .then(([frames, debrief, grid]) => {
        recordedGarage = grid;
        socketOpen = true;
        let i = 0;
        const step = () => {
          const frame = frames[i];
          // The Garage screens show the grid before the start; the rest play the race.
          const onGarage = grid && (screens().find((x) => x.id === currentId) || {}).group === 'garage';
          render({ ...(onGarage ? grid : frame.s), updatedAtMs: Date.now(), debrief });
          // The website draws the track beside the dashboard, in step with it (site/track.json is keyed by frame).
          if (window.parent !== window) window.parent.postMessage({ type: 'frame', i }, location.origin);
          const last = i === frames.length - 1;
          setTimeout(step, last ? 2000 : frames[i + 1].t - frame.t);
          i = last ? 0 : i + 1;
        };
        step();
      })
      .catch(() => {
        setText($('status-title'), 'Demo data missing.');
        setText($('status-body'), 'Build it with npm run site.');
        $('status-banner').hidden = false;
      });
  }

  // The demo website's guide buttons drive this page when it's embedded.
  if (RECORDED) {
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || !e.data) return;
      if (e.data.type === 'show' && screens().some((x) => x.id === e.data.id)) showScreen(e.data.id);
      if (e.data.type === 'auto') {
        $('set-auto').checked = !!e.data.on;
        $('set-auto').dispatchEvent(new Event('change'));
      }
    });
  }

  renderTabs();
  renderScreen();
  setInterval(renderLink, 1000); // catches a silent stall between messages
  renderLink();
  if (RECORDED) playRecording();
  else connect();
})();
