// Where to draw each sector on the deck's galaxy map.
//
// X4 places clusters on a flat-topped hex grid whose hexes have a 10,000 km radius:
// cluster centres sit at x = 15,000 km * q and z = 17,320 km * (r + q/2). A cluster with
// one sector is drawn as one hex; a cluster with two or three sectors is split into
// smaller hexes, pushed out from the centre in the direction the map file places them.
// Screen coordinates use the game's x (east) and z (north); the page flips z to draw.

import type { GameMap, MapLink, Vec2 } from '../gamedata/map.ts';

export const CLUSTER_RADIUS = 10_000_000; // metres

export interface SectorLayout {
  macro: string;
  cluster: string;
  /** Centre of the sector's hex on the galaxy map, in metres. */
  x: number;
  z: number;
  /** Hex radius on the galaxy map, in metres. */
  r: number;
}

export interface GalaxyLayout {
  sectors: SectorLayout[];
  links: MapLink[];
  hexRadius: number;
}

export function layoutGalaxy(map: GameMap): GalaxyLayout {
  const byCluster = new Map<string, Array<{ macro: string; offset: Vec2; clusterPos: Vec2 }>>();
  for (const s of map.sectors.values()) {
    const list = byCluster.get(s.cluster) ?? [];
    list.push({ macro: s.macro, offset: s.offset, clusterPos: s.clusterPos });
    byCluster.set(s.cluster, list);
  }

  const sectors: SectorLayout[] = [];
  for (const [cluster, list] of byCluster) {
    const c = list[0].clusterPos;
    if (list.length === 1) {
      sectors.push({ macro: list[0].macro, cluster, x: c.x, z: c.z, r: CLUSTER_RADIUS * 0.96 });
      continue;
    }
    // Spread siblings around the cluster centre, in the direction of their offset from the group's middle.
    const mx = list.reduce((a, s) => a + s.offset.x, 0) / list.length;
    const mz = list.reduce((a, s) => a + s.offset.z, 0) / list.length;
    const r = CLUSTER_RADIUS * 0.47;
    list.forEach((s, i) => {
      let dx = s.offset.x - mx;
      let dz = s.offset.z - mz;
      const len = Math.hypot(dx, dz);
      if (len < 1) {
        // No usable offset: fan them out evenly.
        const ang = (i / list.length) * Math.PI * 2;
        dx = Math.cos(ang);
        dz = Math.sin(ang);
      } else {
        dx /= len;
        dz /= len;
      }
      sectors.push({ macro: s.macro, cluster, x: c.x + dx * CLUSTER_RADIUS * 0.5, z: c.z + dz * CLUSTER_RADIUS * 0.5, r });
    });
  }
  return { sectors, links: map.links, hexRadius: CLUSTER_RADIUS };
}
