"""Framework 2026.12-market.5: role requirements decided by the job market, not by hand.

For every offered role (registry status current or listed) the competency list is rebuilt from the newest published
market profile (intelligence/frameworks/market/<role>.v*.json, built from deduplicated real job descriptions):

  core band       -> required    (decides alignment; independent evidence)
  secondary band  -> supporting  (strengthens; described work counts)
  top niche       -> supporting, low weight (optional depth; never holds alignment back)

A role whose market profile has fewer than MIN_REQUIRED core skills promotes its most-demanded skills (by share of
companies) to required, so every role has a decision basis. Skills the market does not ask for are dropped.

The old hand-written framework still supplies what the market cannot: expected levels where it had the same competency
for the role, competency descriptions, level criteria, prerequisites and role summaries. New competencies get a
generated description and demonstration (marked `generated: true`) for editorial review.

Re-run after publishing a new market version:  python worker/scripts/framework_market_v5.py
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
FW_DIR = ROOT / "intelligence" / "frameworks"
MARKET_DIR = FW_DIR / "market"

VERSION = "2026.12-market.5"
MIN_REQUIRED = 3
MAX_REQUIRED = 6
MAX_SUPPORTING = 10
MAX_NICHE = 4
MIN_NICHE_SHARE = 0.08
DISTINCTIVE_REQUIRED = 2
MIN_LIFT = 0.08
ALTERNATIVES = (
    {"PyTorch", "TensorFlow", "Keras", "JAX"},
    {"AWS", "Azure", "Google Cloud"},
    {"React", "Angular", "Vue.js"},
    {"MySQL", "PostgreSQL", "SQL Server", "Oracle"},
    {"Android", "iOS", "Swift", "Kotlin", "Flutter", "React Native"},
    {"Django", "Flask", "FastAPI"},
)

NEW_DOMAINS = {
    "web": {"label": "Web and mobile", "description": "Building user-facing web, mobile and API applications."},
    "cloud_devops": {"label": "Cloud and DevOps", "description": "Cloud platforms, infrastructure, delivery pipelines and operations."},
    "security": {"label": "Security", "description": "Protecting systems, networks and data."},
    "embedded": {"label": "Embedded systems", "description": "Software running on hardware: firmware, microcontrollers and real-time systems."},
    "enterprise_platforms": {"label": "Enterprise platforms", "description": "Building on enterprise SaaS platforms such as Salesforce and ServiceNow."},
    "practices": {"label": "Engineering practice", "description": "How software is planned, tested, delivered and led."},
}

# Domain and category for competencies the market introduces. Order matters: first match wins.
_RULES = [
    (r"penetration|vulnerab|siem|network security|security", "security", "engineering"),
    (r"rtos|microcontroller|serial protocol|embedded|firmware", "embedded", "engineering"),
    (r"salesforce|apex|visualforce|soql|lightning|servicenow", "enterprise_platforms", "framework"),
    (r"azure|aws|google cloud|ansible|infrastructure as code|site reliability|kubeflow|mlops|terraform|kubernetes|docker|ci/cd", "cloud_devops", "devops"),
    (r"react|redux|vue|angular|css|html|bootstrap|jquery|graphql|node\.js|django|flask|spring|hibernate|\.net|android|ios|swift|kotlin|flutter|react native|microservices", "web", "framework"),
    (r"testing|selenium|postman|jira|agile|sdlc|design patterns|object-oriented|maven", "practices", "engineering"),
    (r"sql|mysql|postgres|mongo|redis|nosql|snowflake|redshift|databricks|spark|kafka|dbt|warehous|modeling|pipelines|power bi|excel|looker", "data", "data"),
    (r"keras|nltk|inference", "ml_modelling", "framework"),
    (r"^(go|php|javascript|java|scala|c|c#|r)$", "programming", "language"),
]


def _classify(skill: str) -> tuple:
    s = skill.lower()
    for pat, domain, category in _RULES:
        if re.search(pat, s):
            return domain, category
    return "programming", "tooling"


def _load(p: Path) -> Dict[str, Any]:
    return json.loads(p.read_text(encoding="utf-8"))


def _newest_market(role: str) -> Dict[str, Any] | None:
    files = sorted(MARKET_DIR.glob(f"{role}.v*.json"), key=lambda p: tuple(int(x) for x in p.stem.split(".v")[1].split(".")))
    return _load(files[-1]) if files else None


def _pct(x: float) -> str:
    return f"{round(x * 100)}%"


def _level(share: float, tier: str) -> str:
    if tier == "required":
        return "Proficient" if share >= 0.5 else "Working"
    return "Working" if share >= 0.2 else "Foundational"


def main() -> None:
    from intelligence.frameworks import Requirement, career_levels  # noqa: E402  (rule for careerLevels)

    fw = _load(FW_DIR / "role_frameworks.json")
    reg = _load(FW_DIR / "career_roles.json")
    comps: Dict[str, Any] = fw["competencies"]
    fw["domains"].update({k: v for k, v in NEW_DOMAINS.items() if k not in fw["domains"]})
    added: List[str] = []
    built = 0
    shares: Dict[str, Dict[str, float]] = {}
    for e in reg["roles"]:
        m = _newest_market(e["id"]) if e["status"] in ("current", "listed") else None
        if m:
            shares[e["id"]] = {s["skill"]: s["companyShare"] for s in m["skills"] if s.get("companyShare") is not None and s["band"] != "insufficient"}

    for entry in reg["roles"]:
        role = entry["id"]
        if entry["status"] not in ("current", "listed"):
            continue
        market = _newest_market(role)
        if not market or not market.get("published"):
            print(f"skip {role}: no published market profile")
            continue
        skills = [s for s in market["skills"] if s.get("companyShare") is not None]
        skills.sort(key=lambda s: -s["companyShare"])
        core = [s for s in skills if s["band"] == "core"]
        secondary = [s for s in skills if s["band"] == "secondary"]
        niche = [s for s in skills if s["band"] == "niche" and s["companyShare"] >= MIN_NICHE_SHARE]
        small_sample = not core and not secondary
        if small_sample:
            if fw["roles"].get(role, {}).get("competencies"):
                # Too few JDs to decide (every skill banded 'insufficient'): keep the hand-written list.
                fw["roles"][role]["status"] = "current"
                fw["roles"][role]["marketBasis"] = {"version": market["version"], "jds": market["basis"].get("jdsProfile"),
                                                    "companies": market["basis"].get("companies"), "used": False,
                                                    "reason": "too few job descriptions; hand-written requirements kept"}
                entry["status"] = "current"
                built += 1
                print(f"kept hand-written {role}: market sample too small")
                continue
            secondary = [s for s in skills if s["companyShare"] >= 0.2]

        required = core[:MAX_REQUIRED]
        # Core skills are often generic (Python, Machine Learning) and identical across neighbouring roles. Add the
        # skills that set this role apart: in-demand here, rarely asked for elsewhere (lift over the other roles' mean).
        def lift(s: Dict[str, Any]) -> float:
            others = [v.get(s["skill"], 0.0) for r, v in shares.items() if r != role]
            return s["companyShare"] - (sum(others) / len(others) if others else 0.0)
        distinctive = sorted((s for s in secondary + niche if s not in required and lift(s) >= MIN_LIFT), key=lambda s: -lift(s))
        required += distinctive[:DISTINCTIVE_REQUIRED]
        pool = [s for s in secondary + niche if s not in required]
        while len(required) < MIN_REQUIRED and pool:
            required.append(pool.pop(0))
        # JDs list interchangeable tools ("PyTorch or TensorFlow"); requiring every one would call a PyTorch user short.
        # Keep the most-demanded member of each group required; the rest become supporting.
        kept, demoted = [], []
        for s in required:
            group = next((g for g in ALTERNATIVES if s["skill"] in g), None)
            if group and any(k["skill"] in group for k in kept):
                demoted.append(s)
            else:
                kept.append(s)
        required = kept
        def taken(s: Dict[str, Any]) -> bool:
            g = next((g for g in ALTERNATIVES if s["skill"] in g), None)
            return s in required or bool(g and any(k["skill"] in g for k in required))
        refill = [s for s in secondary + niche if not taken(s) and s not in demoted]
        while len(required) < MIN_REQUIRED and refill:
            required.append(refill.pop(0))
            refill = [s for s in refill if not taken(s)]
        secondary = demoted + [s for s in secondary if s not in demoted]
        supporting = [s for s in secondary if s not in required][:MAX_SUPPORTING]
        optional = [s for s in niche if s not in required and s not in supporting][:MAX_NICHE]

        old = {c["competency"]: c for c in fw["roles"].get(role, {}).get("competencies", []) if c["tier"] != "specialisation"}
        n_jds, n_co = market["basis"].get("jdsProfile"), market["basis"].get("companies")
        out: List[Dict[str, Any]] = []
        for tier, group, weight_of in (
            ("required", required, lambda s: 1.0),
            ("supporting", supporting, lambda s: round(min(0.9, max(0.4, 0.4 + s["companyShare"])), 2)),
            ("supporting", optional, lambda s: 0.3),
        ):
            for s in group:
                name = s["skill"]
                if name not in comps:
                    domain, category = _classify(name)
                    comps[name] = {
                        "category": category, "domain": domain, "generated": True,
                        "description": f"Using {name} in real projects, as employers ask for it in job descriptions.",
                        "demonstration": f"A public repository or project where {name} does real work, with a short write-up of the choices made.",
                        "prerequisites": [],
                    }
                    added.append(name)
                prev = old.get(name)
                level = prev["expectedLevel"] if prev else _level(s["companyShare"], tier)
                if tier == "supporting" and level in ("Proficient", "Advanced"):
                    level = "Working"  # the careerLevels rule assumes supporting entry targets of at most Working
                req = {
                    "competency": name, "tier": tier, "weight": weight_of(s), "expectedLevel": level,
                    "evidenceRequirement": "independent" if tier == "required" else "described",
                    "rationale": f"Asked for by {_pct(s['companyShare'])} of {n_co} hiring companies ({s['jds']} of {n_jds} {market['roleLabel']} job descriptions, market {market['version']}).",
                    "market": {"band": s["band"], "companyShare": s["companyShare"], "jdShare": s.get("jdShare"), "emerging": bool(s.get("emerging"))},
                }
                req["careerLevels"] = career_levels(Requirement(name, tier, req["weight"], level, req["evidenceRequirement"]))
                out.append(req)

        base = fw["roles"].get(role) or {
            "role": role, "label": entry["label"], "summary": entry.get("blurb", ""),
            "distinguishingFocus": "", "responsibilities": [entry.get("blurb") or f"Work as a {entry['label']}"],
            "practicalCapabilities": [], "projectContext": f"a project typical of {entry['label']} work",
            "specialisations": [], "references": [],
            "completionCriteria": "Every required competency is at its expected level, shown by independent evidence (repositories, platform activity or assessments). Supporting and specialisation competencies never decide it.",
        }
        if not base.get("responsibilities"):
            base["responsibilities"] = [entry.get("blurb") or f"Work as a {entry['label']}"]
        base["label"] = entry["label"]
        base["status"] = "current"
        # Specialisation tracks stay hand-written (optional depth, never part of alignment); keep only entries that still
        # ask for more than the new core level.
        core_level = {c["competency"]: c["expectedLevel"] for c in out}
        order = ("Foundational", "Working", "Proficient", "Advanced")
        spec = [c for c in base.get("competencies", []) if c["tier"] == "specialisation"
                and (c["competency"] not in core_level or order.index(c["expectedLevel"]) > order.index(core_level[c["competency"]]))]
        base["specialisations"] = [t for t in base.get("specialisations", []) if any(c.get("track") == t["track"] for c in spec)]
        base["competencies"] = out + spec
        base["marketBasis"] = {"version": market["version"], "jds": n_jds, "companies": n_co, "generatedAt": market.get("generatedAt"),
                               "used": True, **({"reason": "small sample: every skill banded insufficient"} if small_sample else {})}
        fw["roles"][role] = base
        entry["status"] = "current"
        built += 1

    # A prerequisite may point at a competency no role uses any more; keep definitions, they are harmless.
    fw["frameworkVersion"] = VERSION
    fw["status"] = "market_derived_unreviewed"
    fw["provenance"]["basis"] = ("Role requirements are derived from deduplicated real job descriptions (market profiles v1.5, "
                                 "intelligence/frameworks/market/): core skills are required, secondary skills supporting, top niche "
                                 "skills optional. Expected levels and competency definitions carry over from the hand-written draft.4 "
                                 "where it had them; new competencies are generated and marked for review.")
    fw["provenance"].setdefault("changes", []).append({"version": VERSION, "note": f"{built} roles rebuilt from market data; {len(added)} competencies added."})
    reg["note"] = reg["note"].replace("listed = offered CSE role without a framework yet (engine reports it as unsupported); ", "listed = offered without a framework yet (engine reports it as unsupported); ")

    (FW_DIR / "role_frameworks.json").write_text(json.dumps(fw, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    (FW_DIR / "career_roles.json").write_text(json.dumps(reg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"{VERSION}: {built} roles rebuilt, {len(added)} competencies added: {', '.join(added)}")


if __name__ == "__main__":
    main()
