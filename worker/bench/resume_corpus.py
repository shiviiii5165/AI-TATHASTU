"""Resume extraction accuracy on a labelled synthetic corpus (no real student data, no external AI).

Generates N resumes across the layouts students actually upload (LaTeX "bullet header + date line", "Role | Company |
dates" rows, dates on the right, tables, ALL-CAPS headings, DOCX), each with its ground truth, runs the production
extract_facts(consent=False) — the rules path every upload falls back to — and scores every field.

  python -m bench.resume_corpus --n 500 [--seed 7] [--out report.json] [--show-failures 5]

Scores: per group, entry-count exactness and field accuracy; plus the defects users see first: a bullet point stored
as its own entry, icon glyphs in titles, a certificate link as the "website", brackets split mid-skill.
"""

from __future__ import annotations

import argparse
import collections
import hashlib
import io
import json
import random
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

FIRST = ["Aarav", "Priya", "Rohan", "Ananya", "Vikram", "Sneha", "Arjun", "Kavya", "Rahul", "Isha", "Karan", "Meera", "Aditya", "Pooja", "Nikhil"]
LAST = ["Sharma", "Verma", "Singh", "Patel", "Reddy", "Nair", "Gupta", "Iyer", "Kumar", "Das", "Mehta", "Joshi", "Rao", "Jain", "Bose"]
COMPANIES = ["Infosys Ltd.", "Tata Consultancy Services", "Celebal Technologies Pvt. Ltd.", "Siemens Pvt. Ltd.", "Wipro Limited",
             "Zoho Corporation", "Razorpay", "Flipkart", "Accenture", "HCLTech", "Freshworks", "Swiggy", "Paytm", "IBM India"]
CITIES = ["Bengaluru", "Pune", "Jaipur", "Gurugram", "Hyderabad", "Chennai", "Noida", "Mumbai"]
ROLES = ["Software Engineering Intern", "SDE Intern", "Data Science Intern", "Machine Learning Intern", "Backend Developer Intern",
         "Cloud Infra & Network Security Intern", "Web Developer Intern", "Research Intern", "Full Stack Developer"]
VERBS = ["Built", "Designed", "Implemented", "Developed", "Reduced", "Improved", "Deployed", "Automated", "Refined", "Led", "Optimized", "Created"]
OBJECTS = ["a REST API serving 2M requests per day", "React components that cut UI latency by 40%", "an ETL pipeline in Python and Airflow",
           "a recommendation model with 12% higher recall", "CI/CD workflows with GitHub Actions", "a secure Azure landing zone",
           "dashboards in Power BI for 4 teams", "a RAG chatbot over internal documents", "unit tests raising coverage to 85%",
           "a Kafka consumer handling 10k events per second", "an Android app with offline sync"]
PROJECTS = ["Ultra Secure Messaging System", "HelpDesk System", "Len-Den (Financial App)", "Crop Disease Detector", "Smart Attendance using Face Recognition",
            "Resume Screening with NLP", "Stock Price Forecaster", "Campus Event Portal", "Traffic Sign Classifier", "Expense Splitter"]
INSTITUTES = [("Lovely Professional University", "Bachelor of Technology", "Computer Science & Engineering", "CGPA: 8.7"),
              ("Birla Institute of Technology And Science", "Bachelor of Engineering", "Electronics and Communication", "CGPA: 8.1"),
              ("Vellore Institute of Technology", "Master of Technology", "Data Science", "CGPA: 9.1"),
              ("National Institute of Technology Trichy", "Bachelor of Technology", "Information Technology", "CGPA: 7.9")]
SCHOOLS = [("Gayatri Vidhya Mandir Senior Secondary School", "Intermediate", "Percentage: 88%"),
           ("Kendriya Vidyalaya No. 2", "Class XII", "Percentage: 91%"),
           ("Delhi Public School", "Senior Secondary", "Percentage: 85%")]
SKILL_LINES = [("Languages", ["Python", "Java", "C++", "SQL"]), ("Cloud & DevOps", ["Azure (DevOps, AI Services)", "AWS", "Docker"]),
               ("Frameworks", ["React (MERN Stack)", "Django", "FastAPI"]), ("Databases", ["MySQL", "MongoDB", "PostgreSQL"]),
               ("Tools", ["Git", "VS Code", "Postman"]), ("ML", ["scikit-learn", "PyTorch", "Pandas", "NumPy"])]
