"""Game knowledge from Valve's own files: heroes, abilities and items.

Source: SteamDatabase/GameTracking-Dota2, which unpacks Dota's game files
(pak01_dir.vpk) automatically on every Dota update. Files read:
  scripts/npc/npc_heroes.txt              -> list of hero files (#base lines)
  scripts/npc/heroes/npc_dota_hero_*.txt  -> hero stats + that hero's abilities
  scripts/npc/items.txt                   -> items and recipes
  resource/localization/abilities_english.txt -> names and tooltips

The numbers (cooldowns, ranges, BKB piercing, dispel type) come straight
from the game files. What a spell *does* (stun, hex, silence...) is not a
field in those files, so it is read from Valve's own English tooltip with
simple keyword rules (EFFECTS below). Those rules are checked in
tests/test_knowledge.py against abilities whose effect is well known.
"""
import json
import os
import re

BASE = ("https://raw.githubusercontent.com/SteamDatabase/GameTracking-Dota2/master/"
        "game/dota/pak01_dir/")
HEROES_LIST = BASE + "scripts/npc/npc_heroes.txt"
HERO_FILE = BASE + "scripts/npc/{}"
ITEMS = BASE + "scripts/npc/items.txt"
LOCALIZATION = BASE + "resource/localization/abilities_english.txt"
PATCH_NOTES = BASE + "resource/localization/patchnotes/patchnotes_english.txt"


# Mechanics notes read from Liquipedia (CC-BY-SA, credited on the site): Spell Block, Dispel,
# Debuff Immunity, Break, Evasion. Used where Valve's files cannot say it (which spells Linken's
# really blocks). Update by hand when a patch changes these rules.
MECHANICS_FILE = os.path.join(os.path.dirname(__file__), "data", "mechanics_liquipedia.json")


def load_mechanics(path=MECHANICS_FILE):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except OSError:
        return {}


def _key(entry):
    """"lion_voodoo (talent: area hex)" -> "lion_voodoo"."""
    return entry.split(" ")[0]


def linkens_blocks(f, mech):
    """Does Linken's Sphere block this spell when cast on the holder? Rule from Liquipedia:
    offensive unit-targeted spells are blocked; spells that can be cast on a unit OR the ground
    (Earth Spike, Dragon Slave, Breathe Fire) are not; listed exceptions win."""
    sb = (mech or {}).get("spell_block", {})
    key = f["key"]
    if key in {_key(k) for k in sb.get("not_blocked_unit_target", [])}:
        return False
    listed = {_key(k) for g in ("blocked_before_first_bounce", "blocked_per_target", "blocked_on_cast_projectiles")
              for k in sb.get(g, [])}
    if key in listed:
        return True
    if not f.get("targets_enemy_unit"):
        return False
    return "POINT" not in f.get("behavior", [])


# ---------------------------------------------------------------- KeyValues

_TOKEN = re.compile(r'"((?:[^"\\]|\\.)*)"|([{}])|([^\s{}"]+)')


def kv_parse(text):
    """Valve KeyValues text -> nested dicts. Comments (//) and #base lines are
    skipped. A repeated key keeps its first value (Valve files rarely repeat;
    the first is the live one). Conditionals like [$WIN32] are dropped."""
    lines = []
    for line in (text or "").lstrip("\ufeff").splitlines():
        s = line.lstrip()
        if s.startswith("#"):
            continue
        lines.append(_strip_comment(line))
    tokens = []
    for m in _TOKEN.finditer("\n".join(lines)):
        q, brace, bare = m.groups()
        if brace:
            tokens.append(brace)
        elif q is not None:
            tokens.append(("s", q))
        elif bare and not (bare.startswith("[") and bare.endswith("]")):
            tokens.append(("s", bare))
    root, stack, key = {}, [], None
    cur = root
    for t in tokens:
        if t == "{":
            new = {}
            if key is not None and key not in cur:
                cur[key] = new
            stack.append(cur)
            cur, key = new, None
        elif t == "}":
            cur = stack.pop() if stack else root
            key = None
        elif key is None:
            key = t[1]
        else:
            cur.setdefault(key, t[1])
            key = None
    return root


