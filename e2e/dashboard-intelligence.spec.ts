/**
 * Your Journey, Skills Intelligence and Career Roadmap on the real dashboard, from a stored engine view
 * plus confirmed profile facts: chronological animation order, evidence-only links, an interactive roadmap
 * with real states, reduced motion, no horizontal overflow on phones, and honest empty states.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Browser } from "@playwright/test";

import { createUser, signIn, sql } from "./support/fixtures";

function viewWithRoadmap() {
  const view = JSON.parse(readFileSync(path.join(__dirname, "fixtures/profile-view.json"), "utf8").replaceAll("__NOW__", new Date().toISOString()));
  const ms = (skill: string, requires: string[]) => ({
    id: `ml_engineer:${skill.toLowerCase()}`,
    skill,
    state: "missing",
    done: false,
    requires,
    deliverable: `A public project using ${skill}`,
    criterion: `${skill} reaches Working from your evidence`,
    estimateWeeks: 4,
  });
  view.intelligence.roadmap = {
    role: "ml_engineer",
    currentPosition: "ML Intern at Acme",
    progress: 0.6,
    completed: ["Python", "PyTorch"],
    stages: [
      { key: "foundation", title: "Build the foundations", estimateWeeks: 4, milestones: [ms("Docker", [])] },
      { key: "build", title: "Build on them", estimateWeeks: 4, milestones: [ms("Kubernetes", ["Docker"])] },
    ],
    assumption: "Estimates assume about 8 hours a week, one skill at a time. They are planning figures, not measured.",
  };
  return view;
}

const FACTS: [string, string, string, string][] = [
  ["education", "edu1", "degree", "B.Tech Computer Science"],
  ["education", "edu1", "institution", "IIT Delhi"],
  ["education", "edu1", "end_date", "2022"],
  ["achievements", "ach1", "title", "Smart India Hackathon winner"],
  ["achievements", "ach1", "date", "2021"],
  ["experience", "exp1", "role", "ML Intern"],
  ["experience", "exp1", "organization", "Acme"],
  ["experience", "exp1", "start_date", "2023"],
  ["experience", "exp1", "end_date", "Present"],
  ["achievements", "ach2", "title", "Kaggle Expert"],
];

async function setUp(browser: Browser, name: string, width: number, { seeded = true, reducedMotion = "no-preference" as "reduce" | "no-preference" } = {}) {
  const user = await createUser(name, "done");
  if (seeded) {
    await sql.query("INSERT INTO profile_views (user_id, view) VALUES ($1, $2)", [user.id, JSON.stringify(viewWithRoadmap())]);
    for (const [group, record, field, value] of FACTS) {
      await sql.query(
        `INSERT INTO profile_facts (user_id, field_group, field_name, record_key, extracted_value, normalized_value, source_evidence, extraction_method, origin, confidence, validation_status, confirmation)
         VALUES ($1, $2, $3, $4, $5, $5, $6, 'llm', 'resume', 0.95, 'validated', 'confirmed')`,
        [user.id, group, field, record, JSON.stringify(value), value],
      );
    }
  }
  const context = await browser.newContext({ viewport: { width, height: 1000 }, reducedMotion });
  await signIn(context, user, { onboarded: true });
  const page = await context.newPage();
  await page.goto("/dashboard");
  return { context, page };
}

test("journey runs earliest to latest, ending on the current position, with undated records apart", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Journey", 1280);
  const journey = page.getByTestId("journey-timeline");
  const items = journey.getByRole("list", { name: /earliest to most recent/ }).locator(":scope > li");
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("Smart India Hackathon winner");
  await expect(items.nth(1)).toContainText("B.Tech Computer Science");
  await expect(items.nth(2)).toContainText("ML Intern");
  await expect(items.nth(2)).toHaveAttribute("data-current", "true");
  await expect(items.nth(2)).not.toContainText("Where you are now");
  // Undated achievements are not shown on the journey.
  await expect(journey.getByTestId("undated-achievements")).toHaveCount(0);

  // The reveal is sequential in that order: each node starts later than the one before it.
  const delays = await journey.getByTestId("journey-node").evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).animationDelay)));
  expect(delays).toEqual([...delays].sort((a, b) => a - b));
  expect(new Set(delays).size).toBe(delays.length);
  await expect(journey.getByTestId("journey-segment")).toHaveCount(2);
  await context.close();
});

test("skills are clustered by category, linked only by recorded edges, and explain their evidence", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Skills", 1280);
  const card = page.getByTestId("skills-overview");
  const network = card.getByTestId("skill-network");
  await expect(network.locator("[data-node]").first()).toBeVisible();
  // One evidence edge in the stored graph (Python and PyTorch share a repository); documented relations stay hidden.
  await expect(network.locator('path[data-basis="evidence"]')).toHaveCount(1);
  await expect(network.locator('path[data-basis="ontology"]')).toHaveCount(0);

  await card.getByRole("button", { name: /^LangChain:/ }).click();
  await expect(network.locator('path[data-basis="ontology"]')).toHaveCount(2);
  const detail = card.getByRole("region", { name: "LangChain evidence" });
  await expect(detail).toBeVisible();
  // Verified in the stored graph with no evidence items listed: the reason says so rather than naming sources.
  await expect(detail).toContainText("Verified from independent evidence on your profile.");
  await expect(detail).toContainText("Proficiency: Working");
  await page.keyboard.press("Escape");
  await expect(detail).toBeHidden();
  await context.close();
});

test("a skill's evidence stays open while the mouse is over the graph or panel, and closes when it leaves", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Skills hover", 1280);
  const card = page.getByTestId("skills-overview");
  // No count line or legend any more.
  await expect(card).not.toContainText(/\d+ verified ·|Size reflects recorded evidence|more on Skills/);
  await card.getByRole("button", { name: /^LangChain:/ }).click();
  const detail = card.getByRole("region", { name: "LangChain evidence" });
  await expect(detail).toBeVisible();
  // Scrolling down to the panel and moving onto it keeps it open (the pointer never leaves the graph-and-panel area).
  await page.mouse.wheel(0, 0); // pointer stays over the clicked circle
  await detail.scrollIntoViewIfNeeded();
  await expect(detail).toBeVisible();
  const box = (await detail.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  await expect(detail).toBeVisible();
  // Leaving the area closes it, with no click.
  await page.mouse.move(5, 5, { steps: 8 });
  await expect(detail).toBeHidden();
  // The close button still works (touch and keyboard users).
  await card.getByRole("button", { name: /^LangChain:/ }).click();
  await card.getByRole("button", { name: "Close skill details" }).click();
  await expect(detail).toBeHidden();
  await context.close();
});

test("the roadmap shows the goal, alignment state, next milestone, journey, skill progress and one next action", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Roadmap", 1280);
  const roadmap = page.getByTestId("career-roadmap");
  await expect(roadmap.getByTestId("roadmap-goal")).toHaveText("ML Engineer");
  await expect(roadmap.getByTestId("roadmap-alignment")).toHaveText("Developing alignment");
  await expect(page.getByTestId("roadmap-progress-bar")).toHaveCount(0);
  // An older document still carries week estimates and an hours-a-week assumption: neither is shown.
  await expect(roadmap).not.toContainText("weeks");
  await expect(roadmap).not.toContainText("%");
  await expect(roadmap.getByTestId("roadmap-next-milestone")).toContainText("Build the foundations");

  // The journey: where you are (from the profile) → the engine's stages → the goal.
  await expect(roadmap.getByTestId("journey-current")).toContainText("ML Intern at Acme");
  await expect(roadmap.getByTestId("journey-stage-foundation")).toHaveAttribute("data-status", "active");
  await expect(roadmap.getByTestId("journey-stage-build")).toHaveAttribute("data-status", "blocked");
  await expect(roadmap.getByTestId("journey-stage-build")).toContainText("Start this after your work shows Docker at the level this role expects, because it builds on it");
  await expect(roadmap.getByTestId("journey-goal")).toContainText("ML Engineer");
  // Nothing completed yet: the runner stands at where you are, not ahead of it.
  await expect(roadmap.getByTestId("journey-runner")).toHaveAttribute("data-at", "0");

  // Next action: the engine's next milestone, with why and what it moves you towards.
  const action = roadmap.getByTestId("roadmap-next-action");
  await expect(action).toContainText("A public project using Docker");
  await expect(action).toContainText("Stage 1");

  // The active stage's panel focuses on that same skill.
  await expect(roadmap.getByTestId("roadmap-focus-skill")).toHaveText("Docker");

  // A locked stage opens with its skill and the real missing prerequisite, in plain words.
  await roadmap.getByTestId("journey-stage-build").getByRole("button").click();
  const stage = roadmap.getByTestId("roadmap-stage-detail");
  await expect(stage).toContainText("Start this after your work shows Docker at the level this role expects, because it builds on it");
  await expect(roadmap.getByTestId("roadmap-focus-skill")).toHaveText("Kubernetes");
  await stage.getByRole("button", { name: "View skill details" }).click();
  const detail = roadmap.locator("#roadmap-milestone-detail");
  await expect(detail).toContainText("Why this is on your roadmap");
  await expect(detail).toContainText("Start this after your work shows Docker at the level this role expects, because it builds on it.");
  // Following the prerequisite switches to its stage and opens it.
  await detail.getByRole("button", { name: /Docker/ }).click();
  await expect(roadmap.locator("#roadmap-milestone-detail").getByRole("heading", { name: "Docker" })).toBeVisible();
  await expect(roadmap.getByTestId("roadmap-focus-skill")).toHaveText("Docker");
  await context.close();
});

test("reduced motion shows the finished state without animation", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Calm", 1280, { reducedMotion: "reduce" });
  const names = await page.getByTestId("journey-node").evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName));
  expect(names.length).toBeGreaterThan(0);
  expect(names.every((n) => n === "none")).toBe(true);

  // The skill network's glow stays visible but doesn't pulse.
  const glows = page.getByTestId("skill-network").locator(".skill-glow");
  await expect(glows.first()).toBeAttached();
  expect(await glows.evaluateAll((els) => els.every((e) => getComputedStyle(e).animationName === "none"))).toBe(true);
  await context.close();
});

test("the skill network's glow pulses slowly when motion is allowed", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Glow", 1280);
  const glow = page.getByTestId("skill-network").locator(".skill-glow").first();
  await expect(glow).toBeAttached();
  const anim = await glow.evaluate((e) => ({ name: getComputedStyle(e).animationName, seconds: parseFloat(getComputedStyle(e).animationDuration) }));
  expect(anim.name).toBe("skillGlow");
  expect(anim.seconds).toBeGreaterThanOrEqual(3); // slow, never a fast pulse
  await context.close();
});

for (const width of [360, 768]) {
  test(`all three sections fit at ${width}px without horizontal overflow`, async ({ browser }) => {
    const { context, page } = await setUp(browser, `Narrow ${width}`, width);
    for (const id of ["journey-timeline", "skills-overview", "career-roadmap"]) await expect(page.getByTestId(id)).toBeVisible();
    const report = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      // Visible content that sticks out of its section (decorative, aria-hidden glows are clipped on purpose).
      wide: ["journey-timeline", "skills-overview", "career-roadmap"].flatMap((id) => {
        const el = document.querySelector(`[data-testid=${id}]`)!;
        const box = el.getBoundingClientRect();
        return [...el.querySelectorAll("*")]
          .filter((c) => !c.closest("[aria-hidden=true]") && !c.classList.contains("sr-only"))
          .filter((c) => {
            const r = c.getBoundingClientRect();
            return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1);
          })
          .map((c) => `${id}: ${c.tagName} ${(c.textContent ?? "").slice(0, 30)}`);
      }),
    }));
    expect(report.overflow).toBeLessThanOrEqual(0);
    expect(report.wide).toEqual([]);
    await context.close();
  });
}

test("the dashboard uses one sans-serif system, with no serif or italic text", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Type", 1280);
  await expect(page.getByTestId("career-roadmap")).toBeVisible();
  const offenders = await page.evaluate(() =>
    [...document.querySelectorAll("#app-content *")]
      .filter((el) => el.childNodes.length && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
      .map((el) => ({ el, s: getComputedStyle(el) }))
      .filter(({ s }) => /instrument|serif(?!-)/i.test(s.fontFamily.replace(/sans-serif/gi, "")) || s.fontStyle === "italic")
      .map(({ el, s }) => `${el.tagName} "${el.textContent!.trim().slice(0, 30)}" ${s.fontFamily} ${s.fontStyle}`),
  );
  expect(offenders).toEqual([]);
  // One family for all text in the shell: no Figtree or system fallback mixed in with the loaded sans.
  const families = await page.evaluate(() => [...new Set([...document.querySelectorAll("#app-content *")].filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())).map((el) => getComputedStyle(el).fontFamily.split(",")[0].trim().replace(/"/g, "")))]);
  expect(families.filter((f) => !/Plus Jakarta Sans|Geist Mono|mono/i.test(f))).toEqual([]);
  // Hidden widgets aside, every page heading in the shell resolves to the same family as body text.
  const [h1, body] = await page.evaluate(() => [getComputedStyle(document.querySelector("#app-content h1")!).fontFamily, getComputedStyle(document.querySelector(".app-type")!).fontFamily]);
  const primary = (f: string) => f.split(",")[0].trim();
  expect(primary(h1)).toBe(primary(body));
  expect(h1).toMatch(/sans-serif$/);
  await context.close();
});

test("with no evidence, each section explains what's missing instead of drawing anything", async ({ browser }) => {
  const { context, page } = await setUp(browser, "Empty", 1280, { seeded: false });
  await expect(page.getByTestId("journey-timeline")).toContainText("Nothing on your timeline yet");
  await expect(page.getByTestId("skills-overview")).toContainText("No skills identified yet");
  await expect(page.getByTestId("career-roadmap")).toContainText(/being prepared|No career goal to plan towards|No roadmap for your goal yet/);
  await expect(page.getByTestId("journey-node")).toHaveCount(0);
  await expect(page.locator('[data-testid="skill-network"]')).toHaveCount(0);
  await context.close();
});
