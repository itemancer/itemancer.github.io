#!/usr/bin/env bash
# Takes the site back to an older version: tools/rollback.sh <mark or commit>      (.github/workflows/rollback.yml runs it)
# Makes ONE new commit in which docs, extractor and tests are as they were then. Nothing is deleted from the history, so
# going forward again is the same command with a newer mark. Tools go back too, but tools that are newer than that version
# stay: the workflows need them. Workflows, the relay, the PC helper and the Android app are published on their own and stay.
set -euo pipefail
to=$(git rev-parse --verify --quiet "$1^{commit}") || { echo "::error::There is no version called $1"; exit 1; }
git merge-base --is-ancestor "$to" HEAD || { echo "::error::$1 was never on this branch"; exit 1; }
git rm -r -q docs extractor tests
git checkout -q "$to" -- docs extractor tests tools
git checkout -q HEAD -- tools/rollback.sh 2>/dev/null || true
if git diff --cached --quiet; then echo "Already the same as $1"; exit 0; fi
git commit -q -m "Back to $1 ($(git log -1 --format='%h, %cd' --date=format:'%b %d %H:%M' "$to")): $(git log -1 --format=%s "$to" | cut -c1-80)"
git log -1 --format='%h %s'
