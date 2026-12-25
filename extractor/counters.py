"""Counter items with specific reasons, from the game knowledge layer (Valve's files + Liquipedia).

rules.py points each enemy's role tags at counter items ("Nuker" -> BKB). This module reads the
enemy's real abilities instead and says why: "Hex: Linken's blocks it" -> Linken's Sphere,
"Mana Shield: passive; Silver Edge breaks it" -> Silver Edge. Rows have the same columns as
rules.rule_rows and are merged into rule_counters.csv; the page needs no change.

Weights follow rules.py: 1.0 for threats from any position (disables, magic damage), half for
support positions when the threat is a core's (passives, healing, illusions, evasion).
"""
import re
from collections import defaultdict

SUPPORT_WEIGHT = 0.5
ROLE_REASONS_REPLACED = {"Magic burst", "Stuns and disables"}   # the knowledge rows say it better


def _hero_abilities(kb, npc):
    a = kb["abilities"]
    return [a[k] for k in kb["heroes"][npc].get("abilities", []) if k in a]


def _short(names):
    """Up to 2 ability names joined with " and " (the page splits reasons on ", " + capital)."""
    names = list(dict.fromkeys(names))
    return " and ".join(names[:2]) + (" and more" if len(names) > 2 else "")


def threats(abilities):
    """[(reason, item keys, from any position?)] for one hero's abilities."""
    out = []
    enemy = [f for f in abilities if not f.get("passive") and ("ENEMY" in (f.get("target_team") or []) or f.get("disables"))]
    linkens = [f["name"] for f in enemy if f.get("disables") and f.get("linkens")]
    if linkens:
        out.append((f"{_short(linkens)}: Linken's blocks it", ["sphere"], True))
    bkb = [f["name"] for f in enemy if f.get("disables") and f.get("pierces_bkb") is False]
    if bkb:
        out.append((f"{_short(bkb)}: BKB blocks it", ["black_king_bar"], True))
    basic = [f["name"] for f in enemy if set(f.get("disables") or []) & {"silence", "root", "hex", "disarm"}
             and f.get("dispel") == "basic"]
    if basic:
        out.append((f"{_short(basic)}: a basic dispel removes it", ["manta", "lotus_orb"], True))
    magic = [f["name"] for f in enemy if f.get("damage_type") == "MAGICAL" and "damage" in (f.get("effects") or [])]
    if len(magic) >= 2:
        out.append((f"Magic damage from {_short(magic)}", ["pipe", "glimmer_cape", "eternal_shroud"], True))
    own = [f for f in abilities if "ENEMY" not in (f.get("target_team") or [])]
    evasion = [f["name"] for f in own if "evasion" in (f.get("effects") or [])]
    if evasion:
        out.append((f"{_short(evasion)}: evasion; true strike ignores it", ["monkey_king_bar", "bloodthorn"], False))
    heal = [f["name"] for f in own if set(f.get("effects") or []) & {"heal", "lifesteal"}]
    if heal:
        out.append((f"{_short(heal)}: healing; Spirit Vessel or Skadi cuts it", ["spirit_vessel", "skadi"], False))
    passive = [f["name"] for f in abilities if f.get("passive") and not f.get("ultimate")
               and set(f.get("effects") or []) & {"evasion", "lifesteal", "heal", "damage_return", "armor",
                                                   "magic_resistance", "spell_immunity", "physical_immunity"}]
    if passive:
        out.append((f"{_short(passive)}: passive; Silver Edge breaks it", ["silver_edge"], False))
    many = [f["name"] for f in abilities if set(f.get("effects") or []) & {"illusions", "summon"}]
    if many:
        out.append((f"{_short(many)}: illusions or summons; area damage clears them", ["mjollnir", "shivas_guard"], False))
    invis = [f["name"] for f in own if "invisibility" in (f.get("effects") or [])]
    if invis:
        out.append((f"{_short(invis)}: invisibility; detection reveals it", ["dust", "ward_sentry", "gem"], True))
    return out


def knowledge_rows(kb, raw_heroes, raw_items):
    """Rows like rules.rule_rows: enemy_pick, enemy_hero, enemy_pos, item, rule_weight, reason."""
    npc_by_id = {h["id"]: npc for npc, h in kb["heroes"].items()}
    rows = []
    for h in raw_heroes.values():
        npc = npc_by_id.get(h["id"])
        if not npc:
            continue
        found = threats(_hero_abilities(kb, npc))
        for pos in (1, 2, 3, 4, 5, "any"):
            weights, reasons = defaultdict(float), defaultdict(list)
            for reason, items, any_pos in found:
                w = 1.0 if any_pos or pos == "any" or pos in (1, 2, 3) else SUPPORT_WEIGHT
                for key in items:
                    if key in raw_items:
                        weights[key] = max(weights[key], w)
                        reasons[key].append(reason)
            for key, w in weights.items():
                rows.append({"enemy_pick": f"{h['localized_name']} ({pos})", "enemy_hero": h["localized_name"],
                             "enemy_pos": pos, "item": raw_items[key].get("dname") or key,
                             "rule_weight": w, "reason": ", ".join(reasons[key])})
    return rows


