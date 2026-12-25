// How to ask each AI for a move, through its command-line client or its API. No system calls here: the caller
// supplies `run` and `http`, so the web server and the Mac app share exactly the same behaviour.
import * as stockfish from './stockfish.js';

const SCHEMA = {
  type: 'object',
  properties: { move: { type: 'string' }, comment: { type: 'string' } },
  required: ['move', 'comment'],
  additionalProperties: false,
};
const SYSTEM = 'You are a strong chess player in a serious game against another AI.';
const NAMES = { claude: 'Claude', gemini: 'Gemini', chatgpt: 'ChatGPT', stockfish: 'Stockfish' };
const EFFORTS = [['medium', 'Medium'], ['high', 'High']];
const MAX_TOKENS = 32000;

// ---- Reading answers

function readMove(d, text) {
  if (d?.move !== undefined) return d;
  try {
    const m = JSON.parse(text.match(/\{[\s\S]*\}/)[0]);
    if (m.move !== undefined) return m;
  } catch { /* falls through */ }
  // It answered, but not with a move: let the referee reject it.
  return { move: '', comment: text };
}

// Claude Code and Antigravity wrap the answer in a JSON envelope.
export function parseReply(name, { out, err, code, timedOut }) {
  if (timedOut) throw new Error(`${name} took too long to answer.`);
  let d;
  try { d = JSON.parse(out); } catch {
    throw new Error(`${name} did not answer (exit code ${code}). ${(err || out).trim().slice(-300)}`);
  }
  const text = d.result ?? d.response ?? '';
  if (d.is_error || (d.status && d.status !== 'SUCCESS')) {
    throw new Error(`${name} reported a problem: ${String(d.error || text || d.subtype || d.status).slice(0, 300)}`);
  }
  return readMove(d.structured_output, text);
}

// Codex prints only the final message.
export function parsePlain(name, { out, err, code, timedOut }) {
  if (timedOut) throw new Error(`${name} took too long to answer.`);
  if (code !== 0 || !out.trim()) throw new Error(`${name} did not answer (exit code ${code}). ${err.trim().slice(-300)}`);
  return readMove(null, out.trim());
}

export function parseHttp(name, { status, body }) {
  let d;
  try { d = JSON.parse(body); } catch { d = null; }
  if (status < 200 || status > 299) {
    const why = d?.error?.message ?? String(body).slice(0, 200);
    const hint = status === 401 || status === 403 ? ' Check the API key in Settings.' : '';
    throw new Error(`${name}'s API refused the request (${status}): ${String(why).slice(0, 300).replace(/[.\s]*$/, '.')}${hint}`);
  }
  if (!d) throw new Error(`${name}'s API sent an unreadable answer.`);
  return d;
}

// ---- The three APIs

