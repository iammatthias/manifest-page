#!/usr/bin/env python3
"""Exercise the five factory scope/provider rejection checks in an isolated copy.

Run from the package with Python 3.10 or newer:
    python3 -B scripts/check_factory_scopes.py

The report records specification-validator behavior only. It never executes
application acceptance, a credential ceremony, or a production deployment.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import shutil
import sys
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True


def load_validator():
    specification = importlib.util.spec_from_file_location(
        "manifest_factory_scope_validator", ROOT / "scripts/validate_spec.py"
    )
    if specification is None or specification.loader is None:
        raise RuntimeError("Could not load the packaged specification validator")
    module = importlib.util.module_from_spec(specification)
    specification.loader.exec_module(module)
    return module


def source_artifacts(validator):
    paths = {
        Path(__file__).resolve(),
        ROOT / "scripts/validate_spec.py",
        ROOT / "requirements.json",
        ROOT / "tasks.json",
        ROOT / "factory/factory-policy.json",
        ROOT / "factory/qa-cases.json",
        ROOT / "policy.json",
        ROOT / "operations.json",
        ROOT / "print-export.operations.json",
    }
    paths.update(ROOT / name for name in validator.source_documents())
    paths.update(ROOT.rglob("*.schema.json"))
    return [
        {
            "path": path.relative_to(ROOT).as_posix(),
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "bytes": path.stat().st_size,
        }
        for path in sorted(paths, key=lambda value: value.relative_to(ROOT).as_posix())
    ]


def check():
    validator = load_validator()
    artifacts = source_artifacts(validator)
    with tempfile.TemporaryDirectory(prefix="manifest-factory-check-") as directory:
        snapshot = Path(directory) / "package"
        shutil.copytree(
            ROOT,
            snapshot,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )
        validator.ROOT = snapshot
        validator.refresh_index()
        baseline = validator.validate()
        report = {
            "kind": "factory-scope-and-provider-validator-check",
            "baseline": baseline,
            "mutations": [],
            "artifacts": artifacts,
            "traceabilityRefreshedInSnapshot": True,
            "applicationQAExecuted": False,
            "realProviderValidated": False,
        }

        def check_mutation(name, relative_path, change, expected):
            target = snapshot / relative_path
            previous = target.read_bytes()
            data = json.loads(previous)
            change(data)
            target.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
            try:
                result = validator.validate()
                matching = [
                    failure for failure in result["failures"] if expected in failure
                ]
                report["mutations"].append(
                    {
                        "name": name,
                        "rejected": result["status"] == "failed" and bool(matching),
                        "expected_diagnostic": expected,
                        "observed": matching,
                    }
                )
            finally:
                target.write_bytes(previous)

        check_mutation(
            "Core task cannot depend on optional export",
            "tasks.json",
            lambda data: next(task for task in data if task["id"] == "MP-T051")[
                "depends_on"
            ].append("MP-T058"),
            "Core task depends on optional export: MP-T051",
        )
        check_mutation(
            "Core gate cannot depend on optional gate",
            "factory/factory-policy.json",
            lambda data: next(gate for gate in data["gates"] if gate["id"] == "G5")[
                "prerequisite_gates"
            ].append("GX1"),
            "Core gate depends on optional gate: G5",
        )
        check_mutation(
            "Printer extension cannot depend on plotter task",
            "tasks.json",
            lambda data: next(task for task in data if task["id"] == "MP-T058")[
                "depends_on"
            ].append("MP-T061"),
            "Optional gate transitively depends on a sibling capability's tasks: GX1",
        )
        check_mutation(
            "Both real provider profiles remain required",
            "factory/factory-policy.json",
            lambda data: data["required_actor_profiles"].__setitem__(
                "both_required_for_core_completion", False
            ),
            "Actor ownership, approval policy and actual provider requirements were weakened",
        )
        check_mutation(
            "Real provider acceptance cannot become fixture-only",
            "factory/qa-cases.json",
            lambda data: next(case for case in data["cases"] if case["id"] == "MP-Q038").__setitem__(
                "physical_device_required", False
            ),
            "Actual provider profile verification cannot become a fixture-only check",
        )
        passed = baseline["status"] == "passed" and all(
            mutation["rejected"] for mutation in report["mutations"]
        )
        report["status"] = "passed" if passed else "failed"
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--report", type=Path, default=ROOT / "factory-scope-validation.json"
    )
    args = parser.parse_args()
    try:
        report = check()
    except (OSError, ValueError, KeyError, RuntimeError) as error:
        report = {
            "kind": "factory-scope-and-provider-validator-check",
            "status": "failed",
            "error": str(error),
            "applicationQAExecuted": False,
            "realProviderValidated": False,
        }
    args.report.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    summary = {
        "kind": report["kind"],
        "status": report["status"],
        "baseline": report.get("baseline"),
        "mutation_rejections": sum(
            mutation["rejected"] for mutation in report.get("mutations", [])
        ),
        "mutation_count": len(report.get("mutations", [])),
        "applicationQAExecuted": False,
        "realProviderValidated": False,
    }
    if "error" in report:
        summary["error"] = report["error"]
    print(json.dumps(summary, indent=2))
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
