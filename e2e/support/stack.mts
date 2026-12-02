// The E2E stack, started by playwright.config.ts before the app:
//  - a fresh in-memory Postgres (PGlite) with every migration applied, served
//    over TCP so the Next app (node-postgres) and the tests share it;
//  - a fake R2: accepts the browser's presigned PUT and answers the server's
//    HeadObject, so the real upload code runs end to end with no bucket. It
//    also serves a stand-in callback page for the integration (OAuth) tests.
// Plain Node (type stripping): `node e2e/support/stack.mts`.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

export const DB_PORT = Number(process.env.E2E_DB_PORT ?? 55433);
export const R2_PORT = Number(process.env.E2E_R2_PORT ?? 9100);
// Must match INTEGRATION_COLLABORATE_WEBHOOK_SECRET in e2e/support/env.ts.
const WEBHOOK_SECRET = "e2e-collab-webhook-secret-0123456789abcdef";
const webhookEvents: unknown[] = [];
export const dbStats: { statements: number; log: string[] | null } = { statements: 0, log: null };

/** What an integrated app must do: HMAC over the raw body, 5-minute window. */
function verifySignature(raw: Buffer, header: string | undefined) {
  const m = header?.match(/^t=(\d+),v1=([0-9a-f]{64})$/);
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const expected = createHmac("sha256", WEBHOOK_SECRET).update(`${m[1]}.`).update(raw).digest();
  return timingSafeEqual(Buffer.from(m[2], "hex"), expected);
}

async function startDatabase() {
  const db = await PGlite.create();
  const dir = path.resolve(import.meta.dirname, "../../src/db/migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql") && !f.startsWith("._")).sort()) {
    for (const stmt of readFileSync(path.join(dir, file), "utf8").split("--> statement-breakpoint")) {
      const trimmed = stmt.trim();
      if (!trimmed) continue;
      if (trimmed.startsWith("CREATE EXTENSION")) continue;

      const cleaned = trimmed
        .replace(/vector\(\d+\)/g, "real[]")
        .replace(/(?<!ts)vector/g, "real[]") // pgvector only: full-text tsvector is native
        .replace(/USING hnsw \([^)]+\)/g, "")
        .replace(/vector_cosine_ops/g, "");

      try {
        await db.exec(cleaned);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.includes("already exists") && !msg.includes("syntax error")) {
          throw err;
        }
      }
    }
  }
  try {
    await db.exec(`
      CREATE OR REPLACE FUNCTION cosine_distance(a real[], b real[]) RETURNS float AS $$
        SELECT CASE WHEN a IS NULL OR b IS NULL THEN NULL ELSE 0.0::float END;
      $$ LANGUAGE SQL IMMUTABLE;
      DO $$ BEGIN
        CREATE OPERATOR <=> (FUNCTION = cosine_distance, LEFTARG = real[], RIGHTARG = real[]);
      EXCEPTION WHEN duplicate_object THEN NULL;
      END $$;
    `);
  } catch {}

  // Statement counter for the performance benchmark (e2e/perf.spec.ts reads it via GET /__db/stats on the fake R2):
  // counts simple-protocol queries ('Q') and extended-protocol executes ('E') from every client.
  // pglite-socket 0.2.11 forwards every client message through execProtocolRawStream.
  const raw = db.execProtocolRawStream.bind(db);
  db.execProtocolRawStream = (async (message: Uint8Array, opts?: unknown) => {
    for (let i = 0; i < message.length; ) {
      const type = message[i];
      const len = (message[i + 1] << 24) | (message[i + 2] << 16) | (message[i + 3] << 8) | message[i + 4];
      if (len < 4 || i + 1 + len > message.length) break;
      if (type === 0x51 /* Q */ || type === 0x45 /* E */) dbStats.statements++;
      // Statement text for GET /__db/log (diagnosis only): Q carries it directly, Parse ('P') after the statement name.
      if (dbStats.log && (type === 0x51 || type === 0x50)) {
        let s = i + 5;
        if (type === 0x50) {
          while (s < i + 1 + len && message[s] !== 0) s++; // skip the statement name
          s++;
        }
        let e = s;
        while (e < i + 1 + len && message[e] !== 0) e++;
        dbStats.log.push(Buffer.from(message.subarray(s, e)).toString("utf8").replace(/\s+/g, " ").slice(0, 160));
      }
      i += 1 + len;
    }
    return raw(message, opts as never);
  }) as typeof db.execProtocolRawStream;
  const server = new PGLiteSocketServer({ db, port: DB_PORT, host: "127.0.0.1", maxConnections: 64 });
  server.addEventListener("error", (e) => console.error("[e2e-db] server error:", (e as CustomEvent).detail));
  await server.start();
  // pglite-socket 0.2.11 leaks a connection slot when a client is reset instead of closed (a Playwright worker or child
  // script exiting on Windows): handleError -> detach() removes the socket's "close" listener, and the server frees the
  // slot only on that "close". ~2 slots leaked per core-flow run; at maxConnections (64, about 25 runs) every new
  // connection was refused and the app saw "Connection terminated unexpectedly" mid-onboarding. Release the slots of
  // handlers that are fully detached (inactive, no socket): such a handler can never serve a query again.
  const handlers = (server as unknown as { handlers: Set<{ active: boolean; socket: unknown }> }).handlers;
  setInterval(() => {
    for (const h of handlers) if (!h.active && !h.socket) handlers.delete(h);
  }, 1_000).unref();
  if (process.env.E2E_DB_DEBUG) {
    setInterval(async () => {
      const mem = process.memoryUsage();
      let dbSize = "?";
      try {
        dbSize = String((await db.query<{ s: string }>("SELECT pg_size_pretty(pg_database_size(current_database())) AS s")).rows[0]?.s);
      } catch (err) {
        dbSize = `query failed: ${err instanceof Error ? err.message : String(err)}`;
      }
      const wasm = (db as unknown as { Module?: { HEAP8?: { length: number } } }).Module?.HEAP8?.length;
      console.error(`[e2e-db] rss=${(mem.rss / 2 ** 20).toFixed(0)}MB heap=${(mem.heapUsed / 2 ** 20).toFixed(0)}MB wasm=${wasm ? (wasm / 2 ** 20).toFixed(0) + "MB" : "?"} db=${dbSize} conns=${server.getStats().activeConnections}`);
    }, 15_000).unref();
  }
}

