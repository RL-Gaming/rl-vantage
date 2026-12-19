/**
 * Vantage Link v8 extras: missions and offers, the station you're docked at and its wares, your hold and inventory,
 * and the game's answers to the deck's commands. Groups the VANTAGE| lines into one object per scan.
 */
import { existsSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { LinkLine } from './logtail.ts';

export interface Mission {
  id: string; name: string; active: boolean; faction: string; reward: number; rewardText: string; type: string;
  subtype: string; difficulty: string; timeLeft: number; objective: string; progress: number; progressMax: number; description: string;
  /** v11: the briefing's objective steps, which step you're on (1-based; 0 = not known), difficulty's name, where it points. */
  steps: string[]; step: number; level: string; where: string;
  /** v12: the faction's display name ('' before v12). */
  factionName: string;
}
export interface MissionOffer {
  id: string; name: string; faction: string; reward: number; rewardText: string; type: string; subtype: string;
  difficulty: string; duration: number; where: string; description: string;
  /** v11: objective steps, difficulty's name, time allowed once accepted (s, -1 = none). */
  steps: string[]; level: string; timeAllowed: number;
  /** v12: the faction's display name ('' before v12). */
  factionName: string;
}
export interface MissionList { missions: Mission[]; offers: MissionOffer[]; at: number }

export interface StationWare { offer: string; ware: string; name: string; side: 'sells' | 'buys'; price: number; amount: number; minAmount: number }
/** Where you're docked (null station = not docked) and what it trades with your ship. */
export interface Docked { station: string | null; name: string; owner: string; code: string; wares: StationWare[]; at: number }

export interface CargoItem { ware: string; name: string; amount: number }
export interface Hold { money?: number | null; free: number | null; capacity: number | null; cargo: CargoItem[]; inventory: CargoItem[]; at: number }

/** Whether Vantage Link can read the deck's commands (v10), and how. */
export interface CommandLink { ok: boolean; way: string; at: number }

/** v13: what the game made of a fleet order (VANTAGE|ordered|<what>|<code>|<result>). */
export type CommandVerb = 'accept' | 'buy' | 'sell' | 'track' | 'order' | 'route';
/** v15: a route plotted to a station (VANTAGE|routed|<code>|ok|<name>, or notfound; code 'none' when cleared). */
export interface RouteResult { code: string; result: string; name: string; at: number }
export interface OrderResult { what: string; code: string; result: string; at: number }
export interface CommandResult { seq: string; verb: string; result: string; at: number }

const splitSteps = (s: string | undefined) => (s ? s.split('~~').map((x) => x.trim()).filter(Boolean) : []);
/** A text the game couldn't find shows as "=ReadText1001-4000=" or "ReadText…": drop it. */
const text = (s: string | undefined) => (!s || /ReadText\d/.test(s) ? '' : s);
/** "· Sector" or "Station ·" when a part was empty: keep only the parts that are there. */
const place = (s: string | undefined) => text(s).split(' · ').map((x) => x.trim()).filter(Boolean).join(' · ');
const num = (s: string | undefined) => { const n = Number(s); return Number.isFinite(n) ? n : 0; };

/** Emits 'missions' (MissionList), 'docked' (Docked), 'hold' (Hold), 'done' (CommandResult), 'ordered' (OrderResult), 'routed' (RouteResult) and 'lua' (string[]). */
export class GameInfoBuilder extends EventEmitter {
  private missions: Mission[] = [];
  private offers: MissionOffer[] = [];
  private docked: Docked | null = null;
  private hold: Hold = { free: null, capacity: null, cargo: [], inventory: [], at: 0 };
  private money: number | null = null;

  add(l: LinkLine): void {
    const f = l.fields;
    switch (l.kind) {
      case 'mission':
        this.missions.push({ id: f[0], name: f[1], active: f[2] === '1', faction: f[3], reward: num(f[4]), rewardText: f[5] ?? '', type: f[6] ?? '',
          subtype: f[7] ?? '', difficulty: f[8] ?? '', timeLeft: num(f[9]), objective: f[10] ?? '', progress: num(f[11]), progressMax: num(f[12]), description: f[13] ?? '',
          steps: splitSteps(f[14]), step: num(f[15]), level: text(f[16]), where: place(f[17]), factionName: text(f[18]) });
        break;
      case 'offer':
        this.offers.push({ id: f[0], name: f[1], faction: f[2], reward: num(f[3]), rewardText: f[4] ?? '', type: f[5] ?? '', subtype: f[6] ?? '',
          difficulty: f[7] ?? '', duration: num(f[8]), where: place(f[9]), description: f[10] ?? '',
          steps: splitSteps(f[11]), level: text(f[12]), timeAllowed: f[13] === undefined ? -1 : num(f[13]), factionName: text(f[14]) });
        break;
      case 'missionsend':
        this.emit('missions', { missions: this.missions, offers: this.offers, at: l.at } satisfies MissionList);
        this.missions = []; this.offers = [];
        break;
      case 'docked':
        if (!f[0]) { this.docked = null; this.emit('docked', { station: null, name: '', owner: '', code: '', wares: [], at: l.at } satisfies Docked); }
        else this.docked = { station: f[0], name: f[1] ?? '', owner: f[2] ?? '', code: f[3] ?? '', wares: [], at: l.at };
        break;
      case 'ware':
        this.docked?.wares.push({ offer: f[0], ware: f[1], name: f[2], side: f[3] === 'buys' ? 'buys' : 'sells', price: num(f[4]), amount: num(f[5]), minAmount: num(f[6]) });
        break;
      case 'tradeend':
        if (this.docked) this.emit('docked', { ...this.docked, at: l.at });
        this.docked = null;
        break;
      case 'money': {
        const m = parseFloat(String(f[0] ?? '').replace(/[^0-9.\-]/g, ''));
        if (Number.isFinite(m)) this.money = Math.round(m);
        break;
      }
      case 'hold':
        this.hold.free = num(f[0]); this.hold.capacity = num(f[1]);
        break;
      case 'cargo':
        this.hold.cargo.push({ ware: f[0], name: f[1], amount: num(f[2]) });
        break;
      case 'inv':
        this.hold.inventory.push({ ware: f[0], name: f[1], amount: num(f[2]) });
        break;
      case 'cargoend':
        this.emit('hold', { ...this.hold, money: this.money, at: l.at });
        this.hold = { free: null, capacity: null, cargo: [], inventory: [], at: 0 };
        break;
      case 'done':
        this.emit('done', { seq: f[0], verb: f[1] ?? '', result: f[2] ?? '', at: l.at } satisfies CommandResult);
        break;
      case 'ordered':
        this.emit('ordered', { what: f[0] ?? '', code: f[1] ?? '', result: f[2] ?? '', at: l.at } satisfies OrderResult);
        break;
      case 'routed':
        this.emit('routed', { code: f[0] ?? '', result: f[1] ?? '', name: f[2] ?? '', at: l.at } satisfies RouteResult);
        break;
      case 'cmds':
        this.emit('cmds', { ok: f[0] === 'ok', way: f[1] ?? '', at: Date.now() } satisfies CommandLink);
        break;
      case 'lua':
      case 'luaerr':
        this.emit('lua', [l.kind, ...f]);
        break;
    }
  }
}

/**
 * The deck's commands to the game: lines "<seq>|<verb>|<a>|<b>" in extensions/vantage_link/inbox.txt, which the
 * Lua part reads every second. A command stays until the game answers or 20 s pass.
 */
export class Inbox {
  private pending: { seq: string; line: string; at: number }[] = [];
  private last = 0;
  private timer: NodeJS.Timeout | undefined;
  readonly path: string;
  constructor(path: string) { this.path = path; }

  async send(verb: CommandVerb, a: string, b = ''): Promise<string> {
    const seq = String(Math.max(Date.now(), this.last + 1));
    this.last = Number(seq);
    this.pending.push({ seq, line: [seq, verb, a, b].join('|'), at: Date.now() });
    await this.write();
    clearInterval(this.timer);
    this.timer = setInterval(() => void this.expire(), 5000);
    return seq;
  }

  async answered(seq: string): Promise<void> {
    const before = this.pending.length;
    this.pending = this.pending.filter((p) => p.seq !== seq);
    if (this.pending.length !== before) await this.write();
  }

  async clear(): Promise<void> {
    this.pending = [];
    if (!existsSync(dirname(this.path))) return; // Vantage Link isn't installed: leave the game folder alone
    await this.write();
  }

  private async expire(): Promise<void> {
    const before = this.pending.length;
    this.pending = this.pending.filter((p) => Date.now() - p.at < 20_000);
    if (this.pending.length !== before) await this.write();
    if (!this.pending.length) { clearInterval(this.timer); this.timer = undefined; }
  }

  private async write(): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const lines = this.pending.map((p) => p.line + '\n').join('');
    await writeFile(this.path, lines);
    // X4 blocks Lua's file reading, but Vantage Link can load a Lua file with require: the same lines as a Lua
    // string. The lines hold only digits, letters, ':', ' ', '-' and '|' (checked by the server), so no ]==] can appear.
    await writeFile(join(dirname(this.path), 'inbox.lua'), `return [==[\n${lines}]==]\n`);
  }
}
