"""Liquipedia pages -> knowledge facts (CC-BY-SA 3.0, liquipedia.net), joined to Valve's data by
Valve's own internal names ("intern = lion_voodoo", "intern = item_black_king_bar").

From the pages liquipedia.py saves (the 4 main categories + one level of links):
  abilities   per ability key: pierces debuff immunity, spell block, spell reflect, broken by Break,
              dodgeable, used by illusions (yes / no / partial), the dispel type of its debuffs, and
              the game states its debuffs and buffs apply (stunned, hexed, silenced, magic immune...)
  items       per item key: cost, tier, neutral, active and passive names, bonuses
  mechanics   per ability or item key: "Bash: Sources of Bash", "Evasion: Sources" ... from the 67
              mechanics pages' source lists (SkillListLite)
  patch       per hero: buffed / nerfed / rebalanced / reworked in this major patch (Version pages)
              and the items the Item Changes sections name
For interactions Liquipedia wins (Valve's files don't say what Linken's blocks); for numbers Valve
wins, and disagreements are listed in the report (check()).
"""
import gzip
import glob
import json
import os
import re

YESNO = {"yes": "yes", "no": "no", "yesno": "partial", "partial": "partial"}
DISPEL = {"any": "basic", "basic": "basic", "strong": "strong", "death": "none", "none": "none"}
FLAGS = {"is_piercesdbfim": "pierces_bkb", "is_piercesdbi": "pierces_bkb", "is_piercedbfim": "pierces_bkb",
         "is_spellblocked": "spell_block", "is_spellreflect": "spell_reflect", "is_passivebreak": "broken_by_break",
         "is_disjointable": "disjointable", "is_illusionuses": "illusions_use", "is_rootdisables": "root_disables",
         "is_leashdisables": "leash_disables"}
STATE = re.compile(r"MODIFIER_STATE_([A-Z_]+)")
# Debuff game states -> the disable names knowledge.py uses; Liquipedia's mechanic pages add more
STATE_DISABLE = {"stunned": "stun", "frozen": "stun", "hexed": "hex", "silenced": "silence", "rooted": "root",
                 "disarmed": "disarm", "muted": "mute", "feared": "fear", "taunted": "taunt", "nightmared": "sleep"}
TAG_DISABLE = {"Stun": "stun", "Hex": "hex", "Fear (Game Mechanic)": "fear"}


# ---------------------------------------------------------------- wikitext
def templates(text, name):
    """Top-level {{name ...}} blocks in wikitext -> list of {param: value}; nested templates stay text."""
    out, i = [], 0
    pat = re.compile(r"\{\{\s*" + re.escape(name) + r"\s*(\||\n|\}\})", re.I)
    while True:
        m = pat.search(text or "", i)
        if not m:
            return out
        depth, j = 0, m.start()
        while j < len(text):
            if text.startswith("{{", j):
                depth, j = depth + 1, j + 2
            elif text.startswith("}}", j):
                depth, j = depth - 1, j + 2
                if depth == 0:
                    break
            else:
                j += 1
        out.append(params(text[m.start() + 2:j - 2]))
        i = j


def params(body):
    parts, depth, cur, k = [], 0, "", 0
    while k < len(body):
        two = body[k:k + 2]
        if two in ("{{", "[["):
            depth, cur, k = depth + 1, cur + two, k + 2
        elif two in ("}}", "]]"):
            depth, cur, k = depth - 1, cur + two, k + 2
        elif body[k] == "|" and depth == 0:
            parts.append(cur)
            cur, k = "", k + 1
        else:
            cur, k = cur + body[k], k + 1
    parts.append(cur)
    d = {"_name": parts[0].strip()}
    for n, p in enumerate(parts[1:], 1):
        if "=" in p:
            a, b = p.split("=", 1)
            d[a.strip()] = b.strip()
        else:
            d[str(n)] = p.strip()
    return d


def sections(text, levels=False):
    """[(heading, body)] split at == headings == (any level); text before the first is ("", ...).
    levels=True: [(level, heading, body)], level 2 for ==X==, 3 for ===X===."""
    out, last, head, lvl = [], 0, "", 0
    for m in re.finditer(r"^(=+)\s*([^=\n]+?)\s*\1\s*$", text or "", re.M):
        out.append((lvl, head, text[last:m.start()]))
        head, last, lvl = m.group(2).strip(), m.end(), len(m.group(1))
    out.append((lvl, head, (text or "")[last:]))
    return out if levels else [(h, b) for _, h, b in out]


def heading_name(head):
    """'{{I|Black King Bar}}' or '[[Blink Dagger]]' -> the name."""
    m = re.search(r"\{\{\s*[IH]\s*\|\s*([^}|]+)", head) or re.search(r"\[\[([^\]|]+)", head)
    return (m.group(1) if m else re.sub(r"<[^>]+>|\{\{[^}]*\}\}", "", head)).strip()


