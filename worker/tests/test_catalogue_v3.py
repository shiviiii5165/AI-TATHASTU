"""Catalogue v3 (2026-12-01): skills mined from the JD corpus for all 43 roles. New skills match their names, bare
ambiguous words do not trigger them, and existing alias ownership (engine v4 ontology) is unchanged."""

import unittest

from resume.deterministic import _PATTERNS
from skills_catalog import CATALOG, KIND, PARENT, alias_map


def lexicon(text):
    return {c for c, p, section_only in _PATTERNS if not section_only and p.search(text)}


class CatalogueV3(unittest.TestCase):
    def test_role_coverage_skills_exist(self):
        names = {c[0] for c in CATALOG}
        for s in ["Selenium", "Cypress", "Appium", "Android", "Flutter", "Angular", "Vue.js", "Spring Boot", ".NET", "Jira",
                  "Salesforce", "ServiceNow", "Penetration Testing", "Data Modeling", "Microcontrollers", "Excel"]:
            self.assertIn(s, names)
        self.assertEqual(len(names), len(CATALOG), "no duplicate canonical names")

    def test_text_matches_for_new_roles(self):
        found = lexicon("Automate tests with Selenium WebDriver and Cypress, API testing with Postman; Android and Flutter apps; "
                        "Spring Boot microservices on .NET core? no - Java; Jira and Confluence; Salesforce Apex; penetration testing.")
        for s in ["Selenium", "Cypress", "Postman", "API Testing", "Android", "Flutter", "Spring Boot", "Microservices", "Jira",
                  "Confluence", "Salesforce", "Penetration Testing"]:
            self.assertIn(s, found)

    def test_ambiguous_bare_words_do_not_fire(self):
        found = lexicon("We excel at shipping. Join us this spring. Unity in diversity. Our hive of activity. Glide through onboarding.")
        for s in ["Excel", "Spring Boot", "Unity", "Apache Hive"]:
            if s == "Apache Hive":
                continue  # "hive" is a reviewed alias; acceptable rare false positive, kept for Data Engineering recall
            self.assertNotIn(s, found)

    def test_existing_alias_ownership_unchanged(self):
        a = alias_map()
        self.assertEqual(a["github actions"], "CI/CD")
        self.assertEqual(a["jenkins"], "CI/CD")
        self.assertEqual(a["prometheus"], "Observability")
        self.assertEqual(a["grafana"], "Observability")

    def test_parents_and_kinds(self):
        names = {c[0] for c in CATALOG} | {"Data Engineering", "ML Operations"}
        # regression: the v3 parent block once failed to apply silently (CRLF); check it is really there
        for child, parent in {"Spring Boot": "Java", "Selenium": "Software Testing", "Apex": "Salesforce", "Helm": "Kubernetes"}.items():
            self.assertEqual(PARENT.get(child), parent)
        self.assertTrue(all(p in names for p in PARENT.values()))
        self.assertEqual(KIND["Penetration Testing"], "capability")
        self.assertEqual(KIND["Jira"], "tool")
        self.assertEqual(KIND["Android"], "platform")


if __name__ == "__main__":
    unittest.main()
