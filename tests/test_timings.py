import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import timings as T  # noqa: E402


class Const:
    hero_name = {1: "Anti-Mage", 2: "Axe", 3: "Bane", 4: "Bloodseeker", 5: "Crystal Maiden", 6: "Drow Ranger",
                 7: "Earthshaker", 8: "Juggernaut", 9: "Mirana", 10: "Morphling", 11: "Shadow Fiend"}


def match(winner_radiant, guide=11):
    """10 players: Radiant 1-5 (positions 1-5), Dire 6-10; hero 11 replaces 10 as the guide hero."""
    players = [[h, (h - 1) % 5 + 1, int(h <= 5), int((h <= 5) == winner_radiant), [], 0] for h in range(1, 11)]
    players[9][0] = guide
    players[9][3] = 1 if not winner_radiant else 0
    return {"t": 1, "g": [guide], "p": players}


class TimingTests(unittest.TestCase):
    def test_lane_result(self):
        self.assertEqual(T.lane_result("RADIANT_STOMP", 1), "won")
        self.assertEqual(T.lane_result("RADIANT_VICTORY", 0), "lost")
        self.assertEqual(T.lane_result("TIE", 1), "draw")
        self.assertIsNone(T.lane_result(None, 1))

    def test_bucket(self):
        self.assertEqual([T.bucket(s * 60) for s in (20, 25, 40, 60)], ["under 25", "25-35", "35-45", "45+"])

    def test_hero_timing_skips_guide_hero_and_marks_peak(self):
        matches, details = {}, {}
        for i in range(80):    # Anti-Mage (Radiant) wins the long games, loses the short ones
            long_game = i % 2 == 0
            matches[i] = match(winner_radiant=long_game)
            details[str(i)] = {"d": 50 * 60 if long_game else 20 * 60, "l": ["TIE", "TIE", "TIE"]}
        rows = [r for r in T.hero_timing_rows(matches, details, Const) if r["hero"] == "Anti-Mage"]
        peak = [r for r in rows if r["peak"]]
        self.assertEqual([r["length"] for r in peak], ["45+"])
        self.assertGreater(peak[0]["lift"], 0)
        self.assertFalse([r for r in T.hero_timing_rows(matches, details, Const) if r["hero_id"] == 11])   # guide hero left out

    def test_lane_impact_uses_the_players_lane(self):
        matches = {i: match(winner_radiant=i % 2 == 0) for i in range(60)}
        # bottom lane (Radiant safe lane: pos 1 and 5) won by Radiant exactly in the games Radiant won
        details = {str(i): {"d": 1800, "l": ["TIE", "TIE", "RADIANT_VICTORY" if i % 2 == 0 else "DIRE_VICTORY"]} for i in range(60)}
        am = {r["lane"]: r for r in T.lane_impact_rows(matches, details, Const) if r["hero"] == "Anti-Mage"}
        self.assertEqual((am["won"]["win_rate"], am["lost"]["win_rate"]), (1.0, 0.0))
        self.assertEqual(am["won"]["lane_swing"], 1.0)
        axe = {r["lane"]: r for r in T.lane_impact_rows(matches, details, Const) if r["hero"] == "Axe"}
        self.assertEqual(set(axe), {"draw"})               # Radiant mid: always a tie here

    def test_state_tables(self):
        with tempfile.TemporaryDirectory() as d:
            with open(os.path.join(d, "lane_outcome.csv"), "w") as f:
                f.write("hero_id,other_id,with,games,wins,draws,losses,stomp_wins,stomp_losses\n1,2,0,100,40,20,20,10,10\n1,3,0,10,5,5,0,0,0\n")
            with open(os.path.join(d, "hero_curves.csv"), "w") as f:
                f.write("hero_id,pos,minute,games,games_left,networth,cs,xp\n")
                for h, nw in ((1, 2.0), (6, 1.0)):
                    for m in range(36):
                        f.write(f"{h},1,{m},100,{100 - m},{nw * m * 100},0,0\n")
            lanes = T.lane_matchup_rows(d, Const)
            self.assertEqual(len(lanes), 1)                                 # under 50 games: left out
            self.assertEqual(lanes[0]["lane_win_rate"], round((40 + 10 + 10) / 100, 4))
            curve = {r["hero"]: r for r in T.power_curve_rows(d, Const)}
            self.assertEqual(curve["Anti-Mage"]["vs_pos_20"], round(2 / 1.5, 3))
            self.assertEqual(curve["Anti-Mage"]["still_going_35"], 0.65)


if __name__ == "__main__":
    unittest.main()
