// Driver profile: how you drive against the field, from every session in the race store. The desktop app's place; it
// draws what /api/profile (src/data/driverProfile.js) answers and decides nothing itself.
(function () {
  'use strict';

  const desk = window.RaceDesktop;
  const hasDesk = !!(desk && desk.placeFrame);
  const { widgets } = window.RaceWidgets;

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }

  const TYRE = { 16: 'Softs', 17: 'Mediums', 18: 'Hards', 7: 'Inters', 8: 'Wets' };
  const HABIT = { front_lock: 'Front locking', rear_lock: 'Rear locking', wheelspin: 'Wheelspin', understeer: 'Understeer' };
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const vsField = (pct) => (pct == null ? '–' : pct === 0 ? 'level with the field' : `${Math.abs(pct).toFixed(1)}% ${pct < 0 ? 'quicker' : 'slower'} than the field`);
  const signed = (pct) => (pct == null ? '–' : `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toFixed(2)}%`);

  function tile(label, value, note, mood) {
    return h('div', { class: `prf__tile${mood ? ` is-${mood}` : ''}` }, h('span', { class: 'prf__tile-label' }, label), h('b', {}, value), note ? h('span', { class: 'prf__tile-note' }, note) : null);
  }

  function draw(p) {
    if (!p || p.error) return [h('p', { class: 'ana__empty' }, (p && p.error) || 'Couldn\'t reach the bridge.')];
    if (!p.races) return [h('p', { class: 'ana__empty' }, 'No races in the race store yet. Race once and the profile starts.')];
    const over = (n) => `over ${plural(n, 'race')}`;
    const tyre = [...p.tyres.byCompound].sort((a, b) => b.races - a.races)[0];
    const st = p.starts;
    const tiles = h('div', { class: 'prf__tiles' },
      tile('Race pace', vsField(p.pace.vsFieldPct), p.pace.races ? over(p.pace.races) : 'no clean race laps yet', p.pace.vsFieldPct < 0 ? 'good' : p.pace.vsFieldPct > 0 ? 'act' : null),
      tile('Consistency', p.consistency.yourSpreadPct == null ? '–' : `${p.consistency.yourSpreadPct.toFixed(1)}% spread`, p.consistency.fieldSpreadPct == null ? null : `the AI's ${p.consistency.fieldSpreadPct.toFixed(1)}%, ${over(p.consistency.races)}`),
      tile('Tyre wear', tyre ? `${tyre.yourWearPerLap}% a lap` : '–', tyre ? `${TYRE[tyre.compound] || 'Tyres'}: the AI's ${tyre.fieldWearPerLap}%, ${over(tyre.races)}` : null),
      tile('Starts', st ? `${plural(Math.abs(st.avgGained), 'place')} ${st.avgGained < 0 ? 'lost' : 'gained'}` : '–', st ? `on lap 1, on average ${over(st.races)}` : null),
      tile('Passes', `${p.racecraft.passesMade} made, ${p.racecraft.passesLost} lost`, `${over(p.racecraft.races)}, not counting lap 1 or stops`));
    const list = (cls, title, items) => h('section', { class: `prf__list ${cls}` }, h('h3', {}, title), h('ul', {}, items.map((x) => h('li', {}, x))));
    const lines = h('div', { class: 'prf__lines' }, p.races < 2
      ? h('p', { class: 'pace__note' }, 'Two races needed for strengths and things to work on.')
      : [list('prf__strengths', 'Strengths', p.strengths.length ? p.strengths : ['Nothing stands out yet.']), list('prf__workon', 'Work on', p.workOn.length ? p.workOn : ['Nothing stands out yet.'])]);
    const tracks = p.pace.byTrack.length ? h('section', {}, h('h3', {}, 'Race pace by track'),
      h('table', { class: 'tbl trd__table prf__tracks' },
        h('thead', {}, h('tr', {}, ['Track', 'Races', 'Against the field'].map((x, i) => h('th', { class: i ? 'num' : null }, x)))),
        h('tbody', {}, p.pace.byTrack.map((t) => h('tr', {}, h('td', {}, t.track), h('td', { class: 'num' }, String(t.races)), h('td', { class: `num ${t.vsFieldPct < 0 ? 'lvl__gained' : t.vsFieldPct > 0 ? 'lvl__lost' : ''}` }, signed(t.vsFieldPct)))))),
      h('p', { class: 'pace__note' }, 'Your typical clean lap against the field\'s in the same races; minus is quicker.')) : null;
    const hb = p.habits;
    const habits = hb.laps ? h('section', {}, h('h3', {}, 'At the corners'),
      h('p', { class: 'pace__note' }, `Every 10 clean laps (${hb.laps} laps): ${Object.entries(hb.per10Laps).filter(([, n]) => n != null).map(([k, n]) => `${HABIT[k]} ${n.toFixed(1)}`).join(', ')}.`),
      hb.worstCorners.length ? h('ul', { class: 'lvl__notes' }, hb.worstCorners.map((c) => h('li', {}, `${HABIT[c.kind]} at ${c.track} ${(c.distanceM / 1000).toFixed(1)} km: ${plural(c.count, 'time')}`))) : null) : null;
    const wet = h('p', { class: 'pace__note' }, p.wet.vsFieldPct == null ? `In the wet: ${plural(p.wet.laps, 'clean lap')} so far, five needed for a figure.` : `In the wet: ${vsField(p.wet.vsFieldPct)}.`);
    return [tiles, lines, tracks, habits, wet].filter(Boolean);
  }

  widgets.profile = {
    title: 'Driver profile',
    description: 'How you drive against the field, from every race: pace, consistency, tyres, starts, passes and habits',
    tall: true,
    bare: true,
    mount(el) {
      const frame = hasDesk ? desk.placeFrame(el, 'Driver profile') : el;
      const root = h('div', { class: 'prf' }, h('p', { class: 'ana__empty' }, 'Reading every race…'));
      frame.replaceChildren(root);
      fetch('/api/profile')
        .then((r) => r.json())
        .then((p) => root.replaceChildren(...draw(p)), () => root.replaceChildren(...draw(null)));
      return () => {}; // read once when opened: the profile changes between races, not during one
    },
  };
})();
