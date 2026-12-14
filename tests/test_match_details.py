import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import match_details as M  # noqa: E402

MATCH = {"id": 7, "durationSeconds": 1809, "firstBloodTime": 22, "topLaneOutcome": "DIRE_VICTORY",
         "midLaneOutcome": "TIE", "bottomLaneOutcome": "RADIANT_STOMP",
         "pickBans": [{"isPick": True, "heroId": 1, "order": 3, "isRadiant": False},
                      {"isPick": False, "heroId": None, "bannedHeroId": 71, "order": None, "isRadiant": None},
                      {"isPick": True, "heroId": 26, "order": 0, "isRadiant": True}]}


class MatchDetailsTests(unittest.TestCase):
    def test_parse(self):
        d = M.parse(MATCH)
        self.assertEqual((d["d"], d["fb"], d["l"]), (1809, 22, ["DIRE_VICTORY", "TIE", "RADIANT_STOMP"]))
        self.assertEqual(d["pb"], [[71, 0, None, None], [26, 1, 1, 0], [1, 1, 0, 3]])   # bans first, picks in order

    def test_query_uses_single_match_aliases(self):
        q = M.query(["5", "6"])
        self.assertIn("m0: match(id: 5)", q)
        self.assertIn("m1: match(id: 6)", q)
        self.assertNotIn("matches(", q)   # admin-only on STRATZ

    def test_from_guides(self):
        details = {}
        M.from_guides({"g4": [{"guides": [{"match": MATCH}, {"match": {"id": 8}}]}]}, details)
        self.assertEqual(list(details), ["7"])   # a match without the fields is left for the backfill

    def test_collect_newest_first_and_marks_empty(self):
        matches = {str(i): {"t": i} for i in range(25)}
        asked = []

        def stratz(q):
            ids = [int(x.split(")")[0]) for x in q.split("match(id: ")[1:]]
            asked.append(ids)
            return {f"m{n}": ({**MATCH, "id": i} if i != 24 else None) for n, i in enumerate(ids)}
        details = {}
        added, failed = M.collect(matches, details, stratz, lambda s: None, 0, requests=2)
        self.assertEqual(asked[0][0], 24)                 # newest first
        self.assertEqual((added, failed, len(details)), (19, 0, 20))
        self.assertEqual(details["24"], {"x": 2})         # STRATZ had nothing: not asked again
        self.assertEqual(len(M.missing(matches, details)), 5)

    def test_collect_stops_after_three_failures(self):
        def stratz(q):
            raise RuntimeError("STRATZ error: rate limit")
        added, failed = M.collect({str(i): {"t": i} for i in range(100)}, {}, stratz, lambda s: None, 0)
        self.assertEqual((added, failed), (0, 3))

    def test_number_keys_like_the_real_store(self):
        matches = {7: {"t": 2}, 8: {"t": 1}}            # draft.load_matches keys by number
        details = {}
        M.from_guides({"g4": [{"guides": [{"match": MATCH}]}]}, details)
        details = M.prune(details, matches)
        self.assertIn("7", details)                       # kept: was dropped before the fix
        self.assertEqual(M.missing(matches, details), ["8"])
        M.collect(matches, details, lambda q: {"m0": {**MATCH, "id": 8}}, lambda s: None, 0)
        self.assertEqual(details["8"]["d"], 1809)         # found: was marked {"x": 1} before the fix

    def test_save_load_prune(self):
        with tempfile.TemporaryDirectory() as d:
            M.save({"1": {"d": 1}, "2": {"d": 2}, "3": {"x": 1}}, d)   # x = 1: old bug marker, dropped
            self.assertEqual(M.prune(M.load(d), {"2": {}}), {"2": {"d": 2}})


if __name__ == "__main__":
    unittest.main()