# What each listed item should become (brackets split into their items; an abbreviation in brackets dropped).
SKILL_TRUTH = {"Azure (DevOps, AI Services)": ["Azure", "DevOps", "AI Services"], "React (MERN Stack)": ["React", "MERN Stack"]}
CERTS = [("AWS Certified Cloud Practitioner", "Amazon Web Services"), ("MERN Stack Training", "CipherSchool"), ("Developing ML Applications", "AWS"),
         ("Google Data Analytics", "Coursera"), ("Python (Basic)", "HackerRank"), ("Azure Fundamentals AZ-900", "Microsoft")]
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
LAYOUTS = ["latex_bullets", "pipe_rows", "dates_right", "caps_headers", "table_rows", "docx_plain", "docx_table", "latex_icons"]


def _date(r: random.Random, y0: int) -> str:
    return f"{r.choice(MONTHS)} {y0}"


def make_truth(r: random.Random) -> Dict[str, Any]:
    name = f"{r.choice(FIRST)} {r.choice(LAST)}"
    exp = []
    for _ in range(r.randint(1, 3)):
        y = r.randint(2021, 2025)
        exp.append({"role": r.choice(ROLES), "org": r.choice(COMPANIES), "city": r.choice(CITIES), "start": _date(r, y),
                    "end": r.choice([_date(r, y + 1), "Present"]), "bullets": [f"{r.choice(VERBS)} {r.choice(OBJECTS)}." for _ in range(r.randint(2, 4))]})
    projects = [{"title": t, "start": _date(r, 2024), "end": _date(r, 2025), "bullets": [f"{r.choice(VERBS)} {r.choice(OBJECTS)}." for _ in range(r.randint(1, 3))]}
                for t in r.sample(PROJECTS, r.randint(1, 3))]
    edu = [dict(zip(("institution", "degree", "field", "grade"), i)) | {"start": "Aug 2021", "end": "Jul 2025"} for i in r.sample(INSTITUTES, 1)]
    if r.random() < 0.6:
        s = r.choice(SCHOOLS)
        edu.append({"institution": s[0], "degree": s[1], "field": None, "grade": s[2], "start": "Jul 2019", "end": "Mar 2020"})
    skills = r.sample(SKILL_LINES, r.randint(2, 4))
    certs = [{"name": n, "issuer": i, "date": _date(r, r.randint(2022, 2025))} for n, i in r.sample(CERTS, r.randint(1, 3))]
    slug = name.lower().replace(" ", "")
    return {"name": name, "email": f"{slug}@example.com", "github": f"github.com/{slug}", "experience": exp, "projects": projects,
            "education": edu, "skills": skills, "certifications": certs, "cert_link": r.random() < 0.5}


# ─── Rendering: each layout writes the same truth in a different style ───────────────────────────────────────────

def lines_for(t: Dict[str, Any], layout: str) -> List[Tuple[str, str]]:
    """(style, text) lines. style: name | head | entry | sub | bullet | date | plain."""
    caps = layout == "caps_headers"
    H = (lambda s: s.upper()) if caps else (lambda s: s)
    icon = " \u00a7" if layout == "latex_icons" else ""
    out = [("name", t["name"]), ("plain", f"{t['email']} | {t['github']}" + (" | +91 98765 43210" if layout != "pipe_rows" else ""))]
    out.append(("head", H("Skills")))
    for label, items in t["skills"]:
        out.append(("bullet" if layout.startswith("latex") else "plain", f"{label}: {', '.join(items)}"))
    out.append(("head", H("Experience" if layout != "pipe_rows" else "Work History")))
    for e in t["experience"]:
        dates = f"{e['start']} – {e['end']}"
        if layout.startswith("latex"):
            out.append(("bullet_r", f"{e['role']}, {e['org']}, {e['city']}\t{dates}"))
        elif layout in ("pipe_rows", "docx_plain"):
            out.append(("entry", f"{e['role']} | {e['org']} | {dates}"))
        elif layout in ("table_rows", "docx_table"):
            out.append(("row", f"{e['role']}\t{e['org']}\t{dates}"))
        else:  # dates_right, caps_headers
            out.append(("entry", f"{e['role']}, {e['org']}    {dates}"))
        out += [("bullet", b) for b in e["bullets"]]
    out.append(("head", H("Projects" if layout != "pipe_rows" else "Academic Projects")))
    for p in t["projects"]:
        if layout.startswith("latex"):
            out.append(("bullet_r", p["title"] + icon + f"\t{p['start']} – {p['end']}"))
        else:
            out.append(("entry", f"{p['title']}    {p['start']} – {p['end']}"))
        out += [("bullet", b) for b in p["bullets"]]
    out.append(("head", H("Education")))
    for e in t["education"]:
        if layout.startswith("latex"):
            out += [("bullet", e["institution"]),
                    ("plain_r", f"{e['degree']}" + (f" – {e['field']}" if e["field"] else "") + f"; {e['grade']}\t{e['start']} – {e['end']}")]
        else:
            out += [("entry", e["institution"]), ("plain", f"{e['degree']}" + (f" in {e['field']}" if e["field"] else "") + f", {e['grade']}, {e['start']} – {e['end']}")]
    out.append(("head", H("Certifications")))
    for c in t["certifications"]:
        if layout.startswith("latex"):
            out.append(("bullet_r", f"{c['name']} – {c['issuer']}\t{c['date']}"))
        else:
            out.append(("bullet", f"{c['name']} – {c['issuer']} ({c['date']})"))
    if t["cert_link"]:
        out.append(("plain", "Certificate: https://coursera.org/share/0123456789abcdef"))
    return out


