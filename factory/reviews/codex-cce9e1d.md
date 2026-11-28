# Independent review of cce9e1d

Goal: check the protocol, Studio enrollment, and deployment boundaries against the supplied specification without changing source files.

Verdict: changes requested. Seven findings are confirmed below: five medium and two low. The existing suite passes, but the additional negative cases expose acceptance and configuration gaps. No signature forgery against an independently validated public key or cross-origin access to Studio storage was demonstrated.

Candidate: `cce9e1d75afe5e957ba7240cdeab683a13994d9b`. Reviewed on 2026-11-21. The checkout advanced from `3e844d8` to `a4e57386d8740fed49d611da26fbcf174991fb92` during review. Comparing the scoped source and tests with the candidate produced no differences; the intervening commits change only the review brief and factory trail. All source line references below are relative to the repository root and identify the candidate's unchanged files.

The reviewer was this Codex session, assisted by three read-only Codex workers for proof verification, parsing/DER, and deployment. The runtime did not expose a precise model endpoint identifier, so none is inferred from routing labels. Only this report was added to the repository. Temporary probes were written under `/tmp`; build output is ignored.

## Findings

### F1. Medium: the verifier accepts a key fingerprint unrelated to its public key

Location: `packages/protocol/src/webauthn.ts:117` and `:138`.

`verifyProof` compares `proof.keyId` with `expected.key.keyId`, but never recomputes that ID from `expected.key.publicKey`. Both strings can contain the same false fingerprint while the signature verifies with a different public key. The exported package has no descriptor validator that establishes this prerequisite.

Reproduction: create an ordinary software authenticator and publisher, replace the descriptor's `keyId` with the Base64url encoding of 32 zero bytes, and sign a fresh authority proof whose challenge contains that replacement ID. TypeScript returns `{ok:true}`. The Python reference rejects the same input with `INVALID_AUTHORITY: Incorrect key fingerprint`. The replacement is schema-valid and requires no TypeScript cast. The regression below fails with `Expected: false; Received: true`.

The same missing validation accepts matching empty credential IDs, which the reference rejects as `INVALID_AUTHORITY`. That example already violates the wire schema and is supporting evidence, not a separate finding. The implementation also hardcodes ES256/P-256 during import rather than validating the descriptor's algorithm/curve metadata.

Impact: a caller treating this API's success as proof of the supplied key identity accepts a false identity label. This does not bypass an independently validated trusted descriptor, and the current Studio constructs its descriptor locally. A complete bundle-verification path is not implemented in this scope, so this report does not claim that such a path accepted the example.

Contract: `spec/PROTOCOL.md:52-54`, section 3.1, and MP-PRO-041 item 1. Establish descriptor semantics, including the recomputed fingerprint, at the verifier boundary or through an enforced validated-descriptor boundary.

### F2. Medium: oversized client data is accepted and processed before any size check

Location: `packages/protocol/src/webauthn.ts:105-109` and `:123`.

`clientDataJSON` is decoded and parsed without the 4,096-byte limit. A correctly signed proof with a 4,250-byte client object returns `{ok:true}`. The reference rejects the same proof with `SIZE_LIMIT: Oversized clientDataJSON`.

Reproduction: extend the fixture client object with a large string member, preserve the required type/origin/challenge, and re-sign `authenticatorData || SHA256(clientDataJSON)` with the fixture's public test scalar. The regression below performs this operation and fails because verification succeeds. Merely appending bytes without re-signing would not prove the defect.

Impact: a software signer can exceed the protocol's resource budget and still pass this verifier. Allocation, parsing, and signature work occur before rejection could happen elsewhere. An independently applied bundle schema rejects the oversized field, but this exported API does not apply one or require a validated input type.

Contract: `spec/PROTOCOL.md` section 7, the `clientDataJSON per proof` bound and requirement to reject determinably oversized input before expensive work; `spec/policy.json` `limits.clientDataBytes`.

### F3. Medium: lone surrogates in signed client data survive parsing and verification

Location: `packages/protocol/src/json.ts:44-47`; acceptance path at `packages/protocol/src/webauthn.ts:59-70`.

