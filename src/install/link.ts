// Puts the Vantage Link game extension into X4's extensions folder (and takes it out again).
// The extension is marked save="0", so saves never depend on it.

import { existsSync } from 'node:fs';
import { cp, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LINK_ID = 'vantage_link';
export const LAUNCH_OPTION = '-logfile debuglog.txt';

/** The extension's files that ship with Vantage. */
export function bundledLinkDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'game-extension', LINK_ID);
}

export function installedLinkDir(gameDir: string): string {
  return join(gameDir, 'extensions', LINK_ID);
}

async function version(dir: string): Promise<string | undefined> {
  try {
    const xml = await readFile(join(dir, 'content.xml'), 'utf8');
    return xml.match(/<content [^>]*\bversion="([^"]+)"/)?.[1];
  } catch {
    return undefined;
  }
}

export interface LinkStatus {
  installed: boolean;
  installedVersion?: string;
  bundledVersion?: string;
  /** Installed but older than (or different from) the copy Vantage ships. */
  outdated: boolean;
}

export async function linkStatus(gameDir: string): Promise<LinkStatus> {
  const installedVersion = await version(installedLinkDir(gameDir));
  const bundledVersion = await version(bundledLinkDir());
  return { installed: !!installedVersion, installedVersion, bundledVersion, outdated: !!installedVersion && installedVersion !== bundledVersion };
}

/** Copy the extension in, replacing an older copy. The game picks it up the next time it starts. */
export async function installLink(gameDir: string): Promise<string> {
  if (!existsSync(join(gameDir, 'extensions'))) throw new Error(`No extensions folder in ${gameDir}`);
  const dest = installedLinkDir(gameDir);
  await rm(dest, { recursive: true, force: true });
  await cp(bundledLinkDir(), dest, { recursive: true });
  return dest;
}

export async function uninstallLink(gameDir: string): Promise<void> {
  await rm(installedLinkDir(gameDir), { recursive: true, force: true });
}

/** Where the game writes the log once started with LAUNCH_OPTION. */
export function logPath(profileDir: string): string {
  return join(profileDir, 'debuglog.txt');
}
