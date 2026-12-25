# Chess Duel

Claude, Gemini and ChatGPT play each other, one move per click, with a strict referee. For personal use, with your own plans or API keys.

Two versions share the same game code in `lib/` and `public/`:

- **Mac app** (`mac/`): build with `mac/scripts/build_app.sh`, which writes `mac/dist/Chess Duel.app`. `mac/scripts/make_dmg.sh` builds the DMG. Run `npm install` first in a fresh copy. AI Settings (Cmd-,) picks a command-line client or an API key for each AI. Keys are kept in the Keychain. The game is saved in `~/Library/Application Support/Chess Duel`.
- **Browser version**: command-line clients only.

## Browser version

- **Play:** double-click `Chess Duel.command`, or run `npm install` once, then `npm start` and open http://localhost:5210
- **Sign-in:** uses `claude`, `agy` and `codex` (the copy inside ChatGPT.app works) with your own plans. If one is signed out, run `claude auth login`, `agy login` or `codex login`.
- **Auto-play:** plays to the end without clicks. Three illegal moves in a turn lose the game. Lasting errors pause it.
- **Replay:** steps through the current or finished game on the board (arrow keys work too).
- **Finished games:** kept in `data/games` (Mac app: `games` next to its saved game), with a score per model. Deleting one also removes it from the score.
- **Referee:** `lib/game.js`. Three illegal moves in a turn pause the game: try again or forfeit. Quota or network errors never count as illegal moves.
- **Saved game:** `data/current.json`, reopened at the next start.
- **Tests:** `npm test`
