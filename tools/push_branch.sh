#!/usr/bin/env bash
# Saves the commit in this folder as the only commit of a branch: tools/push_branch.sh <branch>   (needs GH_TOKEN)
# Up to three tries: on Dec 29, 2026 GitHub did not take one push, and the matches of that run were lost.
for n in 1 2 3; do
  git push -q -f "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git" "$1" && exit 0
  echo "::warning::try $n: GitHub did not take the branch $1"
  sleep $((n * ${WAIT:-20}))
done
exit 1
