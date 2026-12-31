"""Five winning builds per hero for the Midway of Madness event (level 5 and above) -> docs/midway.json.

Data: huggingface.co/datasets/CCMiles32/dota2-midway-of-madness (MIT, see docs/midway-license.txt). Only the tables
matches and player_round_states are read; they hold no player names. .github/workflows/midway.yml runs it when the data
set has changed:
  python tools/midway_builds.py <folder with the .parquet files> <mom_items.json> <time of the last change of the data set>
(mom_items.json: data/ of github.com/CCMiles32/dota2_MOM. Needs: pip install duckdb numpy)

Win rates of late items look too good, because only good runs live long enough to buy them. So only runs that reached
the final boss (round 15) are compared, winners against losers, with the same gold and level.
The heroes help each other: what an item does for a hero is pulled to what it does for the other heroes, the more so the
fewer runs there are. A build = three big items that winners hold together. Its score is the sum of its items' effects
plus what the three do together. The other three items: of those that at least ADDED of the winners with the three hold,
the ones with the best effect.
Tested on runs that were not used to choose (Dec 31, 2026, three times, half against half), old way -> this way:
the three items of build 1 win 7.1% -> 8.1% more, of all builds 4.7% -> 4.6%; with five of the six items 3.5% -> 5.4%.
Twice the runs would have brought the three items of build 1 0.7% more. The score said 7.4%, so the page shows SHOWN of it.

Souvenirs (names and texts: midway_souvenirs.json, keys = the game's class names in small letters):
- first: the one taken in room 1, against all runs of the hero at that level. Tested the same way: said 4.9%, real 5.0%.
- later: held at the final boss, compared like the builds. Said 3.3%, real 2.4%, so LATER of it is shown.
- for a build: of the souvenirs that runs with this build really hold, the three that do best on the hero. On unseen runs
  they won 2.0% more with the build (the three worst: 0.6% less). What one souvenir does for one build only could not be
  told from luck, so it is not used.

Augments (texts: midway_augments.json, made from the game's npc_items_affixes and npc_items_souvenir_affixes files), compared
like the builds, and also at the same number of augment levels. They sit in items, but change different things:
- item augments change their item: the best of the three is shown on items where runs with it clearly win more.
- ability augments change an ability of the hero. The item they sit in makes no difference (checked on 3,422 pairs). A hero's
  best three are chosen on half of the runs and checked on the other half, 20 times. Where they win 1% more or better there,
  the page says they did best; for the other heroes it shows what winners hold most often.
- souvenir augments change one souvenir. No clear best one was found, so the card only says what they change.
"""
import collections
import itertools
import json
import os
import re
import statistics
import sys

import duckdb
import numpy as np

FINAL_ROUND, BIG, MIN_RUNS, MIN_SHARE, RIDGE, SHRINK, SHOWN = 15, 2500, 40, .01, 100, 1000, .6
DIFFER, OTHERS, ADDED, POPULAR = .02, 500, .08, .05    # how much an item differs between heroes; runs that count as 'no effect'
SOUVENIR_SHRINK, FIRST_RUNS, LATER_RUNS, LATER = 100, 60, 40, .7
BOOTS = {"phase_boots", "power_treads", "arcane_boots", "tranquil_boots", "travel_boots", "travel_boots_2", "guardian_greaves",
         "dc_boots_of_bearing", "boots_of_bearing", "berserkers_sabatons", "treads_of_ermacor", "slippers_of_the_abyss", "dc_force_boots"}
ITEM_AUGMENTS = {"item_stat_bonus": "stat", "item_active_bonus": "active", "item_extra_charge": "charge"}
AUGMENT_RUNS, AUGMENT_SHRINK, SURE = 160, 300, .01
SLOTS = re.compile(r'"inv_slot":(\d+),"entity_class":"[^"]*","item_name":"item_([a-z0-9_]+)"')   # plain names only: they become picture addresses on the page
SOUVENIRS = re.compile(r'"entity_class":"CDOTA_Item_DarkCarnival_Relic_([A-Za-z0-9_]+)"')
HERE = os.path.dirname(os.path.abspath(__file__))


