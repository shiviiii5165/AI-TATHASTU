import { spawn } from "node:child_process";
import { E2E_ENV } from "../e2e/support/env.ts";
// Usage: node load/serve-inspect.mts [port=3100] [inspectPort=9239]. Direct node (no npx/shell pipe, which caps throughput).
const port = process.argv[2] ?? "3100";
const inspect = process.argv[3] ?? "9239";
const env = { LOCAL_DB_POOL_MAX: "40", ...process.env, ...E2E_ENV };
spawn(process.execPath, [`--inspect=127.0.0.1:${inspect}`, "node_modules/next/dist/bin/next", "start", "-p", port], { env, stdio: "inherit" });
