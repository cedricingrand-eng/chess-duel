// Shared by random-1..4.test.js, which node runs side by side: 10 random games each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../lib/game.js';

export function randomGames(seed) {
  test(`random games (seed ${seed}): every legal move is accepted, everything else is refused`, () => {
    const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const squares = [...'abcdefgh'].flatMap(f => [...'12345678'].map(r => f + r));
    let accepted = 0, refused = 0;
    for (let n = 0; n < 10; n++) {
      const g = new Game({ white: { label: 'W' }, black: { label: 'B' } });
      for (let ply = 0; ply < 120 && !g.chess.isGameOver(); ply++) {
        const all = g.chess.moves({ verbose: true });
        for (const m of all.slice(0, 6)) for (const t of [m.san, m.lan]) {
          const v = g.judge(t);
          assert.ok(v.ok && v.move.san === m.san, `${t}: ${v.why}`);
          g.chess.undo(); accepted++;
        }
        const lans = new Set(all.map(m => m.from + m.to));
        for (let i = 0; i < 6; i++) {
          const t = squares[rnd(64)] + squares[rnd(64)];
          if (lans.has(t)) continue;
          const before = g.chess.fen();
          assert.equal(g.judge(t).ok, false, t);
          assert.equal(g.chess.fen(), before); refused++;
        }
        g.chess.move(all[rnd(all.length)].san);
      }
    }
    assert.ok(accepted > 2500 && refused > 2500, `${accepted} ${refused}`);
  });
}
