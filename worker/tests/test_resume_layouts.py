"""Rules-path resume parsing on the layouts students upload (regressions from the 2026-12-04 review-page report).

Every case is what the PDF/DOCX reader actually returns for a common template. The rules path matters on its own: it is
all a student gets without AI consent, and the fallback when the AI tier fails.
"""

from __future__ import annotations

import collections
import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from resume import deterministic as d  # noqa: E402
from resume.text import extract  # noqa: E402


def parse(text: str):
    candidates, sections = d.run(text)
    facts = candidates + d.section_entries(text, sections)
    recs = collections.defaultdict(lambda: collections.defaultdict(dict))
    for f in facts:
        recs[f.group][f.record_key or "-"].setdefault(f.field, f.value)
    return {g: list(v.values()) for g, v in recs.items()}


# What PDF text gives for the LaTeX template that bullets both the entry and its points (date right-aligned on the
# title's line comes out as the next line).
LATEX = """Hitesh Kumar
§ github.com/hitesh-jangid
Skills
• Languages: C++, Java, Python, SQL
• Cloud & DevOps: Azure (DevOps, AI Services, App Gateway), AWS, CI/CD
• Methodologies: Agile/Scrum, Test-Driven Development (TDD)
Experience
• Cloud Infra & Network Security Intern, Celebal Technologies Pvt. Ltd., Jaipur
Jun 2025 – Aug 2025
• Implemented a zero-trust security approach using Azure Private Endpoints to block public exposure.
• Delivered an Azure AI-powered QnA bot that improved internal knowledge access by over 40%.
• SDE Intern, Siemens Pvt. Ltd., Gurugram
Nov 2023 – Mar 2024
• Refined React.js components and reduced UI latency by 63% across key application views.
Projects
• Ultra Secure Messaging System §
Mar 2025 – Present
• Designed a cross-platform encrypted messaging application in C++ with CLI and Qt-based interfaces.
• HelpDesk System §
Sep 2025 – Jan 2026
• Created a role-based ticketing platform supporting Admin, Agent, and User workflows.
Certifications
• MERN Stack Training – CipherSchool
Aug 2025
• Developing ML Applications – AWS
Nov 2023
Education
• Gayatri Vidhya Mandir Senior Secondary School
Sanchore, Rajasthan
Intermediate; Percentage: 71%
Jul 2018 – Mar 2019
• Government Senior Secondary School
Sanchore, Rajasthan
Matriculation; Percentage: 84.5%
Jul 2016 – Mar 2017
Links: https://coursera.org/share/474bbff019718a4aab45b191a65fc1d5 https://github.com/Hitesh-jangid/HelpDesk
"""


class BulletedEntriesWithDateLines(unittest.TestCase):
    def setUp(self):
        self.r = parse(LATEX)

    def test_points_are_descriptions_not_entries(self):
        exp = self.r["experience"]
        self.assertEqual([e["role"] for e in exp], ["Cloud Infra & Network Security Intern, Celebal Technologies Pvt. Ltd., Jaipur",
                                                    "SDE Intern, Siemens Pvt. Ltd., Gurugram"])
        self.assertEqual((exp[0]["start_date"], exp[0]["end_date"]), ("Jun 2025", "Aug 2025"))
        self.assertIn("zero-trust", exp[0]["description"])
        self.assertIn("QnA bot", exp[0]["description"])

    def test_project_titles_lose_icon_glyphs(self):
        self.assertEqual([p["title"] for p in self.r["projects"]], ["Ultra Secure Messaging System", "HelpDesk System"])

    def test_certificate_name_issuer_and_date_on_its_own_line(self):
        self.assertEqual(self.r["certifications"], [{"issuer": "CipherSchool", "name": "MERN Stack Training", "date": "Aug 2025"},
                                                    {"issuer": "AWS", "name": "Developing ML Applications", "date": "Nov 2023"}])

    def test_degree_words_inside_a_school_name_do_not_shift_entries(self):
        edu = self.r["education"]
        self.assertEqual(len(edu), 2)
        self.assertEqual((edu[0]["institution"], edu[0]["degree"], edu[0]["grade"]), ("Gayatri Vidhya Mandir Senior Secondary School", "Intermediate", "71%"))
        self.assertEqual((edu[1]["institution"], edu[1]["degree"], edu[1]["grade"]), ("Government Senior Secondary School", "Matriculation", "84.5%"))

    def test_bracketed_skills_split_cleanly(self):
        skills = {s["skill"] for s in self.r["skills"]}
        self.assertTrue({"Azure", "DevOps", "AI Services", "App Gateway"} <= skills, skills)
        self.assertFalse([s for s in skills if s.count("(") != s.count(")")])
        self.assertNotIn("TDD", skills)  # an abbreviation in brackets, not a second skill

    def test_a_certificate_link_is_not_the_website(self):
        self.assertNotIn("website", self.r["contact"][0])


