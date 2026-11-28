# Manifest v1 Protocol and Security Specification

Status: normative implementation specification for the first complete release. Requirements using MUST, MUST NOT, SHOULD, and MAY have their usual engineering meanings. This specification defines portable publication artifacts. It does not claim global consensus, globally current key revocation, or deletion of copies.

## 1. Architecture and trust boundaries

**MP-PRO-001.** All authoring, preparation, passkey interaction, hashing, compression, verification, and project persistence execute on the authorized human device or agent runtime. Cloudflare serves application assets and public documentation. Publication payloads remain in browser fragments or explicitly exported files.

**MP-PRO-002.** Production authoring runs at https://studio.manifest.page. The WebAuthn relying-party identifier is exactly studio.manifest.page. Public reading runs at https://manifest.page. These origins have separate local databases. The public reader has no signing adapter or access to the studio database.

**MP-PRO-003.** The reader executes trusted application code and renders only the inert content profile in section 10. Author JavaScript, arbitrary CSS, raw HTML entry, iframe embeds, forms, and active documents are outside v1. A valid signature never exempts content from the reader's content policy.

**MP-PRO-004.** A snapshot is a publisher-signed share selection. Its manifest describes the publications and editions selected for that snapshot. The author's local project retains broader drafts and history. A subsequent share selection creates a new signed snapshot. Re-exporting an existing signed snapshot, including a sparse export with valid proofs, preserves that snapshot's authorization.

**MP-PRO-005.** Publisher identity means control of a founding cryptographic identity and its received authorization history. Display titles, mastheads, and publisher marks are labels and styling. The application maintains no name registry.

**MP-PRO-006.** Every fully navigable shared edition requires its bytes in the bundle or in the recipient's verified local cache. Hashes and proofs authenticate supplied data. They do not locate a remote copy. No automatic network lookup is permitted when a referenced record is missing.

## 2. Encoding and identifiers

**MP-PRO-010.** All protocol JSON uses UTF-8 and RFC 8785 JSON Canonicalization Scheme (JCS). Object member ordering is the JCS order, including its UTF-16 comparison rule. Implementations MUST reject duplicate member names, malformed UTF-8, unpaired Unicode surrogates, unknown properties on versioned protocol objects, and incompatible versions. Strings retain their original Unicode code points; implementations MUST NOT silently normalize them. After duplicate-aware parsing, the received decompressed Bundle bytes must equal the JCS serialization of that entire Bundle. This supplies a deterministic canonical-input check without depending on object-property order retained by a host-language parser.

**MP-PRO-011.** Numbers are non-negative integers from 0 through 9,007,199,254,740,991, further restricted by each field. Floating-point numbers, negative zero, and exponent notation in received canonical records are rejected. The writer emits canonical JSON. The receiver verifies that each transported canonical record reserializes identically before hashing. Record strings such as HTML and Markdown preserve their exact supplied contents.

**MP-PRO-012.** Binary fields use unpadded Base64url with the RFC 4648 URL-safe alphabet. Decoders reject padding, whitespace, alternate alphabets, invalid length, and nonzero unused trailing bits. A SHA-256 digest is exactly 32 decoded bytes and 43 encoded characters. Abbreviations are display-only; every comparison, reference, proof, and lookup uses the complete digest.

The identifier functions below concatenate the UTF-8 domain string, including one terminal U+0000 NUL byte, with canonical JSON bytes:

| Value | Domain string before the NUL | Canonical input |
| --- | --- | --- |
| keyId | manifest:key:1 | PublicKey |
| publisherId | manifest:publisher:1 | Founding PublicKey |
| publicationId | manifest:publication:1 | Object containing publisherId and seed |
| record hash | manifest:record:1 | Complete versioned record |
| snapshot hash | manifest:snapshot:1 | Complete Snapshot |
| WebAuthn challenge | manifest:webauthn:1 | Object containing purpose, commitmentHash, keyId, nonce |

Each resulting value is the Base64url SHA-256 digest. The challenge is passed to WebAuthn as its raw 32 bytes. Fields named previous, publisherHash, authorityHash, manifestHash, publicationHash, documentHash, sourceHash, and editionHash contain full record or snapshot hashes as specified below.

