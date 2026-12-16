// Follows X4's log file as the game writes it and picks out Vantage Link's lines.
//
// The game writes the log when started with the launch option "-logfile debuglog.txt";
// the file lands in the profile folder (Documents\Egosoft\X4\<id>\debuglog.txt) and is
// replaced each time the game starts. Vantage Link's lines contain "VANTAGE|kind|field|…";
// whatever the game puts in front of that (time stamps, script names) is ignored.

import { EventEmitter } from 'node:events';
import { open, stat } from 'node:fs/promises';

export interface LinkLine {
  kind: string;
  fields: string[];
  /** When Vantage read it. */
  at: number;
}

export interface TailOptions {
  /** How often to check the file, in ms. Default 250. */
  pollMs?: number;
  /** Start from the end of the file (true, default) or read what is already there. */
  fromEnd?: boolean;
}

/** Split one log line into a LinkLine, or null if it isn't one of ours. */
export function parseLine(line: string, at = Date.now()): LinkLine | null {
  const i = line.indexOf('VANTAGE|');
  if (i < 0) return null;
  const parts = line.slice(i + 8).replace(/[\r\n]+$/, '').split('|');
  const kind = parts.shift();
  return kind ? { kind, fields: parts, at } : null;
}

/** X4's own line when the player loads a game: "Loading saved game 'save_003', first pass". */
export const LOADING = /Loading saved game '([^']+)'/;

/** The last save the game loaded, from the whole log so far (null if none). */
export function lastLoadedSave(text: string): string | null {
  let name: string | null = null;
  for (const m of text.matchAll(new RegExp(LOADING.source, 'g'))) name = m[1];
  return name;
}

/**
 * Emits 'line' (LinkLine) for each Vantage line, 'loading' (save name) when the game loads a save, 'reset' when the file is replaced
 * (the game restarted), 'note' (string) for other log lines that mention Vantage, such as
 * script errors, and 'missing' while there is no log file.
 */
export class LogTail extends EventEmitter {
  private pos = 0;
  private partial = '';
  private timer: NodeJS.Timeout | undefined;
  private busy = false;
  private started = false;
  readonly path: string;
  private opts: Required<TailOptions>;

  constructor(path: string, opts: TailOptions = {}) {
    super();
    this.path = path;
    this.opts = { pollMs: opts.pollMs ?? 250, fromEnd: opts.fromEnd ?? true };
  }

  start(): this {
    this.timer = setInterval(() => void this.poll(), this.opts.pollMs);
    void this.poll();
    return this;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Read whatever is new. Exposed for tests. */
  async poll(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      let size: number;
      try {
        size = (await stat(this.path)).size;
      } catch {
        this.emit('missing');
        this.pos = 0;
        return;
      }
      if (!this.started) {
        this.started = true;
        if (this.opts.fromEnd) { this.pos = size; return; }
      }
      if (size < this.pos) {
        // Smaller than before: the game started again and wrote a new log.
        this.pos = 0;
        this.partial = '';
        this.emit('reset');
      }
      if (size === this.pos) return;
      const fh = await open(this.path, 'r');
      try {
        const buf = Buffer.alloc(size - this.pos);
        const { bytesRead } = await fh.read(buf, 0, buf.length, this.pos);
        this.pos += bytesRead;
        const text = this.partial + buf.subarray(0, bytesRead).toString('utf8');
        const lines = text.split('\n');
        this.partial = lines.pop() ?? '';
        const now = Date.now();
        for (const l of lines) {
          const parsed = parseLine(l, now);
          const load = parsed ? null : LOADING.exec(l);
          if (parsed) this.emit('line', parsed);
          else if (load) this.emit('loading', load[1]);
          else if (/vantage/i.test(l)) this.emit('note', l.replace(/[\r\n]+$/, '')); // e.g. script errors that name us
        }
      } finally {
        await fh.close();
      }
    } finally {
      this.busy = false;
    }
  }
}
