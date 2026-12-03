"""Resume extraction completeness: nothing on the page may be silently dropped.

Regression suite for a printed-to-PDF resume (text as vector outlines, so OCR only) that lost its four
roles, its project bullets and half its skills. The resume below is synthetic but keeps that layout.
"""

from __future__ import annotations

import hashlib
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import provider_router  # noqa: E402
from resume import deterministic, llm, verify  # noqa: E402
from resume.deterministic import Candidate  # noqa: E402
from resume.text import Block, Document, repair_ocr_text  # noqa: E402
from tests.test_pipeline import RoutingFake  # noqa: E402

# Tesseract output for the layout, before repair: bullets read as "e"/"@", AI as "Al", 5 as S.
RAW_OCR = """ANITA RAO VERMA
Linkedin: linkedin.com/in/anita-rao Email: anitarao2S07@example.com
SKILLS
Programming: Python, C, JavaScript, SQL
Al & Data: Artificial Intelligence, DBMS, Data Modeling
Tools: Git, Canva, PowerPoint
Core Strengths: Problem Solving, Leadership
PROJECTS
StudyBot
e Architected an Al RAG study assistant using React and FastAPI for semantic PDF search.
e@ Automated document processing with LangChain, reducing review time by 40%.
@ Integrated GenAl features like quiz generation to boost engagement.
TRAINING
Green Leaf Labs Jul 2025 - Present
Technical Advisor & Lead Developer
e@ Develop and manage the organization's web platform and advise the core team on strategy.
Campus Connect Feb 2025 - Present
Chief Operating Officer / Co-Founder
@ Co-built a student platform reaching 300+ active students.
CERTIFICATES
e@ Introduction to Artificial Intelligence | Infosys Apr 2025
e = Intro to Generative Al | Simplilearn Mar 2025
EDUCATION
Lovely Professional University Phagwara, Punjab
B.Tech, Computer Science & Engineering (Al & ML); CGPA: 8.9/10 2024 - Present
Rajkiya Jila School, Arrah Jun 2021 - Apr 2023
Senior Secondary, BSEB; Percentage: 89%"""


def ocr_doc() -> Document:
    return Document([Block(repair_ocr_text(line), 1, (0, 0, 100, 10)) for line in RAW_OCR.split("\n")], [])


class OcrRepairTests(unittest.TestCase):
    def test_known_confusions_are_repaired(self) -> None:
        cases = {
            "e@ Automated document processing": "• Automated document processing",
            "e = Intro to Generative Al | Simplilearn": "• Intro to Generative AI | Simplilearn",
            "@ Co-built a platform": "• Co-built a platform",
            "Email: anitarao2S07@example.com": "Email: anitarao2507@example.com",
            "Al & Data: Artificial Intelligence": "AI & Data: Artificial Intelligence",
            "Tata GenAl Data Analytics": "Tata GenAI Data Analytics",
            "e AlBootcamp | BlockSeBlock": "• AIBootcamp | BlockSeBlock",
            "Certified Generative Al Professional": "Certified Generative AI Professional",
            "Responsive Ul and APl design": "Responsive UI and API design",
        }
        for raw, want in cases.items():
            self.assertEqual(repair_ocr_text(raw), want, raw)

    def test_correct_text_is_left_alone(self) -> None:
        for text in ("Al Smith worked at Al-Futtaim", "Mentor: Al Smith", "e.g. Python and Go", "john.doe2024@gmail.com",
                     "JOHN@X.COM", "Paul Intl Hotel", "Senior Secondary, BSEB", "email me"):
            self.assertEqual(repair_ocr_text(text), text, text)


