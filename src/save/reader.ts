// Streaming reader for X4: Foundations save games (gzipped XML, often 300+ MB unpacked).
// It never holds the whole file: it unzips and parses in one pass and keeps only what
// the deck shows (the player, their ships and stations, cargo, orders and standings).
//
// Layout of a save, as far as this reader cares:
//   <savegame>
//     <info> <save name date/> <game version build time start/> <player name location money/> </info>
//     <universe>
//       <factions> <faction id="player"> <relations> <relation faction relation/> ...
//       <component class="galaxy"> ... cluster > sector > zone > ship or station ...
//         a ship or station can hold docked ships, storage (with <ware ware amount/>), <orders>, etc.

import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createGunzip } from 'node:zlib';
import { SaxesParser } from 'saxes';
import type { GameMap, Vec2 } from '../gamedata/map.ts';
import type { GameNames } from '../gamedata/names.ts';
import { orderLabel, shipLabel, sizeClass, stationKind } from './macros.ts';

export interface CargoItem {
  ware: string;
  name: string;
  amount: number;
}

export interface OwnedThing {
  id: string;
  code: string;
  /** The player's own name for it, or '' if they never named it. */
  name: string;
  macro: string;
  /** "Teladi L solid miner", "Factory"… */
  label: string;
  sectorMacro: string;
  /** The sector's name from the game's text, or '' without game data. */
  sector: string;
  cargo: CargoItem[];
  /** Position inside its sector in metres (x east, z north), or null if unknown. */
  pos: Vec2 | null;
}

export interface OwnedShip extends OwnedThing {
  size: string;
  /** The standing order, e.g. MiningRoutine, TradeRoutine. */
  defaultOrder: string;
  /** What it is doing right now, e.g. DockAt, TradePerform. Empty when idle on its standing order. */
  currentOrder: string;
  /** Plain words for what it is doing: "Mining", "Docking"… */
  status: string;
  /** Code of the player station or ship it is docked at, '' if none, 'npc' if docked elsewhere. */
  dockedAt: string;
  /** Name of where it is docked: the player's name for it, its code, or 'NPC station'. */
  dockedAtName: string;
}

export type OwnedStation = OwnedThing;

export interface FactionStanding {
  id: string;
  name: string;
  /** The save's raw value, -1 to 1. */
  relation: number;
  /** What the game shows, -30 to +30. */
  standing: number;
}

export interface SaveSummary {
  file: string;
  saveName: string;
  /** When the game wrote it (from the save itself). */
  savedAt: Date | null;
  gameVersion: string;
  gameBuild: string;
  gameStart: string;
  playSeconds: number;
  player: { name: string; money: number; location: string; locationRef: string };
  /** Id of the ship (or station) the player is in, '' if not found. */
  playerIn: string;
  ships: OwnedShip[];
  stations: OwnedStation[];
  factions: FactionStanding[];
  sectors: SectorState[];
  /** Stations of other factions that the player has discovered. */
  knownStations: MapObject[];
  /** Hostile ships (S and bigger) anywhere in the universe at save time. */
  hostiles: MapObject[];
  /** Hostiles within range of the player's ships and stations, nearest first. */
  threats: Threat[];
  /** How every station in the galaxy is built (any owner), by station code: for the deck's 3D holograms. */
  stationLayouts: Record<string, StationLayout>;
  /** Every station's buy and sell offers with an amount above 0. */
  offers: TradeOffer[];
  dlc: string[];
  parseMs: number;
}

/** A station's build plan: <construction><sequence><entry macro> with offsets relative to the station. */
/** A station's standing offer to buy or sell a ware, from <trade><offers> in the save. */
export interface TradeOffer {
  /** The station's code. */
  station: string;
  owner: string;
  sectorMacro: string;
  ware: string;
  wareName: string;
  /** 'sell': the station sells it (you buy there). 'buy': the station buys it (you sell there). */
  kind: 'buy' | 'sell';
  /** Credits per unit. */
  price: number;
  amount: number;
}

export interface StationLayout {
  macro: string;
  owner: string;
  sectorMacro: string;
  /** The station's own rotation in its zone, degrees. */
  yaw: number;
  pitch: number;
  roll: number;
  modules: StationModule[];
}

export interface StationModule {
  macro: string;
  /** Metres from the station's origin. */
  x: number;
  y: number;
  z: number;
  /** Degrees. */
  yaw: number;
  pitch: number;
  roll: number;
}

