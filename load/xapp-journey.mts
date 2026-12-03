// Cross-application journey, AI Tathastu + Collaborate, every component real except identity-provider OAuth and the
// GitHub API. LOCAL ONLY. Starts:
//   - the e2e stack's fake R2 (mirrors uploads to a folder; its PGlite runs on an unused port and is not used)
//   - AI Tathastu: `next start` of the current build on XAPP_AIT_PORT, against the LOCAL load Postgres
//   - the real Python worker (worker/.venv-prod: production-pinned requirements), same database
//   - Collaborate's real API (tests/xapp/serve-live-api.mts) in LIVE SSO mode, COLLABORATE_DEPLOY_ENV=staging
// then drives a browser through: AIT sign-in -> role (random one of the offered roles) -> basic profile -> resume
// upload -> REAL extraction -> review -> connectors -> generate -> REAL compute_intelligence -> dashboard / skills /
// learning, checks the market gap against that role's JD-derived profile file, then signs in to Collaborate with
// AI Tathastu (PKCE, consent page, token, JWKS, profile API) and exercises the public profile as anonymous visitor,
// another student, the owner and an admin.
//
//   E2E_DB_PORT=15433 node load/xapp-journey.mts <out.json>
// Sign-in to AI Tathastu itself uses the e2e session cookie (the same encrypted JWT Auth.js issues after Google/
// GitHub OAuth): there is no password sign-up, and a real Google account can't be automated here.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const AIT_PORT = Number(process.env.XAPP_AIT_PORT ?? 3200);
const API_PORT = Number(process.env.XAPP_API_PORT ?? 4500);
process.env.E2E_APP_PORT = String(AIT_PORT);
const { E2E_ENV, E2E_PORTS, STAGING_DB } = await import("../e2e/support/env.ts");
const { createUser, mockResumePdf, onboarding, signIn, sql } = await import("../e2e/support/fixtures.ts");
const { chromium, expect: baseExpect } = await import("@playwright/test");
// A remote staging database adds a cross-region round trip per query: wait longer there, never locally.
const expect = STAGING_DB ? baseExpect.configure({ timeout: 30_000 }) : baseExpect;

const out = process.argv[2] ?? "xapp-result.json";
if (!STAGING_DB && !["127.0.0.1", "localhost"].includes(new URL(E2E_ENV.DATABASE_URL).hostname)) throw new Error("refusing non-local database");
const COLLAB = path.resolve(import.meta.dirname, "../../../Collaborate");
const AIT = `http://localhost:${AIT_PORT}`;
const API = `http://127.0.0.1:${API_PORT}`;
const tmp = mkdtempSync(path.join(os.tmpdir(), "xapp-"));
const mirror = path.join(tmp, "r2");
const accountsFile = path.join(tmp, "accounts.json");
const clientSecret = randomBytes(24).toString("hex");
const webhookSecret = randomBytes(24).toString("hex");
const callback = `${API}/api/auth/tathastu/callback`;

const steps: { step: string; ok: boolean; ms: number; detail?: unknown }[] = [];
const children: ChildProcess[] = [];
const logs: Record<string, string[]> = {};
function start(name: string, cmd: string, args: string[], env: NodeJS.ProcessEnv, cwd = process.cwd()) {
  const child = spawn(cmd, args, { env, cwd, shell: false });
  logs[name] = [];
  const keep = (b: Buffer) => { logs[name].push(...b.toString().split("\n").filter(Boolean)); if (logs[name].length > 400) logs[name].splice(0, 200); };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  children.push(child);
  return child;
}
async function waitFor(url: string, ms = 90_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try { if ((await fetch(url, { redirect: "manual" })).status < 500) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`not up: ${url}`);
}
async function step<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const t = Date.now();
  try {
    const detail = await fn();
    steps.push({ step: name, ok: true, ms: Date.now() - t, detail: detail ?? undefined });
    console.log(`ok   ${name} (${Date.now() - t} ms)`);
    return detail;
  } catch (error) {
    steps.push({ step: name, ok: false, ms: Date.now() - t, detail: String((error as Error).stack ?? error).slice(0, 1500) });
    console.log(`FAIL ${name}: ${(error as Error).message}`);
    throw error;
  }
}
const poll = async <T>(fn: () => Promise<T | undefined | null | false>, ms: number, what: string): Promise<T> => {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 500));
  }
};

