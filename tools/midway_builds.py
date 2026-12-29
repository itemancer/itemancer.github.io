"""Five winning builds per hero for the Midway of Madness event (level 5 and above) -> docs/midway.json.

Data: huggingface.co/datasets/CCMiles32/dota2-midway-of-madness (MIT, see docs/midway-license.txt). Only the tables
matches and player_round_states are read; they hold no player names. .github/workflows/midway.yml runs it when the data
set has changed:
  python tools/midway_builds.py <folder with the .parquet files> <mom_items.json> <time of the last change of the data set>
(mom_items.json: data/ of github.com/CCMiles32/dota2_MOM. Needs: pip install duckdb numpy)

Win rates of late items look too good, because only good runs live long enough to buy them. So only runs that reached
the final boss (round 15) are compared, winners against losers, with the same gold and level.
A build = three big items that winners hold together, plus what the winners with those three also hold. Its score is
the sum of its items' effects (ridge) plus what the three do together, pulled to 0 when there are few runs.
Tested on runs that were not used to choose (Dec 2026): the builds won 3.9% more there, the score said 6.6%.
That is why the page shows SHOWN of the score.

Souvenirs (names and texts: midway_souvenirs.json, keys = the game's class names in small letters):
- first: the one taken in room 1, against all runs of the hero at that level. Tested the same way: said 4.9%, real 5.0%.
- later: held at the final boss, compared like the builds. Said 3.3%, real 2.4%, so LATER of it is shown.
- for a build: of the souvenirs that runs with this build really hold, the three that do best on the hero. On unseen runs
  they won 2.0% more with the build (the three worst: 0.6% less). What one souvenir does for one build only could not be
  told from luck, so it is not used.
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

FINAL_ROUND, BIG, MIN_RUNS, MIN_SHARE, RIDGE, SHRINK, SHOWN = 15, 2500, 40, .01, 100, 400, .6
SOUVENIR_SHRINK, FIRST_RUNS, LATER_RUNS, LATER = 100, 60, 40, .7
BOOTS = {"phase_boots", "power_treads", "arcane_boots", "tranquil_boots", "travel_boots", "travel_boots_2", "guardian_greaves",
         "dc_boots_of_bearing", "boots_of_bearing", "berserkers_sabatons", "treads_of_ermacor", "slippers_of_the_abyss", "dc_force_boots"}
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
                heroes[hero].append((match, level, int(won), worth or 0, items, slot))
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


def scores(runs, is_big):
    """{three items: (score, runs)} for every three big items with enough runs."""
    extra = np.array([r[2] for r in runs]) - expected(runs)
    items = sorted({i for r in runs for i in r[4] if is_big(i)})
    has = np.array([[i in r[4] for i in items] for r in runs], float)
    has -= has.mean(0)
    effect = dict(zip(items, np.linalg.solve(has.T @ has + RIDGE * np.eye(len(items)), has.T @ extra)))
    found = collections.defaultdict(list)
    for r, e in zip(runs, extra):
        for core in itertools.combinations([i for i in r[4] if is_big(i)], 3):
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


def six(core, runs, is_big, price):
    """The three items plus the boots and big items that winners with those three hold most often."""
    held = collections.Counter(i for r in runs if r[2] and set(core) <= set(r[4]) for i in r[4] if i not in core)
    boots = [i for i, _ in held.most_common() if i in BOOTS and price.get(i, 0) >= 1400][:1]
    return list(core) + boots + [i for i, _ in held.most_common() if is_big(i)][:3 - len(boots)]


def builds(runs, is_big, price, count=5):
    """The best builds that are really different: at most one shared core item and four shared items in all
    (five, when a hero has too few builds otherwise)."""
    out, ranked = [], scores(runs, is_big)
    options = [(c, six(c, runs, is_big, price), *ranked[c]) for c in sorted(ranked, key=lambda c: (-ranked[c][0], c)) if ranked[c][0] > 0]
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
    heroes = {}
    for hero, runs in sorted(runs_by_hero.items()):
        best = builds(runs, is_big, price)
        first, later, fits = souvenirs(hero, runs, players, [b[0] for b in best])
        heroes[hero] = {"runs": len(runs), "boss": round(sum(r[2] for r in runs) / len(runs), 3), "first": first, "later": later, "builds": [
            {"gain": round(score * SHOWN, 3), "runs": n, "souvenirs": fit,
             "items": sorted(([i, rooms.get((hero, i), FINAL_ROUND), int(i in core)] for i in items), key=lambda x: (x[1], -x[2], x[0]))}
            for (core, items, score, n), fit in zip(best, fits)]}
    used = {s for h in heroes.values() for s in [x[0] for x in h["first"] + h["later"]] + [n for b in h["builds"] for n in b["souvenirs"]]}
    total = len({r[0] for runs in runs_by_hero.values() for r in runs})
    # Runs without a person looking: a broken or half data set must not replace good builds
    good = sum(len(h["builds"]) >= 3 for h in heroes.values())
    if good < 28 or total < 20000:
        sys.exit(f"Not saved: only {good} heroes with 3 or more builds, {total} runs")
    json.dump({"version": version, "date": version[:10], "runs": total, "heroes": heroes, "antiques": antiques(info), "parts": built_parts(), "souvenirs": {k: texts[k] for k in sorted(used)}},
              open(os.path.join(HERE, "..", "docs", "midway.json"), "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print(total, "runs;", {h[14:]: len(v["builds"]) for h, v in heroes.items() if len(v["builds"]) < 5} or "5 builds for every hero")


if __name__ == "__main__":
    main(*sys.argv[1:])
