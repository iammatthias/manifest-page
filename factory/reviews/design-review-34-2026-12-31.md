# Adversarial design review — DESIGN §34

**Recommendation: changes requested.** The proposal has two critical privacy and authorization problems, an incomplete write protocol, and several conflicts with the existing publication and storage model.

The most consequential finding is that **the existing usage endpoint already receives material from which the proposed encryption keys can be derived.** The promise that the server never receives the key is therefore insufficient.

Reviewed against working tree revision `95489dba`. This was a read-only source and design review. No files were changed, builds run, or servers started. Cloudflare limits were checked against its current documentation. The repository's named advisor was unavailable in this session, so this is an independent Codex review.

All `DESIGN.md` references below refer to `factory/protocol-v2/DESIGN.md`.

## 1. Critical findings

### C1. The usage endpoint can decrypt shortened issues

**Severity — Critical**  
**Sections — 34.2, 34.3, 34.8**

The proposed issue key and lookup are both derived exclusively from the edition record hash.

Studio already sends deleted edition record hashes to the Worker. The Worker receives the actual hashes, verifies their digest against the signed head, and subsequently discards them.

That is sufficient to derive both the lookup and encryption key of a shortened issue. An outstanding short row, a retained ciphertext, or a database recovery copy can consequently be decrypted using information the existing application sends to the server.

Deletion is precisely the time when this disclosure is particularly undesirable.

**Evidence**

- `DESIGN.md:5328–5345` — deterministic issue key and lookup.
- `apps/web/src/studio/usage.ts:87–97` — obtains the deleted hashes from the continuation and reports them.
- `apps/web/src/usage/report.ts:54–62` — includes the actual `deleted` array.
- `apps/web/src/usage/record.ts:175–177` — receives and verifies those hashes.
- `packages/protocol/src/v2/types.ts:164–165` — identifies these as edition record hashes.

There is a second disclosure path. Every subsequent edition names its predecessor's record hash. Someone receiving issue 12 can derive issue 11's short-link key without possessing issue 11.

- `packages/protocol/src/records.ts:113–125`
- `packages/protocol/src/v2/build.ts:26–34`

**Fix**

Generate a random encryption key for each shortened issue. Keep the key in the fragment and in an explicitly designed, recoverable client-side secret store. Separate lookup derivation from encryption-key derivation.

If deterministic recovery from existing records is mandatory, introduce a secret input that the Worker never receives and specify how it travels between the publisher's devices.

Changing HKDF labels or salt constants alone does not resolve the disclosure.

---

### C2. A retired identity key can continue writing indefinitely

**Severity — Critical**  
**Section — 34.4**

The server accepts a key active in the last epoch of the chain supplied by the requester.

A retired key holder can retain the chain from before retirement, request a fresh nonce, and authorize a new write. The publisher ID remains allow-listed. Every verification described in §34.4 succeeds.

This is particularly serious because short-link writes can change or delete remote state belonging to the legitimate publisher.

The existing link verifier deliberately accepts received snapshots. That is appropriate for reading historical links. Applying the same model to a mutable server authorization decision gives retired credentials continuing write authority.

**Evidence**

- `DESIGN.md:5354–5359` — requester supplies the authority chain.
- `packages/protocol/src/authority.ts:93–117,144–175` — verifies the supplied history, with no knowledge of later epochs.
- `packages/protocol/src/v2/link.ts:286–295` — received-chain verification.
- `packages/protocol/src/v2/value-key.ts:131–139` — existing history-comparison machinery.
- `packages/protocol/src/v2/value.ts:783–786` — uses the longer held history and rejects retired passkeys.
- `DESIGN.md:4202,4477–4485` — §32's retirement limitation and actual implementation.

**Fix**

Give each invited publisher a server-side authority anchor containing at least the accepted epoch-zero hash and current authority-tip hash and epoch.

Require comparable histories, reject rollback and divergence, and atomically advance the anchor alongside writes. Specify how retirement reaches the server, including an explicit revocation operation or administrative recovery.

A server cannot enforce a retirement it has never learned about. State that remaining limitation explicitly.

## 2. High findings

### H1. The write proof does not bind the identity or authority history

**Severity — High**  
**Sections — 34.4, 31.3, 31.4**

The challenge commits to the nonce and operations. It omits the publisher ID, founding authority, current authority tip, and signing key ID.

A key can participate in more than one authority history. The existing authority verifier enforces uniqueness within an epoch, not globally across publishers. A proof from a shared key can therefore be presented with another eligible history.

This can permit identity substitution when one history is allow-listed and another is not. Single-use nonces only determine which submission wins.

There is also a missing input. §34.4 supplies an authority chain, but the existing verifier requires the `PublisherRecord` to derive the publisher fingerprint and compare its record hash.

**Evidence**

