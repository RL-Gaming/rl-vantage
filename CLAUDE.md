# RL-VANTAGE X4 APP

Vantage is a second-screen command deck (companion app) for **X4: Foundations**, single player.
It's an original, fan-made, free tool for the RL-Gaming community (rl-gaming.com). It isn't
affiliated with Egosoft.

## Status (2026-12-15)

- **Design done.** The canvas is at https://claude.ai/artifact/GhhQYWo8F4Lj7GAL9MwXZZ
  (slug `7f27bb52-d354-42ac-ae92-ac0b9bf93888`). Local copies are in `design/`:
  - `design/Main.dc.html`: the deck, 1920×720, with tabs COCKPIT · FLEET · EMPIRE · TRADE · FACTIONS.
  - `design/Settings.dc.html`: settings sections GENERAL · CONNECTION · LOOK AND LAYOUT ·
    OVER THE GAME · KEYS · HELP AND ABOUT. There's no social or account section, because it's single player.
  - The canvas is the source of truth. If it's edited there, re-pull before you build from these copies.
- **Stack chosen:** Node + Electron, in TypeScript. Node 24 runs the `.ts` files directly, so there's no build step.
  Write only syntax Node can strip: no enums, namespaces or parameter properties (`erasableSyntaxOnly`).
- **Save reader done** (2026-12-16):
  - `src/save/reader.ts` streams a save with saxes over gunzip.
  - `src/gamedata/` reads the game's `.cat`/`.dat` archives to get real sector, ware and faction names.
  - Run it with `npm run read-save` (`-- --list`, `-- save_003`, `-- --json`). Tests: `npm test`. Types: `npm run typecheck`.
  - A 50 MB save takes about 10–12 s to read, so run it in the background, never on the UI thread.
- **Map data done** (2026-12-16):
  - `src/gamedata/map.ts` reads the galaxy layout from the game's map files: cluster positions, the sectors in each
    cluster, zone offsets, gates and highways.
  - The reader adds each object's position in its sector (zone offset plus its own `<offset>`; a docked ship takes its
    carrier's or station's position).
  - It also lists sector owners, discovered NPC stations (`knownto="player"`), hostile ships (standing ≤ -10, or
    Xenon or Kha'ak; XS drones skipped), and threats: hostiles within 50 km of anything the player owns, warships first.
- **MAP tab working** (2026-12-16). Run `npm run deck` and open http://127.0.0.1:8765/ (or the "deck" entry in
  `.claude/launch.json`).
  - `src/server/` is a local server (127.0.0.1 only). It serves `ui/`, `/api/galaxy`, `/api/save` and `/api/status`,
    and streams `/api/live` as server-sent events. It re-reads the newest save when the game writes one.
  - `src/map/layout.ts` places sectors on X4's flat-topped hex grid (10,000 km hexes). `src/live/snapshot.ts` groups
    the log lines into one snapshot per game tick.
  - `ui/map.js` has two views:
    - Galaxy: hexes by owner, gates and highways, your things, threat rings.
    - Sector: stations, gates (click one to go through), your ships, enemies live and at the last save, and
      10/25/50 km rings round your ship. It follows your ship's sector by default.
  - The side panel shows you, enemies near you (live), enemies near your things (from the save) and your fleet.
- **Enemies near all your things** (2026-12-16, Vantage Link v3, written but not yet seen in game):
  - Every 3 s the `Fleet` cue writes `fleet` / `owned` / `threat` / `fleetend` lines for every owned ship (not XS)
    and station, with enemies within 50 km of each. `SnapshotBuilder` emits them as a `FleetScan` ('fleet' SSE event).
  - The map uses the scan while it is under 10 s old (live positions, red triangles, "ENEMY NEAR" in the fleet
    list), and falls back to the save otherwise. Clicking a list item zooms to 60 km around it.
  - Unchecked: whether `$o.idcode` matches the save's `code`, and how long the scan takes with a big fleet.
- **Friends, neutrals and foes** (v4, not yet seen in game): each tick also writes `contact` lines for non-hostile
  NPC ships within 25 km of the flown ship (enemies stay at 50 km). The page colours them by the save's standings:
  +10 or better is a friend (blue), -10 or worse an enemy (red), otherwise neutral (grey). Stations of enemy factions
  get a red outline. Following your ship zooms to 60 km around it.
