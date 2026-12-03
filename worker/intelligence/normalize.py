"""Skill-mention normalisation for mentions that are NOT an exact catalogue alias (port of the benchmarked
JDS SKILLS/phase1/normalize_v2/normalizer.py, same thresholds).

Layers, first decisive one wins; every result says how it was decided:
  1. alias       exact catalogue alias (callers check this first; repeated here for completeness)
  2. ambiguous   bare ambiguous tokens ("go", "r", "c") and 1-2 character keys -> abstain (context rules decide upstream)
  3. short       3-4 character unknowns -> abstain (embeddings guess wildly on acronyms)
  4. fuzzy       one-edit typos of a catalogue alias/name (length-scaled ratio, unique best)        stdlib only
  5. embedding   bge-small nearest prototype (skill name + every alias), sim >= 0.88, margin >= 0.03, a shared content
                 word, not a pure word-order swap, not a documented confusable                       optional
Abstain = None: the caller keeps the mention as an unknown skill, which is how new skills are discovered.

Layer 5 runs unless WORKER_SKILL_EMBEDDINGS is "0", with the first backend available:
  - ONNX Runtime (production): bge-small-en-v1.5 exported to ONNX fp32 (cosine 1.000 vs the benchmarked model), in
    WORKER_BGE_DIR or worker/models/bge-small-en-v1.5 (scripts/fetch_bge.py, run by the Dockerfile). No torch:
    about +185 MB resident, so it fits the 512 MB worker.
  - sentence-transformers (requirements-ml.txt), for local experiments.
With neither, deterministic layers only.
Benchmark (leave-one-out, JDS SKILLS/phase1/normalize_v2/bench_results.json): typo 0.835 accuracy at 0.997 precision;
unseen alias variants 0.346 at 0.971; ambiguous tokens always abstain.
"""

from __future__ import annotations

import logging
import os
import re
from difflib import SequenceMatcher
from functools import lru_cache
from typing import Dict, List, Optional, Tuple

log = logging.getLogger("worker.normalize")

MODEL = "BAAI/bge-small-en-v1.5"
T_ACCEPT = 0.88
MARGIN = 0.03
AMBIGUOUS = {"c", "r", "go", "py", "js", "ts", "tf", "cv", "ml", "dl", "rl", "hcl", "dgl", "awq", "cv2", "s3", "ec2", "ai", "bi"}
# Wrong mappings the benchmark found with high similarity: (surface key, skill it must NOT become).
CONFUSABLE = {
    ("ml observability", "Observability"), ("llm observability", "Observability"), ("distributed tracing", "Distributed Training"),
    ("sentence transformers", "Hugging Face Transformers"), ("transformer", "Hugging Face Transformers"), ("gitlab ci", "Git"),
    ("pl sql", "PostgreSQL"), ("plsql", "PostgreSQL"), ("pl pgsql", "PostgreSQL"), ("ms sql", "SQL"), ("optimisation", "Inference Optimization"),
}
_STOP = {"and", "the", "for", "with", "of", "in", "on", "to", "a", "an", "data", "using", "based", "development", "tools", "tool"}


BGE_DIR = os.environ.get("WORKER_BGE_DIR") or os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "models", "bge-small-en-v1.5")


class OnnxEncoder:
    """bge-small via ONNX Runtime + tokenizers: CLS pooling, L2-normalised (what sentence-transformers does for bge).
    Same encode() signature as SentenceTransformer so the normaliser and its benchmark use either."""

    def __init__(self, model_dir: str):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer
        self.np = np
        self.tok = Tokenizer.from_file(os.path.join(model_dir, "tokenizer.json"))
        self.tok.enable_padding()
        self.tok.enable_truncation(max_length=64)  # skill mentions are a few words
        so = ort.SessionOptions()
        so.intra_op_num_threads = 1  # one small query at a time; keeps CPU and memory flat on a shared instance
        so.enable_cpu_mem_arena = False
        self.sess = ort.InferenceSession(os.path.join(model_dir, "model.onnx"), so, providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.sess.get_inputs()}

    def encode(self, texts, batch_size: int = 64, normalize_embeddings: bool = True, **_kw):
        np = self.np
        out = []
        for i in range(0, len(texts), batch_size):
            enc = self.tok.encode_batch(list(texts[i:i + batch_size]))
            ids = np.array([e.ids for e in enc], dtype=np.int64)
            feed = {"input_ids": ids, "attention_mask": np.array([e.attention_mask for e in enc], dtype=np.int64)}
            if "token_type_ids" in self.inputs:
                feed["token_type_ids"] = np.zeros_like(ids)
            h = self.sess.run(None, feed)[0][:, 0].astype(np.float32)
            out.append(h / np.linalg.norm(h, axis=1, keepdims=True) if normalize_embeddings else h)
        return np.vstack(out) if out else np.zeros((0, 384), dtype=np.float32)


def _load_encoder(device: str):
    """ONNX if the model files are present, else sentence-transformers; raises if neither is usable."""
    if os.path.exists(os.path.join(BGE_DIR, "model.onnx")):
        return OnnxEncoder(BGE_DIR), "onnx"
    from sentence_transformers import SentenceTransformer  # optional dependency (requirements-ml.txt)
    return SentenceTransformer(MODEL, device=device), "sentence-transformers"


