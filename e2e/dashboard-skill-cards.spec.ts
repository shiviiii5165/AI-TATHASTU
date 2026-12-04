/**
 * Skill Proficiency and Skill Gaps on the home dashboard: two separate cards, equal in width and height side by side
 * from 1024px and stacked below it, with every gap in a list that scrolls inside its card. Data is the real engine v4 document
 * (src/components/dashboard/__fixtures__/intelligence-v4.json) with a market profile on the primary goal.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser } from "@playwright/test";

import { openRows } from "../src/lib/dashboard/intelligence";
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

    await expect(gaps).not.toContainText(/market demand/i);
    await expect(gaps).not.toContainText("Hover");
    await expect(gaps).not.toContainText(/\d+ more gaps?/);
    const tiles = gaps.locator("[data-gap]");
    expect(await tiles.count()).toBe(openRows(role).length);
    // No summary bar or legend under the gaps.
    await expect(gaps).not.toContainText(/\d+ at goal|not yet shown|\d+ skills$/);
    await expect(prof).not.toContainText("required skills at goal level");
    await expect(prof).not.toContainText(/meets goal|goal: /);
    // Proficiency shows only skills with a level: every row has a filled bar, none sits at zero.
    const rows = prof.locator("[data-skill]");
    expect(await rows.count()).toBeGreaterThan(0);
    expect(await rows.count()).toBe(await prof.locator('[data-testid="skill-bar-fill"]').count());

    const m = await page.evaluate(() => {
      const secs = ["Skill Proficiency", "Skill Gaps"].map((n) => [...document.querySelectorAll("section.rounded-2xl")].find((s) => s.querySelector("h2")?.textContent === n)!);
      return {
        boxes: secs.map((s) => s.getBoundingClientRect().toJSON() as DOMRect),
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        overflow: secs.filter((s) => s.scrollWidth > s.clientWidth + 1).length,
        tileOverflow: [...document.querySelectorAll("[data-gap]")].filter((t) => t.scrollWidth > t.clientWidth + 1).length,
        gapListScrolls: (() => {
          const list = document.querySelector("[data-gap]")?.parentElement;
          return !!list && getComputedStyle(list).overflowY === "auto";
        })(),
      };
    });
    expect(m.pageOverflow).toBeLessThanOrEqual(0);
    expect(m.overflow).toBe(0);
    expect(m.tileOverflow).toBe(0);
    const [p, g] = m.boxes;
    if (width >= 1024) {
      expect(Math.abs(p.y - g.y)).toBeLessThan(2); // side by side, headers aligned
      expect(g.x).toBeGreaterThan(p.x + p.width);
      expect(Math.abs(p.width - g.width)).toBeLessThan(2); // equal width
      expect(Math.abs(p.height - g.height)).toBeLessThan(2); // equal height; gaps scroll inside
      expect(m.gapListScrolls).toBe(true);
    } else {
      expect(g.y).toBeGreaterThan(p.y + p.height - 2); // stacked, never merged
    }
    await prof.locator("xpath=../..").screenshot({ path: `test-results/skill-cards-${width}.png` });
    await context.close();
  });
}
