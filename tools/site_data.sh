#!/usr/bin/env bash
# Copies the files the page needs into docs/data, so visitors get everything from the site itself.
# (GitHub's raw file address, used before, limits how much each visitor may download.)
# Run by .github/workflows/pages.yml just before publishing; docs/data is never committed.
#   docs/data/...        from the data branch, out/ (hero files and four small tables)
#   docs/data/const/...  hero, item and ability names from odota/dotaconstants
set -euo pipefail
cd "$(dirname "$0")/.."
repo="${DATA_REPO:-https://github.com/itemancer/itemancer.github.io.git}"
const="https://raw.githubusercontent.com/odota/dotaconstants/master/build"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
rm -rf docs/data; mkdir -p docs/data/const

# Only the files listed are downloaded, not the whole branch
for n in 1 2 3; do      # GitHub refuses a download now and then
  git clone -q --depth 1 --branch data --filter=blob:none --no-checkout "$repo" "$tmp/d" && break
  [ "$n" = 3 ] && { echo "::error::the data could not be downloaded"; exit 1; }
  rm -rf "$tmp/d"; sleep $((n * 20))
done
git -C "$tmp/d" sparse-checkout set --no-cone '/out/hero/' '/out/hero_pos.csv' '/out/item_counters.csv' '/out/last_run.json' '/out/ability_icons.json'
git -C "$tmp/d" checkout -q
cp -r "$tmp/d/out/." docs/data/

# If one of these cannot be downloaded, the page gets it from the original address
for f in heroes items ability_ids abilities; do
  curl -sfL --retry 3 --max-time 60 "$const/$f.json" -o "docs/data/const/$f.json" && python3 -m json.tool "docs/data/const/$f.json" > /dev/null \
    || { echo "::warning::$f.json not copied"; rm -f "docs/data/const/$f.json"; }
done

# Never publish half a copy: stopping here keeps the last good site online
n=$(ls docs/data/hero/*.json | wc -l)
[ "$n" -ge 600 ] || { echo "::error::only $n hero files"; exit 1; }
[ "$(wc -l < docs/data/hero_pos.csv)" -ge 500 ] || { echo "::error::hero_pos.csv is too short"; exit 1; }
python3 -m json.tool docs/data/last_run.json > /dev/null
echo "$n hero files, $(du -sh docs/data | cut -f1) in docs/data"
