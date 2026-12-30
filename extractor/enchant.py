"""Neutral enchantments from OpenDota parsed matches.

STRATZ has no field for a player's enchantment (only neutral0Id, the artifact),
so each collector run samples recent parsed matches from OpenDota, where each
player has item_neutral2 (the enchantment held at the end of the game).

These rows are per hero for all positions (pos "any"). The tier is the highest
neutral tier unlocked by the game length (Valve's neutral_items.txt start_time);
the enchantment kept at the end is usually the one crafted at that tier.

Turbo: tiers open at half the time, and OpenDota's parsed matches hold many Turbo
games. Ability Draft is left out: there a hero has other heroes' abilities (it was 37% of the matches that are not
Turbo, until Dec 30 2026). New matches store the game mode. Matches stored before Dec 23 2026 have
none, so fill() asks STRATZ for it, together with positions and artifacts.

Stored per match id: t start, d seconds, rw radiant won, tb 1 = Turbo / 0 = not,
nm 1 = heroes with their own abilities / 0 = Ability Draft and events (missing = not asked yet)
(missing = unknown), x = STRATZ lookups done (LOOKED = answered),
p players [hero, radiant, enchantment, artifact or 0, position or 0, history, skills]
(older rows have only the first three; matches stored before Dec 25 2026 have no history or skills).
history: every neutral item the player crafted, in order: [second, artifact name, enchantment name]
(OpenDota's neutral_item_history). The end-of-game fields say nothing about tier 1: hardly any game ends there.
"""
import gzip
import json
import os
import re
import time
from collections import defaultdict

import build

OPENDOTA = "https://api.opendota.com/api"
MATCHES_PER_RUN = 200         # 12 runs a day -> about 2,450 OpenDota calls, under the free 3,000 a day
PAGES = 3                     # parsedMatches gives 100 ids a page; enough pages for MATCHES_PER_RUN new ones
KEEP_DAYS = 14
MIN_ENCHANT_GAMES = 30
STORE = "enchant_matches.json.gz"
TURBO = 23                    # OpenDota game_mode
NORMAL = {1, 2, 3, 4, 5, 12, 16, 22, TURBO}   # All Pick, Captains Mode, the drafts, All Random, ranked All Pick
NORMAL_WORDS = {"ALL_PICK", "CAPTAINS_MODE", "RANDOM_DRAFT", "SINGLE_DRAFT", "ALL_RANDOM", "LEAST_PLAYED", "CAPTAINS_DRAFT",
                "ALL_PICK_RANKED", "TURBO"}                     # the same in STRATZ
FILL_AGAIN = 40               # requests a run for matches that were stored without nm
FILL_BATCH = 10               # single-match STRATZ lookups per request
FILL_REQUESTS = 250           # 2,500 matches per run, about 13 min
FILL_AFTER = 86400            # give STRATZ a day to parse a match before asking
LOOKED = 9                    # x: STRATZ answered; 1 or 2 = asked that often without an answer
FILL_TRIES = 2


def tier_starts(text):
    """Valve's neutral_items.txt -> {tier: start minute}, e.g. {1: 0, 2: 15, 3: 25, ...}."""
    out = {}
    for tier, mm, ss in re.findall(r'"(\d)"\s*\{\s*"start_time"\s*"(\d+):(\d+)"', re.sub(r"//[^\n]*", "", text or "")):
        out[int(tier)] = int(mm) + int(ss) / 60
    return out


def offered(text):
    """Valve's neutral_items.txt -> {tier: {enchantment key, ...}}: what each tier can offer (any attribute)."""
    text = re.sub(r"//[^\n]*", "", text or "")
    out = {}
    marks = list(re.finditer(r'"(\d)"\s*\{\s*"start_time"', text))
    for m, nxt in zip(marks, marks[1:] + [None]):
        block = text[m.start():nxt.start() if nxt else len(text)]
        out[int(m.group(1))] = set(re.findall(r'"item_(enhancement_\w+)"', block))
    return out


def is_turbo(match, starts, first_tier):
    """Stored mode when known. Else Turbo if a player holds an enchantment no normal game of this
    length could offer yet (first_tier: enchantment id -> lowest tier that offers it)."""
    if "tb" in match:
        return bool(match["tb"])
    tier = tier_at(match["d"] / 60, starts) or 1
    return any(first_tier.get(p[2], 1) > tier for p in match["p"])


