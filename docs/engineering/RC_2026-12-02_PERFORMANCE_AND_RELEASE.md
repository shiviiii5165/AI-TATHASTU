# Release candidate rc/2026-12-02: performance and release verification

Local release candidate only. Nothing was pushed, merged into `main`, or deployed.

## Environment

- App: `next build` + `next start` (Next 16.4.6), one Node process, on Windows 11.
- DB: PostgreSQL 17 + pgvector in Docker (`ait-load-pg`, 4 CPU / 4 GB, `max_connections=200`, `pg_stat_statements`). This is a networked TCP database, not the in-process PGlite used by e2e. Seeded with `load/seed.mts`: 5,000 users, 100k facts, 40k skill evidence, 30k repos, 50k jobs.
- Load: k6 0.54 in Docker (`load/ladder.js`), constant VUs, no think time, 45 s per level. Admin frameworks: autocannon, 15 s per level.
- The loopback round trip is about 0.1 ms. Production (Vercel bom1 to the Supabase pooler) is 1–5 ms per round trip, so fewer sequential round trips matter more there than these numbers show.

## Reproduce

```
docker run -d --name ait-load-pg -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:15433:5432 pgvector/pgvector:pg17 \
  -c max_connections=200 -c shared_preload_libraries=pg_stat_statements
$env:E2E_DB_PORT=15433   # 55433 sits in a Windows-reserved port range on this machine
node load/pg-setup.mts; node load/seed.mts 5000 300 <dir>/tokens.json; node load/mint-admin.mts <dir>/admin.json
node load/build.mts; node load/serve-inspect.mts      # direct node, no npx/shell pipe (see the harness note)
docker run --rm -v "$PWD/load:/load" -v "<dir>:/data" -e VUS=25 -e DUR=45s grafana/k6:0.54.0 run /load/ladder.js
node load/web-vitals.mts http://localhost:3100 <dir>/tokens.json 3
worker/.venv-prod (pip install -r worker/requirements.txt): python -m bench.bench_resume; python -m bench.bench_compute
```

Harness note: `load/serve.mts` runs `next start` through `npx` with `shell: true`, and its output is redirected through PowerShell. That setup capped throughput at about 50 req/s and produced a false "collapse" at 50+ VUs. Started directly (`serve-inspect.mts`), the same build serves about 410 req/s on `/api/dashboard/status`. Use direct `node` for load numbers.

## Optimizations (each one measured)

| Change | Metric | Before | After |
|---|---|---|---|
| One request-cached `users ⋈ onboarding_state` read shared by auth()'s session-version check and the DAL (`lib/auth/account-lock.ts`, `lib/dal.ts`) | auth statements per page request (/skills, /learning, /onboarding/*) | 3 statements, 2 sequential round trips | 1 statement, 1 round trip |
| same | auth statements per API request (/api/dashboard/status) | 3 | 2 |
| same | `/skills` total statements per request | 4 | 2 |
| Reserve the skill network's minimum height before hydration (`skills-overview.tsx`) | CLS on /skills, mobile | 0.148 | 0.010 |
| same | CLS on /skills, desktop | 0.071 | 0.000 |
| Stale e2e screenshot test now sets dark mode the way the product does (light by default since ccb10bf) | dashboard-clarity screenshots | fails every time | 39/39 (×3) |

Latency on loopback did not change measurably, which is expected for round-trip savings at about 0.1 ms. No change was kept without a measured improvement.

## P50 / P95 (ms) by concurrency, after the changes (direct server, networked Postgres)

| Route | 10 VU | 25 VU | 50 VU | 100 VU |
|---|---|---|---|---|
| /dashboard (readiness, roadmap summary) | 146 / 191 | 193 / 766 | 207 / 2,077 | 221 / 4,919 |
| /skills (skill gap) | 123 / 166 | 171 / 720 | 181 / 2,061 | 193 / 4,956 |
| /learning (roadmap) | 150 / 238\* | 191 / 895 | 175 / 2,034 | 187 / 5,017 |
| /onboarding/career-direction (role selection) | 107 / 146 | 183 / 764 | 189 / 2,090 | 197 / 4,917 |
| /api/dashboard/status | 53 / 73 | 82 / 102 | 86 / 108 | 90 / 113 |
| /api/profile/v1/me | 65 / 85 | 104 / 128 | 105 / 126 | 112 / 133 |
| /admin/intelligence/frameworks (P50 / P97.5) | 148 / 192\* | 171 / 820 | 182 / 1,805 | 207 / 4,462 |
| Throughput (mixed journey, req/s) | 96 | 101 | 98 | 93 |
| Error rate | 0% | 0% | 0% | 0% |

\* Measured while the unit tests ran on the same machine, so these values are inflated.

Resources: Node uses about 1.07 cores from 25 VUs upward, which is one saturated event loop; RSS is 400–520 MB. Postgres CPU stays under 0.5% (1.65 s of execution in a 45 s run at 100 VUs).

Bottleneck: server-side React rendering on one Node process. The CPU profile shows about 31% in Next/React render, about 18% in app code (about 10% of that is Drizzle query building), and under 2% in the pg client. P50 stays flat while P95 grows linearly with VUs because requests queue for that one process. The database is not the limit. On Vercel each function instance handles a small number of concurrent requests and the platform scales horizontally, so the per-process figure that matters is: **SLO met up to about 10 concurrent requests per instance**.

## Other measurements

- Collaborate `GET /api/public/profiles/:handle` (in-process, server time only): anonymous P50 5.0 / P95 6.8 ms, 193 req/s; signed in P50 5.4 / P95 7.4 ms. This was not load-tested over the network.
- Worker compute_intelligence on networked Postgres, pinned deps: P50 32.6, P95 39.6, P99 43.7 ms; 26.6 SQL statements; 30.6 students/s.
- Resume extraction with pinned PyMuPDF 1.24.14 (sandboxed): PDF 1 page about 190 ms, 3 pages P50 240 / P95 252, 10 pages P50 385 / P95 402; DOCX P50 218 / P95 255 ms. The sandbox process spawn (about 180–275 ms) dominates.
- Skill extraction: dictionary + context rules, CPU only. There is no GPU inference path, and none was added because no model passed the accuracy gate.

## Browser (median of 3; mobile = 390 px, 4× CPU throttle, 1.6 Mbps / 150 ms)

| Route | Desktop LCP | Mobile LCP | Mobile TBT | CLS (worst) | JS |
|---|---|---|---|---|---|
| / | 260 | 1,668 | 153 | 0 | 186 KB |
| /login | 404 | 880 | 0 | 0 | 289–323 KB |
| /dashboard | 148 | 1,528 | 114 | 0 | 300–312 KB |
| /skills | 128 | 1,344 | 116 | 0.010 | 234–246 KB |
| /learning | 136 | 1,292 | 112 | 0 | 224–237 KB |
| /profile, /projects, /people | ≤140 | ≤1,332 | ≤118 | 0 | 224–239 KB |

No hydration errors. INP was not measured: these are lab loads with no interactions, and TBT is the proxy.