def main_items(inventory):
    return sorted({name for slot, name in SLOTS.findall(inventory or "") if int(slot) <= 5})


def load(folder):
    """{hero: [(match, level, won, net worth, items at the final boss)]} and {(hero, item): usual room winners get it}."""
    db = duckdb.connect()
    rows = db.execute(f"""select p.match_id, p.slot, p.hero_name, p.round_number, m.difficulty, m.radiant_win, p.combat_nw_start,
        p.inventory_after_offer_json from '{folder}/**/*player_round_states.parquet' p join '{folder}/**/*matches.parquet' m using (match_id)
        where regexp_full_match(p.hero_name, 'npc_dota_hero_[a-z_]+') and m.difficulty >= 5 and p.round_number <= {FINAL_ROUND} and (m.radiant_win or p.round_number = {FINAL_ROUND})
        order by p.match_id, p.slot, p.round_number""")
    heroes, rooms, player, seen = collections.defaultdict(list), collections.defaultdict(list), None, {}
    while chunk := rows.fetchmany(50000):
        for match, slot, hero, room, level, won, worth, inventory in chunk:
            if player != (match, slot):
                player, seen = (match, slot), {}
            items = main_items(inventory)
            for i in items:
                seen.setdefault(i, room)
            if room == FINAL_ROUND:
                heroes[hero].append((match, level, int(won), worth or 0, items, slot, hero))
                if won:
                    for i in items:
                        rooms[hero, i].append(seen[i])
    return heroes, {k: int(statistics.median(v)) for k, v in rooms.items()}


def expected(runs):
    """Chance to win the final boss from gold and level alone (logistic regression per hero)."""
    won, level = np.array([r[2] for r in runs], float), np.array([min(r[1], 12) for r in runs], float)
    gold = np.log(np.maximum([r[3] for r in runs], 3000)) - 10
    x = np.c_[np.ones(len(runs)), gold, gold * gold, level > 5, np.maximum(level - 6, 0)]
    b = np.zeros(x.shape[1])
    for _ in range(25):
        p = 1 / (1 + np.exp(-x @ b))
        b += np.linalg.solve((x * (p * (1 - p))[:, None]).T @ x + 1e-3 * np.eye(len(b)), x.T @ (won - p) - 1e-3 * b)
    return 1 / (1 + np.exp(-x @ b))


def fit(runs, is_big):
    """What the big items do for one hero alone: (items, runs with each, effects), and the numbers effects() goes on with."""
    extra = np.array([r[2] for r in runs]) - expected(runs)
    items = sorted({i for r in runs for i in r[4] if is_big(i)})
    has = np.array([[i in r[4] for i in items] for r in runs], float)
    n = has.sum(0)
    has -= has.mean(0)
    both, wins = has.T @ has, has.T @ extra
    return items, n, np.linalg.solve(both + RIDGE * np.eye(len(items)), wins), both, wins, extra


def effects(fits):
    """{hero: {item: effect}}: each item starts from what it does for the other heroes, and the hero's own runs move it."""
    total, runs = collections.defaultdict(float), collections.defaultdict(float)
    for items, n, alone, *_ in fits.values():
        for i, k, e in zip(items, n, alone):
            total[i] += e * k
            runs[i] += k
    out = {}
    for hero, (items, n, alone, both, wins, extra) in fits.items():
        start = np.array([(total[i] - e * k) / (runs[i] - k + OTHERS) for i, k, e in zip(items, n, alone)])
        out[hero] = dict(zip(items, start + np.linalg.solve(both + extra.var() / DIFFER ** 2 * np.eye(len(items)), wins - both @ start)))
    return out


def scores(runs, extra, effect):
    """{three items: (score, runs)} for every three big items with enough runs."""
    found = collections.defaultdict(list)
    for r, e in zip(runs, extra):
        for core in itertools.combinations([i for i in r[4] if i in effect], 3):
            found[core].append(e)
    out = {}
    for core, gains in found.items():
        if len(gains) >= max(MIN_RUNS, MIN_SHARE * len(runs)):
            alone = sum(effect[i] for i in core)
            out[core] = (alone + (sum(gains) - len(gains) * alone) / (len(gains) + SHRINK), len(gains))
    return out


