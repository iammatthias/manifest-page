#!/usr/bin/env python3
"""Run deterministic schema/codec edge checks; --generate writes unsigned fixtures.

No browser, HTML sanitizer, media decoder, local persistence, authenticator,
application API implementation, or external validation service is exercised.
Dependencies are pinned in conformance/requirements.txt. No network is used.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import importlib.util
import json
import struct
import sys
import zlib
from pathlib import Path
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator, FormatChecker, ValidationError
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "fixtures"
module_spec = importlib.util.spec_from_file_location("manifest_protocol_reference", ROOT / "conformance/reference.py")
reference = importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(reference)
SCHEMAS = {json.loads(p.read_text())["$id"]: json.loads(p.read_text()) for p in sorted((ROOT / "schemas").glob("*.schema.json"))}
REGISTRY = Registry().with_resources((sid, Resource.from_contents(schema)) for sid, schema in SCHEMAS.items())
API_ID = "https://manifest.page/schemas/v1/api.schema.json"
DRAFT_ID = "https://manifest.page/schemas/v1/draft.schema.json"
PROTOCOL_ID = "https://manifest.page/schemas/v1/protocol.schema.json"
REQUEST_ID = "12345678-1234-4234-8234-123456789abc"
POLICY = json.loads((ROOT / "policy.json").read_text())["limits"]


def validate_ref(schema_ref, value):
    Draft202012Validator({"$ref": schema_ref}, registry=REGISTRY,
                         format_checker=FormatChecker()).validate(value)
    return value


def api(name, value):
    return validate_ref(API_ID + "#/$defs/" + name, value)


def deterministic_gzip(data):
    compressor = zlib.compressobj(9, zlib.DEFLATED, -zlib.MAX_WBITS)
    body = compressor.compress(data) + compressor.flush()
    # Empty name, zero timestamp, fixed portable OS byte, one member.
    return bytes.fromhex("1f8b08000000000002ff") + body + struct.pack("<II", zlib.crc32(data), len(data) & 0xFFFFFFFF)


def draft_value():
    return {
        "v": 1, "kind": "draft", "draft": True,
        "createdAt": "2026-11-21T00:00:00.000Z",
        "title": "After midnight",
        "markdown": "# After midnight\n\nThis unsigned working draft travels inside its link.\n\n- Keep a local copy.\n- Read it slowly.\n- Publish only when it is ready.\n\n> The lights are still on.\n",
        "publication": {
            "title": "Night notes", "description": "Short dispatches from the quiet hours.",
            "branding": {"version": 1, "palette": "paper", "typeface": "serif", "layout": "column", "accent": "#355C4A", "publisherMark": False},
        },
        "assets": [],
    }


def decode_draft(data):
    if data.startswith(b"https://"):
        try:
            url = data.decode("ascii")
        except UnicodeDecodeError as exc:
            raise ValueError("Draft URL must be ASCII") from exc
        if len(url) > POLICY["shareUrlCharacters"]:
            raise ValueError("Draft URL exceeds character cap")
        parts = urlsplit(url)
        if (parts.scheme, parts.netloc, parts.path, parts.query) not in {
            ("https", "manifest.page", "/draft", ""),
            ("https", "studio.manifest.page", "/import", ""),
        }:
            raise ValueError("Unexpected draft URL surface")
        if url != f"{parts.scheme}://{parts.netloc}{parts.path}#{parts.fragment}":
            raise ValueError("Noncanonical draft URL")
        if not parts.fragment.startswith("d=") or "&" in parts.fragment:
            raise ValueError("Draft URL requires exactly one d parameter")
        data = reference.unb64(parts.fragment[2:])
        if len(data) > POLICY["urlCompressedBytes"]:
            raise ValueError("Draft URL exceeds compressed cap")
    if not data.startswith(b"\x1f\x8b"):
        raise ValueError("Draft transport requires gzip")
    value = reference.parse_json(reference.bounded_gunzip(data), canonical=True)
    return validate_ref(DRAFT_ID + "#/$defs/DraftShare", value)


def generate():
    value = draft_value()
    validate_ref(DRAFT_ID + "#/$defs/DraftShare", value)
    canonical = reference.jcs(value)
    compressed = deterministic_gzip(canonical)
    url = "https://manifest.page/draft#d=" + reference.b64(compressed)
    FIXTURES.mkdir(parents=True, exist_ok=True)
    (FIXTURES / "draft-share.json").write_bytes(canonical)
    (FIXTURES / "draft-share.manifest-draft").write_bytes(compressed)
    (FIXTURES / "draft-share.url.txt").write_text(url, encoding="ascii")


def check():
    results = []
    def expect(name, action, reject=False):
        try:
            value = action()
            if reject:
                raise AssertionError("Expected rejection; input was accepted")
            if value is False:
                raise AssertionError("Expected predicate was false")
            results.append({"id": f"CE-{len(results)+1:03}", "name": name, "status": "passed", "outcome": "accepted"})
        except (ValidationError, reference.ProtocolError, ValueError) as exc:
            results.append({"id": f"CE-{len(results)+1:03}", "name": name, "status": "passed" if reject else "failed", "outcome": "rejected", "exception": type(exc).__name__, "detail": str(exc).splitlines()[0][:300]})
        except Exception as exc:
            results.append({"id": f"CE-{len(results)+1:03}", "name": name, "status": "failed", "outcome": "unexpected", "exception": type(exc).__name__, "detail": str(exc)[:300]})
    def changed(value, **updates):
        result = copy.deepcopy(value)
        result.update(updates)
        return result
    canonical = (FIXTURES / "draft-share.json").read_bytes()
    compressed = (FIXTURES / "draft-share.manifest-draft").read_bytes()
    url = (FIXTURES / "draft-share.url.txt").read_bytes()
    draft = reference.parse_json(canonical, canonical=True)
    digest = reference.digest("manifest:draft:1", draft)
    expect("Unsigned DraftShare schema accepts the actual source fixture", lambda: validate_ref(DRAFT_ID + "#/$defs/DraftShare", draft))
    expect("Canonical fixture equals the deterministic selected working draft", lambda: canonical == reference.jcs(draft_value()))
    expect("Draft digest uses domain-separated uncompressed canonical bytes", lambda: digest == reference.b64(hashlib.sha256(b"manifest:draft:1\0" + canonical).digest()))
    expect("File codec preserves complete draft source and settings", lambda: decode_draft(compressed) == draft)
    expect("URL codec preserves complete draft source and settings", lambda: decode_draft(url) == draft)
    expect("URL payload and file contain the same gzip bytes", lambda: reference.unb64(url.decode().split("#d=", 1)[1]) == compressed)
    expect("Strict draft flag rejects false", lambda: validate_ref(DRAFT_ID, changed(draft, draft=False)), True)
    expect("Strict draft flag rejects integer one", lambda: validate_ref(DRAFT_ID, changed(draft, draft=1)), True)
    expect("Strict draft kind rejects bundle", lambda: validate_ref(DRAFT_ID, changed(draft, kind="bundle")), True)
    expect("Unsigned schema rejects forged publisher identity", lambda: validate_ref(DRAFT_ID, changed(draft, publisherId=reference.b64(bytes(32)))), True)
    expect("Unsigned schema rejects injected signatures", lambda: validate_ref(DRAFT_ID, changed(draft, signature="AA")), True)
    expect("Published verifier rejects a decoded DraftShare", lambda: reference.verify_crypto_bundle(reference.decode_transport(compressed), SCHEMAS[PROTOCOL_ID]), True)
    signed_bytes = (ROOT / "conformance/fixtures/valid.manifest").read_bytes()
    expect("Draft decoder rejects the signed publication fixture", lambda: decode_draft(signed_bytes), True)
    expect("Truncated gzip is rejected", lambda: decode_draft(compressed[:-1]), True)
    expect("Trailing gzip data is rejected", lambda: decode_draft(compressed + b"x"), True)
    expect("Concatenated gzip members are rejected", lambda: decode_draft(compressed + compressed), True)
    expect("Repeated draft URL parameter is rejected", lambda: decode_draft(url + b"&d=AA"), True)
    expect("Unknown draft URL parameter is rejected", lambda: decode_draft(url + b"&publisher=x"), True)
    expect("Padded Base64url draft parameter is rejected", lambda: decode_draft(url + b"="), True)
    expect("Canonical draft framing rejects pretty-printed JSON", lambda: decode_draft(deterministic_gzip(json.dumps(draft, indent=2).encode())), True)
    expect("Bounded draft decompression rejects expanded content over policy", lambda: decode_draft(deterministic_gzip(b"x" * (POLICY["bundleDecodedBytes"] + 1))), True)
    params = {"bytes": "AA", "mode": "preview", "destinationProjectId": None, "expectedRevision": 0, "previewDigest": None, "strategy": "new"}
    expect("Project new-import preview accepts null digest/destination", lambda: api("ImportParams", params))
    expect("Project apply rejects null preview digest", lambda: api("ImportParams", changed(params, mode="apply")), True)
    expect("Project merge rejects null destination", lambda: api("ImportParams", changed(params, strategy="merge")), True)
    expect("Project new-import rejects nonzero destination revision", lambda: api("ImportParams", changed(params, expectedRevision=1)), True)
    expect("Project guarded merge accepts a digest and destination", lambda: api("ImportParams", changed(params, mode="apply", strategy="merge", destinationProjectId=REQUEST_ID, expectedRevision=2, previewDigest=digest)))
    collection = {"bytes": "AA", "mode": "apply", "expectedRevision": 0, "previewDigest": None}
    expect("Collection apply rejects null preview digest", lambda: api("library_import_Params", collection), True)
    expect("Collection apply accepts a supplied digest", lambda: api("library_import_Params", changed(collection, previewDigest=digest)))
    error = {"code": "SIZE_LIMIT", "message": "Draft URL is too long.", "retryable": False, "fieldPath": None, "diagnosticCode": None, "resolution": "export-file", "limitDetails": {"resource": "share-url", "measured": 32769, "allowed": 32768, "unit": "characters"}}
    expect("Structured size error accepts explicit measured units", lambda: api("Error", error))
    expect("Structured size error rejects an unknown unit", lambda: api("Error", changed(error, limitDetails=changed(error["limitDetails"], unit="bananas"))), True)
    expect("Structured size error rejects extra limit fields", lambda: api("Error", changed(error, limitDetails=changed(error["limitDetails"], hidden=True))), True)
    request = {"apiVersion": 1, "operation": "draftShare.encode", "requestId": REQUEST_ID, "params": {"share": draft, "outputFormat": "url"}}
    expect("Draft encode request resolves local cross-schema references", lambda: api("draftShare_encode_Request", request))
    expect("Draft encode request rejects unknown root fields", lambda: api("draftShare_encode_Request", changed(request, bypass=True)), True)
    expect("Draft encode request rejects unknown parameter fields", lambda: api("draftShare_encode_Request", changed(request, params=changed(request["params"], publish=True))), True)
    expect("Draft encode request rejects wrong operation discriminator", lambda: api("draftShare_encode_Request", changed(request, operation="edition.publish")), True)
    data = {"digest": digest, "url": url.decode(), "bytes": reference.b64(compressed), "byteLength": len(compressed), "urlCharacters": len(url)}
    response = {"apiVersion": 1, "operation": "draftShare.encode", "requestId": REQUEST_ID, "ok": True, "data": data}
    expect("Draft encode success response resolves closed result schemas", lambda: api("draftShare_encode_Response", response))
    expect("Draft encode response rejects unknown result fields", lambda: api("draftShare_encode_Response", changed(response, data=changed(data, verified=True))), True)
    expect("Draft encode response rejects wrong operation discriminator", lambda: api("draftShare_encode_Response", changed(response, operation="edition.publish")), True)
    failure = {"apiVersion": 1, "operation": "draftShare.encode", "requestId": REQUEST_ID, "ok": False, "error": error}
    expect("Draft encode failure response accepts structured limit details", lambda: api("draftShare_encode_Response", failure))
    expect("Failure envelope rejects simultaneous success data", lambda: api("draftShare_encode_Response", changed(failure, data=data)), True)
    artifacts = [{"path": str(p.relative_to(ROOT)), "sha256": hashlib.sha256(p.read_bytes()).hexdigest(), "bytes": p.stat().st_size} for p in [FIXTURES / "draft-share.json", FIXTURES / "draft-share.manifest-draft", FIXTURES / "draft-share.url.txt"]]
    passed = sum(result["status"] == "passed" for result in results)
    return {"kind": "schema-codec-contract-edges", "fixtureClass": "UNSIGNED DRAFT FIXTURE", "status": "passed" if passed == len(results) else "failed", "checks": len(results), "passed": passed, "failed": len(results)-passed, "draftDigest": digest, "artifacts": artifacts, "results": results,
            "applicationQAExecuted": False, "realPasskeyCeremonyValidated": False, "contentPolicyValidated": False, "htmlSanitizationValidated": False,
            "scope": "Schema constraints, canonical draft transport, domain-separated digest, and bounded gzip only. The fixture contains no raster assets. Application behavior, asset semantics and content rendering remain unexecuted."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--generate", action="store_true", help="Generate the deterministic unsigned fixture before validating it")
    parser.add_argument("--report", type=Path, default=ROOT / "contract-edge-validation.json")
    args = parser.parse_args()
    if args.generate:
        generate()
    report = check()
    args.report.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps({k: report[k] for k in ["kind", "status", "checks", "passed", "failed", "draftDigest", "applicationQAExecuted", "contentPolicyValidated"]}, indent=2))
    return 0 if report["status"] == "passed" else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError) as exc:
        print(json.dumps({"kind": "schema-codec-contract-edges", "status": "failed", "error": str(exc), "applicationQAExecuted": False}, indent=2))
        sys.exit(1)