**MP-PRO-013.** Timestamps use exactly the UTC form YYYY-MM-DDTHH:mm:ss.SSSZ and must represent a real date. They are publisher claims used for presentation. Sequence and linkage, rather than wall-clock ordering, determine a received branch's structure.

**MP-PRO-014.** Hash identity is computed before gzip. Different conforming compression outputs may yield different share strings for the same signed snapshot. Signature bytes also remain outside snapshot identity.

## 3. Record contracts

All records contain v equal to 1 and the indicated kind. Nullable fields are present with null; they are never omitted. Arrays have explicit order. Descriptive text fields are plain Unicode text, never markup.

Limits expressed in characters count Unicode scalar values, matching JSON Schema string length. Limits expressed in bytes count encoded UTF-8 or decoded binary bytes as stated. User-interface truncation must preserve grapheme clusters even when a protocol limit is measured in scalar values.

### 3.1 Keys and publisher identity

PublicKey contains alg equal to ES256, crv equal to P-256, and x and y as exactly 32 decoded bytes each. The point must be valid on P-256 and must not be the point at infinity.

KeyDescriptor contains keyId, credentialId, and publicKey. The keyId is recomputed from publicKey. The credentialId is 1–1,024 decoded bytes. Credential transports, user-assigned key labels, and platform diagnostics remain local metadata.

PublisherRecord contains kind equal to publisher, publisherId, foundingKey, and createdAt. The foundingKey is a KeyDescriptor. The publisherId is recomputed from its publicKey. The record's full hash is the publisherHash used throughout its authority chain. PublisherRecord is immutable after enrollment; changing its timestamp creates a different record and cannot silently replace the record anchored by an existing authority certificate.

The random 32-byte WebAuthn user handle is generated before credential creation and kept in the local project. It is independent of the publisher fingerprint, which becomes available after key creation. Public verification does not require the user handle.

### 3.2 Publication

PublicationRecord contains kind equal to publication, publisherId, publicationId, seed, revision, previous, title, description, branding, and optional rssEnabled. rssEnabled is a boolean; absence means disabled without rewriting the canonical received record. New publication configurations explicitly initialize it to false. The signed catalog's selected publicationHash determines that publication's effective syndication policy for the selected feed items. RSS-EXTENSION.md defines consent and retained-snapshot behavior.

- seed is 32 random bytes created once for this publication.
- publicationId is recomputed from publisherId and seed.
- revision starts at 1. previous is null exactly when revision is 1, otherwise it is the full hash of its prior PublicationRecord. When that prior record is available, publisher/publication IDs and seed must match and revision must increase by exactly one.
- title is 1–160 characters; description is 0–1,024 characters.
- branding contains version equal to 1, palette, typeface, layout, accent, and publisherMark.
- palette is paper, night, or newsprint; typeface is serif, sans, or mono; layout is column or folio; accent is an uppercase six-digit hexadecimal RGB color with a leading #; publisherMark is a boolean.

These tokens select application-owned style definitions. They contain no CSS, fonts, or remote resource URLs. The visual token interpretation is versioned. Accessibility restrictions can prevent creation of an unreadable combination.

Every edition references the exact PublicationRecord used for that edition. A subsequent branding change leaves previous edition references intact.

### 3.3 Content and sources

DocumentRecord contains kind equal to document, mediaType equal to text/html, policy equal to manifest-html/1, and html. The HTML string is the frozen publication output and is limited to 262,144 UTF-8 bytes.

SourceRecord contains kind equal to source, mediaType equal to text/markdown, dialect equal to manifest-markdown/1, and text. It is included only when an author explicitly includes editable source. Draft state, comments, undo history, and discarded text are never implicitly added to a public source record.

The compiler's Markdown behavior is fixed by the declared dialect and conformance fixtures. The signature authenticates the stored DocumentRecord bytes. Verification never recompiles Markdown to decide whether those bytes are authentic.

