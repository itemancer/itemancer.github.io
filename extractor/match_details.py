"""Extra facts per stored guide match: game length, first blood, lane results, pick/ban order.

Guide matches (draft.py) hold heroes, positions, result and items. The timing and draft-order
model needs more. New matches get these facts from the guide request itself (DETAIL_FIELDS sits
inside its match block, no extra request). Matches stored before that are filled in by the
backfill: each collect run asks for up to REQUESTS_PER_RUN x 10 of them, newest first, with 10
single-match lookups in one request (STRATZ keeps matches(ids: [...]) for admins only).

Stored per match id in state/match_details.json.gz:
  d  game length in seconds
  fb first blood time in seconds (None if STRATZ has none)
  l  lane results [top, mid, bottom], STRATZ words such as RADIANT_VICTORY, TIE, DIRE_STOMP
  pb picks and bans: [hero id, 1 = pick / 0 = ban, 1 = Radiant / 0 = Dire / None, pick order or None]
     (ranked bans come with no order or side)
  x  2 when STRATZ returned nothing for the match (not asked again). x = 1 markers came from a
     bug on Dec 14 2026 and are dropped on load, so those matches are asked again.
"""
import gzip
import json
import os

BATCH = 10                 # single-match lookups per request
REQUESTS_PER_RUN = 100     # 1,000 matches per run (about 5 min); 23k stored matches take about 2 days
DETAIL_FIELDS = ("durationSeconds firstBloodTime topLaneOutcome midLaneOutcome bottomLaneOutcome "
                 "pickBans { isPick heroId bannedHeroId order isRadiant }")
FILE = "match_details.json.gz"


def query(ids):
    return "{ " + " ".join("m%d: match(id: %d) { id %s }" % (n, int(i), DETAIL_FIELDS) for n, i in enumerate(ids)) + " }"


def from_guides(hero_stats, details):
    """Details of every match in one guide answer (draft.guide_queries with DETAIL_FIELDS)."""
    for guide_lists in (hero_stats or {}).values():
        for guide_list in guide_lists or []:
            for g in guide_list.get("guides") or []:
                m = g.get("match") or {}
                if m.get("id") and "durationSeconds" in m:
                    details[str(m["id"])] = parse(m)


def parse(m):
    pb = sorted(m.get("pickBans") or [], key=lambda p: (p.get("isPick") is True, p.get("order") if p.get("order") is not None else 99))
    return {
        "d": m.get("durationSeconds"),
        "fb": m.get("firstBloodTime"),
        "l": [m.get("topLaneOutcome"), m.get("midLaneOutcome"), m.get("bottomLaneOutcome")],
        "pb": [[p.get("heroId") or p.get("bannedHeroId"), 1 if p.get("isPick") else 0,
                None if p.get("isRadiant") is None else int(bool(p["isRadiant"])), p.get("order")]
               for p in pb if p.get("heroId") or p.get("bannedHeroId")],
    }


def missing(matches, details):
    """Stored match ids without details, newest first, as text. draft.load_matches keys
    matches by number; details are keyed by text (JSON keys), so compare as text."""
    return [str(k) for k in sorted((k for k in matches if str(k) not in details), key=lambda k: -matches[k].get("t", 0))]


def collect(matches, details, stratz, sleep, wait, requests=REQUESTS_PER_RUN):
    """Fill details for up to requests x BATCH matches. Returns (added, failed requests)."""
    todo, added, failed = missing(matches, details), 0, 0
    for start in range(0, min(len(todo), requests * BATCH), BATCH):
        ids = todo[start:start + BATCH]
        sleep(wait * 2)   # each request is 10 lookups: go slower than the guide requests
        try:
            got = {str(m["id"]): parse(m) for m in stratz(query(ids)).values() if m and m.get("id")}
        except RuntimeError as err:
            failed += 1
            print(f"  match details failed: {str(err)[:120]}")
            if failed >= 3:      # rate limit or a STRATZ outage: try again next run
                break
            continue
        for k in ids:
            details[k] = got.get(k) or {"x": 2}
            added += k in got
    return added, failed


def prune(details, matches):
    """Keep details only for matches that are still stored (ids compared as text)."""
    kept = {str(k) for k in matches}
    return {k: v for k, v in details.items() if k in kept}


def load(state_dir):
    path = os.path.join(state_dir, FILE)
    if not os.path.exists(path):
        return {}
    with gzip.open(path, "rt", encoding="utf-8") as f:
        return {k: v for k, v in json.load(f).items() if v.get("x") != 1}


def save(details, state_dir):
    os.makedirs(state_dir, exist_ok=True)
    with gzip.open(os.path.join(state_dir, FILE), "wt", encoding="utf-8") as f:
        json.dump(details, f, separators=(",", ":"))
