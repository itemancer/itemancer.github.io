import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import enchant  # noqa: E402
import new_heroes  # noqa: E402

LARGO = 155


def known(t, hero=LARGO, **more):
    """A match as enchant.py keeps it, with the positions STRATZ gave"""
    return {"t": t, "tb": 0, "x": enchant.LOOKED, "p": [[h, int(n < 5), 0, 0, n % 5 + 1] for n, h in enumerate([hero, *range(1, 10)])], **more}


def answer(mid, mode="ALL_PICK_RANKED"):
    return {"id": mid, "gameMode": mode, "startDateTime": 7, "players": [
        {"heroId": h, "position": f"POSITION_{n % 5 + 1}", "isRadiant": n < 5, "isVictory": n < 5, "item0Id": 1, "neutral0Id": 9} for n, h in enumerate([LARGO, *range(1, 10)])]}


class NewHeroes(unittest.TestCase):
    def test_only_heroes_that_never_have_a_guide(self):
        self.assertEqual(new_heroes.without_guides({1, 2, LARGO}, {5: {"g": [1]}, 6: {"g": [2, 1]}, 7: {"p": [[LARGO]]}}), {LARGO})

    def test_asks_newest_first_for_normal_matches_with_positions(self):
        no_position = known(9)
        no_position["p"][3][4] = 0
        store = {"1": known(1), "2": known(2), "3": known(3, tb=1), "4": known(4, x=1), "5": known(5, hero=20), "6": no_position, "7": known(7), "8": known(8, n=1)}
        self.assertEqual(new_heroes.missing({7: {}}, store, {LARGO}), ["2", "1"])

    def test_adds_them_as_guide_matches_and_asks_for_a_wrong_mode_only_once(self):
        matches, store, asked = {}, {"1": known(1), "2": known(2)}, []

        def stratz(query):
            asked.append(query)
            return {"m0": answer(2), "m1": answer(1, mode="ABILITY_DRAFT")}
        self.assertEqual(new_heroes.collect(matches, store, {LARGO}, stratz, lambda s: None, 0), 1)
        self.assertEqual((list(matches), matches[2]["p"][0], matches[2]["g"]), ([2], [LARGO, 1, 1, 1, [1], 9], []))
        self.assertEqual(new_heroes.collect(matches, store, {LARGO}, stratz, lambda s: None, 0), 0)
        self.assertEqual(len(asked), 1)

    def test_a_failed_request_is_tried_again_in_the_next_run(self):
        matches, store = {}, {"1": known(1)}

        def down(query):
            raise RuntimeError("busy")
        self.assertEqual(new_heroes.collect(matches, store, {LARGO}, down, lambda s: None, 0), 0)
        self.assertEqual(new_heroes.missing(matches, store, {LARGO}), ["1"])


if __name__ == "__main__":
    unittest.main()