Markdown image destinations use asset: followed by a complete optimized AssetRecord hash. The Markdown adapter recognizes that logical scheme and emits an img with data-asset and alt, without a src attribute. Raw HTML supplied in Markdown outside code is rejected at preparation with a source-location diagnostic. Literal code remains text. The dialect never grants additional HTML capabilities.

### 3.4 Raster assets

AssetRecord contains kind equal to asset, mediaType, width, height, byteLength, and data. mediaType is image/png, image/jpeg, or image/webp. data is Base64url of the final raster file. byteLength must equal its decoded length. Width and height must match the decoded image.

Assets are referred to by full record hash. A single identical asset can be shared by multiple editions in one bundle. Each edition lists at most three assets. V1 has no remote image URLs or lazy downloads.

### 3.5 Edition

EditionRecord contains kind equal to edition, publisherId, publicationId, sequence, previous, title, createdAt, publicationHash, documentHash, assetHashes, and sourceHash.

- sequence starts at 1.
- previous is null exactly when sequence is 1 and otherwise names its claimed predecessor EditionRecord.
- title is 1–160 characters.
- publicationHash references the exact publication configuration for this edition.
- documentHash references its DocumentRecord.
- assetHashes is a unique array sorted by raw digest bytes.
- sourceHash is null or a SourceRecord hash.

Publisher and publication identities must agree with the referenced publication configuration. Every asset used in the HTML must occur in assetHashes; every listed asset must be used. Extra hidden assets are rejected.

**MP-PRO-020.** previous is an authenticated lineage claim. If the predecessor is available, its publisherId and publicationId must match and its sequence must be exactly one less. If unavailable, the reader reports continuity as unverified. The reader must not present a complete verified history from a single predecessor digest.

Multiple valid editions can claim the same predecessor. They are distinct branches. An imported branch must never silently overwrite another branch solely because a timestamp or edition number is larger.

### 3.6 Publisher manifest

ManifestRecord contains kind equal to manifest, publisherId, createdAt, publications, and featuredEdition.

Each publication listing contains publicationId, publicationHash, head, and editions. publicationHash points to the display configuration used by the catalog. head is null or an editionHash present in that listing. Each edition listing contains editionHash, sequence, title, and createdAt.

- publications is the presentation order and contains at most 64 unique publication IDs.
- editions is the presentation order for that publication.
- Across the entire manifest there are at most 2,048 edition listings and no duplicate edition hash.
- featuredEdition is null or a listed edition hash.
- Listed metadata must equal the corresponding EditionRecord when that record is available.
- head means the publisher-selected head in this snapshot. The UI labels it accordingly.
- An empty manifest is valid for a publisher profile; publishing an edition link requires a listed default edition with its complete rendering dependencies.

A catalog cursor binds manifestHash, publicationId or null for the top level, the search/filter/order parameters, and the next array offset. A cursor is an opaque local navigation value and must be rejected if applied to a different manifest. Reader navigation changes no signed records.

## 4. Authority history and passkeys

### 4.1 Authority records

AuthorityRecord contains v equal to 1, kind equal to authority, publisherId, publisherHash, epoch, previous, activeKeys, and createdAt. Its record hash is the authorityHash.

Epoch zero has previous equal to null and exactly the founding key in activeKeys. Later epochs increment by one, reference the preceding AuthorityRecord hash, and preserve publisherId and publisherHash. activeKeys contains 1–8 unique KeyDescriptors, sorted by raw keyId digest bytes.

AuthorityCertificate contains body, an AuthorityRecord, and approvals, an array of WebAuthnProof values. Authority records and their certificates sit outside the content Merkle tree. Snapshot.authorityHash directly binds the current authority body. A portable bundle carries the contiguous chain from epoch zero to that body, with at most 32 transitions, meaning at most 33 certificates.

For epoch zero, require one authority-purpose proof from the founding key. For a transition, require one authority-purpose proof from a key active in the previous epoch. Every newly introduced public key additionally supplies a key-accept-purpose proof committing to the new AuthorityRecord. A previously active key being retained needs no new possession proof. Multiple approving keys do not weaken these requirements.

Every proof's commitmentHash equals the target AuthorityRecord hash. A key accepting its own enrollment cannot authorize the transition unless that key was already active in the previous epoch. The last active key cannot be removed without introducing and proving another key.

