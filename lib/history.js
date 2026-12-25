// The list of finished games, and the score between the models.
// store: { all(), read(id), write(id, data), remove(id) }, each may return a promise.
import { Game } from './game.js';

const ID = /^[0-9TZ-]+$/;

function summary(id, s) {
  const illegal = color => s.plies.filter(p => p.color === color).reduce((n, p) => n + p.rejected.length, 0)
    + (/forfeits/.test(s.result.reason) && (s.result.score === '0-1' ? 'w' : 'b') === color ? s.pending.length : 0);
  const player = color => ({ label: s.players[color].label, via: s.players[color].via ?? 'cli', illegal: illegal(color) });
  return { id, date: s.date, moves: Math.ceil(s.plies.length / 2), white: player('w'), black: player('b'), ...s.result };
}

export function standings(games) {
  const table = new Map();
  for (const g of games) {
    const points = { '1-0': [1, 0], '0-1': [0, 1] }[g.score] ?? [0.5, 0.5];
    [g.white, g.black].forEach((p, i) => {
      const row = table.get(p.label) ?? { label: p.label, played: 0, won: 0, drawn: 0, lost: 0, points: 0, illegal: 0 };
      row.played++; row.points += points[i]; row.illegal += p.illegal;
      row[{ 1: 'won', 0.5: 'drawn', 0: 'lost' }[points[i]]]++;
      table.set(p.label, row);
    });
  }
  return [...table.values()].sort((a, b) => b.points - a.points || a.played - b.played || a.label.localeCompare(b.label));
}

export function createHistory(store) {
  let loading = null; // summaries by id, read once
  const load = () => loading ??= (async () => {
    const found = new Map();
    for (const s of await store.all()) {
      // One damaged file must not hide the other games.
      try { const g = Game.load(s); if (g.result) found.set(g.id, summary(g.id, s)); } catch (e) { console.error('Skipped a saved game:', e.message); }
    }
    return found;
  })().catch(e => { loading = null; throw e; });
  const known = async id => {
    if (!ID.test(String(id)) || !(await load()).has(id)) throw new Error('That game is not in the list');
  };
  return {
    async add(game) {
      const data = JSON.parse(JSON.stringify(game.save()));
      const games = await load();
      await store.write(game.id, data);
      games.set(game.id, summary(game.id, data));
    },
    // Adds later findings to a game that is still in the list.
    async update(game) {
      if ((await load()).has(game.id)) await store.write(game.id, JSON.parse(JSON.stringify({ ...game.save(), filed: true })));
    },
    async remove(id) { await known(id); await store.remove(id); (await load()).delete(id); },
    async open(id) { await known(id); return Game.load(await store.read(id)); },
    async list() {
      const games = [...(await load()).values()].sort((a, b) => b.date.localeCompare(a.date));
      return { games, standings: standings(games) };
    },
  };
}
