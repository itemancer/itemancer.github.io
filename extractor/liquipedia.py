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
