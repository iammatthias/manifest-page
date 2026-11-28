# Manifest v1 protocol conformance package

This directory contains a strict JSON Schema and an executable encoding and cryptographic reference for Manifest v1. It is designed to become the shared compatibility gate for TypeScript and a future Rust implementation.

## Contents

- **protocol.schema.json** defines closed Draft 2020-12 schemas for keys, publisher/publication/content/edition/manifest records, authority certificates, passkey-shaped proofs, snapshots, Merkle witnesses, and bundles.
- **reference.py** generates fixtures, checks conformance, and verifies an individual bundle's cryptographic structure.
- **vectors.json** contains actual canonical bytes, hashes, tree roots, inclusion proofs, signature inputs, and expected results.
- **fixtures/** contains canonical JSON records, a complete signed bundle, its gzip file and URL, binary WebAuthn assertion fields, sparse content, eight invalid bundles, and a validly signed unsafe-content case.
- **check-report.json** records the successful check performed while producing this package.
- **requirements.txt** pins the Python libraries used for that check.

The schema identifier names its intended documentation location. All schema references are local; running these commands performs no HTTP fetch.

## Run

Use Python 3.10 or newer. From this directory, the complete commands are:

~~~sh
python3 -m pip install -r requirements.txt
python3 reference.py check
python3 reference.py verify fixtures/valid.bundle.json
python3 reference.py verify fixtures/valid.manifest
python3 reference.py verify fixtures/valid.url.txt
~~~

Regenerate the committed fixtures with:

~~~sh
python3 reference.py generate
python3 reference.py check
~~~

Generation uses deterministic ECDSA signatures through the cryptography library. The pinned dependencies support that operation. Gzip is produced with mtime zero. Snapshot and record identity are calculated from canonical uncompressed bytes, so a different correct compressor may produce a different URL for the same identity.

## What the checks establish

The checked run passed **121 checks**, including:

- Restricted RFC 8785 canonical JSON with safe nonnegative integers, exact Unicode preservation, and property sorting by UTF-16 code units.
- Actual canonical UTF-8 byte fixtures, including an astral-versus-BMP property-order case.
- Domain-separated publisher, key, publication, record, snapshot, and challenge hashes.
- Recursive RFC 9162 Merkle construction checked against an independent iterative frontier construction.
- Every inclusion proof for fixture trees with 1, 2, 3, 5, 8, and 17 leaves, plus boundary checks up to 65,536 leaves.
- A founding authority certificate, a second-key acceptance, a prior-key authorization, and a snapshot signed by the newly authorized key.
- Correct DER parsing, fixed-width P1363 conversion, and verification of the exact original client-data bytes.
- Origin, RP ID hash, user-verification flag, challenge, credential, and active-key checks.
- Tampered records, tampered signatures, wrong origin, wrong RP ID, missing user verification, modified Merkle proofs, discontinuous authority, and invalid sequence/predecessor combinations.
- Bounded gzip rejection for oversized output, compressed files above 2 MiB, truncated members, and concatenated members.
- A 1,024-byte gzip-header ceiling, including bounded FEXTRA, FNAME, FCOMMENT, and FHCRC parsing; reserved flags, invalid methods, truncated optional fields, and header-CRC failures are rejected. Zlib verifies gzip integrity. A header exactly at the cap and a valid combination of optional fields are accepted.
- Duplicate JSON keys, noncanonical JSON, floats, exponents, unsafe integers, and surrogate rejection.
- Sparse availability while preserving the original signed snapshot.
- Explicit rejection of unsigned draft-kind payloads by the published-bundle verifier, through both canonical JSON and gzip input paths.

## Software fixture classification

**Every signature in this directory was created by a software fixture key.**

The two private scalars are the public values 1 and 2, and fixture nonces are deterministic. These values exist solely for reproducible tests. They are unsuitable for production credentials or publications.

A successful check proves the encoded signature relationship under the protocol. It does not prove a human interaction, an authenticator ceremony, hardware key protection, or a real-world identity. The reference returns realPasskeyCeremonyValidated as false.

Production authoring must use the browser's credential API, fresh cryptographically secure randomness, the required user-verification ceremony, and the platform integration tests specified in the PRD. Those tests are separate evidence.

## Content policy boundary

The reference intentionally stops before browser rendering and raster decoding. Its result includes contentPolicyValidated as false. It is not a production HTML sanitizer or complete reader.

**signed-unsafe-html.bundle.json** has a valid cryptographic signature and contains a prohibited script element. The reference deliberately confirms its cryptographic validity. A conforming reader must return CONTENT_POLICY_VIOLATION before DOM insertion and must never execute the script.

The v1 rendered-content allowlist is h1 through h6, p, blockquote, ol, ul, li, pre, code, strong, em, a, hr, br, and img. Tables, deletion markup, figure/caption elements, arbitrary CSS, raw author HTML, and active embeds are outside this profile. Raw author HTML in Markdown is rejected during preparation.

Signed image markup uses data-asset with a complete asset hash and alt text, without src. Only the validated reader creates a local Blob URL after validating raster bytes. Source Markdown uses asset: followed by the optimized asset hash.

## Semantic checks beyond JSON Schema

A JSON Schema alone cannot establish the following requirements. The cryptographic reference implements the first group; the production application must additionally implement the second group.

### Included in this reference

- Full hashes, curve points, credential bytes, Base64url canonicality, authority transitions, and assertion signatures.
- sequence or revision equals 1 if and only if previous is null.
- Authority epoch zero has previous null and the founding key; subsequent epochs link to the immediately preceding record.
- Unique and correctly sorted full hash arrays, key descriptors, approvals, and record entries.
- Available predecessor relationships, catalog ownership, reference kinds, manifest heads, and featured-edition membership.
- Full-snapshot leaf ordering when all records are present. For a sparse subset, only supplied subset ordering and membership can be established; omitted global order cannot be inferred.
- Source and content record bytes, UTF-8 HTML byte limits, asset byteLength, aggregate advertised pixel limits, and global bundle limits.

### Required production checks outside this reference

- Strict inert HTML parsing and per-tag attribute validation without resource fetches.
- MIME sniffing, actual raster dimensions, animation detection, image decoding, and pixel-budget enforcement.
- Safe DOM construction, source/rich editor behavior, and source-HTML rejection.
- Revision-bound preparation, local transactions, cancellation, passkey platform behavior, and project backup/import.
- Reader-cache provenance and availability resolution across multiple received snapshots.
- Time/resource responsiveness on the supported devices and browser compatibility.

Preparation has no clock expiration. Its validity is bound to the local draft revision, project/settings revision, selected head, authority state, policy, and output format; it can also be discarded explicitly. Preparation is a local SDK object and is intentionally outside this transport schema.

Unsigned DraftShare artifacts use their separate schema and decoder. This reference verifies published bundles only and rejects kind equal to draft; a signature failure never triggers unsigned-draft fallback. The CLI bounds file reads before decoding and does not implement draft-share inspection.

## Fixed branding fields

The schema fixes branding.version to 1, palette to paper/night/newsprint, typeface to serif/sans/mono, layout to column/folio, accent to uppercase #RRGGBB, and publisherMark to a boolean. These values select trusted application definitions.

## Sources

- RFC 8785: https://www.rfc-editor.org/rfc/rfc8785.html
- RFC 9162 section 2.1: https://www.rfc-editor.org/rfc/rfc9162.html
- WebAuthn Level 3: https://www.w3.org/TR/webauthn-3/
- RFC 1952: https://www.rfc-editor.org/rfc/rfc1952.html
- JSON Schema Draft 2020-12: https://json-schema.org/draft/2020-12

