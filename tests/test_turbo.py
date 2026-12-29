import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import enchant  # noqa: E402
import purchases  # noqa: E402
import turbo  # noqa: E402

ITEMS = {"boots": (29, 500), "tango": (44, 90), "tpscroll": (46, 100), "bfury": (145, 4100)}
START = 1798500000


def player(n, **more):
    return {"hero_id": n + 1, "player_slot": n if n < 5 else 123 + n, "item_0": 145, "item_1": 0, "item_neutral": 7,
            "purchase_log": [{"key": "tango", "time": -60}, {"key": "boots", "time": 125}, {"key": "tango", "time": 300},
                             {"key": "tpscroll", "time": 400}, {"key": "not_an_item", "time": 500}, {"key": "bfury", "time": 610}],
            "gold_t": [0, 310, 640, 1250, 1890], "ability_upgrades_arr": [5003, 5004], **more}


def match(mode=enchant.TURBO, **more):
    return {"match_id": 9, "game_mode": mode, "start_time": START, "duration": 1200, "radiant_win": False,
            "players": [player(n) for n in range(10)], **more}


class Turbo(unittest.TestCase):
    def test_keeps_items_buy_times_and_gold(self):
        m = turbo.compact(match(), ITEMS)
        self.assertEqual({k: m[k] for k in ("t", "d", "rw")}, {"t": START, "d": 1200, "rw": 0})
        # tango before the horn stays; the later tango and teleport do not
        self.assertEqual(m["p"][0], [1, 1, 0, [145], 7, [[44, -60], [29, 125], [145, 610]], [0, 6, 19], [5003, 5004]])
        self.assertEqual([p[1] for p in m["p"]], [1] * 5 + [0] * 5)

    def test_only_complete_parsed_turbo_matches(self):
        for bad in (match(mode=22), match(players=[player(n) for n in range(9)]),
                    match(players=[player(n, purchase_log=None) for n in range(10)]), {}):
            self.assertIsNone(turbo.compact(bad, ITEMS))

    def test_positions_arrive_a_day_later_and_old_matches_go(self):
        days = {}
        day = turbo.add(days, 9, match(), ITEMS)
        self.assertEqual((day, turbo.count(days)), ("2026-12-28", 1))
        self.assertIsNone(turbo.add(days, 10, match(mode=22), ITEMS))
        known = {"9": {"p": [[n + 1, 1, 0, 0, n % 5 + 1] for n in range(10)]}}
        self.assertEqual(turbo.positions(days, {}), set())
        self.assertEqual(turbo.positions(days, known), {day})
        self.assertEqual([p[2] for p in days[day]["9"]["p"]], [1, 2, 3, 4, 5] * 2)
        self.assertEqual(turbo.positions(days, known), set())            # nothing left to do
        with tempfile.TemporaryDirectory() as folder:
            purchases.save(days, folder, {day}, turbo.FOLDER)
            self.assertEqual(purchases.load(folder, turbo.FOLDER), days)
            self.assertEqual(purchases.load(folder), {})                 # normal buys live in their own folder
            self.assertEqual(turbo.prune(days, START, patch_start=START + 1), {day})
            purchases.save(days, folder, {day}, turbo.FOLDER)
            self.assertEqual(purchases.load(folder, turbo.FOLDER), {})

    def test_uses_the_download_enchant_already_makes(self):
        days, asked = {}, []

        def get_json(url):
            asked.append(url)
            return [{"match_id": 9}, {"match_id": 8}] if "parsedMatches" in url else match(mode=enchant.TURBO if url.endswith("/9") else 22)
        store = {}
        self.assertEqual(enchant.collect(store, get_json, wait=0, limit=2, also=lambda k, m: turbo.add(days, k, m, ITEMS)), 2)
        self.assertEqual((sorted(store), [list(d) for d in days.values()], len(asked)), (["8", "9"], [["9"]], 3))


if __name__ == "__main__":
    unittest.main()
