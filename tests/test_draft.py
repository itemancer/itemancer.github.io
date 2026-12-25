"""Offline tests for draft-aware tables (STRATZ guide matches). No token needed."""

import json
import os
import random
import sys
import tempfile
import unittest

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, "..", "extractor"))

import build  # noqa: E402
import draft  # noqa: E402

with open(os.path.join(HERE, "fixtures", "constants_sample.json"), encoding="utf-8") as f:
    RAW = json.load(f)
CONST = build.Constants(RAW)

BKB, BLINK = 116, 145        # build items in the fixture (BLINK stands in for Battle Fury)
AM, AXE = 1, 2


def guide_answer(match_id, am_items, enemy_hero, am_wins, t=1_800_000_000):
    """A STRATZ guide answer: Anti-Mage pos 1 (radiant) vs enemy_hero pos 2."""
    radiant = [(AM, 1, am_items)] + [(h, pos, []) for h, pos in ((10, 2), (11, 3), (12, 4), (13, 5))]
    dire = [(enemy_hero, 2, [])] + [(h, pos, []) for h, pos in ((20, 1), (21, 3), (22, 4), (23, 5))]
    players = []
    for side, team in ((True, radiant), (False, dire)):
        for hero, pos, items in team:
            p = {"heroId": hero, "position": f"POSITION_{pos}", "isRadiant": side,
                 "isVictory": am_wins == side}
            for i, item in enumerate(items):
                p[f"item{i}Id"] = item
            players.append(p)
    guide = 10 if am_wins else 20          # guides are won games: the guide hero is on the winning side
    return {"g1": [{"guides": [{"heroId": guide, "matchId": match_id, "match": {"id": match_id, "startDateTime": t,
                                                                "players": players}}]}]}


def fake_matches(n=400, seed=7):
    """BKB wins 70% against Axe but only 50% against anyone else. Blink is neutral."""
    rng = random.Random(seed)
    matches = {}
    for k in range(n):
        enemy = AXE if k % 2 else 30
        items = [BKB] if rng.random() < 0.5 else [BLINK]
        p_win = 0.7 if (BKB in items and enemy == AXE) else 0.5
        matches.update(draft.parse_guides(guide_answer(k + 1, items, enemy, rng.random() < p_win)))
    return matches


