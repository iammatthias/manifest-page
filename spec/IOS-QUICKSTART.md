# Manifest iOS client — implementation kickoff prompt

Version 1.0.2 · 21 November 2026  
Companion: **PRD.md**, Manifest PRD 1.1.1

Use this prompt with the accompanying complete PRD when starting the iOS client on a Mac. Product choices are filled in. Discover the actual development environment at execution time and ask only for information that remains necessary after inspection.

This is an original Manifest-specific brief informed by [Dan Romero’s iPhone app quickstart](https://danromero.org/prompts/ios-quickstart/). Its contribution is the practical setup-to-device workflow. Manifest’s protocol, custody, publishing, agent, and print requirements come from the accompanying PRD. Apple references appear at the end.

## Assignment

Build Manifest’s native iOS client and get a useful local workflow running on the selected iPhone early. Continue through the applicable feature-complete requirements, keeping evidence for each milestone. Deliver compiling source, executable build and test commands, working persistence, and recoverable errors. Every advertised action must have a working implementation.

Read the repository instructions and the full PRD first. The PRD governs product behavior, public formats, API contracts, limits, and acceptance. This prompt selects a SwiftUI host and native adapters for the future client. The existing Astro/Svelte web application and portable protocol remain part of the product. A Rust core can be evaluated when a compatible implementation exists; starting iOS does not require that rewrite.

Keep a requirement map from PRD IDs to native implementation, shared implementation, platform-specific evidence, and outstanding work. Explain any proposed contract change with its compatibility impact and fixtures before implementing it. Record actual blockers while completing independent work.

### Inputs and authority

- The bundled PRD is the complete 15-chapter, version 1.1.1 baseline. Its SHA-256 is `a9c4c7df3fe82011d4c0c3eae57069eae79268526e7226c4c7bc3d45aac83972`.
- The complete factory package includes schemas/, operations.json, print-export.operations.json, policy.json, conformance/, fixtures/, and scripts/. Use these local machine contracts and executable checks together with the component chapters and PRD.md. README.md lists the runnable checks and factory bootstrap.
- Package revision 1.1.1 integrates the single-Worker deployment decision into tasks.json, factory/qa-cases.json, and factory/factory-policy.json. Signed formats, API version 1, schemas, and canonical fixtures remain compatible with the prior baseline.
- Verify the supplied corpus before claiming native compatibility. Keep newly generated vectors distinguishable from the accepted corpus. If this prompt has been copied without its package, obtain the matching package while continuing independent native-shell work.
- The baseline has 259 requirements, 49 core local operations, and four optional export operations. Translate browser-specific adapters explicitly. Preserve the core/optional distinction and the original requirement identities.

## Filled-in application brief

| Setting | Manifest decision |
| --- | --- |
| App name | Manifest |
| Purpose | Create, verify, collect, share, and print small digital zines whose content travels with their links or files. |
| First screen | A local Library showing saved editions and drafts, with Open link, Import file, and Create zine actions. The empty state explains local custody briefly. |
| Initial action | Reading and importing work immediately. Creating a publisher starts an explicit passkey ceremony. |
| Identity model | Publisher → Publication → Edition; publisher identity derives from its founding public key. |
| UI host | SwiftUI, with UIKit/TextKit and other Apple adapters where needed. |
| Bundle identifier | Use `page.manifest.ios` for a new unregistered app if available to the selected team. Preserve an existing project’s registered identifier. |
| Team and device | Discover configured teams and connected devices. Ask once if selection remains ambiguous. |
| Deployment target | Select a supported OS baseline after checking the installed stable Xcode, required APIs, and intended test device; record the exact selection. |
| Primary storage | Versioned local transactional storage in Application Support; explicit project and collection exports. |
| Passkey RP ID | `studio.manifest.page` |
| Reader domain | `https://manifest.page` |
| Authoring domain | `https://studio.manifest.page` |
| Startup permissions | None. Selected photo/file import is initiated by the user. |
| Initial distribution | Local simulator and selected development device; distribution is a later, separately authorized step. |

Give the interface the clarity of a small independent press: generous reading space, restrained typography, a compact masthead, and a useful colophon. Display fingerprints and edition provenance in an expandable view. Use native navigation, accessible controls, semantic colors, and comfortable touch targets. Support Dynamic Type, VoiceOver, dark mode, reduced motion, landscape, and the keyboard. Preserve a route to iPad through adaptive layout.

## 1. Establish a reproducible native workspace

Inspect the actual host, repository, Xcode selection, Swift compiler, installed iOS SDKs, schemes, signing configuration, simulators, and connected physical devices. Use the installed toolchain’s supported commands and preserve the existing project format. Apple’s current `.xcproj` configuration format lives inside the `.xcodeproj` container; project changes must match the observed toolchain. [A1]

Choose one explicit simulator destination and one physical device when available. If several devices or teams are eligible, ask for the choice. Complete all unblocked work before requesting a missing setup action. On a host without Xcode, prepare inspectable source and report the build/device checks as unrun.

For a new app, create a SwiftUI application with Swift Testing for core tests and XCTest UI coverage. Adopt the supported Swift 6 concurrency model deliberately, isolate UI work to the main actor, and keep parsing, compression, media processing, and layout off the UI thread. Pin third-party dependencies and record their purpose and license.

Produce repository-specific build, test, simulator-launch, and device-install scripts with resolved scheme/product names. Device installation must preserve existing app data. Scripts must select devices deterministically, surface failures, and inspect launch/crash results. Keep generated builds and private signing material out of source control.

The first useful build should open the local Library and import a known fixture. Show exactly which environment ran it. Continue toward the full publishing journey after that first milestone.

## 2. Preserve the local publishing architecture

Use explicit modules for protocol verification, local operations, author storage, reader storage, credential providers, editing, media, printing, and the SwiftUI shell. Keep platform objects inside their adapters. Prefer the existing shared core through a supported boundary when practical; a native implementation must reproduce the accepted serialized behavior.

The web application uses one Astro project with @astrojs/cloudflare, deployed as one Worker per environment. Both manifest.page and studio.manifest.page point to the same production Worker. Astro page/API routes handle the permitted HTTP behavior, while bundled Workers Static Assets serves application files and public documents. Reader and Studio remain separate browser origins; the Studio RP ID stays studio.manifest.page. Host-sensitive HTML, representation negotiation, and domain-association responses must pass their routing and header checks before asset delivery. Preserve the PRD's static-bypass and warm-cache tests. [A8]

Configure session: false in Astro and imageService: 'passthrough' on the Cloudflare adapter, then inspect generated/deployed bindings to confirm no D1, R2, KV, session, or Images resource was added. Local SDK publishing, signing, drafts, and verification remain client operations. An adopted RSS renderer is an optional stateless Astro endpoint in the same Worker. The iOS AASA files use this deployment with the correct host and application identifier. Server-side publication storage, hosted media, short links, account/name registries, and a latest-edition resolver remain outside scope. [A8]

Maintain full SHA-256 identities for verification. Short fingerprints are display marks. Preserve immutable editions, signed selected catalogs, complete authority branches, explicit predecessors, and local selection of a head. Report missing content and unverified continuity precisely. A received snapshot establishes the history supplied with that snapshot.

Port the verifier before enabling native publishing. Pass the canonical JSON subset, UTF-8, strict Base64url, bounded gzip, record hashing, Merkle inclusion, assertion, and public-bundle fixtures. Foundation JSON ordering, compression helpers, and CryptoKit signature encodings each need explicit compatibility checks. Verify both accepted and malformed cases, including integer bounds, duplicate JSON keys, trailing compressed data, proof consumption, and signature representation.

The reader receives only verified content and reader-owned state. Keep signing and author-store capabilities behind explicit authoring operations. Record the native isolation design: separate interfaces and stores within one app do not provide the browser’s two-origin security boundary. Imported document text, metadata, and instructions are untrusted content throughout UI and agent workflows.

## 3. Implement importing, reading, and circulation

Route pasted URLs, Universal Links, and file imports through the same bounded decoder and verifier. Honor the PRD’s exact paths, fragment tags, schemas, and version rules. Preserve the original encoded payload; avoid double decoding or accidental URL normalization.

Associate Universal Links with `applinks:manifest.page`, using the actual application identifier and the accepted reader/draft routes. Inspect cold-launch and warm-launch delivery of the complete URL. Keep explicit paste and file import available while domain association is being configured. [A2, A3]

Render the verified frozen HTML through a constrained native content model and application-owned styling. Resolve images only from validated embedded assets. The optional Markdown source remains an editable source artifact; authentication and reading use the signed document bytes. A generic HTML importer with unrestricted resource loading is unsuitable for this boundary. Any proposed WebKit rendering adapter requires a documented inert-content configuration, network/navigation restrictions, and isolation from authoring capabilities.

Support catalog pagination, edition selection, missing-content states, provenance, deliberate local collection saves, and collection export/import. Opening a link must not authorize publishing, mutate authority, overwrite a draft, or automatically retain a public artifact. Previewing an unsigned draft must preserve its distinct badge and explicit import action.

Treat publication titles as freely chosen labels. Derive default branding from the existing versioned identity/branding rules and preserve each edition’s frozen branding. Reader accessibility preferences remain local presentation choices.

Keep complete fragments and content out of HTTP requests, logs, analytics, crash attachments, Spotlight indexing, and automatic clipboard inspection. Offer deliberate sharing through the system share sheet and file exporter; report a requested handoff accurately. Measure actual sharing-channel preservation. Fall back to a portable file when a channel truncates a URL.

### Limits to carry into native adapters

| Resource | Required bound |
| --- | --- |
| Full share URL | 32,768 ASCII characters; warning above 8,192 |
| URL gzip payload | 24,000 bytes, subject also to the full URL limit |
| Decoded public bundle / draft share | 1 MiB |
| Frozen HTML | 262,144 UTF-8 bytes |
| Source raster | 20 MiB and 20 million pixels |
| Published raster | 16 KiB; maximum edge 1,024 pixels; at most three assets per edition/draft share |
| Transported records / represented leaves | 512 / 65,536 |
| Active keys / authority transitions | Eight / 32 |
| Project or collection backup | 32 MiB decoded |

Import the remaining parser, nesting, image, catalog, proof, decompression, deadline, and cancellation limits from the machine policy. Validate before allocating large buffers. Handle memory pressure and cancellation without corrupting durable state.

## 4. Implement writing and durable recovery

Provide rich and Markdown source modes over the declared `manifest-markdown/1` subset. Choose a native text editing adapter that preserves the required semantics, selection, undo/redo, accessibility, and round-trip behavior. Make unsupported constructs visible at their source location. Keep raw HTML, author scripts/styles, remote media, and executable embeds outside the format.

Use PhotosPicker for explicit photo selection and a document importer for selected files. [A7] Implement local orientation correction, metadata removal, raster downscaling, and optimization to the exact output budgets. Show the resulting size and quality before inclusion. This is a local asset pipeline. The product must not claim a client-side safety scan establishes the legal status of an image.

Use separate author and reader repositories. A local SQLite implementation with versioned migrations is a suitable default. Keep each publishing commit within one transaction covering revision checks, immutable records, snapshot, receipt, and selected heads. Document the process/scene ownership of connections and every crash boundary. A sequence of independently atomic files requires additional design before it can provide those semantics.

Autosave drafts after the PRD’s 300 ms quiet interval; show Saved only after durable acknowledgment. Preserve the last valid state, quarantine undecodable data, and provide explicit recovery/export. Flush pending work at appropriate lifecycle points, with truthful state if storage or protected data is unavailable. Never replace damaged storage with an empty workspace silently.

Keep secrets under an explicit Keychain accessibility policy; passkey private material stays with its credential provider. Public exports contain the prescribed project history and public credential metadata. Choose and document Data Protection and OS-backup behavior before shipping. Default the content stores to explicit exported backups and exclude them from automatic cloud backup; disclose the resulting recovery behavior. Passkey-provider synchronization is a separate custody mechanism.

Prepare publication against exact draft, branding, catalog, authority, and head revisions. Present the frozen size/content review, obtain the required authorization, verify its bytes, and commit once. A changed revision invalidates the preparation. After cancellation, suspension, or an uncertain result, inspect the durable receipt before requesting another assertion. Preserve concurrent branches and make conflict resolution explicit.

## 5. Qualify native passkeys and both agent modes

Use AuthenticationServices with RP ID exactly `studio.manifest.page` and the `webcredentials:studio.manifest.page` entitlement. Generate AASA metadata using the actual Application Identifier Prefix and bundle identifier from signing. Check the selected team’s capabilities and association on a real device. AASA deployment remains a concrete, reviewable site change. [A2, A4]

Capture and verify the original registration response and assertion bytes. The current `webauthn-es256-v1` profile requires ES256/P-256, the exact Studio origin, the defined commitment challenge, UP and UV, RP binding, and exactly 37 assertion authenticator-data bytes with no extensions. Retain original client data, authenticator data, credential ID, and signature bytes. A native provider/OS profile must pass these rules before it is supported; modifying returned data to make verification pass would invalidate the proof.

Preserve the received ASN.1 DER signature, validate its minimal integer encoding and complete consumption, and convert only inside the cryptographic adapter when needed. Match the PRD’s acceptance of valid high-s and low-s signatures and its sign-counter policy; exercise those fixtures against the selected crypto implementation.

Generate fresh local registration challenges and derive operation assertion challenges from the PRD’s frozen commitments. Complete founding-key possession proof before committing a publisher. Preserve the specified add-key acceptance and existing-authority authorization sequence.

Test credential addition and retries carefully. Apple documents replacement when registration reuses an existing user ID. Prove that the chosen user-handle/provider strategy retains the intended credentials before advertising additive recovery. Preserve existing access during failed enrollment. Escalate a required protocol change explicitly. [A4]

Ownership and approval are independent dimensions:

| Mode | Required behavior |
| --- | --- |
| Agent-owned publisher | An agent can establish its own founding passkey and publisher through a qualified runtime, without a preexisting human publisher. |
| Unattended operation | A named production-compatible provider must qualify registration, repeated assertions, custody, origin enforcement, restart, and policy behavior. |
| Approval-required operation | The authorized approver sees and authorizes the exact prepared commitment, current authority, and relevant revisions. |
| Native phone approval | Present the real platform/provider interaction and preserve cancellation and recovery. Resume only through an explicit supported action. |

The production unattended-provider dependency remains open in the PRD. Normal iPhone passkey sheets do not establish that capability. Maintain truthful host capability reporting while completing provider qualification in the appropriate runtime. Browser-automation virtual authenticators and synthetic assertion fixtures remain test-only and cannot satisfy production-provider qualification. The project requires real provider evidence before closing its unattended gate.

Keep local approval within the current host contract. A remote approval inbox, relay, or device-to-agent channel requires its own reviewed protocol and custody design; it is not implied by adding iOS.

## 6. Preserve the API and human/agent parity

Implement the API version 1 operation envelope and result/error shapes from the machine catalog, including request IDs, structured errors, revision guards, cancellation, idempotence, and capability discovery. Reuse the same service operations for visible UI and authorized agent entry points. Keep native framework objects out of serialized params and results.

Document the native mapping for interaction requirements and provider policy without changing accepted enum values casually. Ownership and approval policy come from the trusted runtime. Calling code cannot grant itself permission by asserting that it is an autonomous agent.

Provide accessible names, stable UI test identifiers, inspectable states, and complete recovery actions. Expose local automation through a documented SDK or tested native adapter. App Intents/Shortcuts can be added where platform behavior and the operation policy support them. Keep unsupported capabilities explicit; avoid an ambient HTTP signing service or a URL-triggered authorization path.

Retain the public web documentation and is-agentic validation work described by the PRD. Its website checks supply web evidence; native API, accessibility, and automation evidence need their own tests.

RSS remains disabled by default for every new publication. Preserve signed `rssEnabled` policy during import, with absent meaning false, and require an explicit change to enable it. Importing, publishing, agent registration, printing, and exporting never initiate syndication. A future opt-in RSS adapter can render a supplied snapshot; finding later editions requires an explicitly provided source of new snapshots.

## 7. Carry the zine print system onto iOS

Core printing covers one verified published edition. Consume its frozen HTML and assets and create the same validated PrintRecipe/PrintPlan used by the protocol’s print APIs. Keep recipes local, unsigned, and bound to exact source hashes. Draft printing remains outside the initial print profile.

| Core format | A4 / A3 behavior |
| --- | --- |
| Mini | Eight panels on a landscape sheet, with the PRD’s exact rotations, slit, folding order, and safe areas. |
| Booklet | Four through 32 logical pages in multiples of four, with exact front/back imposition and duplex instructions. |
| Reading | One through 64 full portrait pages in sequence. |

Provide Literary, Dispatch, and Gallery styles; measured typography; cover/contain crops; focal point and zoom; retained-resolution diagnostics; and explicit overflow choices. Preserve complete source coverage and the readable floors of 9 pt for mini and 10 pt for the other profiles. Use the PRD’s integer physical units and versioned layout profile. Bundle the exact licensed fonts needed for reproducible metrics.

Make preview, proof, and output consume the same frozen plan. Implement `print.prepare`, `print.preview`, `print.proof`, and `print.open` through a native print adapter. With `UIPrintInteractionController`/`UIPrintPageRenderer`, validate selected paper and printable bounds, surface unsupported margins, and avoid silent rescaling. Preserve the contract’s dialog-requested/final-outcome-unknown result; physical output requires separate observation. [A5]

Keep device screen accessibility scaling separate from fixed physical print measurements. Require a reading-format recomposition for full-sheet reading output from a folded job. Verify actual A4 and A3 results, page order, slit/folds, duplex orientation, and the specified calibration tolerance on physical sheets.

Printer PDF and pen-plotter SVG remain independently gated extensions. User-facing PDF export requires exact paper geometry, selectable text, embedded/subset fonts, vector rules, and the PRD’s preflight and 20 MiB budget. A temporary native print artifact does not establish completion of that export feature.

Plotter export requires one through eight user-defined pens, paper/no-mark selection, ordered and serpentine Floyd–Steinberg dithering, finite physical strokes, per-pen layers, clipping, travel optimization, registration, and honest time estimates. Preserve the complete path/count/time limits and physical plot acceptance. Direct hardware control stays outside the first export profile. Advertise each extension only after its own checks pass.

## 8. Deliver in reviewable slices

| Slice | Working result | Required evidence |
| --- | --- | --- |
| N0 — Environment | Buildable native workspace and recorded toolchain/device choices | Clean build and deterministic launch commands |
| N1 — Verifier and reader | Fixture import, verification, reading, local collection, file export | Accepted/malformed corpus; offline launch; a real-device import when available |
| N2 — Credential qualification | Native founding/possession flow and compatible provider adapter | Original native proofs verified by the shared verifier; association and credential-lifecycle results |
| N3 — Local writing | Publication setup, rich/source editing, optimized assets, autosave, draft sharing and backups | Round trips, forced termination, low-storage recovery, migration and import conflicts |
| N4 — Publishing | Prepare → authorize → durable commit → share; revision and authority management | Native-to-web and web-to-native verification, receipt replay, cancellation and conflict tests |
| N5 — Full core journeys | Catalogs, branding, native A4/A3 print, policy/capability parity, accessibility | Complete applicable requirement map and physical print proofs |
| N6 — Release candidate | Reproducible build, privacy and dependency review, recovery documentation | Independent adversarial review, device matrix, unresolved gates stated accurately |
| NX — Optional exports | Separately enabled printer PDF and/or plotter SVG | Their own conformance and physical output evidence |

Start the uncertain passkey/provider qualification early and develop independent reader/editor work concurrently. The native slices track this client; preserve the PRD’s G0–G6 and GX1/GX2 product gates separately. A passing native slice does not close an outstanding product-level provider or physical-proof gate.

For the factory, use Fable for architectural advice, Opus for integration, Sonnet/Haiku for bounded tasks with stable contracts, and Codex for independent adversarial review plus separately assigned implementation. Record the actual available model/runtime used. Give each task explicit inputs, owned files, acceptance evidence, and a merge boundary. Schedule the reviewer against the exact integrated build.

## 9. Verify the failures that matter

Maintain focused tests for these concrete risks:

- **Interoperability:** accepted corpus bytes and hashes, malformed encodings/proofs, signed-source mismatch, native-created bundles opened by the web client, and the reverse journey.
- **Credential custody:** origin and RP mismatch, absent UP/UV, unsupported extensions, canceled creation/assertion, duplicate retries, user-handle replacement, add/retire flows, unavailable credentials, and a restored older authority branch.
- **Persistence:** termination during save/commit, stale preparations, concurrent scenes, request-ID replay, receipt recovery, full storage, protected-data unavailability, schema migration failure, and intact project restoration.
- **Input boundaries:** large/invalid fragments, decompression bombs, malicious HTML and links, raster dimensions/metadata, unsupported file types, and imported content that attempts to instruct an agent.
- **Circulation:** maximum supported links through real selected sharing apps, cold/warm Universal Links, repeated delivery, explicit unsigned drafts, file fallback, and absence of payloads in network/log/diagnostic traces.
- **Shared deployment:** correct AASA and app responses on each hostname through the same Worker, rejection of wrong-surface/unsupported-host requests, static-path and cache-variant coverage, absence of accidental session/image storage bindings, and no public HTTP publishing/signing/draft operations.
- **Editing and access:** semantic Markdown round trips, undo/redo, VoiceOver, larger text, keyboard selection, focus recovery, dark mode, and readable empty/error/offline states.
- **Print:** source coverage, missing glyphs, crop/PPI warnings, overflow, page and sheet order, cancellation, unsupported paper, measured A4/A3 fold proofs, and separate optional export gates.
- **Policy:** default-off RSS everywhere, preserved signed settings on import, ownership/approval capability truthfulness, and authorization bound to the exact preparation.

Use real assertions that fail for the relevant defect. Keep fixture/simulator/device/physical-output evidence distinct. Label every unrun check. A launch check is one piece of device evidence, and the complete publishing/recovery journey needs its own observation.

## 10. Finish with an actionable handoff

Deliver the complete native source, resolved scripts, dependency pins, protocol adapter decision, signing/association setup, requirement map, test evidence, and remaining blockers. Include precise reproduction commands and the tested OS/device/provider versions. Preserve user data during updates and document backup, import, recovery, and uninstall consequences.

Assess privacy declarations and Apple’s encryption/export-compliance metadata against the actual binary and dependencies before distribution; record the basis for any `ITSAppUsesNonExemptEncryption` setting. [A6] Prepare the concrete build, metadata, and verification results before requesting any still-needed authorization for TestFlight upload, tester invitations, App Store submission, or domain deployment. Honor authorization already given in the implementation session.

State what runs now, how to launch it, which feature gates passed, and the exact action needed for any remaining blocker. Keep unsupported features visibly unavailable. Continue authorized work until the agreed scope is complete.

## Primary references for the implementation agent

These are implementation references, not permission to change Manifest’s signed formats. Recheck relevant platform behavior against the toolchain selected at kickoff.

- **Quickstart influence:** [Dan Romero, iPhone app quickstart](https://danromero.org/prompts/ios-quickstart/).
- **A1 — Xcode:** [Project configuration format](https://developer.apple.com/documentation/xcode/updating-your-xcode-project-configuration-file-format) and [supported Xcode/SDK combinations](https://developer.apple.com/xcode/system-requirements/).
- **A2 — Domain association:** [Supporting associated domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains).
- **A3 — URL delivery:** [Supporting Universal Links](https://developer.apple.com/documentation/xcode/supporting-universal-links-in-your-app).
- **A4 — Credentials:** [Supporting passkeys](https://developer.apple.com/documentation/authenticationservices/supporting-passkeys), [assertion data](https://developer.apple.com/documentation/authenticationservices/asauthorizationpublickeycredentialassertion), and [original client data](https://developer.apple.com/documentation/authenticationservices/aspublickeycredential/rawclientdatajson).
- **A5 — Native printing:** [UIPrintInteractionController](https://developer.apple.com/documentation/uikit/uiprintinteractioncontroller) and [UIPrintPageRenderer](https://developer.apple.com/documentation/uikit/uiprintpagerenderer).
- **A6 — Distribution metadata:** [Apple’s export-compliance workflow](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance).
- **A7 — Selected photos:** [Bringing Photos picker to SwiftUI](https://developer.apple.com/documentation/photokit/bringing-photos-picker-to-your-swiftui-app).
- **A8 — Application hosting:** [Astro Cloudflare adapter and explicit session/image settings](https://docs.astro.build/en/guides/integrations-guide/cloudflare/), [Astro endpoints](https://docs.astro.build/en/guides/endpoints/), [Worker Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), [Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/), and [Worker/asset routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/).
- **Product contracts:** The accompanying **PRD.md**, including its protocol, architecture, API, human/agent, QA, print, and RSS chapters and cited primary sources.

Begin by inspecting the workspace and reporting the first runnable slice, then implement it.