Approvals contain exactly one authority-purpose proof and exactly one key-accept-purpose proof per newly introduced key. Duplicates and unrelated proofs are rejected. Approvals are sorted by purpose in ASCII order and then by raw keyId bytes, with at most nine proofs per transition. Epoch zero contains only its founding authority-purpose proof.

### 4.2 Enrollment

**MP-PRO-030.** The studio requests a discoverable ES256 credential with user verification required and attestation preference none. It validates the creation response's type, origin, RP binding, public-key algorithm, credential identity, and user-verification result. It constructs PublisherRecord and epoch-zero AuthorityRecord, then obtains an assertion proving possession of the founding key over that authority body. Publisher creation completes only after this proof verifies locally.

Registration challenges are fresh 32-byte random values generated by the trusted studio code. A failed or cancelled enrollment does not create a confirmed publisher. An authenticator credential created before a later cancellation may remain in the user's credential manager; the application cannot promise to remove it.

Adding a key creates the new credential, constructs the next authority state, obtains its acceptance proof, and obtains an authorization proof from a currently active key. The local authority pointer advances only after all proofs validate and a storage transaction succeeds.

### 4.3 What retirement means

**MP-PRO-031.** An authority transition retires a key for descendants of that transition. The local application refuses new publications with a key outside the active set of its selected current authority.

A reader can only evaluate the authority history it has received. Older signed snapshots remain authentic under their included history. A newly received competing authority branch is shown as a conflict. The software provides no claim of globally immediate revocation, globally latest authority, or a unique global publishing head. Restoring an older project can create another valid branch.

A publisher identity survives additional credentials and key retirement because its founding fingerprint remains fixed. Losing every usable credential and every compatible recovery path prevents new authorizations for that identity. Local project files preserve data, not private signing keys.

**MP-PRO-032.** With attestation preference none and a self-contained founding public key, cryptographic verification establishes possession of that identity's signing key under the Manifest protocol. It does not establish a real-world identity, hardware-backed key storage, a trusted authenticator model, or human authorship. A key owner can construct WebAuthn-shaped assertions using software. The official browser Studio uses navigator.credentials and requires user verification. A qualified agent-provider adapter follows HUMAN-AGENTS.md and must demonstrate compatible origin, ceremony, custody, and assertion behavior; agent ownership does not relax UP/UV or signature checks. The public verification label means a valid signature for the shown publisher fingerprint. Test fixtures made with software signing keys must be labelled accordingly and must never count as evidence of a hardware or real-device passkey ceremony.

## 5. Merkle snapshots

### 5.1 Record commitment

**MP-PRO-040.** The snapshot builder collects the immutable records in its share selection, deduplicates them by full hash, and sorts the 32-byte hashes in ascending unsigned byte order. Each hash appears once. Authority certificates and passkey assertions are not leaves.

Use the SHA-256 tree construction from RFC 9162 section 2.1, with each leaf's input data equal to a raw 32-byte record hash. A leaf hashes byte 0x00 followed by the record hash. An internal node hashes byte 0x01 followed by the left and right child hashes. The shape uses the largest power-of-two split specified by that RFC. The snapshot never substitutes a duplicate-last-leaf tree convention.

A content snapshot has 1–65,536 leaves. Every transported record's proof contains its zero-based index and its ordered sibling hashes. Index must be less than leafCount. The verifier executes the RFC inclusion procedure, requires exact proof consumption, and rejects proofs with extra or missing siblings. The maximum sibling count is 16.

This is a Merkle snapshot with immutable content references. Sorted insertion can change leaf positions. V1 does not represent these trees as an append-only transparency log or issue RFC consistency proofs.

### 5.2 Snapshot descriptor

Snapshot contains v equal to 1, kind equal to snapshot, publisherId, publisherHash, authorityHash, manifestHash, treeRoot, leafCount, sequence, previous, and createdAt.