class DraftTests(unittest.TestCase):
    def test_parse_keeps_positions_and_items(self):
        m = draft.parse_guides(guide_answer(99, [BKB, BLINK], AXE, True))[99]
        am = next(p for p in m["p"] if p[0] == AM)
        self.assertEqual(am, [AM, 1, 1, 1, [BKB, BLINK], 0])
        axe = next(p for p in m["p"] if p[0] == AXE)
        self.assertEqual(axe[:4], [AXE, 2, 0, 0])

    def test_parse_skips_incomplete_matches(self):
        answer = guide_answer(5, [BKB], AXE, True)
        answer["g1"][0]["guides"][0]["match"]["players"][3]["position"] = None
        self.assertEqual(draft.parse_guides(answer), {})

    def test_counter_score_finds_the_real_counter(self):
        enemy_rows, ally_rows = draft.draft_rows(fake_matches(3000), CONST)
        def score(item, pick):
            return next(r["counter_score"] for r in enemy_rows
                        if r["hero_id"] == AM and r["item_id"] == item and r["enemy_pick"] == pick)
        axe_any = f"{CONST.hero_name[AXE]} (any)"
        axe_pos2 = f"{CONST.hero_name[AXE]} (2)"
        # True effect: +10 points vs Axe, half of which shows up in BKB's general lift,
        # so the interaction is about +0.05 before shrinking.
        self.assertGreater(score(BKB, axe_any), 0.02)      # BKB is the counter to Axe
        self.assertGreater(score(BKB, axe_pos2), 0.02)     # and the position-2 split agrees
        self.assertLess(score(BLINK, axe_any), 0)          # the other item looks worse vs Axe
        self.assertGreater(score(BKB, axe_any), score(BLINK, axe_any) + 0.04)
        self.assertTrue(ally_rows)                          # allies are counted too
        self.assertTrue(all(r["games"] >= draft.MIN_GAMES for r in enemy_rows))

    def test_small_samples_are_shrunk(self):
        few = dict(list(fake_matches().items())[:70])
        rows, _ = draft.draft_rows(few, CONST)
        for r in rows:
            self.assertLessEqual(abs(r["counter_score"]), 0.25)

    def test_store_round_trip_and_prune(self):
        matches = fake_matches(20)
        old = draft.parse_guides(guide_answer(10_000, [BKB], AXE, True, t=1_000))
        matches.update(old)
        with tempfile.TemporaryDirectory() as tmp:
            draft.save_matches(matches, tmp)
            loaded = draft.load_matches(tmp)
        self.assertEqual(loaded, matches)
        kept = draft.prune(loaded, now=1_800_000_000)
        self.assertNotIn(10_000, kept)
        self.assertEqual(len(kept), 20)

    def test_prune_keeps_the_current_patch_within_limits(self):
        day, now = 86400, 1_800_000_000
        ms = {k: {"t": now - k * day, "p": []} for k in (1, 10, 20, 60, 130)}
        self.assertEqual(sorted(draft.prune(ms, now, patch_start=now - 30 * day)), [1, 10, 20])   # patch 30 days old
        self.assertEqual(sorted(draft.prune(ms, now, patch_start=now - 2 * day)), [1, 10])        # new patch: still 14 days
        self.assertEqual(sorted(draft.prune(ms, now, patch_start=now - 400 * day)), [1, 10, 20, 60])  # long patch: max 120
        self.assertEqual(sorted(draft.prune(ms, now)), [1, 10, 20])                                # no date: 45 days

    def test_pick_labels(self):
        picks = {r["pick"] for r in draft.pick_list(fake_matches(4), CONST)}
        self.assertIn(f"{CONST.hero_name[AM]} (1)", picks)
        self.assertIn(f"{CONST.hero_name[AM]} (any)", picks)

    def test_queries_have_one_alias_per_position_and_max_two(self):
        qs = draft.guide_queries(1, [1, 2, 3, 4, 5])
        self.assertEqual(len(qs), 3)                    # 2 + 2 + 1 positions
        self.assertIn("g1: guide(heroId: 1, positionId: POSITION_1, take: 10)", qs[0])
        self.assertIn("g5: guide(heroId: 1, positionId: POSITION_5, take: 10)", qs[2])
        self.assertIn("matchPlayer { abilities { abilityId } }", qs[0])
        self.assertEqual(sum(q.count("guide(") for q in qs), 5)


if __name__ == "__main__":
    unittest.main()


class ChoiceTests(unittest.TestCase):
    def talents(self):
        t10 = sorted(a for (h, a), tier in CONST.hero_talent_tier.items() if h == AM and tier == 10)
        return t10[0], t10[1]

    def test_parse_and_merge_keep_skill_orders(self):
        answer = guide_answer(7, [BKB], AXE, True)
        answer["g1"][0]["guides"][0]["heroId"] = AM
        answer["g1"][0]["guides"][0]["matchPlayer"] = {"abilities": [{"abilityId": 5003}, {"abilityId": 5004}]}
        stored = {7: {"t": 1, "p": [], "a": {str(AXE): [1, 2]}}}
        draft.merge(stored, draft.parse_guides(answer))
        self.assertEqual(stored[7]["a"], {str(AXE): [1, 2], str(AM): [5003, 5004]})

    def test_talent_winners_pick_more_vs_axe_gets_positive_lift(self):
        good, bad = self.talents()
        rng = random.Random(3)
        matches = {}
        for k in range(600):
            enemy = AXE if k % 2 else 30
            talent = good if rng.random() < (0.8 if enemy == AXE else 0.3) else bad
            answer = guide_answer(k + 1, [BKB], enemy, True)
            answer["g1"][0]["guides"][0]["heroId"] = AM
            answer["g1"][0]["guides"][0]["matchPlayer"] = {"abilities": [{"abilityId": talent}]}
            draft.merge(matches, draft.parse_guides(answer))
        talent_rows, _, _ = draft.choice_rows(matches, CONST)
        row = next(r for r in talent_rows if r["pick"] == f"{CONST.hero_name[AXE]} (any)"
                   and r["choice"] == CONST.ability_name.get(good, good) and r["rel"] == "enemy")
        self.assertGreater(row["lift_vs_usual"], 0.15)
        self.assertEqual(row["kind"], "talent 10")

    def test_guide_hero_results_are_not_counted(self):
        m = draft.parse_guides(guide_answer(1, [BKB], AXE, True))
        base, *_ = draft.count(m, CONST)
        self.assertNotIn((10, 2), base)          # the guide hero (always wins) is skipped
        self.assertIn((AM, 1), base)
        self.assertEqual(draft.count({1: {"t": 0, "p": m[1]["p"]}}, CONST)[0], {})   # unknown guide: skipped

    def test_max_first(self):
        self.assertEqual(draft.max_first([1, 2, 1, 2, 1, 2, 1, 2], {1, 2}), 1)
        self.assertIsNone(draft.max_first([1, 2, 3], {1, 2, 3}))


