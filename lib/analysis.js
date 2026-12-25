// Judges every move of a game with Stockfish, in the background. The AIs that are playing never see any of it.
import { Chess } from 'chess.js';

const BATCH = 6;
const START = { win: 52, best: null }; // White's small advantage before the first move
export const uci = p => p.from + p.to + (p.san.match(/=([QRBN])/)?.[1].toLowerCase() ?? '');

function san(fen, move) {
  try { const m = move.match(/^(..)(..)(.?)$/); return new Chess(fen).move({ from: m[1], to: m[2], promotion: m[3] || undefined }).san; } catch { return null; }
}

// What each move did to its player's chances. The limits and the accuracy formula are the ones Lichess uses.
export function review(plies) {
  return plies.map((p, i) => {
    const before = i ? plies[i - 1].eval : START, after = p.eval;
    if (!before || !after) return null;
    const best = before.best;
    const lost = best === p.san ? 0 : Math.max(0, (before.win - after.win) * (p.color === 'w' ? 1 : -1));
    const mark = lost >= 15 ? 'blunder' : lost >= 10 ? 'mistake' : lost >= 5 ? 'inaccuracy' : null;
    return { mark, better: mark ? best : null, accuracy: Math.min(100, Math.max(0, 103.1668 * Math.exp(-0.04354 * lost) - 3.1669)) };
  });
}

// analyse(positions) resolves to one judgement per position; changed(game) is called whenever some have been added.
export function createAnalyst({ analyse, changed }) {
  let waiting = [], running = false, error = null;
  async function work() {
    running = true;
    try {
      while (waiting.length) {
        const g = waiting[0], todo = g.plies.filter(p => !p.eval).slice(0, BATCH);
        if (!todo.length) { waiting = waiting.filter(x => x !== g); continue; }
        const moves = g.plies.map(uci);
        const found = await analyse(todo.map(p => moves.slice(0, g.plies.indexOf(p) + 1)));
        todo.forEach((p, i) => {
          const drawn = p === g.plies.at(-1) && /^Draw/.test(g.result?.reason ?? '');
          p.eval = drawn ? { win: 50, text: '½-½', best: null, depth: 0 } : { ...found[i], best: found[i].best && san(p.fen, found[i].best) };
        });
        error = null;
        await changed(g);
      }
    } catch (e) { error = String(e?.message ?? e); waiting = []; } // tried again with the next move
    finally { running = false; }
  }
  return {
    get error() { return error; },
    want(g) {
      if (!analyse || !g.plies.some(p => !p.eval)) return;
      waiting = [g, ...waiting.filter(x => x !== g)];
      if (!running) work();
    },
  };
}
