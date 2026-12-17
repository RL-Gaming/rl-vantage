// Finding the X4 profile on a new player's PC: before X4 has made one, and before the first save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findProfileDir } from '../src/gamedata/locate.ts';

test('a profile is found before its first save, and the one with saves wins', async () => {
  const docs = await mkdtemp(join(tmpdir(), 'vantage-docs-'));
  const old = { docs: process.env.VANTAGE_DOCUMENTS, prof: process.env.VANTAGE_X4_PROFILE };
  process.env.VANTAGE_DOCUMENTS = docs;
  delete process.env.VANTAGE_X4_PROFILE;
  try {
    assert.equal(await findProfileDir(), undefined, 'X4 never started: nothing yet');

    const fresh = join(docs, 'Egosoft', 'X4', '111');
    await mkdir(fresh, { recursive: true });
    assert.equal(await findProfileDir(), undefined, 'an empty folder is not a profile');
    await writeFile(join(fresh, 'config.xml'), '<config/>');
    assert.equal(await findProfileDir(), fresh, 'no saves yet: the profile is still used');

    const played = join(docs, 'Egosoft', 'X4', '222');
    await mkdir(join(played, 'save'), { recursive: true });
    await writeFile(join(played, 'save', 'save_001.xml.gz'), '');
    assert.equal(await findProfileDir(), played, 'a profile with saves comes first');
  } finally {
    if (old.docs === undefined) delete process.env.VANTAGE_DOCUMENTS; else process.env.VANTAGE_DOCUMENTS = old.docs;
    if (old.prof !== undefined) process.env.VANTAGE_X4_PROFILE = old.prof;
    await rm(docs, { recursive: true, force: true });
  }
});