class PipeRowsAndInlineDates(unittest.TestCase):
    def test_role_company_dates_row_keeps_its_points(self):
        r = parse("Asha Rao\nExperience\nSDE Intern | Siemens Pvt. Ltd. | Nov 2023 – Mar 2024\n• Refined React components.\n• Cut page load by 56%.\n"
                  "Data Intern | Infosys | Jan 2023 – Apr 2023\n• Built dashboards.\nEducation\nX\n")
        exp = r["experience"]
        self.assertEqual(len(exp), 2)
        self.assertEqual((exp[0]["role"], exp[0]["organization"], exp[0]["start_date"]), ("SDE Intern", "Siemens Pvt. Ltd.", "Nov 2023"))
        self.assertIn("page load", exp[0]["description"])

    def test_certificate_with_date_in_brackets(self):
        r = parse("Asha Rao\nCertifications\n• Python (Basic) – HackerRank (Mar 2023)\n• Azure Fundamentals AZ-900 – Microsoft (Apr 2023)\n"
                  "Certificate: https://coursera.org/share/abc\n")
        self.assertEqual(r["certifications"][0], {"date": "Mar 2023", "issuer": "HackerRank", "name": "Python (Basic)"})
        self.assertEqual(r["certifications"][1]["name"], "Azure Fundamentals AZ-900")  # the link line didn't join it


class SectionsAndNames(unittest.TestCase):
    def test_languages_label_inside_skills_is_a_skill_category(self):
        r = parse("Asha Rao\nSkills\nLanguages: Python, Java, C++\nCloud & DevOps: Azure (DevOps, AI Services), AWS\nExperience\nX\n")
        self.assertTrue({"Python", "Azure", "DevOps", "AI Services"} <= {s["skill"] for s in r["skills"]})
        self.assertNotIn("languages", r)

    def test_spoken_languages_still_their_own_section(self):
        _c, sections = d.run("Asha Rao\nSkills\nPython, SQL\nLanguages: English, Hindi, Tamil\n")
        self.assertIn("languages", [s.group for s in sections])

    def test_numbered_school_keeps_its_number(self):
        r = parse("Asha Rao\nEducation\nKendriya Vidyalaya No. 2\nClass XII, Percentage: 91%, Jul 2019 – Mar 2020\n")
        self.assertEqual(r["education"][0]["institution"], "Kendriya Vidyalaya No. 2")


class DocxLists(unittest.TestCase):
    def test_word_bullets_become_list_markers(self):
        import docx

        doc = docx.Document()
        doc.add_paragraph("Asha Rao")
        doc.add_heading("Certifications", 1)
        for line in ("Python (Basic) – HackerRank (Mar 2023)", "MERN Stack Training – CipherSchool (May 2022)"):
            doc.add_paragraph(line, style="List Bullet")
        buf = io.BytesIO()
        doc.save(buf)
        text = extract(buf.getvalue(), "docx").text
        self.assertIn("• Python (Basic)", text)
        self.assertEqual(len(parse(text)["certifications"]), 2)


if __name__ == "__main__":
    unittest.main()
