#!/usr/bin/env bash
# Local dev runner: process a job JSON without Supabase, OR poll if configured.
# Usage:
#   ./scripts/run-worker-local.sh local path/to/job.json -o /tmp/out
#   ./scripts/run-worker-local.sh doctor
#   ./scripts/run-worker-local.sh run --once
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

export PYTHONPATH="${ROOT}/src${PYTHONPATH:+:$PYTHONPATH}"
export WORKER_WORK_DIR="${WORKER_WORK_DIR:-/tmp/keychain-mfg-work-local}"

if [[ -d "${ROOT}/.venv" ]]; then
  # shellcheck disable=SC1091
  source "${ROOT}/.venv/bin/activate"
fi

if [[ $# -eq 0 ]]; then
  echo "Usage: $0 local JOB.json -o OUTDIR | doctor | run [--once]" >&2
  exit 1
fi

exec python -m keychain_worker "$@"
