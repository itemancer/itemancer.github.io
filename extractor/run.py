"""Entry point: pull STRATZ hero stats by position and publish the dashboard tables.

Usage (from the repo root):
    STRATZ_TOKEN=... python extractor/run.py

Settings (environment variables, all optional):
    STRATZ_WAIT   seconds between STRATZ requests (default 1.5)
    MAX_FAILED    heroes allowed to fail before the run publishes nothing (default 5)
    ONLY_HEROES   comma-separated hero ids, for a quick test run
    OUT_DIR       where the CSV tables go (default ./data/out)
    STATE_DIR     where collected guide matches are kept (default ./data/state)
    GUIDES        set to 0 to skip collecting guide matches
"""

import csv
import json
import shutil
import os
import sys
import time
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(__file__))

import build  # noqa: E402
import counters  # noqa: E402
import liquipedia  # noqa: E402
import liquipedia_kb  # noqa: E402
import matchups  # noqa: E402
import draft  # noqa: E402
import enchant  # noqa: E402
import knowledge  # noqa: E402
import match_details  # noqa: E402
import hero_files  # noqa: E402
import plan  # noqa: E402
import rules  # noqa: E402
import timings  # noqa: E402
import sources  # noqa: E402

MIN_POSITION_GAMES = 300      # skip positions a hero is almost never played in
MIN_POSITION_SHARE = 0.03



STRATZ_TALENTS_QUERY = ("{ constants { heroes { id talents { abilityId slot } } "
                        "abilities { id language { displayName } } } }")

# Rank groups STRATZ offers. One group is refreshed per run (rotating), so
# each group's build is at most a day old without making runs 5x longer.
BRACKETS = ["HERALD_GUARDIAN", "CRUSADER_ARCHON", "LEGEND_ANCIENT", "DIVINE_IMMORTAL"]


def stats_query(bracket=None):
    b = f", bracketBasicIds: [{bracket}]" if bracket else ""
    return f"{{ heroStats {{ stats(groupByPosition: true{b}) {{ heroId position matchCount winCount }} }} }}"


def hero_query(hero, positions, bracket=None, boots=True, starting=True):
    """One request per hero: items, boots, starting items and skills for each
    position it is played in, plus matchups. Each field gets an alias
    (i1, b1, s1, x1, n1, ... mu).
    With a rank bracket every field is limited to that rank group."""
    b = f", bracketBasicIds: [{bracket}]" if bracket else ""
    parts = []
    for pos in positions:
        p = f"positionIds: [POSITION_{pos}]{b}"
        parts += [
            f"i{pos}: itemFullPurchase(heroId: {hero}, {p}) {{ itemId instance time matchCount winCount }}",
            *([f"b{pos}: itemBootPurchase(heroId: {hero}, {p}) {{ itemId instance time matchCount winCount }}"] if boots else []),
            *([f"s{pos}: itemStartingPurchase(heroId: {hero}, {p}) {{ itemId instance wasGiven matchCount winCount }}"] if starting else []),
            f"x{pos}: abilityMaxLevel(heroId: {hero}, {p}) {{ abilityId level matchCount }}",
            f"n{pos}: abilityMinLevel(heroId: {hero}, {p}) {{ abilityId level matchCount winCount }}",
        ]
    parts.append(f"mu: matchUp(heroId: {hero}, take: 200{b}) {{ "
                 "vs { heroId2 matchCount winCount synergy } with { heroId2 matchCount winCount synergy } }")
    return "{ heroStats { " + " ".join(parts) + " } }"


BOOTS_SKIPPED = []
STARTING_SKIPPED = []   # heroes whose starting items STRATZ refused   # heroes whose boots STRATZ refused (reported in last_run.json)


def hero_data(hero, positions, bracket=None):
    """heroStats for one hero. If STRATZ refuses the request (e.g. query too
    complex), retry without starting items, then without boots too, so the
    build still updates."""
    tries = [(True, True), (True, False), (False, False)]
    for n, (boots, starting) in enumerate(tries):
        try:
            data = sources.stratz(hero_query(hero, positions, bracket, boots=boots, starting=starting))["heroStats"]
        except RuntimeError as err:
            # Only a refused query ("STRATZ error: ...") is worth retrying with fewer fields;
            # a rate limit or network failure would fail again and only double the requests.
            if n == len(tries) - 1 or not str(err).startswith("STRATZ error"):
                raise
            print(f"  hero {hero}{' ' + bracket if bracket else ''}: retrying with fewer fields ({str(err)[:80]})")
            continue
        if not starting:
            STARTING_SKIPPED.append(hero)
        if not boots:
            BOOTS_SKIPPED.append(hero)
        return data