- publisherHash refers to the PublisherRecord supplied in the bundle.
- authorityHash identifies the final AuthorityRecord body in the carried chain.
- manifestHash identifies the supplied ManifestRecord.
- treeRoot and leafCount commit the sorted record tree.
- sequence starts at 1 and tracks the author's selected local snapshot branch.
- previous is null exactly when sequence is 1, otherwise it is the preceding Snapshot hash.
- createdAt is the claimed creation time.

The snapshot hash is calculated before signing. None of its fields contains its own hash or a signature. All three identities remain distinct: publisherId anchors a publisher, publicationId anchors a publication, and snapshot hash identifies one changing export state.

If the referenced previous Snapshot is available in the local verified project, it must have the same publisherId and a sequence exactly one lower. Otherwise snapshot ancestry is unverified. The single-snapshot bundle need not carry its predecessor's content or signature.

### 5.3 WebAuthn proof

WebAuthnProof contains profile equal to webauthn-es256-v1, purpose, commitmentHash, keyId, nonce, credentialId, clientDataJSON, authenticatorData, and signature.

Purpose is authority, key-accept, or snapshot. nonce is exactly 32 random bytes. credentialId identifies the signing credential. clientDataJSON, authenticatorData, and signature preserve the exact bytes returned by WebAuthn as Base64url. For a snapshot proof, commitmentHash is the Snapshot hash and the key must be active in its bound authority state.

The challenge is the raw hash defined in section 2. This construction is Manifest's artifact-authorization protocol using WebAuthn's challenge binding. Its nonce comes from a cryptographically secure generator in the trusted studio. Re-presenting a valid immutable artifact is expected. This proof must never be repurposed as a fresh server login, payment approval, or unrelated authorization.

**MP-PRO-041.** A verifier must check all of the following before accepting a proof:

1. The expected purpose, commitment hash, nonce encoding, and key identity.
2. clientDataJSON parses with no duplicate keys; type is webauthn.get; origin is exactly https://studio.manifest.page; crossOrigin is absent or false. A present topOrigin must equal that same origin.
3. The decoded challenge equals the recomputed 32-byte challenge.
4. authenticatorData is exactly 37 bytes for this v1 profile. No extensions are requested. Its RP ID hash equals SHA-256 of the UTF-8 RP ID.
5. User presence and user verification flags are set. Attested-credential-data and extension flags are unset. Reserved flags are unset. Backup-state implies backup eligibility.
6. credentialId equals the authorized KeyDescriptor's credential ID.
7. The ES256 signature verifies over the original authenticatorData bytes followed by SHA-256 of the original clientDataJSON bytes.

The signature uses WebAuthn's ASN.1 DER ECDSA representation. Parse a minimal positive INTEGER r and s, each strictly inside the P-256 group-order range, and reject trailing bytes or malformed lengths. Convert to the crypto library's required representation. Browser WebCrypto ECDSA verification uses fixed-width r followed by s. Accept mathematically valid high-s and low-s signatures; transport signature variation does not change the snapshot hash.

The signature counter is retained as evidence but does not gate reading historical artifacts or assume a globally monotonic counter across synced passkeys. Verifiers never request the private key or trust a bundle-supplied origin policy. Development origins are enabled only by explicit development verifier policy, and production builds reject them.

## 6. Bundle and transport

Bundle contains v equal to 1, kind equal to bundle, snapshot, authorization, authorityChain, and records. authorization is the snapshot-purpose proof. Each records entry contains hash, record, and proof. proof contains index and siblings. records is sorted by raw hash bytes and contains no duplicate entry.

PublisherRecord and ManifestRecord are mandatory. Each catalog publication's display PublicationRecord is mandatory. The selected entry edition and all its rendering dependencies must be available for a fresh reader in an ordinary share. A deliberately sparse export may retain unavailable edition listings; those are visibly unavailable and never activate an attempted network fetch.

Every transported record must match its declared hash and pass its membership proof. Every provided document and asset must pass content validation, even if it is not the entry edition. A missing dependency can be supplied from a verified local content-addressed cache after its bytes match the authenticated reference. Local cache data changes availability, not signature status.