The parser uses `JSON.parse(token)` without checking the decoded string's Unicode validity. It accepts an escaped lone surrogate in either a value or a member name. `canonicalize` would reject it, but `checkClientData` does not call that validation and ignores additional client-data members.

Reproduction: add `"extra":"\ud800"` or a member named `"\ud800"` to an otherwise valid client object and sign the resulting original bytes. Both complete proofs return `{ok:true}`. The reference rejects both with `INVALID_JSON: Unpaired Unicode surrogate`. The parser regressions below also fail directly.

Impact: correctly signed, malformed artifacts have different acceptance results across implementations. This does not establish possession of another publisher's key.

Additional differential evidence: signed client data with an extra numeric value of `1.5`, `-1`, `9007199254740992`, or `1e3` also passes TypeScript and fails the reference. `json.ts:87-89` accepts unrestricted JSON numeric tokens. MP-PRO-011's wording about received canonical records leaves its application to opaque WebAuthn client data less explicit; these numeric cases are not counted as separate security findings.

Contract: MP-PRO-010 requires rejection of unpaired Unicode surrogates. Validate decoded member names and string values during parsing, while preserving the original bytes for signature verification.

### F4. Medium: enrollment never establishes a coherent credential identity

Location: `packages/protocol/src/webauthn.ts:160-182`; `apps/web/src/studio/passkey.ts:26-34`, `:64`, and `:97-115`.

`verifyRegistration` receives neither a credential ID nor a public key. It accepts only 33 bytes of authenticator data: the correct RP hash followed by `0x05`. Such a response has no signature counter, AT flag, attested credential ID, or credential public key. The function nevertheless returns `{ok:true}` when client data and the separately supplied algorithm match.

The caller does not close the gap. It takes `rawId` from creation and SPKI from `getPublicKey()` without checking their consistency with attested credential data. Its ceremony helper then discards the assertion's outer credential entirely. The proof's `credentialId` is copied from the stored descriptor rather than checked against the credential actually returned by `get()`.

Executed reproduction with a synthetic provider and real P-256 signatures:

1. Creation returns `rawId = 16 bytes of 0x02`, but its complete attested credential data contains `16 bytes of 0x01` and the generated public key.
2. The assertion returns `rawId = 16 bytes of 0x01` and a valid signature over the requested authority challenge.
3. `enrollPublisher` succeeds and returns the descriptor ID `AgICAgICAgICAgICAgICAg`. Its proof verifies locally, although the attested and asserted ID was `AQEBAQEBAQEBAQEBAQEBAQ`.

The production caller would pass that returned publisher to `savePublisher`. The test provider deliberately ignores `allowCredentials` to expose the missing application check. A conforming browser already prevents several inconsistent response shapes, so this is not evidence of a website remotely defeating native WebAuthn. With an inconsistent or substituted provider, the gap permits credential-ID substitution and a confirmed publisher whose stored credential handle cannot select the real credential later. The final signature check still requires the founding private key; no takeover of an unrelated publisher was demonstrated.

The required identity checks are concrete: retain the `PublicKeyCredential`; check its `public-key` type and canonical `id`/`rawId` agreement; enforce Manifest's 1–1,024-byte ID bound; parse complete attested credential data and match its ID to `rawId`; validate its ES256/P-256 key and consistency with the imported SPKI; and check the assertion's returned credential ID against the enrolled descriptor before constructing its proof. A creation response must contain the registration structure needed to make those checks. These are local consistency checks, not a requirement for hardware attestation or a global credential registry. WebAuthn's registration and assertion algorithms explain the underlying credential selection and key checks ([WebAuthn Level 3, sections 7.1 and 7.2](https://www.w3.org/TR/webauthn-3/#sctn-rp-operations)).

Contract: MP-PRO-030, section 3.1, and MP-PRO-041 item 6. The regression below proves the missing registration structure check; `/tmp/manifest-cce9e1d-review/enrollment.ts` contains the complete synthetic ID-substitution probe.

### F5. Medium: production mode accepts the development origin and hides its warning

