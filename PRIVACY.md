# Vantage privacy policy

Last changed: 16 December 2026 · Applies to Vantage 0.1 and later · Made by RL-Gaming

Vantage is a companion app for X4: Foundations that runs on your own computer. It has no accounts, no
adverts and no tracking. This page says exactly what it reads, what it keeps, and the only two things
that ever go online.

## What Vantage reads, on your computer only

- **Your X4 saves** (`Documents\Egosoft\X4\<number>\save\`): ships, stations, sectors, trade offers,
  standings. Read only; Vantage never changes a save.
- **The game's own files** in your X4 install: names, the galaxy map, and ship and station models for the
  3D view. These are read while Vantage runs and never copied out of your computer or shipped with Vantage.
- **X4's log file** (`debuglog.txt`), if you start X4 with `-logfile debuglog.txt` and install the Vantage
  Link game extension. That's how live data (your ship, nearby ships, missions, the station you're docked at,
  your hold) reaches the deck.
- **Commands you send.** When you press ACCEPT, TRACK, BUY or SELL, Vantage writes that one command to
  `extensions\vantage_link\inbox.txt` (and `inbox.lua`) in your X4 folder for Vantage Link to carry out,
  and clears it once the game answers.
- **Your key bindings** (`inputmap.xml`), to show them, press them for you and change them when you ask.

All of this stays on your computer. Vantage's built-in server only answers your own computer
(127.0.0.1): nothing on your network or the internet can reach it.

## What Vantage keeps

- Its settings (screen, update choice and so on) in `%APPDATA%\rl-vantage\vantage-settings.json`.
- The X4 folders and save you chose in Settings → Game, in `%APPDATA%\rl-vantage\vantage-game.json`.
- A GitHub token, only if you paste one into Settings. It's stored encrypted for your Windows account
  and is only ever sent to GitHub.
- Backups of your key bindings, before each change, in `<your X4 profile>\vantage_backups\`.
- Bug reports you choose to save to a file, in `Documents\Vantage bug reports\`.

Uninstalling Vantage removes the app. Delete the folders above to remove everything else.

## What goes online

Only these two things, and nothing else:

1. **The update check** (you can turn it off in Settings → Updates). When Vantage starts, and when you
   press CHECK NOW, it asks GitHub for the newest release and downloads it if there's one. GitHub sees
   the request, like any web request: your IP address and that it's Vantage. No details about you, your
   computer or your game are sent.
2. **Bug reports, only when you press SEND** (Settings → Help). The report holds what you typed, plus
   Vantage's version, your Windows version, whether Vantage can find the game, your save and the live link,
   and a few deck settings. Your Windows username is removed from any file path. It's posted as an issue
   on https://github.com/RL-Gaming/rl-vantage, where anyone who can see that page can read it, so don't put
   personal details in it. Before sending you can see exactly what will go.

There is no analytics, no usage counting, no crash reporting in the background, and no data sold or shared.

## GitHub

Downloads, updates and bug reports go through GitHub, which has its own privacy statement:
https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement

## Children

Vantage collects no personal information from anyone, of any age.

## Changes and contact

If this policy changes, the new version comes with the Vantage update that changes it, and the date at
the top changes. Questions: https://rl-gaming.com
