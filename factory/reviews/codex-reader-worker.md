# Reader and Worker conformance review

Reviewer: `gpt-6-astra`, reasoning `ultra`, provider `openai` (runtime turn metadata); thread `01a2198b-08be-77b0-a640-7d2ed13620ea`. Three read-only helper runs reviewed content, privacy/images, and bindings; the root reproduced the image-cache finding and HTTP results. Date: 2026-11-26.
Candidate: `b0864f2bba959c85954e873c016aaa0057c3b7a4`. Reviewed a `git archive` snapshot at `/private/tmp/manifest-reader-review.PDTLVY`, not the moving checkout. Only this report is written to the checkout.
Verdict: **changes required**: two medium and four low conformance differences below; one earlier syntax-scope question remains unresolved. No critical/high finding or demonstrated fragment/content exfiltration in the exercised application journeys. This is not release approval.

Contracts: `spec/README.md`, relevant PRD/operation/policy definitions, CONTENT, PROTOCOL, DRAFTS, ARCHITECTURE, MP-T035/MP-T050 and their dependencies/MP-Q019 criteria; repository AGENTS, amendments, deployment reference, and DESIGN §§6, 8, 25, 28, 30 with their superseding rules. Frozen specification checksums pass. No contract was edited.

## Findings

1. **Medium — a cached external image bypasses its current signed metadata.** `packages/reader/src/external.ts:62–63`; display at `external-view.ts:57–64`.
   Input: `packages/reader/test/fixtures/hills.jpeg` (JPEG, 96×60, 1,452 bytes), its real SHA-256, public URL `https://images.example.com/hills.jpeg`. A descriptor claiming PNG and 1×1 with the correct byte length returns `failed/not-as-signed` cold. Load the honest descriptor, then retry the false one: both return `verified`; only two fetches occur across the three calls. The cache key is only SHA-256, so the second descriptor bypasses `asSigned`; the view installs the JPEG blob with the falsely signed dimensions.
   Clause: 2026-11-23 amendment R1 requires an external image's header to match the signed type and size before drawing; DESIGN MP2-173. Reproduction: `bun review-external-cache.ts` in the snapshot. Fetch is stubbed with real fixture bytes; no external image request was sent. Revalidate cached bytes/metadata against each descriptor before returning verified. No private-address bypass was observed.

2. **Medium — the required unsigned received-draft surface is absent.** `apps/web/src/surfaces.ts:43` lists `/draft`, but no draft page exists; `pages/sitemap.xml.ts:7` explicitly acknowledges that absence.
   Request: `GET http://manifest.localhost:8964/draft` and `GET https://staging.manifest.page/draft` both return **404 HTML**. A valid `/draft#d=…` artifact uses that same shell request, so it cannot reach an unsigned preview.
   Clauses: DESIGN MP2-004 retains DraftShare unchanged; MP-DRF-005 requires the labelled, validated unsigned preview. `factory/reference/deploy.md §8` records this known omission, not an owner amendment withdrawing it. The draft codec's safety checks pass, but unsigned rendering cannot be certified until the page is implemented. No fallback to signed verification was found.

3. **Low — correctly signed empty bodies are accepted as editions.** `packages/reader/src/verify-link.ts:23–27`; `packages/content/src/validate.ts:234`.
   Input: synthetic, correctly signed links with a nonempty title and document HTML `""`, `" \n\t"`, `<p> </p>`, or `<p></p>`. Each reaches reader state **verified** and mounts the title with an empty `.mr-body` (HappyDOM). The general HTML validator permits an empty draft tree, and the receiving edition boundary adds no visible-content check.
   Clause: CONTENT MP-CNT-001 requires at least one visible content node in an edition while allowing empty drafts. Reproduction: `bun empty-content-probe.ts`. Enforce the edition-specific condition without prohibiting empty working drafts.

