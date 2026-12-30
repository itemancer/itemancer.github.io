"""Collect recent full matches (STRATZ guides) between the big 6-hourly runs.

STRATZ returns only the latest 10 matches per hero and position per request,
so asking more often is the only way to collect faster. This script only
adds matches to data/state and rewrites the draft tables built from them
(item_vs_enemy, item_with_ally, picks); every other published file is left
as it is.
"""
import csv
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))

import build  # noqa: E402
import curves  # noqa: E402
import draft  # noqa: E402
import enchant  # noqa: E402
import hero_files  # noqa: E402
import match_details  # noqa: E402
import matchups  # noqa: E402
import new_heroes  # noqa: E402
import plan  # noqa: E402
import purchases  # noqa: E402
import run  # noqa: E402
import sources  # noqa: E402
import timings  # noqa: E402
import turbo  # noqa: E402


def main():
    env = os.environ.get
    out_dir = env("OUT_DIR", os.path.join("data", "out"))
    state_dir = env("STATE_DIR", os.path.join("data", "state"))
    wait = float(env("STRATZ_WAIT", 1.5))

    const = build.Constants(sources.load_constants(state_dir))
    hero_pos = build.hero_pos_rows(sources.stratz(run.stats_query())["heroStats"]["stats"], const)
    matches = draft.load_matches(state_dir)
    details = match_details.load(state_dir)
    before, failed = len(matches), 0
    for hero in sorted({r["hero_id"] for r in hero_pos}):
        positions = [r["pos"] for r in hero_pos if r["hero_id"] == hero
                     and r["games"] >= run.MIN_POSITION_GAMES and r["position_share"] >= run.MIN_POSITION_SHARE]
        queries = zip(draft.guide_queries(hero, positions), draft.guide_queries(hero, positions, neutral=False)) if positions else []
        for query, plain in queries:
            time.sleep(wait)
            try:
                answer = sources.stratz_or_fallback(query, plain)["heroStats"]
                draft.merge(matches, draft.parse_guides(answer))
                match_details.from_guides(answer, details)
            except RuntimeError as err:
                failed += 1
                print(f"  guides for hero {hero} failed: {str(err)[:120]}")

    matches = draft.prune(matches, int(time.time()), const.current_patch_start)
    draft.save_matches(matches, state_dir)
    # Game length, lane results, pick/ban order for older matches (backfill, newest first)
    details = match_details.prune(details, matches)
    details_added, details_failed = match_details.collect(
        matches, details, sources.stratz, time.sleep, wait, int(env("DETAIL_REQUESTS", match_details.REQUESTS_PER_RUN)))
    match_details.save(details, state_dir)
    # Buy minutes and net worth per player, for a later win model (backfill, newest first)
    buys = purchases.load(state_dir)
    changed = purchases.prune(buys, matches)
    buys_added, buys_failed, new_days = purchases.collect(
        matches, buys, const.item_cost, sources.stratz, time.sleep, wait, int(env("PURCHASE_REQUESTS", purchases.REQUESTS_PER_RUN)))
    purchases.save(buys, state_dir, changed | new_days)
    os.makedirs(out_dir, exist_ok=True)
    vs_enemy, with_ally = draft.draft_rows(matches, const)
    run.write_csv(os.path.join(out_dir, "item_vs_enemy.csv"), vs_enemy)
    run.write_csv(os.path.join(out_dir, "item_with_ally.csv"), with_ally)
    run.write_csv(os.path.join(out_dir, "picks.csv"), draft.pick_list(matches, const))
    run.write_csv(os.path.join(out_dir, "final.csv"), draft.final_rows(matches, const))
    item_path = os.path.join(out_dir, "item.csv")          # for the usual buy minutes; from the last main run
    item_rows = list(csv.DictReader(open(item_path, encoding="utf-8"))) if os.path.exists(item_path) else []
    run.write_csv(os.path.join(out_dir, "draft_buys.csv"), draft.draft_buys(matches, const, item_rows))
    # Enchantments: sample recent parsed matches from OpenDota (STRATZ has no enchantment field)
    enchants = enchant.load(state_dir)
    turbos, turbo_days = purchases.load(state_dir, turbo.FOLDER), set()      # Turbo matches in the same answers, for a later Turbo build
    items = {key: (i, const.item_cost.get(i, 0)) for i, key in const.item_key.items()}
    enchant_new = enchant.collect(enchants, sources.get_json, also=lambda k, m: turbo_days.add(turbo.add(turbos, k, m, items)))
    enchants = enchant.prune(enchants, int(time.time()), const.current_patch_start, const.hero_skills)
    enchant_filled, enchant_failed = enchant.fill(enchants, sources.stratz, time.sleep, wait, int(time.time()))
    # Largo, Kez and Bex: STRATZ has no guides of them. In time for the next run, which reads the matches again
    rare = new_heroes.without_guides({r["hero_id"] for r in hero_pos}, matches)
    new_hero_matches = new_heroes.collect(matches, enchants, rare, sources.stratz, time.sleep, wait)
    draft.save_matches(matches, state_dir)
    enchant.save(enchants, state_dir)
    turbo_days |= turbo.positions(turbos, enchants) | turbo.prune(turbos, int(time.time()), const.current_patch_start)
    purchases.save(turbos, state_dir, turbo_days - {None}, turbo.FOLDER)
    neutral_text = sources.get_text(sources.NEUTRAL_ITEMS_URL)
    tiers = draft.neutral_tiers(neutral_text)
    if tiers:   # keep the last published neutral.csv if Valve's file cannot be read
        run.write_csv(os.path.join(out_dir, "neutral.csv"), draft.neutral_rows(matches, const, tiers)
                      + enchant.rows(enchants, const, enchant.tier_starts(neutral_text), enchant.offered(neutral_text)))
    for name, rows in zip(("talent_vs_draft", "skill_vs_draft", "skill_order"), draft.choice_rows(matches, const)):
        run.write_csv(os.path.join(out_dir, f"{name}.csv"), rows)
    for name, rows in timings.tables(matches, details, const, state_dir).items():   # step 3: timing tables
        if rows:
            run.write_csv(os.path.join(out_dir, f"{name}.csv"), rows)
    hero_files.write(out_dir, run.BRACKETS, plan.from_state(state_dir, matches, const, item_rows),
                     matchups.fits(matchups.load_facts(state_dir), matches, const))

    report_path = os.path.join(out_dir, "last_run.json")
    report = json.load(open(report_path, encoding="utf-8")) if os.path.exists(report_path) else {}
    # Weekly: per-minute hero curves and lane results (about 60 requests). Kept in data/state,
    # because the main run rebuilds data/out from scratch.
    meta = curves.load_meta(state_dir)
    if curves.due(meta.get("collected_utc")):
        curve_rows, lane_rows, curve_failed = curves.collect(sorted({r["hero_id"] for r in hero_pos}), sources.stratz, time.sleep, wait)
        if curve_rows:
            run.write_csv(os.path.join(state_dir, "hero_curves.csv"), curve_rows)
        if lane_rows:
            run.write_csv(os.path.join(state_dir, "lane_outcome.csv"), lane_rows)
        meta = {"curve_rows": len(curve_rows), "lane_rows": len(lane_rows), "failed": curve_failed,
                "collected_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) if curve_rows and lane_rows
                else meta.get("collected_utc")}
        curves.save_meta(meta, state_dir)
    # Weekly: item completion time vs win rate (STRATZ itemFullPurchase), all ranks + 4 rank groups,
    # about 130 requests. ranked=False marks a download from before rank groups, so it is redone now.
    tmeta = meta.get("item_timing") or {}
    if curves.due(tmeta.get("collected_utc")) or not tmeta.get("ranked"):
        t_rows, t_failed = curves.collect_timing(sorted({r["hero_id"] for r in hero_pos}), sources.stratz, time.sleep, wait,
                                                 run.BRACKETS)
        if t_rows:
            run.write_csv(os.path.join(state_dir, "item_timing.csv"), t_rows)
        meta["item_timing"] = {"rows": len(t_rows), "failed": t_failed, "ranked": bool(t_rows),
                               "collected_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) if t_rows else tmeta.get("collected_utc")}
        curves.save_meta(meta, state_dir)
    report.update({"curves_" + k: v for k, v in meta.items()})
    # Liquipedia is read once per major patch by .github/workflows/liquipedia.yml (liquipedia_run.py)
    report.update({"enchant_matches_stored": len(enchants), "enchant_matches_new": enchant_new,
                   "enchant_modes_known": sum("tb" in m for m in enchants.values()),
                   "enchant_history_matches": sum(any(len(p) > 5 and p[5] for p in m["p"]) for m in enchants.values()),
                   "skill_order_matches": sum(any(len(p) > 6 for p in m["p"]) for m in enchants.values()),
                   "heroes_without_guides": sorted(const.hero_name.get(h, str(h)) for h in rare), "new_hero_matches_added": new_hero_matches,
                   "turbo_matches_stored": turbo.count(turbos),
                   "enchant_filled": enchant_filled, "enchant_fill_failed": enchant_failed,
                   "guide_matches_stored": len(matches), "guide_matches_new": max(len(matches) - before, 0),
                   "purchases_stored": purchases.count(buys), "purchases_missing": len(purchases.missing(matches, buys)),
                   "purchases_with_start": purchases.count_starts(buys), "purchases_added": buys_added, "purchases_failed": buys_failed,
                   "guide_heroes_failed": failed, "match_details_stored": len(details),
                   "match_details_missing": len(match_details.missing(matches, details)),
                   "match_details_added": details_added, "match_details_failed": details_failed, "matches_collected_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(json.dumps({k: report[k] for k in ("guide_matches_stored", "guide_matches_new", "guide_heroes_failed",
                                               "match_details_stored", "match_details_missing", "match_details_added")}))


if __name__ == "__main__":
    main()