- **Live stations** (v5, not yet seen in game): the 3-second fleet scan also writes a `station` line for every station
  in the player's sector, with its in-game name, so defence platforms show as such (hexagon icon). The save is a
  poor source for NPC stations: only about 60 are marked `knownto="player"` in the quicksave, and its station macros
  are generic (a defence platform's is `station_gen_factory_base_01_macro`, hence "Factory").
- **3D sector view** (2026-12-16): the 3D button on the map (remembered in localStorage).
  - `ui/map3d.js` draws with three.js (MIT, npm `three`, served from node_modules at `/vendor/three/` through an
    import map: nothing loads from the web).
  - `sectorModel()` in `ui/map.js` lists what's in a sector, and both the 2D and 3D views draw from it.
  - Height lines go from each icon down or up to the sector plane; rings sit at your ship's height. Icons keep
    their size on screen. HTML labels; station names hide when zoomed out past 160 km.
  - The installer builder drops every package's `examples` folder; `scripts/keep-node-files.cjs`
    (`build.onNodeModuleFile`) plus `build.files` keep only `three/examples/jsm/controls/OrbitControls.js`. Up to 0.1.9
    the installed app had no 3D view because of this.
  - Controls (OrbitControls): one finger or left drag orbits, pinch or wheel zooms, two fingers or right drag
    pans along the plane. TOP looks straight down. Click a gate to go through; hover or tap an icon for its tip.
  - Heights come from Vantage Link v6 (y at the end of every position line). The save and map data have no
    heights yet, so things known only from them sit on the plane.
- **Holograms** (2026-12-16): the 3D view draws ship and station models, built at runtime from the player's own
  install (MODELS button). Never ship or commit these meshes.
  - `src/gamedata/models.ts` reads `.xmf` (header "XUMF": zlib chunks; kind 0 = vertices with the position first,
    kind 30 = 16- or 32-bit indices) and component files (parts with offset, quaternion and parent). It takes
    the lowest LOD per part and skips effects, glass, decals, interiors (`ref=` parts) and bounding boxes.
  - Station build plans come from the save: `<construction><sequence><entry macro>` with offsets relative to the
    station (`stationLayouts` in the reader; 1,457 stations in the quicksave).
  - Server: `/api/model/macro/<macro>` and `/api/model/station/<code>` (packed mesh), `/api/station/<code>`.
  - Vantage Link v7 adds the ship's macro and yaw/pitch/roll (radians, relative to the zone) to its lines.
    Holograms keep at least ~34–70 px on screen and grow to real size up close; game space is left-handed,
    so each hologram sits under a z-mirror.
  - Unchecked in game: whether the headings point the right way (sign and order of yaw/pitch/roll).
- **Crew pilot**: v7's per-second update uses `player.ship` (the ship you're aboard) instead of
  `player.occupiedship` (only the pilot seat), so it keeps running when a crew pilot flies.
- **Docked ships**: `find_ship` skips ships docked at stations or carriers unless `recursive="true"` (default false,
  per `libraries/common.xsd`); every ship search sets it, so docked enemies and NPCs show too. The deck also builds "you" from the fleet scan when the
  per-second ticks stop for over 5 s.
  - Fonts are Windows' Bahnschrift, Segoe UI and Consolas until the design fonts are bundled. Nothing loads from the web.
- **All tabs working** (2026-12-16): `ui/tabs.js` (classic script after `map.js`, sharing its state) draws
  COCKPIT (you aboard, speed, shield/hull, radar 10/25/50 km from `sectorModel`, nearest enemy, session event log),
  FLEET (ships with live hull/shield, doing, cargo), EMPIRE (your stations: modules by kind, storage, enemies near),
  TRADE (best runs from stations' `<trade><offers>` in the save, served at `/api/trade`; filters for jumps, near me,
  enemy stations, ware) and FACTIONS (standings). The last tab is remembered in localStorage.
  - Not in the save, so left out of the design's mock-ups: boost, weapon heat, current target, profit history,
    your ship's cargo capacity (trade profit counts every unit both sides offer).