4. **Low — earlier content finding 10 still differs: the receiver enforces additional, unrecorded nesting restrictions.** `packages/content/src/policy.ts:81,88`; `validate.ts:143`.
   Inputs: `<p><code><em>x</em></code></p>`, `<a href="https://example.test"><p>x</p></a>`, and `<pre><code>x</code><code>y</code></pre>`. They return `invalid-nesting` (`em in code`, `p in a`, `pre must hold one code`); correctly software-signed versions become **content-rejected / CONTENT_POLICY_VIOLATION**.
   Clause: MP-CNT-003 specifies structural rules but not text-only code, phrasing-only anchors in flow context, or exactly one code child. No authorizing amendment was found. Reproduction: `bun content-probe.ts`. Resolve the grammar in the contract and implementation together; this is an interoperability restriction, not an executable-content bypass.

5. **Low — usage method/host rejections have nonempty bodies.** Studio: `apps/web/src/worker.ts:75,117`; reader: `middleware.ts:32`.
   Requests on both local and deployed staging: `GET https://studio.staging.manifest.page/usage` → **405**, `Allow: POST`, 19-byte `Method not allowed\n`; `GET https://staging.manifest.page/usage` → **404**, 10-byte `Not found\n`.
   Clause: DESIGN §30.2 explicitly lists these responses and then requires every answer to have an empty body. Statuses, headers, and lack of cookies match; the bodies disclose no stored counters. Apply the endpoint's empty-body rule at these early gates too.

