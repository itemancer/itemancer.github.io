"""What each hero gives, applies and takes away, and which items answer or suffer from it.

Two parts, joined per hero in the hero files under "fit" (docs/matchups.js reads it):
  facts    from Liquipedia's ability cards (CC-BY-SA 3.0) and Valve's files: Windrun gives evasion, so Monkey King
           Bar hits through it; Doom removes buffs, so it ends Ghost Scepter. Kept in state/matchups.json, because
           only the main run has the pages (build_facts).
  numbers  from winners in the stored matches: how often a hero at a position ends with each of these items
           (usual), and how much an enemy hero raises or lowers that (lift, log-odds) (numbers).
The facts give the reason, the numbers give the order: a true fact alone does not say that an item is worth its gold.

Test on 164,730 winners (Dec 25, 2026): 62 of 109 kinds of match showed in what winners buy, 7 showed the
opposite. It did not show more wins at equal wealth, so the page calls these counters, not a better chance to win.
"""
import json
import math
import os
import re
from collections import Counter, defaultdict

import liquipedia_kb

STORE = "matchups.json"
# Items the Counters list can name: key -> [(what the enemy hero does, 1 answers it / -1 it spoils the item)]
ITEMS = {
    "sphere": [("targeted", 1)],
    "lotus_orb": [("targeted", 1), ("silence", 1), ("mute", -1)],
    "black_king_bar": [("disable", 1), ("magic", 1), ("silence", 1), ("pierce", -1)],
    "manta": [("silence", 1), ("mute", -1)],
    "guardian_greaves": [("silence", 1), ("mute", -1)],
    "cyclone": [("silence", 1), ("mute", -1)],
    "disperser": [("silence", 1), ("mute", -1)],
    "nullifier": [("buff", 1), ("heal", 1)],
    "glimmer_cape": [("magic", 1), ("purge", -1), ("reveal", -1)],
    "pipe": [("magic", 1), ("purge", -1)],
    "mage_slayer": [("magic", 1)],
    "consecrated_wraps": [("magic", 1), ("purge", -1)],
    "spirit_vessel": [("heal", 1)],
    "skadi": [("heal", 1)],
    "monkey_king_bar": [("evasion", 1), ("blind", 1)],
    "bloodthorn": [("evasion", 1)],
    "silver_edge": [("passive", 1), ("reveal", -1)],
    "invis_sword": [("reveal", -1)],
    "ghost": [("attacks", 1), ("purge", -1)],
    "butterfly": [("attacks", 1)],
    "heavens_halberd": [("attacks", 1)],
    "skypiercer": [("attacks", 1)],
    "shivas_guard": [("attacks", 1)],
    "assault": [("attacks", 1)],
    "crimson_guard": [("attacks", 1)],
    "blade_mail": [("attacks", 1)],
    "solar_crest": [("attacks", 1), ("purge", -1)],
    "sange_and_yasha": [("disable", 1), ("pierce", 1)],
    "aeon_disk": [("disable", 1), ("pierce", 1)],
    "gungir": [("escape", 1), ("illusions", 1)],
    "rod_of_atos": [("escape", 1)],
    "abyssal_blade": [("immune", 1)],
    "mjollnir": [("illusions", 1)],
    "dust": [("invisible", 1)],
    "gem": [("invisible", 1)],
    "ward_sentry": [("invisible", 1)],
}
# Heroes whose attacks are the threat on position 1 to 3 (Valve's role list calls many supports carries too)
CARRY = 2

SPILL = re.compile(r"^MODIFIER_(PROPERTY_|STATE_|EVENT_)?")
LEVEL = {"1": 10, "2": 15, "3": 20, "4": 25}
UPGRADE = {"agh": "Scepter", "shd": "Shard"}
WORDS = {"silence": r"silenc|casting (abilities|spells)", "mute": r"\bmut(?:e|es|ed|ing)\b", "break": r"\bbreak\b|passive", "evasion": r"evasion|evad|dodge",
         "blind": r"miss|blind", "invisible": r"invisib", "purge": r"dispel", "reveal": r"true sight|reveal|invisib|vision"}
GOOD_BUFF = re.compile(r"MOVESPEED|ATTACKSPEED|PREATTACK_BONUS|BASEATTACK_BONUS|PHYSICAL_ARMOR|MAGICAL_RESIST|EVASION|HEALTH_REGEN"
                       r"|LIFESTEAL|INCOMING_(PHYSICAL_|SPELL_)?DAMAGE|SPELL_AMPLIFY|ATTACK_IMMUNE|(MAGIC|DEBUFF)_IMMUNE|CONSTANT_BLOCK")
HARD = {"stun", "hex", "fear", "taunt", "sleep"}


