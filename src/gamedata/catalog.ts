// Reads files out of X4's packed archives.
// Each NN.cat is a text index, one line per file: "<path> <size> <timestamp> <md5>".
// The path can contain spaces, so a line is split from the right. The file's bytes
// sit in the matching NN.dat, one after another in the same order as the index.
// A later archive overrides an earlier one, so the last match wins.

import { open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface CatEntry {
  datPath: string;
  offset: number;
  size: number;
}

export class Catalog {
  private entries = new Map<string, CatEntry>();
  private extEntries = new Map<string, CatEntry[]>();

  /** Index the base game's archives and every extension's ext_NN.cat. */
  static async load(gameDir: string): Promise<Catalog> {
    const cat = new Catalog();
    const base = (await readdir(gameDir)).filter((f) => /^\d+\.cat$/i.test(f)).sort();
    for (const f of base) await cat.addCat(join(gameDir, f), cat.entries);

    const extRoot = join(gameDir, 'extensions');
    let exts: string[] = [];
    try { exts = (await readdir(extRoot, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { /* no extensions */ }
    for (const ext of exts) {
      const dir = join(extRoot, ext);
      const cats = (await readdir(dir)).filter((f) => /^ext_\d+\.cat$/i.test(f)).sort();
      const own = new Map<string, CatEntry>();
      for (const f of cats) await cat.addCat(join(dir, f), own);
      for (const [path, entry] of own) {
        const list = cat.extEntries.get(path) ?? [];
        list.push(entry);
        cat.extEntries.set(path, list);
      }
    }
    return cat;
  }

  private async addCat(catPath: string, into: Map<string, CatEntry>): Promise<void> {
    const datPath = catPath.replace(/\.cat$/i, '.dat');
    const text = await readFile(catPath, 'utf8');
    let offset = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue;
      const parts = line.split(' ');
      if (parts.length < 4) continue;
      const size = Number(parts[parts.length - 3]);
      const path = parts.slice(0, parts.length - 3).join(' ').toLowerCase();
      into.set(path, { datPath, offset, size });
      offset += size;
    }
  }

  /** Paths (base game and extensions) matching a pattern. */
  list(pattern: RegExp): string[] {
    const all = new Set([...this.entries.keys(), ...this.extEntries.keys()]);
    return [...all].filter((p) => pattern.test(p)).sort();
  }

  /** The base copy (if any) followed by every extension's copy. */
  async readAll(path: string): Promise<Buffer[]> {
    const base = await this.read(path);
    return [...(base ? [base] : []), ...(await this.readFromExtensions(path))];
  }

  has(path: string): boolean {
    return this.entries.has(path.toLowerCase());
  }

  /** The base game's copy of a file, or undefined. */
  async read(path: string): Promise<Buffer | undefined> {
    const e = this.entries.get(path.toLowerCase());
    return e ? readEntry(e) : undefined;
  }

  /** True if the base game or any extension has the file. */
  hasAny(path: string): boolean {
    const p = path.toLowerCase();
    return this.entries.has(p) || this.extEntries.has(p);
  }

  /** The base copy, else the first extension's (DLC ships and stations live only in their extension). */
  async readAny(path: string): Promise<Buffer | undefined> {
    const p = path.toLowerCase();
    const e = this.entries.get(p) ?? this.extEntries.get(p)?.[0];
    return e ? readEntry(e) : undefined;
  }

  /** Every extension's copy of a file (DLC files that patch or add to the base one). */
  async readFromExtensions(path: string): Promise<Buffer[]> {
    const list = this.extEntries.get(path.toLowerCase()) ?? [];
    return Promise.all(list.map(readEntry));
  }
}

async function readEntry(e: CatEntry): Promise<Buffer> {
  const fh = await open(e.datPath, 'r');
  try {
    const buf = Buffer.alloc(e.size);
    await fh.read(buf, 0, e.size, e.offset);
    return buf;
  } finally {
    await fh.close();
  }
}
