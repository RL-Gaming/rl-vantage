import assert from 'node:assert/strict';
import { appendFile, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { LogTail, parseLine, type LinkLine } from '../src/live/logtail.ts';

test('parseLine finds our tag behind whatever the game puts in front', () => {
  const l = parseLine('[=ERROR=] 1234.56 MD script VantageLink: VANTAGE|ship|Reaper|100|86|287|Hewa\'s Twin I|{1,2,3}\r\n', 5);
  assert.deepEqual(l, { kind: 'ship', fields: ['Reaper', '100', '86', '287', "Hewa's Twin I", '{1,2,3}'], at: 5 });
  assert.equal(parseLine('[General] 1.0 nothing to see'), null);
});

test('LogTail reads only new lines, joins half-written ones, and notices a restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vantage-log-'));
  const path = join(dir, 'debuglog.txt');
  await writeFile(path, 'VANTAGE|tick|1|1\n'); // already there before we start: skipped (fromEnd)

  const tail = new LogTail(path);
  const got: LinkLine[] = [];
  const notes: string[] = [];
  let resets = 0;
  tail.on('line', (l: LinkLine) => got.push(l));
  tail.on('note', (n: string) => notes.push(n));
  tail.on('reset', () => resets++);

  await tail.poll(); // starts at the end
  await appendFile(path, '[x] VANTAGE|tick|2|2\n[x] VANTAGE|hos');
  await tail.poll();
  assert.deepEqual(got.map((l) => l.kind), ['tick']);

  await appendFile(path, 'tile|Xenon K|xenon|8400|ship_xl|{0,0,0}\n[=ERROR=] Error in MD cue VantageLink.Tick: property not found\n');
  await tail.poll();
  assert.deepEqual(got.map((l) => l.kind), ['tick', 'hostile']);
  assert.equal(got[1].fields[0], 'Xenon K');
  assert.equal(notes.length, 1);

  await writeFile(path, 'VANTAGE|tick|1|1\n'); // smaller file: the game started again
  await tail.poll();
  assert.equal(resets, 1);
  assert.equal(got.length, 3);
  assert.deepEqual([got[2].kind, got[2].fields[1]], ['tick', '1']); // the new log is read from the top
  tail.stop();
});
