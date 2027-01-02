#!/usr/bin/env python3
"""New build data against the data that is online now, before it is published (extract.yml, collect.yml).
  python3 tools/check_data.py <old out folder> <new out folder>      exit code 1 = something is wrong, the old data stays
Catches what went wrong before: tables that come back empty, 70,273,031 minutes, three talents in one level, and code
changes that turn many builds around at once. A new patch changes builds on purpose, so then only the plain checks run.
By hand after a change to extractor/: the same command on two folders shows how many builds moved.
"""
import csv
import json
import os
import re
import sys
from collections import Counter

MANY = 5000             # games a week: enough for steady numbers
SOME = 1000             # enough for a build: on the first day of a new STRATZ week a whole hero can come without items
FEWER_ROWS = 0.6        # a table may not lose more than 40% of its rows from one run to the next
MOVED = 0.25            # builds whose core items are mostly other ones; 5 days apart it was 0 of 234 (Dec 25 and 30, 2026)
WIN_MOVED = 0.05        # win rate of a well-played hero and position from one run to the next
LAST_MINUTE = 90


def rows(folder, name):
    try:
        with open(os.path.join(folder, name), encoding="utf-8", newline="") as f:
            return list(csv.DictReader(f))
    except OSError:
        return []


def names(core):
    return {re.sub(r" \(\d+m\)$", "", x) for x in core.split(" > ") if x}


def plain(new):
    """What must be true for any data"""
    bad, build = [], rows(new, "build.csv")
    heroes = {r["hero"] for r in rows(new, "hero_pos.csv") if r["pos"] in "12345" and r["pos"]}
    if len(heroes) < 120:
        bad.append(f"only {len(heroes)} heroes have a position")
    if len(build) < 300:
        bad.append(f"only {len(build)} builds")
    late = [f"{r['hero']} {r['pos']}" for r in build if any(int(m) > LAST_MINUTE for m in re.findall(r"\((\d+)m\)", r["core_items"]))]
    if late:
        bad.append(f"items after minute {LAST_MINUTE}: {', '.join(late[:5])}")
    known = [float(r["win_rate"]) for r in build if float(r["games"] or 0) >= MANY]
    if known and not (0.47 <= sum(known) / len(known) <= 0.53 and min(known) > 0.3 and max(known) < 0.7):
        bad.append(f"win rates look wrong: {min(known):.2f} to {max(known):.2f}, on average {sum(known) / len(known):.3f}")
    three = [k for k, n in Counter((r["hero"], r["pos"], r["tier"]) for r in rows(new, "talent.csv")).items() if n > 2]
    if three:
        bad.append(f"more than two talents in one level: {three[:3]}")
    for column, least in (("starting_items", 0.9), ("skill_priority", 0.9), ("talents", 0.9), ("core_items", 0.9)):
        have = sum(bool(r[column]) for r in build)
        if have < least * len(build):
            bad.append(f"{column}: only {have} of {len(build)} builds have any")
    return bad


def against(old, new):
    """What may not change much from one run to the next, in the same patch"""
    bad = []
    for name in sorted(f for f in os.listdir(old) if f.endswith(".csv")):
        a, b = len(rows(old, name)), len(rows(new, name))
        if a >= 20 and b < FEWER_ROWS * a:
            bad.append(f"{name}: {b:,} rows, it was {a:,}")
    before = {(r["hero"], r["pos"]): r for r in rows(old, "build.csv")}
    pairs = [(before[k], r) for r in rows(new, "build.csv") if (k := (r["hero"], r["pos"])) in before and min(float(r["games"] or 0), float(before[k]["games"] or 0)) >= MANY]
    moved = [f"{b['hero']} {b['pos']}" for a, b in pairs if (x := names(a["core_items"])) and len(x & names(b["core_items"])) < len(x) / 2]
    wins = [f"{b['hero']} {b['pos']}" for a, b in pairs if abs(float(a["win_rate"]) - float(b["win_rate"])) > WIN_MOVED]
    print(f"{len(pairs)} well-played builds compared: {len(moved)} have mostly other core items, {len(wins)} moved more than {WIN_MOVED:.0%} in win rate")
    empty = [f"{r['hero']} {r['pos']}" for r in rows(new, "build.csv") if (r["hero"], r["pos"]) in before and float(r["games"] or 0) >= SOME
             and len(names(before[r["hero"], r["pos"]]["core_items"])) >= 3 > len(names(r["core_items"]))]
    if empty:
        bad.append(f"{len(empty)} builds lost their items: {', '.join(empty[:5])}")
    if len(moved) > MOVED * len(pairs):
        bad.append(f"{len(moved)} of {len(pairs)} builds have mostly other core items, for example {', '.join(moved[:5])}")
    if len(wins) > 0.1 * len(pairs):
        bad.append(f"{len(wins)} of {len(pairs)} win rates moved more than {WIN_MOVED:.0%}, for example {', '.join(wins[:5])}")
    return bad


def patch(folder):
    try:
        with open(os.path.join(folder, "last_run.json"), encoding="utf-8") as f:
            return json.load(f).get("patch")
    except (OSError, ValueError):
        return None


def main(old, new):
    bad = plain(new)
    if not os.path.isdir(old) or not rows(old, "build.csv"):
        print("No data to compare with: only the plain checks")
    elif patch(old) != patch(new):
        print(f"New patch ({patch(old)} -> {patch(new)}): builds change on purpose, only the plain checks")
    else:
        bad += against(old, new)
    for x in bad:
        print(f"::error::New data not published: {x}")
    if not bad:
        print("The new data is fine")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(*sys.argv[1:3]))
