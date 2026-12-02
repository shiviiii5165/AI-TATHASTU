import { spawn } from "node:child_process";
import { E2E_ENV } from "../e2e/support/env.ts";
const env = { LOCAL_DB_POOL_MAX: "40", ...process.env, ...E2E_ENV };
spawn(process.execPath, ["--inspect=127.0.0.1:9239", "node_modules/next/dist/bin/next", "start", "-p", "3100"], { env, stdio: "inherit" });
