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
