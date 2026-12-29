#!/usr/bin/env python3
"""How much data Itemancer has collected, counted from the public data branch. Standard library only.
Used by the update every 3 days:  python3 tools/data_volume.py   prints one JSON object."""
import concurrent.futures
import gzip
import json
import time
import urllib.error
import urllib.request
from collections import Counter

BASE = "https://raw.githubusercontent.com/itemancer/itemancer.github.io/data/"
DAY = 86400


def get(path):
    for left in (2, 1, 0):
        try:
            with urllib.request.urlopen(BASE + path, timeout=120) as r:
                raw = r.read()
            return json.loads(gzip.decompress(raw) if path.endswith(".gz") else raw)
        except urllib.error.HTTPError as err:
            if err.code == 404:
                return None                 # a day without a file
            if not left:
                raise
        except OSError:
            if not left:
                raise
        time.sleep(5)


def main():
    now = time.time()
    run = get("out/last_run.json")
    matches = get("state/guide_matches.json.gz")
    day = lambda t: time.strftime("%Y-%m-%d", time.gmtime(t))
    per_day = Counter(day(m["t"]) for m in matches.values())
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        files = [f or {} for f in pool.map(lambda d: get(f"state/purchases/{d}.json.gz"), sorted(per_day))]
    known = {k: v for f in files for k, v in f.items() if k in matches}
    with_gold = sum(isinstance(v, list) for v in known.values())
    wins = Counter((p[0], p[1]) for m in matches.values() for p in m["p"] if p[3])
    full_days = [day(now - n * DAY) for n in (1, 2, 3)]
    print(json.dumps({
        "patch": run.get("patch"),
        "hours_since_data_update": round((now - time.mktime(time.strptime(run["run_utc"][:19], "%Y-%m-%dT%H:%M:%S")) + time.timezone) / 3600, 1),
        "matches_stored": len(matches),
        "turbo_matches_stored": run.get("turbo_matches_stored", 0),
        "matches_played_in_last_3_days": sum(m["t"] > now - 3 * DAY for m in matches.values()),
        "matches_per_day_last_3_full_days": {d: per_day[d] for d in full_days},
        "oldest_match": min(per_day), "newest_match": max(per_day),
        "matches_with_gold_and_buy_times": with_gold,
        "percent_with_gold_and_buy_times": round(100 * with_gold / len(matches), 1),
        "gold_not_available_from_stratz": len(known) - with_gold,
        "hero_positions_300_wins_or_more": sum(v >= 300 for v in wins.values()),
        "hero_positions_100_to_299_wins": sum(100 <= v < 300 for v in wins.values()),
    }, indent=1))


if __name__ == "__main__":
    main()