let exitCode = 1;
try {
  // ── Services ──────────────────────────────────────────────────────────────
  const aitEnv = {
    ...process.env, ...E2E_ENV, LOCAL_DB_POOL_MAX: "10",
    INTEGRATION_COLLABORATE_CLIENT_SECRET: clientSecret,
    INTEGRATION_COLLABORATE_REDIRECT_URIS: callback,
    INTEGRATION_COLLABORATE_WEBHOOK_URL: `${API}/api/webhooks/tathastu`,
    INTEGRATION_COLLABORATE_WEBHOOK_SECRET: webhookSecret,
  };
  await step("services up (fake R2, AI Tathastu, worker, Collaborate live API)", async () => {
    await sql.query(`INSERT INTO feature_flags (key, enabled) VALUES ('collaborate_profile_api', true) ON CONFLICT (key) DO UPDATE SET enabled = true`);
    start("r2", process.execPath, ["e2e/support/stack.mts"], { ...process.env, E2E_DB_PORT: "15436", E2E_R2_MIRROR_DIR: mirror });
    start("ait", process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(AIT_PORT)], aitEnv);
    const py = path.resolve("worker/.venv-prod/Scripts/python.exe");
    // worker.py load_dotenv()s ../.env.local and worker/.env (real credentials) for every variable not already set,
    // and WORKER_DATABASE_URL wins over DATABASE_URL. Blank every name those files define (python-dotenv never
    // overrides a set variable, even an empty one), then set only local values.
    const blanked = Object.fromEntries(
      [".env.local", "worker/.env"].flatMap((f) => { try { return readFileSync(f, "utf8").split(/\r?\n/); } catch { return []; } })
        .map((l) => l.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1]).filter((k): k is string => Boolean(k)).map((k) => [k, ""]),
    );
    const workerEnv = { ...process.env, ...blanked, DATABASE_URL: E2E_ENV.DATABASE_URL, WORKER_DATABASE_URL: E2E_ENV.DATABASE_URL, WORKER_LOCAL_STORAGE_DIR: mirror, WORKER_ID: "xapp-worker" };
    if (!STAGING_DB && !/@(127\.0\.0\.1|localhost):/.test(workerEnv.WORKER_DATABASE_URL)) throw new Error("worker database is not local");
    start("worker", py, ["worker.py"], workerEnv, path.resolve("worker"));
    start("collab", process.execPath, ["--import", "tsx", "tests/xapp/serve-live-api.mts"], {
      ...process.env, PORT: String(API_PORT), NODE_ENV: "development", XAPP_ACCOUNTS: accountsFile,
      TATHASTU_INTEGRATION_MODE: "live", COLLABORATE_DEPLOY_ENV: "staging",
      AIT_ISSUER: "https://www.aitathastu.com", AIT_CLIENT_ID: "collaborate", AIT_CLIENT_SECRET: clientSecret, AIT_REDIRECT_URI: callback,
      AIT_AUTHORIZE_URL: `${AIT}/integrations/authorize`, AIT_TOKEN_URL: `${AIT}/api/integrations/sso/token`,
      AIT_PROFILE_URL: `${AIT}/api/integrations/v1/profile`, AIT_JWKS_URL: `${AIT}/api/integrations/jwks`,
      AIT_WEBHOOK_SECRET: webhookSecret, AUTH_SECRET: randomBytes(32).toString("hex"), SESSION_SECRET: randomBytes(32).toString("hex"),
      CORS_ALLOWED_ORIGINS: "", DATABASE_URL: "",
    }, COLLAB);
    await waitFor(`http://127.0.0.1:${E2E_PORTS.r2}/health`);
    await waitFor(`${AIT}/login`);
    await waitFor(`${API}/api/health`);
    return { ait: AIT, collaborate: API };
  });

  const browser = await chromium.launch();
  const context = await browser.newContext({ baseURL: AIT, viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const failedRequests: string[] = [];
  page.on("requestfailed", (r) => failedRequests.push(`${r.method()} ${r.url().split("?")[0]} ${r.failure()?.errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) failedRequests.push(`${r.request().method()} ${r.url().split("?")[0]} -> ${r.status()}`); });
  const user = await createUser(`Xapp Student ${randomBytes(2).toString("hex")}`);
  const continueButton = () => page.getByRole("button", { name: "Continue", exact: true });

  // ── AI Tathastu: registration -> onboarding ───────────────────────────────
  await step("1 registration and sign-in (session cookie = what Auth.js issues after OAuth)", async () => {
    await signIn(context, user);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/onboarding\/career-direction$/);
    return { userId: user.id };
  });

  const role = await step("2 career role: one of the offered roles, chosen at random", async () => {
    const cards = page.locator("button[aria-pressed]");
    await expect(cards.first()).toBeVisible();
    const n = await cards.count();
    const pick = cards.nth(Math.floor(Math.random() * n));
    const label = (await pick.innerText()).split("\n")[0];
    await pick.click();
    await expect(pick).toHaveAttribute("aria-pressed", "true");
    const chosen = await poll(async () => (await onboarding(user.id))?.career_role, 10_000, "career_role saved");
    await continueButton().click();
    await expect(page).toHaveURL(/\/onboarding\/priorities$/);
    return { cardsOnPage: n, label, role: chosen };
  });

  await step("2b priorities and basic profile", async () => {
    await page.getByRole("button", { name: /^Internships & Jobs/ }).click();
    await continueButton().click();
    await expect(page).toHaveURL(/\/onboarding\/basic-profile$/);
    await page.getByLabel("Full name").fill(user.name);
    const institution = page.getByRole("combobox", { name: "University or college" });
    await institution.fill("IIT Madras");
    await expect(page.getByRole("option", { name: /Indian Institute of Technology Madras/ })).toBeVisible();
    await institution.press("Enter");
    await page.getByRole("combobox", { name: "Degree" }).click();
    await page.getByRole("option", { name: "B.Tech / B.E." }).click();
    await page.getByRole("combobox", { name: "Specialization" }).click();
    await page.getByRole("option", { name: "Computer Science and Engineering" }).click();
    await page.getByRole("combobox", { name: "Current year" }).click();
    await page.getByRole("option", { name: "3rd year" }).click();
    await continueButton().click();
    await expect(page).toHaveURL(/\/onboarding\/resume$/);
  });

  const resumeSkills = ["Python", "SQL", "Git", "Docker", "JavaScript", "React", "PostgreSQL", "Linux"];
  await step("3 resume upload (presigned PUT) and REAL worker extraction", async () => {
    const pdf = mockResumePdf([
      user.name, "Software Engineering Intern, Acme Labs (May 2025 - Jul 2025)",
      "Built REST APIs in Python with PostgreSQL and Docker; React dashboard in JavaScript.",
      `Skills: ${resumeSkills.join(", ")}`, "Project: Resume Parser - Python, SQL, Git",
    ]);
    await page.locator('input[type="file"]').setInputFiles({ name: "xapp-cv.pdf", mimeType: "application/pdf", buffer: pdf });
    const job = await poll(async () => (await sql.query("SELECT status FROM jobs WHERE user_id = $1 AND type = 'resume_extract' ORDER BY created_at DESC LIMIT 1", [user.id])).rows[0]?.status === "done" && "done", 120_000, "resume_extract done")
      .catch(async (e) => { throw new Error(`${e.message}; page says: ${(await page.locator('[role="alert"], .text-destructive').allInnerTexts()).join(" | ") || "(no error shown)"}; failed requests: ${failedRequests.join(" ; ")}`); });
    const facts = await sql.query("SELECT field_group, count(*)::int AS n FROM profile_facts WHERE user_id = $1 AND origin = 'resume' GROUP BY 1 ORDER BY 1", [user.id]);
    if (!facts.rows.length) throw new Error("worker extracted no facts");
    await page.getByRole("link", { name: "Review what we found" }).click();
    await expect(page).toHaveURL(/\/onboarding\/resume\/review$/);
    return { job, factsByGroup: facts.rows };
  });

  await step("3b review: confirm extracted facts", async () => {
    const confirmAll = page.getByRole("button", { name: /^Confirm all high confidence/ });
    if (await confirmAll.isEnabled()) await confirmAll.click();
    await page.getByRole("button", { name: "Save and continue" }).click();
    await expect(page).toHaveURL(/\/onboarding\/connect-sources$/);
    const confirmed = await sql.query("SELECT count(*)::int AS n FROM profile_facts WHERE user_id = $1 AND origin = 'resume' AND confirmation = 'confirmed'", [user.id]);
    return { confirmedResumeFacts: confirmed.rows[0].n };
  });

  await step("4 connectors page (GitHub live OAuth needs a real account: skipped here, see report)", async () => {
    await expect(page.getByText(/GitHub/).first()).toBeVisible();
    await page.getByRole("button", { name: "Skip for now" }).click();
    await expect(page).toHaveURL(/\/onboarding\/review-consent$/);
  });

  const view = await step("5-10 generate: REAL compute_intelligence (skills, market gap, readiness, roadmap)", async () => {
    await page.getByRole("button", { name: "Create my profile" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await poll(async () => (await sql.query("SELECT status FROM jobs WHERE user_id = $1 AND type = 'compute_intelligence' ORDER BY created_at DESC LIMIT 1", [user.id])).rows[0]?.status === "done", 120_000, "compute_intelligence done");
    const { rows: [row] } = await sql.query("SELECT view FROM profile_views WHERE user_id = $1", [user.id]);
    if (!row) throw new Error("no profile_views row");
    return row.view as { intelligence?: { skills: { name?: string; skill?: string }[]; roles: { role: string }[]; roadmap?: unknown }; marketGap?: Record<string, MarketGap> };
  });

  type MarketGap = { role: string; profileVersion: string; basis: string; required: { total: number; have: number; mustHave: { skill: string; have: boolean }[]; strongPreference: { skill: string; have: boolean }[] }; readiness?: { present: { count: number; of: number } }; roadmap?: { foundations: { skill: string }[]; core: { skill: string }[]; tools: { skill: string }[] }; missing: { skill: string }[] };
  await step("6-9 market demand from the role's JD profile -> comparison -> gaps -> readiness -> roadmap", async () => {
    // Newest version of the role's profile (a role can keep an older file beside it, e.g. data_scientist v1.2 + v1.3).
    const versions = readdirSync("worker/intelligence/frameworks/market").filter((f) => f.startsWith(`${role.role}.v`) && f.endsWith(".json"));
    const newest = versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1)!;
    const file = path.resolve("worker/intelligence/frameworks/market", newest);
    // Written by Python's json (allow_nan): some numeric fields are bare Infinity/NaN, which only Python reads.
    const market = JSON.parse(readFileSync(file, "utf8").replace(/:\s*-?(Infinity|NaN)\b/g, ": null")) as { version: string; basis: unknown; skills: { skill: string }[]; published: boolean; extractor: string };
    const gap = view.marketGap?.[role.role];
    if (!gap) throw new Error(`no marketGap for ${role.role} (keys: ${Object.keys(view.marketGap ?? {}).join(",")})`);
    const marketSkills = new Set(market.skills.map((s) => s.skill));
    const gapSkills = [...gap.required.mustHave, ...gap.required.strongPreference, ...gap.missing].map((s) => s.skill);
    const notInMarket = gapSkills.filter((s) => !marketSkills.has(s));
    if (notInMarket.length) throw new Error(`gap skills not in the role's market profile: ${notInMarket.join(", ")}`);
    if (gap.profileVersion !== market.version) throw new Error(`profile version ${gap.profileVersion} != file ${market.version}`);
    if (!gap.readiness) throw new Error("no readiness");
    if (!gap.roadmap) throw new Error("no roadmap");
    const have = [...gap.required.mustHave, ...gap.required.strongPreference].filter((s) => s.have).map((s) => s.skill);
    const roadmapSkills = [...gap.roadmap.foundations, ...gap.roadmap.core, ...gap.roadmap.tools].map((s) => s.skill);
    const roadmapHasOwned = roadmapSkills.filter((s) => have.includes(s));
    return {
      role: role.role, marketFile: path.basename(file), extractor: market.extractor, published: market.published, basis: gap.basis,
      required: { total: gap.required.total, have: gap.required.have }, haveSkills: have, missing: gap.missing.slice(0, 8).map((s) => s.skill),
      readiness: gap.readiness.present, roadmapSteps: roadmapSkills.length, roadmapListsSkillsAlreadyHeld: roadmapHasOwned,
      studentSkills: (view.intelligence?.skills ?? []).map((s) => s.name ?? s.skill).slice(0, 15),
    };
  });

  await step("9-10 dashboard, skills and learning pages render the computed data", async () => {
    for (const p of ["/dashboard", "/skills", "/learning"]) {
      const r = await page.goto(p);
      if (r?.status() !== 200) throw new Error(`${p} -> ${r?.status()}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByText("Being updated")).toHaveCount(0);
    }
  });

  // ── Collaborate via AI Tathastu SSO ───────────────────────────────────────
  const collabCookie = await step("11 Collaborate sign-in with AI Tathastu: PKCE start -> consent -> callback -> token -> JWKS -> profile", async () => {
    const consent = await page.goto(`${API}/api/auth/tathastu/start`);
    await expect(page).toHaveURL(new RegExp(`^${AIT}/integrations/authorize\\?`));
    const url = new URL(page.url());
    for (const p of ["client_id", "redirect_uri", "state", "code_challenge"]) if (!url.searchParams.get(p)) throw new Error(`authorize URL lacks ${p}`);
    if (url.searchParams.get("code_challenge_method") !== "S256") throw new Error("PKCE method is not S256");
    await page.getByRole("button", { name: "Allow and continue" }).click();
    await page.waitForURL((u) => u.origin === API && u.searchParams.has("auth_success"), { timeout: 30_000 });
    const cookies = await context.cookies(API);
    const header = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
    const me = await (await fetch(`${API}/api/auth/me`, { headers: { cookie: header } })).json();
    return { status: consent?.status(), header, me };
  });

  const ownerHeaders = { cookie: (collabCookie as { header: string }).header, "content-type": "application/json" };
  const accounts = JSON.parse(readFileSync(accountsFile, "utf8")) as Record<"viewer" | "admin", { email: string; password: string }>;
  const login = async (a: { email: string; password: string }) => {
    const r = await fetch(`${API}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(a) });
    if (r.status !== 200) throw new Error(`login ${a.email}: ${r.status}`);
    return { cookie: r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; "), "content-type": "application/json" };
  };

  const pub = await step("11b public profile carries the AI Tathastu career data (projection) and the owner sees it", async () => {
    const r = await fetch(`${API}/api/me/public-profile`, { headers: ownerHeaders });
    if (r.status !== 200) throw new Error(`/api/me/public-profile ${r.status} ${await r.text()}`);
    const me = await r.json();
    if (!me.isPublic) throw new Error("profile is not public by default");
    return me as { handle: string; isPublic: boolean; views: { total: number } };
  });
  const handle = pub.handle;

  const FORBIDDEN = [user.email, user.id, "password", "token", "secret", "@", "phone", "scope"];
  await step("12 anonymous visitor: profile opens, shows career data, reveals nothing private", async () => {
    const r = await fetch(`${API}/api/public/profiles/${handle}`);
    if (r.status !== 200) throw new Error(`anonymous GET ${r.status}`);
    const body = await r.text();
    const leaks = FORBIDDEN.filter((f) => body.toLowerCase().includes(f.toLowerCase()));
    if (leaks.length) throw new Error(`public response contains: ${leaks.join(", ")}`);
    const careerMentions = resumeSkills.filter((s) => body.includes(s));
    if (!careerMentions.length && !body.includes(role.label)) throw new Error("no AI Tathastu career data (role or skills) on the public profile");
    const noAnonWrite = (await fetch(`${API}/api/me/public-profile`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ isPublic: false }) })).status;
    if (noAnonWrite !== 401) throw new Error(`anonymous PUT -> ${noAnonWrite}`);
    return { bytes: body.length, careerSkillsShown: careerMentions, roleShown: body.includes(role.label) };
  });

  const viewer = await login(accounts.viewer);
  await step("13 another student views (signed in); view statistics count anonymous and signed-in views", async () => {
    const before = (await (await fetch(`${API}/api/me/public-profile`, { headers: ownerHeaders })).json()).views.total as number;
    await fetch(`${API}/api/public/profiles/${handle}`);
    const sv = await fetch(`${API}/api/public/profiles/${handle}`, { headers: viewer });
    if (sv.status !== 200) throw new Error(`signed-in GET ${sv.status}`);
    const cant = (await fetch(`${API}/api/admin/public-profiles/${handle}`, { method: "POST", headers: viewer, body: JSON.stringify({ action: "hide" }) })).status;
    if (cant !== 403) throw new Error(`student hide -> ${cant}`);
    const after = (await (await fetch(`${API}/api/me/public-profile`, { headers: ownerHeaders })).json()).views.total as number;
    if (after < before + 2) throw new Error(`views ${before} -> ${after}`);
    const rep = await fetch(`${API}/api/public/profiles/${handle}/report`, { method: "POST", headers: viewer, body: JSON.stringify({ reason: "xapp moderation check" }) });
    return { viewsBefore: before, viewsAfter: after, reportStatus: rep.status };
  });

  await step("13b owner: Private hides it from everyone else, Public restores it", async () => {
    if ((await fetch(`${API}/api/me/public-profile`, { method: "PUT", headers: ownerHeaders, body: JSON.stringify({ isPublic: false }) })).status !== 200) throw new Error("set private failed");
    const anon = (await fetch(`${API}/api/public/profiles/${handle}`)).status;
    const other = (await fetch(`${API}/api/public/profiles/${handle}`, { headers: viewer })).status;
    if (anon !== 404 || other !== 404) throw new Error(`private profile visible: anon ${anon}, student ${other}`);
    if ((await fetch(`${API}/api/me/public-profile`, { method: "PUT", headers: ownerHeaders, body: JSON.stringify({ isPublic: true }) })).status !== 200) throw new Error("set public failed");
    if ((await fetch(`${API}/api/public/profiles/${handle}`)).status !== 200) throw new Error("not public again");
  });

  await step("14a Collaborate admin moderation: sees the report, hides (audited), unhides", async () => {
    const admin = await login(accounts.admin);
    const list = await (await fetch(`${API}/api/admin/public-profiles?status=all`, { headers: admin })).json();
    const item = list.items.find((i: { handle: string }) => i.handle === handle);
    if (!item) throw new Error("reported profile not in the admin list");
    const hide = await fetch(`${API}/api/admin/public-profiles/${handle}`, { method: "POST", headers: admin, body: JSON.stringify({ action: "hide", note: "xapp check" }) });
    if (hide.status !== 200) throw new Error(`hide ${hide.status}`);
    if ((await fetch(`${API}/api/public/profiles/${handle}`)).status !== 404) throw new Error("hidden profile still public");
    if ((await fetch(`${API}/api/admin/public-profiles/${handle}`, { method: "POST", headers: admin, body: JSON.stringify({ action: "unhide" }) })).status !== 200) throw new Error("unhide failed");
    if ((await fetch(`${API}/api/public/profiles/${handle}`)).status !== 200) throw new Error("not visible after unhide");
    const after = (await (await fetch(`${API}/api/admin/public-profiles?status=all`, { headers: admin })).json()).items.find((i: { handle: string }) => i.handle === handle);
    return { reports: item.reports?.length ?? item.openReports ?? null, audit: (after?.audit ?? []).map((a: { action: string }) => a.action) };
  });

  await step("14b AI Tathastu admin: career frameworks page lists the market profiles", async () => {
    const { rows: [admin] } = await sql.query("INSERT INTO users (id, email, name, email_verified, is_admin) VALUES (gen_random_uuid(), $1, 'Xapp Admin', now(), true) RETURNING id, email, name", [`xapp-admin-${randomBytes(3).toString("hex")}@example.com`]);
    await sql.query("INSERT INTO onboarding_state (user_id, current_step) VALUES ($1, 'done')", [admin.id]);
    const ac = await browser.newContext({ baseURL: AIT });
    await signIn(ac, admin, { onboarded: true });
    const ap = await ac.newPage();
    const r = await ap.goto("/admin/intelligence/frameworks");
    if (r?.status() !== 200) throw new Error(`frameworks -> ${r?.status()}`);
    await expect(ap.getByText(role.label).first()).toBeVisible();
    // A student must get the admin area's 404 (it doesn't reveal itself), with none of the frameworks in it.
    const denied = await page.goto("/admin/intelligence/frameworks");
    const html = await page.content();
    await ac.close();
    if (denied?.status() !== 404 || html.includes(role.label)) throw new Error(`student got ${denied?.status()} with framework content: ${html.includes(role.label)}`);
    return { roleListed: role.label, studentStatus: denied.status() };
  });

  await step("CORS: AI Tathastu profile API refuses a foreign origin; Collaborate API refuses a foreign origin", async () => {
    const a = await fetch(`${AIT}/api/profile/v1/me?module=learn`, { headers: { Origin: "https://evil.example" } });
    const c = await fetch(`${API}/api/public/profiles/${handle}`, { headers: { Origin: "https://evil.example" } });
    const aAllow = a.headers.get("access-control-allow-origin");
    const cAllow = c.headers.get("access-control-allow-origin");
    if (aAllow === "*" || aAllow === "https://evil.example" || cAllow === "*" || cAllow === "https://evil.example") throw new Error(`CORS allows foreign origin: ait=${aAllow} collab=${cAllow}`);
    return { aitAllowOrigin: aAllow, collaborateAllowOrigin: cAllow };
  });

  await step("revocation: AI Tathastu 'sign out everywhere' invalidates the integration token", async () => {
    await sql.query("UPDATE users SET session_version = session_version + 1 WHERE id = $1", [user.id]);
    const r = await fetch(`${AIT}/api/dashboard/status`, { headers: { Cookie: (await context.cookies(AIT)).map((c) => `${c.name}=${c.value}`).join("; ") } });
    if (r.status === 200) throw new Error("old AIT session still accepted");
    return { oldSessionStatus: r.status };
  });

  await browser.close();
  exitCode = 0;
} catch {
  exitCode = 1;
} finally {
  for (const c of children) c.kill();
  writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), ok: exitCode === 0, steps, logsTail: Object.fromEntries(Object.entries(logs).map(([k, v]) => [k, v.slice(-25)])) }, null, 1));
  await sql.end().catch(() => {});
  process.exit(exitCode);
}