Location: `apps/web/src/middleware.ts:26-31`, `apps/web/src/surfaces.ts:45-48`, `apps/web/src/pages/studio/index.astro:13-14`, and `apps/web/src/studio/setup.ts:17`.

`MANIFEST_ENV` controls the local-only route and warning, but does not constrain the verifier profile. The page derives its origin from the request and its RP ID from `STUDIO_HOST`, then the client passes those values into enrollment and verification.

Executed reproduction: build the application, run the built Worker with `--var MANIFEST_ENV:production` while retaining the repository's development host variables, and run the existing browser enrollment test. It succeeds, persists the publisher, and restores it after reload. The HTML contains:

```text
data-origin="http://studio.manifest.localhost:4322"
data-rp-id="studio.manifest.localhost"
Local test build. warning: absent
```

Impact: a production-mode configuration retaining development host variables silently accepts a development identity. This requires configuration error; no request-header or DOM-injection attack is needed or claimed. Normal local mode is an intentional development policy. The defect is that production mode does not fail closed when that policy is retained. The stock `bun run build` output alone is not used as evidence of a production deployment.

Contract: MP-PRO-041's final paragraph requires production builds to reject development origins; MP-ARC-005 and `spec/policy.json.origins` fix the production origin and RP ID. Enforce that policy when selecting the profile, including scheme and port, rather than using the environment only to select warning text.

### F6. Low: rejected requests omit the security headers

Location: `apps/web/src/middleware.ts:28-38`, before headers are applied at `:48-56`.

Executed reproduction: `GET /studio` with reader host `manifest.localhost` returns 404; `POST /` with Studio host `studio.manifest.localhost` returns 405 and `Allow: GET, HEAD`. Both responses lack CSP, Referrer-Policy, Permissions-Policy, and nosniff. Successful dynamic HTML has those headers.

Impact: the response security policy is inconsistent on requests users can make. Both error bodies are fixed plain text, so this finding does not claim an injection exploit.

Contract: MP-SEC-004 and MP-PRO-082. Apply the applicable security headers to early rejection responses as well as successful dynamic responses. The HTTP regression below fails because `Referrer-Policy` is null.

### F7. Low: static assets bypass rejection of unsupported hosts

Location: gate placement at `apps/web/src/middleware.ts:25-28`; static delivery configuration in `apps/web/wrangler.jsonc:1` and `apps/web/astro.config.ts:7`.

The generated asset configuration has only `binding: ASSETS` and `directory: ../client`, with no `run_worker_first`. The built adapter additionally checks `matchStaticAsset()` and `fallbackToAssets()` before `app.render()` can reach Astro middleware.

Executed reproduction against the built Worker:

```text
GET /                                                        Host: evil.test -> 404
GET /_astro/index.astro_astro_type_script_index_0_lang.CFQ1VI4i.js
                                                             Host: evil.test -> 200
```

The second request returns the complete Studio JavaScript bundle without Referrer-Policy or nosniff. Shared versioned assets are allowed on the two supported hosts. The defect is that an unsupported host bypasses the explicit host-rejection policy.

There are no host-dependent static HTML files in this build. Direct `/studio`, `/studio/index.html`, and `/index.html` probes did not expose Studio HTML on the reader. Public availability of JavaScript does not grant access to Studio storage or credential authority. No deployed custom-domain routing behavior was inferred from the local Host-header test.

Contract: MP-ARC-005 requires rejection of unsupported hosts; MP-ARC-006 requires checking both the Worker and adapter asset paths. The HTTP regression below receives 200 instead of 404.

## Executable regressions

Save the following block outside the repository as `/tmp/manifest-review.test.ts` and run `bun test /tmp/manifest-review.test.ts` from the repository root. This exact test body was executed from `/tmp/manifest-cce9e1d-review/report-regressions.test.ts`: 0 pass, 6 fail. F1, F2, and F4 receive `true` instead of `false`; all three F3 cases fail because the parser does not throw. No test file was added to the repository.

