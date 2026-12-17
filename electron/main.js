// Vantage desktop app: runs the deck server inside the app and shows the deck in its own window.
//
// - Full screen, no window frame: the deck fills one screen (the one you last put it on; the main one if that's
//   unplugged). The close button in the deck's header needs two taps. The deck page remembers its own tab.
// - Updates itself from the project's GitHub Releases (electron-updater). The only thing that goes online is that
//   check: a request for the newest release. It can be turned off in Settings. Nothing about you is sent.
//   The repo is public, so updates need no token. An optional token (for posting bug reports) is pasted into
//   Settings and kept encrypted for the player's Windows account (safeStorage), never built into the app.
// - "Don't take focus from X4" (off by default): the window then can't take focus, so touching it leaves X4 in front.
//   Windows won't let you drag such a window, so Settings has a screen picker, and the tray icon can always show it,
//   move it to a screen or quit. The KEYS tab and Settings turn focus back on while open.

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, safeStorage, screen, shell, Tray } from 'electron';
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, release as osRelease } from 'node:os';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import updaterPkg from 'electron-updater';

const { autoUpdater } = updaterPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
// The deck's port: 8765, unless another program holds it (then the next free one; see startServer).
let PORT = Number(process.env.VANTAGE_PORT ?? 8765);
let DECK_URL = `http://127.0.0.1:${PORT}/`;
const PKG = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));

// One copy at a time: a second start just brings the first one forward.
if (!app.requestSingleInstanceLock()) app.quit();

// ---- settings (in the app's own data folder) -------------------------------------------------

const SETTINGS_FILE = join(app.getPath('userData'), 'vantage-settings.json');
const DEFAULTS = { autoUpdate: true, noFocus: true, mouseBack: true, onTop: true, screen: null, githubToken: null, windowed: false, windowBounds: null };
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) }; } catch { /* first run */ }
delete settings.keepGameFocus; // 0.1.0 had this on by default, which made the window impossible to drag
const saveSettings = () => { try { writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch { /* read-only disk: keep going */ } };
// Up to 0.1.14 noFocus was off by default (and saved as off), so a click on the deck took the foreground from X4,
// which in exclusive full screen then minimised. The window fills its screen now, so there's nothing to drag: turn
// it on once for everyone; the player can still turn it off in Settings.
if (!settings.focusV2) { settings.noFocus = true; settings.focusV2 = true; saveSettings(); }

// ---- log: what happened at start and what went wrong, kept on this PC (never sent) ----------------

/** Paths with the Windows user folder replaced by ~, so a log or report doesn't carry the player's username. */
const scrub = (text) => String(text).split(homedir()).join('~').split(homedir().replace(/\\/g, '/')).join('~');
const LOG_FILE = join(app.getPath('userData'), 'vantage.log');
try { if (statSync(LOG_FILE).size > 1_000_000) renameSync(LOG_FILE, join(app.getPath('userData'), 'vantage.old.log')); } catch { /* no log yet */ }
function log(...parts) {
  const text = parts.map((p) => (p instanceof Error ? p.stack ?? p.message : typeof p === 'string' ? p : JSON.stringify(p))).join(' ');
  try { mkdirSync(dirname(LOG_FILE), { recursive: true }); appendFileSync(LOG_FILE, `${new Date().toISOString()} ${scrub(text)}\n`); } catch { /* read-only disk */ }
}
process.on('uncaughtException', (e) => log('main process error:', e));
process.on('unhandledRejection', (e) => log('main process rejection:', e instanceof Error ? e : String(e)));
log(`---- Vantage ${app.getVersion()}${app.isPackaged ? '' : ' (from source)'} · Windows ${osRelease()} · graphics acceleration ${settings.noGpu ? 'off' : 'on'}`);

// Some graphics drivers leave Chromium's window black. After the graphics process crashes once, Vantage starts
// without hardware acceleration from then on (tray menu → Graphics acceleration turns it back on).
if (settings.noGpu) app.disableHardwareAcceleration();

// ---- window -----------------------------------------------------------------------------------

let win = null;
/** Focus wanted by the page (KEYS tab, Settings), on top of the noFocus setting. */
let pageWantsFocus = false;
// Only when it changes: on Windows, Electron's setFocusable() also deactivates the window, which hands the
// foreground to some other window, and X4 in full screen minimises when it loses the foreground.
let focusable = null;
function applyFocusable() {
  if (!win) return;
  // A window (not full screen) must take focus: Windows won't drag, resize or give a taskbar button to one that can't.
  const want = settings.windowed || !settings.noFocus || pageWantsFocus;
  if (want === focusable) return;
  const wasFocusable = focusable;
  focusable = want;
  win.setFocusable(want);
  // Done typing (KEYS tab, Settings): give the game back its keyboard and mouse.
  if (!want && wasFocusable) void focusGame();
}
function focusGame() {
  return fetch(`${DECK_URL}api/focus-game`, { method: 'POST', headers: { 'content-type': 'application/json', origin: DECK_URL.slice(0, -1) }, body: '{}' }).catch(() => null);
}

/** The screen Vantage goes on: the one it was last put on, if it's plugged in; otherwise the main one. */
function targetDisplay() {
  return screen.getAllDisplays().find((d) => d.id === settings.screen) ?? screen.getPrimaryDisplay();
}

/** The screens, for the picker: which one Vantage is on, and which is the main one. */
function displays() {
  const here = targetDisplay().id;
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays()
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
    .map((d, i) => ({ id: d.id, n: i + 1, width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor), primary: d.id === primary, current: d.id === here }));
}