def _strip_comment(line):
    """Drop // comments that are outside quotes."""
    out, inq, i = [], False, 0
    while i < len(line):
        c = line[i]
        if c == '"':
            inq = not inq
        if not inq and line.startswith("//", i):
            break
        out.append(c)
        i += 1
    return "".join(out)


def hero_files(npc_heroes_text):
    """#base lines of npc_heroes.txt, minus the shared base file."""
    files = re.findall(r'#base\s+"([^"]+)"', npc_heroes_text or "")
    return [f for f in files if not f.endswith("npc_dota_hero_base.txt")]


def tokens(loc_text):
    """abilities_english.txt -> {token: text}, keys lower-cased."""
    lang = kv_parse(loc_text).get("lang", {})
    return {k.lower(): v for k, v in (lang.get("Tokens") or {}).items() if isinstance(v, str)}


# ---------------------------------------------------------------- values

def numbers(v):
    """"24 20 16 12" -> [24.0, 20.0, 16.0, 12.0]; dict {"value": ...} works too."""
    if isinstance(v, dict):
        v = v.get("value", "")
    out = []
    for p in str(v or "").replace(",", " ").split():
        try:
            out.append(round(float(p.rstrip("%")), 3))
        except ValueError:
            pass
    return out


def flags(v):
    """"DOTA_ABILITY_BEHAVIOR_UNIT_TARGET | DOTA_ABILITY_BEHAVIOR_AOE" -> ["UNIT_TARGET", "AOE"]."""
    out = []
    for p in str(v or "").split("|"):
        p = p.strip()
        for pre in ("DOTA_ABILITY_BEHAVIOR_", "DOTA_UNIT_TARGET_TEAM_", "DOTA_UNIT_TARGET_", "DAMAGE_TYPE_"):
            if p.startswith(pre):
                p = p[len(pre):]
                break
        if p:
            out.append(p)
    return out


def special(ability, name):
    """A value that may sit at the top level or inside AbilityValues."""
    if name in ability:
        return numbers(ability[name])
    vals = ability.get("AbilityValues") or {}
    return numbers(vals[name]) if name in vals else []


# What a spell does, read from Valve's English tooltip. Each rule is a regex on
# the lower-cased description. Order does not matter; an ability can have many.
EFFECTS = {
    "stun": r"\bstun",
    "hex": r"\bhex|transforms? (?:an |the )?(?:enemy|target|unit)[^.]*into|into a (?:harmless|critter)",
    "silence": r"\bsilenc|prevents? (?:them |it )?from casting spells|cannot (?:\w+ ){0,3}cast spells|or use abilities",
    "root": r"\broot|\bensnar|\bentangl|\bimmobiliz|prohibiting movement|prevents? (?:them |it )?from moving|cannot move|anchoring (?:them|it) in place|freezes? (?:\w+ ){0,3}in place",
    "disarm": r"\bdisarm",
    # disables that stop everything, worded without "stun" (Black Hole, Chronosphere, Fiend's Grip, Lasso...)
    "hard_disable": r"disabling (?:it|them)|cannot (?:move, )?attack,? or (?:cast|use)|cannot move or attack|cannot act|magical stasis|trapping all units|picks up enemy units|suspending them|drags? them|cannot move, attack",
    "sleep": r"\bsleep|\bnightmare",
    "taunt": r"\btaunt|forc\w* (?:\w+ ){0,3}to attack",
    "fear": r"\bfear|\bterrif|run away|\bflee",
    "cyclone": r"\bcyclone|swept up",
    "slow": r"\bslow",
    "mute": r"\bmute",
    "break": r"\bbreak\b|disables? (?:\w+ ){0,3}passive",
    "dispel": r"\bdispel|\bpurg",
    "spell_immunity": r"spell immun|debuff immun|magic immun|negative effects? from enemy spells has no effect|immune to (?:magic|spells|enemy spells)",
    "physical_immunity": r"immune to physical|\bethereal",
    "invisibility": r"\binvisib",
    "heal": r"(?<!or )(?<!from )\bheal(?:s|ed|ing)?\b(?! reduction| the spire)|restores? (?:\w+ ){0,2}(?:health|life)|health regen(?:eration)?\b",   # "\bheal" alone matched "health"
    "lifesteal": r"lifesteal|life steal",
    "evasion": r"(?<!through )\bevasion|\bevade",
    "true_strike": r"true strike|cannot miss|can't miss|never miss|pierce through evasion",
    "magic_resistance": r"magic resist",
    "armor": r"\barmor",
    "teleport": r"\bteleport|\bblink",
    "summon": r"\bsummon",
    "illusions": r"creates? (?:\w+ ){0,4}(?:illusions?|images?)|images? of (?:your|the) hero|conjures? (?:\w+ ){0,3}illusion",
    "damage_over_time": r"per second|over time|each second",
    "damage_return": r"\breturn (?:\w+ ){0,3}(?:incoming )?damage",
    "spell_reflect": r"re-?casts? (?:\w+ ){0,3}back|reflects? (?:\w+ ){0,3}spells?",
    "block_spell": r"blocks? (?:most )?targeted|spell block",
    "damage": r"\bdamage",
}
DISABLES = ("stun", "hard_disable", "hex", "silence", "root", "disarm", "sleep", "taunt", "fear", "cyclone", "mute")
_EFFECT_RE = {k: re.compile(v) for k, v in EFFECTS.items()}
_TAGS = re.compile(r"<[^>]+>|%[a-z_]+%%?%?")
_DISPEL_TYPE = re.compile(r"dispel type:.*?(?:dispel|$)", re.S)


