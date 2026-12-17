"""Weekly STRATZ tables for the timing model: per-minute hero curves and lane results.

state/hero_curves.csv  hero, position, minute: games, games still going at that minute (gives the
                 game-length spread), average net worth, last hits and XP. STRATZ has no win
                 rate per minute, so timings come from these curves plus stored match lengths.
state/lane_outcome.csv hero vs hero (with = 0) and hero with hero (with = 1) in the laning stage:
                 games, wins, draws, losses, stomp wins, stomp losses.

About 60 requests, so collect_matches.py refreshes them once every REFRESH_DAYS.
"""
import calendar
import json
import os
import time

REFRESH_DAYS = 7
HEROES_PER_CURVE_QUERY = 20
HEROES_PER_LANE_QUERY = 5
HEROES_PER_TIMING_QUERY = 5
TIMING_FIELDS = "itemId time matchCount winCount"
TIMING_COLUMNS = ["bracket", "hero_id", "pos", "item_id", "minute", "games", "wins"]
TIMING_MIN_GAMES = 50       # a time step needs this many games to count in the summary
TIMING_MIN_SHARE = 0.01     # ... and at least this share of the item's games
CURVE_FIELDS = "heroId time matchCount remainingMatchCount networth cs xp"
LANE_FIELDS = "heroId1 heroId2 matchCount winCount drawCount lossCount stompWinCount stompLossCount"
CURVE_COLUMNS = ["hero_id", "pos", "minute", "games", "games_left", "networth", "cs", "xp"]
LANE_COLUMNS = ["hero_id", "other_id", "with", "games", "wins", "draws", "losses", "stomp_wins", "stomp_losses"]


def chunks(items, size):
    return [items[i:i + size] for i in range(0, len(items), size)]


def curve_query(heroes, pos):
    return ("{ heroStats { stats(heroIds: [%s], positionIds: [POSITION_%d], groupByTime: true) { %s } } }"
            % (",".join(map(str, heroes)), pos, CURVE_FIELDS))


def lane_query(heroes):
    parts = [f"w{h}: laneOutcome(heroId: {h}, isWith: true) {{ {LANE_FIELDS} }} "
             f"v{h}: laneOutcome(heroId: {h}, isWith: false) {{ {LANE_FIELDS} }}" for h in heroes]
    return "{ heroStats { " + " ".join(parts) + " } }"


def curve_rows(answer, pos):
    return [{"hero_id": r["heroId"], "pos": pos, "minute": r["time"], "games": r.get("matchCount"),
             "games_left": r.get("remainingMatchCount"), "networth": r.get("networth"), "cs": r.get("cs"), "xp": r.get("xp")}
            for r in (answer.get("heroStats") or {}).get("stats") or [] if r.get("heroId") is not None]


def lane_rows(answer):
    rows = []
    for alias, items in ((answer.get("heroStats") or {}).items()):
        for r in items or []:
            if r.get("heroId1") is None or r.get("heroId2") is None:
                continue
            rows.append({"hero_id": r["heroId1"], "other_id": r["heroId2"], "with": int(alias[0] == "w"),
                         "games": r.get("matchCount"), "wins": r.get("winCount"), "draws": r.get("drawCount"),
                         "losses": r.get("lossCount"), "stomp_wins": r.get("stompWinCount"), "stomp_losses": r.get("stompLossCount")})
    return rows


def due(last_utc, now=None):
    """last_utc: "curves_collected_utc" from last_run.json (file times reset on every clone)."""
    try:
        last = calendar.timegm(time.strptime(last_utc, "%Y-%m-%dT%H:%M:%SZ"))
    except (TypeError, ValueError):
        return True
    return (now or time.time()) - last > REFRESH_DAYS * 86400


def collect(heroes, stratz, sleep, wait):
    """Returns (curve rows, lane rows, failed requests)."""
    curves, lanes, failed = [], [], 0
    jobs = [(curve_query(c, p), lambda a, p=p: curves.extend(curve_rows(a, p)))
            for p in range(1, 6) for c in chunks(heroes, HEROES_PER_CURVE_QUERY)]
    jobs += [(lane_query(c), lambda a: lanes.extend(lane_rows(a))) for c in chunks(heroes, HEROES_PER_LANE_QUERY)]
    for query, keep in jobs:
        sleep(wait)
        try:
            keep(stratz(query))
        except RuntimeError as err:
            failed += 1
            print(f"  curves/lanes request failed: {str(err)[:120]}")
    return curves, lanes, failed