```ts
import { expect, test } from 'bun:test';

// Run from the repository root. All keys below are synthetic test keys.
const root = process.cwd();
const {
	encodeBase64Url, decodeBase64Url, foundPublisher, parseJsonRejectingDuplicates,
	sha256, verifyProof, verifyRegistration,
} = await import(`${root}/packages/protocol/src/index.ts`);
const { PROFILE, softwareAuthenticator, rawSignatureToDer } =
	await import(`${root}/packages/protocol/test/software-authenticator.ts`);

test('F1: reject a false key fingerprint', async () => {
	const signer = await softwareAuthenticator();
	const founded = await foundPublisher(
		signer.publicKey, signer.credentialId, '2026-11-21T00:00:00.000Z',
	);
	const key = {
		...founded.publisher.foundingKey,
		keyId: encodeBase64Url(new Uint8Array(32)),
	};
	const proof = await signer.prove('authority', founded.authorityHash, key.keyId);
	expect((await verifyProof(proof, {
		purpose: 'authority', commitmentHash: founded.authorityHash, key,
	}, PROFILE)).ok).toBe(false);
});

test('F2: reject correctly signed client data above 4096 bytes', async () => {
	const bundle = await Bun.file(`${root}/spec/conformance/fixtures/valid.bundle.json`).json();
	const proof = structuredClone(bundle.authorityChain[0].approvals[0]);
	const key = bundle.authorityChain[0].body.activeKeys[0];
	const client = JSON.parse(new TextDecoder().decode(decodeBase64Url(proof.clientDataJSON)));
	const data = new TextEncoder().encode(JSON.stringify({ ...client, padding: 'x'.repeat(4096) }));
	const scalarOne = new Uint8Array(32);
	scalarOne[31] = 1; // Public fixture private scalar, never a real credential.
	const privateKey = await crypto.subtle.importKey('jwk', {
		kty: 'EC', crv: 'P-256', x: key.publicKey.x, y: key.publicKey.y,
		d: encodeBase64Url(scalarOne),
	}, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
	const signed = new Uint8Array([
		...decodeBase64Url(proof.authenticatorData), ...await sha256(data),
	]);
	proof.clientDataJSON = encodeBase64Url(data);
	proof.signature = encodeBase64Url(rawSignatureToDer(new Uint8Array(
		await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, signed),
	)));
	expect(data.length).toBeGreaterThan(4096);
	expect((await verifyProof(proof, {
		purpose: 'authority', commitmentHash: proof.commitmentHash, key,
	}, PROFILE)).ok).toBe(false);
});

test.each(['"\\ud800"', '"\\udfff"', '{"\\ud800":0}'])(
	'F3: reject lone surrogate in %s', (text) => {
		expect(() => parseJsonRejectingDuplicates(text)).toThrow();
	},
);

test('F4: reject registration with no attested credential identity', async () => {
	const challenge = new Uint8Array(32);
	const clientDataJSON = new TextEncoder().encode(JSON.stringify({
		type: 'webauthn.create', origin: PROFILE.origin,
		challenge: encodeBase64Url(challenge), crossOrigin: false,
	}));
	const rpHash = await sha256(new TextEncoder().encode(PROFILE.rpId));
	expect((await verifyRegistration({
		challenge, clientDataJSON, publicKeyAlgorithm: -7,
		authenticatorData: new Uint8Array([...rpHash, 0x05]),
	}, PROFILE)).ok).toBe(false);
});
```

For F5–F7, the tested setup was:

```sh
# Repository root
ASTRO_TELEMETRY_DISABLED=1 bun run build

# apps/web, in a separate terminal
WRANGLER_SEND_METRICS=false \
WRANGLER_LOG_PATH=/tmp/manifest-review-production-wrangler.log \
bunx wrangler dev --port 4322 --inspector-port 9232 \
  --show-interactive-dev-session=false --var MANIFEST_ENV:production

# Repository root; CHROME_PATH points to chrome-headless-shell
STUDIO_URL=http://studio.manifest.localhost:4322/ bun run test:e2e
```

The browser test passed under that production-mode configuration. These additional assertions, saved outside the repository as `/tmp/manifest-deployment-review.test.ts`, all failed against it:

