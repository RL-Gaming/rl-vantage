// Everything the deck shows, kept up to date:
// - the galaxy layout and names, from the game's files (once at start);
// - the newest save, re-read in the background whenever the game writes a new one;
// - live ticks from Vantage Link, from the game's log.

import { EventEmitter } from 'node:events';
import { existsSync, watch, type FSWatcher } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Catalog } from '../gamedata/catalog.ts';
import { documentsDirs, findGameDir, findProfileDir, isGameDir, isProfileDir, listProfiles, type ProfileInfo } from '../gamedata/locate.ts';
import { GameMap } from '../gamedata/map.ts';
import { GameNames } from '../gamedata/names.ts';
import { fromYawPitchRoll, MeshBuilder, ModelLibrary, packMesh } from '../gamedata/models.ts';
import { installLink, LAUNCH_OPTION, linkStatus, logPath, type LinkStatus } from '../install/link.ts';
import { DemoPlayer } from '../live/demo.ts';
import { GameInfoBuilder, Inbox, type CommandLink, type CommandResult, type CommandVerb, type OrderResult, type RouteResult, type Docked, type Hold, type MissionList } from '../live/gameinfo.ts';
import { lastLoadedSave, LogTail } from '../live/logtail.ts';
import { SnapshotBuilder, type FleetScan, type LiveSnapshot } from '../live/snapshot.ts';
import { layoutGalaxy, type GalaxyLayout } from '../map/layout.ts';
import { listSaves, peekSave, readSave, type SaveHeader, type SaveSummary } from '../save/reader.ts';
import { stationKind } from '../save/macros.ts';
import { KeyBindings } from '../input/bindings.ts';
import { loadControlCatalog } from '../input/inputmap.ts';

export interface GalaxyPayload extends GalaxyLayout {
  names: Record<string, string>;
}

/** The player's choices in Settings → Game: folders when they can't be found (or the wrong one was), and a save. */
export interface GameChoices {
  gameDir?: string | null;
  profileDir?: string | null;
  /** A save's name (e.g. "save_003"); null or missing = always the newest. */
  save?: string | null;
  /** Play the recorded demo session while the game sends nothing (default on). */
  demo?: boolean;
  /** The player has been asked about (or given) Vantage Link once; never asked again, so NOT NOW or removing it sticks. */
  linkAuto?: boolean;
}

/** The recorded session the demo plays (demo/session.txt in the app). */
const DEMO_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'demo', 'session.txt');
/** Start the demo once the game has sent nothing for this long. */
const DEMO_AFTER_MS = 8000;
/** Once the game has sent data, start the demo again only after this much silence (it was closed, not paused). */
const DEMO_AFTER_GAME_MS = 5 * 60_000;

/** Kept next to the desktop app's own settings; the plain deck server uses the same file. */
const CHOICES_FILE = process.env.VANTAGE_GAME_CHOICES ?? join(process.env.APPDATA ?? join(homedir(), '.config'), 'rl-vantage', 'vantage-game.json');

