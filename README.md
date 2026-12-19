# Vantage · X4 command deck

**Vantage** (RL-VANTAGE) is a free second-screen command deck for **X4: Foundations**, made by
[RL-Gaming](https://rl-gaming.com) for the X4 community. Put it on a second monitor or a touch screen next
to the game.

> Unofficial, free, fan-made; not made or endorsed by Egosoft. X4: Foundations and its content belong to
> Egosoft GmbH.

> [!CAUTION]
> ## **WARNING: THIS WILL MAKE YOUR SAVE FILE SHOW AS MODIFIED**
> **Vantage adds its Vantage Link extension to X4 the first time it starts, and X4 then marks your saves as modified.**
>
> **Only continue if you are happy with this.**

## Install: 2 steps

### 1. Download and run the installer

**[⬇ Download Vantage-Setup.exe from the latest release](https://github.com/RL-Gaming/rl-vantage/releases/latest)**
(under **Assets**), and run it.

- **You only need the `Vantage-Setup-….exe` file.** The others on that page (`.blockmap`, `latest.yml`) are for
  Vantage's automatic updates: leave them.

- Windows may say it "protected your PC" (Vantage isn't signed yet): click **More info → Run anyway**.
- Vantage finds X4 and your saves by itself, and puts its small **Vantage Link** game extension into X4 for you.
- It updates itself from then on.

### 2. Add the launch option in Steam ⚠️ needed for live data

> **In Steam: right-click X4: Foundations → Properties → General → Launch options, and add:**
>
> ```
> -logfile debuglog.txt
> ```
>
> **Then start (or restart) X4 and load your game.** The badge at the top of Vantage turns **LIVE**.

Without this step, Vantage still shows your saves (map, fleet, empire, trade, factions, keys), but nothing live:
no ship, radar, nearby enemies, missions or station trading. Until it's done, Vantage shows a reminder at the
bottom of the screen.

**Problems?** Open **Settings → Game** in Vantage: the **LIVE DATA · VANTAGE LINK** card says whether the link is
in the game and whether X4 is writing its log.

## What it does

**Cockpit**
- Three panels side by side, each flipped with ‹ ›: your **ship** (speed, shield, hull, cargo), a **radar** at
  10/25/50 km, the nearest **enemies**, other ships **near you**, **fleet** danger and an **event log**.
- Banks of **touch keys** that press your own X4 key bindings: flight modes, boost, targets, weapon groups,
  docking, menus, quicksave. Hold keys stay down while touched; quickload needs a one-second hold.

**Map**
- **Galaxy**: every sector coloured by owner, gates and highways, your ships and stations, and red rings
  where enemies are near your things.
- **Sector**: stations (defence platforms included), gates you can tap to go through, your ships, and
  every ship nearby coloured **friend, neutral or enemy** by your standings, with 10/25/50 km rings.
- **3D**: the same sector in 3D you can orbit, pinch and pan with a finger, with **holograms** of ships and
  stations built from your own copy of the game. Ships glide between updates; it follows your ship.

**Fleet and Empire**
- Every ship you own: what it's doing, where, cargo, live hull and shield, and whether enemies are close.
- Your stations: modules by kind, storage, and enemies within 50 km.

**Trade**
- The best buy-low, sell-high runs from the trade offers in your save, with jumps, profit and filters
  (max jumps, near me, enemy stations, ware).

**Missions**
- Mission offers where you are, with **ACCEPT** right on the deck.
- Your missions: tap one to open the full briefing, reward, difficulty, time left, where it points and each
  objective step. **TRACK** makes any of them your active mission.

**Station**
- Docked at a station? See what it sells and buys, like the game's own trade screen, and **BUY** or **SELL**
  from the deck. Your hold and spacesuit inventory are listed beside it.

**Factions**
- Your standing with every faction.

**Keys**
- Every X4 binding, for keyboard, sticks, pads and mouse, searchable by action or key, with clashes flagged.
- Change them while X4 is closed: press the key, push the stick or move the axis you want. Your file is
  backed up before every change.
- Your controllers are listed with live axes, hat and buttons.

**Settings**
- Finds X4, your profile and saves by itself; you can pick a folder, a profile or a save yourself.
- **Look and layout**: accent colours named after X4's factions (plus Xenon red, Kha'ak pink and more), size,
  and which tabs, panels and key banks show.
- **Deck window**: which screen, stay on top, and leave X4 in front when you touch the deck.
- Updates itself, and has a bug report form in Help.

**Demo**
- While X4 isn't running, the deck plays a recorded session (badge **LIVE · DEMO**) and, left alone, shows
  each tab in turn. It stops the moment the game sends live data. Turn it off in Settings → Game.

## Screenshots

| | |
|---|---|
| ![Cockpit](docs/screenshots/cockpit.png) **Cockpit** | ![3D sector map](docs/screenshots/map-3d.png) **Map, 3D sector** |
| ![Missions](docs/screenshots/missions.png) **Missions** | ![Station](docs/screenshots/station.png) **Station** |
| ![Galaxy map](docs/screenshots/map-galaxy.png) **Map, galaxy** | ![Sector map](docs/screenshots/map-sector.png) **Map, sector** |
| ![Trade](docs/screenshots/trade.png) **Trade** | ![Factions](docs/screenshots/factions.png) **Factions** |
| ![Fleet](docs/screenshots/fleet.png) **Fleet** | ![Empire](docs/screenshots/empire.png) **Empire** |
| ![Keys](docs/screenshots/keys.png) **Keys** | ![Look and layout](docs/screenshots/settings-look.png) **Settings: look and layout** |

## Good to know

- If X4's Protected UI Mode stops the ACCEPT, TRACK, BUY and SELL buttons, the deck says how to allow them.
- Borderless X4 is the safest with a touch screen. In exclusive full screen, leave **Touching the deck leaves X4 in front**
  on (Settings → Deck window, on by default), so touching the deck doesn't minimise the game.

## Privacy

No accounts, no tracking. Vantage reads your saves and game files on your own computer only. The only
things that go online are the update check (can be turned off) and bug reports you choose to send.
Details: [PRIVACY.md](PRIVACY.md).

## Licence

Copyright © 2026 RL-Gaming. **All rights reserved.** The code is public so you can see what Vantage does;
you're free to download and use official releases, but not to copy, change or republish it without
permission. See [LICENSE](LICENSE) and [TERMS.md](TERMS.md).

## Reporting bugs

In Vantage: **Settings → Help → Report a bug**, or open an issue here.

## Building from source (for checking or testing fixes)

Node 24 or newer:

```
npm install
npm test
npm run app      # run the desktop app
npm run dist     # build the installer into out/
```