def merge(role_rows, knowledge):
    """Role rows + knowledge rows, one row per (enemy pick, item): the higher weight and all reasons.
    For heroes the knowledge layer covers, the generic "Magic burst" / "Stuns and disables" go."""
    covered = {r["enemy_hero"] for r in knowledge}
    merged = {}
    for r in role_rows + knowledge:
        reasons = [x for x in re.split(r", (?=[A-Z])", r["reason"]) if not (r["enemy_hero"] in covered and x in ROLE_REASONS_REPLACED)]
        if not reasons:
            continue
        key = (r["enemy_pick"], r["item"])
        m = merged.setdefault(key, {**r, "rule_weight": 0.0, "reason": []})
        m["rule_weight"] = max(m["rule_weight"], float(r["rule_weight"]))
        m["reason"] += [x for x in reasons if x not in m["reason"]]
    return [{**m, "reason": ", ".join(m["reason"])} for m in merged.values()]


# Enemy items -> counter items, from each item's effects (Valve's text) and the Liquipedia lists.
# Reasons are read as "<reason>: <enemy item>" on the page.
ITEM_EFFECT_COUNTERS = {
    "evasion": ("Evasion; true strike ignores it", ["monkey_king_bar", "bloodthorn"]),
    "spell_immunity": ("Debuff immunity; physical damage and piercing stuns still land", ["abyssal_blade"]),
    "block_spell": ("Blocks one spell; pop it with a cheap targeted item first", ["rod_of_atos", "orchid", "force_staff"]),
    "spell_reflect": ("Reflects targeted spells; dispel it before casting", ["nullifier"]),
    "physical_immunity": ("Ghost form; a dispel on them ends it", ["nullifier"]),
    "lifesteal": ("Healing; Spirit Vessel or Skadi cuts it", ["spirit_vessel", "skadi"]),
    "heal": ("Healing; Spirit Vessel or Skadi cuts it", ["spirit_vessel", "skadi"]),
    "illusions": ("Illusions; area damage clears them", ["mjollnir", "shivas_guard"]),
    "invisibility": ("Invisibility; detection reveals it", ["dust", "ward_sentry", "gem"]),
}
# Same, for what an item does to you: (test on its facts, reason, counters). Every line rests on Valve's text or a
# Liquipedia field: spell_block (Linken's), debuff_dispel (a basic dispel removes it; Manta, Lotus Orb and BKB have
# one), "restoration" (Skadi and Spirit Vessel cut regeneration too), BKB's "immunity to reflected damage".
# Silence and root leave your items usable; hex, stun and cyclone do not, so only Linken's answers those.
CONTROL = {"silence", "root", "hex", "stun", "cyclone"}
SELF_DISPELS = ["manta", "lotus_orb", "black_king_bar"]


def _active(f):
    return f.get("lp_active") or {}


ITEM_TRAIT_COUNTERS = [
    (lambda f, text: f.get("targets_enemy_unit") and _active(f).get("spell_block") == "yes" and CONTROL & set(f.get("disables") or []),
     "Targeted control; Linken's Sphere blocks it", ["sphere"]),
    (lambda f, text: _active(f).get("debuff_dispel") == "basic" and {"silence", "root"} & set(f.get("disables") or []),
     "Silence or root; a basic dispel removes it", SELF_DISPELS),
    (lambda f, text: _active(f).get("debuff_dispel") == "basic" and "reduces health restoration" in text,
     "Cuts your healing; a basic dispel removes it", SELF_DISPELS[:2]),
    (lambda f, text: "health regeneration is increased" in text,
     "Regenerates health; Spirit Vessel or Skadi cuts it", ["spirit_vessel", "skadi"]),
    (lambda f, text: "return all incoming damage" in text,
     "Returns your damage; Black King Bar stops it", ["black_king_bar"]),
]
MIN_ENEMY_ITEM_COST = 1500   # the picker lists real threats, not components
NOT_HEALERS = {"spirit_vessel", "arcane_blink"}   # one buys it to cut healing, the other heals 250 once per blink
# Item text is stricter than ability text: "+health regen" stats are not healing, and items that
# pierce evasion (Maelstrom, Mjollnir, MKB) mention it without giving it.
ITEM_TEXT_CHECK = {
    "heal": re.compile(r"\bheals?\b|\bhealing\b(?! reduction)|lifesteal|restores? (?:\w+ ){0,2}health"),
    "lifesteal": re.compile(r"lifesteal"),
}   # evasion: Butterfly's comes from its stats, with no text; only text that pierces evasion rules it out
EVASION_PIERCING = re.compile(r"pierce|ignores evasion|cannot miss|true strike|accuracy")


def item_counter_rows(kb, raw_items):
    """enemy_item, item, weight, reason: one row per counter of each threatening enemy item."""
    rows = []
    for key, f in kb["items"].items():
        short = key[5:] if key.startswith("item_") else key
        if (short not in raw_items or not f.get("purchasable")
                or (f.get("cost") or 0) < MIN_ENEMY_ITEM_COST):
            continue
        text = (f.get("description") or "").lower()
        name = raw_items[short].get("dname") or f.get("name") or short
        found = []   # (reason, counter items)
        for effect in f.get("effects") or []:
            if effect not in ITEM_EFFECT_COUNTERS or (effect == "heal" and short in NOT_HEALERS):
                continue
            if effect in ITEM_TEXT_CHECK and not ITEM_TEXT_CHECK[effect].search(text):
                continue
            if effect == "evasion" and EVASION_PIERCING.search(text):
                continue
            found.append(ITEM_EFFECT_COUNTERS[effect])
        found += [(reason, counters_) for test, reason, counters_ in ITEM_TRAIT_COUNTERS if test(f, text)]
        seen = set()
        for reason, counters_ in found:
            for c in counters_:
                if c in raw_items and c != short and c not in seen:
                    seen.add(c)
                    rows.append({"enemy_item": name, "item": raw_items[c].get("dname") or c, "weight": 1.5, "reason": reason})
    return sorted(rows, key=lambda r: (r["enemy_item"], r["item"]))
