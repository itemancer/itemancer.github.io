"""When each player bought each big item, and how rich they were: the data a win model will need.

Winners finish expensive items because they are ahead, so item win rates mix up the item and the
lead. Comparing players with the same gold at the moment of buying separates the two. For that, each
stored guide match (draft.py) gets its purchases and net worth from STRATZ, BATCH single-match
lookups per request, newest first, up to REQUESTS_PER_RUN requests a run.

Stored in state/purchases/<day the match started, UTC>.json.gz. One file per day keeps each far below
GitHub's 100 MB limit, and a run rewrites only the days it changed:
  {match id: [[hero id, [[item id, minute], ...], [net worth at minute 0, 5, 10, ...], [[item id, copies], ...]], ...]}
The last list is what the player bought before 0:00, at any price (starts.py). Matches stored before Dec 30 2026 have
none: they are asked for once more, after the new ones.
Net worth is in hundreds of gold. Items cost MIN_COST gold or more. Position, side, result and final
items are in guide_matches under the same match id and hero.
A number instead of a list = how often STRATZ was asked without having the match's purchases.
"""
import gzip
import json
import os
import time
from collections import Counter

BATCH = 5                  # bigger requests make STRATZ fail now and then ("Error trying to resolve field")
REQUESTS_PER_RUN = 300     # 1,500 matches a run
MAX_SECONDS = 15 * 60      # stop here: the job itself has 45 min for everything
MAX_FAILURES = 3           # in a row
TRIES = 2
MIN_COST = 1000
STEP = 5                   # minutes between stored net worth values
FOLDER = "purchases"
FIELDS = "id players { heroId stats { networthPerMinute itemPurchases { itemId time } } }"


def query(ids):
    return "{ " + " ".join("m%d: match(id: %d) { %s }" % (n, int(i), FIELDS) for n, i in enumerate(ids)) + " }"


def parse(match, item_cost):
    """STRATZ match -> the stored player list, or None when it has no purchase data."""
    out = []
    for p in (match or {}).get("players") or []:
        stats = p.get("stats") or {}
        worth, bought = stats.get("networthPerMinute"), stats.get("itemPurchases")
        if not p.get("heroId") or not worth or not bought:
            continue
        buys = sorted((max(0, b["time"] // 60), b["itemId"]) for b in bought
                      if b.get("itemId") and b.get("time") is not None and item_cost.get(b["itemId"], 0) >= MIN_COST)
        first = Counter(b["itemId"] for b in bought if b.get("itemId") and b.get("time") is not None and b["time"] <= 0)
        out.append([p["heroId"], [[i, m] for m, i in buys], [round((w or 0) / 100) for w in worth[::STEP]], sorted(map(list, first.items()))])
    return out or None


def day(match):
    return time.strftime("%Y-%m-%d", time.gmtime(match.get("t", 0)))


def load(state_dir, folder=FOLDER):
    """{day: {match id as text: players or tries}}. turbo.py keeps its days in another folder."""
    folder, out = os.path.join(state_dir, folder), {}
    for name in sorted(os.listdir(folder)) if os.path.isdir(folder) else []:
        if name.endswith(".json.gz"):
            with gzip.open(os.path.join(folder, name), "rt", encoding="utf-8") as f:
                out[name[:-8]] = json.load(f)
    return out


def save(days, state_dir, changed, folder=FOLDER):
    folder = os.path.join(state_dir, folder)
    os.makedirs(folder, exist_ok=True)
    for d in changed:
        path = os.path.join(folder, d + ".json.gz")
        if days.get(d):
            with gzip.open(path, "wt", encoding="utf-8") as f:
                json.dump(days[d], f, separators=(",", ":"))
        elif os.path.exists(path):
            os.remove(path)


def missing(matches, days, starts=False):
    """Stored match keys still to ask for: those without purchases first, then those without the starts, newest first."""
    def tries(k):
        got = days.get(day(matches[k]), {}).get(str(k), 0)
        return TRIES if isinstance(got, list) else got

    def no_start(k):
        got = days.get(day(matches[k]), {}).get(str(k), 0)
        return isinstance(got, list) and any(len(p) < 4 for p in got)
    return sorted((k for k in matches if no_start(k)), key=lambda k: -matches[k].get("t", 0)) if starts else sorted((k for k in matches if tries(k) < TRIES), key=lambda k: -matches[k].get("t", 0))


def prune(days, matches):
    """Drop matches that are no longer stored. Returns the days that changed."""
    kept, changed = {str(k) for k in matches}, set()
    for d, got in days.items():
        old = [k for k in got if k not in kept]
        for k in old:
            del got[k]
        if old:
            changed.add(d)
    return changed


def collect(matches, days, item_cost, stratz, sleep, wait, requests=REQUESTS_PER_RUN, clock=time.monotonic):
    """Ask for up to requests x BATCH matches. Returns (added, failed requests, changed days).

    One failed request is normal (STRATZ cannot resolve a match): its matches count one try once a later
    request works, so they do not block the queue. MAX_FAILURES in a row = rate limit or outage: stop."""
    todo, added, failed, changed, row, stop = missing(matches, days) + missing(matches, days, starts=True), 0, 0, set(), [], clock() + MAX_SECONDS

    def tried(k, players=None):
        d = day(matches[k])
        store = days.setdefault(d, {})
        old = store.get(str(k), 0)
        # Asked again for the starts only: without an answer the match keeps what it has, and is not asked a third time
        store[str(k)] = players or ([[*p[:3], []] for p in old] if isinstance(old, list) else old + 1)
        changed.add(d)

    for start in range(0, min(len(todo), requests * BATCH), BATCH):
        if clock() > stop:
            break
        ids = todo[start:start + BATCH]
        sleep(wait)
        try:
            got = {str(m["id"]): parse(m, item_cost) for m in stratz(query(ids)).values() if m and m.get("id")}
        except RuntimeError as err:
            failed += 1
            row.append(ids)
            print(f"  purchases failed: {str(err)[:200]}")
            if len(row) >= MAX_FAILURES:
                break
            continue
        for k in [k for batch in row for k in batch]:
            tried(k)
        row = []
        for k in ids:
            players = got.get(str(k))
            tried(k, players)
            added += bool(players)
    return added, failed, changed


def count(days):
    return sum(isinstance(v, list) for got in days.values() for v in got.values())


def count_starts(days):
    return sum(isinstance(v, list) and any(len(p) > 3 and p[3] for p in v) for got in days.values() for v in got.values())
