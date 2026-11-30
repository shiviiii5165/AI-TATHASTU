# Market profiles: changelog

Files: `<role>.v<version>.json`, produced by `JDS SKILLS/phase1/role_profile.py` from deduplicated job descriptions and
read by `intelligence/market_gap.py` (newest version per role wins). A profile is published here only if its role
passes the sanity gate (`JDS SKILLS/phase1/role_expected_skills.yaml`) and the coverage audit (≤ 15% of JDs with no
skill, ≤ 30% with fewer than 3). Everything in a profile is counting; no model and no LLM produced any number.

## v1.2 — 2026-12-01 (dictionary extractor)

- Extractor v1.1 (`phase1/extract.py`): engine dictionary + aliases matched in free text + patch phrasings + context
  rules for ambiguous tokens (R, C, Go, Spark, ML) + required / preferred / negative context per mention; negative
  mentions are never counted. Character offsets per mention in the evidence dump.
- Catalogue v2: Feature Engineering, Data Pipelines, MLOps, LLMOps, Inference Optimization, A/B Testing,
  Experiment Tracking, Model Registry, DeepSpeed are canonical, with parents.
- Bands: core ≥ 50% of companies (must-have), secondary 20–50% (strong preference), niche 5–20%, rare < 5%.
  Company-weighted shares with bootstrap 95% CIs; JDs without a company name count as separate employers.
- Emerging = significant (two-proportion z-test, Benjamini–Hochberg q < 0.05) AND ≥ +5 points AND ≥ 1.5×;
  declining = significant fall. Premium = over-represented in Tier 1 / top-pay-quartile JDs (Fisher, BH); it means
  top-tier demand, not proven higher India pay.
- Package: clean India salary rows only (no "Unpaid", ≥ 1 LPA, no internships), P25 / P50 / P75; any cell needs
  ≥ 30 JDs from ≥ 10 companies, except the 0–2 yrs band, shown as an early estimate from ≥ 15 / 10. Per-skill uplift
  and tier-level packages are never shown.
- Staffing audit: recruiters and anonymised posters never count as employers in company views.
- Known limits: Feature Engineering recall is under review (gold-set evaluation pending); company tiers are mostly
  unknown for India rows; no headquarters data (company location = where postings are).
