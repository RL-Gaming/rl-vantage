// Vantage MAP tab. Two views:
//   GALAXY  every sector as a hex coloured by owner, gates and highways, your things, threats.
//   SECTOR  one sector: stations, gates, your ships, enemies (live, and at the last save),
//           with 10/25/50 km rings round your ship.
// Data: /api/galaxy and /api/save once (again when the server says a new save was read),
// and live ticks from /api/live (server-sent events).
'use strict';

const OWNER_COLOURS = {
  argon: '#5B9BFF', antigone: '#7FB2FF', hatikvah: '#62D2A2', teladi: '#7BD957', ministry: '#A6E05A',
  scaleplate: '#C7D96B', paranid: '#B48CFF', holyorder: '#D08CFF', holyorderfanatic: '#D08CFF', trinity: '#C2A3FF',
  split: '#FF9A3D', freesplit: '#FFB46B', fallensplit: '#E07B3C', court: '#FFC27A', terran: '#E8EEF4', pioneers: '#C9D6E2',
  boron: '#4FE0F0', xenon: '#FF5A4E', khaak: '#FF4FA3', yaki: '#E05AC8', buccaneers: '#D9A35B', scavenger: '#C08A5A',
  loanshark: '#B89A6A', player: window.vantageLook?.colour() ?? '#3DDBC3', ownerless: '#56626F'
};
const ownerColour = (o) => OWNER_COLOURS[o] || '#8D9BAA';
// The accent colour (Settings → Look and layout): your things on the maps and highlights in the panels.
let TEAL = window.vantageLook?.colour() ?? '#3DDBC3';
window.addEventListener('vantage-look', () => { TEAL = OWNER_COLOURS.player = window.vantageLook.colour(); render(); });
const RED = '#FF7A6B', AMBER = '#F2B33D', MUTED = '#8D9BAA', BLUE = '#6CA8FF', GREY = '#B4BFCB';

/** Your standing with a faction (-30..+30), from the save. Factions the save doesn't list sit at 0. */
function standing(faction) {
  const f = save?.factions?.find((x) => x.id === faction);
  return f ? f.standing : 0;
}
/** 'friend' (+10 or better), 'enemy' (-10 or worse) or 'neutral'. */
function stance(faction) {
  if (faction === 'xenon' || faction === 'khaak') return 'enemy';
  const v = standing(faction);
  return v >= 10 ? 'friend' : v <= -10 ? 'enemy' : 'neutral';
}
const STANCE_COLOUR = { friend: BLUE, neutral: GREY, enemy: RED };

const svg = document.getElementById('map');
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const km = (m) => (m / 1000).toFixed(1);

let galaxy = null;      // { sectors, links, hexRadius, names }
let save = null;        // SaveSummary (trimmed)
let live = null;        // LiveSnapshot
let fleet = null;       // FleetScan: everything you own and the enemies near it, every 3 s
let fleetAt = 0;
let liveAt = 0;         // when the last per-second tick arrived

/** Your ship in a fleet scan: the one you were last seen in, else the one the save says you're aboard. */
function meFromFleet(f) {
  const ships = f.owned.filter((o) => o.kind === 'ship');
  const lastName = live?.ship?.name;
  const savedCode = save?.ships?.find((t) => t.id === save.playerIn)?.code;
  const o = (lastName && ships.find((x) => x.name === lastName)) || (savedCode && ships.find((x) => x.code === savedCode));
  if (!o) return null;
  return {
    ship: { name: o.name, hull: o.hull, shield: o.shield, speed: NaN, sector: o.sector, sectorMacro: o.sectorMacro, x: o.x, z: o.z, y: o.y, macro: o.macro, yaw: o.yaw, pitch: o.pitch, roll: o.roll, code: o.code },
    hostiles: f.threats.filter((t) => t.near === o.code)
  };
}
/** The fleet scan, if one arrived in the last 10 s. */
const liveFleet = () => (fleet && Date.now() - fleetAt < 10000 ? fleet : null);
/** Owned code -> { name, sectorMacro, sector }. */
const ownedBy = (f) => new Map(f.owned.map((o) => [o.code, o]));
let status = {};
/** What to show where save data goes, while there is none: reading, failed, or no save yet (a new game). */
function noSaveText() {
  if (!status.save || status.save === 'reading') return 'Reading your save…';
  if (status.save === 'error') return 'Couldn\u2019t read your save (Settings → Game picks another).';
  if (!status.profileDir) return 'X4\u2019s profile folder wasn\u2019t found: choose it in Settings → Game.';
  return status.saveFile ? 'Reading your save…' : 'No save yet: save once in X4 (or wait for an autosave) and it shows here.';
}
let sectorsByMacro = new Map();
let saveSectors = new Map();   // macro -> { owner, known }
let view = { mode: 'galaxy' };
let vb = null;          // current viewBox { x, y, w, h } in view units
let follow = true;
/** 3D sector view on? Remembered between visits. */
let use3d = localStorage.getItem('vantage.map3d') === '1';
let viewKey = 0;        // bumps when the user picks a sector or a thing to look at

