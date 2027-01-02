import csv
import io
import contextlib
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tools"))
import check_data as cd  # noqa: E402


def table(folder, name, rows):
    with open(os.path.join(folder, name), "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0]))
        w.writeheader()
        w.writerows(rows)


def data(folder, patch="7.42", heroes=125, **change):
    """A made-up set of tables: every hero on 3 positions, 9,000 games each, about half won"""
    os.makedirs(folder)
    row = {"starting_items": "Tango", "skill_priority": "Blink (max 9)", "talents": "10: +10% Mana Break", "games": 9000, "win_rate": 0.5, **change}
    build = [{"hero": f"Hero {h}", "pos": p, "core_items": "Magic Wand (3m) > Power Treads (8m) > Battle Fury (15m)", **row} for h in range(heroes) for p in "123"]
    table(folder, "build.csv", build)
    table(folder, "hero_pos.csv", [{"hero": r["hero"], "pos": r["pos"]} for r in build])
    table(folder, "talent.csv", [{"hero": r["hero"], "pos": r["pos"], "tier": 10, "talent": t} for r in build for t in "ab"])
    with open(os.path.join(folder, "last_run.json"), "w", encoding="utf-8") as f:
        json.dump({"patch": patch}, f)
    return folder


class CheckDataTests(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.d = d.name
        self.old = data(os.path.join(self.d, "old"))

    def run_on(self, **change):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            code = cd.main(self.old, data(os.path.join(self.d, "new"), **change))
        return code, out.getvalue()

    def test_the_same_data_is_fine(self):
        self.assertEqual(self.run_on()[0], 0)
        self.assertEqual(cd.main(os.path.join(self.d, "nothing here"), self.old), 0)      # the very first run

    def test_empty_tables_are_found(self):
        code, text = self.run_on(heroes=60)
        self.assertEqual(code, 1)
        self.assertIn("only 60 heroes have a position", text)
        self.assertIn("build.csv: 180 rows, it was 375", text)

    def test_impossible_minutes_are_found(self):
        code, text = self.run_on(core_items="Power Treads (70273031m) > Battle Fury (15m)")
        self.assertEqual(code, 1)
        self.assertIn("items after minute 90", text)

    def test_three_talents_in_one_level_are_found(self):
        new = data(os.path.join(self.d, "new"))
        table(new, "talent.csv", [{"hero": "Lina", "pos": 2, "tier": 10, "talent": t} for t in "abc"])
        self.assertTrue(any("more than two talents" in x for x in cd.plain(new)))

    def test_many_other_items_stop_it_but_a_new_patch_does_not(self):
        other = "Bracer (3m) > Phase Boots (8m) > Radiance (15m)"
        code, text = self.run_on(core_items=other)
        self.assertEqual(code, 1)
        self.assertIn("375 of 375 builds have mostly other core items", text)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cd.main(self.old, data(os.path.join(self.d, "patch"), patch="7.43", core_items=other)), 0)

    def test_well_played_builds_that_lose_their_items_stop_it(self):
        new = data(os.path.join(self.d, "new"))
        build = cd.rows(new, "build.csv")
        build[0]["core_items"] = "Not enough item data for this position"
        table(new, "build.csv", build)
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(cd.main(self.old, new), 1)
        self.assertIn("1 builds lost their items: Hero 0 1", out.getvalue())
        build[0]["games"] = 400                                    # hardly played: no items is right
        table(new, "build.csv", build)
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cd.main(self.old, new), 0)

    def test_win_rates_that_jump_are_found(self):
        code, text = self.run_on(win_rate=0.58)
        self.assertEqual(code, 1)
        self.assertIn("win rates look wrong", text)


if __name__ == "__main__":
    unittest.main()
