"""Every bug has a check (tests/bugs.txt), and the checks for bugs in the settings and workflows themselves."""
import glob
import os
import re
import socket
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def no_internet(*_a, **_k):
    raise AssertionError("a test asked the internet: use a stand-in")


socket.socket.connect = no_internet      # unittest loads all files first, so this covers every Python test (IT-048)


def read(*path):
    with open(os.path.join(HERE, *path), encoding="utf-8") as f:
        return f.read()


def flow(name):
    """A workflow without its comments, so a check never matches a comment"""
    return "\n".join(re.sub(r"\s#\s.*|^\s*#.*", "", line) for line in read(".github", "workflows", name + ".yml").split("\n"))


class BugListTests(unittest.TestCase):
    def test_every_bug_has_a_check_that_exists(self):
        rows = [[x.strip() for x in line.split(" | ")] for line in read("tests", "bugs.txt").splitlines() if line and not line.startswith("#")]
        self.assertEqual([r[0] for r in rows], [f"IT-{n:03d}" for n in range(1, len(rows) + 1)], "one line per bug, no number left out")
        files = [f for p in ("tests/*.py", "tests/*/*.js", "helper/*_test.go") for f in glob.glob(os.path.join(HERE, p))]
        code = "\n".join(read(f) for f in files).replace("\\'", "'")
        gone = []
        for number, _bug, checks in rows:
            for c in checks.split("; "):
                found = f"def test_{c}(" in code or f"func {c}(" in code or re.search(r"(check|test)\([\"'`]" + re.escape(c), code)
                if not found:
                    gone.append(f"{number}: {c}")
        self.assertEqual(gone, [], "checks that are gone or have another name now")


