const $ = id => document.getElementById(id);
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const AIS = { claude: 'Claude', gemini: 'Gemini', chatgpt: 'ChatGPT', stockfish: 'Stockfish' };
const MARKS = { blunder: '??', mistake: '?', inaccuracy: '?!' };
const SIDE = { w: 'White', b: 'Black' };
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w';
// viewing: how many half-moves are on the board while looking back (0 = start position), or null for the live game.
// game: what is on screen. It is the current game, unless a finished one was opened from the list.
let current = null, past = null, game = null, viewing = null, replaying = null, lastKey = '', busy = false, offline = false;

let judging = true; // showing Stockfish's analysis
try { judging = localStorage.getItem('judging') !== 'no'; } catch { /* stays on */ }

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };

// Inside the Mac app there is no server: the same game code runs right here in the window.
const native = window.webkit?.messageHandlers?.chess ? await import('/native.js') : null;

async function api(path, body) {
  if (native) return native.api(path, body);
  const res = await fetch(`/api/${path}`, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error);
  return data;
}

function drawBoard(fen, last, check) {
  const [rows, turn] = fen.split(' ');
  const board = $('board');
  board.replaceChildren();
  rows.split('/').forEach((row, r) => {
    let f = 0;
    for (const ch of row.replace(/\d/g, d => ' '.repeat(d))) {
      const name = 'abcdefgh'[f] + (8 - r);
      const sq = el('div', `sq${(r + f) % 2 ? ' dark' : ''}${last && (name === last.from || name === last.to) ? ' last' : ''}`);
      if (ch !== ' ') {
        const color = ch === ch.toLowerCase() ? 'b' : 'w';
        sq.append(el('span', `pc ${color}`, GLYPH[ch.toLowerCase()] + '\uFE0E'));
        if (check && ch.toLowerCase() === 'k' && color === turn) sq.classList.add('check');
      }
      if (f === 0) sq.append(el('span', 'co r', 8 - r));
      if (r === 7) sq.append(el('span', 'co f', 'abcdefgh'[f]));
      board.append(sq);
      f++;
    }
  });
}

function drawPlayer(color, upto) {
  const box = $(`player-${color}`);
  const last = game.plies.slice(0, upto).findLast(p => p.color === color);
  const live = viewing === null, turn = live ? game.turn : 'wb'[upto % 2];
  const illegal = game.plies.slice(0, upto).filter(p => p.color === color).reduce((n, p) => n + p.rejected.length, 0) + (live && turn === color ? game.pending.length : 0);
  box.className = `player ${color}${turn === color && !(live && game.phase === 'over') ? ' active' : ''}`;
  const name = el('div', 'name', game.players[color].label);
  name.append(el('small', '', SIDE[color]));
  if (game.players[color].via === 'api') name.append(el('small', '', 'via API'));
  if (illegal) name.append(el('small', 'bad', `${illegal} illegal ${illegal === 1 ? 'try' : 'tries'}`));
  const judged = judging ? game.review?.slice(0, upto).filter((r, i) => r && game.plies[i].color === color) ?? [] : [];
  if (judged.length) {
    const n = el('small', '', `${Math.round(judged.reduce((sum, r) => sum + r.accuracy, 0) / judged.length)}% accuracy`);
    n.title = 'How close the moves so far came to Stockfish\'s choices';
    name.append(n);
  }
  const text = el('div');
  const say = el('p', '', last ? `${last.san}: ${last.comment}` : 'No move yet.');
  say.title = say.textContent;
  text.append(name, say);
  box.replaceChildren(el('span', 'dot'), text);
}