def render_pdf(lines: List[Tuple[str, str]]) -> bytes:
    from reportlab.lib.pagesizes import A4
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.pdfgen import canvas

    font = "Helvetica"
    for path in (r"C:\Windows\Fonts\arial.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"):
        if Path(path).exists():
            pdfmetrics.registerFont(TTFont("Body", path))
            font = "Body"
            break
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    w, h = A4
    y = h - 50
    for style, text in lines:
        if y < 60:
            c.showPage()
            y = h - 50
        size = {"name": 18, "head": 12.5}.get(style, 10)
        c.setFont(font, size)
        if style == "date":  # right-aligned on its own line, as LaTeX templates print it
            c.drawRightString(w - 50, y, text)
        elif style == "row":
            for i, cell in enumerate(text.split("\t")):
                c.drawString(50 + i * 170, y, cell[:34])
        elif style in ("bullet_r", "plain_r"):  # title left, date right-aligned on the same line (LaTeX / Word tab stop)
            left, right = text.split("\t", 1)
            c.drawString(58 if style == "bullet_r" else 66, y, ("\u2022 " if style == "bullet_r" else "") + left[:80])
            c.drawRightString(w - 50, y, right)
        elif style == "bullet":
            c.drawString(58, y, "\u2022 " + text[:105])
        elif style == "entry" and "    " in text:
            left, right = text.split("    ", 1)
            c.drawString(50, y, left)
            c.drawRightString(w - 50, y, right)
        else:
            c.drawString(50, y, text[:110])
        if style == "head":
            c.line(50, y - 3, w - 50, y - 3)
        y -= size + 6
    c.save()
    return buf.getvalue()


def render_docx(lines: List[Tuple[str, str]], tables: bool) -> bytes:
    import docx

    d = docx.Document()
    for style, text in lines:
        if style == "name":
            d.add_heading(text, 0)
        elif style == "head":
            d.add_heading(text, 1)
        elif style in ("bullet", "bullet_r"):
            d.add_paragraph(text.replace("\t", "    "), style="List Bullet")
        elif style == "row" and tables:
            cells = text.split("\t")
            row = d.add_table(rows=1, cols=len(cells)).rows[0]
            for i, cell in enumerate(cells):
                row.cells[i].text = cell
        else:
            d.add_paragraph(text.replace("\t", " | ").replace("    ", " | "))
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


# ─── Scoring ──────────────────────────────────────────────────────────────────────────────────────────────────────

def norm(s: Any) -> str:
    return re.sub(r"[^a-z0-9+#]+", " ", str(s or "").lower()).strip()


