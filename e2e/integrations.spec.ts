/**
 * "Sign in with AI Tathastu" for Collaborate under consent policy v4 (owner decision 2026-11-21, c32c842) and the
 * public career profile decision (2026-12-02): every account shares its whole career profile with Collaborate, where
 * it is a public profile with one Public/Private switch. End to end: approval screen (states exactly what is shared
 * and where privacy is controlled) → code on the app's callback → server-side token exchange → the full
 * ProfessionalProjectionV1 → Settings → Integrations shows the same list → signed profile.updated delivery →
 * the server still refuses a revoked link.
 */
import { createHash } from "node:crypto";

import { expect, test, type APIRequestContext } from "@playwright/test";

import { E2E_ENV, E2E_PORTS } from "./support/env";
import { createUser, seedComputedProfile, signIn, sql } from "./support/fixtures";

const CALLBACK = `http://127.0.0.1:${E2E_PORTS.r2}/collaborate/callback`;
const VERIFIER = "e2e-pkce-verifier-".padEnd(64, "x");
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const AUTHORIZE = `/integrations/authorize?client_id=collaborate&redirect_uri=${encodeURIComponent(CALLBACK)}&state=xyz&code_challenge=${CHALLENGE}&code_challenge_method=S256`;
/** The sections policy v4 shares with Collaborate (src/lib/integrations/scopes.ts), as the screens label them. */
const SHARED = ["verified skills", "projects", "ERIS readiness score", "experience", "education", "achievements", "activity"];

const exchange = (request: APIRequestContext, code: string) =>
  request.post("/api/integrations/sso/token", {
    form: {
      grant_type: "authorization_code",
      code,
      code_verifier: VERIFIER,
      redirect_uri: CALLBACK,
      client_id: "collaborate",
      client_secret: E2E_ENV.INTEGRATION_COLLABORATE_CLIENT_SECRET,
    },
  });

const profile = async (request: APIRequestContext, token: string) =>
  request.get("/api/integrations/v1/profile", { headers: { Authorization: `Bearer ${token}` } });

test("Collaborate: SSO, full career profile under policy v4, settings, sync and server-side revocation", async ({ page, context, request }) => {
  await sql.query("UPDATE feature_flags SET enabled = true WHERE key = 'collaborate_profile_api'");
  const user = await createUser("Asha Rao", "done");
  await seedComputedProfile(user.id);
  await signIn(context, user, { onboarded: true });

  let token = "";
  await test.step("approval screen: lists everything shared, offers no per-section toggles, and says where privacy is controlled", async () => {
    await page.goto(AUTHORIZE);
    await expect(page.getByRole("heading", { name: "Sign in to Collaborate" })).toBeVisible();
    await expect(page.getByRole("switch")).toHaveCount(0);
    const received = page.getByText("Collaborate also receives").locator("xpath=following-sibling::ul[1]");
    for (const s of SHARED) await expect(received.getByText(s, { exact: true })).toBeVisible();
    const footnote = page.getByTestId("authorize-footnote");
    await expect(footnote).toContainText("public to other students and anyone with its link");
    await expect(footnote).toContainText("switch it to Private at any time in Collaborate's Settings → Privacy");
    await expect(footnote).not.toContainText("disconnect");
    await page.getByRole("button", { name: "Allow and continue" }).click();
    await page.waitForURL((url) => url.href.startsWith(CALLBACK));

    const url = new URL(page.url());
    expect(url.searchParams.get("state")).toBe("xyz");
    const code = url.searchParams.get("code")!;
    const res = await exchange(request, code);
    expect(res.status()).toBe(200);
    token = (await res.json()).access_token;
    expect((await exchange(request, code)).status()).toBe(400); // single use
  });

  await test.step("the server records policy v4 and the profile carries every section, never phone or resume", async () => {
    const { rows } = await sql.query("SELECT policy_version, linked_at, revoked_at, scopes FROM integration_consents WHERE user_id = $1 AND client_id = 'collaborate'", [user.id]);
    expect(rows[0]).toMatchObject({ policy_version: 4, revoked_at: null });
    expect(rows[0].linked_at).not.toBeNull();
    for (const s of ["skills", "projects", "experience", "education", "achievements", "activity", "eris"]) expect(rows[0].scopes[s], s).toBe(true);

    const res = await profile(request, token);
    expect(res.status()).toBe(200);
    const p = await res.json();
    expect(p).toMatchObject({ schema: "ProfessionalProjectionV1", audience: "collaborate", identity: { id: user.id } });
    expect(p.skills.erisReadiness.score).toBe(0.63);
    expect(Array.isArray(p.projects) && p.projects.length).toBeGreaterThan(0);
    for (const section of ["experience", "education", "achievements", "activity", "goals"]) expect(p[section], section).not.toBeNull();
    expect(p.privacy.masked).toEqual([]);
    const body = JSON.stringify(p);
    expect(body).not.toMatch(/"phone"|"resumeText"|"resume_text"|"password"|"access_token"/);
  });

  await test.step("Settings → Integrations: connected, the same list, the public-profile note, and no toggles or disconnect", async () => {
    await page.goto("/settings/integrations");
    const card = page.getByRole("article", { name: "Collaborate" });
    await expect(card).toContainText("Connected");
    for (const s of SHARED) await expect(card.getByRole("listitem").filter({ hasText: new RegExp(`^${s}$`) })).toHaveCount(1);
    await expect(card).toContainText("public to other students and anyone with its link");
    await expect(card.getByRole("switch")).toHaveCount(0);
    await expect(card.getByRole("button", { name: "Disconnect" })).toHaveCount(0);
  });

  await test.step("already approved: signing in again skips the screen", async () => {
    await page.goto(AUTHORIZE);
    await page.waitForURL((url) => url.href.startsWith(CALLBACK) && url.searchParams.has("code"));
  });

  const events = async () =>
    (await (await request.get(`http://127.0.0.1:${E2E_PORTS.r2}/collaborate/webhook/events`)).json()) as {
      delivery: string; type: string; data: { userId: string; reason?: string; profile?: { skills: { erisReadiness: unknown } | null } };
    }[];

  await test.step("Sync profile: a signed profile.updated with the full profile reaches the app's receiver and is accepted", async () => {
    await page.goto("/settings/integrations");
    const card = page.getByRole("article", { name: "Collaborate" });
    await card.getByRole("button", { name: "Sync profile" }).click();
    await expect(card.getByText("Sent to Collaborate.")).toBeVisible();
    const synced = (await events()).filter((e) => e.type === "profile.updated" && e.data.userId === user.id);
    expect(synced.length).toBeGreaterThan(0);
    const last = synced.at(-1)!;
    expect(last.data.profile?.skills?.erisReadiness).toMatchObject({ score: 0.63 });
    expect(await sql.query("SELECT status FROM webhook_outbox WHERE id = $1", [last.delivery]).then((r) => r.rows[0]?.status)).toBe("delivered");
  });

  await test.step("authorization is enforced on the server: a revoked link's token stops working at once", async () => {
    // Policy v4 has no user-facing disconnect; revocation happens through account deletion or an operator. The API
    // must honour revoked_at regardless of what any screen shows.
    await sql.query("UPDATE integration_consents SET revoked_at = now() WHERE user_id = $1 AND client_id = 'collaborate'", [user.id]);
    expect((await profile(request, token)).status()).toBe(401);
    expect((await request.get("/api/integrations/v1/profile")).status()).toBe(401); // no token at all
    expect((await request.get("/api/integrations/v1/profile", { headers: { Authorization: "Bearer not-a-real-token" } })).status()).toBe(401);
  });
});