function drawMoves(shown) {
  const box = $('moves');
  box.replaceChildren();
  if (!game.plies.length) { const e = el('span', '', 'Moves will appear here.'); e.style.gridColumn = '1 / -1'; box.append(e); }
  game.plies.forEach((p, i) => {
    if (i % 2 === 0) box.append(el('span', '', `${i / 2 + 1}.`));
    const b = el('button', i === shown - 1 ? 'shown' : '', p.san);
    const mark = judging && game.review?.[i]?.mark;
    if (mark) b.append(el('em', mark, MARKS[mark]));
    if (p.rejected.length) b.append(el('i', '', `${p.rejected.length} illegal`));
    b.title = [`${p.seconds}s`, p.comment, ...(mark ? [verdict(i)] : []), ...p.rejected.map(r => `Rejected ${r.move}: ${r.why}`)].join('\n');
    b.onclick = () => { pauseReplay(); show(i + 1); };
    box.append(b);
  });
  const now = box.querySelector('.shown');
  if (viewing === null) box.scrollTop = box.scrollHeight;
  else if (!now) box.scrollTop = 0;
  else { // keep the shown move in view, without scrolling the page
    const a = now.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top) box.scrollTop -= b.top - a.top + 8;
    if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom + 8;
  }
}

const verdict = i => { const { mark, better } = game.review[i]; return `${mark[0].toUpperCase()}${mark.slice(1)}.${better ? ` Better was ${better}.` : ''}`; };

function drawAnalysis(shown) {
  const bar = $('bar'), line = $('analysis'), number = bar.querySelector('span');
  const ply = game?.plies[shown - 1], known = ply?.eval, on = judging && !!game;
  bar.classList.toggle('off', !on);
  line.hidden = !on;
  $('judge').textContent = judging ? 'Hide analysis' : 'Show analysis';
  if (!on) return;
  bar.classList.toggle('unknown', !!ply && !known);
  if (known || !ply) {
    const win = known?.win ?? 52;
    bar.querySelector('i').style.height = `${win}%`;
    number.className = win >= 50 ? 'up' : 'down';
    number.textContent = known ? known.text.replace(/^[+-]/, '') : '';
    const at = `Stockfish: ${known ? `${win}% for White` : 'start position'}`;
    bar.title = at;
    bar.setAttribute('aria-label', at);
  }
  if (!ply) return line.replaceChildren('Start position.');
  if (!known) return line.replaceChildren(game.analysisError ? `Analysis is not available. ${game.analysisError}` : `Analysing ${ply.san}…`);
  const mark = game.review?.[shown - 1]?.mark;
  line.replaceChildren('Stockfish: ', el('b', '', known.text), ...(mark ? [' ', el('b', mark, verdict(shown - 1))] : []));
}

function drawNotice() {
  const box = $('notice');
  const rows = [];
  if (offline) rows.push(['Not connected. ', 'Open Chess Duel again to restart it.']);
  const live = viewing === null;
  if (live && game?.error) rows.push(['', game.error]);
  for (const r of (live && game?.pending) || []) rows.push([`Illegal: ${r.move || '(no move)'}. `, r.why]);
  const ply = live ? game?.plies.at(-1) : game.plies[viewing - 1];
  if (!live || !game?.pending.length) {
    for (const r of ply?.rejected ?? []) rows.push([`Rejected before ${ply.san}: ${r.move || '(no move)'}. `, r.why]);
    if (live && game?.phase === 'over' && /forfeit/.test(game.result.reason)) for (const r of game.pending) rows.push([`Illegal: ${r.move || '(no move)'}. `, r.why]);
  }
  box.hidden = !rows.length;
  box.replaceChildren(...rows.map(([b, t]) => { const d = el('div'); d.append(el('b', '', b), t); return d; }));
}

