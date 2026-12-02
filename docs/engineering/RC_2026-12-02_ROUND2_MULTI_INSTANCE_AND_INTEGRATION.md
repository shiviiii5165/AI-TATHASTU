# rc/2026-12-02, round 2: multi-instance, cross-app integration, release checklist

This continues `RC_2026-12-02_PERFORMANCE_AND_RELEASE.md`. It is a local release candidate only: nothing was pushed, merged or deployed, and no credentials were changed.

## 1. Multi-instance load test

Setup:
- 1, 2 or 3 `next start` processes (ports 3100–3102), each its own Node process.
- All instances share one networked Postgres 17 in Docker (`max_connections=200`), seeded with 5,000 users.
- k6 0.54 in Docker spreads virtual users round-robin across instances (`load/ladder.js`, `BASE=a,b,c`). There is no think time and each level runs 40 s.
- Everything runs on one 16-core, 24 GB machine.
- Runner: `scratchpad multi.ps1` (logic described below). Reproduce with `load/serve-inspect.mts <port> <inspectPort>` per instance and `load/ladder.js`.

Pages = /dashboard, /skills, /learning, /onboarding/career-direction (P50 averaged across pages; P95 is the worst page). API = /api/dashboard/status.

| Instances | VUs | req/s | Errors | Page P50 / P95 (ms) | API P50 / P95 (ms) | CPU cores per instance | RSS MB per instance | PG connections |
|---|---|---|---|---|---|---|---|---|
| 1 | 10 | 83 | 0% | 140 / 263 | 60 / 89 | 1.13 | 418 | 40 |
| 1 | 25 | 86 | 0% | 216 / 936 | 97 / 126 | 1.10 | 415 | 40 |
| 1 | 50 | 83 | 0% | 224 / 2,581 | 103 / 130 | 1.09 | 451 | 40 |
| 1 | 100 | 75 | 0% | 254 / 5,872 | 113 / 146 | 1.07 | 508 | 40 |
| 2 | 10 | 145 | 0% | 81 / 128 | 35 / 49 | 1.11 / 1.12 | 359 / 364 | 80 |
| 2 | 25 | 140 | 0% | 206 / 331 | 102 / 126 | 1.09 / 1.08 | 388 / 364 | 80 |
| 2 | 50 | 142 | 0% | 260 / 1,068 | 122 / 149 | 1.06 / 1.05 | 427 / 406 | 80 |
| 2 | 100 | 137 | 0% | 274 / 2,993 | 123 / 155 | 1.04 / 1.08 | 450 / 449 | 80 |
| 3 | 10 | 183 | 0.59%\* | 62 / 109 | 29 / 43 | 1.10 / 1.10 / 1.07 | 380 / 391 / 382 | 90 |
| 3 | 25 | 180 | 0% | 169 / 262 | 63 / 94 | 1.07 / 1.07 / 1.06 | 376 / 357 / 375 | 120 |
| 3 | 50 | 184 | 0% | 295 / 568 | 139 / 171 | 1.07 / 1.05 / 1.07 | 401 / 433 / 389 | 120 |
| 3 | 100 | 182 | 0% | 309 / 1,934 | 142 / 176 | 1.03 / 1.03 / 1.03 | 438 / 440 / 432 | 120 |

\* Every one of these errors was HTTP 429 from the deliberate per-user limit on /api/profile/v1/me (120 requests/min; the synthetic users loop with no think time). This shows the limit is shared across instances, because it is stored in Postgres. No 5xx responses occurred.

Pool utilization: almost all pooled connections were idle at every level (0–2 active in each mid-run sample). Postgres CPU stayed under 1%. The database is not the bottleneck.

Scaling:
- Throughput is 1.7× at 2 instances and 2.2× at 3.
- Instances also cut page P95 at a fixed load: at 25 VUs, 936 ms with 1 instance, 331 ms with 2, 262 ms with 3.
- Each instance saturates at about one core (single-threaded SSR).
- The sublinear part is not the host CPU (3.2 of 16 cores were busy) and not Postgres. The remaining suspect is Docker Desktop's port forwarding between the k6 container and the host. A staging environment with real separate hosts is needed to measure scaling without that.

What this means for Vercel: each function instance behaves like one of these processes. Page P95 stays under 300 ms up to about 8–10 concurrent requests per instance. Vercel adds instances with load, but whether it does so fast enough for a sudden spike must be measured on staging.

