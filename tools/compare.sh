#!/usr/bin/env bash
# Before a push: what does a visitor see differently from the version that is live? (tests/browser/compare.js)
#   tools/compare.sh [mark or commit] [folder for the pictures]      default: the newest mark, else origin/main
# Needs Chrome, Playwright and the build data in docs/data (tools/site_data.sh); DATA=<folder> takes the data from there.
set -euo pipefail
cd "$(dirname "$0")/.."
old=${1:-$(git tag -l 'site-*' | sort | tail -1)}; old=${old:-origin/main}
data=${DATA:-$PWD/docs/data}; tmp=$(mktemp -d); trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$tmp"' EXIT
mkdir "$tmp/old" "$tmp/new"; git archive "$old" docs | tar x --strip-components=1 -C "$tmp/old"; tar c --exclude=./data -C docs . | tar x -C "$tmp/new"
for v in old new; do ln -sfn "$data" "$tmp/$v/data"; done
(cd "$tmp/old" && exec python3 -m http.server 8781 > /dev/null 2>&1) & (cd "$tmp/new" && exec python3 -m http.server 8782 > /dev/null 2>&1) &
sleep 1; echo "Old: $old. New: the files here."
node tests/browser/compare.js http://localhost:8781/ http://localhost:8782/ "${2:-/tmp/compare}"
