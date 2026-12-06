"""CLI entry point: ``keychain-mfg``."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from keychain_manufacturing import __version__
from keychain_manufacturing.runner import run_job, run_plate_batch


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="keychain-mfg",
        description=(
            "Keychain manufacturing engine — artwork → geometry → STL/3MF + validation. "
            "Never marks output as print-ready; owner approval required."
        ),
    )
    p.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = p.add_subparsers(dest="command", required=True)

    run_p = sub.add_parser("run", help="Run a single JSON manufacturing job")
    run_p.add_argument("job", type=Path, help="Path to job JSON")
    run_p.add_argument(
        "-o",
        "--output",
        type=Path,
        required=True,
        help="Output directory for meshes + report",
    )

    batch_p = sub.add_parser("batch", help="Run multiple jobs and pack a plate")
    batch_p.add_argument("jobs", type=Path, help="JSON file: list of job objects")
    batch_p.add_argument("-o", "--output", type=Path, required=True)
    batch_p.add_argument("--plate-width", type=float, default=256.0)
    batch_p.add_argument("--plate-depth", type=float, default=256.0)

    val_p = sub.add_parser("validate-job", help="Parse and preflight a job JSON only")
    val_p.add_argument("job", type=Path)

    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "run":
        result = run_job(args.job, args.output)
        print(json.dumps({"job_id": result["job_id"], "status": result["status"], "print_ready": False}, indent=2))
        return 0 if result["status"] != "Failed" else 1

    if args.command == "batch":
        jobs = json.loads(Path(args.jobs).read_text(encoding="utf-8"))
        if not isinstance(jobs, list):
            print("batch input must be a JSON list of jobs", file=sys.stderr)
            return 2
        summary = run_plate_batch(
            jobs,
            args.output,
            plate_width_mm=args.plate_width,
            plate_depth_mm=args.plate_depth,
        )
        print(
            json.dumps(
                {
                    "placements": len(summary["placements"]),
                    "overflow": summary["overflow"],
                    "print_ready": False,
                },
                indent=2,
            )
        )
        return 0

    if args.command == "validate-job":
        from keychain_manufacturing.models import JobConfig
        from keychain_manufacturing.validate import config_preflight

        cfg = JobConfig.from_dict(json.loads(Path(args.job).read_text(encoding="utf-8")))
        errs = config_preflight(cfg)
        print(json.dumps({"job_id": cfg.job_id, "ok": not errs, "errors": errs}, indent=2))
        return 0 if not errs else 1

    parser.error(f"unknown command {args.command}")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