def _plain(text):
    """Wiki text -> words: templates keep their last part, links their label."""
    text = re.sub(r"<!--.*?-->", "", text or "", flags=re.S)
    text = re.sub(r"\{\{[^{}|]*\|([^{}|]*)[^{}]*\}\}|\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", lambda m: m.group(1) or m.group(2) or "", text)
    return re.sub(r"<[^>]+>", " ", text)


def _yes(card, field):
    return re.split(r"[\s<]", (card.get(field) or "").strip() + " ")[0] in ("yes", "yesno", "partial")


def condition(card, word):
    """What the hero needs before this ability does `word`: None (nothing), "Scepter", "Shard" or "level 25".
    False when no description mentions it. Liquipedia lists upgrades as extra descriptions, typeN = agh / shd / tal."""
    whole = UPGRADE.get((card.get("type0") or "").strip())
    if whole:
        return whole
    first = False
    for n in range(12):
        text = _plain(card.get(f"desc{n}"))
        if not text or not re.search(WORDS.get(word, word), text, re.I):
            continue
        kind = (card.get(f"type{n}") or "").strip()
        talent = re.search(r"\bt(\d)[lr]", (card.get(f"icon{n}") or "") + " " + (card.get(f"desc{n}") or ""))
        need = UPGRADE.get(kind) or (f"level {LEVEL.get(talent.group(1), 25)}" if kind == "tal" and talent else "talent" if kind == "tal" else None)
        if need is None:
            return None
        first = first or need
    return first


def hero_facts(cards, abilities):
    """cards: [(ability key, Liquipedia card)] of one hero -> [[what, ability name, condition or None]]."""
    out, seen = [], set()

    def add(what, name, need=None):
        if need is not False and (what, name) not in seen:
            seen.add((what, name))
            out.append([what, name, need])

    for key, card in cards:
        fact, name = abilities.get(key) or {}, (card.get("name") or "").strip()
        upgrade = UPGRADE.get((card.get("type0") or "").strip())
        disables, effects = set(fact.get("disables") or []), set(fact.get("effects") or [])
        through = re.split(r"[\s<]", (card.get("is_piercesdbfim") or "").strip() + " ")[0]   # debuff immunity: yes / no / yesno = partly
        states = defaultdict(set)      # debuff -> what it does; buff -> what it gives
        dispel, hidden = {}, set()
        for field, value in card.items():
            m = re.match(r"(debuff|buff)(\d*)(mp\d+|dispel|text)?$", field)
            if not m:
                continue
            mod, value = m.group(1) + m.group(2), (value or "").strip()
            if m.group(3) == "dispel":
                dispel[mod] = re.split(r"[\s<]", value + " ")[0].lower()
            elif m.group(3) == "text":
                if re.search(r"hidden (entity|unit|dummy|modifier)", value, re.I):
                    hidden.add(mod)
            elif m.group(3):
                states[mod].add(SPILL.sub("", re.split(r"[\s<]", value + " ")[0]))
        debuffs = [(mod, s) for mod, s in states.items() if mod.startswith("debuff")]
        stuck = lambda s: bool(s & {"STUNNED", "FROZEN", "HEXED", "FEARED", "TAUNTED"})
        # Applies
        for mod, s in debuffs:
            silent, mute = bool(s & {"SILENCED", "SILENCE"}), "MUTED" in s
            if silent and not mute and not stuck(s) and dispel.get(mod) == "any":
                add("silence", name, condition(card, "silence"))       # you can still use items to remove it
            if mute and not stuck(s) and dispel.get(mod) in ("death", "none") and mod not in hidden:
                add("mute", name, condition(card, "mute"))              # items do not work while it lasts
            if "PASSIVES_DISABLED" in s or "MODIFIER_PASSIVES_DISABLED" in s:
                add("break", name, condition(card, "break"))
        hard = disables & HARD or any(stuck(s) for _, s in debuffs)
        hard = hard and key not in OWN_STUNS
        if hard and through in ("yes", "no", ""):
            add("pierce" if through == "yes" else "disable", name, upgrade)
        aims = "enem" in (card.get("affect0") or "").lower()
        if _yes(card, "is_spellblocked") and aims and (hard or disables & {"silence", "root", "mute", "disarm"} or
                                                     "ultimate" in (card.get("slot") or "") or (card.get("slot") or "").startswith("ult") or
                                                     fact.get("damage_type") in ("MAGICAL", "PURE")):
            add("targeted", name, upgrade)
        if fact.get("damage_type") == "MAGICAL" and "damage" in effects and not upgrade:
            add("magic", name)
        # Gives
        for mod, s in states.items():
            if not mod.startswith("buff") or mod in hidden:
                continue
            if dispel.get(mod) == "any" and any(GOOD_BUFF.search(x) for x in s) and not upgrade and not aims:
                add("buff", name)
            if s & {"MAGIC_IMMUNE", "DEBUFF_IMMUNE"} and "Self" in (card.get("affect0") or ""):
                add("immune", name, upgrade)
        for what, tag in SOURCES.items():      # Liquipedia's lists of every source of a mechanic
            if tag in (fact.get("mechanics") or []) and key != "antimage_counterspell":   # its illusion is a small extra
                add(what, name, condition(card, what) or upgrade)
        if ("heal" in effects or "lifesteal" in effects) and key not in MINOR_HEALS:
            add("heal", name, upgrade)
        if key in SUMMONS:
            add("illusions", name, upgrade)
        if _yes(card, "is_passivebreak"):
            add("passive", name, upgrade)
        if _yes(card, "is_rootdisables") and re.search(MOVES, _plain(card.get("desc0")), re.I):
            add("escape", name, upgrade)
        if key in INVISIBLE:
            add("invisible", name)
        # Takes away
        if key in PURGES:
            add("purge", name, PURGES[key])
        if key in REVEALS:
            add("reveal", name, REVEALS[key])
    return out


