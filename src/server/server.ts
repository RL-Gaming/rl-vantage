// The deck's local web server. Binds to 127.0.0.1 only: nothing outside this PC can reach it.
//
//   GET /                 the deck page (ui/)
//   GET /vendor/three/…   three.js, from node_modules (for the 3D map)
//   GET /api/galaxy       sector layout, names, gates and highways
//   GET /api/save         the newest save, read
//   GET /api/trade        stations' buy and sell offers in sectors you know, from the save
//   GET /api/status       what is loaded and whether live data is flowing
//   GET /api/model/macro/<macro>    a ship's hologram mesh (see packMesh in gamedata/models.ts)
//   GET /api/model/station/<code>   a station's hologram, from its build plan in the save
//   GET /api/station/<code>         a station's rotation, macro and module macros from the save
//   GET /api/keys         your key bindings (inputmap.xml), whether X4 is running, and Vantage's backups
//   POST /api/press       {kind, id, mode: tap|down|up}: press that control's key in X4
//   POST /api/keys/edit   {kind, id, oldCode, newCode}: change a keyboard binding (only while X4 is closed)
//   POST /api/keys/restore {name}: put a backup back (only while X4 is closed)
//   GET /api/live         server-sent events: 'live' (a tick), 'fleet' (a scan of everything you own),
//                         'status', 'save', 'galaxy'
//
// Run with:  npm run deck   (VANTAGE_PORT changes the port, default 8765)

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The fleet orders Vantage Link v13 knows (the Order cue in game-extension/vantage_link/md/vantage_link.xml). */
const FLEET_ORDERS = ['defend', 'attack', 'leave', 'come', 'stop', 'patrol', 'explore', 'offers', 'collect', 'fight', 'rescue'];
import { DeckState } from './state.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const UI_DIR = join(ROOT, 'ui');
/** Libraries the page uses, served from node_modules so nothing loads from the web. */
const VENDOR: Record<string, string> = { three: join(ROOT, 'node_modules', 'three') };
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json'
};

/** POSTs must come from the deck's own page: same origin and JSON, so no other website can press keys or edit binds. */
function ownPage(req: IncomingMessage, port: number): boolean {
  const origin = req.headers.origin ?? '';
  return (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) && /^application\/json/.test(req.headers['content-type'] ?? '');
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let s = '';
  for await (const chunk of req) { s += chunk; if (s.length > 10000) throw new Error('too big'); }
  const v = JSON.parse(s || '{}');
  return v && typeof v === 'object' ? v : {};
}

const KINDS = new Set(['action', 'state', 'range']);

