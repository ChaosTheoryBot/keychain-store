#!/usr/bin/env bash
# Production-style entrypoint for the durable manufacturing job consumer.
# Requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY in the environment.
# Never invent or echo credentials.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ -z "${SUPABASE_URL:-${NEXT_PUBLIC_SUPABASE_URL:-}}" ]]; then
  echo "ERROR: SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) is not set." >&2
  exit 2
fi
if [[ -z "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
  echo "ERROR: SUPABASE_SERVICE_ROLE_KEY is not set. Do not invent credentials." >&2
  exit 2
fi

export PYTHONPATH="${ROOT}/src${PYTHONPATH:+:$PYTHONPATH}"

if [[ -d "${ROOT}/.venv" ]]; then
  # shellcheck disable=SC1091
  source "${ROOT}/.venv/bin/activate"
fi

exec python -m keychain_worker run "$@"
