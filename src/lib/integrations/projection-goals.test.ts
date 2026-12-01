import { describe, expect, it } from "vitest";

import marketFixture from "@/components/dashboard/__fixtures__/market-gap-ml-engineer-B.json";
import type { MarketGap } from "@/lib/dashboard/types";

import { marketAlignment, toProfessionalProjectionV1 } from "./projection";

// A minimal ProfileData: only what the projection reads.
const profile = {
  user: { id: "u1", email: "s@x.test", name: "Stu", role: "student", image: null },
  state: { careerRole: "ml_engineer", careerRoleOther: null, priorities: ["collaborate", "people_mentors"] },
  identity: {},
  education: [],
  experience: [],
  projects: [],
  facts: [],
  repos: [],
  skills: [
    { name: "Python", category: "language", evidenceStrength: 0.8, verificationStatus: "verified", sources: ["github"] },
    { name: "Docker", category: "mlops", evidenceStrength: 0.3, verificationStatus: "claimed", sources: ["resume"] },
  ],
  view: {
    computedAt: "2026-11-01T00:00:00Z",
    erisScore: null,
    intelligence: {
      skills: [
        { name: "Python", proficiency: 62.4, level: "Proficient" },
        { name: "Docker", proficiency: null, level: "Not assessed" },
      ],
      roles: [
        {
          role: "ml_engineer",
          assessed: true,
          open: [
            { skill: "PyTorch", priority: "High", state: "missing", expectedLevel: "Working" },
            { skill: "MLflow", priority: "Low", state: "unverified", expectedLevel: "Foundational" },
          ],
        },
      ],
    },
  },
} as unknown as Parameters<typeof toProfessionalProjectionV1>[0];

const consent = (scopes: Record<string, boolean>) => ({ scopes, hiddenProjects: [], updatedAt: new Date("2026-11-01T00:00:00Z") }) as never;

describe("ProfessionalProjectionV1 additive fields", () => {
  it("sends engine proficiency and level only where the engine assessed the skill", () => {
    const p = toProfessionalProjectionV1(profile, "collaborate", consent({ skills: true }));
    expect(p.skills!.items[0]).toMatchObject({ name: "Python", proficiency: 62, level: "Proficient", verificationStatus: "verified" });
    expect(p.skills!.items[1]).toMatchObject({ name: "Docker", proficiency: null, level: null, verified: false });
  });

  it("shares goals (target role, open needs, intents) only under the eris scope", () => {
    const withGoals = toProfessionalProjectionV1(profile, "collaborate", consent({ skills: true, eris: true }));
    expect(withGoals.goals).toEqual({
      targetRole: { id: "ml_engineer", label: "ML Engineer" },
      needs: [
        { skill: "PyTorch", priority: "High", state: "missing", expectedLevel: "Working" },
        { skill: "MLflow", priority: "Low", state: "unverified", expectedLevel: "Foundational" },
      ],
      assessed: true,
      assessedAt: "2026-11-01T00:00:00Z",
      collaborationIntents: ["collaborate", "people_mentors"],
      market: null, // no market gap computed for this view
    });
    const without = toProfessionalProjectionV1(profile, "collaborate", consent({ skills: true }));
    expect(without.goals).toBeNull();
    expect(without.privacy.masked).toContain("goals");
  });

  it("never sends needs when the engine couldn't assess the role", () => {
    const sparse = { ...profile, view: { ...profile.view!, intelligence: { skills: [], roles: [{ role: "ml_engineer", assessed: false, open: [] }] } } } as unknown as typeof profile;
    const p = toProfessionalProjectionV1(sparse, "collaborate", consent({ eris: true }));
    expect(p.goals).toMatchObject({ needs: [], assessed: false, assessedAt: null });
  });
});

describe("market alignment (goals.market)", () => {
  const gap = marketFixture as unknown as MarketGap;
  const withMarket = { ...profile, view: { ...profile.view!, marketGap: { ml_engineer: gap } } } as unknown as typeof profile;

  it("sends the worker's shares, evidence and roadmap unchanged, for the student's own role only", () => {
    const m = toProfessionalProjectionV1(withMarket, "collaborate", consent({ eris: true })).goals!.market!;
    expect(m.roleLabel).toBe(gap.roleLabel);
    expect(m.basis).toBe(gap.basis);
    expect(m.mustHave).toEqual(gap.required.mustHave.slice(0, 25).map((s) => ({ skill: s.skill, share: s.share, have: s.have, evidence: s.evidence ?? null })));
    expect(m.missing.map((s) => s.skill)).toEqual(gap.missing.slice(0, 25).map((s) => s.skill));
    if (gap.readiness) expect(m.readiness).toEqual({ present: { count: gap.readiness.present.count, of: gap.readiness.present.of }, demonstrated: { count: gap.readiness.demonstrated.count, of: gap.readiness.demonstrated.of } });
    if (gap.roadmap) expect(m.roadmap!.steps.map((s) => s.skill)).toEqual([...gap.roadmap.foundations, ...gap.roadmap.core, ...gap.roadmap.tools].slice(0, 20).map((s) => s.skill));
    // Salary, company fit and editorial notes stay in AI Tathastu.
    expect(JSON.stringify(m)).not.toMatch(/p50|companyFit|editorialNotes/);
  });

  it("is null for another role's gap and absent without the eris scope", () => {
    const otherRole = { ...profile, view: { ...profile.view!, marketGap: { data_analyst: gap } } } as unknown as typeof profile;
    expect(toProfessionalProjectionV1(otherRole, "collaborate", consent({ eris: true })).goals!.market).toBeNull();
    expect(toProfessionalProjectionV1(withMarket, "collaborate", consent({ skills: true })).goals).toBeNull();
    expect(marketAlignment(undefined)).toBeNull();
  });
});

