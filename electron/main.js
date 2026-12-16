// Vantage desktop app: runs the deck server inside the app and shows the deck in its own window.
//
// - Reopens where you left it: the window's place and size are kept in the app's data folder, and the deck page
//   remembers its own tab.
// - Updates itself from the project's GitHub Releases (electron-updater). The only thing that goes online is that
//   check: a request for the newest release. It can be turned off in Settings. Nothing about you is sent.
//   While the repo is private, GitHub needs a read-only token to show its releases: the player pastes one into
//   Settings, and it's kept encrypted for their Windows account (safeStorage), never built into the app.
// - "Don't take focus from X4" (off by default): the window then can't take focus, so touching it leaves X4 in front.
//   Windows won't let you drag such a window, so Settings has a screen picker, and the tray icon can always show it,
//   move it to a screen or quit. The KEYS tab and Settings turn focus back on while open.

import { app, BrowserWindow, ipcMain, Menu, nativeImage, safeStorage, screen, shell, Tray } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import updaterPkg from 'electron-updater';

const { autoUpdater } = updaterPkg;
const HERE = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.VANTAGE_PORT ?? 8765);
const DECK_URL = `http://127.0.0.1:${PORT}/`;
const PKG = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));

// One copy at a time: a second start just brings the first one forward.
if (!app.requestSingleInstanceLock()) app.quit();

// ---- settings (in the app's own data folder) -------------------------------------------------

const SETTINGS_FILE = join(app.getPath('userData'), 'vantage-settings.json');
const DEFAULTS = { autoUpdate: true, noFocus: false, bounds: null, maximized: false, githubToken: null };
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) }; } catch { /* first run */ }
delete settings.keepGameFocus; // 0.1.0 had this on by default, which made the window impossible to drag
const saveSettings = () => { try { writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch { /* read-only disk: keep going */ } };

// ---- window -----------------------------------------------------------------------------------

let win = null;
/** Focus wanted by the page (KEYS tab, Settings), on top of the noFocus setting. */
let pageWantsFocus = false;
const applyFocusable = () => win?.setFocusable(!settings.noFocus || pageWantsFocus);

/** Saved bounds, if they still fit on a screen that's plugged in. */
function savedBounds() {
  const b = settings.bounds;
  if (!b) return null;
  const onScreen = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 20 && b.y < a.y + a.height - 100;
  });
  return onScreen ? b : null;
}

/** The screens, for the picker: which one the window is on, and which is the main one. */
function displays() {
  const here = win ? screen.getDisplayMatching(win.getBounds()).id : null;
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays()
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
    .map((d, i) => ({ id: d.id, n: i + 1, width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor), primary: d.id === primary, current: d.id === here }));
}

/** Put the window on a screen, filling it (maximised), and bring it forward. */
function moveToDisplay(id) {
  const d = screen.getAllDisplays().find((x) => x.id === id) ?? screen.getPrimaryDisplay();
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  if (win.isMinimized()) win.restore();
  const a = d.workArea;
  win.setBounds({ x: a.x + 40, y: a.y + 40, width: Math.max(1024, a.width - 80), height: Math.max(640, a.height - 80) });
  win.maximize();
  bringBack();
}

/** Show the window wherever it went: restore it, put it on a screen if it's off them all, and bring it to the front. */
function bringBack() {
  if (!win) return createWindow();
  win.setFocusable(true); // a window that can't take focus can't be brought forward either
  if (win.isMinimized()) win.restore();
  const b = win.getBounds();
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y < a.y + a.height - 100 && b.y + b.height > a.y + 50;
  });
  if (!visible) { const a = screen.getPrimaryDisplay().workArea; win.setBounds({ x: a.x, y: a.y, width: Math.min(1920, a.width), height: Math.min(1080, a.height) }); }
  win.show();
  win.moveTop();
  win.focus();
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
    { label: 'Quit Vantage', click: () => app.quit() }
  ]));
}

function createWindow() {
  const b = savedBounds();
  win = new BrowserWindow({
    ...(b ?? { width: 1920, height: 1080 }),
    minWidth: 1024, minHeight: 640,
    backgroundColor: '#0B0F14',
    title: 'Vantage',
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: join(HERE, 'preload.cjs'), contextIsolation: true, sandbox: true }
  });
  if (settings.maximized) win.maximize();
  applyFocusable();
  win.once('ready-to-show', () => win.show());
  void win.loadURL(DECK_URL);

  const remember = () => {
    if (!win || win.isMinimized()) return;
    settings.maximized = win.isMaximized();
    if (!settings.maximized) settings.bounds = win.getBounds();
    saveSettings();
  };
  win.on('resize', remember);
  win.on('move', remember);
  win.on('close', remember);
  win.on('closed', () => { win = null; });
  win.on('move', () => buildTray()); // keep the tray's "which screen" tick right

  // Links to the web (help pages, the release page) open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(DECK_URL)) e.preventDefault(); });
}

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

function checkForUpdates() {
  if (!app.isPackaged) { setUpdate({ state: 'dev' }); return; }
  // Where releases live: package.json "build.publish" (GitHub owner and repo). With a token, electron-updater reads
  // the private repository's releases through GitHub's API.
  const pub = [].concat(PKG.build?.publish ?? [])[0];
  if (!pub?.owner || pub.owner === 'SET-ME') { setUpdate({ state: 'error', message: 'No release repository set in this build.' }); return; }
  const token = githubToken();
  autoUpdater.setFeedURL({ provider: 'github', owner: pub.owner, repo: pub.repo, private: Boolean(token), ...(token ? { token } : {}) });
  autoUpdater.checkForUpdates().catch(() => { /* reported through 'error' */ });
}

// ---- page bridge ------------------------------------------------------------------------------

const pageSettings = () => ({ autoUpdate: settings.autoUpdate, noFocus: settings.noFocus, hasToken: Boolean(settings.githubToken) });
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
  if (key === 'autoUpdate' || key === 'noFocus') {
    settings[key] = Boolean(value);
    saveSettings();
    applyFocusable();
  }
  return pageSettings();
});
ipcMain.handle('vantage:displays', () => displays());
ipcMain.handle('vantage:moveTo', (_e, id) => { moveToDisplay(Number(id)); return displays(); });
ipcMain.handle('vantage:check', () => { checkForUpdates(); return update; });
// Install now: close, run the installer quietly, and start again (the window and tab come back as they were).
ipcMain.handle('vantage:install', () => { if (update.state === 'ready') setImmediate(() => autoUpdater.quitAndInstall(true, true)); });
ipcMain.on('vantage:wantFocus', (_e, want) => { pageWantsFocus = Boolean(want); applyFocusable(); if (want) win?.focus(); });

// ---- start ------------------------------------------------------------------------------------

// Starting Vantage again (Start menu, installer) brings the running one back, onto a screen and in front.
app.on('second-instance', bringBack);

app.whenReady().then(async () => {
  process.env.VANTAGE_PORT = String(PORT);
  try {
    const { startDeckServer } = await import('../src/server/server.ts');
    await startDeckServer(PORT);
  } catch (e) {
    // Port taken: most likely a deck started with "npm run deck"; show that one.
    if (e?.code !== 'EADDRINUSE') console.error('Deck server failed:', e);
  }
  createWindow();
  buildTray();
  screen.on('display-added', buildTray);
  screen.on('display-removed', () => { buildTray(); if (win) bringBack(); });
  if (settings.autoUpdate) setTimeout(checkForUpdates, 5000);
});

app.on('window-all-closed', () => app.quit());
