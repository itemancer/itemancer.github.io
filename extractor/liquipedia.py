"""Weekly copy of Liquipedia's Dota 2 pages (heroes, items, mechanics, patches) as wikitext.

Uses Liquipedia's official MediaWiki API (https://liquipedia.net/dota2/api.php), as its API terms
ask: a named User-Agent with a contact link, gzip, and at most one request every 2 seconds
(we wait 2.5). Automated reading of the web pages themselves is not allowed, so only the API is
used. One request carries up to 50 pages, so a full refresh is about 20 requests.

Content is CC-BY-SA 3.0: the site footer, FAQ and README credit Liquipedia, and every stored page
keeps its title so it can be linked back. Pages are saved to data/state/liquipedia.json.gz
({"fetched": ..., "pages": {title: {"category": ..., "text": wikitext}}}); parsing for the
knowledge layer reads from there.
"""
import gzip
import io
import json
import os
import re
import time
import urllib.parse
import urllib.request

API = "https://liquipedia.net/dota2/api.php"
USER_AGENT = "Itemancer/1.0 (https://itemancer.github.io; https://github.com/itemancer/itemancer.github.io/issues)"
WAIT = 2.5                      # seconds between requests (terms: at most 1 per 2 s)
REFRESH_DAYS = 7
CATEGORIES = ["Heroes", "Items", "Mechanics", "Patches"]
TITLES = ["Template:G"]          # game values pages use, e.g. {{G|starting gold}}
VERSION = 2                      # raise when CATEGORIES or TITLES change, to refresh before the week is up
FILE = "liquipedia.json.gz"
MAX_REQUESTS = 80               # safety stop for one run


def _get(params, opener=urllib.request.urlopen):
    url = API + "?" + urllib.parse.urlencode({**params, "format": "json", "formatversion": "2"})
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Encoding": "gzip"})
    with opener(req, timeout=60) as r:
        raw = r.read()
        if r.headers.get("Content-Encoding") == "gzip":
            raw = gzip.GzipFile(fileobj=io.BytesIO(raw)).read()
    return json.loads(raw)


def category_pages(category, get, sleep):
    """{title: wikitext} for every page in Category:<category> (main namespace), 50 per request."""
    pages, cont, n = {}, {}, 0
    while n < MAX_REQUESTS:
        sleep(WAIT)
        data = get({"action": "query", "generator": "categorymembers", "gcmtitle": f"Category:{category}",
                    "gcmnamespace": 0, "gcmlimit": 50, "prop": "revisions", "rvprop": "content", "rvslots": "main", **cont})
        n += 1
        for p in (data.get("query") or {}).get("pages") or []:
            rev = (p.get("revisions") or [{}])[0]
            text = ((rev.get("slots") or {}).get("main") or {}).get("content") or rev.get("content")
            if p.get("title") and text:
                pages[p["title"]] = text
        cont = data.get("continue") or {}
        if not cont:
            break
    return pages, n


def title_pages(titles, get, sleep):
    """{title: wikitext} for named pages (up to 50 per request)."""
    pages, n = {}, 0
    for i in range(0, len(titles), 50):
        sleep(WAIT)
        data = get({"action": "query", "titles": "|".join(titles[i:i + 50]), "prop": "revisions", "rvprop": "content", "rvslots": "main"})
        n += 1
        for p in (data.get("query") or {}).get("pages") or []:
            rev = (p.get("revisions") or [{}])[0]
            text = ((rev.get("slots") or {}).get("main") or {}).get("content") or rev.get("content")
            if p.get("title") and text:
                pages[p["title"]] = text
    return pages, n


def collect(get=_get, sleep=time.sleep, categories=CATEGORIES, titles=TITLES):
    """{"fetched", "requests", "pages": {title: {"category", "text"}}, "errors"}."""
    out, errors, requests = {}, [], 0
    for c in categories:
        try:
            pages, n = category_pages(c, get, sleep)
        except Exception as err:   # one category failing must not stop the others or the run
            errors.append(f"{c}: {str(err)[:150]}")
            continue
        requests += n
        for title, text in pages.items():
            out.setdefault(title, {"category": c, "text": text})
    if titles:
        try:
            pages, n = title_pages(titles, get, sleep)
            requests += n
            for title, text in pages.items():
                out.setdefault(title, {"category": "Named", "text": text})
        except Exception as err:
            errors.append(f"titles: {str(err)[:150]}")
    return {"fetched": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "version": VERSION, "requests": requests,
            "pages": out, "errors": errors}