```ts
import { expect, test } from 'bun:test';
const origin = 'http://127.0.0.1:4322';

test('unsupported hosts cannot bypass the host gate via versioned assets', async () => {
  const response = await fetch(origin + '/_astro/index.astro_astro_type_script_index_0_lang.CFQ1VI4i.js', {
    headers: { Host: 'evil.test' },
  });
  expect(response.status).toBe(404);
});

test('rejected requests retain the required security headers', async () => {
  const response = await fetch(origin + '/studio', { headers: { Host: 'manifest.localhost' } });
  expect(response.status).toBe(404);
  expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
});

test('production mode rejects development Studio host configuration', async () => {
  const response = await fetch(origin, { headers: { Host: 'studio.manifest.localhost:4322' } });
  expect(response.status).toBe(404);
});
```

Refusing startup for the invalid production profile is also a valid fix for F5; the test expresses the currently missing refusal to serve Studio under that configuration. The asset name above is the exact name generated by this candidate and lockfile.

## Answers to the review questions and sound checks

1. `verifyProof` is incomplete: F1–F3 demonstrate accept/reject disagreements with the actual reference. Purpose, commitment, nonce encoding/length, ceremony type, origin/cross-origin policy, challenge, authenticator length/RP hash/flags, credential equality, and signature checks otherwise occur before acceptance. F2 prevents calling its resource ordering safe.
2. DER handling was sound in the tested corpus. There were no differences from `reference.der_to_raw()` across 62,303 unique boundary/mutation cases. Valid P-256 DER contents are shorter than 128 bytes, so rejecting all long-form lengths is correct for this minimal encoding profile.
3. `canonicalize` was sound for the restricted valid value set; the parser rejects duplicates, invalid escapes, and excessive depth, but fails the lone-surrogate requirement in F3.
4. Registration lacks credential identity binding as detailed in F4. The observed failure is accepting inconsistent credential handles while still requiring a valid founding-key signature.
5. Cancellation and replay did not return a publisher in the probes. Null/rejected `create()` and `get()`, replayed registration, replayed assertion, and a corrupted signature all failed before the caller could save. A credential created before assertion cancellation can remain in the credential manager, as MP-PRO-030 permits. No cancellation-induced stored publisher with an invalid proof was observed. The identity-substitution probe in F4 returns a proof that verifies but an inconsistent credential handle.
6. Dynamic host routing and successful-page CSP were sound in the tested cases. F6 and F7 identify error-response and static-asset exceptions. No wrong-host HTML or forwarding-header surface change was reproduced.
7. Production profile enforcement is missing, as the real browser reproduction in F5 demonstrates. Data attributes are server-generated, but their source policy is not constrained in production mode.

Additional sound checks, one line each:

- Base64url decoding rejects padding, whitespace, alternate alphabets, impossible lengths, and nonzero unused bits by checking a canonical round trip.
- JCS output uses UTF-16 member ordering, ECMAScript escaping, unchanged Unicode code points, and exact nonnegative safe integers, consistent with [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785.html).
- Canonicalization rejects lone surrogates in keys/values, fractions, negative values, negative zero, infinity, and unsafe integers.
- Duplicate detection rejects nested and escaped-name duplicates, including `__proto__`, using a null-prototype object.
- Parser controls reject malformed/truncated escapes, raw control characters, trailing data, and depth beyond the reference's 32-level convention.
- DER controls cover necessary sign padding, zero/negative/padded/out-of-range integers, long/indefinite lengths, truncation, and trailing bytes.
- All 256 flag bytes were exercised; only `0x05`, `0x0d`, and `0x1d` pass flag checks and reach signature verification.
- Actual valid signatures using both `s` and `P256_ORDER - s` verify; historical signature counters are not used as a monotonic acceptance gate.
- Signature verification authenticates the original authenticator bytes and SHA-256 of the original client-data bytes.
- Reader and Studio `/` return their intended distinct pages; tested internal/direct HTML routes remain rejected on the wrong host.
- `X-Forwarded-Host`, `X-Forwarded-Proto`, and `X-Forwarded-Port` did not change routing or rescue an unsupported host.
- Successful dynamic HTML has restrictive CSP and distinct WebAuthn Permissions-Policy; Chromium blocked an inserted inline script and an external fetch.
- The build emits external scripts/styles with no inline bootstrap or third-party executable resources, and explicitly permits first-party workers.
- `session: false` and `imageService: 'passthrough'` are explicit; generated configuration has no KV, D1, R2, or Images binding.
- The official setup caller awaits local proof verification and a completed IndexedDB write transaction before displaying the newly created publisher.