function statusText() {
  if (!game) return 'Start a game to begin.';
  const who = game.players[game.turn].label;
  if (game.phase === 'over') {
    const { score, reason } = game.result, winner = { '1-0': 'w', '0-1': 'b' }[score];
    return winner ? `${game.players[winner].label} wins ${score}${/ wins by /.test(reason) ? reason.replace(/^\w+ wins/, '') : `. ${reason}`}.` : `Draw. ${reason}.`;
  }
  if (game.phase === 'thinking') return `${who} is thinking… ${Math.floor((game.thinkingFor ?? 0) / 1000)}s`;
  if (game.phase === 'stalled') return `${who} gave ${game.pending.length} illegal moves. Let it try again, or forfeit?`;
  return `${who} to move as ${SIDE[game.turn]}${game.check ? ', in check' : ''}.`;
}

// ---- Looking back and replaying

function show(n) {
  game = past ?? current;
  viewing = !game || n >= game.plies.length ? null : Math.max(0, n);
  render();
}
function pauseReplay() { clearTimeout(replaying); replaying = null; }
function tick() {
  const n = (viewing ?? game.plies.length) + 1;
  if (n >= game.plies.length) replaying = null;
  else replaying = setTimeout(tick, Number($('speed').value));
  show(n);
}
function playReplay() {
  game = past ?? current;
  if (!game?.plies.length) return;
  if (replaying !== null) { pauseReplay(); return render(); }
  if (viewing === null) viewing = 0; // from the live position, start over from the beginning
  replaying = setTimeout(tick, Math.min(1000, Number($('speed').value)));
  render();
}
function step(by) { if (game?.plies.length) { pauseReplay(); show((viewing ?? game.plies.length) + by); } }

