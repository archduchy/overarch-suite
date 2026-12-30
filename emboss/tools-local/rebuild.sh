#!/usr/bin/env bash
# Rebuilds the packages whose built copies other checks, the CLI and the MCP server read.
# rebuild.sh [copy folder, default open-pencil]
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "${1:-$here/../open-pencil}" && pwd)"
export PATH="$here/node_modules/bun/bin:$PATH"; log="$here/../wt/chk"; mkdir -p "$log"
b() {
  cd "$root/packages/$1" || return 1
  bash "$here/slot.sh" run bunx tsdown --config tsdown.config.ts > "$log/build-$1.log" 2>&1
  r=$?; echo "build $1 $r"; return $r
}
# std first: every other package reads its built copy, also in the live copy at go-live.
(b std) || exit 1
if [ -d "$root/packages/pixels" ]; then (b pixels) || exit 1; fi
(b scene-graph) || exit 1
(b collab) & (b fig) & (b dom-css) & (b kiwi) & wait
(b core) || exit 1
(b vue) & (b mcp) & wait
(b cli)