/** Something on the map that isn't the player's: a known station, or a hostile ship. */
export interface MapObject {
  id: string;
  code: string;
  kind: 'station' | 'ship';
  macro: string;
  label: string;
  owner: string;
  ownerName: string;
  sectorMacro: string;
  sector: string;
  pos: Vec2 | null;
  hostile: boolean;
  /** A warship (fighter up to carrier), not a miner, trader or builder. */
  armed: boolean;
}

export interface SectorState {
  macro: string;
  name: string;
  owner: string;
  ownerName: string;
  /** The player has discovered it. */
  known: boolean;
}

/** A hostile ship near one of the player's ships or stations. */
export interface Threat {
  /** Id of the player's ship or station. */
  near: string;
  nearName: string;
  hostile: MapObject;
  /** Distance in km. */
  km: number;
}

export interface SaveFile {
  name: string;
  path: string;
  modified: Date;
  bytes: number;
}

/** The game's -30..+30 standing from a raw relation. +10 friend, -10 enemy, -25 kill on sight. */
export function uiStanding(relation: number): number {
  const a = Math.abs(relation);
  if (a < 0.001) return 0;
  return Math.round(Math.sign(relation) * Math.min(30, Math.log10(a * 1000) * 10));
}

/** Saves in a profile's save folder, newest first. */
export async function listSaves(saveDir: string): Promise<SaveFile[]> {
  const files = (await readdir(saveDir)).filter((f) => /\.xml(\.gz)?$/i.test(f));
  const out = await Promise.all(files.map(async (f) => {
    const p = join(saveDir, f);
    const s = await stat(p);
    return { name: f.replace(/\.xml(\.gz)?$/i, ''), path: p, modified: s.mtime, bytes: s.size };
  }));
  return out.sort((a, b) => b.modified.getTime() - a.modified.getTime());
}

export interface SaveHeader {
  name: string;
  /** The save's own name in the game's load menu (often empty for quick- and autosaves). */
  saveName: string;
  savedAt: string | null;
  modified: string;
  bytes: number;
  player: string;
  location: string;
  money: number;
  playSeconds: number;
  gameVersion: string;
}

/** Just the <info> header at the top of a save (a few KB in), for the save picker. Stops reading straight after. */
export async function peekSave(file: SaveFile, names?: GameNames): Promise<SaveHeader> {
  const h: SaveHeader = { name: file.name, saveName: '', savedAt: null, modified: file.modified.toISOString(), bytes: file.bytes, player: '', location: '', money: 0, playSeconds: 0, gameVersion: '' };
  const raw = createReadStream(file.path);
  const src = /\.gz$/i.test(file.path) ? raw.pipe(createGunzip()) : raw;
  const parser = new SaxesParser();
  let done = false;
  parser.on('opentag', (t) => {
    const a = t.attributes as Record<string, string>;
    if (t.name === 'save') { h.saveName = a.name ?? ''; if (a.date) h.savedAt = new Date(Number(a.date) * 1000).toISOString(); }
    else if (t.name === 'game') { h.playSeconds = Number(a.time ?? 0); h.gameVersion = a.version ?? ''; }
    else if (t.name === 'player') { h.player = a.name ?? ''; h.money = Number(a.money ?? 0); h.location = names && a.location ? names.ref(a.location) : a.location ?? ''; }
  });
  parser.on('closetag', (t) => { if (t.name === 'info') done = true; });
  try {
    for await (const chunk of src) {
      parser.write(chunk.toString('utf8'));
      if (done) break;
    }
  } catch { /* a damaged or half-written save: keep what was read */ } finally {
    raw.destroy();
  }
  return h;
}

interface Frame {
  tag: string;
  /** Set on <component> frames. */
  cls?: string;
  macro?: string;
  /** Index into `entities` when this component is a ship or station (any owner). */
  entity?: number;
  /** The component's own offset, from its direct <offset><position/>. */
  pos?: Vec2;
  /** Station components: their code. */
  code?: string;
  /** Station components: their build plan, being filled in. */
  layout?: StationLayout;
  /** <entry> frames inside a station's <sequence>. */
  module?: StationModule;
}

interface Entity {
  id: string;
  /** Id of the ship or station it is docked in, '' if in open space. */
  parentId: string;
  owned: OwnedShip | OwnedStation | null;
  other: MapObject | null;
  isShip: boolean;
  cargo: Map<string, number>;
}

const ALWAYS_HOSTILE = new Set(['xenon', 'khaak']);
const ARMED = /_(fighter|heavyfighter|interceptor|scout|corvette|frigate|destroyer|carrier|battleship|gunboat|bomber)_/i;

export interface ReadOptions {
  /** Game names, for sector and ware names. Without it, macros and ids are shown. */
  names?: GameNames;
  /** Galaxy layout, for zone positions. Without it, positions in default zones are unknown. */
  map?: GameMap;
  /** How close a hostile must be to count as a threat, in km. Default 50. */
  threatKm?: number;
}

