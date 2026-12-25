#!/bin/zsh
# Builds Stockfish from its official source into engine/, unmodified. Used by the Mac app and the browser version.
# engine/source keeps the exact source and neural network, which must be offered with every copy given to others (GPL v3).
set -euo pipefail
cd "${0:A:h}/../.."
VERSION=19
SHA=519b653d0d1ffb96531d982ccbe5c6a19425e8388e0e3c2f70f34b424ab32d76
URL="https://github.com/official-stockfish/Stockfish/archive/refs/tags/sf_$VERSION.tar.gz"
if [[ -x engine/stockfish && "$(cat engine/VERSION 2>/dev/null)" == "$VERSION" ]]; then echo "Stockfish $VERSION is already built"; exit 0; fi

mkdir -p engine/source
TAR="engine/source/stockfish-$VERSION-source.tar.gz"
[[ -f $TAR ]] || { curl -fsSL -o "$TAR.part" "$URL"; mv "$TAR.part" "$TAR"; }
echo "$SHA  $TAR" | shasum -a 256 -c - >/dev/null

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
tar xzf "$TAR" -C "$WORK" --strip-components 1
cp engine/source/*.nnue "$WORK/src/" 2>/dev/null || true   # Stockfish's build checks it, and downloads it if missing
make -C "$WORK/src" -j "$(sysctl -n hw.logicalcpu)" profile-build ARCH=apple-silicon COMP=clang > engine/build.log 2>&1
strip "$WORK/src/stockfish"
cp "$WORK/src/"nn-*.nnue engine/source/
cp "$WORK/Copying.txt" "$WORK/AUTHORS" engine/
cp "$WORK/src/stockfish" engine/stockfish
echo $VERSION > engine/VERSION
echo "Built engine/stockfish"
