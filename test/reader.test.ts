import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { GameNames, GameText } from '../src/gamedata/names.ts';
import { orderLabel, shipLabel, stationKind } from '../src/save/macros.ts';
import { readSave, uiStanding } from '../src/save/reader.ts';

// A tiny save with the same shape as a real one: a player station holding a docked player
// ship, an NPC station holding another, a ship in open space carrying the player, and an
// NPC ship whose cargo must not count.
const SAVE = `<?xml version="1.0" encoding="UTF-8"?>
<savegame>
<info>
<save name="#003" date="1738372080"/>
<game id="X4" version="710" build="538965" time="138562.305" start="x4ep1_gamestart_trade"/>
<player name="SkyRL" location="{20004,1}" money="4203209"/>
<patches><patch extension="ego_dlc_split" version="710" name="Split Vendetta"/>
<history><patch extension="old" name="Old DLC"/></history></patches>
</info>
<universe>
<factions>
<faction id="argon"><relations><relation faction="player" relation="0.5"/></relations></faction>
<faction id="player"><relations>
<relation faction="teladi" relation="0.0032"/>
<relation faction="xenon" relation="-1"/>
<relation faction="criminal" relation="-0.32"/>
</relations></faction>
</factions>
<component class="galaxy" macro="xu_ep2_universe_macro" id="[0x1]">
<connections><connection connection="c"><component class="cluster" macro="cluster_19_macro" id="[0x2]">
<connections><connection connection="c"><component class="sector" macro="cluster_19_sector001_macro" id="[0x3]">
<connections><connection connection="c"><component class="zone" macro="zone001_macro" id="[0x4]">
<offset><position x="10000" y="0" z="20000"/></offset>
<connections>
<connection connection="c">
<component class="station" macro="station_gen_factory_base_01_macro" name="RL Hub" code="MEG-013" owner="player" id="[0x10]">
<connections>
<connection connection="s"><component class="storage" macro="storage_x" id="[0x11]"><cargo><ware ware="water" amount="3749"/><ware ware="ore" amount="289"/></cargo></component></connection>
<connection connection="dock"><component class="dockingbay" macro="bay" id="[0x12]"><connections><connection connection="d">
<component class="ship_l" macro="ship_tel_l_miner_solid_01_b_macro" name="Mr Beast" code="MZC-156" owner="player" id="[0x20]">
<orders>
<order id="[0x1]" default="1" order="MiningRoutine"><param name="x"/></order>
<order id="[0x2]" order="TradePerform" temp="1"><trade id="[0x9]" ware="ore" amount="1185"/></order>
</orders>
<connections><connection connection="s"><component class="storage" macro="storage_y" id="[0x21]"><cargo><ware ware="ore" amount="4175"/></cargo></component></connection></connections>
</component>
</connection></connections></component></connection>
</connections>
</component>
</connection>
<connection connection="c">
<component class="station" macro="station_arg_tradestation_01_macro" code="NPC-001" owner="argon" id="[0x30]">
<trade><offers><production>
<trade id="[0x90]" seller="[0x30]" ware="energycells" price="1358" amount="700"><source class="production"/></trade>
<trade id="[0x91]" buyer="[0x30]" ware="ore" price="5997" amount="237"/>
<trade id="[0x92]" buyer="[0x30]" ware="silicon" price="100" amount="0"/>
</production></offers></trade>
<connections><connection connection="d">
<component class="ship_m" macro="ship_par_m_miner_solid_01_a_macro" name="OG Miner" code="AAA-111" owner="player" id="[0x31]">
<orders><order id="[0x3]" default="1" order="Wait"/><order id="[0x4]" order="DockAndWait" temp="1"/></orders>
</component>
<component class="ship_s" macro="ship_arg_s_fighter_01_a_macro" code="NPC-002" owner="argon" id="[0x32]">
<connections><connection connection="s"><component class="storage" macro="storage_z" id="[0x33]"><cargo><ware ware="ore" amount="999"/></cargo></component></connection></connections>
</component>
</connection></connections>
</component>
</connection>
<connection connection="c">
<component class="ship_m" macro="ship_xen_m_fighter_01_a_macro" code="XEN-001" owner="xenon" id="[0x50]"><offset><position x="8500" z="0"/></offset></component>
<component class="ship_m" macro="ship_xen_m_miner_01_a_macro" code="XEN-002" owner="xenon" id="[0x51]"><offset><position x="3500" z="0"/></offset></component>
<component class="ship_xs" macro="ship_xen_xs_drone_01_a_macro" code="XEN-003" owner="xenon" id="[0x52]"/>
</connection>
<connection connection="c">
<component class="ship_s" macro="ship_tel_s_fighter_01_b_macro" name="Reaper" code="RPR-001" owner="player" id="[0x40]">
<movement><offset><position x="999999" z="999999"/></offset></movement>
<offset><position x="500" y="40" z="0"/></offset>
<orders><order id="[0x5]" default="1" order="Wait"/></orders>
<connections><connection connection="cockpit"><component class="cockpit" macro="cockpit_x" id="[0x41]">
<connections><connection connection="p"><component class="player" macro="character_player" id="[0x42]"/></connection></connections>
</component></connection></connections>
</component>
</connection>
</connections>
</component></connection></connections>
</component></connection></connections>
</component></connection></connections>
</component>
</universe>
</savegame>`;