/** Full screen: fill the whole of Vantage's screen (taskbar included, like a full-screen game). In a window: keep
 * its place and size, but bring it back onto a screen if it's off every one (a screen unplugged). */
function fill() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  if (!settings.windowed) win.setBounds(targetDisplay().bounds);
  else if (!onAScreen(win.getBounds())) win.setBounds(windowBounds());
  applyOnTop();
}

/** True if a good part of these bounds (a title bar's worth) is on some screen. */
function onAScreen(b) {
  return screen.getAllDisplays().some(({ workArea: a }) => Math.min(b.x + b.width, a.x + a.width) - Math.max(b.x, a.x) >= 120 && Math.min(b.y + 40, a.y + a.height) - Math.max(b.y, a.y) >= 30);
}

/** Where the window goes in window mode: where it was left, or the deck's own 1920×720 shape in the middle of its screen. */
function windowBounds() {
  const saved = settings.windowBounds;
  if (saved && onAScreen(saved)) return saved;
  const a = targetDisplay().workArea;
  const width = Math.min(1920, a.width), height = Math.min(Math.max(720, Math.round(width * 0.375)), a.height);
  return { x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + (a.height - height) / 2), width, height };
}

/** Stay above Windows' taskbar (and other windows) on the deck's screen, so it keeps the whole screen while X4 has focus. */
function applyOnTop() {
  if (win) win.setAlwaysOnTop(Boolean(settings.onTop), 'screen-saver');
}
// Windows' taskbar is topmost too, and comes back over the deck when the foreground moves to X4 on another screen.
// Every 2 s, put the deck back on top of it (no activation, so X4 keeps the foreground).
setInterval(() => {
  if (!win || !settings.onTop || !win.isVisible() || win.isMinimized()) return;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
}, 2000);

/** Put Vantage on another screen, filling it, and remember that screen. */
function moveToDisplay(id) {
  if (!screen.getAllDisplays().some((d) => d.id === id)) return;
  settings.screen = id;
  // In a window: the same size, in the middle of that screen.
  if (settings.windowed && win) {
    const a = targetDisplay().workArea, b = win.getNormalBounds();
    const width = Math.min(b.width, a.width), height = Math.min(b.height, a.height);
    settings.windowBounds = { x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + (a.height - height) / 2), width, height };
    win.setBounds(settings.windowBounds);
  }
  saveSettings();
  fill();
  bringBack();
  buildTray();
}

