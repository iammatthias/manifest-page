#!/usr/bin/env python3
"""Validate the specification package; optionally refresh its traceability index.

Usage: python3 scripts/validate_spec.py [--refresh-index] [--report PATH]
Requires jsonschema (also pinned in conformance/requirements.txt). No network access.
This checks specification consistency, never application implementation or release readiness.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import urldefrag, urljoin

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
DOCS = ("ARCHITECTURE.md", "API.md", "PRODUCT.md", "PROTOCOL.md", "CONTENT.md", "DATA.md", "QA-FACTORY.md")
OPTIONAL_DOCS = ("DRAFTS.md", "PRINT.md", "PRINT-EXPORT-EXTENSION.md", "HUMAN-AGENTS.md", "RSS-EXTENSION.md")
DEFINITION = re.compile(r"(?m)^(?:###\s+(MP-[A-Z0-9]+-\d{3})(?:\s+([^\n]+))?|\*\*(MP-[A-Z0-9]+-\d{3})\.\*\*([^\n]*))")

# Each explicit row is family:number(s) -> implementation/review task numbers / acceptance case numbers.
# Several requirements deliberately share one coherent implementation and acceptance journey.
MAPPING = """
ARC:1 3,18,27 / 6,10
ARC:2 2,3,4,47 / 2,20
ARC:3 4,5,47 / 2,3,4,21
ARC:4 19,22,27 / 6,7,10
ARC:5 3,8,35,41 / 1,4,16
ARC:6 34,35,48 / 19
ARC:7 13,24,31,41 / 16,17,22
ARC:8 13,24,25,28 / 5,12,21
ARC:9 16,29,42 / 5,23
ARC:10 14,23,32,42 / 9,21
ARC:11,12 25,28,42 / 12,21,22
ARC:13,14 17,18,19 / 6,14
ARC:15 19,21,27 / 13,14,16
ARC:16,17 20,30,33 / 7,10,18
SEC:1,5 6,7,9,11,12,40 / 2,3,4,15
SEC:2,3 19,27,41 / 14,16
SEC:4 35,41,50 / 14,16
SEC:6 8,9,27,43 / 1,4,10
SEC:7 10,25,32,43 / 1,12
SEC:8 31,34,41 / 16,22
SEC:9 21,27,41 / 13,14,15
SEC:10 1,34,41 / 14,19
AGT:1 34,35,48 / 19
AGT:2 18,29,33,37,45 / 6,18,20
AGT:3 4,35,36,48 / 19,20
AGT:4 11,36,37,48 / 16,19,20
AGT:5 22,23,37 / 7,8,20
AGT:6 48,49 / 19,20
AGT:7 39,43,44,49 / 6,7,8,10,11,12,20
OPS:1 3,35,50 / 4,17,19
OPS:2,3 13,31,32,42 / 5,12,17,21
OPS:4 3,40,41,47,49 / 14,16,23,24
OPS:5 1,43,44,49,50 / 17,19,24
OPS:6 32,34,41 / 16,19
API:1,2,3 2,4,15,16,37 / 2,15,20
API:4,6,17,19 4,36,37 / 16,20
API:5 25,42 / 12,21,22
API:7 26,28 / 11
API:8,9 22,23 / 7,9
API:10,11,12,13 8,22,23,43 / 7,8,9,15
API:14 24,26,28 / 3,11,22
API:15 11,12,24,32 / 10,14,15
API:16 4,5,47 / 2,4,21
API:18 24,36,47 / 2,10,20
API:20 39,47 / 7,8,9,11,20
API:21 25,28,42 / 12,21,22
API:22 13,16,28,32 / 5,12,21
API:23,24 22,23,26 / 7,8,11,15,22
API:25 4,11,24,32 / 10,15,20
API:26 10,14,32,42 / 9,12,21
API:27 4,15,16,28,29 / 5,11,20
API:28 11,21,22,23,37 / 7,8,9,15,20
API:29 4,15,16,22,23,26,47 / 7,9,11,20
API:30 22,23,29,37 / 7,8,20
API:31 24,26,27,28 / 10,11,15,22
API:32 16,21,29 / 6,9,13
API:33 11,12,16,24,27,29,37,41 / 25,26
PUB:1,2 8,9,15,29,43 / 1,4
PUB:3 15,29 / 1,7
PUB:4 20,30 / 7,10,18
PUB:5 10,29,43 / 1,4,12
PUB:6 25,32,43 / 12
PUB:7 22,29 / 7
PUB:8 23,29,43 / 8
PUB:9 14,23,32,42 / 9
PUB:10 23,24,44 / 15,22
EDT:1,12 13,16,29,42,44 / 5,17
EDT:2,3,4,5,6 17,18,19,44 / 6,18
EDT:7 20,22 / 7,10
EDT:8,9 21,44 / 13,15
EDT:10 22,23,39 / 7,9
EDT:11 12,22,23,24 / 15,22
RDR:1 11,12,27 / 10,15
RDR:2,3 9,24,27 / 4,10,14
RDR:4,5 27,30,33,45 / 10,18
RDR:6,10 24,27,32 / 10,11,12
RDR:7 19,27,41 / 14,16
RDR:8 24,28,42 / 10,11,21
RDR:9 24,44 / 22
CAT:1 7,23,26 / 3,7,11
CAT:2,3,7 26,28 / 11
CAT:4 22,24,26 / 7,11,22
CAT:5,6 13,28,32,42 / 11,21
DAT:1 3,13,25,28,41 / 12,16,22
DAT:2 13,14,23,42 / 5,9,21
DAT:3,4 25,42,43 / 12,21,22
DAT:5 28,42 / 12,21,22
DAT:6 13,16,32,42 / 5,12,21
DAT:7 13,16,28,32 / 5,12,21
DAT:8 31,32,43 / 17
DAT:9 11,24,31,35,41 / 16,22
A11Y:1,2,3,4 18,29,33,45 / 6,18
A11Y:5,6 29,30,33,44,45 / 6,18,22
A11Y:7,8 20,30,33,45 / 10,18
A11Y:9 18,33,37,45,48 / 18,19,20
PRO:1,2 1,3,8,13,35,41 / 1,4,16
PRO:3 19,27,41 / 14
PRO:4 7,22,23,24,26 / 3,7,11,22
PRO:5 6,8,15,30 / 1,2,10
PRO:6 24,26,28,32 / 10,11,16
PRO:10,11,12,13,14 2,5,6,11,40,47 / 2,15
PRO:20 6,24,26,32,40 / 2,9,11
PRO:30,31,32 8,9,10,40,43 / 1,4,12
PRO:40,41 5,7,40,47 / 3
PRO:50 11,12,24,44 / 10,15,22
PRO:60 14,22,23,42 / 7,8,9
PRO:70 9,11,12,24,40 / 2,3,4,10,15
PRO:80 19,27,41 / 14
PRO:81 21,27,41 / 13,14
PRO:82,83 31,35,41,50 / 16,17
PRO:84 27,29,34,40 / 4,10,19
CNT:1,2 17,18,19 / 6,14,18
CNT:3,4 19,27,41 / 14,16
CNT:5 21,27,41,44 / 13,14,15
CNT:6,7 20,30,33 / 7,10,18
CNT:8 20,22,29,30,44 / 6,7,18
LOC:1,2 13,15,29 / 1,5,7
LOC:3 14,22,23,26 / 7,8,9
LOC:4,5,6 25,28,42 / 12,15,21,22
LOC:7 10,25,32,43 / 1,12
LOC:8 13,16,28,32,42 / 5,12,21
LOC:9 13,31,42,47 / 17,21
FAC:1,2,3,4,5,6,7,8,9 38,49 / 24
FAC:10 38,49,50 / 24
QA:1 5,40,47 / 1,2,3,4
QA:2 39,44,49 / 5,6,7,8,9,10,11,12,20,22
QA:3 40,41,42 / 3,4,9,14,15,16,21
QA:4 43,44 / 1,4,6,12,22
QA:5 33,45 / 18
QA:6 12,46 / 15,23
QA:7 48,49 / 19,20
QA:8 38,49 / 24
QA:9 40,41,42,49 / 14,16,21,24
DRF:1 13,16,29,42 / 5,25
DRF:2 16,24,29,41,44 / 16,22,25,26
DRF:3,4 11,12,24,41 / 13,15,25,26
DRF:5 19,24,27,41 / 14,25,26
DRF:6 15,16,24,29,42 / 5,9,12,25,26
DRF:7 22,23,27,29,39,41 / 4,7,8,25,26
DRF:8 4,16,21,24,27,29,37,39,44 / 13,20,25,26
PRT:1 51,52,55,57 / 27,31
PRT:2 51,54,56,57 / 27,28,32
PRT:3 51,54,57 / 28,32
PRT:4,5,6 54,56,57 / 28,32
PRT:7 52,54,57 / 27,31
PRT:8,9 52,53,57 / 27,29
PRT:10 52,54,57 / 27,31
PRT:11,12 53,56,57 / 29,32
PRT:13,14 53,54,56,57 / 29,32
PRT:15 53,54,57 / 28,29,32
PRT:16 54,55,56,57 / 28,30
PRT:17 55,56,57 / 30,32
PRT:18 54,55,56,57 / 28,30,32
PRT:19 51,55,56,57 / 30,31
PRT:20 51,55,57 / 30,31
PRT:21 56,57 / 30,32
PRT:22,23 52,54,55,56,57 / 27,30,31
PRT:24 51,52,55,56,57 / 31
PRT:25 54,55,56,57 / 30,31
PRT:26 55,56,57 / 30,31
PRT:27 51,52,53,54,57 / 27,28,29,31
PRT:28 56,57 / 32
PEX:1 58,59,60,61 / 33,34,35,36
PEX:2 58 / 33
PEX:3 58 / 33
PEX:4 59 / 34
PEX:5 59 / 34,35
PEX:6 59,60,61 / 34,35,36
PEX:7 59,60 / 34,35
PEX:8 60 / 35
PEX:9 59,60,61 / 35,36
PEX:10 58,60 / 33,35
PEX:11 58,59,60 / 33,34,35
PEX:12 58,60,61 / 33,35,36
PEX:13 58,61 / 33,36
PEX:14 58,59,60,61 / 33,34,35,36
ACT:1 62,64 / 37,39
ACT:2 62,63 / 37,38
ACT:3,4 63 / 38
ACT:5 62,63 / 37,38
ACT:6 63,64 / 38,39
ACT:7 62,63 / 37,38
ACT:8 64 / 39
ACT:9 62,64 / 37,39
ACT:10 62,63 / 37,38
ACT:11,12,13 64 / 39
ACT:14 63,64 / 38,39
RSS:1,2,3,4 64 / 39
"""


def load(path):
    def unique_members(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"Duplicate JSON member in {path}: {key}")
            result[key] = value
        return result
    def invalid_constant(value):
        raise ValueError(f"Invalid JSON numeric constant in {path}: {value}")
    return json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=unique_members,
                      parse_constant=invalid_constant)


def dump(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def sha(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def mapping_table():
    out = {}
    for line in MAPPING.strip().splitlines():
        key, tasks, slash, cases = line.split()
        assert slash == "/"
        family, numbers = key.split(":")
        for number in numbers.split(","):
            out[f"MP-{family}-{int(number):03}"] = (
                [f"MP-T{int(x):03}" for x in tasks.split(",")],
                [f"MP-Q{int(x):03}" for x in cases.split(",")],
            )
    return out


def extract_requirements():
    """Repeatably extract full definition blocks, source locations, and digests."""
    definitions = []
    for filename in source_documents():
        text = (ROOT / filename).read_text(encoding="utf-8")
        matches = list(DEFINITION.finditer(text))
        for position, match in enumerate(matches):
            rid = match.group(1) or match.group(3)
            end = matches[position + 1].start() if position + 1 < len(matches) else len(text)
            # A following section heading ends the definition; subordinate Markdown
            # inside a heading-based requirement remains part of its contract.
            next_section = re.search(r"(?m)^#{1,3}\s", text[match.end():end])
            if next_section:
                end = match.end() + next_section.start()
            block = text[match.start():end].strip()
            title = (match.group(2) or (match.group(4) or "").strip().split(". ")[0]).strip()
            definitions.append({
                "id": rid, "title": title, "source_file": filename,
                "source_line": text.count("\n", 0, match.start()) + 1,
                "definition": block, "definition_sha256": sha(block),
            })
    return definitions


def source_documents():
    return list(DOCS) + [name for name in OPTIONAL_DOCS if (ROOT / name).exists()]


def release_scope(definition):
    policy = load(ROOT / "factory/factory-policy.json").get("scope_policy", {})
    prefixes = policy.get("optional_requirement_prefixes", [])
    return (policy.get("optional_scope", "print-export-extension")
            if any(definition["id"].startswith(prefix) for prefix in prefixes) else "core")


def map_requirement(definition, table):
    rid = definition["id"]
    if rid in table:
        return (*table[rid], "Explicit requirement-area mapping in validate_spec.py")
    # Late API clauses retain a relevant dependency area and receive an explicit
    # review flag. Unknown families fail instead of claiming accidental coverage.
    if rid.startswith("MP-API-"):
        text = definition["definition"].lower()
        rules = [
            (("signer-policy", "signercapabilities", "credentialowner", "approvalmode", "unattended", "agent-owned", "approval-required"), [62, 63, 64], [37, 38, 39]),
            (("rssenabled", "rss_enabled", "syndication", "rss policy"), [64], [39]),
            (("print.prepare", "print.preview", "print.proof", "print.open"), [51, 55, 56, 57], [30, 31]),
            (("unsigned draft", "draft-share", "draft share", "draft.export", "draft.inspect"), [11, 12, 16, 24, 27, 29, 41], [25, 26]),
            (("preview", "preparation", "frozen"), [22, 23, 29, 37], [7, 8, 20]),
            (("backup", "import", "export"), [24, 25, 28, 36], [12, 21, 22]),
            (("pagination", "cursor", "list"), [15, 16, 26, 28], [11, 20]),
            (("credential", "passkey", "authority"), [8, 9, 10, 43], [1, 4, 12]),
            (("cancel", "commit", "revision"), [14, 22, 23, 37], [7, 8, 9, 20]),
        ]
        for words, tasks, cases in rules:
            if any(word in text for word in words):
                return ([f"MP-T{x:03}" for x in tasks], [f"MP-Q{x:03}" for x in cases],
                        "Adaptive API area mapping; coordinator reviews before task readiness")
        return (["MP-T004", "MP-T037", "MP-T047"], ["MP-Q020"],
                "Portable API contract mapping; coordinator reviews before task readiness")
    raise ValueError(f"Requirement {rid} needs an explicit area mapping")


EXTRA_ACCEPTANCE = {
    "MP-T015": ["Implement project.list, publication.list, publisher.read and revision-bound local enumeration without UI access to storage internals; reject stale or foreign cursors."],
    "MP-T016": ["Implement draft.list, scoped draft.delete and session-only draft.restore; preserve immutable editions and use revision guards."],
    "MP-T022": ["Freeze and hash the complete DATA.md preparation binding, including outputFormat and null draft bindings for catalog-only preparation; expose the exact prepared preview through the local API."],
    "MP-T024": ["Support up to four ephemeral verified inspection sessions with local LRU eviction; pass session handles to catalog.list, reader.select and bundle.export without persisting a collection item, and return MISSING_CONTENT after eviction."],
    "MP-T025": ["Implement DATA.md JCS BackupEnvelope body/checksum and exact .manifest-project framing, 32 MiB expanded/40 MiB compressed caps, declared inventory limits, staged preview, checksum/revision-bound atomic apply, and explicit unencrypted-draft disclosure; exports contain no private passkey key."],
    "MP-T026": ["Implement catalog.prepare and catalog.publish for reordered selections of existing signed editions without creating an edition; bind settings, authority and snapshot head, and preserve full manifest semantics during sparse exports."],
    "MP-T028": ["Implement library.list, library.export/import, reader.preferences, explicit removal, and reachability-safe collection storage; collection backup contains public reader data and excludes author drafts."],
    "MP-T032": ["Expose project.selectBranch for authority, snapshot and publication-specific edition branches; accept only locally verified applicable heads, require explicit choice/revision, preserve all branches, and invalidate affected preparations."],
    "MP-T036": ["Deliver the working local CLI for inspect, verify, catalog, export and project validation using files/stdin, JSON output and stable exit statuses; full URLs remain decoder data and private fragments never enter remote tools."],
    "MP-T048": ["Capture authorized is-agentic baseline and candidate reports, exact build/source/timestamp/report URL and raw check evidence; produce per-check deltas and individually reviewed expiring applicability exemptions, with unavailable reports recorded as blocked."],
}


def refresh_index():
    previous_index = ROOT / "requirements.json"
    if previous_index.exists():
        previous = load(previous_index)["requirements"]
        if any(r.get("acceptance_status") != "not_run" or r.get("evidence") for r in previous):
            raise ValueError("Refresh refused: requirement execution evidence exists; reconcile executed evidence explicitly instead of regenerating the planning index")
    definitions = extract_requirements()
    if len({r["id"] for r in definitions}) != len(definitions):
        raise ValueError("Duplicate requirement definitions; resolve before refresh")
    existing_tasks = ROOT / "tasks.json"
    seed = existing_tasks if existing_tasks.exists() else ROOT.parent / "work/tasks-draft.json"
    tasks = load(seed)
    if isinstance(tasks, dict):
        tasks = tasks["tasks"]
    cases_document = load(ROOT / "factory/qa-cases.json")
    cases = cases_document["cases"]
    if any(t.get("state") != "planned" or t.get("evidence") for t in tasks):
        raise ValueError("Refresh refused: task execution has started; this command regenerates an unexecuted specification plan")
    if any(q.get("execution_status") != "not_run" or q.get("evidence") for q in cases):
        raise ValueError("Refresh refused: acceptance execution exists; preserve and reconcile its evidence explicitly")
    table = mapping_table()
    requirements = []
    for definition in definitions:
        task_ids, qa_ids, rationale = map_requirement(definition, table)
        requirements.append({**definition, "status": "specified", "release_scope": release_scope(definition), "task_ids": task_ids,
                             "qa_ids": qa_ids, "coverage_rationale": rationale,
                             "acceptance_status": "not_run", "evidence": []})
    for task in tasks:
        task["requirement_ids"] = sorted(r["id"] for r in requirements if task["id"] in r["task_ids"])
        task["acceptance_case_ids"] = sorted({q for r in requirements if task["id"] in r["task_ids"] for q in r["qa_ids"]})
        task["tests"] = [test for test in task["tests"] if not re.fullmatch(
            r"MP-Q\d{3}: execute the mapped requirement checks at the applicable test level; retain independent execution evidence\.", test)]
        for extra in EXTRA_ACCEPTANCE.get(task["id"], []):
            if extra not in task["acceptance"]:
                task["acceptance"].append(extra)
    for case in cases:
        case["requirement_ids"] = sorted(r["id"] for r in requirements if case["id"] in r["qa_ids"])
        case["task_ids"] = sorted(set(case["task_ids"]) | {t for r in requirements if case["id"] in r["qa_ids"] for t in r["task_ids"]})
    if (ROOT / "DRAFTS.md").exists():
        draft_acceptance = {
            "MP-T011": "Implement the distinct unsigned DraftShare codec with draft:true and kind:draft; preserve canonical framing and reject cross-decoding as a signed bundle.",
            "MP-T012": "Apply DRAFTS.md size, asset, decoding, URL and resource limits independently of trust labels; unsigned input remains untrusted.",
            "MP-T016": "Keep draft persistence local by default and expose explicit opt-in draft-share export/import with collision-safe local IDs and revision checks.",
            "MP-T024": "Inspect, export and stage draft imports through the distinct draft contract; preview before apply and never admit drafts to verified published-content storage.",
            "MP-T027": "Render /draft#d= payloads through bounded inert preview with an enduring Unsigned draft label; lazy-load its Markdown compiler separately and meet the 150 KiB gzip draft-preview JavaScript budget alongside the 100 KiB signed-reader budget.",
            "MP-T029": "Provide explicit draft-share controls and studio/import#d import preview; share only selected draft content/settings/assets and preserve existing work.",
            "MP-T039": "Cover unsigned draft share, fresh-reader preview, explicit studio import and subsequent user-verified publication as separate trust transitions.",
            "MP-T041": "Attack draft/published type confusion, unsafe draft Markdown/media, misleading signature labels, draft fragment leakage and automatic import side effects.",
            "MP-T044": "Verify draft URL/file share and explicit import round trips on the recorded mobile/browser matrix, including oversized and truncated links.",
        }
        for task in tasks:
            extra = draft_acceptance.get(task["id"])
            if extra and extra not in task["acceptance"]:
                task["acceptance"].append(extra)
    index = {"schema_version": "1.0.0", "status": "specified", "scope": "Specification traceability; application acceptance remains unexecuted",
             "source_documents": source_documents(), "requirement_count": len(requirements),
             "requirements": requirements}
    dump(ROOT / "requirements.json", index)
    dump(ROOT / "tasks.json", tasks)
    dump(ROOT / "factory/qa-cases.json", cases_document)


class Checks:
    def __init__(self):
        self.count = 0
        self.failures = []

    def check(self, value, message):
        self.count += 1
        if not value:
            self.failures.append(message)


def walk(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child)


def pointer(document, fragment):
    if not fragment:
        return document
    if not fragment.startswith("/"):
        raise ValueError(f"Unsupported non-pointer schema fragment: {fragment}")
    for segment in fragment[1:].split("/"):
        segment = segment.replace("~1", "/").replace("~0", "~")
        document = document[int(segment)] if isinstance(document, list) else document[segment]
    return document


def validate():
    c = Checks()
    schema_paths = sorted(ROOT.rglob("*.schema.json"))
    schemas = {}
    for path in schema_paths:
        schema = load(path)
        try:
            Draft202012Validator.check_schema(schema)
            c.check(True, "schema")
        except Exception as exc:
            c.check(False, f"Invalid schema {path.relative_to(ROOT)}: {exc}")
        sid = schema.get("$id", str(path))
        c.check(sid not in schemas or schemas[sid] == schema, f"Conflicting schema ID {sid}")
        schemas[sid] = schema
    for sid, schema in schemas.items():
        for node in walk(schema):
            if "$ref" not in node:
                continue
            base, fragment = urldefrag(node["$ref"])
            try:
                pointer(schemas[urljoin(sid, base)] if base else schema, fragment)
                c.check(True, "local reference")
            except (KeyError, ValueError, IndexError) as exc:
                c.check(False, f"Unresolved local schema ref {sid}: {node['$ref']} ({exc})")
    c.check((ROOT / "schemas/protocol.schema.json").read_bytes() == (ROOT / "conformance/protocol.schema.json").read_bytes(), "Protocol schema copies differ")
    index = load(ROOT / "requirements.json")
    requirements = index["requirements"]
    actual = extract_requirements()
    expected = {r["id"]: r for r in actual}
    indexed = {r["id"]: r for r in requirements}
    marker_ids = []
    for filename in source_documents():
        source = (ROOT / filename).read_text(encoding="utf-8")
        marker_ids.extend(re.findall(r"(?m)^(?:###\s+|\*\*)(MP-[A-Za-z0-9-]+)(?=\s|\.\*\*)", source))
    c.check(sorted(marker_ids) == sorted(r["id"] for r in actual), "Requirement definition parser omitted or duplicated a canonical marker")
    c.check(len(expected) == len(actual), "Duplicate document requirement definitions")
    c.check(len(indexed) == len(requirements), "Duplicate indexed requirements")
    c.check(set(expected) == set(indexed), "Requirement index differs from documents; use --refresh-index")
    c.check(index["requirement_count"] == len(requirements), "Incorrect requirement_count")
    tasks = load(ROOT / "tasks.json")
    cases_document = load(ROOT / "factory/qa-cases.json")
    cases = cases_document["cases"]
    factory = load(ROOT / "factory/factory-policy.json")
    scope_policy = factory.get("scope_policy", {})
    core_tasks = set(scope_policy.get("core_task_ids", []))
    optional_tasks = set(scope_policy.get("optional_task_ids", []))
    core_cases = set(scope_policy.get("core_case_ids", []))
    optional_cases = set(scope_policy.get("optional_case_ids", []))
    core_gates = set(scope_policy.get("core_gate_ids", []))
    optional_gates = set(scope_policy.get("optional_gate_ids", []))
    optional_scope = scope_policy.get("optional_scope", "print-export-extension")
    valid_scopes = {"core", optional_scope}
    allowed_levels = set(load(ROOT / "factory/evidence.schema.json")["properties"]["test_levels"]["items"]["enum"])
    by_task, by_case = {t["id"]: t for t in tasks}, {q["id"]: q for q in cases}
    c.check(len(by_task) == len(tasks), "Duplicate task IDs")
    c.check(len(by_case) == len(cases), "Duplicate acceptance case IDs")
    c.check(cases_document["case_count"] == len(cases), "Incorrect acceptance case_count")
    for key in ("core_task_ids", "optional_task_ids", "core_case_ids", "optional_case_ids", "core_gate_ids", "optional_gate_ids"):
        values = scope_policy.get(key, [])
        c.check(len(values) == len(set(values)), f"Duplicate factory scope inventory entries: {key}")
    c.check(not (core_tasks & optional_tasks) and set(by_task) == core_tasks | optional_tasks,
            "Core/optional task inventories overlap or differ from the backlog")
    c.check(not (core_cases & optional_cases) and set(by_case) == core_cases | optional_cases,
            "Core/optional acceptance inventories overlap or differ from the QA plan")
    c.check({f"MP-T{x:03}" for x in range(1, 51)} <= core_tasks, "Original task IDs must remain in the core inventory")
    original_case_count = 26 if (ROOT / "DRAFTS.md").exists() else 24
    c.check({f"MP-Q{x:03}" for x in range(1, original_case_count + 1)} <= core_cases,
            "Original acceptance case IDs must remain in the core inventory")
    c.check(scope_policy.get("default_task_scope") == "core", "Existing task scope must default to core")
    c.check(scope_policy.get("core_feature_completion_gate") == "G5" and scope_policy.get("core_deployment_gate") == "G6",
            "Core feature/deployment completion gates changed")
    c.check(scope_policy.get("core_depends_on_optional") is False
            and scope_policy.get("unselected_or_blocked_optional_work_blocks_core") is False
            and scope_policy.get("optional_gates_independent") is True,
            "Optional export scope must not block core completion or its sibling capability")
    task_validator = Draft202012Validator(load(ROOT / "factory/task.schema.json"))
    for task in tasks:
        errors = list(task_validator.iter_errors(task))
        c.check(not errors, f"Task schema {task['id']}: {[e.message for e in errors]}")
        task_scope = task.get("release_scope", "core")
        c.check(task_scope in valid_scopes, f"Unknown task release scope: {task['id']}")
        c.check((task_scope == "core") == (task["id"] in core_tasks), f"Task scope/inventory mismatch: {task['id']}")
        c.check(task["state"] == "planned" and task["evidence"] == [], f"Spec backlog claims execution: {task['id']}")
        c.check(task["current_owner_run"] is None and task["reviewer_run"] is None and task["base_commit"] is None, f"Spec backlog fabricates runtime references: {task['id']}")
        c.check(bool(task["requirement_ids"]), f"Task lacks requirement coverage: {task['id']}")
        c.check(set(task["depends_on"]) <= set(by_task), f"Unknown dependency: {task['id']}")
        c.check(task["id"] not in task["depends_on"], f"Self dependency: {task['id']}")
        if task_scope == "core":
            c.check(not (set(task["depends_on"]) & optional_tasks), f"Core task depends on optional export: {task['id']}")
            c.check(not (set(task["acceptance_case_ids"]) & optional_cases), f"Core task requires optional acceptance: {task['id']}")
        reverse = {r["id"] for r in requirements if task["id"] in r["task_ids"]}
        c.check(set(task["requirement_ids"]) == reverse, f"Task reverse requirements differ: {task['id']}")
        contributed_cases = {q for r in requirements if task["id"] in r["task_ids"] for q in r["qa_ids"]}
        c.check(set(task["acceptance_case_ids"]) == contributed_cases, f"Task acceptance contributions differ: {task['id']}")
        c.check(set(task["acceptance_case_ids"]) <= set(by_case), f"Unknown task acceptance contribution: {task['id']}")
        test_cases = {qid for test in task["tests"] for qid in re.findall(r"MP-Q\d{3}", test)}
        c.check(test_cases <= set(by_case), f"Task refers to unknown QA case: {task['id']}")
        if task_scope == "core":
            c.check(not (test_cases & optional_cases), f"Core task-local checks require optional export: {task['id']}")
        c.check(all(task["id"] in by_case[qid]["task_ids"] for qid in test_cases if qid in by_case), f"QA reverse task references differ: {task['id']}")
    visiting, visited = set(), set()
    def visit(tid):
        if tid in visiting:
            raise ValueError(f"Cycle at {tid}")
        if tid in visited:
            return
        visiting.add(tid)
        for dependency in by_task[tid]["depends_on"]:
            visit(dependency)
        visiting.remove(tid)
        visited.add(tid)
    try:
        for tid in by_task:
            visit(tid)
        c.check(True, "DAG")
    except (ValueError, KeyError) as exc:
        c.check(False, str(exc))
    for req in requirements:
        rid = req["id"]
        expected_scope = release_scope(req)
        c.check(req.get("release_scope", "core") == expected_scope, f"Requirement release scope differs: {rid}")
        scoped_tasks, scoped_cases = (core_tasks, core_cases) if expected_scope == "core" else (optional_tasks, optional_cases)
        c.check(bool(req["task_ids"]) and set(req["task_ids"]) <= set(by_task), f"Requirement task coverage: {rid}")
        c.check(bool(req["qa_ids"]) and set(req["qa_ids"]) <= set(by_case), f"Requirement QA coverage: {rid}")
        c.check(set(req["task_ids"]) <= scoped_tasks and set(req["qa_ids"]) <= scoped_cases,
                f"Requirement crosses core/optional completion scopes: {rid}")
        c.check(req["acceptance_status"] == "not_run" and req["evidence"] == [], f"Spec index claims application acceptance: {rid}")
        if rid in expected:
            for field in ("definition", "definition_sha256", "source_file", "source_line"):
                c.check(req[field] == expected[rid][field], f"Stale requirement {rid}.{field}; use --refresh-index")
    for case in cases:
        qid = case["id"]
        case_scope = case.get("release_scope", "core")
        c.check(case_scope in valid_scopes, f"Unknown QA release scope: {qid}")
        c.check((case_scope == "core") == (qid in core_cases), f"QA scope/inventory mismatch: {qid}")
        c.check(case["execution_status"] == "not_run" and case["evidence"] == [], f"QA plan claims execution: {qid}")
        c.check(set(case["requirement_ids"]) == {r["id"] for r in requirements if qid in r["qa_ids"]}, f"QA reverse requirements differ: {qid}")
        c.check(set(case["task_ids"]) <= set(by_task), f"Unknown QA task reference: {qid}")
        c.check(set(case["test_levels"]) <= allowed_levels, f"QA test levels cannot be represented in evidence: {qid}")
        c.check([s["step"] for s in case["steps"]] == list(range(1, len(case["steps"]) + 1)), f"QA step sequence: {qid}")
        if case_scope == "core":
            c.check(not (set(case["task_ids"]) & optional_tasks) and not (set(case["gates"]) & optional_gates),
                    f"Core QA depends on optional export: {qid}")
    gate_ids = {g["id"] for g in factory["gates"]}
    c.check(len(gate_ids) == len(factory["gates"]), "Duplicate factory gate IDs")
    c.check(not (core_gates & optional_gates) and gate_ids == core_gates | optional_gates,
            "Core/optional gate inventories overlap or differ from factory gates")
    c.check(core_gates == {f"G{x}" for x in range(7)}, "Core gates must remain G0 through G6")
    for case in cases:
        c.check(set(case["gates"]) <= gate_ids, f"Unknown QA gate: {case['id']}")
    for gate in factory["gates"]:
        gate_scope = gate.get("release_scope", "core")
        c.check(gate_scope in valid_scopes, f"Unknown gate release scope: {gate['id']}")
        c.check((gate_scope == "core") == (gate["id"] in core_gates), f"Gate scope/inventory mismatch: {gate['id']}")
        c.check(set(gate["task_ids"]) <= set(by_task), f"Unknown gate task: {gate['id']}")
        c.check(set(gate["required_cases"]) <= set(by_case), f"Unknown gate case: {gate['id']}")
        c.check(set(gate["prerequisite_gates"]) <= gate_ids, f"Unknown predecessor gate: {gate['id']}")
        c.check(gate["id"] not in gate["prerequisite_gates"], f"Gate depends on itself: {gate['id']}")
        if gate_scope == "core":
            c.check(set(gate["task_ids"]) <= core_tasks and set(gate["required_cases"]) <= core_cases,
                    f"Core gate requires optional export work: {gate['id']}")
            c.check(set(gate["prerequisite_gates"]) <= core_gates, f"Core gate depends on optional gate: {gate['id']}")
        else:
            c.check(set(gate["task_ids"]) <= optional_tasks and set(gate["required_cases"]) <= optional_cases,
                    f"Optional gate work must remain in its declared extension scope: {gate['id']}")
            c.check(set(gate["prerequisite_gates"]) <= core_gates,
                    f"Optional gate depends on a sibling optional gate: {gate['id']}")
    gates = {g["id"]: g for g in factory["gates"]}
    pending, finished = set(), set()
    def visit_gate(gid):
        if gid in pending:
            raise ValueError(f"Gate dependency cycle at {gid}")
        if gid in finished:
            return
        pending.add(gid)
        for prerequisite in gates[gid]["prerequisite_gates"]:
            visit_gate(prerequisite)
        pending.remove(gid)
        finished.add(gid)
    try:
        for gid in gates:
            visit_gate(gid)
        c.check(True, "Gate DAG")
    except (ValueError, KeyError) as exc:
        c.check(False, str(exc))
    for gid in optional_gates:
        if gid not in gates:
            continue
        owned_optional_tasks = set(gates[gid]["task_ids"])
        dependency_closure, remaining = set(), list(owned_optional_tasks)
        while remaining:
            tid = remaining.pop()
            if tid in dependency_closure or tid not in by_task:
                continue
            dependency_closure.add(tid)
            remaining.extend(by_task[tid]["depends_on"])
        c.check((dependency_closure & optional_tasks) <= owned_optional_tasks,
                f"Optional gate transitively depends on a sibling capability's tasks: {gid}")
    validate_operations(c)
    validate_limits(c)
    validate_print_contracts(c)
    validate_actor_and_rss_contracts(c, factory, by_task, by_case)
    return {"kind": "specification-consistency", "status": "passed" if not c.failures else "failed",
            "checks": c.count, "failure_count": len(c.failures), "failures": c.failures,
            "requirements": len(requirements), "tasks": len(tasks), "qa_cases": len(cases),
            "core_tasks": len(core_tasks), "optional_tasks": len(optional_tasks),
            "core_qa_cases": len(core_cases), "optional_qa_cases": len(optional_cases),
            "schemas": len(schema_paths), "operations": len(load(ROOT / "operations.json")["operations"]),
            "optional_operations": len(load(ROOT / "print-export.operations.json")["operations"]) if (ROOT / "print-export.operations.json").exists() else 0,
            "applicationQAExecuted": False, "realPasskeyCeremonyValidated": False,
            "releaseApproved": False}


def validate_operations(c):
    catalog = load(ROOT / "operations.json")["operations"]
    names = [op["name"] for op in catalog]
    api = load(ROOT / "schemas/api.schema.json")
    defs = api["$defs"]
    documented = set(re.findall(r"(?m)^\|\s*`?([a-z][A-Za-z]*\.[A-Za-z]+)`?\s*\|", (ROOT / "API.md").read_text()))
    c.check(len(names) == len(set(names)), "Duplicate machine operations")
    c.check(set(names) == documented, f"Operation table/catalog mismatch: {sorted(set(names) ^ documented)}")
    request_defs = {name for name in defs if name.endswith("_Request")}
    c.check(request_defs == {name.replace(".", "_") + "_Request" for name in names}, "API request schemas differ from operation catalog")
    response_defs = {name for name in defs if name.endswith("_Response")}
    c.check(response_defs == {name.replace(".", "_") + "_Response" for name in names}, "API response schemas differ from operation catalog")
    root_request_refs = [branch.get("$ref") for branch in api.get("oneOf", [])]
    c.check(len(root_request_refs) == len(request_defs) and set(root_request_refs) == {"#/$defs/" + name for name in request_defs}, "API root request union has missing, duplicate or unrelated branches")
    for op in catalog:
        stem = op["name"].replace(".", "_")
        for direction in ("request", "response"):
            target = stem + "_" + direction.capitalize()
            c.check(op[direction + "Schema"] == api["$id"] + "#/$defs/" + target, f"Wrong operation schema URL: {op['name']}/{direction}")
            c.check(target in defs, f"Missing operation schema: {target}")
        request = defs[stem + "_Request"]
        c.check(request.get("additionalProperties") is False, f"Open request root: {op['name']}")
        c.check(request["properties"]["operation"]["const"] == op["name"], f"Request operation discriminator differs: {op['name']}")
        c.check(request["properties"]["apiVersion"] == {"const": 1}, f"Request API version discriminator differs: {op['name']}")
        branches = defs[stem + "_Response"].get("oneOf", [])
        c.check(len(branches) == 2, f"Response must have success and failure branches: {op['name']}")
        for success in (True, False):
            matched = [branch for branch in branches if branch.get("properties", {}).get("ok", {}).get("const") is success]
            c.check(len(matched) == 1, f"Response result discriminator missing/duplicate: {op['name']}:{success}")
            if len(matched) != 1:
                continue
            branch = matched[0]
            props = branch["properties"]
            c.check(branch.get("additionalProperties") is False, f"Open response branch: {op['name']}:{success}")
            c.check(props.get("operation") == {"const": op["name"]} and props.get("apiVersion") == {"const": 1}, f"Response operation/version discriminator differs: {op['name']}:{success}")
            expected_payload = "data" if success else "error"
            c.check(set(branch.get("required", [])) == {"apiVersion", "operation", "requestId", "ok", expected_payload}, f"Response branch fields differ: {op['name']}:{success}")
        c.check(bool(op["surfaces"]) and set(op["surfaces"]) <= {"reader", "studio", "cli"}, f"Invalid operation surfaces: {op['name']}")
        interaction = "signer-policy" if op["requiresPasskey"] else ("browser-activation" if op["requiresUserGesture"] else "none")
        c.check(op.get("interactionRequirement") == interaction, f"Operation interaction policy differs: {op['name']}")
        c.check(not op["requiresPasskey"] or (op["requiresUserGesture"] is False and op["surfaces"] == ["studio"]),
                f"Passkey operation must retain studio origin and resolve interaction through signer policy: {op['name']}")


def validate_print_contracts(c):
    if not (ROOT / "schemas/print.schema.json").exists():
        return
    policy = load(ROOT / "policy.json")
    print_policy = policy.get("print", {})
    export_policy = policy.get("printExport", {})
    print_defs = load(ROOT / "schemas/print.schema.json")["$defs"]
    api_defs = load(ROOT / "schemas/api.schema.json")["$defs"]
    export_schema = load(ROOT / "schemas/print-export.schema.json")
    export_defs = export_schema["$defs"]
    comparisons = [
        (print_policy, "logicalPages", print_defs, "LogicalPage/properties/pageNumber/maximum"),
        (print_policy, "bookletPages", print_defs, "ProofSettings/allOf/1/then/properties/logicalPages/maximum"),
        (print_policy, "previewPageLimit", api_defs, "print_preview_Params/properties/limit/maximum"),
        (print_policy, "previewPageLimit", print_defs, "Preview/properties/sheetSides/maxItems"),
        (print_policy, "planBytes", print_defs, "Metrics/properties/planBytes/maximum"),
        (print_policy, "previewRasterBytes", print_defs, "Metrics/properties/previewRasterBytes/maximum"),
        (print_policy, "glyphs", print_defs, "Metrics/properties/glyphs/maximum"),
        (print_policy, "glyphs", print_defs, "GlyphRun/properties/glyphs/maxItems"),
        (print_policy, "imageOccurrences", print_defs, "PrintRecipe/properties/imagePlacements/maxItems"),
        (print_policy, "layoutCandidates", print_defs, "Metrics/properties/layoutCandidates/maximum"),
        (export_policy, "pdfBytes", export_defs, "PdfFile/properties/byteLength/maximum"),
        (export_policy, "svgTotalBytes", export_defs, "SvgExport/properties/totalByteLength/maximum"),
        (export_policy, "svgFiles", export_defs, "SvgExport/properties/files/maxItems"),
        (export_policy, "pens", export_defs, "PlotterRecipe/properties/pens/maxItems"),
        (export_policy, "penWidthMinUm", export_defs, "Pen/properties/widthUm/minimum"),
        (export_policy, "penWidthMaxUm", export_defs, "Pen/properties/widthUm/maximum"),
        (export_policy, "plotMarks", export_defs, "PlotterMetrics/properties/marks/maximum"),
        (export_policy, "plotSegments", export_defs, "PlotterMetrics/properties/segments/maximum"),
        (export_policy, "plotSampleCells", export_defs, "PlotterMetrics/properties/sampleCells/maximum"),
    ]
    for source, key, defs, path in comparisons:
        try:
            c.check(pointer(defs, "/" + path) == source[key], f"Print policy/schema mismatch: {key} at {path}")
        except (KeyError, IndexError, ValueError):
            c.check(False, f"Print policy bound path missing: {key} at {path}")
    for definition, key in (("PdfFile", "pdfBytes"), ("SvgFile", "svgTotalBytes")):
        c.check(export_defs[definition]["properties"]["bytes"]["maxLength"] == (export_policy[key] * 4 + 2) // 3,
                f"Export Base64url encoded bound differs: {definition}")
    core_operations = {op["name"] for op in load(ROOT / "operations.json")["operations"]}
    c.check({"print.prepare", "print.preview", "print.proof", "print.open"} <= core_operations,
            "Core print operation inventory incomplete")
    extension = load(ROOT / "print-export.operations.json")
    operations = extension["operations"]
    names = {op["name"] for op in operations}
    c.check(len(names) == len(operations), "Duplicate optional print-export operation names")
    c.check(not (core_operations & names), "Optional print-export operations entered the core operation catalog")
    c.check(extension.get("defaultEnabled") is False, "Print-export extension must default disabled")
    request_defs = {name for name in export_defs if name.endswith("_Request")}
    response_defs = {name for name in export_defs if name.endswith("_Response")}
    c.check(request_defs == {name.replace(".", "_") + "_Request" for name in names}, "Optional operation request schemas differ from catalog")
    c.check(response_defs == {name.replace(".", "_") + "_Response" for name in names}, "Optional operation response schemas differ from catalog")
    root_refs = [branch.get("$ref") for branch in export_schema.get("oneOf", [])]
    c.check(len(root_refs) == len(request_defs) and set(root_refs) == {"#/$defs/" + name for name in request_defs},
            "Optional operation request union differs from catalog")
    for op in operations:
        stem = op["name"].replace(".", "_")
        for direction in ("request", "response"):
            target = stem + "_" + direction.capitalize()
            c.check(op[direction + "Schema"] == export_schema["$id"] + "#/$defs/" + target,
                    f"Optional operation schema URL differs: {op['name']}/{direction}")
        request = export_defs[stem + "_Request"]
        c.check(request.get("additionalProperties") is False and request["properties"]["operation"] == {"const": op["name"]},
                f"Optional request discriminator/closed root differs: {op['name']}")
        branches = export_defs[stem + "_Response"].get("oneOf", [])
        c.check(len(branches) == 2 and {branch.get("properties", {}).get("ok", {}).get("const") for branch in branches} == {True, False},
                f"Optional result success/error branches differ: {op['name']}")
        c.check(bool(op["surfaces"]) and set(op["surfaces"]) <= {"reader", "studio", "cli"}, f"Optional operation surfaces differ: {op['name']}")
        c.check(op.get("requiresPasskey") is False and op.get("persistentMutation") is False,
                f"Print export cannot imply signing or publication mutation: {op['name']}")
        c.check(op.get("interactionRequirement") == "none" and op.get("requiresUserGesture") is False,
                f"Local print export interaction policy differs: {op['name']}")
        expected_capability = "print-pdf/1" if op["name"] == "print.exportPdf" else "print-plotter/1"
        c.check(op.get("requiresCapability") == expected_capability, f"Optional capability discriminator differs: {op['name']}")


def validate_actor_and_rss_contracts(c, factory, by_task, by_case):
    if (ROOT / "HUMAN-AGENTS.md").exists():
        profiles = factory.get("required_actor_profiles", {})
        c.check(set(profiles.get("profiles", [])) == {"agent-owned-unattended", "agent-owned-approval-required"},
                "Both required agent publishing profiles must remain explicit")
        c.check(profiles.get("ownership_and_approval_are_independent") is True
                and profiles.get("both_required_for_core_completion") is True
                and profiles.get("real_provider_evidence_required") is True,
                "Actor ownership, approval policy and actual provider requirements were weakened")
        c.check(profiles.get("provider_acceptance_status") == "unresolved",
                "Unexecuted specification cannot claim real provider profile acceptance")
        c.check({"ordinary-key-fallback", "fabricated-UP-UV", "virtual-authenticator-only", "experimental-provider-presumed-production"}
                <= set(profiles.get("disallowed_substitutions", [])),
                "Real-provider evidence substitutions are insufficiently constrained")
        gates = {gate["id"]: gate for gate in factory["gates"]}
        c.check({"MP-T062", "MP-T063", "MP-T064"} <= set(profiles.get("required_task_ids", [])) <= set(by_task),
                "Required actor task coverage differs")
        c.check({"MP-Q037", "MP-Q038", "MP-Q039"} <= set(profiles.get("required_case_ids", [])) <= set(by_case),
                "Required actor acceptance coverage differs")
        c.check({"MP-T063", "MP-T064"} <= set(gates.get("G5", {}).get("task_ids", []))
                and {"MP-Q037", "MP-Q038", "MP-Q039"} <= set(gates.get("G5", {}).get("required_cases", [])),
                "Core release gate omits required actual-provider or actor parity evidence")
        c.check(by_task.get("MP-T063", {}).get("requires_physical_device") is True
                and by_case.get("MP-Q038", {}).get("physical_device_required") is True,
                "Actual provider profile verification cannot become a fixture-only check")
    protocol = load(ROOT / "schemas/protocol.schema.json")["$defs"]
    if "rssEnabled" not in protocol.get("Publication", {}).get("properties", {}):
        if (ROOT / "RSS-EXTENSION.md").exists() and "MP-RSS-001" in (ROOT / "RSS-EXTENSION.md").read_text():
            c.check(False, "Required signed per-publication RSS policy is missing")
        return
    local = load(ROOT / "schemas/local-data.schema.json")["$defs"]
    api = load(ROOT / "schemas/api.schema.json")["$defs"]
    draft = load(ROOT / "schemas/draft.schema.json")["$defs"]
    for name, shape, required in (
        ("Publication", protocol["Publication"], False),
        ("LocalPublication", local["LocalPublication"], False),
        ("publication.create", api["publication_create_Params"], False),
        ("publication.update", api["publication_update_Params"], True),
    ):
        field = shape["properties"].get("rssEnabled", {})
        c.check(field.get("type") == "boolean", f"RSS choice must be a Boolean: {name}")
        c.check(("rssEnabled" in shape.get("required", [])) == required, f"RSS presence policy differs: {name}")
        if not required:
            c.check(field.get("default") is False, f"RSS must default off without altering historical bytes: {name}")
    current = local.get("CurrentLocalPublication", {})
    c.check(any(branch.get("$ref") == "#/$defs/LocalPublication" for branch in current.get("allOf", []))
            and any("rssEnabled" in branch.get("required", []) for branch in current.get("allOf", [])),
            "Current publication results must retain historical shape and require explicit RSS policy")
    c.check("rssEnabled" not in draft["DraftShare"]["properties"] and draft["DraftShare"].get("additionalProperties") is False,
            "Unsigned draft must not set signed publication RSS policy")


def validate_limits(c):
    policy = load(ROOT / "policy.json")
    limits = policy["limits"]
    protocol = load(ROOT / "schemas/protocol.schema.json")["$defs"]
    local = load(ROOT / "schemas/local-data.schema.json")["$defs"]
    api = load(ROOT / "schemas/api.schema.json")["$defs"]
    draft = load(ROOT / "schemas/draft.schema.json")["$defs"] if (ROOT / "schemas/draft.schema.json").exists() else None
    comparisons = [
        ("transportedRecords", protocol, "Bundle/properties/records/maxItems"),
        ("snapshotLeaves", protocol, "Snapshot/properties/leafCount/maximum"),
        ("proofSiblings", protocol, "InclusionProof/properties/siblings/maxItems"),
        ("authorityTransitions", protocol, "Authority/properties/epoch/maximum"),
        ("authorityCertificates", protocol, "Bundle/properties/authorityChain/maxItems"),
        ("activeCredentials", protocol, "Authority/properties/activeKeys/maxItems"),
        ("authorityApprovals", protocol, "AuthorityCertificate/properties/approvals/maxItems"),
        ("manifestPublications", protocol, "Manifest/properties/publications/maxItems"),
        ("manifestEditions", protocol, "PublicationListing/properties/editions/maxItems"),
        ("documentUtf8Bytes", protocol, "Document/properties/html/maxLength"),
        ("assetBytes", protocol, "Asset/properties/byteLength/maximum"),
        ("assetMaxEdge", protocol, "Asset/properties/width/maximum"),
        ("assetMaxEdge", protocol, "Asset/properties/height/maximum"),
        ("editionAssets", protocol, "Edition/properties/assetHashes/maxItems"),
        ("editionAssets", local, "Draft/properties/assetHashes/maxItems"),
        ("backupRecords", local, "ProjectBackupBody/properties/records/maxItems"),
        ("backupRecords", local, "CollectionBackupBody/properties/records/maxItems"),
        ("backupSnapshots", local, "ProjectBackupBody/properties/snapshots/maxItems"),
        ("backupSnapshots", local, "CollectionBackupBody/properties/snapshots/maxItems"),
        ("backupDrafts", local, "ProjectBackupBody/properties/drafts/maxItems"),
        ("backupPublications", local, "ProjectBackupBody/properties/publications/maxItems"),
        ("collectionItems", local, "CollectionBackupBody/properties/items/maxItems"),
        ("backupCompressedBytes", api, "FileResult/properties/byteLength/maximum"),
        ("catalogPageMaximum", api, "catalog_list_Params/properties/limit/maximum"),
        ("catalogPageMaximum", api, "project_list_Params/properties/limit/maximum"),
        ("catalogPageMaximum", api, "publication_list_Params/properties/limit/maximum"),
        ("catalogPageMaximum", api, "draft_list_Params/properties/limit/maximum"),
        ("catalogPageMaximum", api, "library_list_Params/properties/limit/maximum"),
    ]
    for key, defs, path in comparisons:
        try:
            c.check(pointer(defs, "/" + path) == limits[key], f"Policy/schema mismatch: {key} at {path}")
        except KeyError:
            c.check(False, f"Policy bound path missing: {path}")
    if draft:
        shape = draft["DraftShare"]
        c.check(shape["properties"]["kind"] == {"const": "draft"}, "Draft kind discriminator differs")
        c.check(shape["properties"]["draft"] == {"const": True}, "Draft flag discriminator differs")
        c.check(shape.get("additionalProperties") is False, "DraftShare must reject unknown identity/authorization fields")
        c.check(not ({"publisherId", "signature", "authorization", "credentialId"} & set(shape["properties"])), "Unsigned draft schema admits identity/authorization claims")
        c.check(shape["properties"]["assets"]["maxItems"] == limits["editionAssets"], "Draft asset count differs from policy")
    for key, path in [
        ("assetBytes", "Asset/properties/data/maxLength"),
        ("credentialIdBytes", "WebAuthnProof/properties/credentialId/maxLength"),
        ("clientDataBytes", "WebAuthnProof/properties/clientDataJSON/maxLength"),
        ("authenticatorDataBytes", "WebAuthnProof/properties/authenticatorData/maxLength"),
        ("signatureDerBytes", "WebAuthnProof/properties/signature/maxLength"),
    ]:
        c.check(pointer(protocol, "/" + path) == (limits[key] * 4 + 2) // 3, f"Base64url bound mismatch: {key}")
    c.check(limits["shareUrlWarningCharacters"] < limits["shareUrlCharacters"], "URL warning threshold must precede hard cap")
    c.check(limits["autosaveQuietMilliseconds"] == 300, "Autosave budget differs from accepted 300 ms")
    c.check(limits["authorityCertificates"] == limits["authorityTransitions"] + 1, "Authority chain count mismatch")
    c.check(limits["snapshotLeaves"] <= 2 ** limits["proofSiblings"], "Merkle depth cannot cover tree bound")
    c.check(policy["origins"]["reader"] != policy["origins"]["studio"], "Reader and studio origins must remain isolated")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--refresh-index", action="store_true", help="Rebuild requirement/task/QA links for an unexecuted specification plan; refuse when execution evidence exists")
    parser.add_argument("--report", type=Path, help="Write the actual specification-validation result to this file")
    args = parser.parse_args()
    if args.refresh_index:
        refresh_index()
    result = validate()
    if args.report:
        dump(args.report, result)
    print(json.dumps(result, indent=2))
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (KeyError, ValueError, OSError) as exc:
        print(json.dumps({"kind": "specification-consistency", "status": "failed", "error": str(exc), "applicationQAExecuted": False}, indent=2))
        sys.exit(1)