def load_souvenirs(folder, known):
    """{(match, slot): (hero, level, won, first souvenirs, all souvenirs until the final boss)}"""
    rows = duckdb.connect().execute(f"""select p.match_id, p.slot, p.hero_name, p.round_number, m.difficulty, m.radiant_win, p.souvenirs_acquired_json
        from '{folder}/**/*player_round_states.parquet' p join '{folder}/**/*matches.parquet' m using (match_id)
        where m.difficulty >= 5 and p.round_number <= {FINAL_ROUND}""")
    out = {}
    while chunk := rows.fetchmany(50000):
        for match, slot, hero, room, level, won, text in chunk:
            *_, first, held = out.setdefault((match, slot), (hero, level, int(won), set(), set()))
            got = {n for n in (c.replace("_", "").lower() for c in SOUVENIRS.findall(text or "")) if n in known}
            held |= got
            if room == 1:
                first |= got
    return out


def average(pairs, least):
    """{souvenir: (gain pulled to 0 when there are few runs, runs)} from (souvenirs, extra wins) pairs"""
    found = collections.defaultdict(list)
    for names, extra in pairs:
        for n in names:
            found[n].append(extra)
    return {n: (sum(v) / (len(v) + SOUVENIR_SHRINK), len(v)) for n, v in found.items() if len(v) >= least}


def ranked(table, share=1):
    return [[n, round(g * share, 3), k] for n, (g, k) in sorted(table.items(), key=lambda t: (-t[1][0], t[0]))]


def souvenirs(hero, runs, players, cores):
    """Best first and later souvenirs of a hero, and up to three that fit each build."""
    mine = [p for p in players.values() if p[0] == hero]
    level, won = np.array([min(p[1], 12) for p in mine], float), np.array([p[2] for p in mine], float)
    x = np.c_[np.ones(len(mine)), level > 5, np.maximum(level - 6, 0)]
    first = average(zip([p[3] for p in mine], won - x @ np.linalg.lstsq(x, won, rcond=None)[0]), FIRST_RUNS)
    extra = np.array([r[2] for r in runs]) - expected(runs)
    held = [players[r[0], r[5]] for r in runs]
    later = average(zip([h[4] - h[3] for h in held], extra), LATER_RUNS)
    both = average(zip([h[4] for h in held], extra), 1)
    fits = []
    for core in cores:
        with_it = [h[4] for r, h in zip(runs, held) if set(core) <= set(r[4])]
        use = collections.Counter(n for names in with_it for n in names)
        # not one that does badly as the first souvenir: the page shows that number too
        good = [n for n in use if use[n] >= max(3, .05 * len(with_it)) and both[n][0] > 0 and first.get(n, (0,))[0] > -.015]
        fits.append(sorted(good, key=lambda n: (-both[n][0], n))[:3])
    return ranked(first), [s for s in ranked(later, LATER) if s[1] > 0][:6], fits


def load_augments(folder):
    """{(match, slot): [(item, {augment: level})]} of the main items at the final boss"""
    rows = duckdb.connect().execute(f"""select p.match_id, p.slot, p.inventory_after_offer_json from '{folder}/**/*player_round_states.parquet' p
        join '{folder}/**/*matches.parquet' m using (match_id) where m.difficulty >= 5 and p.round_number = {FINAL_ROUND}""")
    out = {}
    while chunk := rows.fetchmany(50000):
        for match, slot, text in chunk:
            out[match, slot] = [(i["item_name"][5:], {a["augment_name"].replace("item_dark_carnival_affix_", ""): a["level"] for a in i.get("augments") or []})
                                for i in json.loads(text or "[]") if i["inv_slot"] <= 5]
    return out


def augment_extra(runs, held):
    """Wins above what gold, level and the number of augments and their levels explain."""
    extra = np.array([r[2] for r in runs]) - expected(runs)
    levels = np.array([sum(sum(a.values()) for _, a in h) for h in held], float)
    x = np.c_[np.ones(len(runs)), levels, [sum(len(a) for _, a in h) for h in held], levels ** 2]
    return extra - x @ np.linalg.lstsq(x, extra, rcond=None)[0]