/**
 * Minimise, Vantage's way. A window that can't take focus (so touching it leaves X4 in front) has no taskbar
 * button, so Windows minimises it to a small grey bar in the bottom-left corner that can't be clicked back. Hide it
 * instead: the tray icon by the clock, or starting Vantage again, brings it back.
 */
let toldAboutTray = false;
function hideToTray() {
  if (!win) return;
  if (win.isMinimized()) win.restore(); // so it comes back filling its screen, not as the stub
  win.hide();
  log('hidden to the tray');
  if (!toldAboutTray && tray) {
    toldAboutTray = true;
    try { tray.displayBalloon({ title: 'Vantage is still running', content: 'Click the Vantage icon by the clock to bring it back.', noSound: true }); } catch { /* not on this Windows */ }
  }
}

/** Show the window wherever it went: restore it onto its screen and bring it to the front. */
function bringBack() {
  if (!win) return createWindow();
  win.setFocusable(true); // a window that can't take focus can't be brought forward either
  fill();
  win.show();
  win.moveTop();
  win.focus();
  focusable = true;
  setTimeout(applyFocusable, 300);
}

// ---- tray icon: always there, so the window can't get lost -------------------------------------

/** A 32x32 tray icon drawn here (teal ring on dark), so the app ships no image files for it. */
function trayIcon() {
  const W = 32, rows = [];
  for (let y = 0; y < W; y++) {
    const row = [0];
    for (let x = 0; x < W; x++) {
      const dx = x - 15.5, dy = y - 15.5, r = Math.hypot(dx, dy);
      const vee = y > 8 && y < 24 && Math.abs(Math.abs(dx) - (24 - y) * 0.42) < 1.6;
      const c = r > 15.5 ? [0, 0, 0, 0] : r > 12.5 || vee ? [61, 219, 195, 255] : [11, 15, 20, 255];
      row.push(...c);
    }
    rows.push(Buffer.from(row));
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(t)); return Buffer.concat([len, t, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(W, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
  return nativeImage.createFromBuffer(png);
}

let tray = null;
function buildTray() {
  if (!tray) {
    tray = new Tray(trayIcon());
    tray.setToolTip('Vantage');
    tray.on('click', bringBack);
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show Vantage', click: bringBack },
    { label: 'Move to screen', submenu: displays().map((d) => ({ label: `Screen ${d.n} · ${d.width}×${d.height}${d.primary ? ' · main' : ''}`, type: 'radio', checked: d.current, click: () => moveToDisplay(d.id) })) },
    { type: 'separator' },
    // A black window on some graphics drivers: turning acceleration off (Vantage restarts) usually fixes it.
    { label: 'Graphics acceleration', type: 'checkbox', checked: !settings.noGpu, click: () => { settings.noGpu = !settings.noGpu; saveSettings(); log(`graphics acceleration turned ${settings.noGpu ? 'off' : 'on'} from the tray`); app.relaunch(); app.exit(0); } },
    { label: 'Open log folder', click: () => shell.showItemInFolder(LOG_FILE) },
    { type: 'separator' },
    { label: 'Quit Vantage', click: () => app.quit() }
  ]));
}

function createWindow() {
  const windowed = Boolean(settings.windowed);
  win = new BrowserWindow({
    // Full screen (the default): no frame, filling one screen. Window: Windows' own frame, so it can be dragged,
    // resized, maximised and found on the taskbar.
    ...(windowed ? windowBounds() : targetDisplay().bounds),
    frame: windowed,
    resizable: windowed,
    maximizable: windowed,
    minWidth: windowed ? 800 : undefined,
    minHeight: windowed ? 400 : undefined,
    fullscreenable: false,
    backgroundColor: '#000000',
    title: 'Vantage',
    show: false,
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true }
  });
  const w = win;
  if (windowed) w.removeMenu();
  focusable = null;
  applyFocusable();
  w.once('ready-to-show', () => { fill(); w.show(); });
  w.on('closed', () => { if (win === w) { win = null; focusable = null; } });
  // Full screen: Windows minimising it some other way (Win+D, Win+M) would leave the same grey stub: hide it
  // instead. A window has a taskbar button, so it minimises normally.
  w.on('minimize', () => { if (!settings.windowed) hideToTray(); });
  // Remember where the window was left (its normal size, not maximised).
  let saveTimer = null;
  const keepBounds = () => {
    if (!settings.windowed) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { if (win === w && !w.isMinimized()) { settings.windowBounds = w.getNormalBounds(); saveSettings(); } }, 600);
  };
  w.on('move', keepBounds);
  w.on('resize', keepBounds);
  watchPage(win);
  if (problem) showProblem(problem.what, problem.detail);
  else void win.loadURL(DECK_URL).catch(() => { /* reported through did-fail-load */ });

  // Links to the web (help pages, the release page) open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(DECK_URL)) e.preventDefault(); });
}

