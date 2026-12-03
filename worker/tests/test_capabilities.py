import json
import os
import tempfile
import unittest
from unittest import mock

from intelligence import capabilities as cap


class _Enc:
    def encode(self, texts, **_kw):
        import numpy as np
        return np.array([[1.0 if "pipeline" in t.lower() else -1.0, 0.0] for t in texts], dtype=np.float32)


def _manifest(passed, enabled):
    return {"encoder": {"backend": "onnx"}, "release": {"id": "t", "gate": {"passed": passed}, "enabled": enabled},
            "heads": {"Data Pipelines": {"coef": [8.0, 0.0], "intercept": 0.0, "threshold": 0.9}}}


class CapabilityTests(unittest.TestCase):
    def setUp(self):
        cap._load.cache_clear()
        self.addCleanup(cap._load.cache_clear)

    def _with(self, art):
        fd, path = tempfile.mkstemp(suffix=".json")
        with os.fdopen(fd, "w") as fh:
            json.dump(art, fh)
        self.addCleanup(os.remove, path)
        return mock.patch.object(cap, "HEADS_PATH", path)

    def test_work_sentences_skip_lists(self):
        text = "Python, SQL, Spark, Kafka, Airflow\nBuild and maintain nightly data pipelines that load events into the warehouse."
        self.assertEqual(cap.work_sentences(text), ["Build and maintain nightly data pipelines that load events into the warehouse."])

    def test_off_without_manifest(self):
        with mock.patch.object(cap, "HEADS_PATH", "/nonexistent.json"):
            self.assertFalse(cap.enabled())
            self.assertEqual(cap.detect("Build and maintain nightly data pipelines for the team."), [])

    def test_off_when_gate_failed(self):
        with self._with(_manifest(False, ["Data Pipelines"])):
            self.assertFalse(cap.enabled())

    def test_detect_with_passed_release(self):
        norm = mock.Mock(backend="onnx", model=_Enc())
        with self._with(_manifest(True, ["Data Pipelines"])), mock.patch("intelligence.normalize.get_normaliser", return_value=norm):
            hits = cap.detect("Build and maintain nightly data pipelines that load events into the warehouse.")
            self.assertEqual([h["capability"] for h in hits], ["Data Pipelines"])
            self.assertEqual(cap.detect("Build and maintain nightly data pipelines.", exclude={"Data Pipelines"}), [])
            self.assertEqual(cap.detect("Develop the mobile app screens with the design team."), [])

    def test_finetuned_release_off_when_gate_failed(self):
        art = {"release": {"id": "cap2", "gate": {"passed": False}, "enabled": []},
               "model": {"kind": "finetuned-classifier", "dir": "capability", "labels": ["CI/CD"], "files": {}, "thresholds": {}}}
        with self._with(art):
            self.assertFalse(cap.enabled())

    def test_finetuned_release_off_when_files_missing(self):
        art = {"release": {"id": "cap2", "gate": {"passed": True}, "enabled": ["CI/CD"]},
               "model": {"kind": "finetuned-classifier", "dir": "no-such-dir", "labels": ["CI/CD"],
                         "files": {"model.onnx": {"sha256": "0", "bytes": 1}}, "thresholds": {"CI/CD": 0.9}}}
        with self._with(art):
            self.assertFalse(cap.enabled())

    def test_kill_switch(self):
        with self._with(_manifest(True, ["Data Pipelines"])), mock.patch.dict(os.environ, {"WORKER_CAPABILITIES": "0"}):
            self.assertFalse(cap.enabled())


if __name__ == "__main__":
    unittest.main()
