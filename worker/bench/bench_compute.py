"""Benchmark the per-student intelligence computation (skill evidence → market gap → readiness → roadmap).

Runs the real compute_intelligence handler against a local throwaway Postgres (BENCH_DATABASE_URL, must be localhost)
with seeded synthetic students: N repositories, resume skill facts and a target role. No external AI is used (no
external_ai consent), so the numbers are the deterministic local pipeline only.

  python -m bench.bench_compute --students 20 --repos 25 [--profile]

Prints P50/P95/P99 per student, SQL statements per run, process RSS, and with --profile the top cumulative hotspots.
Seeded rows are deleted afterwards.
"""

from __future__ import annotations

import argparse
import cProfile
import json
import os
import pstats
import statistics
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import psycopg2

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from intelligence import compute  # noqa: E402
from jobs import Job  # noqa: E402

SKILLS = ["Python", "PyTorch", "TensorFlow", "Docker", "Kubernetes", "SQL", "Pandas", "NumPy", "scikit-learn", "FastAPI",
          "Git", "AWS", "Machine Learning", "Deep Learning", "NLP", "Computer Vision", "Spark", "Airflow", "MLflow", "Linux"]
ROLES = ["ml_engineer", "ai_engineer", "data_scientist", "backend_developer", "data_engineer"]


class CountingCursor(psycopg2.extensions.cursor):
    count = 0
    by_kind: dict = {}
    timed: dict = {}

    def execute(self, query, vars=None):  # noqa: A002
        CountingCursor.count += 1
        q = query.decode() if isinstance(query, bytes) else str(query)
        kind = " ".join(q.split())[:70]
        t = time.perf_counter()
        try:
            return super().execute(query, vars)
        finally:
            CountingCursor.by_kind[kind] = CountingCursor.by_kind.get(kind, 0) + 1
            CountingCursor.timed[kind] = CountingCursor.timed.get(kind, 0.0) + (time.perf_counter() - t) * 1000


def seed(conn, i: int, repos: int) -> str:
    uid = str(uuid.uuid4())
    now = datetime.now(timezone.utc)
    with conn, conn.cursor() as cur:
        cur.execute("INSERT INTO users (id, email, name, role) VALUES (%s, %s, %s, 'student')", (uid, f"bench-{uid}@example.invalid", f"Bench {i}"))
        role = ROLES[i % len(ROLES)]
        cur.execute("INSERT INTO onboarding_state (user_id, current_step, career_role, career_roles) VALUES (%s, 'done', %s, %s)",
                    (uid, role, json.dumps([role])))
        for r in range(repos):
            langs = {"Python": 120000 + r, "Jupyter Notebook": 4000} if r % 3 else {"TypeScript": 50000, "Python": 9000}
            cur.execute("""INSERT INTO code_repositories (user_id, source, repo_name, url, languages, topics, stars, last_commit_at, description)
                           VALUES (%s, 'github', %s, %s, %s, %s, %s, %s, %s)""",
                        (uid, f"bench{i}/r{r}", f"https://github.com/bench{i}/r{r}", json.dumps(langs), ["machine-learning", "docker", "fastapi"][: 1 + r % 3],
                         r % 7, now - timedelta(days=r * 9), f"Project {r}: model training and API serving with Docker"))
        cur.execute("""INSERT INTO profile_facts (user_id, field_group, field_name, normalized_value, extracted_value, origin, confirmation, extraction_method)
                       VALUES (%s, 'contact', 'github_url', %s, %s, 'github', 'unconfirmed', 'api:github')""",
                    (uid, json.dumps(f"https://github.com/bench{i}"), json.dumps(f"https://github.com/bench{i}")))
        for k, s in enumerate(SKILLS[: 8 + i % 12]):
            cur.execute("""INSERT INTO profile_facts (user_id, field_group, field_name, record_key, normalized_value, extracted_value, origin, confirmation, extraction_method)
                           VALUES (%s, 'skills', 'name', %s, %s, %s, 'resume', 'confirmed', 'llm')""",
                        (uid, f"resume:s{k}", json.dumps(s), json.dumps(s)))
    return uid


def cleanup(conn, uids: list[str]) -> None:
    with conn, conn.cursor() as cur:
        cur.execute("DELETE FROM users WHERE id = ANY(%s::uuid[])", (uids,))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--students", type=int, default=20)
    ap.add_argument("--repos", type=int, default=25)
    ap.add_argument("--profile", action="store_true")
    a = ap.parse_args()
    dsn = os.environ.get("BENCH_DATABASE_URL", "")
    if "127.0.0.1" not in dsn and "localhost" not in dsn:
        sys.exit("set BENCH_DATABASE_URL to a local throwaway database")
    conn = psycopg2.connect(dsn, cursor_factory=CountingCursor)
    uids = [seed(conn, i, a.repos) for i in range(a.students)]
    try:
        import resource  # noqa: F401  (unix only)
    except ImportError:
        pass
    times, stmts = [], []
    prof = cProfile.Profile() if a.profile else None
    first = None
    for n, uid in enumerate(uids):
        job = Job(id=str(uuid.uuid4()), type="compute_intelligence", user_id=uid, payload={"trigger": "bench"}, attempts=1, max_attempts=3)
        CountingCursor.count = 0
        t0 = time.perf_counter()
        if prof:
            prof.enable()
        compute.process_compute_intelligence(conn, job)
        if prof:
            prof.disable()
        dt = (time.perf_counter() - t0) * 1000
        if n == 0:
            first = dt  # cold: first run in this process (catalogue/profile loading)
        else:
            times.append(dt)
        stmts.append(CountingCursor.count)
    try:
        import psutil  # noqa: PLC0415
        rss = psutil.Process().memory_info().rss / 2**20
    except ImportError:
        rss = float("nan")
    times.sort()
    q = lambda p: times[min(len(times) - 1, int(p * len(times)))]
    out = {"students": a.students, "repos_each": a.repos, "cold_first_ms": round(first, 1),
           "warm_p50_ms": round(q(0.5), 1), "warm_p95_ms": round(q(0.95), 1), "warm_p99_ms": round(q(0.99), 1),
           "warm_mean_ms": round(statistics.mean(times), 1), "throughput_per_s": round(1000 / statistics.mean(times), 2),
           "sql_statements_per_run": round(statistics.mean(stmts[1:]), 1), "rss_mb": round(rss, 1)}
    print(json.dumps(out))
    if os.environ.get("BENCH_SQL"):
        for k, ms in sorted(CountingCursor.timed.items(), key=lambda kv: -kv[1])[:25]:
            print(f"{ms:8.1f} ms {CountingCursor.by_kind[k]:5d}x  {k}")
    if prof:
        pstats.Stats(prof).sort_stats("cumulative").print_stats(35)
    cleanup(conn, uids)


if __name__ == "__main__":
    main()
