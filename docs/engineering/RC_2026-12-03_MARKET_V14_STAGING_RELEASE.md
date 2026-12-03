# RC 2026-12-03: market v1.4, staging validation, release steps

Branch `rc/2026-12-02` (AI Tathastu) on top of `1d8d40d`; Collaborate `rc/2026-12-02` at `cc1b004` (unchanged).
Nothing is pushed, merged or deployed.

## 1. Market profiles v1.4

- 44 profiles (43 offered roles + 1 extra) rebuilt from the same deduplicated JD pools as v1.3 with skill reader v1.4.
  Report: `JDS SKILLS/phase1/reports/MARKET_V14_REPORT.md`; every count: `JDS SKILLS/phase1/out/v1.4/compare/demand_v14.csv`.
- Validation: 0 errors. Denominators identical to v1.3; every share = jds / of; 44/44 pass the sanity gate and coverage audit.
- Biggest changes: Git (+5.2 points on average, up to +18.7), REST APIs (+4.2, up to +23.8), Data Modeling (+3.0), Statistics (-1.9).
- Reader v1.4 adds one rule: bare "Apex" counts only when the JD mentions Salesforce. Before, 24 of 36 bare-Apex hits in
  software-engineer JDs were Oracle APEX, "APEX benchmarks" or a team name. On the frozen India gate, v1.4's predictions
  are identical to v1.3's on all 561 JDs.
- The same rule applies to student resumes (`worker/resume/deterministic.py`): "apex" counts only in the Skills section.
- Files: `worker/intelligence/frameworks/market/*.v1.4.json`, with `market_index.json` regenerated. The v1.3 files stay.

## 2. BGE normaliser

**Update (later on 2026-12-03): enabled in production through ONNX Runtime.**
- The bge-small ONNX export (fp32) gives embeddings identical to the benchmarked model (cosine 1.000).
- It runs without torch. Tested in the worker image at a 512 MB limit with a PDF and lookup workload: 237 MB anon,
  242 MB peak (3 runs).
- Benchmark through ONNX:
  - unseen variants 42.2% at precision 0.987 (24.6% / 0.989 without)
  - typos 93.2% at 1.000
  - 0 of 421 discovery terms and 0 of 19 ambiguous tokens mapped
  - start-up 2.8 s; about 5-6 ms per unmatched mention
- The model is fetched at build time by `worker/scripts/fetch_bge.py`: pinned revision, sha256-verified. The image
  build fails if the backend is not ONNX.
- Kill switch: set `WORKER_SKILL_EMBEDDINGS=0` on Render.

The original decision below assumed torch (500-700 MB) and is superseded.

### Original decision: not enabled in production

| | Standard (deterministic) | With BGE-small |
|---|---|---|
| Typos | 93.0% mapped, precision 1.000 | not better (84.7%, measured before the per-skill fuzzy fix) |
| Unseen alias variants | 24.6%, precision 0.989 | 39.9%, precision 0.986 |
| Discovery terms forced into a skill | 0 / 596 | 0 / 596 |
| Latency per unmatched mention | 0.13-0.16 ms | 1.6-7.8 ms, plus 13 s model load |
| Memory | none extra | torch + model, about 500-700 MB resident |

