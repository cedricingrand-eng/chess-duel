// One game on one board: what the buttons do. Shared by the web server and the Mac app.
import { Game } from './game.js';
import { toPlayer } from './cli.js';
import { createHistory } from './history.js';
import { createAnalyst } from './analysis.js';

export function createController({ ask, listModels, analyse, write, saved, store, retryDelays = [5_000, 20_000, 60_000] }) {
  let game = null;
  let auto = false;            // playing on without the user; never resumes by itself after a restart
  const looping = new Set();   // games that already have an auto-play loop
  const turns = new WeakMap(); // game -> the turn being played
  let modelsPromise = null;
  const history = createHistory(store);
  const filing = new WeakMap(); // game -> being added to the list
  let opened = null;            // the finished game last opened from the list
  const analyst = createAnalyst({
    analyse,
    async changed(g) {
      if (g === game) save();
      await filing.get(g);
      if (g === opened || g.filed) await history.update(g);
    },
  });
  if (saved) {
    try { game = Game.load(saved); } catch (e) { console.error('Could not reopen the saved game:', e.message); }
  }
  const save = () => {
    if (!game) return;
    if (game.phase === 'over' && !game.filed) {
      const g = game;
      g.filed = true;
      filing.set(g, history.add(g).catch(e => { g.filed = false; g.error = `This game could not be added to the list: ${e.message ?? e}`; }));
    }
    write(game.save());
  };
  if (game?.phase === 'over') save(); // finished before there was a list
  if (game) analyst.want(game);
  const need = () => { if (!game) throw new Error('Start a game first'); return game; };
  const models = async () => {
    modelsPromise ??= listModels();
    const m = await modelsPromise;
    if (m.warning) modelsPromise = null; // try again next time
    return m;
  };

  function play(g) {
    // Only the game on the board may write the save file.
    const turn = g.playTurn(ask, () => { if (g === game) save(); }).catch(e => console.error(e)).finally(() => { turns.delete(g); if (g === game) analyst.want(g); });
    turns.set(g, turn);
    return turn;
  }

  async function autoPlay(g) {
    if (looping.has(g)) return; // the loop is still there after a quick pause, and sees `auto` again
    looping.add(g);
    const on = () => auto && g === game;
    let failures = 0;
    try {
      await turns.get(g);
      while (on() && g.phase !== 'over') {
        await play(g);
        if (!on()) return;
        if (g.phase === 'stalled') {
          g.forfeit(); // nobody is there to decide, so three illegal moves lose the game
        } else if (!g.error) {
          failures = 0;
        } else if (failures < retryDelays.length) {
          const wait = retryDelays[failures++], until = Date.now() + wait, why = g.error;
          g.error = `${why} Trying again in ${Math.round(wait / 1000)} seconds.`;
          while (on() && Date.now() < until) await new Promise(r => setTimeout(r, Math.min(500, wait)));
          if (g === game && !auto && g.phase === 'ready') g.error = why;
        } else {
          g.error = `Auto-play paused. ${g.error}`;
          break;
        }
      }
    } finally {
      looping.delete(g);
      if (g === game) { auto = false; save(); }
    }
  }

  const actions = {
    async new({ white, black, showLegal, auto: startAuto }) {
      const { models: list } = await models();
      const next = new Game({ white: toPlayer(white, list), black: toPlayer(black, list), showLegal: !!showLegal });
      game?.stop();
      game = next;
      auto = !!startAuto;
      if (auto) autoPlay(game);
    },
    next() { const g = need(); if (!auto && !turns.has(g)) play(g); },
    auto() {
      const g = need();
      if (g.phase === 'over') throw new Error('The game is over');
      auto = true;
      autoPlay(g);
    },
    pause() { need(); auto = false; },          // the move being thought about is still played
    stop() { const g = need(); auto = false; g.stop(); },
    async undo() {
      const g = need();
      if (auto) throw new Error('Pause auto-play first');
      g.undo();
      // The result has been taken back, so it no longer counts.
      if (g.filed && g.phase !== 'over') { g.filed = false; await history.remove(g.id).catch(() => {}); }
    },
    async forget({ id }) { await history.remove(id); if (opened?.id === id) opened = null; },
    forfeit() { need().forfeit(); },
  };
  const show = (g, playing) => ({ game: g && { ...g.view(), auto: playing, analysisError: analyst.error } });
  const state = () => show(game, auto);
  return {
    models, state,
    refresh() { modelsPromise = null; },
    has: name => Object.hasOwn(actions, name),
    games: () => history.list(),
    async past(id) {
      const found = await history.open(id); // refuses anything that is not in the list
      if (game?.id === id) opened = game;
      else if (opened?.id !== id) opened = found;
      const g = opened;
      analyst.want(g);
      return show(g, false);
    },
    pgn: async id => (id ? await history.open(id) : need()).pgn(),
    async act(name, body = {}) { await actions[name](body); save(); return state(); },
  };
}
