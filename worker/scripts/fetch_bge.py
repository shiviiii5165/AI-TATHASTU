"""Download the skill-normaliser embedding model (bge-small-en-v1.5, ONNX fp32) at a pinned revision and verify it.

    python scripts/fetch_bge.py [target_dir]      (default: worker/models/bge-small-en-v1.5)

Run by the Dockerfile at build time; run it once locally to turn the embedding layer on in development.
The ONNX export (Xenova/bge-small-en-v1.5) gives cosine 1.000 against BAAI/bge-small-en-v1.5 under
sentence-transformers, the model the normaliser was benchmarked with. The build fails on any hash mismatch.
"""

from __future__ import annotations

import hashlib
import os
import sys
import urllib.request

REPO = "Xenova/bge-small-en-v1.5"
REVISION = "ea104dacec62c0de699686887e3f920caeb4f3e3"
FILES = {  # remote path -> (local name, sha256, bytes)
    "tokenizer.json": ("tokenizer.json", "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66", 711396),
    "onnx/model.onnx": ("model.onnx", "828e1496d7fabb79cfa4dcd84fa38625c0d3d21da474a00f08db0f559940cf35", 133093490),
}
DEFAULT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "models", "bge-small-en-v1.5")


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    target = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_DIR
    os.makedirs(target, exist_ok=True)
    for remote, (name, digest, size) in FILES.items():
        path = os.path.join(target, name)
        if os.path.exists(path) and os.path.getsize(path) == size and sha256(path) == digest:
            print(f"ok (cached) {name}")
            continue
        url = f"https://huggingface.co/{REPO}/resolve/{REVISION}/{remote}"
        tmp = path + ".part"
        req = urllib.request.Request(url, headers={"User-Agent": "ai-tathastu-worker-build"})
        with urllib.request.urlopen(req, timeout=300) as r, open(tmp, "wb") as fh:  # noqa: S310  fixed https URL
            while chunk := r.read(1 << 20):
                fh.write(chunk)
        got = sha256(tmp)
        if got != digest:
            os.remove(tmp)
            sys.exit(f"sha256 mismatch for {name}: got {got}, expected {digest}")
        os.replace(tmp, path)
        print(f"ok {name} ({size:,} bytes)")


if __name__ == "__main__":
    main()