class SectionAndRuleTests(unittest.TestCase):
    def setUp(self) -> None:
        self.doc = ocr_doc()
        self.cands, self.sections = deterministic.run(self.doc.text)

    def by_field(self, group: str, field: str):
        return [c.value for c in self.cands if c.group == group and c.field == field]

    def test_training_with_roles_is_experience(self) -> None:
        groups = {s.header: s.group for s in self.sections}
        self.assertEqual(groups["TRAINING"], "experience")
        self.assertEqual(groups["CERTIFICATES"], "certifications")

    def test_training_with_courses_stays_certifications(self) -> None:
        text = "Training\nMachine Learning Bootcamp | Coursera | 2024\nData Science Workshop, IIT Delhi, 2023\nSkills\nPython, SQL"
        self.assertEqual(deterministic.find_sections(text)[0].group, "certifications")

    def test_email_after_repair(self) -> None:
        self.assertEqual(self.by_field("contact", "email"), ["anitarao2507@example.com"])

    def test_education_entries_complete(self) -> None:
        self.assertEqual(self.by_field("education", "institution"), ["Lovely Professional University", "Rajkiya Jila School, Arrah"])
        self.assertEqual(self.by_field("education", "degree"), ["B.Tech", "Senior Secondary"])
        self.assertEqual(self.by_field("education", "field_of_study"), ["Computer Science & Engineering (AI & ML)"])

    def test_board_is_not_a_field_of_study(self) -> None:
        self.assertIsNone(deterministic._field_of_study("Senior Secondary, BSEB; Percentage: 89%", len("Senior Secondary")))

    def test_every_listed_skill_is_kept(self) -> None:
        skills = set(self.by_field("skills", "skill"))
        for listed in ("Python", "C", "JavaScript", "SQL", "Artificial Intelligence", "DBMS", "Data Modeling", "Git",
                       "Canva", "PowerPoint", "Problem Solving", "Leadership"):
            self.assertIn(listed, skills)
        self.assertNotIn("Programming", skills)  # a label, not a skill
        for c in self.cands:
            self.assertEqual(self.doc.text[c.start:c.end], c.evidence)

    def test_skill_lists_vs_prose(self) -> None:
        text = "Skills\nPython - Advanced, SQL - Intermediate\nExperienced in building scalable systems for many teams\n"
        got = {c.value for c in deterministic.extract_listed_skills(text, deterministic.find_sections(text))}
        self.assertEqual(got, {"Python - Advanced", "SQL - Intermediate"})


class EvidenceTests(unittest.TestCase):
    def test_multi_bullet_description_is_verified(self) -> None:
        source = ("StudyBot\n• Architected an AI RAG study assistant using React and FastAPI.\n"
                  "• Automated document processing with LangChain, reducing review time by 40%.\n"
                  "• Integrated GenAI features like quiz generation to boost engagement.")
        quote = ("Architected an AI RAG study assistant using React and FastAPI. Automated document processing with "
                 "LangChain, reducing review time by 40%. Integrated GenAI features like quiz generation to boost engagement.")
        hit = verify.find_evidence(source, quote, verify.max_span("description"))
        self.assertIsNotNone(hit)
        matched = source[hit[0]:hit[1]]
        self.assertTrue(matched.startswith("Architected") and matched.endswith("boost engagement."), matched)

    def test_bullets_joined_differently_still_verify_piece_by_piece(self) -> None:
        source = ("StudyBot\n• Architected an AI RAG study assistant using React and FastAPI for semantic search\n"
                  "• Automated document processing with LangChain, reducing review time by 40 percent\n"
                  "• Integrated GenAI features like quiz generation to boost engagement")
        quote = ("Architected an AI RAG study assistant using React and FastAPI for semantic search - Automated document "
                 "processing with LangChain, reducing review time by 40 percent - Integrated GenAI features like quiz "
                 "generation to boost engagement")
        hit = verify.find_evidence(source, quote, verify.max_span("description"))
        self.assertIsNotNone(hit)
        self.assertEqual(source[hit[0]:hit[1]], source[source.index("Architected"):])

    def test_long_quote_not_in_source_is_rejected(self) -> None:
        quote = "Led a team of forty engineers building payment systems. " * 5
        self.assertIsNone(verify.find_evidence("StudyBot\n• Built a chat assistant.", quote, verify.max_span("description")))

    def test_non_description_fields_keep_the_short_limit(self) -> None:
        self.assertIsNone(verify.find_evidence("x" * 400, "x" * 350, verify.max_span("title")))