def clean(description, lower=True):
    """Tooltip text without HTML tags, %value% placeholders and the "Dispel Type:" footnote
    (that line says whether *this* effect can be dispelled, not that it dispels)."""
    d = _TAGS.sub(" ", (description or "").replace("\\n", " ").replace('\\"', '"'))
    d = d.lower() if lower else d
    return re.sub(r"\s+", " ", _DISPEL_TYPE.sub(" ", d) if lower else d).strip()


def effects(description, values=None, dispellable_field=True):
    """Effect tags from the tooltip, plus stat keys (bonus_evasion -> evasion). The
    "Dispel Type:" footnote means "applies a dispel" only when the ability has no
    SpellDispellableType of its own (Manta, Lotus); otherwise it describes its debuff."""
    d = clean(description)
    out = {k for k, rx in _EFFECT_RE.items() if rx.search(d)}
    if not dispellable_field and "dispel type:" in (description or "").lower():
        out.add("dispel")
    for k in values or {}:
        kl = k.lower()
        for word, tag in (("evasion", "evasion"), ("magic_resist", "magic_resistance"), ("lifesteal", "lifesteal"),
                          ("armor", "armor"), ("status_resist", "status_resistance"), ("spell_amp", "spell_amp")):
            if kl.startswith("bonus") and word in kl:
                out.add(tag)
    return sorted(out)


