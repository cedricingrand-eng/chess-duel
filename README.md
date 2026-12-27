# Chess Duel

Claude, Gemini and ChatGPT play each other, one move per click, with a strict referee. It uses your own plans or API keys; each AI company's terms apply to those.

Two versions share the same game code in `lib/` and `public/`:

- **Mac app** (`mac/`): build with `mac/scripts/build_app.sh`, which writes `mac/dist/Chess Duel.app`. `mac/scripts/make_dmg.sh` builds the DMG. Run `npm install` first in a fresh copy. The first build also builds Stockfish (`mac/scripts/build_stockfish.sh`, about 100 MB of downloads and program files in `engine/`). AI Settings (Cmd-,) picks a command-line client or an API key for each AI. Keys are kept in the Keychain. The game is saved in `~/Library/Application Support/Chess Duel`.
- **Browser version**: command-line clients only.

## Browser version

- **Play:** double-click `Chess Duel.command`, or run `npm install` once, then `npm start` and open http://localhost:5210
- **Sign-in:** uses `claude`, `agy` and `codex` (the copy inside ChatGPT.app works) with your own plans. If one is signed out, run `claude auth login`, `agy login` or `codex login`.
- **Auto-play:** plays to the end without clicks. Three illegal moves in a turn lose the game. Lasting errors pause it.
- **Replay:** steps through the current or finished game on the board (arrow keys work too).
- **Finished games:** kept in `data/games` (Mac app: `games` next to its saved game), with a score per model. Deleting one also removes it from the score.
- **Stockfish:** an opponent from about 1320 Elo to full strength, and an analyst: evaluation bar, marks for inaccuracies (?!), mistakes (?) and blunders (??), and accuracy per player. The AIs never see the analysis. The browser version uses `engine/stockfish` or Homebrew's copy.
- **Referee:** `lib/game.js`. Three illegal moves in a turn pause the game: try again or forfeit. Quota or network errors never count as illegal moves.
- **Saved game:** `data/current.json`, reopened at the next start.
- **Tests:** `npm test`

## Licence

Copyright (C) 2026 Cedric Ingrand

Chess Duel is free software: you can redistribute it and modify it under the terms of the GNU General Public License version 3, as published by the Free Software Foundation. It comes with no warranty. The full text is in [LICENSE](LICENSE).

The rules of chess come from [chess.js](https://github.com/jhlywa/chess.js), under the BSD 2-Clause License.

### Stockfish

The Mac app contains [Stockfish 19](https://github.com/official-stockfish/Stockfish/tree/sf_19), unmodified, under the GNU General Public License version 3. It runs as a separate program. The licence and source details are in the app under `Contents/Resources/Stockfish`. When giving the DMG to others, offer the matching source with it: `engine/source` holds the source archive and the neural network.