function json(res: ServerResponse, body: unknown, code = 200): void {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

export async function startDeckServer(port = Number(process.env.VANTAGE_PORT ?? 8765)) {
  const state = new DeckState();
  const clients = new Set<ServerResponse>();
  const send = (event: string, data: unknown) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of clients) c.write(msg);
  };
  state.on('live', (s) => send('live', s));
  state.on('fleet', (f) => send('fleet', f));
  state.on('status', () => send('status', state.status));
  state.on('save', () => send('save', {}));
  state.on('galaxy', () => send('galaxy', {}));
  for (const ev of ['missions', 'docked', 'hold', 'done', 'cmds', 'ordered', 'routed']) state.on(ev, (d) => send(ev, d));

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (url.pathname === '/api/galaxy') return json(res, state.galaxy);
      if (url.pathname === '/api/save') return json(res, state.savePayload());
      if (url.pathname === '/api/trade') return json(res, state.tradePayload());
      if (url.pathname === '/api/status') return json(res, state.status);
      if (url.pathname === '/api/game' && req.method === 'GET') return json(res, await state.gamePayload());
      // The licence, privacy policy and terms, shown in Settings → About and on first start.
      const legal = /^\/legal\/(license|privacy|terms)$/.exec(url.pathname);
      if (legal) {
        const text = await readFile(join(ROOT, { license: 'LICENSE', privacy: 'PRIVACY.md', terms: 'TERMS.md' }[legal[1]]!), 'utf8');
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(text);
      }
      if (url.pathname === '/api/keys' && req.method === 'GET') return state.keys ? json(res, await state.keys.payload()) : json(res, null, 404);
      if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        if (!ownPage(req, port)) return json(res, { result: 'forbidden' }, 403);
        const b = await readBody(req);
        // Settings → Game: folders and save. Works before any profile is found (that's when it's needed most).
        if (url.pathname === '/api/game') {
          const patch: Record<string, string | null> = {};
          for (const k of ['gameDir', 'profileDir', 'save']) if (k in b) patch[k] = b[k] == null ? null : String(b[k]).trim();
          if ('demo' in b) (patch as Record<string, unknown>).demo = Boolean(b.demo);
          return json(res, { result: await state.setGame(patch) });
        }
        // Settings → Game: put Vantage Link into the game (or update it).
        // 'skip' is NOT NOW: don't ask again.
        if (url.pathname === '/api/link' && b.action === 'skip') { await state.linkAnswered(); return json(res, { result: 'ok' }); }
        if (url.pathname === '/api/link') return json(res, { result: b.action === 'install' ? await state.installLink() : 'bad' });
        // Commands into the game (Vantage Link v8): accept a mission offer; buy or sell at the station you're docked at;
        // (v11) track one of your missions (make it the active one; id "none" clears it).
        // (v13) a fleet order: id is the ship's code ("ABC-123"), what the order (FLEET_ORDERS).
        if (url.pathname === '/api/command' && b.verb === 'order') {
          const code = String(b.id ?? ''), what = String(b.what ?? '');
          if (!/^[0-9A-Za-z-]{1,20}$/.test(code) || !FLEET_ORDERS.includes(what)) return json(res, { result: 'bad' }, 400);
          const seq = await state.command('order', code, what);
          return json(res, seq === 'blocked' ? { result: 'blocked' } : seq ? { result: 'sent', seq } : { result: 'notlive' });
        }
        // (v15) plot a route (guidance) to a station by its code; "none" ends it.
        if (url.pathname === '/api/command' && b.verb === 'route') {
          const code = String(b.id ?? '');
          if (!/^[0-9A-Za-z-]{1,20}$/.test(code)) return json(res, { result: 'bad' }, 400);
          const seq = await state.command('route', code);
          return json(res, seq === 'blocked' ? { result: 'blocked' } : seq ? { result: 'sent', seq } : { result: 'notlive' });
        }
        if (url.pathname === '/api/command') {
          const verb = String(b.verb ?? ''), a = String(b.id ?? ''), amount = Math.floor(Number(b.amount ?? 0));
          if (!['accept', 'buy', 'sell', 'track'].includes(verb) || !/^[0-9A-Za-z: ]{1,40}$/.test(a)) return json(res, { result: 'bad' }, 400);
          if ((verb === 'buy' || verb === 'sell') && !(amount > 0 && amount < 1e7)) return json(res, { result: 'bad' }, 400);
          const seq = await state.command(verb as 'accept', a, verb === 'buy' || verb === 'sell' ? String(amount) : '');
          return json(res, seq === 'blocked' ? { result: 'blocked' } : seq ? { result: 'sent', seq } : { result: 'notlive' });
        }
        if (!state.keys) return json(res, { result: 'noprofile' }, 404);
        if (url.pathname === '/api/focus-game') return json(res, { result: await state.keys.focusGame() });
        if (url.pathname === '/api/mouse-home') return json(res, { result: await state.keys.mouseHome() });
        const kind = String(b.kind ?? ''), id = String(b.id ?? '');
        if (url.pathname === '/api/press') {
          const mode = b.mode === 'down' || b.mode === 'up' ? b.mode : 'tap';
          if (!KINDS.has(kind) || !/^INPUT_[A-Z0-9_]+$/.test(id)) return json(res, { result: 'bad' }, 400);
          return json(res, { result: await state.keys.press(kind as 'action', id, mode) });
        }
        if (url.pathname === '/api/keys/edit') {
          if (!KINDS.has(kind)) return json(res, { result: 'bad' }, 400);
          try {
            const opt = (v: unknown) => (v == null || v === '' ? undefined : String(v));
            return json(res, { result: await state.keys.edit({
              kind: kind as 'action', id, oldCode: b.oldCode ? String(b.oldCode) : null, newCode: b.newCode ? String(b.newCode) : null,
              oldSource: opt(b.oldSource), source: opt(b.source), oldSgn: opt(b.oldSgn) ?? null, sgn: opt(b.sgn) ?? null
            }) });
          } catch (e) { return json(res, { result: 'bad', message: (e as Error).message }, 400); }
        }
        if (url.pathname === '/api/keys/restore') return json(res, { result: await state.keys.restore(String(b.name ?? '')) });
        return json(res, { result: 'unknown' }, 404);
      }
      // Holograms, built from the player's own game files (never stored in or shipped with Vantage).
      const model = /^\/api\/model\/(macro|station)\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (model) {
        const body = model[1] === 'macro' ? await state.macroModel(model[2]) : await state.stationModel(model[2]);
        if (!body) { res.writeHead(404, { 'cache-control': 'no-store' }); return res.end(); }
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': model[1] === 'macro' ? 'max-age=3600' : 'no-store' });
        return res.end(body);
      }
      const info = /^\/api\/station\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (info) return json(res, state.stationInfo(info[1]));
      if (url.pathname === '/api/live') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`event: status\ndata: ${JSON.stringify(state.status)}\n\n`);
        if (state.live) res.write(`event: live\ndata: ${JSON.stringify(state.live)}\n\n`);
        if (state.fleet) res.write(`event: fleet\ndata: ${JSON.stringify(state.fleet)}\n\n`);
        for (const ev of ['missions', 'docked', 'hold', 'cmds'] as const) if (state[ev]) res.write(`event: ${ev}\ndata: ${JSON.stringify(state[ev])}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      // Static files from ui/ (or /vendor/<lib>/ from node_modules), never outside them.
      let base = UI_DIR;
      let path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      const vendor = /^\/vendor\/([a-z0-9-]+)(\/.*)$/.exec(path);
      if (vendor) {
        base = VENDOR[vendor[1]] ?? '';
        path = vendor[2];
        if (!base) { res.writeHead(404); return res.end(); }
      }
      const rel = normalize(path).replace(/^([/\\])+/, '');
      if (rel.startsWith('..')) { res.writeHead(403); return res.end(); }
      const body = await readFile(join(base, rel));
      res.writeHead(200, { 'content-type': TYPES[extname(rel).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject); // e.g. EADDRINUSE: another deck already runs on this port
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  void state.start().catch((err) => console.error('Deck failed to start:', err));
  return { server, state, url: `http://127.0.0.1:${port}/` };
}

// Started directly: run the server and say where it is.
if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === normalize(process.argv[1]).toLowerCase()) {
  const { url, state } = await startDeckServer();
  console.log(`Vantage deck running at ${url}`);
  state.on('status', () => console.log(`  save: ${state.status.save} ${state.status.saveFile ?? ''} · live: ${state.status.live}`));
}
