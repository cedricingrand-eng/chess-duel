// The referee. Owns the position, decides what is legal, and runs one turn at a time.
import { Chess } from 'chess.js';
import { review, uci } from './analysis.js';

export const MAX_ATTEMPTS = 3;
const NAMES = { w: 'White', b: 'Black' };
const PIECES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

// Does the move the library played match what was actually written?
function sameMove(text, move) {
  const t = text.replace(/[+#!?]+$/, '');
  const castle = t.match(/^O-O(-O)?$/i);
  if (castle) return move.san.replace(/[+#]$/, '') === (castle[1] ? 'O-O-O' : 'O-O');
  const m = t.match(/^([KQRBNP])?([a-h])?([1-8])?[x-]?([a-h][1-8])=?([QRBNqrbn])?$/);
  if (!m) return false;
  const [, piece, file, rank, to, promo] = m;
  return to === move.to && (promo?.toLowerCase() ?? undefined) === move.promotion
    && (!file || file === move.from[0]) && (!rank || rank === move.from[1])
    && (piece ? piece.toLowerCase() === move.piece : (move.piece === 'p' || !!(file && rank)));
}

export class Game {
  constructor({ white, black, showLegal = false, date = new Date().toISOString() }) {
    this.players = { w: white, b: black };
    this.showLegal = showLegal;
    this.date = date;
    this.filed = false;     // already in the list of finished games
    this.chess = new Chess();
    this.plies = [];        // { san, from, to, fen, color, comment, seconds, rejected: [...] }
    this.pending = [];      // illegal attempts in the turn being played
    this.phase = 'ready';   // ready | thinking | stalled | over
    this.result = null;     // { score, reason }
    this.error = null;
    this.thinkingSince = null;
    this.abort = null;
  }

  get id() { return this.date.replace(/[:.]/g, '-'); }
  get turn() { return this.chess.turn(); }

  // Returns { ok, move } or { ok: false, why }. Never throws, never changes the position on failure.
  judge(text) {
    const raw = String(text ?? '').trim();
    const san = raw.replace(/^\d+\s*\.(\.\.)?\s*/, '').replace(/0-0-0/g, 'O-O-O').replace(/0-0/g, 'O-O')
      .replace(/\s*e\.?p\.?$/i, '').trim();
    if (!san) return { ok: false, why: 'No move was given.' };
    // chess.js accepts "--" as a pass. Passing is not legal in chess.
    if (/^-+$/.test(san)) return { ok: false, why: 'Passing is not allowed.' };
    let move;
    try { move = this.chess.move(san, { strict: false }); } catch { return { ok: false, why: this.explain(san) }; }
    // The library is forgiving and can fill in gaps, such as the promotion piece. The referee must not.
    if (!sameMove(san, move)) {
      this.chess.undo();
      return { ok: false, why: this.explain(san) };
    }
    return { ok: true, move };
  }

  explain(san) {
    const side = NAMES[this.turn];
    const clean = san.replace(/[+#!?]+$/, '');
    const uci = clean.match(/^([a-h][1-8])-?([a-h][1-8])[qrbn]?$/i);
    const std = clean.match(/^([KQRBN])?([a-h])?([1-8])?x?([a-h][1-8])(=?[QRBN])?$/);
    const castle = /^O-O(-O)?$/i.test(clean);
    if (!uci && !std && !castle) return `"${san}" is not a move in standard algebraic notation.`;
    const check = this.chess.isCheck() ? ` ${side} is in check and must deal with it.` : '';
    if (castle) return `${side} cannot castle that way in this position.${check}`;

    const legal = this.chess.moves({ verbose: true });
    const piece = uci ? this.chess.get(uci[1].toLowerCase())?.type : (std[1] || 'P').toLowerCase();
    const to = (uci ? uci[2] : std[4]).toLowerCase();
    const candidates = legal.filter(m => m.piece === piece && m.to === to);
    if (piece === 'p' && candidates.some(m => m.promotion)) return `A pawn reaching ${to} must promote: write ${to}=Q, for example.`;
    if (candidates.length > 1) return `"${san}" is ambiguous: more than one ${PIECES[piece]} can go to ${to}.`;
    const target = this.chess.get(to);
    if (target?.color === this.turn) return `${to} is occupied by ${side}'s own ${PIECES[target.type]}.${check}`;
    if (piece && !this.chess.findPiece({ type: piece, color: this.turn }).length) return `${side} has no ${PIECES[piece]} on the board.`;
    return `No ${side} ${PIECES[piece] || 'piece'} can legally play "${san}" in this position.${check}`;
  }

  // Plays exactly one turn. `ask(player, prompt, signal, moves)` resolves to { move, comment }.
  async playTurn(ask, onChange = () => {}) {
    if (this.phase !== 'ready' && this.phase !== 'stalled') throw new Error(`Cannot play while ${this.phase}`);
    const color = this.turn;
    const abort = this.abort = new AbortController();
    this.phase = 'thinking';
    this.error = null;
    this.thinkingSince = Date.now();
    onChange();
    try {
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const started = Date.now();
        const reply = await ask(this.players[color], this.prompt(), abort.signal, this.plies.map(uci));
        if (abort.signal.aborted) throw new Error('Stopped.');
        const verdict = this.judge(reply.move);
        const comment = String(reply.comment ?? '').slice(0, 600);
        if (verdict.ok) {
          const { san, from, to, after } = verdict.move;
          this.plies.push({
            san, from, to, fen: after, color, comment, rejected: this.pending,
            seconds: Math.round((Date.now() - started) / 100) / 10,
          });
          this.pending = [];
          this.phase = 'ready';
          this.checkEnd();
          return;
        }
        this.pending.push({ move: String(reply.move ?? '').slice(0, 40), why: verdict.why, comment });
        onChange();
      }
      this.phase = 'stalled';
    } catch (e) {
      // A technical failure (quota, network, stop button) is not an illegal move: same player, same turn.
      this.phase = this.pending.length >= MAX_ATTEMPTS ? 'stalled' : 'ready';
      this.error = abort.signal.aborted ? 'Stopped. The turn was not played.' : e.message;
    } finally {
      this.abort = null;
      this.thinkingSince = null;
      onChange();
    }
  }

  stop() { this.abort?.abort(); }

  forfeit() {
    if (this.phase !== 'stalled') throw new Error('Forfeit is only available after repeated illegal moves');
    this.phase = 'over';
    this.result = { score: this.turn === 'w' ? '0-1' : '1-0', reason: `${NAMES[this.turn]} forfeits after repeated illegal moves` };
  }

  undo() {
    if (this.phase === 'thinking') throw new Error('Wait for the move, or stop it first');
    if (!this.plies.length) return;
    this.chess.undo();
    this.plies.pop();
    this.pending = [];
    this.error = null;
    this.result = null;
    this.phase = 'ready';
  }

  checkEnd() {
    const c = this.chess;
    if (!c.isGameOver()) return;
    this.phase = 'over';
    if (c.isCheckmate()) {
      const winner = c.turn() === 'w' ? 'b' : 'w';
      this.result = { score: winner === 'w' ? '1-0' : '0-1', reason: `${NAMES[winner]} wins by checkmate` };
    } else {
      const why = c.isStalemate() ? 'stalemate' : c.isInsufficientMaterial() ? 'insufficient material'
        : c.isThreefoldRepetition() ? 'threefold repetition' : 'the fifty-move rule';
      this.result = { score: '1/2-1/2', reason: `Draw by ${why}` };
    }
  }

  moveText() {
    return this.plies.map((p, i) => (i % 2 ? '' : `${i / 2 + 1}. `) + p.san).join(' ');
  }

  prompt() {
    const side = NAMES[this.turn];
    const placed = { w: [], b: [] };
    for (const sq of this.chess.board().flat()) if (sq) placed[sq.color].push(`${sq.type.toUpperCase()}${sq.square}`);
    const lines = [
      `You are playing ${side} in a game of chess. It is your move. Play to win.`,
      '',
      `Moves so far: ${this.moveText() || '(none, this is the first move)'}`,
      `Position (FEN): ${this.chess.fen()}`,
      `White pieces: ${placed.w.join(' ')}`,
      `Black pieces: ${placed.b.join(' ')}`,
    ];
    if (this.chess.isCheck()) lines.push('You are in check.');
    if (this.showLegal) lines.push(`Legal moves: ${this.chess.moves().join(' ')}`);
    if (this.pending.length) {
      lines.push('', 'The referee rejected these attempts this turn. Do not repeat them:');
      for (const r of this.pending) lines.push(`- ${JSON.stringify(r.move)}: ${r.why}`);
    }
    lines.push('', 'Work it out yourself, without any tools. Answer with JSON holding two fields: "move", one legal move in standard algebraic notation (for example Nf3, exd5, O-O, e8=Q), and "comment", one or two sentences explaining it.');
    return lines.join('\n');
  }

  pgn() {
    const day = this.date.slice(0, 10).replaceAll('-', '.');
    const esc = s => String(s).replace(/[\\"]/g, '');
    const score = this.result?.score ?? '*';
    const tags = [['Event', 'Chess Duel'], ['Site', 'Local'], ['Date', day], ['Round', '-'],
      ['White', this.players.w.label], ['Black', this.players.b.label], ['Result', score]];
    if (this.result) tags.push(['Termination', this.result.reason]);
    const body = this.plies.map((p, i) => {
      const n = i % 2 ? `${(i + 1) / 2}...` : `${i / 2 + 1}.`;
      const note = p.comment.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
      return `${n} ${p.san}${note ? ` {${note}}` : ''}`;
    });
    return `${tags.map(([k, v]) => `[${k} "${esc(v)}"]`).join('\n')}\n\n${[...body, score].join('\n')}\n`;
  }

  view() {
    return {
      id: this.id, date: this.date, players: this.players, showLegal: this.showLegal, phase: this.phase, turn: this.turn,
      fen: this.chess.fen(), check: this.chess.isCheck(), plies: this.plies, review: review(this.plies), pending: this.pending,
      result: this.result, error: this.error, maxAttempts: MAX_ATTEMPTS,
      thinkingFor: this.thinkingSince ? Date.now() - this.thinkingSince : null,
    };
  }

  save() {
    const { players, showLegal, date, plies, pending, phase, result, filed } = this;
    return { players, showLegal, date, plies, pending, phase, result, filed };
  }

  static load(s) {
    const g = new Game({ white: s.players.w, black: s.players.b, showLegal: s.showLegal, date: s.date });
    for (const p of s.plies) g.chess.move(p.san); // replay, so repetition and castling rights are right
    g.plies = s.plies;
    g.pending = s.pending ?? [];
    g.result = s.result;
    g.filed = !!s.filed;
    g.phase = s.phase === 'thinking' ? 'ready' : s.phase;
    return g;
  }
}
