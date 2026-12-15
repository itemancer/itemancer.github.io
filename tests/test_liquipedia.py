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
