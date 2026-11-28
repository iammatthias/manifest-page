# Product direction and delivery baseline

manifest.page is an account-free digital-zine editor and reader. A writer creates a publisher identity with a passkey, organizes publications, writes Markdown through a rich editor or source view, and distributes immutable editions through complete URL fragments or portable files. The receiving browser verifies the supplied artifact and renders semantic content directly. A selected signed catalog connects publications and editions without a content resolver.

The product should feel like a small independent press: a readable page, an identifiable masthead, a compact edition history, and a link passed from person to person. Bear Blog supplies the editorial simplicity; the dead-drop and number-station references inform circulation, compact provenance, and restraint. The interface should remain welcoming and legible. Cryptographic details belong in an expandable provenance view and clear publishing review.

This is the complete v1 implementation baseline. It includes 259 requirements (245 core and 14 optional export requirements), 49 core local API operations plus four optional export operations, 64 planned tasks (60 core and four optional), and 39 application QA cases (35 core and four optional). The package supplies machine contracts and runnable specification/conformance checks. Product implementation and deployment remain future factory work.

## Outcomes

An author can create an identity, create several publications, write and recover local drafts, deliberately share an unsigned draft, publish a signed edition, build a selected catalog, add an authorized credential, and restore a project on another usable device. A reader can open a complete share in a fresh browser, inspect verification and availability, move through the supplied catalog, save selected content locally, and export it. An agent can register its own founding passkey and publisher, author and publish through the same SDK, and use either a qualified unattended provider or an approval-required policy. A reader can compose an individual verified edition as an A4/A3 mini, booklet, or reading print. RSS begins disabled per publication.

The feature-complete release passes all required journeys, protocol checks, security review, device/accessibility evidence, migration/recovery tests, and applicable public agent-readiness checks. G5 marks acceptance of that release candidate. G6 records authorized deployment and its smoke/rollback evidence. Specifying a feature does not close its implementation task.

## Artifact model

| Artifact | Custody and purpose | Trust state |
| --- | --- | --- |
| Local draft | Studio IndexedDB; Markdown, working settings, optimized assets | Mutable author work |
| DraftShare | Explicit unsigned URL or .manifest-draft file | Draft · unsigned |
| Author project | .manifest-project backup with drafts, public identity material, signed history | Mutable state plus independently verified signed objects |
| Edition | Immutable content and frozen publication branding | Authenticated by a supplied valid snapshot |
| Share snapshot | Signed selected catalog with record proofs | Received publisher/authority branch |
| Public bundle | Complete URL fragment or .manifest file | Verified structure, signature, content policy, and stated availability |
| Reader collection | Explicit local saves or .manifest-collection export | Verified received artifacts and local preferences |
| Print recipe/plan | Local derived composition of one exact verified edition | Unsigned derived presentation bound to source hashes |

A publisher is anchored to its founding public key. A publication has a stable identity derived from that publisher and a random seed. An edition identifies one immutable revision. A manifest orders selected publications and editions; a snapshot binds it and the chosen record tree to an authority state. Full hashes govern verification and references; shortened marks serve presentation.

```mermaid
flowchart TB
  P["Publisher identity"] --> A["Authority history"]
  P --> J["Publication"]
  J --> E["Immutable editions"]
  E --> C["Frozen HTML and raster assets"]
  J --> M["Selected catalog"]
  E --> M
  A --> S["Signed share snapshot"]
  M --> S
  S --> U["URL fragment or file"]
```

## Decisions fixed for v1

| Decision | Release behavior |
| --- | --- |
| Application stack | Astro public shells, a Svelte Studio workspace, ProseMirror rich editing, portable TypeScript services |
| Hosting | One Astro application deployed as one Cloudflare Worker per environment, with both production hostnames, Astro HTTP endpoints, and bundled Static Assets |
| Origins | manifest.page for readers/public docs; studio.manifest.page for author projects and passkeys |
| Drafts | IndexedDB autosave; explicit unsigned draft links/files; full project backups |
| Published transport | Canonical JSON, gzip, Base64url, and complete fragment payloads |
| Identity | Human- or agent-owned passkeys; independent unattended/approval-required policy; stable founding-key fingerprint |
| Versioning | Immutable edition/configuration/snapshot records, explicit predecessors, retained branches |
| Navigation | Signed selected catalog, stable pagination, explicit content availability |
| Markdown | Fixed CommonMark subset with a first-class source editor and semantic round-trip tests |
| Output | Frozen inert HTML and controlled branding tokens, rendered without an iframe |
| Images | Optional local raster optimization, tiny embedded output, independent reader validation |
| Agent interface | Shared creation/publishing/reading/printing SDK, owner/provider/policy capabilities, semantic DOM, and local CLI |
| Physical zines | A4/A3 measured composition, Literary/Dispatch/Gallery styles, crops, folding proofs, and native printing |
| Stretch exports | Exact-paper printer PDF and custom-palette dithered pen-plotter SVG; independent gates |
| Syndication | RSS disabled by default; explicit signed publication setting; feed generation separately optional |
| Future native clients | Reproduce protocol fixtures first, then implement supported signer/storage/editor adapters |

