import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GameInfoBuilder, Inbox, type Docked, type Hold, type MissionList } from '../src/live/gameinfo.ts';
import { parseLine } from '../src/live/logtail.ts';

test('gameinfo: missions, offers, docking and hold group into one object each', () => {
  const b = new GameInfoBuilder();
  const got: Record<string, unknown> = {};
  for (const ev of ['missions', 'docked', 'hold', 'done']) b.on(ev, (d) => { got[ev] = d; });
  for (const l of [
    'VANTAGE|mission|123ULL|Deliver Wares|1|teladi|50000|50,000 Cr|fight|Delivery|Easy|600|Fly to Grand Exchange|2|5|Bring them',
    'VANTAGE|offer|456ULL|Destroy Pirates|argon|120000||fight|Destroy|Hard|900|Trading Station · Argon Prime|Shoot them',
    'VANTAGE|missionsend|1|1',
    'VANTAGE|docked|789|TEL Trading Station|teladi|ABC-123',
    'VANTAGE|ware|1001|energycells|Energy Cells|sells|16.5|5000|1',
    'VANTAGE|ware|1002|water|Water|buys|51|200|1',
    'VANTAGE|tradeend|1',
    'VANTAGE|hold|1500|2000', 'VANTAGE|cargo|energycells|Energy Cells|30', 'VANTAGE|inv|spacefuel|Spacefuel|2', 'VANTAGE|cargoend|2',
    'VANTAGE|done|1700000000000|buy|ok'
  ]) b.add(parseLine(l)!);
  const m = got.missions as MissionList;
  assert.equal(m.missions[0].active, true);
  assert.equal(m.missions[0].progressMax, 5);
  assert.equal(m.offers[0].where, 'Trading Station · Argon Prime');
  const d = got.docked as Docked;
  assert.equal(d.wares.length, 2);
  assert.equal(d.wares[1].side, 'buys');
  const h = got.hold as Hold;
  assert.deepEqual([h.free, h.capacity, h.cargo[0].amount, h.inventory[0].ware], [1500, 2000, 30, 'spacefuel']);
  assert.deepEqual(got.done, { seq: '1700000000000', verb: 'buy', result: 'ok', at: (got.done as { at: number }).at });
});

test('gameinfo: not docked clears the station', () => {
  const b = new GameInfoBuilder();
  let d: Docked | undefined;
  b.on('docked', (x) => { d = x; });
  b.add(parseLine('VANTAGE|docked|')!);
  assert.equal(d?.station, null);
});

test('inbox: commands are written for the game and removed once answered', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'vantage-')), 'inbox.txt');
  const inbox = new Inbox(path);
  const seq = await inbox.send('buy', '1001', '50');
  assert.equal(await readFile(path, 'utf8'), `${seq}|buy|1001|50\n`);
  await inbox.answered(seq);
  assert.equal(await readFile(path, 'utf8'), '');
  await inbox.clear();
});

test('gameinfo: credits ride with the hold; cmds says whether commands get in (v10)', async () => {
  const b = new GameInfoBuilder();
  const got: Record<string, any> = {};
  for (const ev of ['hold', 'cmds']) b.on(ev, (d) => { got[ev] = d; });
  for (const l of [
    'VANTAGE|cmds|blocked|require gave nil (Protected UI Mode on?)',
    'VANTAGE|money|8123.4',
    'VANTAGE|hold|168|240',
    'VANTAGE|cargo|antimatterconverters|Antimatter Converters|4',
    'VANTAGE|cargoend|1'
  ]) b.add(parseLine('[=ERROR=] 1.0 ' + l)!);
  assert.equal(got.hold.money, 8123);
  assert.equal(got.hold.capacity - got.hold.free, 72);
  assert.equal(got.cmds.ok, false);
  b.add(parseLine('[=ERROR=] 2.0 VANTAGE|cmds|ok|loadfile')!);
  assert.deepEqual([got.cmds.ok, got.cmds.way], [true, 'loadfile']);
  // The game loads inbox.lua as a Lua string of the same lines.
  const path = join(await mkdtemp(join(tmpdir(), 'vantage-')), 'inbox.txt');
  const inbox = new Inbox(path);
  const seq = await inbox.send('accept', '1324438ULL');
  assert.equal(await readFile(join(path, '..', 'inbox.lua'), 'utf8'), `return [==[\n${seq}|accept|1324438ULL|\n]==]\n`);
});

test('gameinfo: v11 mission steps, difficulty and place; offers too', () => {
  const b = new GameInfoBuilder();
  let got: MissionList | null = null;
  b.on('missions', (m) => { got = m; });
  for (const l of [
    'VANTAGE|mission|ID: 1331223|Going Clean|0|hatikvah|25000||plot|Plot|3|-1|Talk to: Reen Omara|0|0|Long story|1. Fly to Hatikvah~~2. Talk to: Reen Omara|2|Medium|HAT Wharf · Hatikvah\'s Choice I',
    'VANTAGE|offer|650320ULL|Defensive Measures|hatikvah|0|Station value + 50%|generic|Build|5|0||Build it|1. Build a station~~2. Hand it over|Very hard|3600',
    'VANTAGE|missionsend|1|1'
  ]) b.add(parseLine('[=ERROR=] 1.0 ' + l)!);
  const m = got!.missions[0], o = got!.offers[0];
  assert.deepEqual([m.steps, m.step, m.level, m.where], [['1. Fly to Hatikvah', '2. Talk to: Reen Omara'], 2, 'Medium', "HAT Wharf · Hatikvah's Choice I"]);
  assert.deepEqual([o.steps.length, o.level, o.timeAllowed], [2, 'Very hard', 3600]);
});