export interface GamePayload {
  /** Where Vantage looked for X4's profiles (Windows' Documents folders). */
  docs: string[];
  gameDir: string | null;
  /** 'auto' (found by Vantage), 'manual' (chosen in Settings), 'missing' */
  gameFrom: 'auto' | 'manual' | 'missing';
  profileDir: string | null;
  profileFrom: 'auto' | 'manual' | 'missing';
  profiles: ProfileInfo[];
  link: LinkPayload | null;
  saves: SaveHeader[];
  /** The chosen save, or null for "always the newest". */
  save: string | null;
  /** The demo plays while the game sends nothing. */
  demo: boolean;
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
  /** Vantage Link in the game folder: 'none', 'old' (an older version than Vantage ships), 'ok'; null = no game folder. */
  link?: 'none' | 'old' | 'ok' | null;
  /** Whether X4's log (debuglog.txt, from the -logfile launch option) is in the profile folder; null = no profile. */
  log?: boolean | null;
  /** The game is running an older Vantage Link than the one installed (it loads mods only as it starts or loads a save). */
  linkRestart?: boolean;
  /** Vantage Link isn't in the game and the player hasn't been asked yet: the page asks (it marks saves as modified). */
  linkAsk?: boolean;
}
/** Settings → Game: Vantage Link and the game log. */
export interface LinkPayload extends LinkStatus {
  launchOption: string;
  log: { path: string; exists: boolean; modified: string | null } | null;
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
  /** While no profile is found: looks again every 10 s (X4 makes it on its first start). */
  private profileTimer: ReturnType<typeof setInterval> | undefined;
  private tail: LogTail | undefined;
  private reading = false;
  private rereadQueued = false;
  private debounce: NodeJS.Timeout | undefined;
  private staleTimer: NodeJS.Timeout | undefined;
  private choices: GameChoices = {};
  private gameFrom: GamePayload['gameFrom'] = 'missing';
  private profileFrom: GamePayload['profileFrom'] = 'missing';
  /** The loaded save's file time, so a quicksave written over the chosen file is read again. */
  private loadedMtime = 0;
  private headers = new Map<string, SaveHeader>();
  private demo: DemoPlayer | undefined;
  private demoTimer: NodeJS.Timeout | undefined;
  private logTimer: NodeJS.Timeout | undefined;
  /** When the game last sent a line (0 = not since start). */
  private realAt = 0;
  /** The save the game loaded last (from its log), and when: read it rather than an older "newest" file. */
  private gameSave: { name: string; at: number } | null = null;
  /** Vantage Link v8: missions and offers, where you're docked, your hold; null until the game sends them. */
  missions: MissionList | null = null;
  docked: Docked | null = null;
  hold: Hold | null = null;
  /** What the Lua part said about itself ("lua", version, file=yes|no ...), or its last error. */
  luaInfo: string[] | null = null;
  /** Vantage Link version the running game loaded (from its VANTAGE|lua|<n> line), and the one in the game folder. */
  private runningLink: number | null = null;
  private installedLink: number | null = null;
  /** Whether the game can read the deck's commands (Vantage Link v10). */
  cmds: CommandLink | null = null;
  private inbox: Inbox | null = null;

