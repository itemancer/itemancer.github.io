"""Timing tables (step 3): when a hero is strongest, how much its lane matters, who wins lanes.

Inputs: stored guide matches (draft.py), their details (match_details.py: game length, lane
results), and the weekly STRATZ tables in data/state (curves.py: per-minute curves, lane results).

hero_timing.csv     hero, pos, game length bucket: games, wins, win rate, lift vs the hero's own
                    win rate in timed games, and the bucket where it does best (peak = 1).
lane_impact.csv     hero, pos, lane result (won / draw / lost, stomps included): games, win rate.
                    lane_swing = win rate after a won lane minus after a lost lane, on every row;
                    swing_vs_pos = that minus the position's average swing (the sample's lean, see
                    below, inflates every swing alike, so compare heroes with this column).
lane_matchup.csv    hero vs hero (with = 0) and with hero (with = 1) in the laning stage from STRATZ:
                    games, lane win rate (draw = half), stomp rate.
power_curve.csv     hero, pos: net worth at 10, 20 and 30 min against the position's average
                    (1.0 = average), and the share of its games still going at 35 min (STRATZ curves
                    stop at minute 35): high = the hero's games run long.

Guide matches are collected because one hero WON (draft.guide_heroes), so those heroes are left
out of every win count, as in draft.count. The rest still lean towards the guide hero's team, so
hero_timing compares each hero with its own average in the same matches: the lean cancels out.
"""
import csv
import os
from collections import defaultdict

import curves
import draft

BRACKETS = ["HERALD_GUARDIAN", "CRUSADER_ARCHON", "LEGEND_ANCIENT", "DIVINE_IMMORTAL"]   # same as run.BRACKETS

BUCKETS = [(0, 25, "under 25"), (25, 35, "25-35"), (35, 45, "35-45"), (45, 10 ** 6, "45+")]
SMOOTH = 50            # virtual games at the hero's own win rate (as build.smoothed)
MIN_BUCKET_GAMES = 30  # a bucket needs this many games to be called the peak
MIN_LANE_GAMES = 50
CURVE_MINUTES = (10, 20, 30)
# Lane index in match_details "l" ([top, mid, bottom]) by side and position
LANE = {(1, 1): 2, (1, 5): 2, (1, 2): 1, (1, 3): 0, (1, 4): 0,
        (0, 1): 0, (0, 5): 0, (0, 2): 1, (0, 3): 2, (0, 4): 2}


def bucket(seconds):
    m = seconds / 60
    return next(label for lo, hi, label in BUCKETS if lo <= m < hi)


def lane_result(outcome, radiant):
    """'won' / 'draw' / 'lost' for the player's side, None when unknown."""
    if not outcome:
        return None
    if outcome == "TIE":
        return "draw"
    side = outcome.split("_")[0]
    if side not in ("RADIANT", "DIRE"):
        return None
    return "won" if (side == "RADIANT") == bool(radiant) else "lost"


def _players(matches, details):
    """(hero, pos, radiant, win, detail) for every non-guide player of a match with details."""
    for mid, m in matches.items():
        d = details.get(str(mid))
        guides = draft.guide_heroes(m)
        if not d or "d" not in d or guides is None:
            continue
        for h, p, side, win, *_ in m["p"]:
            if h not in guides:
                yield h, p, side, win, d


def hero_timing_rows(matches, details, const):
    cells = defaultdict(lambda: [0, 0])
    for h, p, side, win, d in _players(matches, details):
        if d.get("d"):
            for key in ((h, p, bucket(d["d"])), (h, p, None)):
                cells[key][0] += 1
                cells[key][1] += win
    rows = []
    for (h, p, b), (g, w) in sorted(cells.items(), key=lambda kv: (kv[0][0], kv[0][1], str(kv[0][2]))):
        if b is None:
            continue
        tg, tw = cells[(h, p, None)]
        base = tw / tg
        smoothed = (w + SMOOTH * base) / (g + SMOOTH)
        rows.append({"hero_id": h, "hero": const.hero_name.get(h, h), "pos": p, "length": b, "games": g, "wins": w,
                     "win_rate": round(w / g, 4), "smoothed": round(smoothed, 4), "lift": round(smoothed - base, 4), "peak": 0})
    best = {}
    for r in rows:
        k = (r["hero_id"], r["pos"])
        if r["games"] >= MIN_BUCKET_GAMES and (k not in best or r["lift"] > best[k]["lift"]):
            best[k] = r
    for r in best.values():
        r["peak"] = 1
    return rows


