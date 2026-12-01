import index from "../../../worker/intelligence/frameworks/market_index.json";

/**
 * The published JD-derived market profiles, one row per role (latest version), from
 * worker/intelligence/frameworks/market_index.json (regenerate: python -m worker.intelligence.market_index).
 * Every number is the profile's own: nothing is estimated here. A role that is not offered keeps its row with
 * offered=false and is not counted among the offered roles.
 */
export type MarketProfileRow = {
  role: string;
  roleLabel: string;
  offered: boolean;
  published: boolean;
  version: string;
  file: string;
  generatedAt: string | null;
  jdsDeduped: number | null;
  jdsProfile: number | null;
  companies: number | null;
  tier: "normal" | "moderate" | "low" | null;
  topSource: string | null;
  topSourceShare: number | null;
  warnings: string[];
  timeSpan: [number, number] | null;
  skills: number;
};

export const MARKET_INDEX_SOURCE = index.source;
export const marketProfiles = (): MarketProfileRow[] => index.roles as MarketProfileRow[];
export const offeredMarketProfiles = () => marketProfiles().filter((r) => r.offered);
