"""Opt-in env-file loading for LOCAL runs of worker entry points.

Nothing is loaded unless WORKER_ENV_FILE names a file. The repository's .env.local holds production credentials, and
loading it implicitly once pointed a "local" worker at the production database (WORKER_DATABASE_URL from the file
outranked the DATABASE_URL the caller had set). Deployed workers get their settings from the platform's environment
and never use this. Variables already set always win (override=False).
"""

from __future__ import annotations

import logging
import os
from pathlib import Path

log = logging.getLogger("worker.env")


def load_local_env() -> Path | None:
    path = os.environ.get("WORKER_ENV_FILE", "").strip()
    if not path:
        return None
    p = Path(path).expanduser().resolve()
    if not p.is_file():
        raise SystemExit(f"WORKER_ENV_FILE={path} does not exist")
    from dotenv import load_dotenv
    load_dotenv(p, override=False)
    log.info("loaded settings from %s (already-set variables kept)", p.name)
    return p