The worker runs on Render's **free plan (512 MB RAM)** (`render.yaml`). BGE alone would exceed that before any job runs.
It buys +15 points of recall on rare unseen variants, at slightly lower precision, and only for mentions that miss
every catalogue alias. Decision: keep the standard normaliser. JD profiles and student extraction already share one
reader (the market pipeline imports the worker's catalogue and lexicon), so both sides stay consistent.
Revisit if the worker moves to a plan with at least 2 GB of memory: install `worker/requirements-ml.txt`, nothing else.

## 3. Staging

- Database: Neon project `ait-staging`, host `ep-shy-bar-be1qdghl.c-9.us-east-2.aws.neon.tech`. Production is Supabase
  (`aws-0-ap-south-1.pooler.supabase.com`), so no credential or host is shared.
- Migrated from empty: 39/39 migrations, 80 tables, ledger complete. The write guard (`AIT_APPROVED_WRITE_HOST`) was set to
  the staging host for that one command.
- Test harness opt-in: `STAGING_DATABASE_URL` plus `STAGING_DB_HOST` (must match exactly; Supabase hosts are refused)
  points the e2e environment, load seeder and cross-app journey at staging. Everything else stays fake or local.
- Stack: AI Tathastu production build (`next start`), the Python worker (`.venv-prod`), Collaborate's live API
  (SSO "live" mode, `COLLABORATE_DEPLOY_ENV=staging`), all against the staging database.
- **Not a cloud deployment.** The Vercel token in `.env.deploy` is rejected for the `ai-tathastu` scope ("forbidden"), so
  no preview deployment was created. Collaborate has no staging database.

### Cross-app journey on staging: 19/19 pass
Covered: sign-in, role selection, priorities and profile, resume upload and real worker extraction, review, connectors,
real `compute_intelligence`, market gap against the role's v1.4 profile (`robotics_ai_engineer.v1.4.json`), readiness,
roadmap, the dashboard, skills and learning pages, Collaborate SSO (PKCE, consent, token, JWKS, profile), public
profile (anonymous, other student, owner), Private/Public switch, Collaborate admin moderation, AI Tathastu admin
frameworks page, CORS, token revocation.

### Load: 3 instances, staging database, k6 ladder (45 s per level)
| VUs | Requests | Errors | p50 | p95 | p99 | req/s |
|---|---|---|---|---|---|---|
| 10 | 348 | 0 | 1.25 s | 2.92 s | 3.57 s | 6.5 |
| 25 | 750 | 0 | 1.49 s | 3.69 s | 4.77 s | 14.3 |
| 50 | 1,332 | 0 | 1.64 s | 3.62 s | 4.37 s | 24.6 |
| 100 | 1,662 | 0 | 2.52 s | 9.33 s | 12.39 s | 28.0 |

- Routes: dashboard, skills, learning, dashboard status, profile API, role selection. Data: 2,000 seeded users, 300 sessions.
- Each instance's pool was capped at 10 connections, 30 in total.
- Latency is dominated by the round trip from this machine (India) to us-east-2: several queries per page.
  Production runs the app and database in the same region, so expect the earlier same-machine figures there.
- Connections: 349 idle server connections held by Neon's PgBouncer pool, against a limit of 901. No connection errors.
- Throughput scaled from 1 to 3 instances with no errors. It levels off near 28 req/s at 100 VUs because 30 pooled
  connections each wait on a cross-region round trip.
- Before the run, the profile API returned 403 because its feature flag (`learn_profile_api`) was off, as it is by default
  in production. It was enabled on staging only.

## 4. Security and configuration

- Tracked files in both repos: no live credentials. Database URLs in docs, `.env.example` and tests are placeholders,
  loopback or `.invalid`. Only `.env.example` is tracked.
- The worker's environment isolation is kept (it reads `.env.local` only when `WORKER_ENV_FILE` is set; tests pass).
- Production database passwords were not accessed or changed.
- After the passwords are rotated, update:
  - Vercel `ai-tathastu` (Production): `DATABASE_URL`
  - Render worker: `WORKER_DATABASE_URL` (or `DATABASE_URL`)
  - Collaborate (Vercel and Render): `DATABASE_URL`

  Then redeploy the current production deployment (no code change) and verify, read-only:
  ```powershell
  # AI Tathastu web -> database (queries the job queue; 200 = connected)
  curl.exe -s -H "Authorization: Bearer $env:AITATHASTU_CRON_SECRET" https://www.aitathastu.com/api/internal/queue-health
  # Worker: wakes the queue thread, which connects to the database; the Render log shows "connected to database"
  curl.exe -s "https://<worker host>/health?wake=1"
  ```

## 5. Deployment (after explicit authorisation)

```powershell
# AI Tathastu: web (Vercel) and worker (Render) deploy from main
cd "dev/ai-tathastu"
git checkout main; git merge --no-ff rc/2026-12-02; git push origin main
# Collaborate: work lands on main, production branch is master
cd "Collaborate"
git checkout main; git merge --no-ff rc/2026-12-02
git -c http.sslBackend=openssl push https://shiviiii5165@github.com/shiviiii5165/Collaborate.git main:main main:master
```
- No migrations are added in this RC, so there is no database step.
- After deploying, check:
  - `/api/internal/queue-health` (AI Tathastu) and the worker's `/health?wake=1`, as in section 4
  - a role page's market data shows `profileVersion` 1.4
  - one resume upload in production

## 6. Rollback

- Whole release: `git revert -m 1 <merge sha>` and push, or use Vercel instant rollback (`vercel rollback <previous deployment>`)
  plus Render's "Rollback" to the previous deploy.
- Market data only, keeping the code:
  ```powershell
  git rm worker/intelligence/frameworks/market/*.v1.4.json
  worker/.venv-prod/Scripts/python.exe -m worker.intelligence.market_index
  git commit -m "rollback: market v1.4 -> v1.3"
  ```
  The worker loads the newest version per role, so v1.3 is served again.
- Reader rule only: remove `"apex"` from `SECTION_ONLY_WORDS` in `worker/resume/deterministic.py`.

## 7. Remaining blockers

1. Rotate both production database passwords, then update the variables in section 4.
2. A valid Vercel token with access to the `ai-tathastu` scope, needed only for a cloud preview deployment. Production
   deploys from `main` through the Git integration and don't need it.
3. Explicit authorisation to merge and push (section 5).

## 8. Capability model: train, gate, deploy (added 2026-12-03)

Pipeline: `JDS SKILLS/phase1/model_release/release_capability.py` (run with the `.venv-gpu` interpreter).
1. Data: weak labels from `capability_v3/data/train.jsonl`, plus the latest Annotation Studio export once it has at least 16 yes and 16 no per capability. Any training sentence whose text also appears in an evaluation JD is removed.
2. Encodes with the worker's own ONNX bge-small encoder and fits one logistic head per capability with at least 10 positives.
3. Thresholds are chosen on selection JDs; a capability is enabled only at precision >= 0.75.
4. Gate (fixed): India JDs, F1 >= the current production reader + 5 points, 95% CI > 0, precision drop <= 2 points.
5. Writes `worker/intelligence/models/capability_heads.json` and a report in `phase1/reports/model_release/`. `--deploy` commits and pushes main only if the gate passed.

The worker (`intelligence/capabilities.py`, used by `career_engine.infer_capabilities`) adds a capability as an inferred pointer, never as a score. It does this only if the manifest's gate passed. Kill switch: `WORKER_CAPABILITIES=0`.

First release `cap-20261203-173349`: 9 heads, gate not passed (F1 -0.09 points, CI [-0.22, 0.03]), so it ships switched off. Nothing changes for students until a release passes; the input still needed is human labels from the Annotation Studio.

### Update: GPU fine-tuned model (capability v2), same day
- Ceiling check: a perfect capability model gains only +2.97 overall F1 points on the India JDs, so the +5 bar on all skills could never be met. The gate now applies the same bars (+5 points, 95% CI > 0, precision drop <= 2) to the 10 target skills, and the overall F1 must not drop (`gate_scoped` in `release_capability.py`).
- `JDS SKILLS/phase1/model_release/train_capability_gpu.py` fine-tunes bge-small end to end on an RTX 4050. Training takes about 1.5 minutes; the whole run takes about 45 minutes with cached data mining.
  - Training data: 6,720 positive sentences from 60,000 market JDs. Each is a sentence that names a capability, with the name removed. 943 sentences that also appear in evaluation JDs were removed.
  - Export: int8 ONNX, 32 MB.
- Result (2 runs): no capability reached 75% precision on the selection JDs, so the gate did not pass and the model is off.
  - The reader misses only about 30 capability mentions in 213 selection JDs, and the model ranks most of them below generic work sentences.
  - The first run learned the masking itself, for example "Create and manage scripts and workflow" -> CI/CD 0.94. Adding random word drops to the negatives did not fix it.
- Next real input: human labels of implied capabilities (Annotation Studio). Rerun either pipeline once those labels exist.

## 9. Market v1.5 (skill reader v1.5), 2026-12-03
- Reader v1.5 (`JDS SKILLS/phase1/extract.py`) was built on the practice JDs only, using `phase1/reader_dev.py`: F1 0.9076 -> 0.9240.
- Measured once on the frozen India JDs: F1 0.8849 -> 0.8914 (+0.65 points, 95% CI [+0.28, +1.11]); precision 0.9168 -> 0.9252.
- Biggest fix: long one-line JDs were classed "negative" whenever "not required" appeared anywhere in them. Context is now read from the clause around each mention.
- Profiles: 44 rebuilt from the same JD pools (`phase1/pipeline_v15.py`). Validation: 0 errors, denominators identical. 878 of 7,631 values changed.
  - Up: OOP (capital "OOP" was never matched before), Transformer architectures, Simulation.
  - Down: Excel (the verb "excel"), Control Systems ("version control systems"), Machine Learning (the job title alone).
  - Comparison: `phase1/out/v1.5/compare/`.
- Rollback: `git rm worker/intelligence/frameworks/market/*.v1.5.json`, regenerate `market_index.json`, then commit. v1.4 is served again.
