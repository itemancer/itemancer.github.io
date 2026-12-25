"""Numbers behind the Recommended build: what docs/plan.js needs to work out a build that fits
together, fits the enemy draft and can be paid for in time.

Learned from winners in the stored matches (state/guide_matches.json.gz, draft.py):
  voc    big items of a hero and position: [item key, share of winners who end with it, usual minute]
  coh    how much owning one big item raises or lowers another (log), so items that winners rarely
         own together are not listed together (Battle Fury and Mjollnir on Juggernaut: 0.4%)
  shift  how much an enemy hero raises or lowers an item (log-odds), pooled over all heroes who faced it
  st     build styles: first big items that split the winners, with the share of each
From STRATZ: gold (usual net worth per minute, state/hero_curves.csv) and start (small items and boots).

Tested on winners of Dec 23-25, 2026, from data up to Dec 22: the real next big item came first in 49%
and in the top 3 in 75% (plain popularity, as the old list: 37% and 61%).
Items are named by their key (bfury); docs/plan.js takes prices and parts from dotaconstants.
"""
import csv
import math
import os
from collections import Counter, defaultdict
from statistics import median

MIN_COST = 2000             # a "big" item; from MADE_MIN_COST when it is built from parts (Mask of Madness)
MADE_MIN_COST = 1600
BASIC_BOOTS = {"power_treads", "phase_boots", "arcane_boots", "tranquil_boots"}
NOT_BIG = BASIC_BOOTS | {"travel_boots_2", "ultimate_scepter_2", "aghanims_shard", "moon_shard",
                         # loose parts: winners who end with one ran out of time before the real item
                         "ultimate_orb", "reaver", "hyperstone", "eagle", "mystic_staff", "relic", "demon_edge"}
DAGONS = {"dagon_2", "dagon_3", "dagon_4", "dagon_5"}
MIN_SHARE, MIN_WINNERS = 0.02, 5   # an item joins when this many winners end with it
THIN = 100                  # with fewer winners, items also join by their STRATZ pick rate
THIN_PICK = 0.03
PRIOR = 20                  # winners' worth of weight for the STRATZ pick rate in an item's share
SHIFT_K = 60                # shrinks what few games say about an enemy
MIN_SHIFT = 0.03            # smaller shifts are left out of the file
COH_K = 4
STYLE_BY, STYLE_MIN = 27, 0.12     # a style: bought by this minute, by this share of winners
LAST_MINUTE = 70
MAX_OFF = 1.45              # net worth further than this from the position's middle hero is not believed


def _log_odds(x):
    x = min(0.999, max(0.001, x))
    return math.log(x / (1 - x))


def gold_curve(points, last=LAST_MINUTE):
    """Net worth for every minute 0..last from {minute: net worth}; goes on at the last known pace."""
    known = sorted(points)
    if len(known) < 3:
        return None
    a, b = known[-1], known[-3]
    pace = max(0.0, (points[a] - points[b]) / (a - b))
    out = []
    for m in range(last + 1):
        if m >= a:
            v = points[a] + pace * (m - a)
        else:
            lo = max([k for k in known if k <= m], default=known[0])
            hi = min(k for k in known if k >= m)
            v = points[lo] if hi <= lo else points[lo] + (points[hi] - points[lo]) * (m - lo) / (hi - lo)
        out.append(max(round(v), out[-1] if out else 0))   # never falls
    return out


def _curves(rows):
    """(hero id, pos) -> gold curve; (0, pos) = the middle hero of that position."""
    points, pooled = defaultdict(dict), defaultdict(list)
    for r in rows:
        h, p, m, worth = int(r["hero_id"]), int(r["pos"]), int(r["minute"]), float(r["networth"])
        points[(h, p)][m] = worth
        pooled[(p, m)].append(worth)
    middle = {k: median(v) for k, v in pooled.items()}
    # A few STRATZ averages are broken (Meepo's clones are all counted; Disruptor pos 5 had 54,887 at 20 min)
    for (h, p), minutes in points.items():
        for m, worth in minutes.items():
            if not 1 / MAX_OFF <= (worth + 300) / (middle[(p, m)] + 300) <= MAX_OFF:
                minutes[m] = middle[(p, m)]
    for (p, m), worth in middle.items():
        points[(0, p)][m] = worth
    return {k: c for k, c in ((k, gold_curve(v)) for k, v in points.items()) if c}


