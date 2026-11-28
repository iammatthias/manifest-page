#!/usr/bin/env python3
"""Manifest v1 protocol reference and SOFTWARE-KEY conformance fixtures.

This is a cryptographic/encoding reference, not a production reader or HTML
sanitizer. Its fixture private scalars and deterministic nonces are public.
Never use them for real credentials or publications.
"""
from __future__ import annotations

import argparse
import base64
import copy
import gzip
import hashlib
import json
import re
import struct
import sys
import zlib
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, parse_qsl

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, utils
from jsonschema import Draft202012Validator, FormatChecker

MAX_INT = 9007199254740991
MAX_BUNDLE = 1048576
MAX_URL = 32768
MAX_COMPRESSED_URL = 24000
MAX_COMPRESSED_FILE = 2097152
MAX_GZIP_HEADER = 1024
RP_ID = "studio.manifest.page"
ORIGIN = "https://studio.manifest.page"
P256_ORDER = int("FFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551", 16)
STAMP = "2026-11-21T00:00:00.000Z"
HASH_PATTERN = r"^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$"
B64_PATTERN = r"^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2}|[A-Za-z0-9_-]{3})?$"
LABEL = "SOFTWARE KEY FIXTURE; PUBLIC PRIVATE SCALARS; NOT A PASSKEY CEREMONY"


class ProtocolError(ValueError):
    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


def fail(code: str, message: str) -> None:
    raise ProtocolError(code, message)


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def unb64(value: str, exact: int | None = None) -> bytes:
    if not isinstance(value, str) or not re.fullmatch(B64_PATTERN, value):
        fail("SCHEMA_INVALID", "Noncanonical Base64url alphabet or length")
    try:
        result = base64.b64decode(value + "=" * ((-len(value)) % 4),
                                  altchars=b"-_", validate=True)
    except Exception as exc:
        raise ProtocolError("SCHEMA_INVALID", "Invalid Base64url") from exc
    if b64(result) != value or (exact is not None and len(result) != exact):
        fail("SCHEMA_INVALID", "Noncanonical Base64url bits or decoded length")
    return result


def sha(data: bytes) -> bytes:
    return hashlib.sha256(data).digest()


def valid_string(value: str) -> None:
    if any(0xD800 <= ord(ch) <= 0xDFFF for ch in value):
        fail("INVALID_JSON", "Unpaired Unicode surrogate")


def jcs(value: Any, depth: int = 0) -> bytes:
    """RFC 8785 subset: nonnegative safe integers, valid Unicode, no floats."""
    if depth > 32:
        fail("SIZE_LIMIT", "JSON nesting exceeds 32")
    if value is None:
        return b"null"
    if isinstance(value, bool):
        return b"true" if value else b"false"
    if isinstance(value, int):
        if not 0 <= value <= MAX_INT:
            fail("INVALID_JSON", "Integer outside the protocol range")
        return str(value).encode("ascii")
    if isinstance(value, float):
        fail("INVALID_JSON", "Floating point is outside this protocol subset")
    if isinstance(value, str):
        valid_string(value)
        return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if isinstance(value, list):
        return b"[" + b",".join(jcs(item, depth + 1) for item in value) + b"]"
    if isinstance(value, dict):
        for key in value:
            if not isinstance(key, str):
                fail("INVALID_JSON", "Object keys must be strings")
            valid_string(key)
        keys = sorted(value, key=lambda key: key.encode("utf-16-be"))
        return b"{" + b",".join(jcs(key, depth + 1) + b":" +
                                jcs(value[key], depth + 1) for key in keys) + b"}"
    fail("INVALID_JSON", f"Unsupported value type: {type(value).__name__}")