const API = {
  claude: {
    request: (p, prompt) => ({
      model: p.model, max_tokens: MAX_TOKENS, system: SYSTEM, messages: [{ role: 'user', content: prompt }],
      output_config: { ...(p.effort && { effort: p.effort }), format: { type: 'json_schema', schema: SCHEMA } },
    }),
    answer(d) {
      if (d.stop_reason !== 'end_turn') throw new Error(`Claude stopped without a move (${d.stop_reason}).`);
      return d.content.filter(b => b.type === 'text').at(-1)?.text ?? '';
    },
    models: d => d.data.filter(m => m.capabilities?.structured_outputs?.supported !== false)
      .map(m => ({ model: m.id, label: m.display_name || m.id, efforts: EFFORTS.filter(([e]) => m.capabilities?.effort?.[e]?.supported) })),
  },
  chatgpt: {
    request: (p, prompt) => ({
      model: p.model, instructions: SYSTEM, input: prompt, store: false, max_output_tokens: MAX_TOKENS,
      ...(p.effort && { reasoning: { effort: p.effort } }),
      text: { format: { type: 'json_schema', name: 'chess_move', schema: SCHEMA, strict: true } },
    }),
    answer(d) {
      const parts = (d.output ?? []).filter(o => o.type === 'message').flatMap(o => o.content ?? []);
      const refusal = parts.find(c => c.type === 'refusal');
      if (refusal) throw new Error(`ChatGPT declined to answer: ${refusal.refusal}`);
      if (d.status && d.status !== 'completed') throw new Error(`ChatGPT stopped without a move (${d.incomplete_details?.reason ?? d.error?.message ?? d.status}).`);
      return parts.filter(c => c.type === 'output_text').map(c => c.text).join('');
    },
    // The list has no capabilities, so keep the general text models from GPT-5 on, newest first.
    models: d => d.data.map(m => m.id)
      .filter(id => /^gpt-([5-9]|\d\d)/.test(id) && !/audio|image|realtime|transcribe|tts|search|codex|chat|\d{4}-\d\d-\d\d/.test(id))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).slice(0, 12)
      .map(id => ({ model: id, label: id.replace(/^gpt/, 'GPT'), efforts: /-pro/.test(id) ? EFFORTS.slice(1) : EFFORTS })),
  },
  gemini: {
    request: (p, prompt) => ({
      model: p.model, system_instruction: SYSTEM, input: prompt, store: false,
      generation_config: { max_output_tokens: MAX_TOKENS, ...(p.effort && { thinking_level: p.effort }) },
      response_format: { type: 'text', mime_type: 'application/json', schema: SCHEMA },
    }),
    answer(d) {
      if (d.status !== 'completed') throw new Error(`Gemini stopped without a move (${d.errors?.[0]?.message ?? d.status}).`);
      return (d.steps ?? []).filter(s => s.type === 'model_output').flatMap(s => s.content ?? [])
        .filter(c => c.type === 'text').map(c => c.text).join('');
    },
    models: d => (d.models ?? [])
      .filter(m => /^models\/gemini-/.test(m.name) && m.supportedGenerationMethods?.includes('generateContent')
        && !/image|tts|audio|live|embedding|robotics|computer|banana/.test(m.name))
      .map(m => ({ model: m.name.slice(7), label: m.displayName || m.name.slice(7), efforts: m.thinking ? EFFORTS : [] })),
  },
};

// ---- The three command-line clients