// ---- never a silent black window: log what the page does, and say what went wrong ---------------

/** Set when the deck can't be shown; the window then shows electron/problem.html instead. */
let problem = null;
let pageErrors = 0;
/** When the page's process went away lately (see watchPage). */
let crashes = [];
let lastUrl = '';
/** The page process's memory a moment ago, for the log when it goes away. */
let pageMemory = 'unknown';
setInterval(() => {
  try {
    const pid = win?.webContents.getOSProcessId();
    const m = app.getAppMetrics().find((p) => p.pid === pid);
    if (m) pageMemory = `${Math.round(m.memory.workingSetSize / 1024)} MB`;
  } catch { /* window going */ }
}, 2000);

/** Once a run: whether the game and profile were found, and where Vantage looked for profiles when one wasn't. */
let loggedGame = false;
async function logGame() {
  try {
    const st = await (await fetch(`${DECK_URL}api/status`, { signal: AbortSignal.timeout(5000) })).json();
    log(`game folder ${st.gameDir ? 'found' : 'not found'} · profile ${st.profileDir ? 'found' : 'not found'} · save ${st.save ?? 'none'} · live ${st.live} · link ${st.link ?? '?'} · game log ${st.log ?? '?'}`);
    if (st.profileDir) return;
    const g = await (await fetch(`${DECK_URL}api/game`, { signal: AbortSignal.timeout(15000) })).json();
    log(`looked for profiles in: ${(g.docs ?? []).map(scrub).join(' | ')} · found ${g.profiles?.length ?? 0}: ${(g.profiles ?? []).map((p) => `${p.saves} saves`).join(', ') || 'none'}`);
  } catch (e) { log('could not ask the deck about the game:', String(e?.message ?? e)); }
}

function showProblem(what, detail = '') {
  problem = { what, detail: scrub(String(detail)).slice(0, 600) };
  log('showing the problem page:', what, problem.detail);
  if (!win) return;
  void win.loadFile(join(HERE, 'problem.html'), { query: { what, detail: problem.detail, log: scrub(LOG_FILE), gpu: settings.noGpu ? 'off' : 'on' } }).catch(() => null);
  // The window may never have painted (that's how it went black): show it now.
  fill();
  win.show();
}