def item_augments(rows):
    """{item: [best augment, gain]} from (item, its augments, extra wins): only where the gain is clearly more than luck"""
    found = collections.defaultdict(list)
    for item, augments, extra in rows:
        for a in ITEM_AUGMENTS:
            found[item, a, a in augments].append(extra)
    best = {}
    for item in sorted({k[0] for k in found}):
        options = []
        for a in ITEM_AUGMENTS:
            yes, no = found[item, a, True], found[item, a, False]
            if min(len(yes), len(no)) >= 60:
                options.append(((np.mean(yes) - np.mean(no)) * len(yes) / (len(yes) + 150), 1.96 * (np.var(yes) / len(yes) + np.var(no) / len(no)) ** .5, len(yes), a))
        gain, luck, n, a = max(options, default=(0, 0, 0, ""))
        if gain >= .02 and gain > luck and n >= 300:
            best[item] = [ITEM_AUGMENTS[a], round(float(gain), 3)]
    return best


def ability_augments(runs, held, extra, known):
    """Three ability augments of a hero, and 1 when such a choice also wins on runs it was not made on."""
    prefix = runs[0][6][14:] + "_"
    mine = [{a for _, augments in h for a in augments if a.startswith(prefix) and a in known} for h in held]

    def gains(side):
        out = collections.defaultdict(list)
        for k in side:
            for a in mine[k]:
                out[a].append(extra[k])
        return out

    def best(table, least):
        return sorted((a for a in table if len(table[a]) >= least), key=lambda a: (-sum(table[a]) / (len(table[a]) + AUGMENT_SHRINK), a))[:3]
    random, matches, seen = np.random.default_rng(1), sorted({r[0] for r in runs}), []
    for _ in range(10):
        half = dict(zip(matches, random.integers(0, 2, len(matches))))
        sides = [gains([k for k, r in enumerate(runs) if half[r[0]] == s]) for s in (0, 1)]
        for a, b in (sides, sides[::-1]):
            seen += [e for x in best(a, AUGMENT_RUNS // 2) for e in b.get(x, [])]
    if seen and np.mean(seen) >= SURE:
        return best(gains(range(len(runs))), AUGMENT_RUNS), 1
    winners = collections.Counter(a for r, m in zip(runs, mine) if r[2] for a in m)
    return sorted(winners, key=lambda a: (-winners[a], a))[:3], 0


def six(core, runs, price, effect):
    """The three items, the boots that winners with those three hold most often, and the best of the big items they add."""
    with_it = [r[4] for r in runs if r[2] and set(core) <= set(r[4])]
    held = collections.Counter(i for items in with_it for i in items if i not in core)
    boots = [i for i, _ in held.most_common() if i in BOOTS and price.get(i, 0) >= 1400][:1]
    added = sorted((i for i in held if i in effect), key=lambda i: (held[i] < ADDED * len(with_it), -effect[i] - POPULAR * held[i] / len(with_it), i))
    return list(core) + boots + added[:3 - len(boots)]


def builds(runs, extra, price, effect, count=5):
    """The best builds that are really different: at most one shared core item and four shared items in all
    (five, when a hero has too few builds otherwise)."""
    out, ranked = [], scores(runs, extra, effect)
    options = [(c, six(c, runs, price, effect), *ranked[c]) for c in sorted(ranked, key=lambda c: (-ranked[c][0], c)) if ranked[c][0] > 0]
    for same in (4, 5):
        for core, items, score, n in options:
            if len(out) < count and all(len(set(core) & set(c)) <= 1 and len(set(items) & set(i)) <= same for c, i, *_ in out):
                out.append((core, items, score, n))
    return sorted(out, key=lambda b: -b[2])


def antiques(info):
    out = {}
    for line in open(os.path.join(HERE, "midway_antiques.txt"), encoding="utf-8"):
        # The last field is there only when there is more than one way to build it: "a + b / a + c"
        name, key, gold, _, recipe, text, heroes, *choice = line.rstrip("\n").split("|")
        key = key[5:]
        out[key] = {"name": name, "gold": int(gold), "recipe": int(recipe), "text": text,
                    "ways": [way.split(" + ") for way in choice[0].split(" / ")] if choice
                    else [[p[5:] for p in json.loads(info["item_" + key]["components_json"])]],
                    "heroes": [] if heroes == "ALL" else heroes.split(", ")}
    return out


def built_parts():
    """Parts of unique items that must be built too and have no normal Dota recipe: {part: ways, recipe price, how many recipes}"""
    out = {}
    for line in open(os.path.join(HERE, "midway_parts.txt"), encoding="utf-8"):
        key, parts, recipe, times = line.rstrip("\n").split("|")
        out[key] = {"ways": [parts.split(" + ")], "recipe": int(recipe), "times": int(times)}
    return out


def main(folder, items_file, version):
    info = {v["internal_name"]: v for v in json.load(open(items_file, encoding="utf-8")).values()}
    price = {k[5:]: v["cost"] for k, v in info.items()}
    def is_big(i):
        return price.get(i, 0) >= BIG and i not in BOOTS
    texts = json.load(open(os.path.join(HERE, "midway_souvenirs.json"), encoding="utf-8"))
    runs_by_hero, rooms = load(folder)
    players = load_souvenirs(folder, texts)
    words, held_at_boss, on_items = json.load(open(os.path.join(HERE, "midway_augments.json"), encoding="utf-8")), load_augments(folder), []
    heroes, fits = {}, {hero: fit(runs, is_big) for hero, runs in runs_by_hero.items()}
    effect = effects(fits)
    for hero, runs in sorted(runs_by_hero.items()):
        best = builds(runs, fits[hero][-1], price, effect[hero])
        first, later, fit_it = souvenirs(hero, runs, players, [b[0] for b in best])
        held = [held_at_boss[r[0], r[5]] for r in runs]
        extra = augment_extra(runs, held)
        on_items += [(item, augments, e) for h, e in zip(held, extra) for item, augments in h]
        top, sure = ability_augments(runs, held, extra, words["abilities"])
        heroes[hero] = {"augments": {"sure": sure, "best": top}, "runs": len(runs), "boss": round(sum(r[2] for r in runs) / len(runs), 3), "first": first, "later": later, "builds": [
            {"gain": round(score * SHOWN, 3), "runs": n, "souvenirs": these,
             "items": sorted(([i, rooms.get((hero, i), FINAL_ROUND), int(i in core)] for i in items), key=lambda x: (x[1], -x[2], x[0]))}
            for (core, items, score, n), these in zip(best, fit_it)]}
    used = {s for h in heroes.values() for s in [x[0] for x in h["first"] + h["later"]] + [n for b in h["builds"] for n in b["souvenirs"]]}
    total = len({r[0] for runs in runs_by_hero.values() for r in runs})
    # Runs without a person looking: a broken or half data set must not replace good builds
    good = sum(len(h["builds"]) >= 3 for h in heroes.values())
    if good < 28 or total < 20000:
        sys.exit(f"Not saved: only {good} heroes with 3 or more builds, {total} runs")
    shown = {i[0] for h in heroes.values() for b in h["builds"] for i in b["items"]}
    augments = {"items": {k: v for k, v in item_augments(on_items).items() if k in shown},
                "abilities": {a: words["abilities"][a] for a in sorted({a for h in heroes.values() for a in h["augments"]["best"]})}}
    for k, s in texts.items():
        if k in words["souvenirs"]:
            s["augments"] = words["souvenirs"][k]
    json.dump({"version": version, "date": version[:10], "runs": total, "heroes": heroes, "antiques": antiques(info), "parts": built_parts(), "augments": augments, "souvenirs": {k: texts[k] for k in sorted(used)}},
              open(os.path.join(HERE, "..", "docs", "midway.json"), "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print(total, "runs;", {h[14:]: len(v["builds"]) for h, v in heroes.items() if len(v["builds"]) < 5} or "5 builds for every hero")


if __name__ == "__main__":
    main(*sys.argv[1:])
