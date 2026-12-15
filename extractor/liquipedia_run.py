"""Read Liquipedia once per major patch (7.42, 7.43, ...): the 4 categories, then every linked page
not seen before that belongs to one of those categories (or a sub-category), level by level (liquipedia.py). Resumes where the last run stopped.

Run by .github/workflows/liquipedia.yml every day; it does nothing unless the major patch changed
or the last crawl is unfinished. Writes data/state/liquipedia/ and prints a summary line.
"""
import json
import os
import sys
import time

sys.path.insert(0, os.path.dirname(__file__))
import liquipedia  # noqa: E402

DATA = os.environ.get("DATA_DIR", "data")
MINUTES = float(os.environ.get("LIQUIPEDIA_MINUTES", "300"))


def main():
    state_dir = os.path.join(DATA, "state")
    try:
        patch = json.load(open(os.path.join(DATA, "out", "last_run.json"), encoding="utf-8")).get("patch", "")
    except (OSError, ValueError):
        patch = ""
    cur = liquipedia.major(patch)
    meta, state = liquipedia.load_crawl(state_dir)
    if meta and meta.get("patch") == cur and meta.get("done") and os.environ.get("FORCE") != "1":
        print(f"Liquipedia already read for patch {cur}: nothing to do.")
        return write_output(False)
    if not meta or meta.get("patch") != cur or os.environ.get("FORCE") == "1":
        print(f"New major patch {cur or '?'}: reading the categories first.")
        cats = liquipedia.collect()
        allowed = liquipedia.allowed_categories(liquipedia._get, time.sleep)
        print(f"{len(allowed)} categories count as main (the 4 and their sub-categories)")
        state = liquipedia.start_crawl(cats, allowed)
    deadline = time.time() + MINUTES * 60
    state = liquipedia.crawl_step(state, liquipedia._get, time.sleep, deadline)
    meta = liquipedia.save_crawl(state, state_dir, cur)
    old = os.path.join(state_dir, liquipedia.FILE)       # the weekly single-file copy this replaces
    if os.path.exists(old):
        os.remove(old)
    print("Liquipedia:", json.dumps(meta))
    return write_output(True)


def write_output(changed):
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a") as f:
            f.write(f"changed={'true' if changed else 'false'}\n")


if __name__ == "__main__":
    main()
