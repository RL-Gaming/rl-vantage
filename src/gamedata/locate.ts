// Finds the X4 install and the player's profile folders on this PC.
//
// Game: Steam (every library in libraryfolders.vdf, Steam's own path from the registry), GOG and other installers
// (Windows' uninstall list), then the usual folders on every drive. Profiles: Documents\Egosoft\X4\<number>, where
// Documents is wherever Windows says it is (it may be moved, e.g. into OneDrive). A player who has more than one
// (several Steam accounts, Steam and GOG) gets them all listed; the one with the newest save is the default.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const GAME_FOLDER = 'X4 Foundations';
const STEAM_APP = '392160';

/** True if the folder is an X4 install (it has the game's first data archive). */
export function isGameDir(dir: string): boolean {
  return Boolean(dir) && existsSync(join(dir, '01.cat')) && existsSync(join(dir, '01.dat'));
}

/** True if the folder looks like an X4 profile (saves, key bindings or the game's settings in it). */
export function isProfileDir(dir: string): boolean {
  return Boolean(dir) && ['save', 'inputmap.xml', 'config.xml'].some((f) => existsSync(join(dir, f)));
}

/** Values from `reg query` (Windows only); [] elsewhere or on any error. */
async function reg(args: string[]): Promise<string> {
  if (process.platform !== 'win32') return '';
  try { return (await run('reg', ['query', ...args], { windowsHide: true, timeout: 8000, maxBuffer: 4 << 20 })).stdout; } catch { return ''; }
}
const regValue = (out: string, name: string) => new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.+)$`, 'mi').exec(out)?.[1]?.trim();

async function steamRoots(): Promise<string[]> {
  const roots = new Set<string>();
  const fromReg = regValue(await reg(['HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath']), 'SteamPath');
  if (fromReg) roots.add(fromReg.replace(/\//g, '\\'));
  for (const r of [await reg(['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', '/v', 'InstallPath']), await reg(['HKLM\\SOFTWARE\\Valve\\Steam', '/v', 'InstallPath'])]) {
    const v = regValue(r, 'InstallPath');
    if (v) roots.add(v);
  }
  roots.add('C:\\Program Files (x86)\\Steam');
  roots.add('C:\\Program Files\\Steam');
  return [...roots];
}

/** Every place X4 might be, best first. */
async function gameCandidates(): Promise<string[]> {
  const out: string[] = [];
  // Steam: each library listed in libraryfolders.vdf.
  for (const root of await steamRoots()) {
    const vdf = join(root, 'steamapps', 'libraryfolders.vdf');
    out.push(join(root, 'steamapps', 'common', GAME_FOLDER));
    if (!existsSync(vdf)) continue;
    const text = await readFile(vdf, 'utf8').catch(() => '');
    for (const m of text.matchAll(/"path"\s+"([^"]+)"/g)) out.push(join(m[1].replace(/\\\\/g, '\\'), 'steamapps', 'common', GAME_FOLDER));
  }
  // Installers that register themselves (Steam's own entry, GOG, Egosoft's store).
  for (const key of ['HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall']) {
    const steam = regValue(await reg([`${key}\\Steam App ${STEAM_APP}`, '/v', 'InstallLocation']), 'InstallLocation');
    if (steam) out.push(steam);
    const found = await reg([key, '/s', '/f', 'X4: Foundations', '/d']);
    for (const block of found.split(/\r?\n(?=HKEY_)/)) {
      if (!/DisplayName\s+REG_\w+\s+X4: Foundations/i.test(block)) continue;
      const loc = regValue(await reg([block.split(/\r?\n/)[0].trim(), '/v', 'InstallLocation']), 'InstallLocation');
      if (loc) out.push(loc);
    }
  }
  // GOG Galaxy's own list.
  const gog = await reg(['HKLM\\SOFTWARE\\WOW6432Node\\GOG.com\\Games', '/s', '/f', 'X4', '/d']);
  for (const m of gog.matchAll(/^\s*path\s+REG_\w+\s+(.+)$/gmi)) out.push(m[1].trim());
  // The usual folders on every drive.
  for (const d of 'CDEFGHIJKLMN') {
    for (const p of ['SteamLibrary\\steamapps\\common', 'Steam\\steamapps\\common', 'Program Files (x86)\\Steam\\steamapps\\common', 'GOG Games', 'GOG Galaxy\\Games', 'Games', 'Program Files\\Egosoft', 'Egosoft']) out.push(`${d}:\\${p}\\${GAME_FOLDER}`);
  }
  return [...new Set(out.map((p) => p.replace(/[\\/]+$/, '')))];
}

/** The X4 install folder, or undefined if it can't be found. VANTAGE_X4_GAME overrides it. */
export async function findGameDir(): Promise<string | undefined> {
  const env = process.env.VANTAGE_X4_GAME;
  if (env && isGameDir(env)) return env;
  return (await gameCandidates()).find(isGameDir);
}

/** Where Windows keeps this user's Documents (it may have been moved, e.g. to OneDrive). */
export async function documentsDirs(): Promise<string[]> {
  // Tests: pretend Documents is somewhere else (a scratch folder), so the real profiles aren't found.
  if (process.env.VANTAGE_DOCUMENTS) return [process.env.VANTAGE_DOCUMENTS];
  const out = new Set<string>();
  const v = regValue(await reg(['HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders', '/v', 'Personal']), 'Personal');
  if (v) out.add(v);
  out.add(join(homedir(), 'Documents'));
  out.add(join(homedir(), 'OneDrive', 'Documents'));
  return [...out];
}

export interface ProfileInfo {
  dir: string;
  /** The folder's number (a Steam or GOG account id). */
  id: string;
  saves: number;
  /** Newest save's time, ISO, or null. */
  newest: string | null;
}

/** Every X4 profile folder on this PC, newest save first. Copies such as "123 - Copy" are skipped. */
export async function listProfiles(): Promise<ProfileInfo[]> {
  const { listSaves } = await import('../save/reader.ts');
  const out: ProfileInfo[] = [];
  const seen = new Set<string>();
  for (const docs of await documentsDirs()) {
    const root = join(docs, 'Egosoft', 'X4');
    if (!existsSync(root)) continue;
    for (const d of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!d.isDirectory() || !/^\d+$/.test(d.name)) continue;
      const dir = join(root, d.name);
      if (seen.has(dir.toLowerCase())) continue;
      seen.add(dir.toLowerCase());
      const saves = existsSync(join(dir, 'save')) ? await listSaves(join(dir, 'save')).catch(() => []) : [];
      out.push({ dir, id: d.name, saves: saves.length, newest: saves[0]?.modified.toISOString() ?? null });
    }
  }
  return out.sort((a, b) => (b.newest ?? '').localeCompare(a.newest ?? ''));
}

/**
 * The profile with the newest save; with no saves anywhere yet (a new game, or back after a long break), a profile
 * folder anyway, so keys, the game log and live data work before the first save. VANTAGE_X4_PROFILE overrides it.
 */
export async function findProfileDir(): Promise<string | undefined> {
  const env = process.env.VANTAGE_X4_PROFILE;
  if (env === 'none') return undefined; // tests: a PC where no profile can be found
  if (env && existsSync(env)) return env;
  const all = await listProfiles();
  return (all.find((p) => p.saves > 0) ?? all.find((p) => isProfileDir(p.dir)))?.dir;
}