def plans(matches, const, item_rows, curve_rows):
    """hero name -> {"shift": {item: log-odds}, "pos": {"1": {n, gold, start, voc, coh, st, via}}}."""
    key, cost, into = const.item_key, const.item_cost, const.item_into
    made = {u for ups in into.values() for u in ups}
    # Dagon levels 2-5 are separate items in the data: count them as Dagon
    dagon = next((i for i, k in key.items() if k == "dagon"), None)
    same = {i: dagon for i, k in key.items() if dagon and k in DAGONS}
    big = {i for i in const.build_item if key.get(i) not in NOT_BIG and i not in same
           and (cost.get(i, 0) >= MIN_COST or (cost.get(i, 0) >= MADE_MIN_COST and i in made))}
    n, has, both, faced, seen = Counter(), Counter(), Counter(), defaultdict(Counter), defaultdict(Counter)
    won = defaultdict(list)                       # (hero, pos) -> the big items of each winner
    for m in matches.values():
        sides = {True: [], False: []}
        for x in m["p"]:
            sides[bool(x[2])].append(x[0])
        for h, p, side, win, final, *_ in m["p"]:
            if not win or not final:
                continue
            hp, got = (h, p), sorted({same.get(i, i) for i in final} & big)
            n[hp] += 1
            won[hp].append(got)
            for a in got:
                has[(hp, a)] += 1
                for b in got:
                    if a < b:
                        both[(hp, a, b)] += 1
            for e in sides[not side]:
                faced[e][hp] += 1
                for a in got:
                    seen[e][(hp, a)] += 1
    usual, minutes = defaultdict(dict), defaultdict(list)
    for r in item_rows:
        i, minute = int(r["item_id"]), float(r["avg_minute"])
        usual[(int(r["hero_id"]), int(r["pos"]))][i] = (float(r["pick_rate"]), minute)
        minutes[i].append(minute)
    anywhere = {i: sum(v) / len(v) for i, v in minutes.items()}
    gold = _curves(curve_rows)

    voc = defaultdict(set)
    for (hp, i), k in has.items():
        if k >= MIN_WINNERS and k / n[hp] >= MIN_SHARE:
            voc[hp].add(i)
    for hp, items in usual.items():
        if n[hp] < THIN:
            voc[hp] |= {i for i, (pick, _) in items.items() if i in big and pick >= THIN_PICK}

    # Few winners at a position: also what the hero's winners own at its other positions
    of_hero, hero_n = Counter(), Counter()
    for (hp, i), k in has.items():
        of_hero[(hp[0], i)] += k
    for hp, k in n.items():
        hero_n[hp[0]] += k
    for hp in usual:
        if n[hp] < THIN:
            for (h, i), k in of_hero.items():
                if h == hp[0] and k >= MIN_WINNERS and 0.5 * k / hero_n[h] >= THIN_PICK:
                    voc[hp].add(i)
                    usual[hp].setdefault(i, (0.5 * k / hero_n[h], anywhere.get(i, 30.0)))

    raw = lambda hp, i: (has[(hp, i)] + 0.5) / (n[hp] + 1)
    share = lambda hp, i: min(0.98, max(0.002, (has[(hp, i)] + PRIOR * usual[hp].get(i, (0.0, 0))[0]) / (n[hp] + PRIOR)))

    out = {}
    for e, counts in faced.items():
        want, real, games = Counter(), Counter(), Counter()
        for hp, k in counts.items():
            for i in voc.get(hp, ()):
                want[i] += k * raw(hp, i)
                real[i] += seen[e][(hp, i)]
                games[i] += k
        shift = {}
        for i, k in games.items():
            exp = want[i] / k
            s = _log_odds((real[i] + SHIFT_K * exp) / (k + SHIFT_K)) - _log_odds(exp)
            if abs(s) >= MIN_SHIFT:
                shift[key[i]] = round(s, 2)
        if const.hero_name.get(e):
            out[const.hero_name[e]] = {"shift": shift, "pos": {}}

    for hp in sorted(set(voc) & set(usual)):           # positions the page has a build for
        h, p = hp
        curve = gold.get(hp) or gold.get((0, p))
        if not curve or not const.hero_name.get(h) or not voc[hp]:
            continue
        items = sorted(voc[hp], key=lambda i: (-share(hp, i), i))
        pairs = lambda a, b: both[(hp, min(a, b), max(a, b))]
        coh = [[0 if a == b else round(math.log((pairs(a, b) + COH_K) / (has[(hp, a)] * has[(hp, b)] / max(1, n[hp]) + COH_K)), 2)
                for b in items] for a in items]
        minute = lambda i: usual[hp].get(i, (0, anywhere.get(i, 30.0)))[1]
        # Styles: the most common early item, then the most common among winners without it
        styles, rest = [], won[hp]
        while n[hp] >= THIN and rest and len(styles) < 3:
            c = Counter(i for got in rest for i in got if i in voc[hp] and minute(i) <= STYLE_BY)
            if not c:
                break
            i, k = max(c.items(), key=lambda x: (x[1], -x[0]))
            if k / n[hp] < STYLE_MIN:
                break
            if any(pairs(i, a) * n[hp] > has[(hp, i)] * has[(hp, a)] for a in styles):
                break              # winners often own both: not a choice between two builds
            styles.append(i)
            rest = [got for got in rest if i not in got]
        alone = Counter(hit[0] for hit in ([i for i in styles if i in got] for got in won[hp]) if len(hit) == 1)
        total = sum(alone.values()) or 1
        # Small items and boots before the first big item; not parts of a big item most players buy
        core = {i for i, (pick, _) in usual[hp].items() if i in big and pick > 0.35}
        small = [(m, i) for i, (pick, m) in usual[hp].items() if m <= 13 and pick >= 0.35 and i not in big
                 and key[i] not in NOT_BIG and cost.get(i, 0) < MIN_COST
                 and (key[i] == "magic_wand" or not into.get(i, set()) & core)]
        boots = [(pick, m, i) for i, (pick, m) in usual[hp].items() if key[i] in BASIC_BOOTS]
        if boots:
            small.append(max(boots)[1:])
        row = {"n": n[hp], "gold": curve, "start": [[key[i], round(m)] for m, i in sorted(small)][:4],
               "voc": [[key[i], round(share(hp, i), 3), round(minute(i), 1)] for i in items], "coh": coh,
               "st": [[key[i], round(alone[i] / total, 3)] for i in styles],
               "via": sorted(key[i] for i, (pick, _) in usual[hp].items() if pick > 0.03 and 1000 <= cost.get(i, 0))}
        out.setdefault(const.hero_name[h], {"shift": {}, "pos": {}})["pos"][str(p)] = row
    return out


def from_state(state_dir, matches, const, item_rows):
    path = os.path.join(state_dir, "hero_curves.csv")
    if not matches or not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8", newline="") as f:
        return plans(matches, const, item_rows, list(csv.DictReader(f)))
