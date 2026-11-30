"""Market gap: a student's skills against the role's JD-derived market profile. Deterministic; no model, no LLM.

Profiles are versioned files `frameworks/market/<role>.v<version>.json`, produced by the JD pipeline
(JDS SKILLS/phase1/role_profile.py) from deduplicated job descriptions. The newest version per role is used.

Rules (product decisions, 2026-11-30 / 12-01):
- every skill the student has counts, from any source; no evidence gating
- umbrella credit: a specialisation implies its umbrella skill ("Machine Learning (implied by PyTorch)"), marked as
  implied so direct and implied are always distinguishable
- required = core (>= 50% of companies, "must-have") + secondary (20-50%, "strong preference"), in priority order
- niche/rare skills the student has are listed under "also have"
- every number carries its basis; package cells below the support threshold are not shown (fresher band: early
  estimate, flagged); per-skill package uplift and tier-level packages are never shown
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

MARKET_DIR = Path(__file__).with_name("frameworks") / "market"

# A specialisation implies its umbrella skill. Deliberately small: only children that cannot exist without the parent.
IMPLIES: Dict[str, frozenset] = {
    "Machine Learning": frozenset({
        "Deep Learning", "PyTorch", "TensorFlow", "Keras", "JAX", "scikit-learn", "XGBoost", "LightGBM",
        "Large Language Models", "Natural Language Processing", "Computer Vision", "Reinforcement Learning",
        "MLOps", "Model Deployment", "Model Evaluation", "Feature Engineering", "Fine-tuning"}),
    "Deep Learning": frozenset({"PyTorch", "TensorFlow", "Keras", "JAX", "Convolutional Neural Networks",
                                "Recurrent Neural Networks", "Transformers (architecture)"}),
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


def with_implied(skills: Iterable[str]) -> Tuple[set, Dict[str, List[str]]]:
    have = set(skills)
    implied: Dict[str, List[str]] = {}
    for parent, children in IMPLIES.items():
        hit = sorted(have & children)
        if parent not in have and hit:
            implied[parent] = hit[:2]
    return have | set(implied), implied


def _pct(x: float) -> str:
    return f"{round(100 * x)}%"


def gap(role: str, student_skills: Iterable[str]) -> Optional[Dict[str, Any]]:
    prof = load_profile(role)
    if prof is None:
        return None
    direct = set(student_skills)
    have, implied = with_implied(direct)
    basis = prof["basis"]
    skills = prof["skills"]

    def item(s: Dict[str, Any]) -> Dict[str, Any]:
        name = s["skill"]
        out = {"skill": name, "companyShare": s["companyShare"], "share": _pct(s["companyShare"]),
               "have": name in have, "via": "direct" if name in direct else ("implied" if name in implied else None)}
        if name in implied:
            out["impliedBy"] = implied[name]
        if s.get("underReview"):
            out["underReview"] = s["underReview"]
        return out

    must = [item(s) for s in skills if s["band"] == "core"]
    strong = [item(s) for s in skills if s["band"] == "secondary"]
    required = must + strong
    also = [item(s) for s in skills if s["band"] in ("niche", "rare") and s["skill"] in have]
    premium = [s for s in skills if s.get("premium")]
    premium.sort(key=lambda s: -(s.get("premiumOdds") or 0))
    rising = sorted((s for s in skills if s.get("emerging")), key=lambda s: -(s["after"] - s["before"]))
    declining = sorted((s for s in skills if s.get("declining")), key=lambda s: s["after"] - s["before"])

    def trend(s: Dict[str, Any]) -> Dict[str, Any]:
        return {"skill": s["skill"], "before": _pct(s["before"]), "after": _pct(s["after"]),
                "changePoints": round(100 * (s["after"] - s["before"]))}

    fits = []
    for ct in prof.get("companyTypes", []):
        top = ct.get("topSkills", [])
        if ct.get("fullTextJds", 0) >= 20 and top:
            covered = sum(t["share"] for t in top if t["skill"] in have)
            fits.append({"type": ct["type"], "label": ct["label"], "fit": round(covered / sum(t["share"] for t in top), 3),
                         "basis": f"top {len(top)} skills of {ct['fullTextJds']} JDs"})
    fits.sort(key=lambda f: -f["fit"])

    return {
        "role": role,
        "roleLabel": prof["roleLabel"],
        "profileVersion": prof["version"],
        "basis": f"{basis['jdsProfile']:,} deduplicated JDs from {basis['companies']:,} companies",
        "required": {"total": len(required), "have": sum(r["have"] for r in required),
                     "mustHave": must, "strongPreference": strong},
        "missing": [r for r in required if not r["have"]],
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
        "topToAdd": [r for r in required if not r["have"]][:3],
        "notShown": ["Package uplift per skill: not shown (too few salary JDs).",
                     "Tier-level package: disabled (data insufficient)."],
        "notes": prof.get("notes", []),
    }


def for_roles(roles: Iterable[str], student_skills: Iterable[str]) -> Dict[str, Any]:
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
            return f"    ✗ {r['skill']:<50} {r['share']} of companies"
        tag = " (direct)" if r["via"] == "direct" else f" (implied by {', '.join(r['impliedBy'])})"
        rev = f"  [under review: {r['underReview']}]" if r.get("underReview") else ""
        return f"    ✓ {r['skill'] + tag:<50} {r['share']} of companies{rev}"

    req = g["required"]
    L = [f"{g['roleLabel']} — Your Skill Gap   (market profile v{g['profileVersion']}; {g['basis']})", "─" * 78,
         f"{req['total']} required skills — {len(req['mustHave'])} must-have + {len(req['strongPreference'])} strong-preference. "
         "Priority order matters.", f"  You have {req['have']}/{req['total']}.", "  Must-have (≥50% of companies):"]
    L += [mark(r) for r in req["mustHave"]] or ["    none — no skill is asked by half of the companies for this role"]
    L.append("  Strong preference (20–50% of companies):")
    L += [mark(r) for r in req["strongPreference"]]
    L.append("  Also have (nice-to-have for this role): " + (", ".join(
        f"{a['skill']} ({a['share']})" for a in g["alsoHave"]) or "none"))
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
    L += ["", "Top skills to add: " + ", ".join(f"{t['skill']} ({t['share']})" for t in g["topToAdd"])]
    L += [f"  {n}" for n in g["notShown"]]
    return "\n".join(L)
