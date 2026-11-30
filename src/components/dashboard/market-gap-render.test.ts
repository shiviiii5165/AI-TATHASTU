import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { MarketGap } from "@/lib/dashboard/types";

import { MarketGapWidget } from "./widgets/market-gap-widget";

// Written by the real worker (intelligence/market_gap.py, ML Engineer market profile v1.2) for a student with
// Python, PyTorch, TensorFlow, Deep Learning and Docker. Regenerate it with the worker, never by hand.
const gap = JSON.parse(readFileSync(path.resolve(__dirname, "__fixtures__/market-gap-ml-engineer-B.json"), "utf8")) as MarketGap;
const html = renderToStaticMarkup(createElement(MarketGapWidget, { gap }));
if (process.env.MARKET_GAP_RENDER_OUT) writeFileSync(process.env.MARKET_GAP_RENDER_OUT, html);

describe("market gap widget", () => {
  it("shows the count with its basis", () => {
    expect(html).toContain(`${gap.required.have} of ${gap.required.total}`);
    expect(html).toContain(gap.basis);
  });

  it("distinguishes implied from direct skills", () => {
    expect(html).toContain("(implied by Deep Learning, PyTorch)");
  });

  it("lists niche skills the student has under Also have", () => {
    expect(html).toContain("Also have:");
    expect(html).toContain("Docker (");
  });

  it("shows the fresher band as an early estimate and never shows uplift or tier packages", () => {
    expect(html).toContain("early estimate");
    expect(html).toContain("Package uplift per skill: not shown");
    expect(html).toContain("Tier-level package: disabled");
  });
});
