/**
 * Skill Proficiency and Skill Gaps on the home dashboard: two separate cards, side by side from 1024px and stacked
 * below it, with gaps as a short vertical list. Data is the real engine v4 document
 * (src/components/dashboard/__fixtures__/intelligence-v4.json) with a market profile on the primary goal.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser } from "@playwright/test";

import type { IntelligenceDoc } from "../src/lib/dashboard/types";
import { createUser, signIn, sql } from "./support/fixtures";

const INTEL: IntelligenceDoc = JSON.parse(readFileSync(path.join(__dirname, "../src/components/dashboard/__fixtures__/intelligence-v4.json"), "utf8"));
const MARKET = { version: "test", jds: 3288, companies: 1925, used: true };

async function open(browser: Browser, width: number) {
  const user = await createUser(`Skill cards ${width}`, "done");
  const intel = structuredClone(INTEL);
  intel.roles[0].framework = { ...intel.roles[0].framework!, marketBasis: MARKET };
  const base = JSON.parse(readFileSync(path.join(__dirname, "fixtures/profile-view.json"), "utf8").replaceAll("__NOW__", intel.computedAt));
  const view = { ...base, computedAt: intel.computedAt, intelligence: intel, goals: { ...base.goals, primaryRole: intel.roles[0].role, roles: intel.roles.map((r) => r.role) } };
  await sql.query("INSERT INTO profile_views (user_id, view) VALUES ($1, $2)", [user.id, JSON.stringify(view)]);
  const context = await browser.newContext({ viewport: { width, height: 1000 } });
  await signIn(context, user, { onboarded: true });
  const page = await context.newPage();
  await page.goto("/dashboard");
  const card = (name: string) => page.locator("section.rounded-2xl", { has: page.getByRole("heading", { level: 2, name, exact: true }) });
  return { context, page, prof: card("Skill Proficiency"), gaps: card("Skill Gaps"), intel };
}

for (const width of [360, 390, 768, 1024, 1440]) {
  test(`Skill Proficiency and Skill Gaps at ${width}px`, async ({ browser }) => {
    const { context, page, prof, gaps, intel } = await open(browser, width);
    await expect(prof).toBeVisible();
    await expect(gaps).toBeVisible();
    const role = intel.roles[0];

    await expect(gaps).toContainText(/market demand · 3,288 JDs · 1,925 companies/i);
    await expect(gaps).not.toContainText("Hover");
    const tiles = gaps.locator("[data-gap]");
    expect(await tiles.count()).toBeLessThanOrEqual(5);
    // Every skill counted once: the footer's parts add up to the goal's skill count.
    await expect(gaps).toContainText(`${role.skills.length} skills`);
    const parts = await gaps.locator("ul").last().locator("li").allInnerTexts();
    const sum = parts.slice(0, -1).reduce((n, t) => n + Number(t.match(/^\d+/)?.[0] ?? 0), 0);
    expect(sum).toBe(role.skills.length);
    await expect(prof).toContainText("required skills at goal level");

    const m = await page.evaluate(() => {
      const secs = ["Skill Proficiency", "Skill Gaps"].map((n) => [...document.querySelectorAll("section.rounded-2xl")].find((s) => s.querySelector("h2")?.textContent === n)!);
      return {
        boxes: secs.map((s) => s.getBoundingClientRect().toJSON() as DOMRect),
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        overflow: secs.filter((s) => s.scrollWidth > s.clientWidth + 1).length,
        tileOverflow: [...document.querySelectorAll("[data-gap]")].filter((t) => t.scrollWidth > t.clientWidth + 1).length,
      };
    });
    expect(m.pageOverflow).toBeLessThanOrEqual(0);
    expect(m.overflow).toBe(0);
    expect(m.tileOverflow).toBe(0);
    const [p, g] = m.boxes;
    if (width >= 1024) {
      expect(Math.abs(p.y - g.y)).toBeLessThan(2); // side by side, headers aligned
      expect(g.x).toBeGreaterThan(p.x + p.width);
      expect(p.width).toBeGreaterThan(g.width);
    } else {
      expect(g.y).toBeGreaterThan(p.y + p.height - 2); // stacked, never merged
    }
    await prof.locator("xpath=../..").screenshot({ path: `test-results/skill-cards-${width}.png` });
    await context.close();
  });
}
