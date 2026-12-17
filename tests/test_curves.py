import os
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import curves as C  # noqa: E402


class CurvesTests(unittest.TestCase):
    def test_due(self):
        now = time.time()
        self.assertTrue(C.due(None))
        self.assertTrue(C.due("garbage"))
        self.assertFalse(C.due(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now - 86400)), now))
        self.assertTrue(C.due(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now - 8 * 86400)), now))

    def test_queries(self):
        self.assertIn("heroIds: [1,2], positionIds: [POSITION_3], groupByTime: true", C.curve_query([1, 2], 3))
        q = C.lane_query([26])
        self.assertIn("w26: laneOutcome(heroId: 26, isWith: true)", q)
        self.assertIn("v26: laneOutcome(heroId: 26, isWith: false)", q)

    def test_collect_parses_and_counts_failures(self):
        def stratz(q):
            if "laneOutcome" in q:
                if "w6:" in q:
                    raise RuntimeError("STRATZ error: busy")
                return {"heroStats": {"w1": [{"heroId1": 1, "heroId2": 2, "matchCount": 10, "winCount": 6}],
                                      "v1": [{"heroId1": 1, "heroId2": 3, "matchCount": 8, "winCount": 2}, {"heroId1": None}]}}
            return {"heroStats": {"stats": [{"heroId": 1, "time": 10, "matchCount": 100, "remainingMatchCount": 95,
                                             "networth": 4000, "cs": 60, "xp": 5000}]}}
        curve_rows, lane_rows, failed = C.collect([1, 2, 3, 4, 5, 6], stratz, lambda s: None, 0)
        self.assertEqual(len(curve_rows), 5)                                   # 1 hero chunk x 5 positions
        self.assertEqual({r["pos"] for r in curve_rows}, {1, 2, 3, 4, 5})
        self.assertEqual([(r["other_id"], r["with"]) for r in lane_rows], [(2, 1), (3, 0)])
        self.assertEqual(failed, 1)

    def test_meta_round_trip(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertEqual(C.load_meta(d), {})
            C.save_meta({"collected_utc": "x"}, d)
            self.assertEqual(C.load_meta(d), {"collected_utc": "x"})


if __name__ == "__main__":
    unittest.main()


class ItemTimingTests(unittest.TestCase):
    def test_query_and_rows(self):
        q = C.timing_query([1, 2])
        self.assertIn("h2p5: itemFullPurchase(heroId: 2, positionIds: [POSITION_5])", q)
        ans = {"heroStats": {"h1p1": [{"itemId": 145, "time": 14, "matchCount": 300, "winCount": 170},
                                      {"itemId": None, "time": 14, "matchCount": 5, "winCount": 1}], "h1p2": None}}
        self.assertEqual(C.timing_rows(ans), [{"bracket": "", "hero_id": 1, "pos": 1, "item_id": 145, "minute": 14, "games": 300, "wins": 170}])

    def test_summary_aim_is_last_step_at_or_above_average(self):
        rows = [{"hero_id": 1, "pos": 1, "item_id": 145, "minute": m, "games": g, "wins": w}
                for m, g, w in ((10, 100, 60), (14, 200, 116), (18, 200, 96), (22, 100, 40), (26, 10, 9))]
        r = C.timing_summary(rows)[0]
        # 26 min has too few games; average of the rest = 312/600 = 0.52 -> 14 min is the last step at or above it
        self.assertEqual((r["aim_by"], r["games"], r["win_by_aim"], r["win_after"], r["games_after"]), (14, 600, 0.5867, 0.4533, 300))

    def test_summary_skips_single_step(self):
        self.assertEqual(C.timing_summary([{"hero_id": 1, "pos": 1, "item_id": 1, "minute": 10, "games": 500, "wins": 250}]), [])

    def test_rank_query_and_tables(self):
        self.assertIn("positionIds: [POSITION_1], bracketBasicIds: [LEGEND_ANCIENT])", C.timing_query([1], "LEGEND_ANCIENT"))
        steps = ((10, 100, 60), (14, 200, 116), (18, 200, 96))
        rows = [{"bracket": b, "hero_id": 1, "pos": 1, "item_id": 145, "minute": m, "games": g, "wins": w}
                for b in ("", "LEGEND_ANCIENT") for m, g, w in steps]
        rows += [{"hero_id": 1, "pos": 1, "item_id": 1, "minute": m, "games": g, "wins": w} for m, g, w in steps]  # old file: no bracket
        t = C.timing_tables(rows, None, ["HERALD_GUARDIAN", "LEGEND_ANCIENT"])
        self.assertEqual(sorted(t), ["item_timing", "item_timing_herald_guardian", "item_timing_legend_ancient"])
        self.assertEqual((len(t["item_timing"]), len(t["item_timing_legend_ancient"]), t["item_timing_herald_guardian"]), (2, 1, []))

    def test_collect_asks_all_ranks_then_each_rank(self):
        asked = []
        C.collect_timing([1, 2], lambda q: asked.append(q) or {"heroStats": {}}, lambda s: None, 0, ["HERALD_GUARDIAN"])
        self.assertEqual((len(asked), "bracketBasicIds" in asked[0], "HERALD_GUARDIAN" in asked[1]), (2, False, True))
