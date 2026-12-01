/**
 * GitHub connector OAuth, deterministic and offline: start (state cookie bound to user, minimal scope), callback (state
 * check, denial, token exchange, sealed credential, failures), and grant revocation. GitHub is a mocked fetch; no real
 * student login is involved, so this proves our side of the flow, not GitHub's.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { ok: true as boolean, status: 200, user: { id: "user-1" } },
  connected: [] as Array<Record<string, unknown>>,
  paidWork: true,
}));

vi.mock("@/lib/dal", () => ({
  getApiUserAtStep: async () => (state.user.ok ? { ok: true, user: state.user.user } : { ok: false, status: state.user.status }),
}));
vi.mock("@/lib/connectors/connections", () => ({
  connectSource: async (args: Record<string, unknown>) => {
    state.connected.push(args);
  },
}));
vi.mock("@/lib/connectors/crypto", () => ({ isConnectorCryptoConfigured: () => true }));
vi.mock("@/lib/paid-work", () => ({ allowPaidWork: async () => ({ ok: state.paidWork }) }));

const { GET: start } = await import("./start/route");
const { GET: callback } = await import("./callback/route");
const { GITHUB_SCOPE, GITHUB_STATE_COOKIE, revokeGithubGrant } = await import("@/lib/connectors/github");
const { connectorReturnPath } = await import("@/lib/connectors/sources");

const ORIGIN = "https://app.example.test";
const req = (path: string, cookie?: string) =>
  new NextRequest(`${ORIGIN}${path}`, cookie ? { headers: { cookie: `${GITHUB_STATE_COOKIE}=${cookie}` } } : undefined);
const location = (res: Response) => new URL(res.headers.get("location")!);

type Reply = { status: number; body: unknown };
let github: (url: string, init?: RequestInit) => Reply;
const calls: string[] = [];

beforeEach(() => {
  vi.stubEnv("GITHUB_CLIENT_ID", "client-id");
  vi.stubEnv("GITHUB_CLIENT_SECRET", "client-secret");
  state.user = { ok: true, status: 200, user: { id: "user-1" } };
  state.connected = [];
  state.paidWork = true;
  calls.length = 0;
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push(String(url));
    const r = github(String(url), init);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const okGithub = (url: string): Reply =>
  url.includes("/login/oauth/access_token")
    ? { status: 200, body: { access_token: "gho_test_token", scope: "read:user", token_type: "bearer" } }
    : url.endsWith("/user")
      ? { status: 200, body: { id: 42, login: "asha" } }
      : { status: 404, body: {} };

describe("GitHub OAuth start", () => {
  it("redirects to GitHub with the read:user scope only and binds state to this user in an httpOnly cookie", async () => {
    const res = await start(req("/api/connectors/github/start?from=connections"));
    const to = location(res);
    expect(to.origin + to.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(to.searchParams.get("scope")).toBe(GITHUB_SCOPE);
    expect(GITHUB_SCOPE).toBe("read:user"); // public data only; private repositories would need `repo`
    expect(to.searchParams.get("redirect_uri")).toBe(`${ORIGIN}/api/connectors/github/callback`);
    const cookie = res.headers.get("set-cookie")!;
    const s = to.searchParams.get("state")!;
    expect(s.length).toBeGreaterThanOrEqual(32);
    expect(cookie).toContain(`${GITHUB_STATE_COOKIE}=user-1.${s}.connections`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Path=\/api\/connectors\/github/);
  });

  it("refuses when signed out, unconfigured, or over the usage limit, without contacting GitHub", async () => {
    state.user = { ok: false, status: 401, user: { id: "" } };
    expect(location(await start(req("/api/connectors/github/start"))).pathname).toBe("/login");
    state.user = { ok: true, status: 200, user: { id: "user-1" } };
    vi.stubEnv("GITHUB_CLIENT_SECRET", "");
    expect(location(await start(req("/api/connectors/github/start"))).searchParams.get("error")).toBe("not_configured");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "client-secret");
    state.paidWork = false;
    expect(location(await start(req("/api/connectors/github/start"))).searchParams.get("error")).toBe("limited");
    expect(calls).toEqual([]);
  });
});

describe("GitHub OAuth callback", () => {
  const STATE = "s".repeat(32);

  it("success: exchanges the code, stores the token sealed via connectSource, and clears the state cookie", async () => {
    github = okGithub;
    const res = await callback(req(`/api/connectors/github/callback?code=abc&state=${STATE}`, `user-1.${STATE}.connections`));
    const to = location(res);
    expect(to.pathname).toBe("/connections");
    expect(to.searchParams.get("connected")).toBe("1");
    expect(state.connected).toEqual([
      {
        userId: "user-1",
        sourceId: "github",
        accessMethod: "oauth",
        credential: { access_token: "gho_test_token", scope: "read:user", login: "asha", github_id: 42 },
        syncKey: STATE,
      },
    ]);
    expect(res.headers.get("set-cookie")).toMatch(new RegExp(`${GITHUB_STATE_COOKIE}=;`));
    expect(to.toString()).not.toContain("gho_test_token");
  });

  it("CSRF: a missing cookie, another user's cookie, or a different state is rejected before any GitHub call", async () => {
    github = okGithub;
    for (const cookie of [undefined, `user-2.${STATE}.connections`, `user-1.${"t".repeat(32)}.connections`]) {
      const res = await callback(req(`/api/connectors/github/callback?code=abc&state=${STATE}`, cookie));
      expect(location(res).searchParams.get("error")).toBe("state");
    }
    expect(calls).toEqual([]);
    expect(state.connected).toEqual([]);
  });

  it("the student declining on GitHub, or GitHub sending no code, is reported and nothing is stored", async () => {
    github = okGithub;
    const denied = await callback(req(`/api/connectors/github/callback?error=access_denied&state=${STATE}`, `user-1.${STATE}.onboarding`));
    expect(location(denied).pathname).toBe(connectorReturnPath("onboarding"));
    expect(location(denied).searchParams.get("error")).toBe("denied");
    const noCode = await callback(req(`/api/connectors/github/callback?state=${STATE}`, `user-1.${STATE}.connections`));
    expect(location(noCode).searchParams.get("error")).toBe("github");
    expect(state.connected).toEqual([]);
  });

  it("expired or invalid code, GitHub errors and an unusable token fail closed without storing anything", async () => {
    const cases: Array<(url: string) => Reply> = [
      (u) => (u.includes("access_token") ? { status: 200, body: { error: "bad_verification_code" } } : okGithub(u)), // expired code
      (u) => (u.includes("access_token") ? { status: 503, body: {} } : okGithub(u)), // GitHub down
      (u) => (u.endsWith("/user") ? { status: 401, body: { message: "Bad credentials" } } : okGithub(u)), // token rejected
      (u) => (u.endsWith("/user") ? { status: 403, body: { message: "API rate limit exceeded" } } : okGithub(u)), // rate limited
    ];
    for (const c of cases) {
      github = c;
      const res = await callback(req(`/api/connectors/github/callback?code=abc&state=${STATE}`, `user-1.${STATE}.connections`));
      expect(location(res).searchParams.get("error")).toBe("github");
    }
    expect(state.connected).toEqual([]);
  });
});

describe("GitHub grant revocation (disconnect and account deletion)", () => {
  it("maps GitHub's answers: 204 revoked, 404/422 already invalid, anything else retryable", async () => {
    for (const [status, expected] of [[204, "revoked"], [404, "already_invalid"], [422, "already_invalid"], [500, "failed"]] as const) {
      github = () => ({ status, body: status === 204 ? undefined : {} });
      expect(await revokeGithubGrant("gho_test_token")).toBe(expected);
    }
    expect(calls.every((u) => u === "https://api.github.com/applications/client-id/grant")).toBe(true);
  });

  it("is 'failed' (to retry later) when GitHub is unreachable or the app isn't configured", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network down");
    });
    expect(await revokeGithubGrant("gho_test_token")).toBe("failed");
    vi.stubEnv("GITHUB_CLIENT_ID", "");
    expect(await revokeGithubGrant("gho_test_token")).toBe("failed");
  });
});
