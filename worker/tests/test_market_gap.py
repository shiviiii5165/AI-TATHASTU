"""market_gap: deterministic gap against a JD-derived market profile (fixture profile, not the published files)."""

import json
import tempfile
import unittest
from pathlib import Path

from intelligence import market_gap

FIXTURE = {
    "role": "demo_role", "roleLabel": "Demo Engineer", "version": "1.2", "notes": ["n"], "editorialNotes": None,
    "basis": {"jdsDeduped": 120, "jdsProfile": 100, "companies": 60},
    "skills": [
        {"skill": "Machine Learning", "band": "core", "companyShare": 0.9, "before": 0.9, "after": 0.92},
        {"skill": "Python", "band": "core", "companyShare": 0.7, "before": 0.6, "after": 0.7},
        {"skill": "PyTorch", "band": "secondary", "companyShare": 0.35, "before": 0.2, "after": 0.4, "emerging": True},
        {"skill": "SQL", "band": "secondary", "companyShare": 0.25, "before": 0.25, "after": 0.24},
        {"skill": "Feature Engineering", "band": "niche", "companyShare": 0.15, "before": 0.07, "after": 0.14,
         "underReview": "DeBERTa validation pending"},
        {"skill": "Docker", "band": "niche", "companyShare": 0.18, "before": 0.15, "after": 0.10, "declining": True},
        {"skill": "JAX", "band": "rare", "companyShare": 0.02, "before": 0.0, "after": 0.08, "premium": True, "premiumOdds": 6.9},
    ],
    "package": {"role": {"rows": 95, "companies": 76, "shown": True, "p25": 11.2, "p50": 19.0, "p75": 27.2},
                "pooledLevels": True,
                "byExperience": {"0-2 yrs": {"rows": 20, "companies": 19, "shown": True, "earlyEstimate": True,
                                             "p25": 7.5, "p50": 10.5, "p75": 17.6}}},
    "companyTypes": [{"type": "tier1", "label": "Product — Tier 1", "fullTextJds": 50,
                      "topSkills": [{"skill": "Machine Learning", "share": 0.9}, {"skill": "PyTorch", "share": 0.5}]}],
}


class MarketGap(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        (d / "demo_role.v1.1.json").write_text(json.dumps({**FIXTURE, "version": "1.1", "roleLabel": "OLD"}), encoding="utf-8")
        (d / "demo_role.v1.2.json").write_text(json.dumps(FIXTURE), encoding="utf-8")
        self._dir, market_gap.MARKET_DIR = market_gap.MARKET_DIR, d
        market_gap.load_profile.cache_clear()

    def tearDown(self):
        market_gap.MARKET_DIR = self._dir
        market_gap.load_profile.cache_clear()
        self.tmp.cleanup()

    def test_newest_version_wins(self):
        self.assertEqual(market_gap.gap("demo_role", [])["profileVersion"], "1.2")

    def test_required_missing_and_also_have(self):
        g = market_gap.gap("demo_role", ["Python", "SQL", "Machine Learning", "Docker"])
        self.assertEqual(g["required"]["total"], 4)
        self.assertEqual(g["required"]["have"], 3)
        self.assertEqual([m["skill"] for m in g["missing"]], ["PyTorch"])
        self.assertEqual([a["skill"] for a in g["alsoHave"]], ["Docker"])   # niche skill the student has is shown

    def test_umbrella_credit_is_marked_implied(self):
        g = market_gap.gap("demo_role", ["PyTorch"])
        ml = next(s for s in g["required"]["mustHave"] if s["skill"] == "Machine Learning")
        self.assertTrue(ml["have"])
        self.assertEqual(ml["via"], "implied")
        self.assertEqual(ml["impliedBy"], ["PyTorch"])
        torch = next(s for s in g["required"]["strongPreference"] if s["skill"] == "PyTorch")
        self.assertEqual(torch["via"], "direct")

    def test_honesty_fields(self):
        g = market_gap.gap("demo_role", [])
        self.assertIn("100 deduplicated JDs from 60 companies", g["basis"])
        self.assertTrue(any("uplift" in n for n in g["notShown"]))
        self.assertTrue(any("Tier-level" in n for n in g["notShown"]))
        self.assertIn("NOT proven", g["premium"]["note"])
        text = market_gap.render_text(g)
        self.assertIn("Early estimate", text)
        self.assertIn("[to be filled]", text)

    def test_unknown_role_and_for_roles(self):
        self.assertIsNone(market_gap.gap("nope", ["Python"]))
        self.assertEqual(list(market_gap.for_roles(["nope", "demo_role"], ["Python"])), ["demo_role"])


if __name__ == "__main__":
    unittest.main()
