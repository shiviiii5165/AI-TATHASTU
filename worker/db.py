"""Small psycopg2 helpers shared by handlers."""

from __future__ import annotations

import json
import uuid
from typing import Any, Dict, List, Optional, Sequence

import psycopg2.extras

psycopg2.extras.register_uuid()


def fetch_all(cur: Any, sql: str, params: Optional[Sequence[Any]] = None) -> List[Dict[str, Any]]:
    cur.execute(sql, params)
    cols = [c.name for c in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]


def fetch_one(cur: Any, sql: str, params: Optional[Sequence[Any]] = None) -> Optional[Dict[str, Any]]:
    rows = fetch_all(cur, sql, params)
    return rows[0] if rows else None


_present: set = set()


def relation_present(cur: Any, relation: str, column: Optional[str] = None) -> bool:
    """Whether a table (or a table's column) exists. Migrations only ever add these, so a positive answer is cached for the
    life of the process; a negative one is re-checked every time, so a migration applied while the worker runs is seen."""
    key = (relation, column)
    if key in _present:
        return True
    if column is None:
        row = fetch_one(cur, "SELECT to_regclass(%s) IS NOT NULL AS present", (f"public.{relation}",))
    else:
        row = fetch_one(cur, """SELECT EXISTS (SELECT 1 FROM information_schema.columns
                                  WHERE table_schema = 'public' AND table_name = %s AND column_name = %s) AS present""", (relation, column))
    found = bool(row) and row.get("present") is True
    if found:
        _present.add(key)
    return found


def jsonb(value: Any) -> Optional[str]:
    return None if value is None else json.dumps(value)


# The policy version from which the external_ai consent text discloses its full scope: resume reading plus
# portfolio analysis, GitHub repository metadata analysis and AI-assisted people matching. Grants recorded
# under an earlier version only disclosed resume reading. Mirrors EXTERNAL_AI_FULL_SCOPE_SINCE in
# src/lib/consent/catalog.ts. Versions are ISO dates, so string order is date order.
EXTERNAL_AI_FULL_SCOPE_SINCE = "2026-11-10"


def has_consent(cur: Any, user_id: str, purpose: str, *, min_version: Optional[str] = None) -> bool:
    """Latest consents row wins; no row means not granted.

    One grant covers every later operation within the scope it disclosed: nothing here asks again per upload or
    sync. `min_version` is for purposes added to a consent's scope later: a grant given before the text disclosed
    them doesn't cover them until the user accepts the updated text once.
    """
    row = fetch_one(
        cur,
        "SELECT granted, policy_version FROM consents WHERE user_id = %s AND purpose = %s ORDER BY created_at DESC LIMIT 1",
        (user_id, purpose),
    )
    if not (row and row["granted"]):
        return False
    return min_version is None or covers_version(row.get("policy_version"), min_version)


def covers_version(recorded: Optional[str], required: str) -> bool:
    """A grant's recorded policy version covers `required` when it is that version or later. Unknown means not."""
    if not recorded or len(recorded) != 10 or recorded[4] != "-":
        return False
    return recorded >= required


def enqueue_compute_matches(cur: Any, user_id: str, trigger: str) -> None:
    """Queues match scoring for a user unless one is already waiting. Past the limit it's postponed, as below."""
    cur.execute(
        """
        INSERT INTO jobs (type, user_id, idempotency_key, payload, run_at)
        SELECT 'compute_matches', %(user)s, %(key)s, %(payload)s,
               now() + make_interval(secs => hit_sliding_limit('paid:matches:' || %(user)s, 30, 3600))
         WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE user_id = %(user)s AND type = 'compute_matches' AND status = 'queued')
        ON CONFLICT (idempotency_key) DO NOTHING
        """,
        {"user": user_id, "key": f"compute_matches:{user_id}:{uuid.uuid4()}", "payload": json.dumps({"trigger": trigger})},
    )


def enqueue_compute_intelligence(cur: Any, user_id: str, trigger: str) -> None:
    """
    Queues a recompute unless one is already waiting (a waiting job will read
    the latest data anyway). Runs before onboarding is finished too, so admins'
    Student Intelligence covers every student with data; the student's own
    dashboard stays behind onboarding, and linked apps aren't notified until it's
    done (/api/internal/profile-updated). Deleted accounts are never queued.

    Past the limit (shared with src/lib/jobs-queue.ts) it's postponed, not dropped: the
    data did change, and while it waits later requests collapse into it.
    """
    cur.execute(
        """
        INSERT INTO jobs (type, user_id, idempotency_key, payload, run_at)
        SELECT 'compute_intelligence', %(user)s, %(key)s, %(payload)s,
               now() + make_interval(secs => GREATEST(
                 hit_sliding_limit('paid:recompute:' || %(user)s, 30, 3600),
                 hit_sliding_limit('paid_global:recompute', 5000, 3600)))
         WHERE EXISTS (SELECT 1 FROM onboarding_state os JOIN users u ON u.id = os.user_id
                        WHERE os.user_id = %(user)s AND u.deleted_at IS NULL)
           AND NOT EXISTS (SELECT 1 FROM jobs WHERE user_id = %(user)s
                             AND type = 'compute_intelligence' AND status = 'queued')
        ON CONFLICT (idempotency_key) DO NOTHING
        """,
        {
            "user": user_id,
            "key": f"compute_intelligence:{user_id}:{uuid.uuid4()}",
            "payload": json.dumps({"trigger": trigger}),
        },
    )
