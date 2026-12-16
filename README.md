# Vantage · X4 command deck

**Vantage** (RL-VANTAGE) is a free second-screen command deck for **X4: Foundations**, made by
[RL-Gaming](https://rl-gaming.com) for the X4 community. Put it on a second monitor or a touch screen next
to the game.

> Unofficial, free, fan-made; not made or endorsed by Egosoft. X4: Foundations and its content belong to
> Egosoft GmbH.

## What it does

- **Cockpit**: panels you flip through (ship, radar, enemies, ships near you, fleet danger, event log) and
  touch keys that press your own X4 key bindings: flight modes, boost, targets, weapon groups, docking,
  menus, quicksave.
- **Map**: the galaxy by owner, your ships and stations, enemies near them, and a 3D sector view with
  holograms built from your own copy of the game.
- **Fleet, Empire, Trade, Factions**: your ships and stations, the best trade runs from your save, and
  your standings.
- **Keys**: every X4 binding, searchable, and changeable while the game is closed (backed up first).

## Download

Get the newest `Vantage-Setup-<version>.exe` from
[Releases](https://github.com/RL-Gaming/rl-vantage/releases). Vantage updates itself after that.
Windows may warn about an unknown publisher the first time: choose **More info → Run anyway**.

For live data (your ship, nearby enemies), Vantage installs its small **Vantage Link** game extension,
and X4 needs the Steam launch option `-logfile debuglog.txt`. Saves work without either.

Run X4 in **borderless** mode for the touch keys: full screen X4 minimises when another window is clicked.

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
