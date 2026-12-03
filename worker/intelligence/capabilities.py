"""Capability detection: skills a text DESCRIBES without naming ("load data from S3 into Snowflake nightly" -> Data
Pipelines). Released ONLY by the JDS SKILLS release pipeline (phase1/model_release/release_capability.py).

  model     the production skill-normaliser encoder (bge-small via ONNX, intelligence/normalize.py), frozen, plus one
            logistic head per capability; heads, thresholds and the release decision are in models/capability_heads.json
  sentences the same work-sentence mining the heads were trained on (copied from phase1/capability_v3/build.py; the
            release pipeline imports THIS module, so training and production cannot drift apart)
  release   a capability is live only if the manifest says the release gate passed AND it is listed as enabled; the
            gate is fixed (India JDs: F1 >= production reader + 5 points, 95% CI above 0, precision drop <= 2 points)
  use       results are pointers ("inferred", never a score or a claim): career_engine shows them as inferred skills

Kill switch: WORKER_CAPABILITIES=0. Without the manifest, the encoder or a passed gate, detect() returns [] and costs
nothing.
"""

from __future__ import annotations

import json
import logging
import os
import re
from functools import lru_cache
from typing import Any, Dict, List, Optional, Tuple

log = logging.getLogger("worker.capabilities")

HEADS_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "capability_heads.json")

# ── sentence mining: identical to phase1/capability_v3/build.py + capability_layer.sentences ──────────────────────
V = (r"(?:build|design|develop|implement|maintain|own|create|automate|run|operate|scale|write|ingest|transform|serve|"
     r"deploy|ship|monitor|track|measure|evaluate|validate|test|define|architect|lead|manage|integrate|orchestrate|"
     r"optimi[sz]e|improve|productioni[sz]e|operationali[sz]e|collaborate|work|drive|support|ensure|establish|set up|"
     r"setup|instrument|clean|prepare|curate|label|analy[sz]e|expose|migrate|model)")
WORK = re.compile(rf"^\W*(?:you(?:'ll| will)\s+|responsible for\s+|responsibilities\W*|will\s+|help\s+(?:us\s+)?|"
                  rf"be\s+responsible\s+for\s+)?{V}\w*\b|\byou(?:'ll| will)\s+\w+|\bresponsible for\b", re.I)
_SPLIT = re.compile(r"(?<=[.!?;:])\s+|\n+|\s[•·▪●\-–]\s")


def sentences(text: str) -> List[Tuple[int, int, str]]:
    out, pos = [], 0
    for part in _SPLIT.split(text or ""):
        i = text.find(part, pos)
        if i < 0:
            continue
        pos = i + len(part)
        s = part.strip()
        if 12 <= len(s) <= 600:
            out.append((i, i + len(part), s))
    return out


def is_list(sent: str) -> bool:
    words = sent.split()
    return sent.count(",") >= 4 and not WORK.search(sent) or (len(words) <= 8 and not WORK.search(sent))


def work_sentences(text: str) -> List[str]:
    """Sentences that describe work (what is done), not skill lists: the only input the heads were trained on."""
    return [s for _a, _b, s in sentences(text) if WORK.search(s) and not is_list(s) and len(s.split()) >= 6]


# ── release manifest + heads ────────────────────────────────────────────────────────────────────────────────────
@lru_cache(maxsize=1)
def _load() -> Optional[Dict[str, Any]]:
    if os.environ.get("WORKER_CAPABILITIES", "1") == "0" or not os.path.exists(HEADS_PATH):
        return None
    with open(HEADS_PATH, encoding="utf-8") as fh:
        art = json.load(fh)
    rel = art.get("release", {})
    live = [c for c in rel.get("enabled", []) if c in art.get("heads", {})]
    if not (rel.get("gate", {}).get("passed") and live):
        log.info("capability detection off: release gate %s", "not passed" if not rel.get("gate", {}).get("passed") else "passed, nothing enabled")
        return None
    from intelligence.normalize import get_normaliser
    norm = get_normaliser()
    if norm.backend != art.get("encoder", {}).get("backend") or norm.model is None:
        log.warning("capability detection off: heads were trained on encoder %s, worker has %s", art.get("encoder"), norm.backend)
        return None
    import numpy as np
    heads = {c: (np.asarray(art["heads"][c]["coef"], dtype=np.float32), float(art["heads"][c]["intercept"]),
                 float(art["heads"][c]["threshold"])) for c in live}
    log.info("capability detection on: %s (release %s)", ", ".join(live), rel.get("id"))
    return {"np": np, "encoder": norm.model, "heads": heads, "release": rel.get("id")}


def enabled() -> bool:
    return _load() is not None


def detect(text: str, exclude: Optional[set] = None) -> List[Dict[str, Any]]:
    """Capabilities the text describes (score >= the released threshold), best sentence each. [] when off."""
    st = _load()
    sents = work_sentences(text) if st else []
    if not sents:
        return []
    np = st["np"]
    X = st["encoder"].encode(sents, batch_size=16)
    out = []
    for cap, (w, b, thr) in st["heads"].items():
        if exclude and cap in exclude:
            continue
        p = 1.0 / (1.0 + np.exp(-(X @ w + b)))
        i = int(p.argmax())
        if p[i] >= thr:
            out.append({"capability": cap, "score": round(float(p[i]), 3), "sentence": sents[i], "release": st["release"]})
    return sorted(out, key=lambda r: -r["score"])
