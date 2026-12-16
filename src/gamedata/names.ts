// Turns X4's internal ids into the names the game shows: sector macros, ware ids,
// faction ids and text references like "{20004,10011}".
//
// Text rules, as X4 itself applies them:
// - "{page,id}" is replaced by that entry, recursively.
// - Anything in round brackets is an author's note and is dropped, unless the
//   brackets are escaped as "\(" and "\)".

import type { Catalog } from './catalog.ts';

const REF = /\{\s*(\d+)\s*,\s*(\d+)\s*\}/g;

export class GameText {
  private pages = new Map<string, string>();

  static fromXml(xml: string): GameText {
    const gt = new GameText();
    const pageRe = /<page id="(\d+)"[^>]*>([\s\S]*?)<\/page>/g;
    const tRe = /<t id="(\d+)">([\s\S]*?)<\/t>/g;
    for (const p of xml.matchAll(pageRe)) {
      for (const t of p[2].matchAll(tRe)) gt.pages.set(p[1] + ',' + t[1], decodeEntities(t[2]));
    }
    return gt;
  }

  /** The raw entry for {page,id}, or undefined. */
  raw(page: number | string, id: number | string): string | undefined {
    return this.pages.get(page + ',' + id);
  }

  /** Expand references and drop bracketed notes. Unknown references are left as written. */
  resolve(text: string, depth = 0): string {
    if (depth > 8) return text;
    const expanded = text.replace(REF, (whole, page, id) => {
      const hit = this.raw(page, id);
      return hit === undefined ? whole : this.resolve(hit, depth + 1);
    });
    if (depth > 0) return expanded;
    return stripNotes(expanded).trim();
  }

  size(): number {
    return this.pages.size;
  }
}

function stripNotes(s: string): string {
  let out = '';
  let level = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && (s[i + 1] === '(' || s[i + 1] === ')')) {
      if (level === 0) out += s[i + 1];
      i++;
    } else if (c === '(') level++;
    else if (c === ')' && level > 0) level--;
    else if (level === 0) out += c;
  }
  return out;
}

function decodeEntities(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos|#\d+);/g, (_, e: string) =>
    e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'amp' ? '&' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCharCode(Number(e.slice(1))));
}

/** Names for sectors, wares and factions, read from the game's own files. */
export class GameNames {
  readonly text: GameText;
  private macroNames = new Map<string, string>();
  private wareNames = new Map<string, string>();
  private factionNames = new Map<string, string>();

  constructor(text: GameText) {
    this.text = text;
  }

  static async load(cat: Catalog, language = 44): Promise<GameNames> {
    const tBuf = await cat.read(`t/0001-l${String(language).padStart(3, '0')}.xml`);
    const names = new GameNames(GameText.fromXml(tBuf ? tBuf.toString('utf8') : ''));

    const map = [await cat.read('libraries/mapdefaults.xml'), ...(await cat.readFromExtensions('libraries/mapdefaults.xml'))];
    for (const b of map) if (b) names.addPairs(b.toString('utf8'), /<dataset macro="([^"]+)">\s*<properties>\s*<identification name="([^"]+)"/g, names.macroNames);

    const wares = [await cat.read('libraries/wares.xml'), ...(await cat.readFromExtensions('libraries/wares.xml'))];
    for (const b of wares) if (b) names.addPairs(b.toString('utf8'), /<ware id="([^"]+)" name="([^"]+)"/g, names.wareNames);

    const factions = [await cat.read('libraries/factions.xml'), ...(await cat.readFromExtensions('libraries/factions.xml'))];
    for (const b of factions) if (b) names.addPairs(b.toString('utf8'), /<faction id="([^"]+)" name="([^"]+)"/g, names.factionNames);

    return names;
  }

  private addPairs(xml: string, re: RegExp, into: Map<string, string>): void {
    for (const m of xml.matchAll(re)) into.set(m[1].toLowerCase(), m[2]);
  }

  /** "cluster_19_sector001_macro" → "Hatikvah's Choice I", or undefined. */
  macro(macro: string): string | undefined {
    const ref = this.macroNames.get(macro.toLowerCase());
    return ref ? this.text.resolve(ref) : undefined;
  }

  ware(id: string): string {
    const ref = this.wareNames.get(id.toLowerCase());
    return ref ? this.text.resolve(ref) : id;
  }

  faction(id: string): string {
    const ref = this.factionNames.get(id.toLowerCase());
    return ref ? this.text.resolve(ref) : id;
  }

  /** Resolve a text reference such as the player's location "{20004,4030011}". */
  ref(text: string): string {
    return this.text.resolve(text);
  }
}
