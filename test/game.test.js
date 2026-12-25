import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../lib/game.js';
import { parseReply } from '../lib/cli.js';

const P = { white: { label: 'W' }, black: { label: 'B' } };
const make = (moves = '') => { const g = new Game(P); for (const m of moves.split(' ').filter(Boolean)) g.chess.move(m); return g; };
const at = fen => { const g = new Game(P); g.chess.load(fen); return g; };
const script = (...moves) => { const prompts = []; const f = async (_, p) => { prompts.push(p); const m = moves.shift(); if (m instanceof Error) throw m; return { move: m, comment: 'c' }; }; f.prompts = prompts; return f; };
const no = (g, m, why) => { const before = g.chess.fen(); const v = g.judge(m); assert.equal(v.ok, false, m); if (why) assert.match(v.why, why); assert.equal(g.chess.fen(), before); };
const yes = (g, m, san = m) => { const v = g.judge(m); assert.equal(v.ok, true, `${m}: ${v.why}`); assert.equal(v.move.san, san); };

test('accepts usual spellings', () => {
  yes(make(), 'e4'); yes(make(), '1. e4', 'e4'); yes(make(), 'e2e4', 'e4'); yes(make('e4'), '1...e5', 'e5');
  yes(make('e4 e5 Nf3 Nc6 Bc4 Bc5'), '0-0', 'O-O');
});
test('rejects illegal, empty, passing and nonsense moves', () => {
  const g = make();
  no(g, 'e5'); no(g, 'Nd2', /occupied/); no(g, 'Qh5'); no(g, '--', /Passing/); no(g, '', /No move/); no(g, null); no(g, 'resign', /notation/); no(g, 'O-O', /castle/);
  no(g, 'Ke2', /occupied/);
});
test('pins, check, castling through check', () => {
  no(at('4k3/8/8/8/4r3/8/4N3/4K3 w - - 0 1'), 'Nc3');
  no(at('4k3/8/8/8/4r3/8/8/R3K3 w - - 0 1'), 'Ra8', /in check/);
  no(at('3rk3/8/8/8/8/8/8/R3K3 w Q - 0 1'), 'O-O-O', /castle/);
});
test('en passant only immediately', () => {
  yes(make('e4 a6 e5 d5'), 'exd6'); no(make('e4 a6 e5 d5 h3 h6'), 'exd6');
});
test('promotion must name a piece; ambiguity is reported', () => {
  no(at('8/P6k/8/8/8/8/8/K7 w - - 0 1'), 'a8', /promote/); no(at('8/P6k/8/8/8/8/8/K7 w - - 0 1'), 'a7a8', /promote/);
  yes(at('8/P6k/8/8/8/8/8/K7 w - - 0 1'), 'a8=N');
  no(at('4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1'), 'Nd2', /ambiguous/); yes(at('4k3/8/8/8/8/5N2/8/1N2K3 w - - 0 1'), 'Nbd2');
});
test('one call plays exactly one turn, and retries are told why', async () => {
  const g = new Game(P); const ask = script('e5', 'e4', 'e5');
  await g.playTurn(ask);
  assert.equal(g.plies.length, 1); assert.equal(g.turn, 'b'); assert.equal(g.phase, 'ready');
  assert.equal(g.plies[0].rejected.length, 1); assert.match(ask.prompts[1], /rejected[\s\S]*"e5"/);
});
test('three illegal moves stall; retry and forfeit both work', async () => {
  const g = new Game(P); await g.playTurn(script('e5', 'e6', 'e7'));
  assert.equal(g.phase, 'stalled'); assert.equal(g.plies.length, 0);
  await g.playTurn(script('d4')); assert.equal(g.plies[0].rejected.length, 3); assert.equal(g.phase, 'ready');
  await g.playTurn(script('x', 'x', 'x')); g.forfeit(); assert.equal(g.result.score, '1-0');
});
test('technical failure is not an illegal move', async () => {
  const g = new Game(P); await g.playTurn(script(new Error('quota')));
  assert.equal(g.phase, 'ready'); assert.equal(g.error, 'quota'); assert.equal(g.pending.length, 0);
});
test('stop leaves the turn unplayed', async () => {
  const g = new Game(P);
  const t = g.playTurn((_, __, signal) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(new Error('aborted')))));
  await assert.rejects(g.playTurn(script('e4'))); g.stop(); await t;
  assert.equal(g.phase, 'ready'); assert.equal(g.plies.length, 0); assert.match(g.error, /Stopped/);
});
test('checkmate, stalemate, repetition after reload, undo, PGN', async () => {
  const g = new Game(P); for (const m of ['f3', 'e5', 'g4', 'Qh4']) await g.playTurn(script(m));
  assert.equal(g.phase, 'over'); assert.equal(g.result.score, '0-1'); assert.match(g.pgn(), /2\.\.\. Qh4# \{c\}\n0-1/);
  await assert.rejects(g.playTurn(script('a3')));
  g.undo(); assert.equal(g.phase, 'ready'); assert.equal(g.turn, 'b'); assert.equal(g.result, null);

  let r = new Game(P); for (const m of ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3']) await r.playTurn(script(m));
  r = Game.load(JSON.parse(JSON.stringify(r.save())));
  for (const m of ['Nf6', 'Ng1', 'Ng8']) await r.playTurn(script(m));
  assert.match(r.result.reason, /repetition/);

  const s = at('7k/8/5KQ1/8/8/8/8/8 w - - 0 1'); await s.playTurn(script('Qf7')); assert.match(s.result.reason, /stalemate/);
});
test('reads both CLI formats and surfaces errors', () => {
  const r = (o, code = 0) => ({ out: typeof o === 'string' ? o : JSON.stringify(o), err: '', code });
  assert.equal(parseReply('C', r({ is_error: false, structured_output: { move: 'e4', comment: '' } })).move, 'e4');
  assert.equal(parseReply('G', r({ status: 'SUCCESS', response: '```json\n{"move":"d4","comment":"x"}\n```' })).move, 'd4');
  assert.equal(parseReply('G', r({ status: 'SUCCESS', response: 'I resign' })).move, '');
  assert.throws(() => parseReply('C', r({ is_error: true, result: 'limit reached' }, 1)), /limit reached/);
  assert.throws(() => parseReply('G', r({ status: 'ERROR', error: 'bad model' }, 1)), /bad model/);
  assert.throws(() => parseReply('G', r('boom', 1)), /did not answer/);
});
