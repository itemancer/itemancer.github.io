"""Numbers behind the Recommended build (extractor/plan.py)."""
import json
import os
import sys
import tempfile
import types
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))
import hero_files  # noqa: E402
import plan  # noqa: E402

BF, MJ, MANTA, YASHA, TREADS, WAND, MKB = 1, 2, 3, 4, 5, 6, 7
C = types.SimpleNamespace(
    item_key={BF: "bfury", MJ: "mjollnir", MANTA: "manta", YASHA: "yasha", TREADS: "power_treads", WAND: "magic_wand", MKB: "monkey_king_bar"},
    item_cost={BF: 3900, MJ: 5500, MANTA: 4550, YASHA: 2100, TREADS: 1400, WAND: 460, MKB: 5000},
    build_item={BF, MJ, MANTA, YASHA, TREADS, WAND, MKB}, item_into={YASHA: {MANTA}},
    hero_name={8: "Juggernaut", 44: "Phantom Assassin", 22: "Zeus"})
ITEMS = [{"hero_id": 8, "pos": 1, "item_id": i, "pick_rate": p, "avg_minute": m}
         for i, p, m in ((BF, .7, 15), (MJ, .25, 20), (MANTA, .6, 24), (TREADS, .9, 8), (WAND, .8, 3), (MKB, .1, 33))]
CURVE = [{"hero_id": 8, "pos": 1, "minute": m, "networth": 500 * m} for m in range(41)]


def matches():
    """200 won games: Battle Fury in 150, Mjollnir in 50, never both; MKB only against Phantom Assassin."""
    out = {}
    for n in range(200):
        pa = n % 2 == 0
        final = [BF if n % 4 else MJ, MANTA] + ([MKB] if pa and n % 3 == 0 else [])
        out[str(n)] = {"t": 0, "p": [[8, 1, 1, 1, final], [44 if pa else 22, 1, 0, 0, [TREADS]]]}
    return out


class PlanTests(unittest.TestCase):
    def setUp(self):
        self.out = plan.plans(matches(), C, ITEMS, CURVE)
        self.jugg = self.out["Juggernaut"]["pos"]["1"]

    def test_styles_never_owned_together(self):
        self.assertEqual(self.jugg["n"], 200)
        self.assertEqual(self.jugg["start"], [["magic_wand", 3], ["power_treads", 8]])
        keys = [v[0] for v in self.jugg["voc"]]
        self.assertLess(self.jugg["coh"][keys.index("bfury")][keys.index("mjollnir")], -1.5)
        # Everyone has Manta, at 24 min: the most common early item. Not a choice against Battle Fury.
        self.assertEqual([s[0] for s in self.jugg["st"]], ["manta"])

    def test_two_styles_when_winners_pick_one_or_the_other(self):
        m = matches()
        for x in m.values():
            x["p"][0][4] = [i for i in x["p"][0][4] if i != MANTA]
        st = plan.plans(m, C, ITEMS, CURVE)["Juggernaut"]["pos"]["1"]["st"]
        self.assertEqual(st, [["bfury", 0.75], ["mjollnir", 0.25]])

    def test_dagon_levels_are_one_item(self):
        c = types.SimpleNamespace(**{**vars(C), "item_key": {**C.item_key, 9: "dagon", 10: "dagon_5"}, "item_cost": {**C.item_cost, 9: 2850, 10: 7400},
                                     "build_item": C.build_item | {9, 10}, "item_into": C.item_into})
        m = matches()
        for n, x in enumerate(m.values()):
            x["p"][0][4] = [9 if n % 2 else 10]
        voc = plan.plans(m, c, ITEMS, CURVE)["Juggernaut"]["pos"]["1"]["voc"]
        self.assertEqual([v[0] for v in voc if "dagon" in v[0]], ["dagon"])

    def test_enemy_shift_up_and_down(self):
        self.assertGreater(self.out["Phantom Assassin"]["shift"]["monkey_king_bar"], 0.1)
        self.assertLess(self.out["Zeus"]["shift"]["monkey_king_bar"], -0.1)

    def test_broken_net_worth_is_not_believed(self):
        rows = CURVE + [{"hero_id": h, "pos": 1, "minute": m, "networth": 500 * m} for h in (1, 2, 3) for m in range(41)]
        rows += [{"hero_id": 82, "pos": 1, "minute": m, "networth": 1700 * m} for m in range(41)]      # Meepo: clones counted
        curves = plan._curves(rows)
        self.assertEqual(curves[(82, 1)][20], 10000)
        self.assertEqual(len(curves[(8, 1)]), plan.LAST_MINUTE + 1)
        self.assertEqual(curves[(8, 1)][60], 30000)                                                    # goes on at the same pace

    def test_few_winners_use_pick_rates_and_the_heros_other_positions(self):
        items = ITEMS + [{"hero_id": 8, "pos": 3, "item_id": MKB, "pick_rate": .3, "avg_minute": 30}]
        thin = plan.plans(matches(), C, items, CURVE + [dict(r, pos=3) for r in CURVE])["Juggernaut"]["pos"]["3"]
        self.assertEqual(thin["n"], 0)
        self.assertEqual({v[0] for v in thin["voc"]}, {"monkey_king_bar", "bfury", "mjollnir", "manta"})
        self.assertEqual(thin["st"], [])

    def test_hero_file_carries_the_plan_as_text(self):
        d = tempfile.mkdtemp()
        with open(os.path.join(d, "build.csv"), "w") as f:
            f.write("hero,pos\nJuggernaut,1\n")
        hero_files.write(d, [], self.out)
        with open(os.path.join(d, "hero", "juggernaut.json")) as f:
            got = json.load(f)
        self.assertTrue(all(isinstance(v, str) for v in got.values()))      # older pages read every table as text
        self.assertEqual(json.loads(got["plan"])["pos"]["1"]["n"], 200)


if __name__ == "__main__":
    unittest.main()