def plain(value):
    """'2/2.4/2.8/3.2 ' -> [2.0, 2.4, 2.8, 3.2]; None when it isn't plain numbers."""
    v = re.sub(r"<!--.*?-->", "", value or "", flags=re.S).strip()
    if not v or not re.fullmatch(r"-?[\d.]+(\s*/\s*-?[\d.]+)*", v):
        return None
    return [float(x) for x in v.split("/")]


# ---------------------------------------------------------------- facts
def load_pages(path):
    """{title: {"category", "text", "level"}} from a liquipedia branch checkout (pages_NN.json.gz)."""
    pages = {}
    for f in sorted(glob.glob(os.path.join(path or "", "pages_*.json.gz"))):
        with gzip.open(f, "rt", encoding="utf-8") as g:
            pages.update(json.load(g))
    return pages


def item_boxes(pages):
    """{item key: facts} from Item infobox, plus {page title: item key} to join item cards."""
    items, by_title = {}, {}
    for title, p in pages.items():
        for box in templates(p.get("text"), "Item infobox")[:1]:
            key = (box.get("intern") or "").strip()
            if not key.startswith("item_"):
                continue
            cost = plain(box.get("item cost")) or plain(box.get("cost"))
            items[key] = {
                "name": box.get("title") or title, "page": title,
                "cost": int(cost[0]) if cost else None,
                "tier": (plain(box.get("tier")) or [None])[0],
                "neutral": (box.get("neutral") or "").lower() in ("yes", "true", "1"),
                "active": box.get("active") or "", "passive": box.get("passive") or "",
                "bonuses": {k[6:]: v for k, v in box.items() if k.startswith("bonus ") and plain(v)},
            }
            by_title[title] = key
    return items, by_title


def ability_cards(pages, item_by_title):
    """{ability or item key: facts} from every Spellcard. Hero ability cards carry Valve's internal
    name; item cards don't, so they take the item key of the page they are on."""
    out, names = {}, {}
    for title, p in pages.items():
        for c in templates(p.get("text"), "Spellcard"):
            key = (c.get("intern") or "").strip() or item_by_title.get(title)
            if not key:
                continue
            f = out.setdefault(key, {"name": c.get("name") or "", "page": title, "debuff_states": [], "buff_states": []})
            for k, flag in FLAGS.items():
                v = YESNO.get((c.get(k) or "").strip().lower())
                if v and flag not in f:
                    f[flag] = v
            for k, v in c.items():
                if re.fullmatch(r"debuff\d*dispel", k) and "debuff_dispel" not in f:
                    d = DISPEL.get(re.sub(r"<!--.*", "", v, flags=re.S).strip().lower())
                    if d:
                        f["debuff_dispel"] = d
                m = re.fullmatch(r"(de)?buff\d*mp\d*", k)
                s = STATE.search(v or "") if m else None
                if s:
                    lst = f["debuff_states" if m.group(1) else "buff_states"]
                    state = s.group(1).lower()
                    state = "silenced" if state == "silence" else state
                    if state not in lst:
                        lst.append(state)
            for k, our in (("cd", "cooldown"), ("mp", "mana")):
                v = plain(c.get(k))
                if v and our not in f:
                    f[our] = v
            names[(title, (c.get("name") or "").strip())] = key
    return out, names


def mechanic_refs(pages, names, item_by_title):
    """{key: ["Bash: Sources of Bash", ...]} from each Mechanics page's SkillListLite source lists."""
    refs = {}
    for title, p in pages.items():
        if p.get("category") != "Mechanics":
            continue
        for head, body in sections(p.get("text")):
            for s in templates(body, "SkillListLite"):
                src, name = (s.get("source") or "").strip(), (s.get("name") or "").strip()
                key = names.get((src, name)) or (item_by_title.get(src) if not name or name == src else None) \
                    or names.get((src, "")) or item_by_title.get(src)
                if key:
                    tag = f"{title}: {head}" if head else title
                    if tag not in refs.setdefault(key, []):
                        refs[key].append(tag)
    return refs


def patch_changes(pages, major):
    """{"heroes": {hero: [status per version]}, "items": [names], "versions": [...]} for one major patch."""
    heroes, items, versions = {}, [], []
    for title in sorted(t for t in pages if re.fullmatch(r"Version " + re.escape(major) + r"[a-z]?", t)):
        text = pages[title].get("text") or ""
        box = (templates(text, "Version infobox") or [{}])[0]
        v = title.split(" ", 1)[1]
        versions.append(v)
        for status in ("buffed", "nerfed", "rebalanced", "reworked"):
            for h in re.split(r"[,\n]+", box.get(status) or ""):
                h = re.sub(r"<!--.*?-->|\[\[|\]\]", "", h).strip()
                if h:
                    heroes.setdefault(h, []).append(f"{v} {status}")
        inside = False   # under ==Item Changes==: each sub-heading is one changed item
        for lvl, head, body in sections(text, levels=True):
            if lvl == 2:
                inside = head.lower().startswith("item changes")
                found = [m.group(1).strip() for m in re.finditer(r"\{\{\s*I\s*\|\s*([^}|]+)", body)] if inside else []
            elif inside and lvl >= 3:
                found = [heading_name(head)]
            else:
                found = []
            for name in found:
                if name and name not in items:
                    items.append(name)
    return {"versions": versions, "heroes": heroes, "items": items}