// ---- data ------------------------------------------------------------------

async function load(path) {
  const r = await fetch(path, { cache: 'no-store' });
  return r.ok ? r.json() : null;
}

async function loadGalaxy() {
  galaxy = await load('/api/galaxy');
  if (!galaxy) return;
  sectorsByMacro = new Map(galaxy.sectors.map((s) => [s.macro, s]));
  $('loading').hidden = true;
  if (view.mode === 'galaxy') fitGalaxy();
  render();
}

async function loadSave() {
  save = await load('/api/save');
  saveSectors = new Map((save?.sectors ?? []).map((s) => [s.macro, s]));
  renderSide();
  render();
}

function connectLive() {
  const es = new EventSource('/api/live');
  es.addEventListener('status', (e) => { status = JSON.parse(e.data); renderBadges(); document.dispatchEvent(new Event('vantage-status')); });
  es.addEventListener('live', (e) => {
    const prevSector = live?.ship?.sectorMacro;
    live = JSON.parse(e.data);
    liveAt = Date.now();
    const here = live?.ship?.sectorMacro;
    if (follow && here && (view.mode !== 'sector' || view.macro !== here)) showSector(here, live.ship);
    else if (here && here !== prevSector && view.mode === 'galaxy') render();
    else render();
    renderSide();
  });
  for (const kind of ['missions', 'docked', 'hold', 'done', 'cmds', 'ordered', 'routed']) es.addEventListener(kind, (e) => document.dispatchEvent(new CustomEvent('vantage-info', { detail: { kind, data: JSON.parse(e.data) } })));
  es.addEventListener('fleet', (e) => {
    fleet = JSON.parse(e.data);
    fleetAt = Date.now();
    // No per-second ticks (older Vantage Link stops them when a crew pilot flies): take you from the fleet scan.
    if (Date.now() - liveAt > 5000) {
      const me = meFromFleet(fleet);
      if (me) {
        live = { gameTime: fleet.gameTime, tick: 0, at: fleet.at, fromFleet: true, ship: me.ship, hostiles: me.hostiles, contacts: [] };
        if (follow && (view.mode !== 'sector' || view.macro !== me.ship.sectorMacro)) showSector(me.ship.sectorMacro, me.ship);
      }
    }
    render();
    renderSide();
  });
  es.addEventListener('save', () => void loadSave());
  es.addEventListener('galaxy', () => void loadGalaxy());
}

// ---- views -----------------------------------------------------------------

/** Galaxy units: millions of metres (Mm). Screen y is -z (north is up). */
const G = 1e6;

function fitGalaxy() {
  const known = galaxy.sectors.filter((s) => saveSectors.get(s.macro)?.known);
  const list = known.length > 3 ? known : galaxy.sectors;
  const xs = list.map((s) => s.x / G), ys = list.map((s) => -s.z / G);
  const pad = galaxy.hexRadius / G * 1.5;
  setBox(Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + pad * 2, Math.max(...ys) - Math.min(...ys) + pad * 2);
}

function showGalaxy() {
  view = { mode: 'galaxy' };
  follow = false;
  $('follow').checked = false;
  fitGalaxy();
  render();
}

/** Sector units: km. The sector's playable area is drawn as a hex big enough for everything in it. */
function sectorRadiusKm(macro) {
  let r = 200;
  const grow = (p) => { if (p) r = Math.max(r, Math.hypot(p.x, p.z) / 1000 * 1.12); };
  for (const t of thingsIn(macro)) grow(t.pos);
  for (const g of gatesIn(macro)) grow(g.pos);
  if (live?.ship?.sectorMacro === macro) grow(live.ship);
  return Math.min(r, 600);
}

/** focus: a sector position in metres to zoom to (60 km around it), else the whole sector. */
function showSector(macro, focus) {
  view = { mode: 'sector', macro, focus, key: ++viewKey };
  if (focus && Number.isFinite(focus.x) && Number.isFinite(focus.z)) {
    const fx = focus.x / 1000, fy = -focus.z / 1000;
    setBox(fx - 60, fy - 60, 120, 120);
  } else {
    const r = sectorRadiusKm(macro);
    setBox(-r * 1.08, -r * 1.08, r * 2.16, r * 2.16);
  }
  render();
}

function setBox(x, y, w, h) {
  // Keep the box's shape matched to the SVG's so zoom maths stays simple.
  const rect = svg.getBoundingClientRect();
  const aspect = rect.width / Math.max(rect.height, 1) || 1.6;
  if (w / h > aspect) { const nh = w / aspect; y -= (nh - h) / 2; h = nh; }
  else { const nw = h * aspect; x -= (nw - w) / 2; w = nw; }
  vb = { x, y, w, h };
}

/** View units per screen pixel, so text and markers keep their size while zooming. */
function unitsPerPx() {
  const rect = svg.getBoundingClientRect();
  return vb.w / Math.max(rect.width, 1);
}

// ---- what is where ---------------------------------------------------------