function watchPage(w) {
  const wc = w.webContents;
  const onDeck = () => wc.getURL().startsWith(DECK_URL);
  let loaded = false;
  // A deck that never finishes loading (server stuck) gets the problem page after 30 s rather than a black screen.
  const slow = setTimeout(() => { if (!loaded && !problem && win === w) showProblem('slow', `No answer from the deck at ${DECK_URL} after 30 s.`); }, 30_000);
  wc.on('did-finish-load', () => {
    if (!onDeck()) return;
    loaded = true;
    clearTimeout(slow);
    log('deck page loaded');
    // Graphics status (known only once something has been drawn), for black-window reports.
    try { const g = app.getGPUFeatureStatus(); log(`graphics: compositing ${g.gpu_compositing}, 2D canvas ${g['2d_canvas']}, WebGL ${g.webgl}`); } catch { /* older Electron */ }
    if (!loggedGame) { loggedGame = true; void logGame(); }
  });
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* aborted by a newer load */) return;
    log('page failed to load:', url, desc, code);
    if (String(url).startsWith(DECK_URL)) { clearTimeout(slow); showProblem('load', `${desc} (${code}) loading ${url}`); }
  });
  // The page's process went away (crashed, killed, or even a "clean" exit, which a player saw on every start):
  // the window is black until something loads. Reload it; three times within two minutes shows the problem page.
  wc.on('render-process-gone', (_e, d) => {
    log('page process gone:', d.reason, `exit ${d.exitCode}`, `· page memory before: ${pageMemory}`, `· was showing ${scrub(lastUrl)}`);
    if (win !== w || problem) return;
    crashes = crashes.filter((t) => Date.now() - t < 120_000).concat(Date.now());
    if (crashes.length >= 3) showProblem('crash', `The deck page stopped ${crashes.length} times in two minutes (last: ${d.reason}, exit ${d.exitCode}).`);
    else setTimeout(() => { if (win === w && !problem) { log('reloading the deck page'); void wc.loadURL(DECK_URL).catch(() => null); } }, 500);
  });
  wc.on('did-start-navigation', (d) => { if (d?.isMainFrame !== false && d?.url) { lastUrl = d.url; if (!String(d.url).startsWith(DECK_URL)) log('page navigating to', scrub(d.url)); } });
  wc.on('destroyed', () => log('page closed'));
  wc.on('unresponsive', () => log('page not responding'));
  wc.on('responsive', () => log('page responding again'));
  // The page's own errors go to the log too (at most 200 a run, so a repeating one can't fill the disk).
  wc.on('console-message', (e) => {
    if (e.level === 'error' && pageErrors++ < 200) log('page error:', e.message, `(${e.sourceId}:${e.lineNumber})`);
  });
}

// The deck server shares this thread: if reading a big save holds it for seconds, the window can't repaint.
// Log any stall over 2 s, so a "black window" report shows whether that's what happened.
let tickAt = Date.now();
setInterval(() => {
  const late = Date.now() - tickAt - 1000;
  if (late > 2000) log(`app was busy for ${(late / 1000).toFixed(1)} s`);
  tickAt = Date.now();
}, 1000);

// The graphics process crashed while starting: the usual cause of a black Chromium window. Start again without
// acceleration. (Later crashes, after sleep for instance, Chromium recovers from by itself.)
const STARTED = Date.now();
app.on('child-process-gone', (_e, d) => {
  log('child process gone:', d.type, d.reason, `exit ${d.exitCode}`);
  if (d.type === 'GPU' && d.reason !== 'clean-exit' && !settings.noGpu && Date.now() - STARTED < 120_000) {
    settings.noGpu = true;
    saveSettings();
    log('graphics process crashed: restarting without graphics acceleration');
    app.relaunch();
    app.exit(0);
  }
});

/** Is the program answering on this port a Vantage deck? */
async function isDeck(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(2500) });
    const j = await r.json();
    return Boolean(j) && typeof j === 'object' && 'live' in j;
  } catch { return false; }
}