VALVE_NEUTRALS = '''"neutral_items"
{
	// comment
	"neutral_tiers"
	{
		"1"
		{
			"start_time"	"0:00"
			"item_pools"
			{
				"pool_a" { "options" "1" "items" { "item_art_a" "1" "item_art_b" "1" } }
			}
			"enhancements" { "global" { "item_enhancement_vast" "1" } }
		}
		"2"
		{
			"item_pools" { "pool_a" { "items" { "item_art_c" "1" } } }
		}
	}
}'''


class NeutralTests(unittest.TestCase):
    def setUp(self):
        raw = json.loads(json.dumps(RAW))
        raw["item_ids"].update({"901": "art_a", "902": "art_b", "903": "art_c"})
        for k in ("art_a", "art_b", "art_c"):
            raw["items"][k] = {"dname": k.replace("_", " ").title(), "cost": 0}
        self.const = build.Constants(raw)

    def test_valve_tiers_map_items_not_enchantments(self):
        self.assertEqual(draft.neutral_tiers(VALVE_NEUTRALS), {"art_a": 1, "art_b": 1, "art_c": 2})
        self.assertEqual(draft.neutral_tiers(None), {})

    def test_neutral_rows_skip_guide_heroes_and_old_matches(self):
        tiers = draft.neutral_tiers(VALVE_NEUTRALS)
        matches = {}
        for n in range(80):
            win_a = n % 4 != 0            # art_a wins 75%, art_b wins 25%
            uses_a = n % 2 == 0
            neutral = 901 if uses_a else 902
            win = int(win_a if uses_a else not win_a)
            matches[n] = {"t": 0, "g": [99],
                          "p": [[AM, 1, 1, win, [], neutral], [99, 1, 0, 1, [], 903]]}   # hero 99 is the guide hero: skipped
        matches[999] = {"t": 0, "p": [[AM, 1, 1, 1, [], 901]]}                          # stored before "g" was kept: skipped
        rows = draft.neutral_rows(matches, self.const, tiers)
        by = {r["item"]: r for r in rows if r["pos"] == 1}
        pooled = {r["item"]: r for r in rows if r["pos"] == "any"}   # all positions together, same games here
        self.assertEqual((pooled["Art A"]["games"], pooled["Art A"]["kind"]), (40, "artifact"))
        self.assertEqual(set(by), {"Art A", "Art B"})
        self.assertEqual((by["Art A"]["games"], by["Art A"]["tier"]), (40, 1))
        self.assertGreater(by["Art A"]["lift_vs_tier"], 0)
        self.assertLess(by["Art B"]["lift_vs_tier"], 0)
        self.assertEqual([r["item"] for r in rows if r["pos"] == 1], ["Art A", "Art B"])   # best first
        self.assertAlmostEqual(sum(r["share_in_tier"] for r in rows if r["pos"] == 1), 1, places=2)

    def test_neutral_order_leans_on_all_heroes_when_a_hero_has_few_games(self):
        tiers, matches = {"art_a": 1, "art_b": 1}, {}
        for n in range(400):          # hero 50 on the same position: takes A as often as B, A wins 70%, B 30%
            a = n % 2 == 0
            matches[n] = {"t": 0, "g": [99], "p": [[50, 1, 1, int(n % 20 < 14) if a else int(n % 20 < 6), [], 901 if a else 902], [99, 1, 0, 1, []]]}
        for n in range(3):            # this hero: 3 lost games with A, one won with B
            matches[1000 + n] = {"t": 0, "g": [99], "p": [[AM, 1, 1, 0, [], 901], [99, 1, 0, 1, []]]}
        matches[1010] = {"t": 0, "g": [99], "p": [[AM, 1, 1, 1, [], 902], [99, 1, 0, 1, []]]}
        rows = [r for r in draft.neutral_rows(matches, self.const, tiers) if r["hero_id"] == AM and r["pos"] == 1]
        self.assertEqual([r["item"] for r in rows], ["Art A", "Art B"])
        self.assertGreater(rows[0]["lift_all"], 0)
        self.assertEqual(rows[0]["confidence"], "Low")

    def test_old_five_field_players_still_count(self):
        m = {1: {"t": 0, "g": [99], "p": [[AM, 1, 1, 1, [BKB]], [99, 1, 0, 1, []]]}}
        self.assertEqual(draft.neutral_rows(m, self.const, {"art_a": 1}), [])

    def test_guide_query_can_leave_out_the_neutral_field(self):
        self.assertIn("neutral0Id", draft.guide_queries(1, [1])[0])
        self.assertNotIn("neutral0Id", draft.guide_queries(1, [1], neutral=False)[0])


