// LOCAL load DB only: marks one seeded user as admin and mints its session cookie.
import { writeFileSync } from "node:fs";
import { encode } from "next-auth/jwt";
import pg from "pg";
import { E2E_ENV } from "../e2e/support/env.ts";
const out = process.argv[2] ?? "admin.json";
if (!["127.0.0.1", "localhost"].includes(new URL(E2E_ENV.DATABASE_URL).hostname)) throw new Error("refusing non-local database");
const db = new pg.Client({ connectionString: E2E_ENV.DATABASE_URL });
await db.connect();
const { rows: [u] } = await db.query(`UPDATE users SET is_admin = true WHERE email = 'load-1@example.test' RETURNING id, email, session_version`);
const cookie = await encode({ token: { sub: u.id, email: u.email, onboarded: true, admin: true, sessionVersion: u.session_version, authTime: Math.floor(Date.now() / 1000) }, secret: E2E_ENV.AUTH_SECRET, salt: "authjs.session-token", maxAge: 12 * 3600 });
writeFileSync(out, JSON.stringify([{ id: u.id, cookie }]));
await db.end();