def build(pages, major):
    items, item_by_title = item_boxes(pages)
    abilities, names = ability_cards(pages, item_by_title)
    return {"abilities": abilities, "items": items, "mechanics": mechanic_refs(pages, names, item_by_title),
            "patch": patch_changes(pages, major)}


# ---------------------------------------------------------------- joining and checks
def hero_prefixes(kb):
    return {k.split("_")[0] for a in kb["abilities"].values() for k in [a.get("key") or ""] if k}


def same_values(a, b):
    """[1, 1, 1] and [1] are the same; [140, 130, 120] and [140, 130, 120, 120] too (an extra
    Aghanim's level); otherwise every level must match."""
    a, b = [round(x, 2) for x in a], [round(x, 2) for x in b]
    if len(set(a)) == 1 and len(set(b)) == 1:
        return a[0] == b[0]
    n = min(len(a), len(b))
    return a[:n] == b[:n]


def merge_into(kb, lp, hero_npc=None):
    """Add Liquipedia facts to a knowledge base (knowledge.build). Interactions: Liquipedia wins.
    hero_npc: {hero name: npc name} (dotaconstants), to join the patch's hero lists.
    Returns {"matched": n, "unmatched": [...], "disagree": [...]}, for the run report."""
    report = {"abilities_matched": 0, "items_matched": 0, "unmatched": [], "disagree": []}
    for key, f in lp["abilities"].items():
        a = kb["abilities"].get(key)
        it = kb["items"].get(key)
        if a is not None:
            report["abilities_matched"] += 1
            a["lp"] = f
            if f.get("spell_block") in ("yes", "no", "partial"):
                lp_block = f["spell_block"] != "no"
                if a.get("linkens") is not None and a["linkens"] != lp_block:
                    report["disagree"].append(f"{a.get('name', key)}: Linken's {a['linkens']} -> {lp_block} (Liquipedia)")
                a["linkens"] = lp_block
            if f.get("pierces_bkb") in ("yes", "no"):
                a["pierces_bkb"] = f["pierces_bkb"] == "yes"
            found = {STATE_DISABLE[x] for x in f.get("debuff_states") or [] if x in STATE_DISABLE}
            found |= {TAG_DISABLE[t.split(":")[0]] for t in lp["mechanics"].get(key, []) if t.split(":")[0] in TAG_DISABLE
                      and "source" in t.lower()}
            if found:   # Liquipedia's game states are exact; keep what Valve's text adds, drop the vague tag
                a["disables"] = sorted((set(a.get("disables") or []) - {"hard_disable"}) | found)
            if f.get("debuff_dispel") and a.get("dispel") in (None, ""):
                a["dispel"] = f["debuff_dispel"]
            for ours, theirs in (("cooldown", "cooldown"), ("mana", "mana")):
                if a.get(ours) and f.get(theirs) and not same_values(a[ours], f[theirs]):
                    report["disagree"].append(f"{a.get('name', key)} {ours}: Valve {a[ours]} vs Liquipedia {f[theirs]} (Valve kept)")
        elif it is not None:
            it["lp_active"] = f
        elif not key.startswith("item_") and re.fullmatch(r"[a-z0-9_]+", key) and key.split("_")[0] in hero_prefixes(kb):
            report["unmatched"].append(key)   # a hero ability Valve's files don't have (units, events are skipped)
    for key, f in lp["items"].items():
        it = kb["items"].get(key)
        if it is None:
            report["unmatched"].append(key)
            continue
        report["items_matched"] += 1
        it["lp"] = f
        if f.get("cost") and it.get("cost") and f["cost"] != it["cost"]:
            report["disagree"].append(f"{it.get('name', key)} cost: Valve {it['cost']} vs Liquipedia {f['cost']} (Valve kept)")
    for key, tags in lp["mechanics"].items():
        target = kb["abilities"].get(key) or kb["items"].get(key)
        if target is not None:
            target["mechanics"] = tags
    name_npc = {k.lower(): v for k, v in (hero_npc or {}).items()}
    for hero, changes in lp["patch"]["heroes"].items():
        npc = name_npc.get(hero.lower())
        if npc and npc in kb["heroes"]:
            kb["heroes"][npc]["patch_change"] = changes
    kb["patch_items_changed"] = lp["patch"]["items"]
    report["unmatched"] = sorted(set(report["unmatched"]))[:50]
    report["disagree_count"] = len(report["disagree"])
    report["disagree"] = report["disagree"][:40]
    return report
