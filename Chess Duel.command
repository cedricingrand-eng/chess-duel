#!/bin/zsh
# Double-click to play. Close this window to quit.
cd "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if curl -s -o /dev/null http://localhost:5210/api/state; then
  open http://localhost:5210
  exit 0
fi
[ -d node_modules ] || npm install --no-fund --no-audit
(sleep 1; open http://localhost:5210) &
exec node server.js
