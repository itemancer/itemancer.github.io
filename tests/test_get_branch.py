"""tools/get_branch.sh with a made-up git: GitHub refuses, or the branch is really not there"""
import os
import subprocess
import tempfile
import unittest

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def run(ls_remote, clone):
    """The exit codes git gives, one per try. -> (exit code of the script, was the folder made)"""
    with tempfile.TemporaryDirectory() as d:
        fake = os.path.join(d, "git")
        with open(fake, "w", encoding="utf-8") as f:
            f.write(f"""#!/bin/bash
ls=({' '.join(map(str, ls_remote))}); clone=({' '.join(map(str, clone))})
if [ "$1" = ls-remote ]; then n=$(cat {d}/a 2>/dev/null || echo 0); echo $((n+1)) > {d}/a; exit ${{ls[$n]}}; fi
n=$(cat {d}/b 2>/dev/null || echo 0); echo $((n+1)) > {d}/b; mkdir -p "${{@: -1}}"; exit ${{clone[$n]}}
""")
        os.chmod(fake, 0o755)
        env = {**os.environ, "PATH": d + ":" + os.environ["PATH"], "WAIT": "0", "GITHUB_REPOSITORY": "a/b"}
        code = subprocess.run(["bash", os.path.join(HERE, "tools", "get_branch.sh"), "data", "data"], cwd=d, env=env, capture_output=True).returncode
        return code, os.path.isdir(os.path.join(d, "data"))


class GetBranchTests(unittest.TestCase):
    def test_a_refused_download_is_tried_three_times(self):
        self.assertEqual(run([0, 0, 0], [128, 128, 0]), (0, True))
        self.assertEqual(run([0, 0, 0], [128, 128, 128]), (1, False))

    def test_a_refused_question_never_looks_like_no_data_yet(self):
        self.assertEqual(run([128, 128, 128], []), (1, False))
        self.assertEqual(run([128, 0], [0]), (0, True))
        self.assertEqual(run([2], []), (2, False))

    def test_the_data_runs_use_it(self):
        for name in ("extract", "collect", "liquipedia"):
            with open(os.path.join(HERE, ".github", "workflows", name + ".yml"), encoding="utf-8") as f:
                text = f.read()
            self.assertIn("tools/get_branch.sh", text)
            self.assertNotIn("git clone", text)
            self.assertNotIn("ls-remote", text)


if __name__ == "__main__":
    unittest.main()
