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
