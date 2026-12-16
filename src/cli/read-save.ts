// Reads an X4 save and prints what the deck would show.
//
//   npm run read-save                 newest save in your profile
//   npm run read-save -- save_003     a save by name
//   npm run read-save -- --list       list your saves
//   npm run read-save -- --json       print the result as JSON

import { join } from 'node:path';
import { Catalog } from '../gamedata/catalog.ts';
import { findGameDir, findProfileDir } from '../gamedata/locate.ts';
import { GameNames } from '../gamedata/names.ts';
import { listSaves, readSave } from '../save/reader.ts';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const pick = args.find((a) => !a.startsWith('--'));

const profile = await findProfileDir();
if (!profile) {
  console.error('No X4 profile found in Documents\\Egosoft\\X4. Set VANTAGE_X4_PROFILE to the folder.');
  process.exit(1);
}
const saves = await listSaves(join(profile, 'save'));

if (flags.has('--list')) {
  for (const s of saves) console.log(`${s.name.padEnd(14)} ${s.modified.toISOString().slice(0, 16).replace('T', ' ')}  ${(s.bytes / 1e6).toFixed(1)} MB`);
  process.exit(0);
}

const save = pick ? saves.find((s) => s.name.toLowerCase() === pick.toLowerCase()) : saves[0];
if (!save) {
  console.error(pick ? `No save called "${pick}". Try --list.` : 'No saves found.');
  process.exit(1);
}

const gameDir = await findGameDir();
let names: GameNames | undefined;
if (gameDir) {
  const t = performance.now();
  names = await GameNames.load(await Catalog.load(gameDir));
  if (!flags.has('--json')) console.log(`Game text loaded from ${gameDir} in ${Math.round(performance.now() - t)} ms`);
} else if (!flags.has('--json')) {
  console.log('X4 install not found: showing raw ids. Set VANTAGE_X4_GAME to the game folder.');
}

const s = await readSave(save.path, { names });

if (flags.has('--json')) {
  console.log(JSON.stringify(s, null, 2));
  process.exit(0);
}

const hours = Math.floor(s.playSeconds / 3600);
const mins = Math.floor((s.playSeconds % 3600) / 60);
console.log(`\n${s.file}  (read in ${(s.parseMs / 1000).toFixed(1)} s)`);
console.log(`Commander ${s.player.name} · ${s.player.money.toLocaleString('en-GB')} Cr · ${hours}h ${mins}m played`);
console.log(`In: ${s.player.location}  ·  game ${s.gameVersion} build ${s.gameBuild}  ·  saved ${s.savedAt?.toISOString().slice(0, 16).replace('T', ' ')}`);

console.log(`\nSTATIONS (${s.stations.length})`);
for (const st of s.stations) {
  console.log(`  ${(st.name || st.code).padEnd(18)} ${st.label.padEnd(16)} ${st.sector}`);
  for (const c of st.cargo.slice(0, 6)) console.log(`      ${c.name.padEnd(22)} ${c.amount.toLocaleString('en-GB')}`);
}

console.log(`\nSHIPS (${s.ships.length})`);
for (const sh of s.ships) {
  const you = sh.id === s.playerIn ? ' ← you' : '';
  const order = sh.status || '-';
  const docked = sh.dockedAtName ? ` · docked at ${sh.dockedAtName}` : '';
  const cargo = sh.cargo.map((c) => `${c.amount} ${c.name}`).join(', ');
  console.log(`  ${(sh.name || sh.code).padEnd(18)} ${sh.label.padEnd(28)} ${order.padEnd(12)} ${sh.sector}${docked}${you}`);
  if (cargo) console.log(`      cargo: ${cargo}`);
}

console.log(`\nSTANDINGS`);
for (const f of s.factions) console.log(`  ${f.name.padEnd(28)} ${(f.standing > 0 ? '+' : '') + f.standing}`);
