// Presses keys in X4 for the deck's touch buttons (Windows only).
//
// A small PowerShell helper stays running and calls Windows' SendInput with scan codes, which games read like a
// real keyboard. Keys go to whichever window has focus, so before each press the helper brings X4 to the front
// (touching the deck on another screen gives the deck focus). Nothing is sent anywhere but this PC's keyboard input.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { CTRL_SCAN, SHIFT_SCAN, type KeyChord } from './keys.ts';

const HELPER = String.raw`
$src = @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
public static class VantageKeys {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk; public ushort scan; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct INPUT { [FieldOffset(0)] public uint type; [FieldOffset(8)] public MOUSEINPUT mi; [FieldOffset(8)] public KEYBDINPUT ki; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, IntPtr pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int l; public int t; public int r; public int b; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int x; public int y; }
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);

  // Mouse back on the game: X4 back in front (restored if full screen minimised it), and if the pointer is outside
  // X4's window (e.g. on the deck's screen), put it in the middle of X4's window.
  public static string Home() {
    IntPtr h = GameWindow();
    if (h == IntPtr.Zero) return "nogame";
    Focus();
    RECT r; POINT p;
    if (!GetWindowRect(h, out r) || !GetCursorPos(out p)) return "error rect";
    if (p.x >= r.l && p.x < r.r && p.y >= r.t && p.y < r.b) return "ok";
    SetCursorPos((r.l + r.r) / 2, (r.t + r.b) / 2);
    return "ok";
  }

  public static string Key(ushort scan, bool ext, bool up) {
    var i = new INPUT[1];
    i[0].type = 1;
    i[0].ki.scan = scan;
    i[0].ki.flags = 0x0008u | (ext ? 0x0001u : 0u) | (up ? 0x0002u : 0u);
    uint n = SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
    return n == 1 ? "ok" : "error sendinput " + Marshal.GetLastWin32Error();
  }

  static IntPtr GameWindow() {
    foreach (var p in Process.GetProcessesByName("X4")) if (p.MainWindowHandle != IntPtr.Zero) return p.MainWindowHandle;
    return IntPtr.Zero;
  }

  public static string Focus() {
    IntPtr h = GameWindow();
    if (h == IntPtr.Zero) return "nogame";
    IntPtr fg = GetForegroundWindow();
    if (fg == h) return "ok";
    if (IsIconic(h)) ShowWindow(h, 9);
    uint me = GetCurrentThreadId();
    uint other = GetWindowThreadProcessId(fg, IntPtr.Zero);
    bool attached = other != 0 && other != me && AttachThreadInput(me, other, true);
    BringWindowToTop(h);
    SetForegroundWindow(h);
    if (attached) AttachThreadInput(me, other, false);
    return GetForegroundWindow() == h ? "focused" : "nofocus";
  }
}
"@
Add-Type -TypeDefinition $src
[Console]::Out.WriteLine("ready")
# Keys still down when the deck goes away are let go, so none stays stuck.
$held = @{}
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $p = $line.Split(' ')
  try {
    switch ($p[0]) {
      'focus' { $r = [VantageKeys]::Focus() }
      'home'  { $r = [VantageKeys]::Home() }
      'down'  { $r = [VantageKeys]::Key([uint16]$p[1], $p[2] -eq '1', $false); $held[$p[1] + ' ' + $p[2]] = $true }
      'up'    { $r = [VantageKeys]::Key([uint16]$p[1], $p[2] -eq '1', $true); $held.Remove($p[1] + ' ' + $p[2]) }
      default { $r = 'error unknown' }
    }
  } catch { $r = 'error ' + $_.Exception.Message }
  [Console]::Out.WriteLine($r)
}
foreach ($k in @($held.Keys)) { $q = $k.Split(' '); [void][VantageKeys]::Key([uint16]$q[0], $q[1] -eq '1', $true) }
`;

export type PressResult = 'ok' | 'nogame' | 'nofocus' | 'unsupported' | `error ${string}`;

