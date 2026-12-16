// The galaxy layout from the game's own map files: where each cluster sits, which sectors
// it holds, where zones sit inside a sector, and the gates and highways between sectors.
//
//   maps/xu_ep2_universe/galaxy.xml    clusters (with offsets) and gate pairs ("destination")
//   maps/xu_ep2_universe/*clusters.xml sectors inside each cluster, and superhighways
//   maps/xu_ep2_universe/*sectors.xml  zones inside each sector
// DLCs ship their own copies (galaxy.xml as a diff, dlc_*_clusters.xml etc. as new files).
// All positions are in metres; X4 maps use x (east) and z (north), y is height.

import type { Catalog } from './catalog.ts';

export interface Vec2 {
  x: number;
  z: number;
}

export interface MapSector {
  macro: string;
  cluster: string;
  /** The cluster's position in the galaxy. */
  clusterPos: Vec2;
  /** The sector's offset inside its cluster (not to scale with the galaxy). */
  offset: Vec2;
  /** How many sectors share the cluster. */
  siblings: number;
}

export interface MapLink {
  a: string;
  b: string;
  kind: 'gate' | 'highway';
  /** Where the gate sits inside sector a and sector b, when known. */
  posA?: Vec2;
  posB?: Vec2;
}

const DIR = 'maps/xu_ep2_universe/';

export class GameMap {
  clusters = new Map<string, Vec2>();
  sectors = new Map<string, MapSector>();
  zones = new Map<string, Vec2>();
  links: MapLink[] = [];

  static async load(cat: Catalog): Promise<GameMap> {
    const map = new GameMap();
    const text = async (re: RegExp) => {
      const out: string[] = [];
      for (const p of cat.list(re)) for (const b of await cat.readAll(p)) out.push(b.toString('utf8'));
      return out;
    };
    const galaxy = await text(/^maps\/xu_ep2_universe\/galaxy\.xml$/);
    const clusters = await text(/^maps\/xu_ep2_universe\/(dlc\w*_)?clusters\.xml$/);
    const sectors = await text(/^maps\/xu_ep2_universe\/(dlc\w*_)?sectors\.xml$/);

    for (const xml of galaxy) map.readClusterPositions(xml);
    for (const xml of sectors) map.readChildren(xml, 'sector', 'zones', (parent, child, off) => map.zones.set(child, off));
    for (const xml of clusters) {
      map.readChildren(xml, 'cluster', 'sectors', (parent, child, off) => {
        map.sectors.set(child, { macro: child, cluster: parent, clusterPos: map.clusters.get(parent) ?? { x: 0, z: 0 }, offset: off, siblings: 1 });
      });
      map.readHighways(xml);
    }
    for (const xml of galaxy) map.readGates(xml);

    const count = new Map<string, number>();
    for (const s of map.sectors.values()) count.set(s.cluster, (count.get(s.cluster) ?? 0) + 1);
    for (const s of map.sectors.values()) s.siblings = count.get(s.cluster) ?? 1;
    // Gates are listed from both ends; keep one link per pair.
    const seen = new Set<string>();
    map.links = map.links.filter((l) => {
      const key = l.kind + ':' + [l.a, l.b].sort().join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    void DIR;
    return map;
  }

  sector(macro: string): MapSector | undefined {
    return this.sectors.get(macro.toLowerCase());
  }

  zone(macro: string): Vec2 | undefined {
    return this.zones.get(macro.toLowerCase());
  }

  private readClusterPositions(xml: string): void {
    const re = /<connection name="[^"]*" ref="clusters">([\s\S]*?)<macro ref="([^"]+)"/g;
    for (const m of xml.matchAll(re)) this.clusters.set(m[2].toLowerCase(), readOffset(m[1]));
  }

  /** For every <macro name=… class=parentClass>, each child connection of type ref. */
  private readChildren(xml: string, parentClass: string, ref: string, add: (parent: string, child: string, off: Vec2) => void): void {
    const blockRe = new RegExp(`<macro name="([^"]+)" class="${parentClass}">([\\s\\S]*?)</macro>\\s*(?=<macro name=|</macros>|</add>|$)`, 'g');
    const childRe = new RegExp(`<connection name="[^"]*" ref="${ref}">([\\s\\S]*?)<macro ref="([^"]+)"`, 'g');
    for (const b of xml.matchAll(blockRe)) {
      const parent = b[1].toLowerCase();
      for (const c of b[2].matchAll(childRe)) add(parent, c[2].toLowerCase(), readOffset(c[1]));
    }
  }

  private readHighways(xml: string): void {
    const re = /ref="sechighways">[\s\S]*?ref="exitpoint">\s*<macro[^>]*path="([^"]+)"[\s\S]*?ref="entrypoint">\s*<macro[^>]*path="([^"]+)"/g;
    for (const m of xml.matchAll(re)) {
      const a = sectorIn(m[1]);
      const b = sectorIn(m[2]);
      if (a && b && a !== b) this.links.push({ a, b, kind: 'highway' });
    }
  }

  private readGates(xml: string): void {
    const re = /<connection name="[^"]*" ref="destination" path="([^"]+)">\s*<macro connection="destination" path="([^"]+)"/g;
    for (const m of xml.matchAll(re)) {
      const a = sectorIn(m[1]);
      const b = sectorIn(m[2]);
      if (a && b) this.links.push({ a, b, kind: 'gate', posA: this.zoneIn(m[1]), posB: this.zoneIn(m[2]) });
    }
  }

  private zoneIn(path: string): Vec2 | undefined {
    const m = path.match(/\/(\w+?)_connection\/[^/]*$/);
    return m ? this.zone(m[1] + '_macro') : undefined;
  }
}

function readOffset(s: string): Vec2 {
  const p = s.match(/<position([^>]*)\/?>/);
  if (!p) return { x: 0, z: 0 };
  const x = p[1].match(/\bx="([-\d.e]+)"/);
  const z = p[1].match(/\bz="([-\d.e]+)"/);
  return { x: x ? Number(x[1]) : 0, z: z ? Number(z[1]) : 0 };
}

/** "…/Cluster_01_connection/Cluster_01_Sector001_connection/…" → "cluster_01_sector001_macro". */
function sectorIn(path: string): string | undefined {
  const m = path.match(/(Cluster_\d+_Sector\d+)_connection/i);
  return m ? m[1].toLowerCase() + '_macro' : undefined;
}
