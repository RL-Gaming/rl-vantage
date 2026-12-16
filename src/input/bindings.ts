// The deck's side of key bindings: read the player's inputmap.xml, press a control's key in the game, and change
// bindings while X4 is closed, keeping backups in <profile>/vantage_backups/.

import { execFile } from 'node:child_process';
import { copyFile, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyKeyEdit, keyboardCodes, readControls, type Control, type ControlCatalog, type ControlKind, type KeyEdit } from './inputmap.ts';
import { KEYS, parseKeycode } from './keys.ts';
import { KeyPresser, type PressResult } from './presser.ts';

const AS_FOUND = 'inputmap-as-found.xml';
const KEEP_BACKUPS = 20;

export interface KeysPayload {
  file: string;
  modified: string | null;
  gameRunning: boolean;
  controls: Control[];
  backups: Array<{ name: string; at: string }>;
  /** Browser KeyboardEvent.code -> X4 key name, for capturing a new key. */
  keymap: Record<string, string>;
  /** Every key X4 can bind, for the on-screen picker (touch screens have no keyboard). */
  keylist: Array<{ name: string; label: string }>;
}

/** Is X4.exe running? (Windows: tasklist.) */
export function isGameRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq X4.exe', '/NH', '/FO', 'CSV'], { windowsHide: true }, (err, out) => resolve(!err && /"X4\.exe"/i.test(out)));
  });
}

export class KeyBindings {
  readonly file: string;
  readonly backupDir: string;
  private presser = new KeyPresser();
  game: ControlCatalog | null = null;

  constructor(profileDir: string) {
    this.file = join(profileDir, 'inputmap.xml');
    this.backupDir = join(profileDir, 'vantage_backups');
  }

  private read(): Promise<string> {
    return readFile(this.file, 'utf8');
  }

  async payload(): Promise<KeysPayload> {
    const [xml, st, running, backups] = await Promise.all([this.read(), stat(this.file).catch(() => null), isGameRunning(), this.backups()]);
    return { file: this.file, modified: st ? st.mtime.toISOString() : null, gameRunning: running, controls: readControls(xml, this.game), backups, keymap: Object.fromEntries(KEYS.map((k) => [k.code, k.name])), keylist: KEYS.filter((k) => !/^(L|R)(SHIFT|CONTROL)$/.test(k.name)).map((k) => ({ name: k.name, label: k.label })) };
  }

  async backups(): Promise<Array<{ name: string; at: string }>> {
    const names = await readdir(this.backupDir).catch(() => [] as string[]);
    const out = await Promise.all(names.filter((n) => /^inputmap-.*\.xml$/.test(n)).map(async (n) => ({ name: n, at: (await stat(join(this.backupDir, n))).mtime.toISOString() })));
    return out.sort((a, b) => (a.name === AS_FOUND ? -1 : b.name === AS_FOUND ? 1 : b.at.localeCompare(a.at)));
  }

  /** Press a control's first keyboard key in the game: 'tap' for actions, 'down'/'up' to hold states. */
  async press(kind: ControlKind, id: string, mode: 'tap' | 'down' | 'up'): Promise<PressResult | 'unbound'> {
    if (mode === 'up') return this.presser.release(`${kind}|${id}`);
    const chord = keyboardCodes(await this.read(), kind, id).map(parseKeycode).find((c) => c !== null);
    if (!chord) return 'unbound';
    return mode === 'down' ? this.presser.hold(`${kind}|${id}`, chord) : this.presser.tap(chord);
  }

  focusGame(): Promise<PressResult> { return this.presser.focusGame(); }
  mouseHome(): Promise<PressResult> { return this.presser.mouseHome(); }

  private async backup(): Promise<void> {
    await mkdir(this.backupDir, { recursive: true });
    // The very first backup is kept for good: the bindings as Vantage found them.
    const first = join(this.backupDir, AS_FOUND);
    if (!(await stat(first).catch(() => null))) await copyFile(this.file, first);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    await copyFile(this.file, join(this.backupDir, `inputmap-${stamp}.xml`));
    const old = (await this.backups()).filter((b) => b.name !== AS_FOUND).slice(KEEP_BACKUPS);
    for (const b of old) await unlink(join(this.backupDir, b.name)).catch(() => undefined);
  }

  /** Write new file contents safely: a temp file, then a rename over the old one. */
  private async write(xml: string): Promise<void> {
    const tmp = this.file + '.vantage-tmp';
    await writeFile(tmp, xml, 'utf8');
    await rename(tmp, this.file);
  }

  async edit(edit: KeyEdit): Promise<'ok' | 'gamerunning'> {
    if (await isGameRunning()) return 'gamerunning';
    const xml = await this.read();
    const next = applyKeyEdit(xml, edit);
    if (next === xml) return 'ok';
    await this.backup();
    await this.write(next);
    return 'ok';
  }

  async restore(name: string): Promise<'ok' | 'gamerunning' | 'missing'> {
    if (!/^inputmap-[A-Za-z0-9-]+\.xml$/.test(name)) return 'missing';
    if (await isGameRunning()) return 'gamerunning';
    const from = join(this.backupDir, name);
    let xml: string;
    try { xml = await readFile(from, 'utf8'); } catch { return 'missing'; }
    if (!xml.includes('<inputmap')) return 'missing';
    await this.backup();
    await this.write(xml);
    return 'ok';
  }

  stop(): Promise<void> {
    return this.presser.stop();
  }
}