const TEXT = `<language id="44">
<page id="20004"><t id="1">{20004,2}(Hewa's Twin I)</t><t id="2">Hewa\\(s\\) Twin I</t><t id="3">Grand \\(Exchange\\)</t></page>
<page id="20201"><t id="1">Water</t><t id="2">Ore</t></page>
<page id="20203"><t id="1">Teladi Company</t><t id="2">Xenon</t></page>
</language>`;

function fakeNames(): GameNames {
  const names = new GameNames(GameText.fromXml(TEXT));
  // Same lookups GameNames.load fills from mapdefaults/wares/factions.
  const n = names as unknown as Record<string, Map<string, string>>;
  n.macroNames.set('cluster_19_sector001_macro', '{20004,1}');
  n.wareNames.set('water', '{20201,1}');
  n.wareNames.set('ore', '{20201,2}');
  n.factionNames.set('teladi', '{20203,1}');
  n.factionNames.set('xenon', '{20203,2}');
  return names;
}

async function writeFixture(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'vantage-'));
  const p = join(dir, 'save_003.xml.gz');
  await writeFile(p, gzipSync(SAVE));
  return p;
}

test('reads the header: player, money, play time, version, DLC', async () => {
  const s = await readSave(await writeFixture());
  assert.equal(s.player.name, 'SkyRL');
  assert.equal(s.player.money, 4203209);
  assert.equal(Math.floor(s.playSeconds / 3600), 38);
  assert.equal(s.gameVersion, '710');
  assert.equal(s.saveName, '#003');
  assert.equal(s.savedAt?.toISOString(), '2025-02-01T01:08:00.000Z');
  assert.deepEqual(s.dlc, ['Split Vendetta']); // history entries are not current DLC
});

test('finds only player-owned ships and stations, with their sector', async () => {
  const s = await readSave(await writeFixture());
  assert.deepEqual(s.stations.map((x) => x.name), ['RL Hub']);
  assert.deepEqual(s.ships.map((x) => x.name), ['Mr Beast', 'OG Miner', 'Reaper']);
  assert.ok(s.ships.every((x) => x.sectorMacro === 'cluster_19_sector001_macro'));
});

test('cargo belongs to the nearest ship or station, and NPC cargo is ignored', async () => {
  const s = await readSave(await writeFixture());
  const hub = s.stations[0];
  assert.deepEqual(hub.cargo.map((c) => [c.ware, c.amount]), [['water', 3749], ['ore', 289]]);
  const beast = s.ships.find((x) => x.name === 'Mr Beast')!;
  assert.deepEqual(beast.cargo.map((c) => [c.ware, c.amount]), [['ore', 4175]]);
  assert.equal(s.ships.find((x) => x.name === 'OG Miner')!.cargo.length, 0);
});

