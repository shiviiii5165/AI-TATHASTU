/**
 * Performance benchmark (opt-in: PERF_BENCH=<label>). Runs against the e2e stack: production build (next start) and
 * its isolated database, with a seeded student whose intelligence is fully computed. For each target it measures
 * server-rendered responses through Playwright's request API (no browser rendering): one cold request, 10 warm-up
 * requests, then N timed sequential requests, plus a concurrency burst. Writes JSON to PERF_OUT (default
 * test-results/perf-<label>.json). Never part of the normal suite: skipped unless PERF_BENCH is set.
 */
import { writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { E2E_PORTS } from "./support/env";
import { createUser, seedComputedProfile, signIn, sql } from "./support/fixtures";

const N = Number(process.env.PERF_N ?? 100);
const CONCURRENCY = Number(process.env.PERF_CONCURRENCY ?? 10);

const quantile = (xs: number[], p: number) => xs[Math.min(xs.length - 1, Math.floor(p * xs.length))];
const round = (x: number) => Math.round(x * 10) / 10;

async function measure(request: APIRequestContext, url: string, opts: { n?: number; warm?: number; burst?: number } = {}) {
  const n = opts.n ?? N;
  const time = async () => {
    const t = performance.now();
    const r = await request.get(url, { maxRedirects: 0 });
    await r.body();
    return { ms: performance.now() - t, status: r.status(), bytes: (await r.body()).length };
  };
  const cold = await time();
  // SQL statements per request (all clients of the e2e database; requests are sequential here, so it is this route's).
  const stats = async () => (await (await fetch(`http://127.0.0.1:${E2E_PORTS.r2}/__db/stats`)).json()).statements as number;
  const s0 = await stats();
  for (let i = 0; i < 5; i++) await time();
  const sqlPerRequest = ((await stats()) - s0) / 5;
  let statements: string[] | undefined;
  if (process.env.PERF_SQL_LOG) {
    await fetch(`http://127.0.0.1:${E2E_PORTS.r2}/__db/log`); // start / reset recording
    await time();
    statements = await (await fetch(`http://127.0.0.1:${E2E_PORTS.r2}/__db/log`)).json();
  }
  for (let i = 0; i < (opts.warm ?? 10); i++) await time();
  const warm: number[] = [];
  let errors = 0;
  let bytes = 0;
  for (let i = 0; i < n; i++) {
    const r = await time();
    warm.push(r.ms);
    bytes = r.bytes;
    if (r.status >= 400) errors++;
  }
  warm.sort((a, b) => a - b);
  const t0 = performance.now();
  const burst = await Promise.all(Array.from({ length: opts.burst ?? CONCURRENCY * 5 }, () => time()));
  const burstMs = performance.now() - t0;
  const bl = burst.map((b) => b.ms).sort((a, b) => a - b);
  return {
    url,
    status: cold.status,
    sql_per_request: sqlPerRequest,
    ...(statements ? { statements } : {}),
    bytes,
    cold_ms: round(cold.ms),
    p50_ms: round(quantile(warm, 0.5)),
    p95_ms: round(quantile(warm, 0.95)),
    p99_ms: round(quantile(warm, 0.99)),
    seq_throughput_rps: round(1000 / (warm.reduce((a, b) => a + b, 0) / warm.length)),
    burst: { requests: burst.length, p50_ms: round(quantile(bl, 0.5)), p95_ms: round(quantile(bl, 0.95)), rps: round(burst.length / (burstMs / 1000)), errors: burst.filter((b) => b.status >= 400).length },
    errors,
  };
}

test("performance benchmark", async ({ browser }) => {
  test.skip(!process.env.PERF_BENCH, "set PERF_BENCH=<label> to run the benchmark");
  test.setTimeout(30 * 60_000);
  await sql.query("DELETE FROM users WHERE email = 'admin@e2e.test'");
  const student = await createUser("Perf Student", "done");
  await seedComputedProfile(student.id);
  const admin = await createUser("Perf Admin", "done", "admin@e2e.test");

  const sc = await browser.newContext();
  await signIn(sc, student, { onboarded: true });
  const ac = await browser.newContext();
  await signIn(ac, admin, { onboarded: true });

  // The people preview is rate limited to 60 requests per minute per user (route.ts): stay under it (1 + 4 + 40 + 10).
  const targets: Array<[string, APIRequestContext, string, { n?: number; warm?: number; burst?: number }?]> = [
    ["dashboard page", sc.request, "/dashboard"],
    ["skills page (skill gap)", sc.request, "/skills"],
    ["ERIS page (readiness + roadmap)", sc.request, "/eris"],
    ["dashboard status API", sc.request, "/api/dashboard/status"],
    ["people preview API", sc.request, "/api/collaboration/matches", { n: 40, warm: 4, burst: 10 }],
    ["onboarding step page (career direction)", sc.request, "/onboarding/career-direction"],
    ["admin career frameworks", ac.request, "/admin/intelligence/frameworks"],
  ];
  const results: Record<string, unknown> = {};
  for (const [name, req, url, opts] of targets) {
    results[name] = await measure(req, url, opts);
    expect((results[name] as { errors: number }).errors, name).toBe(0);
  }
  const out = process.env.PERF_OUT ?? test.info().outputPath(`perf-${process.env.PERF_BENCH}.json`);
  writeFileSync(out, JSON.stringify({ label: process.env.PERF_BENCH, n: N, concurrency: CONCURRENCY, at: new Date().toISOString(), results }, null, 1));
  console.log(JSON.stringify(results, null, 1));
  await sc.close();
  await ac.close();
});
