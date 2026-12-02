"""Importing worker code must never pick up .env.local: that is how test runs reached Neon."""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

WORKER = Path(__file__).resolve().parent.parent
ROOT = WORKER.parent


def _clean_env():
    env = {k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "WORKER_DATABASE_URL")}
    env["PYTHONPATH"] = str(WORKER)
    return env


class ImportLoadsNoCredentials(unittest.TestCase):
    def test_importing_the_worker_sets_no_database_url(self):
        code = "import os, worker; print(os.environ.get('DATABASE_URL'), os.environ.get('WORKER_DATABASE_URL'))"
        out = subprocess.run([sys.executable, "-c", code], cwd=WORKER, env=_clean_env(), capture_output=True, text=True, check=True)
        self.assertEqual(out.stdout.strip().splitlines()[-1], "None None")

    def test_importing_the_server_sets_no_database_url(self):
        code = "import os, server; print(os.environ.get('DATABASE_URL'))"
        out = subprocess.run([sys.executable, "-c", code], cwd=WORKER, env=_clean_env(), capture_output=True, text=True, check=True)
        self.assertEqual(out.stdout.strip().splitlines()[-1], "None")

    def test_no_code_loads_env_files_except_the_opt_in_helper(self):
        offenders = []
        for f in WORKER.rglob("*.py"):
            if any(p.startswith(".venv") or p == "site-packages" for p in f.parts) or "tests" in f.parts or f.name == "local_env.py":
                continue
            if "load_dotenv(" in f.read_text(encoding="utf-8", errors="ignore"):
                offenders.append(str(f.relative_to(WORKER)))
        self.assertEqual(offenders, [], "env files must only be loaded through local_env.load_local_env (opt-in)")

    def test_entry_point_ignores_env_local_unless_opted_in(self):
        with tempfile.TemporaryDirectory() as d:
            env_file = Path(d) / ".env.local"
            env_file.write_text("WORKER_DATABASE_URL=postgres://u:p@prod.invalid.example/db\n", encoding="utf-8")
            code = ("import os, sys; sys.path.insert(0, r'%s'); os.chdir(r'%s');"
                    "from local_env import load_local_env; load_local_env(); print(os.environ.get('WORKER_DATABASE_URL'))") % (WORKER, d)
            env = _clean_env(); env.pop("WORKER_ENV_FILE", None)
            out = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, check=True)
            self.assertEqual(out.stdout.strip().splitlines()[-1], "None")
            env["WORKER_ENV_FILE"] = str(env_file)
            env["WORKER_DATABASE_URL"] = "postgres://local@127.0.0.1/db"  # an explicit setting always wins
            out = subprocess.run([sys.executable, "-c", code], env=env, capture_output=True, text=True, check=True)
            self.assertEqual(out.stdout.strip().splitlines()[-1], "postgres://local@127.0.0.1/db")


class ScriptGuard(unittest.TestCase):
    def test_python_embed_script_refuses_a_remote_database_before_connecting(self):
        env = _clean_env()
        env["DATABASE_URL"] = "postgres://u:hidden@db.invalid.example/db"
        env.pop("AIT_APPROVED_WRITE_HOST", None)
        with tempfile.TemporaryDirectory() as cwd:
            out = subprocess.run([sys.executable, str(ROOT / "scripts/embed_learning_resources.py")], cwd=cwd, env=env, capture_output=True, text=True, timeout=120)
        self.assertEqual(out.returncode, 1)
        self.assertIn("Refusing to write to remote database host db.invalid.example", out.stdout)
        self.assertNotIn("hidden", out.stdout + out.stderr)


if __name__ == "__main__":
    unittest.main()
