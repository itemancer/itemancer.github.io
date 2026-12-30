import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))
import purchases as P  # noqa: E402

COST = {1: 4500, 2: 50, 3: 1000}


def answer(mid, stats=True):
    return {"id": mid, "players": [
        {"heroId": 7, "stats": {"networthPerMinute": [600 + 500 * i for i in range(12)],
                                "itemPurchases": [{"itemId": 1, "time": 905}, {"itemId": 2, "time": 10}, {"itemId": 3, "time": -30}]} if stats else None},
        {"heroId": 8, "stats": None}]}


class PurchasesTests(unittest.TestCase):
    def test_parse_keeps_big_items_with_minute_and_gold_every_5_min(self):
        self.assertEqual(P.parse(answer(5), COST), [[7, [[3, 0], [1, 15]], [6, 31, 56], [[3, 1]]]])
        self.assertIsNone(P.parse(answer(5, stats=False), COST))

    def test_collect_newest_first_by_day_and_gives_up_after_two_tries(self):
        matches = {10: {"t": 86400 * 3}, 11: {"t": 86400 * 5}, 12: {"t": 86400 * 5 + 60}}      # keys are numbers, like the real store
        days, asked = {}, []

        def stratz(q):
            asked.append(q)
            return {"m0": answer(12), "m1": answer(11, stats=False), "m2": None}
        self.assertEqual(P.collect(matches, days, COST, stratz, lambda s: None, 0), (1, 0, {"1970-01-04", "1970-01-06"}))
        self.assertLess(asked[0].index("12"), asked[0].index("11"))
        self.assertEqual((days["1970-01-06"]["11"], days["1970-01-04"]["10"]), (1, 1))
        self.assertEqual(P.missing(matches, days), [11, 10])
        P.collect(matches, days, COST, stratz, lambda s: None, 0)
        self.assertNotIn("id: 12)", asked[1])
        self.assertEqual(P.missing(matches, days), [])
        self.assertEqual(P.count(days), 1)

    def test_matches_without_starts_are_asked_once_more_after_the_new_ones(self):
        old = [[7, [[1, 15]], [6, 31]]]                                       # stored before the starts were kept
        matches, days = {1: {"t": 1}, 2: {"t": 2}, 3: {"t": 3}}, {"1970-01-01": {"2": old, "3": old}}
        self.assertEqual((P.missing(matches, days), P.missing(matches, days, starts=True)), ([1], [3, 2]))
        self.assertEqual(P.collect(matches, days, COST, lambda q: {"m0": answer(1), "m1": answer(3)}, lambda s: None, 0)[0], 2)
        self.assertEqual(days["1970-01-01"]["2"], [[7, [[1, 15]], [6, 31], []]])     # no answer: keeps its purchases, not asked again
        self.assertEqual((days["1970-01-01"]["3"][0][3], P.missing(matches, days, starts=True), P.count_starts(days)), ([[3, 1]], [], 2))

    def test_collect_stops_after_three_failures(self):
        def down(q):
            raise RuntimeError("429")
        matches = {i: {"t": i} for i in range(100)}
        self.assertEqual(P.collect(matches, {}, COST, down, lambda s: None, 0), (0, 3, set()))

    def test_one_failure_moves_on_and_does_not_block_the_queue(self):
        matches, days, n = {i: {"t": i} for i in range(1, 21)}, {}, []

        def flaky(q):
            n.append(q)
            if len(n) == 1:
                raise RuntimeError("Error trying to resolve field 'stats'")
            return {"m0": answer(int(q.split("match(id: ")[1].split(")")[0]))}
        added, failed, _ = P.collect(matches, days, COST, flaky, lambda s: None, 0)
        self.assertEqual((added, failed, len(n)), (3, 1, 4))
        self.assertEqual([days["1970-01-01"][str(i)] for i in (20, 16)], [1, 1])               # the failed batch: one try used

    def test_collect_stops_at_the_time_limit(self):
        now = iter([0, 1, P.MAX_SECONDS + 1])
        asked = []
        P.collect({i: {"t": i} for i in range(50)}, {}, COST, lambda q: asked.append(q) or {}, lambda s: None, 0, clock=lambda: next(now))
        self.assertEqual(len(asked), 1)

    def test_save_load_prune(self):
        days = {"2026-12-24": {"1": [[7, [], [6]]], "2": 1}, "2026-12-25": {"3": 1}}
        with tempfile.TemporaryDirectory() as d:
            P.save(days, d, set(days))
            self.assertEqual(P.load(d), days)
            changed = P.prune(days, {1: {}})
            self.assertEqual(changed, {"2026-12-24", "2026-12-25"})
            P.save(days, d, changed)
            self.assertEqual(P.load(d), {"2026-12-24": {"1": [[7, [], [6]]]}})                 # the empty day's file is gone
        self.assertEqual(P.load("/nowhere"), {})