def score(t: Dict[str, Any], facts: List[Any]) -> Dict[str, Any]:
    recs: Dict[str, Dict[str, Dict[str, str]]] = collections.defaultdict(lambda: collections.defaultdict(dict))
    for f in facts:
        recs[f.group][f.record_key or "-"].setdefault(f.field, str(f.value))
    exp, proj, edu, cert = (list(recs[g].values()) for g in ("experience", "projects", "education", "certifications"))
    contact = next(iter(recs["contact"].values()), {})
    s: Dict[str, Any] = {}

    s["experience.count"] = len(exp) == len(t["experience"])
    s["experience.role"] = all(any(norm(e["role"]) in norm(x.get("role", "") + " " + x.get("organization", "")) for x in exp) for e in t["experience"])
    s["experience.dates"] = all(any(norm(e["start"]) == norm(x.get("start_date")) for x in exp) for e in t["experience"])
    bullets = {norm(b) for e in t["experience"] + t["projects"] for b in e["bullets"]}
    s["no_bullet_as_entry"] = not any(norm(x.get("role") or x.get("title")) in bullets for x in exp + proj)
    s["projects.count"] = len(proj) == len(t["projects"])
    s["projects.title"] = all(any(norm(p["title"]) == norm(x.get("title")) for x in proj) for p in t["projects"])
    s["no_icon_glyphs"] = not any(re.search(r"[\u00a7\ue000-\uf8ff]", x.get("title", "") + x.get("role", "")) for x in exp + proj)
    s["education.count"] = len(edu) == len(t["education"])
    s["education.aligned"] = all(any(norm(e["institution"]) == norm(x.get("institution")) and norm(e["degree"]) in norm(x.get("degree"))
                                     for x in edu) for e in t["education"])
    s["education.grade"] = all(any(norm(e["grade"].split(":")[-1]) in norm(x.get("grade")) and norm(e["institution"]) == norm(x.get("institution"))
                                   for x in edu) for e in t["education"])
    s["certifications.count"] = len(cert) == len(t["certifications"])
    s["certifications.name"] = all(any(norm(c["name"]) == norm(x.get("name")) for x in cert) for c in t["certifications"])
    s["certifications.issuer"] = all(any(norm(c["issuer"]) == norm(x.get("issuer")) for x in cert) for c in t["certifications"])
    s["certifications.date"] = all(any(norm(c["date"]) == norm(x.get("date")) and norm(c["name"]) == norm(x.get("name")) for x in cert)
                                   for c in t["certifications"])
    want = {norm(v) for _l, items in t["skills"] for i in items for v in SKILL_TRUTH.get(i, [i])}
    got = {norm(x.get("skill")) for x in recs["skills"].values()}
    s["skills.recall"] = len(want & got) / len(want)
    s["no_broken_brackets"] = not any(x.count("(") != x.count(")") for x in (str(v.get("skill", "")) for v in recs["skills"].values()))
    s["no_cert_link_as_website"] = "coursera" not in contact.get("website", "")
    s["name"] = norm(t["name"]) == norm(next(iter(recs["identity"].values()), {}).get("full_name"))
    s["email"] = contact.get("email") == t["email"]
    return s


def main() -> None:
    import logging
    import warnings

    warnings.filterwarnings("ignore")
    logging.disable(logging.WARNING)
    from resume.extract import extract_facts

    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=500)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--out")
    ap.add_argument("--show-failures", type=int, default=0)
    args = ap.parse_args()
    r = random.Random(args.seed)
    totals: Dict[str, Dict[str, List[float]]] = collections.defaultdict(lambda: collections.defaultdict(list))
    failures: Dict[str, List[Any]] = collections.defaultdict(list)
    for i in range(args.n):
        layout = LAYOUTS[i % len(LAYOUTS)]
        t = make_truth(r)
        lines = lines_for(t, layout)
        if layout.startswith("docx"):
            data, mime = render_docx(lines, tables=layout == "docx_table"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        else:
            data, mime = render_pdf(lines), "application/pdf"
        try:
            facts, _doc, _diag = extract_facts(data, mime, hashlib.sha256(data).hexdigest(), False)
        except Exception as exc:  # a crash is a failure of every check
            facts = []
            failures["crash"].append((layout, repr(exc)[:200]))
        for k, v in score(t, facts).items():
            totals[k][layout].append(float(v))
            if v is False and len(failures[k]) < args.show_failures:
                failures[k].append((layout, t["name"]))
    report = {k: {"all": round(sum(sum(v) for v in by.values()) / sum(len(v) for v in by.values()), 3),
                  **{l: round(sum(v) / len(v), 2) for l, v in sorted(by.items())}} for k, by in totals.items()}
    width = max(len(k) for k in report)
    print(f"{'check':{width}}  all    " + "  ".join(f"{l[:11]:>11}" for l in LAYOUTS))
    for k, row in report.items():
        print(f"{k:{width}}  {row['all']:.3f}  " + "  ".join(f"{row.get(l, float('nan')):>11.2f}" for l in LAYOUTS))
    if failures:
        print("\nexamples:", json.dumps(dict(failures), indent=1)[:3000])
    if args.out:
        Path(args.out).write_text(json.dumps({"n": args.n, "seed": args.seed, "report": report}, indent=1))


if __name__ == "__main__":
    main()