6. **Low — deployed staging opts browsers into remote network-error reporting.** Deployment boundary: `apps/web/wrangler.jsonc:19–22` disables Worker observability, but does not disable the separate edge NEL policy; `factory/reference/deploy.md:307` expects local telemetry.
   Request: plain `GET https://staging.manifest.page/read` → **200**, with `NEL: {"report_to":"cf-nel","success_fraction":0.0,"max_age":604800}` and `Report-To` pointing to `https://a.nel.cloudflare.com/report/v4?...`. The same headers occur on both staging hosts throughout the GET matrix, including errors. This configures automatic remote failure reports independently of application logging.
   Clauses: MP-OPS-006 says product telemetry remains local; MP-PRO-083 says diagnostics are local with explicit export and excludes full URLs. No NEL exception was found alongside the explicit usage-count exception. This is an observed deployed reporting policy, not evidence that an issue leaked or a report was delivered. [NEL §5.5](https://www.w3.org/TR/network-error-logging/#deliver-a-network-report) explicitly clears fragments; [Cloudflare's documentation](https://developers.cloudflare.com/network-error-logging/) identifies the separate zone setting. Reconcile that setting with the owner's telemetry policy and verify the resulting headers.

## Response matrix and correct checks

The GET matrix ran on both local hostnames and both staging hostnames; the production hostname/profile checks ran locally with HTTPS. `R` means reader, `S` Studio. All tested responses, including rejected routes, carry CSP, `no-referrer`, `nosniff`, and the appropriate WebAuthn permissions policy. HTTPS-profile responses carry HSTS `max-age=31536000`; S carries COOP `same-origin`. `frame-ancestors 'none'` supplies the frame prohibition; no X-Frame-Options requirement was inferred.

| Path class | Observed R / S | Applicable policy and result |
| --- | --- | --- |
| `/` and Studio `/write` | `/`: 200 / 200, distinct shells; `/write`: 404 / 200 | Host selected before assets; no wrong-host Studio shell. |
| `/read`, `/print` | 200 / 404 | R `/read` alone permits HTTPS connections; `/print` remains self-only. |
| `/docs` | 200 / 404 | R HTML → Markdown → HTML → Markdown warm sequence preserves MIME and `Vary: Accept`. |
| Static favicon and versioned CSS | 200 / 200 for shared files | Security headers retained; favicon revalidates, versioned assets have one-year immutable caching. |
| `/sw.js` | 200 / 200 | `Cache-Control: no-cache`; security headers retained. |
| Feed candidate `/feed` | 404 / 404 | No RSS HTTP endpoint is built/enabled, as deployment reference §8 declares; optional endpoint behavior is not certified. |
| `/usage` GET | 404 / 405 | Correct host/method separation; body mismatch is finding 5. Local synthetic usage POST observed; no staging POST sent. |
| `/review-missing` | 404 HTML / 404 plain text | Real missing status, full surface headers; reader missing representation uses `Vary: Accept`. |

- **Correct — CSP scope:** external connection permission is confined to reader `/read` (also `/read/`) and the entire Studio host, exactly as MP2-174/amendment requires; `img-src` stays `'self' blob:` everywhere.
- **Correct — robots/opener:** all staging/local-profile responses are `noindex`; local production-profile reader `/` and docs are indexable, `/read` and `/print` are `noindex`; Studio is `noindex` with COOP.
- **Correct — caching:** HTML has no Cache-Control as expressly recorded in deployment reference §8; observed static and service-worker policies match the deployment plan. No host or representation substitution occurred after warming.
- **Correct — asset isolation:** built graph tests refuse every Studio-only asset on the reader, refuse unsupported hosts even for versioned assets, and return 405 for asset POSTs; direct/internal Studio routes do not expose its shell on R.
- **Correct — production origin binding:** production runtime ignores the retained local host variables; local/unsupported hosts return 404, and served `/read`, `/print`, and Studio use RP `studio.manifest.page`. This was a local runtime-profile test, not a production deployment.
- **Correct — fragment privacy:** local Chromium 153 publish/read/failure journey made 132 page requests; no publication/title/body sentinel or complete encoded payload occurred in HTTP URL, headers or body. CDP's separate `urlFragment` bookkeeping was excluded from wire-data claims.
- **Correct — usage privacy:** one observed local POST contained `claim,gone,key,kind,newest,proof`; targeted projection tests exclude credential ID, publisher/publication IDs, titles, source and links. DESIGN §30 permits the cryptographic claims; they are not a promise of unlinkability to someone already holding a link.
- **Correct — application errors:** code inspection found no remote application error-report sink; a malformed link produces a local refusal and no content request. Finding 6 separately covers the edge-injected reporting policy.
- **Correct — signed validation ordering:** schema/proofs, raster structure, HTML/resource policy and exact asset references precede successful render; signed script/onclick payloads reject, and bad raster bytes create no Blob URL.
- **Correct — unsigned distinction:** `draft:true` injected into a signed Link rejects `SCHEMA_INVALID` at `/draft`; draft codec schema/raster/reference checks pass independently. The absent unsigned page is finding 2.
- **Correct — inert builder:** renderer uses element/text construction and selected attributes; external anchors get `noreferrer noopener`, `no-referrer`, `_blank`; local anchors preserve the encoded payload. Worker cancellation/deadline tests pass.
- **Correct — branding:** DESIGN §28 fixtures and independent WCAG arithmetic on 192 awkward colour/mode combinations found minima body/muted 4.623, accent text 4.501, mark 3.263, fill text 4.505; none fell below its promised threshold. This is not manual accessibility evidence.
- **Correct — private images:** private/special host refusal precedes fetch and cache use; 230 hostname/address forms matched expectations in Chromium, with local-profile permission tested. Public names resolving privately remain the explicitly documented limitation.
- **Correct — uncached external images:** tap/open/never, CORS, omitted credentials, no referrer, bounded reads, hash-before-decode, no redirect following, and failure placeholders pass; Studio's oversized-stream/private-host checks pass. `redirect:'manual'` plus refusal implements the specified no-follow behavior although DESIGN literally says `'error'`. Cached metadata is finding 1.

## Generated and deployed bindings

- **Correct — adapter/build:** `apps/web/astro.config.ts:63–64` explicitly sets `session:false` and `imageService:'passthrough'`. Local build `213fcf6700351fc5` generates only ASSETS, five host/profile variables, D1 `USAGE`, limiter `USAGE_LIMIT`, and required secret name `USAGE_HASH_KEY`; `configRefusals=[]`.
- **Correct — guard:** in-memory additions of KV/SESSION, Images, R2, a second D1, renamed D1 `DB`, and renamed limiter `OTHER` are each rejected.
- **Correct — actual staging inventory:** read-only Wrangler `deployments status` and `versions view` show deployment `7927e3b6-e967-4d90-bfaf-e2af27204861`, 100% version `64ea9fe2-f2bd-459a-949c-c17155b4cecb` (17; uploaded `2026-11-26T10:12:11.502843Z`, annotation names `b0864f2b`). Its only bindings are ASSETS, the five expected variables, `USAGE` (D1 `371c91d2-24b8-464f-b900-ec4214291fa7`), `USAGE_LIMIT` (namespace 4202, 10/60), and the secret `USAGE_HASH_KEY`. No secret value/database content was read.
- **Correct — deployed asset ordering:** version metadata has `serve_directly:false`, `raw_run_worker_first:true`. Staging `/sw.js` identifies build `5fd3e7b6f502a001`; local and staging builds have distinct environment/build IDs. No claim of identical Worker binary was inferred from the source annotation alone.

## Earlier findings rerun

`codex-content-conformance.md`:

| Earlier item | Current status and executed evidence |
| --- | --- |
| 1 processing time | **Now matches original case:** 39,001-byte emphasis input rejects `limit-exceeded` in 3.54 ms; no universal timing guarantee claimed. |
| 2 mailto validation | **Now matches:** credential-bearing and non-address originals reject. |
| 3 URL parser interoperability | **Now matches:** all eight original mailto cases reject `unsafe-link/malformed` in Bun and Chromium. |
| 4 image-alt HTML | **Now matches:** comments/tags in alt text produce source diagnostics. |
| 5 link controls | **Now matches:** literal/entity controls reject before URI normalization. |
| 6 extension syntax | **Math now matches; embed/fence question still unresolved:** `![[video.mp4]]`, `@[youtube](https://example.com/watch)` and `js {run}` fences still compile without diagnostics (`markdown/extensions.ts:12`). MP-CNT-002's recognized potential-embed/executable-fence syntax remains unpinned; no execution bypass is claimed. |
| 7 BOM ranges | **Now matches:** ranges select the original source characters. |
| 8 blank fenced line | **Now matches:** the blank line is retained. |
| 9 ordered-list lexical form | **Now matches:** `start="01"` is accepted. |
| 10 nesting restrictions | **Still differs:** finding 4; signed receive reproductions included. |

`codex-cce9e1d.md`:

| Earlier item | Current status and executed evidence |
| --- | --- |
| F1 key fingerprint | **Now matches:** correctly signed false descriptor rejected as `key-descriptor`. |
| F2 client-data bound | **Now matches:** correctly signed oversized client data rejected as `client-data-size`, before key import. |
| F3 lone surrogates | **Now matches:** signed lone-surrogate client data rejected as `client-data-malformed`; parser regression passes. |
| F4 enrollment identity | **Not applicable to this scoped reader/content/Worker rerun:** creation-provider consistency is an enrollment finding; not re-tested or closed here. |
| F5 production development origin | **Now matches:** production-profile local Worker refuses development hosts despite retained local variables; production origin/RP is fixed. |
| F6 rejected-response headers | **Now matches:** wrong-host/wrong-route/method errors retain the required headers. |
| F7 static host bypass | **Now matches:** unsupported-host versioned asset returns 404; both early Worker ordering and generated/deployed asset configuration checked. |

## Procedures, artifacts and limits

- Snapshot: `git archive b0864f2b | tar -x -C <new empty directory>`; `BUN_INSTALL_CACHE_DIR=<snapshot>/.bun-cache bun install --frozen-lockfile` installed 148 packages. Initial cache/network sandbox failures were rerun successfully with approved execution; they were not product failures.
- `bun run preview --port 8964 --inspector-port 9264 --show-interactive-dev-session=false` built and served the snapshot (ASTRO telemetry/WRANGLER metrics disabled). Production-profile second preview used 8965/9265, `--local-protocol https --upstream-protocol https --var MANIFEST_ENV:production`. The first attempt without upstream HTTPS only exercised redirects and was replaced. Forbidden ports were not used.
- `bun run check:spec`: pass. Root focused tests: `BASE_PORT=8964 bun test tests/e2e/{worker-gate,public,service-worker-headers}.test.ts tests/unit/surfaces.test.ts packages/protocol/test/{protocol,proof-regressions}.test.ts`: **367 pass**, followed by `tests/e2e/trust-worker.test.ts`: **3 pass**. Initial sandbox-blocked HTTP failures were discarded after the successful rerun.
- Content/reader targeted tests: findings, links, colour, content, policy, v2, corpus, worker, raster, draft references and draft codec: **350 pass**. Privacy/image/usage tests: **363 pass, 3 initially skipped browser hooks**, then treated images **5 pass**; the independent Chromium probe subsequently checked all 230 host cases. No complete repository suite is claimed.
- Independent procedures: `bun content-probe.ts`, `bun empty-content-probe.ts`, `bun review-external-cache.ts`, `bun review-privacy-probe.ts`, `bun review-browser-policy.ts`, `bun review-http.ts`, `REVIEW_STAGE=1 bun review-http.ts`, `sh production-probe.sh`. HTTP evidence comprises 30 GET observations per local/staging matrix and 30 production-profile local observations. Public staging received plain GET only.
- SHA-256 evidence (files are in the snapshot unless stated):

```text
04be3ce98fc4493fd7a64cc97ec48d922c5ceeb740a3ce11bdd2dbf60956d2cb  bun.lock
01d097e7ead4268e9261b34aba01d25a7084b9430429d1a1f50a1aa7feae451b  apps/web/dist/server/wrangler.json
003cd7c61417725b9631b260c59955b029ff747385f40d4e0acb7276378760c4  review-staging-http.json
16125d0ce4c74d246625ccb3ef90bbfc8ddf8dc563564bfb0f44a2af1f980ca5  review-local-http.json
7cd9fac607cd237b38acf5d39e93c4a2dc5a620aa148c3d8b939d72e8602a3a3  review-external-cache.ts
cc279a4ad2463aeac4f072f5a5b22ee9a80480a494367538a09efe6952f6e77d  review-external-cache.json
61d44c49bb2969549535cc115114d65e9e2811b037e3a41033a683f42f616000  content-probe.out
a1dcaca60b7d891d984935c3cd0f1d5f999b046911d86b0d8727ea88a5e0f629  empty-content-probe.out
9c6bb11371ce63b3fb6c88d9fc3558161ddfeafd35a72d88f3755aef955d3c71  review-privacy-result.json
17655e939c265c1611af69565a85ad33a8a56c21c2fad6bb51a8e5927ff3875b  review-browser-policy-result.json
```

Browser evidence used Chromium 153 and a synthetic virtual authenticator/PRF/largeBlob adapter; signed malformed-content cases used software keys and HappyDOM. Neither is real-provider/device evidence. No iOS Safari, Ladybird, physical printing, production deployment, rollback, remote writes, actual NEL delivery, or external-image browser fetch journey was exercised. No separate generated staging build or full deployed source comparison was performed; staging binding metadata and plain GET responses were inspected. Actual deployed observability settings were not exposed by the version response. The report cannot close G3–G6 or unsigned-rendering acceptance.

Next action: fix the cache and missing unsigned journey, reconcile the four low differences and earlier syntax question, then rerun affected negative cases against a new exact candidate. Review-owned servers/browsers were stopped; temporary evidence remains in the snapshot. No source/specification edit or release-state change was made.