export class KeyPresser {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private waiting: Array<(line: string) => void> = [];
  private ready: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  /** Keys held down by a touch, released automatically if the touch's "up" never comes. */
  private held = new Map<string, { chord: KeyChord; timer: NodeJS.Timeout }>();

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      // The script is ours (above), written fresh to the temp folder each start.
      const script = join(tmpdir(), 'vantage-keys.ps1');
      writeFileSync(script, HELPER.replace(/\r?\n/g, '\r\n'), 'utf8');
      const proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], { windowsHide: true });
      this.proc = proc;
      const lines = createInterface({ input: proc.stdout });
      let started = false;
      lines.on('line', (line) => {
        if (!started) { if (line.trim() === 'ready') { started = true; resolve(); } return; }
        this.waiting.shift()?.(line.trim());
      });
      proc.on('error', (e) => { this.reset(); reject(e); });
      proc.on('exit', () => { const w = this.waiting; this.reset(); for (const f of w) f('error helper stopped'); if (!started) reject(new Error('key helper did not start')); });
    });
    return this.ready;
  }

  private reset(): void {
    this.proc = null;
    this.ready = null;
    this.waiting = [];
  }

  private async send(cmd: string): Promise<string> {
    await this.start();
    return new Promise((resolve) => {
      this.waiting.push(resolve);
      this.proc!.stdin.write(cmd + '\r\n');
    });
  }

  /** Runs one press at a time, in order. */
  private serial<T>(f: () => Promise<T>): Promise<T> {
    const next = this.queue.then(f, f);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async focus(): Promise<PressResult> {
    const r = await this.send('focus');
    if (r === 'focused') await sleep(60); // let X4 take the focus before the key arrives
    return r === 'ok' || r === 'focused' ? 'ok' : (r as PressResult);
  }

  private async keys(chord: KeyChord, up: boolean): Promise<PressResult> {
    const seq: Array<[number, boolean]> = [];
    if (chord.ctrl) seq.push([CTRL_SCAN, false]);
    if (chord.shift) seq.push([SHIFT_SCAN, false]);
    seq.push([chord.key.scan, chord.key.ext]);
    if (up) seq.reverse();
    for (const [scan, ext] of seq) {
      const r = await this.send(`${up ? 'up' : 'down'} ${scan} ${ext ? 1 : 0}`);
      if (r !== 'ok') return r as PressResult;
      await sleep(15);
    }
    return 'ok';
  }

  /** A quick press: modifiers down, key down, a short hold, then all up. */
  tap(chord: KeyChord): Promise<PressResult> {
    if (process.platform !== 'win32') return Promise.resolve('unsupported');
    return this.serial(async () => {
      const f = await this.focus();
      if (f !== 'ok') return f;
      const d = await this.keys(chord, false);
      await sleep(70);
      const u = await this.keys(chord, true);
      return d !== 'ok' ? d : u;
    });
  }

  /** Hold a key (boost, fire) until release(id) or 8 s, whichever comes first. */
  hold(id: string, chord: KeyChord): Promise<PressResult> {
    if (process.platform !== 'win32') return Promise.resolve('unsupported');
    return this.serial(async () => {
      if (this.held.has(id)) return 'ok';
      const f = await this.focus();
      if (f !== 'ok') return f;
      const r = await this.keys(chord, false);
      const timer = setTimeout(() => void this.release(id), 8000);
      this.held.set(id, { chord, timer });
      return r;
    });
  }

  release(id: string): Promise<PressResult> {
    return this.serial(async () => {
      const h = this.held.get(id);
      if (!h) return 'ok';
      clearTimeout(h.timer);
      this.held.delete(id);
      return this.keys(h.chord, true);
    });
  }

  /** Bring X4 to the front (e.g. after typing in the deck's KEYS tab). */
  focusGame(): Promise<PressResult> {
    if (process.platform !== 'win32') return Promise.resolve('unsupported');
    return this.serial(() => this.focus());
  }

  /** Put the mouse pointer back over X4's window if it's elsewhere (on the deck's screen). */
  mouseHome(): Promise<PressResult> {
    if (process.platform !== 'win32') return Promise.resolve('unsupported');
    return this.serial(async () => (await this.send('home')) as PressResult);
  }

  async stop(): Promise<void> {
    for (const id of [...this.held.keys()]) await this.release(id);
    this.proc?.kill();
    this.reset();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