/** Start the deck server on 8765, or use the deck already there; if another program holds 8765, use the next free port. */
async function startServer() {
  const { startDeckServer } = await import('../src/server/server.ts');
  for (let port = PORT; port < PORT + 20; port++) {
    process.env.VANTAGE_PORT = String(port);
    try {
      await startDeckServer(port);
      log(`deck server started on port ${port}`);
      return port;
    } catch (e) {
      if (e?.code !== 'EADDRINUSE') throw e;
      // Port taken: most likely a deck started with "npm run deck" (or Vantage itself); show that one.
      if (await isDeck(port)) { log(`port ${port} already has a Vantage deck: using it`); return port; }
      log(`port ${port} is taken by another program: trying ${port + 1}`);
    }
  }
  throw new Error(`No free port between ${PORT} and ${PORT + 19}.`);
}

ipcMain.handle('vantage:problem', (_e, action) => {
  if (action === 'log') shell.showItemInFolder(LOG_FILE);
  else if (action === 'retry') { app.relaunch(); app.exit(0); }
  else if (action === 'nogpu') { settings.noGpu = true; saveSettings(); app.relaunch(); app.exit(0); }
  else if (action === 'quit') app.quit();
});

// ---- updates ----------------------------------------------------------------------------------

let update = { state: 'idle' };
function setUpdate(u) {
  update = u;
  win?.webContents.send('vantage:update', update);
}

autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
autoUpdater.on('checking-for-update', () => setUpdate({ state: 'checking' }));
autoUpdater.on('update-not-available', () => setUpdate({ state: 'none', checkedAt: Date.now() }));
autoUpdater.on('update-available', (i) => setUpdate({ state: 'downloading', version: i.version, percent: 0 }));
autoUpdater.on('download-progress', (p) => setUpdate({ ...update, state: 'downloading', percent: Math.round(p.percent) }));
autoUpdater.on('update-downloaded', (i) => setUpdate({ state: 'ready', version: i.version }));
autoUpdater.on('error', (e) => setUpdate({ state: 'error', message: String(e?.message ?? e).split('\n')[0].slice(0, 200) }));

/** The private-repo token, decrypted, or ''. */
function githubToken() {
  try { return settings.githubToken ? safeStorage.decryptString(Buffer.from(settings.githubToken, 'base64')) : ''; } catch { return ''; }
}

function releaseRepo() {
  try {
    const yml = readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8');
    const get = (k) => new RegExp(`^${k}:\\s*['"]?([^'"\\r\\n]+)`, 'm').exec(yml)?.[1].trim();
    if (get('owner') && get('repo')) return { owner: get('owner'), repo: get('repo') };
  } catch { /* not installed, or an older build */ }
  return [].concat(PKG.build?.publish ?? [])[0];
}

function checkForUpdates() {
  if (!app.isPackaged) { setUpdate({ state: 'dev' }); return; }
  // Where releases live. electron-builder drops "build" from the packaged package.json, so an installed app reads
  // resources/app-update.yml, which the installer ships; package.json is the fallback. With a token,
  // electron-updater reads the private repository's releases through GitHub's API.
  const pub = releaseRepo();
  if (!pub?.owner || pub.owner === 'SET-ME') { setUpdate({ state: 'error', message: 'No release repository set in this build.' }); return; }
  const token = githubToken();
  autoUpdater.setFeedURL({ provider: 'github', owner: pub.owner, repo: pub.repo, private: Boolean(token), ...(token ? { token } : {}) });
  autoUpdater.checkForUpdates().catch(() => { /* reported through 'error' */ });
}

// ---- page bridge ------------------------------------------------------------------------------