type StoredObject = { size: number; type: string; sha256: string };

function startFakeR2() {
  const objects = new Map<string, StoredObject>();
  const cors = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "PUT, HEAD, GET",
    "Access-Control-Allow-Headers": "content-type, x-amz-checksum-sha256",
    "Access-Control-Expose-Headers": "ETag",
  };

  const server = createServer((req, res) => {
    const key = new URL(req.url ?? "/", "http://r2").pathname;
    if (key === "/health") return res.writeHead(200).end("ok");
    if (key === "/__db/stats") return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ statements: dbStats.statements }));
    // Statement texts since the last call (diagnosis): first call starts recording.
    if (key === "/__db/log") {
      const out = dbStats.log ?? [];
      dbStats.log = [];
      return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(out));
    }
    // Stands in for an integrated app's OAuth callback page (e2e/integrations.spec.ts).
    if (req.method === "GET" && key.endsWith("/callback")) {
      return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>Callback</title><p>Signed in.</p>");
    }
    if (req.method === "OPTIONS") return res.writeHead(204, cors).end();

    // Stand-in for Collaborate's webhook receiver.
    if (key === "/collaborate/webhook" && req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const raw = Buffer.concat(chunks);
        if (!verifySignature(raw, req.headers["x-ait-signature"] as string | undefined)) return res.writeHead(401).end("bad signature");
        webhookEvents.push({ delivery: req.headers["x-ait-delivery"], ...JSON.parse(raw.toString()) });
        res.writeHead(204).end();
      });
      return;
    }
    if (key === "/collaborate/webhook/events") {
      return res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(webhookEvents));
    }

    if (req.method === "PUT") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks);
        const sha256 = createHash("sha256").update(body).digest("base64");
        // R2 rejects a body that doesn't match the signed checksum; so do we.
        if (req.headers["x-amz-checksum-sha256"] !== sha256) {
          return res.writeHead(400, cors).end("BadDigest");
        }
        objects.set(key, { size: body.length, type: String(req.headers["content-type"] ?? ""), sha256 });
        // Cross-app journey (load/xapp-journey.mts): mirror uploads to a folder the real worker reads
        // (WORKER_LOCAL_STORAGE_DIR); the path-style key is /<bucket>/<object key>.
        if (process.env.E2E_R2_MIRROR_DIR) {
          const file = path.join(process.env.E2E_R2_MIRROR_DIR, ...key.split("/").slice(2));
          mkdirSync(path.dirname(file), { recursive: true });
          writeFileSync(file, body);
        }
        res.writeHead(200, { ...cors, ETag: `"${sha256}"` }).end();
      });
      return;
    }

    // ListObjectsV2 (path-style: GET /<bucket>?list-type=2&prefix=...), for account deletion's sweep.
    const query = new URL(req.url ?? "/", "http://r2").searchParams;
    if (req.method === "GET" && query.get("list-type") === "2") {
      const bucket = `${key.replace(/\/$/, "")}/`;
      const prefix = query.get("prefix") ?? "";
      const keys = [...objects.keys()].filter((k) => k.startsWith(bucket + prefix)).map((k) => k.slice(bucket.length));
      const contents = keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("");
      return res
        .writeHead(200, { "Content-Type": "application/xml" })
        .end(`<?xml version="1.0"?><ListBucketResult><KeyCount>${keys.length}</KeyCount><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`);
    }

    if (req.method === "HEAD") {
      const obj = objects.get(key);
      if (!obj) return res.writeHead(404).end();
      return res
        .writeHead(200, { "Content-Length": obj.size, "Content-Type": obj.type, "x-amz-checksum-sha256": obj.sha256 })
        .end();
    }
    if (req.method === "DELETE") {
      objects.delete(key);
      return res.writeHead(204).end();
    }
    res.writeHead(405, cors).end();
  });
  return new Promise<void>((resolve) => server.listen(R2_PORT, "127.0.0.1", resolve));
}

await startDatabase();
await startFakeR2();
console.log(`e2e stack: postgres on 127.0.0.1:${DB_PORT}, fake R2 on 127.0.0.1:${R2_PORT}`);