class EnchantTests(unittest.TestCase):
    """Enchantments from OpenDota parsed matches (extractor/enchant.py)."""

    def setUp(self):
        import enchant
        self.enchant = enchant
        self.const = build.Constants(CONST_RAW) if "CONST_RAW" in globals() else None

    def test_tier_starts_and_tier_at(self):
        text = '"neutral_tiers" { "1" { "start_time" "0:00" } "2" { "start_time" "15:00" } "3" { "start_time" "25:00" } }'
        starts = self.enchant.tier_starts(text)
        self.assertEqual(starts, {1: 0, 2: 15, 3: 25})
        self.assertEqual(self.enchant.tier_at(14.9, starts), 1)
        self.assertEqual(self.enchant.tier_at(30, starts), 3)

    def test_compact_keeps_what_was_crafted_at_every_tier(self):
        m = {"start_time": 100, "duration": 2000, "radiant_win": True, "players": [
            {"hero_id": 1, "player_slot": 0, "item_neutral2": 1585, "item_neutral": 9, "neutral_item_history": [
                {"time": 330, "item_neutral": "chipped_vest", "item_neutral_enhancement": "enhancement_alert"},
                {"time": 960, "item_neutral": "imp_claw"}, {"time": 970}]},
            {"hero_id": 2, "player_slot": 128, "item_neutral2": 0, "neutral_item_history": None}]}
        p = self.enchant.compact(m)["p"]
        self.assertEqual(p, [[1, 1, 1585, 9, 0, [[330, "chipped_vest", "enhancement_alert"], [960, "imp_claw", ""]]]])
        self.enchant.fill({"5": {**self.enchant.compact(m), "t": 1}}, lambda q: {"m0": {"id": 5, "gameMode": "ALL_PICK_RANKED", "players": [
            {"heroId": 1, "position": "POSITION_1", "neutral0Id": 7}]}}, lambda s: None, 0, 10**9)
        self.assertEqual(p[0][5][0][1], "chipped_vest")

    def test_compact_keeps_the_skill_order_of_every_player(self):
        m = {"start_time": 100, "duration": 1500, "radiant_win": True, "players": [
            {"hero_id": 1, "player_slot": 0, "item_neutral2": 1585, "ability_upgrades_arr": [5003, 5004, 5003]},
            {"hero_id": 2, "player_slot": 128, "item_neutral2": 0, "ability_upgrades_arr": [5010]},
            {"hero_id": 3, "player_slot": 129, "item_neutral2": 0, "ability_upgrades_arr": None}]}
        self.assertEqual(self.enchant.compact(m)["p"], [[1, 1, 1585, 0, 0, [], [5003, 5004, 5003]], [2, 0, 0, 0, 0, [], [5010]]])

    def test_compact_keeps_players_with_an_enchantment(self):
        m = {"start_time": 100, "duration": 1800, "radiant_win": True,
             "players": [{"hero_id": 1, "player_slot": 0, "item_neutral2": 1585},
                         {"hero_id": 2, "player_slot": 128, "item_neutral2": 0}]}
        self.assertEqual(self.enchant.compact(m), {"t": 100, "d": 1800, "rw": 1, "p": [[1, 1, 1585, 0, 0]]})
        m["game_mode"] = 23
        m["players"][0]["item_neutral"] = 9
        c = self.enchant.compact(m)
        self.assertEqual((c["tb"], c["p"]), (1, [[1, 1, 1585, 9, 0]]))

    VALVE = """"neutral_tiers" { "1" { "start_time" "0:00" "enhancements" { "global" { "item_enhancement_quick" "1" } } }
      "2" { "start_time" "15:00" "enhancements" { "global" { "item_enhancement_quick" "2" } "strength" { "item_enhancement_crude" "1" } } }
      "4" { "start_time" "50:00" "enhancements" { "global" { "item_enhancement_vamp" "1" } } } }"""

    def test_turbo_games_use_half_times_and_old_tier_enchantments_are_left_out(self):
        class C:
            item_key = {1: "enhancement_quick", 2: "enhancement_crude", 3: "enhancement_vamp"}
        starts, offers = self.enchant.tier_starts(self.VALVE), self.enchant.offered(self.VALVE)
        self.assertEqual(offers, {1: {"enhancement_quick"}, 2: {"enhancement_quick", "enhancement_crude"}, 4: {"enhancement_vamp"}})
        def got(m):
            return [(t, [p[2] for p in ps]) for _, t, ps in self.enchant.tiered({"a": m}, C, starts, offers)]
        self.assertEqual(got({"d": 27 * 60, "p": [[7, 1, 3], [8, 1, 1]]}), [(4, [3])])          # no mode stored: tier 4 at 27 min = Turbo
        self.assertEqual(got({"d": 27 * 60, "p": [[7, 1, 2], [8, 1, 1]]}), [(2, [2, 1])])       # nothing says Turbo
        self.assertEqual(got({"d": 10 * 60, "tb": 1, "p": [[7, 1, 2]]}), [(2, [2])])            # stored mode wins
        self.assertEqual(got({"d": 55 * 60, "tb": 0, "p": [[7, 1, 2], [8, 0, 3]]}), [(4, [3])])

    def test_fill_adds_mode_position_and_artifact_once(self):
        store = {"10": {"t": 5, "p": [[7, 1, 1585], [8, 0, 1586, 44, 0]]}, "11": {"t": 4, "p": [[7, 1, 1585]]},
                 "12": {"t": 99999999, "p": [[7, 1, 1585]]}}
        asked = []
        def stratz(q):
            asked.append(q)
            return {"m0": {"id": 10, "gameMode": "TURBO", "players": [{"heroId": 7, "position": "POSITION_4", "neutral0Id": 33},
                                                                     {"heroId": 8, "position": None, "neutral0Id": 55}]}, "m1": None}
        self.assertEqual(self.enchant.fill(store, stratz, lambda s: None, 0, 1000000), (1, 0))
        self.assertEqual((store["10"]["tb"], store["10"]["p"]), (1, [[7, 1, 1585, 33, 4], [8, 0, 1586, 44, 0]]))
        self.assertNotIn("tb", store["11"])
        self.assertNotIn("match(id: 12)", asked[0])                          # too new: STRATZ may not have it yet
        self.enchant.fill(store, lambda q: asked.append(q) or {}, lambda s: None, 0, 1000000)
        self.assertNotIn("match(id: 10)", asked[1])                          # answered once, not asked again
        self.enchant.fill(store, lambda q: asked.append(q) or {}, lambda s: None, 0, 1000000)
        self.assertEqual(len(asked), 2)                                      # match 11: two tries, then left alone

    def test_rows_compare_within_hero_and_tier(self):
        class C:
            item_key = {1585: "enhancement_brawny", 1586: "enhancement_tough", 9: "blink"}
            item_name = {1585: "Brawny", 1586: "Tough"}
            hero_name = {1: "Anti-Mage"}
        store = {}
        for i in range(80):   # 40 Brawny games won 30, 40 Tough games won 10, all tier 2
            store[str(i)] = {"t": 1, "d": 20 * 60, "rw": 1, "p": [[1, 1 if (i < 30 or 40 <= i < 50) else 0, 1585 if i < 40 else 1586]]}
        rows = self.enchant.rows(store, C, {1: 0, 2: 15})
        self.assertEqual([(r["item"], r["tier"], r["pos"], r["kind"]) for r in rows],
                         [("Brawny", 2, "any", "enchantment"), ("Tough", 2, "any", "enchantment")])
        self.assertGreater(rows[0]["lift_vs_tier"], 0)
        self.assertLess(rows[1]["lift_vs_tier"], 0)

    def test_collect_skips_known_and_survives_errors(self):
        calls = []

        def fake(url):
            calls.append(url)
            if url.endswith("parsedMatches"):
                return [{"match_id": 1}, {"match_id": 2}, {"match_id": 3}]
            if url.endswith("/2"):
                raise RuntimeError("boom")
            return {"start_time": 5, "duration": 60, "radiant_win": False,
                    "players": [{"hero_id": 7, "player_slot": 130, "item_neutral2": 1585}]}
        store = {"1": {"t": 1}}
        self.assertEqual(self.enchant.collect(store, fake, wait=0), 1)
        self.assertIn("3", store)
        self.assertFalse(any(u.endswith("/1") for u in calls))

    def test_collect_pages_until_enough_new(self):
        pages = []

        def fake(url):
            if "parsedMatches" in url:
                pages.append(url)
                start = 100 if "less_than" not in url else int(url.split("=")[1])
                return [{"match_id": i} for i in range(start - 1, start - 4, -1)]
            return {"start_time": 5, "duration": 60, "radiant_win": True,
                    "players": [{"hero_id": 7, "player_slot": 1, "item_neutral2": 1585}]}
        store = {"99": {"t": 1}, "98": {"t": 1}}
        self.assertEqual(self.enchant.collect(store, fake, wait=0, limit=3), 3)   # 1 new on page 1, so a 2nd page
        self.assertEqual(pages, [self.enchant.OPENDOTA + "/parsedMatches", self.enchant.OPENDOTA + "/parsedMatches?less_than_match_id=97"])

    def test_prune_drops_old_and_empty(self):
        store = {"a": {"t": 1000, "p": [[1, 1, 1]]}, "b": {"t": 10, "p": [[1, 1, 1]]}, "c": {"t": 1000, "p": []}}
        self.assertEqual(list(self.enchant.prune(store, 1000 + 86400, patch_start=500)), ["a"])