SOURCES = {"evasion": "Evasion: Sources", "blind": "Evasion: Blind",
           "illusions": "Illusions: Sources"}
# Units that area damage clears; "summon" in Valve's text also means wards and single pets
SUMMONS = {"broodmother_spawn_spiderlings", "furion_force_of_nature", "lycan_summon_wolves", "enigma_demonic_conversion",
           "enigma_demonic_summoning", "visage_summon_familiars", "undying_tombstone", "skeleton_king_bone_guard", "chaos_knight_phantasm"}
# Invisible without an upgrade, and true sight finds them (it does not find Slark in Shadow Dance)
INVISIBLE = {"bounty_hunter_wind_walk", "clinkz_wind_walk", "invoker_ghost_walk", "kez_ravens_veil", "mirana_invis",
             "nyx_assassin_vendetta", "riki_permanent_invisibility", "riki_backstab", "sandking_sand_storm", "templar_assassin_meld",
             "treant_natures_guise", "weaver_shukuchi"}
# Valve's text says heal, but healing cuts do little against these
MINOR_HEALS = {"gyrocopter_flak_cannon", "pugna_decrepify", "ringmaster_summon_unicycle"}
# These stun or hex their own hero or an ally, not you
OWN_STUNS = {"rattletrap_overclocking", "dazzle_nothl_projection", "monkey_king_tree_dance", "nyx_assassin_burrow",
             "pangolier_rollup", "shadow_shaman_fowl_play", "winter_wyvern_cold_embrace", "tusk_launch_snowball"}
MOVES = r"teleport|leap|dash|blink|rush|roll|jump|dive|transport|warp|haul|swing|travel|charg|relocat|lunge|step"
# Abilities that dispel enemy heroes (their buffs end), read from the cards one by one: the text says "dispel" for
# cleaning yourself, for being dispelled and for this alike. Value = what it needs.
PURGES = {"doom_bringer_doom": None, "oracle_fortunes_end": None, "shadow_demon_demonic_purge": None, "invoker_tornado": None,
          "enchantress_enchant": None, "winter_wyvern_winters_curse": None, "largo_catchy_lick": None,
          "sven_storm_bolt": "Scepter", "leshrac_greater_lightning_storm": "Scepter", "leshrac_nihilism": "Scepter",
          "troll_warlord_whirling_axes_ranged": "Scepter"}
# Abilities that keep an invisible hero in sight
REVEALS = {"bounty_hunter_track": None, "slardar_amplify_damage": None, "bloodseeker_thirst": None, "zuus_lightning_bolt": None}


def build_facts(pages, kb, heroes):
    """{hero name: [[what, ability, condition]]}. pages: liquipedia_kb.load_pages; heroes: {npc name: hero name}."""
    abilities, cards = kb["abilities"], defaultdict(list)
    seen = set()
    for page in pages.values():
        for card in liquipedia_kb.templates(page.get("text"), "Spellcard"):
            key = (card.get("intern") or "").strip()
            hero = heroes.get((abilities.get(key) or {}).get("hero"))
            if hero and key not in seen and (card.get("name") or "").strip():
                seen.add(key)
                cards[hero].append((key, card))
    for key in (INVISIBLE | set(SUMMONS)) - seen:        # a few abilities have no card under Valve's name (Riki)
        fact = abilities.get(key) or {}
        if heroes.get(fact.get("hero")):
            cards[heroes[fact["hero"]]].append((key, {"name": fact.get("name")}))
    out = {}
    roles = {heroes.get(npc): float((h.get("roles") or {}).get("Carry") or 0) for npc, h in kb["heroes"].items()}
    for hero, own in cards.items():
        # Ultimates and basic abilities before innates, so the best known name comes first in a reason
        rank = {"ult": 0, "bsc": 1, "shd": 2, "agh": 2, "inn": 3}
        facts = hero_facts(sorted(own, key=lambda c: rank.get((c[1].get("slot") or "").split(";")[0].strip(), 2)), abilities)
        if roles.get(hero, 0) >= CARRY:
            facts.append(["attacks", None, None])
        out[hero] = facts
    return out


