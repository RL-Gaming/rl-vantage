// Vantage Link: install the game extension and watch its live data.
//
//   npm run link -- install     copy the extension into X4's extensions folder
//   npm run link -- uninstall   remove it
//   npm run link -- status      is it installed, is the log there
//   npm run link -- watch       print live data as the game writes it, with update timing

import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { findGameDir, findProfileDir } from '../gamedata/locate.ts';
import { installLink, LAUNCH_OPTION, linkStatus, logPath, uninstallLink } from '../install/link.ts';
import { LogTail, type LinkLine } from '../live/logtail.ts';

const cmd = process.argv[2] ?? 'status';
/** The game writes lengths like "1234.56m": keep the number. */
const num = (s: string | undefined) => parseFloat(s ?? '');
const km = (s: string | undefined) => (num(s) / 1000).toFixed(1);
const gameDir = await findGameDir();
const profile = await findProfileDir();
if (!gameDir) { console.error('X4 install not found. Set VANTAGE_X4_GAME.'); process.exit(1); }
if (!profile) { console.error('X4 profile not found. Set VANTAGE_X4_PROFILE.'); process.exit(1); }
const log = logPath(profile);

if (cmd === 'install') {
  const dest = await installLink(gameDir);
  console.log(`Installed Vantage Link to ${dest}`);
  console.log(`Next: in Steam, right-click X4: Foundations > Properties > Launch options, add:  ${LAUNCH_OPTION}`);
  console.log('Then start (or restart) the game and fly a ship.');
} else if (cmd === 'uninstall') {
  await uninstallLink(gameDir);
  console.log('Removed Vantage Link. You can also take the launch option out of Steam.');
} else if (cmd === 'status') {
  const s = await linkStatus(gameDir);
  console.log(`Extension: ${s.installed ? `installed (v${s.installedVersion})${s.outdated ? `, Vantage has v${s.bundledVersion}: run install` : ''}` : 'not installed'}`);
  if (existsSync(log)) {
    const st = await stat(log);
    console.log(`Game log: ${log} (${(st.size / 1024).toFixed(0)} KB, written ${st.mtime.toLocaleTimeString()})`);
  } else console.log(`Game log: none yet. Add the launch option ${LAUNCH_OPTION} and start the game.`);
} else if (cmd === 'watch') {
  console.log(`Watching ${log}  (Ctrl+C to stop)`);
  let lastTick = 0;
  const gaps: number[] = [];
  let missingSaid = false;
  const tail = new LogTail(log, { fromEnd: true });
  tail.on('missing', () => { if (!missingSaid) { console.log(`No log yet. Start X4 with ${LAUNCH_OPTION}.`); missingSaid = true; } });
  tail.on('reset', () => console.log('— the game restarted —'));
  tail.on('line', (l: LinkLine) => {
    missingSaid = false;
    if (l.kind === 'tick') {
      if (lastTick) {
        gaps.push(l.at - lastTick);
        if (gaps.length > 20) gaps.shift();
      }
      lastTick = l.at;
      const avg = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : 0;
      const worst = gaps.length ? Math.max(...gaps) : 0;
      console.log(`\n[tick ${l.fields[1]}] game time ${Number(l.fields[0]).toFixed(1)} s · arrives every ${avg} ms (worst ${worst} ms)`);
    } else if (l.kind === 'ship') {
      const [name, hull, shield, speed, sector, x, z] = l.fields;
      console.log(`  YOU   ${name} · hull ${hull}% · shield ${shield}% · ${Math.round(num(speed))} m/s · ${sector} · at ${km(x)}, ${km(z)} km`);
    } else if (l.kind === 'hostile') {
      const [name, owner, dist, cls, x, z] = l.fields;
      console.log(`  ENEMY ${name} (${owner}, ${cls}) · ${km(dist)} km away · at ${km(x)}, ${km(z)} km`);
    } else console.log(`  ${l.kind}: ${l.fields.join(' | ')}`);
  });
  tail.on('note', (l: string) => console.log(`  (game) ${l}`));
  tail.start();
} else {
  console.error(`Unknown command "${cmd}". Use install, uninstall, status or watch.`);
  process.exit(1);
}