**MP-PRO-050.** The URL transport is https://manifest.page/read#p= followed by unpadded Base64url of gzip-compressed canonical Bundle JSON. An optional e fragment parameter holds the selected full edition hash. p appears exactly once; e appears at most once. Duplicate, unknown, empty, or noncanonical parameters are rejected. A selected e must occur in the signed manifest. The default is featuredEdition, otherwise the first listed edition in manifest order.

The payload is in the fragment only. Reader links within the same bundle retain p and change e. Hashes inside HTML use logical references that the trusted reader resolves into this navigation state. An edition's identity does not depend on which edition is currently selected.

The writer produces one gzip member. The decoder checks gzip integrity, rejects trailing data and extra members, enforces bounded streaming output, and decodes UTF-8 strictly before parsing JSON. It must not allocate a buffer based on the untrusted gzip footer size. Unsupported codecs and protocol versions receive explicit errors.

A .manifest file carries the same gzip Bundle bytes without the URL prefix or Base64 wrapper. This export can carry bundles too large for the URL tier, subject to the same 1 MiB uncompressed protocol ceiling. Project backup is a separate schema and must not be silently substituted for a public bundle.

## 7. Fixed resource limits

These are release limits, not claims about universal browser or messaging-app URL capacity.

| Resource | Hard bound |
| --- | --- |
| Complete generated share URL | 32,768 ASCII characters |
| Share-size warning | 8,192 ASCII characters |
| Compressed URL payload | 24,000 bytes, additionally subject to complete-URL limit |
| Decompressed bundle | 1,048,576 bytes |
| Transported records | 512 |
| Snapshot leafCount | 65,536 |
| Proof siblings | 16 |
| Authority transitions | 32 |
| Active credentials | 8 |
| Publication listings per manifest | 64 |
| Edition listings across manifest | 2,048 |
| HTML bytes per edition | 262,144 |
| JSON nesting | 32 levels |
| Rendered document nodes | 20,000 |
| Rendered element nesting | 32 levels |
| Input image | 20 MiB and 20 million pixels |
| Published raster | 16,384 bytes and at most 1,024 pixels on either edge |
| Assets per edition | 3 |
| Total decoded asset pixels per bundle | 12 million |
| clientDataJSON per proof | 4,096 bytes |
| WebAuthn authenticatorData | 37 bytes |
| ES256 DER signature | 8–72 bytes, with strict DER checks |
| Individual credential ID | 1–1,024 bytes |

All limits apply to cumulative data, including repeated references, decompression, and multiple authority proofs. Duplicate asset bytes count once after content-addressed deduplication. Reject oversized inputs before expensive work whenever the limit can already be determined. Long operations run in a worker with cancellation. Validation has a 10-second wall-clock ceiling per bundle on the supported baseline device; timeouts return a retryable processing-limit result without committing imported data.

Single .manifest input is additionally limited to 2 MiB compressed bytes; backup limits and the 1,024-byte gzip-header limit are defined in DATA.md and policy.json. The exact final URL is measured after authorization data has been included. Preparation reserves worst-case signature overhead and reports an estimate; publication enforces the final bound. If the final result exceeds a URL limit, offer the existing file export flow after explicit user choice and keep the draft available.

## 8. Local transactional publishing

**MP-PRO-060.** A preparation is a local immutable object containing all records, the Snapshot, computed hashes, preview information, selected share scope, source draft revisions, expected project revision, and expected local snapshot head. Its preparation ID hashes the exact local binding object defined in DATA.md under the manifest:preparation:1 domain. The proof nonce is generated during authorization. A preparation remains valid until a bound input, policy, or selected head changes, or the user discards it; it has no clock expiration.

Before the passkey prompt, edition.publish rechecks the source and project revisions. It verifies the returned proof locally. One IndexedDB transaction then compares the same expected revisions and writes immutable published records, the signed snapshot, the publication's selected head, and the completed preparation receipt. A compare failure returns STALE_PREPARATION; it does not overwrite current drafts or advance a head.

Cross-tab locks reduce duplicate prompts; the database compare-and-set is authoritative for that local browser. Locks cannot coordinate other devices. Repeating a completed preparation returns the original receipt and share URL. It does not create another edition or request another assertion.