class FinalInventoryTests(unittest.TestCase):
    def test_held_kept_and_upgrade(self):
        class C:
            build_item = {1, 2, 3, 4}
            hero_name = {7: "Centaur Warrunner"}
            item_name = {1: "Blink Dagger", 2: "Bracer", 3: "Buckler", 4: "Assault Cuirass"}
            item_into = {3: {4}}
        # 40 games: Blink held in all; Bracer held in 4 (sold); Buckler held as is in 2, inside Assault in 20
        matches = {}
        for i in range(40):
            items = [1] + ([2] if i < 4 else []) + ([3] if i < 2 else []) + ([4] if 10 <= i < 30 else [])
            matches[i] = {"p": [[7, 3, 1, 1, items + [99]]]}
        rows = {r["item"]: r for r in draft.final_rows(matches, C)}
        self.assertEqual((rows["Blink Dagger"]["held_share"], rows["Blink Dagger"]["upgrade"]), (1.0, ""))
        self.assertEqual(rows["Bracer"]["kept_share"], 0.1)
        self.assertEqual((rows["Buckler"]["held_share"], rows["Buckler"]["kept_share"], rows["Buckler"]["upgrade"]), (0.05, 0.55, "Assault Cuirass"))
        self.assertEqual(rows["Assault Cuirass"]["held_share"], 0.5)
        self.assertEqual(rows["Buckler"]["win_kept_share"], 0.55)        # every game here is a win

    def test_win_kept_share_counts_winners_only(self):
        class C:
            build_item = {1}
            hero_name = {7: "Lion"}
            item_name = {1: "Blink Dagger"}
            item_into = {}
        matches = {i: {"p": [[7, 4, 1, int(i < 20), [1] if i % 2 == 0 else [99]]]} for i in range(40)}
        r = draft.final_rows(matches, C)[0]
        self.assertEqual((r["kept_share"], r["win_kept_share"]), (0.5, 0.5))
        matches = {i: {"p": [[7, 4, 1, int(i < 20), [1] if i < 20 else [99]]]} for i in range(40)}   # only winners keep it
        r = draft.final_rows(matches, C)[0]
        self.assertEqual((r["kept_share"], r["win_kept_share"]), (0.5, 1.0))

    def test_recipes_follow_every_level(self):
        raw = {"heroes": {}, "item_ids": {"1": "a", "2": "b", "3": "c"}, "ability_ids": {}, "abilities": {}, "hero_abilities": {},
               "items": {"a": {"dname": "A"}, "b": {"dname": "B", "components": ["a"]}, "c": {"dname": "C", "components": ["b"]}}}
        const = build.Constants(raw)
        self.assertEqual(const.item_into[1], {2, 3})   # A -> B -> C
        self.assertEqual(const.item_into[2], {3})


