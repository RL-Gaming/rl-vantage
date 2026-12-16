// Finds the X4 install and the player's profile folder on this PC.

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const GAME_FOLDER = 'X4 Foundations';

/** The X4 install folder, from Steam's library list. VANTAGE_X4_GAME overrides it. */
export async function findGameDir(): Promise<string | undefined> {
  const env = process.env.VANTAGE_X4_GAME;
  if (env && existsSync(env)) return env;

  const steamRoots = [
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
    join(process.env.ProgramFiles ?? '', 'Steam')
  ];
  for (const root of steamRoots) {
    const vdf = join(root, 'steamapps', 'libraryfolders.vdf');
    if (!existsSync(vdf)) continue;
    const text = await readFile(vdf, 'utf8');
    const libs = [root, ...[...text.matchAll(/"path"\s+"([^"]+)"/g)].map((m) => m[1].replace(/\\\\/g, '\\'))];
    for (const lib of libs) {
      const dir = join(lib, 'steamapps', 'common', GAME_FOLDER);
      if (existsSync(join(dir, '01.cat'))) return dir;
    }
  }
  // Fall back to a SteamLibrary folder at the root of any drive.
  for (const d of 'CDEFGHIJ') {
    const dir = `${d}:\\SteamLibrary\\steamapps\\common\\${GAME_FOLDER}`;
    if (existsSync(join(dir, '01.cat'))) return dir;
  }
  return undefined;
}

/**
 * The profile folder (Documents\Egosoft\X4\<number>). If there are several, the one with
 * the most recently changed save wins. Copies such as "123 - Copy" are skipped.
 * VANTAGE_X4_PROFILE overrides it.
 */
export async function findProfileDir(): Promise<string | undefined> {
  const env = process.env.VANTAGE_X4_PROFILE;
  if (env && existsSync(env)) return env;

  const root = join(homedir(), 'Documents', 'Egosoft', 'X4');
  if (!existsSync(root)) return undefined;
  const dirs = (await readdir(root, { withFileTypes: true }))
    .filter((d) => d.isDirectory() && /^\d+$/.test(d.name))
    .map((d) => join(root, d.name));
  let best: string | undefined;
  let bestTime = -1;
  for (const dir of dirs) {
    const saveDir = join(dir, 'save');
    if (!existsSync(saveDir)) continue;
    const { listSaves } = await import('../save/reader.ts');
    const saves = await listSaves(saveDir);
    const t = saves[0]?.modified.getTime() ?? 0;
    if (t > bestTime) { bestTime = t; best = dir; }
  }
  return best;
}