function thingsIn(macro) {
  if (!save) return [];
  return [...save.ships, ...save.stations, ...save.knownStations, ...save.hostiles].filter((t) => t.sectorMacro === macro);
}

function gatesIn(macro) {
  if (!galaxy) return [];
  const out = [];
  for (const l of galaxy.links) {
    if (l.kind !== 'gate') continue;
    if (l.a === macro && l.posA) out.push({ pos: l.posA, to: l.b });
    if (l.b === macro && l.posB) out.push({ pos: l.posB, to: l.a });
  }
  return out;
}

function sectorName(macro) {
  return galaxy?.names?.[macro] || saveSectors.get(macro)?.name || macro;
}

// ---- drawing ---------------------------------------------------------------

function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i; // flat-topped
    pts.push(`${(cx + r * Math.cos(a)).toFixed(3)},${(cy + r * Math.sin(a)).toFixed(3)}`);
  }
  return pts.join(' ');
}

function render() {
  if (!galaxy || !vb) return;
  const three = use3d && view.mode === 'sector' && window.Map3D;
  svg.style.display = three ? 'none' : '';
  window.Map3D?.show(!!three);
  if (three) {
    window.Map3D.update(sectorModel(view.macro), { key: view.key, focus: view.focus, follow });
  } else {
    // An empty galaxy (game files not found yet) has no bounds: keep the last good view box.
    if ([vb.x, vb.y, vb.w, vb.h].every(Number.isFinite)) svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    svg.innerHTML = view.mode === 'galaxy' ? drawGalaxy() : drawSector(view.macro);
  }
  $('btn-3d').setAttribute('aria-pressed', String(!!three));
  $('btn-2d').setAttribute('aria-pressed', String(!three));
  $('btn-3d').disabled = !window.Map3D;
  $('btn-3d').title = window.Map3D ? 'Orbit, zoom and pan the sector in 3D' : "The 3D view couldn't start on this PC.";
  $('btn-top').hidden = !three;
  $('btn-models').hidden = !three;
  if (three) $('btn-models').setAttribute('aria-pressed', String(window.Map3D.models()));
  $('view-title').textContent = view.mode === 'galaxy' ? 'GALAXY' : sectorName(view.macro).toUpperCase();
}

function drawGalaxy() {
  const u = unitsPerPx();
  const out = [];
  const mine = new Map(); // sector -> count of your things
  const lf = liveFleet();
  const owned = lf ? lf.owned : [...(save?.ships ?? []), ...(save?.stations ?? [])];
  for (const t of owned) mine.set(t.sectorMacro, (mine.get(t.sectorMacro) ?? 0) + 1);
  const threatened = lf
    ? new Set(lf.threats.map((t) => ownedBy(lf).get(t.near)?.sectorMacro))
    : new Set((save?.threats ?? []).map((t) => t.hostile.sectorMacro));
  const liveSector = live?.ship?.sectorMacro;
  if (liveSector && live.hostiles.length) threatened.add(liveSector);

  // Links under the hexes' labels.
  for (const l of galaxy.links) {
    const a = sectorsByMacro.get(l.a), b = sectorsByMacro.get(l.b);
    if (!a || !b) continue;
    out.push(`<line x1="${a.x / G}" y1="${-a.z / G}" x2="${b.x / G}" y2="${-b.z / G}" stroke="${l.kind === 'gate' ? '#3A4858' : '#6CA8FF66'}" stroke-width="${(l.kind === 'gate' ? 2 : 1.5) * u}" ${l.kind === 'highway' ? `stroke-dasharray="${6 * u} ${4 * u}"` : ''}/>`);
  }

  for (const s of galaxy.sectors) {
    const st = saveSectors.get(s.macro);
    const known = st?.known ?? !save;
    const col = ownerColour(st?.owner);
    const cx = s.x / G, cy = -s.z / G, r = s.r / G;
    out.push(`<g class="hex" data-macro="${s.macro}" style="cursor:pointer">`);
    out.push(`<polygon points="${hexPoints(cx, cy, r)}" fill="${known ? col + '26' : '#0D131A'}" stroke="${known ? col + 'AA' : '#1F2A36'}" stroke-width="${1.5 * u}"/>`);
    if (threatened.has(s.macro)) out.push(`<polygon points="${hexPoints(cx, cy, r * 0.9)}" fill="none" stroke="${RED}" stroke-width="${2.5 * u}" stroke-dasharray="${5 * u} ${3 * u}"/>`);
    if (s.macro === liveSector) out.push(`<polygon points="${hexPoints(cx, cy, r * 1.04)}" fill="none" stroke="${TEAL}" stroke-width="${3 * u}"/>`);
    const fs = Math.min(r * 0.2, 12 * u);
    if (known && r / u > 38) out.push(`<text x="${cx}" y="${cy - r * 0.45}" fill="#D7E0EA" font-size="${fs}" text-anchor="middle" font-family="Bahnschrift, sans-serif">${esc(sectorName(s.macro))}</text>`);
    const n = mine.get(s.macro);
    if (n) {
      out.push(`<circle cx="${cx}" cy="${cy}" r="${7 * u}" fill="${TEAL}"/>`);
      out.push(`<text x="${cx}" y="${cy + 3.6 * u}" fill="#0B0F14" font-size="${10 * u}" font-weight="700" text-anchor="middle" font-family="Consolas, monospace">${n}</text>`);
    }
    out.push('</g>');
  }
  return out.join('');
}