def ability_facts(key, a, loc, hero=None):
    """One ability's facts from its KeyValues block and tooltip."""
    behavior = flags(a.get("AbilityBehavior"))
    team = flags(a.get("AbilityUnitTargetTeam"))
    desc = loc.get(f"dota_tooltip_ability_{key}_description", "")
    imm = a.get("SpellImmunityType", "")
    disp = a.get("SpellDispellableType", "")
    eff = effects(desc, a.get("AbilityValues"), bool(disp))
    cooldown = special(a, "AbilityCooldown")
    unit_target = "UNIT_TARGET" in behavior
    enemy = any(t in team for t in ("ENEMY", "BOTH", "CUSTOM"))
    return {
        "key": key,
        "name": loc.get(f"dota_tooltip_ability_{key}", key),
        "hero": hero,
        "ultimate": a.get("AbilityType") == "ABILITY_TYPE_ULTIMATE",
        "behavior": behavior,
        "target_team": team,
        "damage_type": (flags(a.get("AbilityUnitDamageType")) or [None])[0],
        # Valve: SPELL_IMMUNITY_ENEMIES_YES = goes through spell immunity (BKB), _NO = blocked
        "pierces_bkb": True if imm == "SPELL_IMMUNITY_ENEMIES_YES" else False if imm == "SPELL_IMMUNITY_ENEMIES_NO" else None,
        # YES = basic dispel removes it (Eul's, Manta...), YES_STRONG = only strong dispel (BKB, Abaddon ult...)
        "dispel": {"SPELL_DISPELLABLE_YES": "basic", "SPELL_DISPELLABLE_YES_STRONG": "strong",
                   "SPELL_DISPELLABLE_NO": "none"}.get(disp),
        "effects": eff,
        "disables": [e for e in eff if e in DISABLES],
        # can be cast on an enemy unit (what Linken's Sphere and Lotus Orb react to)
        "targets_enemy_unit": unit_target and enemy,
        "channelled": "CHANNELLED" in behavior,
        "passive": "PASSIVE" in behavior,
        "cooldown": cooldown,
        "mana": special(a, "AbilityManaCost"),
        "cast_range": special(a, "AbilityCastRange"),
        "cast_point": special(a, "AbilityCastPoint"),
        "duration": _disable_duration(a, eff),
        "scepter": a.get("HasScepterUpgrade") == "1",
        "shard": a.get("HasShardUpgrade") == "1",
        "description": clean(desc),
    }


def _disable_duration(a, eff):
    vals = a.get("AbilityValues") or {}
    keys = list(vals) + [k for k in a if isinstance(a[k], str)]
    for want in [e for e in eff if e in DISABLES] + [""]:
        for k in keys:
            kl = k.lower()
            if kl.endswith("duration") and (not want or want in kl):
                n = special(a, k)
                if n:
                    return n
    return []


def hero_facts(npc, h, loc):
    """Hero stats and the keys of its abilities (Ability1..AbilityN, talents aside)."""
    abilities = [v for k, v in sorted(h.items()) if re.fullmatch(r"Ability\d+", k) and v
                 and v != "generic_hidden" and not v.startswith("special_bonus")]
    return {
        "npc": npc,
        "id": int(h.get("HeroID", 0) or 0),
        "attack": "melee" if "MELEE" in h.get("AttackCapabilities", "") else "ranged",
        "attack_range": numbers(h.get("AttackRange"))[:1],
        "attack_rate": numbers(h.get("AttackRate"))[:1],
        "move_speed": numbers(h.get("MovementSpeed"))[:1],
        "armor": numbers(h.get("ArmorPhysical"))[:1],
        "primary": h.get("AttributePrimary", "").replace("DOTA_ATTRIBUTE_", "").lower(),
        "roles": dict(zip(h.get("Role", "").split(","), h.get("Rolelevels", "").split(","))),
        "abilities": abilities,
    }


def parse_hero_file(text, loc):
    """One npc_dota_hero_*.txt -> (hero facts, {ability key: facts}).
    The file has the hero block plus its abilities' blocks, under DOTAHeroes."""
    root = kv_parse(text)
    heroes, abilities = {}, {}

    def walk(node, depth=0):
        for k, v in node.items():
            if not isinstance(v, dict):
                continue
            if k.startswith("npc_dota_hero_") and "AttackCapabilities" in v:
                heroes[k] = v
            elif "AbilityBehavior" in v or "AbilityValues" in v:
                abilities[k] = v
            if depth < 4:
                walk(v, depth + 1)
    walk(root)
    out_h = {npc: hero_facts(npc, h, loc) for npc, h in heroes.items()}
    owner = next(iter(out_h), None)
    out_a = {k: ability_facts(k, a, loc, owner) for k, a in abilities.items()}
    return out_h, out_a


