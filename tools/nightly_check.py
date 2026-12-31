#!/usr/bin/env python3
"""The nightly check of the real site (.github/workflows/nightly.yml): clicks, every hero, a made-up live game,
fresh data, outside services. Changes nothing on the site. Writes the result for the 1 AM message:
  python3 tools/nightly_check.py result.json        SITE=<address> checks another copy
ENGINES="webkit firefox" also runs the browser checks in Safari's engine and in Firefox (Playwright must have them).
  python3 tools/nightly_check.py --before-publish   only the browser checks, in the browser ENGINE; exit code 1 stops the publish (pages.yml)
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request

SITE = os.environ.get("SITE", "https://itemancer.github.io/")
RELAY = "https://dota2-live-relay.dota2-live.workers.dev"
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BROWSER = {"Buttons, tabs and links": "clicks.js", "Every hero": "heroes.js", "Made-up live game": "live-game.js", "Game screen": "game-screen.js", "Event screen": "event-screen.js", "Spanish and Russian": "lang.js", "Counter and feedback": "count.js"}
ENGINES = {"webkit": "Safari", "firefox": "Firefox"}
MAX_HOURS = 14          # the main data run is every 6 hours
MIN_MATCHES = 1000      # a full day; normal is about 2,500 to 3,000
WAIT = int(os.environ.get("WAIT", 30))


def lines(text):
    """[(passed, name)] from the "ok   name" and "FAIL name" lines of a check"""
    return [(m[1] == "ok", m[2].strip()[:200]) for m in re.finditer(r"^(ok|FAIL)\s+(.+)$", text, re.M)]


def browser(script, engine="chromium"):
    """Run one browser check. A failed one runs once more: a slow network is no bug."""
    for again in (True, False):
        try:
            p = subprocess.run(["node", os.path.join(HERE, "tests", "browser", script)], capture_output=True, text=True,
                               timeout=600, env={**os.environ, "SITE": SITE, "ENGINE": engine})
            out = lines(p.stdout)
            if p.returncode and all(ok for ok, _ in out):
                said = p.stderr.strip().splitlines() or ["no message"]
                out.append((False, f"{script} stopped: {next((x for x in said if 'Error' in x), said[-1]).strip()[:200]}"))
        except subprocess.TimeoutExpired:
            out = [(False, f"{script} took over 10 minutes")]
        if out and all(ok for ok, _ in out) or not again:
            return out or [(False, f"{script} checked nothing")]
        time.sleep(WAIT)


def get(url):
    """(status, text). Three tries; 0 = no answer"""
    for left in (2, 1, 0):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "itemancer-nightly-check"}), timeout=30) as r:
                return r.status, r.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as err:
            if err.code < 500 and err.code != 429 or not left:
                return err.code, err.read().decode("utf-8", "replace")
        except OSError:
            if not left:
                return 0, ""
        time.sleep(WAIT / 3)


def data(volume):
    """volume = the answer of tools/data_volume.py. The newest full day still fills in, so it is not judged."""
    hours, days = volume["hours_since_data_update"], volume["matches_per_day_last_3_full_days"]
    old = {d: n for d, n in sorted(days.items())[:-1] if d > volume["oldest_match"]}      # a new patch starts at zero
    return [(hours <= MAX_HOURS, f"the builds were updated {hours:.0f} hours ago"),
            (all(n >= MIN_MATCHES for n in old.values()), "new matches a day: " + (", ".join(f"{d}: {n:,}" for d, n in old.items()) or "a new patch just started"))]


def fresh():
    try:
        p = subprocess.run([sys.executable, os.path.join(HERE, "tools", "data_volume.py")], capture_output=True, text=True, timeout=300)
        return data(json.loads(p.stdout))
    except (ValueError, KeyError, subprocess.TimeoutExpired) as err:
        return [(False, f"the data could not be counted ({type(err).__name__})")]


def services():
    status, text = get(SITE + "data/last_run.json")
    run = json.loads(text) if status == 200 else {"stratz_error": f"no data file on the site ({status})"}
    health, relay, code = get("https://api.opendota.com/api/health")[0], get(RELAY + "/")[0], get(RELAY + "/state/AAAAAAAA")[0]
    return [(not run.get("stratz_error"), "STRATZ answered at the last data run" + (f": {str(run['stratz_error'])[:150]}" if run.get("stratz_error") else "")),
            (health == 200, "OpenDota answers" + ("" if health == 200 else f": {health or 'no answer'}")),
            (relay == 200 and code == 404, "the Live connection answers" + ("" if relay == 200 and code == 404 else f": {relay or 'no answer'}, {code or 'no answer'}"))]


def before_publish():
    """One browser (ENGINE, Chrome if not said), on the copy at SITE. True when nothing failed."""
    engine = os.environ.get("ENGINE", "chromium")
    bad = [f"{name}: {what}" for name, script in BROWSER.items() for ok, what in browser(script, engine) if not ok]
    print("\n".join(f"::error::{x}" for x in bad) or "The page is fine")
    return not bad


def main(path):
    groups = {name: browser(script) for name, script in BROWSER.items()}
    for engine in os.environ.get("ENGINES", "").split():
        groups[ENGINES[engine]] = [x for script in BROWSER.values() for x in browser(script, engine)]
    groups["Fresh data"], groups["Outside services"] = fresh(), services()
    every = [x for g in groups.values() for x in g]
    result = {"checked_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "site": SITE, "checks": len(every),
              "problems": [f"{g}: {name}" for g, l in groups.items() for ok, name in l if not ok],
              "groups": {g: f"{sum(ok for ok, _ in l)} of {len(l)}" for g, l in groups.items()}}
    with open(path, "w", encoding="utf-8") as f:
        json.dump(result, f, indent=1, ensure_ascii=False)
    print(json.dumps(result, indent=1, ensure_ascii=False))


if __name__ == "__main__":
    if sys.argv[1:] == ["--before-publish"]:
        sys.exit(not before_publish())
    main(sys.argv[1] if len(sys.argv) > 1 else "nightly.json")
