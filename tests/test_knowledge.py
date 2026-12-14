"""Game knowledge from Valve's files (extractor/knowledge.py), on small cuts of the real files."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))
import knowledge as K  # noqa: E402

DATA = os.path.join(os.path.dirname(__file__), "data", "knowledge")


def read(name):
    with open(os.path.join(DATA, name), encoding="utf-8") as f:
        return f.read()


class KeyValuesTests(unittest.TestCase):
    def test_nested_comments_base_and_bom(self):
        text = '﻿#base "x.txt"\n"A" // c\n{\n "k" "v // not a comment"\n "B" { "n" "1 2" }\n "k" "second"\n}'
        self.assertEqual(K.kv_parse(text), {"A": {"k": "v // not a comment", "B": {"n": "1 2"}}})

    def test_values_and_flags(self):
        self.assertEqual(K.numbers("24 20 16 12"), [24.0, 20.0, 16.0, 12.0])
        self.assertEqual(K.numbers({"value": "0.3", "special_bonus_x": "+1"}), [0.3])
        self.assertEqual(K.flags("DOTA_ABILITY_BEHAVIOR_UNIT_TARGET | DOTA_ABILITY_BEHAVIOR_AOE"), ["UNIT_TARGET", "AOE"])

    def test_hero_files_skip_base(self):
        text = '#base "heroes/npc_dota_hero_base.txt"\n#base "heroes/npc_dota_hero_lion.txt"'
        self.assertEqual(K.hero_files(text), ["heroes/npc_dota_hero_lion.txt"])


class FactTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.loc = K.tokens(read("abilities_english.txt"))
        cls.heroes, cls.abilities = K.parse_hero_file(read("npc_dota_hero_lion.txt"), cls.loc)
        cls.items = K.item_facts(read("items.txt"), cls.loc)

    def test_hero(self):
        h = self.heroes["npc_dota_hero_lion"]
        self.assertEqual((h["id"], h["attack"], h["primary"]), (26, "ranged", "intellect"))
        self.assertIn("lion_voodoo", h["abilities"])
        self.assertFalse(any(a.startswith("special_bonus") for a in h["abilities"]))

    def test_hex(self):
        a = self.abilities["lion_voodoo"]
        self.assertEqual(a["name"], "Hex")
        self.assertIn("hex", a["disables"])
        self.assertIs(a["pierces_bkb"], False)          # SPELL_IMMUNITY_ENEMIES_NO
        self.assertEqual(a["dispel"], "strong")         # SPELL_DISPELLABLE_YES_STRONG
        self.assertTrue(a["targets_enemy_unit"])
        self.assertEqual(a["cooldown"], [24.0, 20.0, 16.0, 12.0])   # inside AbilityValues
        self.assertEqual(a["duration"], [2.0, 2.4, 2.8, 3.2])

    def test_earth_spike_and_finger(self):
        self.assertIn("stun", self.abilities["lion_impale"]["disables"])
        f = self.abilities["lion_finger_of_death"]
        self.assertTrue(f["ultimate"] and f["scepter"])
        self.assertEqual(f["damage_type"], "MAGICAL")

    def test_items_effects_bonuses_recipes(self):
        bkb = self.items["item_black_king_bar"]
        self.assertIn("spell_immunity", bkb["effects"])
        self.assertEqual(set(bkb["components"]), {"item_ogre_axe", "item_mithril_hammer", "item_recipe_black_king_bar"})
        self.assertIn("evasion", self.items["item_butterfly"]["effects"])             # from bonus_evasion
        self.assertIn("block_spell", self.items["item_sphere"]["effects"])
        self.assertIn("item_force_staff", self.items["item_hurricane_pike"]["components"])   # '*' stripped
        self.assertNotIn("item_recipe_black_king_bar", self.items)                    # recipes are not items

    def test_dispel_type_footnote(self):
        # On a debuff, "Dispel Type:" tells how it can be removed, not that it dispels
        d = 'Silences the target. <br>Dispel Type: <span class=\\"x\\">Basic Dispel</span>'
        self.assertNotIn("dispel", K.effects(d, None, dispellable_field=True))
        self.assertIn("dispel", K.effects(d, None, dispellable_field=False))

    def test_check_reports_mismatches(self):
        kb = {"abilities": {"lion_voodoo": {"name": "Hex", "effects": ["stun"], "pierces_bkb": True}}, "items": {}}
        fails = K.check(kb)
        self.assertIn("Hex: expected hex, got stun", fails)
        self.assertIn("Hex: expected pierces_bkb=False, got True", fails)
        self.assertTrue(any(f.endswith("missing") for f in fails))


class LinkensTests(unittest.TestCase):
    MECH = {"spell_block": {"not_blocked_unit_target": ["lion_impale"], "blocked_per_target": ["lion_finger_of_death"]}}

    def test_rule_and_exceptions(self):
        f = lambda key, behavior, enemy=True: {"key": key, "behavior": behavior, "targets_enemy_unit": enemy}  # noqa: E731
        self.assertTrue(K.linkens_blocks(f("lion_voodoo", ["UNIT_TARGET"]), self.MECH))
        self.assertFalse(K.linkens_blocks(f("lina_dragon_slave", ["UNIT_TARGET", "POINT"]), self.MECH))   # unit or ground
        self.assertFalse(K.linkens_blocks(f("lion_impale", ["UNIT_TARGET"]), self.MECH))                   # listed exception
        self.assertTrue(K.linkens_blocks(f("lion_finger_of_death", ["UNIT_TARGET", "AOE"]), self.MECH))
        self.assertFalse(K.linkens_blocks(f("dazzle_shadow_wave", ["UNIT_TARGET"], enemy=False), self.MECH))

    def test_mechanics_file_loads_with_credit(self):
        m = K.load_mechanics()
        self.assertIn("Liquipedia", m["_source"])
        self.assertIn("lion_impale", m["spell_block"]["not_blocked_unit_target"])


class PatchNotesTests(unittest.TestCase):
    TEXT = '''"patch"
{
	"DOTA_Patch_7_41_lion"		"old patch line"
	"DOTA_Patch_7_42_General_Global_Mechanics_Title"		"Global Mechanics"
	"DOTA_Patch_7_42_General_Global_Mechanics_2"		"Base hero Health increased from 120 to 200"
	"DOTA_Patch_7_42_lion"		"Base Agility increased from 15 to 18"
	"DOTA_Patch_7_42_lion_lion_finger_of_death"		"Damage decreased from 600/725/850 to 570/685/800"
	"DOTA_Patch_7_42_lion_lion_finger_of_death_info"		"As a part of the comprehensive Spell Power Reduction"
	"DOTA_Patch_7_42_lion_talent"		"Level 15 Talent replaced"
	"DOTA_Patch_7_42a_item_skadi"		"All Attributes bonus decreased from +35 to +32"
	"DOTA_Patch_7_42_npc_dota_neutral_radigull"		"Fuse Duration increased"
}'''

    def test_patch_notes(self):
        pn = K.patch_notes(self.TEXT, "7.42", ["npc_dota_hero_lion"], ["item_skadi"])
        self.assertEqual(pn["versions"], ["7.42", "7.42a"])
        self.assertEqual([e["text"] for e in pn["general"]], ["Base hero Health increased from 120 to 200"])
        lion = pn["heroes"]["npc_dota_hero_lion"]
        self.assertEqual(lion["hero"][0]["text"], "Base Agility increased from 15 to 18")
        fod = lion["abilities"]["lion_finger_of_death"][0]
        self.assertEqual((fod["v"], fod["note"]), ("7.42", "As a part of the comprehensive Spell Power Reduction"))
        self.assertEqual(len(lion["talents"]), 1)
        self.assertEqual(pn["items"]["item_skadi"][0]["v"], "7.42a")
        self.assertEqual(len(pn["other"]), 1)   # neutral creep change


if __name__ == "__main__":
    unittest.main()
