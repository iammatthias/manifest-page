# Manifest application architecture and release scope

Version 1.1.1. Product specification dated 21 November 2026. These are implementation requirements and design targets. Test evidence is supplied by the implementation factory as work completes.

## 1 Product decision

Manifest is a digital zine editor and reader whose shared publications travel inside complete URL fragments or portable files. A publisher controls multiple publications through passkeys. Each publication produces immutable editions. A signed manifest supplies a table of contents for the selected publications and editions in a share snapshot.

The first complete release is a responsive Astro web application, a portable TypeScript core, a local inspection CLI, and a documented local agent interface. One Astro project deploys to one Cloudflare Worker per environment, with bundled static assets and both production hostnames attached to the production Worker. Drafts, public identity records, signed editions, media, and personal reading collections live in the user's browser or exported files. Explicit unsigned draft links are defined in DRAFTS.md. Native Rune applications are a subsequent implementation of the same contracts.

## 2 Completion definition

Feature completion requires the entire first-publication, repeated-publication, collection-navigation, recovery, credential-management, and agent-assisted authoring journeys. A demonstration that can render one encoded page is insufficient. Every required requirement must have linked implementation and test evidence; unsupported or failed physical-device gates remain visible and block the affected release claim.

Release success is measured by the acceptance gates in QA-FACTORY.md, including deterministic protocol fixtures, safe rendering, complete export/import recovery, policy-authorized publication for both human/agent profiles, semantic browser interaction, actual device evidence, and public is-agentic findings. Product counters and usage analytics are unnecessary for this gate. Optional local diagnostics are user-controlled and export only a redacted report.

## 3 Scope decisions

| Area | Required first release | Subsequent work |
| --- | --- | --- |
| Identity | Human/agent founding passkeys, qualified unattended and approval-required paths, additional credentials, portable authority history | Native platform signer adapters |
| Publishing | Drafts, rich/Markdown modes, preview, selected catalog, passkey authorization, immutable editions | Multi-author publication policies |
| Content | Supported CommonMark, optimized local raster images, controlled themes | Additional explicitly specified document constructs |
| Reading | Verified semantic HTML, navigation, local library, preferences, file import/export | Native reader UI |
| Physical zines | A4/A3 measured composition, three styles, crop controls, mini/booklet/reading layouts, proofs, browser printing | Printer PDF and multicolor pen-plotter SVG export profiles |
| Data | Local atomic storage, backups, conflict handling, readable recovery states | User-selected synchronization adapters |
| Agents | Local SDK, browser bridge, readable controls, inspection CLI, schema/docs | Capability-detected WebMCP adapter |
| Hosting | One Astro/Cloudflare Worker deployment per environment; static assets, public HTML/Markdown, and permitted request-time endpoints | Additional supported static host distributions |

The first release has no hosted publication storage, short-link resolver, reserved word names, public account registry, blockchain, CID dependency, global feed, authoritative latest-edition service, remote deletion, or author-supplied executable code. Display titles remain ordinary content. Local deletion and hiding affect the local store; retained copies remain readable. These boundaries are product requirements, not temporary implementation gaps.

## 4 Selected implementation stack

**MP-ARC-001.** Use one Astro application for prerendered public content and request-aware page shells. Routes that select a surface by hostname or negotiate an HTTP representation execute through request-time handling; common application assets can be served statically. Use one Svelte editor/workspace island for the stateful studio and ProseMirror as the rich editing engine, with an application-owned Markdown adapter. The public reader is a separately bundled TypeScript entrypoint that mounts semantic DOM. Pin tested dependency versions in the lockfile at kickoff and record runtime, package-manager, and browser versions in the dependency decision record. Astro's documented islands, Svelte integration, and Cloudflare adapter support this composition. [S01, S02, S39]

**MP-ARC-002.** Establish package boundaries before parallel UI work: protocol, content, core, browser adapters, editor adapter, reader, local CLI, and web application. Protocol/content/core packages must compile and run their pure conformance checks outside a browser. Browser-only adapters are injected by the application. Core modules never import Astro, Svelte, ProseMirror, DOM globals, IndexedDB globals, or credential APIs.

