import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { CAREER_ROLES, CAREER_ROLE_IDS, FRAMEWORK_CAREER_ROLES, RETIRED_CAREER_ROLES, careerRoleLabel, searchCareerRoles, suggestCareerRoles } from "./catalog";

describe("career direction catalog", () => {
  it("offers the 20 framework AI roles plus the listed CSE roles, each with a description", () => {
    expect(FRAMEWORK_CAREER_ROLES).toHaveLength(43);
    expect(CAREER_ROLES).toHaveLength(43);
    expect(new Set(CAREER_ROLES.map((r) => r.id)).size).toBe(43);
    expect(CAREER_ROLE_IDS).not.toContain("data_business_analyst");
    expect(careerRoleLabel("forward_deployed_engineer")).toBe("Forward Deployed Engineer");
    for (const r of FRAMEWORK_CAREER_ROLES) expect(CAREER_ROLES.map((c) => c.id)).toContain(r.id);
    const labels = CAREER_ROLES.map((r) => r.label);
    for (const expected of ["ML Engineer", "Data Scientist", "MLOps Engineer", "LLMOps Engineer", "AI Agent Engineer", "Speech AI Engineer", "Graph AI Engineer", "AI Research Engineer / Applied AI Scientist"]) {
      expect(labels).toContain(expected);
    }
    for (const r of CAREER_ROLES) expect(r.blurb.length).toBeGreaterThan(20);
  });

  it("keeps retired ids valid and labelled so saved preferences are not lost", () => {
    for (const r of RETIRED_CAREER_ROLES) {
      expect(CAREER_ROLE_IDS).toContain(r.id);
      expect(careerRoleLabel(r.id)).toBe(r.label);
    }
    expect(careerRoleLabel("ml_engineer")).toBe("ML Engineer");
  });

  it("is the same registry the worker reads, and every current role has the worker's framework", () => {
    const root = path.resolve(__dirname, "../../../worker/intelligence/frameworks");
    const registry = JSON.parse(readFileSync(path.join(root, "career_roles.json"), "utf8")) as { roles: { id: string; label: string; status: string }[] };
    const frameworks = JSON.parse(readFileSync(path.join(root, "role_frameworks.json"), "utf8")) as { status: string; roles: Record<string, { label: string; status: string }> };
    expect(FRAMEWORK_CAREER_ROLES.map((r) => r.id)).toEqual(registry.roles.filter((r) => r.status === "current").map((r) => r.id));
    for (const r of FRAMEWORK_CAREER_ROLES) {
      expect(frameworks.roles[r.id], r.id).toBeDefined();
      expect(frameworks.roles[r.id].label).toBe(r.label);
      expect(frameworks.roles[r.id].status).toBe("current");
    }
    for (const r of RETIRED_CAREER_ROLES) expect(CAREER_ROLES.map((c) => c.id)).not.toContain(r.id);
    expect(frameworks.status).toBe("market_derived_unreviewed");
  });

  it("searches across labels, descriptions and keywords", () => {
    expect(searchCareerRoles("").length).toBe(43);
    expect(searchCareerRoles("rag").map((r) => r.id)).toContain("llm_application_engineer");
    expect(searchCareerRoles("robot").map((r) => r.id)).toContain("robotics_ai_engineer");
    expect(searchCareerRoles("speech").map((r) => r.id)).toContain("speech_ai_engineer");
    expect(searchCareerRoles("zzzz-nothing")).toHaveLength(0);
  });

  it("lists roles in the curated popularity order", () => {
    expect(CAREER_ROLES.map((r) => r.label)).toEqual([
      "Software Engineer", "AI Engineer", "Generative AI Engineer", "AI Agent Engineer", "ML Engineer",
      "Full Stack Developer", "Data Scientist", "Backend Developer", "Frontend Developer", "DevOps / Cloud Engineer",
      "Cyber Security Engineer", "Data Engineer", "Mobile App Developer", "MLOps Engineer", "AI Infrastructure Engineer",
      "AI Research Engineer / Applied AI Scientist", "Systems / Distributed Systems Engineer", "Computer Vision Engineer",
      "Natural Language Processing (NLP) Engineer", "Robotics Engineer", "Deep Learning Engineer", "LLM Model Engineer",
      "Platform / Infrastructure Engineer", "Python Developer", "Java Developer", "Embedded / Firmware Engineer",
      "Forward Deployed Engineer", "Multimodal AI Engineer", "LLM Application Engineer", "AI Evaluation & Safety Engineer",
      "Reinforcement Learning Engineer", "Speech AI Engineer", "Edge & Federated AI Engineer", "LLMOps Engineer",
      "Graph AI Engineer", "QA / Test Engineer", "Data Architect", "Engineering Lead / Manager", ".NET Developer",
      "Database Administrator", "Salesforce Developer", "ServiceNow Developer", "Prompt Engineer",
    ]);
  });

  it("keeps market JD counts on every offered role as metadata", () => {
    const root = path.resolve(__dirname, "../../../worker/intelligence/frameworks");
    const registry = JSON.parse(readFileSync(path.join(root, "career_roles.json"), "utf8")) as { roles: { id: string; status: string; jds?: number; popularRank?: number }[] };
    const offered = registry.roles.filter((r) => r.status !== "retired");
    for (const r of offered) {
      expect(r.jds, r.id).toBeGreaterThan(0);
      expect(r.popularRank, r.id).toBeGreaterThan(0);
    }
    expect(new Set(offered.map((r) => r.popularRank)).size).toBe(43);
  });

  it("suggests matching roles from 2 characters, label matches first", () => {
    expect(suggestCareerRoles("j")).toEqual([]);
    expect(suggestCareerRoles("ja")[0].id).toBe("java_developer");
    expect(suggestCareerRoles("front")[0].id).toBe("frontend_developer");
    expect(suggestCareerRoles("data").map((r) => r.id).slice(0, 3)).toEqual(["data_scientist", "data_engineer", "data_architect"]);
    expect(suggestCareerRoles("gen")[0].id).toBe("generative_ai_engineer");
    expect(suggestCareerRoles("forward")[0].id).toBe("forward_deployed_engineer");
    expect(suggestCareerRoles("analyst").map((r) => r.id)).not.toContain("data_business_analyst");
    expect(suggestCareerRoles("react").map((r) => r.id)).toContain("frontend_developer");
    expect(suggestCareerRoles("ml").length).toBeLessThanOrEqual(6);
    expect(suggestCareerRoles("qqqq")).toEqual([]);
  });
});
