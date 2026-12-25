import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createController } from '../lib/controller.js';

const models = [{ id: 'a', label: 'A', engine: 'claude' }, { id: 'b', label: 'B', engine: 'gemini' }];
const wait = ms => new Promise(r => setTimeout(r, ms));
const memory = (files = new Map()) => ({ files, all: () => [...files.values()], read: id => files.get(id), write: (id, d) => { files.set(id, d); }, remove: id => { files.delete(id); } });
function make(replies, opts = {}) {
  const log = { calls: 0, busy: 0, most: 0, saved: null };
  const store = opts.store ?? memory();
  const c = createController({
    store,
    listModels: async () => ({ models }), write: d => { log.saved = JSON.parse(JSON.stringify(d)); }, retryDelays: [5, 5],
    ask: async (p, prompt, signal) => {
      log.calls++; log.most = Math.max(log.most, ++log.busy);
      try {
        await wait(opts.ms ?? 1); if (signal.aborted) throw new Error('aborted');
        const r = typeof replies === 'function' ? replies(prompt) : replies.shift();
        if (r instanceof Error) throw r;
        return { move: r, comment: 'c' };
      } finally { log.busy--; }
    }, ...opts,
  });
  return { c, log, store, g: () => c.state().game };
}
const done = async (t, f, ms = 3000) => { for (const end = Date.now() + ms; !f(); await wait(2)) assert.ok(Date.now() < end, 'timeout ' + JSON.stringify(t.g())); };
const start = (t, extra) => t.c.act('new', { white: 'a', black: 'b', auto: true, ...extra });
const mate = ['f3', 'e5', 'g4', 'Qh4#'];

test('plays to checkmate without any clicks, and saves the result', async () => {
  const t = make([...mate]); await start(t); await done(t, () => t.g().phase === 'over'); await wait(5);
  assert.equal(t.g().result.score, '0-1'); assert.equal(t.g().auto, false); assert.equal(t.log.calls, 4); assert.equal(t.log.saved.result.score, '0-1');
  await assert.rejects(t.c.act('auto'), /over/);
});
test('without auto-play, nothing moves by itself', async () => {
  const t = make([...mate]); await start(t, { auto: false }); await wait(20); assert.equal(t.log.calls, 0);
  await t.c.act('next'); await wait(30); assert.equal(t.g().plies.length, 1);
});
test('can be switched on mid-turn, and never plays two turns at once', async () => {
  const t = make([...mate], { ms: 10 }); await start(t, { auto: false }); await t.c.act('next');
  await t.c.act('auto'); await t.c.act('pause'); await t.c.act('auto'); await t.c.act('next'); await t.c.act('auto');
  await done(t, () => t.g().phase === 'over'); assert.equal(t.log.most, 1); assert.equal(t.log.calls, 4);
});
test('three illegal moves lose the game, with the retries before that', async () => {
  const t = make(['e5', 'e4', 'Ke7', 'Ke7', 'Ke7']); await start(t); await done(t, () => t.g().phase === 'over');
  assert.equal(t.g().result.score, '1-0'); assert.match(t.g().result.reason, /Black forfeits/); assert.equal(t.g().plies[0].rejected.length, 1);
});
test('auto-play on a paused illegal turn gives another chance first', async () => {
  const t = make(['x', 'x', 'x', ...mate]); await start(t, { auto: false }); await t.c.act('next'); await done(t, () => t.g().phase === 'stalled');
  await t.c.act('auto'); await done(t, () => t.g().phase === 'over'); assert.equal(t.g().result.score, '0-1');
});
test('retries a hiccup, then pauses on a lasting fault without a forfeit', async () => {
  const ok = make([new Error('net'), 'f3', new Error('net'), new Error('net'), 'e5', 'g4', 'Qh4#']); await start(ok);
  await done(ok, () => ok.g().phase === 'over'); assert.equal(ok.g().plies.length, 4);
  const bad = make(() => new Error('limit reached')); await start(bad); await done(bad, () => !bad.g().auto);
  assert.equal(bad.log.calls, 3); assert.match(bad.g().error, /^Auto-play paused. limit reached$/); assert.equal(bad.g().result, null); assert.equal(bad.g().phase, 'ready');
});
test('pause finishes the move; stop does not; take back needs a pause', async () => {
  const p = make([...mate], { ms: 15 }); await start(p); await wait(4); await assert.rejects(p.c.act('undo'), /Pause/);
  await p.c.act('pause'); await wait(50); assert.equal(p.g().plies.length, 1); assert.equal(p.log.calls, 1);
  const s = make([...mate], { ms: 15 }); await start(s); await wait(4); await s.c.act('stop'); await wait(50); assert.equal(s.g().plies.length, 0); assert.equal(s.g().phase, 'ready');
});
test('a new game ends the old auto-play', async () => {
  const t = make([...mate, 'a3'], { ms: 5 }); await start(t); await wait(2); await start(t, { auto: false }); const n = t.log.calls; await wait(40);
  assert.equal(t.log.calls, n); assert.equal(t.g().plies.length, 0); assert.equal(t.g().auto, false);
});
test('a reopened game does not play on by itself', async () => {
  const t = make([...mate], { ms: 5 }); await start(t); await wait(8);
  const again = make([...mate], { saved: t.log.saved }); await wait(20); assert.equal(again.g().auto, false); assert.equal(again.log.calls, 0); await t.c.act('stop');
});