def key(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9+#./ ]", " ", s.lower())).strip()


def _words(s: str) -> set:
    out = set()
    for w in re.findall(r"[a-z0-9+#]+", s.lower()):
        if len(w) >= 3 and w not in _STOP:
            out.add(re.sub(r"(ing|ed|es|s)$", "", w) if len(w) > 5 else w)
    return out


class Normaliser:
    def __init__(self, alias: Dict[str, str], use_embeddings: Optional[bool] = None, device: str = "cpu"):
        """alias: catalogue alias key -> canonical skill (canonical names are added as their own aliases)."""
        self.alias = {key(k): v for k, v in alias.items()}
        for c in set(alias.values()):
            self.alias.setdefault(key(c), c)
        self.forms = sorted(self.alias)
        self.by_first: Dict[str, List[str]] = {}
        for f in self.forms:
            self.by_first.setdefault(f[0], []).append(f)
        self.model = None
        self.backend = "none"
        want = os.environ.get("WORKER_SKILL_EMBEDDINGS", "1") != "0" if use_embeddings is None else use_embeddings
        if want:
            try:
                import numpy as np
                self.np = np
                self.model, self.backend = _load_encoder(device)
                self.canon = sorted(set(self.alias.values()))
                sid = {s: i for i, s in enumerate(self.canon)}
                # batch 16: the activations of a bigger batch stay resident after start-up (512 MB worker)
                self.mat = self.model.encode(self.forms, batch_size=16, normalize_embeddings=True, convert_to_numpy=True, show_progress_bar=False)
                self.form_sid = np.array([sid[self.alias[f]] for f in self.forms])
            except Exception as e:  # noqa: BLE001  not installed / no model: deterministic layers only
                log.info("skill embeddings off (%s): deterministic normalisation only", type(e).__name__)
                self.model = None
                self.backend = "none"

    @property
    def mode(self) -> str:
        return "deterministic+embedding" if self.model is not None else "deterministic"

    def _fuzzy(self, k: str) -> Tuple[Optional[str], float]:
        if len(k) < 5:
            return None, 0.0
        per_skill: Dict[str, float] = {}  # best ratio per SKILL: two spellings of one skill don't compete
        for p in self.by_first.get(k[0], ()):
            if abs(len(p) - len(k)) > 2:
                continue
            r = SequenceMatcher(None, k, p).ratio()
            s = self.alias[p]
            if r > per_skill.get(s, 0.0):
                per_skill[s] = r
        if not per_skill:
            return None, 0.0
        ranked = sorted(per_skill.items(), key=lambda x: -x[1])
        (skill, best_r), second = ranked[0], (ranked[1][1] if len(ranked) > 1 else 0.0)
        need = 0.86 if len(k) < 8 else 0.9
        if best_r >= need and best_r - second >= 0.05:
            return skill, best_r
        return None, 0.0

    @lru_cache(maxsize=20000)  # noqa: B019  one instance per process; mentions repeat across students
    def __call__(self, surface: str) -> Tuple[Optional[str], str, float]:
        k = key(surface)
        if not k:
            return None, "empty", 0.0
        if k in AMBIGUOUS or len(k) <= 2:
            return None, "ambiguous", 0.0
        if k in self.alias:
            return self.alias[k], "alias", 1.0
        if len(k) <= 4:
            return None, "short", 0.0
        sk, r = self._fuzzy(k)
        if sk:
            return sk, "fuzzy", round(r, 3)
        if self.model is None:
            return None, "unmapped", 0.0
        np = self.np
        row = self.model.encode([surface], normalize_embeddings=True, convert_to_numpy=True, show_progress_bar=False)[0] @ self.mat.T
        per = np.full(len(self.canon), -1.0)
        np.maximum.at(per, self.form_sid, row)
        top = np.argsort(-per)[:2]
        s1, s2 = float(per[top[0]]), float(per[top[1]])
        skill = self.canon[top[0]]
        best_form = self.forms[int(np.argmax(np.where(self.form_sid == top[0], row, -2.0)))]
        tokens, ptokens = k.split(), best_form.split()
        reordered = sorted(tokens) == sorted(ptokens) and tokens != ptokens
        if s1 >= T_ACCEPT and s1 - s2 >= MARGIN and (_words(surface) & _words(best_form)) and not reordered and (k, skill) not in CONFUSABLE:
            return skill, "embedding", round(s1, 3)
        return None, "abstain", round(s1, 3)


_INSTANCE: Optional[Normaliser] = None


def get_normaliser() -> Normaliser:
    """One per process, built from the catalogue's own aliases (never from unknown skills added at runtime)."""
    global _INSTANCE
    if _INSTANCE is None:
        from skills_catalog import CATALOG
        alias = {}
        for name, _kind, aliases, *_ in CATALOG:
            alias[name] = name
            for a in aliases:
                alias[a] = name
        _INSTANCE = Normaliser(alias)
        log.info("skill normaliser ready (%s via %s, %d catalogue forms)", _INSTANCE.mode, _INSTANCE.backend, len(_INSTANCE.forms))
    return _INSTANCE