- `DESIGN.md:5354–5358`
- `DESIGN.md:2832–2842` — the earlier design deliberately binds the founding authority.
- `packages/protocol/src/authority.ts:93–130`
- `packages/protocol/src/records.ts:9–28,200–208`
- `packages/protocol/src/v2/link.ts:52–54,286–295`

**Fix**

Commit to a versioned request containing the verified publisher ID, epoch-zero hash, current authority-tip hash, selected key ID, nonce, intended environment and complete ordered operations.

Supply and strictly parse the publisher record, or specify an equivalent independently verified enrollment record. Derive the authorized identity on the server and use that result for all ownership checks.

---

### H2. The encryption protocol cannot perform its first write

**Severity — High**  
**Sections — 34.1–34.4**

The server chooses the slug and retries collisions. The client must encrypt using that slug as authenticated additional data. The passkey then signs the ciphertext digest.

The proposed POST contains neither a slug nor a prior allocation token. The client therefore cannot construct the ciphertext the server expects. A collision retry also changes the authenticated data and invalidates the prepared operation.

For a list, the client additionally needs every child slug before it can encrypt the list.

**Evidence**

- `DESIGN.md:5319,5328,5348,5354–5358`

**Fix**

Define a preparation phase that returns the existing or reserved slugs for all requested lookups. Bind reservations to the publisher, lookup, kind and expiry. Include the allocated slugs in the signed operations and consume reservations transactionally.

Alternatively, let clients generate candidate slugs and specify collision recovery, including when another assertion is required.

---

### H3. Any invited publisher can occupy another publisher's lookup

**Severity — High**  
**Sections — 34.2–34.4**

`lookup` is globally unique and derives from information readers already possess.

An invited publisher holding someone else's issue can compute its lookup and create a row first. The actual publisher subsequently cannot create that row, because the lookup is occupied and the ownership rule prevents replacing it.

The same applies to publication lists. The server has no evidence connecting the encrypted payload to its asserted owner.

A naïve upsert that simply updates on lookup conflict creates the opposite problem, permitting cross-publisher replacement.

**Evidence**

- `DESIGN.md:5326–5330,5340–5350,5358`
- `packages/protocol/src/v2/link.ts:298–318` — ownership of actual content is established inside the verified link.

**Fix**

Scope uniqueness to the authenticated publisher and kind, for example `UNIQUE(publisher, kind, lookup)`. Keep slug uniqueness global. Require ownership predicates for every mutation, including conflict resolution.

Specify whether an invited identity may host another author's issue. If prohibited, the design needs an independently verifiable ownership commitment that preserves the intended privacy boundary.

---

### H4. Nonce issuance and consumption are underspecified

**Severity — High**  
**Sections — 34.2, 34.4**

A timestamp and its HMAC produce the same token for every request sharing the timestamp and secret. Millisecond resolution reduces collisions but does not eliminate them.

The design also calls §34.2 a one-table database, then requires a `used_nonce` row that has no representation in that table.

Checking nonce availability before a transaction allows concurrent submissions to race. An ignored uniqueness conflict is equally insufficient if the following mutation statements still run.

With no maintenance mechanism, expired consumed nonces can also accumulate indefinitely.

**Evidence**

