#!/bin/zsh
# Builds dist/Chess Duel.app. CONFIG=debug builds the self-test version into dist-debug instead.
set -euo pipefail
cd "${0:A:h}/.."
CONFIG=${CONFIG:-release}
[[ $CONFIG == debug ]] && DIST=dist-debug || DIST=dist
swift build -c $CONFIG --scratch-path .build-$CONFIG
APP="$DIST/Chess Duel.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web/"{lib,vendor}
cp .build-$CONFIG/$CONFIG/ChessDuel "$APP/Contents/MacOS/"
cp Support/Info.plist "$APP/Contents/"
cp Support/AppIcon.icns "$APP/Contents/Resources/"
cp ../public/* "$APP/Contents/Resources/web/"
cp ../lib/{game,cli,controller,history}.js "$APP/Contents/Resources/web/lib/"
cp ../node_modules/chess.js/dist/esm/chess.js "$APP/Contents/Resources/web/vendor/"
cp ../node_modules/chess.js/LICENSE "$APP/Contents/Resources/web/vendor/chess.js-LICENSE"
# The test version may talk to a stand-in API on this Mac.
[[ $CONFIG == debug ]] && plutil -insert NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}' "$APP/Contents/Info.plist"
codesign --force --sign - --identifier fr.heavyweightstudios.chessduel "$APP"
codesign --verify --strict "$APP"
echo "Built $PWD/$APP"