test('gameinfo: v12 faction names; missing texts and empty place parts are dropped', () => {
  const b = new GameInfoBuilder();
  let got: MissionList | null = null;
  b.on('missions', (m) => { got = m; });
  for (const l of [
    "VANTAGE|mission|ID: 9|Acquire Captain|0|player|0||hire|Hire Personnel|0|-1|Acquire|0|0|No info|1. Acquire|1|=ReadText1001-4000=| · Hatikvah's Choice I|",
    "VANTAGE|offer|1ULL|The Alliance Invitation|alliance|0||plot|Plot|1|0| · Unknown Sector|Our scientists|1. Go|Very Easy|-1|Alliance of the Word",
    'VANTAGE|missionsend|1|1'
  ]) b.add(parseLine('[=ERROR=] 1.0 ' + l)!);
  const m = got!.missions[0], o = got!.offers[0];
  assert.deepEqual([m.level, m.where, m.factionName], ['', "Hatikvah's Choice I", '']);
  assert.deepEqual([o.where, o.factionName], ['Unknown Sector', 'Alliance of the Word']);
});

test('gameinfo: v13 fleet order answers', () => {
  const b = new GameInfoBuilder();
  const got: unknown[] = [];
  b.on('ordered', (r) => got.push(r));
  b.add(parseLine('[=ERROR=] 3.0 VANTAGE|ordered|defend|ABC-123|ok')!);
  b.add(parseLine('[=ERROR=] 3.0 VANTAGE|ordered|come|XYZ-9|noship')!);
  assert.deepEqual(got.map((r) => { const { at, ...rest } = r as { at: number }; return rest; }), [
    { what: 'defend', code: 'ABC-123', result: 'ok' }, { what: 'come', code: 'XYZ-9', result: 'noship' }]);
});

test('snapshot: v13 owned lines carry the order, commander, whether you are aboard and whether it has a captain', async () => {
  const { SnapshotBuilder } = await import('../src/live/snapshot.ts');
  const b = new SnapshotBuilder(10);
  let fleet: { owned: Record<string, unknown>[] } | null = null;
  b.on('fleet', (f) => { fleet = f; });
  for (const l of [
    'VANTAGE|fleet|100',
    'VANTAGE|owned|ABC-123|Nova Vanguard|ship|100|80|Hatikvah|cluster_01_sector001_macro|10|20|0|ship_arg_s_fighter_01_a_macro|0rad|0rad|0rad|Fly and Wait|Raptor|DEF-456|0|0',
    'VANTAGE|owned|OLD-1|Old Link|ship|100|80|Hatikvah|cluster_01_sector001_macro|10|20|0|ship_arg_s_fighter_01_a_macro|0rad|0rad|0rad',
    'VANTAGE|fleetend|2'
  ]) b.add(parseLine('[=ERROR=] 1.0 ' + l)!);
  const [a, old] = fleet!.owned;
  assert.deepEqual([a.order, a.commander, a.commanderCode, a.aboard, a.pilot], ['Fly and Wait', 'Raptor', 'DEF-456', false, false]);
  assert.equal(old.order, undefined);
});

test('gameinfo: v15 route answers', () => {
  const b = new GameInfoBuilder();
  const got: unknown[] = [];
  b.on('routed', (r) => { const { at, ...rest } = r as { at: number }; got.push(rest); });
  b.add(parseLine('[=ERROR=] 3.0 VANTAGE|routed|KQP-221|ok|ARG Wharf')!);
  b.add(parseLine('[=ERROR=] 3.0 Context:md.VantageLink.Route<inst:1>: VANTAGE|routed|ZZZ-1|notfound')!);
  assert.deepEqual(got, [{ code: 'KQP-221', result: 'ok', name: 'ARG Wharf' }, { code: 'ZZZ-1', result: 'notfound', name: '' }]);
});

test('Vantage Link: the Lua part reports the same version as content.xml (the deck spots an old link in a running game by it)', async () => {
  const lua = await readFile('game-extension/vantage_link/ui/vantage_link.lua', 'utf8');
  const content = await readFile('game-extension/vantage_link/content.xml', 'utf8');
  const v = content.match(/<content [^>]*\bversion="(\d+)"/)![1];
  const said = [...lua.matchAll(/out\("lua", (\d+),/g)].map((m) => m[1]);
  assert.ok(said.length >= 2);
  assert.deepEqual([...new Set(said)], [v]);
});

test('inbox: clearing leaves the game folder alone while Vantage Link is not installed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vantage-nolink-'));
  await new Inbox(join(dir, 'extensions', 'vantage_link', 'inbox.txt')).clear();
  await assert.rejects(readFile(join(dir, 'extensions', 'vantage_link', 'inbox.txt')));
});