**MP-ARC-003.** The protocol format is the migration boundary. TypeScript types are generated or checked against JSON Schemas. The initial Rust migration milestone is a standalone verifier that reproduces fixture hashes and accepts/rejects the same bundles. Replacing the entire authoring interface happens only after the native verifier and signer/storage adapters satisfy their contracts.

**MP-ARC-004.** Keep Markdown and its local asset references in drafts and author backups. Rich editor state is reconstructible working data. The application compiles Markdown into a frozen, inert HTML document at preparation. The edition references that document and a frozen publication record containing branding. A reader verifies stored bytes and uses the declared content policy; it does not need a Markdown compiler.

## 5 Repository layout and ownership

| Path | Owner and purpose |
| --- | --- |
| apps/web | Astro page/API routes, hostname-aware dispatch, static documentation/assets, shell metadata, and the single Cloudflare Worker deployment |
| packages/protocol | Canonical encoding, identities, Merkle proofs, authority and snapshot verification |
| packages/content | Markdown dialect, inert HTML policy, themes, media descriptors |
| packages/core | Local operation service, preparations, catalog indexes, revision semantics |
| packages/adapters-browser | IndexedDB, WebAuthn, file/clipboard/image adapters |
| packages/editor | Svelte workspace and ProseMirror integration |
| packages/reader | Bounded decode, verified rendering, collection UI and reader settings |
| packages/print | Portable measured layout, source coverage, crop math, imposition, and versioned print recipes |
| packages/print-browser | Lazy font/shaping assets, accessible previews, workers, same-origin native-print adapter |
| packages/print-export | Optional local PDF and multicolor plotter geometry/SVG adapters with independent capability gates |
| packages/cli | Local inspection, verification, catalogs, project validation |
| schemas | Protocol records, local operation contracts, migrations |
| tests | Conformance, integration, browser, accessibility, hostile inputs, device evidence |
| docs | Published SDK/format/help pages and decision records |
| factory | Task graph, role contracts, review receipts, evidence index |

Shared package entrypoints and generated schema files have one integration owner. Agents may prepare changes in isolated worktrees, but overlapping changes to a contract require coordination before integration.

## 6 Origins and routes

**MP-ARC-005.** The reader and public site use https://manifest.page. The studio and passkey relying party use https://studio.manifest.page, with RP ID studio.manifest.page. Origin boundaries are intentional: public content cannot access the studio's storage or request credentials scoped to the studio's RP ID. Existing signed editions retain the origin/profile they declare; a future supported origin requires a new explicit protocol profile and migration decision. [S03]

Both production hostnames attach as Custom Domains to the same Worker. Host-based routing selects the intended surface, including the distinct reader and Studio responses at /. The shared deployment preserves separate browser origins, stores, service-worker scopes, and the exact Studio RP ID. Reject unsupported hosts and routes requested on the wrong surface; host routing never copies fragment content into a request, log, or redirect target. [S41]

Public routes are /, /read, /draft, /library, /docs, /docs/format, /docs/sdk, /docs/agents, /about, /privacy, /contact, /llms.txt, /sitemap.xml, /robots.txt, and /schemas/v1/. Studio routes are /, /write, /publications, /settings, and /import. User content and identifiers needed for shared routing stay in the fragment. Studio working-object selection can use local navigation state; it must never place Markdown or project content in a request URL.

**MP-ARC-006.** Build and deploy the Astro application with @astrojs/cloudflare as one Cloudflare Worker per environment. Astro page routes, API endpoints, and request handling own the permitted HTTP behavior within that deployment. Workers Static Assets carries the versioned application files, fonts, prebuilt public HTML, Markdown sidecars, and applicable native domain-association files. Both production domains use the same Worker version. [S21, S39, S40, S41]

