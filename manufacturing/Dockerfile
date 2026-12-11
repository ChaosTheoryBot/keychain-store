# Manufacturing worker — cheapest practical always-on host: Fly.io shared-cpu.
# Never bake secrets into the image. Pass SUPABASE_* at runtime.
FROM python:3.12-slim-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY pyproject.toml README.md ./
COPY src ./src

RUN pip install --no-cache-dir -e ".[worker]"

ENV WORKER_WORK_DIR=/tmp/keychain-mfg-work \
    PYTHONUNBUFFERED=1

# Default: durable poll loop. Override with `local` / `doctor` for debugging.
CMD ["python", "-m", "keychain_worker", "run"]