### Defect found and fixed: one connection pool per server bundle

- **Before:** one instance with `DB_POOL_MAX=40` held 62–80 Postgres connections. Next evaluates `src/db/index.ts` once per server bundle (route handlers, pages, instrumentation), and each copy created its own pool. With 3 instances, Postgres refused new clients ("too many clients", 0.34% and 0.09% errors at 25 and 50 VUs).
- **After:** there is one pool per process and URL, kept on `globalThis` (`src/db/postgres.ts`). The AsyncLocalStorage that routes `db.batch` queries to their transaction is process-wide too, so a batch opened by one bundle's copy still runs on a pool created by another. Each instance now holds exactly its configured connections (40, 80, 120 for 1, 2, 3 instances), and "too many clients" is gone.
- **Production impact:** on Vercel, each instance against the Supabase pooler held about 2× `DB_POOL_MAX` (default 10). After the fix it holds 10.

### Cross-instance consistency (`load/consistency.mts`, 3 instances, 30 users)

| Check | Result |
|---|---|
| The same session cookie is accepted on every instance | 90/90 |
| A widget preference written on instance A is read back immediately on B and C | 60/60, 0 stale |
| After the account's session version is bumped (what "sign out everywhere" does), every instance rejects the old cookie on its next request | 90/90, 0 leaks |

