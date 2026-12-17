// Turns Vantage Link's log lines into one snapshot per game tick:
//   VANTAGE|tick|<game s>|<count>        starts a new tick
//   VANTAGE|ship|name|hull|shield|speed|sector|x|z|sectorMacro|y
// (from v6 every position line ends with y, the height; from v7 then the macro (not for stations) and
// yaw|pitch|roll in radians, relative to the zone; older lines read as 0)
//   VANTAGE|hostile|name|owner|dist|class|x|z    enemies within 50 km
//   VANTAGE|contact|name|owner|dist|class|x|z    other NPC ships within 25 km
//
// Every 3 seconds Vantage Link also scans everything the player owns:
//   VANTAGE|fleet|<game s>               starts a fleet scan
//   VANTAGE|owned|code|name|kind|hull|shield|sector|sectorMacro|x|z|y|macro|yaw|pitch|roll|order|commander|commander code|aboard|has captain (v13)
//   VANTAGE|threat|ownerCode|name|owner|dist|class|x|z
//   VANTAGE|station|code|name|owner|sectorMacro|x|z   stations in the player's sector
//   VANTAGE|fleetend|<count>             ends it; it is published as a FleetScan
// A snapshot is published shortly after its last line arrives (the game writes a tick's
// lines together), so the deck is never more than a fraction of a second behind the log.

import { EventEmitter } from 'node:events';
import type { LinkLine } from './logtail.ts';

export interface LiveShip {
  /** The ship's macro, for its hologram ('' from links older than v7). */
  macro?: string;
  name: string;
  hull: number;
  shield: number;
  speed: number;
  sector: string;
  sectorMacro: string;
  x: number;
  z: number;
  /** Height in metres (0 from links older than v6). */
  y: number;
  /** Heading in degrees, relative to the zone (0 from links older than v7). */
  yaw: number;
  pitch: number;
  roll: number;
}

export interface LiveHostile {
  macro?: string;
  name: string;
  owner: string;
  /** ship_s, ship_m… */
  cls: string;
  /** Metres from the player's ship. */
  dist: number;
  x: number;
  z: number;
  /** Height in metres (0 from links older than v6). */
  y: number;
  /** Heading in degrees, relative to the zone (0 from links older than v7). */
  yaw: number;
  pitch: number;
  roll: number;
}

export interface LiveSnapshot {
  /** Game time in seconds. */
  gameTime: number;
  tick: number;
  /** When Vantage read it (ms since epoch). */
  at: number;
  ship: LiveShip | null;
  hostiles: LiveHostile[];
  /** Non-hostile NPC ships within 25 km, nearest first. */
  contacts: LiveHostile[];
}

export interface LiveOwned {
  macro?: string;
  /** v13: the ship's current order, in the game's words ("Fly and Wait"), its commander and whether you're aboard. */
  order?: string;
  commander?: string;
  commanderCode?: string;
  aboard?: boolean;
  /** v13: false when the ship has no captain or pilot, so it can't carry out orders. */
  pilot?: boolean;
  code: string;
  name: string;
  kind: 'ship' | 'station';
  hull: number;
  shield: number;
  sector: string;
  sectorMacro: string;
  x: number;
  z: number;
  /** Height in metres (0 from links older than v6). */
  y: number;
  /** Heading in degrees, relative to the zone (0 from links older than v7). */
  yaw: number;
  pitch: number;
  roll: number;
}

export interface LiveThreat extends LiveHostile {
  /** Code of the owned ship or station it is near. */
  near: string;
}

export interface LiveStation {
  code: string;
  name: string;
  owner: string;
  sectorMacro: string;
  x: number;
  z: number;
  /** Height in metres (0 from links older than v6). */
  y: number;
  /** Heading in degrees, relative to the zone (0 from links older than v7). */
  yaw: number;
  pitch: number;
  roll: number;
}

export interface FleetScan {
  gameTime: number;
  at: number;
  owned: LiveOwned[];
  /** Nearest first. */
  threats: LiveThreat[];
  /** Every station in the sector the player is in. */
  stations: LiveStation[];
}

/** "1234.5m" or "1234.5" → 1234.5; anything else → NaN. */
const num = (s: string | undefined) => parseFloat(s ?? '');
/** The game writes classes as "class.ship_s"; keep "ship_s". */
/** Height: the last field, which older link versions don't send. */
const height = (s: string | undefined) => { const v = parseFloat(s ?? ''); return Number.isFinite(v) ? v : 0; };
/** An angle as the game writes it ("1.57rad", or "90deg") in degrees; 0 if missing. */
export const degrees = (s: string | undefined) => {
  const v = parseFloat(s ?? '');
  if (!Number.isFinite(v)) return 0;
  return /deg/i.test(s ?? '') ? v : (v * 180) / Math.PI;
};
/** Fields [macro?, yaw, pitch, roll] from index i (v7). */
const orient = (f: string[], i: number, withMacro = true) => {
  const o = withMacro ? 1 : 0;
  return { ...(withMacro ? { macro: (f[i] ?? '').toLowerCase() } : {}), yaw: degrees(f[i + o]), pitch: degrees(f[i + o + 1]), roll: degrees(f[i + o + 2]) };
};
const cls = (s: string | undefined) => (s ?? '').replace(/^class\./, '');