describe("coding activity (LeetCode)", () => {
  const fact = (field: string, value: string, extracted: unknown) => ({
    id: `f-${field}`, group: "achievements", field, recordKey: "leetcode:stats", value, origin: "leetcode",
    confirmation: "pending", evidence: "leetcode.com/u/asha", page: null, extracted,
  });
  const withLeetcode = {
    ...profile,
    facts: [
      fact("title", "LeetCode: 120 problems solved (Easy 70 · Medium 45 · Hard 5)", { easy: 70, medium: 45, hard: 5, total: 120, contest_rating: 1610, contests: 8, top_percentage: 22.5 }),
      { id: "a1", group: "achievements", field: "title", recordKey: "ach-1", value: "Hackathon winner", origin: "resume", confirmation: "confirmed", evidence: null, page: null },
    ],
  } as unknown as typeof profile;

  it("sends solved counts and contest results separately under activity, not as an achievement", () => {
    const p = toProfessionalProjectionV1(withLeetcode, "collaborate", consent({ activity: true, achievements: true }));
    expect(p.activity!.coding).toEqual([
      {
        source: "leetcode",
        solved: { total: 120, easy: 70, medium: 45, hard: 5 },
        contest: { rating: 1610, attended: 8, topPercentage: 22.5 },
        profileRef: "leetcode.com/u/asha",
        verification: "public_profile_import",
      },
    ]);
    expect(p.achievements!.map((a) => a.title)).toEqual(["Hackathon winner"]);
  });

  it("keeps counts the platform did not return as null, and sends nothing without the activity scope", () => {
    const partial = { ...withLeetcode, facts: [fact("title", "LeetCode: Problems solved", { easy: 3, medium: null, hard: null, total: null })] } as unknown as typeof profile;
    const p = toProfessionalProjectionV1(partial, "collaborate", consent({ activity: true }));
    expect(p.activity!.coding[0]).toMatchObject({ solved: { total: null, easy: 3, medium: null, hard: null }, contest: null });
    expect(toProfessionalProjectionV1(withLeetcode, "collaborate", consent({ achievements: true })).activity).toBeNull();
  });

  it("sends an empty list when LeetCode is not connected", () => {
    expect(toProfessionalProjectionV1(profile, "collaborate", consent({ activity: true })).activity!.coding).toEqual([]);
  });
});

describe("onboarding academic answers", () => {
  const onboarded = {
    ...profile,
    user: { ...profile.user, university: "Lovely Professional University", degree: "B.Tech", specialization: "Computer Science", currentAcademicYear: "3rd year", expectedGraduationYear: 2027 },
  } as unknown as typeof profile;

  it("sends them in identity (additive)", () => {
    const p = toProfessionalProjectionV1(onboarded, "avasar", consent({}));
    expect(p.identity).toMatchObject({ university: "Lovely Professional University", degree: "B.Tech", specialization: "Computer Science", academicYear: "3rd year", expectedGraduationYear: 2027 });
  });

  it("falls back to them for education when there are no confirmed education facts, only under the education scope", () => {
    const p = toProfessionalProjectionV1(onboarded, "avasar", consent({ education: true }));
    expect(p.education).toEqual([{ institution: "Lovely Professional University", degree: "B.Tech", fieldOfStudy: "Computer Science", dates: "2027", grade: null, sources: ["user_entered"] }]);
    expect(toProfessionalProjectionV1(onboarded, "avasar", consent({})).education).toBeNull();
    expect(toProfessionalProjectionV1(profile, "avasar", consent({ education: true })).education).toEqual([]); // nothing entered: nothing invented
  });

  it("prefers confirmed education facts over the onboarding answer", () => {
    const withFacts = {
      ...onboarded,
      education: [{ key: "resume:e1", origins: ["resume"], fields: { institution: { value: "IIT Delhi" }, degree: { value: "M.Tech" }, start_date: { value: "2027" }, end_date: { value: "2029" } } }],
    } as unknown as typeof profile;
    const p = toProfessionalProjectionV1(withFacts, "avasar", consent({ education: true }));
    expect(p.education).toHaveLength(1);
    expect(p.education![0]).toMatchObject({ institution: "IIT Delhi", degree: "M.Tech", sources: ["resume"] });
  });
});