- **Cockpit keys and KEYS tab** (2026-12-16): `src/input/`.
  - `inputmap.ts` reads `<profile>/inputmap.xml` (actions fire once, states are held, ranges are axes), groups controls
    by `libraries/contexts.xml`, and names them from text page 1005 where contexts.xml's feedback text gives the number
    (feedback 10NNNxx = action NNN); otherwise from the id. Edits change one line.
  - `keys.ts`: X4 key names (DirectInput DIK_ names plus `_SHIFT`/`_CONTROL`) <-> labels, scan codes, browser codes.
  - `presser.ts`: a PowerShell helper calling SendInput with scan codes; it brings X4 to the front first (touching the
    deck gives the browser focus). Untested in game (auto mode blocked running it): check that X4 takes the keys and
    that borderless or windowed mode keeps X4 from minimising when it loses focus.
  - `bindings.ts`: edits only while X4.exe isn't running (X4 writes the file back on exit), backups in
    `<profile>/vantage_backups/` (`inputmap-as-found.xml` kept for good, last 20 others).
  - POSTs (`/api/press`, `/api/keys/edit`, `/api/keys/restore`) need the deck's own Origin and a JSON body.
  - Cockpit: three panels you flip with ‹ › (SHIP, RADAR, ENEMIES, NEAR ME, FLEET, LOG; remembered), and banks of
    touch keys; hold keys (boost, loot magnet) stay down while touched; QUICKLOAD needs a one-second hold.
