import gzip
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import liquipedia_kb as LK  # noqa: E402

LION = """==Abilities==
===Hex===
{{Spellcard
| intern = lion_voodoo
| name = Hex
| cd = 24/20/16/12
| mp = 110/140/170/200
| is_piercesdbfim = no
| is_spellblocked = yesno
| is_spellreflect = yes
| interacts = {{Splblocknotes| name = Hex | desc = {{Symbol|bonus t4r}} Does not proc.}}
| debuff1 = modifier_lion_voodoo
| debuff1mp1 = MODIFIER_STATE_SILENCED
| debuff1mp2 = MODIFIER_STATE_HEXED
| debuff1dispel = Strong
}}
===Earth Spike===
{{Spellcard
| intern = lion_impale
| name = Earth Spike
| is_piercesdbfim = no
| is_spellblocked = no
| debuff1mp1 = MODIFIER_STATE_STUNNED
}}"""
BKB = """{{Item infobox
| title = Black King Bar
| intern = item_black_king_bar
| item cost = 4050
| neutral = no
| bonus strength = 10
}}
{{Spellcard
| name = Avatar
| buff1mp1 = MODIFIER_STATE_MAGIC_IMMUNE
}}"""
STUN = """==Sources==
{{SkillListLite
| source = Lion
| name = Earth Spike
}}
{{SkillListLite
| source = Black King Bar
| name = Avatar
}}"""
V742 = """{{Version infobox
| version = 7.42
| buffed = Alchemist,
Bane
| nerfed = Lion
}}"""
PAGES = {"Lion": {"category": "Heroes", "text": LION}, "Black King Bar": {"category": "Items", "text": BKB},
         "Stun": {"category": "Mechanics", "text": STUN}, "Version 7.42": {"category": "Patches", "text": V742},
         "Version 7.41": {"category": "Patches", "text": "{{Version infobox|buffed = Lion}}"}}


class LiquipediaKnowledgeTests(unittest.TestCase):
    def test_templates_handle_nesting(self):
        c = LK.templates(LION, "Spellcard")[0]
        self.assertEqual(c["intern"], "lion_voodoo")
        self.assertIn("Does not proc", c["interacts"])          # the nested template stays one value
        self.assertEqual(len(LK.templates(LION, "Spellcard")), 2)

    def test_build(self):
        lp = LK.build(PAGES, "7.42")
        hex_ = lp["abilities"]["lion_voodoo"]
        self.assertEqual((hex_["pierces_bkb"], hex_["spell_block"], hex_["spell_reflect"]), ("no", "partial", "yes"))
        self.assertEqual((hex_["debuff_states"], hex_["debuff_dispel"], hex_["cooldown"]), (["silenced", "hexed"], "strong", [24, 20, 16, 12]))
        self.assertEqual(lp["abilities"]["item_black_king_bar"]["buff_states"], ["magic_immune"])   # item card joined by its page
        self.assertEqual(lp["items"]["item_black_king_bar"]["cost"], 4050)
        self.assertEqual(lp["mechanics"]["lion_impale"], ["Stun: Sources"])
        self.assertEqual(lp["mechanics"]["item_black_king_bar"], ["Stun: Sources"])
        self.assertEqual(lp["patch"]["heroes"], {"Alchemist": ["7.42 buffed"], "Bane": ["7.42 buffed"], "Lion": ["7.42 nerfed"]})

    def test_merge_liquipedia_wins_interactions_valve_keeps_numbers(self):
        kb = {"heroes": {"npc_dota_hero_lion": {"abilities": ["lion_voodoo", "lion_impale"]}},
              "abilities": {"lion_voodoo": {"key": "lion_voodoo", "name": "Hex", "linkens": True, "pierces_bkb": None,
                                            "cooldown": [30, 25, 20, 15], "disables": ["hard_disable"]},
                            "lion_impale": {"key": "lion_impale", "name": "Earth Spike", "linkens": True, "pierces_bkb": False, "disables": []}},
              "items": {"item_black_king_bar": {"name": "Black King Bar", "cost": 4050}}}
        rep = LK.merge_into(kb, LK.build(PAGES, "7.42"), {"Lion": "npc_dota_hero_lion"})
        a, b = kb["abilities"]["lion_voodoo"], kb["abilities"]["lion_impale"]
        self.assertEqual((a["linkens"], b["linkens"]), (True, False))           # Earth Spike: not Linken-blocked
        self.assertIs(a["pierces_bkb"], False)
        self.assertEqual(a["cooldown"], [30, 25, 20, 15])                       # Valve's numbers kept
        self.assertTrue(any("cooldown" in d for d in rep["disagree"]))          # and the difference reported
        self.assertEqual(a["disables"], ["hex", "silence"])                     # exact states replace the vague tag
        self.assertEqual(b["disables"], ["stun"])
        self.assertEqual(kb["heroes"]["npc_dota_hero_lion"]["patch_change"], ["7.42 nerfed"])   # only this major patch
        self.assertEqual((rep["abilities_matched"], rep["items_matched"]), (2, 1))

    def test_same_values(self):
        self.assertTrue(LK.same_values([1, 1, 1], [1]))
        self.assertTrue(LK.same_values([140, 130, 120], [140, 130, 120, 120]))
        self.assertFalse(LK.same_values([26, 22, 18, 14], [26, 22, 18, 16]))

    def test_load_pages(self):
        with tempfile.TemporaryDirectory() as d:
            with gzip.open(os.path.join(d, "pages_00.json.gz"), "wt") as f:
                json.dump(PAGES, f)
            self.assertEqual(len(LK.load_pages(d)), 5)
            self.assertEqual(LK.load_pages(os.path.join(d, "missing")), {})


if __name__ == "__main__":
    unittest.main()
