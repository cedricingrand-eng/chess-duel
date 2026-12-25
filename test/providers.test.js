import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePlayers, toPlayer } from '../lib/cli.js';

const move = '{"move":"e4","comment":"c"}';
const claudeOk = { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: move }] };
const openaiOk = { status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: move }] }] };
const geminiOk = { status: 'completed', steps: [{ type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: move }] }] };
const via = async (engine, reply, status = 200, effort = 'high') => {
  let sent;
  const p = makePlayers({ http: async (e, kind, { body }) => { sent = { e, kind, body: JSON.parse(body) }; return { status, body: typeof reply === 'string' ? reply : JSON.stringify(reply) }; } });
  return { answer: await p.ask({ engine, via: 'api', model: 'm', effort }, 'PROMPT'), sent };
};

test('API requests have the documented shape and answers are read', async () => {
  const c = await via('claude', claudeOk);
  assert.equal(c.answer.move, 'e4'); assert.equal(c.sent.body.output_config.effort, 'high'); assert.equal(c.sent.body.output_config.format.type, 'json_schema');
  assert.equal(c.sent.body.messages[0].content, 'PROMPT'); assert.ok(!('temperature' in c.sent.body));
  const o = await via('chatgpt', openaiOk);
  assert.equal(o.answer.move, 'e4'); assert.equal(o.sent.body.reasoning.effort, 'high'); assert.equal(o.sent.body.text.format.strict, true); assert.equal(o.sent.body.store, false);
  const g = await via('gemini', geminiOk);
  assert.equal(g.answer.move, 'e4'); assert.equal(g.sent.body.generation_config.thinking_level, 'high'); assert.equal(g.sent.body.response_format.mime_type, 'application/json');
  assert.ok(!('effort' in (await via('claude', claudeOk, 200, null)).sent.body.output_config));
});
test('API failures are errors, never illegal moves', async () => {
  await assert.rejects(via('claude', { error: { message: 'invalid x-api-key' } }, 401), /invalid x-api-key.*Settings/);
  await assert.rejects(via('chatgpt', { error: { message: 'quota' } }, 429), /429.*quota/);
  await assert.rejects(via('gemini', 'gateway', 502), /502/);
  await assert.rejects(via('claude', { stop_reason: 'refusal', content: [] }), /refusal/);
  await assert.rejects(via('claude', { stop_reason: 'max_tokens', content: [] }), /max_tokens/);
  await assert.rejects(via('chatgpt', { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] }), /max_output_tokens/);
  await assert.rejects(via('chatgpt', { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'no' }] }] }), /declined/);
  await assert.rejects(via('gemini', { status: 'failed', errors: [{ message: 'boom' }] }), /boom/);
});
test('Codex runs without tools and its plain answer is read', async () => {
  let got;
  const run = out => async (tool, args, o) => { got = { tool, args, o }; return { out, err: 'e', code: out ? 0 : 1 }; };
  const player = { engine: 'chatgpt', via: 'cli', model: 'gpt-x', effort: 'medium' };
  assert.equal((await makePlayers({ run: run(move) }).ask(player, 'PROMPT')).move, 'e4');
  assert.equal(got.tool, 'codex'); assert.equal(got.o.input, 'PROMPT'); assert.equal(got.args.at(-1), '-');
  for (const a of ['features.shell_tool=false', 'web_search="disabled"', 'read-only', '--ephemeral']) assert.ok(got.args.includes(a), a);
  assert.equal(JSON.parse(got.o.files['schema.json']).additionalProperties, false);
  await assert.rejects(makePlayers({ run: run('') }).ask(player, 'P'), /ChatGPT did not answer/);
});
test('lists models per connection, and separates "not set up" from faults', async () => {
  const lists = {
    claude: { data: [{ id: 'claude-x', display_name: 'Claude X', capabilities: { effort: { medium: { supported: true }, high: { supported: true } } } }, { id: 'claude-old', display_name: 'Old', capabilities: {} }] },
    chatgpt: { data: ['gpt-6-luna', 'gpt-6.3-astra', 'gpt-4o', 'gpt-6-realtime', 'gpt-5.2-2025-12-11', 'whisper-1'].map(id => ({ id })) },
    gemini: { models: [{ name: 'models/gemini-4-neon', displayName: 'Gemini Neon', thinking: true, supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-4-image', supportedGenerationMethods: ['generateContent'] }] },
  };
  const all = await makePlayers({ connections: async () => ({ claude: 'api', gemini: 'api', chatgpt: 'api' }), http: async e => ({ status: 200, body: JSON.stringify(lists[e]) }) }).listModels();
  assert.deepEqual(all.models.map(m => m.id), ['claude@api:claude-x:medium', 'claude@api:claude-x:high', 'claude@api:claude-old', 'gemini@api:gemini-4-neon:medium', 'gemini@api:gemini-4-neon:high',
    'chatgpt@api:gpt-6.3-astra:medium', 'chatgpt@api:gpt-6.3-astra:high', 'chatgpt@api:gpt-6-luna:medium', 'chatgpt@api:gpt-6-luna:high']);
  assert.equal(toPlayer('claude@api:claude-old', all.models).via, 'api');
  const cli = await makePlayers({ run: async t => { if (t === 'codex') throw new Error('Codex is not installed.'); return { out: '', err: 'signed out', code: 1 }; } }).listModels();
  assert.equal(cli.missing[0].engine, 'chatgpt'); assert.match(cli.warning, /Gemini.*signed out/); assert.equal(cli.models.filter(m => m.engine !== 'stockfish').length, 5); assert.equal(cli.models.find(m => m.id === 'stockfish:full').via, 'local');
});
