import os
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "extractor"))

import liquipedia as L  # noqa: E402


def page(title, text):
    return {"title": title, "revisions": [{"slots": {"main": {"content": text}}}]}


class LiquipediaTests(unittest.TestCase):
    def test_collect_follows_continue_and_waits(self):
        calls, waits = [], []

        def get(params):
            calls.append(params)
            if params["gcmtitle"] == "Category:Items" and "gcmcontinue" not in params:
                return {"query": {"pages": [page("Blink Dagger", "{{Infobox item|cost=2250}}")]}, "continue": {"gcmcontinue": "x", "continue": "-||"}}
            if params["gcmtitle"] == "Category:Items":
                return {"query": {"pages": [page("Butterfly", "evasion"), {"title": "Empty"}]}}
            if params["gcmtitle"] == "Category:Mechanics":
                raise RuntimeError("HTTP 429")
            return {"query": {"pages": [page("Gold", "Starting gold 600")]}}
        out = L.collect(get, waits.append, ["Items", "Mechanics", "Patches"], titles=[])
        self.assertEqual(sorted(out["pages"]), ["Blink Dagger", "Butterfly", "Gold"])
        self.assertEqual(out["pages"]["Butterfly"]["category"], "Items")
        self.assertEqual(out["requests"], 3)
        self.assertEqual(out["errors"], ["Mechanics: HTTP 429"])
        self.assertTrue(all(w >= 2.0 for w in waits))                      # at most 1 request per 2 s
        self.assertEqual(calls[1]["gcmcontinue"], "x")
        self.assertTrue(all(c["action"] == "query" for c in calls))        # API only, never page HTML

    def test_named_titles_and_game_value(self):
        def get(params):
            if "titles" in params:
                return {"query": {"pages": [page("Template:G", "{{#switch:{{{1}}}\n| starting gold = 600\n| base gpm = 90\n}}")]}}
            return {"query": {"pages": []}}
        out = L.collect(get, lambda s: None, ["Items"], titles=["Template:G"])
        self.assertEqual(out["pages"]["Template:G"]["category"], "Named")
        self.assertEqual(L.game_value(out, "starting gold"), "600")
        self.assertIsNone(L.game_value(out, "nothing"))

    def test_older_copy_is_refreshed_early(self):
        with tempfile.TemporaryDirectory() as d:
            L.save({"fetched": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "version": L.VERSION - 1, "pages": {}}, d)
            self.assertTrue(L.due(d))

    def test_save_load_due(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertTrue(L.due(d))
            L.save({"fetched": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "version": L.VERSION, "pages": {"Gold": {"text": "x"}}}, d)
            self.assertFalse(L.due(d))
            self.assertTrue(L.due(d, now=time.time() + 8 * 86400))
            self.assertNotIn("pages", L.load(d, meta_only=True))

    def test_user_agent_names_the_app(self):
        self.assertIn("itemancer", L.USER_AGENT.lower())
        self.assertIn("http", L.USER_AGENT)


if __name__ == "__main__":
    unittest.main()


class CrawlTests(unittest.TestCase):
    WIKI = {"Spell Block": "Linken's [[Roshan]] and [[Spell Block|again]] [[File:x.png]] [[Category:Mechanics]] [[de:Zauber]]",
            "Roshan": "drops [[Aegis of the Immortal]] {{Main|Roshan Pit}}",
            "Aegis of the Immortal": "see [[Roshan]]", "Roshan Pit": "deep [[Lion]]"}

    def get(self, params):
        self.calls.append(params["titles"].split("|"))
        return {"query": {"pages": [page(t, self.WIKI[t]) if t in self.WIKI else {"title": t, "missing": True}
                                    for t in params["titles"].split("|")]}}

    def setUp(self):
        self.calls = []

    def test_links_filter(self):
        self.assertEqual(L.links(self.WIKI["Spell Block"]), {"Roshan", "Spell Block"})
        self.assertEqual(L.links("{{Main|Roshan_Pit}} [[talent]]"), {"Roshan Pit", "Talent"})

    def test_seen_after_categories_then_levels(self):
        cats = {"pages": {"Lion": {"category": "Heroes", "text": "[[Spell Block]] [[Lion]] [[Blink Dagger]]"},
                          "Blink Dagger": {"category": "Items", "text": "[[Spell Block]]"}}, "requests": 2}
        st = L.start_crawl(cats, max_level=9)
        self.assertEqual(st["frontier"], ["Spell Block"])                     # category pages are already seen
        st = L.crawl_step(st, self.get, lambda s: None, time.time() + 60)
        self.assertTrue(st["done"])
        self.assertEqual(st["pages"]["Spell Block"]["level"], 1)
        self.assertEqual(st["pages"]["Roshan"]["level"], 2)
        self.assertEqual({st["pages"]["Aegis of the Immortal"]["level"], st["pages"]["Roshan Pit"]["level"]}, {3})
        flat = [t for c in self.calls for t in c]
        self.assertEqual(len(flat), len(set(flat)))                           # every page read once
        self.assertNotIn("Lion", flat)                                        # seen in a category: never read again

    def test_resume_after_deadline(self):
        cats = {"pages": {"Lion": {"category": "Heroes", "text": "[[Spell Block]]"}}}
        st = L.crawl_step(L.start_crawl(cats, max_level=9), self.get, lambda s: None, deadline=0)   # out of time at once
        self.assertFalse(st["done"])
        with tempfile.TemporaryDirectory() as d:
            L.save_crawl(st, d, "7.42")
            meta, st2 = L.load_crawl(d)
            st2["max_level"] = 9
            self.assertEqual((meta["patch"], meta["done"]), ("7.42", False))
            st2 = L.crawl_step(st2, self.get, lambda s: None, time.time() + 60)
            self.assertTrue(st2["done"])
            self.assertIn("Roshan Pit", st2["pages"])

    def test_only_pages_in_the_main_categories_are_kept_and_followed(self):
        wiki = {"Spell Block": ("[[The International 2026]] [[Roshan]]", ["Mechanics"]),
                "The International 2026": ("[[Team Liquid]]", ["Tournaments"]),
                "Roshan": ("[[Aegis of the Immortal]]", ["Neutral Creeps"]),
                "Aegis of the Immortal": ("x", ["Items"])}

        def get(params):
            if params.get("list") == "categorymembers":
                return {"query": {"categorymembers": [{"title": "Category:Neutral Creeps"}] if params["cmtitle"] == "Category:Mechanics" else []}}
            ts = params["titles"].split("|")
            self.calls.append(ts)
            return {"query": {"pages": [{**page(t, wiki[t][0]), "categories": [{"title": "Category:" + c} for c in wiki[t][1]]}
                                        if t in wiki else {"title": t, "missing": True} for t in ts]}}
        allowed = L.allowed_categories(get, lambda s: None)
        self.assertIn("Neutral Creeps", allowed)                                 # sub-category of Mechanics
        cats = {"pages": {"Lion": {"category": "Heroes", "text": "[[Spell Block]]"}}}
        st = L.crawl_step(L.start_crawl(cats, allowed, max_level=9), get, lambda s: None, time.time() + 60)
        self.assertTrue(st["done"])
        self.assertEqual(sorted(st["pages"]), ["Aegis of the Immortal", "Lion", "Roshan", "Spell Block"])
        self.assertEqual(st["skipped"], 1)                                       # the tournament: read, dropped
        self.assertNotIn("Team Liquid", [t for c in self.calls for t in c])     # and never followed

    def test_default_is_one_level_from_the_main_pages(self):
        cats = {"pages": {"Lion": {"category": "Heroes", "text": "[[Spell Block]] [[Lion]]"},
                          "Dispel": {"category": "Mechanics", "text": "[[Roshan]]"}}}
        st = L.crawl_step(L.start_crawl(cats), self.get, lambda s: None, time.time() + 60)
        self.assertTrue(st["done"])
        self.assertEqual(sorted(st["pages"]), ["Dispel", "Lion", "Roshan", "Spell Block"])   # level 1, no filter
        self.assertNotIn("Aegis of the Immortal", st["pages"])                                 # level 2: not read
        self.assertEqual(max(p["level"] for p in st["pages"].values()), 1)

    def test_starting_gold_from_the_changelog(self):
        pages = {"Gold/Changelogs": {"text": "==7.09==\n* Reduced starting gold from 625 to 600.\n==6.79==\n* Starting gold increased from 603 to 625."}}
        self.assertEqual(L.starting_gold(pages), 600)
        self.assertIsNone(L.starting_gold({}))

    def test_major(self):
        self.assertEqual([L.major("7.42a"), L.major("7.43"), L.major("")], ["7.42", "7.43", ""])