export async function readSave(path: string, opts: ReadOptions = {}): Promise<SaveSummary> {
  const t0 = performance.now();
  const names = opts.names;
  const sum: SaveSummary = {
    file: basename(path), saveName: '', savedAt: null, gameVersion: '', gameBuild: '', gameStart: '',
    playSeconds: 0, player: { name: '', money: 0, location: '', locationRef: '' }, playerIn: '',
    ships: [], stations: [], factions: [], sectors: [], knownStations: [], hostiles: [], threats: [], stationLayouts: {}, offers: [], dlc: [], parseMs: 0
  };
  const map = opts.map;
  const relation = new Map<string, number>();
  const isHostile = (owner: string) => ALWAYS_HOSTILE.has(owner) || uiStanding(relation.get(owner) ?? 0) <= -10;
  /** Sector-relative positions of every ship and station in open space, by id. */
  const posById = new Map<string, Vec2>();
  const parentOf = new Map<string, string>();
  const placed: Array<{ id: string; target: { pos: Vec2 | null } }> = [];
  const sectorName = (m: string) => (names && m && names.macro(m)) || '';

  const stack: Frame[] = [];
  const entities: Entity[] = [];
  const entityStack: number[] = [];
  const sectorStack: string[] = [];
  let inInfo = false;
  let inPatches = false;
  let factionId = '';

  const parser = new SaxesParser();

  const nearestComponent = (): Frame | undefined => {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i].tag === 'component') return stack[i];
    return undefined;
  };

  parser.on('opentag', (node) => {
    const tag = node.name;
    const a = node.attributes as Record<string, string>;
    const frame: Frame = { tag };
    const depth = stack.length; // 0 = <savegame>

    if (depth === 1 && tag === 'info') inInfo = true;
    if (inInfo) {
      if (tag === 'patches') inPatches = true;
      else if (tag === 'history') inPatches = false;
      else if (tag === 'save') {
        sum.saveName = a.name ?? '';
        if (a.date) sum.savedAt = new Date(Number(a.date) * 1000);
      } else if (tag === 'game') {
        sum.gameVersion = a.version ?? '';
        sum.gameBuild = a.build ?? '';
        sum.gameStart = a.start ?? '';
        sum.playSeconds = Number(a.time ?? 0);
      } else if (tag === 'player' && depth === 2) {
        sum.player.name = a.name ?? '';
        sum.player.money = Number(a.money ?? 0);
        sum.player.locationRef = a.location ?? '';
        sum.player.location = names && a.location ? names.ref(a.location) : a.location ?? '';
      } else if (tag === 'patch' && inPatches && a.name) sum.dlc.push(a.name);
    }

    // universe > factions > faction > relations > relation
    if (tag === 'faction' && depth === 3 && stack[2]?.tag === 'factions') factionId = a.id ?? '';
    if (tag === 'relation' && factionId === 'player' && stack[depth - 1]?.tag === 'relations' && depth === 5) {
      const r = Number(a.relation ?? 0);
      sum.factions.push({ id: a.faction, name: names ? names.faction(a.faction) : a.faction, relation: r, standing: uiStanding(r) });
      relation.set(a.faction, r);
    }

    if (tag === 'component') {
      const cls = a.class ?? '';
      frame.cls = cls;
      frame.macro = a.macro ?? '';
      if (cls === 'sector') {
        sectorStack.push(a.macro ?? '');
        const owner = a.owner ?? '';
        sum.sectors.push({ macro: a.macro ?? '', name: sectorName(a.macro ?? ''), owner, ownerName: names && owner ? names.faction(owner) : owner, known: a.known === '1' || (a.knownto ?? '').includes('player') });
      }
      const isShip = cls.startsWith('ship_');
      if (isShip || cls === 'station') {
        const sectorMacro = sectorStack[sectorStack.length - 1] ?? '';
        let owned: OwnedShip | OwnedStation | null = null;
        if (a.owner === 'player') {
          const base: OwnedThing = {
            id: a.id ?? '', code: a.code ?? '', name: a.name ?? '', macro: a.macro ?? '',
            label: isShip ? shipLabel(a.macro ?? '') : stationKind(a.macro ?? ''),
            sectorMacro, sector: sectorName(sectorMacro), cargo: [], pos: null
          };
          if (isShip) {
            const parent = entityStack.length ? entities[entityStack[entityStack.length - 1]] : undefined;
            const dockedAt = parent ? (parent.owned ? parent.owned.code : 'npc') : '';
            const ship: OwnedShip = { ...base, size: sizeClass(cls), defaultOrder: '', currentOrder: '', status: '', dockedAt, dockedAtName: '' };
            sum.ships.push(ship);
            owned = ship;
          } else {
            sum.stations.push(base);
            owned = base;
          }
        }
        let other: MapObject | null = null;
        const owner = a.owner ?? '';
        if (!owned && owner) {
          const known = (a.knownto ?? '').includes('player');
          const hostile = isHostile(owner);
          if ((!isShip && known) || (isShip && hostile && cls !== 'ship_xs')) {
            other = {
              id: a.id ?? '', code: a.code ?? '', kind: isShip ? 'ship' : 'station', macro: a.macro ?? '',
              label: isShip ? shipLabel(a.macro ?? '') : stationKind(a.macro ?? ''),
              owner, ownerName: names ? names.faction(owner) : owner, sectorMacro, sector: sectorName(sectorMacro), pos: null, hostile,
              armed: isShip && ARMED.test(a.macro ?? '')
            };
            (isShip ? sum.hostiles : sum.knownStations).push(other);
          }
        }
        if (!isShip && a.code) {
          frame.code = a.code;
          frame.layout = { macro: a.macro ?? '', owner, sectorMacro, yaw: 0, pitch: 0, roll: 0, modules: [] };
          sum.stationLayouts[a.code] = frame.layout;
        }
        const parentId = entityStack.length ? entities[entityStack[entityStack.length - 1]].id : '';
        frame.entity = entities.length;
        entities.push({ id: a.id ?? '', parentId, owned, other, isShip, cargo: new Map() });
        entityStack.push(frame.entity);
      } else if (cls === 'player') {
        const e = entityStack.length ? entities[entityStack[entityStack.length - 1]] : undefined;
        if (e?.owned) sum.playerIn = e.owned.id;
      }
    }

    // <orders> sits directly inside the ship's own <component>.
    if (tag === 'order' && stack[depth - 1]?.tag === 'orders') {
      const owner = stack[depth - 2];
      if (owner?.entity !== undefined) {
        const e = entities[owner.entity];
        if (e.owned && e.isShip) {
          const ship = e.owned as OwnedShip;
          if (a.default === '1') ship.defaultOrder = a.order ?? '';
          else if (!ship.currentOrder) ship.currentOrder = a.order ?? '';
        }
      }
    }

    // Positions: <offset default="1"/> on a zone means "where the map file puts it";
    // otherwise <offset><position x y z/></offset> directly inside a component.
    if (tag === 'offset' && a.default === '1') {
      const comp = stack[depth - 1];
      if (comp?.tag === 'component' && comp.cls === 'zone' && map && comp.macro) comp.pos = map.zone(comp.macro);
    }
    if (tag === 'position' && stack[depth - 1]?.tag === 'offset' && stack[depth - 2]?.tag === 'component') {
      const comp = stack[depth - 2];
      if (!comp.pos) comp.pos = { x: Number(a.x ?? 0), z: Number(a.z ?? 0) };
    }

    // Station build plans: the station's <offset><rotation/>, and <construction><sequence><entry macro> modules.
    if (tag === 'rotation' && stack[depth - 1]?.tag === 'offset') {
      const holder = stack[depth - 2];
      const target = holder?.module ?? (holder?.tag === 'component' ? holder.layout : undefined);
      if (target) { target.yaw = Number(a.yaw ?? 0); target.pitch = Number(a.pitch ?? 0); target.roll = Number(a.roll ?? 0); }
    }
    if (tag === 'entry' && a.macro && stack[depth - 1]?.tag === 'sequence' && stack[depth - 2]?.tag === 'construction') {
      const station = stack[depth - 3];
      if (station?.layout) {
        frame.module = { macro: a.macro, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
        station.layout.modules.push(frame.module);
      }
    }
    if (tag === 'position' && stack[depth - 1]?.tag === 'offset' && stack[depth - 2]?.module) {
      const m = stack[depth - 2].module!;
      m.x = Number(a.x ?? 0); m.y = Number(a.y ?? 0); m.z = Number(a.z ?? 0);
    }

    // Trade offers: <trade buyer|seller ware price amount> anywhere inside a station's <offers>. Prices are in cents.
    if (tag === 'trade' && a.ware && (a.buyer || a.seller) && Number(a.amount) > 0) {
      let inOffers = false;
      for (let i = depth - 1; i >= 0; i--) {
        const f = stack[i];
        if (f.tag === 'offers') inOffers = true;
        if (f.tag === 'component') {
          if (inOffers && f.code && f.layout) {
            sum.offers.push({
              station: f.code, owner: f.layout.owner, sectorMacro: f.layout.sectorMacro, ware: a.ware,
              wareName: names ? names.ware(a.ware) : a.ware, kind: a.seller ? 'sell' : 'buy',
              price: Number(a.price ?? 0) / 100, amount: Number(a.amount)
            });
          }
          break;
        }
      }
    }

    // Cargo: <ware ware amount/> inside a storage component that belongs to the nearest ship or station.
    if (tag === 'ware' && a.ware && a.amount && entityStack.length) {
      const comp = nearestComponent();
      if (comp?.cls === 'storage') {
        const e = entities[entityStack[entityStack.length - 1]];
        if (e.owned) e.cargo.set(a.ware, (e.cargo.get(a.ware) ?? 0) + Number(a.amount));
      }
    }

    stack.push(frame);
  });

  parser.on('closetag', () => {
    const frame = stack.pop();
    if (!frame) return;
    if (frame.tag === 'info') inInfo = false;
    if (frame.tag === 'patches') inPatches = false;
    if (frame.tag === 'faction') factionId = '';
    if (frame.tag === 'component') {
      if (frame.cls === 'sector') sectorStack.pop();
      if (frame.entity !== undefined) {
        entityStack.pop();
        const e = entities[frame.entity];
        const target = e.owned ?? e.other;
        if (e.parentId) {
          parentOf.set(e.id, e.parentId);
          if (target) placed.push({ id: e.id, target });
        } else {
          let zone: Vec2 | undefined;
          for (let i = stack.length - 1; i >= 0; i--) if (stack[i].cls === 'zone') { zone = stack[i].pos; break; }
          const own = frame.pos ?? { x: 0, z: 0 };
          const p = zone ? { x: zone.x + own.x, z: zone.z + own.z } : null;
          if (p) posById.set(e.id, p);
          if (target) target.pos = p;
        }
        if (e.owned) {
          e.owned.cargo = [...e.cargo].map(([ware, amount]) => ({ ware, name: names ? names.ware(ware) : ware, amount }))
            .sort((x, y) => y.amount - x.amount);
        }
        entities[frame.entity] = { id: e.id, parentId: '', owned: null, other: null, isShip: false, cargo: new Map() }; // free memory
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    const src = createReadStream(path);
    const text = /\.gz$/i.test(path) ? src.pipe(createGunzip()) : src;
    text.setEncoding('utf8');
    parser.on('error', reject);
    text.on('data', (chunk: string) => {
      try { parser.write(chunk); } catch (err) { src.destroy(); reject(err); }
    });
    text.on('end', () => { try { parser.close(); resolve(); } catch (err) { reject(err); } });
    text.on('error', reject);
    src.on('error', reject);
  });

  const byCode = new Map<string, OwnedThing>([...sum.stations, ...sum.ships].map((t) => [t.code, t]));
  for (const sh of sum.ships) {
    sh.status = orderLabel(sh.currentOrder || sh.defaultOrder);
    if (sh.dockedAt === 'npc') sh.dockedAtName = 'NPC station';
    else if (sh.dockedAt) sh.dockedAtName = byCode.get(sh.dockedAt)?.name || sh.dockedAt;
  }
  // Docked things sit where their carrier or station sits.
  for (const { id, target } of placed) {
    let cur = parentOf.get(id);
    for (let hops = 0; cur && hops < 6; hops++) {
      const p = posById.get(cur);
      if (p) { target.pos = p; break; }
      cur = parentOf.get(cur);
    }
  }

  // Threats: hostiles in the same sector within range of anything the player owns.
  const rangeM = (opts.threatKm ?? 50) * 1000;
  const bySector = new Map<string, MapObject[]>();
  for (const h of sum.hostiles) if (h.pos) {
    const list = bySector.get(h.sectorMacro) ?? [];
    list.push(h);
    bySector.set(h.sectorMacro, list);
  }
  for (const mine of [...sum.ships, ...sum.stations]) {
    if (!mine.pos) continue;
    for (const h of bySector.get(mine.sectorMacro) ?? []) {
      const d = Math.hypot(h.pos!.x - mine.pos.x, h.pos!.z - mine.pos.z);
      if (d <= rangeM) sum.threats.push({ near: mine.id, nearName: mine.name || mine.code, hostile: h, km: Math.round(d / 100) / 10 });
    }
  }
  // Warships first, then by distance.
  sum.threats.sort((x, y) => Number(y.hostile.armed) - Number(x.hostile.armed) || x.km - y.km);
  sum.factions.sort((x, y) => y.relation - x.relation);
  sum.parseMs = Math.round(performance.now() - t0);
  return sum;
}
