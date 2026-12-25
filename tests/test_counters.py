import os
import re
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import counters as C  # noqa: E402
import knowledge as K  # noqa: E402


def ab(name, **kw):
    return {"name": name, "key": name.lower().replace(" ", "_"), "effects": [], "disables": [], "target_team": [], **kw}


KB = {"heroes": {"npc_lion": {"id": 26, "abilities": ["hex", "spike", "finger"]},
                 "npc_naga": {"id": 89, "abilities": ["mirror", "eel"]}},
      "abilities": {"hex": ab("Hex", disables=["hex"], effects=["hex"], linkens=True, pierces_bkb=False, dispel="strong", target_team=["ENEMY"]),
                    "spike": ab("Earth Spike", disables=["stun"], linkens=False, pierces_bkb=False, damage_type="MAGICAL", effects=["stun", "damage"], target_team=["ENEMY"]),
                    "finger": ab("Finger of Death", damage_type="MAGICAL", effects=["damage"], target_team=["ENEMY"], ultimate=True),
                    "mirror": ab("Mirror Image", effects=["illusions"]),
                    "eel": ab("Eelskin", passive=True, effects=["evasion"])}}
RAW_HEROES = {"26": {"id": 26, "localized_name": "Lion"}, "89": {"id": 89, "localized_name": "Naga Siren"}}
RAW_ITEMS = {k: {"dname": k.title()} for k in ["sphere", "black_king_bar", "pipe", "glimmer_cape", "eternal_shroud", "monkey_king_bar",
                                               "bloodthorn", "silver_edge", "mjollnir", "shivas_guard", "manta", "lotus_orb", "ghost"]}


class CountersTests(unittest.TestCase):
    def rows(self, pick):
        return {r["item"]: r for r in C.knowledge_rows(KB, RAW_HEROES, RAW_ITEMS) if r["enemy_pick"] == pick}

    def test_lion(self):
        r = self.rows("Lion (4)")
        self.assertEqual(r["Sphere"]["reason"], "Hex: Linken's blocks it")          # Earth Spike is not Linken-blocked
        self.assertEqual(r["Black_King_Bar"]["reason"], "Hex and Earth Spike: BKB blocks it")
        self.assertIn("Magic damage from Earth Spike and Finger of Death", r["Pipe"]["reason"])
        self.assertEqual(r["Sphere"]["rule_weight"], 1.0)                             # disables matter from any position

    def test_naga_core_threats_half_weight_as_support(self):
        self.assertEqual(self.rows("Naga Siren (1)")["Monkey_King_Bar"]["rule_weight"], 1.0)
        self.assertEqual(self.rows("Naga Siren (5)")["Monkey_King_Bar"]["rule_weight"], 0.5)
        self.assertIn("Eelskin: passive; Silver Edge breaks it", self.rows("Naga Siren (1)")["Silver_Edge"]["reason"])
        self.assertIn("Mirror Image", self.rows("Naga Siren (1)")["Mjollnir"]["reason"])

    def test_reasons_survive_the_page_split(self):
        for r in C.knowledge_rows(KB, RAW_HEROES, RAW_ITEMS):
            for part in re.split(r", (?=[A-Z])", r["reason"]):
                self.assertTrue(":" in part or part.startswith("Magic damage"), part)

    def test_merge_replaces_generic_role_reasons(self):
        role = [{"enemy_pick": "Lion (4)", "enemy_hero": "Lion", "enemy_pos": 4, "item": "Black_King_Bar", "rule_weight": 1.0,
                 "reason": "Jumps on you, Stuns and disables"},
                {"enemy_pick": "Lion (4)", "enemy_hero": "Lion", "enemy_pos": 4, "item": "Ghost", "rule_weight": 0.5, "reason": "Magic burst"}]
        m = {r["item"]: r for r in C.merge(role, C.knowledge_rows(KB, RAW_HEROES, RAW_ITEMS)) if r["enemy_pick"] == "Lion (4)"}
        self.assertEqual(m["Black_King_Bar"]["reason"], "Jumps on you, Hex and Earth Spike: BKB blocks it")
        self.assertNotIn("Ghost", m)                                                   # only a replaced reason: dropped


