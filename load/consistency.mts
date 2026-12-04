// Cross-instance consistency against several LOCAL app instances sharing one LOCAL Postgres.
//   node load/consistency.mts <tokens.json> <port,port,...> [users=20]
// For each user (a different instance pair every time):
//  1. session: the same cookie is accepted by every instance;
//  2. read-your-write: a widget pref written on instance A is read back on every other instance immediately;
//  3. revocation: after the account's session_version is bumped (what "sign out everywhere" does),
//     every instance rejects the old cookie on its next request.
// The account's session_version is restored afterwards so the seeded tokens stay usable.
import { readFileSync } from "node:fs";

import pg from "pg";

import { E2E_ENV } from "../e2e/support/env.ts";

const [tokensFile, portsArg, usersArg = "20"] = process.argv.slice(2);
if (!["127.0.0.1", "localhost"].includes(new URL(E2E_ENV.DATABASE_URL).hostname)) throw new Error("refusing non-local database");
const ports = portsArg.split(",").map(Number);
const sessions = (JSON.parse(readFileSync(tokensFile, "utf8")) as { id: string; cookie: string }[]).slice(50, 50 + Number(usersArg));
const db = new pg.Client({ connectionString: E2E_ENV.DATABASE_URL });
await db.connect();

const call = (port: number, cookie: string, path: string, init: RequestInit = {}) =>
  fetch(`http://localhost:${port}${path}`, {
    ...init,
    redirect: "manual",
    headers: { Cookie: `authjs.session-token=${cookie}`, Origin: `http://localhost:${port}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });

const result = { users: sessions.length, sessionChecks: 0, sessionFailures: 0, rywChecks: 0, rywStale: 0, revocationChecks: 0, revocationLeaks: 0 };
for (const [i, s] of sessions.entries()) {
  // 1. session accepted everywhere
  for (const p of ports) {
    result.sessionChecks++;
    if ((await call(p, s.cookie, "/api/dashboard/status")).status !== 200) result.sessionFailures++;
  }
  // 2. read-your-write across instances
  const writer = ports[i % ports.length];
  const pinned = i % 2 === 0;
  const w = await call(writer, s.cookie, "/api/widget-prefs", { method: "POST", body: JSON.stringify({ widgetId: "mentee_requests", pinned }) });
  if (w.status !== 200) throw new Error(`write failed on ${writer}: ${w.status} ${await w.text()}`);
  for (const p of ports.filter((x) => x !== writer)) {
    result.rywChecks++;
    const prefs = (await (await call(p, s.cookie, "/api/widget-prefs")).json()) as { prefs?: { widgetId: string; pinned: boolean }[] } | { widgetId: string; pinned: boolean }[];
    const list = Array.isArray(prefs) ? prefs : (prefs.prefs ?? []);
    if (list.find((x) => x.widgetId === "mentee_requests")?.pinned !== pinned) result.rywStale++;
  }
  // 3. revocation seen by every instance
  const { rows: [{ session_version: before }] } = await db.query("SELECT session_version FROM users WHERE id = $1", [s.id]);
  await db.query("UPDATE users SET session_version = session_version + 1 WHERE id = $1", [s.id]);
  for (const p of ports) {
    result.revocationChecks++;
    if ((await call(p, s.cookie, "/api/dashboard/status")).status === 200) result.revocationLeaks++;
  }
  await db.query("UPDATE users SET session_version = $2 WHERE id = $1", [s.id, before]);
}
await db.end();
console.log(JSON.stringify(result));
if (result.sessionFailures || result.rywStale || result.revocationLeaks) process.exit(1);
