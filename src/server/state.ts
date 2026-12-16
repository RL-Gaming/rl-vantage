// Everything the deck shows, kept up to date:
// - the galaxy layout and names, from the game's files (once at start);
// - the newest save, re-read in the background whenever the game writes a new one;
// - live ticks from Vantage Link, from the game's log.

import { EventEmitter } from 'node:events';
import { watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { Catalog } from '../gamedata/catalog.ts';
import { findGameDir, findProfileDir } from '../gamedata/locate.ts';
import { GameMap } from '../gamedata/map.ts';
import { GameNames } from '../gamedata/names.ts';
import { fromYawPitchRoll, MeshBuilder, ModelLibrary, packMesh } from '../gamedata/models.ts';
import { logPath } from '../install/link.ts';
import { LogTail } from '../live/logtail.ts';
import { SnapshotBuilder, type FleetScan, type LiveSnapshot } from '../live/snapshot.ts';
import { layoutGalaxy, type GalaxyLayout } from '../map/layout.ts';
import { listSaves, readSave, type SaveSummary } from '../save/reader.ts';
import { stationKind } from '../save/macros.ts';
import { KeyBindings } from '../input/bindings.ts';
import { loadControlCatalog } from '../input/inputmap.ts';

export interface GalaxyPayload extends GalaxyLayout {
  names: Record<string, string>;
}

export interface DeckStatus {
  gameDir: string | null;
  profileDir: string | null;
  /** 'idle' | 'reading' | 'ready' | 'error' */
  save: string;
  saveFile: string | null;
  saveError: string | null;
  /** 'missing' (no log), 'waiting' (log, no data yet), 'live', 'stale' (no tick for 5 s) */
  live: string;
}

export class DeckState extends EventEmitter {
  galaxy: GalaxyPayload | null = null;
  save: SaveSummary | null = null;
  live: LiveSnapshot | null = null;
  fleet: FleetScan | null = null;
  /** Key bindings in the profile's inputmap.xml, and pressing them in the game. */
  keys: KeyBindings | null = null;
  status: DeckStatus = { gameDir: null, profileDir: null, save: 'idle', saveFile: null, saveError: null, live: 'missing' };

  private names: GameNames | undefined;
  private map: GameMap | undefined;
  private models: ModelLibrary | undefined;
  /** Packed meshes by key ('m:<macro>' or 's:<station code>'); null = none. */
  private modelCache = new Map<string, Buffer | null>();
  private watcher: FSWatcher | undefined;
  private tail: LogTail | undefined;
  private reading = false;
  private rereadQueued = false;
  private debounce: NodeJS.Timeout | undefined;
  private staleTimer: NodeJS.Timeout | undefined;

  async start(): Promise<void> {
    const gameDir = await findGameDir();
    const profileDir = await findProfileDir();
    this.status.gameDir = gameDir ?? null;
    this.status.profileDir = profileDir ?? null;
    if (profileDir) this.keys = new KeyBindings(profileDir);

    if (gameDir) {
      const cat = await Catalog.load(gameDir);
      [this.names, this.map] = await Promise.all([GameNames.load(cat), GameMap.load(cat)]);
      this.models = new ModelLibrary(cat);
      if (this.keys) this.keys.game = await loadControlCatalog(cat, this.names.text);
      const layout = layoutGalaxy(this.map);
      const names: Record<string, string> = {};
      for (const s of layout.sectors) names[s.macro] = this.names.macro(s.macro) ?? s.macro;
      this.galaxy = { ...layout, names };
      this.emit('galaxy');
    }

    if (profileDir) {
      void this.readNewestSave();
      const saveDir = join(profileDir, 'save');
      // The game writes a save as a temporary file and renames it: wait for it to settle.
      this.watcher = watch(saveDir, () => {
        clearTimeout(this.debounce);
        this.debounce = setTimeout(() => void this.readNewestSave(), 4000);
      });

      const builder = new SnapshotBuilder();
      builder.on('snapshot', (s: LiveSnapshot) => {
        this.live = s;
        this.setLive('live');
        clearTimeout(this.staleTimer);
        this.staleTimer = setTimeout(() => this.setLive('stale'), 5000);
        this.emit('live', s);
      });
      builder.on('fleet', (f: FleetScan) => {
        this.fleet = f;
        this.emit('fleet', f);
      });
      this.tail = new LogTail(logPath(profileDir), { fromEnd: true });
      this.tail.on('line', (l) => builder.add(l));
      this.tail.on('missing', () => this.setLive('missing'));
      this.tail.on('reset', () => this.setLive('waiting'));
      this.tail.start();
      if (this.status.live === 'missing') this.setLive('waiting');
    }
  }

  stop(): void {
    this.watcher?.close();
    this.tail?.stop();
    clearTimeout(this.debounce);
    clearTimeout(this.staleTimer);
  }

  private setLive(v: string): void {
    if (this.status.live === v) return;
    this.status.live = v;
    this.emit('status');
  }

  async readNewestSave(): Promise<void> {
    if (!this.status.profileDir) return;
    if (this.reading) { this.rereadQueued = true; return; }
    this.reading = true;
    try {
      const saves = await listSaves(join(this.status.profileDir, 'save'));
      const newest = saves[0];
      if (!newest) return;
      if (this.save && this.status.saveFile === newest.name && this.status.save === 'ready') return;
      this.status.save = 'reading';
      this.status.saveFile = newest.name;
      this.emit('status');
      this.save = await readSave(newest.path, { names: this.names, map: this.map });
      this.status.save = 'ready';
      this.status.saveError = null;
      this.emit('save');
    } catch (err) {
      this.status.save = 'error';
      this.status.saveError = String(err);
    } finally {
      this.reading = false;
      this.emit('status');
      if (this.rereadQueued) { this.rereadQueued = false; void this.readNewestSave(); }
    }
  }

  /** A ship's (or any macro's) hologram mesh, packed; null if the game files don't give one. */
  async macroModel(macro: string): Promise<Buffer | null> {
    const key = 'm:' + macro.toLowerCase();
    if (!this.modelCache.has(key)) {
      const mesh = this.models ? await this.models.macro(macro).catch(() => null) : null;
      this.modelCache.set(key, mesh ? packMesh(mesh) : null);
    }
    return this.modelCache.get(key)!;
  }

  /** A station's hologram: its modules from the save's build plan, in the station's own space. */
  async stationModel(code: string): Promise<Buffer | null> {
    const layout = this.save?.stationLayouts[code];
    if (!layout || !this.models) return null;
    const key = `s:${code}:${layout.modules.length}`;
    if (!this.modelCache.has(key)) {
      const out = new MeshBuilder();
      for (const m of layout.modules) {
        const mesh = await this.models.macro(m.macro).catch(() => null);
        if (mesh) out.add(mesh, fromYawPitchRoll(m, m.yaw, m.pitch, m.roll));
      }
      this.modelCache.set(key, out.empty ? null : packMesh(out.build()));
    }
    return this.modelCache.get(key)!;
  }

  /** The save's idea of a station's rotation, for when the live link doesn't send one. */
  stationInfo(code: string): { yaw: number; pitch: number; roll: number; macro: string; modules: string[] } | null {
    const l = this.save?.stationLayouts[code];
    return l ? { yaw: l.yaw, pitch: l.pitch, roll: l.roll, macro: l.macro, modules: l.modules.map((m) => m.macro) } : null;
  }

  /** The save, trimmed for the page: hostiles only in sectors the player knows or has things in. */
  /** Trade offers at stations in sectors you know, with who owns each station and what kind it is. */
  tradePayload(): unknown {
    const s = this.save;
    if (!s) return null;
    const known = new Set(s.sectors.filter((x) => x.known).map((x) => x.macro));
    const offers = s.offers.filter((o) => known.has(o.sectorMacro));
    const stations: Record<string, { owner: string; ownerName: string; kind: string; sectorMacro: string }> = {};
    for (const o of offers) {
      if (stations[o.station]) continue;
      const l = s.stationLayouts[o.station];
      stations[o.station] = { owner: o.owner, ownerName: this.names ? this.names.faction(o.owner) : o.owner, kind: l ? stationKind(l.macro) : 'Station', sectorMacro: o.sectorMacro };
    }
    return { saveFile: s.file, offers, stations };
  }

  savePayload(): unknown {
    const s = this.save;
    if (!s) return null;
    const mine = new Set([...s.ships, ...s.stations].map((t) => t.sectorMacro));
    const known = new Set(s.sectors.filter((x) => x.known).map((x) => x.macro));
    const { stationLayouts: _layouts, offers: _offers, ...rest } = s; // big: served one at a time, and at /api/trade
    return {
      ...rest,
      hostiles: s.hostiles.filter((h) => mine.has(h.sectorMacro) || known.has(h.sectorMacro))
    };
  }
}
