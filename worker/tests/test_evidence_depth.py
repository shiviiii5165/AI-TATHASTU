"""Evidence depth: client SDKs stop at Working, and RAG / semantic-search work is described NLP.

Regression for an audit of a real ML Engineer profile (2026-12-04): AWS was Proficient from @aws-sdk/client-s3 file
uploads alone, LLMs were Proficient from calling hosted model APIs, and a RAG study-assistant project left Natural
Language Processing "not shown".
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from intelligence import code_signals  # noqa: E402
from test_career_engine import code_repo  # noqa: E402
from test_career_scenarios import project  # noqa: E402
from test_engine_v4 import run, skill  # noqa: E402

WEB = {"TypeScript": 500_000}


class ClientSdks(unittest.TestCase):
    def test_storage_and_llm_api_clients_are_client_evidence(self):
        for p in ("@aws-sdk/client-s3", "@aws-sdk/s3-request-presigner", "@anthropic-ai/sdk", "groq", "openai", "ai", "@ai-sdk/groq"):
            self.assertTrue(code_signals.is_client_package(p), p)
        for p in ("boto3", "@aws-sdk/client-ec2", "langchain-core", "torch", "sagemaker"):
            self.assertFalse(code_signals.is_client_package(p), p)

    def test_s3_uploads_alone_stop_at_working(self):
        repos = [code_repo(f"me/app{i}", WEB, ["@aws-sdk/client-s3", "next"], tests=True, ci=True, manifest="package.json") for i in range(4)]
        aws = skill(run(repos=repos), "AWS")
        self.assertEqual(aws["level"], "Working")
        self.assertIn("client library", aws["levelCap"] or "")
        self.assertTrue(any("calls it through @aws-sdk/client-s3" in e["label"] for e in aws["evidence"]))

    def test_general_aws_automation_still_counts_fully(self):
        repos = [code_repo(f"me/infra{i}", {"Python": 200_000}, ["boto3"], tests=True, ci=True) for i in range(4)]
        self.assertIn(skill(run(repos=repos), "AWS")["level"], ("Proficient", "Advanced"))

    def test_llm_api_calls_alone_stop_at_working(self):
        repos = [code_repo(f"me/bot{i}", WEB, ["@anthropic-ai/sdk", "ai"], tests=True, ci=True, manifest="package.json") for i in range(4)]
        self.assertEqual(skill(run(repos=repos), "Large Language Models")["level"], "Working")

    def test_building_with_llms_lifts_the_cap(self):
        repos = [code_repo(f"me/rag{i}", {"Python": 200_000}, ["openai", "langchain-core", "chromadb"], tests=True, ci=True) for i in range(4)]
        self.assertIn(skill(run(repos=repos), "Large Language Models")["level"], ("Proficient", "Advanced"))


class DescribedNlp(unittest.TestCase):
    RAG = "Architected an AI RAG study assistant using React and FastAPI for semantic PDF search with high retrieval accuracy."

    def test_rag_project_is_described_nlp_and_rag(self):
        out = run(project("p1", "TeachGenie", ["React", "FastAPI"], self.RAG))
        for name in ("Retrieval-Augmented Generation", "Natural Language Processing", "Embeddings"):
            s = skill(out, name)
            self.assertIsNotNone(s, name)
            self.assertEqual(s["evidenceBasis"], "described", name)
            self.assertEqual(s["evidenceState"], "unverified", name)  # described, never code evidence

    def test_lowercase_everyday_words_are_not_skills(self):
        out = run(project("p1", "Shop", ["Python"], "Sold rag dolls; customers react well to the new layout."))
        self.assertIsNone(skill(out, "Retrieval-Augmented Generation"))


if __name__ == "__main__":
    unittest.main()
