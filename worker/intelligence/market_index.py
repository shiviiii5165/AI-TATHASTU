"""Compact index of the published market profiles, for the admin UI.

The profiles (frameworks/market/<role>.v<version>.json) are large and contain non-JSON numbers (Infinity), so the web
app cannot import them. This writes frameworks/market_index.json: per role, the latest version's sample sizes, data
quality and warnings, exactly as the profile states them. Nothing is computed or estimated here.

Regenerate after publishing profiles:  python -m worker.intelligence.market_index
A web unit test (src/lib/intelligence/market-index.test.ts) fails if the index and the profiles disagree.
"""

from __future__ import annotations

import json
from pathlib import Path

from worker.intelligence.market_gap import MARKET_DIR, _version_key

INDEX_PATH = MARKET_DIR.parent / "market_index.json"


def build_index() -> dict:
    roles = sorted({p.name.split(".v")[0] for p in MARKET_DIR.glob("*.v*.json")})
    out = []
    for role in roles:
        path = sorted(MARKET_DIR.glob(f"{role}.v*.json"), key=_version_key)[-1]
        p = json.loads(path.read_text(encoding="utf-8"))
        dq = p.get("dataQuality") or {}
        basis = p.get("basis") or {}
        mix = dq.get("sourceMix") or {}
        top = max(mix.items(), key=lambda kv: kv[1]) if mix else (None, None)
        out.append(
            {
                "role": p["role"],
                "roleLabel": p.get("roleLabel") or p["role"],
                "offered": p.get("offered", True) is not False,
                "published": p.get("published", True) is not False,
                "version": str(p.get("version")),
                "file": path.name,
                "generatedAt": p.get("generatedAt"),
                "jdsDeduped": basis.get("jdsDeduped"),
                "jdsProfile": basis.get("jdsProfile"),
                "companies": basis.get("companies"),
                "tier": dq.get("tier"),
                "topSource": top[0],
                "topSourceShare": top[1],
                "warnings": list(dq.get("warnings") or []),
                "timeSpan": dq.get("timeSpan"),
                "skills": len(p.get("skills") or []),
            }
        )
    return {"source": "worker/intelligence/frameworks/market", "roles": out}


def main() -> None:
    INDEX_PATH.write_text(json.dumps(build_index(), indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {INDEX_PATH}")


if __name__ == "__main__":
    main()
