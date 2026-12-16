# Research notes

## X4 save file format (checked against the user's saves)

Saves are gzip XML. The first lines are small, so you can read the header without the whole file:

```xml
<savegame>
<info>
<save name="#010" date="1707269215"/>                       <!-- unix time -->
<game id="X4" version="800" build="572932" time="18150.745" start="x4ep1_gamestart_terran1" .../>
<player name="Raibu Hariken" location="{20004,10031}" money="214695"/>
<patches> ... DLC list ... </patches>
</info>
<universe>
<factions>
<faction id="player"> <relations> <relation faction="argon" relation="-0.032"/> ...
```

- **Play time:** `game/@time` is in seconds. 138562 s in save_003 is 38h 29m.
- **Owned ships:** lines with `<component ... owner="player" ... class="ship_s|ship_m|ship_l|ship_xl|ship_xs" macro="..." name="...">`.
  - The macro gives the type. For example, `ship_tel_l_miner_solid_01_b_macro` is a Teladi L solid miner.
- **Owned stations:** `class="station"`, for example `station_gen_factory_base_01_macro` (a factory) or
  `station_pla_headquarters_base_01_macro` (the HQ).
- **Faction relations:** raw values run from -1 to 1. The in-game UI shows -30 to +30 on a log scale. The design used
  `sign(r) * min(30, log10(|r|*1000+1)*10)`, which is a guess. Check it against the in-game numbers.
- **Reading method:** a line-by-line regex over the gzip stream worked fine for scanning (Python, a few seconds per 50 MB save).
  For real parsing, use a streaming XML parser.

### What the user's saves hold

- **save_003** (Feb 2025, build 538965): commander SkyRL, 4,203,209 Cr, 38h 29m.
  - Stations: "RL Hub" (factory) and an unnamed HQ.
  - 9 ships: 3 laser towers, 3 Paranid M solid miners, 1 Teladi L solid miner, 1 Paranid M container
    transport and 1 Teladi S fighter.
  - Ship names: Mr Beast, OG Miner, Miner-02, Miner-03, Reaper. Which name goes with which ship wasn't matched yet.
- **quicksave** (Aug 2025, v8.00): a new Terran start, "Raibu Hariken", 214,695 Cr, 2 ships and 1 station.
- 10 saves in total: autosave_01..03, quicksave, save_001..004 and save_010.

## X4-External-App (github.com/mycumycu/X4-External-App)

- **Licence:** GPL-3.0. Last push 2026-03-23. 73 stars.
- **How it works:** the External App game mod (Mission Director scripts plus Lua, from Nexus mod 818) uses djfhe's
  HTTP client library to `POST /api/data` to a Node/Express server on `127.0.0.1:8080`.
  - `APP_PORT` and `APP_HOST` can change the port and host. portfinder picks another port if 8080 is busy.
- **How the server stores data:** each POST is merged into the stored object.
  - `logbook` is deduplicated by `id`, and `transactionLog` by `entryid`.
  - It also keeps `time` (game time) and `updatePending`.
- **Frontend:** Vue 3. It polls `GET /api/data` every 1 s, with no websocket.
- **Widgets:** playerProfile, activeMission, missionOffers, logbook, factions, inventory, agents, currentResearch,
  transactionLog and playerGoals. playerGoals are typed in by the user.
- **Unknown:** the exact JSON keys the Lua side sends, because the mod isn't in the repo. Get them by installing the
  mod and logging a POST.
- **Alternative:** SirNukes' Mod Support APIs (named pipes) are a known route that other X4 tools use.

## Spooner Systems features to carry over (concept only)

- **Second screen:** fill the screen or a floating window, a choice of screen, pin on top, and a tray icon.
- **Deck lock:** stops accidental clicks.
- **Buttons that press the user's own keybinds,** only while the game is the window in front.
- **Alert banner over the game:** can't be clicked, and needs Borderless.
- **Auto switch:** changes tab to match what the player is doing.
- **Pop-out windows:** a tab or panel can open in its own window.
- **Settings:** saved as you go, with a search box.
- **DEMO / LIVE badge:** the deck runs a demo until data arrives.
