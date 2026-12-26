#!/bin/zsh
# Double-click to start the game.
cd "${0:A:h}/.." || exit 1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
clear
if ! command -v node >/dev/null; then
  echo "The game needs Node.js. Get it from https://nodejs.org (version 22 or newer), then double-click this file again."
elif [[ ! -d node_modules ]] && ! npm install --ignore-scripts --no-fund --no-audit; then
  echo "The parts of the game could not be fetched. Is there internet?"
else
  node tools/start.ts
fi
echo; read -k1 "?Press any key to close this window."