Request-time Astro handlers select the hostname-specific shell or the public document representation from Accept, preserve Vary: Accept, and return the proper MIME type and status. Host-dependent HTML and negotiated documents must pass the host/representation gate before any asset response. Configure assets.run_worker_first for the relevant routes and ensure the adapter's own asset handling cannot bypass the gate. Test direct HTML paths and static fallbacks as well as dynamic routes. Shared versioned JavaScript, CSS, and fonts can retain ordinary static delivery with the specified headers. Keep caches separated by hostname and negotiated representation, and account for asset/version skew during rollout. Unknown routes return 404; disallowed methods return 405 with supported methods. Public document errors have readable HTML and Markdown representations. [S21, S42]

Set session: false in Astro configuration and imageService: 'passthrough' on the Cloudflare adapter. These explicit settings prevent automatic session KV and Cloudflare Images provisioning; publication image optimization stays in the client. Inspect generated deployment configuration and deployed resources for unintended bindings. The required stack has the Worker, Static Assets, and domain/HTTPS configuration, with no D1, R2, KV, session, or Images binding. [S39]

The 49 core operation names describe the local SDK. Astro endpoints handle permitted server requests; they do not expose signing, draft persistence, publication commits, or content lookup as HTTP services. The Worker has no content database or publication POST endpoint. If the optional stateless RSS adapter is adopted, implement it as an Astro endpoint in this same Worker under the explicit consent, input, caching, and logging rules in the RSS chapter. Native association metadata likewise uses this deployment and does not create an authentication or content backend.

**MP-ARC-007.** Browser stores and service-worker scopes remain separate for reader and studio. A user can move a verified bundle to the other surface through a complete fragment link or file import. Cross-origin messages containing drafts, automatic reader-to-studio access, and shared parent-domain authorization cookies are unnecessary and must not be introduced.

## 7 Local persistence

**MP-ARC-008.** The studio's IndexedDB stores projects, public credential metadata, authority chains, publication settings, draft revisions, immutable records, signed snapshots, preparations, operation receipts, and local indexes. The reader stores only explicitly saved verified bundles, immutable record deduplication indexes, snapshot catalogs, and reading preferences. Never persist a failed untrusted import as a verified item.

**MP-ARC-009.** Autosave targets the latest complete draft state after a 300 ms quiet interval and flushes at mode changes, preparation, and explicit navigation. The UI's Saved state follows a successful transaction. Unsaved text stays in memory on failure and remains available for local export. Browser unload events are an additional attempt, not a persistence guarantee. Request persistent storage after the user creates or saves meaningful work and explain the actual result; browser persistence policies vary. [S10]

**MP-ARC-010.** Per-object revisions and transaction compare-and-set govern concurrent tabs. BroadcastChannel announces changes. A tab detects external edits, keeps its unsaved text, and offers reload, merge, or separate draft. One tab cannot win silently merely because its browser timestamp is later. Immutable records deduplicate by full hash. Conflicting valid history and authority branches remain separate.

**MP-ARC-011.** Backups are complete author-project exports, with a manifest of component hashes, schema version, publisher identities, and counts. v1 backup files are gzip-compressed JSON with a .manifest-project extension and a hard decompressed cap of 32 MiB. They contain drafts and public signing metadata, but no passkey private keys. The export dialog states that drafts are included and the backup is unencrypted. The first release avoids ZIP extraction and filesystem path interpretation. Reader collection exports use .manifest-collection and the same 32 MiB backup cap. Individual portable share files use .manifest and the 1 MiB decoded share-bundle cap.

**MP-ARC-012.** Project import is a two-stage preview and apply operation. Validate framing, sizes, schemas, hashes, signed records, references, and counts before presenting the preview. Drafts remain drafts even when imported alongside signed editions. Apply writes atomically to a new project or a confirmed merge. Backups never replace an existing project's content without the explicit operation and revision guard. Export/import counts and content digests must agree.

## 8 Markdown and content profile

**MP-ARC-013.** manifest-markdown/1 supports CommonMark headings h1-h6, paragraphs, emphasis, strong, nested ordered/unordered lists, block quotes, inline and fenced code, thematic breaks, links, hard/soft breaks, and local asset images. Raw HTML is rejected during preparation with source-location diagnostics. GFM tables, task lists, strikethrough, footnotes, math, directives, executable code fences, and embeds are outside this first dialect; source import detects them where they would change intended semantics and requires explicit conversion or source correction. The format can add a new dialect version later. The CommonMark adapter is pinned and tested against the supported corpus. ProseMirror's Markdown package explicitly uses a document schema aligned with Markdown and provides parser/serializer mappings. [S11]

