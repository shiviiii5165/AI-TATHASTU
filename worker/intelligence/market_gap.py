"""Market gap: a student's skills against the role's JD-derived market profile. Deterministic; no model, no LLM.

Profiles are versioned files `frameworks/market/<role>.v<version>.json`, produced by the JD pipeline
(JDS SKILLS/phase1/pipeline_v13.py; v1.2 by role_profile.py). The newest version per role is used.

Rules (product decisions 2026-11-30 / 12-01):
- a skill from ANY source counts as present; each keeps its strongest evidence label:
    verified      a credential the platform verified (e.g. a verified certificate)
    demonstrated  independent evidence: code / project activity the engine accepted as demonstration
    claimed       stated (resume, profile) or only mentioned in a repository, not independently shown
    inferred      implied by another skill (umbrella credit, e.g. PyTorch -> Machine Learning) or engine inference
  presence is never shown as proven proficiency: readiness is reported twice, "present" and "demonstrated"
- required = core (>= 50% of companies, "must-have") + secondary (20-50%, "strong preference"), priority order
- low-data roles (tier "low"): own figures are shown as counts ("k of n JDs"); a related-role estimate, if any, is a
  separate block and never enters the student's match
- every number carries its basis; per-skill package uplift and tier-level packages are never shown
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple, Union

MARKET_DIR = Path(__file__).with_name("frameworks") / "market"
EVIDENCE_RANK = {"verified": 4, "demonstrated": 3, "claimed": 2, "inferred": 1}
BAND_WEIGHT = {"core": 1.0, "secondary": 0.6, "niche": 0.25, "rare": 0.1}

# A specialisation implies its umbrella skill. Deliberately small: only children that cannot exist without the parent.
IMPLIES: Dict[str, frozenset] = {
    "Machine Learning": frozenset({
        "Deep Learning", "PyTorch", "TensorFlow", "Keras", "JAX", "scikit-learn", "XGBoost", "LightGBM",
        "Large Language Models", "Natural Language Processing", "Computer Vision", "Reinforcement Learning",
        "MLOps", "Model Deployment", "Model Evaluation", "Feature Engineering", "Fine-tuning"}),
    "Deep Learning": frozenset({"PyTorch", "TensorFlow", "Keras", "JAX", "Convolutional Neural Networks",
                                "Recurrent Neural Networks", "Transformers (architecture)"}),
    "Software Testing": frozenset({"Selenium", "Cypress", "Playwright", "Appium", "JUnit", "TestNG", "Mockito", "Cucumber",
                                   "Manual Testing", "API Testing", "Performance Testing", "JMeter"}),
    "JavaScript": frozenset({"React", "Angular", "Vue.js", "Node.js", "TypeScript", "jQuery", "Express.js", "NestJS", "Next.js"}),
}


def _version_key(path: Path) -> Tuple[int, ...]:
    m = re.search(r"\.v(\d+(?:\.\d+)*)\.json$", path.name)
    return tuple(int(x) for x in m.group(1).split(".")) if m else (0,)


@lru_cache(maxsize=None)
def load_profile(role: str) -> Optional[Dict[str, Any]]:
    files = sorted(MARKET_DIR.glob(f"{role}.v*.json"), key=_version_key)
    return json.loads(files[-1].read_text(encoding="utf-8")) if files else None


def available_roles() -> List[str]:
    return sorted({p.name.split(".v")[0] for p in MARKET_DIR.glob("*.v*.json")})


def evidence_label(skill: Dict[str, Any]) -> str:
    """Strongest evidence label from an engine skill record (career_engine skills[])."""
    if skill.get("credential") == "verified":
        return "verified"
    state = skill.get("evidenceState")
    if state == "demonstrated":
        return "demonstrated"
    if state == "inferred" or skill.get("status") == "inferred":
        return "inferred"
    return "claimed"  # "claimed" and "unverified" (mentioned in repos / described, not independently shown)


def normalise_student(student: Iterable[Union[str, Dict[str, Any]]]) -> Dict[str, Dict[str, Any]]:
    """Name -> {label, sources}. Plain names (older callers, tests) count as claimed."""
    out: Dict[str, Dict[str, Any]] = {}
    for s in student:
        if isinstance(s, str):
            rec = {"name": s, "label": "claimed", "sources": []}
        else:
            rec = {"name": s.get("name"), "label": evidence_label(s),
                   "sources": sorted({e.get("source") or e.get("label") for e in (s.get("evidence") or []) if isinstance(e, dict)} - {None})[:5]}
        if not rec["name"]:
            continue
        prev = out.get(rec["name"])
        if prev is None or EVIDENCE_RANK[rec["label"]] > EVIDENCE_RANK[prev["label"]]:
            out[rec["name"]] = rec
    return out


def with_implied(have: Dict[str, Dict[str, Any]]) -> Dict[str, List[str]]:
    implied: Dict[str, List[str]] = {}
    for parent, children in IMPLIES.items():
        hit = sorted(set(have) & children)
        if parent not in have and hit:
            implied[parent] = hit[:2]
    return implied


def _pct(x: float) -> str:
    return f"{round(100 * x)}%"


def gap(role: str, student_skills: Iterable[Union[str, Dict[str, Any]]]) -> Optional[Dict[str, Any]]:
    prof = load_profile(role)
    if prof is None:
        return None
    have = normalise_student(student_skills)
    implied = with_implied(have)
    basis = prof["basis"]
    tier = (prof.get("dataQuality") or {}).get("tier", "normal")
    low = tier == "low"
    skills = prof["skills"]
    by_name = {s["skill"]: s for s in skills}

    def share_text(s: Dict[str, Any]) -> str:
        if low or s.get("of") is not None and s.get("of", 0) < 100:
            return f"{s.get('jds', 0)} of {s.get('of', basis['jdsProfile'])} JDs"
        return _pct(s["companyShare"])

    def item(s: Dict[str, Any]) -> Dict[str, Any]:
        name = s["skill"]
        rec = have.get(name)
        label = rec["label"] if rec else ("inferred" if name in implied else None)
        out = {"skill": name, "band": s["band"], "companyShare": s["companyShare"], "share": share_text(s),
               "requiredContextShare": s.get("requiredContextShare"), "kind": s.get("kind"),
               "have": label is not None, "evidence": label,
               "via": "direct" if rec else ("implied" if name in implied else None)}
        if name in implied and not rec:
            out["impliedBy"] = implied[name]
        if rec and rec["sources"]:
            out["sources"] = rec["sources"]
        if s.get("underReview"):
            out["underReview"] = s["underReview"]
        return out

    must = [item(s) for s in skills if s["band"] == "core"]
    strong = [item(s) for s in skills if s["band"] == "secondary"]
    required = must + strong
    also = [item(s) for s in skills if s["band"] in ("niche", "rare") and (s["skill"] in have or s["skill"] in implied)]
    premium = sorted((s for s in skills if s.get("premium")), key=lambda s: -(s.get("premiumOdds") or 0) * s["companyShare"])  # odds x demand
    rising = sorted((s for s in skills if s.get("emerging")), key=lambda s: -(s["after"] - s["before"]))
    declining = sorted((s for s in skills if s.get("declining")), key=lambda s: s["after"] - s["before"])

    def trend(s: Dict[str, Any]) -> Dict[str, Any]:
        return {"skill": s["skill"], "before": _pct(s["before"]), "after": _pct(s["after"]),
                "changePoints": round(100 * (s["after"] - s["before"]))}

    # readiness: share-weighted coverage of the required set, twice (present / demonstrated or verified)
    wsum = sum(r["companyShare"] for r in required) or 1.0
    present_w = sum(r["companyShare"] for r in required if r["have"])
    demo_w = sum(r["companyShare"] for r in required if r["evidence"] in ("demonstrated", "verified"))
    counts = {k: sum(r["evidence"] == k for r in required) for k in EVIDENCE_RANK}
    readiness = {
        "present": {"count": sum(r["have"] for r in required), "of": len(required), "weighted": round(present_w / wsum, 3)},
        "demonstrated": {"count": counts["demonstrated"] + counts["verified"], "of": len(required), "weighted": round(demo_w / wsum, 3)},
        "byEvidence": counts,
        "method": "weighted = sum of company shares of required skills you have / sum over all required skills; "
                  "'demonstrated' counts only demonstrated or verified evidence. Not a hiring probability.",
    }

    fits = []
    for ct in prof.get("companyTypes", []):
        top = ct.get("topSkills", [])
        if ct.get("fullTextJds", 0) >= 20 and top:
            covered = sum(t["share"] for t in top if t["skill"] in have or t["skill"] in implied)
            fits.append({"type": ct["type"], "label": ct["label"], "fit": round(covered / sum(t["share"] for t in top), 3),
                         "basis": f"top {len(top)} skills of {ct['fullTextJds']} JDs"})
    fits.sort(key=lambda f: -f["fit"])

    return {
        "role": role, "roleLabel": prof["roleLabel"], "profileVersion": prof["version"],
        "basis": f"{basis['jdsProfile']:,} deduplicated JDs from {basis['companies']:,} companies",
        "dataQuality": prof.get("dataQuality") or {"tier": "normal"},
        "required": {"total": len(required), "have": sum(r["have"] for r in required),
                     "demonstrated": counts["demonstrated"] + counts["verified"], "mustHave": must, "strongPreference": strong},
        "readiness": readiness,
        "missing": [r for r in required if not r["have"]],
        "claimedOnly": [r for r in required if r["evidence"] in ("claimed", "inferred")],
        "alsoHave": also,
        "premium": {"have": [s["skill"] for s in premium if s["skill"] in have],
                    "top": [{"skill": s["skill"], "odds": round(s["premiumOdds"], 1)} for s in premium[:8]],
                    "note": "Demanded by top global and top-tier India product companies. Higher India pay is NOT proven."},
        "rising": {"major": [trend(s) for s in rising if s["after"] - s["before"] >= 0.10],
                   "watch": [trend(s) for s in rising if s["after"] - s["before"] < 0.10]},
        "declining": [trend(s) for s in declining[:10]],
        "editorialNotes": prof.get("editorialNotes") or None,
        "package": prof.get("package"),
        "companyFit": fits,
        "specialisations": _specialisations(prof, have, implied),
        "roadmap": roadmap(prof, required, have, implied, by_name),
        "topToAdd": [r for r in required if not r["have"]][:3],
        "relatedRoleEstimate": _related_summary(prof),
        "notShown": ["Package uplift per skill: not shown (too few salary JDs).",
                     "Tier-level package: disabled (data insufficient)."],
        "notes": prof.get("notes", []),
    }


def _specialisations(prof: Dict[str, Any], have: Dict[str, Any], implied: Dict[str, Any]) -> List[Dict[str, Any]]:
    out = []
    for t in (prof.get("combos") or {}).get("tracks", []):
        got = [s for s in t["skills"] if s in have or s in implied]
        out.append({"name": t["name"], "skills": t["skills"], "have": got, "missing": [s for s in t["skills"] if s not in got],
                    "fit": round(len(got) / len(t["skills"]), 3), "jds": t["jds_with_2plus"]})
    return sorted(out, key=lambda x: (-x["fit"], -x["jds"]))


def _related_summary(prof: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    r = prof.get("relatedRoleEstimate")
    if not r or not r.get("jds"):
        return None
    return {"label": r["label"], "jds": r["jds"], "parents": r.get("parents"),
            "topSkills": [{"skill": s["skill"], "share": _pct(s["companyShare"])} for s in r.get("skills", [])[:12]]}


def priority(s: Dict[str, Any]) -> float:
    """Gap priority: market share x band weight x (0.5 + 0.5 x share of mentions stated as required)."""
    req = s.get("requiredContextShare")
    return round(s["companyShare"] * BAND_WEIGHT.get(s["band"], 0.1) * (0.5 + 0.5 * (req if req is not None else 0.7)), 4)


def roadmap(prof: Dict[str, Any], required: List[Dict[str, Any]], have: Dict[str, Any], implied: Dict[str, Any],
            by_name: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
    """Six stages, every step tied to market data. Deterministic; at most 5 skills per stage."""
    try:  # prerequisites from the competency framework when the skill has one
        from intelligence.frameworks import prerequisites_of
    except Exception:  # noqa: BLE001 - standalone use (tests, JD pipeline) without the full engine
        prerequisites_of = lambda _s: []  # noqa: E731
    try:
        from skills_catalog import PARENT
    except Exception:  # noqa: BLE001
        PARENT = {}
    owned = set(have) | set(implied)
    missing = sorted((r for r in required if not r["have"]), key=lambda r: -priority(r))

    def step(r: Dict[str, Any], why: str) -> Dict[str, Any]:
        s = by_name.get(r["skill"], {})
        return {"skill": r["skill"], "why": why, "share": r["share"], "band": r["band"],
                "requiredContextShare": s.get("requiredContextShare"), "priority": priority({**s, **r}) if s else None,
                "prerequisites": [p for p in (prerequisites_of(r["skill"]) or []) if p not in owned][:3],
                "proof": f"Ship a small project or repository that uses {r['skill']} for a real task and link it to your profile."}

    foundations = []
    for r in missing:
        for p in list(prerequisites_of(r["skill"]) or []) + ([PARENT[r["skill"]]] if r["skill"] in PARENT else []):
            if p not in owned and p in by_name and p not in [f["skill"] for f in foundations]:
                foundations.append({"skill": p, "why": f"prerequisite of {r['skill']}", "share": _pct(by_name[p]["companyShare"])})
    core = [step(r, "must-have: asked by at least half of companies" if r["band"] == "core" else "strong preference: asked by 20-50% of companies")
            for r in missing][:5]
    tools = [step({"skill": s["skill"], "share": _pct(s["companyShare"]), "band": s["band"], "have": False}, f"{s.get('kind')} used in this role's JDs")
             for s in sorted(by_name.values(), key=lambda s: -s["companyShare"])
             if s["band"] == "niche" and s["skill"] not in owned and s.get("kind") in ("tool", "framework", "platform")][:5]
    tracks = _specialisations(prof, have, implied)
    best = tracks[0] if tracks else None
    projects = []
    if best:
        projects.append({"title": f"{best['name']} project",
                         "uses": best["skills"][:4],
                         "why": f"these skills appear together in {best['jds']} JDs of this role",
                         "builds": best["missing"][:3]})
    proof = [{"skill": r["skill"], "evidence": r["evidence"],
              "action": "Add a repository, notebook, certificate or project write-up that shows this skill in use."}
             for r in required if r["evidence"] in ("claimed", "inferred")][:5]
    return {"foundations": foundations[:5], "core": core, "tools": tools, "projects": projects,
            "specialisation": best, "proof": proof,
            "method": "core = missing required skills by priority (share x band weight x stated-as-required); tools = most "
                      "demanded niche tools/frameworks you lack; specialisation = the role's co-occurrence track you "
                      "already cover best; proof = required skills you only claim."}


def for_roles(roles: Iterable[str], student_skills: Iterable[Union[str, Dict[str, Any]]]) -> Dict[str, Any]:
    """marketGap block for profile_views: one report per target role that has a market profile."""
    skills = list(student_skills)
    out = {}
    for r in roles:
        g = gap(r, skills)
        if g is not None:
            out[r] = g
    return out


def render_text(g: Dict[str, Any]) -> str:
    """Fixed template. Every number comes from the gap JSON; nothing is generated."""
    def mark(r: Dict[str, Any]) -> str:
        if not r["have"]:
            return f"    ✗ {r['skill']:<50} {r['share']} of companies" if "%" in r["share"] else f"    ✗ {r['skill']:<50} {r['share']}"
        tag = f" ({r['evidence']}" + (f", implied by {', '.join(r['impliedBy'])})" if r.get("impliedBy") else ")")
        rev = f"  [under review: {r['underReview']}]" if r.get("underReview") else ""
        return f"    ✓ {r['skill'] + tag:<50} {r['share']}{' of companies' if '%' in r['share'] else ''}{rev}"

    req, rd = g["required"], g["readiness"]
    L = [f"{g['roleLabel']} — Your Skill Gap   (market profile v{g['profileVersion']}; {g['basis']})", "─" * 78]
    if g["dataQuality"].get("tier") == "low":
        L.append("  ⚠ Low data: this role has few JDs of its own; figures are counts, not percentages.")
    L += [f"{req['total']} required skills — {len(req['mustHave'])} must-have + {len(req['strongPreference'])} strong-preference.",
          f"  Present in your profile: {rd['present']['count']}/{rd['present']['of']} (weighted {round(100 * rd['present']['weighted'])}%)",
          f"  Demonstrated or verified: {rd['demonstrated']['count']}/{rd['demonstrated']['of']} (weighted {round(100 * rd['demonstrated']['weighted'])}%)",
          "  Must-have (≥50% of companies):"]
    L += [mark(r) for r in req["mustHave"]] or ["    none — no skill is asked by half of the companies for this role"]
    L.append("  Strong preference (20–50% of companies):")
    L += [mark(r) for r in req["strongPreference"]]
    L.append("  Also have (nice-to-have for this role): " + (", ".join(
        f"{a['skill']} ({a['share']}, {a['evidence']})" for a in g["alsoHave"]) or "none"))
    p = g["premium"]
    L += ["", f"Premium skills you have: {', '.join(p['have']) or 'none'}",
          "  Top: " + ", ".join(f"{t['skill']} ({t['odds']}×)" for t in p["top"]), f"  {p['note']}", "",
          "Rising: " + ", ".join(f"{t['skill']} {t['before']}→{t['after']}" for t in g["rising"]["major"]),
          "Watch list: " + ", ".join(f"{t['skill']} +{t['changePoints']}pp" for t in g["rising"]["watch"]),
          "Declining (data): " + ", ".join(f"{t['skill']} {t['changePoints']}pp" for t in g["declining"]),
          "Editorial notes (human-curated, not from data): " + (g["editorialNotes"] or "[to be filled]"), "",
          "Expected package (India):"]
    pk = g.get("package") or {}
    role_cell = pk.get("role", {})
    L.append(f"  All levels pooled: P25 {role_cell['p25']} — Median {role_cell['p50']} — P75 {role_cell['p75']} LPA "
             f"(based on {role_cell['rows']} JDs from {role_cell['companies']} companies)" if role_cell.get("shown")
             else f"  Not enough salary data ({role_cell.get('rows', 0)} JDs from {role_cell.get('companies', 0)} companies).")
    for band, c in (pk.get("byExperience") or {}).items():
        if c.get("earlyEstimate"):
            L.append(f"  {band}: ⚠ Early estimate P25 {c['p25']} — Median {c['p50']} — P75 {c['p75']} LPA "
                     f"(based on {c['rows']} JDs / {c['companies']} companies — below full-confidence threshold)")
        elif c.get("shown"):
            L.append(f"  {band}: P25 {c['p25']} — Median {c['p50']} — P75 {c['p75']} LPA ({c['rows']} JDs / {c['companies']} companies)")
        else:
            L.append(f"  {band}: insufficient data ({c['rows']} JDs / {c['companies']} companies)")
    if g["companyFit"]:
        L += ["", "Your fit by company type: " + "; ".join(f"{f['label']} {round(100 * f['fit'])}% ({f['basis']})" for f in g["companyFit"])]
    rm = g["roadmap"]
    L += ["", "Roadmap:"]
    for title, key in [("1. Foundations", "foundations"), ("2. Core role skills", "core"), ("3. Tools & frameworks", "tools")]:
        if rm[key]:
            L.append(f"  {title}: " + ", ".join(f"{s['skill']} ({s['share']})" for s in rm[key]))
    for pr in rm["projects"]:
        L.append(f"  4. Project: {pr['title']} — uses {', '.join(pr['uses'])} ({pr['why']})")
    if rm["specialisation"]:
        L.append(f"  5. Specialisation: {rm['specialisation']['name']} (you have {len(rm['specialisation']['have'])}/{len(rm['specialisation']['skills'])})")
    if rm["proof"]:
        L.append("  6. Prove it: " + ", ".join(f"{s['skill']} ({s['evidence']})" for s in rm["proof"]))
    if g.get("relatedRoleEstimate"):
        r = g["relatedRoleEstimate"]
        L += ["", f"{r['label']} ({r['jds']} JDs): " + ", ".join(f"{s['skill']} {s['share']}" for s in r["topSkills"])]
    L += [f"  {n}" for n in g["notShown"]]
    return "\n".join(L)
