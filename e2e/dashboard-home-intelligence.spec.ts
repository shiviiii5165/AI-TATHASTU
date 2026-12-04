/**
 * The student Home dashboard with output from the real career engine (e2e/fixtures/engine-profile.json): students
 * have no widget section (Where you stand, Skills to develop and Recent GitHub work were removed; the dashboard's own
 * sections cover them), and Recent Projects carries the GitHub work.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser, type Page } from "@playwright/test";

import type { IntelligenceDoc } from "../src/lib/dashboard/types";
import { createUser, signIn, sql } from "./support/fixtures";

const ENGINE: { intelligence: IntelligenceDoc } = JSON.parse(readFileSync(path.join(__dirname, "fixtures/engine-profile.json"), "utf8"));

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- test fixtures edit arbitrary parts of the stored view
type Mutate = (view: Record<string, any>) => void;

async function setUp(browser: Browser, name: string, { width = 1440, mutate, github = true }: { width?: number; mutate?: Mutate; github?: boolean } = {}) {
  const user = await createUser(name, "done");
  const intel = structuredClone(ENGINE.intelligence);
  const base = JSON.parse(readFileSync(path.join(__dirname, "fixtures/profile-view.json"), "utf8").replaceAll("__NOW__", intel.computedAt));
  const view = { ...base, computedAt: intel.computedAt, intelligence: intel };
  mutate?.(view);
  await sql.query("INSERT INTO profile_views (user_id, view) VALUES ($1, $2)", [user.id, JSON.stringify(view)]);
  if (github) {
    await sql.query("INSERT INTO connections (user_id, source_id, access_method, status, last_sync_at) VALUES ($1, 'github', 'oauth', 'connected', now())", [user.id]);
    for (const [repo, langs, days] of [
      ["asha/resume-parser", { Python: 52000, Shell: 800 }, 2],
      ["acme-labs/sql-dashboards", { Python: 9000, SQL: 6000 }, 20],
    ] as const) {
      await sql.query(
        "INSERT INTO code_repositories (user_id, source, repo_name, url, languages, stars, last_commit_at) VALUES ($1, 'github', $2, $3, $4, 0, now() - ($5 || ' days')::interval)",
        [user.id, repo, `https://github.com/${repo}`, JSON.stringify(langs), days],
      );
    }
  }
  const context = await browser.newContext({ viewport: { width, height: 1000 } });
  await signIn(context, user, { onboarded: true });
  const page = await context.newPage();
  await page.goto("/dashboard");
  return { user, context, page, view };
}

const recentWork = (page: Page) => page.getByTestId("recent-work-card");

test("students see no widget section: no Where you stand, Skills to develop, market or GitHub widgets", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Home no widgets");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your widgets" })).toHaveCount(0);
  await expect(page.locator("[data-widget]")).toHaveCount(0);
  for (const name of ["Where you stand", "Skills to develop", "What the market asks for", "Recent GitHub work"]) {
    await expect(page.getByRole("heading", { name, exact: true })).toHaveCount(0);
  }
  await context.close();
});

test("Recent Projects carries the GitHub work: account, sync state, newest push first, real URLs", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Home recent work");
  const card = recentWork(page);
  await expect(card.getByRole("heading", { name: "Recent Projects" })).toBeVisible();
  const links = card.getByRole("link", { name: /opens GitHub/ });
  await expect(links).toHaveText([/^asha\/resume-parser/, /^acme-labs\/sql-dashboards/]);
  await expect(links.nth(1)).toHaveAttribute("href", "https://github.com/acme-labs/sql-dashboards");
  await expect(card).toContainText("Updated 2 days ago");
  await expect(card).toContainText(/Synced (just now|\d+ minutes? ago)/);
  await expect(card.getByTestId("recent-work-refresh")).toBeVisible();
  await expect(card).toContainText("Python");
  await expect(card).toContainText("not who wrote each part");
  await context.close();
});

test("without GitHub the card offers to connect it and invents nothing", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Home no gh", { github: false });
  const card = recentWork(page);
  await expect(card).toContainText("GitHub isn't connected");
  await expect(card.getByRole("link", { name: "Connect GitHub" })).toHaveAttribute("href", "/connections");
  await expect(card.getByRole("link", { name: /opens GitHub/ })).toHaveCount(0);
  await context.close();
});

test("another user never sees this student's repositories", async ({ browser }) => {
  const { context } = await setUp(browser, "Home owner");
  const other = await createUser("Other Student", "done");
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await signIn(ctx2, other, { onboarded: true });
  const page2 = await ctx2.newPage();
  await page2.goto("/dashboard");
  await expect(page2.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page2.getByText("resume-parser")).toHaveCount(0);
  await ctx2.close();
  await context.close();
});

for (const width of [390, 768, 1024, 1280, 1440]) {
  test(`Recent Projects fits at ${width}px`, async ({ browser }) => {
    const { context, page } = await setUp(browser, `Home ${width}`, { width });
    const card = recentWork(page);
    await expect(card.getByRole("link", { name: /opens GitHub/ }).first()).toBeVisible();
    const m = await card.evaluate((c) => {
      // Real content only: the decorative glow is clipped by the card on purpose.
      const box = c.getBoundingClientRect();
      const escaped = [...c.querySelectorAll("a, li, h2, p, button")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < box.left - 1 || r.right > box.right + 1;
      });
      return { pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, cardOverflow: escaped.length };
    });
    expect(m.pageOverflow).toBeLessThanOrEqual(0);
    expect(m.cardOverflow).toBe(0);
    await card.screenshot({ path: `test-results/home-recent-work-${width}.png` });
    await context.close();
  });
}