/**
 * Demo: plays back a recorded Vantage Link session (demo/session.txt, the VANTAGE| lines from X4's log) at the pace it
 * was recorded, in a loop, so the deck shows live data while the game isn't running. It emits the same LinkLine
 * objects as LogTail, so everything downstream treats it exactly like the game.
 */
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import { parseLine, type LinkLine } from './logtail.ts';

/** One tick's lines (the tick line and everything up to the next), and its game time in seconds. */
interface Segment { lines: string[]; time: number }

export class DemoPlayer extends EventEmitter {
  private segments: Segment[] = [];
  private i = 0;
  private timer: NodeJS.Timeout | undefined;
  running = false;

  /** Read a recording; false if there isn't one or it has no ticks. */
  async load(file: string): Promise<boolean> {
    const text = await readFile(file, 'utf8').catch(() => '');
    this.segments = splitSegments(text);
    return this.segments.length > 1;
  }

  start(): void {
    if (this.running || !this.segments.length) return;
    this.running = true;
    this.step();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private step(): void {
    if (!this.running) return;
    const seg = this.segments[this.i];
    const now = Date.now();
    for (const l of seg.lines) {
      const parsed: LinkLine | null = parseLine(l, now);
      if (parsed) this.emit('line', parsed);
    }
    const next = (this.i + 1) % this.segments.length;
    // Wait as long as the game did between these ticks (about a second); at the end, a second before it starts again.
    const gap = next === 0 ? 1 : this.segments[next].time - seg.time;
    this.i = next;
    this.timer = setTimeout(() => this.step(), Math.round(Math.min(3, Math.max(0.2, gap)) * 1000));
  }
}

/** Group a recording's lines by tick. Lines before the first tick, blank lines and # comments are skipped. */
export function splitSegments(text: string): Segment[] {
  const out: Segment[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('VANTAGE|')) continue;
    if (line.startsWith('VANTAGE|tick|')) out.push({ lines: [line], time: Number(line.split('|')[2]) || 0 });
    else out.at(-1)?.lines.push(line);
  }
  return out;
}