/**
 * Everything in one sector, for both the 2D and the 3D view. Positions are sector metres: x east, z north,
 * y up (0 where only the save knows it). Shapes: gate, station, defence, ownStation, ownShip, you, enemy,
 * enemyOld (at the last save), contact (friend or neutral NPC ship).
 * model: where to get its hologram (/api/model/...), and rot: its heading in degrees when known.
 */
function sectorModel(macro) {
  const st = saveSectors.get(macro);
  const objects = [];
  const shipModel = (macro) => (macro ? `/api/model/macro/${encodeURIComponent(macro)}` : null);
  const stationModel = (code) => (code ? `/api/model/station/${encodeURIComponent(code)}` : null);
  const rotOf = (t) => (t && Number.isFinite(t.yaw) && (t.yaw || t.pitch || t.roll) ? { yaw: t.yaw, pitch: t.pitch, roll: t.roll } : null);
  const add = (o) => { if (o.pos && Number.isFinite(o.pos.x) && Number.isFinite(o.pos.z)) objects.push({ ...o, pos: { x: o.pos.x, z: o.pos.z, y: Number.isFinite(o.pos.y) ? o.pos.y : 0, dist: o.pos.dist } }); };

  for (const g of gatesIn(macro)) add({ shape: 'gate', pos: g.pos, colour: AMBER, label: '→ ' + sectorName(g.to), title: 'Gate to ' + sectorName(g.to), goto: g.to });

  // Stations: live from Vantage Link when you're in this sector, else the ones your save knows.
  const lf = liveFleet();
  const liveStations = (lf?.stations ?? []).filter((t) => t.sectorMacro === macro);
  const ownCodes = new Set([...(save?.stations ?? [])].map((t) => t.code));
  const stationList = liveStations.length
    ? liveStations.filter((t) => t.owner !== 'player' && !ownCodes.has(t.code)).map((t) => ({ code: t.code, owner: t.owner, ownerName: t.owner, label: t.name, pos: { x: t.x, z: t.z, y: t.y }, rot: rotOf(t) }))
    : save?.knownStations?.filter((t) => t.sectorMacro === macro) ?? [];
  for (const s of stationList) {
    const sc = stance(s.owner);
    add({ shape: /defen[cs]e/i.test(s.label) ? 'defence' : 'station', pos: s.pos, colour: ownerColour(s.owner), outline: sc === 'enemy' ? RED : null, label: s.label, title: `${s.ownerName} ${s.label} · ${sc}`, minor: true, model: stationModel(s.code), code: s.code, rot: s.rot ?? null });
  }

  const liveHere = live?.ship?.sectorMacro === macro;
  // Enemies at the last save (they will have moved). Not needed once live scans arrive.
  if (!liveHere && !lf) {
    for (const h of save?.hostiles?.filter((t) => t.sectorMacro === macro) ?? []) {
      add({ shape: 'enemyOld', pos: h.pos, colour: RED, faint: !h.armed, title: `${h.ownerName} ${h.label} (at last save)`, model: shipModel(h.macro) });
    }
  }
  // Enemies near your other ships and stations, live (the ship you fly has its own, faster list).
  if (lf && !liveHere) {
    const by = ownedBy(lf);
    const seen = new Set();
    for (const h of lf.threats) {
      if (by.get(h.near)?.sectorMacro !== macro) continue;
      const key = `${h.name}|${Math.round(h.x)}|${Math.round(h.z)}`;
      if (seen.has(key)) continue; // near two of your things: draw once
      seen.add(key);
      add({ shape: 'enemy', pos: h, colour: RED, title: `${h.name} · ${km(h.dist)} km from ${by.get(h.near)?.name ?? ''}`, model: shipModel(h.macro), rot: rotOf(h) });
    }
  }

  const ownedHere = lf
    ? lf.owned.filter((o) => o.sectorMacro === macro).map((o) => ({ name: o.name, code: o.code, macro: o.macro, pos: { x: o.x, z: o.z, y: o.y }, isStation: o.kind === 'station', rot: rotOf(o) }))
    : [...(save?.stations ?? []), ...(save?.ships ?? [])].filter((t) => t.sectorMacro === macro).map((t) => ({ ...t, isStation: !('size' in t) }));
  for (const t of ownedHere) {
    if (!t.pos) continue;
    // The ship you fly is drawn as "you".
    if (liveHere && !t.isStation && t.name === live.ship.name && Math.hypot(t.pos.x - live.ship.x, t.pos.z - live.ship.z) < 2000) continue;
    add({ shape: t.isStation ? 'ownStation' : 'ownShip', pos: t.pos, colour: TEAL, label: t.name || t.code, title: t.name || t.code, model: t.isStation ? stationModel(t.code) : shipModel(t.macro), code: t.isStation ? t.code : undefined, rot: t.rot ?? null });
  }

  let you = null;
  if (liveHere) {
    for (const c of live.contacts ?? []) add({ shape: 'contact', pos: c, colour: STANCE_COLOUR[stance(c.owner)], title: `${c.name} · ${c.owner} · ${km(c.dist)} km`, model: shipModel(c.macro), rot: rotOf(c) });
    for (const h of live.hostiles) add({ shape: 'enemy', pos: h, colour: RED, title: `${h.name} · ${h.owner} · ${km(h.dist)} km`, model: shipModel(h.macro), rot: rotOf(h) });
    you = { x: live.ship.x, z: live.ship.z, y: Number.isFinite(live.ship.y) ? live.ship.y : 0 };
    add({ shape: 'you', pos: you, colour: TEAL, label: live.ship.name, title: live.ship.name, model: shipModel(live.ship.macro), rot: rotOf(live.ship) });
  }

  return {
    macro,
    radiusKm: sectorRadiusKm(macro),
    colour: ownerColour(st?.owner),
    ownerLabel: (st?.ownerName || st?.owner || '').toUpperCase(),
    you,
    objects
  };
}