def item_facts(items_text, loc):
    """items.txt -> {item key: facts}. Recipes become the components of their result."""
    raw = kv_parse(items_text).get("DOTAAbilities", {})
    recipes = {}
    for k, v in raw.items():
        if isinstance(v, dict) and v.get("ItemRecipe") == "1" and v.get("ItemResult"):
            reqs = v.get("ItemRequirements") or {}
            first = next(iter(reqs.values()), "") if isinstance(reqs, dict) else ""
            parts = [p.strip().rstrip("*") for p in str(first).split(";") if p.strip()]
            if int(v.get("ItemCost", 0) or 0) > 0:
                parts.append(k)
            recipes[v["ItemResult"]] = parts
    out = {}
    for k, v in raw.items():
        if not (isinstance(v, dict) and k.startswith("item_")) or v.get("ItemRecipe") == "1":
            continue
        if v.get("ItemPurchasable") == "0" and k not in recipes:
            purchasable = False
        else:
            purchasable = True
        f = ability_facts(k, v, loc)
        f.pop("hero")
        bonuses = {kk: n[0] for kk, vv in (v.get("AbilityValues") or {}).items()
                   if kk.startswith("bonus_") and (n := numbers(vv))}
        f.update({"cost": int(float(v.get("ItemCost", 0) or 0)), "purchasable": purchasable, "bonuses": bonuses,
                  "components": recipes.get(k, []), "neutral": v.get("ItemIsNeutralActiveDrop") == "1"
                  or v.get("ItemIsNeutralPassiveDrop") == "1" or "neutral" in v.get("ItemShopTags", "")})
        out[k] = f
    return out


# ---------------------------------------------------------------- patch notes

def patch_notes(text, version, hero_npcs, item_keys):
    """Valve's patch notes for one patch and its letter updates (7.42, 7.42a, 7.42b...).

    Keys look like DOTA_Patch_7_42_lion_lion_finger_of_death_2 -> version 7.42, hero
    npc_dota_hero_lion, ability lion_finger_of_death. "_info" lines are notes on the line
    before. Returns {"versions", "general", "heroes": {npc: {"hero", "talents", "abilities"}},
    "items": {key: [...]}, "other": [...]} with each change as {"v", "text", "note"}."""
    base = version.replace(".", "_")
    tokens_ = kv_parse(text).get("patch", {})
    short = sorted(((n[len("npc_dota_hero_"):], n) for n in hero_npcs), key=lambda x: -len(x[0]))
    items = sorted(item_keys, key=len, reverse=True)
    out = {"versions": [], "general": [], "heroes": {}, "items": {}, "other": []}
    last = None
    for key, raw in tokens_.items():
        m = re.match(r"DOTA_Patch_(%s[a-z]?)_(.+)$" % re.escape(base), key, re.I)
        if not m or not isinstance(raw, str):
            continue
        v, rest = m.group(1).replace("_", "."), m.group(2)
        if v not in out["versions"]:
            out["versions"].append(v)
        txt = clean(raw, lower=False)
        if rest.endswith("_info"):
            if last is not None and txt:
                last["note"] = txt
            continue
        if rest.endswith("_Title") or not txt or txt == "<br>":
            continue
        subject = re.sub(r"_\d+$", "", rest)
        entry = {"v": v, "text": txt}
        if subject.lower().startswith("general"):
            out["general"].append(entry)
        elif subject.startswith("item_"):
            k = next((i for i in items if subject == i or subject.startswith(i + "_")), subject)
            out["items"].setdefault(k, []).append(entry)
        else:
            hit = next(((s_, n) for s_, n in short if subject == s_ or subject.startswith(s_ + "_")), None)
            if not hit:
                out["other"].append(entry)
            else:
                s_, npc = hit
                h = out["heroes"].setdefault(npc, {"hero": [], "talents": [], "abilities": {}})
                tail = subject[len(s_) + 1:]
                if not tail:
                    h["hero"].append(entry)
                elif tail.startswith("talent"):
                    h["talents"].append(entry)
                else:
                    h["abilities"].setdefault(tail, []).append(entry)
        last = entry
    return out


