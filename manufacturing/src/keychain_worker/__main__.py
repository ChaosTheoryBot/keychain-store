"""python -m keychain_worker"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

from keychain_worker.config import load_config
from keychain_worker.consumer import create_consumer_from_env, process_local_job_file


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Durable manufacturing job consumer (Phase 5)."
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    run_p = sub.add_parser("run", help="Poll Supabase and process jobs forever")
    run_p.add_argument(
        "--once",
        action="store_true",
        help="Claim and process at most one job then exit",
    )

    local_p = sub.add_parser(
        "local",
        help="Run a job JSON file locally without Supabase (dev)",
    )
    local_p.add_argument("job_json", type=Path)
    local_p.add_argument("-o", "--output", type=Path, required=True)

    sub.add_parser("doctor", help="Check env configuration (no secrets printed)")

    args = parser.parse_args(argv)
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )

    if args.cmd == "doctor":
        cfg = load_config()
        print("configured=", cfg.configured)
        print("worker_id=", cfg.worker_id)
        print("poll_interval_seconds=", cfg.poll_interval_seconds)
        print("work_dir=", cfg.work_dir)
        print("production_bucket=", cfg.production_bucket)
        print("preview_bucket=", cfg.preview_bucket)
        print("supabase_url_set=", bool(cfg.supabase_url))
        print("service_role_key_set=", bool(cfg.supabase_service_role_key))
        if not cfg.configured:
            print(
                "NOT CONFIGURED: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY "
                "(never invent credentials).",
                file=sys.stderr,
            )
            return 2
        return 0

    if args.cmd == "local":
        result = process_local_job_file(args.job_json, args.output)
        print(result.get("status"), "print_ready=", result.get("print_ready"))
        return 0 if result.get("status") != "Failed" else 1

    if args.cmd == "run":
        consumer = create_consumer_from_env()
        if args.once:
            job = consumer.claim_one()
            if not job:
                print("No queued jobs")
                return 0
            outcome = consumer.process_claimed(job)
            print(outcome)
            return 0 if outcome.status != "failed" or outcome.retried else 1
        consumer.run_forever()
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
