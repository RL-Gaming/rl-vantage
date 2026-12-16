// Look and layout: the accent colour, which tabs sit on the bar, which cockpit pages and key banks show, and the deck's
// size. Kept in localStorage ('vantage.look'); runs before the other scripts so the deck opens in its colours.
// Other scripts read window.vantageLook.get() and listen for the 'vantage-look' event.
(() => {
  // Accents named after X4's factions; Vantage teal is the default. Warnings stay amber and red whatever is chosen.
  const ACCENTS = [
    ['teal', 'Vantage teal', '#3DDBC3'], ['argon', 'Argon blue', '#5B9BFF'], ['teladi', 'Teladi green', '#7BD957'],
    ['paranid', 'Paranid violet', '#B48CFF'], ['split', 'Split orange', '#FF9A3D'], ['boron', 'Boron aqua', '#4FE0F0'],
    ['terran', 'Terran white', '#E8EEF4'], ['antigone', 'Antigone gold', '#F2C94C'],
    ['xenon', 'Xenon red', '#FF3B3B'], ['khaak', "Kha'ak pink", '#FF4FD8'], ['ministry', 'Ministry lime', '#C6FF3D'],
    // Black can't be a highlight on a dark deck, so Vigor black turns the deck itself black with silver highlights.
    ['vigor', 'Vigor black', '#C9D3DD', { '--ground': '#000000', '--ground-2': '#000000', '--panel': '#07090B', '--border': '#1A2027', '--border-2': '#222A33' }]];
  const THEMED = ['--ground', '--ground-2', '--panel', '--border', '--border-2'];
  const SIZES = [0.8, 0.9, 1, 1.1, 1.25];
  const DEFAULT = { accent: 'teal', size: 1, hiddenTabs: [], hiddenPages: [], hiddenBanks: [] };
  const KEY = 'vantage.look';

  let look = { ...DEFAULT };
  try { look = { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* defaults */ }

  const accent = () => ACCENTS.find((a) => a[0] === look.accent) ?? ACCENTS[0];
  const colour = () => accent()[2];

  function apply() {
    const root = document.documentElement.style;
    root.setProperty('--teal', colour());
    const theme = accent()[3] ?? {};
    for (const v of THEMED) if (theme[v]) root.setProperty(v, theme[v]); else root.removeProperty(v);
    // In the desktop app the window zooms as a whole (maps and hit areas included); a browser has Ctrl + and Ctrl −.
    window.vantageApp?.setZoom?.(look.size);
  }

  function set(patch) {
    look = { ...look, ...patch };
    localStorage.setItem(KEY, JSON.stringify(look));
    apply();
    window.dispatchEvent(new CustomEvent('vantage-look', { detail: look }));
  }

  window.vantageLook = {
    ACCENTS, SIZES,
    get: () => look,
    colour,
    set,
    reset: () => set({ ...DEFAULT })
  };
  apply();
})();