test('finished games are listed, scored, and can be opened again', async () => {
  const t = make([...mate, 'e5', 'e4', 'Ke7', 'Ke7', 'Ke7']);
  await start(t); await done(t, () => t.g().phase === 'over'); await wait(5);
  await start(t, { white: 'b', black: 'a' }); await done(t, () => t.g().phase === 'over'); await wait(5);
  const { games, standings } = await t.c.games();
  assert.equal(games.length, 2); assert.equal(games[1].score, '0-1'); assert.equal(games[1].moves, 2); assert.match(games[0].reason, /forfeits/);
  assert.equal(games[0].white.illegal, 1); assert.equal(games[0].black.illegal, 3);
  assert.deepEqual(standings.map(r => [r.label, r.played, r.won, r.lost, r.points]), [['B', 2, 2, 0, 2], ['A', 2, 0, 2, 0]]);
  const { game } = await t.c.past(games[1].id); assert.equal(game.plies.length, 4); assert.equal(game.result.score, '0-1');
  assert.match(await t.c.pgn(games[1].id), /Qh4#/); assert.equal(t.g().id, games[0].id);
});
test('a draw is half a point each', async () => {
  const t = make(['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8']); await start(t); await done(t, () => t.g().phase === 'over'); await wait(5);
  assert.deepEqual((await t.c.games()).standings.map(r => [r.drawn, r.points]), [[1, 0.5], [1, 0.5]]);
});
test('take back removes the result; deleting stays deleted after a restart', async () => {
  const t = make([...mate, 'Qh4#']); await start(t); await done(t, () => t.g().phase === 'over'); await wait(5);
  await t.c.act('undo'); assert.equal((await t.c.games()).games.length, 0); assert.equal(t.store.files.size, 0);
  await t.c.act('next'); await done(t, () => t.g().phase === 'over'); await wait(5); assert.equal((await t.c.games()).games.length, 1);
  await t.c.act('forget', { id: t.g().id }); const again = make([], { saved: t.log.saved, store: t.store }); await wait(5);
  assert.equal((await again.c.games()).games.length, 0);
});
test('a game finished before the list existed is added; unfinished ones are not', async () => {
  const t = make([...mate]); await start(t); await done(t, () => t.g().phase === 'over'); await wait(5);
  const { filed, ...old } = t.log.saved; const again = make([], { saved: old }); await wait(5); assert.equal((await again.c.games()).games.length, 1);
  const half = make([], { saved: { ...old, plies: old.plies.slice(0, 2), phase: 'ready', result: null } }); await wait(5); assert.equal((await half.c.games()).games.length, 0);
});
test('unknown or hostile ids are refused, and a damaged file is skipped', async () => {
  const t = make([...mate], { store: memory(new Map([['x', { broken: true }]])) }); await start(t); await done(t, () => t.g().phase === 'over'); await wait(5);
  assert.equal((await t.c.games()).games.length, 1);
  for (const id of ['../current', 'x', '', undefined, '2020-01-01T00-00-00-000Z']) { await assert.rejects(t.c.past(id)); await assert.rejects(t.c.act('forget', { id })); }
});