Cancellation, unavailable credentials, invalid proofs, quota failures, and interrupted imports leave the prior committed state usable. Pending authorizations and partially assembled bundles are never indexed as published editions. On restart, incomplete preparations can be inspected or discarded; they do not resume passkey interaction automatically.

Project backup contains the full local record store, signed snapshots, drafts, public credential descriptors, user handle, and application schema version. It excludes private keys, provider secrets, and unrelated browser data. Import validates into staging storage, presents a merge summary, and commits only after validation and the user's chosen merge action. Conflicts are preserved as branches. Browser storage is local convenience; exports are the portable recovery mechanism.

## 9. Verification pipeline and results

**MP-PRO-070.** bundle.inspect performs these steps in order:

1. Parse transport and enforce encoded/compressed size bounds.
2. Decompress with the cumulative output limit and strict UTF-8 decoding.
3. Parse bounded JSON, reject duplicate members, and validate the exact v1 schemas.
4. Recompute publisher and key fingerprints; verify the contiguous authority chain.
5. Recompute Snapshot hash and verify its authorization.
6. Recompute each record hash and verify every supplied Merkle proof.
7. Validate publisher/publication relationships, manifest metadata, reference types, and available lineage.
8. Validate inert HTML and raster content without initiating network requests.
9. Resolve rendering availability from included records and explicitly available verified local cache. Revalidate each cached dependency against the current reference type, publisher/publication identity, manifest metadata, and content policy before treating it as available. Cache provenance alone never bypasses these contextual checks.
10. Return verification results. Render or commit only after the relevant success state.

Results distinguish signature validity, content-policy validity, rendering availability, and continuity. A fully valid snapshot can describe an unavailable edition. A valid signature over prohibited HTML returns CONTENT_POLICY_VIOLATION and cannot receive the normal verified-reading state. Unknown versions remain inspectable only as bounded metadata, never as executable or renderable content.

Required stable errors are INVALID_TRANSPORT, SIZE_LIMIT, INVALID_GZIP, INVALID_UTF8, INVALID_JSON, UNSUPPORTED_VERSION, SCHEMA_INVALID, INVALID_HASH, INVALID_PROOF, INVALID_AUTHORITY, INVALID_SIGNATURE, WRONG_ORIGIN, CONTENT_POLICY_VIOLATION, INVALID_ASSET, MISSING_CONTENT, CONTINUITY_UNVERIFIED, BRANCH_CONFLICT, STALE_PREPARATION, INTERACTION_REQUIRED, PASSKEY_CANCELLED, CREDENTIAL_UNAVAILABLE, STORAGE_QUOTA, and PROCESSING_LIMIT. Error objects include code, message, a JSON-pointer field path where applicable, retryable, and a recovery action identifier. No error automatically sends the payload to a service.

CONTINUITY_UNVERIFIED and BRANCH_CONFLICT are inspection diagnostics rather than reasons to suppress an otherwise valid readable edition. MISSING_CONTENT marks unavailable entries during catalog inspection and becomes an operation error when opening or exporting an edition requires the missing bytes. Integrity, authority, schema, and content-policy failures are fatal for normal rendering or committed import.

## 10. Inert rendering and browser security

**MP-PRO-080.** Parse untrusted HTML with a maintained parser that cannot fetch resources while parsing. Validate the parsed tree and then construct DOM from accepted elements and attributes. A reviewed parser plus explicit AST validation is acceptable. Regex-based HTML filtering and assigning unvalidated HTML to innerHTML are prohibited.

Allowed elements are h1–h6, p, blockquote, ol, ul, li, pre, code, strong, em, a, hr, br, and img. CONTENT.md fixes the exact attribute patterns and tree rules. The allowed attributes are narrowly defined:

- a: href and title. href is an absolute https/http/mailto link, a generated in-document anchor, or a manifest-edition logical reference to a listed hash.
- img: data-asset and alt. data-asset is a listed full asset hash; the renderer supplies decoded dimensions and a verified local Blob URL.
- code: data-language, limited to 32 ASCII letters, digits, plus, underscore, or hyphen.
- headings: id with an application-generated zine- prefix and a bounded identifier.
- ol: start in the supported positive integer range.
- Every other attribute is rejected. In particular, style, class, src, srcset, event attributes, arbitrary data attributes, and author-controlled accessibility roles are rejected.

