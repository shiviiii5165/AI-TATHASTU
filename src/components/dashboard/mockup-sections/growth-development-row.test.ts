import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { EngineSkill } from "@/lib/dashboard/types";

// The server action pulls in the database; the card only needs its signature here.
vi.mock("@/app/(dashboard)/dashboard/roadmap-actions", () => ({ submitRoadmapEvidence: vi.fn() }));

const { SkillRow, filledSteps, gapCopy, levelWindowText, paletteIndex } = await import("./growth-development-row");

const skill = (name: string, proficiency: number | null, level = "Proficient", extra: Partial<EngineSkill> = {}): EngineSkill =>
  ({ name, proficiency, level, status: "verified", confidence: 0.6, evidenceCount: 2, evidence: [], category: "language", ...extra }) as unknown as EngineSkill;

const count = (html: string, needle: string) => html.split(needle).length - 1;

describe("Skill Proficiency level steps", () => {
  it("fills one continuous bar up to the engine's level, with no percentage text", () => {
    expect(filledSteps(skill("A", 30, "Working"))).toBe(2);
    expect(filledSteps(skill("A", 80, "Advanced"))).toBe(4);
    expect(filledSteps(skill("A", null, "Not assessed"))).toBe(0);
    const html = renderToStaticMarkup(createElement(SkillRow, { skill: skill("TypeScript", 59.4, "Proficient", { levelBasis: ["Code that uses it in 3 repositories"] }), index: 2 }));
    expect(count(html, 'data-testid="skill-bar-fill"')).toBe(1);
    expect(html).toContain('data-steps="3"');
    expect(html).toContain("width:75%");
    expect(html).not.toMatch(/>[^<]*\d+%[^<]*</); // the width is styling, never shown as text
    expect(html).toContain("Code that uses it in 3 repositories");
    // Grows in once (transform), then shimmers on a loop; reduced motion shows the still end state.
    expect(html).toContain("skillBarGrow");
    expect(html).toContain("skillBarShimmer");
    expect(html).toContain("motion-reduce:animate-none");
    expect(html).toContain("motion-reduce:hidden");
  });

  it("shades the bar within one colour family, light to deep across the whole track", () => {
    const html = renderToStaticMarkup(createElement(SkillRow, { skill: skill("Python", 30, "Working"), index: 0 }));
    expect(html).toMatch(/from-(\w+)-200 via-\1-400 to-\1-700/);
    expect(html).toContain("width:200%"); // half-filled bar: its gradient spans the full track, so it stops mid-shade
  });

  it("shows no goal or level labels on the row", () => {
    const html = renderToStaticMarkup(createElement(SkillRow, { skill: skill("PyTorch", 30, "Working"), index: 0, expectedLevel: "Proficient" }));
    expect(html).not.toMatch(/meets goal|goal: /);
    expect(html).not.toMatch(/>(Foundational|Working|Proficient|Advanced)</);
    expect(html).toContain("expected Proficient"); // still available to screen readers
  });

  it("leaves the bar empty when not assessed, and names the kind of evidence", () => {
    const html = renderToStaticMarkup(createElement(SkillRow, { skill: skill("Rust", null, "Not assessed", { status: "claimed", evidenceBasis: "claimed" }), index: 0 }));
    expect(html).toContain("not assessed");
    expect(html).toContain("Listed only");
    expect(html).not.toContain('data-testid="skill-bar-fill"');
  });

  it("writes each gap in plain words, without engine labels", () => {
    const base = { state: "missing" as const, prerequisiteFor: [] as string[] };
    const foundation = gapCopy({ ...base, skill: "Statistics", category: "foundation", prerequisiteFor: ["Machine Learning"] });
    expect(foundation.next).toContain("Machine Learning builds on Statistics");
    expect(gapCopy({ ...base, skill: "Machine Learning", category: "proof_needed" }).headline).toBe("Mentioned, but not in your code yet");
    expect(gapCopy({ ...base, skill: "PyTorch", category: "not_shown" }).headline).toBe("Not in your work yet");
    expect(gapCopy({ ...base, skill: "TensorFlow", category: "needs_practice" }).next).toContain("You already use TensorFlow");
    for (const c of ["foundation", "proof_needed", "not_shown", "needs_practice", "possibly"] as const) {
      const { headline, next } = gapCopy({ ...base, skill: "X", category: c });
      expect(`${headline} ${next}`).not.toMatch(/Goal:|Practical proof|Foundational|Proficient|→/);
    }
  });

  it("describes a resource's level window from the catalogue", () => {
    expect(levelWindowText({ start: "none", reach: "Working" })).toBe("From no experience to Working");
    expect(levelWindowText(undefined)).toBeNull();
  });

  it("gives a skill the same colour every render", () => {
    expect(paletteIndex("Python")).toBe(paletteIndex("python"));
    expect(paletteIndex("Python")).toBe(paletteIndex("Python"));
  });

  it("reduced motion collapses the animation globally to its end state", () => {
    const css = readFileSync(path.resolve(__dirname, "../../../app/globals.css"), "utf8");
    expect(css).toMatch(/@keyframes skillBarGrow/);
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*animation-duration: 0\.01ms/);
  });
});

describe("dashboard overview row", () => {
  it("no longer renders the Yora Quick Actions panel, while Yora stays wired", () => {
    const src = readFileSync(path.resolve(__dirname, "../dashboard-view.tsx"), "utf8");
    expect(src).not.toMatch(/<QuickActionsPanel/);
    expect(src).toMatch(/<YoraModal/);
    expect(src).toMatch(/onOpenYora/);
  });
});