def pos_items(hero, pos, data, sb, const):
    """Item rows (with boots) for one position, or [] without a skill baseline."""
    return build.item_rows(hero, pos, data.get(f"i{pos}") or [], *sb, const,
                           boots=data.get(f"b{pos}") or []) if sb else []


def bracket_tables(bracket, heroes, const, wait):
    """build, skill, talent, matchup and ally rows for one rank group."""
    hero_pos = build.hero_pos_rows(sources.stratz(stats_query(bracket))["heroStats"]["stats"], const)
    t = {name: [] for name in ("build", "skill", "talent", "matchup", "ally")}
    totals = {}
    for r in hero_pos:
        g, w = totals.get(r["hero_id"], (0, 0))
        totals[r["hero_id"]] = (g + r["games"], w + r["wins"])
    for hero in heroes:
        mine = [r for r in hero_pos if r["hero_id"] == hero and r["games"] >= 100
                and r["position_share"] >= MIN_POSITION_SHARE]
        if not mine:
            continue
        time.sleep(wait)
        try:
            data = hero_data(hero, [r["pos"] for r in mine], bracket)
        except RuntimeError as err:
            print(f"  {bracket} hero {hero} failed: {str(err)[:120]}")
            continue
        for b in mine:
            pos = b["pos"]
            sb = build.skill_base(hero, data.get(f"n{pos}") or [], const)
            items = pos_items(hero, pos, data, sb, const)
            skills = build.skill_rows(hero, pos, data.get(f"x{pos}") or [], data.get(f"n{pos}") or [], const)
            talents = build.talent_rows(hero, pos, data.get(f"n{pos}") or [], const)
            t["skill"] += skills
            t["talent"] += talents
            t["build"].append(build.build_summary_row(b, items, skills, talents, const.current_patch,
                                                  starting=build.starting_items(data.get(f"s{pos}") or [], sb[0] if sb else 0, const)))
        g, w = totals[hero]
        for mu in data.get("mu") or []:
            vs, with_ = build.matchup_rows(hero, mu, w / g, const)
            t["matchup"] += vs
            t["ally"] += with_
    by_hero = build.positions_by_hero(hero_pos)
    t["matchup"] = build.with_pick_labels(t["matchup"], "enemy", by_hero)
    t["ally"] = build.with_pick_labels(t["ally"], "ally", by_hero)
    return t


# matchup/ally are published as matchup_1..4.csv: one file is too big for
# Google Sheets' IMPORTDATA (about 1 MB works, 4 MB fails). The Sheet stacks them.
SPLIT_TABLES = {"matchup": 4, "ally": 4}


def write_csv(path, rows, fieldnames=None):
    with open(path, "w", newline="", encoding="utf-8") as f:
        fieldnames = fieldnames or (list(rows[0].keys()) if rows else None)
        if not fieldnames:
            f.write("")
            return
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)


def add_liquipedia(kb, raw_constants, patch, state_dir=None):
    """Liquipedia facts (liquipedia branch, checked out by extract.yml) into the knowledge base:
    interaction flags, mechanic tags, this patch's hero changes. Missing pages: nothing changes."""
    try:
        pages = liquipedia_kb.load_pages(os.environ.get("LIQUIPEDIA_DIR", "liquipedia"))
        if not pages:
            return {"liquipedia_pages": 0}
        lp = liquipedia_kb.build(pages, liquipedia.major(patch))
        names = {h["localized_name"]: h["name"] for h in raw_constants["heroes"].values()}
        rep = liquipedia_kb.merge_into(kb, lp, names)
        facts = {}
        if state_dir:   # kept in state: the collector has no pages, and a failed run keeps the last ones
            facts = matchups.build_facts(pages, knowledge.compact(kb), {npc: name for name, npc in names.items()})
            if len(facts) > 100:
                matchups.save_facts(facts, state_dir)
        return {"liquipedia_pages": len(pages), "matchup_heroes": len(facts), "matchup_facts": sum(map(len, facts.values())),
                "liquipedia_abilities_matched": rep["abilities_matched"],
                "liquipedia_items_matched": rep["items_matched"], "liquipedia_disagree_count": rep["disagree_count"],
                "liquipedia_disagree": rep["disagree"][:15], "liquipedia_unmatched": len(rep["unmatched"]),
                "liquipedia_patch_heroes": sum(1 for h in kb["heroes"].values() if h.get("patch_change"))}
    except Exception as err:   # Liquipedia must never stop the build
        return {"liquipedia_error": str(err)[:200]}


