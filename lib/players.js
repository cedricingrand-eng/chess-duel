// Runs the official command-line tools for the web server, using the user's own sign-in.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePlayers } from './cli.js';

const TIMEOUT_MS = 10 * 60_000;
const find = (...paths) => paths.find(existsSync);
const TOOLS = {
  claude: { name: 'Claude Code', at: () => find(join(homedir(), '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude') },
  agy: { name: 'Antigravity CLI', at: () => find('/opt/homebrew/bin/agy', join(homedir(), '.local/bin/agy'), '/usr/local/bin/agy') },
  codex: { name: 'Codex', at: () => find('/opt/homebrew/bin/codex', join(homedir(), '.local/bin/codex'), '/usr/local/bin/codex',
    '/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex') },
  stockfish: { name: 'Stockfish', at: () => find(fileURLToPath(new URL('../engine/stockfish', import.meta.url)), '/opt/homebrew/bin/stockfish') },
};

// An empty folder, so neither tool picks up project files or instructions.
const cwd = join(tmpdir(), 'chess-duel-players');

// Only the basics are passed on. API keys are left out on purpose: they would switch billing away from the plans.
function cleanEnv() {
  const env = { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin' };
  for (const k of ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'SHELL']) if (process.env[k]) env[k] = process.env[k];
  return env;
}

function run(tool, args, { input = '', signal, timeout = TIMEOUT_MS, files = {}, answers = 0 } = {}) {
  const bin = TOOLS[tool].at();
  if (!bin) return Promise.reject(new Error(`${TOOLS[tool].name} is not installed.`));
  mkdirSync(cwd, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env: cleanEnv(), signal, timeout });
    let out = '', err = '';
    child.stdout.on('data', d => {
      out += d;
      if (answers && child.stdin.writable && (out.match(/^bestmove .*\n/gm)?.length ?? 0) >= answers) child.stdin.end();
    });
    child.stderr.on('data', d => { err += d; });
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', (code, sig) => resolve({ out, err, code, timedOut: sig === 'SIGTERM' }));
    if (answers) child.stdin.write(input); else child.stdin.end(input);
  });
}

export const { ask, listModels, analyse } = makePlayers({ run });
