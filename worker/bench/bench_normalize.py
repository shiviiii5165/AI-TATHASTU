"""Precision/coverage/latency of intelligence/normalize.py (the production normaliser) on the normalisation benchmark.

  python -m bench.bench_normalize [--no-embeddings]

Cases (nothing invented): leave-one-out catalogue aliases (the alias hidden from lookup, typo index and prototypes),
one-edit typos of catalogue forms, ambiguous tokens (must abstain), the discovery queue's unmapped terms (should mostly
abstain), and documented confusables. JD-surface cases need the JDS SKILLS AI-reference files and are skipped if absent.
Prints JSON. A wrong mapping is a mapping to a different catalogue skill; an abstention is never wrong for unknowns.
"""

from __future__ import annotations

import csv
import json
import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from intelligence.normalize import AMBIGUOUS, Normaliser, key  # noqa: E402
from skills_catalog import CATALOG  # noqa: E402

JDS = Path(__file__).resolve().parents[4] / "JDS SKILLS" / "phase1"


def typo(s: str, rnd: random.Random) -> str:
    i = rnd.randrange(1, len(s) - 1)
    op = rnd.choice(["del", "swap", "dup"])
    return s[:i] + s[i + 1:] if op == "del" else s[:i] + s[i + 1] + s[i] + s[i + 2:] if op == "swap" else s[:i] + s[i] + s[i:]


def main() -> None:
    use_emb = "--no-embeddings" not in sys.argv
    rnd = random.Random(13)
    alias = {}
    for name, _k, aliases, *_ in CATALOG:
        alias[name] = name
        for a in aliases:
            alias[a] = name
    t0 = time.time()
    n = Normaliser(alias, use_embeddings=use_emb)
    init_s = time.time() - t0
    canon_keys = {key(c) for c in set(alias.values())}

    def hidden(surface: str, hide: str):
        """Resolve with one catalogue form hidden everywhere (lookup, typo index, prototype row)."""
        saved = n.alias.pop(hide)
        bucket = n.by_first.get(hide[0], [])
        bucket.remove(hide)
        row = None
        if n.model is not None:
            i = n.forms.index(hide); row = n.mat[i].copy(); n.mat[i] = 0.0
        try:
            return Normaliser.__call__.__wrapped__(n, surface)  # bypass the cache
        finally:
            n.alias[hide] = saved; bucket.append(hide)
            if row is not None:
                n.mat[n.forms.index(hide)] = row

    call = lambda s: Normaliser.__call__.__wrapped__(n, s)  # noqa: E731
    cases = {"loo_alias": [(k, v, k) for k, v in n.alias.items() if len(k) >= 5 and k not in canon_keys]}
    forms = sorted({(f, n.alias[f]) for f in n.forms if len(f) >= 7}); rnd.shuffle(forms)
    cases["typo"] = [(t, v, None) for f, v in forms[:400] for t in [typo(f, rnd)] if key(t) not in n.alias]
    cases["ambiguous"] = [(a, None, None) for a in sorted(AMBIGUOUS)]
    q = JDS / "out" / "v1.3" / "discovery_queue.csv"
    if q.exists():
        cases["discovery_terms"] = [(r["surface"], None, None) for r in csv.DictReader(q.open(encoding="utf-8")) if key(r["surface"]) not in n.alias]
    cases["confusable"] = [(s, None, None) for s in ("speech to text", "ml observability", "distributed tracing", "sentence transformers", "gitlab ci", "ms sql")]

    res = {"mode": n.mode, "init_seconds": round(init_s, 2), "categories": {}}
    for cat, items in cases.items():
        t = time.time()
        preds = [(hidden(s, h) if h else call(s)) for s, _, h in items]
        ms = 1000 * (time.time() - t) / max(1, len(items))
        mapped = [(p[0], e, s) for (s, e, _), p in zip(items, preds) if p[0] is not None]
        correct = sum(p[0] == e for (s, e, _), p in zip(items, preds))
        r = {"n": len(items), "accuracy": round(correct / max(1, len(items)), 3), "coverage": round(len(mapped) / max(1, len(items)), 3),
             "ms_per_mention": round(ms, 3)}
        if cat in ("loo_alias", "typo"):
            r["precision_of_mapped"] = round(sum(p == e for p, e, _ in mapped) / len(mapped), 3) if mapped else None
        else:
            r["mapped_examples"] = [(s, p) for p, _, s in mapped][:15]
        res["categories"][cat] = r
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