def main():
    env = os.environ.get
    out_dir = env("OUT_DIR", os.path.join("data", "out"))
    wait = float(env("STRATZ_WAIT", 1.5))
    max_failed = int(env("MAX_FAILED", 5))
    only = {int(h) for h in env("ONLY_HEROES", "").split(",") if h.strip()}
    state_dir = env("STATE_DIR", os.path.join("data", "state"))
    collect_guides = env("GUIDES", "1") != "0"
    matches = draft.load_matches(state_dir) if collect_guides else {}
    details = match_details.load(state_dir) if collect_guides else {}
    stored_before, guide_failed = len(matches), 0

    print("Loading names (dotaconstants)...")
    raw_constants = sources.load_constants()
    const = build.Constants(raw_constants)
    talent_fix = {}
    try:   # STRATZ's own talent ids; falls back to dotaconstants if this fails
        c = sources.stratz(STRATZ_TALENTS_QUERY)["constants"]
        talent_fix["stratz_talents_added"] = const.add_stratz_talents(c.get("heroes"))
        const.add_stratz_ability_names(c.get("abilities"))
    except (RuntimeError, KeyError, TypeError) as err:
        talent_fix["stratz_talents_error"] = str(err)[:200]
        print(f"  STRATZ talent list unavailable: {talent_fix['stratz_talents_error']}")

    print("Hero win rates by position (STRATZ)...")
    hero_pos = build.hero_pos_rows(sources.stratz(stats_query())["heroStats"]["stats"], const)
    base = {(r["hero_id"], r["pos"]): r for r in hero_pos}
    totals = {}
    for r in hero_pos:
        g, w = totals.get(r["hero_id"], (0, 0))
        totals[r["hero_id"]] = (g + r["games"], w + r["wins"])

    heroes = sorted(h for h in totals if not only or h in only)
    tables = {name: [] for name in ("item", "skill", "talent", "matchup", "ally", "build", "neutral")}
    tables["rule_counters"] = rules.rule_rows(raw_constants["heroes"], raw_constants["items"])
    failed, talent_gaps = {}, {}
    for n, hero in enumerate(heroes, start=1):
        positions = [r["pos"] for r in hero_pos if r["hero_id"] == hero
                     and r["games"] >= MIN_POSITION_GAMES and r["position_share"] >= MIN_POSITION_SHARE]
        if not positions:
            continue
        try:
            data = hero_data(hero, positions)
        except RuntimeError as err:
            failed[hero] = str(err)[:200]
            print(f"  hero {hero} failed: {failed[hero]}")
            time.sleep(wait)
            continue
        for pos in positions:
            b = base[(hero, pos)]
            sb = build.skill_base(hero, data.get(f"n{pos}") or [], const)
            items = pos_items(hero, pos, data, sb, const)
            skills = build.skill_rows(hero, pos, data.get(f"x{pos}") or [], data.get(f"n{pos}") or [], const)
            talents = build.talent_rows(hero, pos, data.get(f"n{pos}") or [], const)
            tables["item"] += items
            tables["skill"] += skills
            tables["talent"] += talents
            per_tier = {t: sum(r["tier"] == t and r["games"] > 0 for r in talents) for t in (10, 15, 20, 25)}   # options with STRATZ data
            thin = [t for t, n in per_tier.items() if n < 2]
            if thin:   # diagnose talent tiers with fewer than 2 options
                ids = sorted({r.get("abilityId") for r in data.get(f"n{pos}") or []}
                             - const.hero_skills.get(hero, set())
                             - {a for a in const.talent_tier if const.tier_of(hero, a)} - {0, 730, None})
                talent_gaps[f"{const.hero_name.get(hero, hero)} {pos}"] = {"tiers": thin, "unknown_ids": ids[:12]}
            tables["build"].append(build.build_summary_row(b, items, skills, talents, const.current_patch,
                                                  starting=build.starting_items(data.get(f"s{pos}") or [], sb[0] if sb else 0, const)))
        if collect_guides:
            # Recent matches with all 10 players' positions and items (max 10 per position)
            for query, plain in zip(draft.guide_queries(hero, positions), draft.guide_queries(hero, positions, neutral=False)):
                time.sleep(wait)
                try:
                    answer = sources.stratz_or_fallback(query, plain)["heroStats"]
                    draft.merge(matches, draft.parse_guides(answer))
                    match_details.from_guides(answer, details)
                except RuntimeError as err:
                    guide_failed += 1
                    print(f"  guides for hero {hero} failed: {str(err)[:120]}")
        g, w = totals[hero]
        for mu in data.get("mu") or []:
            vs, with_ = build.matchup_rows(hero, mu, w / g, const)
            tables["matchup"] += vs
            tables["ally"] += with_
        if n % 20 == 0:
            print(f"  {n}/{len(heroes)} heroes done")
        time.sleep(wait)

    by_hero = build.positions_by_hero(hero_pos)
    tables["matchup"] = build.with_pick_labels(tables["matchup"], "enemy", by_hero)
    tables["ally"] = build.with_pick_labels(tables["ally"], "ally", by_hero)

    if len(failed) > max_failed:
        raise SystemExit(f"{len(failed)} heroes failed (limit {max_failed}); publishing nothing. "
                         f"First error: {next(iter(failed.values()))}")

    draft_info = {}
    if collect_guides:
        matches = draft.prune(matches, int(time.time()), const.current_patch_start)
        draft.save_matches(matches, state_dir)
        match_details.save(match_details.prune(details, matches), state_dir)   # backfill runs in collect_matches.py
        tables.update(timings.tables(matches, details, const, state_dir))      # step 3: timing tables
        tables["item_vs_enemy"], tables["item_with_ally"] = draft.draft_rows(matches, const)
        tables["talent_vs_draft"], tables["skill_vs_draft"], tables["skill_order"] = draft.choice_rows(matches, const)
        tables["picks"] = draft.pick_list(matches, const)
        tables["final"] = draft.final_rows(matches, const)
        tables["draft_buys"] = draft.draft_buys(matches, const, tables["item"])
        neutral_text = sources.get_text(sources.NEUTRAL_ITEMS_URL)
        tiers = draft.neutral_tiers(neutral_text)
        # Enchantments come from OpenDota samples the collector stores (enchant.py); no fetching here
        tables["neutral"] = ((draft.neutral_rows(matches, const, tiers) if tiers else [])
                             + enchant.rows(enchant.load(state_dir), const, enchant.tier_starts(neutral_text), enchant.offered(neutral_text)))
        draft_info = {"guide_matches_stored": len(matches),
                      "guide_matches_new": max(len(matches) - stored_before, 0),
                      "guide_heroes_failed": guide_failed,
                      "neutral_tiers_known": len(tiers),
                      "guide_matches_with_neutral": sum(any(len(x) > 5 and x[5] for x in m["p"]) for m in matches.values())}

    # Rank-group builds: refresh one group this run, keep the others from state.
    bracket_info = {}
    if env("BRACKET_BUILDS", "1") != "0":
        bracket = env("BRACKET", "") or BRACKETS[(datetime.now(timezone.utc).hour // 6) % len(BRACKETS)]
        os.makedirs(state_dir, exist_ok=True)
        try:
            rank = bracket_tables(bracket, heroes, const, wait)
            for name, rows in rank.items():
                if rows:
                    write_csv(os.path.join(state_dir, f"{name}_{bracket.lower()}.csv"), rows)
            bracket_info = {"bracket_refreshed": bracket, "bracket_rows": {k: len(v) for k, v in rank.items()}}
        except RuntimeError as err:
            bracket_info = {"bracket_refreshed": None, "bracket_error": str(err)[:200]}
            print(f"  rank tables for {bracket} failed: {bracket_info['bracket_error']}")

    os.makedirs(out_dir, exist_ok=True)
    for name in sorted(os.listdir(state_dir)) if os.path.isdir(state_dir) else []:
        if name.endswith(".csv") and any(name.endswith(f"_{b.lower()}.csv") for b in BRACKETS):
            shutil.copy(os.path.join(state_dir, name), os.path.join(out_dir, name))
    write_csv(os.path.join(out_dir, "hero_pos.csv"), hero_pos)
    for name, rows in tables.items():
        if name in SPLIT_TABLES:
            fields = list(rows[0].keys()) if rows else None
            for n, part in enumerate(build.split_rows(rows, SPLIT_TABLES[name]), start=1):
                write_csv(os.path.join(out_dir, f"{name}_{n}.csv"), part, fields)
        else:
            write_csv(os.path.join(out_dir, f"{name}.csv"), rows)

    with open(os.path.join(out_dir, "ability_icons.json"), "w", encoding="utf-8") as f:
        json.dump(const.ability_icons, f, separators=(",", ":"), sort_keys=True)
    # Game knowledge from Valve's own files (heroes, abilities, items); a failure keeps the last file
    knowledge_info = {}
    try:
        kb = knowledge.build(sources.get_text, const.current_patch)
        lp_info = add_liquipedia(kb, raw_constants, const.current_patch, state_dir)   # before checks and counters
        fails = knowledge.check(kb)
        with open(os.path.join(out_dir, "knowledge.json"), "w", encoding="utf-8") as f:
            json.dump(knowledge.compact(kb), f, separators=(",", ":"), sort_keys=True)
        knowledge_info = {"knowledge_heroes": len(kb["heroes"]), "knowledge_abilities": len(kb["abilities"]),
                          "knowledge_items": len(kb["items"]), "knowledge_check_failures": fails, **lp_info,
                          "patch_notes_versions": kb.get("patch", {}).get("versions", []),
                          "patch_notes_unmatched": len(kb.get("patch", {}).get("other", []))}
        if fails:
            print("  knowledge checks failed: " + "; ".join(fails))
        # Counter items with specific reasons from the hero's real abilities, merged into the role rules
        knowledge_counters = counters.knowledge_rows(kb, raw_constants["heroes"], raw_constants["items"])
        if knowledge_counters:
            merged = counters.merge(tables["rule_counters"], knowledge_counters)
            write_csv(os.path.join(out_dir, "rule_counters.csv"), merged)
            knowledge_info["knowledge_counter_rows"] = len(knowledge_counters)
        item_counters = counters.item_counter_rows(kb, raw_constants["items"])   # the "Enemy bought" picker
        if item_counters:
            write_csv(os.path.join(out_dir, "item_counters.csv"), item_counters)
            knowledge_info["item_counter_rows"] = len(item_counters)
    except Exception as err:   # noqa: BLE001 - never lose the rest of the run for this
        print(f"  knowledge skipped: {str(err)[:200]}")
        knowledge_info = {"knowledge_error": str(err)[:200]}
    # Last, so the hero files carry the counter reasons merged just above
    hero_files.write(out_dir, BRACKETS, plan.from_state(state_dir, matches, const, tables["item"]),
                     matchups.fits(matchups.load_facts(state_dir), matches, const))

    report = {
        "run_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "STRATZ heroStats (latest week), positions from STRATZ",
        "patch": const.current_patch,
        "heroes": len(heroes),
        "heroes_failed": failed,
        "stratz_error": next(iter(failed.values())) if failed else None,
        "rows_published": {"hero_pos": len(hero_pos), **{k: len(v) for k, v in tables.items()}},
        **draft_info,
        **bracket_info,
        **talent_fix,
        "talent_gaps": talent_gaps,
        # Boots come from a separate STRATZ field; 0 here means that field failed
        "boots_item_rows": sum(build.is_boots(r["item"]) for r in tables["item"]),
        "boots_skipped_heroes": sorted(set(BOOTS_SKIPPED)),
        "starting_skipped_heroes": sorted(set(STARTING_SKIPPED)),
        "builds_with_starting_items": sum(bool(r.get("starting_items")) for r in tables["build"]),
        **knowledge_info,
    }
    with open(os.path.join(out_dir, "last_run.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