class DraftBuysTests(unittest.TestCase):
    """Items winners buy much more often against a given enemy (draft.draft_buys)."""

    class C:
        build_item = {1, 2, 3}
        item_name = {1: "Demon Edge", 2: "Monkey King Bar", 3: "Butterfly"}
        item_cost = {1: 2200, 2: 4700, 3: 5000}
        item_into = {1: {2}, 9: {3}}          # Demon Edge is only a part; Butterfly is made of 9
        hero_name = {10: "Sven", 11: "Luna", 50: "Phantom Assassin", 51: "Lion"}

    def matches(self):
        out = {}
        for i in range(800):
            foe = 50 if i % 4 == 0 else 51    # MKB in 60% of wins against PA, 10% against Lion; Butterfly always 30%
            mkb = (i // 4) % 10 < (6 if foe == 50 else 1)
            fly = (i // 4) % 10 in (7, 8, 9)
            hero = 10 if (i // 40) % 2 == 0 else 11
            out[i] = {"p": [[hero, 1, 1, 1, [2] * mkb + [3] * fly], [foe, 2, 0, 0, []]]}
        return out

    def test_finds_the_item_bought_against_an_enemy(self):
        items = [{"hero_id": 10, "pos": 1, "item_id": 2, "games": 100, "avg_minute": 30},
                 {"hero_id": 12, "pos": 1, "item_id": 2, "games": 300, "avg_minute": 34}]
        rows = draft.draft_buys(self.matches(), self.C, items)
        self.assertEqual({(r["item"], r["enemy_hero"]) for r in rows}, {("Monkey King Bar", "Phantom Assassin")})
        sven = next(r for r in rows if r["hero"] == "Sven")
        self.assertAlmostEqual(sven["usual_share"], 0.225, delta=0.02)
        self.assertGreater(sven["shift"], 1.2)
        self.assertEqual(sven["avg_minute"], 30)                                             # the hero's own minute
        self.assertEqual(next(r for r in rows if r["hero"] == "Luna")["avg_minute"], 33)      # else everyone's average

    def test_losers_and_rare_pairs_do_not_count(self):
        lost = {k: {"p": [[*p[:3], 1 - p[3], *p[4:]] for p in m["p"]]} for k, m in self.matches().items()}
        self.assertEqual(draft.draft_buys(lost, self.C), [])
        few = dict(list(self.matches().items())[:100])
        self.assertEqual(draft.draft_buys(few, self.C), [])
