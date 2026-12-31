"""The nightly check (tools/nightly_check.py): reading the results and judging the data. No internet."""
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "tools"))
import nightly_check as nc


class NightlyTests(unittest.TestCase):
    def volume(self, hours=2.0, days=(3112, 3223, 1814), oldest="2026-11-18"):
        return {"hours_since_data_update": hours, "oldest_match": oldest, "matches_per_day_last_3_full_days": dict(zip(("2026-12-26", "2026-12-27", "2026-12-28"), days))}

    def test_reads_ok_and_fail_lines_only(self):
        out = nc.lines("ok   a tab opens\n(404 builds)\nFAIL every hero has a build: 1, Io\n     [4 min] ok\n")
        self.assertEqual(out, [(True, "a tab opens"), (False, "every hero has a build: 1, Io")])

    def test_old_data_and_few_matches_are_problems(self):
        good = lambda **k: [ok for ok, _ in nc.data(self.volume(**k))]
        self.assertEqual(good(), [True, True])
        self.assertEqual(good(hours=15), [False, True])
        self.assertEqual(good(days=(3112, 400, 1814)), [True, False])

    def test_the_newest_day_and_a_new_patch_are_no_problem(self):
        self.assertTrue(nc.data(self.volume(days=(3112, 3223, 12)))[1][0])
        self.assertTrue(nc.data(self.volume(days=(0, 300, 12), oldest="2026-12-27"))[1][0])

    def test_before_publish_uses_chrome_only_and_a_failure_stops_it(self):
        asked, real = [], nc.browser
        try:
            nc.browser = lambda script, engine="chromium": asked.append((script, engine)) or [(script != "heroes.js", "x")]
            self.assertFalse(nc.before_publish())
            nc.browser = lambda script, engine="chromium": [(True, "x")]
            self.assertTrue(nc.before_publish())
        finally:
            nc.browser = real
        self.assertEqual(asked, [("clicks.js", "chromium"), ("heroes.js", "chromium"), ("live-game.js", "chromium"), ("game-screen.js", "chromium"), ("event-screen.js", "chromium"), ("lang.js", "chromium"), ("count.js", "chromium")])

    def test_safari_and_firefox_are_groups_of_their_own(self):
        saved = nc.browser, nc.fresh, nc.services, os.environ.get("ENGINES")
        path = os.path.join(tempfile.mkdtemp(), "last.json")
        try:
            os.environ["ENGINES"] = "webkit firefox"
            nc.browser = lambda script, engine="chromium": [(not (engine == "webkit" and script == "clicks.js"), "a tab opens")]
            nc.fresh = nc.services = lambda: [(True, "fine")]
            nc.main(path)
        finally:
            nc.browser, nc.fresh, nc.services = saved[:3]
            os.environ.pop("ENGINES") if saved[3] is None else os.environ.update(ENGINES=saved[3])
        with open(path, encoding="utf-8") as f:
            r = json.load(f)
        self.assertEqual((r["checks"], r["problems"], r["groups"]["Safari"], r["groups"]["Firefox"]), (23, ["Safari: a tab opens"], "6 of 7", "7 of 7"))


if __name__ == "__main__":
    unittest.main()
