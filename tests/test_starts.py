import os
import sys
import unittest
from collections import Counter

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import build  # noqa: E402
import enchant  # noqa: E402
import starts  # noqa: E402

ITEMS = {"boots": ("Boots of Speed", 500), "tango": ("Tango", 90), "branches": ("Iron Branch", 55), "magic_stick": ("Magic Stick", 200),
         "blood_grenade": ("Blood Grenade", 50), "ward_observer": ("Observer Ward", 0), "tpscroll": ("Town Portal Scroll", 100),
         "circlet": ("Circlet", 155), "magic_wand": ("Magic Wand", 460), "recipe_magic_wand": ("Magic Wand Recipe", 150)}
RAW = {"heroes": {"1": {"id": 1, "name": "npc_dota_hero_a", "localized_name": "A"}}, "hero_abilities": {}, "abilities": {}, "ability_ids": {}, "patch": [],
       "item_ids": {str(n): k for n, k in enumerate(ITEMS, 1)},
       "items": {k: {"dname": n, "cost": c, "qual": "consumable" if k in ("tango", "blood_grenade", "tpscroll") else "common"} for k, (n, c) in ITEMS.items()}}
RAW["items"]["magic_wand"]["components"] = ["branches", "branches", "magic_stick"]
C = build.Constants(RAW)
ID = {k: i for i, k in C.item_key.items()}


def start(**n):
    return starts.tidy([[ID[k], x] for k, x in n.items()], C)


BOOTS, SMALL = start(boots=1, blood_grenade=1), start(tango=1, magic_stick=1, branches=2)


class Starts(unittest.TestCase):
    def names(self, counts):
        return [starts.text(s, C) for s in starts.common(Counter(counts), C.item_cost)]

    def test_tidy_leaves_out_free_items_and_counts_a_finished_item_once(self):
        self.assertEqual(starts.text(start(tango=1, branches=3, ward_observer=1, tpscroll=1), C), "Iron Branch x3, Tango")
        self.assertEqual(starts.text(start(magic_wand=1, branches=2, magic_stick=1, recipe_magic_wand=1), C), "Magic Wand")

    def test_two_starts_that_differ_are_both_shown_the_common_one_first(self):
        self.assertEqual(self.names({BOOTS: 40, SMALL: 60}), ["Magic Stick, Iron Branch x2, Tango", "Boots of Speed, Blood Grenade"])

    def test_one_start_when_the_other_is_rare_or_nearly_the_same(self):
        self.assertEqual(self.names({BOOTS: 10, SMALL: 90}), ["Magic Stick, Iron Branch x2, Tango"])
        self.assertEqual(len(self.names({start(tango=1, magic_stick=1, branches=3): 50, SMALL: 60})), 1)

    def test_few_starts_or_too_much_gold_say_nothing(self):
        self.assertEqual(self.names({SMALL: starts.MIN_STARTS - 1}), [])
        self.assertEqual(self.names({start(boots=1, magic_stick=1): 500, start(tango=1): 500}), [])

    def test_column_of_the_build_rows(self):
        matches = {n: {"p": [[1, 4, 1, 1, []]]} for n in range(70)}
        days = {"d": {**{str(n): [[1, [], [], [[ID["tango"], 1], [ID["magic_stick"], 1], [ID["branches"], 2]]]] for n in range(70)}, "99": 1}}
        rows = [{"hero_id": 1, "pos": 4}, {"hero_id": 1, "pos": 5}]
        self.assertEqual(starts.add(rows, matches, days, C), 1)
        self.assertEqual([r["starts"] for r in rows], ["Magic Stick, Iron Branch x2, Tango", ""])

    def test_ability_draft_is_left_out_of_the_enchantments(self):
        own, other = {1: {10, 11, 12, 13}}, [20, 21, 22, 23]
        match = lambda skills, **more: {"t": 5, "p": [[1, 1, 7, 0, 0, [], skills]] * 10, **more}
        store = {"own": match([10, 11, 10, 12]), "draft": match(other), "known": match(other, nm=1), "event": match([10, 11, 10, 12], nm=0)}
        self.assertEqual(sorted(enchant.prune(store, 6, hero_skills=own)), ["known", "own"])
        self.assertEqual([enchant.compact({"game_mode": m})["nm"] for m in (22, 2, 23, 18)], [1, 1, 1, 0])

    def test_stored_matches_are_asked_for_their_mode_once(self):
        store = {"5": {"t": 1, "tb": 0, "x": enchant.LOOKED, "p": [[1, 1, 7, 0, 3]]}, "6": {"t": 2, "tb": 0, "x": enchant.LOOKED, "p": [[1, 1, 7, 0, 3]]}}
        enchant.fill(store, lambda q: {"m0": {"id": 5, "gameMode": "ABILITY_DRAFT", "players": []}}, lambda s: None, 0, 10 ** 9)
        self.assertEqual((store["5"]["nm"], store["6"]["nm"]), (0, 1))
        self.assertEqual(enchant.fill(store, lambda q: self.fail("asked again"), lambda s: None, 0, 10 ** 9), (0, 0))


if __name__ == "__main__":
    unittest.main()
