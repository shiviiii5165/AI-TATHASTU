import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
const url = process.argv[2];
if (!/@127\.0\.0\.1:/.test(url)) throw new Error("local only");
const pool = new pg.Pool({ connectionString: url, max: 2 });
await pool.query("CREATE EXTENSION IF NOT EXISTS vector");
await migrate(drizzle({ client: pool }), { migrationsFolder: "src/db/migrations" });
console.log("migrated", url.split("/").pop()); await pool.end();
