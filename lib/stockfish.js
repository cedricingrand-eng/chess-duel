// Stockfish as an opponent and as an analyst. It runs as a separate program and is spoken to in plain text (UCI).
// Scores are always kept from White's side.
const THREADS = 4;        // enough to be far stronger than any person, without taking over the Mac
const PLAY_MS = 1000;
const ANALYSE_NODES = 1_500_000;   // positions looked at, about a third of a second on an Apple Silicon Mac
const LEVELS = [1320, 1500, 1700, 1900, 2100, 2300, 2500, 2800, 3100];

export const levels = [
  ...LEVELS.map(elo => ({ model: String(elo), label: `Stockfish (about ${elo} Elo)`, efforts: [] })),
  { model: 'full', label: 'Stockfish (full strength)', efforts: [] },
];

const position = moves => `position startpos${moves.length ? ` moves ${moves.join(' ')}` : ''}`;

// White's expected score in percent, using the curve Lichess fitted to real games.
export const winning = cp => 100 / (1 + Math.exp(-0.00368208 * cp));

// Reads one answer. `whiteToMove` turns Stockfish's score, given for the side to move, into White's.
export function parseSearch(text, whiteToMove) {
  const best = text.match(/^bestmove (\S+)/m)?.[1];
  const line = text.split('\n').filter(l => /^info .*\bscore (cp|mate) /.test(l) && !/\b(lower|upper)bound\b/.test(l)).at(-1);
  if (!best || !line) throw new Error('Stockfish gave no answer.');
  const [, kind, n] = line.match(/\bscore (cp|mate) (-?\d+)/);
  const depth = Number(line.match(/\bdepth (\d+)/)?.[1] ?? 0);
  const side = whiteToMove ? 1 : -1, value = Number(n) * side;
  const move = /^[a-h]/.test(best) ? best : null; // "(none)" once the game is over
  if (kind === 'cp') return { best: move, depth, win: round(winning(value)), text: signed(value / 100) };
  // "mate 0" means the side to move has already been mated.
  const white = Number(n) === 0 ? !whiteToMove : value > 0;
  return { best: move, depth, win: white ? 100 : 0, text: Number(n) === 0 ? (white ? '1-0' : '0-1') : `${white ? '' : '-'}M${Math.abs(value)}` };
}
const round = n => Math.round(n * 10) / 10;
const signed = n => `${n > 0 ? '+' : n < 0 ? '-' : ''}${Math.abs(n).toFixed(1)}`.replace(/^[+-](0\.0)$/, '$1');

// Sends the commands, and keeps Stockfish open until it has answered `answers` times.
async function talk(run, commands, answers, { signal, timeout }) {
  const { out, err, code, timedOut } = await run('stockfish', [], { input: `${commands.join('\n')}\n`, answers, signal, timeout });
  if (timedOut) throw new Error('Stockfish took too long to answer.');
  const found = out.match(/[\s\S]*?^bestmove .*$/gm) ?? [];
  if (found.length < answers) throw new Error(`Stockfish stopped early (exit code ${code}). ${err.trim().slice(-200)}`);
  return found;
}
const options = `setoption name Threads value ${THREADS}\nsetoption name Hash value 64`;

export async function play(run, player, moves, signal) {
  const limit = player.model === 'full' ? [] : ['setoption name UCI_LimitStrength value true', `setoption name UCI_Elo value ${player.model}`];
  const [answer] = await talk(run, [options, ...limit, position(moves), `go movetime ${PLAY_MS}`], 1, { signal, timeout: 30_000 });
  const { best, text, depth } = parseSearch(answer, moves.length % 2 === 0);
  return { move: best, comment: `Looked ${depth} half-moves ahead. Evaluation ${text}.` };
}

// games: a list of move lists, one for each position to judge.
export async function analyse(run, positions) {
  const answers = await talk(run, [options, ...positions.flatMap(m => [position(m), `go nodes ${ANALYSE_NODES}`])], positions.length, { timeout: 60_000 });
  return answers.map((a, i) => parseSearch(a, positions[i].length % 2 === 0));
}