export class SnapshotBuilder extends EventEmitter {
  private cur: LiveSnapshot | null = null;
  private timer: NodeJS.Timeout | undefined;
  private readonly settleMs: number;
  last: LiveSnapshot | null = null;
  private fleet: FleetScan | null = null;
  lastFleet: FleetScan | null = null;

  /** settleMs: how long after a tick's last line to publish it. */
  constructor(settleMs = 120) {
    super();
    this.settleMs = settleMs;
  }

  add(l: LinkLine): void {
    if (this.addFleet(l)) return;
    if (l.kind === 'tick') {
      this.flush();
      this.cur = { gameTime: num(l.fields[0]), tick: num(l.fields[1]), at: l.at, ship: null, hostiles: [], contacts: [] };
    } else if (!this.cur) {
      return; // lines from a tick we joined half-way through
    } else if (l.kind === 'ship') {
      const [name, hull, shield, speed, sector, x, z, sectorMacro, y] = l.fields;
      this.cur.ship = { name, hull: num(hull), shield: num(shield), speed: num(speed), sector, sectorMacro: (sectorMacro ?? '').toLowerCase(), x: num(x), z: num(z), y: height(y), ...orient(l.fields, 9) };
    } else if (l.kind === 'hostile' || l.kind === 'contact') {
      const [name, owner, dist, klass, x, z, y] = l.fields;
      (l.kind === 'hostile' ? this.cur.hostiles : this.cur.contacts).push({ name, owner: (owner ?? '').replace(/^faction\./, ''), cls: cls(klass), dist: num(dist), x: num(x), z: num(z), y: height(y), ...orient(l.fields, 7) });
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.settleMs);
  }

  /** Fleet-scan lines; true if the line was one. */
  private addFleet(l: LinkLine): boolean {
    switch (l.kind) {
      case 'fleet':
        this.fleet = { gameTime: num(l.fields[0]), at: l.at, owned: [], threats: [], stations: [] };
        return true;
      case 'owned': {
        if (!this.fleet) return true;
        const [code, name, kind, hull, shield, sector, sectorMacro, x, z, y] = l.fields;
        this.fleet.owned.push({ code, name, kind: kind === 'station' ? 'station' : 'ship', hull: num(hull), shield: num(shield), sector, sectorMacro: (sectorMacro ?? '').toLowerCase(), x: num(x), z: num(z), y: height(y), ...orient(l.fields, 10) });
        if (l.fields.length > 14) {
          const o = this.fleet.owned[this.fleet.owned.length - 1];
          const [order, commander, commanderCode, aboard, pilot] = l.fields.slice(14).map((f) => (f === 'null' ? '' : f ?? ''));
          Object.assign(o, { order, commander, commanderCode, aboard: aboard === '1', pilot: pilot !== '0' });
        }
        return true;
      }
      case 'threat': {
        if (!this.fleet) return true;
        const [near, name, owner, dist, klass, x, z, y] = l.fields;
        this.fleet.threats.push({ near, name, owner: (owner ?? '').replace(/^faction\./, ''), cls: cls(klass), dist: num(dist), x: num(x), z: num(z), y: height(y), ...orient(l.fields, 8) });
        return true;
      }
      case 'station': {
        if (!this.fleet) return true;
        const [code, name, owner, sectorMacro, x, z, y] = l.fields;
        this.fleet.stations.push({ code, name, owner: (owner ?? '').replace(/^faction\./, ''), sectorMacro: (sectorMacro ?? '').toLowerCase(), x: num(x), z: num(z), y: height(y), ...orient(l.fields, 7, false) });
        return true;
      }
      case 'fleetend':
        if (this.fleet) {
          this.fleet.threats.sort((a, b) => a.dist - b.dist);
          this.lastFleet = this.fleet;
          this.fleet = null;
          this.emit('fleet', this.lastFleet);
        }
        return true;
      default:
        return false;
    }
  }

  /** Publish the tick being built, if any. */
  flush(): void {
    clearTimeout(this.timer);
    if (!this.cur) return;
    this.cur.hostiles.sort((a, b) => a.dist - b.dist);
    this.cur.contacts.sort((a, b) => a.dist - b.dist);
    this.last = this.cur;
    this.cur = null;
    this.emit('snapshot', this.last);
  }
}
