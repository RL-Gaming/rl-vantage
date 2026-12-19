// Settings and updates. In the desktop app, window.vantageApp (electron/preload.cjs) gives the version, update state
// and the app's settings; in a plain browser those parts say they need the desktop app.
'use strict';

(() => {
  const app = window.vantageApp ?? null;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let info = null;      // { version, packaged, settings, update }
  let section = 'game';
  let tokenNote = '';

  // ---- header badge -------------------------------------------------------------------------

  function renderBadge() {
    const b = $('update-badge');
    const u = info?.update;
    if (!u || !['downloading', 'ready'].includes(u.state)) { b.hidden = true; return; }
    b.hidden = false;
    if (u.state === 'downloading') {
      b.textContent = `UPDATE ${u.version ?? ''} · ${u.percent ?? 0}%`;
      b.className = 'badge update warn';
      b.title = 'Downloading the new version';
      b.disabled = true;
    } else {
      b.textContent = `UPDATE ${u.version ?? ''} · RESTART`;
      b.className = 'badge update on';
      b.title = 'Install the new version now: Vantage closes, updates and opens again where you were';
      b.disabled = false;
    }
  }
  $('update-badge').addEventListener('click', () => { if (info?.update?.state === 'ready') void app.installUpdate(); });

  // ---- panes --------------------------------------------------------------------------------

  const onOff = (key, on) => `<div class="onoff" role="group"><button type="button" data-set="${key}" data-val="1" aria-pressed="${on}">ON</button><button type="button" data-set="${key}" data-val="0" aria-pressed="${!on}">OFF</button></div>`;
  const NEED_APP = '<p class="muted">This part works in the Vantage desktop app. You\'re looking at the deck in a web browser.</p>';

  function updateLine(u) {
    switch (u?.state) {
      case 'checking': return 'Checking…';
      case 'none': return `Up to date · checked ${new Date(u.checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
      case 'downloading': return `Downloading version ${esc(u.version)} · ${u.percent ?? 0}%`;
      case 'ready': return `Version ${esc(u.version)} is ready to install`;
      case 'error': return `Couldn't check: ${esc(u.message)}`;
      case 'dev': return 'Running from the source folder: updates only work in the installed app.';
      default: return 'Not checked yet';
    }
  }

  function renderUpdates() {
    if (!app) return NEED_APP;
    const u = info?.update, s = info?.settings ?? {};
    return `<section class="set-card">
        <h3>UPDATES</h3><p class="lbl">VERSION ${esc(info?.version ?? '–')} · ${updateLine(u)}</p>
        <div class="set-row"><button type="button" class="key" id="set-check" ${u?.state === 'checking' || u?.state === 'downloading' ? 'disabled' : ''}>CHECK NOW</button>
          ${u?.state === 'ready' ? '<button type="button" class="key teal-key" id="set-install">INSTALL AND RESTART</button>' : ''}</div>
        <div class="set-row"><span class="set-label">Check by itself when Vantage starts</span>${onOff('autoUpdate', s.autoUpdate)}</div>
        <p class="muted">New versions download in the background. The badge at the top right says when one is ready: tap it,
          and Vantage closes, installs it and opens again where you were. If you don't, it installs the next time you close Vantage.</p>
      </section>
      <section class="set-card">
        <h3>GITHUB TOKEN (OPTIONAL)</h3><p class="lbl">${s.hasToken ? 'GITHUB TOKEN SAVED' : 'NO GITHUB TOKEN'}</p>
        <p class="muted">Updates need no token. A token only lets Help send bug reports straight from Vantage: make a
          fine-grained token on GitHub for RL-Gaming/rl-vantage with Issues: Read and write, and paste it here. Without
          one, OPEN ON GITHUB does the same in your browser. It's kept encrypted for your Windows account and is only
          ever sent to GitHub.</p>
        <div class="set-row"><input class="search" id="set-token" type="password" autocomplete="off" spellcheck="false" placeholder="${s.hasToken ? 'Paste a new token to replace it' : 'Paste the token'}" aria-label="GitHub token">
          <button type="button" class="key" id="set-token-save">SAVE</button>${s.hasToken ? '<button type="button" class="key" id="set-token-clear">REMOVE</button>' : ''}</div>
        ${tokenNote ? `<p class="lbl ${tokenNote.startsWith('Saved') || tokenNote.startsWith('Removed') ? 'teal' : 'amber'}">${esc(tokenNote)}</p>` : ''}
      </section>`;
  }

  let screens = null;
  // ---- Look and layout ----------------------------------------------------------------------------------------------
  const ALL_TABS = ['COCKPIT', 'FLEET', 'EMPIRE', 'TRADE', 'MISSIONS', 'STATION', 'FACTIONS', 'KEYS', 'MAP'];
  const ALL_PAGES = ['SHIP', 'RADAR', 'ENEMIES', 'NEAR ME', 'FLEET', 'LOG'];
  const ALL_BANKS = ['FLIGHT', 'COMBAT', 'PRIMARY WEAPONS', 'SECONDARY WEAPONS', 'SHIP', 'DOCKED', 'MENUS', 'GAME'];
  function renderLook() {
    const L = window.vantageLook;
    const look = L.get();
    const toggles = (list, hidden, kind) => list.map((n) => `<button type="button" class="look-t" data-look="${kind}" data-name="${n}" aria-pressed="${!hidden.includes(n)}"><i></i>${n}</button>`).join('');
    return `<section class="set-card">
        <h3>ACCENT COLOUR</h3>
        <div class="look-accents">${L.ACCENTS.map(([id, name, c]) => `<button type="button" class="look-t" data-accent="${id}" aria-pressed="${look.accent === id}"><span class="sw" style="background:${id === 'vigor' ? '#000' : c}"></span>${name.toUpperCase()}</button>`).join('')}</div>
        <p class="muted">Every highlight, and your ships and stations on the maps. Warnings stay amber and red whatever you pick,
          so with Xenon red they stand out less. Vigor black turns the deck black, with silver highlights.</p>
      </section>
      <section class="set-card">
        <h3>SIZE</h3>
        <div class="onoff">${L.SIZES.map((z) => `<button type="button" data-size="${z}" aria-pressed="${look.size === z}">${Math.round(z * 100)}%</button>`).join('')}</div>
        <p class="muted">${app ? 'Makes the whole deck bigger or smaller: bigger for a small touch screen, smaller to fit more on.'
          : 'In the desktop app this zooms the whole deck. In a browser, use Ctrl + and Ctrl − instead.'}</p>
      </section>
      <section class="set-card">
        <h3>TABS ON THE BAR</h3>
        <div class="look-row">${toggles(ALL_TABS, look.hiddenTabs, 'tab')}</div>
        <p class="muted">Turn off the ones you don't use. At least one stays on; Settings is always on the cog.</p>
      </section>
      <section class="set-card">
        <h3>COCKPIT PANEL PAGES</h3>
        <div class="look-row">${toggles(ALL_PAGES, look.hiddenPages, 'page')}</div>
        <p class="muted">The pages the three cockpit panels flip through with ‹ ›. At least one stays on.</p>
      </section>
      <section class="set-card">
        <h3>COCKPIT KEY BANKS</h3>
        <div class="look-row">${toggles(ALL_BANKS, look.hiddenBanks, 'bank')}</div>
        <p class="muted">The groups of touch keys under the cockpit panels. Turn off the groups you don't need.</p>
      </section>
      <section class="set-card">
        <h3>START AGAIN</h3>
        <div><button type="button" class="kbtn" data-look-reset="1">PUT THE LOOK BACK TO HOW IT CAME</button></div>
      </section>`;
  }

  function renderWindow() {
    if (!app) return NEED_APP;
    const s = info?.settings ?? {};
    if (!screens) void app.displays().then((d) => { screens = d; render(); });
    const list = (screens ?? []).map((d) => `<button type="button" class="screen-b" data-screen="${d.id}" aria-pressed="${d.current}">
        <b>SCREEN ${d.n}</b><small>${d.width} × ${d.height}${d.primary ? ' · MAIN' : ''}</small><small>${d.current ? 'VANTAGE IS HERE' : 'MOVE HERE'}</small></button>`).join('');
    const win = Boolean(s.windowed);
    return `<section class="set-card">
        <h3>FULL SCREEN OR WINDOW</h3>
        <div class="set-row"><span class="set-label">How Vantage shows</span><div class="onoff" role="group">
          <button type="button" data-set="windowed" data-val="0" aria-pressed="${!win}">FULL SCREEN</button>
          <button type="button" data-set="windowed" data-val="1" aria-pressed="${win}">WINDOW</button></div></div>
        <p class="muted">${win
          ? 'In a window you can drag, resize and maximise Vantage, and it has a button on the taskbar. Touching it makes it the active window, so play X4 in <b>borderless</b> mode: in exclusive full screen X4 minimises when it loses focus.'
          : 'Full screen fills one screen with no frame, made for a second screen such as a touchscreen. Touching it leaves X4 in front (see below).'}</p>
      </section>
      <section class="set-card">
        <h3>WHICH SCREEN</h3>
        <div class="screens">${list || '<span class="muted">Finding your screens…</span>'}</div>
        <p class="muted">${win ? 'Tap a screen to move the window to the middle of it.' : 'Vantage fills the whole of one screen. Tap another screen to move it there.'} The Vantage icon by the
          clock (system tray) can also show it, move it to a screen, or quit.</p>
      </section>
      <section class="set-card">
        <h3>${win ? 'STAY IN FRONT' : 'KEEP THE WHOLE SCREEN'}</h3>
        <div class="set-row"><span class="set-label">${win ? 'Keep the window above other windows, X4 included' : 'Stay above the taskbar and other windows on the deck\'s screen'}</span>${onOff('onTop', s.onTop)}</div>
        <p class="muted">Without this, Windows draws the taskbar over the bottom of the deck while X4 is the active window.
          Turn it off if you want to put other windows over the deck on that screen.</p>
      </section>
      <section class="set-card">
        <h3>DON'T TAKE FOCUS FROM X4</h3>
        <div class="set-row"><span class="set-label">Touching the deck leaves X4 in front</span>${win ? '<span class="muted">Full screen only</span>' : onOff('noFocus', s.noFocus)}</div>
        <p class="muted">With this on, your taps work but the deck never becomes the active window, so X4 keeps your keyboard,
          mouse and sticks, and in exclusive full screen it doesn't minimise. The KEYS tab, this screen and text boxes
          (search, amounts) take the keyboard only while you type; Enter or Escape hands it back.</p>
      </section>
      <section class="set-card">
        <h3>MOUSE BACK TO THE GAME</h3>
        <div class="set-row"><span class="set-label">After you click a deck key or tab, put the mouse back on X4</span>${onOff('mouseBack', s.mouseBack)}</div>
        <p class="muted">Clicking the deck with a mouse leaves the pointer on the deck's screen. With this on, Vantage moves it
          back to the middle of X4's window straight after the click. Not on the MAP, KEYS or this screen, where you need it.</p>
      </section>
      <section class="set-card">
        <h3>WHERE IT OPENS</h3>
        <p class="muted">${win
          ? 'Vantage opens where you left the window, at the size you left it, on the tab you were on. If that screen isn\'t plugged in, it opens in the middle of the main one.'
          : 'Vantage opens full screen on the screen you last chose, on the tab you were on. If that screen isn\'t plugged in, it opens on the main one. Close it with the ✕ at the top right: tap it twice.'}</p>
      </section>`;
  }

  // ---- game: X4 folder, profile and save ------------------------------------------------------------

  let game = null, gameNote = '', gameNoteCls = '', typing = { gameDir: '', profileDir: '' };
  async function loadGame() {
    try { game = await (await fetch('/api/game', { cache: 'no-store' })).json(); } catch { game = null; }
    render();
  }
  const ago = (iso) => {
    if (!iso) return '–';
    const m = (Date.now() - new Date(iso).getTime()) / 60000;
    return m < 60 ? `${Math.max(1, Math.round(m))} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const played = (s) => `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  const FROM = { auto: ['teal', 'FOUND BY VANTAGE'], manual: ['blue', 'CHOSEN BY YOU'], missing: ['red', 'NOT FOUND'] };
  const GAME_SAYS = { notgame: "That folder isn't an X4 install: it should be the one with X4.exe and 01.cat in it.", notprofile: "That isn't an X4 profile folder: it should have a save folder or inputmap.xml in it (Documents\\Egosoft\\X4\\<number>).", nosave: 'That save is gone.' };

  async function setGame(patch, msg) {
    gameNote = 'Working…'; gameNoteCls = ''; render();
    const r = await (await fetch('/api/game', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(patch) })).json().catch(() => ({ result: 'error' }));
    if (r.result === 'ok') { gameNote = msg; gameNoteCls = 'teal'; typing = { gameDir: '', profileDir: '' }; }
    else { gameNote = GAME_SAYS[r.result] ?? `Couldn't change it (${esc(r.result)}).`; gameNoteCls = 'amber'; }
    // Folders restart the deck's reading; give it a moment before listing again.
    setTimeout(loadGame, 'save' in patch || 'demo' in patch ? 300 : 2500);
  }

  function folderCard(kind, title, help) {
    const dir = game?.[kind], from = FROM[game?.[kind === 'gameDir' ? 'gameFrom' : 'profileFrom'] ?? 'missing'];
    return `<section class="set-card">
        <h3>${title}</h3>
        <div class="set-row"><span class="chip ${from[0]}">${from[1]}</span></div>
        <p class="path">${dir ? esc(dir) : 'Not found yet.'}</p>
        <div class="set-row">
          ${app ? `<button type="button" class="key" data-pick="${kind}">CHOOSE FOLDER…</button>`
            : `<input class="search" data-type="${kind}" placeholder="Paste the folder's path" value="${esc(typing[kind])}" spellcheck="false"><button type="button" class="key" data-use="${kind}">USE THIS FOLDER</button>`}
          ${game?.[kind === 'gameDir' ? 'gameFrom' : 'profileFrom'] === 'manual' ? `<button type="button" class="key" data-auto="${kind}">FIND IT AUTOMATICALLY</button>` : ''}
        </div>
        <p class="muted">${help}</p>
      </section>`;
  }

  // Vantage Link: the small game extension that sends live data (and carries out ACCEPT, TRACK, BUY, SELL).
  const LINK_SAYS = { ok: 'Installed. Now (re)start X4 and fly a ship: the badge turns LIVE.', nogame: 'Find the X4 game folder first (below).',
    noextensions: "The game folder has no extensions folder: start X4 once, then try again.", error: "Couldn't copy it into the game folder. Is it read-only?" };
  // X4 marks every save made with any extension as modified (modified="1" in the save's header).
  const MODIFIED_NOTE = `<div class="modified-note" role="note"><b>WARNING: THIS WILL MAKE YOUR SAVE FILE SHOW AS MODIFIED.</b>
    <span>Only continue if you are happy with this.</span></div>`;
  function linkCard() {
    const l = game.link;
    if (!l) return '';
    const state = !l.installed ? ['red', 'NOT INSTALLED'] : l.outdated ? ['amber', `VERSION ${esc(l.installedVersion)} · VANTAGE HAS ${esc(l.bundledVersion)}`] : ['teal', `INSTALLED · VERSION ${esc(l.installedVersion)}`];
    const log = l.log;
    const logLine = !log ? '' : log.exists
      ? `<p class="muted">Game log found, last written ${esc(ago(log.modified))}.</p>`
      : `<p class="muted amber">No game log yet: X4 needs the launch option from step 2, then a restart.</p>`;
    return `<section class="set-card">
        <h3>LIVE DATA · VANTAGE LINK</h3>
        <div class="set-row"><span class="chip ${state[0]}">${state[1]}</span>
          <button type="button" class="key" id="link-install">${!l.installed ? 'INSTALL' : l.outdated ? 'UPDATE' : 'INSTALL AGAIN'}</button></div>
        <p class="muted">Your ship, nearby ships, missions, the station you're docked at and your hold come live from the
          game through Vantage Link, a small extension Vantage puts in X4's <i>extensions</i> folder. </p>
        ${MODIFIED_NOTE}
        <ol class="muted steps">
          <li>Press INSTALL.</li>
          <li>In Steam: right-click X4: Foundations → Properties → General → Launch options, and add <code>${esc(l.launchOption)}</code>.</li>
          <li>Start X4 (restart it if it was running) and load a game. The badge at the top turns LIVE.</li>
        </ol>
        ${logLine}
      </section>`;
  }

  function renderGame() {
    if (!game) { void loadGame(); return '<p class="muted">Looking for X4…</p>'; }
    const loaded = typeof status === 'object' ? status.saveFile : null;
    const profiles = game.profiles.length > 1 ? `<section class="set-card">
        <h3>WHICH PLAYER PROFILE</h3>
        <p class="muted">You have more than one X4 profile on this PC (for example two Steam accounts, or Steam and GOG).</p>
        <div class="pick-list">${game.profiles.map((p) => `<button type="button" class="pick" data-profile="${esc(p.dir)}" aria-pressed="${p.dir === game.profileDir}">
          <b>PROFILE ${esc(p.id)}</b><small>${p.saves} SAVE${p.saves === 1 ? '' : 'S'}${p.newest ? ' · NEWEST ' + esc(ago(p.newest).toUpperCase()) : ''}</small><small class="path">${esc(p.dir)}</small></button>`).join('')}</div>
      </section>` : '';
    const saves = game.profileDir ? `<section class="set-card saves-card">
        <h3>WHICH SAVE</h3>
        <p class="muted">Vantage reads one save for your ships, stations, trade and standings. Pick a game, or let it follow the newest save, so it keeps up as you play.</p>
        <div class="pick-list">
          <button type="button" class="pick" data-save="" aria-pressed="${!game.save}"><b>ALWAYS THE NEWEST</b><small>FOLLOWS QUICKSAVES AND AUTOSAVES${!game.save && loaded ? ' · NOW ' + esc(loaded.toUpperCase()) : ''}</small></button>
          ${game.saves.map((s) => `<button type="button" class="pick save" data-save="${esc(s.name)}" aria-pressed="${game.save === s.name}">
            <b>${esc(s.saveName || s.name)}${s.name === loaded ? ' <span class="chip teal">READING</span>' : ''}</b>
            <small>${esc(s.player || '?')} · ${esc(s.location || '?')}</small>
            <small>${Math.round(s.money).toLocaleString('en-GB')} CR · PLAYED ${played(s.playSeconds)} · SAVED ${esc(ago(s.savedAt ?? s.modified).toUpperCase())}</small>
            <small class="path">${esc(s.name)}</small></button>`).join('') || '<p class="muted">No saves in this profile yet.</p>'}
        </div>
      </section>` : '';
    return `${gameNote ? `<p class="lbl ${gameNoteCls} game-note">${esc(gameNote)}</p>` : ''}
      ${linkCard()}
      ${folderCard('gameDir', 'X4 GAME FOLDER', 'Where X4: Foundations is installed: the folder with X4.exe in it. Vantage reads names, the map and 3D models from it. Steam usually puts it in <i>Steam\\steamapps\\common\\X4 Foundations</i>.')}
      ${folderCard('profileDir', 'X4 PROFILE FOLDER', 'Where X4 keeps your saves and key bindings: <i>Documents\\Egosoft\\X4\\&lt;number&gt;</i>.')}
      ${profiles}${saves}
      <section class="set-card">
        <h3>DEMO WHILE X4 ISN'T RUNNING</h3>
        <div class="set-row"><span class="set-label">Play a recorded session when the game sends nothing</span>${pair('demo', game.demo !== false)}</div>
        <div class="set-row"><span class="set-label">Show each tab in turn when nobody has touched the deck for a minute</span>${pair('tour', localStorage.getItem('vantage.tour') !== '0')}</div>
        <p class="muted">About six minutes of real flying in Teladi space, played in a loop, so the cockpit, radar and map have
          something to show. The badge at the top says LIVE · DEMO. It stops by itself the moment X4 sends live data.</p>
      </section>`;
  }
  const pair = (key, on) => `<div class="onoff" role="group"><button type="button" data-${key}="1" aria-pressed="${on}">ON</button><button type="button" data-${key}="0" aria-pressed="${!on}">OFF</button></div>`;

  // ---- report a bug -------------------------------------------------------------------------------

  const bug = { title: '', what: '', steps: '', preview: '', busy: false, note: '', noteCls: '', offerBrowser: false };
  const REPORT_SAYS = {
    notoken: "No GitHub token saved, so Vantage can't post it. Open it on GitHub instead, or save it to a file.",
    denied: "Your token isn't allowed to post issues. Give it Issues: Read and write on GitHub, or open the report on GitHub instead.",
    offline: "Couldn't reach GitHub. Save it to a file and send it later.",
    error: 'GitHub refused the report. Open it on GitHub instead, or save it to a file.'
  };

  function renderHelp() {
    const ready = bug.title.trim() && bug.what.trim();
    return `<section class="set-card bug-card">
        <h3>REPORT A BUG</h3>
        <p class="lbl">NOTHING IS SENT UNTIL YOU PRESS SEND</p>
        <label class="field"><span class="set-label">In a few words</span>
          <input class="search" id="bug-title" maxlength="120" placeholder="e.g. Radar doesn't show my ship after a jump" value="${esc(bug.title)}"></label>
        <label class="field"><span class="set-label">What went wrong</span>
          <textarea class="search" id="bug-what" rows="4" placeholder="What did you expect, and what happened instead?">${esc(bug.what)}</textarea></label>
        <label class="field"><span class="set-label">How to make it happen (if you know)</span>
          <textarea class="search" id="bug-steps" rows="3" placeholder="1. Dock at a station  2. Open FLEET  3. …">${esc(bug.steps)}</textarea></label>
        <div class="set-row">
          <button type="button" class="key teal-key" id="bug-send" ${ready && !bug.busy && app ? '' : 'disabled'}>SEND TO GITHUB</button>
          ${bug.offerBrowser || !app ? `<button type="button" class="key" id="bug-browser" ${ready ? '' : 'disabled'}>OPEN ON GITHUB</button>` : ''}
          ${app ? `<button type="button" class="key" id="bug-save" ${ready ? '' : 'disabled'}>SAVE TO FILE</button>` : ''}
        </div>
        ${bug.note ? `<p class="lbl ${bug.noteCls}">${bug.note}</p>` : ''}
      </section>
      <section class="set-card">
        <h3>WHAT GETS SENT</h3>
        <p class="muted">Your words, plus Vantage's version, your Windows version, whether Vantage can find the game, your
          save and the live link, and a few deck settings. No saves, no game files, and your Windows username is taken out of
          any path. It goes to the RL-Gaming/rl-vantage issues on GitHub, where the team can see it.</p>
        ${app ? `<button type="button" class="key" id="bug-preview" ${bug.what.trim() ? '' : 'disabled'}>SHOW EXACTLY WHAT'S SENT</button>` : ''}
        ${bug.preview ? `<pre class="bug-preview">${esc(bug.preview)}</pre>` : ''}
        <p class="muted">Posting straight from Vantage uses the token from Updates, which then also needs
          <b>Issues: Read and write</b> on GitHub. Without it, OPEN ON GITHUB fills the report in on GitHub's site for you to submit.</p>
      </section>`;
  }

  let legalShown = '', legalText = '';
  async function legal(name) {
    if (legalShown === name) { legalShown = ''; return ''; }
    legalShown = name;
    legalText = await (await fetch('/legal/' + name)).text().catch(() => 'Couldn\'t load it.');
    return legalText;
  }

  function renderAbout() {
    return `<section class="set-card">
        <h3>VANTAGE${info?.version ? ' ' + esc(info.version) : ''}</h3>
        <p>Unofficial, free, fan-made; not made or endorsed by Egosoft. X4: Foundations and its content belong to Egosoft GmbH.</p>
        <p>Copyright © 2026 RL-Gaming. All rights reserved. Free to use; the code is public to read, not to copy, change or republish.</p>
        <div class="set-row">${['terms', 'privacy', 'license'].map((n) => `<button type="button" class="key" data-legal="${n}" aria-pressed="${legalShown === n}">${{ terms: 'TERMS', privacy: 'PRIVACY POLICY', license: 'LICENCE' }[n]}</button>`).join('')}</div>
        ${legalShown ? `<pre class="bug-preview legal-text">${esc(legalText)}</pre>` : ''}
        <p class="muted">Made for the RL-Gaming community. The 3D models come from your own copy of the game, built on your PC
          while Vantage runs; none are shipped with it.</p>
      </section>
      <section class="set-card">
        <h3>WHAT GOES ONLINE</h3>
        <p class="muted">Only the update check (a request to GitHub for the newest release) and bug reports you choose to
          send. Your saves, keys and game data stay on this PC, and the deck's own server only answers this PC. Turn the
          check off in Updates to keep Vantage fully offline.</p>
      </section>`;
  }

  function render() {
    for (const b of document.querySelectorAll('.set-sec')) b.setAttribute('aria-pressed', String(b.dataset.sec === section));
    $('set-heading').textContent = { game: 'GAME', updates: 'UPDATES', look: 'LOOK AND LAYOUT', window: 'DECK WINDOW', help: 'HELP', about: 'ABOUT' }[section];
    for (const k of ['game', 'updates', 'look', 'window', 'help', 'about']) $('set-' + k).hidden = k !== section;
    const pane = $('set-' + section);
    const html = section === 'game' ? renderGame() : section === 'updates' ? renderUpdates() : section === 'look' ? renderLook() : section === 'window' ? renderWindow() : section === 'help' ? renderHelp() : renderAbout();
    if (pane.__html === html) return;
    // Keep the caret where it is while typing: re-render, then put focus and selection back.
    const a = document.activeElement, keep = a && pane.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName) ? { id: a.id, s: a.selectionStart, e: a.selectionEnd } : null;
    if (keep?.id === 'set-token') return; // never re-render under a token being pasted
    pane.innerHTML = html;
    pane.__html = html;
    if (keep) { const el = $(keep.id); el?.focus(); el?.setSelectionRange?.(keep.s, keep.e); }
  }

  function open(sec) {
    if (sec) section = sec;
    screens = null; // screens may have changed since last time
    game = null; gameNote = '';
    $('settings').hidden = false;
    app?.wantFocus(true);
    render();
  }
  window.vantageOpenSettings = open;
  function close() {
    $('settings').hidden = true;
    tokenNote = '';
    app?.wantFocus(localStorage.getItem('vantage.tab') === 'KEYS');
  }

  $('btn-settings').addEventListener('click', () => open());
  $('settings-close').addEventListener('click', close);
  $('settings').addEventListener('input', (e) => {
    if (e.target.dataset.type) { typing[e.target.dataset.type] = e.target.value; return; }
    const k = { 'bug-title': 'title', 'bug-what': 'what', 'bug-steps': 'steps' }[e.target.id];
    if (!k) return;
    bug[k] = e.target.value;
    bug.preview = '';
    render();
  });

  async function report(kind) {
    const args = [bug.title, bug.what, bug.steps];
    bug.busy = true; bug.note = kind === 'send' ? 'Sending…' : ''; bug.noteCls = ''; render();
    try {
      if (!app && kind === 'browser') {
        const body = `## What went wrong\n\n${bug.what}\n\n## How to make it happen\n\n${bug.steps || '(not given)'}\n`;
        window.open(`https://github.com/RL-Gaming/rl-vantage/issues/new?title=${encodeURIComponent('[Bug] ' + bug.title)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
        bug.note = 'Opened on GitHub: submit it there.'; bug.noteCls = 'teal';
        return;
      }
      const r = kind === 'send' ? await app.reportSend(...args) : kind === 'browser' ? await app.reportBrowser(...args) : await app.reportSave(...args);
      if (r.result === 'ok') {
        bug.note = kind === 'send' ? `Sent: issue #${r.number}. Thank you!` : kind === 'browser' ? 'Opened in your browser: press "Submit new issue" there.' : `Saved: ${esc(r.file)}`;
        bug.noteCls = 'teal';
        if (kind === 'send') Object.assign(bug, { title: '', what: '', steps: '', preview: '', offerBrowser: false });
      } else {
        bug.note = REPORT_SAYS[r.result] ?? `Not sent (${esc(r.result)}).`; bug.noteCls = 'amber'; bug.offerBrowser = true;
      }
    } finally { bug.busy = false; render(); }
  }

  // Look and layout: changes apply at once and are kept in this deck.
  $('settings').addEventListener('click', (e) => {
    const L = window.vantageLook;
    const look = L.get();
    const acc = e.target.closest('[data-accent]');
    if (acc) { L.set({ accent: acc.dataset.accent }); return render(); }
    const size = e.target.closest('[data-size]');
    if (size) { L.set({ size: Number(size.dataset.size) }); return render(); }
    if (e.target.closest('[data-look-reset]')) { L.reset(); return render(); }
    const t = e.target.closest('[data-look]');
    if (!t) return;
    const key = { tab: 'hiddenTabs', page: 'hiddenPages', bank: 'hiddenBanks' }[t.dataset.look];
    const all = { tab: ALL_TABS, page: ALL_PAGES, bank: ALL_BANKS }[t.dataset.look];
    const hidden = new Set(look[key]);
    if (hidden.has(t.dataset.name)) hidden.delete(t.dataset.name);
    else if (t.dataset.look === 'bank' || all.filter((n) => !hidden.has(n)).length > 1) hidden.add(t.dataset.name);
    L.set({ [key]: [...hidden] });
    render();
  });
  $('settings').addEventListener('click', async (e) => {
    if (e.target.id === 'settings') return close(); // the dimmed area round the dialog
    const sec = e.target.closest('.set-sec');
    if (sec) { section = sec.dataset.sec; return render(); }
    const lg = e.target.closest('[data-legal]');
    if (lg) { await legal(lg.dataset.legal); return render(); }
    if (e.target.closest('#link-install')) {
      gameNote = 'Installing Vantage Link…'; gameNoteCls = ''; render();
      const r = await (await fetch('/api/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'install' }) })).json().catch(() => ({ result: 'error' }));
      gameNote = LINK_SAYS[r.result] ?? LINK_SAYS.error; gameNoteCls = r.result === 'ok' ? 'teal' : 'amber';
      return loadGame();
    }
    const pick = e.target.closest('[data-pick]');
    if (pick && app) {
      const kind = pick.dataset.pick;
      const dir = await app.pickFolder(kind === 'gameDir' ? 'Choose your X4 Foundations folder (the one with X4.exe)' : 'Choose your X4 profile folder (Documents\\Egosoft\\X4\\<number>)', game?.[kind] ?? undefined);
      if (dir) return void setGame({ [kind]: dir }, 'Folder saved. Vantage is reading it now.');
      return;
    }
    const use = e.target.closest('[data-use]');
    if (use && typing[use.dataset.use].trim()) return void setGame({ [use.dataset.use]: typing[use.dataset.use].trim().replace(/^"|"$/g, '') }, 'Folder saved. Vantage is reading it now.');
    const auto = e.target.closest('[data-auto]');
    if (auto) return void setGame({ [auto.dataset.auto]: null }, 'Vantage will find it by itself.');
    const prof = e.target.closest('[data-profile]');
    if (prof && prof.dataset.profile !== game?.profileDir) return void setGame({ profileDir: prof.dataset.profile }, 'Profile changed. Reading its newest save.');
    const dm = e.target.closest('[data-demo]');
    if (dm) return void setGame({ demo: dm.dataset.demo === '1' }, dm.dataset.demo === '1' ? 'Demo on: it starts when the game has been quiet for a few seconds.' : 'Demo off.');
    const tr = e.target.closest('[data-tour]');
    if (tr) { localStorage.setItem('vantage.tour', tr.dataset.tour); return render(); }
    const sv = e.target.closest('[data-save]');
    if (sv) return void setGame({ save: sv.dataset.save || null }, sv.dataset.save ? `Reading ${sv.dataset.save}. It takes a few seconds for a big save.` : 'Following the newest save.');
    if (e.target.closest('#bug-send')) return void report('send');
    if (e.target.closest('#bug-browser')) return void report('browser');
    if (e.target.closest('#bug-save')) return void report('save');
    if (e.target.closest('#bug-preview') && app) { bug.preview = await app.reportPreview(bug.what, bug.steps); return render(); }
    const scr = e.target.closest('[data-screen]');
    if (scr && app) { screens = await app.moveTo(Number(scr.dataset.screen)); return render(); }
    const set = e.target.closest('[data-set]');
    if (set && app) { info.settings = await app.set(set.dataset.set, set.dataset.val === '1'); return render(); }
    if (e.target.closest('#set-check') && app) { info.update = await app.checkForUpdates(); renderBadge(); return render(); }
    if (e.target.closest('#set-install') && app) return void app.installUpdate();
    if (e.target.closest('#set-token-save') && app) {
      const r = await app.setToken($('set-token').value);
      tokenNote = r.ok ? 'Saved. Press CHECK NOW to try it.' : "That doesn't look like a GitHub token.";
      info.settings = r.settings;
      $('set-token').value = '';
      $('set-token').blur();
      return render();
    }
    if (e.target.closest('#set-token-clear') && app) { info.settings = (await app.setToken('')).settings; tokenNote = 'Removed.'; return render(); }
  });
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('settings').hidden) close(); });

  // Mouse back to the game after a mouse click on a deck key, a panel arrow or a tab (not touch: a finger leaves no
  // pointer behind; not the MAP or KEYS tabs, where you keep using the mouse).
  document.addEventListener('pointerup', (e) => {
    if (!app || !info?.settings?.mouseBack || e.pointerType !== 'mouse' || !$('settings').hidden) return;
    const hit = e.target.closest?.('.deck-key, .mfd-nav, .tab, .seg-b');
    if (!hit) return;
    const tabName = hit.classList.contains('tab') ? hit.dataset.tab : localStorage.getItem('vantage.tab');
    if (tabName === 'MAP' || tabName === 'KEYS') return;
    setTimeout(() => { void fetch('/api/mouse-home', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).catch(() => null); }, 150);
  }, true);

  // ---- minimise and close (desktop app only) -----------------------------------------------------
  // Close needs two taps within 3 s, so a stray touch can't shut the deck mid-fight.

  let closeArmed = null;
  $('btn-close').addEventListener('click', () => {
    const b = $('btn-close');
    if (closeArmed) { clearTimeout(closeArmed); void app?.quit(); return; }
    b.classList.add('armed');
    closeArmed = setTimeout(() => { closeArmed = null; b.classList.remove('armed'); }, 3000);
  });
  $('btn-min').addEventListener('click', () => void app?.minimize());
  // Minimise and close in the header: full screen only (a window has Windows' own title bar).
  const showAppButtons = () => { for (const el of document.querySelectorAll('.app-only')) el.hidden = !app || Boolean(info?.settings?.windowed); };
  showAppButtons();

  // ---- first start: what Vantage is, and the terms -----------------------------------------------

  const TERMS_DATE = '2026-12-16'; // TERMS.md's "Last changed": a new date asks again
  if (localStorage.getItem('vantage.terms') !== TERMS_DATE) $('welcome').hidden = false;

  // No game or profile found: open Settings → Game so the player can point Vantage at them.
  (async () => {
    for (let i = 0; i < 10; i++) {
      const st = await (await fetch('/api/status', { cache: 'no-store' })).json().catch(() => null);
      if (st && st.save !== 'idle') return;                       // found a profile and is reading
      if (st && (!st.gameDir || !st.profileDir) && i >= 2) { if ($('welcome').hidden) open('game'); return; }
      await new Promise((r) => setTimeout(r, 1500));
    }
  })();
  $('welcome').addEventListener('click', async (e) => {
    const lg = e.target.closest('[data-legal]');
    if (lg) {
      const pre = $('welcome-legal');
      if (pre.dataset.name === lg.dataset.legal && !pre.hidden) { pre.hidden = true; return; }
      pre.textContent = await (await fetch('/legal/' + lg.dataset.legal)).text().catch(() => "Couldn't load it.");
      pre.dataset.name = lg.dataset.legal;
      pre.hidden = false;
      return;
    }
    if (e.target.closest('#welcome-agree')) { localStorage.setItem('vantage.terms', TERMS_DATE); $('welcome').hidden = true; askLink(); }
    if (e.target.closest('#welcome-quit')) void app?.quit();
  });

  // Vantage Link marks saves as modified, so it goes in only once the player has said yes.
  function askLink() {
    const ask = Boolean(status?.linkAsk) && $('welcome').hidden;
    if (ask && $('link-ask').hidden) $('link-ask-say').textContent = '';
    $('link-ask').hidden = !ask;
  }
  document.addEventListener('vantage-status', askLink);
  askLink();
  $('link-ask').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-link]');
    if (!b) return;
    const r = await fetch('/api/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: b.dataset.link }) }).then((x) => x.json()).catch(() => ({ result: 'error' }));
    if (r.result === 'ok') $('link-ask').hidden = true;
    else $('link-ask-say').textContent = LINK_SAYS[r.result] ?? LINK_SAYS.error;
  });

  // ---- start ----------------------------------------------------------------------------------

  if (app) {
    void app.info().then((i) => { info = i; showAppButtons(); renderBadge(); if (!$('settings').hidden) render(); });
    app.onUpdate((u) => { if (info) info.update = u; renderBadge(); if (!$('settings').hidden) render(); });
  }
})();
