"""The maths behind the event builds (tools/midway_builds.py) on made-up runs. Needs numpy and duckdb, like the tool:
.github/workflows/midway.yml runs it before it makes new builds."""
import os
import random
import sys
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
        out.append((m, 5, int(r.random() < .5 + sum(wins.get(i, 0) for i in items)), r.randint(20000, 30000), sorted(items), 0, "npc_dota_hero_a"))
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
        core, runs = ("a", "b", "c"), []
        for k in range(100):
            runs.append((k, 5, 1, 0, ["a", "b", "c", "boots", "usual"] + (["strong"] if k < 20 else ["odd"] if k == 50 else ["weak"]), 0, ""))
        effect = {"a": 0, "b": 0, "c": 0, "usual": .01, "strong": .09, "weak": -.02, "odd": .5}
        mb.BOOTS.add("boots")
        self.assertEqual(mb.six(core, runs, {"boots": 1500}, effect), ["a", "b", "c", "boots", "strong", "usual"])   # odd: one winner only


if __name__ == "__main__":
    unittest.main()