def save_facts(facts, state_dir):
    os.makedirs(state_dir, exist_ok=True)
    with open(os.path.join(state_dir, STORE), "w", encoding="utf-8") as f:
        json.dump(facts, f, separators=(",", ":"), sort_keys=True, ensure_ascii=False)


def load_facts(state_dir):
    path = os.path.join(state_dir, STORE)
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as f:
        return json.load(f)


# ---------------------------------------------------------------- numbers
USUAL_K = 40          # winners a hero needs at a position before its own share counts half (else the position's)
LIFT_K = 60           # shrinks what few games say about an enemy
ROLE_K = 150          # a core or support enemy needs this many winners to move away from the hero's own lift
ROLE_SURE = 3         # ... and the two must differ by this many standard errors, else one number for both
MIN_SHOWN = 0.03


def _odds(x):
    x = min(0.999, max(0.0005, x))
    return math.log(x / (1 - x))


def numbers(matches, const):
    """{hero name: {"u": {pos: {item: share of winners}}, "l": {item: lift or [lift as core, lift as support]}}}."""
    ids = {i: k for i, k in const.item_key.items() if k in ITEMS}
    n, has = Counter(), Counter()                       # winners per (hero, pos); with an item
    faced, seen = defaultdict(Counter), defaultdict(Counter)   # (enemy, support?) -> the same, against that enemy
    for m in matches.values():
        for h, p, side, win, final, *_ in m["p"]:
            if not win or not final or not p:
                continue
            got = {ids[i] for i in final if i in ids}
            n[(h, p)] += 1
            for k in got:
                has[(h, p, k)] += 1
            for e in m["p"]:
                if bool(e[2]) != bool(side):
                    who = (e[0], bool(e[1] and e[1] >= 4))
                    faced[who][(h, p)] += 1
                    for k in got:
                        seen[who][(h, p, k)] += 1
    pos_n, pos_has = Counter(), Counter()
    for (h, p), g in n.items():
        pos_n[p] += g
    for (h, p, k), g in has.items():
        pos_has[(p, k)] += g
    share = {(h, p, k): (has[(h, p, k)] + USUAL_K * pos_has[(p, k)] / pos_n[p]) / (g + USUAL_K)
             for (h, p), g in n.items() for k in ITEMS}

    def lift(who, k, start=0.0, weight=LIFT_K):
        """Log-odds change of item k for winners facing `who`, and its standard error."""
        games = sum(sum(faced[w].values()) for w in who)
        if not games:
            return start, 9.0
        want = sum(g * share[(h, p, k)] for w in who for (h, p), g in faced[w].items())
        real = sum(seen[w][(h, p, k)] for w in who for (h, p) in faced[w])
        exp = want / games
        prior = 1 / (1 + math.exp(-(_odds(exp) + start)))
        return _odds((real + weight * prior) / (games + weight)) - _odds(exp), 1 / math.sqrt(max(1.0, want))

    out = {}
    for h, name in const.hero_name.items():
        usual = {str(p): {k: round(share[(h, p, k)], 4) for k in ITEMS if share[(h, p, k)] >= 0.002}
                 for p in range(1, 6) if (h, p) in n}
        lifts = {}
        for k in ITEMS:
            both, _ = lift([(h, False), (h, True)], k)
            (core, a), (supp, b) = lift([(h, False)], k, both, ROLE_K), lift([(h, True)], k, both, ROLE_K)
            raw = lift([(h, False)], k, 0, 1)[0] - lift([(h, True)], k, 0, 1)[0]
            if a < 1 and b < 1 and abs(raw) > ROLE_SURE * math.hypot(a, b):
                lifts[k] = [round(core, 2), round(supp, 2)]
            elif abs(both) >= MIN_SHOWN:
                lifts[k] = round(both, 2)
        if usual or lifts:
            out[name] = {"u": usual, "l": lifts}
    return out


def fits(facts, matches, const):
    """hero name -> {"f": facts, "u": usual shares, "l": lifts} for the hero files; {} without facts."""
    if not facts or not matches:
        return {}
    found = numbers(matches, const)
    return {hero: {"f": facts.get(hero, []), **found.get(hero, {"u": {}, "l": {}})} for hero in set(facts) | set(found)}