const pageSettings = () => ({ autoUpdate: settings.autoUpdate, noFocus: settings.noFocus, mouseBack: settings.mouseBack, onTop: settings.onTop, windowed: Boolean(settings.windowed), hasToken: Boolean(settings.githubToken) });
ipcMain.handle('vantage:info', () => ({ version: app.getVersion(), packaged: app.isPackaged, settings: pageSettings(), update }));
// The token goes one way only: the page can set or clear it, never read it back.
ipcMain.handle('vantage:setToken', (_e, token) => {
  const t = String(token ?? '').trim();
  if (!t) settings.githubToken = null;
  else if (/^[A-Za-z0-9_]{20,255}$/.test(t) && safeStorage.isEncryptionAvailable()) settings.githubToken = safeStorage.encryptString(t).toString('base64');
  else return { ok: false, settings: pageSettings() };
  saveSettings();
  return { ok: true, settings: pageSettings() };
});
ipcMain.handle('vantage:set', (_e, key, value) => {
  if (key === 'windowed' && Boolean(value) !== Boolean(settings.windowed)) {
    settings.windowed = Boolean(value);
    saveSettings();
    log(`switched to ${settings.windowed ? 'a window' : 'full screen'}`);
    // The frame can't change on an open window: open a new one (the page comes back on the same tab).
    setTimeout(recreateWindow, 150);
    return pageSettings();
  }
  if (key === 'autoUpdate' || key === 'noFocus' || key === 'mouseBack' || key === 'onTop') {
    settings[key] = Boolean(value);
    saveSettings();
    applyFocusable();
    applyOnTop();
  }
  return pageSettings();
});
ipcMain.handle('vantage:displays', () => displays());
// Windows' own folder picker, for Settings → Game when Vantage can't find X4 or the profile.
ipcMain.handle('vantage:pickFolder', async (_e, title, start) => {
  const r = await dialog.showOpenDialog(win, { title: String(title ?? 'Choose a folder'), defaultPath: start ? String(start) : undefined, properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0] ?? null;
});
// ---- bug reports: only sent when the player presses SEND -------------------------------------------

const repo = () => [].concat(PKG.build?.publish ?? [])[0] ?? {};
/** The report as it will be sent: the player's words plus the app's own details. Shown to them before sending. */
async function reportText(what, steps) {
  let status = {};
  try { status = await (await fetch(`${DECK_URL}api/status`)).json(); } catch { /* deck server down: say so */ }
  const details = [
    `Vantage ${app.getVersion()}${app.isPackaged ? '' : ' (from source)'}`,
    `Windows ${osRelease()}`,
    `Game folder: ${status.gameDir ? 'found' : 'not found'} · profile: ${status.profileDir ? 'found' : 'not found'}`,
    `Save: ${status.save ?? 'unknown'}${status.saveError ? ` (${status.saveError})` : ''} · live link: ${status.live ?? 'unknown'}`,
    `Settings: no-focus ${settings.noFocus ? 'on' : 'off'}, mouse back ${settings.mouseBack ? 'on' : 'off'}, screen ${displays().find((d) => d.current)?.n ?? '?'} of ${screen.getAllDisplays().length}`
  ];
  return scrub(`## What went wrong\n\n${what.trim()}\n\n## How to make it happen\n\n${steps.trim() || '(not given)'}\n\n## Vantage details\n\n${details.map((d) => `- ${d}`).join('\n')}\n`);
}

ipcMain.handle('vantage:reportPreview', (_e, what, steps) => reportText(String(what ?? ''), String(steps ?? '')));

/** Post the report as a GitHub issue with the saved token. 'notoken' / 'denied' mean: offer the browser instead. */
ipcMain.handle('vantage:reportSend', async (_e, title, what, steps) => {
  const token = githubToken();
  if (!token) return { result: 'notoken' };
  const { owner, repo: name } = repo();
  try {
    const r = await fetch(`https://api.github.com/repos/${owner}/${name}/issues`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'Vantage' },
      body: JSON.stringify({ title: `[Bug] ${String(title).trim().slice(0, 120)}`, body: await reportText(String(what ?? ''), String(steps ?? '')) })
    });
    if (r.status === 201) { const j = await r.json(); return { result: 'ok', number: j.number, url: j.html_url }; }
    return { result: r.status === 401 || r.status === 403 || r.status === 404 ? 'denied' : 'error', status: r.status };
  } catch { return { result: 'offline' }; }
});