**MP-ARC-014.** Source edits retain their bytes in drafts. Switching into rich mode parses the supported content. Rich edits serialize to normalized CommonMark with LF newlines, hyphen bullet markers, fenced code, and a terminal newline. The UI preserves semantic content and warns about unsupported syntax before conversion. Per-session undo/redo spans source/rich changes as grouped document edits. v1 restores draft content after restart; undo history restarts empty. This choice is explicit in help and tests.

**MP-ARC-015.** Image destinations in local Markdown use asset: followed by a full asset hash. Importing a remote Markdown image produces an unresolved-media diagnostic with a local-import action. The application does not fetch it. Generated signed HTML represents images with the protocol's data-asset attribute; the renderer adds a verified local Blob URL only after validating the referenced raster. Media is stored once per unique record in a bundle.

## 9 Themes and layout

**MP-ARC-016.** Branding version 1 contains palette (paper, night, newsprint), typeface (serif, sans, mono), layout (column, folio), an uppercase six-digit RGB accent, and publisher-mark visibility. CONTENT.md fixes the token values, identity-derived defaults, accent contrast handling, and markup policy. Theme assets and CSS are versioned static application assets. Author values enter only these validated fields; the application controls every resulting style declaration.

The visual foundation is editorial: clear mastheads, strong hierarchy, generous prose spacing, compact provenance, restrained borders, and tactile color without simulated hardware decoration. The studio prioritizes the document. Desktop can show navigation and preview panes; mobile uses explicit full-width views. The reader uses reflowing document layout. Manifest pagination moves across publications/editions; it does not impose print-page boundaries on reflowable prose.

**MP-ARC-017.** Default branding derives deterministically from the publication identity under branding version 1. The publisher mark derives from the publisher fingerprint. The concrete algorithm and tokens are pinned in the content policy and snapshot. Readers may override text size and color mode in their own local settings. A displayed mark is decorative; identity verification uses the full key fingerprint and cryptographic proofs.

## 10 Security and privacy requirements

**MP-SEC-001.** Every incoming bundle is untrusted even when its signature is valid. Verify limits, schema, identities, proofs, and content policy before rendering or collection admission. The signature establishes a relationship to a key; it grants no script, network, storage, or studio privileges.

**MP-SEC-002.** The first release uses trusted reader code with strict inert HTML validation and controlled themes, which permits a persistent reader library without an iframe. Use a maintained parser/sanitizer with a narrow tag and attribute allowlist. Reject unsupported executable content. Build or sanitize the detached content tree before insertion; never append raw unvalidated HTML. Sanitize at both publication and reading boundaries. DOMPurify is a candidate implementation component, with explicit configuration and attack fixtures; its default support for more content types is broader than Manifest's policy. [S12]

**MP-SEC-003.** The public reader never supplies iframe, object, embed, author script, form submission, remote stylesheet, remote font, remote image, service-worker registration from content, or executable URL capabilities. Links use the protocol allowlist, safe browsing behavior, and no-referrer policy. Application navigation chrome stays outside author markup so a publication cannot redefine verification controls.

**MP-SEC-004.** Set restrictive HTTP security headers per surface, including default-src 'none', explicit own-script/style/font sources, img-src limited to own assets and verified Blob URLs, object-src 'none', base-uri 'none', frame-ancestors 'none', form-action 'none', and an appropriate connect-src policy for static application assets only. Production scripts are served as trusted static assets without unsafe-eval. The studio owns WebAuthn; the reader disables public-key credential creation/get where permissions policy permits. Use Referrer-Policy: no-referrer. Build-generated inline bootstrap scripts, if any, receive exact CSP hashes; unsafe-inline is unnecessary. Explicitly allow first-party worker assets for background validation and offline caching. Test actual headers and browser enforcement.