function drawSector(macro) {
  const u = unitsPerPx();
  const m = sectorModel(macro);
  const out = [];
  const R = m.radiusKm;
  out.push(`<polygon points="${hexPoints(0, 0, R)}" fill="${m.colour}0F" stroke="${m.colour}88" stroke-width="${2 * u}"/>`);
  out.push(`<text x="0" y="${-R * 0.93}" fill="${MUTED}" font-size="${12 * u}" text-anchor="middle" font-family="Bahnschrift, sans-serif" letter-spacing="0.1em">${esc(m.ownerLabel)}</text>`);
  const label = (x, y, text, fill, dy = -10) => `<text x="${x}" y="${y + dy * u}" fill="${fill}" font-size="${11 * u}" text-anchor="middle" font-family="Bahnschrift, sans-serif" paint-order="stroke" stroke="#070A0E" stroke-width="${3 * u}">${esc(text)}</text>`;
  const tri = (x, y, r, attrs) => `<path d="M${x} ${y - r * 1.15 * u}L${x + r * u} ${y + 0.75 * r * u}L${x - r * u} ${y + 0.75 * r * u}Z" ${attrs}/>`;
  const showLabels = vb.w < 260;

  if (m.you) {
    const x = m.you.x / 1000, y = -m.you.z / 1000;
    for (const r of [10, 25, 50]) {
      out.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${TEAL}" stroke-opacity="0.25" stroke-width="${1 * u}" stroke-dasharray="${4 * u} ${4 * u}"/>`);
      out.push(`<text x="${x + r * 0.71 + 3 * u}" y="${y - r * 0.71}" fill="${TEAL}" fill-opacity="0.6" font-size="${10 * u}" font-family="Consolas, monospace">${r} km</text>`);
    }
  }
  // Draw order: stations and gates, then ships, then you on top.
  const order = { gate: 0, station: 0, defence: 0, enemyOld: 1, ownStation: 2, contact: 3, enemy: 4, ownShip: 5, you: 6 };
  for (const o of [...m.objects].sort((a, b) => order[a.shape] - order[b.shape])) {
    const x = o.pos.x / 1000, y = -o.pos.z / 1000;
    const tip = `<title>${esc(o.title)}</title>`;
    const stroke = `stroke="${o.outline ?? '#070A0E'}" stroke-width="${(o.outline ? 2 : 1) * u}"`;
    switch (o.shape) {
      case 'gate':
        out.push(`<rect x="${x - 6 * u}" y="${y - 6 * u}" width="${12 * u}" height="${12 * u}" fill="${AMBER}" transform="rotate(45 ${x} ${y})" data-goto="${o.goto}" style="cursor:pointer">${tip}</rect>`);
        out.push(label(x, y, o.label, AMBER, -12));
        break;
      case 'defence':
      case 'station':
        out.push(o.shape === 'defence'
          ? `<polygon points="${hexPoints(x, y, 7 * u)}" fill="${o.colour}" ${stroke}>${tip}</polygon>`
          : `<rect x="${x - 5 * u}" y="${y - 5 * u}" width="${10 * u}" height="${10 * u}" fill="${o.colour}" ${stroke}>${tip}</rect>`);
        if (showLabels) out.push(label(x, y, o.label, o.colour));
        break;
      case 'enemyOld':
        out.push(tri(x, y, 5, `fill="none" stroke="${RED}" stroke-opacity="${o.faint ? 0.4 : 0.8}" stroke-width="${1.3 * u}"`).replace('/>', `>${tip}</path>`));
        break;
      case 'enemy':
        out.push(tri(x, y, 7, `fill="${RED}"`).replace('/>', `>${tip}</path>`));
        break;
      case 'contact':
        out.push(tri(x, y, 4.5, `fill="${o.colour}" fill-opacity="0.85"`).replace('/>', `>${tip}</path>`));
        break;
      case 'ownStation':
        out.push(`<rect x="${x - 7 * u}" y="${y - 7 * u}" width="${14 * u}" height="${14 * u}" fill="none" stroke="${TEAL}" stroke-width="${2.5 * u}">${tip}</rect>`);
        out.push(label(x, y, o.label, TEAL, -12));
        break;
      case 'ownShip':
        out.push(`<circle cx="${x}" cy="${y}" r="${5 * u}" fill="${TEAL}" fill-opacity="0.8">${tip}</circle>`);
        out.push(label(x, y, o.label, TEAL, -9));
        break;
      case 'you':
        out.push(`<path d="M${x} ${y - 11 * u}L${x + 8 * u} ${y + 9 * u}L${x} ${y + 4 * u}L${x - 8 * u} ${y + 9 * u}Z" fill="${TEAL}" stroke="#070A0E" stroke-width="${1.5 * u}"/>`);
        out.push(label(x, y, o.label, TEAL, -16));
        break;
    }
  }
  return out.join('');
}

