// Mac app only: runs the game in the window and asks the app to do what a web page cannot.
import { createController } from '/lib/controller.js';
import { makePlayers } from '/lib/cli.js';

const call = (cmd, data = {}) => window.webkit.messageHandlers.chess.postMessage({ cmd, ...data });
let jobs = 0;

async function job(cmd, data, signal) {
  const id = ++jobs;
  const cancel = () => call('cancel', { id });
  signal?.addEventListener('abort', cancel);
  try { return await call(cmd, { id, ...data }); }
  finally { signal?.removeEventListener('abort', cancel); }
}
const run = (tool, args, { input = '', signal, timeout = 10 * 60_000, files = {}, answers = 0 } = {}) =>
  job('run', { tool, args, input, files, answers, timeout: timeout / 1000 }, signal);
// The app adds the key itself; this page never sees it.
const http = (engine, kind, { body = '', signal } = {}) => job('http', { engine, kind, body }, signal);

const stored = await call('load');
let saved = null;
try { saved = stored && JSON.parse(stored); } catch (e) { console.error(e); }
const store = {
  all: async () => (await call('games')).flatMap(t => { try { return [JSON.parse(t)]; } catch { return []; } }),
  read: async id => JSON.parse(await call('gameRead', { id })),
  write: (id, data) => call('gameWrite', { id, json: JSON.stringify(data, null, 1) }),
  remove: id => call('gameRemove', { id }),
};
const chess = createController({ store, ...makePlayers({ run, http, connections: () => call('connections') }), saved, write: data => call('save', { json: JSON.stringify(data, null, 1) }) });

const reads = { state: () => chess.state(), models: () => chess.models(), games: () => chess.games(), past: id => chess.past(id) };
// Copied through JSON, as a server would, so the page never holds on to the game's own data.
export async function api(path, body) {
  const [name, query] = path.split('?');
  const answer = await (reads[name]?.(new URLSearchParams(query).get('id')) ?? chess.act(name, body));
  return JSON.parse(JSON.stringify(answer));
}
export const refresh = () => chess.refresh();
export const openSettings = () => call('settings');
export const exportGame = async id => call('export', { pgn: await chess.pgn(id) });

let last = '';
export function menus(enabled) {
  const now = JSON.stringify(enabled);
  if (now !== last) { last = now; call('menus', { enabled }); }
}
