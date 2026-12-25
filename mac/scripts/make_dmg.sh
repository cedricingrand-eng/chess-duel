#!/bin/zsh
# Builds the app and puts it in dist/Chess-Duel-<version>.dmg, next to a link to Applications.
set -euo pipefail
cd "${0:A:h}/.."
CONFIG=release scripts/build_app.sh
VERSION=$(plutil -extract CFBundleShortVersionString raw Support/Info.plist)
DMG="dist/Chess-Duel-$VERSION.dmg"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
ditto "dist/Chess Duel.app" "$STAGE/Chess Duel.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$DMG"
hdiutil create -quiet -volname "Chess Duel" -srcfolder "$STAGE" -format UDZO "$DMG"
hdiutil verify -quiet "$DMG"
echo "Built $PWD/$DMG"
