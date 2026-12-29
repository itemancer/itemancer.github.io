"""Matches with heroes that STRATZ's guide list never has: Largo, Kez and Bex in December 2026, the newest three.

Not one of 61,759 guide matches had one of them, so their recommended builds had no matches to learn from. STRATZ does
answer when it is asked for a match by its number, and enchant.py already knows such numbers from OpenDota (with the
positions, a day later). So those matches are asked for one by one and join the guide matches. A hero leaves this list
by itself as soon as STRATZ has guides for it.
"""
import draft
import enchant

BATCH = 5
REQUESTS = 30        # 150 matches a run; about 400 new ones a day
FIELDS = ("id gameMode startDateTime players { heroId position isRadiant isVictory "
          + " ".join(f"item{i}Id" for i in range(6)) + " neutral0Id }")
MODE = "ALL_PICK_RANKED"      # ranked and unranked All Pick; no Turbo, no Ability Draft


def without_guides(heroes, matches):
    return set(heroes) - {h for m in matches.values() for h in m.get("g") or []}


def missing(matches, enchants, heroes):
    """Match numbers to ask for, newest first. n = asked before and not usable."""
    return sorted((k for k, m in enchants.items() if m.get("tb") == 0 and m.get("x") == enchant.LOOKED and not m.get("n")
                   and int(k) not in matches and any(p[0] in heroes for p in m["p"])
                   and len(m["p"]) == 10 and all(p[4] for p in m["p"])), key=lambda k: -enchants[k]["t"])


def collect(matches, enchants, heroes, stratz, sleep, wait, requests=REQUESTS):
    """Add the matches to the guide matches. Returns how many were added."""
    added, todo = 0, missing(matches, enchants, heroes)[:requests * BATCH]
    for start in range(0, len(todo), BATCH):
        ids = todo[start:start + BATCH]
        sleep(wait)
        try:
            answer = stratz("{ " + " ".join(f"m{n}: match(id: {int(k)}) {{ {FIELDS} }}" for n, k in enumerate(ids)) + " }")
        except RuntimeError as err:
            print(f"  matches of new heroes failed: {str(err)[:120]}")
            break                      # the next run asks again
        good = [m for m in answer.values() if m and m.get("gameMode") == MODE]
        got = draft.parse_guides({"new": [{"guides": [{"match": m} for m in good]}]})
        draft.merge(matches, got)
        added += len(got)
        for k in ids:
            if int(k) not in got:
                enchants[k]["n"] = 1
    return added