def no_duplicate_pairs(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for key, value in pairs:
        if key in result:
            fail("INVALID_JSON", f"Duplicate object member: {key}")
        result[key] = value
    return result


def reject_float(value: str) -> None:
    fail("INVALID_JSON", f"Noninteger JSON token: {value}")


def parse_json(data: bytes, canonical: bool = False, limit: int = MAX_BUNDLE) -> Any:
    if len(data) > limit:
        fail("SIZE_LIMIT", "JSON exceeds byte budget")
    try:
        text = data.decode("utf-8", "strict")
    except UnicodeDecodeError as exc:
        raise ProtocolError("INVALID_UTF8", "Malformed UTF-8") from exc
    try:
        value = json.loads(text, object_pairs_hook=no_duplicate_pairs,
                           parse_float=reject_float, parse_constant=reject_float)
    except ProtocolError:
        raise
    except (ValueError, RecursionError) as exc:
        raise ProtocolError("INVALID_JSON", "Malformed JSON") from exc
    encoded = jcs(value)
    if canonical and encoded != data:
        fail("INVALID_JSON", "Received bytes are not canonical protocol JSON")
    return value


def digest(domain: str, value: Any) -> str:
    return b64(sha(domain.encode("ascii") + b"\0" + jcs(value)))


def key_id(public_key: dict[str, Any]) -> str:
    return digest("manifest:key:1", public_key)


def publisher_id(public_key: dict[str, Any]) -> str:
    return digest("manifest:publisher:1", public_key)


def publication_id(publisher: str, seed: str) -> str:
    return digest("manifest:publication:1", {"publisherId": publisher, "seed": seed})


def publication_rss_enabled(publication: dict[str, Any]) -> bool:
    """Interpret policy without mutating signed bytes; omitted means disabled."""
    if publication.get("kind") != "publication":
        fail("SCHEMA_INVALID", "RSS policy requires a Publication record")
    value = publication.get("rssEnabled", False)
    if type(value) is not bool:
        fail("SCHEMA_INVALID", "rssEnabled must be a boolean when present")
    return value


def rss_policy_from_manifest(manifest: dict[str, Any], records: dict[str, dict[str, Any]],
                             publication: str) -> bool:
    """Resolve policy after snapshot/record verification; perform no discovery.

    The selected signed catalog configuration governs its entire selected
    publication history. Individual editions can reference older configurations.
    This helper is not a substitute for cryptographic or content verification.
    """
    if manifest.get("kind") != "manifest":
        fail("SCHEMA_INVALID", "RSS policy requires a Manifest record")
    matches = [listing for listing in manifest["publications"]
               if listing["publicationId"] == publication]
    if len(matches) != 1:
        fail("MISSING_CONTENT", "Selected publication is not uniquely present in the catalog")
    selected_hash = matches[0]["publicationHash"]
    config = records.get(selected_hash)
    if config is None:
        fail("MISSING_CONTENT", "Selected publication configuration is unavailable")
    if (record_hash(config) != selected_hash or config.get("kind") != "publication"
            or config.get("publicationId") != publication
            or config.get("publisherId") != manifest["publisherId"]):
        fail("SCHEMA_INVALID", "Selected RSS policy does not match the signed catalog")
    return publication_rss_enabled(config)


def record_hash(record: dict[str, Any]) -> str:
    return digest("manifest:record:1", record)


def snapshot_hash(snapshot: dict[str, Any]) -> str:
    return digest("manifest:snapshot:1", snapshot)


def challenge(proof: dict[str, Any]) -> bytes:
    context = {name: proof[name] for name in ("purpose", "commitmentHash", "keyId", "nonce")}
    return unb64(digest("manifest:webauthn:1", context), 32)


def split_at(n: int) -> int:
    return 1 << ((n - 1).bit_length() - 1)


def merkle_root(leaves: list[bytes]) -> bytes:
    if not leaves:
        return sha(b"")
    if any(len(leaf) != 32 for leaf in leaves):
        fail("INVALID_PROOF", "Leaf inputs must be raw record digests")
    if len(leaves) == 1:
        return sha(b"\x00" + leaves[0])
    k = split_at(len(leaves))
    return sha(b"\x01" + merkle_root(leaves[:k]) + merkle_root(leaves[k:]))


def merkle_frontier(leaves: list[bytes]) -> bytes:
    """Independent iterative construction used to check the recursive tree."""
    frontier: dict[int, bytes] = {}
    for leaf in leaves:
        node, level = sha(b"\x00" + leaf), 0
        while level in frontier:
            node = sha(b"\x01" + frontier.pop(level) + node)
            level += 1
        frontier[level] = node
    result = None
    for level in sorted(frontier):
        result = frontier[level] if result is None else sha(b"\x01" + frontier[level] + result)
    return sha(b"") if result is None else result


def inclusion_proof(leaves: list[bytes], index: int) -> list[bytes]:
    if not 0 <= index < len(leaves):
        fail("INVALID_PROOF", "Leaf index outside tree")
    if len(leaves) == 1:
        return []
    k = split_at(len(leaves))
    if index < k:
        return inclusion_proof(leaves[:k], index) + [merkle_root(leaves[k:])]
    return inclusion_proof(leaves[k:], index - k) + [merkle_root(leaves[:k])]


def verify_inclusion(leaf: bytes, index: int, size: int,
                     siblings: list[bytes], expected_root: bytes) -> None:
    if len(leaf) != 32 or len(expected_root) != 32 or not 1 <= size <= 65536:
        fail("INVALID_PROOF", "Invalid tree parameters")
    if not 0 <= index < size or len(siblings) > 16 or any(len(x) != 32 for x in siblings):
        fail("INVALID_PROOF", "Invalid inclusion path")
    path = iter(siblings)

    def walk(n: int, i: int) -> bytes:
        if n == 1:
            return sha(b"\x00" + leaf)
        k = split_at(n)
        if i < k:
            node = walk(k, i)
            try:
                sibling = next(path)
            except StopIteration:
                fail("INVALID_PROOF", "Missing sibling")
            return sha(b"\x01" + node + sibling)
        node = walk(n - k, i - k)
        try:
            sibling = next(path)
        except StopIteration:
            fail("INVALID_PROOF", "Missing sibling")
        return sha(b"\x01" + sibling + node)

    actual = walk(size, index)
    if next(path, None) is not None or actual != expected_root:
        fail("INVALID_PROOF", "Root mismatch or unused proof siblings")


def pubkey_for(private: ec.EllipticCurvePrivateKey) -> dict[str, Any]:
    numbers = private.public_key().public_numbers()
    return {"alg": "ES256", "crv": "P-256",
            "x": b64(numbers.x.to_bytes(32, "big")),
            "y": b64(numbers.y.to_bytes(32, "big"))}


def descriptor_for(private: ec.EllipticCurvePrivateKey, label: str) -> dict[str, Any]:
    public = pubkey_for(private)
    return {"keyId": key_id(public), "credentialId": b64(sha(("credential:" + label).encode())),
            "publicKey": public}


def validate_key(descriptor: dict[str, Any]) -> ec.EllipticCurvePublicKey:
    public = descriptor["publicKey"]
    if public["alg"] != "ES256" or public["crv"] != "P-256":
        fail("INVALID_AUTHORITY", "Unsupported key")
    if descriptor["keyId"] != key_id(public):
        fail("INVALID_AUTHORITY", "Incorrect key fingerprint")
    credential = unb64(descriptor["credentialId"])
    if not 1 <= len(credential) <= 1024:
        fail("INVALID_AUTHORITY", "Credential ID outside limits")
    try:
        return ec.EllipticCurvePublicNumbers(
            int.from_bytes(unb64(public["x"], 32), "big"),
            int.from_bytes(unb64(public["y"], 32), "big"),
            ec.SECP256R1()).public_key()
    except ValueError as exc:
        raise ProtocolError("INVALID_AUTHORITY", "Invalid P-256 point") from exc


def der_to_raw(signature: bytes) -> bytes:
    if not 8 <= len(signature) <= 72:
        fail("INVALID_SIGNATURE", "Invalid DER length")
    try:
        r, s = utils.decode_dss_signature(signature)
    except ValueError as exc:
        raise ProtocolError("INVALID_SIGNATURE", "Invalid ECDSA DER") from exc
    if not 0 < r < P256_ORDER or not 0 < s < P256_ORDER:
        fail("INVALID_SIGNATURE", "ECDSA scalar outside group")
    if utils.encode_dss_signature(r, s) != signature:
        fail("INVALID_SIGNATURE", "Nonminimal ECDSA DER")
    return r.to_bytes(32, "big") + s.to_bytes(32, "big")


def raw_to_der(raw: bytes) -> bytes:
    if len(raw) != 64:
        fail("INVALID_SIGNATURE", "Raw ECDSA signature must contain 64 bytes")
    r, s = int.from_bytes(raw[:32], "big"), int.from_bytes(raw[32:], "big")
    if not 0 < r < P256_ORDER or not 0 < s < P256_ORDER:
        fail("INVALID_SIGNATURE", "ECDSA scalar outside group")
    return utils.encode_dss_signature(r, s)


def make_software_proof(private: ec.EllipticCurvePrivateKey, descriptor: dict[str, Any],
                        purpose: str, commitment: str, label: str,
                        origin: str = ORIGIN, flags: int = 0x05,
                        rp_id: str = RP_ID) -> dict[str, Any]:
    """Deterministic public fixture nonce/key; NEVER a production signer."""
    proof = {"profile": "webauthn-es256-v1", "purpose": purpose,
             "commitmentHash": commitment, "keyId": descriptor["keyId"],
             "nonce": b64(sha(("FIXTURE-NONCE:" + label).encode())),
             "credentialId": descriptor["credentialId"]}
    client = json.dumps({"type": "webauthn.get", "challenge": b64(challenge(proof)),
                         "origin": origin, "crossOrigin": False},
                        ensure_ascii=False, separators=(",", ":")).encode()
    auth = sha(rp_id.encode()) + bytes([flags]) + struct.pack(">I", 0)
    signed = auth + sha(client)
    signature = private.sign(signed, ec.ECDSA(hashes.SHA256(), deterministic_signing=True))
    proof.update(clientDataJSON=b64(client), authenticatorData=b64(auth), signature=b64(signature))
    return proof


def verify_webauthn(proof: dict[str, Any], descriptor: dict[str, Any],
                     purpose: str, commitment: str) -> None:
    public = validate_key(descriptor)
    if (proof["profile"] != "webauthn-es256-v1" or proof["purpose"] != purpose
            or proof["commitmentHash"] != commitment or proof["keyId"] != descriptor["keyId"]):
        fail("INVALID_PROOF", "Proof context does not match expected commitment")
    unb64(proof["nonce"], 32)
    if proof["credentialId"] != descriptor["credentialId"]:
        fail("INVALID_PROOF", "Credential ID mismatch")
    client_bytes = unb64(proof["clientDataJSON"])
    if len(client_bytes) > 4096:
        fail("SIZE_LIMIT", "Oversized clientDataJSON")
    client = parse_json(client_bytes, limit=4096)
    if not isinstance(client, dict) or client.get("type") != "webauthn.get":
        fail("INVALID_PROOF", "Wrong client data type")
    if (client.get("origin") != ORIGIN or client.get("crossOrigin", False) is not False
            or client.get("topOrigin", ORIGIN) != ORIGIN):
        fail("WRONG_ORIGIN", "Origin policy failure")
    if unb64(client.get("challenge", ""), 32) != challenge(proof):
        fail("INVALID_PROOF", "Challenge mismatch")
    auth = unb64(proof["authenticatorData"], 37)
    if auth[:32] != sha(RP_ID.encode()):
        fail("WRONG_ORIGIN", "RP ID hash mismatch")
    flags = auth[32]
    if flags & 0x05 != 0x05 or flags & 0xE2 or (flags & 0x10 and not flags & 0x08):
        fail("INVALID_PROOF", "User verification or authenticator flags invalid")
    signature = unb64(proof["signature"])
    der_to_raw(signature)
    try:
        public.verify(signature, auth + sha(client_bytes), ec.ECDSA(hashes.SHA256()))
    except InvalidSignature as exc:
        raise ProtocolError("INVALID_SIGNATURE", "ECDSA verification failed") from exc


def ref(name: str) -> dict[str, str]:
    return {"$ref": "#/$defs/" + name}


def obj(properties: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return {"type": "object", "properties": properties,
            "required": list(properties), "additionalProperties": False, **extra}


def arr(items: dict[str, Any], maximum: int, minimum: int = 0, unique: bool = False) -> dict[str, Any]:
    result = {"type": "array", "items": items, "minItems": minimum, "maxItems": maximum}
    if unique:
        result["uniqueItems"] = True
    return result


def seq_previous(field: str, first: int) -> list[dict[str, Any]]:
    return [{"if": {"properties": {field: {"const": first}}, "required": [field]},
             "then": {"properties": {"previous": {"type": "null"}}},
             "else": {"properties": {"previous": ref("Hash")}}}]


def record(kind: str, fields: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return obj({"v": {"const": 1}, "kind": {"const": kind}, **fields}, **extra)


def build_schema() -> dict[str, Any]:
    safe = {"type": "integer", "minimum": 0, "maximum": MAX_INT}
    positive = {**safe, "minimum": 1}
    text = lambda maximum, minimum=0: {"type": "string", "minLength": minimum, "maxLength": maximum}
    binary = lambda maximum, minimum=0: {**text(maximum, minimum), "pattern": B64_PATTERN}
    defs: dict[str, Any] = {
        "Hash": {"type": "string", "pattern": HASH_PATTERN, "minLength": 43, "maxLength": 43},
        "NullableHash": {"anyOf": [ref("Hash"), {"type": "null"}]},
        "SafeInteger": safe,
        "Timestamp": {"type": "string", "format": "date-time",
                      "pattern": r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$"},
        "PublicKey": obj({"alg": {"const": "ES256"}, "crv": {"const": "P-256"},
                          "x": ref("Hash"), "y": ref("Hash")}),
        "KeyDescriptor": obj({"keyId": ref("Hash"), "credentialId": binary(1366, 2),
                               "publicKey": ref("PublicKey")}),
        "Branding": obj({"version": {"const": 1},
                         "palette": {"enum": ["paper", "night", "newsprint"]},
                         "typeface": {"enum": ["serif", "sans", "mono"]},
                         "layout": {"enum": ["column", "folio"]},
                         "accent": {"type": "string", "pattern": r"^#[0-9A-F]{6}$"},
                         "publisherMark": {"type": "boolean"}}),
    }
    defs["Publisher"] = record("publisher", {
        "publisherId": ref("Hash"), "foundingKey": ref("KeyDescriptor"), "createdAt": ref("Timestamp")})
    defs["Publication"] = record("publication", {
        "publisherId": ref("Hash"), "publicationId": ref("Hash"), "seed": ref("Hash"),
        "revision": positive, "previous": ref("NullableHash"),
        "title": text(160, 1), "description": text(1024), "branding": ref("Branding"),
        "rssEnabled": {"type": "boolean", "default": False}},
        allOf=seq_previous("revision", 1))
    defs["Publication"]["required"].remove("rssEnabled")
    defs["Publication"]["$comment"] = "Prelaunch v1 policy amendment: omitted rssEnabled means false. New settings write an explicit boolean. Interpret absence without inserting a field into canonical signed bytes. The selected signed catalog publicationHash governs that publication's selected feed items, including historical editions; existing strict-reader forward compatibility is not claimed."
    defs["Document"] = record("document", {
        "mediaType": {"const": "text/html"}, "policy": {"const": "manifest-html/1"},
        "html": text(262144)},
        **{"$comment": "Runtime also enforces <=262144 UTF-8 bytes and the inert HTML profile."})
    defs["Source"] = record("source", {
        "mediaType": {"const": "text/markdown"}, "dialect": {"const": "manifest-markdown/1"},
        "text": text(MAX_BUNDLE)})
    defs["Asset"] = record("asset", {
        "mediaType": {"enum": ["image/png", "image/jpeg", "image/webp"]},
        "width": {"type": "integer", "minimum": 1, "maximum": 1024},
        "height": {"type": "integer", "minimum": 1, "maximum": 1024},
        "byteLength": {"type": "integer", "minimum": 1, "maximum": 16384},
        "data": binary(21846, 2)},
        **{"$comment": "Runtime checks decoded byte count, codec, still-image dimensions, and pixel budgets."})
    defs["Edition"] = record("edition", {
        "publisherId": ref("Hash"), "publicationId": ref("Hash"), "sequence": positive,
        "previous": ref("NullableHash"), "title": text(160, 1), "createdAt": ref("Timestamp"),
        "publicationHash": ref("Hash"), "documentHash": ref("Hash"),
        "assetHashes": arr(ref("Hash"), 3, unique=True), "sourceHash": ref("NullableHash")},
        allOf=seq_previous("sequence", 1))
    defs["EditionListing"] = obj({
        "editionHash": ref("Hash"), "sequence": positive, "title": text(160, 1),
        "createdAt": ref("Timestamp")})
    defs["PublicationListing"] = obj({
        "publicationId": ref("Hash"), "publicationHash": ref("Hash"),
        "head": ref("NullableHash"), "editions": arr(ref("EditionListing"), 2048)})
    defs["Manifest"] = record("manifest", {
        "publisherId": ref("Hash"), "createdAt": ref("Timestamp"),
        "publications": arr(ref("PublicationListing"), 64),
        "featuredEdition": ref("NullableHash")},
        **{"$comment": "Runtime caps total edition listings at2048, validates references, and rejects duplicate IDs."})
    defs["Authority"] = record("authority", {
        "publisherId": ref("Hash"), "publisherHash": ref("Hash"),
        "epoch": {"type": "integer", "minimum": 0, "maximum": 32},
        "previous": ref("NullableHash"), "activeKeys": arr(ref("KeyDescriptor"), 8, 1, True),
        "createdAt": ref("Timestamp")},
        allOf=seq_previous("epoch", 0) + [
            {"if": {"properties": {"epoch": {"const": 0}}},
             "then": {"properties": {"activeKeys": {"maxItems": 1}}}}])
    defs["Snapshot"] = record("snapshot", {
        "publisherId": ref("Hash"), "publisherHash": ref("Hash"),
        "authorityHash": ref("Hash"), "manifestHash": ref("Hash"),
        "treeRoot": ref("Hash"),
        "leafCount": {"type": "integer", "minimum": 1, "maximum": 65536},
        "sequence": positive, "previous": ref("NullableHash"), "createdAt": ref("Timestamp")},
        allOf=seq_previous("sequence", 1))
    defs["WebAuthnProof"] = obj({
        "profile": {"const": "webauthn-es256-v1"},
        "purpose": {"enum": ["authority", "key-accept", "snapshot"]},
        "commitmentHash": ref("Hash"), "keyId": ref("Hash"), "nonce": ref("Hash"),
        "credentialId": binary(1366, 2), "clientDataJSON": binary(5462, 2),
        "authenticatorData": binary(50, 50), "signature": binary(96, 11)})
    defs["AuthorityCertificate"] = obj({
        "body": ref("Authority"), "approvals": arr(ref("WebAuthnProof"), 9, 1)})
    defs["InclusionProof"] = obj({
        "index": {"type": "integer", "minimum": 0, "maximum": 65535},
        "siblings": arr(ref("Hash"), 16)})
    defs["Record"] = {"oneOf": [ref(name) for name in
                               ("Publisher", "Publication", "Document", "Source", "Asset", "Edition", "Manifest")]}
    defs["RecordEntry"] = obj({"hash": ref("Hash"), "record": ref("Record"), "proof": ref("InclusionProof")})
    defs["Bundle"] = record("bundle", {
        "snapshot": ref("Snapshot"), "authorization": ref("WebAuthnProof"),
        "authorityChain": arr(ref("AuthorityCertificate"), 33, 1),
        "records": arr(ref("RecordEntry"), 512, 1)},
        **{"$comment": "Cross-field cryptographic and graph invariants require the protocol verifier."})
    return {"$schema": "https://json-schema.org/draft/2020-12/schema",
            "$id": "https://manifest.page/schemas/v1/protocol.schema.json",
            "title": "Manifest v1 publication bundle",
            "$ref": "#/$defs/Bundle", "$defs": defs}


def validate_schema(bundle: dict[str, Any], schema: dict[str, Any]) -> None:
    try:
        Draft202012Validator(schema, format_checker=FormatChecker()).validate(bundle)
    except Exception as exc:
        raise ProtocolError("SCHEMA_INVALID", str(exc).splitlines()[0]) from exc


def verify_authority(chain: list[dict[str, Any]], publisher: dict[str, Any]) -> dict[str, Any]:
    genesis_hash = record_hash(publisher)
    founding = publisher["foundingKey"]
    validate_key(founding)
    if publisher["publisherId"] != publisher_id(founding["publicKey"]):
        fail("INVALID_AUTHORITY", "Publisher fingerprint mismatch")
    previous = None
    previous_keys: dict[str, Any] = {}
    for epoch, certificate in enumerate(chain):
        body, approvals = certificate["body"], certificate["approvals"]
        if (body["epoch"] != epoch or body["publisherId"] != publisher["publisherId"]
                or body["publisherHash"] != genesis_hash
                or body["previous"] != (record_hash(previous) if previous is not None else None)):
            fail("INVALID_AUTHORITY", "Authority chain discontinuity")
        keys = body["activeKeys"]
        ids = [key["keyId"] for key in keys]
        credentials = [key["credentialId"] for key in keys]
        if (ids != sorted(ids, key=lambda value: unb64(value, 32))
                or len(set(ids)) != len(ids) or len(set(credentials)) != len(credentials)):
            fail("INVALID_AUTHORITY", "Keys must be uniquely identified and sorted")
        for key in keys:
            validate_key(key)
        current_keys = {key["keyId"]: key for key in keys}
        if epoch == 0:
            if keys != [founding]:
                fail("INVALID_AUTHORITY", "Incorrect genesis authority")
            authorizers = {founding["keyId"]: founding}
            added: set[str] = set()
        else:
            authorizers = previous_keys
            added = set(current_keys) - set(previous_keys)
            for kid in set(current_keys) & set(previous_keys):
                if current_keys[kid] != previous_keys[kid]:
                    fail("INVALID_AUTHORITY", "Retained key descriptor was mutated")
        expected_order = sorted(approvals, key=lambda p: (p["purpose"], unb64(p["keyId"], 32)))
        if approvals != expected_order:
            fail("INVALID_AUTHORITY", "Approvals are unsorted")
        authorizations = [p for p in approvals if p["purpose"] == "authority"]
        acceptances = [p for p in approvals if p["purpose"] == "key-accept"]
        if (len(authorizations) != 1 or len(acceptances) != len(added)
                or len(approvals) != 1 + len(added)
                or {p["keyId"] for p in acceptances} != added):
            fail("INVALID_AUTHORITY", "Incorrect approval roles or cardinality")
        authorization = authorizations[0]
        if authorization["keyId"] not in authorizers:
            fail("INVALID_AUTHORITY", "Transition was not approved by a prior active key")
        commitment = record_hash(body)
        verify_webauthn(authorization, authorizers[authorization["keyId"]], "authority", commitment)
        for proof in acceptances:
            verify_webauthn(proof, current_keys[proof["keyId"]], "key-accept", commitment)
        previous, previous_keys = body, current_keys
    return previous


def verify_crypto_bundle(bundle: dict[str, Any], schema: dict[str, Any]) -> dict[str, Any]:
    """Verify encoding, schema, hashes, membership, authority and binding.

    This deliberately does not implement a browser HTML sanitizer, raster
    decoder, Markdown editor, storage transaction, or passkey ceremony.
    """
    if not isinstance(bundle, dict) or bundle.get("kind") != "bundle":
        fail("SCHEMA_INVALID", "Published verification requires kind=bundle; unsigned drafts use a separate decoder")
    if len(jcs(bundle)) > MAX_BUNDLE:
        fail("SIZE_LIMIT", "Uncompressed bundle exceeds limit")
    validate_schema(bundle, schema)
    snapshot = bundle["snapshot"]
    entries = bundle["records"]
    hashes_in = [entry["hash"] for entry in entries]
    if hashes_in != sorted(hashes_in, key=lambda value: unb64(value, 32)) or len(set(hashes_in)) != len(entries):
        fail("INVALID_PROOF", "Transported records must be unique and hash-sorted")
    if len({entry["proof"]["index"] for entry in entries}) != len(entries):
        fail("INVALID_PROOF", "Duplicate leaf index")
    records = {entry["hash"]: entry["record"] for entry in entries}
    publisher = records.get(snapshot["publisherHash"])
    if publisher is None or publisher["kind"] != "publisher":
        fail("MISSING_CONTENT", "PublisherRecord required")
    current = verify_authority(bundle["authorityChain"], publisher)
    if (snapshot["publisherId"] != publisher["publisherId"]
            or snapshot["authorityHash"] != record_hash(current)):
        fail("INVALID_AUTHORITY", "Snapshot authority binding mismatch")
    keys = {key["keyId"]: key for key in current["activeKeys"]}
    proof = bundle["authorization"]
    if proof["keyId"] not in keys:
        fail("INVALID_AUTHORITY", "Snapshot signer is not active")
    verify_webauthn(proof, keys[proof["keyId"]], "snapshot", snapshot_hash(snapshot))
    for entry in entries:
        if record_hash(entry["record"]) != entry["hash"]:
            fail("INVALID_HASH", "Record hash mismatch")
        verify_inclusion(unb64(entry["hash"], 32), entry["proof"]["index"], snapshot["leafCount"],
                         [unb64(value, 32) for value in entry["proof"]["siblings"]],
                         unb64(snapshot["treeRoot"], 32))
        item = entry["record"]
        if item["kind"] == "document" and len(item["html"].encode("utf-8")) > 262144:
            fail("SIZE_LIMIT", "Document exceeds UTF-8 byte budget")
        if item["kind"] == "asset":
            if len(unb64(item["data"])) != item["byteLength"]:
                fail("INVALID_ASSET", "Asset byteLength mismatch")
        if item["kind"] == "publication":
            if item["publicationId"] != publication_id(item["publisherId"], item["seed"]):
                fail("INVALID_HASH", "Publication ID mismatch")
            publication_rss_enabled(item)
        if item["kind"] == "edition":
            asset_ids = item["assetHashes"]
            if asset_ids != sorted(asset_ids, key=lambda value: unb64(value, 32)):
                fail("SCHEMA_INVALID", "assetHashes must be sorted")
    # A full snapshot can prove global sorted leaf order; a sparse subset cannot.
    if len(entries) == snapshot["leafCount"]:
        if [entry["proof"]["index"] for entry in entries] != list(range(len(entries))):
            fail("INVALID_PROOF", "Complete snapshot order is noncanonical")
    manifest = records.get(snapshot["manifestHash"])
    if manifest is None or manifest["kind"] != "manifest":
        fail("MISSING_CONTENT", "ManifestRecord required")
    if manifest["publisherId"] != snapshot["publisherId"]:
        fail("INVALID_AUTHORITY", "Manifest publisher mismatch")
    publication_ids: set[str] = set()
    edition_ids: set[str] = set()
    unavailable: list[str] = []
    for listing in manifest["publications"]:
        pid = listing["publicationId"]
        if pid in publication_ids:
            fail("SCHEMA_INVALID", "Duplicate catalog publication")
        publication_ids.add(pid)
        config = records.get(listing["publicationHash"])
        if (config is None or config["kind"] != "publication"
                or config["publicationId"] != pid or config["publisherId"] != snapshot["publisherId"]):
            fail("MISSING_CONTENT", "Catalog publication configuration required")
        local_ids = [item["editionHash"] for item in listing["editions"]]
        if listing["head"] is not None and listing["head"] not in local_ids:
            fail("SCHEMA_INVALID", "Catalog head is not listed")
        for item in listing["editions"]:
            eid = item["editionHash"]
            if eid in edition_ids:
                fail("SCHEMA_INVALID", "Duplicate catalog edition")
            edition_ids.add(eid)
            edition = records.get(eid)
            if edition is None:
                unavailable.append(eid)
                continue
            if (edition["kind"] != "edition" or edition["publicationId"] != pid
                    or edition["publisherId"] != snapshot["publisherId"]
                    or any(edition[field] != item[field] for field in ("sequence", "title", "createdAt"))):
                fail("SCHEMA_INVALID", "Edition/catalog mismatch")
            edition_config = records.get(edition["publicationHash"])
            dependencies = [edition["documentHash"], edition["publicationHash"]] + edition["assetHashes"]
            if edition["sourceHash"] is not None:
                dependencies.append(edition["sourceHash"])
            if any(dep not in records for dep in dependencies):
                unavailable.append(eid)
            else:
                if (edition_config["kind"] != "publication" or edition_config["publicationId"] != pid
                        or records[edition["documentHash"]]["kind"] != "document"
                        or any(records[h]["kind"] != "asset" for h in edition["assetHashes"])
                        or (edition["sourceHash"] is not None
                            and records[edition["sourceHash"]]["kind"] != "source")):
                    fail("SCHEMA_INVALID", "Reference kind mismatch")
            prior = records.get(edition["previous"])
            if prior is not None and (prior["kind"] != "edition"
                    or prior["publicationId"] != pid or prior["publisherId"] != snapshot["publisherId"]
                    or prior["sequence"] + 1 != edition["sequence"]):
                fail("SCHEMA_INVALID", "Available predecessor continuity failure")
    if len(edition_ids) > 2048:
        fail("SIZE_LIMIT", "Catalog exceeds total edition limit")
    if manifest["featuredEdition"] is not None and manifest["featuredEdition"] not in edition_ids:
        fail("SCHEMA_INVALID", "Featured edition is not listed")
    pixels = sum(r["width"] * r["height"] for r in records.values() if r["kind"] == "asset")
    if pixels > 12000000:
        fail("SIZE_LIMIT", "Asset pixel budget exceeded")
    return {"cryptographicValid": True, "contentPolicyValidated": False,
            "realPasskeyCeremonyValidated": False, "snapshotHash": snapshot_hash(snapshot),
            "publisherId": snapshot["publisherId"], "recordCount": len(records),
            "unavailableEditions": unavailable}


def check_gzip_header(data: bytes) -> int:
    """Bound optional fields before zlib parses them; zlib verifies CRCs."""
    if len(data) < 10:
        fail("INVALID_GZIP", "Truncated fixed gzip header")
    if data[:3] != b"\x1f\x8b\x08" or data[3] & 0xE0:
        fail("INVALID_GZIP", "Invalid gzip magic, method, or reserved flags")
    flags = data[3]
    position = 10

    def take(size: int) -> None:
        nonlocal position
        end = position + size
        if end > MAX_GZIP_HEADER:
            fail("SIZE_LIMIT", "gzip header exceeds budget")
        if end > len(data):
            fail("INVALID_GZIP", "Truncated optional gzip header field")
        position = end

    if flags & 0x04:  # FEXTRA: little-endian XLEN followed by that many bytes.
        take(2)
        extra_size = int.from_bytes(data[position - 2:position], "little")
        take(extra_size)
    for flag in (0x08, 0x10):  # FNAME and FCOMMENT include their NUL terminator.
        if flags & flag:
            end = data.find(b"\x00", position, min(len(data), MAX_GZIP_HEADER))
            if end < 0:
                if len(data) >= MAX_GZIP_HEADER:
                    fail("SIZE_LIMIT", "gzip header exceeds budget")
                fail("INVALID_GZIP", "Unterminated optional gzip header string")
            take(end + 1 - position)
    if flags & 0x02:  # FHCRC bytes count toward the header; zlib checks their value.
        take(2)
    return position


def bounded_gunzip(data: bytes) -> bytes:
    if len(data) > MAX_COMPRESSED_FILE:
        fail("SIZE_LIMIT", "Compressed file exceeds budget")
    check_gzip_header(data)
    decoder = zlib.decompressobj(16 + zlib.MAX_WBITS)
    try:
        result = decoder.decompress(data, MAX_BUNDLE + 1)
        if len(result) > MAX_BUNDLE or decoder.unconsumed_tail:
            fail("SIZE_LIMIT", "Decompressed bundle exceeds budget")
        result += decoder.flush(MAX_BUNDLE + 1 - len(result))
    except zlib.error as exc:
        raise ProtocolError("INVALID_GZIP", "gzip integrity failure") from exc
    if len(result) > MAX_BUNDLE:
        fail("SIZE_LIMIT", "Decompressed bundle exceeds budget")
    if not decoder.eof or decoder.unused_data:
        fail("INVALID_GZIP", "Truncated, trailing, or concatenated gzip data")
    return result


def decode_transport(data: bytes) -> dict[str, Any]:
    if data.startswith(b"https://"):
        try:
            url = data.decode("ascii").strip()
        except UnicodeDecodeError as exc:
            raise ProtocolError("INVALID_TRANSPORT", "URL must be ASCII") from exc
        if len(url) > MAX_URL:
            fail("SIZE_LIMIT", "URL exceeds budget")
        parts = urlsplit(url)
        if (parts.scheme, parts.netloc, parts.path, parts.query) != ("https", "manifest.page", "/read", ""):
            fail("INVALID_TRANSPORT", "Unexpected URL base")
        try:
            pairs = parse_qsl(parts.fragment, keep_blank_values=True, strict_parsing=True)
        except ValueError as exc:
            raise ProtocolError("INVALID_TRANSPORT", "Malformed fragment") from exc
        values = dict(pairs)
        if (len(values) != len(pairs) or set(values) - {"p", "e"} or "p" not in values
                or not values["p"] or "%" in parts.fragment or "+" in parts.fragment):
            fail("INVALID_TRANSPORT", "Duplicate, unknown, or encoded parameters")
        compressed = unb64(values["p"])
        if len(compressed) > MAX_COMPRESSED_URL:
            fail("SIZE_LIMIT", "Compressed URL payload exceeds budget")
        bundle = parse_json(bounded_gunzip(compressed), canonical=True)
        if "e" in values:
            unb64(values["e"], 32)
            # Manifest membership is checked after cryptographic inspection by the reader.
            bundle_entry = values["e"]
            manifests = [entry["record"] for entry in bundle.get("records", [])
                         if entry.get("record", {}).get("kind") == "manifest"]
            if not any(bundle_entry in [e["editionHash"] for p in m["publications"] for e in p["editions"]]
                       for m in manifests):
                fail("INVALID_TRANSPORT", "Selected edition is not listed")
        return bundle
    if data.startswith(b"\x1f\x8b"):
        return parse_json(bounded_gunzip(data), canonical=True)
    return parse_json(data, canonical=True)


def make_bundle(unsafe: bool = False) -> tuple[dict[str, Any], dict[str, Any]]:
    key1 = ec.derive_private_key(1, ec.SECP256R1())
    key2 = ec.derive_private_key(2, ec.SECP256R1())
    desc1, desc2 = descriptor_for(key1, "one"), descriptor_for(key2, "two")
    publisher = {"v": 1, "kind": "publisher", "publisherId": publisher_id(desc1["publicKey"]),
                 "foundingKey": desc1, "createdAt": STAMP}
    pid, phash = publisher["publisherId"], record_hash(publisher)
    authority0 = {"v": 1, "kind": "authority", "publisherId": pid, "publisherHash": phash,
                  "epoch": 0, "previous": None, "activeKeys": [desc1], "createdAt": STAMP}
    cert0 = {"body": authority0, "approvals": [
        make_software_proof(key1, desc1, "authority", record_hash(authority0), "authority-zero")]}
    authority1 = {"v": 1, "kind": "authority", "publisherId": pid, "publisherHash": phash,
                  "epoch": 1, "previous": record_hash(authority0),
                  "activeKeys": sorted([desc1, desc2], key=lambda d: unb64(d["keyId"], 32)),
                  "createdAt": STAMP}
    approvals = [
        make_software_proof(key1, desc1, "authority", record_hash(authority1), "authority-one"),
        make_software_proof(key2, desc2, "key-accept", record_hash(authority1), "key-two-accept")]
    cert1 = {"body": authority1, "approvals": sorted(approvals,
             key=lambda p: (p["purpose"], unb64(p["keyId"], 32)))}
    seed = b64(bytes(range(32)))
    publication = {"v": 1, "kind": "publication", "publisherId": pid,
                   "publicationId": publication_id(pid, seed), "seed": seed, "revision": 1,
                   "previous": None, "title": "Fixture Journal",
                   "description": "Deterministic protocol fixture.",
                   "branding": {"version": 1, "palette": "paper", "typeface": "serif",
                                "layout": "column", "accent": "#B53F39", "publisherMark": True}}
    html = '<h1 id="zine-title">Fixture</h1><p>Published from a <strong>software test key</strong>.</p>'
    if unsafe:
        html += '<script>globalThis.fixtureMustNeverExecute=true</script>'
    document = {"v": 1, "kind": "document", "mediaType": "text/html",
                "policy": "manifest-html/1", "html": html}
    source = {"v": 1, "kind": "source", "mediaType": "text/markdown",
              "dialect": "manifest-markdown/1",
              "text": "# Fixture\n\nPublished from a **software test key**.\n"}
    edition = {"v": 1, "kind": "edition", "publisherId": pid,
               "publicationId": publication["publicationId"], "sequence": 1,
               "previous": None, "title": "Fixture Edition", "createdAt": STAMP,
               "publicationHash": record_hash(publication), "documentHash": record_hash(document),
               "assetHashes": [], "sourceHash": record_hash(source)}
    edition_hash = record_hash(edition)
    manifest = {"v": 1, "kind": "manifest", "publisherId": pid, "createdAt": STAMP,
                "publications": [{"publicationId": publication["publicationId"],
                                  "publicationHash": record_hash(publication), "head": edition_hash,
                                  "editions": [{"editionHash": edition_hash, "sequence": 1,
                                                "title": edition["title"], "createdAt": STAMP}]}],
                "featuredEdition": edition_hash}
    records = [publisher, publication, document, source, edition, manifest]
    pairs = sorted([(record_hash(r), r) for r in records], key=lambda p: unb64(p[0], 32))
    leaves = [unb64(pair[0], 32) for pair in pairs]
    snapshot = {"v": 1, "kind": "snapshot", "publisherId": pid, "publisherHash": phash,
                "authorityHash": record_hash(authority1), "manifestHash": record_hash(manifest),
                "treeRoot": b64(merkle_root(leaves)), "leafCount": len(leaves),
                "sequence": 1, "previous": None, "createdAt": STAMP}
    authorization = make_software_proof(key2, desc2, "snapshot", snapshot_hash(snapshot),
                                        "snapshot-unsafe" if unsafe else "snapshot-safe")
    bundle = {"v": 1, "kind": "bundle", "snapshot": snapshot, "authorization": authorization,
              "authorityChain": [cert0, cert1],
              "records": [{"hash": h, "record": r,
                           "proof": {"index": i, "siblings": [b64(x) for x in inclusion_proof(leaves, i)]}}
                          for i, (h, r) in enumerate(pairs)]}
    return bundle, {"private": key2, "descriptor": desc2, "publisher": publisher,
                    "publication": publication, "edition": edition, "document": document}


def write_json(path: Path, value: Any, canonical: bool = True) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if canonical:
        path.write_bytes(jcs(value))
    else:
        path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def generate(out: Path) -> dict[str, Any]:
    out.mkdir(parents=True, exist_ok=True)
    schema = build_schema()
    Draft202012Validator.check_schema(schema)
    write_json(out / "protocol.schema.json", schema, canonical=False)
    bundle, context = make_bundle()
    result = verify_crypto_bundle(bundle, schema)
    encoded = jcs(bundle)
    compressed = gzip.compress(encoded, compresslevel=9, mtime=0)
    url = "https://manifest.page/read#p=" + b64(compressed)
    if len(url) > MAX_URL or len(compressed) > MAX_COMPRESSED_URL:
        fail("SIZE_LIMIT", "Generated valid fixture exceeds URL limits")
    write_json(out / "fixtures" / "valid.bundle.json", bundle)
    (out / "fixtures" / "valid.manifest").write_bytes(compressed)
    (out / "fixtures" / "valid.url.txt").write_text(url + "\n", encoding="ascii")
    for entry in bundle["records"]:
        (out / "fixtures" / (entry["record"]["kind"] + ".canonical.json")).write_bytes(jcs(entry["record"]))
    (out / "fixtures" / "snapshot.canonical.json").write_bytes(jcs(bundle["snapshot"]))
    proof = bundle["authorization"]
    for name in ("clientDataJSON", "authenticatorData", "signature"):
        (out / "fixtures" / (name + ".bin")).write_bytes(unb64(proof[name]))
    (out / "fixtures" / "signature.p1363.bin").write_bytes(der_to_raw(unb64(proof["signature"])))
    (out / "fixtures" / "challenge.bin").write_bytes(challenge(proof))

    cases: list[dict[str, Any]] = []
    def mutation(name: str, value: dict[str, Any], expected: str) -> None:
        path = "fixtures/" + name + ".bundle.json"
        write_json(out / path, value)
        cases.append({"name": name, "file": path, "expectedError": expected})

    bad = copy.deepcopy(bundle)
    next(e for e in bad["records"] if e["record"]["kind"] == "document")["record"]["html"] += "<p>Tampered</p>"
    mutation("tampered-record", bad, "INVALID_HASH")
    bad = copy.deepcopy(bundle)
    signature = bytearray(unb64(bad["authorization"]["signature"]))
    signature[-1] ^= 1
    bad["authorization"]["signature"] = b64(signature)
    mutation("tampered-signature", bad, "INVALID_SIGNATURE")
    for name, options, expected in [
        ("wrong-origin", {"origin": "https://attacker.invalid"}, "WRONG_ORIGIN"),
        ("wrong-rp", {"rp_id": "attacker.invalid"}, "WRONG_ORIGIN"),
        ("missing-user-verification", {"flags": 0x01}, "INVALID_PROOF")]:
        bad = copy.deepcopy(bundle)
        bad["authorization"] = make_software_proof(context["private"], context["descriptor"],
            "snapshot", snapshot_hash(bundle["snapshot"]), name, **options)
        mutation(name, bad, expected)
    bad = copy.deepcopy(bundle)
    bad["records"][0]["proof"]["siblings"][0] = b64(bytes(32))
    mutation("tampered-merkle-proof", bad, "INVALID_PROOF")
    bad = copy.deepcopy(bundle)
    bad["authorityChain"][1]["body"]["previous"] = b64(bytes(32))
    mutation("authority-discontinuity", bad, "INVALID_AUTHORITY")
    bad = copy.deepcopy(bundle)
    bad["snapshot"]["sequence"] = 2
    mutation("sequence-null-predecessor", bad, "SCHEMA_INVALID")

    unsafe, _ = make_bundle(unsafe=True)
    verify_crypto_bundle(unsafe, schema)
    write_json(out / "fixtures" / "signed-unsafe-html.bundle.json", unsafe)
    sparse = copy.deepcopy(bundle)
    sparse["records"] = [e for e in sparse["records"] if e["record"]["kind"] not in ("document", "source")]
    sparse_result = verify_crypto_bundle(sparse, schema)
    write_json(out / "fixtures" / "sparse.bundle.json", sparse)

    canonical_inputs = [
        {"name": "utf16-key-order", "input": {"\ue000": "BMP", "\U00010000": "astral", "a": "ASCII"}},
        {"name": "escaping", "input": {"text": "\b\t\n\f\r\u0000\"\\/\u2028\u2029", "emoji": "🗞️"}},
        {"name": "safe-integers", "input": {"zero": 0, "maximum": MAX_INT, "values": [True, False, None]}},
    ]
    canonical_vectors = []
    for vector in canonical_inputs:
        raw = jcs(vector["input"])
        canonical_vectors.append({**vector, "canonicalUtf8Base64url": b64(raw),
                                  "canonicalHex": raw.hex(), "sha256": b64(sha(raw))})
    trees = []
    for size in (0, 1, 2, 3, 5, 8, 17):
        leaves = [sha(("leaf-" + str(i)).encode("ascii")) for i in range(size)]
        trees.append({"leafCount": size, "leaves": [b64(x) for x in leaves],
                      "root": b64(merkle_root(leaves)),
                      "proofs": [{"index": i, "siblings": [b64(x) for x in inclusion_proof(leaves, i)]}
                                 for i in range(size)]})
    vectors = {"fixtureClass": LABEL, "productionEligible": False,
               "fixturePrivateScalarsDecimal": [1, 2],
               "noncePolicy": "Deterministic test nonces only; production requires CSPRNG nonces.",
               "canonicalJson": canonical_vectors, "merkle": trees,
               "identifiers": {"publisherId": context["publisher"]["publisherId"],
                              "foundingKeyId": context["publisher"]["foundingKey"]["keyId"],
                              "publicationId": context["publication"]["publicationId"],
                              "snapshotHash": snapshot_hash(bundle["snapshot"]),
                              "treeRoot": bundle["snapshot"]["treeRoot"],
                              "recordHashes": {e["record"]["kind"]: e["hash"] for e in bundle["records"]}},
               "assertion": {"challengeHex": challenge(proof).hex(),
                             "clientDataSHA256": b64(sha(unb64(proof["clientDataJSON"]))),
                             "signedBytesBase64url": b64(unb64(proof["authenticatorData"]) +
                                                       sha(unb64(proof["clientDataJSON"]))),
                             "signatureDERBase64url": proof["signature"],
                             "signatureP1363Base64url": b64(der_to_raw(unb64(proof["signature"])))},
               "validBundle": {"file": "fixtures/valid.bundle.json", "expected": result,
                               "canonicalBytes": len(encoded), "compressedBytes": len(compressed),
                               "urlCharacters": len(url)},
               "invalidBundles": cases,
               "sparseBundle": {"file": "fixtures/sparse.bundle.json", "expected": sparse_result},
               "signedUnsafeHtml": {"file": "fixtures/signed-unsafe-html.bundle.json",
                                    "cryptographicValid": True,
                                    "requiredReaderOutcome": "CONTENT_POLICY_VIOLATION",
                                    "mustExecute": False}}
    write_json(out / "vectors.json", vectors, canonical=False)
    return {"fixtureClass": LABEL, "recordCount": len(bundle["records"]),
            "canonicalBytes": len(encoded), "compressedBytes": len(compressed),
            "urlCharacters": len(url), "invalidCases": len(cases)}


def check(out: Path) -> dict[str, Any]:
    schema = json.loads((out / "protocol.schema.json").read_text())
    Draft202012Validator.check_schema(schema)
    vectors = json.loads((out / "vectors.json").read_text())
    count = 0
    for vector in vectors["canonicalJson"]:
        raw = jcs(vector["input"])
        assert raw.hex() == vector["canonicalHex"]
        assert b64(raw) == vector["canonicalUtf8Base64url"]
        assert b64(sha(raw)) == vector["sha256"]
        count += 1
    # Explicit independent expectation catches Unicode-codepoint sorting errors.
    ordered = jcs({"a": "ASCII", "\ue000": "BMP", "\U00010000": "astral"})
    assert ordered == '{"a":"ASCII","𐀀":"astral","":"BMP"}'.encode("utf-8")
    for vector in vectors["merkle"]:
        leaves = [unb64(x, 32) for x in vector["leaves"]]
        root = merkle_root(leaves)
        assert b64(root) == vector["root"] and root == merkle_frontier(leaves)
        for proof in vector["proofs"]:
            verify_inclusion(leaves[proof["index"]], proof["index"], len(leaves),
                             [unb64(x, 32) for x in proof["siblings"]], root)
            count += 1
    for size in (4, 6, 7, 9, 15, 16, 31, 32, 33, 255, 256, 257, 65535, 65536):
        leaves = [sha(("max-depth-leaf-" + str(i)).encode()) for i in range(size)]
        root = merkle_root(leaves)
        assert root == merkle_frontier(leaves)
        for index in sorted({0, size // 2, size - 1}):
            path = inclusion_proof(leaves, index)
            verify_inclusion(leaves[index], index, size, path, root)
            assert len(path) <= 16
            count += 1
    for filename in ("valid.bundle.json", "valid.manifest", "valid.url.txt"):
        bundle = decode_transport((out / "fixtures" / filename).read_bytes())
        result = verify_crypto_bundle(bundle, schema)
        assert result == vectors["validBundle"]["expected"]
        count += 1
    raw = (out / "fixtures" / "signature.bin").read_bytes()
    assert raw_to_der(der_to_raw(raw)) == raw
    for case in vectors["invalidBundles"]:
        bundle = parse_json((out / case["file"]).read_bytes(), canonical=True)
        try:
            verify_crypto_bundle(bundle, schema)
        except ProtocolError as exc:
            assert exc.code == case["expectedError"], (case["name"], exc.code, case["expectedError"])
        else:
            raise AssertionError("Accepted invalid fixture: " + case["name"])
        count += 1
    sparse = parse_json((out / vectors["sparseBundle"]["file"]).read_bytes(), canonical=True)
    assert verify_crypto_bundle(sparse, schema) == vectors["sparseBundle"]["expected"]
    unsafe = parse_json((out / vectors["signedUnsafeHtml"]["file"]).read_bytes(), canonical=True)
    assert verify_crypto_bundle(unsafe, schema)["cryptographicValid"] is True
    # These byte inputs must be rejected even though ordinary JSON parsers may accept them.
    for raw in (b'{"a":1,"a":2}', b'{"n":-0}', b'{"n":1.0}', b'{"n":1e0}',
                b'{"n":9007199254740992}', b'{"s":"\\ud800"}', b'{"x":NaN}', b' {"a":1}'):
        try:
            parse_json(raw, canonical=True)
        except ProtocolError:
            count += 1
        else:
            raise AssertionError("Accepted forbidden JSON bytes: " + repr(raw))
    for bad in (gzip.compress(b"x" * (MAX_BUNDLE + 1), mtime=0),
                gzip.compress(b"{}", mtime=0) + gzip.compress(b"{}", mtime=0),
                gzip.compress(b"{}", mtime=0)[:-1]):
        try:
            bounded_gunzip(bad)
        except ProtocolError:
            count += 1
        else:
            raise AssertionError("Accepted invalid gzip")
    # Optional gzip fields are read within a bounded header before decompression.
    basic = gzip.compress(b"{}", mtime=0)

    def header(flags: int, fields: bytes = b"") -> bytes:
        return basic[:3] + bytes([flags]) + basic[4:10] + fields

    all_fields = header(0x1F, b"\x03\x00xyzfilename\x00comment\x00")
    all_fields += struct.pack("<H", zlib.crc32(all_fields) & 0xFFFF)
    exact_header = header(0x08, b"n" * (MAX_GZIP_HEADER - 11) + b"\x00")
    for good in (all_fields + basic[10:], exact_header + basic[10:]):
        assert bounded_gunzip(good) == b"{}"
        count += 1
    invalid_headers = (
        ("fixed header truncation", basic[:9], "INVALID_GZIP"),
        ("reserved flags", header(0x20) + basic[10:], "INVALID_GZIP"),
        ("compression method", basic[:2] + b"\x00" + basic[3:], "INVALID_GZIP"),
        ("truncated XLEN", header(0x04, b"\x03"), "INVALID_GZIP"),
        ("truncated FEXTRA", header(0x04, b"\x03\x00xy"), "INVALID_GZIP"),
        ("truncated FNAME", header(0x08, b"filename"), "INVALID_GZIP"),
        ("truncated FCOMMENT", header(0x10, b"comment"), "INVALID_GZIP"),
        ("truncated FHCRC", header(0x02, b"\x00"), "INVALID_GZIP"),
        ("wrong FHCRC", all_fields[:-1] + bytes([all_fields[-1] ^ 1]) + basic[10:], "INVALID_GZIP"),
        ("oversized FNAME", header(0x08, b"n" * (MAX_GZIP_HEADER - 10) + b"\x00") + basic[10:], "SIZE_LIMIT"),
        ("oversized FCOMMENT", header(0x10, b"c" * (MAX_GZIP_HEADER - 10) + b"\x00") + basic[10:], "SIZE_LIMIT"),
        ("oversized FEXTRA", header(0x04, struct.pack("<H", MAX_GZIP_HEADER - 11) + b"x" * (MAX_GZIP_HEADER - 11)) + basic[10:], "SIZE_LIMIT"),
        ("FHCRC beyond header limit", header(0x0A, b"n" * (MAX_GZIP_HEADER - 11) + b"\x00\x00\x00") + basic[10:], "SIZE_LIMIT"),
        ("oversized compressed file", basic + b"\x00" * (MAX_COMPRESSED_FILE + 1 - len(basic)), "SIZE_LIMIT"),
    )
    for name, bad, expected in invalid_headers:
        try:
            bounded_gunzip(bad)
        except ProtocolError as exc:
            assert exc.code == expected, (name, exc.code, expected)
            count += 1
        else:
            raise AssertionError("Accepted invalid gzip: " + name)
    # Published verification never falls back to the separate unsigned-draft format.
    draft = {"v": 1, "kind": "draft", "draft": True, "createdAt": STAMP,
             "title": "Unsigned recovery", "markdown": "Local draft text",
             "publication": {"title": "Fixture", "description": "",
                             "branding": {"version": 1, "palette": "paper", "typeface": "serif",
                                          "layout": "column", "accent": "#334455", "publisherMark": True}},
             "assets": []}
    for payload in (jcs(draft), gzip.compress(jcs(draft), mtime=0)):
        try:
            verify_crypto_bundle(decode_transport(payload), schema)
        except ProtocolError as exc:
            assert exc.code == "SCHEMA_INVALID"
            count += 1
        else:
            raise AssertionError("Accepted unsigned draft as a published bundle")
    return {"status": "passed", "checks": count,
            "fixtureClass": LABEL, "realPasskeyCeremonyValidated": False,
            "contentPolicyValidated": False}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    generate_parser = commands.add_parser("generate")
    generate_parser.add_argument("--out", type=Path, default=Path(__file__).parent)
    check_parser = commands.add_parser("check")
    check_parser.add_argument("--dir", type=Path, default=Path(__file__).parent)
    verify_parser = commands.add_parser("verify")
    verify_parser.add_argument("file", type=Path)
    verify_parser.add_argument("--schema", type=Path, default=Path(__file__).with_name("protocol.schema.json"))
    args = parser.parse_args()
    try:
        if args.command == "generate":
            result = generate(args.out)
        elif args.command == "check":
            result = check(args.dir)
        else:
            schema = json.loads(args.schema.read_text())
            with args.file.open("rb") as source:
                payload = source.read(MAX_COMPRESSED_FILE + 1)
            if len(payload) > MAX_COMPRESSED_FILE:
                fail("SIZE_LIMIT", "Input file exceeds the published transport ceiling")
            result = verify_crypto_bundle(decode_transport(payload), schema)
        print(json.dumps(result, indent=2))
        return 0
    except (ProtocolError, AssertionError) as exc:
        print(json.dumps({"status": "failed", "code": getattr(exc, "code", "ASSERTION_FAILED"),
                          "message": str(exc)}, indent=2), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

