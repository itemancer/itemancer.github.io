"""The maths behind the event builds (tools/midway_builds.py) on made-up runs. Needs numpy and duckdb, like the tool:
.github/workflows/midway.yml runs it before it makes new builds."""
import gzip
import json
import os
import random
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
try:
    import midway_builds as mb
except ImportError:
    mb = None

ITEMS = ["good", "fine", "dull", "bad", "rare", "x1", "x2", "x3"]


def made_up(n, seed, wins):
    """Runs of one hero with 6 of the 8 items; each item adds its part to the chance to win."""
    r = random.Random(seed)
    out = []
    for m in range(n):
        items = r.sample(ITEMS, 6)
        out.append((m, 5, int(r.random() < .5 + sum(wins.get(i, 0) for i in items)), r.randint(20000, 30000), sorted(items), 0, "npc_dota_hero_a", mb.NEW))
    return out


@unittest.skipUnless(mb, "numpy and duckdb are not installed")
class Midway(unittest.TestCase):
    def test_an_item_with_few_runs_leans_on_the_other_heroes(self):
        big = {f"h{k}": made_up(4000, k, {"good": .12, "bad": -.12}) for k in range(4)}
        big["new"] = made_up(60, 99, {})
        fits = {h: mb.fit(r, lambda i: True) for h, r in big.items()}
        effect = mb.effects(fits)
        self.assertGreater(effect["new"]["good"], .05)
        self.assertLess(effect["new"]["bad"], -.05)
        self.assertAlmostEqual(effect["h0"]["good"], .12, delta=.04)

    def test_a_hero_with_many_runs_keeps_its_own_opinion(self):
        runs = {f"h{k}": made_up(4000, k, {"good": .10}) for k in range(3)} | {"other": made_up(20000, 9, {"good": -.10})}
        self.assertLess(mb.effects({h: mb.fit(r, lambda i: True) for h, r in runs.items()})["other"]["good"], -.03)

    def test_the_other_items_are_the_best_ones_that_winners_add(self):
        core = ("a", "b", "c")
        runs = [({"a", "b", "c", "boots", "usual", "strong" if k < 20 else "odd" if k == 50 else "weak"}, 1) for k in range(100)]
        effect = {"a": 0, "b": 0, "c": 0, "usual": .01, "strong": .09, "weak": -.02, "odd": .5}
        mb.BOOTS.add("boots")
        self.assertEqual(mb.six(core, runs, {"boots": 1500}, effect), ["a", "b", "c", "boots", "strong", "usual"])   # odd: one winner only

    def test_both_sources_give_the_same_run_in_the_same_form(self):
        relic, gift = "item_dark_carnival_relic_moon_glaive", {"augment": "item_dark_carnival_affix_item_stat_bonus", "level": 3}
        def state(*names):
            return {"items": [{"slot": n, "item": "item_" + i} for n, i in enumerate(names)] + [{"slot": 9, "item": "item_in_the_backpack"}], "net_worth": 21000}
        end = state("bfury", "skadi") | {"relics": [{"relic": relic}]}
        end["items"][0]["sockets"] = [gift, {"socket": 1}]
        run = {"match_id": str(mb.UPDATE), "difficulty": 5, "max_round": 15, "winner": 2, "players": [{"slot": 1, "hero": "npc_dota_hero_axe", "final": end,
               "rounds": {"9": state("bfury"), "10": state("bfury", "skadi")}, "dialogs": [{"npc": "DoorPrize", "round": 0, "picked": {"item": relic}}]}]}
        with tempfile.TemporaryDirectory() as d:
            lines = [run, run | {"match_id": "7", "max_round": 9, "winner": 3}, run | {"match_id": "8", "difficulty": 4}]
            with gzip.open(os.path.join(d, "rows-20270101-gh.jsonl.gz"), "wt") as f:
                f.write("".join(json.dumps(x) + "\n" for x in lines))
            bag = [{"inv_slot": n, "entity_class": "x", "item_name": "item_" + i, "augments": [{"augment_name": gift["augment"], "level": 3}] if i == "bfury" else []} for n, i in enumerate(("bfury", "skadi"))]
            text = [json.dumps(bag[:n], separators=(",", ":")) for n in (1, 2)]
            db = mb.duckdb.connect()
            db.execute(f"copy (select {mb.UPDATE} match_id, 5 difficulty, true radiant_win) to '{d}/matches.parquet'")
            db.execute("create table p(match_id bigint, slot int, hero_name text, round_number int, combat_nw_start int, inventory_after_offer_json text, souvenirs_acquired_json text)")
            for room, t in ((1, "[]"), (10, text[0]), (11, text[1]), (15, text[1])):
                db.execute("insert into p values (?, 1, 'npc_dota_hero_axe', ?, 21000, ?, ?)", [mb.UPDATE, room, t, '{"entity_class":"CDOTA_Item_DarkCarnival_Relic_Moon_Glaive"}' if room == 1 else ""])
            db.execute(f"copy p to '{d}/player_round_states.parquet'")
            ours = mb.read(os.path.join(d, "rows-20270101-gh.jsonl.gz"))
            self.assertEqual(ours[0], next(mb.sent_in(d)))
            self.assertEqual(ours[0][3][0][5:], ([("bfury", {"item_stat_bonus": 3}), ("skadi", {})], {"bfury": 10, "skadi": 11}))
            self.assertEqual([len(ours), ours[1][3][0][5]], [2, None])     # level 4 is left out; no items when the boss was not reached
            heroes, rooms, players, _ = mb.load(d, d, {"moonglaive"})
        self.assertEqual(len(heroes["npc_dota_hero_axe"]), 1)              # a run that is in both sources counts once
        self.assertEqual([p[2:] for p in players.values()], [(1, {"moonglaive"}, {"moonglaive"}, mb.NEW), (0, {"moonglaive"}, {"moonglaive"}, mb.OLD)])
        self.assertEqual(rooms["npc_dota_hero_axe", "skadi"], 11)

    def test_each_source_and_time_is_compared_with_itself(self):
        # The same players, but the boss was much easier after the update: that alone must not look like a good item
        old, new = made_up(3000, 1, {"x1": -.3}), made_up(3000, 2, {"x1": .3})
        runs = [(*r[:7], mb.OLD) for r in old] + [(k + 9000, *r[1:]) for k, r in enumerate(new)]
        extra = mb.extra_wins(runs)
        self.assertAlmostEqual(extra[:3000].mean(), 0, places=2)
        self.assertAlmostEqual(extra[3000:].mean(), 0, places=2)

    def test_the_score_is_what_runs_with_the_three_items_really_win(self):
        # Every item helps a little, so a run without the three has good items too: the sum of three effects says too much
        runs = made_up(3000, 5, {i: .05 for i in ITEMS[:5]})
        items, n, alone, *_, extra = mb.fit(runs, lambda i: True)
        score, count = mb.scores(runs, extra, dict(zip(items, alone)))["dull", "fine", "good"]
        real = [e for r, e in zip(runs, extra) if {"dull", "fine", "good"} <= set(r[4])]
        self.assertEqual(count, len(real))
        self.assertAlmostEqual(score, sum(real) / len(real), delta=.006)


if __name__ == "__main__":
    unittest.main()