Server-side publication storage, account and exclusive-name registries, short links, hosted media, arbitrary author scripts/CSS, executable embeds, a global feed, blockchain/CID infrastructure, and a globally authoritative latest edition are outside v1. They would introduce different product and operational contracts. Distributed copies remain in recipients' custody. The release describes ephemerality through circulation and local ownership without promising automatic deletion.

## Draft behavior incorporated from the owner

Working drafts autosave locally. A deliberate Copy draft link action packages selected editable source as a DraftShare with kind draft and draft true. The /draft route presents an unsigned preview and an explicit import path. It never establishes a publisher identity or changes an existing draft automatically. Studio prepares and authorizes the eventual signed edition through the ordinary flow. The portable draft format stays distinct in type, route, badge, decoder, and storage behavior.

An author can deliberately export unsaved editor text when storage is unavailable. That action uses an explicit complete draft object and validated locally available assets. Routine editing leaves the address bar and browser history free of regenerated draft payloads. A project backup preserves the broader authoring history, while a draft link carries one selected working document.

## Size and performance policy

| Resource | v1 bound |
| --- | --- |
| Full share URL | 32,768 ASCII characters; warning above 8,192 |
| URL gzip payload | 24,000 bytes, also subject to the full-URL cap |
| Decoded public bundle or draft share | 1 MiB |
| Source image | 20 MiB and 20 million pixels |
| Published raster | 16 KiB, maximum edge 1,024 pixels |
| Raster count per edition/draft share | Three |
| Frozen HTML per edition | 256 KiB UTF-8 |
| Transported records | 512 |
| Represented Merkle leaves | 65,536 |
| Active credentials / authority transitions | Eight / 32 |
| Project or reader-collection backup | 32 MiB decoded |
| Published reader / draft-preview / initial Studio JavaScript | 100 / 150 / 350 KiB gzip |

The complete policy file contains the remaining parser, image, proof, catalog, and timing budgets. The factory measures actual sharing channels; browser URL acceptance alone cannot establish that a messaging application preserves a link. An image satisfying its individual budget can still force a smaller selection or file export.

## Factory execution order

| Phase | Main task range | Exit result |
| --- | --- | --- |
| Contracts | T001–T005 | Reviewed schemas, protocol, interfaces, and fixtures |
| Core and persistence | T006–T016 | Compatible hashes/proofs/codecs, credentials, atomic local services |
| Author and reader journeys | T017–T030 | Markdown, media, preview, publishing, catalogs, libraries, and workspace |
| Offline, access, public agents | T031–T038 | Recovery, semantic interaction, static hosting, docs/bridge, factory contracts |
| Independent verification | T039–T048 | Integrated journeys, attacks, physical devices, accessibility, performance, portability, public validation |
| A4/A3 print | T051–T057 | Portable layout, crops, UI/SDK, browser printing and physical fold proofs |
| Agent and policy parity | T062–T064 | Qualified owner/approval profiles, unattended and approved provider journeys, default-off RSS |
| Optional exports | T058–T061 | Separately accepted printer PDF and multicolor plotter SVG |
| Release | T049–T050 | Accepted feature-complete candidate and authorized deployed result |

The exact task graph controls readiness; the ranges summarize ownership, and several tasks can proceed concurrently after their interfaces are accepted. Fable supplies advice, Opus owns integration, Sonnet/Haiku execute bounded swarms, and Codex performs independent adversarial review plus separately assigned implementation work. Each run records the actual model endpoint and exact reviewed source/build.

## Primary risks and required decisions

Long links may be altered by a receiving service, local browser data may be lost, a private credential may become unavailable, and offline histories may diverge. The required responses are measured share tiers and file fallback, explicit backups and accurate save states, additional credentials and honest recovery, and preserved branches with local selection. Content verification and origin separation protect the application's execution boundary; signatures establish key relationships and received content integrity.

Kickoff records exact dependency versions, build commands, real-device owners, performance hardware, and the current is-agentic check catalog. These environment selections are still required before G0/G1 execution. They do not reopen the established client-only boundary or authorize feature deletion. Material contract changes require a versioned decision, impact analysis, new fixtures where needed, and reopened evidence.

## Qualification priority

The unattended agent-owned passkey provider remains an unresolved integration dependency. Qualify it early, including real registration, repeated assertions, custody, origin enforcement, restart, and policy behavior. The required feature-complete gate remains blocked until both unattended and approval-required profiles pass on a named production-compatible runtime. Public is-agentic results and test virtual authenticators supply different evidence. HUMAN-AGENTS.md records the current candidates and qualification procedure.

A4/A3 geometry and contracts can be checked in software; the core print gate additionally requires actual measured, folded proofs. Optional printer/plotter export gates require their own physical output evidence. REVIEW.md records the specification review decisions and remaining implementation evidence.