- `DESIGN.md:5324–5326,5356–5358`
- `apps/web/src/usage/record.ts:203–205,246–269` — existing transaction-oriented handling of concurrent state.
- [Cloudflare D1 transaction semantics](https://developers.cloudflare.com/d1/worker-api/d1-database/)

**Fix**

Issue a cryptographically random nonce with authenticated issuance time, expiration, purpose, and audience. Reject future and expired tokens under an explicit clock rule.

Use a separate nonce table with a unique identifier and indexed deadline. Make a uniqueness violation abort the complete mutation transaction. Define bounded cleanup and the behavior of retries after a response is lost.

---

### H5. The assertion requirements leave cross-origin and incomplete verification paths open

**Severity — High**  
**Section — 34.4**

“Studio origin and RP ID” does not specify all the checks the code already makes.

The existing verifier checks signed client-data type, exact origin, cross-origin indicators, top origin, challenge, RP ID hash, authenticator-data length, user presence, user verification, reserved flags and backup-state consistency. Signature verification is a separate operation.

The existing usage endpoint also verifies the HTTP `Origin` independently.

A new endpoint could mistakenly call only `checkAssertion`, accept a valid signature over the wrong challenge, accept an embedded assertion, or derive the verifier profile from untrusted request data.

**Evidence**

- `packages/protocol/src/webauthn.ts:97–100,215–242,246–263`
- `apps/web/src/usage/record.ts:310–321`
- `apps/web/src/pages/studio/usage.ts:7–16`
- `apps/web/src/surfaces.ts:70–77,128–138`

**Fix**

Specify a dedicated short-write assertion verifier. Reuse the strict assertion checks and separately verify the signature under the selected active key. Require the configured Studio HTTP origin, exact signed origin and RP ID, and a purpose-separated challenge.

Reject missing, `null`, foreign and reader origins. Do not enable cross-origin writes through CORS. Keep extension-permitting passkey reads separate from ordinary write assertions.

---

### H6. A publication list does not authenticate the author's listing decision

**Severity — High**  
**Sections — 34.3, 34.5, 31.3**

Every publication reader can derive the list encryption key. Consequently, successfully decrypting a list establishes neither authorship nor the author's endorsement of its membership.

A party possessing that key and an opportunity to substitute stored data can produce a valid encrypted list containing a different subset of the author's historical issues, including removed issues. The issue signatures can all verify.

The proposed list also identifies its publication using bare `publicationId`. Section 31 expressly defines a stronger publication identity containing the publisher and founding authority.

**Evidence**

- `DESIGN.md:5342–5350,5366–5368`
- `DESIGN.md:2832–2842`
- `packages/protocol/src/v2/types.ts:115–123`
- `packages/protocol/src/v2/link.ts:294–318`
- `packages/protocol/src/v2/inspect.ts:122–161`

**Fix**

Sign a versioned list manifest containing the publication identity, revision, ordered membership commitments and relevant expiry information. Verify that signature independently of encryption.

For every child, require the fully verified link's computed publication identity to equal the list's identity. Bind items to the expected edition hashes and reject duplicates and conflicting sequence numbers.

Preserve received-snapshot semantics. Without a trusted freshness source, a first-time reader cannot establish that a valid signed list is the newest.

---

### H7. The list's verification rule can admit expired or policy-rejected content

**Severity — High**  
**Section — 34.5**

The design says to display items whose signatures are valid. That is weaker than the existing reader's acceptance rule.

`inspectLink` deliberately distinguishes cryptographically valid expired content, verified content without policy validation, and fully verified content. An expired issue can have a perfectly valid signature.

A list implementation using `verifyLink` directly, or checking `cryptographicValid`, could expose expired titles or content the normal reader refuses.

**Evidence**

- `DESIGN.md:5366–5368`
- `packages/protocol/src/v2/link.ts:235–246,268–274,322–334`
- `packages/protocol/src/v2/expiry.ts:21–27`

**Fix**

Require the normal bounded `inspectLink` path with the applicable content policy and current time. Display only `status === 'verified'` with content-policy validation complete. Obtain titles only after that decision.

Do not fetch external issue assets merely to construct the list.

---

### H8. Expiry and deletion promises exceed what the server can enforce

**Severity — High**  
**Sections — 34.2, 34.6, 24.8**

The server cannot inspect encrypted edition records. It therefore cannot establish that the submitted cleartext expiry matches the signed expiry.

An invited writer can omit or extend the cleartext deadline. A correctly implemented reader still rejects the expired issue, but the server can continue retaining and returning its ciphertext.

Even honest writes have several problems.

- Deletion on read leaves unread expired rows indefinitely.
- The server stops serving at `expiresAt`, while the existing reader accepts through the following 300 seconds.
- Studio's pruning rule is a separate 24-hour threshold.
- An encrypted list item cannot be removed by the server without the list key.
- D1 recovery can retain a recoverable copy after live-row deletion.

**Evidence**

- `DESIGN.md:1445–1462,5331,5374–5376`
- `packages/protocol/src/v2/expiry.ts:8–26`
- `packages/protocol/src/v2/carry.ts:35–44`
- [Cloudflare D1 retention and recovery limits](https://developers.cloudflare.com/d1/platform/limits/) — Time Travel currently covers seven days on Free and 30 days on Paid.

**Fix**

Define separate guarantees for reader visibility, API availability, live database deletion, encrypted-list cleanup and recovery retention.

Apply the deadline consistently to single and batch reads. Add indexed, bounded garbage collection. Preserve independent signed expiry checks on the reader.

If the service must verify the actual expiry, introduce a verifiable commitment connecting the deadline to the signed edition. Otherwise describe the server deadline as publisher-supplied metadata.

---

### H9. Offline deletion, removal and concurrent updates can resurrect rows

**Severity — High**  
**Section — 34.6**

The local publisher store and remote D1 database cannot be updated atomically. A local deletion may commit while the remote deletion fails, the user cancels the ceremony, or the device is offline.

A stale device can subsequently recreate the row or overwrite a publication list with an earlier copy. A fresh nonce does nothing to prevent a stale but newly authorized operation.

The proposed schema has timestamps but no revision preconditions, tombstones or conflict protocol. Local slug storage also fails to explain how a second device discovers prior remote state.

**Evidence**

- `DESIGN.md:5326,5373–5376`
- `packages/core/src/v2/value.ts:61–81`
- `packages/protocol/src/v2/carry.ts:39–60`
- `packages/protocol/src/v2/value.ts:86–90,103–113`
- `DESIGN.md:4483–4485` — existing multi-device state and session handling.

**Fix**

Add conditional writes against a server-issued revision, retained deletion tombstones, and an explicit restore operation. Define reconciliation for concurrent list edits and local deletion failures.

Persist pending remote removals independently of the content being pruned. Show a pending state until the server acknowledges removal. Cover publication closure, account deletion, import, device loss and removal from the invitation list.

---

### H10. One-sheet backfill is incompatible with existing publication state

**Severity — High**  
**Sections — 34.4, 34.6, 32.4, 32.21**

The proposed batch proof authorizes storage. It cannot manufacture a missing publication-head signature.

A device can hold an unsigned or vouched head, only a proven prefix, incomplete historical subtrees, title-only entries or entries whose documents and assets are absent.

The export implementation explicitly refuses several of those situations. An existing edition may also be exportable only as a file.

A newly published issue presents another sequencing problem. Its final encrypted link includes the publication-head assertion, which does not exist until that ceremony completes. The same assertion cannot also authorize a short-write challenge containing the digest of its own resulting ciphertext.

**Evidence**

- `DESIGN.md:3075–3094,4483–4493,5356,5373–5374`
- `packages/core/src/v2/share.ts:67–123`
- `packages/protocol/src/v2/link.ts:356–367`
- `packages/protocol/src/v2/carry.ts:47–60,203–230`
- `packages/protocol/src/v2/codec.ts:103–113`

**Fix**

Preflight every candidate through the existing export path. Distinguish ready, signature required, content missing, expired, deleted and file-only entries.

Promise one additional storage assertion only for an already prepared batch. Define separate signing, preparation and upload stages for automatic shortening after publishing.

Never treat failures as successfully backed-up issues.

---

### H11. `form: 'single'` can invalidate an entire older passkey value

**Severity — High**  
**Section — 34.7**

The old-reader impact is larger than stated.

A passkey value contains multiple publications. The current decoder strictly parses every publication record. One single-form record causes an older implementation to reject the containing value, including all unrelated publications.

The same problem extends to older backup parsers, stored historical publication records and older clients opening upgraded data.

An old service worker updating is only one recovery case. An old CLI or native implementation does not update through that service worker.

**Evidence**

- `DESIGN.md:5380–5385`
- `packages/protocol/src/v2/schema.ts:66–80`
- `packages/protocol/src/v2/value.ts:645,676–701,787–793`
- `packages/protocol/src/v2/carry.ts:334`
- `packages/core/src/backup/parse.ts:71,178`
- `packages/protocol/src/v2/frame.ts:155–171`

**Fix**

Define a compatibility rollout across reader, Studio, passkey values, backup import and CLI. Give older implementations a recognizable upgrade-required outcome where possible, and prevent an older writer from overwriting a value it cannot understand.

Consider a new value-format discriminator or explicit capability gate before allowing the first single-form publication into a shared passkey value.

---

### H12. Exactly one edition is a UI rule with no protocol enforcement

**Severity — High**  
**Section — 34.7**

A signer can construct a single-form publication with multiple editions. A subsequent settings revision can also add or remove the form.

The link verifier checks that the transported link contains one edition. That does not imply that the signed publication's tree contains one edition.

Existing publication revision checks do not enforce form continuity. The head publication record and the edition's own publication record can legitimately differ.

This allows a publisher to hide the publication frame around an ordinary multi-issue publication or create inconsistent presentation between links.

**Evidence**

- `DESIGN.md:5382–5385`
- `packages/protocol/src/v2/inspect.ts:105–113,122–130,150–161`
- `packages/protocol/src/v2/link.ts:301–318,357–358`
- `packages/core/src/v2/state.ts:52–88`

**Fix**

Specify whether single form is an immutable protocol property or presentation metadata.

For an immutable property, enforce `head.size === 1`, edition sequence 1, no predecessor, matching form on both publication records, and continuity across held revisions. Enforce it in creation, append, merge, import, value decoding and link verification.

Define what happens when that one issue is deleted or expires.

## 3. Medium findings

### M1. The proposed routes cannot currently reach their handlers

**Severity — Medium**  
**Sections — 34.1, 34.4–34.6**

There is no existing named `/s/` route collision in the inspected page tree. There are several dispatch conflicts.

| Request | Current behavior |
|---|---|
| Reader `GET /s/<slug>` | Missing-document path |
| Reader `GET /s/api/<slug>` | Missing-document path |
| Reader `GET /s/api?slugs=…` | Missing-document path |
| Studio `POST /s/api` | Worker returns 405 |
| Studio `GET /s/api/nonce` | Host gate rejects |
| Studio `GET /s/api/allowed/<id>` | Host gate rejects |

Studio middleware rewrites accepted paths to an internal `/studio` prefix. Reader 404 negotiation can replace an API response with Markdown.

**Evidence**

- `apps/web/src/worker.ts:69–76,110–125`
- `apps/web/src/surfaces.ts:39–58,112–123`
- `apps/web/src/middleware.ts:39–53`
- `apps/web/src/pages/[...slug].astro:1–13`

**Fix**

Specify a host-by-method route matrix. Add narrow route classifiers to the Worker and host gate, preserve the internal Studio rewrite, and make API responses independent of document negotiation.

Reserve `api` and its descendants before matching slugs. Define trailing-slash, encoded separator, duplicate separator, query and invalid-host behavior. Do not admit arbitrary `/s/*` paths on either surface.

---

### M2. The existing reader cannot open the proposed URL directly

**Severity — Medium**  
**Section — 34.5**

The reader mount recognizes existing full-link fragments. The transport verifier requires the configured reader origin and `/read#v=2&p=…`.

A short URL containing `#k=` satisfies neither requirement.

The deployed CSP also grants external-image fetching specifically to `/read` and `/read/`. The short reader would otherwise render differently. Production indexing rules currently exclude the existing reader tools but would treat new short pages as indexable.

**Evidence**

- `apps/web/src/reader/mount.ts:12,36–37`
- `apps/web/src/pages/read.astro:6–20`
- `packages/protocol/src/v2/codec.ts:34–55`
- `apps/web/src/worker.ts:21–29,40–50`
- `apps/web/src/surfaces.ts:92–103`

**Fix**

Create a short-link loader that recovers the canonical full reader URL in memory and supplies it to the existing reader pipeline. Preserve the visible short URL and fragment unless the user explicitly chooses the full link.

Apply the intended CSP to valid short-reader pages only, retain reader passkey denial, and add `noindex` for all short pages and APIs.

---

### M3. The maximum publication cannot fit in one D1 list row

**Severity — Medium**  
**Sections — 34.2–34.4, 34.6**

The protocol permits 65,536 editions in one publication.

Even an impossibly optimistic list using empty slugs would exceed the D1 row limit. With ordinary three-word slugs, the list will occupy several megabytes.

An ordinary URL-sized issue does fit. The existing transport allows 24,000 compressed bytes and 32,768 URL characters. The problem is the unbounded list and batch.

**Evidence**

- `packages/protocol/src/v2/limits.ts:5–18`
- `packages/protocol/src/limits.ts:5–10`
- `DESIGN.md:5326,5348,5356,5360`
- [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits/) — 2,000,000 bytes per string, BLOB or row, 100 bound parameters per query and 100,000 bytes per SQL statement.

**Fix**

Use bounded encrypted list pages with a signed root manifest, or establish an explicit smaller supported publication limit. Budget the actual encoded rows, including metadata and encryption overhead.

Use prepared statements in bounded D1 batches. Define the maximum operations, aggregate ciphertext bytes and verification work per request.

---

### M4. The request and configuration budgets are absent

**Severity — Medium**  
**Sections — 34.4, 34.8**

The existing usage endpoint's 65,536-byte request cap cannot simply be reused. Two large encrypted fragments represented as base64url can already exceed it.

Authority history can contain 33 certificates, eight active keys per epoch and nine approvals per certificate. Credential IDs and client data have substantial permitted lengths.

A comma-separated invitation variable also has a practical ceiling of roughly 110–116 canonical publisher IDs before reaching the current variable-size limit.

**Evidence**

- `packages/protocol/src/limits.ts:15–18,27–30`
- `apps/web/src/usage/record.ts:56,310–316`
- `apps/web/src/usage/report.ts:72–79,145–157`
- [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/) — 16 KB URLs, 128 KB aggregate request headers, 128 KB aggregate response headers and 5 KB per variable.

There is no inherent header overflow in the advertised 50-slug GET using normal bounded words. There is no justification for putting histories, proofs, ciphertext or large operation lists in headers.

**Fix**

Specify bounded binary or JSON body encoding and enforce actual streamed byte counts before full allocation. Set separate limits for authority history, operation count, ciphertext, list pages and aggregate verification time.

Reject oversized invitation configuration during preflight and define a larger enrollment mechanism before that ceiling is reached.

---

### M5. The batch API discloses list membership to the server

**Severity — Medium**  
**Sections — 34.2, 34.5, 34.8**

The encrypted list conceals its contents at rest. The reader then sends its child slugs together in a query string.

The service learns which short rows belong together, their approximate ordering if request order is preserved, the publisher, and which issues were read together. The writer's batch provides a similar correlation.

The proposed allow-list endpoint also sends publisher IDs in request paths and publicly answers membership queries.

**Evidence**

- `DESIGN.md:5326–5332,5360,5367,5372`
- `apps/web/src/sw/build.ts:117–124` — the current guard explicitly disables request logging because URLs are recorded.
- `DESIGN.md:2918–2929` — the earlier design distinguishes public values from correlation capabilities.

**Fix**

Document the metadata the service receives. Avoid sensitive identifiers in paths and query strings where practical. Consider a bounded POST for read batches, with no request logging or caching.

Treat invitation membership as a separate disclosure decision. A Studio-only page control is insufficient protection against enumeration.

---

### M6. Turning listing off cannot withdraw previously distributed list keys

**Severity — Medium**  
**Sections — 34.3, 34.6**

Any historical publication link yields the same publication ID and therefore the same list key forever.

After a list is switched off and subsequently enabled again, prior readers retain access if they discover the new slug. Retained encrypted copies remain decryptable. A removed issue can also remain accessible through an old list containing its key.

This may be acceptable for a permanently public-to-readers index, but the design does not communicate the lifetime of that capability.

**Evidence**

- `DESIGN.md:5342–5350,5374–5376`
- `packages/protocol/src/records.ts:200–202`
- `packages/protocol/src/v2/types.ts:115–123`

**Fix**

Define whether listing grants permanent readership. If re-enabling should create a fresh audience, use a random, rotatable list key and a new list generation.

Describe removal as ending service availability, with no promise about previously copied material.

---

### M7. The server contract has no way to recover existing slugs

**Severity — Medium**  
**Sections — 34.3, 34.4, 34.6**

Recomputing a lookup does not recover its random slug. The API offers reads by slug, writes by lookup and a local slug store. It offers no lookup resolution operation or defined write response.

A new device cannot reliably copy an existing shortened link, discover existing list state, or rebuild a list without overwriting another device's work.

**Evidence**

- `DESIGN.md:5329,5345,5354–5360,5373–5376`
- `packages/protocol/src/v2/value.ts:103–113` — the current shared value has no corresponding short-link state.

**Fix**

Define authenticated lookup resolution, idempotent creation responses and conditional update responses. Specify the authoritative location of list mode, slug mappings and key material across devices.

Distinguish an existing row from a failed request whose commit status is unknown.

---

### M8. The single-form member is lost during normal settings operations

**Severity — Medium**  
**Section — 34.7**

Adding the optional field to `PublicationRecord2` and its parser is insufficient.

The local settings comparison, record-following logic and next-record constructor understand a specific subset of publication fields. Backup import and workspace creation also reconstruct explicit shapes.

A later signed settings revision can silently drop `form`, converting the hidden publication into an ordinary one.

**Evidence**

- `packages/core/src/v2/state.ts:51–88`
- `packages/core/src/workspace.ts:62`
- `packages/core/src/backup/import.ts:256`
- `packages/core/src/backup/parse.ts:71`
- `packages/core/src/ops/v2/index.ts:60–66`

**Fix**

Carry the field through local state, creation, import, adoption, backup, merge, review and record reconstruction. Make the form immutable after creation. Add round-trip tests through actual settings changes.

---

### M9. Expiring a single issue can leave its title behind

**Severity — Medium**  
**Sections — 34.7, 24.8**

The hidden publication copies the issue title. Expiry pruning removes edition content, but publication metadata remains part of the continuation and passkey value.

Consequently, an expired single issue can retain its title after the edition has been pruned. It can also consume permanent fixed storage and appear in account-management, backup or recovery interfaces.

**Evidence**

- `DESIGN.md:5382–5383`
- `packages/protocol/src/v2/carry.ts:35–44`
- `packages/protocol/src/v2/value.ts:70–77,109–113,420`
- `packages/core/src/v2/publication.ts:92,116–117`

**Fix**

Define the lifecycle of the hidden publication when its sole edition expires or is deleted. Consider a content-independent internal publication title, and derive the visible title from the verified live edition.

Specify closure, retained proof material and storage accounting.

---

### M10. The proposal lacks resource-abuse protections for both hosts

**Severity — Medium**  
**Sections — 34.4, 34.5**

The nonce, invitation and read endpoints are publicly callable. The write endpoint performs potentially expensive authority-chain and signature verification.

A valid encrypted list can also expand into a large number of network requests, decryptions, decompressions and verification jobs. The 50-item limit bounds one HTTP request, not total reader work.

**Evidence**

- `DESIGN.md:5356–5367`
- `apps/web/src/usage/record.ts:295–321`
- `packages/protocol/src/limits.ts:9,15–18,31`
- `packages/protocol/src/v2/limits.ts:22–37`

**Fix**

Define endpoint-specific rate limits, per-publisher storage quotas, validation order, bounded concurrency, pagination, cancellation and total reader work budgets.

Do not reuse the usage endpoint's deliberately permissive database-failure behavior for an authorization service.

## 4. Low findings and corrections

### L1. Existing hashes are preserved only under strict absence semantics

**Severity — Low**  
**Section — 34.7**

The claim that existing publications keep their hashes is correct if the new member remains absent from existing canonical records.

`recordHash2` hashes the complete canonical object. Serializing a default field, materializing `null`, or migrating old records to an explicit ordinary form changes the hash.

Frame member and shape numbers also have existing meanings.

**Evidence**

- `packages/protocol/src/v2/types.ts:99–103`
- `packages/protocol/src/v2/schema.ts:66–80`
- `packages/protocol/src/v2/frame.ts:28–38,46–82,142–158`

**Fix**

Accept exactly an absent field or the literal `'single'`. Preserve old record bytes and hashes. Append any new compression members and shapes without renumbering existing entries. Freeze compatibility vectors for all existing optional-field combinations.

---

### L2. The invitation mechanism proves key possession, not hardware provenance

**Severity — Low**  
**Section — 34.4**

The protocol supports software credentials that construct assertions with the expected origin and authenticator flags. The existing verifier expressly declines to certify a real passkey ceremony.

This does not enable an unrelated key to impersonate an allow-listed identity. It does mean that an invitation to a publisher ID cannot guarantee use of hardware-backed, human-operated credentials.

**Evidence**

- `packages/core/src/signer/software.ts:128–138,467–487`
- `packages/protocol/src/v2/link.ts:322–334`

**Fix**

Describe the policy as authorization of specific publisher identities through their accepted signing keys. If genuine authenticator provenance is required, specify a separate enrollment and attestation policy.

---

### L3. The slug vocabulary needs a frozen wire definition

**Severity — Low**  
**Section — 34.1**

The stated namespace calculation is sound for three independent selections from 7,776 distinct tokens. It does not establish that concatenating the chosen words with hyphens always produces unique, unambiguous URL strings.

The design omits normalization, permitted characters, reserved words, maximum length, duplicate handling and list-version stability.

**Evidence**

- `DESIGN.md:5317–5320`
- `apps/web/src/surfaces.ts:112–123`

**Fix**

Freeze a reviewed, URL-safe vocabulary with attribution and a checksum. Define the canonical slug grammar and maximum byte length. Validate the entire vocabulary and its delimiter assumptions before shipping.

---

### L4. The deployment-check claim cannot establish key confidentiality

**Severity — Low**  
**Section — 34.8**

Checking that a response body contains no key misses request bodies, query strings, logs, generated JavaScript, derived identifiers and the usage-report disclosure in C1.

The nonce issuance endpoint also necessarily returns authentication material. A generic key-shaped-string check would be unreliable.

**Evidence**

- `DESIGN.md:5390–5391`
- `factory/deploy-check.sh:152–164`
- `apps/web/src/sw/build.ts:117–124`

**Fix**

Use known synthetic secrets and plaintext markers in integration tests. Inspect outbound requests, responses and persisted records. Keep the production smoke check limited to externally observable, non-mutating behavior.

## 5. What the build specification still needs

These are missing implementation contracts beyond the individual corrections above.

### Protocol and cryptography

- A versioned short-link wire schema, including exact byte encodings, canonical JSON, operation order, digest encoding and unknown-member rejection.
- A preparation and reservation protocol for server-selected slugs.
- A random-key lifecycle covering initial creation, recovery, rotation, export, second devices and loss.
- Exact encryption parameters, authentication-tag length, nonce generation, associated-data serialization and envelope-version handling.
- A strict `#k=` parser requiring exactly 16 decoded bytes and canonical unpadded base64url.
- A distinction between a signed publication list and an encrypted collection whose membership has no author endorsement.
- A candidate resolution rule for the same edition exported under different heads. `linkOf` can produce different full fragments for the same edition hash as the publication advances (`packages/protocol/src/v2/link.ts:356–367`).
- Frozen independent vectors for the new assertion, list, encryption envelope, single-form records and refusals.

### Authorization and database

- Publisher enrollment, initial authority anchoring, retirement synchronization, divergence recovery and invitation removal.
- Separate schema definitions for short rows, used nonces, authority anchors, reservations and deletion state.
- Database constraints on kinds, ownership, timestamps, uniqueness and operation preconditions.
- A complete atomic transaction contract, including what happens when a conditional statement affects zero rows.
- An idempotency and retry protocol distinct from replay prevention.
- A resolution for administrative removal when an identity is no longer invited or no longer possesses its credentials.
- Storage quotas, cleanup indexes, garbage collection, abuse controls and recovery retention.
- Explicit service behavior when D1, the HMAC secret, the allow-list or rate limiting is unavailable.

### Reader

- The precise route and host matrix, including API-specific 404s and method responses.
- A mapping from each batch response to the requested slug. `{kind, ciphertext}` alone is ambiguous when requested rows are missing.
- Strict list validation, duplicate handling, pagination and bounded verification.
- A decision on partial lists when individual items are removed, unavailable, expired or invalid.
- Live expiry handling while an issue or list remains open, including browser history restoration.
- Explicit `Cache-Control: no-store` on nonce, invitation and ciphertext responses, including errors.
- A service-worker rule preserving network-only handling for data requests. The current implementation already leaves those requests to the network (`apps/web/src/sw/policy.ts:47–55`).
- Print, file export, full-link copying and external-image behavior after short-link resolution.

### Studio and account state

- A recoverable, per-publication listing preference, separate from the signed publication settings unless a protocol change is intended.
- The precise meaning of switching between Off, Issues I shorten and Every issue, particularly when switching down from automatic shortening.
- A backfill preview showing what can actually be exported, what requires another signature and what is unavailable.
- Cancellation and failure handling after publishing succeeds but shortening fails.
- Coordination with the existing passkey-session checks and user-activation requirements in §§24.12 and 32.21.
- Durable pending removals, multi-tab coordination and cross-device reconciliation.
- Treatment of backups, account deletion, publication closure, restored content and lost devices.
- A decision on the fixed storage cost of potentially many hidden publications. The current value limit is 524,288 bytes, and even the fixed portion can fail to fit (`packages/protocol/src/v2/value.ts:66,398–420`).

### Deployment and operations

Section 34.8 understates the deployment changes.

| Existing guard | Required change |
|---|---|
| `apps/web/src/sw/build.ts:86–94` | Admit exactly the intended two D1 bindings while retaining the existing usage limiter checks. |
| `apps/web/src/sw/build.ts:109–115` | Admit and validate the invitation variable. |
| `apps/web/src/sw/build.ts:133–142` | Admit a separate short-link nonce secret. |
| `apps/web/src/sw/build.ts:166–177,191–206` | Update generated-configuration validation and recorded binding inventory. |
| `factory/deploy-preflight.sh:14–15,49–51` | Check both environment-specific database names and required secrets. |
| `factory/deploy-preflight.sh:70–71` | Update the exact dry-run binding list. |
| `factory/deploy-check.sh:152–164` | Extend the wrong-host, wrong-origin, method and security-header checks. |
| `factory/amendments.md:88` | Resolve the pending amendment and any additional authorization for scheduled cleanup or rate-limit bindings. |

The release also needs environment-specific migrations, secret provisioning and rotation, staging isolation, storage monitoring, rollback behavior and a measured `/write` budget.

If cleanup requires a scheduled Worker trigger or another limiter binding, obtain and record that exception. The existing guard's purpose is to reject undeclared resources.

## 6. Minimum adversarial acceptance suite

| Area | Required rejection or invariant |
|---|---|
| Invitation | Self-asserted allow-listed ID with a different founding key fails. |
| Authority | Retired-key writes using an old chain fail after retirement is recorded. Divergent chains cannot silently replace the anchor. |
| Proof binding | Changing publisher, history, key, slug, kind, expiry, ciphertext, operation order or environment invalidates authorization. |
| Replay | Concurrent identical submissions commit once. Lost-response retries have a defined outcome. |
| Origin | Reader, staging, foreign, embedded, missing-origin and `null`-origin writes fail under the production profile. |
| Ownership | A second invited publisher cannot reserve, overwrite or delete another publisher's row. |
| Privacy | Existing usage reports and subsequent edition records cannot recover a shortened issue's encryption key. |
| Listing | Foreign publications, alternate founding histories, unsigned membership, duplicate editions and substituted items are handled according to explicit rules. |
| Content | Expired, policy-rejected and unchecked content never supplies visible list titles. |
| Expiry | Single and batch reads agree at the exact boundary, and unread rows are eventually collected. |
| Deletion | Offline deletion, cancellation, stale-device updates and replayed lists cannot silently restore removed service state. |
| Compatibility | Existing canonical hashes and packed fixtures remain unchanged. Older readers and older passkey-value consumers fail safely. |
| Single form | A second edition, conflicting publication records and settings-based form conversion are refused. |
| Capacity | Worst-case legal authority histories, oversized requests, maximum list pages and incomplete backfills fail predictably without partial publication. |
| Routing | Both hosts, every method, trailing slashes, Markdown negotiation, CSP, indexing and service-worker behavior match the route matrix. |

## 7. Recommended implementation order

1. **Resolve the privacy model.** Replace public-record-derived encryption secrets and settle durable client-side recovery.
2. **Specify remote authority.** Define enrollment, history advancement, retirement and proof binding.
3. **Freeze the write protocol.** Resolve slug allocation, replay prevention, transactions, conditional updates and deletion.
4. **Specify authenticated list membership and bounded storage.** Decide what freshness and removal actually guarantee.
5. **Review single-form compatibility independently.** Complete protocol, value, backup and upgrade contracts before enabling creation.
6. **Implement the two-host integration and Studio workflow.** Measure prompts, resource budgets and failure recovery before staging.

The existing amendment records the requested direction, but it remains explicitly marked as awaiting review. The confidentiality and remote-authority decisions need to be settled before the server unit begins.

**Verdict — CHANGES REQUESTED. Do not build §34 as written.**