def load_meta(state_dir):
    try:
        with open(os.path.join(state_dir, "curves_meta.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_meta(meta, state_dir):
    os.makedirs(state_dir, exist_ok=True)
    with open(os.path.join(state_dir, "curves_meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)



# ---------------------------------------------------------------- item timing
# STRATZ itemFullPurchase: for each hero and position, each item's completion time (in steps of a
# few minutes) with games and wins. Gives "finish Battle Fury by 14 min" with the win rates behind it.
def timing_query(heroes, bracket=None):
    """One alias per hero and position (h<hero>p<pos>); the answer rows carry no position of their own.
    bracket: one rank group (run.BRACKETS name), or None for all ranks."""
    b = f", bracketBasicIds: [{bracket}]" if bracket else ""
    return "{ heroStats { " + " ".join(
        f"h{h}p{p}: itemFullPurchase(heroId: {h}, positionIds: [POSITION_{p}]{b}) {{ {TIMING_FIELDS} }}"
        for h in heroes for p in range(1, 6)) + " } }"


def timing_rows(answer, bracket=""):
    rows = []
    for alias, items in (answer.get("heroStats") or {}).items():
        h, p = alias[1:].split("p")
        for r in items or []:
            if r.get("itemId") is None or r.get("time") is None:
                continue
            rows.append({"bracket": bracket, "hero_id": int(h), "pos": int(p), "item_id": r["itemId"], "minute": int(r["time"]),
                         "games": int(r.get("matchCount") or 0), "wins": int(r.get("winCount") or 0)})
    return rows


def collect_timing(heroes, stratz, sleep, wait, brackets=()):
    """(rows, failed requests): all ranks (bracket "") and then each rank group in brackets,
    HEROES_PER_TIMING_QUERY heroes per request."""
    rows, failed = [], 0
    for bracket in [None, *brackets]:
        for c in chunks(heroes, HEROES_PER_TIMING_QUERY):
            sleep(wait)
            try:
                rows += timing_rows(stratz(timing_query(c, bracket)), bracket or "")
            except RuntimeError as err:
                failed += 1
                print(f"  item timing request failed ({bracket or 'all ranks'}): {str(err)[:120]}")
    return rows, failed


def timing_tables(rows, const, brackets=()):
    """Table name -> summary rows: item_timing (all ranks) and item_timing_<bracket> per rank group.
    Rows saved before ranks were added have no bracket column and count as all ranks."""
    out = {"item_timing": timing_summary([r for r in rows if not r.get("bracket")], const)}
    for b in brackets:
        out[f"item_timing_{b.lower()}"] = timing_summary([r for r in rows if r.get("bracket") == b], const)
    return out


def timing_summary(rows, const=None):
    """Per hero, position and item: aim_by = the latest time step whose win rate is still at least the
    item's overall win rate (steps with TIMING_MIN_GAMES games or more); win rates up to and after it."""
    by = {}
    for r in rows:
        by.setdefault((int(r["hero_id"]), int(r["pos"]), int(r["item_id"])), []).append(
            (int(r["minute"]), int(r["games"]), int(r["wins"])))
    out = []
    for (h, p, i), steps in sorted(by.items()):
        # STRATZ steps are 1 minute: a thin late minute that won by luck must not move the target
        floor = max(TIMING_MIN_GAMES, TIMING_MIN_SHARE * sum(g for _, g, _ in steps))
        steps = sorted(s for s in steps if s[1] >= floor)
        games = sum(g for _, g, _ in steps)
        if len(steps) < 2 or not games:
            continue
        overall = sum(w for _, _, w in steps) / games
        good = [t for t, g, w in steps if w / g >= overall]
        if not good:
            continue
        aim = max(good)           # every later time step wins less than the item's average
        early = [(g, w) for t, g, w in steps if t <= aim]
        late = [(g, w) for t, g, w in steps if t > aim]
        eg, ew = sum(g for g, _ in early), sum(w for _, w in early)
        lg, lw = sum(g for g, _ in late), sum(w for _, w in late)
        out.append({"hero_id": h, "hero": const.hero_name.get(h, h) if const else h, "pos": p, "item_id": i,
                    "item": const.item_name.get(i, i) if const else i, "games": games, "aim_by": aim,
                    "win_by_aim": round(ew / eg, 4) if eg else "", "win_after": round(lw / lg, 4) if lg else "",
                    "games_after": lg})
    return out
