"""Turbo matches with items, buy times and gold: the data a Turbo build will need. Nothing on the site uses it yet.

enchant.py already downloads about 2,400 parsed matches a day from OpenDota, and about 3 in 10 are Turbo. The same
answers hold every purchase and the gold per minute, so keeping them costs no extra request. STRATZ's item tables
cannot be used for this: they cannot be split by game mode.

Stored in state/turbo/<day the match started, UTC>.json.gz, one file per day (as in purchases.py, whose load and save are used):
  {match id: {"t": start, "d": seconds, "rw": 1 = Radiant won, "p": players}}
player = [hero id, 1 = Radiant, position (0 = not known yet), items at the end, neutral item,
          [[item id, second], ...] purchases in order (below 0 = before the horn; after the first minute without
          items of SMALL gold or less: wards, healing, teleports),
          gold earned so far in hundreds at minute 0, 2, 4, ..., skills in the order they were learned]
Positions come from STRATZ a day later: enchant.fill() asks for them, positions() copies them.
No names and no account ids.
"""
import enchant
import purchases

FOLDER = "turbo"
KEEP_DAYS = 60
SMALL = 100
STEP = 2             # minutes between stored gold values; a Turbo game lasts about 20
SLOTS = [f"item_{i}" for i in range(6)]


def compact(match, items):
    """OpenDota match -> the stored shape, or None when it is not a complete, parsed Turbo match.
    items = {item key: (id, cost)}"""
    players = match.get("players") or []
    if match.get("game_mode") != enchant.TURBO or len(players) != 10:
        return None
    out = []
    for p in players:
        if not p.get("hero_id") or not p.get("purchase_log") or not p.get("gold_t"):
            return None
        out.append([p["hero_id"], int((p.get("player_slot") or 0) < 128), 0, [p[s] for s in SLOTS if p.get(s)], p.get("item_neutral") or 0,
                    [[items[b["key"]][0], b["time"]] for b in p["purchase_log"]
                     if b.get("key") in items and (b["time"] < 60 or items[b["key"]][1] > SMALL)],
                    [round(g / 100) for g in p["gold_t"][::STEP]], enchant.skills(p)])
    return {"t": match.get("start_time") or 0, "d": match.get("duration") or 0, "rw": int(bool(match.get("radiant_win"))), "p": out}


def add(days, match_id, match, items):
    """Keep the match if it is Turbo. Returns the day that changed, or None."""
    m = compact(match, items)
    if not m:
        return None
    day = purchases.day(m)
    days.setdefault(day, {})[str(match_id)] = m
    return day


def positions(days, enchants):
    """Copy the positions STRATZ gave for the same matches. Returns the days that changed."""
    changed = set()
    for day, got in days.items():
        for k, m in got.items():
            if any(p[2] for p in m["p"]):
                continue
            known = {p[0]: p[4] for p in (enchants.get(k) or {}).get("p", []) if len(p) > 4 and p[4]}
            for p in m["p"]:
                if known.get(p[0]):
                    p[2] = known[p[0]]
                    changed.add(day)
    return changed


def prune(days, now, patch_start=None):
    """Forget matches of an older patch or older than KEEP_DAYS. Returns the days that changed."""
    oldest, changed = max(now - KEEP_DAYS * 86400, patch_start or 0), set()
    for day, got in days.items():
        old = [k for k, m in got.items() if m["t"] < oldest]
        for k in old:
            del got[k]
        if old:
            changed.add(day)
    return changed


def count(days):
    return sum(map(len, days.values()))