Process-local caches (the per-request React cache, the framework-table existence check, the worker's 60 s catalogue snapshot) hold no per-user data that another instance could serve stale. Sessions are stateless JWTs. Rate limits and all state live in Postgres.

### SSR bottleneck

- Profiled (CDP CPU profile under load): React/Next rendering about 31%, application code about 18% (Drizzle query building about 10% of that), pg client under 2%.
- No single hotspot justifies a rewrite. Statement counts per request were already reduced in round 1. Horizontal scaling (above) is the lever that works.

## 2. Cross-application journey (`load/xapp-journey.mts`)

Everything in this journey is real except two things: identity-provider OAuth (sign-in uses the same encrypted Auth.js session cookie that Google or GitHub sign-in issues) and the GitHub API.

Components:
- The AI Tathastu production build, on the networked Postgres.
- The **real Python worker** with production-pinned requirements.
- The fake R2 from the e2e stack, mirroring uploads to the worker.
- Collaborate's **real API in live SSO mode** with `COLLABORATE_DEPLOY_ENV=staging`, whose isolation guard refuses any production AI Tathastu endpoint.

Run: `E2E_DB_PORT=15433 node --import tsx load/xapp-journey.mts out.json`

Five clean runs, each with a role chosen at random from the 43 on the page: Edge/Federated AI Engineer, Robotics AI Engineer, Prompt Engineer, QA/Test Engineer, ML Engineer. **19/19 steps passed in each run.**

| Step | Verified |
|---|---|
| Registration and sign-in | An unfinished user is held in onboarding |
| Role selection | 43 role cards; a random pick is saved |
| Resume upload | Presigned PUT; the real worker extracts facts (about 15 s including queue pickup) |
| Review | High-confidence facts confirmed and stored |
| Connectors | Page shows GitHub; skipped (live OAuth is in section 3) |
| Generate | Real `compute_intelligence` (about 8 s) |
| Market demand | `marketGap[role]` comes from the role's newest JD-derived file. Versions match, and every gap skill exists in that file. Basis ranges from 10 JDs (10 companies) to 13,665 JDs (3,718 companies) |
| Gap, readiness, roadmap | Present. No roadmap recommends a skill the student already holds |
| Pages | /dashboard, /skills and /learning render (200) without the "Being updated" state |
| Collaborate SSO | PKCE (S256) + state → consent page → "Allow and continue" → callback → token → JWKS → profile API → Collaborate session |
| Public profile | Public by default; shows the AI Tathastu role and all 8 resume skills |
| Anonymous view | 200. No email, user id, "password", "token", "secret", "@", "phone" or "scope" anywhere in the response. Anonymous PUT → 401 |
| Signed-in student | Views (200) and can report; cannot hide (403); view counter +2 |
| Owner Private / Public | Anonymous and other students get 404 while Private; Public restores it |
| Collaborate admin | Sees the report, hides it (404 publicly), unhides it; audit records hide and unhide |
| AI Tathastu admin | Career frameworks page lists the role; a student gets 404 with no framework content |
| CORS | Neither API echoes a foreign origin |
| Revocation | After a session-version bump, the old AI Tathastu session is refused |

Known data limitation:
- 4 of 43 roles have fewer than 30 own full-text JDs: LLMOps Engineer (2), Prompt Engineer (10), LLM Application Engineer (15), Graph AI Engineer (17).
- By design (`dataQuality.warnings`), these get **no must-have bands, so no skill gap and no roadmap**. The journey showed this for Prompt Engineer: 0 required skills, empty roadmap.
- Overall data quality: 24 roles normal, 9 moderate, 10 low.
- Fixing this needs more JDs, not code.

Safety fix to the harness (and a warning for anyone running the worker locally):
- `worker.py` calls `load_dotenv()` on `../.env.local`, which holds production credentials, for every variable not already set. `WORKER_DATABASE_URL` also wins over `DATABASE_URL`.
- Started with only a local `DATABASE_URL`, the worker tried to connect to the **production** Supabase pooler on port 5432. This network blocks that port, so it never connected.
- The journey now blanks every variable name defined in `.env.local` and `worker/.env` for the worker, and refuses to start if the worker's database isn't local.
- Consider changing `worker.py` so it doesn't auto-load `../.env.local`.

## 2b. Test results this round, including an unresolved onboarding timing failure

| Suite | Result |
|---|---|
| AI Tathastu browser, full | 198 passed, 0 failed, 4 opt-in skipped, in each of 3 runs (5.7, 10.9, 9.4 min) |
| Screenshots (SHOT_DIR) | 13/13 |
| Onboarding, 30× (core-flow) | **23 passed, 7 failed** (33.5 min; it was 30/30 in 7.6 min at 20:31 on the round-1 code) |
| Onboarding, 10× rerun | 9 passed, 1 failed |
| Onboarding, 10× A/B with the round-1 `postgres.ts` | 8 passed, 2 failed (16.3 min) |
| Web unit / Postgres / worker | 1,416 / 24 / 558 passed (5 environment skips) |
| Typecheck / lint | clean / 0 errors |
| Collaborate full / authz / public profile / browser | 275/275; browser 4/4; typecheck clean |
| Cross-app journey | 5 of 5 runs, 19/19 steps each |
| Cross-instance consistency | 240/240 checks |

Onboarding analysis:
- Every failure is a navigation that didn't arrive within 15 s after a server action. The traces show the whole server starved at those moments: server actions took 9–24 s, and even a static JS chunk took 3.6 s. No assertion ever saw wrong data.
- The A/B with the previous pool code fails the same way, so the pool fix is not the cause.
- The machine was under contention: the laptop switched to battery at 21:54 and 23:05, and other workloads were running (another agent's Node runtime, an IDE using about 1 core, Avsar's Playwright test server).
- Timeouts and retries were **not** changed.
- Required before release: rerun `npx playwright test core-flow.spec.ts --repeat-each=30 --workers=1` on AC power with other workloads stopped, and expect 30/30.

## 3. GitHub live OAuth

Not completed, because no authorized GitHub test account is available. Status:
- **Verified with mocks:** `github-oauth.test.ts` (initiation, state, callback, token encryption, disconnect, errors).
- **Verified live:** the connector's rate-limit classification. A real GitHub `403` with `x-ratelimit-remaining: 0` is reported as "rate limit reached; will retry".
- **Verified live, public data, no account:** `worker/bench/github_live_public.py` ran the connector's real `collect_signals` and languages calls on `pallets/click`, `pallets/website` and `pallets/werkzeug`. Results:
  - 3 repositories, none private.
  - Languages (Python, Shell, HTML, CSS, Dockerfile, JavaScript).
  - README presence and skills.
  - `pyproject.toml` dependencies (flask, gunicorn, lxml…; empty for click, which has no runtime dependencies).
  - Tests and CI detected; contribution counts.

  The first attempt was refused because the office IP's shared 60/hour unauthenticated quota was exhausted, which also exercised the rate-limit path above.
- **Needs from you:**
  1. A GitHub test account you control.
  2. An OAuth app whose callback includes the staging or local URL (`/api/connectors/github/callback` on that host). The production app's callback is the production domain.
  3. A person to click "Authorize".

  Then verify: initiation → state → callback → `connections.token_enc` → `/user/repos` (public and private visibility) → languages and README → disconnect (row and token removed) → revoked-token handling (401 → `reauth_needed`).

## 4. Operational cleanup (inspected; nothing destructive executed)

| Item | Needed for production? | Current state (checked 2026-12-02) | Action taken | What's left |
|---|---|---|---|---|
| Neon `square-block-99297162` | No. Production has been on Supabase since 2026-11-19. It is the pre-migration rollback copy. | 43 MB, read-only, idle since 2026-11-19 | None. A backup isn't possible from here (port 5432 blocked), and deleting it removes the rollback | When you no longer need the rollback, `pg_dump` it from a network with 5432 open, keep the dump, then delete the project in Neon |
| Neon `ait-staging` | Useful as staging | 29 MB, idle since 2026-11-17 | None | Decide whether it becomes the staging DB (it would need migrating) or gets deleted |
| Avsar storage | **Yes.** Uploads and document viewing fail | Live `/api/health`: `storage: fail`, `configuration: degraded` | None. The Avsar Vercel token returns 403 | A private S3-compatible bucket, then on Vercel set `AVSAR_STORAGE_DRIVER=s3`, `AVSAR_S3_BUCKET`, `AVSAR_S3_REGION`, `AVSAR_S3_ENDPOINT` (and `AVSAR_S3_CONDITIONAL_WRITES` if supported), plus `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` |
| Avsar email | **Yes.** No notifications are delivered | `email: fail` | None | An email relay endpoint: `AVSAR_EMAIL_WEBHOOK_URL`, `AVSAR_EMAIL_WEBHOOK_TOKEN`, `AVSAR_EMAIL_FROM` |
| AI Tathastu `auth_accounts` provider tokens | Not needed by any code. Since `b6ab13d` sign-in strips them; nothing reads them | Read-only dry-run on production: 44 of 50 rows hold tokens (Google 43 access + 43 ID, LinkedIn 1 + 1, 0 refresh); 0 on deleted users | None (an irreversible production write) | Run the SQL below. Connector credentials live in `connections` (GitHub 21, LinkedIn 10, LeetCode 7 and others) and are not touched |

Prepared token cleanup. It keeps every account row (sign-in linkage) and clears only the dead tokens. Google tokens of this kind expire within about an hour, so the values are already unusable; backing them up would only recreate the liability.

```sql
BEGIN;
SELECT count(*) FROM auth_accounts WHERE access_token IS NOT NULL OR refresh_token IS NOT NULL OR id_token IS NOT NULL; -- expect 44
UPDATE auth_accounts SET access_token = NULL, refresh_token = NULL, id_token = NULL, expires_at = NULL, session_state = NULL
 WHERE access_token IS NOT NULL OR refresh_token IS NOT NULL OR id_token IS NOT NULL;                               -- expect 44
SELECT count(*) FROM auth_accounts;                                                                                -- expect 50 (no rows removed)
COMMIT;
```

## 5. Deployment checklist (when you decide to release)

1. Rotate the database passwords (Collaborate, and AI Tathastu; see the final report). Update `DATABASE_URL` / `WORKER_DATABASE_URL` on Vercel and Render.
2. Migrations: none. Neither RC adds a migration (`git diff main..rc/2026-12-02 -- src/db/migrations` is empty in both repos), so deploy and rollback are code-only.
3. Environment: no new variables. `DB_POOL_MAX` now means connections per **process** (it used to be about 2× in practice), so keep the default of 10, or raise it deliberately against the Supabase pooler's limit.
4. Run `load/ladder.js` against a staging deployment (not production) at 10/25/50/100 VUs and check P95 and errors.
5. AI Tathastu: merge `rc/2026-12-02` into `main` and push (this deploys production on Vercel). Collaborate: merge `rc/2026-12-02` into `main`, then `main` into `master`, and push both.
6. Smoke test: sign in, the dashboard, /skills, /learning, Collaborate "Sign in with AI Tathastu", `/p/<handle>` anonymously, AI Tathastu admin frameworks, Collaborate admin moderation, and `/api/health` on all apps.
7. Then run the `auth_accounts` cleanup SQL above.

## 6. Rollback

- **Code:** promote the previous deployment (Vercel: Deployments → previous production → Promote; Render: Collaborate API → previous deploy → Redeploy). Or revert the merge commit on `main` (and `master` for Collaborate) and push.
- **Database:** nothing to roll back, since there are no schema changes.
- **Token cleanup:** not reversible by design; it only removes dead credentials.