- **Sticks and pads in KEYS** (2026-12-16): the YOUR CONTROLLERS card lists devices from the Gamepad API (each shows
  after its first button press) with live axes, hat and buttons. Tap + or a stick binding, then press a button, push a
  hat or move an axis. X4's format (from the game's own `libraries/inputmap_defaults_*.xml`): sticks are slots 1-8,
  `INPUT_SOURCE_JOYBUTTONS[_N]` / `JOYAXES[_N]`; buttons 1-11 are `INPUT_XBUTTON_A, B, X, Y, LEFT_SHOULDER,
  RIGHT_SHOULDER, BACK, START, LEFT_THUMB, RIGHT_THUMB, BIGBUTTON`, then `INPUT_XBUTTON_12`…; hats are
  `INPUT_XBUTTON_DPAD_UP` … `DPAD_DOWN_RIGHT`; axes `INPUT_JOYAXIS_X, Y, Z, RX, RY, RZ, SLIDER1, SLIDER2`, with
  `sgn="1"`/`"-1"` when an axis drives an action or state. The player picks each device's X4 number (stored in
  localStorage by device id), since the browser's order isn't X4's. Unchecked with real hardware: Chromium's raw axis
  order (HID usage: X, Y, Z, Rx, Ry, Rz, Slider, Dial; hat at axis 9), the pad triggers (LT → Z +, RT → RZ −, from the
  player's own file), and Chromium's limit of 4 devices.
  - Each column (KEYBOARD, STICK AND PAD, MOUSE) has its own + and editor. Mouse: `INPUT_SOURCE_MOUSEBUTTONS` with
    `INPUT_MOUSEBUTTON_LEFT|RIGHT|MIDDLE|SIDE1|SIDE2|LEFT_RIGHT[_SHIFT]`, and `INPUT_SOURCE_MOUSEAXES` with
    `INPUT_MOUSEAXIS_X|Y|Z[_SHIFT]` (Z is the wheel; `sgn` on actions and states). The game's files pair the mouse with
    Shift only, so Vantage offers no Ctrl there. Click or scroll on the box, or pick from the list. Axis controls
    (ranges) take only stick or mouse axes. Unchecked: which wheel direction X4 calls `sgn="1"` (Vantage: wheel up).
  - The installed app uses whatever deck server already holds port 8765; a test deck left running there serves old
    server code to it. Don't leave test decks on 8765.
- **Desktop app and updates** (2026-12-16): `electron/` (Electron 45, which runs Node 24, so it imports the `.ts`
  server directly; `asar` is off so type stripping can read the files).
  - `npm run app` runs it from source; `npm run dist` builds `out/Vantage-Setup-<version>.exe` (NSIS, per user, no
    admin); `npm run release` (`scripts/release.ps1`; `-- patch|minor|major` bumps first)
    asks for a write token, hidden, builds and uploads to GitHub Releases. The user runs it: never take their token.
  - The repo is **public** since 0.1.19 (2026-12-16). The repo is `RL-Gaming/rl-vantage` (GitHub org RL-Gaming,
    pushed with the SkyRLx login saved on this PC). A private repo's releases need a read-only token, which the player pastes into Settings →
    Updates; it's stored with Electron's safeStorage and never built into the app.
  - Updates: checks 5 s after start (if on) or on CHECK NOW, downloads in the background, header badge
    "UPDATE x · RESTART" installs and reopens (window place and size, and the tab, are remembered). Otherwise it
    installs when the app closes. The installed app finds the repo in `resources/app-update.yml` (electron-builder strips `build`
    from the packaged package.json; versions up to 0.1.6 missed this and can't update themselves). Bump `version` in package.json for every release.
  - Full screen, frameless (the user's choice): the window fills one screen (`settings.screen`, else the main one).
    Header has minimise and a close ✕ that needs two taps within 3 s. Minimise hides the window to the tray
    (`hideToTray`, also on Win+D/Win+M): a non-focusable window has no taskbar button, so a real minimise left a grey
    stub in the bottom-left that couldn't be clicked back (seen by a player).
  - Window mode (0.1.24, Settings → Deck window → FULL SCREEN / WINDOW; `settings.windowed`, default full screen):
    Windows' own frame, resizable (min 800×400), taskbar button, normal minimise; place and size kept in
    `settings.windowBounds` (first time: 1920×720 in the middle of its screen; back on a screen if it's off every
    one). Always focusable (Windows won't drag a non-focusable window), so X4 should run borderless; noFocus is
    ignored there and the header's own minimise/close are hidden. Switching recreates the window (`recreateWindow`).
    `onTop` (default on) keeps the window above the taskbar (`setAlwaysOnTop(…, 'screen-saver')`).
  - `setFocusable()` on Windows also deactivates the window, which made X4 in exclusive full screen minimise on
    every tab click: only call it when the value changes. Leaving KEYS/Settings hands focus back to X4
    (`/api/focus-game`). `mouseBack` (default on) moves the pointer back onto X4 after a mouse click on a deck key,
    panel arrow or tab (`/api/mouse-home`), not on MAP or KEYS. Borderless is still the safer X4 mode.
  - `noFocus` makes the window non-focusable so touching it leaves X4 in front; KEYS, Settings and text boxes
    elsewhere (while typing; Enter/Escape hands back) switch focus on. Default **on** since 0.1.15, turned on once
    for existing installs (`focusV2`): with it off, clicking the deck minimised X4 in exclusive full screen. (0.1.0
    had it on when the window was draggable, and Windows won't drag a non-focusable window; the window now fills
    its screen.) `mouse-home` also brings X4 back to the front, restoring it if minimised. With `onTop`, every 2 s
    the window re-asserts topmost and `moveTop()`s (no activation), as the taskbar came back over it. Settings → Deck window has a screen picker; a tray icon (drawn in code) shows the window, moves it
    to a screen, or quits; starting Vantage again brings the window back onto a screen.
  - Settings dialog (`ui/settings.js`): Game, Updates, Look and layout, Deck window, Help, About.
  - Vantage Link in the installed app (from 0.1.20): `build.files` ships `game-extension/**` (up to 0.1.19 it was
    left out, so players had no way to install it: LIVE · WAITING forever). Settings → Game has a LIVE DATA ·
    VANTAGE LINK card (status, INSTALL/UPDATE via POST `/api/link`, launch option steps, whether the log exists);
    `status.link` is 'none'/'old'/'ok' and the waiting text points to INSTALL. At start an installed but older link is
    updated by itself (`keepLinkCurrent`; skipped when `VANTAGE_INBOX` is set, so test decks never touch a real game).
    It is never installed unasked (0.1.21 to 0.1.29 did): X4 marks every save made with it as modified (`modified="1"` in
    the save's header; seen on this PC). `status.linkAsk` (not installed, never asked) opens the `#link-ask` pop-up with
    the red warning; CONTINUE installs, NOT NOW posts `/api/link` {action 'skip'}; either sets `linkAuto` in
    vantage-game.json, so it asks once. The same warning is in Settings → Game, the README and the release notes. `status.log` says whether `debuglog.txt` exists (checked every 5 s); until it does, a bottom banner
    (`#setup-banner`, ui/map.js `renderSetup`; GOT IT hides it until restart) gives the launch-option step. The README
    opens with "Install: 2 steps", and `release.ps1` puts the same steps in each new release's notes.
  - Look and layout (`ui/look.js`, loaded first; localStorage `vantage.look`): accent colour (the design's eight faction
    colours plus Xenon red, Kha'ak pink, Ministry lime, and Vigor black, which turns the deck's grounds black; CSS follows `--teal`/`--teal-bg`, the maps via `TEAL` and `OWNER_COLOURS.player` on the
    `vantage-look` event), size (Electron `setZoomFactor` through `vantageApp.setZoom`; untested in the app), tabs on
    the bar, cockpit panel pages and key banks to show. Not done from the design: right-click a tab into its own window.
  - Unsigned: Windows SmartScreen warns on first install. No app icon yet.
  - Never a silent black window (0.1.22, after a player reported black after the splash; cause unknown): the app
    logs to `%APPDATA%\rl-vantage\vantage.log` (start, screens, port, page errors, crashes, graphics status; ~ for
    the user folder; never sent). If 8765 belongs to another program it uses the next free port (an existing Vantage
    deck there is reused). Server failure, page load failure, a page not loaded in 30 s, or two page crashes in a
    minute show `electron/problem.html` (TRY AGAIN, START WITHOUT GRAPHICS ACCELERATION, OPEN LOG FOLDER, QUIT). A GPU
    process crash in the first 2 min sets `noGpu` and restarts without acceleration; the tray has a Graphics
    acceleration toggle and Open log folder.
  - 0.1.23: a player's (RTX 5070 Ti, 4K at 120%, three screens, profile not found) page process ended with
    `clean-exit` ~7.5 s after every start, also without acceleration; cause unknown, not reproduced here. Any
    page-process exit now reloads the page (3 in 2 min → problem page); the log adds page memory, navigations,
    whether game/profile were found and where profiles were looked for. Vantage Link now installs without a profile.
    `VANTAGE_X4_PROFILE=none` makes a test deck find no profile.
  - The cause in that case: the player had no saves (back after a long break), and a profile only counted once it
    had a save, so nothing was found. Now a profile folder counts as soon as it has `save/`, `inputmap.xml` or
    `config.xml`; with none at all, `DeckState` looks again every 10 s and restarts when X4 makes one; a profile
    without `save/` is watched until the game makes it, and the first save is read by itself. Where save data
    goes, the page says "No save yet…" instead of "Reading your save…" (`noSaveText()` in ui/map.js).
    `VANTAGE_DOCUMENTS` points a test deck's Documents at a scratch folder.
- **Demo mode** (2026-12-16): `demo/session.txt` is ~6 min of Vantage Link lines recorded in game (shipped via
  `build.files`). `src/live/demo.ts` plays it at the recorded pace in a loop through its own `SnapshotBuilder`;
  `DeckState` starts it after 8 s with no game lines (5 min once the game has sent some, so a pause doesn't bring it
  back), status `live: 'demo'` (badge LIVE · DEMO), and stops it on the first real line. Choice `demo` in
  `vantage-game.json` (Settings → Game). Every third tick of the demo also carries a block of mission, offer, docked,
  ware and hold lines (from a later session; the demo's own `GameInfoBuilder` feeds MISSIONS and STATION). With no
  log file at all, the deck keeps the demo badge instead of switching to `missing`. The page tours the tabs (not KEYS) every 12 s after a minute untouched;
  localStorage `vantage.tour`. Screenshots for the README are in `docs/screenshots/` (1920×1080, taken from the demo with save_005 in a scratch profile, by an offscreen Electron window).
- **Demo hand-over** (2026-12-16): the demo stops the moment X4 starts (a fresh log) or logs `Loading saved game '<name>'`,
  and the deck then reads that save (until a newer save is written) instead of only the newest file (`gameSave` in
  `DeckState`; at start, the log so far is scanned with `lastLoadedSave`).
- **Missions, docked trading, hold** (Vantage Link v8, 2026-12-16, written but not yet seen in game):
  - v8 adds a Lua part: `game-extension/vantage_link/ui.xml` registers `ui/vantage_link.lua` (environment "menus", like
    the Ventures DLC's own `ui.xml`). The MD cue `LuaTick` raises `vantage.tick` every second (also on foot).
  - Lua writes, every 3 s: `mission` (GetNumMissions / GetMissionDetails / GetMissionObjective), `offer`
    (C.GetCurrentMissionOffers(…, true) + GetMissionOfferDetails), `missionsend`; `docked` / `ware` / `tradeend` (the
    station is `C.GetContextByClass(ship, "container", false)`, offers from `GetTradeList(station, ship)`).
    MD cue `Cargo` writes `hold` / `cargo` / `inv` / `cargoend`. `src/live/gameinfo.ts` groups them (SSE events
    `missions`, `docked`, `hold`, `done`).
  - Commands: the deck POSTs `/api/command` {verb accept|buy|sell, id, amount}; `Inbox` writes `<seq>|<verb>|<id>|<amount>`
    lines to `<game>/extensions/vantage_link/inbox.txt` (cleared on answer, after 20 s, and when the game restarts).
    Lua reads it with LuaJIT ffi `fopen` (relative to X4's working folder) and answers `VANTAGE|done|<seq>|<verb>|<result>`.
    Accept = `SignalObject(actor, "accept", offerid)` (as the map menu's Accept); buy/sell = `AddTradeToShipQueue(offer,
    ship, amount, true)` + `SignalObject(player, "docked_player_trade_added", ship)` (as the map's docked trade).
  - Unchecked in game: whether X4 lets extension Lua load at all (its "UI safe mode" is about modified base-game UI
    files, so new files should be fine), whether ffi `fopen` works (the `VANTAGE|lua|8|file=yes|...` line says), and
    every line's fields. Pages: MISSIONS (offers with ACCEPT, your missions with objective/progress/time) and STATION
    (docked station's wares with BUY/SELL, MAX; your hold and inventory).
- **Commands in, v9** (2026-12-16): seen in game, v8's mission, offer, docked, ware and hold lines all arrive, but
  X4 blocks ffi `fopen` ("Access to FFI function 'fopen' is restricted!"), so ACCEPT/BUY got no answer. The game's
  Lua has no paste or file read (only `CopyToClipboard`). v9 tries `io.open`, then `require("extensions.vantage_link.inbox")`
  (clearing `package.loaded` each time) of `inbox.lua`, which the deck writes next to `inbox.txt` as
  `return [==[ lines ]==]`, then fopen; the probe line `VANTAGE|lua|9|io=…|require=…|…` and `VANTAGE|lua|9|inbox=<way>`
  say which works. Unchecked: whether X4's require reads the file again or caches it. If none works, route B
  (SirNukes' named pipes) is the fallback. `VANTAGE_INBOX` points a test deck's inbox at a scratch file.
- **v10** (2026-12-16): v9 in game: `require` of our module fails with "Only whitelisted modules are allowed in
  Protected UI Mode" (an X4 setting, Settings → Extensions, on by default); `io` is nil, `package` nil, `loadfile`
  is a function. v10 tries `loadfile("extensions/vantage_link/inbox.lua")` first, retries blocked ways every 30 s
  (each failed require logs an engine error), and writes `VANTAGE|cmds|ok|<way>` / `cmds|blocked|<why>` every 3 s.
  The deck answers commands `blocked` and MISSIONS/STATION show how to turn Protected UI Mode off. Unchecked: whether
  loadfile works with Protected UI Mode on. v10 also writes `VANTAGE|money|<credits>` (header credits live) and the
  cockpit SHIP panel shows the live hold. 3D map: things glide between updates (`glide()` in ui/map3d.js; matched
  by kind, model and name, nearest within 10 km; each glides over its own update gap, 0.4–3.5 s).
- **v11 missions** (2026-12-16): seen in game with Protected UI Mode handled: ACCEPT and BUY work. v11 adds the `track`
  command (`C.SetActiveMission(ConvertIDTo64Bit(id))`, as the map's "Set active"; ids look like `ID: 1331223`; id
  `none` clears), and sends each mission's briefing steps (`GetMissionDetails` returns 12/13: objectives with
  .step/.text, current step), difficulty's name (`ConvertMissionLevelString`) and place (return 21, associated
  component); offers send steps, difficulty name and time allowed. Mission cards open with a tap; TRACK on your
  missions. Seen in game: `VANTAGE|cmds|ok|loadfile`, so loadfile reads the inbox. Unchecked in game: track, steps, place. v12: offers and missions also send the faction's name (`GetFactionData(f, "name")`); texts the game can't find ("=ReadText1001-4000=") and empty place parts are dropped.
- **Fleet orders, v13** (2026-12-17, written but not yet seen in game): FLEET has an ORDERS button per ship (not the one
  you're aboard). The deck POSTs `/api/command` {verb 'order', id <ship code>, what}; Lua raises
  `AddUITriggeredEvent("VantageLink", what, code)` and the MD cue `Order` (event_ui_triggered) finds the ship by `idcode`
  and gives X4's own orders (ids from the game's `aiscripts/order.*.xml`): defend/attack = `AssignCommander` with
  `assignment.defence|attack` and commander `player.ship` (join my fleet); leave = `remove_object_commander` + default
  `Wait`; come = `MoveWait` to you; stop = `Wait`; patrol = `Patrol` its sector; explore `Explore`, offers `ExploreUpdate`,
  collect `CollectDropsInRadius`, fight `AttackInRange`, rescue `RescueInRange` around where it is. Answers
  `VANTAGE|ordered|<what>|<code>|ok|notfound|noship|self|unknown` (SSE `ordered`). `owned` lines add the current order's
  name, commander name and code, and aboard (1/0); FLEET's Doing column uses them. Seen in game (2026-12-17): the
  hand-over works (`ordered|defend|…|ok`), but a ship with no captain takes AssignCommander and sits on "Assign to new
  Commander" for good. v14 answers `nopilot` (checks `assignedpilot`) and adds has-captain (1/0) to `owned` lines;
  FLEET shows NO CAPTAIN. Order notes on a row last 2 minutes, then the live Doing column says it. Still unchecked: the
  other orders, and whether `cancel_all_orders` + immediate orders behave like the map's.
- **Plot a route, v15** (2026-12-17, written but not yet seen in game): TRADE has a ROUTE button by each buy/sell station
  and a route bar (CLEAR ROUTE). `/api/command` {verb 'route', id <station code> or 'none'}; Lua raises
  `AddUITriggeredEvent("VantageLink", "route", code)`; MD cue `Route` finds the station by `idcode` (all stations in the
  galaxy) and `raise_lua_event 'vantage.route'` with it; Lua calls `C.SetGuidance(id, UIPosRot 0)` as the map's
  "Plot course" (`menu.plotCourse`), `EndGuidance` for none. Answers `VANTAGE|routed|<code>|ok|<name>` or `notfound`
  (SSE `routed`). The Order cue skips control 'route'. First try answered `route|unknown`: the app had updated the link files while X4 was still running
  v13 (X4 loads extension Lua as it starts or loads a save). Now `status.linkRestart` (running `VANTAGE|lua|<n>`, also
  found in the log at start, below the installed content.xml version) shows a banner: load the save again or restart X4.
  Keep `out("lua", N` in vantage_link.lua equal to content.xml's version (a test checks). Unchecked: that SetGuidance works from an extension and that the
  raised event's param converts with ConvertIDTo64Bit.
- **Dropdowns without focus**: a non-focusable window can't open native `<select>` popups, so outside KEYS and
  Settings tapping one opens the deck's own `.pick-menu` list (ui/tabs.js). STATION shows one row per ware, like
  the game's trade screen (ship, sell offer, stock, BUY, buy offer, wants, SELL).
- **Splash** (2026-12-16): RL-Gaming splash on start (black, RL mark `ui/img/rl-mark.png` from the user's RL-WARS, "Gaming",
  2.2 s minimum); the Electron window's background is black so there's no flash.
- **Backlog (the user's requests):**
  - Read only, possible over the log link: active missions and objectives, mission offers.
  - Commands into the game: accepting missions (done, v11), fleet orders (v13), plotting routes to stations (v15). The log link
    can't carry these. Options are route B (named pipes, two-way), or the deck pressing keys and menus in game.
  - The rest of the settings screen (`design/Settings.dc.html`); an app icon; code signing.

## Hard rules

- **Write all code from scratch.**
  - Spooner Systems (the Star Citizen dash the user took ideas from) is "All rights reserved".
    Use the concept only: no code, assets or look.
  - X4-External-App is **GPL-3.0**. Don't copy its code. Talking to its game-side mod over HTTP is fine.
- **Use original names.** The app is "Vantage" / "RL-VANTAGE". Don't reuse Spooner's names or wording.
- **Credit Egosoft.** In-app About text: "unofficial, free, fan-made; not made or endorsed by Egosoft;
  X4: Foundations and its content belong to Egosoft GmbH".
- **Local only.** Nothing leaves the user's PC. Servers bind to 127.0.0.1 only. The one exception (the user's choice,
  2026-12-16): the desktop app's update check asks GitHub for the newest release. No telemetry, no user data, and
  it can be turned off in Settings. Also bug reports (Settings → Help), sent only when the player presses SEND:
  their words plus version and status, with the Windows user folder replaced by ~.

## Look (from the design)

- **Colours:**
  - Ground `#0B0F14`, panel `#111821`, border `#1F2A36`.
  - Text `#D7E0EA`, muted `#8D9BAA`.
  - Accent teal `#3DDBC3`, amber `#F2B33D`, red `#FF7A6B`, blue `#6CA8FF`.
- **Fonts:** Chakra Petch for headings and labels (uppercase, wide letter-spacing), Inter for body text,
  JetBrains Mono for numbers.
- **Accent choices:** named after X4 factions (Argon blue, Teladi green, Paranid violet, Split orange, Boron aqua,
  Terran white, Antigone gold), with Vantage teal as the default.

## Data sources

1. **Save files.** These work with no mods.
   - Profile: `Documents\Egosoft\X4\<number>\` (this PC's is in `CLAUDE.local.md`).
   - Saves: `save\*.xml.gz`, gzipped XML, 25–56 MB each. Stream-parse them; never load a whole save.
   - Format details are in `docs/research.md`.
2. **Live link.** This needs mods.
   - Two Nexus mods are needed: the X4-External-App game mod (Nexus mod 818) and djfhe's
     "Http client library for X4".
   - The mod sends JSON to **POST `/api/data`** on `127.0.0.1:8080`, and Vantage stands in for External App's server.
   - The port is set in the mod's `extensions\mycu_external_app\ui\config.lua`.
   - Neither mod is installed yet.
3. **Keybinds:** `inputmap.xml`, with backups `inputmap_1..3.xml`, in the profile folder.

## Machine paths

In `CLAUDE.local.md` (not committed): this PC's game folder, X4 profile and screens.

## Finding the game, profiles and saves (2026-12-16)

- `src/gamedata/locate.ts`: game from Steam (registry SteamPath + every library in libraryfolders.vdf), Windows'
  uninstall list (Steam app 392160, GOG, Egosoft), GOG's registry, then common folders on drives C–N. Profiles from
  wherever Windows keeps Documents (registry Shell Folders, also ~/Documents and ~/OneDrive/Documents); the one with
  the newest save is the default.
- Settings → GAME (`/api/game`): shows where each was found (auto / chosen / missing), lets the player choose a folder
  (Windows' folder picker in the app, a typed path in a browser) or go back to automatic, pick a profile when there are
  several, and pick a save (header only, via `peekSave`) or "always the newest". Stored in
  `%APPDATA%\rl-vantage\vantage-game.json` (`VANTAGE_GAME_CHOICES` overrides, for tests). Changing a folder restarts
  `DeckState`. The page opens Settings → Game by itself when the game or profile can't be found.

## Public (since 2026-12-16, v0.1.19)

- Licence chosen: © RL-Gaming, all rights reserved, source visible (`LICENSE`, `TERMS.md`, `PRIVACY.md`,
  shown on first start and in Settings → About). Write our own wording; never copy Spooner's.
- The repo went public with its full history (old commits hold this PC's paths and profile number; the history
  wasn't squashed). Squashing now would also mean re-tagging releases: only with the user's OK.
- Updates need no token (the token in Settings → Updates is optional, for posting bug reports); players without
  one report through OPEN ON GITHUB (needs a GitHub account).
- Update `PRIVACY.md`/`TERMS.md` dates and `TERMS_DATE` in `ui/settings.js` together when they change.

## Open questions

- **Standings:** the save only lists factions whose standing differs from the default, so some factions
  (for example Argon in save_003) don't appear. The -30..+30 formula (`uiStanding`) still needs checking against
  the in-game numbers.
- **Hull damage:** not read yet. Undamaged ships store no hull value, and it isn't known yet what a damaged one stores.
- **Live data route (the user wants it in the Vantage installer):** X4's Lua and Mission Director scripts can't open
  files or sockets on their own. Either way Vantage ships its own small game extension ("Vantage Link"); what it needs
  besides that:
  - A, **chosen and proven on 2026-12-16**:
    - Lines arrive every ~1.02 s (worst 1.05 s).
    - Ship name, hull, shield, speed and sector all work, and hostiles within 50 km come through with distance.
    - `.position` turned out to be zone-relative. v2 converts positions into the player's sector with `create_position`
      (still to confirm in game).
    - No extra mods needed. The probe extension is in `game-extension/vantage_link/`, installed with
    `npm run link -- install` and watched with `npm run link -- watch` (reader: `src/live/logtail.ts`).
    It writes `VANTAGE|…` lines to X4's log, which needs the Steam launch option `-logfile debuglog.txt`,
    and Vantage reads the log as it grows. This is unproven: test that the game flushes the log often enough.
  - B: SirNukes Mod Support APIs (Steam Workshop). Its named pipes connect straight to Vantage; Node can host a named
    pipe. Whether Vantage may bundle it depends on its licence, which hasn't been checked; until then the user subscribes on
    the Workshop themselves.
  - C: External App's mod plus djfhe's HTTP library. These are known to work, but probably carry no positions.
- **Live flight data:** it's unconfirmed whether External App's mod sends flight telemetry (speed, shields, target).
  Its Lua gatherer isn't in its GitHub repo, so check after installing the mod.