**MP-SEC-005.** Hash raw canonical uncompressed records and bind signature challenges to the exact commitment and purpose. Short fingerprints are presentation only. Prevent cross-purpose reuse, mixed publishers, publication substitution, duplicate records, incorrect Merkle index/count, incomplete authority chains, malformed DER signatures, and decompression bombs. The complete protocol contains verification ordering and limits. [S03-S06]

**MP-SEC-006.** Browser WebAuthn ceremonies use user verification required and trusted studio controls. Portable assertions with self-contained un-attested founding keys establish key possession; they do not prove a person's identity, a hardware-backed authenticator, or human authorship. UI verification text must remain within that scope.

**MP-SEC-007.** Passkey presence and project recovery are separate. Export/import restores public keys, authority proofs, drafts, and records. The author must still possess an authorized private credential to publish. Passkey synchronization does not automatically synchronize projects or drafts.

**MP-SEC-008.** There are no third-party analytics, session replay, remote crash capture, remote font dependencies, or external script tags in the reader/studio production build. Logs and diagnostics must redact fragments, document text, assets, backup bytes, and credential identifiers. Browser history, copied links, recipients, and export files can retain the complete shared content. Help and privacy text explain that behavior accurately.

**MP-SEC-009.** Media processing is bounded by source bytes and decoded pixels before expensive work where headers permit. Re-encode the accepted raster after applying orientation; remove EXIF and other metadata. Reject animated content, SVG, malformed formats, polyglot/unsupported inputs, and dimensions outside policy. Hash the final accepted bytes. Reader decoding independently verifies content type, signatures/magic, length, and dimensions before creating Blob URLs.

**MP-SEC-010.** Content limits and sanitation address client integrity and resource use. They are not a content moderation guarantee. Product copy must not claim that a client scan certifies media, that no data retention means legal immunity, or that publication copies self-destruct. Any future hosting or discovery service requires a separate product and operational decision.

## 11 Agentic website acceptance

**MP-AGT-001.** Declare is-agentic-site-type=app in the relevant public head. Ship useful initial HTML for the homepage, help, format/API documentation, About, Contact, and Privacy. Every public page has a coherent heading hierarchy, a declared language, canonical URL, real navigation, and appropriate metadata. [S07-S09]

**MP-AGT-002.** Provide meaningful controls through labels, native buttons/links, field descriptions, explicit disabled states, and visible errors. The Markdown textarea is a first-class editing path. Keyboard, accessible DOM, and browser agent interactions operate the same SDK used by the rich UI.

**MP-AGT-003.** Publish operation documentation, JSON Schemas, protocol rules, verification scope, CLI usage, and a concise llms.txt with when-to-use guidance. Public documents support text/markdown negotiation at their canonical URLs, including the homepage and helpful 404s. A missing external API/OAuth/MCP surface remains accurately absent; the application does not advertise fabricated endpoints to satisfy a scanner.

**MP-AGT-004.** An HTTP request does not carry the fragment. Public scans assess the hosted public surface, while fragment content is checked through browser journeys and the local decoder. Agent instructions explain that the complete URL must be supplied as data to inspect a bundle. A homepage score is never recorded as publication-flow evidence. [S13]

**MP-AGT-005.** The browser bridge calls the local operation contract and reports capability/interaction requirements. It supports authoring preparation, inspect/verify, catalog pagination, and explicit local mutations. Agents can register their own founding credentials and publish through the qualified unattended or approval-required signer profile in HUMAN-AGENTS.md. Credential-provider ceremony requirements and protocol verification remain enforced. Agent wrappers cannot silently change the prepared commitment or invoke arbitrary evaluation through the bridge.

**MP-AGT-006.** Scan only authorized public staging/production routes. Store the report URL, scan time, check catalog/version where available, evidence, and the exact deployed build. Gate applicable essential failures and documented app behaviors. Maintain a dated exception for the deliberately client-decoded edition body if a scanner treats it as missing initial HTML; do not transmit edition payloads to a server to improve a score. Emerging signals and total numeric score are secondary evidence. [S07]

