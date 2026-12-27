#!/bin/zsh
# Builds dist/Chess Duel.app. CONFIG=debug builds the self-test version into dist-debug instead.
set -euo pipefail
cd "${0:A:h}/.."
CONFIG=${CONFIG:-release}
scripts/build_stockfish.sh
[[ $CONFIG == debug ]] && DIST=dist-debug || DIST=dist
swift build -c $CONFIG --scratch-path .build-$CONFIG
APP="$DIST/Chess Duel.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web/"{lib,vendor} "$APP/Contents/Helpers" "$APP/Contents/Resources/Stockfish"
cp .build-$CONFIG/$CONFIG/ChessDuel "$APP/Contents/MacOS/"
cp Support/Info.plist "$APP/Contents/"
cp ../engine/stockfish "$APP/Contents/Helpers/"
cp ../engine/{Copying.txt,AUTHORS} "$APP/Contents/Resources/Stockfish/"
cat > "$APP/Contents/Resources/Stockfish/SOURCE.txt" <<TXT
Stockfish $(<../engine/VERSION), unmodified, under the GNU General Public License version 3 (Copying.txt).

Source: https://github.com/official-stockfish/Stockfish/archive/refs/tags/sf_$(<../engine/VERSION).tar.gz
Neural network, built into the program: https://tests.stockfishchess.org/api/nn/$(cd ../engine/source && ls nn-*.nnue)
Built with: make profile-build ARCH=apple-silicon COMP=clang
TXT
cp Support/Credits.html ../LICENSE "$APP/Contents/Resources/"
cp Support/AppIcon.icns "$APP/Contents/Resources/"
cp ../public/* "$APP/Contents/Resources/web/"
cp ../lib/{game,cli,controller,history,stockfish,analysis}.js "$APP/Contents/Resources/web/lib/"
cp ../node_modules/chess.js/dist/esm/chess.js "$APP/Contents/Resources/web/vendor/"
cp ../node_modules/chess.js/LICENSE "$APP/Contents/Resources/web/vendor/chess.js-LICENSE"
# The test version may talk to a stand-in API on this Mac.
[[ $CONFIG == debug ]] && plutil -insert NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' "$APP/Contents/Info.plist"
codesign --force --sign - --identifier org.stockfishchess.stockfish "$APP/Contents/Helpers/stockfish"
codesign --force --sign - --identifier fr.heavyweightstudios.chessduel "$APP"
codesign --verify --deep --strict "$APP"
echo "Built $PWD/$APP"
