"""Benchmark resume processing without any external AI (consent=False): sandboxed parse + deterministic extraction.

Generates synthetic resumes (PDF 1/3/10 pages, DOCX) in memory, so no real student data is used.
  python -m bench.bench_resume [--runs 15]
Reports per-document P50/P95 for the whole extract_facts call and for its two stages.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import statistics
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from resume import deterministic, extract  # noqa: E402
from resume.sandbox import extract as sandbox_extract  # noqa: E402

BODY = [
    "Asha Rao", "asha.rao@example.invalid | +91 90000 00000 | github.com/asha", "EDUCATION",
    "B.Tech, Computer Science, Example Institute of Technology 2022 - 2026 CGPA: 8.7/10", "SKILLS",
    "Python, PyTorch, TensorFlow, SQL, Docker, Kubernetes, FastAPI, Git, Pandas, NumPy, scikit-learn, AWS",
    "EXPERIENCE", "ML Intern, Example Labs Pvt Ltd (May 2025 - Jul 2025)",
    "- Built data pipelines with Airflow and Spark for model training", "- Deployed models behind a REST API with Docker",
    "PROJECTS", "RAG study assistant: retrieval over lecture notes with LangChain and FAISS",
    "Image classifier: CNN in PyTorch, 94% accuracy, served with FastAPI", "ACHIEVEMENTS", "Hackathon winner, Smart India Hackathon 2024",
]


def pdf(pages: int) -> bytes:
    import fitz  # noqa: PLC0415
    doc = fitz.open()
    for p in range(pages):
        page = doc.new_page()
        y = 60
        for line in BODY:
            page.insert_text((60, y), f"{line}" if p == 0 else f"{line} (page {p + 1})", fontsize=10)
            y += 18
    return doc.tobytes()


def docx_bytes() -> bytes:
    import docx  # noqa: PLC0415
    d = docx.Document()
    for line in BODY:
        d.add_paragraph(line)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--runs", type=int, default=15)
    a = ap.parse_args()
    docs = {"pdf_1p": (pdf(1), "application/pdf", "pdf"), "pdf_3p": (pdf(3), "application/pdf", "pdf"),
            "pdf_10p": (pdf(10), "application/pdf", "pdf"),
            "docx": (docx_bytes(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx")}
    out = {}
    for name, (data, mime, kind) in docs.items():
        total, parse, det = [], [], []
        for _ in range(a.runs):
            t0 = time.perf_counter()
            doc = sandbox_extract(data, kind)
            t1 = time.perf_counter()
            deterministic.extract_skills(doc.text if hasattr(doc, "text") else "\n".join(b.text for b in doc.blocks), [])
            t2 = time.perf_counter()
            extract.extract_facts(data, mime, hashlib.sha256(data).hexdigest(), consent=False)
            t3 = time.perf_counter()
            parse.append((t1 - t0) * 1000); det.append((t2 - t1) * 1000); total.append((t3 - t2) * 1000)
        q = lambda xs, p: round(sorted(xs)[min(len(xs) - 1, int(p * len(xs)))], 1)
        out[name] = {"bytes": len(data), "extract_facts_p50_ms": q(total, 0.5), "extract_facts_p95_ms": q(total, 0.95),
                     "sandbox_parse_p50_ms": q(parse, 0.5), "skill_scan_p50_ms": q(det, 0.5)}
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