# Well-known interactions the parsed facts must agree with. If a patch changes one of
# these for real, update it here; otherwise a failure means a parsing rule broke.
# (ability or item key, effect that must be present or None, pierces BKB or None)
KNOWN = [
    ("lion_voodoo", "hex", False), ("lion_impale", "stun", False),   # (Liquipedia: Earth Spike is not Linken-blocked since 7.37; see LINKENS_KNOWN) ("sven_storm_bolt", "stun", False),
    ("bane_fiends_grip", "hard_disable", True), ("faceless_void_chronosphere", "hard_disable", True),
    ("enigma_black_hole", "hard_disable", True), ("magnataur_reverse_polarity", "stun", True),
    ("axe_berserkers_call", "taunt", True), ("legion_commander_duel", "taunt", True),
    ("shadow_shaman_voodoo", "hex", None), ("crystal_maiden_frostbite", "root", None),
    ("treant_overgrowth", "root", None), ("bane_nightmare", "sleep", None), ("puck_dream_coil", "stun", None),
    ("skywrath_mage_ancient_seal", "silence", None), ("doom_bringer_doom", "silence", None),
    ("item_black_king_bar", "spell_immunity", None), ("item_sphere", "block_spell", None),
    ("item_monkey_king_bar", "true_strike", None), ("item_butterfly", "evasion", None),
    ("item_silver_edge", "break", None), ("item_sheepstick", "hex", None), ("item_orchid", "silence", None),
    ("item_lotus_orb", "spell_reflect", None), ("item_ghost", "physical_immunity", None),
    ("item_blade_mail", "damage_return", None), ("item_manta", "illusions", None), ("item_cyclone", "cyclone", None),
]


# (ability key, blocked by Linken's Sphere) from Liquipedia's Spell Block page
LINKENS_KNOWN = [("lion_voodoo", True), ("lion_impale", False), ("lina_dragon_slave", False),
                 ("lion_finger_of_death", True), ("doom_bringer_doom", True), ("sven_storm_bolt", True),
                 ("faceless_void_chronosphere", False), ("axe_berserkers_call", False)]


def check(kb):
    """Failures of KNOWN against a built knowledge base: list of plain-language strings."""
    fails = []
    for key, blocked in LINKENS_KNOWN:
        f = kb["abilities"].get(key)
        if f and f.get("linkens") is not blocked:
            fails.append(f"{f['name']}: expected Linken's blocks={blocked}, got {f.get('linkens')}")
    for key, eff, bkb in KNOWN:
        f = kb["abilities"].get(key) or kb["items"].get(key)
        if not f:
            fails.append(f"{key}: missing")
            continue
        if eff and eff not in f["effects"]:
            fails.append(f"{f['name']}: expected {eff}, got {', '.join(f['effects']) or 'nothing'}")
        if bkb is not None and f["pierces_bkb"] is not bkb:
            fails.append(f"{f['name']}: expected pierces_bkb={bkb}, got {f['pierces_bkb']}")
    return fails


def compact(kb):
    """What the site needs: heroes, their own abilities (talents and hidden helpers
    left out) and items that can be bought or found as neutrals."""
    keep = {a for h in kb["heroes"].values() for a in h["abilities"]}
    out = {
        "heroes": kb["heroes"],
        "abilities": {k: v for k, v in kb["abilities"].items() if k in keep},
        "items": {k: v for k, v in kb["items"].items() if v["purchasable"] or v["neutral"]},
    }
    for k in ("patch", "mechanics"):
        if k in kb:
            out[k] = kb[k]
    return out


def build(get_text, patch=None):
    """Download and parse everything. get_text(url) -> str (sources.get_text).
    patch: the current patch ("7.42") to read patch notes for; None skips them."""
    loc = tokens(get_text(LOCALIZATION))
    heroes, abilities = {}, {}
    for f in hero_files(get_text(HEROES_LIST)):
        h, a = parse_hero_file(get_text(HERO_FILE.format(f)), loc)
        heroes.update(h)
        abilities.update(a)
    items = item_facts(get_text(ITEMS), loc)
    mech = load_mechanics()
    for f in abilities.values():
        f["linkens"] = linkens_blocks(f, mech)
    kb = {"heroes": heroes, "abilities": abilities, "items": items, "mechanics": mech}
    if patch:
        kb["patch"] = {"version": patch, **patch_notes(get_text(PATCH_NOTES), patch, heroes, items)}
    return kb
