"""The real compute_intelligence handler on real Postgres. Needs QUEUE_TEST_DATABASE_URL pointing at a
local throwaway database with the migrations applied; skipped otherwise."""

from __future__ import annotations

import json
import os
import sys
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import psycopg2

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from db import EXTERNAL_AI_FULL_SCOPE_SINCE  # noqa: E402
from intelligence import career_engine, compute  # noqa: E402
from intelligence.collaboration import EMBEDDING_DIM  # noqa: E402
from jobs import Job, LockLost  # noqa: E402

NOW = datetime.now(timezone.utc)


class ComputeOnPostgres(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        dsn = os.environ.get("QUEUE_TEST_DATABASE_URL", "")
        if "127.0.0.1" not in dsn and "localhost" not in dsn:
            raise unittest.SkipTest("set QUEUE_TEST_DATABASE_URL to a local throwaway database")
        try:
            cls.conn = psycopg2.connect(dsn)
        except psycopg2.OperationalError as exc:
            raise unittest.SkipTest(f"database not running: {exc}")

    @classmethod
    def tearDownClass(cls):
        cls.conn.close()

    def sql(self, statement, params=None, fetch=False):
        with self.conn, self.conn.cursor() as cur:
            cur.execute(statement, params)
            return cur.fetchall() if fetch else None

    @staticmethod
    def topics(values):
        return values

    def setUp(self):
        self.user = str(uuid.uuid4())
        self.sql("INSERT INTO users (id, email, name, role) VALUES (%s, %s, 'Test', 'student')", (self.user, f"{self.user}@example.com"))
        self.sql("INSERT INTO onboarding_state (user_id, current_step, career_role, career_roles) VALUES (%s, 'done', 'ml_engineer', %s)", (self.user, json.dumps(["ml_engineer", "data_scientist"])))
        for i in range(3):
            self.sql(
                """INSERT INTO code_repositories (user_id, source, repo_name, url, languages, topics, stars, last_commit_at)
                   VALUES (%s, 'github', %s, %s, %s, %s, 0, %s)""",
                (self.user, f"a/r{i}", f"https://github.com/a/r{i}", json.dumps({"Python": 200000}), self.topics(["machine-learning", "docker"]), NOW - timedelta(days=10)),
            )
        # What the GitHub connector writes with every sync: the student's profile URL, so repositories under a/ are theirs.
        self.sql(
            """INSERT INTO profile_facts (user_id, field_group, field_name, normalized_value, extracted_value, origin, confirmation, extraction_method)
               VALUES (%s, 'contact', 'github_url', '"https://github.com/a"', '"https://github.com/a"', 'github', 'unconfirmed', 'api:github')""",
            (self.user,),
        )
        self.job = Job(id=str(uuid.uuid4()), type="compute_intelligence", user_id=self.user, payload={"trigger": "test"}, attempts=1, max_attempts=3)

    def view(self):
        return self.sql("SELECT view FROM profile_views WHERE user_id = %s", (self.user,), fetch=True)[0][0]

    def counts(self):
        tables = ("skill_evidence", "unified_projects", "eris_scores", "roadmaps", "collaboration_embeddings", "github_scores")
        return {t: self.sql(f"SELECT count(*) FROM {t} WHERE user_id = %s", (self.user,), fetch=True)[0][0] for t in tables}

    def test_stored_outputs_agree_across_modules(self):
        compute.process_compute_intelligence(self.conn, self.job)
        view = self.view()
        role = view["intelligence"]["roles"][0]
        self.assertEqual(role["role"], "ml_engineer")
        stored = dict(self.sql("SELECT role, breakdown_json FROM eris_scores WHERE user_id = %s", (self.user,), fetch=True))
        self.assertEqual(set(stored), {"ml_engineer", "data_scientist"})
        self.assertEqual([g["skill"] for g in stored["ml_engineer"]["gaps"]], [r["skill"] for r in role["open"][:3]])
        self.assertEqual(view["erisScore"]["gaps"], stored["ml_engineer"]["gaps"])
        widget = next(w for w in view["widgets"] if w["id"] == "skill_gaps")
        self.assertEqual(widget["data"]["gaps"], stored["ml_engineer"]["gaps"])
        self.assertEqual(view["skillGapsAndPaths"]["gaps"][0]["skill"], next(r["skill"] for r in role["open"] if not r["insufficientEvidence"]))
        python = next(s for s in view["skills"] if s["name"] == "Python")
        engine_python = next(s for s in view["intelligence"]["skills"] if s["name"] == "Python")
        self.assertEqual((python["proficiency"], python["verificationStatus"]), (engine_python["proficiency"], "verified"))
        self.assertEqual(view["sources"]["repositories"], 3)

    def test_market_gap_is_persisted_with_evidence_readiness_and_roadmap(self):
        """End to end on Postgres: the student's engine skills meet the role's JD market profile in profile_views."""
        compute.process_compute_intelligence(self.conn, self.job)
        view = self.view()
        self.assertEqual(set(view["marketGap"]), {"ml_engineer", "data_scientist"})
        ml = view["marketGap"]["ml_engineer"]
        self.assertTrue(ml["profileVersion"])
        self.assertIn("deduplicated JDs from", ml["basis"])
        required = ml["required"]["mustHave"] + ml["required"]["strongPreference"]
        py = next(s for s in required if s["skill"] == "Python")
        self.assertTrue(py["have"])
        self.assertIn(py["evidence"], {"verified", "demonstrated", "claimed", "inferred"})
        engine_py = next(s for s in view["intelligence"]["skills"] if s["name"] == "Python")
        self.assertEqual(py["evidence"] == "demonstrated", engine_py.get("evidenceState") == "demonstrated")
        rd = ml["readiness"]
        self.assertLessEqual(rd["demonstrated"]["count"], rd["present"]["count"])   # presence is never proof
        self.assertIn("Not a hiring probability", rd["method"])
        self.assertEqual(set(ml["roadmap"]), {"foundations", "core", "tools", "projects", "specialisation", "proof", "method"})
        self.assertTrue(all(not s["have"] for s in ml["missing"]))
        widget = next(w for w in view["widgets"] if w["id"] == "market_gap")
        self.assertEqual(widget["data"], {"role": "ml_engineer"})

    def add_resume(self, confirmation):
        rows = [
            ("skills", "skill", "s1", "Retrieval-Augmented Generation"),
            ("projects", "title", "p1", "RAG Document Pipeline"),
            ("certifications", "name", "c1", "Cloud Practitioner"),
            # A skill no catalogue knows: resolving it registers a new skill through the read transaction's cursor.
            ("skills", "skill", "s2", f"Quantum Origami {uuid.uuid4().hex[:6]}"),
        ]
        for group, field, key, value in rows:
            self.sql(
                """INSERT INTO profile_facts (user_id, field_group, field_name, record_key, normalized_value, extracted_value, origin, confirmation, extraction_method)
                   VALUES (%s, %s, %s, %s, %s, %s, 'resume', %s, 'deterministic')""",
                (self.user, group, field, key, json.dumps(value), json.dumps(value), confirmation),
            )

    def test_unreviewed_resume_facts_reach_only_the_admin_view(self):
        self.add_resume("unconfirmed")
        self.sql(
            """INSERT INTO code_repositories (user_id, source, repo_name, url, languages, topics, stars, last_commit_at)
               VALUES (%s, 'github', 'a/rag-document-pipeline', 'https://github.com/a/rag-document-pipeline', '{"Python": 5000}', '{}', 0, %s)""",
            (self.user, NOW),
        )
        compute.process_compute_intelligence(self.conn, self.job)
        view = self.view()
        student_skills = {s["name"] for s in view["intelligence"]["skills"]}
        admin = view["admin"]
        admin_skills = {s["name"]: s for s in admin["intelligence"]["skills"]}
        self.assertNotIn("Retrieval-Augmented Generation", student_skills)  # the student's own result is unchanged
        self.assertIn("Retrieval-Augmented Generation", admin_skills)
        self.assertNotIn(admin_skills["Retrieval-Augmented Generation"].get("evidenceBasis"), ("demonstrated", "assessed"))  # a resume line is never proof
        self.assertEqual((admin["basis"], admin["unreviewedFacts"], admin["onboardingComplete"]), ("includes_unreviewed", 4, True))
        self.assertEqual(admin["projects"]["matched"], 1)  # "RAG Document Pipeline" ↔ a/rag-document-pipeline by name alone
        # Nothing student-facing or shared was built from the unreviewed facts.
        projects_rows = self.sql("SELECT canonical_title, status FROM unified_projects WHERE user_id = %s", (self.user,), fetch=True)
        self.assertNotIn("matched", [r[1] for r in projects_rows])

    def test_rejected_facts_count_nowhere_and_reviewed_only_needs_no_admin_copy(self):
        self.add_resume("rejected")
        compute.process_compute_intelligence(self.conn, self.job)
        admin = self.view()["admin"]
        self.assertEqual((admin["basis"], admin["unreviewedFacts"]), ("reviewed", 0))
        self.assertNotIn("intelligence", admin)

    def test_computes_before_onboarding_is_finished(self):
        self.sql("UPDATE onboarding_state SET current_step = 'resume' WHERE user_id = %s", (self.user,))
        self.add_resume("unconfirmed")
        compute.process_compute_intelligence(self.conn, self.job)
        self.assertFalse(self.view()["admin"]["onboardingComplete"])

    def test_running_twice_gives_the_same_rows(self):
        compute.process_compute_intelligence(self.conn, self.job)
        first = self.counts()
        scores = self.sql("SELECT role, score FROM eris_scores WHERE user_id = %s ORDER BY role", (self.user,), fetch=True)
        compute.process_compute_intelligence(self.conn, self.job)
        self.assertEqual(self.counts(), first)
        self.assertEqual(self.sql("SELECT role, score FROM eris_scores WHERE user_id = %s ORDER BY role", (self.user,), fetch=True), scores)

    def test_a_stale_run_keeps_the_newer_result(self):
        compute.process_compute_intelligence(self.conn, self.job)
        future = (NOW + timedelta(hours=1)).isoformat()
        self.sql("UPDATE profile_views SET view = jsonb_set(view, '{computedAt}', %s::jsonb) WHERE user_id = %s", (json.dumps(future), self.user))
        self.sql("DELETE FROM eris_scores WHERE user_id = %s", (self.user,))
        compute.process_compute_intelligence(self.conn, self.job)
        self.assertEqual(self.view()["computedAt"], future)
        self.assertEqual(self.counts()["eris_scores"], 0)

    def test_a_run_that_lost_its_lock_writes_nothing(self):
        lost = Job(id=self.job.id, type=self.job.type, user_id=self.user, payload={}, attempts=1, max_attempts=3, locked_by="someone-else")
        with self.assertRaises(LockLost):
            compute.process_compute_intelligence(self.conn, lost)
        self.assertEqual(self.sql("SELECT count(*) FROM profile_views WHERE user_id = %s", (self.user,), fetch=True)[0][0], 0)

    def test_a_failed_recompute_keeps_the_last_good_assessment(self):
        compute.process_compute_intelligence(self.conn, self.job)
        good, before = self.view(), self.counts()
        with mock.patch("intelligence.compute.score_repos", side_effect=RuntimeError("provider down")):
            with self.assertRaises(RuntimeError):
                compute.process_compute_intelligence(self.conn, self.job)
        with mock.patch("intelligence.career_engine.compute", side_effect=RuntimeError("engine bug")):
            with self.assertRaises(RuntimeError):
                compute.process_compute_intelligence(self.conn, self.job)
        self.assertEqual(self.view(), good)
        self.assertEqual(self.counts(), before)

    def test_engine_v3_output_and_framework_status_are_stored(self):
        compute.process_compute_intelligence(self.conn, self.job)
        intel = self.view()["intelligence"]
        self.assertEqual(intel["engineVersion"], career_engine.ENGINE_VERSION)
        self.assertIn("gapInventory", intel)
        self.assertIn("dataCoverage", intel)
        self.assertEqual(intel["framework"]["status"], "draft_unreviewed")
        self.assertNotIn("_ledger", intel)
        role = intel["roles"][0]
        self.assertIn(role["alignment"]["state"], ("not_enough_evidence", "early", "developing", "strong", "requirements_demonstrated"))
        self.assertTrue(all(m["estimateWeeks"] is None for s in intel["roadmap"]["stages"] for m in s["milestones"]))

    def test_skill_evidence_is_a_projection_of_the_engine_ledger(self):
        fid = str(uuid.uuid4())
        self.sql(
            """INSERT INTO profile_facts (id, user_id, field_group, field_name, record_key, normalized_value, extracted_value, origin, confirmation, extraction_method)
               VALUES (%s, %s, 'skills', 'skill', NULL, '"Python"', '"Python"', 'resume', 'confirmed', 'test')""",
            (fid, self.user),
        )
        compute.process_compute_intelligence(self.conn, self.job)
        rows = self.sql(
            "SELECT s.canonical_name, e.fact_id::text, e.evidence_strength FROM skill_evidence e JOIN skills s ON s.id = e.skill_id WHERE e.user_id = %s",
            (self.user,), fetch=True,
        )
        self.assertEqual([(n, f) for n, f, _ in rows], [("Python", fid)])
        engine_python = next(s for s in self.view()["intelligence"]["skills"] if s["name"] == "Python")
        self.assertAlmostEqual(float(rows[0][2]), engine_python["confidence"], places=3)

    def test_learning_records_are_read_and_a_verified_certification_only_supports(self):
        self.sql(
            """INSERT INTO learning_records (user_id, kind, title, status, verification, source, skills)
               VALUES (%s, 'course', 'Machine Learning Specialization', 'completed', 'unverified', 'user_entered', '{}'),
                      (%s, 'certification', 'AWS Certified ML', 'completed', 'verified', 'issuer', ARRAY['AWS'])""",
            (self.user, self.user),
        )
        compute.process_compute_intelligence(self.conn, self.job)
        skills = {s["name"]: s for s in self.view()["intelligence"]["skills"]}
        self.assertEqual(skills["AWS"]["credential"], "verified")
        self.assertIsNone(skills["AWS"]["proficiency"], "a certification alone is never proficiency")
        self.assertEqual(skills["Machine Learning"]["coursesCompleted"], 1)
        # The repositories only tag it: found and traceable, but not independent evidence of capability; the course adds nothing.
        self.assertEqual(skills["Machine Learning"]["evidenceBasis"], "repository_mention")
        self.assertIsNone(skills["Machine Learning"]["credential"])

    def test_another_users_learning_records_are_never_read(self):
        other = str(uuid.uuid4())
        self.sql("INSERT INTO users (id, email, name, role) VALUES (%s, %s, 'Other', 'student')", (other, f"{other}@example.com"))
        self.sql("INSERT INTO learning_records (user_id, kind, title, status, verification, source, skills) VALUES (%s, 'certification', 'Secret Cert', 'completed', 'verified', 'issuer', ARRAY['Kubernetes'])", (other,))
        compute.process_compute_intelligence(self.conn, self.job)
        self.assertNotIn("Secret Cert", json.dumps(self.view()))
        self.assertIsNone(next((s for s in self.view()["intelligence"]["skills"] if s["name"] == "Kubernetes"), None))

    def grant_ai(self, granted=True, version=EXTERNAL_AI_FULL_SCOPE_SINCE):
        self.sql(
            "INSERT INTO consents (user_id, purpose, granted, policy_version) VALUES (%s, 'external_ai', %s, %s)",
            (self.user, granted, version),
        )

    def test_a_grant_from_before_the_full_scope_was_disclosed_does_not_cover_matching_or_repo_scoring(self):
        self.grant_ai(version="2026-10-29")
        with mock.patch("intelligence.collaboration.fetch_dense_api_embedding") as provider, mock.patch("intelligence.compute.score_repos", return_value=[]) as score:
            compute.process_compute_intelligence(self.conn, self.job)
        provider.assert_not_called()
        self.assertEqual(score.call_args.kwargs["allow_external_ai"], False)

    def test_one_full_scope_grant_is_reused_across_runs_without_asking_again(self):
        self.grant_ai()
        with mock.patch("intelligence.compute.score_repos", return_value=[]) as score, mock.patch("intelligence.collaboration.fetch_dense_api_embedding", return_value=None):
            for _ in range(3):
                compute.process_compute_intelligence(self.conn, self.job)
        self.assertEqual([c.kwargs["allow_external_ai"] for c in score.call_args_list], [True, True, True])
        self.assertEqual(self.sql("SELECT count(*) FROM consents WHERE user_id = %s", (self.user,), fetch=True)[0][0], 1)

    def test_an_unchanged_profile_reuses_its_embedding_and_a_change_or_revocation_does_not(self):
        self.grant_ai()
        dense = [1.0] + [0.0] * (EMBEDDING_DIM - 1)
        calls = []

        def provider(text, target_dim=EMBEDDING_DIM):
            calls.append(text)
            compute.ai_budget.current_use().succeeded += 1
            return dense

        with mock.patch("intelligence.collaboration.fetch_dense_api_embedding", provider), mock.patch("intelligence.compute.score_repos", return_value=[]):
            compute.process_compute_intelligence(self.conn, self.job)
            self.assertEqual(len(calls), 1)
            compute.process_compute_intelligence(self.conn, self.job)
            self.assertEqual(len(calls), 1, "unchanged profile called the provider again")

            self.sql("UPDATE code_repositories SET topics = %s WHERE user_id = %s", (self.topics(["pytorch"]), self.user))
            compute.process_compute_intelligence(self.conn, self.job)
            self.assertEqual(len(calls), 2, "a changed profile must get a new vector")

            self.grant_ai(False)
            compute.process_compute_intelligence(self.conn, self.job)
            self.assertEqual(len(calls), 2, "no provider call after consent was revoked")
            self.assertIsNone(self.view()["embeddingFingerprint"])

    def test_a_local_fallback_vector_is_not_cached_as_if_the_provider_made_it(self):
        self.grant_ai()
        with mock.patch("intelligence.collaboration.fetch_dense_api_embedding", return_value=None) as provider, mock.patch("intelligence.compute.score_repos", return_value=[]):
            compute.process_compute_intelligence(self.conn, self.job)
            compute.process_compute_intelligence(self.conn, self.job)
        self.assertEqual(provider.call_count, 2)
        self.assertIsNone(self.view()["embeddingFingerprint"])


if __name__ == "__main__":
    unittest.main()