def tier_at(minutes, starts):
    reached = [t for t, start in starts.items() if start <= minutes]
    return max(reached) if reached else None


def history(player):
    """[[second, artifact, enchantment], ...] from OpenDota's neutral_item_history; empty when it is missing."""
    return [[h.get("time") or 0, h.get("item_neutral") or "", h.get("item_neutral_enhancement") or ""]
            for h in player.get("neutral_item_history") or [] if h.get("item_neutral") or h.get("item_neutral_enhancement")]


def skills(player):
    """Ability ids in the order the player learned them, talents included; empty when it is missing.
    Winners' orders also come from STRATZ guides (draft.py); these add the losers, to compare the two."""
    return [a for a in player.get("ability_upgrades_arr") or [] if a]


def compact(match):
    """OpenDota match -> the stored shape (see the top of this file); position comes later from STRATZ."""
    players = []
    for p in match.get("players") or []:
        hero, enchant = p.get("hero_id"), p.get("item_neutral2") or 0
        past, learned = history(p), skills(p)
        if hero and (enchant or past or learned):
            players.append([hero, 1 if (p.get("player_slot") or 0) < 128 else 0, enchant, p.get("item_neutral") or 0, 0]
                           + ([past, learned] if learned else [past] if past else []))
    out = {"t": match.get("start_time") or 0, "d": match.get("duration") or 0,
           "rw": 1 if match.get("radiant_win") else 0, "p": players}
    if match.get("game_mode") is not None:
        out["tb"] = int(match["game_mode"] == TURBO)
        out["nm"] = int(match["game_mode"] in NORMAL)
    return out


def fill_query(ids):
    return "{ " + " ".join("m%d: match(id: %d) { id gameMode players { heroId position neutral0Id } }" % (n, int(i))
                           for n, i in enumerate(ids)) + " }"


def fill(store, stratz, sleep, wait, now, requests=FILL_REQUESTS):
    """Add game mode, positions and artifacts from STRATZ, newest first. Returns (filled, failed requests)."""
    todo = sorted((k for k, m in store.items() if m.get("x", 0) < FILL_TRIES and m.get("t", 0) < now - FILL_AFTER),
                  key=lambda k: -store[k].get("t", 0))
    again = sorted((k for k, m in store.items() if m.get("x") == LOOKED and m.get("tb") == 0 and "nm" not in m), key=lambda k: -store[k].get("t", 0))
    todo = todo[:requests * FILL_BATCH] + again[:FILL_AGAIN * FILL_BATCH]
    filled = failed = 0
    for start in range(0, len(todo), FILL_BATCH):
        ids = todo[start:start + FILL_BATCH]
        sleep(wait * 2)
        try:
            got = {str(m["id"]): m for m in stratz(fill_query(ids)).values() if m and m.get("id")}
        except RuntimeError as err:
            failed += 1
            print(f"  enchantment match lookup failed: {str(err)[:120]}")
            if failed >= 3:
                break
            continue
        for k in ids:
            m, extra = store[k], got.get(k)
            if not extra or not extra.get("gameMode"):
                if m.get("x") == LOOKED:
                    m["nm"] = 1            # no answer the second time: keep it, do not ask again
                else:
                    m["x"] = m.get("x", 0) + 1
                continue
            m["x"] = LOOKED
            m["tb"], m["nm"] = int(extra["gameMode"] == "TURBO"), int(extra["gameMode"] in NORMAL_WORDS)
            by_hero = {p.get("heroId"): p for p in extra.get("players") or []}
            for p in m["p"]:
                p += [0] * (5 - len(p))
                e = by_hero.get(p[0]) or {}
                p[3] = p[3] or e.get("neutral0Id") or 0
                pos = str(e.get("position") or "")
                p[4] = int(pos[-1]) if pos.startswith("POSITION_") else 0
            filled += 1
    return filled, failed