  async start(): Promise<void> {
    this.choices = await readFile(CHOICES_FILE, 'utf8').then((t) => JSON.parse(t) as GameChoices).catch(() => ({}));
    let gameDir = this.choices.gameDir && isGameDir(this.choices.gameDir) ? this.choices.gameDir : undefined;
    this.gameFrom = gameDir ? 'manual' : 'missing';
    if (!gameDir) { gameDir = await findGameDir(); if (gameDir) this.gameFrom = 'auto'; }
    let profileDir = this.choices.profileDir && isProfileDir(this.choices.profileDir) ? this.choices.profileDir : undefined;
    this.profileFrom = profileDir ? 'manual' : 'missing';
    if (!profileDir) { profileDir = await findProfileDir(); if (profileDir) this.profileFrom = 'auto'; }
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
      const watchSaves = (): boolean => {
        if (!existsSync(saveDir)) return false;
        this.watcher = watch(saveDir, () => {
          clearTimeout(this.debounce);
          this.debounce = setTimeout(() => void this.readNewestSave(), 4000);
        });
        return true;
      };
      // No save folder yet (a profile that has never saved): wait for the game to make one.
      if (!watchSaves()) {
        this.watcher = watch(profileDir, (_e, name) => {
          if (String(name).toLowerCase() !== 'save' || !existsSync(saveDir)) return;
          this.watcher?.close();
          watchSaves();
          this.debounce = setTimeout(() => void this.readNewestSave(), 4000);
        });
      }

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
      // The game is starting or loading a game: drop the demo straight away, and read the save being played.
      const gameStirs = () => {
        this.realAt = Date.now();
        if (this.demo?.running) this.stopDemo();
        else if (this.status.live === 'missing') this.setLive('waiting');
      };
      this.tail.on('reset', () => { this.setRunningLink(null); gameStirs(); void this.inbox?.clear(); this.missions = this.docked = this.hold = null; this.cmds = null; });
      const info = new GameInfoBuilder();
      info.on('missions', (m: MissionList) => { this.missions = m; this.emit('missions', m); });
      info.on('docked', (d: Docked) => { this.docked = d; this.emit('docked', d); });
      info.on('hold', (h: Hold) => { this.hold = h; this.emit('hold', h); });
      info.on('done', (r: CommandResult) => { void this.inbox?.answered(r.seq); this.emit('done', r); });
      info.on('ordered', (r: OrderResult) => this.emit('ordered', r));
      info.on('routed', (r: RouteResult) => this.emit('routed', r));
      info.on('lua', (l: string[]) => { this.luaInfo = l; if (l[0] === 'lua') this.setRunningLink(Number(l[1])); });
      info.on('cmds', (c: CommandLink) => { const changed = this.cmds?.ok !== c.ok; this.cmds = c; if (changed) this.emit('cmds', c); });
      if (this.status.gameDir) {
        // VANTAGE_INBOX: tests only, so a test deck never writes into the real game folder.
        this.inbox = new Inbox(process.env.VANTAGE_INBOX ?? join(this.status.gameDir, 'extensions', 'vantage_link', 'inbox.txt'));
        void this.inbox.clear().catch(() => null); // so inbox.lua is there for the game to load
      }
      // Every 5 s: is the log there? (The page tells the player about the launch option until it is.)
      const checkLog = () => { void stat(logPath(profileDir)).then(() => true, () => false).then((v) => { if (this.status.log !== v) { this.status.log = v; this.emit('status'); } }); };
      checkLog();
      clearInterval(this.logTimer);
      this.logTimer = setInterval(checkLog, 5000);
      this.tail.on('line', (l) => info.add(l));
      this.tail.on('loading', (name: string) => {
        gameStirs();
        if (this.gameSave?.name === name && Date.now() - this.gameSave.at < 60_000) return; // its second pass
        this.gameSave = { name, at: Date.now() };
        void this.readNewestSave();
      });
      void this.findLoadedSave(logPath(profileDir));
      this.tail.on('line', (l) => {
        this.realAt = Date.now();
        if (this.demo?.running) this.stopDemo(); // the game is back: real data from now on
        builder.add(l);
      });
      // No log (no -logfile launch option yet): say so, but not over the demo, which keeps playing.
      this.tail.on('missing', () => { if (!this.demo?.running) this.setLive('missing'); });
      this.tail.on('reset', () => this.setLive('waiting'));
      this.tail.start();
      if (this.status.live === 'missing') this.setLive('waiting');
    }
    // No profile yet (X4 never started on this PC, or not since a reinstall): look again every 10 s, and start
    // over with it once X4 makes one. A profile chosen in Settings that has gone missing is left to the player.
    if (!profileDir && !this.choices.profileDir) {
      clearInterval(this.profileTimer);
      this.profileTimer = setInterval(() => {
        void findProfileDir().then((dir) => { if (dir && !this.status.profileDir) this.restart(); }).catch(() => null);
      }, 10_000);
    }
    // The link needs only the game folder, so it goes in even while the profile hasn't been found.
    if (this.status.gameDir) void this.keepLinkCurrent();
    await this.startDemoWatch();
  }

  /** Every 2 s: start the demo when the game has gone quiet (and the player wants it). */
  private async startDemoWatch(): Promise<void> {
    const demo = new DemoPlayer();
    if (!(await demo.load(DEMO_FILE))) return;
    const builder = new SnapshotBuilder();
    builder.on('snapshot', (s: LiveSnapshot) => {
      if (!demo.running) return;
      this.live = s;
      this.setLive('demo');
      this.emit('live', s);
    });
    builder.on('fleet', (f: FleetScan) => {
      if (!demo.running) return;
      this.fleet = f;
      this.emit('fleet', f);
    });
    // The recording also has missions, a docked station and the hold, so MISSIONS and STATION show something too.
    const info = new GameInfoBuilder();
    info.on('missions', (m: MissionList) => { if (demo.running) { this.missions = m; this.emit('missions', m); } });
    info.on('docked', (d: Docked) => { if (demo.running) { this.docked = d; this.emit('docked', d); } });
    info.on('hold', (h: Hold) => { if (demo.running) { this.hold = h; this.emit('hold', h); } });
    demo.on('line', (l) => { builder.add(l); info.add(l); });
    this.demo = demo;
    const started = Date.now();
    this.demoTimer = setInterval(() => {
      // Before the game has sent anything, start soon; once it has, wait longer, so pausing the game or sitting in
      // a menu doesn't bring the demo back.
      const quiet = this.realAt ? Date.now() - this.realAt > DEMO_AFTER_GAME_MS : Date.now() - started > DEMO_AFTER_MS;
      if (this.choices.demo !== false && !demo.running && this.status.live !== 'live' && quiet) demo.start();
      if (this.choices.demo === false && demo.running) this.stopDemo();
    }, 2000);
  }

  private stopDemo(): void {
    this.demo?.stop();
    if (this.status.live === 'demo') {
      this.live = null;
      this.fleet = null;
      this.setLive('waiting');
      this.emit('live', null);
      this.emit('fleet', null);
      this.missions = this.docked = this.hold = null;
      this.emit('missions', null);
      this.emit('docked', null);
      this.emit('hold', null);
    }
  }

  /** Start again from scratch: folders changed, or X4 has just made its profile folder. */
  private restart(): void {
    this.stop();
    Object.assign(this, { galaxy: null, save: null, live: null, fleet: null, keys: null, names: undefined, map: undefined, models: undefined });
    this.modelCache.clear();
    this.loadedMtime = 0;
    this.status = { gameDir: null, profileDir: null, save: 'idle', saveFile: null, saveError: null, live: 'missing' };
    this.emit('status');
    void this.start().catch((e) => { this.status.saveError = String(e); this.emit('status'); });
  }

  stop(): void {
    clearInterval(this.profileTimer);
    this.watcher?.close();
    this.tail?.stop();
    this.demo?.stop();
    clearInterval(this.demoTimer);
    clearInterval(this.logTimer);
    void this.keys?.stop();
    clearTimeout(this.debounce);
    clearTimeout(this.staleTimer);
  }

  /** For Settings → Game: where the game and profile are, every profile, and the saves in this one. */
  async gamePayload(): Promise<GamePayload> {
    const dir = this.status.profileDir;
    const files = dir && existsSync(join(dir, 'save')) ? await listSaves(join(dir, 'save')).catch(() => []) : [];
    const saves = await Promise.all(files.map(async (f) => {
      const key = `${f.path}|${f.modified.getTime()}`;
      if (!this.headers.has(key)) this.headers.set(key, await peekSave(f, this.names));
      return this.headers.get(key)!;
    }));
    return { docs: await documentsDirs(), gameDir: this.status.gameDir, gameFrom: this.gameFrom, profileDir: dir, profileFrom: this.profileFrom, profiles: await listProfiles(), saves, save: this.choices.save ?? null, demo: this.choices.demo !== false,
      link: await this.linkPayload() };
  }

  async linkPayload(): Promise<LinkPayload | null> {
    if (!this.status.gameDir) return null;
    const s = await linkStatus(this.status.gameDir);
    this.setLinkStatus(s);
    const dir = this.status.profileDir;
    const st = dir ? await stat(logPath(dir)).catch(() => null) : null;
    return { ...s, launchOption: LAUNCH_OPTION, log: dir ? { path: logPath(dir), exists: !!st, modified: st ? st.mtime.toISOString() : null } : null };
  }

  private setRunningLink(v: number | null): void {
    this.runningLink = Number.isFinite(v) ? v : null;
    this.checkLinkRestart();
  }

  private checkLinkRestart(): void {
    const v = this.runningLink !== null && this.installedLink !== null && this.runningLink < this.installedLink;
    if (Boolean(this.status.linkRestart) === v) return;
    this.status.linkRestart = v;
    this.emit('status');
  }

  private setLinkStatus(s: LinkStatus | null): void {
    const n = Number(s?.installedVersion);
    this.installedLink = Number.isFinite(n) ? n : null;
    this.checkLinkRestart();
    const v = !s ? null : !s.installed ? 'none' : s.outdated ? 'old' : 'ok';
    const ask = v === 'none' && !this.choices.linkAuto;
    if (this.status.link === v && Boolean(this.status.linkAsk) === ask) return;
    this.status.link = v;
    this.status.linkAsk = ask;
    this.emit('status');
  }

  /** Settings → Game → INSTALL: copy Vantage Link into the game's extensions folder. X4 loads it at its next start. */
  async installLink(): Promise<'ok' | 'nogame' | 'noextensions' | 'error'> {
    if (!this.status.gameDir) return 'nogame';
    try {
      await installLink(this.status.gameDir);
    } catch (e) {
      return /No extensions folder/.test(String(e)) ? 'noextensions' : 'error';
    }
    await this.inbox?.clear().catch(() => null);
    await this.linkAnswered();
    return 'ok';
  }

  /** The player chose (CONTINUE or NOT NOW): remember it, so they aren't asked again. */
  async linkAnswered(): Promise<void> {
    if (!this.choices.linkAuto) {
      this.choices = { ...this.choices, linkAuto: true };
      await mkdir(dirname(CHOICES_FILE), { recursive: true }).catch(() => null);
      await writeFile(CHOICES_FILE, JSON.stringify(this.choices, null, 2)).catch(() => null);
    }
    if (this.status.gameDir) this.setLinkStatus(await linkStatus(this.status.gameDir).catch(() => null));
  }

  /** At start: an installed Vantage Link older than the one this version ships is updated (the player chose to have it).
   * Never from a test deck (VANTAGE_INBOX set), so tests can't write into a real game folder. */
  private async keepLinkCurrent(): Promise<void> {
    if (!this.status.gameDir) return;
    const s = await linkStatus(this.status.gameDir).catch(() => null);
    if (process.env.VANTAGE_INBOX) { this.setLinkStatus(s); return; }
    if (s?.outdated) { await this.installLink(); return; }
    // Not installed: never put it in unasked, since X4 then marks the player's saves as modified (status.linkAsk).
    this.setLinkStatus(s);
  }

  /**
   * Change the player's choices. A folder is checked first ('notgame' / 'notprofile' if it isn't one); '' or null
   * goes back to finding it automatically. Changing a folder starts the deck afresh; changing the save reads it.
   */
  async setGame(patch: GameChoices): Promise<'ok' | 'notgame' | 'notprofile' | 'nosave'> {
    if (patch.gameDir && !isGameDir(patch.gameDir)) return 'notgame';
    if (patch.profileDir && !isProfileDir(patch.profileDir)) return 'notprofile';
    const next: GameChoices = { ...this.choices };
    if ('gameDir' in patch) next.gameDir = patch.gameDir || null;
    if ('profileDir' in patch) { next.profileDir = patch.profileDir || null; next.save = null; }
    if ('demo' in patch) next.demo = Boolean(patch.demo);
    if ('save' in patch) {
      if (patch.save && this.status.profileDir && !(await listSaves(join(this.status.profileDir, 'save')).catch(() => [])).some((s) => s.name === patch.save)) return 'nosave';
      next.save = patch.save || null;
    }
    await mkdir(dirname(CHOICES_FILE), { recursive: true });
    await writeFile(CHOICES_FILE, JSON.stringify(next, null, 2));
    const foldersChanged = 'gameDir' in patch || 'profileDir' in patch;
    this.choices = next;
    if (!foldersChanged && !('save' in patch)) {
      if (next.demo === false) this.stopDemo();
      return 'ok';
    }
    if (foldersChanged) {
      this.restart();
    } else {
      void this.readNewestSave();
    }
    return 'ok';
  }

  private setLive(v: string): void {
    if (this.status.live === v) return;
    this.status.live = v;
    this.emit('status');
  }

  /** At start: which save the running (or last) game loaded, from the log so far. */
  private async findLoadedSave(log: string): Promise<void> {
    try {
      const st = await stat(log);
      if (st.size > 200 * 1024 * 1024) return;
      const text = await readFile(log, 'utf8');
      const lua = [...text.matchAll(/VANTAGE\|lua\|(\d+)\|/g)].pop();
      if (lua && this.runningLink === null) this.setRunningLink(Number(lua[1]));
      const name = lastLoadedSave(text);
      if (!name || this.gameSave) return;
      // When it was loaded isn't in the log; the log's start (the game's start) stands in.
      this.gameSave = { name, at: (st.birthtimeMs || st.mtimeMs) };
      void this.readNewestSave();
    } catch { /* no log yet */ }
  }

  /** Ask the game (through Vantage Link's inbox) to accept a mission offer, or buy or sell at the docked station. */
  async command(verb: CommandVerb, a: string, b = ''): Promise<string | null> {
    if (this.cmds && !this.cmds.ok && Date.now() - this.cmds.at < 15_000) return 'blocked';
    if (!this.inbox || this.status.live !== 'live') return null;
    return this.inbox.send(verb, a, b);
  }

  async readNewestSave(): Promise<void> {
    if (!this.status.profileDir) return;
    if (this.reading) { this.rereadQueued = true; return; }
    this.reading = true;
    try {
      const saveDir = join(this.status.profileDir, 'save');
      if (!existsSync(saveDir)) return; // never saved yet: not an error
      const saves = await listSaves(saveDir);
      // The chosen save if there is one (and it still exists); otherwise the one the game loaded, unless a save
      // has been written since (that's the game being played); otherwise the newest.
      const loaded = this.gameSave && saves[0] && saves[0].modified.getTime() < this.gameSave.at ? saves.find((s) => s.name === this.gameSave!.name) : undefined;
      const newest = saves.find((s) => s.name === this.choices.save) ?? loaded ?? saves[0];
      if (!newest) return;
      if (this.save && this.status.saveFile === newest.name && this.loadedMtime === newest.modified.getTime() && this.status.save === 'ready') return;
      this.status.save = 'reading';
      this.status.saveFile = newest.name;
      this.emit('status');
      this.save = await readSave(newest.path, { names: this.names, map: this.map });
      this.loadedMtime = newest.modified.getTime();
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
