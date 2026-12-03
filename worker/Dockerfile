# AI Tathastu worker: resume extraction, connector sync, compute_intelligence.
# Runs as a Render Web Service (free tier): server.py answers /health on
# $PORT and runs the queue loop in a background thread. Build context: worker/.
#
#   docker build -t ait-worker worker/
#   docker run --env-file .env.local ait-worker

# 3.12 on Debian bookworm: patch releases flow in on rebuild. Every dependency
# ships a manylinux wheel for it, so no compiler toolchain is installed.
FROM python:3.12-slim-bookworm

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    MALLOC_ARENA_MAX=2

# Tesseract (+ English data) for scanned PDFs and images. One layer, no
# recommends, apt lists removed.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-eng \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependencies first so code changes don't reinstall them. --only-binary
# fails the build instead of silently compiling from source.
COPY requirements.txt .
RUN pip install --only-binary=:all: -r requirements.txt

# Skill-normaliser embedding model (bge-small-en-v1.5, ONNX): pinned revision, sha256-verified; its own layer so
# code changes don't re-download it. The build fails on a hash mismatch.
COPY scripts/fetch_bge.py scripts/fetch_bge.py
RUN python scripts/fetch_bge.py /app/models/bge-small-en-v1.5

COPY . .

# Unprivileged runtime user; the worker writes nothing to disk.
RUN useradd --system --uid 10001 --no-create-home worker
USER 10001

# Sanity check at build time: imports resolve and tesseract is on PATH.
RUN python -c "import server, worker, fitz, docx, pytesseract, cryptography; import shutil; assert shutil.which('tesseract')"
# ...and the skill normaliser loads its embedding layer through ONNX (not silently deterministic-only).
RUN python -c "from intelligence.normalize import get_normaliser as g; n = g(); assert n.backend == 'onnx', n.backend; print(n.mode, n('postgress'), n('pytorch lightning'))"

# Render injects PORT (default 10000); 8000 is the local default.
ENV PORT=8000
EXPOSE 8000

# Exec form: python is PID 1 and receives SIGTERM directly, so the worker
# finishes its current job before Render stops the container.
CMD ["python", "server.py"]
