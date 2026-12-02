"""Equivalence check for optimisations: compute one student and print a normalised digest of everything the computation
stores (profile view, skill evidence, ERIS scores, roadmap, GitHub scores, unified projects). Timestamps and generated ids
are removed, so two code versions computing the same input must print the same digest.

  python -m bench.equivalence seed            -> prints a new seeded user id
  python -m bench.equivalence run <user_id>   -> computes and prints the digest
  python -m bench.equivalence drop <user_id>
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import uuid
from pathlib import Path

import psycopg2

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

TS = re.compile(r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{2}:?\d{2}|Z)?")
UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def norm(x):
    s = json.dumps(x, sort_keys=True, default=str)
    return UUID.sub("<id>", TS.sub("<ts>", s))


def main() -> None:
    dsn = os.environ["BENCH_DATABASE_URL"]
    assert "127.0.0.1" in dsn or "localhost" in dsn
    conn = psycopg2.connect(dsn)
    cmd = sys.argv[1]
    if cmd == "seed":
        from bench.bench_compute import seed  # noqa: PLC0415
        print(seed(conn, 7, 25))
        return
    uid = sys.argv[2]
    if cmd == "drop":
        with conn, conn.cursor() as cur:
            cur.execute("DELETE FROM users WHERE id = %s", (uid,))
        return
    from intelligence import compute  # noqa: PLC0415
    from jobs import Job  # noqa: PLC0415
    compute.process_compute_intelligence(conn, Job(id=str(uuid.uuid4()), type="compute_intelligence", user_id=uid, payload={"trigger": "eq"}, attempts=1, max_attempts=3))
    parts = {}
    with conn, conn.cursor() as cur:
        cur.execute("SELECT view FROM profile_views WHERE user_id = %s", (uid,))
        view = cur.fetchone()[0]
        for k in ("computedAt", "history", "embeddingFingerprint"):
            view.pop(k, None)
            (view.get("intelligence") or {}).pop(k, None)
        parts["view"] = norm(view)
        for t, cols, order in (
            ("skill_evidence", "skill_id, source_fact_id, strength", "1,2,3"),
            ("eris_scores", "role, score, breakdown_json", "1"),
            ("github_scores", "repo_name, impact_score, rationale", "1"),
            ("unified_projects", "canonical_title, technologies", "1"),
            ("roadmaps", "*", "1"),
        ):
            try:
                cur.execute(f"SELECT {cols} FROM {t} WHERE user_id = %s ORDER BY {order}", (uid,))
                parts[t] = norm([list(r) for r in cur.fetchall()])
            except psycopg2.Error as e:
                conn.rollback()
                parts[t] = f"error {e.pgcode}"
    print(json.dumps({k: hashlib.sha256(v.encode()).hexdigest()[:16] for k, v in parts.items()}, sort_keys=True))


if __name__ == "__main__":
    main()
