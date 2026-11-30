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

    def test_evidence_labels_and_two_readiness_views(self):
        student = [
            {"name": "Python", "evidenceState": "demonstrated", "evidence": [{"source": "github"}]},
            {"name": "SQL", "evidenceState": "claimed", "evidence": [{"source": "resume"}]},
            {"name": "PyTorch", "evidenceState": "unverified"},
            {"name": "Machine Learning", "evidenceState": "claimed", "credential": "verified"},
        ]
        g = market_gap.gap("demo_role", student)
        ev = {r["skill"]: r["evidence"] for r in g["required"]["mustHave"] + g["required"]["strongPreference"]}
        self.assertEqual(ev, {"Machine Learning": "verified", "Python": "demonstrated", "PyTorch": "claimed", "SQL": "claimed"})
        self.assertEqual(g["readiness"]["present"]["count"], 4)
        self.assertEqual(g["readiness"]["demonstrated"]["count"], 2)       # presence is not proof
        self.assertLess(g["readiness"]["demonstrated"]["weighted"], g["readiness"]["present"]["weighted"])
        self.assertEqual({r["skill"] for r in g["claimedOnly"]}, {"PyTorch", "SQL"})
        self.assertIn("Not a hiring probability", g["readiness"]["method"])

    def test_strongest_evidence_wins_and_implied_is_labelled(self):
        g = market_gap.gap("demo_role", [{"name": "PyTorch", "evidenceState": "claimed"}, {"name": "PyTorch", "evidenceState": "demonstrated"}])
        torch = next(s for s in g["required"]["strongPreference"] if s["skill"] == "PyTorch")
        ml = next(s for s in g["required"]["mustHave"] if s["skill"] == "Machine Learning")
        self.assertEqual(torch["evidence"], "demonstrated")
        self.assertEqual((ml["evidence"], ml["via"]), ("inferred", "implied"))

    def test_roadmap_orders_missing_core_first_and_lists_proof(self):
        g = market_gap.gap("demo_role", ["SQL"])
        rm = g["roadmap"]
        self.assertEqual([s["skill"] for s in rm["core"]][:2], ["Machine Learning", "Python"])
        self.assertEqual([p["skill"] for p in rm["proof"]], ["SQL"])
        self.assertIn("method", rm)

    def test_low_data_profiles_show_counts(self):
        low = {**FIXTURE, "dataQuality": {"tier": "low"}, "skills": [{**s, "jds": 7, "of": 40} for s in FIXTURE["skills"]]}
        (Path(self.tmp.name) / "demo_role.v1.3.json").write_text(json.dumps({**low, "version": "1.3"}), encoding="utf-8")
        market_gap.load_profile.cache_clear()
        g = market_gap.gap("demo_role", ["Python"])
        self.assertEqual(g["required"]["mustHave"][0]["share"], "7 of 40 JDs")
        self.assertIn("Low data", market_gap.render_text(g))

    def test_unknown_role_and_for_roles(self):
        self.assertIsNone(market_gap.gap("nope", ["Python"]))
        self.assertEqual(list(market_gap.for_roles(["nope", "demo_role"], ["Python"])), ["demo_role"])


if __name__ == "__main__":
    unittest.main()
