// Vantage desktop app: runs the deck server inside the app and shows the deck in its own window.
//
// - Reopens where you left it: the window's place and size are kept in the app's data folder, and the deck page
//   remembers its own tab.
// - Updates itself from the project's GitHub Releases (electron-updater). The only thing that goes online is that
//   check: a request for the newest release. It can be turned off in Settings. Nothing about you is sent.
//   While the repo is private, GitHub needs a read-only token to show its releases: the player pastes one into
//   Settings, and it's kept encrypted for their Windows account (safeStorage), never built into the app.
// - "Don't take focus from X4": the window can be set not to take focus, so touching it on another screen leaves X4
//   in front. The KEYS tab and Settings turn focus back on while you type.

import { app, BrowserWindow, ipcMain, safeStorage, screen, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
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
const DEFAULTS = { autoUpdate: true, keepGameFocus: true, bounds: null, maximized: false, githubToken: null };
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(readFileSync(SETTINGS_FILE, 'utf8')) }; } catch { /* first run */ }
const saveSettings = () => { try { writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch { /* read-only disk: keep going */ } };

// ---- window -----------------------------------------------------------------------------------

let win = null;
/** Focus wanted by the page (KEYS tab, Settings), on top of the keepGameFocus setting. */
let pageWantsFocus = false;
const applyFocusable = () => win?.setFocusable(!settings.keepGameFocus || pageWantsFocus);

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

const pageSettings = () => ({ autoUpdate: settings.autoUpdate, keepGameFocus: settings.keepGameFocus, hasToken: Boolean(settings.githubToken) });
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
  if (key === 'autoUpdate' || key === 'keepGameFocus') {
    settings[key] = Boolean(value);
    saveSettings();
    applyFocusable();
  }
  return pageSettings();
});
ipcMain.handle('vantage:check', () => { checkForUpdates(); return update; });
// Install now: close, run the installer quietly, and start again (the window and tab come back as they were).
ipcMain.handle('vantage:install', () => { if (update.state === 'ready') setImmediate(() => autoUpdater.quitAndInstall(true, true)); });
ipcMain.on('vantage:wantFocus', (_e, want) => { pageWantsFocus = Boolean(want); applyFocusable(); if (want) win?.focus(); });

// ---- start ------------------------------------------------------------------------------------

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); } });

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
  if (settings.autoUpdate) setTimeout(checkForUpdates, 5000);
});

app.on('window-all-closed', () => app.quit());
