// Fixed-concurrency ladder for SLO measurement against a LOCAL stack (load/serve.mts +
// load/pg-setup.mts + load/seed.mts). One run per VU level, no think time, so the
// numbers are per-route latency under saturation at that concurrency.
//   docker run --rm -v "$PWD/load:/load" -v "<tokens dir>:/data" -e BASE=http://host.docker.internal:3100 \
//     -e VUS=25 -e DUR=60s grafana/k6:0.54.0 run --summary-export /data/ladder-25.json /load/ladder.js
import { check } from "k6";
import http from "k6/http";
import { SharedArray } from "k6/data";
import { Rate, Trend } from "k6/metrics";

// One URL or several comma-separated: VUs are spread round-robin, each sticks to one instance.
const BASES = (__ENV.BASE || "http://host.docker.internal:3100").split(",");
const sessions = new SharedArray("sessions", () => JSON.parse(open(__ENV.TOKENS || "/data/tokens.json")));
const ROUTES = {
  dashboard: "/dashboard",
  skills_gap: "/skills",
  readiness_roadmap: "/learning",
  dashboard_status: "/api/dashboard/status",
  profile_me: "/api/profile/v1/me?module=learn",
  role_selection: "/onboarding/career-direction",
};
const trends = Object.fromEntries(Object.keys(ROUTES).map((k) => [k, new Trend(`t_${k}`, true)]));
const errors = new Rate("errors");

export const options = {
  scenarios: { ladder: { executor: "constant-vus", vus: Number(__ENV.VUS || 10), duration: __ENV.DUR || "60s" } },
  summaryTrendStats: ["p(50)", "p(95)", "p(99)", "avg", "count"],
};

export default function () {
  const s = sessions[(__VU - 1) % sessions.length];
  const params = { headers: { Cookie: `authjs.session-token=${s.cookie}` }, redirects: 0 };
  for (const [name, path] of Object.entries(ROUTES)) {
    const r = http.get(`${BASES[__VU % BASES.length]}${path}`, params);
    trends[name].add(r.timings.duration);
    const ok = check(r, { "2xx": (x) => x.status >= 200 && x.status < 300 });
    errors.add(!ok);
    if (!ok && __ENV.LOG_FAILS) console.warn(`FAIL ${name} ${r.status} ${r.error || ""} vu=${__VU} iter=${__ITER}`);
  }
}