/** Open GitHub's "new issue" page with the report filled in; the player submits it in their browser. */
ipcMain.handle('vantage:reportBrowser', async (_e, title, what, steps) => {
  const { owner, repo: name } = repo();
  const body = (await reportText(String(what ?? ''), String(steps ?? ''))).slice(0, 6000);
  await shell.openExternal(`https://github.com/${owner}/${name}/issues/new?title=${encodeURIComponent(`[Bug] ${String(title).trim().slice(0, 120)}`)}&body=${encodeURIComponent(body)}`);
  return { result: 'ok' };
});

/** Keep the report as a file on this PC and show it in Explorer. */
ipcMain.handle('vantage:reportSave', async (_e, title, what, steps) => {
  const dir = join(app.getPath('documents'), 'Vantage bug reports');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)} ${String(title).replace(/[^\w -]+/g, '').trim().slice(0, 60) || 'report'}.md`);
  writeFileSync(file, `# ${String(title).trim()}\n\n${await reportText(String(what ?? ''), String(steps ?? ''))}`);
  shell.showItemInFolder(file);
  return { result: 'ok', file: scrub(file) };
});

ipcMain.handle('vantage:quit', () => { setImmediate(() => app.quit()); });
// The deck's minimise button tucks it away by the clock (see hideToTray).
ipcMain.handle('vantage:minimize', () => (settings.windowed ? win?.minimize() : hideToTray()));
// Settings → Look and layout → size: zoom the whole page, so the maps and touch areas scale with it.
ipcMain.handle('vantage:zoom', (_e, factor) => {
  const f = Number(factor);
  if (win && Number.isFinite(f) && f >= 0.5 && f <= 2) win.webContents.setZoomFactor(f);
});
ipcMain.handle('vantage:moveTo', (_e, id) => { moveToDisplay(Number(id)); return displays(); });
ipcMain.handle('vantage:check', () => { checkForUpdates(); return update; });
// Install now: close, run the installer quietly, and start again (the window and tab come back as they were).
ipcMain.handle('vantage:install', () => { if (update.state === 'ready') setImmediate(() => autoUpdater.quitAndInstall(true, true)); });
// The page wants the keyboard (KEYS tab, Settings, capturing a new key). Focusing the window isn't enough after
// its focusability changed: the page itself must get focus too, or key presses go nowhere.
ipcMain.on('vantage:wantFocus', (_e, want) => {
  pageWantsFocus = Boolean(want);
  applyFocusable();
  if (want && win) { win.show(); win.focus(); win.webContents.focus(); }
});

// ---- start ------------------------------------------------------------------------------------

// Starting Vantage again (Start menu, installer) brings the running one back, onto a screen and in front.
app.on('second-instance', bringBack);

app.whenReady().then(async () => {
  const shown = screen.getAllDisplays().map((d) => `${d.size.width}x${d.size.height}@${d.scaleFactor}`).join(', ');
  log(`screens: ${shown} · Vantage on ${targetDisplay().size.width}x${targetDisplay().size.height} · settings: no-focus ${settings.noFocus}, on top ${settings.onTop}`);
  try {
    PORT = await startServer();
    DECK_URL = `http://127.0.0.1:${PORT}/`;
  } catch (e) {
    log('deck server failed:', e);
    problem = { what: 'server', detail: scrub(String(e?.message ?? e)).slice(0, 600) };
  }
  createWindow();
  buildTray();
  screen.on('display-added', buildTray);
  screen.on('display-removed', () => { buildTray(); fill(); });
  screen.on('display-metrics-changed', () => fill());
  if (settings.autoUpdate) setTimeout(checkForUpdates, 5000);
});

/** Swap the window for a new one (full screen ⇄ window). */
let recreating = false;
function recreateWindow() {
  const old = win;
  recreating = true;
  win = null;
  focusable = null;
  createWindow();
  old?.destroy();
  setTimeout(() => { recreating = false; }, 1000);
}

app.on('window-all-closed', () => { if (!recreating) app.quit(); });
