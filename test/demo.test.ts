import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { DemoPlayer, splitSegments } from '../src/live/demo.ts';
import { SnapshotBuilder, type LiveSnapshot } from '../src/live/snapshot.ts';

test('demo: a recording splits into ticks, with fleet lines kept in the tick they came in', () => {
  const segs = splitSegments(`# comment
VANTAGE|ship|before the first tick|1
VANTAGE|tick|100.5|1
VANTAGE|ship|Scout|100|100|0|Grand Exchange I|1|2|cluster_01_sector001_macro|3
VANTAGE|fleet|100.7
VANTAGE|fleetend|0
VANTAGE|tick|101.5|2
`);
  assert.equal(segs.length, 2);
  assert.equal(segs[0].time, 100.5);
  assert.equal(segs[0].lines.length, 4);
});

test('demo: the bundled recording plays through the snapshot builder like the game', async () => {
  const demo = new DemoPlayer();
  assert.ok(await demo.load(fileURLToPath(new URL('../demo/session.txt', import.meta.url))));
  const builder = new SnapshotBuilder(10);
  const got: LiveSnapshot[] = [];
  builder.on('snapshot', (s: LiveSnapshot) => got.push(s));
  demo.on('line', (l) => builder.add(l));
  demo.start();
  await new Promise((r) => setTimeout(r, 1300));
  demo.stop();
  assert.ok(got.length >= 1);
  assert.equal(got[0].ship?.sectorMacro, 'cluster_01_sector001_macro');
});

test('log: the save the game loaded last', async () => {
  const { lastLoadedSave } = await import('../src/live/logtail.ts');
  const log = `[Init   ] 0.00 Loading saved game 'quicksave', first pass
[Init   ] 695.71 Loading saved game 'quicksave', second pass
[General] 900.00 something else
[Init   ] 950.00 Loading saved game 'save_003', first pass
`;
  assert.equal(lastLoadedSave(log), 'save_003');
  assert.equal(lastLoadedSave('nothing here'), null);
});
