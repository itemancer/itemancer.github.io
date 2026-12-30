#!/usr/bin/env bash
# Downloads one branch of this repository into a new folder: tools/get_branch.sh <branch> <folder>     (GH_TOKEN if there is one)
# Exit code 2: the branch does not exist. 1: GitHub did not give it, three times.
# On Dec 30, 2026 GitHub refused one download (403) and the data update of that morning did not happen. A refused question
# must never look like "there is no branch": the data run would then start empty and overwrite all stored matches.
url="https://${GH_TOKEN:+x-access-token:$GH_TOKEN@}github.com/${GITHUB_REPOSITORY}.git"
for n in 1 2 3; do
  git ls-remote --exit-code --heads "$url" "$1" > /dev/null; answer=$?
  [ "$answer" = 2 ] && exit 2
  [ "$answer" = 0 ] && git clone -q --depth 1 --branch "$1" "$url" "$2" && exit 0
  rm -rf "${2:?}"
  echo "::warning::try $n: GitHub did not give the branch $1"
  sleep $((n * ${WAIT:-20}))
done
exit 1
