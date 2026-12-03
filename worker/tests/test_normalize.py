"""Production skill normaliser (deterministic layers; the optional embedding layer is benchmarked in bench/)."""

from __future__ import annotations

import os
import unittest

from intelligence.normalize import BGE_DIR, Normaliser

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


@unittest.skipUnless(os.path.exists(os.path.join(BGE_DIR, "model.onnx")), "bge ONNX model not downloaded (scripts/fetch_bge.py)")
class OnnxEmbeddingTests(unittest.TestCase):
    """The production embedding layer: bge-small through ONNX Runtime (no torch)."""

    @classmethod
    def setUpClass(cls):
        cls.n = Normaliser({**ALIAS, "PyTorch Lightning": "PyTorch Lightning", "Machine Learning": "Machine Learning",
                            "Natural Language Processing": "Natural Language Processing"}, use_embeddings=True)

    def test_onnx_backend_loads(self):
        self.assertEqual(self.n.backend, "onnx")
        self.assertEqual(self.n.mode, "deterministic+embedding")

    def test_embeddings_are_unit_length_and_meaningful(self):
        import numpy as np
        e = self.n.model.encode(["postgresql database", "postgres db", "watercolour painting"])
        self.assertTrue(np.allclose(np.linalg.norm(e, axis=1), 1.0, atol=1e-4))
        self.assertGreater(float(e[0] @ e[1]), float(e[0] @ e[2]) + 0.1)

    def test_safety_rules_still_hold_with_embeddings(self):
        for s in ("go", "R", "emr", "Talend", "communication skills"):
            self.assertIsNone(self.n(s)[0], s)
        self.assertEqual(self.n("Kubernets")[:2], ("Kubernetes", "fuzzy"))  # fuzzy decides before embeddings


if __name__ == "__main__":
    unittest.main()
