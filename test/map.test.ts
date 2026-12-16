import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GameMap } from '../src/gamedata/map.ts';
import { SnapshotBuilder, type LiveSnapshot } from '../src/live/snapshot.ts';
import { CLUSTER_RADIUS, layoutGalaxy } from '../src/map/layout.ts';

function fakeMap(): GameMap {
  const m = new GameMap();
  m.clusters.set('cluster_01_macro', { x: 0, z: 0 });
  m.clusters.set('cluster_02_macro', { x: 15e6, z: 25.98e6 });
  m.sectors.set('cluster_01_sector001_macro', { macro: 'cluster_01_sector001_macro', cluster: 'cluster_01_macro', clusterPos: { x: 0, z: 0 }, offset: { x: 0, z: 0 }, siblings: 1 });
  m.sectors.set('cluster_02_sector001_macro', { macro: 'cluster_02_sector001_macro', cluster: 'cluster_02_macro', clusterPos: { x: 15e6, z: 25.98e6 }, offset: { x: 0, z: 0 }, siblings: 2 });
  m.sectors.set('cluster_02_sector002_macro', { macro: 'cluster_02_sector002_macro', cluster: 'cluster_02_macro', clusterPos: { x: 15e6, z: 25.98e6 }, offset: { x: 112e6, z: 0 }, siblings: 2 });
  m.links.push({ a: 'cluster_01_sector001_macro', b: 'cluster_02_sector001_macro', kind: 'gate' });
  return m;
}

test('a one-sector cluster fills its hex; siblings split it, pushed apart along their offsets', () => {
  const g = layoutGalaxy(fakeMap());
  const by = new Map(g.sectors.map((s) => [s.macro, s]));
  const solo = by.get('cluster_01_sector001_macro')!;
  assert.deepEqual([solo.x, solo.z], [0, 0]);
  assert.ok(solo.r > CLUSTER_RADIUS * 0.9);

  const west = by.get('cluster_02_sector001_macro')!;
  const east = by.get('cluster_02_sector002_macro')!;
  assert.ok(west.x < 15e6 && east.x > 15e6, 'sector 002 sits east of sector 001, as its offset says');
  assert.equal(west.z, 25.98e6);
  assert.ok(west.r < CLUSTER_RADIUS * 0.5);
  // The two halves don't overlap.
  assert.ok(east.x - west.x >= west.r + east.r);
  assert.equal(g.links.length, 1);
});

test('snapshots: one per tick, units stripped, hostiles nearest first, half-joined ticks dropped', async () => {
  const b = new SnapshotBuilder(10);
  const got: LiveSnapshot[] = [];
  b.on('snapshot', (s: LiveSnapshot) => got.push(s));
  const at = 1000;
  b.add({ kind: 'hostile', fields: ['Lost', 'xenon', '1m', 'class.ship_s', '0', '0'], at }); // before any tick: ignored
  b.add({ kind: 'tick', fields: ['18371.0', '13'], at });
  b.add({ kind: 'ship', fields: ['Guillemot Sentinel', '100', '99.5', '274.75', 'Grand Exchange IV', '-35506.805', '-201841.344', 'Cluster_01_Sector003_macro', '1250.5', 'Ship_Tel_S_Fighter_01_A_Macro', '1.5707963rad', '0', '-0.5'], at });
  b.add({ kind: 'hostile', fields: ['Far', 'ministry', '16500.2m', 'class.ship_s', '-40600m', '-186400m'], at });
  b.add({ kind: 'hostile', fields: ['Near', 'faction.xenon', '7500m', 'class.ship_m', '-34500', '-194500'], at });
  b.add({ kind: 'contact', fields: ['TEL Trader', 'teladi', '20000m', 'class.ship_m', '0', '0'], at });
  b.add({ kind: 'contact', fields: ['ARG Courier', 'faction.argon', '3000m', 'class.ship_s', '0', '0'], at });
  b.add({ kind: 'tick', fields: ['18372.0', '14'], at }); // publishes tick 13 at once
  assert.equal(got.length, 1);
  const s = got[0];
  assert.equal(s.tick, 13);
  assert.equal(s.ship?.sectorMacro, 'cluster_01_sector003_macro');
  assert.equal(s.ship?.shield, 99.5);
  assert.equal(s.ship?.y, 1250.5);
  assert.equal(s.ship?.macro, 'ship_tel_s_fighter_01_a_macro');
  assert.ok(Math.abs(s.ship!.yaw - 90) < 1e-4 && Math.abs(s.ship!.roll + 28.6479) < 1e-3, 'radians become degrees');
  assert.equal(s.hostiles[0].yaw, 0, 'pre-v7 lines have no heading');
  assert.equal(s.hostiles[0].y, 0, 'a line without y (pre-v6) reads as height 0');
  assert.deepEqual(s.hostiles.map((h) => [h.name, h.owner, h.cls, h.dist]), [['Near', 'xenon', 'ship_m', 7500], ['Far', 'ministry', 'ship_s', 16500.2]]);
  assert.deepEqual(s.contacts.map((c) => [c.name, c.owner, c.dist]), [['ARG Courier', 'argon', 3000], ['TEL Trader', 'teladi', 20000]]);
  await new Promise((r) => setTimeout(r, 30)); // tick 14 publishes after the settle time
  assert.equal(got.length, 2);
  assert.equal(got[1].ship, null);
});

