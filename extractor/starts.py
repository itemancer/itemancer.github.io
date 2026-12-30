"""What players buy before 0:00: the common whole starts of each hero and position, for the "Start" line on the page.

STRATZ's own table (heroStats.itemStartingPurchase) gives a share per item. That cannot show how many of an item
players buy, and it hides starts that exclude each other: with Boots of Speed first (500 of 600 gold) in some games and
small items in the others, hardly any item reaches the 30% a list needs. So whole starts are used: purchases.py keeps
them for all 10 players of the stored matches (ranked All Pick).

A start is close to another when they share much of their gold. The start shown is a real one: the one that is
closest to all others. Two are shown ("this or that") when each speaks for a good part of the players and they differ.
"""
from collections import Counter, defaultdict

GOLD = 600                 # what every hero has before 0:00
MIN_STARTS = 60            # fewer: the page keeps the STRATZ list
LOWEST = 200               # gold. Less is a player who had no time to buy (or bought nothing on purpose): not advice
CANDIDATES = 40            # the most common starts are tried as the one to show
OTHERS = 400               # ... against this many different ones
SECOND_SHARE = 0.25        # a second start needs this share of the players
DIFFERENT = 0.4            # ... and at most this much of its gold in common with the first one


def tidy(bought, const):
    """[[item id, copies], ...] -> what the player holds at 0:00: a finished item stands for its parts, free items are left out."""
    held = Counter({i: n for i, n in bought})
    for i in sorted(held, key=lambda i: -const.item_cost.get(i, 0)):
        for part, n in const.item_parts.get(i, {}).items():
            held[part] -= min(held[part], n * held[i])
    return tuple(sorted((i, n) for i, n in held.items() if n > 0 and const.item_cost.get(i, 0) > 0
                        and const.item_key.get(i) != "tpscroll" and not const.item_key[i].startswith("recipe")))


def spent(start, cost):
    return sum(cost[i] * n for i, n in start)


def alike(a, b, cost):
    """Shared gold, as a part of the bigger start: 1 = the same, 0 = nothing in common"""
    other = dict(b)
    return sum(cost[i] * min(n, other.get(i, 0)) for i, n in a) / max(spent(a, cost), spent(b, cost))


def common(starts, cost):
    """Counter of starts -> the one or two to show, the more common one first; [] with too few."""
    starts = Counter({s: n for s, n in starts.items() if LOWEST <= spent(s, cost) <= GOLD})
    if sum(starts.values()) < MIN_STARTS:
        return []
    order = sorted(starts, key=lambda s: (-starts[s], s))
    all_, tries = order[:OTHERS], order[:CANDIDATES]
    total = sum(starts[s] for s in all_)
    near = {c: [alike(c, s, cost) for s in all_] for c in tries}
    weight = [starts[s] for s in all_]
    one = max(tries, key=lambda c: sum(x * w for x, w in zip(near[c], weight)))
    best = None
    for n, a in enumerate(tries):
        for b in tries[n + 1:]:
            if alike(a, b, cost) > DIFFERENT:
                continue
            fit = sum(max(x, y) * w for x, y, w in zip(near[a], near[b], weight))
            if best and fit <= best[0]:
                continue
            for_b = sum(w for x, y, w in zip(near[a], near[b], weight) if y > x) / total
            if SECOND_SHARE <= for_b <= 1 - SECOND_SHARE:
                best = (fit, *((b, a) if for_b > 0.5 else (a, b)))
    return list(best[1:]) if best else [one]


def text(start, const):
    """'Tango, Iron Branch x2': the dearest items first, consumables last"""
    def order(x):
        return const.item_key[x[0]] in const.consumable, -const.item_cost[x[0]] * x[1], x[0]
    return ", ".join(const.item_name[i] + (f" x{n}" if n > 1 else "") for i, n in sorted(start, key=order))


def by_position(matches, days, const):
    """{(hero, position): Counter of starts} of all players whose start is stored"""
    out = defaultdict(Counter)
    for got in days.values():
        for k, players in got.items():
            m = matches.get(int(k)) if isinstance(players, list) else None
            pos = {p[0]: p[1] for p in m["p"]} if m else {}
            for p in players if m else []:
                if len(p) > 3 and p[3] and p[0] in pos:
                    out[p[0], pos[p[0]]][tidy(p[3], const)] += 1
    return out


def add(builds, matches, days, const):
    """Write the column "starts" of the build rows ('this | that', empty = not enough yet). Returns how many have one."""
    found = by_position(matches, days, const)
    for r in builds:
        r["starts"] = " | ".join(text(s, const) for s in common(found.get((r["hero_id"], r["pos"]), Counter()), const.item_cost))
    return sum(bool(r["starts"]) for r in builds)