def due(state_dir, now=None):
    meta = load(state_dir, meta_only=True)
    if meta.get("version", 1) < VERSION:
        return True
    try:
        last = time.mktime(time.strptime(meta.get("fetched", ""), "%Y-%m-%dT%H:%M:%SZ")) - time.timezone
    except ValueError:
        return True
    return (now or time.time()) - last > REFRESH_DAYS * 86400


def load(state_dir, meta_only=False):
    path = os.path.join(state_dir, FILE)
    if not os.path.exists(path):
        return {}
    with gzip.open(path, "rt", encoding="utf-8") as f:
        data = json.load(f)
    return {k: v for k, v in data.items() if k != "pages"} if meta_only else data


def save(data, state_dir):
    os.makedirs(state_dir, exist_ok=True)
    with gzip.open(os.path.join(state_dir, FILE), "wt", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))


def game_value(data, name):
    """A game value from Template:G (the {{G|<name>}} values pages use), as text, or None."""
    text = ((data.get("pages") or {}).get("Template:G") or {}).get("text") or ""
    import re
    m = re.search(r"\|\s*" + re.escape(name) + r"\s*=\s*([^|\n}]+)", text, re.I)
    return m.group(1).strip() if m else None


# ---------------------------------------------------------------- crawl (once per major patch)
# Read the 4 categories, mark those pages seen, then follow every link level by level: a page is
# read, and its links followed, only if it was not seen before. Resumable: progress is saved and
# the next run carries on. Pages are stored in shards (data/state/liquipedia/pages_NN.json.gz) so no
# file nears GitHub's 100 MB limit.
CRAWL_DIR = "liquipedia"
SHARD_PAGES = 3000
SKIP_NS = {"file", "image", "media", "category", "template", "help", "liquipedia", "user", "user talk", "talk",
           "special", "wikipedia", "w", "mw", "module", "property", "data", "commons", "wiktionary"}
LINK = re.compile(r"\[\[([^\]|#{}<>]+)|\{\{\s*(?:Main|See also|Further)\s*\|([^}|#]+)", re.I)


def norm(title):
    t = re.sub(r"[_\s]+", " ", title).strip()
    return t[:1].upper() + t[1:] if t else ""


def links(text):
    """Main-namespace page titles linked from wikitext ([[X]], {{Main|X}}), without other namespaces."""
    out = set()
    for m in LINK.finditer(text or ""):
        t = norm(m.group(1) or m.group(2) or "")
        if not t or "::" in t or t.startswith(":"):
            continue
        prefix = t.split(":", 1)[0] if ":" in t else ""
        if prefix.lower() in SKIP_NS or re.fullmatch(r"[a-z]{2}(-[a-z]+)?", m.group(0)[2:2 + len(prefix)] or "-"):
            continue                                   # other namespaces and language links ([[de:...]])
        out.add(t)
    return out


def fetch_titles(titles, get, sleep):
    """One request for up to 50 titles, redirects followed. Returns (pages {title: text}, seen titles)."""
    sleep(WAIT)
    data = get({"action": "query", "titles": "|".join(titles), "redirects": 1, "prop": "revisions",
                "rvprop": "content", "rvslots": "main"})
    q = data.get("query") or {}
    seen = set(titles)
    for k in ("normalized", "redirects"):
        for r in q.get(k) or []:
            seen.update([norm(r.get("from", "")), norm(r.get("to", ""))])
    pages = {}
    for p in q.get("pages") or []:
        seen.add(p.get("title", ""))
        rev = (p.get("revisions") or [{}])[0]
        text = ((rev.get("slots") or {}).get("main") or {}).get("content") or rev.get("content")
        if p.get("title") and text and p.get("ns", 0) == 0:
            pages[p["title"]] = text
    return pages, seen