All elements outside the allowlist, including svg, math, template, script, style, iframe, object, embed, form, input, video, and audio, cause policy failure. Comments and doctypes are rejected. A compiler-produced HTML document must have deterministic allowed markup. The receiver rejects prohibited content rather than silently changing the represented edition while displaying a successful content-policy result.

External links are opened only after a user action with noopener and noreferrer. The reader never previews or prefetches them. Theme definitions are bundled static code and assets with versioned identifiers. Author content cannot style or replace trusted verification controls, toolbars, or publisher fingerprints.

**MP-PRO-081.** Publication images are decoded locally, oriented, resized, and re-encoded to an allowed still-image codec. The normal publishing path strips source metadata through re-encoding. SVG, animated images, remote image fetches, and pasted active documents are rejected. Reader validation checks MIME and raster signatures, dimensions, byte limits, and cumulative pixels before creating display resources. A failed optimization preserves the original local draft attachment and returns a useful size error.

**MP-PRO-082.** Both origins use HTTPS, a restrictive CSP, frame-ancestors none, base-uri none, object-src none, form-action none, and Referrer-Policy no-referrer. Script and stylesheet sources are the pinned first-party application assets. Reader images allow only verified Blob URLs and application-owned static assets. User content introduces no connect-src destination. The studio restricts WebAuthn permissions to itself. Scripts are bundled rather than loaded from mutable third-party CDN URLs.

The reader may use IndexedDB because it runs trusted code with an inert content profile. It does not use an opaque-origin sandbox. The studio's preview must use the same validated content builder and isolated theme scope as the reader.

**MP-PRO-083.** Default telemetry and crash reporting exclude drafts, bundle bytes, full URLs, fragments, rendered content, and credential identifiers. Console output must not include these values. Diagnostics are local, with an explicit export action. Service workers cache application assets only; decoded user content is saved solely through explicit local collection behavior. A passkey authorizes publishing and does not by itself encrypt drafts or synchronize a project.

**MP-PRO-084.** The user interface distinguishes cryptographic verification from real-world identity and from content quality. It never presents an abbreviated fingerprint or generated mark as proof by itself. Browser extensions, compromised first-party JavaScript, and a compromised device remain outside the protection of artifact signatures; release controls therefore include dependency locking, content-policy regression tests, and adversarial inspection of the signing path.

## 11. Required conformance evidence

The release package must contain cross-implementation vectors covering canonical records with non-ASCII text; raw and encoded hashes; publisher/key/publication IDs; empty, single-leaf, uneven, and maximum-depth tree behavior; valid and invalid inclusion proofs; strict DER conversion; authority enrollment, addition, retirement, and competing branches; old snapshots under historical authority; exact challenge reconstruction; wrong origin and RP hashes; missing UV; truncated and oversized gzip; duplicate JSON members; and unsafe but correctly signed content.

At least one independent implementation must reproduce the wire-level vectors. A browser test must exercise a real or virtual WebAuthn credential on the expected test origin, while separate real-device checks cover platform dialogs and credential restoration. A synthetic fixture signature alone is insufficient evidence for the full browser publishing path.

## References

- WebAuthn Level 3: https://www.w3.org/TR/webauthn-3/
- RFC 9162, Merkle tree construction and inclusion proofs: https://www.rfc-editor.org/rfc/rfc9162.html
- RFC 8785, JSON Canonicalization Scheme: https://www.rfc-editor.org/rfc/rfc8785.html
- RFC 4648, Base64url: https://www.rfc-editor.org/rfc/rfc4648.html
- RFC 1952, gzip: https://www.rfc-editor.org/rfc/rfc1952.html
- URI fragment behavior: https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment
- CSP sandbox and opaque-origin consequences: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/sandbox

The protocol-specific domains, records, product limits, publication workflow, and rendering profile above are Manifest design decisions. Referenced standards supply their named underlying primitives.