**MP-AGT-007.** The release journey covers Markdown import, rich/source changes, preview, preparation, both unattended and approval-required passkey paths, successful publication, fresh-reader verification, catalog navigation, missing-content recovery, and project restoration. Capture both UI/browser evidence and direct SDK results against the same fixture.

## 12 Operational delivery

**MP-OPS-001.** Deploy one Astro Worker build and its immutable versioned application assets per environment, retaining the assets required by supported reader versions. Record the generated routing and binding configuration with the build. The production Worker serves both manifest.page and studio.manifest.page; rollback selects the corresponding code/assets version together. Astro build output and public Markdown are reproducible artifacts. Cloudflare environments use separate deployments, domains, and test credentials; production verification profiles accept only explicitly supported production origins. Staging bundles are visibly test publications and never silently pass as production origin proofs. Deployment evidence verifies the explicit session/image settings and absence of D1, R2, KV, session, and Images bindings.

**MP-OPS-002.** The service worker caches versioned application assets for offline operation after the first successful load. It never uploads or caches publication bodies as network resources. IndexedDB remains the content store. Updates wait for an idle or explicitly accepted point and protect unsaved drafts. Rollback restores a previous shell version while preserving readable local records. Schema migration is transactional and export is offered before a destructive migration.

**MP-OPS-003.** Offline writing, preview, decoding, reading, and export work after assets are available. Signing availability is a capability result of the authenticator/platform; the product does not require every synced passkey provider to work without connectivity. The UI preserves work when a provider or network-dependent platform ceremony is unavailable.

**MP-OPS-004.** CI produces lockfiles, software bill of materials, dependency/license findings, production CSP evidence, bundle-size reports, test receipts, and release checksums. Critical/high exploitable findings in the shipped path block release. Dependency upgrades touching serializers, crypto, parsers, editor conversions, or sanitizers rerun their corresponding conformance and hostile-input suites.

**MP-OPS-005.** Rollout proceeds from local development to a synthetic staging environment, real-device verification, adversarial closure, and a release candidate. Deploying a production change requires the project owner's existing authorization or an explicit release decision. Agents may complete the reviewable build and staging evidence autonomously within their assigned permissions.

**MP-OPS-006.** Product telemetry remains local. A user may export a redacted diagnostic report containing build ID, capabilities, policy limits, stable error codes, and timing buckets. A report excludes the full URL, content, images, private drafts, and credential details. There is a reproducible manual report path for users who choose to contact the operator.

## 13 Dependency and risk register

| Risk | Required handling | Owner |
| --- | --- | --- |
| Large URLs altered by a sharing service | Explicit budget, file export, measured channel matrix, exact-byte round-trip tests | Opus integration plus QA swarm |
| Browser storage loss or quota | Backup onboarding, accurate save states, persistent-storage result, atomic import/export | Storage owner |
| Passkey lost or unavailable | Additional credentials, portable authority history, preserved read/export, recovery UX | Identity owner |
| Self-contained history omits newer branches | Received-snapshot labels, explicit conflicts, no global freshness claims | Protocol owner |
| Unsafe signed content | Inert schema, strict reader validation, origin separation, adversarial fixture suite | Security owner and independent Codex |
| Rich/Markdown conversion changes meaning | Declared dialect, source diagnostics, semantic fixtures, source preservation | Editor owner |
| Protocol portability drift | Canonical bytes, published schemas, frozen fixtures and later Rust verifier | Protocol owner |
| Scanner rewards conflict with client-only content | Accurate scope, public HTML, local decode journey, dated evidence exceptions | Agent-readiness owner |
| Agents complete tasks without integrated proof | Exact-revision receipts, independent review, dependency/evidence gates | Opus coordinator |

## 14 Decision records to create at kickoff

The factory records the selected dependency versions, exact build commands, browser/device test versions, named real-device owners, performance reference device, and current is-agentic catalog evidence. These records instantiate the engineering environment; they cannot change the product's client-only boundary, content policy, signature rules, limits, or user-visible semantics without a versioned change proposal.

There are no unresolved product approvals required to begin the contract and fixture phase. Fable advises on tradeoffs, Opus owns integration, and independent Codex review must close protocol and security findings before implementation gates that depend on them.
