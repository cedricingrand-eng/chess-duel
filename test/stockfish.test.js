import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { Game } from '../lib/game.js';
import { createAnalyst, review, uci } from '../lib/analysis.js';
import { createController } from '../lib/controller.js';
import { analyse, parseSearch, play } from '../lib/stockfish.js';

const wait = ms => new Promise(r => setTimeout(r, ms));
const until = async f => { for (const end = Date.now() + 3000; !f(); await wait(2)) assert.ok(Date.now() < end, 'timeout'); };
const line = (score, best = 'e2e4') => `info depth 12 seldepth 9 multipv 1 score ${score} nodes 5 pv e2e4\nbestmove ${best}\n`;
const ply = (color, san, win, best = null) => ({ color, san, eval: { win, best } });

test('scores are turned to White\'s side', () => {
  assert.equal(parseSearch(line('cp 150'), true).text, '+1.5'); assert.equal(parseSearch(line('cp 150'), false).text, '-1.5');
  assert.equal(parseSearch(line('cp 0'), false).win, 50); assert.equal(parseSearch(line('cp -3'), true).text, '0.0');
  assert.deepEqual([parseSearch(line('mate 3'), false).text, parseSearch(line('mate 3'), false).win], ['-M3', 0]);
  assert.deepEqual([parseSearch(line('mate -2'), false).text, parseSearch(line('mate -2'), false).win], ['M2', 100]);
  const mated = parseSearch('info depth 0 score mate 0\nbestmove (none)\n', false); assert.deepEqual([mated.text, mated.win, mated.best], ['1-0', 100, null]);
  assert.equal(parseSearch(`info depth 9 score cp 40 nodes 1\ninfo depth 10 score cp 900 lowerbound nodes 2\nbestmove e2e4\n`, true).text, '+0.4');
  assert.throws(() => parseSearch('nothing', true));
});
test('moves are marked by what they cost their own player', () => {
  const r = review([ply('w', 'e4', 53, 'e5'), ply('b', 'f6', 65, 'd4'), ply('w', 'g4', 40), ply('b', 'h6', 41, 'a3'), ply('w', 'a3', 20)]);
  assert.deepEqual(r.map(x => x.mark), [null, 'mistake', 'blunder', null, null]); // the engine's own choice is never marked
  assert.equal(r[1].better, 'e5'); assert.equal(r[2].better, 'd4'); assert.ok(r[0].accuracy > 99 && r[2].accuracy < 40);
  assert.deepEqual(review([{ color: 'w', san: 'e4' }]), [null]);
});
test('the referee accepts Stockfish\'s way of writing castling, captures and promotion', () => {
  const g = new Game({ white: {}, black: {} });
  for (const m of ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'e1g1']) assert.ok(g.judge(m).ok, m);
  const p = new Game({ white: {}, black: {} }); p.chess.load('8/1P5k/8/8/8/8/8/K7 w - - 0 1');
  const { move } = p.judge('b7b8n'); assert.equal(move.san, 'b8=N'); assert.equal(uci({ ...move }), 'b7b8n');
});
test('analysis fills in every move, in batches, and survives a failure', async () => {
  let calls = 0, fail = true, changes = 0;
  const a = createAnalyst({ changed: () => { changes++; }, analyse: async list => { calls++; if (fail) throw new Error('gone'); return list.map(m => parseSearch(line('cp 20', m.length % 2 ? 'e7e5' : 'd2d4'), m.length % 2 === 0)); } });
  const g = new Game({ white: {}, black: {} });
  await g.playTurn(async () => ({ move: 'e4' }));
  for (let i = 0; i < 4; i++) for (const m of ['Nf6', 'Nf3', 'Ng8', 'Ng1'].slice(0, i === 3 ? 0 : 4)) if (g.phase !== 'over') await g.playTurn(async () => ({ move: m }));
  a.want(g); await until(() => a.error); assert.equal(a.error, 'gone'); assert.equal(calls, 1);
  fail = false; a.want(g); await until(() => g.plies.every(p => p.eval)); await wait(2);
  assert.equal(a.error, null); assert.equal(calls, 1 + Math.ceil(g.plies.length / 6)); assert.equal(changes, calls - 1); assert.equal(g.plies[0].eval.best, 'e5');
  assert.equal(g.phase, 'over'); assert.equal(g.plies.at(-1).eval.win, 50);
});
test('finished games keep their analysis, the AIs never see it, and older games get it when opened', async () => {
  const files = new Map(), prompts = [];
  const store = { all: () => [...files.values()], read: id => structuredClone(files.get(id)), write: (id, d) => { files.set(id, d); }, remove: id => { files.delete(id); } };
  const make = (saved, withEngine = true) => createController({ store, saved, write() {}, listModels: async () => ({ models: [{ id: 'a', label: 'A' }] }),
    ask: async (p, prompt) => { prompts.push(prompt); return { move: ['f3', 'e5', 'g4', 'Qh4#'][(prompts.length - 1) % 4], comment: '' }; },
    ...(withEngine && { analyse: async l => l.map(() => parseSearch(line('cp 77'), true)) }) });
  const c = make(); await c.act('new', { white: 'a', black: 'a', auto: true });
  await until(() => [...files.values()][0]?.plies.every(p => p.eval)); assert.ok(prompts.every(p => !/0\.8|eval|Stockfish/i.test(p)));
  const old = make(null, false); await old.act('new', { white: 'a', black: 'a', auto: true }); await until(() => files.size === 2);
  const id = [...files.keys()].at(-1); assert.ok(!files.get(id).plies[0].eval);
  const again = make(); await again.past(id); await until(() => files.get(id).plies.every(p => p.eval)); assert.equal((await again.past(id)).game.review.length, 4);
  await again.act('forget', { id }); await wait(5); assert.equal(files.size, 1); await assert.rejects(again.past(id));
});
test('the real engine: finds mates, holds its place in a queue, and plays legal moves at every level', { skip: !existsSync(new URL('../engine/stockfish', import.meta.url)) && 'not built' }, async () => {
  const players = await import('../lib/players.js');
  const found = await players.analyse([['f2f3', 'e7e5'], ['f2f3', 'e7e5', 'g2g4'], ['f2f3', 'e7e5', 'g2g4', 'd8h4'], ['e2e4']]);
  assert.equal(found[1].best, 'd8h4'); assert.equal(found[1].text, '-M1'); assert.equal(found[2].text, '0-1'); assert.ok(Math.abs(found[3].win - 53) < 6);
  for (const m of (await players.listModels()).models.filter(m => m.engine === 'stockfish').filter((_, i) => i % 3 === 0)) {
    const g = new Game({ white: m, black: m }); await g.playTurn(players.ask); await g.playTurn(players.ask); assert.equal(g.plies.length, 2, g.error); assert.equal(g.plies[1].rejected.length, 0);
  }
  const abort = new AbortController(), stopped = players.ask({ engine: 'stockfish', via: 'local', model: 'full' }, '', abort.signal, []); setTimeout(() => abort.abort(), 100); await assert.rejects(stopped);
});
