"""Production skill normaliser (deterministic layers; the optional embedding layer is benchmarked in bench/)."""

from __future__ import annotations

import unittest

from intelligence.normalize import Normaliser

ALIAS = {"Kubernetes": "Kubernetes", "k8s": "Kubernetes", "PostgreSQL": "PostgreSQL", "postgres": "PostgreSQL",
         "Go": "Go", "golang": "Go", "TensorFlow": "TensorFlow", "Apache Airflow": "Apache Airflow", "airflow": "Apache Airflow"}


class NormaliserTests(unittest.TestCase):
    def setUp(self):
        self.n = Normaliser(ALIAS, use_embeddings=False)

    def test_exact_alias_wins(self):
        self.assertEqual(self.n("k8s")[:2], ("Kubernetes", "alias"))

    def test_typos_map_to_the_catalogue_skill(self):
        for typo, skill in (("Kubernets", "Kubernetes"), ("Tensorflwo", "TensorFlow"), ("PostgreSLQ", "PostgreSQL"), ("Apache Airflwo", "Apache Airflow")):
            self.assertEqual(self.n(typo)[:2], (skill, "fuzzy"), typo)

    def test_ambiguous_and_short_tokens_abstain(self):
        for s in ("go", "R", "ml", "sas", "emr"):
            self.assertIsNone(self.n(s)[0], s)

    def test_unknown_terms_are_kept_not_forced(self):
        for s in ("Talend", "AWS Glue", "SystemVerilog", "communication skills"):
            self.assertIsNone(self.n(s)[0], s)


if __name__ == "__main__":
    unittest.main()