def lane_impact_rows(matches, details, const):
    cells = defaultdict(lambda: [0, 0])
    for h, p, side, win, d in _players(matches, details):
        lanes = d.get("l") or []
        i = LANE.get((int(bool(side)), p))
        res = lane_result(lanes[i] if i is not None and i < len(lanes) else None, side)
        if res:
            cells[(h, p, res)][0] += 1
            cells[(h, p, res)][1] += win
    rows = []
    for (h, p, res), (g, w) in sorted(cells.items()):
        rows.append({"hero_id": h, "hero": const.hero_name.get(h, h), "pos": p, "lane": res, "games": g, "wins": w,
                     "win_rate": round(w / g, 4)})
    by = defaultdict(dict)
    for r in rows:
        by[(r["hero_id"], r["pos"])][r["lane"]] = r
    for k, lanes in by.items():
        won, lost = lanes.get("won"), lanes.get("lost")
        swing = round(won["win_rate"] - lost["win_rate"], 4) if won and lost and min(won["games"], lost["games"]) >= 20 else ""
        for r in lanes.values():
            r["lane_swing"] = swing
    pos_swings = defaultdict(list)
    for (h, p), lanes in by.items():
        r = next(iter(lanes.values()))
        if r["lane_swing"] != "":
            pos_swings[p].append(r["lane_swing"])
    for r in rows:
        avg = pos_swings.get(r["pos"])
        r["swing_vs_pos"] = round(r["lane_swing"] - sum(avg) / len(avg), 4) if avg and r["lane_swing"] != "" else ""
    return rows


def _read(path):
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return list(csv.DictReader(f))


def lane_matchup_rows(state_dir, const):
    rows = []
    for r in _read(os.path.join(state_dir, "lane_outcome.csv")):
        g = int(r["games"] or 0)
        if g < MIN_LANE_GAMES:
            continue
        won = int(r["wins"] or 0) + int(r["stomp_wins"] or 0)
        h, o = int(r["hero_id"]), int(r["other_id"])
        rows.append({"hero_id": h, "hero": const.hero_name.get(h, h), "other_id": o, "other": const.hero_name.get(o, o),
                     "with": int(r["with"]), "games": g, "lane_win_rate": round((won + 0.5 * int(r["draws"] or 0)) / g, 4),
                     "stomp_rate": round(int(r["stomp_wins"] or 0) / g, 4), "stomped_rate": round(int(r["stomp_losses"] or 0) / g, 4)})
    return rows


def power_curve_rows(state_dir, const):
    curve = _read(os.path.join(state_dir, "hero_curves.csv"))
    nw = defaultdict(dict)        # (hero, pos) -> {minute: networth}
    left = defaultdict(dict)      # (hero, pos) -> {minute: games_left}
    for r in curve:
        k, m = (int(r["hero_id"]), int(r["pos"])), int(r["minute"])
        if r["networth"] not in ("", None):
            nw[k][m] = float(r["networth"])
        if r["games_left"] not in ("", None):
            left[k][m] = int(float(r["games_left"]))
    avg = {}
    for p in range(1, 6):
        for m in CURVE_MINUTES:
            vals = [v[m] for k, v in nw.items() if k[1] == p and m in v]
            avg[(p, m)] = sum(vals) / len(vals) if vals else None
    rows = []
    for (h, p), mins in sorted(nw.items()):
        row = {"hero_id": h, "hero": const.hero_name.get(h, h), "pos": p}
        for m in CURVE_MINUTES:
            a = avg.get((p, m))
            row[f"networth_{m}"] = round(mins[m]) if m in mins else ""
            row[f"vs_pos_{m}"] = round(mins[m] / a, 3) if m in mins and a else ""
        games = left[(h, p)]
        start, last = games.get(0), max(games) if games else None
        row["still_going_35"] = round(games[last] / start, 3) if start and last == 35 else ""
        rows.append(row)
    return rows


def tables(matches, details, const, state_dir):
    """name -> rows for every timing table; tables without inputs come back empty."""
    return {"hero_timing": hero_timing_rows(matches, details, const),
            "lane_impact": lane_impact_rows(matches, details, const),
            "lane_matchup": lane_matchup_rows(state_dir, const),
            "power_curve": power_curve_rows(state_dir, const),
            **curves.timing_tables(_read(os.path.join(state_dir, "item_timing.csv")), const, BRACKETS)}