// ---- side panel ------------------------------------------------------------

/** Replace an element's contents only when they changed, so buttons under the mouse survive ticks. */
function setHTML(el, html) {
  if (el.__html !== html) { el.innerHTML = html; el.__html = html; }
}

/** data-sector plus, when known, where to zoom. */
function at(macro, pos) {
  const xz = pos && Number.isFinite(pos.x) ? ` data-x="${pos.x}" data-z="${pos.z}"` : '';
  return `data-sector="${esc(macro ?? '')}"${xz}`;
}

function item(title, sub, right, rightClass, data) {
  return `<li><button type="button" ${data}><span class="t">${esc(title)}</span><span class="d ${rightClass}">${esc(right)}</span><span class="s">${esc(sub)}</span></button></li>`;
}

function renderSide() {
  // Credits live from Vantage Link (v10) while its hold lines are fresh, else from the save.
  const liveMoney = window.vantageHold?.()?.money;
  $('credits').textContent = Number.isFinite(liveMoney) ? liveMoney.toLocaleString('en-GB') + ' Cr' : save ? save.player.money.toLocaleString('en-GB') + ' Cr' : '–';

  const s = live?.ship;
  setHTML($('you'), s
    ? `<div class="you-name">${esc(s.name)}</div><div class="muted">${esc(s.sector)}${live.fromFleet ? ' · updated every 3 s (restart X4 for every second)' : ''}</div>
       <div class="you-grid">
         <div><div class="lbl">Hull</div><div class="num">${Math.round(s.hull)}%</div></div>
         <div><div class="lbl">Shield</div><div class="num">${Math.round(s.shield)}%</div></div>
         <div><div class="lbl">Speed</div><div class="num">${Number.isFinite(s.speed) ? Math.round(s.speed) : '–'}</div></div>
         <div><div class="lbl">Enemies</div><div class="num" style="color:${live.hostiles.length ? RED : TEAL}">${live.hostiles.length}</div></div>
         <div><div class="lbl">Friends</div><div class="num" style="color:${BLUE}">${(live.contacts ?? []).filter((c) => stance(c.owner) === 'friend').length}</div></div>
         <div><div class="lbl">Neutral</div><div class="num" style="color:${GREY}">${(live.contacts ?? []).filter((c) => stance(c.owner) !== 'friend').length}</div></div>
       </div>`
    : `<span class="muted">${status.link === 'none' ? 'Vantage Link isn\'t in the game yet: Settings → Game → INSTALL, then restart X4.' : status.live === 'missing' ? 'No game log. Start X4 with -logfile debuglog.txt.' : 'Waiting for the game… fly a ship to see live data.'}</span>`);

  const ct = live?.contacts ?? [];
  $('contact-count').textContent = ct.length ? `${ct.length} WITHIN 25 KM` : '';
  setHTML($('contacts'), ct.length
    ? ct.slice(0, 40).map((c) => {
        const st = stance(c.owner);
        return item(c.name, `${c.owner} · ${c.cls.replace('ship_', '').toUpperCase()} · ${st}`, km(c.dist) + ' km', st === 'friend' ? 'blue' : 'grey', at(live.ship?.sectorMacro, c));
      }).join('')
    : `<li class="empty">${s ? 'No other ships within 25 km.' : 'Live data needed.'}</li>`);

  const lt = live?.hostiles ?? [];
  $('live-count').textContent = lt.length ? `${lt.length} WITHIN 50 KM` : '';
  setHTML($('live-threats'), lt.length
    ? lt.slice(0, 30).map((h) => item(h.name, `${h.owner} · ${h.cls.replace('ship_', '').toUpperCase()}`, km(h.dist) + ' km', h.dist < 10000 ? 'red' : 'amber', at(live.ship?.sectorMacro, h))).join('')
    : `<li class="empty">${s ? 'None within 50 km.' : 'Live data needed.'}</li>`);

  const lf = liveFleet();
  $('near-when').textContent = lf ? 'LIVE' : 'AT LAST SAVE';
  if (lf) {
    const by = ownedBy(lf);
    // The ship you fly has its own list above.
    const flying = live?.ship?.code ?? (live?.ship && lf.owned.find((o) => o.kind === 'ship' && o.name === live.ship.name && o.sectorMacro === live.ship.sectorMacro)?.code);
    const ft = lf.threats.filter((t) => t.near !== flying);
    setHTML($('save-threats'), ft.length
      ? ft.slice(0, 40).map((t) => {
          const o = by.get(t.near);
          return item(`${o?.name || t.near} ← ${t.owner}`, `${t.name} · ${t.cls.replace('ship_', '').toUpperCase()} · ${o?.sector ?? ''}`, km(t.dist) + ' km', t.dist < 10000 ? 'red' : 'amber', at(o?.sectorMacro, t));
        }).join('')
      : `<li class="empty">No enemies within 50 km of your other ships and stations.</li>`);
  } else {
  const st = save?.threats ?? [];
  setHTML($('save-threats'), st.length
    ? st.slice(0, 30).map((t) => item(`${t.nearName} ← ${t.hostile.ownerName}`, `${t.hostile.label}${t.hostile.armed ? '' : ' · unarmed'} · ${t.hostile.sector}`, t.km + ' km', t.hostile.armed ? 'red' : 'amber', at(t.hostile.sectorMacro, t.hostile.pos))).join('')
    : `<li class="empty">${save ? 'No enemies within 50 km of your things.' : noSaveText()}</li>`);
  }

  const mineList = [...(save?.stations ?? []), ...(save?.ships ?? [])];
  const liveOwned = lf ? new Map(lf.owned.map((o) => [o.code, o])) : null;
  const danger = lf ? new Set(lf.threats.map((t) => t.near)) : new Set();
  setHTML($('fleet'), mineList.length
    ? mineList.map((t) => {
        const lo = liveOwned?.get(t.code);
        const hull = lo && Number.isFinite(lo.hull) && lo.hull < 100 ? ` · hull ${Math.round(lo.hull)}%` : '';
        const right = danger.has(t.code) ? 'ENEMY NEAR' : 'status' in t ? t.status : 'Station';
        return item(lo?.name || t.name || t.code, `${t.label} · ${lo?.sector ?? t.sector}${hull}`, right, danger.has(t.code) ? 'red' : 'teal', at(lo?.sectorMacro ?? t.sectorMacro, lo ?? t.pos));
      }).join('')
    : `<li class="empty">${save ? 'Nothing owned yet.' : noSaveText()}</li>`);
}

