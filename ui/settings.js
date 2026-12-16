// Settings and updates. In the desktop app, window.vantageApp (electron/preload.cjs) gives the version, update state
// and the app's settings; in a plain browser those parts say they need the desktop app.
'use strict';

(() => {
  const app = window.vantageApp ?? null;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let info = null;      // { version, packaged, settings, update }
  let section = 'updates';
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
        <h3>PRIVATE TEST RELEASES</h3><p class="lbl">${s.hasToken ? 'GITHUB TOKEN SAVED' : 'NO GITHUB TOKEN'}</p>
        <p class="muted">While Vantage's GitHub repository is private, GitHub only shows its releases with a token. Make a
          fine-grained token on GitHub with read-only access to that one repository's contents, and paste it here. It's kept
          encrypted for your Windows account and is only ever sent to GitHub, with the update check.</p>
        <div class="set-row"><input class="search" id="set-token" type="password" autocomplete="off" spellcheck="false" placeholder="${s.hasToken ? 'Paste a new token to replace it' : 'Paste the token'}" aria-label="GitHub token">
          <button type="button" class="key" id="set-token-save">SAVE</button>${s.hasToken ? '<button type="button" class="key" id="set-token-clear">REMOVE</button>' : ''}</div>
        ${tokenNote ? `<p class="lbl ${tokenNote.startsWith('Saved') || tokenNote.startsWith('Removed') ? 'teal' : 'amber'}">${esc(tokenNote)}</p>` : ''}
      </section>`;
  }

  let screens = null;
  function renderWindow() {
    if (!app) return NEED_APP;
    const s = info?.settings ?? {};
    if (!screens) void app.displays().then((d) => { screens = d; render(); });
    const list = (screens ?? []).map((d) => `<button type="button" class="screen-b" data-screen="${d.id}" aria-pressed="${d.current}">
        <b>SCREEN ${d.n}</b><small>${d.width} × ${d.height}${d.primary ? ' · MAIN' : ''}</small><small>${d.current ? 'VANTAGE IS HERE' : 'MOVE HERE'}</small></button>`).join('');
    return `<section class="set-card">
        <h3>WHICH SCREEN</h3>
        <div class="screens">${list || '<span class="muted">Finding your screens…</span>'}</div>
        <p class="muted">Vantage fills the whole of one screen. Tap another screen to move it there. The Vantage icon by the
          clock (system tray) can also show it, move it to a screen, or quit.</p>
      </section>
      <section class="set-card">
        <h3>DON'T TAKE FOCUS FROM X4</h3>
        <div class="set-row"><span class="set-label">Touching the deck leaves X4 in front</span>${onOff('noFocus', s.noFocus)}</div>
        <p class="muted">With this on, your taps work but the deck never becomes the active window, so X4 keeps your keyboard,
          mouse and sticks. The KEYS tab and this screen switch it off while they're open, so you can type.</p>
      </section>
      <section class="set-card">
        <h3>MOUSE BACK TO THE GAME</h3>
        <div class="set-row"><span class="set-label">After you click a deck key or tab, put the mouse back on X4</span>${onOff('mouseBack', s.mouseBack)}</div>
        <p class="muted">Clicking the deck with a mouse leaves the pointer on the deck's screen. With this on, Vantage moves it
          back to the middle of X4's window straight after the click. Not on the MAP, KEYS or this screen, where you need it.</p>
      </section>
      <section class="set-card">
        <h3>WHERE IT OPENS</h3>
        <p class="muted">Vantage opens full screen on the screen you last chose, on the tab you were on. If that screen isn't
          plugged in, it opens on the main one. Close it with the ✕ at the top right: tap it twice.</p>
      </section>`;
  }

  function renderAbout() {
    return `<section class="set-card">
        <h3>VANTAGE${info?.version ? ' ' + esc(info.version) : ''}</h3>
        <p>Unofficial, free, fan-made; not made or endorsed by Egosoft. X4: Foundations and its content belong to Egosoft GmbH.</p>
        <p class="muted">Made for the RL-Gaming community. The 3D models come from your own copy of the game, built on your PC
          while Vantage runs; none are shipped with it.</p>
      </section>
      <section class="set-card">
        <h3>WHAT GOES ONLINE</h3>
        <p class="muted">Only the update check: a request to GitHub for the newest release (with your token while the
          repository is private). Your saves, keys and game data stay on this PC, and the deck's own server only answers
          this PC. Turn the check off in Updates to keep Vantage fully offline.</p>
      </section>`;
  }

  function render() {
    for (const b of document.querySelectorAll('.set-sec')) b.setAttribute('aria-pressed', String(b.dataset.sec === section));
    $('set-heading').textContent = { updates: 'UPDATES', window: 'DECK WINDOW', about: 'ABOUT' }[section];
    for (const k of ['updates', 'window', 'about']) $('set-' + k).hidden = k !== section;
    const pane = $('set-' + section);
    const html = section === 'updates' ? renderUpdates() : section === 'window' ? renderWindow() : renderAbout();
    // Don't wipe a token being typed.
    if (pane.__html !== html && !(document.activeElement?.id === 'set-token' && pane.contains(document.activeElement))) { pane.innerHTML = html; pane.__html = html; }
  }

  function open(sec) {
    if (sec) section = sec;
    screens = null; // screens may have changed since last time
    $('settings').hidden = false;
    app?.wantFocus(true);
    render();
  }
  function close() {
    $('settings').hidden = true;
    tokenNote = '';
    app?.wantFocus(localStorage.getItem('vantage.tab') === 'KEYS');
  }

  $('btn-settings').addEventListener('click', () => open());
  $('settings-close').addEventListener('click', close);
  $('settings').addEventListener('click', async (e) => {
    if (e.target.id === 'settings') return close(); // the dimmed area round the dialog
    const sec = e.target.closest('.set-sec');
    if (sec) { section = sec.dataset.sec; return render(); }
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
  if (app) for (const el of document.querySelectorAll('.app-only')) el.hidden = false;

  // ---- start ----------------------------------------------------------------------------------

  if (app) {
    void app.info().then((i) => { info = i; renderBadge(); if (!$('settings').hidden) render(); });
    app.onUpdate((u) => { if (info) info.update = u; renderBadge(); if (!$('settings').hidden) render(); });
  }
})();