class SettingsTests(unittest.TestCase):
    def test_app_colors_are_resources(self):
        used = re.findall(r'_COLOR" android:(\w+)="([^"]+)"', read("android", "app", "src", "main", "AndroidManifest.xml"))
        self.assertTrue(used)
        for kind, value in used:
            self.assertEqual((kind, value[:7]), ("resource", "@color/"))
            self.assertIn(f'resValue "color", "{value[7:]}"', read("android", "app", "build.gradle"))

    def test_no_computer_files_in_git(self):
        self.assertIn("__pycache__/", read(".gitignore").splitlines())
        kept = subprocess.run(["git", "ls-files"], cwd=HERE, capture_output=True, text=True).stdout.splitlines()
        self.assertEqual([f for f in kept if "__pycache__" in f or f.endswith((".pyc", ".jks", ".keystore", ".exe"))], [])

    def test_nothing_is_published_without_its_tests(self):
        pages = flow("pages")
        deploy = pages[pages.index("\n  deploy:"):]
        self.assertRegex(deploy, r"needs: \[which, test, page\]")
        self.assertIn("needs.test.result == 'success'", deploy)
        for tests in ("tests/review/*.test.js", "tests/relay/*.test.js", "tests/live/*.test.js", "tests/photo/*.test.js", "unittest discover -s tests"):
            self.assertIn(tests, pages[:pages.index("\n  page:")])
        extract = flow("extract")
        self.assertLess(extract.index("unittest discover"), extract.index("extractor/run.py"))

    def test_the_page_is_checked_in_three_browsers_before_a_publish(self):
        self.assertIn("engine: [chromium, webkit, firefox]", flow("pages"))
        self.assertIn("nightly_check.py --before-publish", flow("pages"))

    def test_publish_waits_and_may_read_the_upload(self):
        pages = flow("pages")
        deploy = pages[pages.index("\n  deploy:"):]
        self.assertIn("actions: read", deploy)
        self.assertLess(deploy.index("upload-pages-artifact"), deploy.index("run: sleep 15"))
        self.assertLess(deploy.index("run: sleep 15"), deploy.index("uses: actions/deploy-pages"))

    def test_new_data_is_compared_before_it_goes_online(self):
        for name in ("extract", "collect"):
            self.assertLess(flow(name).index("tools/check_data.py /tmp/before data/out"), flow(name).index("tools/push_branch.sh"), name)

    def test_relay_setup_waits_and_checks_itself(self):
        relay = flow("relay")
        self.assertRegex(relay, r"for i in 1 2 3 4 5 6; do curl .* sleep 10")
        self.assertIn("wrong key was not refused", relay)

    def test_relay_keeps_its_settings(self):
        self.assertIn("\nkeep_vars = true", read("relay", "wrangler.toml"))

    def test_helper_release_looks_for_a_used_version_first(self):
        helper = flow("helper")
        self.assertLess(helper.index('gh release view "helper-v$VERSION"'), helper.index("go build"))
        self.assertIn('gh release create "helper-v$VERSION"', helper)

    def test_store_version_gets_four_numbers(self):
        step = re.search(r"RAW: .*?run: \|\n(.*?)\n      - ", read(".github", "workflows", "store.yml"), re.S).group(1)
        for raw, want in (("0.1.7", "version=0.1.7.0"), ("0.1.7.0", "version=0.1.7.0"), ("0.1", "version=0.1.0.0"), ("next", None)):
            with tempfile.NamedTemporaryFile("r") as out:
                done = subprocess.run(["bash", "-ec", step], env={**os.environ, "RAW": raw, "GITHUB_OUTPUT": out.name}, capture_output=True, text=True)
                self.assertEqual((done.returncode == 0, out.read().strip() or None), (want is not None, want), raw)

    def test_liquipedia_has_its_own_branch(self):
        text = flow("liquipedia")
        self.assertIn("git init -q -b liquipedia", text)
        self.assertNotRegex(text, r"push.*\bdata\b")

    def test_saving_the_data_is_tried_three_times(self):
        for fails, ok in ((0, True), (2, True), (3, False)):
            with tempfile.TemporaryDirectory() as d:
                with open(os.path.join(d, "git"), "w", encoding="utf-8") as f:
                    f.write(f'#!/bin/sh\necho x >> "{d}/tries"\n[ $(wc -l < "{d}/tries") -gt {fails} ]\n')
                os.chmod(os.path.join(d, "git"), 0o755)
                env = {**os.environ, "PATH": d + ":" + os.environ["PATH"], "WAIT": "0", "GH_TOKEN": "x", "GITHUB_REPOSITORY": "a/b"}
                done = subprocess.run(["bash", os.path.join(HERE, "tools", "push_branch.sh"), "data"], env=env, capture_output=True)
                self.assertEqual(done.returncode == 0, ok, f"{fails} failures")

    def test_roll_back_brings_the_old_files_and_keeps_newer_tools(self):
        with tempfile.TemporaryDirectory() as d:
            def git(*a):
                return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@t", *a], cwd=d, check=True, capture_output=True, text=True).stdout

            def save(text, files):
                for name in files:
                    os.makedirs(os.path.dirname(os.path.join(d, name)), exist_ok=True)
                    with open(os.path.join(d, name), "w", encoding="utf-8") as f:
                        f.write(text)
                git("add", "-A")
                git("commit", "-q", "-m", text)
            git("init", "-q")
            save("good", ["docs/a", "extractor/a", "tests/a", "tools/a", ".github/a"])
            git("tag", "site-1")
            save("bad", ["docs/a", "docs/new", "tools/a", "tools/new", ".github/a"])
            script = os.path.join(HERE, "tools", "rollback.sh")
            env = {**os.environ, **{f"GIT_{w}_{k}": "t" for w in ("AUTHOR", "COMMITTER") for k in ("NAME", "EMAIL")}}
            self.assertEqual(subprocess.run([script, "site-1"], cwd=d, env=env, capture_output=True).returncode, 0)
            now = {f: git("show", "HEAD:" + f) for f in git("ls-files").split()}
            self.assertEqual(now, {"docs/a": "good", "extractor/a": "good", "tests/a": "good", "tools/a": "good", "tools/new": "bad", ".github/a": "bad"})
            self.assertNotEqual(subprocess.run([script, "site-2"], cwd=d, env=env, capture_output=True).returncode, 0)

    def test_event_builds_need_enough_runs(self):
        self.assertRegex(read("tools", "midway_builds.py"), r"if good < 28 or total < \.9 \* before:\s+sys\.exit\(")

    def test_removed_advice_stays_away(self):
        for f in ("index.html", "plan.js", "live-core.js"):
            self.assertNotIn("etter against this draft", read("docs", f), f)

    def test_tests_never_use_the_internet(self):
        with self.assertRaises(AssertionError):
            socket.create_connection(("192.0.2.1", 80), timeout=1)
        # The Node tests: only the made-up addresses that a stand-in answers
        for f in glob.glob(os.path.join(HERE, "tests", "*", "*.test.js")):
            self.assertNotRegex(read(f), r"(?<![\w.])await fetch\(['\"`]http", f)


if __name__ == "__main__":
    unittest.main()