test('fleet scans: owned objects and the enemies near each, published at fleetend, between ticks', () => {
  const b = new SnapshotBuilder(10);
  const scans: import('../src/live/snapshot.ts').FleetScan[] = [];
  b.on('fleet', (f) => scans.push(f));
  const at = 1;
  b.add({ kind: 'owned', fields: ['AAA-000', 'Lost', 'ship', '100', '100', 'X', 'x', '0', '0'], at }); // before a scan: ignored
  b.add({ kind: 'fleet', fields: ['500.5'], at });
  b.add({ kind: 'owned', fields: ['XFY-536', 'OG Miner', 'ship', '64.5', '0', 'Grand Exchange I', 'Cluster_01_Sector001_macro', '1000', '-2000'], at });
  b.add({ kind: 'threat', fields: ['XFY-536', 'Xenon K', 'faction.xenon', '30000m', 'class.ship_l', '31000', '-2000'], at });
  b.add({ kind: 'tick', fields: ['501', '7'], at }); // a tick arriving mid-scan doesn't break it
  b.add({ kind: 'threat', fields: ['XFY-536', 'Xenon N', 'xenon', '4100m', 'class.ship_s', '5000', '-1000'], at });
  b.add({ kind: 'owned', fields: ['QII-565', 'Cult Krypto', 'station', '100', '100', 'Heretic\'s End', 'cluster_02_sector001_macro', '0', '0'], at });
  b.add({ kind: 'station', fields: ['URL-915', 'TEL Teladi Defence Platform', 'faction.teladi', 'Cluster_01_Sector003_macro', '-30000', '-190000'], at });
  assert.equal(scans.length, 0);
  b.add({ kind: 'fleetend', fields: ['2'], at });
  assert.equal(scans.length, 1);
  const f = scans[0];
  assert.deepEqual(f.owned.map((o) => [o.code, o.kind, o.sectorMacro, o.hull]), [['XFY-536', 'ship', 'cluster_01_sector001_macro', 64.5], ['QII-565', 'station', 'cluster_02_sector001_macro', 100]]);
  assert.deepEqual(f.threats.map((t) => [t.name, t.owner, t.cls, t.dist, t.near]), [['Xenon N', 'xenon', 'ship_s', 4100, 'XFY-536'], ['Xenon K', 'xenon', 'ship_l', 30000, 'XFY-536']]);
  assert.deepEqual(f.stations.map((x) => [x.code, x.owner, x.sectorMacro, x.x]), [['URL-915', 'teladi', 'cluster_01_sector003_macro', -30000]]);
  b.flush();
  assert.equal(b.last?.tick, 7);
});
