// Vantage tabs: COCKPIT, FLEET, EMPIRE, TRADE and FACTIONS (MAP lives in map.js).
// map.js is a classic script loaded first, so its top-level state (save, live, fleet, galaxy, status)
// and helpers (liveFleet, stance, sectorModel, showSector, setHTML, esc, $) are shared with this one.
'use strict';

(() => {
  const TAB_NAMES = ['COCKPIT', 'FLEET', 'EMPIRE', 'TRADE', 'MISSIONS', 'STATION', 'FACTIONS', 'KEYS', 'MAP'];
  let tab = localStorage.getItem('vantage.tab');
  if (!TAB_NAMES.includes(tab)) tab = 'MAP';
  let radarKm = Number(localStorage.getItem('vantage.radarKm')) || 25;

  const fmt = (n) => Math.round(n).toLocaleString('en-GB');
  const pct = (n) => (Number.isFinite(n) ? Math.round(n) + '%' : '–');
  const clock = () => new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const sectorTitle = (m) => galaxy?.names?.[m] ?? m ?? '';
  const factionName = (id) => save?.factions?.find((f) => f.id === id)?.name ?? id;
  const hullClass = (h) => (!Number.isFinite(h) ? 'muted' : h < 35 ? 'red' : h < 70 ? 'amber' : 'teal');
  const hullColour = (h) => ({ red: RED, amber: AMBER, teal: TEAL, muted: MUTED })[hullClass(h)];

  /** The ship you're aboard: live, else where the save left you. */
  function myShip() {
    const s = live?.ship;
    const lf = liveFleet();
    const code = s?.code ?? (s && lf?.owned.find((o) => o.kind === 'ship' && o.name === s.name && o.sectorMacro === s.sectorMacro)?.code);
    const saved = save?.ships?.find((t) => (code ? t.code === code : t.id === save.playerIn));
    return { s, code: code ?? saved?.code, saved };
  }
  function mySector() {
    return live?.ship?.sectorMacro ?? save?.ships?.find((t) => t.id === save.playerIn)?.sectorMacro ?? null;
  }

  // ---- switching -----------------------------------------------------------

  // Tabs, cockpit pages and key banks the player turned off in Settings → Look and layout.
  const lookOf = () => window.vantageLook?.get() ?? { hiddenTabs: [], hiddenPages: [], hiddenBanks: [] };
  const tabShown = (n) => !lookOf().hiddenTabs.includes(n);
  function applyLook() {
    for (const b of document.querySelectorAll('.tab[data-tab]')) b.hidden = !tabShown(b.dataset.tab);
    if (!tabShown(tab)) return showTab(TAB_NAMES.find(tabShown) ?? 'MAP');
    renderTab();
  }

  function showTab(name) {
    if (!tabShown(name)) name = TAB_NAMES.find(tabShown) ?? 'MAP';
    tab = name;
    localStorage.setItem('vantage.tab', name);
    // In the desktop app: let the window take focus on KEYS, where you type; elsewhere leave X4 in front.
    window.vantageApp?.wantFocus(name === 'KEYS');
    for (const b of document.querySelectorAll('.tab[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
    for (const n of TAB_NAMES) $('page-' + n).hidden = n !== name;
    document.title = name === 'MAP' ? 'Vantage · Map' : 'Vantage · ' + name[0] + name.slice(1).toLowerCase();
    if (name === 'MAP') { window.dispatchEvent(new Event('resize')); render(); }
    renderTab();
  }

  // Text boxes outside KEYS and Settings (mission search, trade filters, amounts): the window takes the keyboard
  // only while you type in one, then hands it back to X4. Not number spinners' arrows or buttons: those need no keys.
  const TYPED = 'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]), textarea';
  const typingHere = (el) => el?.matches?.(TYPED) && !el.closest('#settings') && tab !== 'KEYS';
  document.addEventListener('pointerdown', (e) => {
    const el = e.target.closest?.(TYPED);
    if (typingHere(el)) { window.vantageApp?.wantFocus(true); setTimeout(() => el.focus(), 50); }
  }, true);
  document.addEventListener('focusout', (e) => {
    if (!typingHere(e.target)) return;
    setTimeout(() => {
      if (typingHere(document.activeElement) || !$('settings').hidden) return;
      window.vantageApp?.wantFocus(tab === 'KEYS');
    }, 0);
  });
  // Dropdowns outside KEYS and Settings: Windows can't open a native dropdown in a window that never takes focus,
  // so tapping one opens the deck's own list instead (no focus needed).
  let pickMenu = null;
  const closePick = () => { pickMenu?.remove(); pickMenu = null; };
  document.addEventListener('pointerdown', (e) => {
    if (pickMenu && !pickMenu.contains(e.target)) { const was = pickMenu.dataset.for; closePick(); if (e.target.closest?.('select')?.id === was) { e.preventDefault(); return; } }
    const sel = e.target.closest?.('select');
    if (!sel || sel.closest('#settings') || tab === 'KEYS' || sel.disabled) return;
    e.preventDefault();
    const r = sel.getBoundingClientRect();
    pickMenu = document.createElement('div');
    pickMenu.className = 'pick-menu';
    pickMenu.dataset.for = sel.id;
    pickMenu.style.cssText = `left:${r.left}px;top:${r.bottom + 2}px;min-width:${r.width}px`;
    for (const o of sel.options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = o.textContent;
      if (o.value === sel.value) b.className = 'on';
      b.addEventListener('click', () => {
        closePick();
        if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      });
      pickMenu.append(b);
    }
    document.body.append(pickMenu);
  }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePick(); });

  // Enter or Escape in a text box: done typing, back to the game.
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === 'Escape') && typingHere(e.target)) e.target.blur();
  });

  /** Open the map on a sector, zoomed to a thing in it. */
  function goMap(macro, pos) {
    if (!macro) return;
    showTab('MAP');
    follow = false;
    $('follow').checked = false;
    showSector(macro, pos && Number.isFinite(pos.x) ? pos : undefined);
  }

  // ---- event log (runs whatever tab is open) ---------------------------------

  const log = [];
  let seen = { sector: null, hull: null, shield: null, hostiles: new Map(), threats: new Map(), saveFile: null, linked: false, ownHull: new Map() };
  function note(msg, cls = '') {
    log.unshift({ t: clock(), msg, cls });
    if (log.length > 80) log.pop();
  }
  function watch() {
    const s = live?.ship;
    const now = Date.now();
    if (s && !seen.linked) { seen.linked = true; note(`Live link: you are in ${s.name}`, 'teal'); }
    if (s) {
      if (seen.sector && s.sectorMacro !== seen.sector) note(`Entered ${s.sector || sectorTitle(s.sectorMacro)}`, 'blue');
      seen.sector = s.sectorMacro;
      if (Number.isFinite(seen.hull) && s.hull < seen.hull - 0.5) note(`Hull hit: ${pct(s.hull)}`, s.hull < 50 ? 'red' : 'amber');
      if (Number.isFinite(seen.shield) && seen.shield > 0 && s.shield <= 0) note('Shields down', 'red');
      seen.hull = s.hull; seen.shield = s.shield;
      for (const h of live.hostiles ?? []) {
        const key = `${h.name}|${h.owner}`;
        const last = seen.hostiles.get(key);
        if (!last || now - last.at > 60000) note(`Enemy ${h.name} (${factionName(h.owner)}) at ${km(h.dist)} km`, h.dist < 10000 ? 'red' : 'amber');
        else if (last.dist >= 10000 && h.dist < 10000) note(`Enemy ${h.name} within 10 km`, 'red');
        seen.hostiles.set(key, { at: now, dist: h.dist });
      }
    }
    const lf = liveFleet();
    if (lf && lf.at !== seen.fleetAt) {
      seen.fleetAt = lf.at;
      const names = ownedBy(lf);
      const flying = myShip().code;
      for (const t of lf.threats) {
        if (t.near === flying) continue;
        const key = `${t.near}|${t.name}`;
        if (!seen.threats.has(key) || now - seen.threats.get(key) > 60000) {
          const o = names.get(t.near);
          note(`${o?.name || t.near}: enemy ${t.name} at ${km(t.dist)} km`, 'red');
        }
        seen.threats.set(key, now);
      }
      for (const o of lf.owned) {
        const before = seen.ownHull.get(o.code);
        if (Number.isFinite(before) && o.hull < before - 0.5 && o.code !== flying) note(`${o.name || o.code} hull ${pct(o.hull)}`, o.hull < 50 ? 'red' : 'amber');
        seen.ownHull.set(o.code, o.hull);
      }
    }
    if (status.saveFile && status.save === 'ready' && status.saveFile !== seen.saveFile) {
      if (seen.saveFile) note(`Game saved · ${status.saveFile}`, '');
      seen.saveFile = status.saveFile;
    }
    // Forget enemies not seen for 2 minutes.
    for (const [k, v] of seen.hostiles) if (now - v.at > 120000) seen.hostiles.delete(k);
  }

  // ---- COCKPIT -------------------------------------------------------------

  function bar(label, value, colour) {
    const w = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
    return `<div class="bar-row"><div class="top"><span class="lbl">${label}</span><span class="num" style="font-size:14px">${pct(value)}</span></div>
      <div class="meter"><i style="width:${w}%;background:${colour}"></i></div></div>`;
  }

  // The cockpit: three panels you flip through with ‹ ›, and banks of touch buttons that press your own X4 keys.

  /** Buttons on the deck: [label, kind, control id, how]. how: 'hold' keeps the key down while touched,
   *  'confirm' needs a one-second hold before it fires (for things you can't undo). */
  const BANKS = [
    ['FLIGHT', [
      ['TRAVEL', 'action', 'INPUT_ACTION_TOGGLE_TRAVEL_MODE'], ['SCAN', 'action', 'INPUT_ACTION_TOGGLE_SCAN_MODE'],
      ['LONG RANGE SCAN', 'action', 'INPUT_ACTION_TOGGLE_LONGRANGE_SCAN_MODE'], ['SETA', 'action', 'INPUT_ACTION_TOGGLE_SETA_MODE'],
      ['FLIGHT ASSIST', 'action', 'INPUT_ACTION_TOGGLE_FLIGHT_ASSIST'], ['AUTOPILOT', 'action', 'INPUT_ACTION_TOGGLE_AUTOPILOT'],
      ['STOP', 'action', 'INPUT_ACTION_STOP'], ['MATCH SPEED', 'state', 'INPUT_STATE_MATCH_SPEED', 'hold']]],
    ['COMBAT', [
      ['BOOST', 'state', 'INPUT_STATE_BOOST', 'hold'], ['TARGET ENEMY', 'action', 'INPUT_ACTION_TARGET_NEXT_ENEMY'],
      ['PREVIOUS TARGET', 'action', 'INPUT_ACTION_PREV_TARGET_ACTION'], ['NEXT TARGET', 'action', 'INPUT_ACTION_NEXT_TARGET_ACTION'],
      ['FLARES', 'action', 'INPUT_ACTION_DEPLOY_COUNTERMEASURE'], ['MOUSE STEERING', 'action', 'INPUT_ACTION_TOGGLEMOUSESTEERING']]],
    ['PRIMARY WEAPONS', [1, 2, 3, 4].map((n) => [`GROUP ${n}`, 'action', `INPUT_ACTION_SELECT_PRIMARY_WEAPONGROUP_${n}`])],
    ['SECONDARY WEAPONS', [1, 2, 3, 4].map((n) => [`GROUP ${n}`, 'action', `INPUT_ACTION_SELECT_SECONDARY_WEAPONGROUP_${n}`])],
    ['SHIP', [
      ['DOCK', 'action', 'INPUT_ACTION_DOCK_ACTION'], ['LOOT MAGNET', 'state', 'INPUT_STATE_LOOTMAGNET', 'hold'],
      ['INTERACT', 'state', 'INPUT_STATE_INTERACTION_MENU'], ['HUD', 'action', 'INPUT_ACTION_TOGGLE_HUD']]],
    ['DOCKED', [
      ['UNDOCK', 'action', 'INPUT_ACTION_UNDOCK'], ['GET UP', 'action', 'INPUT_ACTION_GET_UP'],
      ['SHIP INFO', 'action', 'INPUT_ACTION_OPEN_PLAYERSHIP_INFO'], ['DOCK MENU', 'state', 'INPUT_STATE_INTERACTION_MENU']]],
    ['MENUS', [
      ['MAP', 'action', 'INPUT_ACTION_OPEN_MAP'], ['SHIP INFO', 'action', 'INPUT_ACTION_OPEN_PLAYERSHIP_INFO'],
      ['MISSIONS', 'action', 'INPUT_ACTION_OPEN_MISSIONS'], ['PROPERTY', 'action', 'INPUT_ACTION_OPEN_PROPERTY_MENU']]],
    ['GAME', [
      ['QUICKSAVE', 'action', 'INPUT_ACTION_QUICKSAVE'], ['QUICKLOAD', 'action', 'INPUT_ACTION_QUICKLOAD', 'confirm'],
      ['SAVE MENU', 'action', 'INPUT_ACTION_SAVEGAMEMENU'], ['PAUSE', 'action', 'INPUT_ACTION_PAUSE']]]
  ];
  const DECK_IDS = new Set(BANKS.flatMap(([, list]) => list.map((b) => b[2])));

  // ---- key bindings (shared with the KEYS tab) ------------------------------

  let keys = null, keysAt = 0, keysLoading = false;
  async function loadKeys(force = false) {
    if (keysLoading || (!force && keys && Date.now() - keysAt < 30000)) return;
    keysLoading = true;
    try {
      const r = await fetch('/api/keys', { cache: 'no-store' });
      if (r.ok) { keys = await r.json(); keysAt = Date.now(); }
    } finally { keysLoading = false; }
    renderTab();
  }
  const controlOf = (kind, id) => keys?.controls.find((c) => c.kind === kind && c.id === id);
  const keyOf = (c) => c?.bindings.find((b) => b.source === 'KEYBOARD')?.label ?? '';

  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return r.json().catch(() => ({ result: 'error' }));
  }

  let toastTimer;
  function toast(msg, cls = 'amber') {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast ' + cls;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }
  const PRESS_SAYS = {
    nogame: "X4 isn't running.",
    nofocus: "Couldn't bring X4 to the front. Click X4 once, then try again.",
    unbound: 'No keyboard key for this yet. Set one in KEYS.',
    unsupported: 'Pressing keys needs Windows.',
    forbidden: 'Refused: presses must come from the deck page.'
  };
  async function press(btn, mode) {
    const { result } = await post('/api/press', { kind: btn.dataset.kind, id: btn.dataset.id, mode });
    if (result === 'ok') { if (mode !== 'down') { btn.classList.add('sent'); setTimeout(() => btn.classList.remove('sent'), 250); } }
    else toast(PRESS_SAYS[result] ?? `Couldn't press it (${result}).`, result === 'nogame' ? 'amber' : 'red');
  }

  // ---- panels ---------------------------------------------------------------

  const PAGES = ['SHIP', 'RADAR', 'ENEMIES', 'NEAR ME', 'FLEET', 'LOG'];
  let mfdPages = (() => {
    try { const v = JSON.parse(localStorage.getItem('vantage.mfd') ?? ''); if (Array.isArray(v) && v.length === 3) return v.map((n) => ((Number(n) % PAGES.length) + PAGES.length) % PAGES.length); } catch { /* default */ }
    return [0, 1, 2];
  })();
  const pageShown = (p) => !lookOf().hiddenPages.includes(p);
  /** n, or the next page from n in direction dir that's turned on. */
  function shownPage(n, dir) {
    for (let k = 0; k < PAGES.length; k++) {
      const m = (((n + dir * k) % PAGES.length) + PAGES.length) % PAGES.length;
      if (pageShown(PAGES[m])) return m;
    }
    return n;
  }

  function bar(label, value, colour) {
    const w = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0;
    return `<div class="bar-row"><div class="top"><span class="lbl">${label}</span><span class="num" style="font-size:14px">${pct(value)}</span></div>
      <div class="meter"><i style="width:${w}%;background:${colour}"></i></div></div>`;
  }
  const needLive = (what) => `<p class="muted">${status.live === 'missing' ? 'No game log. Start X4 with the Steam launch option -logfile debuglog.txt.' : `${what} needs live data from the game.`}</p>`;

  function pageShip() {
    const { s, saved } = myShip();
    if (!s) {
      return `<span class="lbl">You're aboard</span><span class="ck-name">${esc(saved ? saved.name || saved.code : '–')}</span>
        <span class="muted">${saved ? esc(`${saved.label} · ${saved.sector} · ${saved.status} (at last save)`) : ''}</span>${needLive('Speed, shield and hull')}`;
    }
    const where = [saved?.label, s.sector || sectorTitle(s.sectorMacro)].filter(Boolean).join(' · ');
    const src = live.fromFleet ? '<span class="chip amber" title="Restart X4 to load Vantage Link v7 for every-second updates">EVERY 3 S</span>' : status?.live === 'demo' ? '<span class="chip blue" title="A recorded session, while X4 isn\'t running">DEMO</span>' : '<span class="chip teal">LIVE</span>';
    // Your hold live from Vantage Link (every 3 s) when it's fresh, else as at the last save.
    const liveHold = window.vantageHold?.() ?? null;
    const items = liveHold ? liveHold.cargo : saved?.cargo ?? [];
    const cargo = items.length
      ? [...items].sort((x, y) => y.amount - x.amount).slice(0, 4).map((c) => `<div class="ck-row" style="justify-content:space-between"><span>${esc(c.name)}</span><span class="num" style="font-size:13px">${fmt(c.amount)}</span></div>`).join('')
      : `<span class="muted">${liveHold ? 'Hold empty.' : 'Hold empty at last save.'}</span>`;
    const cargoLbl = liveHold?.capacity ? `Cargo · ${fmt(liveHold.capacity - liveHold.free)} / ${fmt(liveHold.capacity)} m³` : liveHold ? 'Cargo' : 'Cargo at last save';
    return `<div class="ck-row" style="justify-content:space-between;align-items:flex-start">
        <div style="display:flex;flex-direction:column;gap:6px;min-width:0"><span class="ck-name">${esc(s.name)}</span><span class="muted">${esc(where)}</span></div>${src}</div>
      <div class="ck-row"><span class="ck-big">${Number.isFinite(s.speed) ? Math.round(s.speed) : '–'}</span><span class="lbl">m/s</span></div>
      ${bar('Shield', s.shield, BLUE)}${bar('Hull', s.hull, hullColour(s.hull))}
      <div class="grid3">
        <div><div class="lbl">Enemies</div><div class="num" style="color:${live.hostiles.length ? RED : TEAL}">${live.hostiles.length}</div></div>
        <div><div class="lbl">Friends</div><div class="num" style="color:${BLUE}">${(live.contacts ?? []).filter((c) => stance(c.owner) === 'friend').length}</div></div>
        <div><div class="lbl">Neutral</div><div class="num" style="color:${GREY}">${(live.contacts ?? []).filter((c) => stance(c.owner) !== 'friend').length}</div></div>
      </div>
      <span class="lbl">${cargoLbl}</span>${cargo}`;
  }

  function pageRadar(body) {
    const s = live?.ship;
    const seg = `<div class="radar-top"><span class="lbl">${esc(sectorTitle(s?.sectorMacro ?? mySector()).toUpperCase())}</span><span class="seg" role="group" aria-label="Radar range">${[10, 25, 50]
      .map((r) => `<button type="button" class="seg-b" data-range="${r}" aria-pressed="${r === radarKm}">${r} KM</button>`).join('')}</span></div>`;
    if (!s) return seg + needLive('The radar');
    // clientWidth/Height include the body's padding (16 px a side, 14 top and bottom); the svg must fit inside it.
    const w = Math.max(200, body.clientWidth - 32), h = Math.max(160, body.clientHeight - 28 - 44);
    return `${seg}<svg class="radar" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Radar round your ship, north up">${radarSvg(s, w, h)}</svg>`;
  }

  function pageEnemies() {
    const s = live?.ship;
    if (!s) return needLive('The enemy list');
    const list = live.hostiles ?? [];
    if (!list.length) return '<span style="font:700 20px var(--head);color:var(--teal)">NO ENEMIES WITHIN 50 KM</span>';
    const h = list[0];
    const dy = Number.isFinite(h.y) && Number.isFinite(s.y) ? (h.y - s.y) / 1000 : null;
    const within10 = list.filter((x) => x.dist < 10000).length;
    return `<div class="h"><span style="color:#FF9C90">NEAREST</span><span class="num" style="font-size:16px">${km(h.dist)} km</span></div>
      <span style="font:700 21px/1.15 var(--head);color:var(--bright)">${esc(h.name)}</span><span class="muted">${esc(factionName(h.owner))}</span>
      <div class="grid3">
        <div><div class="lbl">Class</div><div class="num">${esc(h.cls.replace('ship_', '').toUpperCase())}</div></div>
        <div><div class="lbl">Height</div><div class="num">${dy === null ? '–' : (dy >= 0 ? '+' : '') + dy.toFixed(1) + ' km'}</div></div>
        <div><div class="lbl">≤ 10 km / 50</div><div class="num" style="color:${within10 ? RED : AMBER}">${within10} / ${list.length}</div></div>
      </div>
      <ol class="list">${list.slice(1, 7).map((x) => `<li><button type="button" data-goto="${esc(s.sectorMacro)}" data-x="${x.x}" data-z="${x.z}"><span class="t">${esc(x.name)}</span><span class="d ${x.dist < 10000 ? 'red' : 'amber'}">${km(x.dist)} km</span><span class="s">${esc(factionName(x.owner))} · ${esc(x.cls.replace('ship_', '').toUpperCase())}</span></button></li>`).join('')}</ol>
      <button class="key" type="button" data-goto="${esc(s.sectorMacro)}" data-x="${h.x}" data-z="${h.z}">SHOW ON MAP</button>`;
  }

  function pageNear() {
    const s = live?.ship;
    if (!s) return needLive('Ships near you');
    const ct = live.contacts ?? [];
    if (!ct.length) return '<p class="muted">No other ships within 25 km.</p>';
    return `<ol class="list">${ct.slice(0, 14).map((c) => {
      const st = stance(c.owner);
      return `<li><button type="button" data-goto="${esc(s.sectorMacro)}" data-x="${c.x}" data-z="${c.z}"><span class="t">${esc(c.name)}</span><span class="d ${st === 'friend' ? 'blue' : 'grey'}">${km(c.dist)} km</span><span class="s">${esc(factionName(c.owner))} · ${st}</span></button></li>`;
    }).join('')}</ol>`;
  }

  function pageFleet() {
    const lf = liveFleet();
    if (!lf) return needLive('Your fleet\'s danger list');
    const by = ownedBy(lf);
    const flying = myShip().code;
    const ft = lf.threats.filter((t) => t.near !== flying);
    const owned = lf.owned.length;
    if (!ft.length) return `<span style="font:700 18px var(--head);color:var(--teal)">ALL ${owned} SAFE</span><p class="muted">No enemies within 50 km of your other ships and stations.</p>`;
    return `<ol class="list">${ft.slice(0, 14).map((t) => {
      const o = by.get(t.near);
      return `<li><button type="button" data-goto="${esc(o?.sectorMacro ?? '')}" data-x="${t.x}" data-z="${t.z}"><span class="t">${esc(o?.name || t.near)} ← ${esc(factionName(t.owner))}</span><span class="d ${t.dist < 10000 ? 'red' : 'amber'}">${km(t.dist)} km</span><span class="s">${esc(t.name)} · ${esc(o?.sector ?? '')}</span></button></li>`;
    }).join('')}</ol>`;
  }

  function pageLog() {
    return `<ol class="log">${log.length ? log.slice(0, 30).map((e) => `<li><time>${e.t}</time><span class="${e.cls}">${esc(e.msg)}</span></li>`).join('')
      : '<li class="empty">Nothing yet. Enemies, hits, sector changes and saves show here.</li>'}</ol>`;
  }

  function renderPanels() {
    const host = $('mfds');
    if (!host.children.length) {
      host.innerHTML = [0, 1, 2].map((i) => `<section class="card mfd" data-panel="${i}">
        <div class="mfd-head"><button type="button" class="mfd-nav" data-dir="-1" aria-label="Previous page">‹</button>
          <div class="mfd-title"><span class="mfd-name"></span><span class="mfd-dots"></span></div>
          <button type="button" class="mfd-nav" data-dir="1" aria-label="Next page">›</button></div>
        <div class="mfd-body"></div></section>`).join('');
    }
    for (const panel of host.children) {
      const i = Number(panel.dataset.panel);
      mfdPages[i] = shownPage(mfdPages[i], 1);
      const page = PAGES[mfdPages[i]];
      panel.querySelector('.mfd-name').textContent = page;
      setHTML(panel.querySelector('.mfd-dots'), PAGES.map((p, n) => (pageShown(p) ? `<i class="${n === mfdPages[i] ? 'on' : ''}"></i>` : '')).join(''));
      const body = panel.querySelector('.mfd-body');
      const html = page === 'SHIP' ? pageShip() : page === 'RADAR' ? pageRadar(body) : page === 'ENEMIES' ? pageEnemies()
        : page === 'NEAR ME' ? pageNear() : page === 'FLEET' ? pageFleet() : pageLog();
      setHTML(body, html);
      panel.classList.toggle('alert', page === 'ENEMIES' && (live?.hostiles ?? []).some((h) => h.dist < 10000));
    }
  }

  function renderBanks() {
    if (!keys) void loadKeys();
    const host = $('banks');
    setHTML(host, BANKS.filter(([title]) => !lookOf().hiddenBanks.includes(title)).map(([title, list]) => `<section class="bank"><div class="bank-title">${title}</div><div class="bank-keys">${list.map(([label, kind, id, how]) => {
      const c = controlOf(kind, id);
      const k = keyOf(c);
      const tip = `${c?.name ?? id}${k ? ' · ' + k : ' · no key'}${how === 'hold' ? ' · hold' : how === 'confirm' ? ' · hold for a second' : ''}`;
      return `<button type="button" class="deck-key${how ? ' ' + how : ''}" data-kind="${kind}" data-id="${id}" data-how="${how ?? ''}" title="${esc(tip)}"${keys && !k ? ' disabled' : ''}>
        <span>${label}</span><small>${keys ? esc(k || 'NO KEY') : '…'}</small><i class="fill"></i></button>`;
    }).join('')}</div></section>`).join(''));
  }

  function renderCockpit() {
    renderPanels();
    renderBanks();
  }


  /** The radar's contents for an SVG of w × h pixels: you in the middle, north up. */
  function radarSvg(s, w, h) {
    const macro = s.sectorMacro;
    const cx = w / 2, cy = h / 2, R = Math.max(40, Math.min(w, h) / 2 - 22), scale = R / radarKm;
    const model = sectorModel(macro);
    const you = model.you ?? { x: s.x, z: s.z };
    const out = [];
    out.push(`<g fill="none" stroke="#1F2A36" stroke-width="1.5">${[1 / 3, 2 / 3, 1].map((f) => `<circle cx="${cx}" cy="${cy}" r="${R * f}"/>`).join('')}<path d="M${cx} ${cy - R}V${cy + R}M${cx - R} ${cy}H${cx + R}"/></g>`);
    for (const f of [1 / 3, 2 / 3, 1]) out.push(`<text x="${cx + 4}" y="${cy - R * f - 4}" fill="#56626F" font-family="Consolas" font-size="11">${Math.round(radarKm * f)} km</text>`);
    const labels = [];
    const items = model.objects.filter((o) => o.shape !== 'you').map((o) => {
      const dx = (o.pos.x - you.x) / 1000, dz = (o.pos.z - you.z) / 1000;
      return { o, dx, dz, d: Math.hypot(dx, dz) };
    }).sort((a, b) => b.d - a.d);
    for (const { o, dx, dz, d } of items) {
      let x = cx + dx * scale, y = cy - dz * scale;
      const outside = d > radarKm;
      if (outside) {
        if (o.shape !== 'gate' && o.shape !== 'enemy') continue;
        x = cx + (dx / d) * R; y = cy - (dz / d) * R; // pinned to the edge
      }
      const c = o.colour, op = outside ? ' opacity=".55"' : '';
      const tri = (r) => `<path d="M${x} ${y - r}L${x + r * 0.87} ${y + r * 0.6}L${x - r * 0.87} ${y + r * 0.6}Z" fill="${c}"${op}/>`;
      if (o.shape === 'enemy' || o.shape === 'enemyOld') out.push(tri(8));
      else if (o.shape === 'contact') out.push(tri(5));
      else if (o.shape === 'gate') out.push(`<path d="M${x} ${y - 7}L${x + 7} ${y}L${x} ${y + 7}L${x - 7} ${y}Z" fill="${AMBER}"${op}/>`);
      else if (o.shape === 'ownShip') out.push(`<circle cx="${x}" cy="${y}" r="5" fill="${TEAL}"/>`);
      else if (o.shape === 'ownStation') out.push(`<rect x="${x - 7}" y="${y - 7}" width="14" height="14" fill="none" stroke="${TEAL}" stroke-width="2.5"/>`);
      else {
        const stroke = o.outline ? ` stroke="${o.outline}" stroke-width="2"` : '';
        out.push(o.shape === 'defence'
          ? `<path d="M${x - 7} ${y}L${x - 3.5} ${y - 6}L${x + 3.5} ${y - 6}L${x + 7} ${y}L${x + 3.5} ${y + 6}L${x - 3.5} ${y + 6}Z" fill="${c}" fill-opacity=".8"${stroke}/>`
          : `<rect x="${x - 5}" y="${y - 5}" width="10" height="10" fill="${c}" fill-opacity=".8"${stroke}/>`);
      }
      const name = o.label || o.title?.split(' · ')[0] || '';
      if (o.shape === 'gate') labels.push({ x, y, text: o.label, colour: AMBER, pri: 1 });
      // The game's own distance is in 3D; prefer it to the flat one.
      else if (o.shape === 'enemy' && !outside) labels.push({ x, y, text: `${name} · ${(Number.isFinite(o.pos.dist) ? o.pos.dist / 1000 : d).toFixed(1)} km`, colour: '#FF9C90', pri: 3, d });
      else if ((o.shape === 'station' || o.shape === 'defence' || o.shape === 'ownStation' || o.shape === 'ownShip') && !outside) labels.push({ x, y, text: name, colour: o.shape.startsWith('own') ? TEAL : MUTED, pri: 2, d });
    }
    // Nearest enemies and stations get labels; skip ones that would overlap.
    labels.sort((a, b) => b.pri - a.pri || (a.d ?? 0) - (b.d ?? 0));
    const placed = [];
    for (const l of labels.slice(0, 18)) {
      const lx = l.x + 10, ly = l.y + 4;
      if (placed.some((p) => Math.abs(p.y - ly) < 14 && Math.abs(p.x - lx) < 150)) continue;
      placed.push({ x: lx, y: ly });
      out.push(`<text x="${lx}" y="${ly}" fill="${l.colour}" font-family="Bahnschrift" font-size="13" paint-order="stroke" stroke="#111821" stroke-width="3">${esc(l.text)}</text>`);
    }
    out.push(`<path d="M${cx} ${cy - 11}L${cx + 8} ${cy + 9}L${cx} ${cy + 4}L${cx - 8} ${cy + 9}Z" fill="${TEAL}"/>`);
    return out.join('');
  }

  // ---- FLEET ---------------------------------------------------------------

  // Fleet orders (Vantage Link v13): X4's own orders, given to the ship as the map's right-click menu gives them.
  const FLEET_ORDERS = [
    ['WITH YOU', [['defend', 'Join my fleet · defend me'], ['attack', 'Join my fleet · attack with me'], ['come', 'Come to me and wait']]],
    ['WHERE IT IS', [['stop', 'Stop and wait'], ['patrol', 'Patrol this sector'], ['fight', 'Attack targets in range'], ['explore', 'Explore'],
      ['offers', 'Update trade offers'], ['collect', 'Collect drops'], ['rescue', 'Rescue people in range']]]
  ];
  const ORDER_NAMES = new Map(FLEET_ORDERS.flatMap(([, list]) => list));
  const ORDER_SAYS = { nopilot: 'No captain: hire one for this ship first', notfound: 'SHIP NOT FOUND', noship: 'YOU\'RE NOT IN A SHIP', self: 'THAT\'S YOUR SHIP', unknown: 'Load your save again: the game has an older Vantage Link', bad: 'COULDN\'T SEND' };
  const orderSaid = new Map(); // ship code -> { text, cls, at }; shown for 2 minutes, then the Doing column says it
  const orderSent = new Map(); // seq -> { code, what }
  const say = (code, text, cls) => orderSaid.set(code, { text, cls, at: Date.now() });

  async function sendOrder(code, what) {
    const r = await (await fetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ verb: 'order', id: code, what }) })).json().catch(() => ({ result: 'error' }));
    if (r.result === 'sent') { orderSent.set(r.seq, { code, what }); say(code, `${ORDER_NAMES.get(what)} · sent…`, 'amber'); }
    else say(code, r.result === 'notlive' ? 'Game not live' : r.result === 'blocked' ? 'Blocked by X4 (Protected UI Mode)' : 'Couldn\'t send', 'red');
    renderTab();
  }

  function openOrders(btn) {
    const code = btn.dataset.orders;
    const lo = liveFleet()?.owned.find((o) => o.code === code);
    closePick();
    pickMenu = document.createElement('div');
    pickMenu.className = 'pick-menu order-menu';
    const head = document.createElement('div');
    head.className = 'om-head';
    head.textContent = `Orders for ${btn.dataset.label}`;
    pickMenu.append(head);
    if (cmds && !cmds.ok) {
      const w = document.createElement('div');
      w.className = 'om-note';
      w.textContent = 'X4 is blocking the deck\'s commands: turn Protected UI Mode off in X4 (Settings → Extensions), then restart X4.';
      pickMenu.append(w);
    } else if (!isLive()) {
      const w = document.createElement('div');
      w.className = 'om-note';
      w.textContent = 'Orders need the game running with Vantage Link.';
      pickMenu.append(w);
    }
    if (lo?.pilot === false) {
      const w = document.createElement('div');
      w.className = 'om-note';
      w.textContent = 'This ship has no captain, so it can\'t carry out orders. Hire one for it in game first (a station\'s crew or the Acquire Captain mission).';
      pickMenu.append(w);
    }
    const groups = lo?.commander ? [...FLEET_ORDERS, ['FLEET', [['leave', lo.commanderCode === myShip().code ? 'Leave my fleet' : `Leave ${lo.commander}'s fleet`]]]] : FLEET_ORDERS;
    for (const [title, list] of groups) {
      const h = document.createElement('div');
      h.className = 'om-group';
      h.textContent = title;
      pickMenu.append(h);
      for (const [what, text] of list) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.addEventListener('click', () => { closePick(); void sendOrder(code, what); });
        pickMenu.append(b);
      }
    }
    document.body.append(pickMenu);
    const r = btn.getBoundingClientRect(), m = pickMenu.getBoundingClientRect();
    pickMenu.style.left = `${Math.max(8, Math.min(r.right - m.width, innerWidth - m.width - 8))}px`;
    pickMenu.style.top = `${r.bottom + 2 + m.height > innerHeight - 8 ? Math.max(8, r.top - 2 - m.height) : r.bottom + 2}px`;
  }

  function renderFleet() {
    const lf = liveFleet();
    const liveOwned = lf ? new Map(lf.owned.map((o) => [o.code, o])) : new Map();
    const danger = lf ? new Set(lf.threats.map((t) => t.near)) : new Set((save?.threats ?? []).map((t) => [...(save?.ships ?? []), ...(save?.stations ?? [])].find((x) => x.id === t.near)?.code));
    const ships = save?.ships ?? [];
    const flying = myShip().code;
    const stats = [
      ['Ships', ships.length, ''],
      ['Stations', save?.stations?.length ?? 0, ''],
      ['Credits', save ? fmt(save.player.money) : '–', 'amber'],
      [lf ? 'Enemy near · live' : 'Enemy near · at last save', [...danger].filter(Boolean).length, [...danger].some(Boolean) ? 'red' : 'teal']
    ];
    setHTML($('fleet-stats'), stats.map(([l, v, c]) => `<div><span class="lbl">${l}</span><span class="num ${c}">${v}</span></div>`).join(''));
    setHTML($('fleet-rows'), ships.length
      ? ships.map((t) => {
          const lo = liveOwned.get(t.code);
          const sector = lo?.sectorMacro ?? t.sectorMacro;
          const you = t.code === flying || lo?.aboard;
          // v13 sends the ship's current order in the game's own words; before that, the save's.
          const doing = lo?.order || t.status || 'Idle';
          const chip = you ? '<span class="chip teal">YOU</span>'
            : lo?.pilot === false ? '<span class="chip red">NO CAPTAIN</span>'
            : danger.has(t.code) ? '<span class="chip red">ENEMY NEAR</span>'
            : `<span class="chip ${/dock/i.test(doing) ? 'amber' : 'blue'}">${esc(doing.toUpperCase())}</span>`;
          const said = Date.now() - (orderSaid.get(t.code)?.at ?? 0) < 120_000 ? orderSaid.get(t.code) : null;
          const withYou = lo?.commanderCode && lo.commanderCode === flying;
          const cargo = t.cargo.length ? `${fmt(t.cargo.reduce((a, c) => a + c.amount, 0))}<div class="sub">${esc(t.cargo[0].name)}${t.cargo.length > 1 ? ` +${t.cargo.length - 1}` : ''}</div>` : '<span class="muted">–</span>';
          const pos = lo ? { x: lo.x, z: lo.z } : t.pos;
          return `<tr data-sector="${esc(sector)}" data-x="${pos?.x ?? ''}" data-z="${pos?.z ?? ''}">
            <td><div class="name">${esc(lo?.name || t.name || t.code)}</div>${lo?.name || t.name ? `<div class="sub">${esc(t.code)}</div>` : ''}</td>
            <td class="muted">${esc(t.label)}</td>
            <td>${chip}${lo?.commander ? `<div class="sub">${withYou ? 'in your fleet' : `under ${esc(lo.commander)}`}</div>` : ''}${t.dockedAtName ? `<div class="sub">at ${esc(t.dockedAtName)}</div>` : ''}${said ? `<div class="sub ${said.cls}">${esc(said.text)}</div>` : ''}</td>
            <td>${esc(lo?.sector || sectorTitle(sector))}</td>
            <td class="n">${cargo}</td>
            <td class="r n ${hullClass(lo?.hull)}">${pct(lo?.hull)}</td>
            <td class="r n">${pct(lo?.shield)}</td>
            <td class="r">${you ? '' : `<button class="key order-btn" type="button" data-orders="${esc(t.code)}" data-label="${esc(lo?.name || t.name || t.code)}">ORDERS</button>`}</td></tr>`;
        }).join('')
      : `<tr><td colspan="8" class="muted">${save ? 'No ships yet.' : noSaveText()}</td></tr>`);
  }

  // ---- EMPIRE --------------------------------------------------------------

  const stationInfo = new Map(); // code -> /api/station reply, or 'loading'
  function moduleKind(m) {
    m = m.toLowerCase();
    if (m.startsWith('prod_')) return 'Production';
    if (m.startsWith('storage_')) return 'Storage';
    if (/^(dock|pier)/.test(m)) return 'Dock';
    if (m.startsWith('hab_')) return 'Habitation';
    if (/^defen[cs]e/.test(m)) return 'Defence';
    if (/^(struct|conn)/.test(m)) return 'Connection';
    if (m.startsWith('buildmodule')) return 'Build';
    if (/^(proc|processing)_/.test(m)) return 'Processing';
    if (m.startsWith('welfare')) return 'Welfare';
    if (m.startsWith('landmarks_player_hq')) return 'Headquarters';
    if (/^(radar|dish)/.test(m)) return 'Radar';
    return 'Other';
  }

  function renderEmpire() {
    const stations = save?.stations ?? [];
    const lf = liveFleet();
    const liveOwned = lf ? new Map(lf.owned.map((o) => [o.code, o])) : new Map();
    const threats = lf ? lf.threats : [];
    if (!stations.length) { setHTML($('stations'), `<section class="card"><span class="muted">${save ? 'You own no stations yet.' : noSaveText()}</span></section>`); return; }
    setHTML($('stations'), stations.map((st) => {
      const lo = liveOwned.get(st.code);
      const near = threats.filter((t) => t.near === st.code);
      const badge = near.length ? `<span class="chip red">${near.length} ENEMY NEAR</span>`
        : lo && lo.hull < 100 ? `<span class="chip amber">HULL ${pct(lo.hull)}</span>`
        : `<span class="chip teal">${lo ? 'SAFE' : 'AT LAST SAVE'}</span>`;
      const max = Math.max(1, ...st.cargo.map((c) => c.amount));
      const wares = st.cargo.length
        ? st.cargo.slice(0, 10).map((c) => `<div class="ware-row"><span>${esc(c.name)}</span><div class="meter"><i style="width:${(c.amount / max) * 100}%;background:${TEAL}"></i></div><span class="num">${fmt(c.amount)}</span></div>`).join('')
        : '<span class="muted">Storage empty at last save.</span>';
      let info = stationInfo.get(st.code);
      if (!info) { stationInfo.set(st.code, 'loading'); fetch(`/api/station/${encodeURIComponent(st.code)}`).then((r) => (r.ok ? r.json() : null)).then((j) => { stationInfo.set(st.code, j ?? 'none'); renderTab(); }); }
      let mods = '';
      if (info && typeof info === 'object') {
        const count = new Map();
        for (const m of info.modules) count.set(moduleKind(m), (count.get(moduleKind(m)) ?? 0) + 1);
        mods = `<span class="lbl">Modules · ${info.modules.length}</span><div class="mods">${[...count].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span><b>${n}</b>${k}</span>`).join('')}</div>`;
      }
      return `<section class="card st-card">
        <div class="st-head"><div style="display:flex;flex-direction:column;gap:6px;min-width:0"><span class="lbl">${esc(st.label)}</span>
          <span class="ck-name">${esc(lo?.name || st.name || st.code)}</span><span class="muted">${esc(st.code)} · ${esc(lo?.sector || st.sector)}</span></div>${badge}</div>
        ${near.length ? `<div class="muted" style="color:#FF9C90">${near.slice(0, 4).map((t) => `${esc(t.name)} · ${km(t.dist)} km`).join('<br>')}</div>` : ''}
        ${mods}
        <span class="lbl">Storage</span>${wares}
        <div><button class="key" type="button" data-sector="${esc(lo?.sectorMacro ?? st.sectorMacro)}" data-x="${lo?.x ?? st.pos?.x ?? ''}" data-z="${lo?.z ?? st.pos?.z ?? ''}">SHOW ON MAP</button></div>
      </section>`;
    }).join(''));
  }

  // ---- TRADE ---------------------------------------------------------------

  let trade = null, tradeFor = null, tradeLoading = false;
  const SHORT = { argon: 'ARG', antigone: 'ANT', hatikvah: 'HAT', teladi: 'TEL', ministry: 'MIN', scaleplate: 'SCA', paranid: 'PAR', holyorder: 'HOP',
    split: 'ZYA', freesplit: 'FRF', fallensplit: 'FAF', court: 'CUR', terran: 'TER', pioneers: 'SEG', boron: 'BOR', buccaneers: 'BUC', loanshark: 'VIG',
    scavenger: 'RIP', alliance: 'ALI', trinity: 'TRI', player: 'YOU' };

  async function loadTrade() {
    if (!save || tradeLoading || tradeFor === save.file + save.savedAt) return;
    tradeLoading = true;
    try {
      const r = await fetch('/api/trade', { cache: 'no-store' });
      const j = r.ok ? await r.json() : null;
      if (j) {
        // What each station mostly sells names it: "TEL Smart Chips Factory".
        const product = new Map();
        for (const o of j.offers) if (o.kind === 'sell') {
          const p = product.get(o.station);
          if (!p || o.amount > p.amount) product.set(o.station, o);
        }
        j.nameOf = (code) => {
          const st = j.stations[code];
          const p = product.get(code);
          return `${SHORT[st.owner] ?? st.owner.slice(0, 3).toUpperCase()} ${st.kind === 'Factory' && p ? p.wareName + ' ' : ''}${st.kind}`;
        };
        trade = j;
        tradeFor = save.file + save.savedAt;
      }
    } finally { tradeLoading = false; }
    renderTab();
  }

  /** Jumps between sectors over gates and highways, from one sector to all (cached). */
  const hopCache = new Map();
  function hopsFrom(from) {
    if (hopCache.has(from)) return hopCache.get(from);
    const adj = new Map();
    for (const l of galaxy?.links ?? []) {
      if (!adj.has(l.a)) adj.set(l.a, []);
      if (!adj.has(l.b)) adj.set(l.b, []);
      adj.get(l.a).push(l.b); adj.get(l.b).push(l.a);
    }
    const dist = new Map([[from, 0]]);
    const queue = [from];
    while (queue.length) {
      const m = queue.shift();
      for (const n of adj.get(m) ?? []) if (!dist.has(n)) { dist.set(n, dist.get(m) + 1); queue.push(n); }
    }
    hopCache.set(from, dist);
    return dist;
  }
  const hops = (a, b) => (a === b ? 0 : hopsFrom(a).get(b) ?? Infinity);

  // Plot a route (X4's guidance) to a station (Vantage Link v15), as the map's "Plot course" does.
  let route = null; // { code, name, text, cls }
  async function plotRoute(code, name) {
    const r = await (await fetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ verb: 'route', id: code }) })).json().catch(() => ({ result: 'error' }));
    route = r.result === 'sent' ? { code, name, text: code === 'none' ? 'Clearing…' : 'Plotting…', cls: 'amber' }
      : { code, name, text: r.result === 'notlive' ? 'Game not live' : r.result === 'blocked' ? 'Blocked by X4 (Protected UI Mode)' : 'Couldn\'t send', cls: 'red' };
    renderTab();
  }
  function renderRouteBar() {
    const bar = $('route-bar');
    bar.hidden = !route || route.code === 'none' && route.cls === 'teal';
    if (bar.hidden) return;
    setHTML(bar, `<span class="lbl">ROUTE</span><span class="name">${esc(route.name || route.code)}</span><span class="${route.cls}">${esc(route.text)}</span>
      ${route.cls === 'teal' ? '<button class="key" type="button" data-route="none">CLEAR ROUTE</button>' : ''}`);
  }

  function renderTrade() {
    renderRouteBar();
    if (!trade || tradeFor !== save?.file + save?.savedAt) {
      void loadTrade();
      if (!trade) { setHTML($('trade-rows'), `<tr><td colspan="8" class="muted">${save ? 'Reading trade offers…' : noSaveText()}</td></tr>`); return; }
    }
    const maxJumps = Number($('trade-jumps').value);
    const fromHere = $('trade-from').value === 'here';
    const withEnemy = $('trade-enemy').checked;
    const wareQ = $('trade-ware').value.trim().toLowerCase();
    const here = mySector();
    const ok = (o) => withEnemy || o.owner === 'player' || stance(o.owner) !== 'enemy';
    const enemyOffers = trade.offers.filter((o) => !ok(o)).length;
    const byWare = new Map();
    for (const o of trade.offers) {
      if (!ok(o) || (wareQ && !o.wareName.toLowerCase().includes(wareQ))) continue;
      if (!byWare.has(o.ware)) byWare.set(o.ware, { sells: [], buys: [] });
      byWare.get(o.ware)[o.kind === 'sell' ? 'sells' : 'buys'].push(o);
    }
    const runs = [];
    for (const { sells, buys } of byWare.values()) {
      const s8 = sells.filter((s) => !fromHere || (here && hops(here, s.sectorMacro) <= 3)).sort((a, b) => a.price - b.price).slice(0, 10);
      const b8 = buys.sort((a, b) => b.price - a.price).slice(0, 10);
      for (const s of s8) for (const b of b8) {
        if (b.price <= s.price || b.station === s.station) continue;
        const j = hops(s.sectorMacro, b.sectorMacro);
        if (j > maxJumps) continue;
        const units = Math.min(s.amount, b.amount);
        runs.push({ s, b, j, units, profit: units * (b.price - s.price) });
      }
    }
    runs.sort((x, y) => y.profit - x.profit);
    const where = (o) => {
      const on = route?.code === o.station && route.cls !== 'red';
      return `<div class="route-cell"><div><div>${esc(trade.nameOf(o.station))}</div><div class="sub">${esc(o.station)} · ${esc(sectorTitle(o.sectorMacro))}</div></div>
        <button class="key route-btn${on ? ' on' : ''}" type="button" data-route="${esc(o.station)}" data-label="${esc(trade.nameOf(o.station))}" title="Plot a route there in game">${on ? 'ROUTE ✓' : 'ROUTE'}</button></div>`;
    };
    const cr = (n) => n.toLocaleString('en-GB', { maximumFractionDigits: n < 100 ? 2 : 0 });
    setHTML($('trade-rows'), runs.length
      ? runs.slice(0, 60).map((r) => `<tr data-sector="${esc(r.s.sectorMacro)}">
          <td class="name">${esc(r.s.wareName)}</td><td>${where(r.s)}</td><td class="r n">${cr(r.s.price)}</td>
          <td>${where(r.b)}</td><td class="r n">${cr(r.b.price)}</td><td class="r n">${fmt(r.units)}</td>
          <td class="r n">${Number.isFinite(r.j) ? r.j : '–'}</td><td class="r n teal">${fmt(r.profit)} Cr</td></tr>`).join('')
      : '<tr><td colspan="8" class="muted">No profitable runs with these filters.</td></tr>');
    const best = new Map();
    for (const r of runs) if (!best.has(r.s.ware)) best.set(r.s.ware, r);
    setHTML($('trade-wares'), [...best.values()].sort((a, b) => (b.b.price - b.s.price) / b.s.price - (a.b.price - a.s.price) / a.s.price).slice(0, 30).map((r) => {
      const m = (r.b.price - r.s.price) / r.s.price * 100;
      return `<li><button type="button" data-ware="${esc(r.s.wareName)}"><span class="t">${esc(r.s.wareName)}</span><span class="d teal">+${m.toFixed(0)}%</span><span class="s">${cr(r.s.price)} → ${cr(r.b.price)} Cr · ${Number.isFinite(r.j) ? r.j + ' jumps' : ''}</span></button></li>`;
    }).join('') || '<li class="empty">None.</li>');
    const stationsN = Object.keys(trade.stations).length;
    $('trade-when').textContent = `SAVE ${trade.saveFile.replace(/\.xml(\.gz)?$/, '').toUpperCase()}`;
    setHTML($('trade-summary'), `<h2 class="h">ABOUT THESE PRICES</h2>
      <div class="grid3"><div><div class="lbl">Offers</div><div class="num">${fmt(trade.offers.length)}</div></div>
      <div><div class="lbl">Stations</div><div class="num">${fmt(stationsN)}</div></div>
      <div><div class="lbl">Runs</div><div class="num teal">${fmt(runs.length)}</div></div></div>
      <p class="muted" style="margin:0">Buy and sell offers at stations in sectors you know, from your latest save, so they're as old as the save. Units are what the seller has and the buyer wants; your hold may take less. Jumps count gates and highways.</p>
      ${withEnemy ? '' : `<p class="muted" style="margin:0">${fmt(enemyOffers)} offers at stations of factions you're at −10 or worse with are left out: they may refuse you.</p>`}
      <p class="muted" style="margin:0">Tap a run to see its sector on the map.</p>`);
  }

  // ---- MISSIONS and STATION (Vantage Link v8) -------------------------------------------------------

  let missions = null, docked = null, hold = null;
  const openCards = new Set(); // mission and offer cards opened with a tap
  // Shared with map.js (credits in the header, cockpit cargo): the live hold while it's under 15 s old.
  window.vantageHold = () => (hold && Date.now() - hold.at < 15000 ? hold : null);
  /** Commands sent and waiting for the game: seq -> { verb, id, label }; and the last answers by offer id. */
  const sent = new Map(), answers = new Map();
  const isLive = () => status?.live === 'live';
  const NEED_V8 = 'Needs Vantage Link and the game running: install it from Settings → Game, then restart X4.';
  const SAYS = { ok: 'DONE', gone: 'OFFER GONE', noactor: 'CAN\'T ACCEPT HERE', notdocked: 'NOT DOCKED', noship: 'NOT IN A SHIP', noamount: 'NO AMOUNT', unknown: 'RELOAD YOUR SAVE (OLD LINK)' };
  const timeStr = (s) => !(s > 0) ? '' : s >= 3600 ? `${Math.floor(s / 3600)}h ${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}m` : `${Math.floor(s / 60)}m ${String(Math.floor(s % 60)).padStart(2, '0')}s`;
  // v12 sends the game's own faction name; before that, the save's (or the id).
  const facName = (x) => (x.faction === 'player' ? '' : x.factionName || factionName(x.faction));

  // Vantage Link v10 says whether it can read the deck's commands. X4's Protected UI Mode (on by default) stops it.
  let cmds = null;
  const CMDS_BLOCKED = `<div class="warnbox"><b>X4 is blocking commands from the deck.</b> You can see everything here, but to accept
    missions and trade from Vantage, X4's <b>Protected UI Mode</b> must be off: in X4, <b>Settings → Extensions</b>, turn
    <b>Protected UI Mode</b> off, then restart X4. (Mods that talk to other programs need the same.)</div>`;
  const cmdsBanner = () => (cmds && !cmds.ok ? CMDS_BLOCKED : '');

  async function command(verb, id, amount, label) {
    const r = await (await fetch('/api/command', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ verb, id, amount }) })).json().catch(() => ({ result: 'error' }));
    if (r.result === 'sent') { sent.set(r.seq, { verb, id, label }); answers.set(id, { text: 'SENT…', cls: 'amber' }); }
    else answers.set(id, { text: r.result === 'notlive' ? 'GAME NOT LIVE' : r.result === 'blocked' ? 'BLOCKED BY X4' : 'COULDN\'T SEND', cls: 'red' });
    renderTab();
  }

  function renderMissions() {
    const fresh = missions && Date.now() - missions.at < 15000;
    $('offers-note').textContent = fresh ? `${missions.offers.length} OFFERS · LIVE` : '';
    if (!missions) {
      setHTML($('offers'), `<p class="muted">${NEED_V8}</p>`);
      setHTML($('missions'), '<p class="muted">Your accepted missions show here, with their objectives and time left.</p>');
      return;
    }
    const q = $('offer-q').value.trim().toLowerCase();
    const offers = missions.offers.filter((o) => !q || [o.name, o.faction, facName(o), o.subtype, o.type, o.where, o.description].join(' ').toLowerCase().includes(q))
      .sort((a, b) => b.reward - a.reward);
    // Cards open with a tap: the full briefing, its steps, reward, difficulty, time, where it points.
    const caret = (id) => `<span class="mcaret">${openCards.has(id) ? '▾' : '▸'}</span>`;
    const facts = (pairs) => `<dl class="mfacts">${pairs.filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
    const stepList = (steps, at) => steps.length ? `<ol class="msteps">${steps.map((t, i) => `<li class="${at && i + 1 < at ? 'done' : at === i + 1 ? 'now' : ''}">${esc(t.replace(/^\d+\.\s*/, ''))}</li>`).join('')}</ol>` : '';
    setHTML($('offers'), cmdsBanner() + offers.map((o) => {
      const ans = answers.get(o.id), open = openCards.has(o.id);
      return `<article class="mcard${open ? ' open' : ''}" data-card="${esc(o.id)}">
        <div class="mtop"><b>${caret(o.id)}${esc(o.name)}</b><span class="n teal">${o.reward ? fmt(o.reward) + ' Cr' : esc(o.rewardText)}</span></div>
        <div class="sub">${esc(facName(o))} · ${esc(o.subtype || o.type)}${o.level ? ' · ' + esc(o.level) : ''}${o.where ? ' · ' + esc(o.where) : ''}${o.duration > 0 ? ' · offer ends in ' + timeStr(o.duration) : ''}</div>
        <p class="mdesc">${esc(o.description)}</p>
        ${open ? facts([['Reward', esc([o.reward ? fmt(o.reward) + ' Cr' : '', o.rewardText].filter(Boolean).join(' · '))], ['Difficulty', esc(o.level)], ['Time allowed', o.timeAllowed > 0 ? timeStr(o.timeAllowed) : ''], ['Where', esc(o.where)], ['Offered by', esc(facName(o))]]) + stepList(o.steps ?? [], 0) : ''}
        <div class="mact">${ans ? `<span class="chip ${ans.cls}">${esc(ans.text)}</span>` : ''}
          <button type="button" class="key" data-accept="${esc(o.id)}" data-label="${esc(o.name)}" ${isLive() ? '' : 'disabled'}>ACCEPT</button></div>
      </article>`;
    }).join('') || `<p class="muted">${q ? 'No offers match.' : 'No mission offers known right now. Offers show up as you fly near stations and ships that have them.'}</p>`);
    const ms = [...missions.missions].sort((a, b) => b.active - a.active);
    $('missions-note').textContent = `${ms.length} ACCEPTED`;
    setHTML($('missions'), ms.map((m) => {
      const ans = answers.get(m.id), open = openCards.has(m.id);
      return `<article class="mcard${m.active ? ' on' : ''}${open ? ' open' : ''}" data-card="${esc(m.id)}">
        <div class="mtop"><b>${caret(m.id)}${esc(m.name)}</b>${m.active ? '<span class="chip teal">ACTIVE</span>' : ''}</div>
        <div class="sub">${[facName(m), m.subtype || m.type].filter(Boolean).map(esc).join(' · ')}${m.reward ? ' · ' + fmt(m.reward) + ' Cr' : ''}${m.timeLeft > 0 ? ' · <span class="amber">' + timeStr(m.timeLeft) + ' left</span>' : ''}</div>
        ${m.objective ? `<p class="mobj">▸ ${esc(m.objective)}${m.progressMax > 0 ? ` <span class="n">${m.progress}/${m.progressMax}</span>` : ''}</p>` : ''}
        ${m.progressMax > 0 ? `<div class="mbar"><i style="width:${Math.min(100, m.progress / m.progressMax * 100)}%"></i></div>` : ''}
        ${open ? `<p class="mdesc full">${esc(m.description)}</p>` + facts([['Reward', esc([m.reward ? fmt(m.reward) + ' Cr' : '', m.rewardText].filter(Boolean).join(' · '))], ['Difficulty', esc(m.level)], ['Time left', m.timeLeft > 0 ? timeStr(m.timeLeft) : ''], ['Where', esc(m.where)], ['For', esc(facName(m))]]) + stepList(m.steps ?? [], m.step) : ''}
        <div class="mact">${ans ? `<span class="chip ${ans.cls}">${esc(ans.text)}</span>` : ''}
          ${m.active ? '' : `<button type="button" class="key" data-track="${esc(m.id)}" data-label="${esc(m.name)}" ${isLive() ? '' : 'disabled'}>TRACK</button>`}</div>
      </article>`;
    }).join('') || '<p class="muted">No accepted missions.</p>');
  }

  function renderStation() {
    const wares = docked?.station ? docked.wares : [];
    const inHold = new Map((hold?.cargo ?? []).map((c) => [c.ware, c.amount]));
    $('dock-title').textContent = docked?.station ? `DOCKED AT ${docked.name}` : 'DOCKED AT';
    $('dock-note').textContent = docked?.station ? `${docked.code} · ${factionName(docked.owner)}` : '';
    const msg = !docked ? NEED_V8 : !docked.station ? 'Not docked. Land at a station to see what it trades, and buy or sell from here.' : !wares.length ? 'This station has nothing to trade with your ship.' : '';
    const banner = docked?.station ? cmdsBanner() : '';
    $('dock-msg').hidden = !msg && !banner; setHTML($('dock-msg'), banner + msg);
    $('dock-table').hidden = !wares.length;
    const cr = (n) => n.toLocaleString('en-GB', { maximumFractionDigits: n < 100 ? 2 : 0 });
    // One row per ware, like the game's trade screen: what the station sells (you buy) and what it buys (you sell).
    const byWare = new Map();
    for (const w of wares) {
      const row = byWare.get(w.ware) ?? { ware: w.ware, name: w.name, sells: null, buys: null };
      row[w.side] = w;
      byWare.set(w.ware, row);
    }
    const box = (w, verb, max, have) => {
      if (!w) return '<td class="r muted">–</td>';
      const ans = answers.get(w.offer);
      const start = Math.max(0, Math.min(max, verb === 'buy' ? 10 : have));
      return `<td class="r"><div class="tradebox">${ans ? `<span class="chip ${ans.cls}">${esc(ans.text)}</span>` : ''}
          <input type="number" min="1" max="${max}" value="${start || ''}" data-amount="${esc(w.offer)}" aria-label="Amount">
          <button type="button" class="key" data-max="${esc(w.offer)}" data-n="${max}">MAX</button>
          <button type="button" class="key ${verb}" data-trade="${esc(w.offer)}" data-verb="${verb}" data-label="${esc(w.name)}" ${isLive() && max > 0 ? '' : 'disabled'}>${verb.toUpperCase()}</button></div></td>`;
    };
    setHTML($('dock-rows'), [...byWare.values()].sort((a, b) => a.name.localeCompare(b.name)).map((r) => {
      const have = inHold.get(r.ware) ?? 0;
      return `<tr>
        <td class="name">${esc(r.name)}</td><td class="r n">${have ? fmt(have) : '0'}</td>
        <td class="r n">${r.sells ? `${cr(r.sells.price)} Cr` : '–'}</td><td class="r n">${r.sells ? fmt(r.sells.amount) : '–'}</td>
        ${box(r.sells, 'buy', r.sells?.amount ?? 0, have)}
        <td class="r n">${r.buys ? `${cr(r.buys.price)} Cr` : '–'}</td><td class="r n">${r.buys ? fmt(r.buys.amount) : '–'}</td>
        ${box(r.buys, 'sell', Math.min(r.buys?.amount ?? 0, have), have)}
      </tr>`;
    }).join(''));
    const used = hold?.capacity ? hold.capacity - hold.free : 0;
    setHTML($('hold-card'), `<h2 class="h">YOUR HOLD</h2>
      ${hold?.capacity ? `<div class="lbl">${fmt(used)} / ${fmt(hold.capacity)} m³ used</div><div class="mbar"><i style="width:${Math.min(100, used / hold.capacity * 100)}%"></i></div>` : ''}
      <ol class="list">${(hold?.cargo ?? []).sort((a, b) => b.amount - a.amount).map((c) => `<li><span class="t">${esc(c.name)}</span><span class="d n">${fmt(c.amount)}</span></li>`).join('') || `<li class="empty">${hold ? 'Hold empty.' : 'Live from the game with Vantage Link 9.'}</li>`}</ol>`);
    setHTML($('inventory'), (hold?.inventory ?? []).sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<li><span class="t">${esc(c.name)}</span><span class="d n">${fmt(c.amount)}</span></li>`).join('') || `<li class="empty">${hold ? 'Nothing carried.' : 'Live from the game with Vantage Link 9.'}</li>`);
  }

  document.addEventListener('vantage-info', (e) => {
    const { kind, data } = e.detail;
    if (kind === 'missions') missions = data;
    else if (kind === 'docked') docked = data;
    else if (kind === 'hold') { hold = data; window.renderSide?.(); }
    else if (kind === 'cmds') cmds = data;
    else if (kind === 'done' && orderSent.has(data.seq)) {
      // The Lua part passed the order on ("sent"); the game's answer follows as 'ordered'.
      const o = orderSent.get(data.seq);
      orderSent.delete(data.seq);
      if (data.result !== 'sent') say(o.code, ORDER_SAYS[data.result] ?? data.result.toUpperCase(), 'red');
    }
    else if (kind === 'routed') {
      if (data.code === 'none') route = data.result === 'ok' ? { code: 'none', text: '', cls: 'teal' } : route;
      else route = data.result === 'ok' ? { code: data.code, name: data.name || route?.name, text: 'set in game: follow the guidance marker', cls: 'teal' }
        : { code: data.code, name: route?.name, text: data.result === 'notfound' ? 'Station not found (gone, or not known yet)' : data.result, cls: 'red' };
      if (tab === 'TRADE') renderTab();
    }
    else if (kind === 'done' && route && data.verb === 'route' && data.result !== 'sent' && data.result !== 'ok') {
      route = { ...route, text: data.result === 'unknown' ? 'The game has an older Vantage Link: load your save again (or restart X4)' : data.result === 'bad' ? 'Couldn\'t send' : data.result, cls: 'red' };
      if (tab === 'TRADE') renderTab();
    }
    else if (kind === 'ordered') {
      if (data.result === 'ok') say(data.code, `${ORDER_NAMES.get(data.what) ?? data.what} · order given`, 'teal');
      else say(data.code, ORDER_SAYS[data.result] ?? data.result.toUpperCase(), 'red');
      if (tab === 'FLEET') renderTab();
    }
    else if (kind === 'done') {
      const s = sent.get(data.seq);
      if (s) { sent.delete(data.seq); answers.set(s.id, { text: (data.verb === 'track' ? { ok: 'TRACKING', gone: 'MISSION GONE' }[data.result] : null) ?? SAYS[data.result] ?? data.result.toUpperCase(), cls: data.result === 'ok' ? 'teal' : 'red' }); }
    }
    if (tab === 'MISSIONS' || tab === 'STATION') renderTab();
  });
  $('offer-q').addEventListener('input', renderTab);
  $('page-MISSIONS').addEventListener('click', (e) => {
    const t = e.target.closest('[data-track]');
    if (t) { if (!t.disabled) void command('track', t.dataset.track, 0, t.dataset.label); return; }
    const b = e.target.closest('[data-accept]');
    if (!b) {
      const card = e.target.closest('[data-card]');
      if (card) { const id = card.dataset.card; openCards.has(id) ? openCards.delete(id) : openCards.add(id); renderTab(); }
    }
    if (b && !b.disabled) void command('accept', b.dataset.accept, 0, b.dataset.label);
  });
  $('page-STATION').addEventListener('click', (e) => {
    const m = e.target.closest('[data-max]');
    if (m) { const i = document.querySelector(`[data-amount="${CSS.escape(m.dataset.max)}"]`); if (i) i.value = m.dataset.n; return; }
    const b = e.target.closest('[data-trade]');
    if (!b || b.disabled) return;
    const n = Math.floor(Number(document.querySelector(`[data-amount="${CSS.escape(b.dataset.trade)}"]`)?.value));
    if (n > 0) void command(b.dataset.verb, b.dataset.trade, n, b.dataset.label);
  });

  // ---- FACTIONS ------------------------------------------------------------

  function renderFactions() {
    const list = save?.factions ?? [];
    setHTML($('factions'), list.length
      ? list.map((f) => {
          const v = f.standing;
          const st = f.id === 'xenon' || f.id === 'khaak' ? 'enemy' : v >= 10 ? 'friend' : v <= -10 ? 'enemy' : 'neutral';
          const col = { friend: BLUE, enemy: RED, neutral: GREY }[st];
          const w = Math.max(Math.abs(v) / 30 * 50, 0.6);
          return `<div class="rep"><span>${esc(f.name)}</span>
            <div class="track"><i style="background:${col};${v >= 0 ? 'left' : 'right'}:50%;width:${w}%"></i></div>
            <span class="num" style="color:${col}">${v > 0 ? '+' : ''}${v}</span><span class="chip ${st === 'friend' ? 'blue' : st === 'enemy' ? 'red' : 'grey'}" style="text-align:center">${st.toUpperCase()}</span></div>`;
        }).join('')
      : `<span class="muted">${save ? 'Your save lists no standings.' : noSaveText()}</span>`);
    setHTML($('factions-note'), 'The save only lists factions whose standing has changed, so any faction missing here is at 0. +10 or better is a friend (blue on the map), −10 or worse an enemy (red): their ships and stations may attack you, and their stations may refuse to trade or let you dock.');
  }

  // ---- KEYS ----------------------------------------------------------------
  // Your bindings from inputmap.xml. Tap a keyboard key to change it, + to add one. X4 writes this file back when it
  // closes, so changes are only allowed while it isn't running; every change backs the file up first.

  let keysSection = 'ALL';
  let editing = null; // { kind, id, name, oldCode, oldSource, oldSgn, pick, shift, ctrl }

  function clashesOf(list) {
    // A keyboard key bound to two controls in the same section.
    const seen = new Map();
    for (const c of list) for (const b of c.bindings) if (b.source === 'KEYBOARD') {
      const k = `${c.section}|${b.code}`;
      seen.set(k, [...(seen.get(k) ?? []), c]);
    }
    const out = new Map();
    for (const [k, cs] of seen) if (cs.length > 1) for (const c of cs) out.set(`${c.kind}|${c.id}|${k.split('|')[1]}`, cs.filter((x) => x !== c).map((x) => x.name));
    return out;
  }

  function renderKeys() {
    if (!keys) { void loadKeys(); setHTML($('keys-rows'), '<tr><td colspan="4" class="muted">Reading your key bindings…</td></tr>'); return; }
    const all = keys.controls;
    const clashes = clashesOf(all);
    const sections = [...new Set(all.map((c) => c.section))];
    setHTML($('keys-sections'), ['ALL', ...sections].map((s) => {
      const n = s === 'ALL' ? all.length : all.filter((c) => c.section === s).length;
      return `<li><button type="button" data-section="${esc(s)}" class="${s === keysSection ? 'on' : ''}"><span class="t">${esc(s === 'ALL' ? 'Everything' : s)}</span><span class="d">${n}</span></button></li>`;
    }).join(''));

    const q = $('keys-search').value.trim().toLowerCase();
    const onDeck = $('keys-deck').checked, noKey = $('keys-unbound').checked, clashOnly = $('keys-clash').checked;
    const list = all.filter((c) => (keysSection === 'ALL' || c.section === keysSection)
      && (!onDeck || DECK_IDS.has(c.id))
      && (!noKey || !c.bindings.some((b) => b.source === 'KEYBOARD'))
      && (!clashOnly || c.bindings.some((b) => clashes.has(`${c.kind}|${c.id}|${b.code}`)))
      && (!q || c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || c.bindings.some((b) => b.label.toLowerCase() === q || b.label.toLowerCase().includes(q))));
    $('keys-count').textContent = `${list.length} OF ${all.length}`;

    const locked = keys.gameRunning;
    const banner = $('keys-banner');
    banner.hidden = !locked;
    banner.textContent = locked ? 'X4 is running. It writes this file back when it closes, so changes made now would be lost: close X4 to change keys. You can still look.' : '';

    // Each column edits its own kind: tap a binding to change or remove it, + to add one.
    const MOUSE_OPTS = [
      ['B:LEFT', 'Left button'], ['B:RIGHT', 'Right button'], ['B:MIDDLE', 'Middle button'], ['B:SIDE1', 'Side button 1'],
      ['B:SIDE2', 'Side button 2'], ['B:LEFT_RIGHT', 'Left + right together'], ['W:1', 'Wheel up'], ['W:-1', 'Wheel down'],
      ['A:X', 'Mouse left-right'], ['A:Y', 'Mouse up-down'], ['A:Z', 'Wheel']];
    const sameAs = (b, c) => editing && editing.kind === c.kind && editing.id === c.id && editing.oldSource === b.source
      && editing.oldCode === b.code && (editing.oldSgn ?? null) === (b.sgn ?? null);
    const chipsOf = (c, mode, test, title) => c.bindings.filter((b) => test(b.source)).map((b) => {
      const clash = mode === 'key' ? clashes.get(`${c.kind}|${c.id}|${b.code}`) : null;
      return `<button type="button" class="kchip${clash ? ' clash' : ''}${sameAs(b, c) ? ' listening' : ''}" data-edit="${esc(b.code)}" data-src="${esc(b.source)}" data-sgn="${esc(b.sgn ?? '')}" data-mode="${mode}" ${locked ? 'disabled' : ''} title="${clash ? esc('Also: ' + clash.join(', ')) : title}">${esc(b.label)}</button>`;
    }).join('');
    const addB = (mode, title) => (locked ? '' : `<button type="button" class="kbtn" data-add="${mode}" title="${title}">+</button>`);
    const editor = (c) => {
      const removeB = editing.oldCode ? '<button type="button" class="kbtn red" data-remove="1">REMOVE</button>' : '';
      const end = `<button type="button" class="kbtn" data-cancel="1">CANCEL</button>${removeB}`;
      const mods = `<button type="button" class="kbtn" data-mod="shift" aria-pressed="${Boolean(editing.shift)}">SHIFT</button>
        <button type="button" class="kbtn" data-mod="ctrl" aria-pressed="${Boolean(editing.ctrl)}">CTRL</button>`;
      if (editing.mode === 'stick') return `<span class="kchip listening">${c.kind === 'range' ? 'MOVE AN AXIS…' : 'PRESS A BUTTON, PUSH A HAT OR MOVE AN AXIS…'}</span>${end}`;
      if (editing.mode === 'mouse') {
        const opts = MOUSE_OPTS.filter(([v]) => (c.kind === 'range') === v.startsWith('A:')).map(([v, t]) => `<option value="${v}"${v === editing.pick ? ' selected' : ''}>${t}</option>`).join('');
        return `${c.kind === 'range' ? '' : '<span class="kchip listening mouse-catch" data-catch="1" title="Click or scroll here with the mouse">CLICK OR SCROLL HERE…</span><span class="muted">or</span>'}
          <select class="search key-pick" data-pick="1" aria-label="Mouse"><option value="">Choose</option>${opts}</select>${c.kind === 'range' ? '' : mods.replace(/<button[^>]*data-mod="ctrl"[\s\S]*$/, '')}
          <button type="button" class="kbtn teal" data-set="1" ${editing.pick ? '' : 'disabled'}>SET</button>${end}`;
      }
      const opts = (keys.keylist ?? []).map((k) => `<option value="${esc(k.name)}"${k.name === editing.pick ? ' selected' : ''}>${esc(k.label)}</option>`).join('');
      return `<span class="kchip listening">PRESS A KEY…</span><span class="muted">or</span>
        <select class="search key-pick" data-pick="1" aria-label="Key"><option value="">Choose a key</option>${opts}</select>${mods}
        <button type="button" class="kbtn teal" data-set="1" ${editing.pick ? '' : 'disabled'}>SET</button>${end}`;
    };
    setHTML($('keys-rows'), list.length ? list.map((c) => {
      const isEdit = editing && editing.kind === c.kind && editing.id === c.id;
      const cell = (mode, test, addTitle, chipTitle, canAdd = true) => {
        if (isEdit && editing.mode === mode) return editor(c);
        const chips = chipsOf(c, mode, test, chipTitle);
        return (chips + (canAdd ? addB(mode, addTitle) : '')) || '<span class="muted">–</span>';
      };
      const kcell = cell('key', (s) => s === 'KEYBOARD', 'Add a key', 'Change this key', c.kind !== 'range');
      const jcell = cell('stick', (s) => /^JOY/.test(s), c.kind === 'range' ? 'Add a stick axis' : 'Add a stick or pad button', 'Change this');
      const mcell = cell('mouse', (s) => /^MOUSE/.test(s), c.kind === 'range' ? 'Add a mouse axis' : 'Add a mouse button', 'Change this');
      const tag = c.kind === 'state' ? '<span class="tag">HOLD</span>' : c.kind === 'range' ? '<span class="tag">AXIS</span>' : '';
      return `<tr data-kind="${c.kind}" data-id="${esc(c.id)}" class="${isEdit ? 'editing' : ''}">
        <td><div class="kname">${esc(c.name)} ${tag}${DECK_IDS.has(c.id) ? '<span class="tag teal">DECK</span>' : ''}</div><div class="sub">${esc(c.section)}</div></td>
        <td><div class="kcell">${kcell}</div></td><td><div class="kcell">${jcell}</div></td><td><div class="kcell">${mcell}</div></td></tr>`;
    }).join('') : '<tr><td colspan="4" class="muted">Nothing matches.</td></tr>');

    const bound = all.filter((c) => c.bindings.some((b) => b.source === 'KEYBOARD')).length;
    setHTML($('keys-status'), `<h2 class="h">YOUR BINDINGS</h2>
      <div class="ck-row"><span class="chip ${locked ? 'amber' : 'teal'}">${locked ? 'X4 RUNNING · READ ONLY' : 'X4 CLOSED · CAN CHANGE'}</span></div>
      <div class="grid3"><div><div class="lbl">Controls</div><div class="num">${all.length}</div></div><div><div class="lbl">With a key</div><div class="num">${bound}</div></div><div><div class="lbl">Clashes</div><div class="num ${clashes.size ? 'amber' : ''}">${new Set([...clashes.keys()].map((k) => k.split('|').slice(0, 2).join('|'))).size}</div></div></div>
      <p class="muted" style="margin:0">${esc(keys.file)}${keys.modified ? ` · changed ${new Date(keys.modified).toLocaleString('en-GB')}` : ''}</p>
      <p class="muted" style="margin:0">A key "used twice" is bound to two controls in the same section; some of those are on purpose (the game uses them in different places).</p>`);
    setHTML($('keys-backups'), keys.backups.length ? keys.backups.map((b) => `<li><button type="button" data-restore="${esc(b.name)}" ${locked ? 'disabled' : ''}><span class="t">${b.name === 'inputmap-as-found.xml' ? 'As Vantage first found them' : new Date(b.at).toLocaleString('en-GB')}</span><span class="d teal">PUT BACK</span><span class="s">${esc(b.name)}</span></button></li>`).join('')
      : '<li class="empty">None yet. Vantage backs up your bindings before its first change.</li>');
  }

  const saveKey = (newCode) => saveBinding(newCode && { source: 'KEYBOARD', code: newCode });

  /** Save the binding being edited as { source, code, sgn? }, or remove it (null). */
  async function saveBinding(b) {
    const e = editing;
    editing = null;
    const { result, message } = await post('/api/keys/edit', {
      kind: e.kind, id: e.id, oldCode: e.oldCode, oldSource: e.oldSource ?? 'KEYBOARD', oldSgn: e.oldSgn ?? null,
      newCode: b?.code ?? null, source: b?.source ?? 'KEYBOARD', sgn: b?.sgn ?? null
    });
    if (result === 'ok') toast(b ? `Saved: ${e.name}. Your old bindings are backed up.` : `Removed it from ${e.name}.`, 'teal');
    else toast(result === 'gamerunning' ? 'X4 is running: close it to change keys.' : `Not saved: ${message ?? result}`, 'red');
    await loadKeys(true);
  }

  // ---- loop ----------------------------------------------------------------

  function renderTab() {
    const p = save?.playSeconds;
    $('played').textContent = Number.isFinite(p) && p > 0 ? `${Math.floor(p / 3600)}h ${String(Math.floor((p % 3600) / 60)).padStart(2, '0')}m` : '–';
    if (tab === 'COCKPIT') { void loadKeys(); renderCockpit(); }
    else if (tab === 'FLEET') renderFleet();
    else if (tab === 'EMPIRE') renderEmpire();
    else if (tab === 'TRADE') renderTrade();
    else if (tab === 'FACTIONS') renderFactions();
    else if (tab === 'MISSIONS') renderMissions();
    else if (tab === 'STATION') renderStation();
    else if (tab === 'KEYS') { void loadKeys(); renderKeys(); }
  }

  // ---- wiring --------------------------------------------------------------

  for (const b of document.querySelectorAll('.tab[data-tab]')) b.addEventListener('click', () => showTab(b.dataset.tab));
  for (const id of ['trade-jumps', 'trade-from', 'trade-enemy']) $(id).addEventListener('change', renderTab);
  $('trade-ware').addEventListener('input', renderTab);
  $('trade-wares').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ware]');
    if (b) { $('trade-ware').value = b.dataset.ware; renderTab(); }
  });
  for (const id of ['page-FLEET', 'page-EMPIRE', 'page-TRADE']) {
    $(id).addEventListener('click', (e) => {
      const ob = e.target.closest('[data-orders]');
      if (ob) { openOrders(ob); return; }
      const rb = e.target.closest('[data-route]');
      if (rb) { void plotRoute(rb.dataset.route, rb.dataset.label || ''); return; }
      const el = e.target.closest('[data-sector]');
      if (!el) return;
      const x = el.getAttribute('data-x'), z = el.getAttribute('data-z');
      goMap(el.getAttribute('data-sector'), x !== null && x !== '' ? { x: Number(x), z: Number(z) } : undefined);
    });
  }
  // Cockpit panels: flip pages, radar range, jump to the map.
  $('mfds').addEventListener('click', (e) => {
    const nav = e.target.closest('.mfd-nav');
    if (nav) {
      const i = Number(nav.closest('.mfd').dataset.panel);
      const dir = Number(nav.dataset.dir);
      mfdPages[i] = shownPage((mfdPages[i] + dir + PAGES.length) % PAGES.length, dir);
      localStorage.setItem('vantage.mfd', JSON.stringify(mfdPages));
      return renderTab();
    }
    const r = e.target.closest('[data-range]');
    if (r) { radarKm = Number(r.dataset.range); localStorage.setItem('vantage.radarKm', String(radarKm)); return renderTab(); }
    const g = e.target.closest('[data-goto]');
    if (g) goMap(g.dataset.goto, { x: Number(g.dataset.x), z: Number(g.dataset.z) });
  });

  // Deck keys: a tap presses; 'hold' keys stay down while touched; 'confirm' keys fire after a one-second hold.
  let holding = null;
  $('banks').addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.deck-key');
    if (!b || b.disabled) return;
    e.preventDefault();
    b.setPointerCapture?.(e.pointerId);
    b.classList.add('down');
    if (b.dataset.how === 'hold') { holding = { b }; void press(b, 'down'); }
    else if (b.dataset.how === 'confirm') holding = { b, timer: setTimeout(() => { holding = null; b.classList.remove('down'); void press(b, 'tap'); }, 1000) };
    else holding = { b };
  });
  const letGo = (e, cancelled) => {
    if (!holding) return;
    const { b, timer } = holding;
    holding = null;
    b.classList.remove('down');
    if (b.dataset.how === 'hold') void press(b, 'up');
    else if (b.dataset.how === 'confirm') { clearTimeout(timer); if (!cancelled) toast('Hold QUICKLOAD for a second to load.', 'amber'); }
    else if (!cancelled && e.target.closest?.('.deck-key') === b) void press(b, 'tap');
  };
  $('banks').addEventListener('pointerup', (e) => letGo(e, false));
  $('banks').addEventListener('pointercancel', (e) => letGo(e, true));
  $('banks').addEventListener('contextmenu', (e) => e.preventDefault());

  // Keys tab.
  $('keys-sections').addEventListener('click', (e) => {
    const b = e.target.closest('[data-section]');
    if (b) { keysSection = b.dataset.section; renderTab(); }
  });
  for (const id of ['keys-deck', 'keys-unbound', 'keys-clash']) $(id).addEventListener('change', renderTab);
  $('keys-search').addEventListener('input', renderTab);
  $('keys-rows').addEventListener('click', (e) => {
    const row = e.target.closest('tr[data-id]');
    if (!row) return;
    const c = controlOf(row.dataset.kind, row.dataset.id);
    if (e.target.closest('[data-cancel]')) { editing = null; return renderTab(); }
    if (e.target.closest('[data-remove]')) return void saveKey(null);
    const edit = e.target.closest('[data-edit]'), add = e.target.closest('[data-add]');
    if ((edit || add) && c) {
      editing = {
        kind: c.kind, id: c.id, name: c.name, pick: '', shift: false, ctrl: false,
        mode: edit ? edit.dataset.mode : add.dataset.add,
        oldCode: edit ? edit.dataset.edit : null, oldSource: edit ? edit.dataset.src : null, oldSgn: edit?.dataset.sgn || null
      };
      pads.armCapture();
      window.vantageApp?.wantFocus(true); // pull the keyboard to the deck, so the next key press arrives here
      renderTab();
      return;
    }
    const mod = e.target.closest('[data-mod]');
    if (mod && editing) { editing[mod.dataset.mod] = !editing[mod.dataset.mod]; return renderTab(); }
    if (e.target.closest('[data-set]') && editing?.pick) {
      const mod = `${editing.shift ? '_SHIFT' : ''}${editing.ctrl ? '_CONTROL' : ''}`;
      if (editing.mode !== 'mouse') return void saveKey(`INPUT_KEYCODE_${editing.pick}${mod}`);
      return void saveBinding(mouseBinding(editing.pick, editing.shift ? '_SHIFT' : '')); // X4 pairs mouse with Shift only
    }
  });
  // Mouse: X4's names for the buttons, wheel and axes. "B:" a button, "W:" a wheel turn (Z with a direction), "A:" an axis.
  function mouseBinding(pick, mod) {
    const [t, v] = pick.split(':');
    if (t === 'B') return { source: 'MOUSEBUTTONS', code: `INPUT_MOUSEBUTTON_${v}${mod}` };
    if (t === 'W') return { source: 'MOUSEAXES', code: `INPUT_MOUSEAXIS_Z${mod}`, sgn: v };
    return { source: 'MOUSEAXES', code: `INPUT_MOUSEAXIS_${v}` };
  }
  // Click or scroll on the box while adding a mouse binding. Browser buttons: 0 left, 1 middle, 2 right, 3/4 side.
  const MOUSE_BUTTONS = ['LEFT', 'MIDDLE', 'RIGHT', 'SIDE1', 'SIDE2'];
  const catchMod = (e) => (e.shiftKey || editing.shift ? '_SHIFT' : ''); // the game's own files pair the mouse with Shift only
  $('keys-rows').addEventListener('mousedown', (e) => {
    if (!e.target.closest('[data-catch]') || editing?.mode !== 'mouse') return;
    e.preventDefault();
    const both = (e.buttons & 3) === 3;
    const name = both ? 'LEFT_RIGHT' : MOUSE_BUTTONS[e.button];
    if (!name) return;
    if (e.button === 0 && !both) { // wait a moment: the right button may follow for "left + right together"
      const mod = catchMod(e);
      setTimeout(() => { if (editing?.mode === 'mouse' && !editing.both) void saveBinding(mouseBinding('B:LEFT', mod)); }, 250);
      return;
    }
    if (both) editing.both = true;
    void saveBinding(mouseBinding(`B:${name}`, catchMod(e)));
  });
  $('keys-rows').addEventListener('contextmenu', (e) => { if (e.target.closest('[data-catch]')) e.preventDefault(); });
  $('keys-rows').addEventListener('auxclick', (e) => { if (e.target.closest('[data-catch]')) e.preventDefault(); });
  $('keys-rows').addEventListener('wheel', (e) => {
    if (!e.target.closest('[data-catch]') || editing?.mode !== 'mouse' || !e.deltaY) return;
    e.preventDefault();
    void saveBinding(mouseBinding(`W:${e.deltaY < 0 ? '1' : '-1'}`, catchMod(e)));
  }, { passive: false });
  $('keys-rows').addEventListener('change', (e) => {
    if (e.target.dataset.pick && editing) { editing.pick = e.target.value; renderTab(); }
  });
  $('keys-backups').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-restore]');
    if (!b || !confirm(`Put back the key bindings from ${b.dataset.restore}? Your current bindings are backed up first.`)) return;
    const { result } = await post('/api/keys/restore', { name: b.dataset.restore });
    toast(result === 'ok' ? 'Bindings put back.' : result === 'gamerunning' ? 'X4 is running: close it first.' : `Couldn't put it back (${result}).`, result === 'ok' ? 'teal' : 'red');
    await loadKeys(true);
  });
  // Capturing a new key: the next key pressed (with Shift and/or Ctrl) becomes the binding.
  window.addEventListener('keydown', (e) => {
    if (!editing || tab !== 'KEYS' || editing.mode !== 'key') return;
    if (/^(Shift|Control|Alt|Meta)(Left|Right)$/.test(e.code)) return; // wait for the key that goes with them
    e.preventDefault();
    e.stopPropagation();
    if (e.altKey || e.metaKey) { toast("X4 binds keys with Shift and Ctrl only, not Alt or Windows.", 'amber'); return; }
    const name = keys?.keymap?.[e.code];
    if (!name) { toast("X4 can't use that key.", 'amber'); return; }
    void saveKey(`INPUT_KEYCODE_${name}${e.shiftKey ? '_SHIFT' : ''}${e.ctrlKey ? '_CONTROL' : ''}`);
  }, true);

  window.addEventListener('resize', () => { if (tab === 'COCKPIT') renderTab(); });

  // ---- Controllers (sticks, throttles, pedals, pads) --------------------------------------------------------------
  // Read with the browser's Gamepad API, which lists a device only after one of its buttons is pressed. X4 numbers
  // its sticks 1-8 (Settings → Controls → Manage controllers / joysticks) and writes JOYBUTTONS, JOYBUTTONS_2 … for
  // them; the player tells Vantage which number each device has, since the browser's order isn't X4's.
  const pads = (() => {
    const HAT_DIRS = ['UP', 'UP_RIGHT', 'RIGHT', 'DOWN_RIGHT', 'DOWN', 'DOWN_LEFT', 'LEFT', 'UP_LEFT'];
    const HAT_ARROWS = { UP: '↑', UP_RIGHT: '↗', RIGHT: '→', DOWN_RIGHT: '↘', DOWN: '↓', DOWN_LEFT: '↙', LEFT: '←', UP_LEFT: '↖' };
    const XNAMES = ['A', 'B', 'X', 'Y', 'LEFT_SHOULDER', 'RIGHT_SHOULDER', 'BACK', 'START', 'LEFT_THUMB', 'RIGHT_THUMB', 'BIGBUTTON'];
    // Raw (DirectInput-style) devices: Chromium puts each axis at its HID usage (X, Y, Z, Rx, Ry, Rz, Slider, Dial)
    // and the hat switch at axis 9. X4 calls them X, Y, Z, RX, RY, RZ, SLIDER1, SLIDER2.
    const RAW_AXES = ['X', 'Y', 'Z', 'RX', 'RY', 'RZ', 'SLIDER1', 'SLIDER2'];
    // Xbox-style pads ("standard" mapping): buttons in the W3C order; triggers are X4's Z and RZ axes.
    const STD_BUTTONS = ['A', 'B', 'X', 'Y', 'LEFT_SHOULDER', 'RIGHT_SHOULDER', 'LT', 'RT', 'BACK', 'START', 'LEFT_THUMB', 'RIGHT_THUMB', 'DPAD_UP', 'DPAD_DOWN', 'DPAD_LEFT', 'DPAD_RIGHT', 'BIGBUTTON'];
    const STD_AXES = ['X', 'Y', 'RX', 'RY'];
    const SLOTS_KEY = 'vantage.padSlots';
    let slots = {};
    try { slots = JSON.parse(localStorage.getItem(SLOTS_KEY) || '{}'); } catch { /* start empty */ }
    let base = null; // resting state when a capture starts: Map<pad key, { axes, buttons }>
    let shape = '';

    const list = () => [...(navigator.getGamepads?.() ?? [])].filter(Boolean);
    // Two identical sticks share an id, so the key adds which of them it is.
    const keyOf = (gp, all) => `${gp.id}|${all.filter((g) => g.id === gp.id && g.index < gp.index).length}`;
    const slotOf = (gp, all) => slots[keyOf(gp, all)] ?? Math.min(8, all.indexOf(gp) + 1);
    const src = (kind, slot) => `JOY${kind}${slot > 1 ? '_' + slot : ''}`;
    const nameOf = (gp) => gp.id.replace(/\s*\([^)]*(?:Vendor:|STANDARD GAMEPAD)[^)]*\)\s*/gi, ' ').replace(/\s+/g, ' ').trim() || 'Controller';
    const isHat = (gp, i, v) => gp.mapping !== 'standard' && (i === 9 || Math.abs(v) > 1.01);
    const hatDir = (v) => (Math.abs(v) > 1.01 ? null : HAT_DIRS[Math.round((v + 1) * 3.5) % 8]);
    const btnCode = (n) => `INPUT_XBUTTON_${n <= 11 ? XNAMES[n - 1] : n}`; // n counts from 1
    const axisLabel = (gp, i) => (gp.mapping === 'standard' ? STD_AXES[i] : RAW_AXES[i]) ?? `#${i + 1}`;

    function snapshot() {
      const all = list(), m = new Map();
      for (const gp of all) m.set(keyOf(gp, all), { axes: [...gp.axes], buttons: gp.buttons.map((b) => b.pressed || b.value > 0.5) });
      return m;
    }

    /** What a change since the capture started means in X4's terms, or null. */
    function detect(gp, all, was) {
      const slot = slotOf(gp, all);
      const std = gp.mapping === 'standard';
      for (let i = 0; i < gp.buttons.length; i++) {
        const down = gp.buttons[i].pressed || gp.buttons[i].value > 0.5;
        if (!down || was.buttons[i]) continue;
        if (std) {
          const n = STD_BUTTONS[i];
          if (n === 'LT') return { source: src('AXES', slot), code: 'INPUT_JOYAXIS_Z', sgn: '1', axis: true };
          if (n === 'RT') return { source: src('AXES', slot), code: 'INPUT_JOYAXIS_RZ', sgn: '-1', axis: true };
          if (n) return { source: src('BUTTONS', slot), code: `INPUT_XBUTTON_${n}` };
        } else return { source: src('BUTTONS', slot), code: btnCode(i + 1) };
      }
      for (let i = 0; i < gp.axes.length; i++) {
        const v = gp.axes[i], v0 = was.axes[i] ?? 0;
        if (isHat(gp, i, v0) || isHat(gp, i, v)) {
          const d = hatDir(v);
          if (d && d !== hatDir(v0)) return { source: src('BUTTONS', slot), code: `INPUT_XBUTTON_DPAD_${d}` };
          continue;
        }
        const name = std ? STD_AXES[i] : RAW_AXES[i];
        if (!name || Math.abs(v - v0) < 0.5) continue;
        const sgn = Math.abs(v) > 0.5 ? (v > 0 ? '1' : '-1') : (v > v0 ? '1' : '-1');
        return { source: src('AXES', slot), code: `INPUT_JOYAXIS_${name}`, sgn, axis: true };
      }
      return null;
    }

    function capture(all) {
      if (!editing || editing.mode !== 'stick' || tab !== 'KEYS' || keys?.gameRunning) { base = null; return; }
      if (!base) { base = snapshot(); return; }
      for (const gp of all) {
        const k = keyOf(gp, all);
        const was = base.get(k);
        if (!was) { base.set(k, snapshot().get(k)); continue; } // just woke up: its first press only wakes it
        const hit = detect(gp, all, was);
        if (!hit) continue;
        if (editing.kind === 'range' && !hit.axis) { toast('This control needs an axis: move a stick, throttle or pedal.', 'amber'); base = snapshot(); return; }
        base = null;
        const { axis, ...b } = hit;
        void saveBinding(editing.kind === 'range' ? { source: b.source, code: b.code } : b);
        return;
      }
    }

    function renderCard(all) {
      const el = $('keys-pads');
      const sig = all.map((gp) => `${keyOf(gp, all)}:${gp.buttons.length}:${gp.axes.length}:${slotOf(gp, all)}`).join(',') + `|${editing?.mode === 'stick'}`;
      if (sig === shape) return;
      shape = sig;
      const opts = (sel) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<option value="${n}"${n === sel ? ' selected' : ''}>X4 STICK ${n}</option>`).join('');
      el.innerHTML = `<h2 class="h">YOUR CONTROLLERS <span class="lbl">STICKS · THROTTLES · PEDALS · PADS</span></h2>
        ${all.length ? all.map((gp) => {
          const axes = gp.axes.map((v, i) => isHat(gp, i, v) ? `<div class="pax hat"><span>HAT</span><b data-hat="${i}">·</b></div>`
            : `<div class="pax"><span>${esc(axisLabel(gp, i))}</span><i><u data-ax="${i}"></u></i></div>`).join('');
          const btns = gp.buttons.map((_, i) => `<b data-bt="${i}">${gp.mapping === 'standard' ? esc((STD_BUTTONS[i] ?? String(i + 1)).replace('LEFT_SHOULDER', 'LB').replace('RIGHT_SHOULDER', 'RB').replace('LEFT_THUMB', 'LS').replace('RIGHT_THUMB', 'RS').replace('BIGBUTTON', 'GUIDE').replace('DPAD_', '')) : i + 1}</b>`).join('');
          return `<div class="pad" data-pad="${esc(keyOf(gp, all))}">
            <div class="pad-top"><span class="pad-name" title="${esc(gp.id)}">${esc(nameOf(gp))}</span>
              <select class="search pad-slot" data-slot="${esc(keyOf(gp, all))}" aria-label="X4 stick number">${opts(slotOf(gp, all))}</select></div>
            <div class="sub">${gp.mapping === 'standard' ? 'Pad' : 'Joystick'} · ${gp.buttons.length} buttons · ${gp.axes.length} axes</div>
            <div class="pad-axes">${axes}</div><div class="pad-btns">${btns}</div></div>`;
        }).join('') : '<p class="pad-wake">Press a button on each stick, throttle, pedal set or pad to wake it.</p>'}
        <p class="muted" style="margin:0">${editing?.mode === 'stick' ? 'Listening: press a button, push a hat or move an axis to bind it.' : 'Tap + in the STICK AND PAD column (or a stick binding), then press the button or move the axis you want.'}
        Set each device's number to the one X4 gives it in Settings → Controls → Manage controllers / joysticks.</p>
        ${new Set(all.map((gp) => slotOf(gp, all))).size < all.length ? '<p class="pad-wake" style="margin:6px 0 0">Two devices have the same X4 number: give each its own.</p>' : ''}`;
    }

    function paint(all) {
      for (const gp of all) {
        const card = document.querySelector(`#keys-pads .pad[data-pad="${CSS.escape(keyOf(gp, all))}"]`);
        if (!card) continue;
        gp.axes.forEach((v, i) => {
          const u = card.querySelector(`[data-ax="${i}"]`);
          if (u) { const c = Math.max(-1, Math.min(1, v)); u.style.left = `${50 + Math.min(0, c) * 50}%`; u.style.width = `${Math.abs(c) * 50}%`; }
          const h = card.querySelector(`[data-hat="${i}"]`);
          if (h) { const d = hatDir(v); h.textContent = d ? HAT_ARROWS[d] : '·'; h.classList.toggle('on', Boolean(d)); }
        });
        gp.buttons.forEach((b, i) => card.querySelector(`[data-bt="${i}"]`)?.classList.toggle('on', b.pressed || b.value > 0.5));
      }
    }

    function frame() {
      if (tab === 'KEYS') {
        const all = list();
        renderCard(all);
        paint(all);
        capture(all);
      } else base = null;
      requestAnimationFrame(frame);
    }

    $('keys-pads').addEventListener('change', (e) => {
      const k = e.target.dataset.slot;
      if (!k) return;
      slots[k] = Number(e.target.value);
      localStorage.setItem(SLOTS_KEY, JSON.stringify(slots));
      base = null;
    });
    window.addEventListener('gamepadconnected', (e) => { if (tab === 'KEYS') toast(`Found ${nameOf(e.gamepad)}.`, 'teal'); });
    requestAnimationFrame(frame);
    return { armCapture() { base = null; } };
  })();

  // Demo tour: while the recorded session plays and nobody has touched the deck for a minute, show each tab in turn.
  // Any touch, click or key stops it until the deck has been left alone again. KEYS is skipped (it's for editing).
  let touchedAt = Date.now(), tourAt = 0;
  for (const ev of ['pointerdown', 'keydown', 'wheel']) window.addEventListener(ev, () => { touchedAt = Date.now(); }, { capture: true, passive: true });
  setInterval(() => {
    const on = status?.live === 'demo' && localStorage.getItem('vantage.tour') !== '0' && $('settings').hidden;
    if (!on || Date.now() - touchedAt < 60000 || Date.now() - tourAt < 12000) return;
    tourAt = Date.now();
    const order = TAB_NAMES.filter((n) => n !== 'KEYS' && tabShown(n));
    if (order.length > 1) showTab(order[(order.indexOf(tab) + 1) % order.length]);
  }, 1000);
  window.addEventListener('vantage-look', applyLook);
  for (const b of document.querySelectorAll('.tab[data-tab]')) b.hidden = !tabShown(b.dataset.tab);
  showTab(tab);
  setInterval(() => { watch(); renderTab(); }, 1000);
})();
