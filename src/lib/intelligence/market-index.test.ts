import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { marketProfiles, offeredMarketProfiles } from "./market-index";

const DIR = path.join(process.cwd(), "worker/intelligence/frameworks/market");
// The profiles are written by Python and may contain Infinity and NaN, which JSON.parse rejects.
const load = (f: string) => JSON.parse(readFileSync(path.join(DIR, f), "utf8").replace(/:\s*(?:-?Infinity|NaN)\b/g, ": null"));
const versionKey = (f: string) => f.split(".v")[1].replace(/\.json$/, "").split(".").map(Number);
const latest = (role: string) =>
  readdirSync(DIR)
    .filter((f) => f.startsWith(`${role}.v`) && f.endsWith(".json"))
    .sort((a, b) => {
      const [x, y] = [versionKey(a), versionKey(b)];
      for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
      return 0;
    })
    .at(-1)!;

describe("market profile index", () => {
  it("lists every role that has a profile file, using its latest version", () => {
    const roles = [...new Set(readdirSync(DIR).filter((f) => /\.v[\d.]+\.json$/.test(f)).map((f) => f.split(".v")[0]))].sort();
    expect(marketProfiles().map((r) => r.role)).toEqual(roles);
    for (const r of marketProfiles()) expect(r.file).toBe(latest(r.role));
  });

  it("matches each profile's own sample sizes, data quality and offered flag (regenerate with python -m worker.intelligence.market_index)", () => {
    for (const r of marketProfiles()) {
      const p = load(r.file);
      expect({ jdsDeduped: r.jdsDeduped, jdsProfile: r.jdsProfile, companies: r.companies, tier: r.tier, offered: r.offered, warnings: r.warnings }, r.role).toEqual({
        jdsDeduped: p.basis.jdsDeduped,
        jdsProfile: p.basis.jdsProfile,
        companies: p.basis.companies,
        tier: p.dataQuality.tier,
        offered: p.offered !== false,
        warnings: p.dataQuality.warnings ?? [],
      });
    }
  });

  it("has the 43 offered career roles", () => {
    expect(offeredMarketProfiles()).toHaveLength(43);
  });
});