## Verification record and limits

| Check | Actual result |
| --- | --- |
| `bun run test` | 58 pass, 0 fail, 72 assertions |
| `bun run check:spec` | Exit 0; archived specification checksums match |
| `reference.py check` in the existing conformance virtualenv | 121 checks passed; explicitly synthetic software-key evidence |
| `ASTRO_TELEMETRY_DISABLED=1 bun run build` | Exit 0 |
| Existing `bun run test:e2e`, local mode | Passed failed-UV, retry, persistence, and reload checks |
| Existing `bun run test:e2e`, production-mode override | Same checks passed on the development origin, proving F5 |
| Report's protocol regressions | 6 expected failures proving F1–F4 |
| Additional descriptor/parser probes | 10 expected failures, including empty credential ID and numeric differential cases |
| HTTP regression file | 3 expected failures proving F5–F7 |
| Synthetic enrollment probe | Normal proof verifies; cancellation, replay, and invalid signature reject; inconsistent identity accepts |
| DER differential | 62,303 unique cases; no disagreement |
| Browser CSP probe | Inline script and external connection blocked |
| `git diff cce9e1d -- packages/protocol apps/web tests` | Empty |

The reference ran with `PYTHONDONTWRITEBYTECODE=1` using `/tmp/claude-501/-Users-iam-Developer-manifest-page/82b3300b-b00d-48e7-9d49-ec28606122b8/scratchpad/venv2/bin/python`, with `cryptography 50.0.0` and `jsonschema 4.26.0`. The browser binary was `/Users/iam/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`. Review-owned browser/server processes were stopped afterward.

Evidence SHA-256 values:

```text
baecdcbddb2b24198ae97757d989eeb90002e19ea33bccaceb9ff9fdab62a9ea  apps/web/dist/server/wrangler.json
030973e176c84d259bc6a3a115764c1a2f915189a8de5513cd3cb228a0abe98d  apps/web/dist/server/entry.mjs
0d4552e2ca86d3fba49a7497eda0f126f05a9cdd9013d0e1c28b1e0c191f46af  apps/web/dist/server/virtual_astro_middleware.mjs
93f73eedc511619a363579a75434b71d5f5d59273ca4450475553c439cb23041  apps/web/dist/client/_astro/index.astro_astro_type_script_index_0_lang.CFQ1VI4i.js
dc2504a6c461621fc101cc919e68659481fdca9882fde5bad029c709f8f75252  /tmp/manifest-cce9e1d-review/report-regressions.test.ts
cf1a83a3452bb09035d463b727ce44a9d996551684c8e4aaf8d13a52c361c3b0  /tmp/manifest-cce9e1d-review/enrollment.ts
2f17bd16f182ac133d0d01e25581f87482af70305bd0d80fc5e360e9c4170a19  /tmp/codex-der-corpus.json
```

Real-device passkey dialogs, credential synchronization/restoration, deployed production resources, and a complete bundle/content validation journey were not tested. Existing E2E does not cover cancellation, replay, identity mismatch, or re-verification of the stored proof after reload; the additional cancellation/replay probes used synthetic responses and real software signatures. Registry access blocked the optional Modern Web Guidance search; no guide-based changes or coverage are claimed. The supplied specification and primary WebAuthn/RFC text were used instead.

The Prove It Works principle shaped this review by requiring executed negative cases and actual browser/header observations. Type System Discipline shaped the checks by distinguishing runtime descriptor validation from TypeScript declarations. The no-comments pass produced no source edits or additional reachable defects. Throughput checkpoint: n/a, read-only investigation.

Next action: address F1–F7, preserve the demonstrated negative cases as regression tests, then rerun protocol/reference and built-browser checks on the new candidate. This report does not approve release or close the outstanding real-device gates.