function renderBadges() {
  const sb = $('save-badge');
  sb.textContent = status.save === 'reading' ? `SAVE · READING ${status.saveFile ?? ''}`.toUpperCase() : status.saveFile ? `SAVE · ${status.saveFile}`.toUpperCase() : 'SAVE · NONE';
  sb.className = 'badge ' + (status.save === 'ready' ? 'on' : status.save === 'reading' ? 'warn' : '');
  const lb = $('live-badge');
  lb.textContent = { live: 'LIVE', demo: 'LIVE · DEMO', stale: 'LIVE · PAUSED', waiting: 'LIVE · WAITING', missing: 'LIVE · OFF' }[status.live] ?? 'LIVE · OFF';
  lb.className = 'badge ' + (status.live === 'live' ? 'on' : status.live === 'demo' ? 'demo' : status.live === 'stale' || status.live === 'waiting' ? 'warn' : '');
  lb.title = status.live === 'demo' ? 'X4 isn\'t sending live data, so Vantage is playing a recorded session. It stops as soon as the game is running.' : '';
  renderSetup();
  renderSide();
}

/** The one thing a new player has to do by hand, said plainly until it's done. "GOT IT" hides it until Vantage restarts. */
function renderSetup() {
  const el = $('setup-banner');
  const say = status.linkRestart ? `<b>VANTAGE LINK WAS UPDATED:</b> load your save again (or restart X4) to use it. Until then the newest buttons (fleet orders, routes) won't work.`
    : !status.gameDir || status.live === 'live' || status.linkAsk ? '' // linkAsk: the pop-up is asking already
    : status.link === 'none' ? `<b>VANTAGE LINK ISN'T IN YOUR GAME YET.</b> It sends live data from X4 to this deck. <button type="button" class="key" data-setup="install">OPEN SETTINGS → GAME</button>`
    : status.log === false ? `<b>ONE STEP LEFT FOR LIVE DATA:</b> in Steam, right-click <b>X4: Foundations</b> → <b>Properties</b> → <b>General</b> → <b>Launch options</b>, add <code>-logfile debuglog.txt</code>, then start (or restart) X4.`
    : '';
  const key = say.slice(0, 40);
  const show = say && sessionStorage.getItem('vantage.setupHidden') !== key;
  if (show) el.innerHTML = `<span>${say}</span><button type="button" class="key" data-setup="hide">GOT IT</button>`;
  el.hidden = !show;
  el.dataset.key = key;
}
$('setup-banner').addEventListener('click', (e) => {
  const b = e.target.closest('[data-setup]');
  if (!b) return;
  if (b.dataset.setup === 'install') window.vantageOpenSettings?.('game');
  else { sessionStorage.setItem('vantage.setupHidden', $('setup-banner').dataset.key); renderSetup(); }
});

