// Prints a perf.spec.ts result, or a before/after comparison: node e2e/perf-compare.mjs before.json [after.json]
import { readFileSync } from "node:fs";

const [a, b] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, "utf8")));
const pad = (s, n) => String(s).padEnd(n);
for (const [name, x] of Object.entries(a.results)) {
  const y = b?.results[name];
  const d = (k) => (y ? ` -> ${y[k]} (${(((y[k] - x[k]) / x[k]) * 100).toFixed(0)}%)` : "");
  console.log(
    `${pad(name, 42)} status=${x.status} ${Math.round(x.bytes / 1024)}kB  sql=${x.sql_per_request ?? "?"}${y ? ` -> ${y.sql_per_request ?? "?"}` : ""}  p50=${x.p50_ms}${d("p50_ms")}  p95=${x.p95_ms}${d("p95_ms")}  ` +
      `cold=${x.cold_ms}${d("cold_ms")}  burst_p95=${x.burst.p95_ms}${y ? ` -> ${y.burst.p95_ms}` : ""}  burst_rps=${x.burst.rps}${y ? ` -> ${y.burst.rps}` : ""}  errors=${x.errors + x.burst.errors}${y ? `/${y.errors + y.burst.errors}` : ""}`,
  );
}