def collect(store, get_json, wait=1.1, limit=MATCHES_PER_RUN, also=None):
    """Add up to `limit` recent parsed matches to store. Returns how many were added.
    also(match id, whole answer) lets another store keep more of the same download (turbo.py)."""
    ids = []
    for _ in range(PAGES):
        url = f"{OPENDOTA}/parsedMatches" + (f"?less_than_match_id={min(ids)}" if ids else "")
        try:
            page = [m["match_id"] for m in get_json(url) or [] if m.get("match_id")]
        except Exception as err:   # OpenDota down: keep what we have
            print(f"  OpenDota parsedMatches failed: {str(err)[:120]}")
            break
        if not page:
            break
        ids += page
        if sum(1 for i in ids if str(i) not in store) >= limit:
            break
        time.sleep(wait)
    added = 0
    for mid in ids:
        if added >= limit:
            break
        if str(mid) in store:
            continue
        time.sleep(wait)
        try:
            m = get_json(f"{OPENDOTA}/matches/{mid}")
        except Exception as err:
            print(f"  OpenDota match {mid} failed: {str(err)[:120]}")
            continue
        if m and m.get("players"):
            store[str(mid)] = compact(m)
            added += 1
            if also:
                also(mid, m)
    return added


def drafted(match, hero_skills):
    """Ability Draft by its skills: most skills the players learned are not their hero's own"""
    learned = [a in hero_skills.get(p[0], ()) for p in match["p"] if len(p) > 6 for a in p[6][:4]]
    return len(learned) >= 20 and sum(learned) < len(learned) / 2


def prune(store, now, patch_start=None, hero_skills=None):
    """Forget old matches, and those where heroes had other abilities"""
    oldest = max(now - KEEP_DAYS * 86400, patch_start or 0)
    return {k: v for k, v in store.items() if v.get("t", 0) >= oldest and v.get("p")
            and v.get("nm", 1) and not (hero_skills and "nm" not in v and drafted(v, hero_skills))}


def tiered(store, const, starts, offers=None):
    """(match, tier, players) with Turbo's half times; players only with an enchantment that tier offers
    (offers = offered(text)), so one kept from an older tier is not counted as a choice of this one."""
    offers = offers or {}
    first_tier = {}
    for t in sorted(offers, reverse=True):
        for i, key in const.item_key.items():
            if key in offers[t]:
                first_tier[i] = t
    for m in store.values():
        fast = is_turbo(m, starts, first_tier)
        tier = tier_at(m["d"] / 60 * (2 if fast else 1), starts)
        if tier is None:
            continue
        ok = offers.get(tier)
        yield m, tier, [p for p in m["p"] if const.item_key.get(p[2], "").startswith("enhancement")
                        and (not ok or const.item_key[p[2]] in ok)]


def rows(store, const, starts, offers=None):
    """Enchantment rows in the neutral table's shape (pos "any", kind "enchantment")."""
    counts = defaultdict(lambda: [0, 0])
    for m, tier, players in tiered(store, const, starts, offers):
        for hero, radiant, enchant, *_ in players:
            c = counts[(hero, tier, enchant)]
            c[0] += 1
            c[1] += 1 if radiant == m["rw"] else 0
    group = defaultdict(lambda: [0, 0])
    for (hero, tier, _), (g, w) in counts.items():
        group[(hero, tier)][0] += g
        group[(hero, tier)][1] += w
    out = []
    for (hero, tier, enchant), (g, w) in counts.items():
        if g < MIN_ENCHANT_GAMES:
            continue
        gg, gw = group[(hero, tier)]
        tier_wr = gw / gg
        out.append({"hero_id": hero, "hero": const.hero_name.get(hero, hero), "pos": "any",
                    "tier": tier, "kind": "enchantment", "item_id": enchant, "item": const.item_name.get(enchant, enchant),
                    "games": g, "win_rate": round(w / g, 4), "share_in_tier": round(g / gg, 4),
                    "lift_vs_tier": round(build.smoothed(w, g, tier_wr) - tier_wr, 4), "lift_all": None,
                    "score": w,   # what winners took most; the page sorts by it
                    "confidence": build.confidence(w, g)})
    out.sort(key=lambda r: (r["hero"], str(r["tier"]), -r["lift_vs_tier"]))
    return out


def load(state_dir):
    path = os.path.join(state_dir, STORE)
    if not os.path.exists(path):
        return {}
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return json.load(f)


def save(store, state_dir):
    os.makedirs(state_dir, exist_ok=True)
    with gzip.open(os.path.join(state_dir, STORE), "wt", encoding="utf-8") as f:
        json.dump(store, f, separators=(",", ":"))