function render() {
  game = past ?? current;
  const thinking = game?.phase === 'thinking';
  $('status').textContent = statusText();
  const auto = !!game?.auto, over = game?.phase === 'over', count = game?.plies.length ?? 0;
  $('next').hidden = auto || over;
  $('next').disabled = !game || busy || thinking || offline;
  $('next').textContent = game?.phase === 'stalled' ? 'Try again' : 'Next move';
  $('auto').hidden = auto || over;
  $('auto').disabled = !game || busy || offline;
  $('pause').hidden = !auto;
  $('replay').hidden = !count;
  $('play').textContent = replaying !== null ? 'Pause replay' : viewing === null ? 'Replay game' : 'Resume replay';
  $('back').disabled = viewing === 0;
  $('forward').disabled = viewing === null;
  $('seek').max = count;
  $('seek').value = viewing ?? count;
  $('where').textContent = `${viewing ?? count} of ${count}`;
  $('stop').hidden = !thinking;
  $('forfeit').hidden = game?.phase !== 'stalled';
  $('undo').hidden = !!past;
  $('leave').hidden = !past;
  $('past').hidden = !past;
  if (past) $('past').textContent = `Finished game from ${when(past.date)}`;
  $('pgn').href = past ? `/api/pgn?id=${past.id}` : '/api/pgn';
  $('undo').disabled = !!past || !count || thinking || auto;
  $('pgn').hidden = $('judge').hidden = !game?.plies.length;
  $('live').hidden = viewing === null;
  native?.menus({ next: !$('next').disabled && !$('next').hidden, auto: !!game && !over && !offline, autoOn: auto, replay: count > 0, stop: thinking, undo: !$('undo').disabled, save: !!game?.plies.length, judge: count > 0, judgeOn: judging });
  const key = JSON.stringify([game && { ...game, thinkingFor: 0 }, viewing, offline, judging]);
  if (key === lastKey) return; // only redraw on change, so scrolling and tooltips survive polling
  lastKey = key;
  drawNotice();
  drawAnalysis(viewing ?? game?.plies.length ?? 0);
  if (!game) return drawBoard(START, null, false);
  const shown = viewing ?? game.plies.length;
  const ply = game.plies[shown - 1];
  drawBoard(viewing === null ? game.fen : ply?.fen ?? START, ply, viewing === null ? game.check : /[+#]$/.test(ply?.san ?? ''));
  drawPlayer('b', shown);
  drawPlayer('w', shown);
  drawMoves(shown);
}

async function act(name, body = {}) {
  if (busy) return;
  busy = true; render();
  try { current = (await api(name, body)).game; past = null; if (['new', 'next', 'undo', 'forfeit'].includes(name)) { pauseReplay(); viewing = null; } }
  catch (e) { if (current) current.error = e.message; }
  finally { busy = false; render(); }
}

async function poll() {
  if (!busy) {
    try { const s = await api('state'); if (!busy) current = s.game; offline = false;
      // An older game is still being analysed: fetch what has been found so far.
      if (past && !past.analysisError && past.plies.some(p => !p.eval)) { const { id } = past, found = (await api(`past?id=${id}`)).game; if (past?.id === id) past = found; }
    } catch { offline = true; }
    render();
  }
  setTimeout(poll, current?.phase === 'thinking' ? 400 : 1500);
}

// ---- Finished games

const when = date => new Date(date).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const half = n => `${Math.floor(n) || (n % 1 ? '' : 0)}${n % 1 ? '½' : ''}`;

async function openPast(id) {
  try {
    const found = (await api(`past?id=${id}`)).game;
    pauseReplay();
    past = found;
    viewing = 0;
    $('games-dialog').close();
    playReplay();
  } catch (e) { $('games-body').prepend(el('p', 'hint', e.message)); }
}

function gameRow(g) {
  const row = el('div', 'game'), title = el('p'), buttons = el('span', 'buttons');
  const winner = { '1-0': 'white', '0-1': 'black' }[g.score];
  title.append(el(winner === 'white' ? 'b' : 'span', '', g.white.label), ' v ', el(winner === 'black' ? 'b' : 'span', '', g.black.label), `  ${g.score.replaceAll('1/2', '½')}`);
  const replay = el('button', 'quiet', 'Replay'), remove = el('button', 'quiet', 'Delete');
  replay.onclick = () => openPast(g.id);
  remove.onclick = async () => {
    if (!remove.classList.contains('sure')) { remove.classList.add('sure'); remove.textContent = 'Really delete?'; return; }
    try { await api('forget', { id: g.id }); } catch (e) { remove.textContent = e.message; return; }
    if (past?.id === g.id) { past = null; pauseReplay(); viewing = null; render(); }
    drawGames();
  };
  remove.onblur = () => { remove.classList.remove('sure'); remove.textContent = 'Delete'; };
  buttons.append(replay, remove);
  row.append(title, el('p', 'hint', `${g.reason}, ${g.moves} ${g.moves === 1 ? 'move' : 'moves'}. ${when(g.date)}`), buttons);
  return row;
}

async function drawGames() {
  const body = $('games-body');
  try {
    const { games, standings } = await api('games');
    if (!games.length) return body.replaceChildren(el('p', 'hint', 'Games appear here once they are finished.'));
    const table = el('table'), head = el('tr');
    for (const [h, short] of [['Model'], ['Points', 'Pts'], ['Played', 'P'], ['Won', 'W'], ['Drawn', 'D'], ['Lost', 'L'], ['Illegal']]) {
      const th = el('th', '', h);
      th.dataset.short = short ?? h; // shown instead when the window is narrow
      head.append(th);
    }
    table.append(head);
    for (const r of standings) {
      const tr = el('tr');
      for (const v of [r.label, half(r.points), r.played, r.won, r.drawn, r.lost, r.illegal]) tr.append(el('td', '', v));
      table.append(tr);
    }
    body.replaceChildren(el('h3', '', 'Score'), table, el('p', 'hint', 'A win is 1 point, a draw ½. Illegal counts rejected moves.'), el('h3', '', 'Games'), ...games.map(gameRow));
  } catch (e) { body.replaceChildren(el('p', 'hint', e.message)); }
}
function openGames() { $('games-dialog').showModal(); drawGames(); }

let loaded = false;
function openNew() {
  $('new-dialog').showModal();
  if (!loaded) loadModels();
}
async function loadModels() {
  $('form-note').textContent = 'Loading models…';
  try {
    const { models, warning, missing = [] } = await api('models');
    const { white, black } = $('new-form').elements;
    const kept = [white.value, black.value];
    const of = engine => models.filter(m => m.id.split(/[:@]/)[0] === engine);
    for (const s of [white, black]) {
      s.replaceChildren(...Object.entries(AIS).map(([engine, name]) => {
        const g = el('optgroup'), list = of(engine);
        g.label = engine === 'stockfish' ? 'Stockfish (chess engine, runs on this Mac)' : list[0]?.via === 'api' ? `${name} (API key, billed per use)` : `${name} (command-line client)`;
        g.append(...list.map(m => new Option(m.label, m.id)));
        if (!list.length) { const o = new Option(native ? 'Not available. See AI Settings.' : 'Not available'); o.disabled = true; g.append(o); }
        return g;
      }));
    }
    const pick = (...engines) => {
      const list = engines.map(of).find(l => l.length) ?? [];
      return (list.find(m => /sonnet.*medium|neon.*medium/i.test(m.id)) ?? list[0])?.id;
    };
    const known = id => models.some(m => m.id === id) && id;
    white.value = known(kept[0]) || pick('claude', 'gemini', 'chatgpt');
    black.value = known(kept[1]) || pick('gemini', 'chatgpt', 'claude');
    const needed = missing.map(m => `${AIS[m.engine]}: ${m.message}`).join(' ');
    $('form-note').textContent = [warning, needed].filter(Boolean).join(' ');
    $('start').disabled = !models.length;
    loaded = !warning;
  } catch (e) { $('form-note').textContent = e.message; }
}

$('open-new').onclick = openNew;
$('open-games').onclick = openGames;
$('close-games').onclick = () => $('games-dialog').close();
$('leave').onclick = () => { past = null; pauseReplay(); show(Infinity); };
$('cancel-new').onclick = () => $('new-dialog').close();
$('swap').onclick = () => { const { white, black } = $('new-form').elements; [white.value, black.value] = [black.value, white.value]; };
$('new-form').onsubmit = () => { const f = $('new-form').elements; act('new', { white: f.white.value, black: f.black.value, showLegal: f.showLegal.checked, auto: f.auto.checked }); };
$('next').onclick = () => act('next');
$('stop').onclick = () => act('stop');
$('undo').onclick = () => act('undo');
$('forfeit').onclick = () => act('forfeit');
$('auto').onclick = () => act('auto');
$('pause').onclick = () => act('pause');
$('judge').onclick = () => { judging = !judging; try { localStorage.setItem('judging', judging ? 'yes' : 'no'); } catch { /* only for now, then */ } render(); };
$('live').onclick = () => { pauseReplay(); show(Infinity); };
$('play').onclick = playReplay;
$('back').onclick = () => step(-1);
$('forward').onclick = () => step(1);
$('seek').oninput = e => { pauseReplay(); show(Number(e.target.value)); };
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey || e.target.matches('input, select')) return;
  const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (by) { e.preventDefault(); step(by); }
});

if (native) {
  document.documentElement.classList.add('native');
  $('ai-settings').hidden = false;
  $('ai-settings').onclick = () => native.openSettings();
  window.settingsChanged = () => { native.refresh(); loaded = false; if ($('new-dialog').open) loadModels(); };
  $('pgn').onclick = e => { e.preventDefault(); native.exportGame(past?.id); };
  window.menu = name => {
    if (document.querySelector('dialog[open]')) return;
    const b = $({ new: 'open-new', next: 'next', auto: game?.auto ? 'pause' : 'auto', stop: 'stop', undo: 'undo', save: 'pgn', replay: 'play', games: 'open-games', judge: 'judge' }[name]);
    if (!b.hidden && !b.disabled) b.click();
  };
}

current = (await api('state').catch(() => ({ game: null }))).game;
render();
if (!current) openNew();
poll();