const NO_TOOLS = JSON.stringify({
  permissions: { allow: [], deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'] },
});
const CODEX_OFF = ['shell_tool', 'apps', 'plugins', 'multi_agent', 'image_generation', 'view_image', 'browser_use', 'computer_use', 'memories', 'hooks'];

const CLI = {
  claude: {
    ask: async (run, p, prompt, signal) => parseReply('Claude', await run('claude', [
      '-p', '--model', p.model, '--effort', p.effort || 'medium', '--tools', '', '--safe-mode',
      '--strict-mcp-config', '--no-session-persistence', '--system-prompt', SYSTEM,
      '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA),
    ], { input: prompt, signal })),
    models: async () => ['sonnet', 'opus', 'haiku'].map(m => ({ model: m, label: `Claude ${m[0].toUpperCase()}${m.slice(1)}`, efforts: m === 'haiku' ? EFFORTS.slice(0, 1) : EFFORTS })),
  },
  gemini: {
    ask: async (run, p, prompt, signal) => parseReply('Gemini', await run('agy', [
      '-p', `${SYSTEM}\n\n${prompt}`, '--model', p.model, '--settings', NO_TOOLS, '--disable-slash-commands',
      '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA),
    ], { signal })),
    async models(run) {
      const { out, err } = await run('agy', ['models'], { timeout: 30_000 });
      const found = [...out.matchAll(/^(gemini-(?!pro-orchestrator)\S+)\s+(.+)$/gm)].map(m => ({ model: m[1], label: m[2].trim(), efforts: [] }));
      if (!found.length) throw new Error(`no models listed. ${err.trim().slice(-200)}`);
      return found;
    },
  },
  chatgpt: {
    ask: async (run, p, prompt, signal) => parsePlain('ChatGPT', await run('codex', [
      'exec', '--model', p.model, '-c', `model_reasoning_effort="${p.effort || 'medium'}"`,
      '-c', `developer_instructions=${JSON.stringify(SYSTEM)}`, '-c', 'web_search="disabled"',
      ...CODEX_OFF.flatMap(f => ['-c', `features.${f}=false`]),
      '--sandbox', 'read-only', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--ignore-rules',
      '--color', 'never', '--output-schema', 'schema.json', '-',
    ], { input: prompt, signal, files: { 'schema.json': JSON.stringify(SCHEMA) } })),
    async models(run) {
      const { out, err } = await run('codex', ['debug', 'models'], { timeout: 30_000 });
      let list;
      try { list = JSON.parse(out).models; } catch { throw new Error(`no models listed. ${err.trim().slice(-200)}`); }
      return list.filter(m => m.visibility === 'list').sort((a, b) => a.priority - b.priority).map(m => ({
        model: m.slug, label: m.display_name || m.slug,
        efforts: EFFORTS.filter(([e]) => m.supported_reasoning_levels?.some(l => l.effort === e)),
      }));
    },
  },
};

CLI.stockfish = {
  ask: (run, p, prompt, signal, moves) => stockfish.play(run, p, moves, signal),
  // Starting it once shows whether it is there.
  async models(run) { await run('stockfish', [], { input: 'quit\n', timeout: 20_000 }); return stockfish.levels; },
};

// Every model and effort becomes one entry the player can pick.
function entries(engine, via, models) {
  return models.flatMap(({ model, label, efforts }) => (efforts.length ? efforts : [[undefined, '']]).map(([effort, word]) => ({
    id: [via === 'api' ? `${engine}@api` : engine, model, effort].filter(Boolean).join(':'),
    label: word ? `${label} (${word})` : label, engine, via, model, effort,
  })));
}

export function toPlayer(id, models) {
  const known = models.find(m => m.id === id);
  if (!known) throw new Error('Unknown model');
  return { ...known };
}

// run(tool, args, { input, signal, timeout, files, answers }) resolves to { out, err, code, timedOut }
// With `answers`, input stays open until the tool has printed that many lines starting with "bestmove".
// http(engine, kind, { body, signal }) resolves to { status, body }; kind is 'ask' or 'models'. The key never passes through here.
// connections() resolves to { claude, gemini, chatgpt }, each 'cli' or 'api'.
export function makePlayers({ run, http, connections = async () => ({}) }) {
  return {
    analyse: positions => stockfish.analyse(run, positions),
    async ask(player, prompt, signal, moves) {
      const { engine } = player;
      if (player.via !== 'api') return CLI[engine].ask(run, player, prompt, signal, moves);
      const reply = await http(engine, 'ask', { body: JSON.stringify(API[engine].request(player, prompt)), signal });
      return readMove(null, API[engine].answer(parseHttp(NAMES[engine], reply)));
    },
    async listModels() {
      const how = await connections();
      const lists = await Promise.all(Object.keys(NAMES).map(async engine => {
        const via = engine === 'stockfish' ? 'local' : how[engine] === 'api' ? 'api' : 'cli';
        try {
          const models = via === 'api'
            ? API[engine].models(parseHttp(NAMES[engine], await http(engine, 'models', {}))) : await CLI[engine].models(run);
          return { models: entries(engine, via, models) };
        } catch (e) {
          const message = String(e?.message ?? e);
          // Something the user has not set up is not a fault.
          return { [/is not installed|No API key/.test(message) ? 'missing' : 'problem']: { engine, message } };
        }
      }));
      const problems = lists.filter(l => l.problem).map(l => `${NAMES[l.problem.engine]}: ${l.problem.message}`);
      return {
        models: lists.flatMap(l => l.models ?? []),
        missing: lists.filter(l => l.missing).map(l => l.missing),
        warning: problems.join(' ') || null,
      };
    },
  };
}
