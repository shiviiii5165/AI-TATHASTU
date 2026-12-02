import { spawnSync } from "node:child_process";
import { E2E_ENV } from "../e2e/support/env.ts";
const r = spawnSync("npx", ["next", "build"], { env: { ...process.env, ...E2E_ENV }, stdio: "inherit", shell: process.platform === "win32" });
process.exit(r.status ?? 1);
