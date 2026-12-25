import { createServer } from 'node:http';
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createController } from './lib/controller.js';
import { analyse, ask, listModels } from './lib/players.js';

const root = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 5210;
const saveFile = join(root, 'data', 'current.json');
const STATIC = {
  '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'],
};

let saved = null;
try { saved = JSON.parse(readFileSync(saveFile, 'utf8')); }
catch (e) { if (e.code !== 'ENOENT') console.error('Could not read the saved game:', e.message); }

function writeJson(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 1));
  renameSync(`${file}.tmp`, file);
}
const folder = join(root, 'data', 'games');
const file = id => join(folder, `${id}.json`); // ids are checked in history.js
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const store = {
  all() {
    mkdirSync(folder, { recursive: true });
    return readdirSync(folder).filter(f => f.endsWith('.json')).flatMap(f => {
      try { return [read(join(folder, f))]; } catch (e) { console.error(`Skipped ${f}:`, e.message); return []; }
    });
  },
  read: id => read(file(id)),
  write: (id, data) => writeJson(file(id), data),
  remove: id => unlinkSync(file(id)),
};
const chess = createController({ ask, listModels, analyse, write: data => writeJson(saveFile, data), saved, store });

const server = createServer(async (req, res) => {
  const send = (code, body, type = 'application/json', extra = {}) => {
    res.writeHead(code, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', ...extra });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  try {
    // Only this Mac's own page may talk to the server; other websites must not be able to spend the user's quota.
    const hosts = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
    if (!hosts.includes(req.headers.host)) return send(403, { error: 'Forbidden' });
    const { pathname: path, searchParams } = new URL(req.url, `http://localhost:${PORT}`);
    const id = searchParams.get('id');

    if (req.method === 'GET') {
      if (STATIC[path]) return send(200, readFileSync(join(root, 'public', STATIC[path][0])), STATIC[path][1]);
      if (path === '/api/state') return send(200, chess.state());
      if (path === '/api/models') return send(200, await chess.models());
      if (path === '/api/games') return send(200, await chess.games());
      if (path === '/api/past') return send(200, await chess.past(id));
      if (path === '/api/pgn') return send(200, await chess.pgn(id), 'application/x-chess-pgn', { 'Content-Disposition': 'attachment; filename="chess-duel.pgn"' });
      return send(404, { error: 'Not found' });
    }
    const action = path.startsWith('/api/') ? path.slice(5) : '';
    if (req.method !== 'POST' || !chess.has(action)) return send(404, { error: 'Not found' });
    const origin = req.headers.origin;
    if ((origin && !hosts.includes(origin.replace('http://', ''))) || !req.headers['content-type']?.startsWith('application/json')) {
      return send(403, { error: 'Forbidden' });
    }
    let body = '';
    for await (const chunk of req) { body += chunk; if (body.length > 10_000) return send(413, { error: 'Too large' }); }
    send(200, await chess.act(action, JSON.parse(body || '{}')));
  } catch (e) { send(400, { error: e.message }); }
});
server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Chess Duel may already be running.` : e.message);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => console.log(`Chess Duel is running at http://localhost:${PORT}`));