test('orders, docking and where the player is', async () => {
  const s = await readSave(await writeFixture());
  const [beast, og, reaper] = s.ships;
  assert.equal(beast.defaultOrder, 'MiningRoutine');
  assert.equal(beast.currentOrder, 'TradePerform');
  assert.equal(beast.status, 'Trading');
  assert.equal(beast.dockedAt, 'MEG-013');
  assert.equal(beast.dockedAtName, 'RL Hub');
  assert.equal(og.dockedAtName, 'NPC station');
  assert.equal(og.status, 'Docked');
  assert.equal(reaper.dockedAt, '');
  assert.equal(reaper.status, 'Waiting');
  assert.equal(s.playerIn, reaper.id);
});

test('standings come from the player faction only, best first', async () => {
  const s = await readSave(await writeFixture());
  assert.deepEqual(s.factions.map((f) => [f.id, f.standing]), [['teladi', 5], ['criminal', -25], ['xenon', -30]]);
});

test('game names: sectors, wares, factions and the location reference', async () => {
  const s = await readSave(await writeFixture(), { names: fakeNames() });
  assert.equal(s.player.location, 'Hewa(s) Twin I');
  assert.equal(s.ships[0].sector, 'Hewa(s) Twin I');
  assert.equal(s.stations[0].cargo[0].name, 'Water');
  assert.equal(s.factions[0].name, 'Teladi Company');
  assert.equal(s.factions[1].name, 'criminal'); // unknown id falls back to itself
});

test('text: references expand, bracketed notes drop, escaped brackets stay', () => {
  const t = GameText.fromXml(TEXT);
  assert.equal(t.resolve('{20004,1}'), 'Hewa(s) Twin I');
  assert.equal(t.resolve('{20004,3}'), 'Grand (Exchange)');
  assert.equal(t.resolve('{9,9} x'), '{9,9} x');
});

test('uiStanding matches the game thresholds', () => {
  assert.equal(uiStanding(0.01), 10);
  assert.equal(uiStanding(-0.1), -20);
  assert.equal(uiStanding(-0.32), -25);
  assert.equal(uiStanding(1), 30);
  assert.equal(uiStanding(0.0005), 0);
});

test('labels from macros and orders', () => {
  assert.equal(shipLabel('ship_tel_l_miner_solid_01_b_macro'), 'Teladi L solid miner');
  assert.equal(shipLabel('ship_par_m_trans_container_01_a_macro'), 'Paranid M container transport');
  assert.equal(shipLabel('ship_gen_xs_lasertower_01_a_macro'), 'XS laser tower');
  assert.equal(stationKind('station_pla_headquarters_base_01_macro'), 'Headquarters');
  assert.equal(orderLabel('MiningRoutine'), 'Mining');
  assert.equal(orderLabel('SomeNewOrder'), 'Some new order');
});

test('positions: zone offset plus own offset; docked ships take their station\'s place', async () => {
  const s = await readSave(await writeFixture());
  const reaper = s.ships.find((x) => x.name === 'Reaper')!;
  assert.deepEqual(reaper.pos, { x: 10500, z: 20000 }); // movement offsets are ignored
  const hub = s.stations[0];
  assert.deepEqual(hub.pos, { x: 10000, z: 20000 });
  assert.deepEqual(s.ships.find((x) => x.name === 'Mr Beast')!.pos, hub.pos);
});

test('hostiles and threats: warships first, drones skipped, known stations only', async () => {
  const s = await readSave(await writeFixture());
  assert.deepEqual(s.hostiles.map((h) => h.code).sort(), ['XEN-001', 'XEN-002']);
  const near = s.threats.filter((t) => t.nearName === 'Reaper');
  assert.deepEqual(near.map((t) => [t.hostile.code, t.km, t.hostile.armed]), [['XEN-001', 8, true], ['XEN-002', 3, false]]);
  assert.equal(s.knownStations.length, 0); // the Argon station has no knownto="player"
});

test('trade offers: station sells and buys, price in credits, empty offers skipped', async () => {
  const s = await readSave(await writeFixture());
  assert.deepEqual(s.offers.map((o) => [o.station, o.owner, o.kind, o.ware, o.price, o.amount]),
    [['NPC-001', 'argon', 'sell', 'energycells', 13.58, 700], ['NPC-001', 'argon', 'buy', 'ore', 59.97, 237]]);
});