class ItemCountersTests(unittest.TestCase):
    RAW = {k: {"dname": n} for k, n in [("butterfly", "Butterfly"), ("mjollnir", "Mjollnir"), ("monkey_king_bar", "Monkey King Bar"),
                                         ("bloodthorn", "Bloodthorn"), ("heart", "Heart of Tarrasque"), ("satanic", "Satanic"),
                                         ("spirit_vessel", "Spirit Vessel"), ("skadi", "Eye of Skadi"), ("branches", "Iron Branch")]}

    def test_rules(self):
        kb = {"items": {
            "item_butterfly": {"purchasable": True, "cost": 5000, "effects": ["evasion"], "description": ""},
            "item_mjollnir": {"purchasable": True, "cost": 5500, "effects": ["evasion"], "description": "chain lightning pierces evasion"},
            "item_heart": {"purchasable": True, "cost": 5000, "effects": ["heal"], "description": "your health regeneration is increased"},
            "item_satanic": {"purchasable": True, "cost": 5050, "effects": ["lifesteal", "heal"], "description": "lifesteal heals you"},
            "item_spirit_vessel": {"purchasable": True, "cost": 2800, "effects": ["heal"], "description": "heals allies"},
            "item_branches": {"purchasable": True, "cost": 50, "effects": ["heal"], "description": "heals"}}}
        rows = C.item_counter_rows(kb, self.RAW)
        by = {}
        for r in rows:
            by.setdefault(r["enemy_item"], []).append(r["item"])
        self.assertEqual(by["Butterfly"], ["Bloodthorn", "Monkey King Bar"])   # stat evasion, no text
        self.assertEqual(by["Satanic"], ["Eye of Skadi", "Spirit Vessel"])     # one row per counter
        self.assertEqual(by["Heart of Tarrasque"], ["Eye of Skadi", "Spirit Vessel"])   # its regeneration, not a heal
        for name in ("Mjollnir", "Spirit Vessel", "Iron Branch"):
            self.assertNotIn(name, by)                                         # pierces / heals allies only here / cheap

    def test_arcane_blink_is_not_a_healing_item(self):
        raw = {k: {"dname": k} for k in ("arcane_blink", "spirit_vessel", "skadi")}
        f = {"purchasable": True, "cost": 6800, "effects": ["heal", "teleport"], "description": "after teleportation, you restore health and mana"}
        self.assertEqual(C.item_counter_rows({"items": {"item_arcane_blink": f}}, raw), [])

    def test_rules_for_what_an_item_does_to_you(self):
        raw = {k: {"dname": k} for k in ("orchid", "sheepstick", "gungir", "basher", "spirit_vessel", "blade_mail", "skadi",
                                         "sphere", "manta", "lotus_orb", "black_king_bar", "rod_of_atos")}
        def item(disables=(), target=True, block="yes", dispel="basic", text="", effects=()):
            return {"purchasable": True, "cost": 3000, "effects": list(effects), "description": text, "disables": list(disables),
                    "targets_enemy_unit": target, "lp_active": {"spell_block": block, "debuff_dispel": dispel}}
        rows = C.item_counter_rows({"items": {
            "item_orchid": item(["silence"]), "item_sheepstick": item(["hex", "silence_later"], dispel="strong"),
            "item_gungir": item(["root"], target=False), "item_basher": item(["stun"], target=False, block=None, dispel="strong"),
            "item_spirit_vessel": item(text="reduces health restoration by . heals allies", block="no", effects=["heal"]),
            "item_blade_mail": {"purchasable": True, "cost": 2300, "effects": [], "description": "return all incoming damage"},
            "item_skadi": item(text="lower health restoration", target=False, block=None, dispel="none")}}, raw)
        by = {}
        for r in rows:
            by.setdefault(r["enemy_item"], []).append(r["item"])
        self.assertEqual(by, {"orchid": ["black_king_bar", "lotus_orb", "manta", "sphere"], "sheepstick": ["sphere"],
                              "gungir": ["black_king_bar", "lotus_orb", "manta"], "spirit_vessel": ["lotus_orb", "manta"],
                              "blade_mail": ["black_king_bar"]})


class HealPatternTests(unittest.TestCase):
    def test_health_is_not_healing(self):
        rx = re.compile(K.EFFECTS["heal"])
        self.assertIsNone(rx.search("dealing a percentage of each victim's max health on impact"))
        self.assertIsNone(rx.search("prevented from regenerating or healing"))
        self.assertTrue(rx.search("improves dragon knight's health regeneration and armor"))
        self.assertTrue(rx.search("heals all other meepos for that amount"))


if __name__ == "__main__":
    unittest.main()
