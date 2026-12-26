"""What items and hero abilities do to each other (extractor/matchups.py)."""
import json
import os
import sys
import tempfile
import unittest
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))
import hero_files  # noqa: E402
import matchups  # noqa: E402

CONST = SimpleNamespace(item_key={1: "monkey_king_bar", 2: "sphere"}, hero_name={1: "Juggernaut", 2: "Phantom Assassin", 3: "Lion"})


def games(count, enemy, final):
    return [{"p": [[1, 1, True, True, final], [enemy, 1, False, False, []]]} for _ in range(count)]


class Condition(unittest.TestCase):
    def test_talent(self):
        card = {"desc0": "Deals damage and disables spells.", "desc1": "Mutes the target.", "type1": "tal", "icon1": "t4r"}
        self.assertEqual(matchups.condition(card, "mute"), "level 25")

    def test_scepter(self):
        self.assertEqual(matchups.condition({"desc0": "Damage.", "desc1": "Also applies break.", "type1": "agh"}, "break"), "Scepter")

    def test_nothing_needed_wins_over_an_upgrade(self):
        self.assertIsNone(matchups.condition({"desc0": "Silences the target.", "desc1": "Silences longer.", "type1": "agh"}, "silence"))

    def test_not_mentioned(self):
        self.assertIs(matchups.condition({"desc0": "Deals damage."}, "silence"), False)


class OwnStun(unittest.TestCase):
    def test_a_stun_on_the_hero_itself_is_no_threat(self):
        card = {"name": "X", "affect0": "Self", "debuffmp1": "MODIFIER_STATE_STUNNED"}
        self.assertEqual(matchups.hero_facts([("dazzle_nothl_projection", card)], {}), [])
        self.assertEqual(matchups.hero_facts([("lion_impale", card)], {}), [["disable", "X", None]])


class Numbers(unittest.TestCase):
    def test_lift_and_usual_share(self):
        rows = games(150, 2, [1]) + games(50, 2, [9]) + games(20, 3, [1]) + games(180, 3, [9])
        n = matchups.numbers(dict(enumerate(rows)), CONST)
        self.assertAlmostEqual(n["Juggernaut"]["u"]["1"]["monkey_king_bar"], 0.425, places=2)
        lift = lambda h: (lambda v: v[0] if isinstance(v, list) else v)(n[h]["l"]["monkey_king_bar"])
        self.assertGreater(lift("Phantom Assassin"), 0.5)
        self.assertLess(lift("Lion"), -0.5)

    def test_few_games_say_little(self):
        rows = games(3, 2, [1]) + games(300, 3, [1]) + games(300, 3, [9])
        lift = matchups.numbers(dict(enumerate(rows)), CONST).get("Phantom Assassin", {"l": {}})["l"].get("monkey_king_bar", 0)
        self.assertLess(abs(lift if not isinstance(lift, list) else lift[0]), 0.15)

    def test_needs_facts(self):
        self.assertEqual(matchups.fits({}, dict(enumerate(games(5, 2, [1]))), CONST), {})


class Files(unittest.TestCase):
    def test_kept_in_state_and_in_the_hero_file(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(matchups.load_facts(d), {})
            matchups.save_facts({"Lion": [["targeted", "Finger of Death", None]]}, d)
            self.assertEqual(matchups.load_facts(d), {"Lion": [["targeted", "Finger of Death", None]]})
            hero_files._dump(os.path.join(d, "lion.json"), {}, None, {"f": [["targeted", "Finger of Death", None]], "u": {}, "l": {}})
            with open(os.path.join(d, "lion.json"), encoding="utf-8") as f:
                self.assertEqual(json.loads(json.load(f)["fit"])["f"][0][1], "Finger of Death")


if __name__ == "__main__":
    unittest.main()
