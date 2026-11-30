"""Catalogue v2 (2026-11-30): the 9 skills employers name in ML Engineer JDs are canonical, and a resume naming a child
skill still credits its parent through the parent's own aliases."""

import unittest

from resume.deterministic import _PATTERNS
from skills_catalog import CATALOG, PARENT, alias_map, kind_of

NEW = ["Feature Engineering", "Data Pipelines", "MLOps", "LLMOps", "Inference Optimization", "A/B Testing",
       "Experiment Tracking", "Model Registry", "DeepSpeed"]


def lexicon(text):
    return {c for c, p, section_only in _PATTERNS if not section_only and p.search(text)}


class CatalogueV2(unittest.TestCase):
    def test_new_skills_are_canonical_with_a_parent_and_kind(self):
        names = {c[0] for c in CATALOG}
        for s in NEW:
            with self.subTest(skill=s):
                self.assertIn(s, names)
                self.assertIn(s, PARENT)
                self.assertNotEqual(kind_of(s), "unknown")

    def test_resume_text_matches_each_new_skill(self):
        found = lexicon("Built ETL data pipelines and did feature engineering. Ran MLOps and LLMOps with experiment "
                        "tracking and a model registry, inference optimization, A/B testing, and DeepSpeed training.")
        for s in NEW:
            self.assertIn(s, found)

    def test_child_phrase_still_credits_the_parent(self):
        self.assertTrue({"Feature Engineering", "Data Preparation"} <= lexicon("feature engineering on tabular data"))
        self.assertTrue({"DeepSpeed", "Distributed Training"} <= lexicon("trained with DeepSpeed"))

    def test_alias_table_points_the_phrase_at_the_new_skill(self):
        a = alias_map()
        self.assertEqual(a["feature engineering"], "Feature Engineering")
        self.assertEqual(a["mlops"], "MLOps")
        self.assertEqual(a["etl"], "Data Pipelines")


if __name__ == "__main__":
    unittest.main()