class TidyTests(unittest.TestCase):
    def test_header_lines_leave_the_description_and_echoes_go(self) -> None:
        text = "Green Leaf Labs Jul 2025 - Present\nTechnical Advisor\n• Built the platform.\n• Ran the team.\nWon the prize."
        org = text.index("Green Leaf Labs")
        role = text.index("Technical Advisor")
        k, a = "exp", "ach"
        facts = [
            Candidate("experience", "organization", "Green Leaf Labs", "", "Green Leaf Labs", org, org + 15, record_key=k),
            Candidate("experience", "role", "Technical Advisor", "", "Technical Advisor", role, role + 17, record_key=k),
            Candidate("experience", "description", "whole entry", "", "", 0, text.index("Won") - 1, record_key=k),
            Candidate("achievements", "title", "Won the prize.", "", "", text.index("Won"), len(text), record_key=a),
            Candidate("achievements", "description", "Won the prize.", "", "", text.index("Won"), len(text), record_key=a),
        ]
        out = llm.tidy_entries(text, facts)
        desc = next(c for c in out if c.field == "description")
        self.assertEqual(desc.value, "Built the platform.\nRan the team.")
        self.assertEqual([c.field for c in out if c.group == "achievements"], ["title"])


class CoverageAuditTests(unittest.TestCase):
    def tearDown(self) -> None:
        provider_router.set_chain_for_tests(None)

    def test_section_rules_and_prompts_missed_is_reread_with_full_schema(self) -> None:
        """A heading the rules don't know maps the roles into the section above; the audit finds them."""
        from resume.extract import extract_facts

        text = ("Ravi Kumar\nravi.kumar@example.com\nSummary\nBuilder. " + "Ships products for students. " * 6 + "\n"
                "Certifications\nAWS Cloud Practitioner | Amazon | 2024\n"
                "Ventures\nBright Path Jan 2025 - Present\nCo-Founder and Chief Executive\n"
                "• Grew a tutoring network to 40 tutors across three cities in one year.\n"
                "• Raised a seed grant and hired the first operations team members.\n")
        cert = {"entries": [{"name": {"value": "AWS Cloud Practitioner", "evidence_span": "AWS Cloud Practitioner"},
                             "issuer": {"value": "Amazon", "evidence_span": "AWS Cloud Practitioner | Amazon | 2024"},
                             "date": {"value": "2024", "evidence_span": "AWS Cloud Practitioner | Amazon | 2024"}}]}
        role = {"organization": {"value": "Bright Path", "evidence_span": "Bright Path Jan 2025 - Present"},
                "role": {"value": "Co-Founder and Chief Executive", "evidence_span": "Co-Founder and Chief Executive"},
                "start_date": {"value": "Jan 2025", "evidence_span": "Bright Path Jan 2025 - Present"},
                "end_date": {"value": "Present", "evidence_span": "Bright Path Jan 2025 - Present"},
                "description": {"value": "Grew a tutoring network", "evidence_span":
                                "Grew a tutoring network to 40 tutors across three cities in one year."}}
        reread = {g: [] for g in llm.REPEATABLE}
        reread.update(identity=None, contact=None, experience=[role],
                      certifications=cert["entries"])  # the cert again: must not be duplicated
        fake = RoutingFake({"Extract EVERY entry": reread, "Section: certifications": cert, "": {"entries": []}})
        provider_router.set_chain_for_tests([fake])
        data = text.encode()
        facts, _doc, diag = extract_facts(data, "text/plain", hashlib.sha256(data).hexdigest(), consent=True)

        self.assertEqual([c.value for c in facts if c.group == "experience" and c.field == "organization"], ["Bright Path"])
        self.assertEqual(len([c for c in facts if c.group == "certifications" and c.field == "name"]), 1)
        self.assertTrue(diag["audited"] and diag["audited"][0].startswith("Certifications:"))

    def test_well_covered_sections_cost_nothing(self) -> None:
        text = "Certifications\nAWS Cloud Practitioner | Amazon | 2024\nGoogle Data Analytics | Coursera | 2023"
        sections = deterministic.find_sections(text)
        facts = [Candidate("certifications", "name", "x", "", "", sections[0].start, len(text), record_key="k")]
        self.assertEqual(llm.under_covered(text, sections, facts), [])


if __name__ == "__main__":
    unittest.main()