def crawl_step(state, get, sleep, deadline, now=time.time):
    """Advance a crawl until done or the deadline. state: {"seen": set, "frontier": [titles], "level": n,
    "pages": {title: {"category", "text", "level"}}, "levels": {n: pages added}, "requests": n}."""
    while state["frontier"] and now() < deadline:
        batch, state["frontier"] = state["frontier"][:50], state["frontier"][50:]
        try:
            pages, seen = fetch_titles(batch, get, sleep)
        except Exception as err:
            state["frontier"] = batch + state["frontier"]   # try again next run
            state.setdefault("errors", []).append(str(err)[:150])
            if len(state["errors"]) >= 5:
                break
            continue
        state["requests"] += 1
        state["seen"].update(seen)
        lvl = state["level"]
        for t, text in pages.items():
            if t in state["pages"]:
                continue
            state["pages"][t] = {"category": "Linked", "text": text, "level": lvl}
            state["levels"][str(lvl)] = state["levels"].get(str(lvl), 0) + 1
            state.setdefault("next", set()).update(links(text) - state["seen"])
        if not state["frontier"] and state.get("next"):       # this level done: the next one starts
            state["next"] -= state["seen"]
            state["frontier"], state["next"], state["level"] = sorted(state["next"]), set(), lvl + 1
            state["seen"].update(state["frontier"])            # queued pages count as seen
    state["done"] = not state["frontier"] and not state.get("next")
    return state


def start_crawl(category_data):
    """Crawl state after the 4 categories: those pages are seen; level 1 = their links not seen."""
    pages = {t: {**v, "level": 0} for t, v in category_data["pages"].items()}
    seen = set(pages)
    first = set()
    for v in pages.values():
        first |= links(v["text"])
    first -= seen
    seen |= first
    return {"seen": seen, "frontier": sorted(first), "level": 1, "pages": pages, "levels": {"0": len(pages)},
            "requests": category_data.get("requests", 0), "next": set(), "errors": list(category_data.get("errors") or [])}


def save_crawl(state, state_dir, patch):
    d = os.path.join(state_dir, CRAWL_DIR)
    os.makedirs(d, exist_ok=True)
    for f in os.listdir(d):
        if f.startswith("pages_"):
            os.remove(os.path.join(d, f))
    titles = sorted(state["pages"])
    for n in range(0, len(titles), SHARD_PAGES):
        with gzip.open(os.path.join(d, f"pages_{n // SHARD_PAGES:02d}.json.gz"), "wt", encoding="utf-8") as f:
            json.dump({t: state["pages"][t] for t in titles[n:n + SHARD_PAGES]}, f, separators=(",", ":"))
    meta = {"patch": patch, "done": state.get("done", False),
            "starting_gold": game_value({"pages": state["pages"]}, "starting gold"), "level": state["level"], "levels": state["levels"],
            "pages": len(titles), "requests": state["requests"], "errors": state.get("errors", [])[-5:],
            "updated": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    with gzip.open(os.path.join(d, "progress.json.gz"), "wt", encoding="utf-8") as f:
        json.dump({"seen": sorted(state["seen"]), "frontier": state["frontier"], "next": sorted(state.get("next") or [])}, f)
    with open(os.path.join(d, "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=2)
    return meta


def load_crawl(state_dir):
    d = os.path.join(state_dir, CRAWL_DIR)
    try:
        with open(os.path.join(d, "meta.json"), encoding="utf-8") as f:
            meta = json.load(f)
        with gzip.open(os.path.join(d, "progress.json.gz"), "rt", encoding="utf-8") as f:
            prog = json.load(f)
    except (OSError, ValueError):
        return None, None
    pages = {}
    for f in sorted(os.listdir(d)):
        if f.startswith("pages_"):
            with gzip.open(os.path.join(d, f), "rt", encoding="utf-8") as g:
                pages.update(json.load(g))
    state = {"seen": set(prog["seen"]), "frontier": prog["frontier"], "next": set(prog.get("next") or []),
             "level": meta["level"], "pages": pages, "levels": meta["levels"], "requests": meta["requests"], "errors": []}
    return meta, state


def major(patch):
    """'7.42a' -> '7.42'."""
    m = re.match(r"\d+\.\d+", str(patch or ""))
    return m.group(0) if m else ""