// ---- input -----------------------------------------------------------------

svg.addEventListener('wheel', (e) => {
  if (!vb) return;
  e.preventDefault();
  const rect = svg.getBoundingClientRect();
  const mx = vb.x + ((e.clientX - rect.left) / rect.width) * vb.w;
  const my = vb.y + ((e.clientY - rect.top) / rect.height) * vb.h;
  const f = Math.exp(e.deltaY * 0.0015);
  vb = { x: mx - (mx - vb.x) * f, y: my - (my - vb.y) * f, w: vb.w * f, h: vb.h * f };
  render();
}, { passive: false });

let drag = null;
svg.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: false }; svg.setPointerCapture(e.pointerId); });
svg.addEventListener('pointermove', (e) => {
  if (!drag || !vb) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  svg.classList.add('dragging');
  const u = unitsPerPx();
  vb = { ...vb, x: vb.x - dx * u, y: vb.y - dy * u };
  drag.x = e.clientX; drag.y = e.clientY;
  render();
});
svg.addEventListener('pointerup', (e) => {
  const wasDrag = drag?.moved;
  drag = null;
  svg.classList.remove('dragging');
  if (wasDrag) return;
  const target = document.elementFromPoint(e.clientX, e.clientY);
  const gate = target?.closest('[data-goto]');
  const hex = target?.closest('[data-macro]');
  if (gate) { follow = false; $('follow').checked = false; showSector(gate.getAttribute('data-goto')); }
  else if (hex) { follow = false; $('follow').checked = false; showSector(hex.getAttribute('data-macro')); }
});

document.querySelector('.side').addEventListener('click', (e) => {
  const b = e.target.closest('[data-sector]');
  const m = b?.getAttribute('data-sector');
  const focus = b?.hasAttribute('data-x') ? { x: Number(b.getAttribute('data-x')), z: Number(b.getAttribute('data-z')) } : undefined;
  if (m) { follow = false; $('follow').checked = false; showSector(m, focus); }
});
$('btn-galaxy').addEventListener('click', showGalaxy);
$('btn-here').addEventListener('click', () => {
  const m = live?.ship?.sectorMacro || save?.ships.find((t) => t.id === save.playerIn)?.sectorMacro;
  if (m) showSector(m, live?.ship?.sectorMacro === m ? live.ship : undefined);
});
$('follow').addEventListener('change', (e) => {
  follow = e.target.checked;
  if (follow && live?.ship?.sectorMacro) showSector(live.ship.sectorMacro, live.ship);
});
$('btn-2d').addEventListener('click', () => {
  if (!use3d) return;
  use3d = false;
  localStorage.setItem('vantage.map3d', '0');
  if (view.mode === 'sector') view.key = ++viewKey;
  render();
});
$('btn-3d').addEventListener('click', () => {
  if (use3d && view.mode === 'sector') return;
  use3d = true;
  localStorage.setItem('vantage.map3d', use3d ? '1' : '0');
  if (use3d && view.mode === 'galaxy') {
    // 3D is for sectors: open the one you're in (or your first ship's).
    const m = live?.ship?.sectorMacro || save?.ships?.[0]?.sectorMacro;
    if (m) { showSector(m, live?.ship?.sectorMacro === m ? live.ship : undefined); return; }
  }
  if (view.mode === 'sector') view.key = ++viewKey;
  render();
});
$('btn-models').addEventListener('click', () => { window.Map3D?.models(!window.Map3D.models()); render(); });
$('btn-top').addEventListener('click', () => window.Map3D?.topDown(view.mode === 'sector' ? sectorModel(view.macro) : null));

/** For map3d.js: going through a gate, and saying it has loaded. */
window.VantageMap = {
  goto(macro) { follow = false; $('follow').checked = false; showSector(macro); },
  ready3d() { render(); }
};

window.addEventListener('resize', () => {
  if (!vb) return;
  setBox(vb.x, vb.y, vb.w, vb.h);
  render();
});

// ---- start -----------------------------------------------------------------

(async () => {
  status = (await load('/api/status')) ?? {};
  renderBadges();
  await loadGalaxy();
  await loadSave();
  if (!galaxy) $('loading').textContent = 'Loading the galaxy… (the server is still reading the game files)';
  const retry = setInterval(async () => {
    if (!galaxy) await loadGalaxy();
    if (!save) await loadSave();
    if (galaxy && save) clearInterval(retry);
  }, 2000);
  connectLive();
})();
