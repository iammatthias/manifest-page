# manifest.page complete product specification

Version 1.1.1 · 21 November 2026 · Implementation baseline

The component chapters below are normative. Machine contracts, task seeds, QA cases and executable reference checks accompany this document in the specification package. Implementation, physical proof, credential-provider qualification and deployment evidence remain distinct from specification validation.

Revision 1.1.1 integrates the single Astro/Cloudflare Worker deployment into the component chapters, machine-readable tasks, QA cases, and release gates. Both production hostnames and permitted Astro HTTP endpoints share one Worker per environment. Protocol bytes, API version 1, schemas, fixtures, and requirement counts remain unchanged. The bundled IOS-QUICKSTART.md supplies the future native-client implementation prompt against these same contracts.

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

# Product and user experience requirements

## Product purpose and completion target

Manifest is a local publishing tool for small digital zines. An author maintains a publisher identity, one or more publications, and immutable editions. A shared URL carries the selected edition content and the evidence required to verify its signed tree snapshot. Readers can keep a personal local collection and move through the editions included in a shared catalog.

Feature completion means that a person can create an identity, write and design a zine, publish it with a passkey, share a complete link, read and verify it in a fresh browser, navigate its included catalog, export a recoverable project, and continue editing after importing that project. Each journey must succeed through visible controls and the documented local SDK.

The product's ephemerality comes from circulation and local custody. A link or exported bundle remains usable while somebody retains its bytes and a compatible reader. Deleting a local project removes that local copy. The interface must describe these effects precisely when presenting delete, export, import, and sharing actions.

## Product boundaries

- `studio.manifest.page` owns authoring, passkey ceremonies, drafts, preparations, and the author’s local publication history.
- `manifest.page` owns the public site, reader, and the reader’s local collection. The two origins have separate browser stores. Transfers use an explicit import or a full fragment link.
- Public identity is the publisher fingerprint. Publication titles and author display labels are freely chosen text and can repeat. They have no reservation, lookup, or ownership-claim service.
- The first release supports inert HTML generated from the declared Markdown subset, bounded raster assets, and validated theme tokens. Author JavaScript, arbitrary CSS, raw HTML, imported SVG, embedded documents, video, and remote media embeds are outside the v1 format.
- Publication content, Markdown, assets, project exports, and URL fragments remain in the client. Cloudflare serves the application and public documentation.
- A shared catalog is a signed snapshot. The reader reports the editions it has received and can compare known snapshots. Product labels must not imply a global view of all subsequent publications or key-policy changes.

## Interaction and visual direction

The writing surface should be calm and typographic, drawing on the clarity of a small independent blog and the specificity of a printed zine. Use a paper-toned or dark neutral reading surface, strong text contrast, a restrained accent, and generous line spacing. Fingerprints, edition numbers, dates, and verification details can use a compact monospaced treatment. Technical provenance belongs in a concise colophon and an expandable verification view.

The primary workspace has publication navigation, the current document, and optional preview or publication settings. On narrow screens, these become explicit views with persistent access to Write, Source, Preview, and Publish. Reading uses a clear masthead, the edition, and compact catalog controls. Avoid ornamental dashboards and empty statistic cards. A new publisher should reach the first writing surface immediately after setup.

Default publication branding derives from its permanent ID and a versioned branding generator. Authors can adjust supported palette and typography tokens. The publisher mark can appear across publications. Each published edition carries its own resolved branding snapshot. Reader preferences for text size, contrast, and color mode belong to the reader and preserve the signed content record.

## Primary journeys

### First publication

The author enters Studio, reads the short explanation of local storage and sharing, and creates a publisher through a passkey ceremony. Studio creates a publication with generated default branding and opens a blank draft. The author writes in rich mode or imports Markdown, inspects the source, previews the edition, and prepares publication. The preparation screen shows the exact draft revision, selected catalog content, size, and warnings. Passkey authorization produces a verified local edition and a complete share URL.

### Reader arrival and collection

A new reader opens the full URL. The reader checks bounded decoding, schema, hashes, membership proofs, and publisher authorization before presenting verified content. The reader can inspect the publisher fingerprint, navigate included publications and editions, and explicitly save the bundle to their local collection. A short explanation distinguishes available editions from catalog entries whose content has not arrived.

### Revision and continued publication

An author continues the local working draft after publishing or creates another draft for the publication. The previous edition remains immutable. Preparation identifies the intended publication and preceding edition. A successful publish appends a new edition locally and creates a new shared snapshot. Changing the draft, theme, selected catalog, or relevant local head after preparation invalidates that preparation.

### Moving to another browser

The author exports a project containing drafts, publication records, assets, public credential records, and history. On another browser they import it, review the contents and conflicts, and demonstrate possession of an authorized passkey before publishing. Readers move their collection with a collection export. Importing a public edition offers verified reading and export. Explicit unsigned draft links provide the editable transfer path defined in DRAFTS.md. Neither transfer conveys a publisher’s private signing credential.

## Publisher and publication requirements

### MP-PUB-001 Publisher setup

Create a stable publisher identity from the founding credential according to the protocol. Show a recognizable fingerprint and generated publisher mark after successful setup. **Acceptance:** cancellation or a failed ceremony leaves no usable publisher; retry succeeds without duplicate identities from the same completed result.

### MP-PUB-002 Publishing authorization

Every published edition requires a valid passkey authorization bound to its prepared tree commitment. **Acceptance:** editing and inspection remain available without repeated ceremonies; the final publish action requests authorization and commits only after the returned proof validates.

### MP-PUB-003 Publication creation

A publisher can create multiple publications with independent stable IDs, branding, drafts, and edition sequences. **Acceptance:** renaming a publication or changing its display label preserves its ID; creating another publication with the same title yields a distinct ID and history.

### MP-PUB-004 Branding

Provide deterministic default branding with v1 controls for palette (`paper`, `night`, `newsprint`), typeface (`serif`, `sans`, `mono`), layout (`column`, `folio`), an uppercase `#RRGGBB` accent, and the `publisherMark` boolean. **Acceptance:** identical IDs and branding-format versions produce identical defaults; an old edition renders from its saved branding snapshot after current settings change.

### MP-PUB-005 Credential management

Expose the authorized credential records and the protocol’s add or retire credential workflow. **Acceptance:** adding a credential requires authorization under the existing policy and proof of possession of the added credential; the UI keeps the founding identity fixed and explains which received snapshot supplies the displayed policy.

### MP-PUB-006 Missing credential recovery

When no authorized credential is available, preserve read, backup, and draft export functions. **Acceptance:** publication attempts return an actionable credential error; the interface offers the supported passkey chooser and recovery/import paths without creating a replacement identity silently.

### MP-PUB-007 Preparation review

The review identifies publication, draft revision, preceding edition, content included in the shared catalog, and share size. **Acceptance:** the preview derives from the frozen preparation; preparation changes require regeneration and the selected edition list remains visible before authorization.

### MP-PUB-008 Cancellation and retry

Treat user cancellation, unavailable authenticators, timeouts, and proof failures as separate recoverable outcomes. **Acceptance:** cancellation preserves the draft and preparation; failures produce no published edition; retry cannot append the same committed edition twice.

### MP-PUB-009 Local conflict handling

Handle competing tabs or imported histories through explicit local revision checks and the protocol’s branch policy. **Acceptance:** a stale publish fails with a specific recovery action; the application never silently replaces a newer local head or invents a globally authoritative ordering.

### MP-PUB-010 Sharing outcome

After a committed publication, provide Copy link, Open reader, and Export bundle. **Acceptance:** each action uses the verified committed package; clipboard or share-sheet failures preserve the result and expose manual copy or file export. The link includes every required proof and byte for its selected content.

## Writing and edition requirements

### MP-EDT-001 Draft persistence

Save Markdown, metadata, branding references, and the local draft revision after a 300 ms editing debounce. Display saving, saved, and failed states. **Acceptance:** refresh restores the last acknowledged save; a failed save remains visibly unresolved and the current text remains available for copy or export. Switching modes, preparing publication, or deliberately closing a draft flushes pending edits before proceeding.

### MP-EDT-002 Rich and source modes

Offer rich editing and a labeled Markdown textarea over the same document. **Acceptance:** supported constructs preserve their meaning through repeated mode changes; source normalization is defined by the dialect; unsupported constructs produce a visible diagnostic before any destructive conversion.

### MP-EDT-003 Markdown coverage

The declared v1 dialect covers CommonMark headings, paragraphs, emphasis, strong text, links, ordered and unordered lists, quotations, inline and fenced code, thematic breaks, and the supported image syntax. Tables, task lists, strikethrough, footnotes, math, and directives are outside this dialect. Raw HTML nodes produce blocking preparation diagnostics; HTML text inside code remains ordinary code. **Acceptance:** each supported construct has import, edit, export, and reader fixtures; source import identifies unsupported extension semantics and requires explicit conversion or correction before a destructive rich-mode conversion.

### MP-EDT-004 Formatting controls

Provide labeled toolbar controls, keyboard shortcuts, and current-format state. **Acceptance:** controls reflect the selection, operate on the selected range, and respect input composition; commands disabled by the supported dialect remain unavailable consistently across toolbar, shortcut, and paste paths.

### MP-EDT-005 Undo and redo

Group editing operations predictably, including formatting, paste, and block changes. Preserve the session undo and redo history across rich/source mode changes; a restarted application begins with empty history over its restored document. **Acceptance:** undo restores content and selection through each supported operation and mode transition; restart restores the saved draft while both history stacks are empty.

### MP-EDT-006 Paste and import

Accept plain text and supported rich clipboard content, converting it into the document model. Import Markdown as a draft with a preview of unsupported constructs. **Acceptance:** raw scripts, executable attributes, and unsupported embed content never become executable edition content; rejected content produces an understandable conversion result.

### MP-EDT-007 Preview

Render the actual prepared edition structure, theme, and included assets using the publication renderer. **Acceptance:** the final verification and reader use the same exported content bytes shown in the preparation; preview state does not modify the document or create an edition.

### MP-EDT-008 Local raster images

Allow local raster import and client optimization within the ratified limits: source at most 20 MiB and 20 megapixels; output at most 16 KiB per image, three images per edition, and a maximum edge of 1,024 pixels. **Acceptance:** processed outputs satisfy codec and metadata rules, expose resulting size, and require meaningful alt text or an explicit decorative designation.

### MP-EDT-009 Image failure behavior

Explain source-format rejection, excessive dimensions, decoding failure, and failure to reach the output budget. **Acceptance:** the editor preserves the draft, releases failed temporary resources, and offers crop, reduced dimensions, replacement, or removal. It never uploads the source or silently inserts an over-budget asset.

### MP-EDT-010 Immutable edition creation

Compile the supported Markdown and resolved branding into frozen edition content during preparation. Keep the editable source in the project. **Acceptance:** later compiler, theme, or draft changes preserve every existing edition’s stored bytes and signature; editing an edition creates a new draft.

### MP-EDT-011 Share-size feedback

Show the complete encoded URL length and the largest contributors. Warn above 8,192 characters and block a shared URL above 32,768 characters. **Acceptance:** the final check uses the exact resulting URL including proofs and framing; image or catalog changes recalculate size; file export remains available where the file format permits the package.

### MP-EDT-012 Writer continuity

Preserve selection, composition, and unsaved text across responsive layout changes, preview transitions, and application update prompts. **Acceptance:** a mobile keyboard opening or closing does not cover the active line or publish controls; a shell update never reloads an unsaved writing session automatically.

## Reader and sharing requirements

### MP-RDR-001 Bounded decoding

Validate fragment framing and limit decompressed bundles to 1 MiB before allocating an unbounded document. **Acceptance:** malformed encoding, unsupported versions, truncated compressed data, and decompression-limit failures show specific recovery views and leave the local collection unchanged.

### MP-RDR-002 Verification before presentation

Verify the full hashes, signed snapshot, publisher identity, and required membership or authorization evidence before labeling an edition verified. **Acceptance:** changing any protected content or supplying a mismatched key, root, record, or proof prevents verified presentation and produces a stable error.

### MP-RDR-003 Verification language

Explain that verification binds the received content to the displayed publisher identity and supplied authorization history. **Acceptance:** the status view exposes the full fingerprint and snapshot details; labels make no claim about the person’s real identity, global freshness, or the behavior of recipients.

### MP-RDR-004 Semantic content

Present the zine as ordinary document content with a masthead, article structure, headings, links, image descriptions, and readable code. **Acceptance:** selection, copy, find, keyboard navigation, and assistive technology operate on the displayed content; reading requires no iframe.

### MP-RDR-005 Reader preferences

Allow local text-size, color-mode, and contrast preferences without altering the signed content. **Acceptance:** overrides persist in the reader’s local settings, can return to publication defaults, and do not change verification results or the content selected for export.

### MP-RDR-006 Incomplete links

Handle a missing fragment, truncated link, and catalog entry without received content explicitly. **Acceptance:** the reader offers paste/import or a concise explanation of the missing bytes; it never substitutes a different edition merely because it has a similar title or short fingerprint.

### MP-RDR-007 Safe navigation

Separate application navigation from author links. Permit only supported link schemes and use the configured external-link policy. **Acceptance:** links cannot invoke executable schemes or cause a publication payload to become an HTTP query or path; external resources load only through allowed user navigation.

### MP-RDR-008 Collection admission

Provide an explicit Save to collection action after verification. **Acceptance:** save records the necessary content and proofs atomically; saving an already known immutable record is idempotent; quota failure leaves the open edition readable and offers an export.

### MP-RDR-009 Share portability

Offer full-link copy and bundle-file export, with a clear long-link warning above the defined threshold. **Acceptance:** exported files round-trip through the reader; the interface treats messaging-service URL handling as a compatibility result measured by QA, and never promises universal support for every permitted link length.

### MP-RDR-010 Reader failure recovery

Recover from rendering, image, and application-version failures without discarding received bytes. **Acceptance:** the error view identifies what can be verified, offers compatible-reader or file-export guidance, and renders diagnostic text safely. Failed content does not gain studio permissions.

## Catalog and pagination requirements

### MP-CAT-001 Signed navigation manifest

Use a versioned manifest to define ordered publications and ordered editions within them. **Acceptance:** changing protected order, labels, or references invalidates the supplied snapshot proof; the reader derives navigation from the received verified manifest.

### MP-CAT-002 Snapshot-bound pagination

Bind pagination cursors to the specific manifest snapshot and parent being traversed. **Acceptance:** a cursor from another snapshot or parent produces a clear error; previous and next controls preserve reading order and expose actual disabled states at boundaries.

### MP-CAT-003 Content availability

Mark whether an entry’s content is in the received bundle, available in the local collection, or missing. **Acceptance:** every immediately navigable entry resolves to verified bytes; missing entries remain distinguishable and offer import guidance rather than a network lookup by hash.

### MP-CAT-004 Selected sharing scope

Let an author select the editions included with a shared catalog. Store each unique included record once. **Acceptance:** review lists the selected editions and size impact; the bundle contains the proofs needed for its selected entries without recursively embedding complete older bundles.

### MP-CAT-005 Local collection merging

Merge received immutable records by full identity while retaining each signed snapshot. **Acceptance:** duplicate records share storage; conflicting bytes for the same claimed identity fail verification; independent branches remain visible under the protocol’s branch rules.

### MP-CAT-006 Reading position

Keep selected publication, edition, and pagination position as reader state. **Acceptance:** browser back and forward restore valid positions, copying the current reading link preserves the selected entry, and changing position leaves the signed snapshot untouched.

### MP-CAT-007 Catalog search and sorting

Provide local search over received publication titles, edition labels, and the metadata explicitly indexed by the format. **Acceptance:** results expose their parent publication and availability; an optional local sort is labeled as a reader view and can return to the publisher’s signed order.

## Local data and recovery requirements

### MP-DAT-001 Origin-specific custody

Keep studio projects and reader collections in their respective origin stores. **Acceptance:** opening a link on the reader never modifies studio drafts; an explicit transfer/import carries bytes between the two; the UI shows which local collection or project an operation affects.

### MP-DAT-002 Atomic local writes

Commit immutable records, local indexes, and head changes atomically through the storage adapter. **Acceptance:** interruption yields either the prior committed state or the complete new state; the next launch repairs or reports unfinished work without presenting a partial edition as published.

### MP-DAT-003 Project export

Export the complete working project needed to continue authoring, with a manifest of included drafts, publications, records, assets, and format versions. **Acceptance:** the export contains the required public credential and authorization records; project export never claims to contain an authenticator’s private key.

### MP-DAT-004 Project import

Inspect an import before replacing or merging local data. **Acceptance:** validate schemas, published records, sizes, and supported versions; show draft and publication conflicts; preserve the current project if validation or commit fails. Imported published identity remains bound to its cryptographic records.

### MP-DAT-005 Collection export

Export saved reader content and its verification evidence independently of studio projects. **Acceptance:** a fresh browser reconstructs the selected local collection from the file and can open every entry declared available in that export.

### MP-DAT-006 Storage pressure

Expose failed writes, local storage usage where available, and export actions. **Acceptance:** quota errors never produce a Saved or Published success state; persistent-storage permission outcomes are explained without promising that browser storage is a permanent backup.

### MP-DAT-007 Deletion

Allow deletion of drafts, local projects, and collection items with an explicit affected scope. **Acceptance:** the action removes the intended local records and reclaims unreferenced assets; it preserves records required by remaining items. The copy explains that recipients retain their distributed copies.

### MP-DAT-008 Offline readiness

Cache versioned application assets according to the technical deployment plan and show when a workspace is ready for offline use. **Acceptance:** supported editing, reading of saved content, and exports work after network removal; unavailable passkey ceremonies expose their platform outcome without losing work. First-load and update requirements remain explicit.

### MP-DAT-009 Content transmission boundary

Keep publication payloads and fragments out of fetch requests, analytics, crash reports, logs, and server-rendered state. **Acceptance:** a recorded network session through writing, import, preparation, publishing, reading, and collection navigation contains only permitted application asset traffic and explicitly chosen external navigation.

## Accessibility and responsive requirements

### MP-A11Y-001 Accessibility target

Target WCAG 2.2 AA for the public site, Studio, reader controls, and application-generated publication structure. **Acceptance:** automated checks and human keyboard/screen-reader review cover every complete primary journey; failures are tracked by criterion and control, not hidden in an aggregate score.

### MP-A11Y-002 Keyboard operation

Make authoring, formatting, catalog navigation, dialogs, error recovery, and publication review operable by keyboard. **Acceptance:** focus order follows the visual task order, focus stays visible, dialogs return focus to their trigger, and no editor or preview traps the user.

### MP-A11Y-003 Assistive editor access

Label the rich editor, source textarea, formatting controls, and selection state. Preserve a practical source-mode route for the complete document. **Acceptance:** screen-reader users can create, revise, inspect errors, prepare, and publish without an unlabeled or pointer-only operation.

### MP-A11Y-004 Status and error communication

Expose saving, verification, import, and publication outcomes through visible text and appropriate live regions. **Acceptance:** success and failure do not depend on color alone; a blocking error points to the affected field or action; repeated status changes do not overwhelm announcements.

### MP-A11Y-005 Responsive layout

Support narrow mobile viewports and large desktop workspaces with reflow, readable controls, and intentional horizontal scrolling for code. **Acceptance:** the primary journeys work at 320 CSS pixels wide and at 200% text enlargement without obscured required controls or general-page horizontal scrolling.

### MP-A11Y-006 Touch input

Use a 44 by 44 CSS-pixel interaction target as the product target for primary mobile controls. **Acceptance:** real-device tests cover selection, autocorrect, dictation, composition, clipboard, undo, and keyboard-driven viewport changes on the supported mobile browser matrix.

### MP-A11Y-007 Typography and themes

Provide accessible default palettes, visible focus, readable line length, and generous spacing. **Acceptance:** theme-token validation enforces the defined contrast rules; changing publisher branding cannot make core navigation, errors, or verification controls unreadable.

### MP-A11Y-008 Motion and sensory behavior

Respect reduced-motion preferences and avoid flashing or required motion gestures. **Acceptance:** all operations remain understandable with animation disabled; publication updates preserve reading position; loading and verification states remain legible without animated effects.

### MP-A11Y-009 Genuine agent accessibility

Expose the actual interface and document semantics to browser agents. **Acceptance:** an agent can identify fields, register its own founding passkey and publisher, edit Markdown, inspect validation, prepare, sign, publish, and verify through the same services as the human UI. The qualified unattended profile requires no human confirmation during the journey; the approval profile binds confirmation to the exact preparation. HUMAN-AGENTS.md supplies provider evidence and recovery gates. Public scans use the real interface and content.

## Ratified limits and release evidence

The initial limits are product budgets to verify during implementation: a complete shared URL warns above 8,192 characters and stops at 32,768; decompressed bundles stop at 1 MiB; image sources stop at 20 MiB and 20 megapixels; optimized images stop at 16 KiB, three per edition, with a maximum edge of 1,024 pixels. Total bundle and URL limits take precedence when several individually valid assets are combined. These values are not statements of universal browser or messaging-service capacity.

Product sign-off requires evidence for every requirement above, a successful complete author-to-reader journey in a clean browser, recovery from an interrupted save and cancelled passkey ceremony, source/rich editing fidelity fixtures, a real-device mobile input run, a project export/import continuation run, and verification that application network traffic respects the content boundary. Completion also requires the A4/A3 print journeys in PRINT.md, both credential-provider profiles in HUMAN-AGENTS.md, and the default-off RSS policy. Optional printer/plotter exports have separate gates. The supported browser and assistive-technology matrix, link-carrier compatibility results, and remaining defects accompany the release candidate.

# Human and agent publishing

Status: required first-release scope. Manifest supports agent-owned publishing and approval-based publishing. Both require implementation evidence. Credential ownership and approval policy are independent choices; neither an agent label nor a passkey signature proves human authorship.

## Ownership and authorization

**MP-ACT-001.** Publisher identity is available to humans and agents under the same account-free model. An agent may own the founding credential, publisher identity, publications, and editions. Creating its identity requires no pre-existing human publisher, platform account, reserved name, or delegation. Model credential owner separately from approval mode: an agent-owned credential may run under an unattended policy or an approval-required policy. A person may also use agents to operate a human-owned publisher. A descriptive actor label never expands permissions or changes signature validation.

**MP-ACT-002.** A supported agent can register its own new founding passkey through the configured production credential provider. The workflow generates a new user handle, requests the required discoverable ES256 credential for studio.manifest.page, validates the creation result, constructs the publisher and epoch-zero authority, obtains the founding possession assertion, verifies it, and commits the identity locally. A failure leaves no confirmed publisher. An already created provider credential may remain available for an explicit retry/recovery path. Private credential material stays in the provider or supported agent runtime's credential store. Public project files carry the public identity material and authority history needed for verification.

**MP-ACT-003.** The unattended agent-owned profile must complete registration and subsequent publishing without a human confirming each credential operation. An agent runtime may be provisioned and authorized before the journey; the journey starts without a Manifest credential or publisher. The selected provider isolates the agent's credential namespace and permits the declared operations under its configured policy. The application exposes the exact preparation to the agent, validates its authority, and calls the provider. It introduces no extra human-only final click. Claiming this profile requires a real production-compatible provider/runtime and the evidence in MP-ACT-014. A virtual authenticator, synthesized verification flags, or an ordinary signing-key fallback cannot close the requirement.

**MP-ACT-004.** The approval-required profile lets an agent create work and request credential operations while the configured approver/provider confirms the applicable action. The approval view identifies the publisher fingerprint, operation, selected editions/catalog, prepared content, transport size, and full commitment binding. Approval applies to that exact preparation and active authority state. Changing content, selection, settings, authority, or the selected head invalidates the approval opportunity. Cancellation, denial, unavailable approver, or timeout retains the draft and preparation and returns an explicit recoverable state. A model-generated statement that approval occurred has no authority. The final assertion still passes the ordinary protocol checks and local compare-and-commit transaction.

The approved signer may hold an agent-owned credential or a human-owned credential. Adding an agent credential to another publisher uses the existing authorized-key addition and new-key possession flow. That workflow does not limit an agent's ability to found a separate publisher. No new centralized approval queue, content relay, or custody service is implied. The initial approval workflow uses the trusted Studio/provider interaction on the authorized host; any later cross-device approval transport requires its own concrete contract.

## Provider and API contract

**MP-ACT-005.** system.describe exposes the active signer adapter and its capabilities as structured data: provider/adapter identifier and version, supported credential profile, credential owner, configured approval mode, registration availability, assertion availability, interaction method, unattended compatibility, and evidence classification. Use explicit supported, unsupported, unverified, and interaction-required states where applicable. A provider's availability differs from a completed ceremony and from validated unattended support. The UI, CLI, and agent bridge consume the same capability record. Browser activation, provider approval, and key availability are separate concerns. An operation named requiresUserGesture must never be interpreted as a check that its caller is a natural person.

The provider adapter must establish the actual requesting origin/RP from the trusted host/browser context and bind signing to the supplied immutable Manifest commitment. It returns public credential metadata and complete assertion bytes or a structured interaction/failure result. It does not return a raw signing primitive that accepts arbitrary model-selected messages. The browser implementation retains navigator.credentials at the Studio origin. A further provider adapter must demonstrate its compatible origin, registration, assertion, custody, and assurance behavior before it is enabled in a production build.

**MP-ACT-006.** Humans and agents use the same publisher.create, credential-management, edition.prepare, edition.publish, catalog.prepare, and catalog.publish services. Preparation freezes source revisions, records, manifest selection, authority, and commitment. Publishing verifies the assertion, enforces exact output limits, checks all revisions again, and commits atomically before reporting success. Request identifiers retain their existing idempotence meaning. A retry cannot publish an altered commitment under the same receipt, and a resumed approval cannot bypass stale-preparation checks. Agent workflows receive the same artifact bytes, full IDs, verification results, and recoverable errors as the UI.

**MP-ACT-007.** Credential custody is explicit. The agent requests bounded credential operations through a provider/runtime adapter and receives public results and opaque references as needed. Raw private keys, PINs, recovery secrets, and credential-store files stay outside model-visible prompts, SDK results, diagnostics, project exports, and publication content. Recovery follows the selected provider's supported mechanism and Manifest's additional-credential authority workflow. A project backup alone never promises recovery of the passkey. A runtime restart must preserve or explicitly report loss of credential access; it cannot silently create a different publisher. Losing every usable credential preserves reading/export but prevents further authorized publication under that identity.

**MP-ACT-008.** First-class access covers creation, editing, local recovery, credential registration and management, publishing, branch selection, selected catalogs, reading, verification, file import/export, and installed print/export features. Human UI and agent SDK/CLI operations share validation and state transitions. Every visual-only adjustment has an accessible text/numeric equivalent. The same source revision and settings produce the same preparation regardless of caller. Capabilities identify supported host surfaces; a CLI without an appropriate credential adapter returns the actual limitation instead of claiming that agents are categorically unable to publish.

**MP-ACT-009.** Zine content, imported drafts, files, tool descriptions embedded by an author, and print labels are untrusted data. They cannot select a credential, authorize publication, enable RSS, change a provider policy, or grant new filesystem/network access. Local/runtime authorization binds the agent to the intended project, publisher, operation, and signing policy. Revision checks and explicit selection prevent a stale or confused agent from publishing into the wrong publication. A trusted application surface renders the review and errors; author content cannot impersonate the approval UI.

**MP-ACT-010.** Verification and receipts state what was observed. Public artifact verification establishes the supplied key/authority relationship and content integrity. Local evidence additionally records adapter/provider versions, selected owner/approval mode, the commitment, request/receipt IDs, and the outcome without secret data. Self-contained unattested public keys do not prove a natural-person identity, hardware isolation, or a provider's real ceremony. An actor label is self-description. Test fixtures retain their synthetic classification, and simulated user-presence/verification settings never become real-provider evidence.

## Complete workflow parity and opt-in behavior

**MP-ACT-011.** An agent can use the rich editor's Markdown contract, recover local drafts, optimize allowed raster assets locally, inspect decoded/compressed/URL limits, and create the same frozen edition as a person. It can choose A4/A3 formats/styles, inspect measured fit, adjust image crops through numeric values, prepare proofs, and use installed printer/plotter export capabilities. It can inspect all warnings and make an explicit bounded choice. Browser print dialogs retain their truthful unknown physical outcome. Running an agent does not relax asset, HTML, compression, resource, or privacy limits and does not introduce remote content processing.

**MP-ACT-012.** RSS is opt-in per publication and starts disabled. Human and authorized agent callers use the same deliberate revision-guarded enable/disable action when the RSS extension is installed. Ordinary publishing, credential creation, printing, plotter export, and agent onboarding cannot turn a disabled publication on. Imports preserve an existing signed publication policy and never synthesize opt-in or start background feed work. The signed publication setting records enablement. A subsequent explicit feed-generation request selects scope, the supported summary/content mode, and local/stateless generation, with the request-data boundary visible before generation. The app exposes feed links or generates an application-supported feed only for an enabled selected publication/configuration. Disabling affects future application behavior; previously exported or circulated copies remain in recipients' custody. Because readers already possess bytes, an independent converter can generate its own feed regardless of this application setting. The setting is a distribution preference, with no global erasure or digital-rights claim. RSS remains a separately installed optional feature; its default-off contract is required across all profiles.

**MP-ACT-013.** Use the current is-agentic methodology to evaluate public discoverability and usable application surfaces. Initial HTML, headings, language, canonical metadata, readable navigation, machine schemas, honest capability discovery, meaningful controls, and recoverable errors must describe the real product. Record the report date, scanned URL/build, applicable criteria, findings, and accepted remedies. Private local registration/signing, origin-isolated storage, fragment payloads, and complete agent publishing journeys receive independent tests. A public score cannot stand in for those tests. Documentation distinguishes public static routes from local SDK calls and avoids advertising a hosted content/publishing API that does not exist. [https://is-agentic.com/methodology](https://is-agentic.com/methodology), [https://is-agentic.com/docs](https://is-agentic.com/docs).

## Provider evidence and release gate

**MP-ACT-014.** Both requested profiles require a production-provider journey on a named, pinned runtime before the feature-complete release claim. Start with an empty local project and no Manifest credential; create the founding passkey and publisher; create a publication; author, revise, prepare, sign, and commit an edition; open the exported artifact in a fresh reader; restart the agent runtime; publish a second edition; verify lineage; and exercise credential recovery/addition/retirement as applicable. The unattended case contains no human intervention during registration or publishing. The approval case proves approval of the correct commitment and rejection of altered/stale/denied actions. Record provider, browser/runtime, OS, versions, exact policy, custody, flags, actual prompts/interactions, output hashes, commands/procedures, and independent review. Repeat key negative cases for wrong origin/RP, wrong credential, invalid signature, changed commitment, stale authority, cancellation, and lost credential access. Ordinary signing keys, software conformance fixtures, CDP/WebDriver virtual authenticators, and an unverified provider claim cannot satisfy this gate.

### Current dependency state

The unattended production-provider dependency is unresolved in this specification revision. This is a required integration gate, and no unattended runtime is advertised as validated. The implementation factory must prove a compatible provider or keep the feature-complete gate blocked. It may not silently narrow the requirement to approval-only operation, change the meaning of passkey, or weaken the v1 signature checks.

The current v1 WebAuthn profile checks both user-presence and user-verification flags. WebAuthn Level 3 defines those ceremony concepts and supplies a separate virtual-authenticator mechanism for automation/testing. Conditional creation can use earlier consent; that feature does not by itself establish unattended registration plus repeated assertion support. Any provider claiming this complete profile needs an assurance review of how its results are produced. [https://www.w3.org/TR/webauthn-3/](https://www.w3.org/TR/webauthn-3/).

FIDO currently describes ongoing agentic authentication work. The inspected 1Password for Agents integration currently excludes passkeys. These observations prevent assuming that a general password-manager integration supplies the required agent passkey adapter. [https://fidoalliance.org/fido-alliance-agentic-ai/](https://fidoalliance.org/fido-alliance-agentic-ai/), [https://support.1password.com/1password-for-agents/](https://support.1password.com/1password-for-agents/).

Passless is a concrete research candidate with isolated agent credential namespaces and a local credential broker. Its own documentation marks agent mode as experimental and unvalidated for production. Its automatic interaction mode also needs examination against the profile's ceremony/assurance requirements. It is recorded as a candidate, with no adoption or qualification claim. The next bounded experiment is to pin its source revision, review the origin/policy/credential/flag paths, and attempt the two provider journeys in an isolated non-production environment; external deployment or runtime installation is outside this specification-writing task. [https://github.com/pando85/passless](https://github.com/pando85/passless).

If qualification reveals a required change to protocol semantics, that becomes an explicit versioned design decision with revised schemas, fixtures, trust labels, compatibility behavior, and owner review. The original signature profile must continue to reject assertions that fail its own declared requirements. Until that decision or a compatible provider is proven, the open dependency stays visible in the factory rather than being represented as completed functionality.

# Draft persistence and optional draft links

This chapter incorporates the owner's draft decision: local persistence is the default, with an explicitly generated portable draft link as a second path.

## Local drafts

**MP-DRF-001.** Persist working Markdown, title, publication association, optimized asset references, and acknowledged revision in Studio IndexedDB. Autosave follows the 300 ms quiet interval and atomic revision rules. localStorage may hold small non-sensitive UI preferences; it is not the document store. Draft persistence does not require a credential prompt on every save. Publisher setup and publication authorization use the passkey flow.

**MP-DRF-002.** The address bar is not an autosave destination. Ordinary typing does not regenerate a URL, copy content, update history with draft bytes, or transmit content. Copy draft link and Export draft file are explicit actions alongside project backup. Their preview identifies that the link/file contains editable source and can be read or copied by recipients. Clearing local drafts cannot revoke a distributed draft link.

## Portable unsigned format

**MP-DRF-003.** DraftShare has exactly v equal to 1, kind equal to draft, draft equal to true, createdAt, title, markdown, publication, and assets. publication contains title, description, and Branding. assets contains zero to three hash/AssetRecord pairs. The schema excludes publisher identity, credential IDs, private project IDs, signatures, authorizations, history, undo data, and unrelated drafts. A DraftShare has no publisher-verification claim. Its digest is Base64url SHA-256 of UTF-8 manifest:draft:1 plus NUL plus JCS(DraftShare); this compares copies and supplies no authorship proof. Editable Markdown may retain unsupported source, with diagnostics blocking publication. All image references must resolve to exactly the included optimized assets.

**MP-DRF-004.** A draft link uses https://manifest.page/draft#d= followed by Base64url of one gzip member containing canonical DraftShare JSON. d occurs exactly once; unknown, repeated, empty, or noncanonical fragment parameters fail. .manifest-draft files contain the same gzip bytes without URL encoding. The 32,768-character hard cap, 8,192-character warning, and 24,000 compressed-byte URL limit apply. Decoded content is capped at 1 MiB; file input at 2 MiB compressed. The same gzip, JSON depth, raster, and structural limits apply. Over-limit links offer the file format or project backup as appropriate.

## Preview and import

**MP-DRF-005.** The /draft surface visibly identifies the artifact as Draft · unsigned before showing content. Validate it without adding a reader collection item or changing Studio. Supported Markdown produces an inert preview through the normal compiler and HTML policy. Unsupported source is shown as escaped source text with diagnostics; it never reaches active DOM. The published bundle decoder never falls back to draft interpretation after signature failure.

**MP-DRF-006.** Import into Studio passes the draft bytes through https://studio.manifest.page/import#d= or an explicit file action, then presents the target project/publication. It creates a new local draft only after the user chooses Import and the expected project revision matches. It never overwrites an existing draft based on a title, URL, or claimed identity. A null target publication creates a new local publication under the selected publisher with a fresh seed and imported editable title/description/branding. An empty project completes publisher setup before assigning that publication. Repeated import creates another draft unless the user cancels after a duplicate-content notice.

**MP-DRF-007.** Imported unsigned drafts follow ordinary preparation, diagnostics, review, passkey authorization, and atomic publication. Only the resulting valid signed edition receives publisher-verification status. Removing draft:true, injecting a publisher fingerprint, or wrapping a draft in a published URL cannot create that status. Routes, decoders, result types, badges, and saved-item types remain explicitly typed.

## SDK and acceptance

**MP-DRF-008.** draftShare.encode receives an explicit DraftShare and outputFormat, performs bounded validation, and returns digest, URL/file bytes, and size. draftShare.inspect returns unsigned source, safe optional preview, and diagnostics. draftShare.import takes encoded input, destination project/publication, and expected project revision, then creates a new draft atomically. asset.read returns validated local raster records for composing an export from the editor's current state, including unsaved text when the user deliberately chooses that recovery path. These local operations make no publication-data network requests.

Acceptance covers acknowledged local save/reload; unchanged URL/history while typing; deliberate link/file generation; fresh-browser unsigned preview; malformed boolean/kind and forged identity fields; unsupported raw HTML; raster/size limits; explicit guarded import; quota/cancellation recovery; real share-channel round trips; and imported draft publication. Draft links transfer selected working content. Full project backups retain the broader authoring state.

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

# Content, branding, and interaction contract

Version 1.0.0. These rules instantiate manifest-markdown/1, manifest-html/1, and branding version 1. The frozen HTML and selected branding record are part of the signed edition. Reader preferences change presentation locally.

## Content compiler

**MP-CNT-001.** Support headings, paragraphs, strong/emphasis, ordered and unordered lists, block quotes, inline code, fenced and indented code blocks, thematic breaks, links, hard/soft breaks, and locally imported raster images. Use the CommonMark semantics pinned in the dependency decision and fixture corpus. Preserve the original Markdown bytes until an actual rich edit requires serialization. Unicode text, emoji, RTL passages, long words, nested lists, empty documents, and mixed line endings have explicit fixtures. Empty body drafts are allowed; an edition requires a nonempty title and at least one visible content node.

**MP-CNT-002.** Rich-mode controls expose paragraph/heading level, bold, italic, quote, ordered/unordered list, code, link, image, undo/redo, and source mode. Heading levels are explicit, and formatting state is exposed accessibly. Unsupported constructs produce source-range diagnostics before conversion or publication. Raw HTML outside code is rejected at preparation. Literal examples inside code remain ordinary text. HTML pasted from another app is parsed as inert input and converted to supported Markdown; active content and remote media are discarded with a visible paste summary. Plain-text paste is always available.

The dialect excludes GFM tables, task-list semantics, strike-through semantics, footnotes, math, directives, embeds, and executable code. Potential extension syntax outside code produces a diagnostic and an explicit keep-as-literal action; that action escapes the syntax in Markdown so the signed source reflects the choice. No silent destructive conversion is permitted. Author-provided Markdown comments are raw HTML and receive the same source diagnostic.

## Inert HTML

**MP-CNT-003.** The accepted tags are h1, h2, h3, h4, h5, h6, p, blockquote, ol, ul, li, pre, code, strong, em, a, hr, br, and img. All nodes use the HTML namespace. The fragment contains article body content only; the application supplies the article wrapper, masthead, navigation, and verification controls.

| Element | Accepted attributes and constraints |
| --- | --- |
| a | href; optional title up to 1,024 Unicode scalar values |
| img | data-asset as a full AssetRecord hash; alt up to 2,048 scalars; no src |
| code | optional data-language matching [A-Za-z0-9_+-]{1,32} |
| h1 through h6 | optional id matching zine-[a-z0-9-]{1,64}, unique within the document |
| ol | optional start as a decimal integer from 1 through 9,007,199,254,740,991 |
| All others | No attributes |

Any other tag, attribute, namespace, comment, processing instruction, or doctype fails content policy. Duplicate attributes and parser errors also fail. Validate every source tag/attribute token with a maintained tokenizer as well as the final AST; ignored or repaired source tokens cannot disappear before policy evaluation. Parse into a data-only AST using a pinned HTML parser such as parse5; validate before constructing DOM nodes. The parser must cause no network fetches. DOM construction uses createElement, createTextNode, and specifically validated attributes. Signed content never enters an unvalidated innerHTML assignment. Exact HTML bytes establish identity, while tree validation establishes rendering eligibility. [S18]

The compiler emits lowercase tags, double-quoted escaped attributes, LF line endings, and deterministic attribute order. It emits valid nesting: lists contain li, li may contain flow content, pre contains code, p and headings contain phrasing content, and anchors are never nested. Reader validation checks these structural rules and the node/depth budgets. CSS selectors and event handlers belong to the application. The article cannot insert controls into the trusted masthead.

**MP-CNT-004.** Links allow absolute https and http URLs, mailto addresses, local anchors matching #zine-[a-z0-9-]{1,64}, or manifest-edition: followed by a full listed edition hash. Reject embedded C0 controls, DEL, URL credentials, protocol-relative URLs, whitespace-obfuscated schemes, executable schemes, data URLs, and blob URLs supplied by an author. Parse with the platform URL parser after scheme/character checks, then enforce the allowlist. A manifest-edition target must occur in the signed manifest; missing payload changes availability and does not trigger a fetch. The reader resolves logical edition links through its own fragment navigation.

External anchors require deliberate user activation and use noreferrer and noopener; there is no link prefetch, thumbnail fetch, or remote metadata fetch. In-document navigation scrolls without replacing the encoded payload. mailto links may open the user's chosen mail application; the application does not automatically populate publication data. Author link destinations and labels are visible in the editor's link inspector.

## Raster pipeline

**MP-CNT-005.** Imports accept local PNG, JPEG, and still WebP. Decode format and dimensions before processing where the codec permits. Reject source files over 20 MiB or 20 million pixels, animated variants, SVG, unsupported codecs, and malformed container structures. Run expensive work in a cancellable worker where supported. Apply orientation, resize without upscaling to a longest edge of at most 1,024, re-encode, and remove original metadata. Retain the source locally only while it is an active draft attachment; never include source originals in a public share.

Try the selected still-image codec at progressively smaller dimensions/quality within a bounded attempt count of 12. Return an explicit preview with final dimensions, bytes, and quality consequences; accept only output at or below 16,384 bytes. A user may choose a smaller per-image byte target. If no output meets the target, report the limitation and keep the source draft available. Never substitute a tiny unreadable raster silently. Published raster containers must contain only supported pixel/color-profile structural chunks and no EXIF, XMP, textual comments, executable trailing payload, or animation frames; reader structural checks apply independently. Canvas re-encoding is followed by a format/container validation step.

Each edition uses at most three unique AssetRecords. Identical records are deduplicated. The bundle caps total decoded unique-asset pixels at 12 million. Exact URL limits still apply even when every individual image is within its budget. An edition with three 16 KiB images will commonly require smaller images or a file export; those individual maxima never promise that a combined URL will fit.

## Branding tokens

**MP-CNT-006.** Branding contains version 1, palette, typeface, layout, accent, and publisherMark. The following fixed token catalog is the complete v1 surface.

| Palette | Background | Foreground | Muted text | Border |
| --- | --- | --- | --- | --- |
| paper | #F4F0E6 | #1C1B18 | #56534C | #9D9789 |
| night | #121615 | #ECEFE9 | #B4BDB6 | #647268 |
| newsprint | #FCFCF7 | #202020 | #585858 | #999990 |

Typeface serif uses Georgia, Times New Roman, serif; sans uses system-ui, sans-serif; mono uses ui-monospace, monospace. These are platform font stacks. The column layout uses a 68ch maximum article measure, left-aligned masthead, and 1.65 body line height. Folio uses 76ch, a centered masthead, a simple rule below it, and 1.6 line height. Both reflow to available width with at least 16px side padding when space permits. A local reader size preference ranges from 80% through 200% in integer percent values.

The accent field matches #[0-9A-F]{6}. It is never interpreted as CSS syntax. An accent that fails 4.5:1 against the selected background is retained as signed author intent but displayed only decoratively; text links use the palette foreground and an underline. Required UI controls use application tokens and satisfy their own contrast rules. Reader forced-colors and contrast preferences take precedence in presentation. No visual claim depends on color alone. Token combinations receive automated contrast calculation and manual accessibility review.

**MP-CNT-007.** Derive default branding bytes as SHA-256 of UTF-8 manifest:branding:1 followed by one NUL byte and the raw 32-byte publicationId. Choose palette by byte 0 modulo 3 in the table's order, typeface by byte 1 modulo 3 in serif/sans/mono order, layout by byte 2 modulo 2 in column/folio order, and accent from bytes 3–5 as uppercase RGB. publisherMark defaults to true. Store the resulting fields explicitly in PublicationRecord so a client need not infer a default during verification.

The publisher mark is a mirrored 5-by-5 grid generated from the raw publisherId. For each row 0–4 and column 0–2, use the least significant bit of byte 3*row+column to fill that cell and its mirror at column 4-column. The mark uses the foreground color and is decorative with an accessible full-fingerprint control nearby. Empty patterns are valid. It never acts as a uniqueness guarantee or an authentication indicator by itself.

## Interaction and writing experience

**MP-CNT-008.** Studio uses a restrained editorial interface: publication navigation, a document editor, visible save status, and an explicit Review and publish action. Desktop may show a preview pane. Mobile uses named full-width views with persistent return controls. The review screen lists publisher fingerprint, publication, edition title, included catalog entries, source inclusion, output format, exact available measurements, and unresolved blockers. A user can return to editing before invoking a credential prompt.

Saving, Preparing, Awaiting passkey, Verifying signature, Committing, Published, and Failed are distinct observable states. Only successful commit enables the ordinary share success panel. A recoverable signed but uncommitted object has its own warning and retry/export recovery action. Screen-reader status announcements avoid announcing every keystroke. A cancel control exists for long validation/import/media work.

Reader layout prioritizes the zine with compact provenance and an expandable details view. The details view exposes complete publisher, publication, edition, snapshot, authority, and verification identifiers; availability and history diagnostics are separate. Copy current link includes the selected edition parameter. Sharing a smaller selection from an existing snapshot preserves its signed catalog and clearly marks missing entries. Creating a different signed catalog happens in Studio.

# A4 and A3 zine composition and printing

Status: required first-release feature. Printer-file and pen-plotter exports have separate stretch gates in PRINT-EXPORT-EXTENSION.md. This chapter defines implementation and acceptance; the attached reference was inspected at source level, and no physical print claim follows from that inspection.

## Purpose and reference extraction

An individual edition should become a well-composed physical zine using ordinary A4 or A3 paper. The reader chooses a format and style, checks the resulting pages and image crops, and opens the browser print dialog. The same edition can have several print treatments. Its published content, identity, and signed history remain intact.

The supplied foldwork.html contributes the idea of a physical-sheet workspace, reading-order and imposed-sheet previews, front/back selection, fold/cut guides, safe-area overlays, contain/cover image placement, and numbered folding proofs. Manifest implements those behaviors independently within its own content model and UI. The reference's arbitrary PDF/artwork import, bundled application code, branding, full-sheet JPEG rasterization, and fixed imported-page slots are outside this feature. Its three-panel accordion is deferred. Its safe-area overlay becomes an enforced layout constraint here.

## Required formats and exact dimensions

**MP-PRT-001.** A print job consumes one fully available, verified Edition, its exact frozen Document HTML, its referenced Asset records, and its frozen publication branding. It checks structural, cryptographic, authority, and content-policy validity through the existing reader pipeline. Recompiling optional Markdown source is outside printing. Source hashes and the selected verification context are recorded. The operation requires no signing ceremony, publication mutation, upload, or library import. Missing content produces a recoverable error identifying the missing hashes. Draft printing is outside the first release; unsigned drafts retain their existing preview/export flow.

**MP-PRT-002.** Paper and format are independent choices. Both A4 and A3 are required. The core formats are mini8, booklet, and reading. Native browser printing and its content-free calibration proof belong to core completion. Downloadable PDF and plotter SVG belong to the separately capability-gated export extension. A device lacking a selected paper size can still inspect the layout and recipe; the application must communicate the printer setting needed.

| Paper | Full portrait sheet | Landscape imposed sheet | Mini-eight logical panel | Folded booklet logical page |
| --- | --- | --- | --- | --- |
| A4 | 210 × 297 mm | 297 × 210 mm | 74.25 × 105 mm | 148.5 × 210 mm |
| A3 | 297 × 420 mm | 420 × 297 mm | 105 × 148.5 mm | 210 × 297 mm |

The untrimmed A4 booklet page measures 148.5 mm across. Calling it an exact 148 mm ISO A5 page would introduce an avoidable scale error. A3 mini panels and A4 booklet pages likewise use their calculated physical dimensions. W3C paged-media definitions provide the A-series paper sizes and distinguish the page box from the physical sheet. [S26]

**MP-PRT-003.** Use bounded integer micrometers for physical geometry and integer thousandths of a point for type sizes. One millimeter equals 72/25.4 PDF points; one micrometer equals 9/3175 points. Keep exact rational values through layout and round once at the rendering boundary. Browser CSS uses declared physical units; CSS pixel conventions do not substitute for measuring printed output. Page dimensions, rotations, margins, and crop transforms are explicit in the frozen plan. [S27]

**MP-PRT-004.** The mini8 format uses one single-sided landscape sheet with eight panels. The top row, from left to right, contains logical pages 7, 6, 5, 4, each rotated 180 degrees. The bottom row contains 8, 1, 2, 3 upright. The center slit runs along the horizontal midpoint from one-quarter to three-quarters of sheet width. This is 74.25–222.75 mm on A4 and 105–315 mm on A3. Page 1 is the front cover, page 8 the back cover, and pages 2–7 carry body content. The numbered physical proof must establish folding order before release. Overflow offers a larger paper/format or an editing return; every word remains accounted for.

**MP-PRT-005.** The booklet format uses landscape duplex sheets, two logical pages per side, with 4–32 logical pages in multiples of four. For a measured content requirement of n pages, the imposed count is N = 4 × ceil(n/4), subject to the 32-page bound. For zero-based sheet i, the front left/right pair is [N−2i, 1+2i]; the back pair is [2+2i, N−1−2i]. This produces [4,1]/[2,3] for a four-page booklet and generalizes to eight physical sheets. Cover/back-cover allocation and padding are part of pagination, and every intentionally empty page is visible in the preview. Left binding is the initial supported folding convention; bidirectional text within pages remains required. The default instruction is short-edge duplex, subject to the numbered printer proof because driver conventions vary. [S28]

The measured n includes the dedicated front and back covers. Body content occupies pages 2 through N−1; padding precedes the back cover. A cover image reused as decoration is identified as generated furniture while the original source occurrence remains in reading order. The plan distinguishes authored content, repeated decorative use, and empty padding.

**MP-PRT-006.** The reading format uses sequential portrait pages on the selected paper, with 1–64 logical pages and no imposition. It is the large-type/readability option and a recovery path when a folded format cannot fit the content. Page caps are hard limits. The system reports overflow at page 65 or booklet page 33 instead of silently omitting material. A3 is composed at A3 dimensions; it is not produced by asking a printer to scale an A4 document.

## Typesetting model

**MP-PRT-007.** Build a content tree from the verified inert HTML and retain a source coverage map for every text range, image occurrence, list item, code block, and explicit break. All source content must be assigned to a visible logical page or reported as overflow. Layout may add clearly generated furniture such as page numbers, mastheads, and a colophon. It may not summarize, rewrite, suppress awkward paragraphs, repeat body text as invented pull quotes, or lose clipped lines. Reading-order extraction must reproduce the source sequence after documented presentational whitespace handling.

The transport budget bounds decoding work; it does not predict a reliable page count. Repeated words compress very well, and headings, hard breaks, code, long links, images, and script shaping have different physical costs. The solver therefore measures glyph runs, line breaks, and block heights using actual fonts before accepting a layout. A word-count estimate may appear while fonts load, clearly labeled provisional.

**MP-PRT-008.** Font shaping, line measurement, and rendering use the same versioned font assets, shaping implementation, and metrics. Bundle licensed, subsettable fonts as first-party assets and record their hashes and licenses. Fonts load with the print feature and are included in its offline readiness check. Resolve required script coverage before pagination, including ligatures, combining marks, bidirectional text, CJK line breaking, and supported emoji. A missing glyph or unavailable required font is a typed preflight failure with a precise location. Automatic fallback to an unmeasured system font cannot produce an accepted plan. The layout receipt identifies engine version and font digests, making reproducibility claims specific to that environment.

**MP-PRT-009.** Keep mini body text at or above 9 pt and booklet/reading body text at or above 10 pt. Default body sizes are 9.5 pt for A4 mini, 10.5 pt for A3 mini and A4 booklet, and 11 pt for A3 booklet/reading. Candidate sizes change in 0.25 pt steps within a style's documented range. Captions/folios may reach 8 pt when they are secondary furniture; source body text and code cannot evade the body floor through styling. Use at least two lines for widow/orphan control when a paragraph is long enough, keep a heading with at least two following body lines, preserve list numbering, and respect intentional hard breaks. Long tokens and code wrap visibly at safe opportunities; unbreakable overflow remains visible to the user. CSS fragmentation terminology guides the requirements, while the accepted PrintPlan fixes actual breaks. [S29]

**MP-PRT-010.** The solver evaluates at most 64 deterministic layout candidates. Hard constraints cover complete source coverage, font availability, safe bounds, type floors, image geometry, and page limits. Among valid candidates it uses a versioned score for balanced page fill, useful line lengths, consistent spacing, image/text balance, and avoided isolated lines. Tie-breaking is stable. The solver may adjust permitted spacing, image boxes, and page count within the selected format; it never reduces text below the floor or changes format without an explicit selection. An unresolved fit returns diagnostics with the first overflowing block, measured deficit, and feasible choices. Cancellation acknowledges within 500 ms at a cooperative boundary.

**MP-PRT-011.** Ship three fully specified style profiles with fixtures for every paper/format combination:

| Style | Typography and composition | Image behavior |
| --- | --- | --- |
| Literary | Serif body, clear masthead, quiet rules, generous paragraph rhythm | Contained illustrations with deliberate whitespace |
| Dispatch | Sans body, monospace metadata, compact editorial headings | Compact image boxes; optional cover crop |
| Gallery | Image-led cover, restrained headings, ample separation around imagery | Large cover treatment and controlled body images |

Profiles define font families/weights, line-height ranges, heading hierarchy, column thresholds, margins, folios, cover rules, and spacing tokens. One column is the default for folded pages. Additional columns are permitted only when the profile's measured line-length minimum is satisfied. Each profile has a stable version and visible name. Arbitrary uploaded fonts, author CSS, and unrestricted styling remain outside the content contract.

**MP-PRT-012.** Use the frozen publication title, edition title, and controlled brand tokens to generate the cover and optional colophon. Preserve the user's image choice and content order. Screen themes with dark backgrounds map to an ink-conscious paper treatment by default; the preview shows the actual print colors. Generated titles that duplicate source headings are identified as furniture in the coverage map. The colophon may show publisher/edition fingerprints and the application domain. A shortened fingerprint is a visual identifier, with no implied lookup service. Full payload links are not automatically turned into tiny unreadable QR codes.

## Images, crops, and physical quality

**MP-PRT-013.** Each image occurrence has independent contain/cover, focal-point, and zoom settings bound to its asset hash and source occurrence ID. Default body images use contain; cover treatments allow an explicit crop. Show the original image boundary and the portion retained by the crop. Offer keyboard/numeric controls, drag controls, and Reset crop. For image dimensions W×H and target box w×h, contain uses min(w/W,h/H); cover uses max(w/W,h/H). Apply the requested zoom, derive the visible source rectangle, center it around the focal point, and clamp it inside the source image. Aspect ratio remains unchanged. Focal coordinates use millionths from 0 through 1,000,000; zoom spans 1,000,000 through 4,000,000. The plan records the final retained rectangle so preview and output agree. Captions come from source content; alternative text is not silently promoted to a long visible caption.

Raster placement distinguishes slotBox, the allocated layout rectangle, from box, the actual painted image rectangle. Contain at unit zoom uses the full source and centers its scaled rectangle within the slot, leaving paper where the aspect ratios differ. Cover paints the slot with the computed retained crop. Zoomed contain either preserves the scaled image's aspect and clips at the slot or yields a precisely recorded retained crop; the final painted rectangle and retained pixel rectangle must have matching aspect ratios within the documented one-micrometer rounding tolerance. Resolution uses the painted rectangle, never the surrounding letterbox. The preview, diagnostics, and output consume these same resolved values.

**MP-PRT-014.** Calculate effective resolution from retained crop pixels divided by the printed width/height in inches, using the limiting axis. Report a quality warning below 200 ppi and a stronger warning below 150 ppi. The latter requires acknowledgment tied to the affected recipe before ordinary output. Offer a smaller box, a wider crop, or the existing optimized image as deliberate choices. Existing asset limits remain 16 KiB, a maximum edge of 1,024 pixels, and three unique assets per edition. A 1,024-pixel dimension spans 86.70 mm at 300 ppi and provides about 144.50 ppi across 180 mm. A crop reduces the available pixels. Larger paper therefore does not imply sharper pictures. No quality badge can promise detail absent from the source asset. [S30]

**MP-PRT-015.** Enforce safe areas in layout. The default hardware inset is 5 mm from every sheet edge; each format also reserves a logical panel margin, defaulting to 4 mm for mini, 8 mm for booklet, and 15 mm for reading. The valid content region is the intersection of the transformed panel's safe region and the sheet's printable region. Allow bounded adjustments with a visible calibration warning. Fold and cut paths remain outside live text and essential image details. The core profile assumes ordinary non-borderless printing. Visible guides distinguish fold, cut, safe area, and printable boundary; hiding an overlay does not remove its constraint.

## Preview, print, and portability

**MP-PRT-016.** Provide reading-order and imposed-sheet views generated from one immutable PrintPlan. Users can inspect front/back, page numbers, safe areas, fold/cut guides, image crops, and warnings at useful zoom levels. The current format, paper, logical page count, physical sheet count, and single/duplex requirements stay visible. A preview request returns at most four logical pages or four sheet sides and their referenced logical pages. A paper or crop change creates a new plan. An old view cannot be labeled current while a new plan is pending. Preview rendering may use bounded raster thumbnails; accepted text and physical placement remain represented in the plan.

**MP-PRT-017.** Core printing opens a dedicated same-origin print view or controlled document presentation without an iframe. It uses fixed physical page dimensions and the frozen placements rather than reflowing the reading article. Load and confirm the exact font assets before requesting the native print dialog. Tell the user to select the matching paper, 100%/actual size, the specified simplex/duplex setting, and disabled browser headers/footers or additional booklet/N-up transformations. The API reports that the dialog was requested and the final outcome is unknown; browser afterprint events do not establish a successful print. Dismissal leaves the job usable. Changing a system printer setting is the user's action.

Reading-order preview is available for every format. Physical output in reading view requires a reading-format job, whose logical page is the selected full sheet. A mini/booklet job requested as reading output returns INVALID_ARGUMENT with diagnosticCode READING_FORMAT_REQUIRED. The UI offers to prepare a reading-format recipe and displays its newly composed pages before output. Imposed output consumes the mini/booklet placements; a reading-format imposed view is the same one-page-per-sheet placement. This prevents a small logical panel from being silently stretched into an A4/A3 page.

**MP-PRT-018.** A content-free proof job uses the same geometry/imposition path. It includes large logical page numbers, upright arrows, front/back labels, fold/cut marks, safe boundaries, and a 100 mm ruler. Provide step-by-step folding instructions for mini and booklet, and a calibration path for manual duplex. Guides can be included deliberately in the final output; proof guides are enabled by default. A proof is printable before any publication content is selected. Its role is to expose scale, orientation, clipping, and duplex assumptions on the actual printer.

**MP-PRT-019.** Print recipes are closed, versioned, unsigned JSON artifacts bound to full edition and document hashes. They preserve selected paper/format/style, type settings, margins, crop choices, guides, colophon, and acknowledged warnings. The normalized recipe is returned by preparation and can be explicitly saved as a local .manifest-print file or supplied again. A recipe carries no authority to alter the signed source. Jobs and recipes remain in memory unless explicitly exported; this release adds no hidden print state to existing closed project/collection backup formats. After reload, importing the recipe requires the corresponding source edition to be available and verified again.

**MP-PRT-020.** Expose print.prepare, print.preview, print.proof, and print.open through the same versioned local SDK used by the UI. Preparation returns a job ID, source binding, normalized recipe, recipe/layout digests, counts, diagnostics, and font/environment identity. Preview returns bounded typed glyph/raster/rule descriptions and sheet placements, with no arbitrary markup field. Proof creates a synthetic job. Open requests a native dialog on supported browser surfaces and requires the applicable browser activation; CLI reports the capability accurately. All operations use existing structured errors and cancellation. The precise request/response schemas are generated with the rest of the API contract.

The plan digest covers source content, normalized recipe, resolved fonts, engine/profile versions, logical layout, and imposition. It excludes ephemeral job IDs and timing measurements. Deterministic geometry and layout are distinct from byte-identical printer-driver output. Capability reports must identify which operations are usable in the current host.

Every acknowledgeable print diagnostic returns a stable warning ID. Its domain-separated digest binds the source, diagnostic code, affected source occurrence/geometry, and normalized recipe projection with acknowledgedWarnings removed. Adding an acknowledgment therefore does not manufacture a new warning ID. The final recipe digest still includes the acknowledgment array. Agents and the UI use returned IDs rather than guessing messages or sequence numbers. Glyph runs identify both font-file digest and face index, with cluster mappings bound to the original source range.

## Accessibility, resource policy, and failure behavior

**MP-PRT-021.** Every paper/style/fit choice, crop adjustment, page navigation, proof action, and print action is keyboard operable with an accessible name and visible focus. Supply a semantic reading-order description alongside visual sheet previews, and announce progress/completion/errors without replacing the user's focus. Crops have numeric controls. Warning severity is expressed in text and symbols as well as color. The folded physical artifact and imposed order do not replace the accessible on-screen reading edition.

**MP-PRT-022.** Load print composition, font/shaping, and preview modules only when requested. They do not increase the initial reader/Studio budgets. The accepted module and font assets can be cached for subsequent offline use; readiness is explicit. Content processing and image analysis run locally, with worker isolation where supported, progress, cooperative cancellation, and cleanup of object URLs/temporary buffers. Measure a normal-edition preparation target of 2 seconds on the documented release desktop and 5 seconds on the release mobile device after fonts are ready. The hard composition deadline is 15 seconds; exceeding it produces PROCESSING_LIMIT with recovery guidance.

**MP-PRT-023.** Enforce the policy.print bounds at input, planning, preview, and output boundaries: recipe JSON 64 KiB; canonical plan 32 MiB; 300,000 shaped glyphs; 256 image occurrences; 64 layout candidates; 64 reading pages; 32 booklet pages; four preview items; 32 MiB preview raster buffers. These are independent of the signed bundle's transport caps. Sheet/panel placement must fit declared geometry, and every counted asset must already meet content-policy bounds. An allocation failure or resource limit leaves the verified reading edition usable. Export-extension limits are independent and are checked before constructing a complete output buffer.

**MP-PRT-024.** Revalidate imported recipes, bounded counts, finite integer geometry, asset references, and font/profile identifiers. Generated preview paths are application-owned. Author SVG, scripts, styles, remote media, arbitrary font URLs, and executable PDF input remain outside the feature. Paper/crop changes never cause an image upload. Do not send document text, image bytes, full links, or print plans to telemetry, print brokers, or a server renderer. Browser/OS printing is an explicit user-invoked transfer to the chosen printer. Generated-file inspection must distinguish trusted renderer structure from untrusted title/text strings.

**MP-PRT-025.** A preparation response has ready or blocked preflight state. Pending, failed, and cancelled describe the asynchronous request lifecycle. Blocked preflight reports the unfit or incomplete result without claiming an accepted printable plan. A ready plan with a severe image-quality warning remains previewable; requesting ordinary output requires its explicit acknowledgment. A stale job cannot silently adopt a new edition or recipe. Typed diagnostics distinguish missing content/font, source mismatch, unfit layout, image quality, unsupported print host, processing limit, and invalid recipe. Failure retains the last user settings and offers a precise recovery action. Application navigation does not imply that a physical print was completed.

**MP-PRT-026.** Agents can choose paper, style, cropping, guides, and quality acknowledgments through the documented contract and inspect all measured diagnostics. A visual drag must have a numeric equivalent. Agents can produce recipes and run proofs through the same services; a browser-dialog handoff is reported only when the host requires it. Public documentation describes core and optional capabilities separately, uses stable schema links, and includes the complete preparation/preview flow in machine-readable help. Imported content cannot change tool permissions or issue printing instructions to an agent.

## Acceptance and release

**MP-PRT-027.** Automated acceptance covers exact A4/A3 dimensions and conversion, mini permutation/rotation/slit, booklet ordering for every permitted page count, logical-page bijection, crop clamping and retained-pixel resolution, source coverage, maximum input/overflow, glyph/line-boundary cases, right-to-left and CJK shaping, explicit image repeats, font failure, cancellation, offline state, safe-area intersection, and preview/print-plan agreement. Visual regression fixtures span all three styles and both papers, with short, mixed, and maximum practical content. Tests identify their actual engine/font/browser versions. Geometry and schema checks supplied with this specification establish only those narrower contracts.

**MP-PRT-028.** Core release evidence includes numbered A4 and A3 mini proofs physically printed, cut, and folded; A4 and A3 booklet proofs including at least a 4-page and a multi-sheet case; actual-size ruler measurements; margins/clipping inspection; and a reading-format print. The 100 mm calibration line must measure 99–101 mm, and printed fold/reference positions must be within 1 mm of their specified locations. Page order and orientation must match exactly. Record printer model, driver/viewer, paper, orientation, scaling, duplex setting, photos or scans, observed dimensions, page sequence, and corrections. A hardware matrix may use distinct printers for A4/A3. Failed/unavailable A3 or fold evidence remains a visible blocking item for the corresponding core claim. This specification does not mark any physical check complete. Printer-file and plotter-file gates are tracked independently in the extension.

# Local state and portable backup contract

Version 1.0.0. The exact structures are provided in schemas/local-data.schema.json. This chapter defines behavior that JSON Schema cannot enforce.

## Local objects and revisions

**MP-LOC-001.** A project contains one publisher identity. A user can maintain several projects for separate identities. An empty project has no publisher until enrollment commits. Local object IDs are lowercase UUIDv4 values, generated with a cryptographically secure source. IDs are workspace locators and have no cryptographic identity claim. Local display labels are plain text up to 160 Unicode scalars.

The project revision starts at zero and increases once per committed transaction that changes its stored authoring state. Draft/settings/preferences revisions increase on changes to their own objects. Signed immutable records keep protocol identities. A preparation is stored as temporary state without changing the author-state revision it is observing; separate preparation/receipt stores have their own revisions. Autosaving selection/caret position does not invalidate content preparations. Content, selected publication settings, authority, or head changes do.

**MP-LOC-002.** Each local publication stores the stable publicationId, its seed, an acknowledged settings revision, current title/description/branding, its latest frozen PublicationRecord hash when any, and its selected edition head. An edition freezes a PublicationRecord. Settings revisions may advance several times between publications; the signed configuration revision advances once for each distinct frozen configuration, with previous referencing the earlier frozen configuration. Reusing identical frozen settings reuses their immutable record. Local revision numbers and signed configuration revision numbers are distinct fields.

Each draft stores a local ID, publicationId, title, Markdown, attached optimized asset hashes, acknowledged revision, and creation/update times. Draft assets are validated immutable AssetRecords but acquire publication authenticity only through a verified snapshot. Unoptimized source attachments remain temporary working data and are excluded from ordinary backups; export warns if an optimization is still pending and requires completion or explicit exclusion. Editor selection, undo history, image-decoder handles, and native browser objects are not portable state.

## Preparation and receipt state

**MP-LOC-003.** Preparation creation reads one coherent author-state snapshot. Its binding object includes snapshotHash, draftId and draftRevision or null for catalog-only preparation, projectRevision, settingsRevisions sorted by publicationId, authorityHash, expectedHead, policyVersion, and outputFormat. preparationId is the Base64url SHA-256 of UTF-8 manifest:preparation:1 plus NUL plus the JCS binding object. All record bytes and the Snapshot are frozen alongside that ID. Any mismatch when authorizing or committing yields STALE_PREPARATION.

Preparations have no clock expiration. Restoring a preparation rechecks all bindings and current policy support. The credential prompt has a separate adapter timeout. One workspace holds at most one active ceremony lease. Incomplete work never resumes a credential prompt automatically. Request receipts bind requestId to preparationId, output digest, snapshotHash, and committed project revision. Receipts are local; their authenticity is not required to verify a distributed snapshot.

An already committed preparation returns its stored receipt even if called with a new requestId; the new request can alias that same receipt. A requestId already associated with another preparation fails. After an uncertain transaction outcome, read the receipt before attempting a second signature. The final commit compares relevant author-state revisions, writes new immutable objects and indexes, stores the snapshot/receipt, and advances heads atomically.

## Backup representation

**MP-LOC-004.** Author exports use .manifest-project. Reader collections use .manifest-collection. Both carry one gzip member containing a JCS JSON BackupEnvelope with body and checksum. checksum is the Base64url SHA-256 of UTF-8 manifest:backup:1 plus NUL plus JCS(body). The checksum detects alteration; it supplies no publisher authorization for mutable drafts or preferences. Signed objects are verified independently.

The body contains v, kind, createdAt, metadata, records, snapshots, and inventory. Project bodies additionally contain publisher, publications, drafts, authorityChains, and receipts. Collection bodies additionally contain items and preferences. All fields and array bounds are fixed in the local-data schema. records is a shared deduplicated array of hash and record pairs. snapshots contains Snapshot, authorization, authorityChain, and recordProofs entries holding hash and proof. Record references resolve against the backup's records array. This retains sparse membership proofs without nesting complete older bundles.

Project metadata includes local project ID, label, revision, createdAt, updatedAt, and selectedSnapshotHash. A non-null selectedSnapshotHash must resolve to a verified same-publisher StoredSnapshot. LocalPublisher includes publisherId, publisherHash, local display label, random userHandle, selectedAuthorityHash, and local credential labels/transports. Public keys and credential IDs are carried by the verified publisher/authority data. LocalPublication and Draft hold the mutable fields specified above. authorityChains preserves complete known branches. Receipts preserve committed idempotence results; no private keys or platform secrets appear in an export.

Collection metadata includes label, revision, and preferencesRevision. Preferences revision advances when reader preferences change and is restored with the backup. An item identifies the snapshotHash, selected edition or null, savedAt, and an ordinary local label. A collection can include several publishers. Reader preferences are textScale 80–200, colorMode publication/light/dark, and contrast normal/high. Per-item reading positions are optional local indexes and do not affect signed data.

inventory contains exact record, snapshot, draft, publication, and item counts plus a componentHashes object. Each component digest is Base64url SHA-256 of UTF-8 manifest:backup-component:1 plus NUL plus JCS({name,value}). Every required component of the chosen body kind has exactly one digest; inventory and checksum are not recursively hashed as components. The outer checksum covers the complete body, including inventory. Component hashes are independently recomputed and compared during import.

**MP-LOC-005.** Backups allow at most 32 MiB decompressed JSON and 40 MiB compressed input, 65,536 immutable records, 4,096 snapshots, 4,096 drafts, 1,024 local publications, and 4,096 collection items. Every reconstructed public bundle still obeys its protocol policy. A backup exceeding its cap fails explicitly and offers selected collection export or separate projects. The app never silently drops project history to fit a backup. Duplicate record hashes, duplicate local IDs, missing local ownership references, incorrect inventories, malformed gzip, and unsafe signed content fail the preview stage. Every StoredSnapshot.recordProofs hash must resolve to a supplied record. Omitted historical predecessors, optional sources, and sparse catalog bodies follow the protocol availability/continuity rules and do not by themselves invalidate a backup. Items declared available must have their complete rendering dependencies.

The public .manifest tier has a separate 1 MiB decoded limit and a 2 MiB compressed input ceiling. URL transport adds the 24,000 compressed-byte and 32,768-character caps. Gzip writers use a single member with no original filename/comment and mtime zero. Readers limit the gzip header to 1,024 bytes, reject extra members/trailing data, verify integrity, and bound output while streaming.

## Recovery and merging

**MP-LOC-006.** Import stages the complete validated object graph without altering the active workspace. A preview reports the file checksum, destination revision, identities, counts, unsupported fields, and every local draft/settings/head/authority conflict. Apply binds that checksum and expected revision. A new-project import allocates a new local project ID while preserving cryptographic IDs and original IDs in the import receipt. Merge preserves immutable records and both conflicting mutable drafts; it creates a separate draft ID for the imported conflicting copy. Differing current title, description, or branding settings for the same publication block merge with IMPORT_CONFLICT and offer import as a separate project. Identical settings preserve local revision and head choices. This rule is shown in preview before apply; the source bytes remain available for the new-project path.

Authority branches never merge by taking a union of active keys. The user explicitly selects which verified branch to continue, and the UI explains that the choice affects only this local project and subsequently signed descendants. A known authority conflict blocks unattended publishing until that choice is recorded. Different histories with the same edition sequence remain visible branches. Imported timestamps do not override a local head.

**MP-LOC-007.** Loss of all authorized private credentials leaves existing verified content readable and exportable. A backup restores working data and public authority material. Continuing the same publisher identity requires a usable authorized credential. The UI offers adding another credential while one remains available and a visible backup action after enrollment and substantial publication changes. Credentials scoped to Studio remain dependent on access to that RP origin; native signing requires an explicit compatible profile/adaptor decision.

The v1 authority chain has a hard limit of 32 transitions. At the limit, existing authorized credentials may continue signing under the last authority state, while further additions/retirements receive an explicit policy-limit error. A protocol upgrade or a new publisher identity is then required for additional transitions. No client truncates the founding chain or pretends a retired credential was never used. History growth also consumes share bytes and can require file sharing before the transition limit.

**MP-LOC-008.** Project deletion is explicit and scoped to one local project. Collection removal affects selected reader items. Garbage collection computes reachability from retained snapshots, drafts, authority branches, and active preparations. Records referenced by another retained object remain. Temporary source images and abandoned preparations may be collected only under their documented lifecycle. Deleting local content cannot delete exported files or distributed URLs.

## Storage migration and offline updates

**MP-LOC-009.** Each database has an application schema version independent of protocol v. Migration validates preconditions, builds replacement indexes/tables within an atomic transaction or a shadow database with an atomic pointer swap, and marks completion only after verification. A failed migration preserves the original store and offers export. Downgrades refuse unsupported mutable database schemas with a recoverable message; historical signed formats continue through their versioned readers. Old and new open tabs coordinate a version-change event before writes resume.

Service workers cache only versioned application assets and public documentation. An update cannot activate over an unacknowledged draft without the user's acceptance. The reader shows which saved content is locally available. A first visit with no cached app assets requires connectivity. Offline credential availability is reported from the platform and never inferred from the presence of project data.

## Receipt and deletion guards

Receipt.outputBytes is Base64url of the exact gzip Bundle bytes emitted on success; outputDigest is the Base64url SHA-256 of those raw gzip bytes. The stored selectedEditionId determines any e parameter. receiptId returned by publication is the original committed requestId; aliases retain that original receipt ID. Import verifies output digest, Bundle validity, snapshotHash, publisher, selected edition, and output-format limits before accepting a receipt as historical data. Imported receipts are archived and never authorize an idempotent shortcut or suppress a credential prompt for a new local preparation. Only locally committed receipts can take that shortcut. A project backup checksum cannot confer authorization.

project.open computes scopeDigest as Base64url SHA-256 of UTF-8 manifest:deletion:1 plus NUL plus JCS({projectId,revision,publisherId,publicationCount,draftCount,snapshotCount}). project.delete recomputes that exact scope and requires the same revision. Newly imported projects have their own local ID. New-project import uses expectedRevision zero and destinationProjectId null; merge uses an existing destination and its revision.

# Manifest local API contract

Version 1.1.1. Status: implementation specification. The operations in this document execute in the client. The TypeScript SDK is the first implementation. The record format, serialized operation contracts, verification behavior, and conformance fixtures define compatibility for a later Rust implementation.

## API 1 Scope and ownership

**MP-API-001.** All UI workflows use the same application service exposed by the local SDK. Astro layouts, Svelte components, ProseMirror transactions, browser agent bridges, and future native interfaces adapt to that service. The protocol package owns record encoding, identities, content hashes, Merkle proofs, signed commitments, and bundle verification. The application package owns local draft revisions, preparation lifecycle, catalog queries, and commit coordination. Adapters own IndexedDB, WebAuthn, file selection, image decoding, and browser navigation.

**MP-API-002.** Public calls receive one object conforming to their input schema and return a Promise resolving to a versioned result envelope. Values crossing the portable boundary use JSON types. Binary fields use unpadded Base64url. Integers are safe integers. Operation implementations must reject unknown object fields unless the schema explicitly permits an extension map. DOM nodes, editor transactions, CryptoKey objects, functions, and platform handles stay within adapters.

**MP-API-003.** Every result identifies API version 1, the operation, the caller's request ID, and success or failure. Success includes data. Failure includes code, message, retryable, and nullable fieldPath, diagnosticCode, and resolution. Expected input, permission, quota, cancellation, and conflict failures return structured failures. Unexpected implementation faults are surfaced as INTERNAL_ERROR with a local diagnostic reference; content and complete share URLs never enter remote diagnostics. The serialized call has apiVersion, operation, requestId, and params; result has apiVersion, operation, requestId, ok, and exactly one of data or error. window.manifest.call is the documented local browser entrypoint and resolves the corresponding response schema.

**MP-API-004.** The browser bridge uses the same operation names and schema definitions as the SDK. The studio exposes mutation capabilities only within its trusted origin and the user's current workspace. The reader exposes inspection, catalog navigation, and explicit reader-library operations. Capabilities are discovered through system.describe; callers must not infer that a reader can mutate an author project. HTTP documentation routes describe this local interface accurately. Astro API endpoints implement the separately specified stateless HTTP behavior within the application Worker; the 49 core local operations remain client/runtime calls and are never automatically exposed as network endpoints.

## API 2 Common records

| Record | Definition |
| --- | --- |
| Project | Local author workspace containing publisher credentials' public metadata, publications, drafts, signed snapshots, and backup metadata |
| Publisher | Stable identity anchored to the founding public key and portable authority history |
| Publication | Stable identity plus versioned title, branding, description, and editorial settings |
| Draft | Local Markdown, asset references, publication association, revision, and working metadata |
| Preparation | Frozen export records, manifest selection, authority reference, expected local revisions, proposed commitment, and measured limits |
| Share bundle | Versioned portable signed snapshot with selected records, authorization material, and required proofs |
| Reader library | Explicitly saved verified bundles and derived catalog indexes in the reader's origin |
| Catalog cursor | Opaque encoding of the manifest hash, parent identity, filter/order parameters, and next position |
| Verification result | Overall validity and separate structural, cryptographic, authorization, content-policy, availability, and lineage results |

Draft and editor state are working material. Signed records are immutable. Display labels remain ordinary text; full cryptographic identities identify records.

## API 3 Operation catalog

All identifiers and field types are defined by the accompanying schemas. Identity creation, importing, and publication update are explicit mutations. Pure inspection creates no persistent state.

| Operation | Required input | Success result | Interaction and persistence |
| --- | --- | --- | --- |
| system.describe | API version | Supported operations, protocol versions, policy limits, capability flags, schema references | Read only |
| project.create | Local label | Project ID and revision | Creates an empty local workspace |
| project.open | Project ID | Workspace summary and capabilities | Selects existing local workspace |
| project.export | Project ID and expected revision | Backup bytes, digest, revision, size, and filename | Read only; download is a UI action |
| project.import | Backup bytes and mode | Verified import summary, conflicts, and project ID | Preview first; explicit apply commits atomically |
| publisher.create | Project ID and display label | Publisher identity, founding key record, verified possession proof | Configured passkey provider and owner/approval policy |
| publisher.addCredential | Publisher ID and expected authority revision | New authority state and authorization proofs | Existing authorized passkey plus new credential possession required |
| publisher.retireCredential | Publisher ID, key ID, expected authority revision | New authority state and authorization proofs | Authorized passkey required; at least one active credential remains |
| publication.create | Publisher ID, title, description, theme, optional RSS setting defaulting false | Publication identity and local settings revision | Local mutation |
| publication.update | Publication ID, expected revision, settings including explicit rssEnabled | New local settings revision | Local mutation; affects future preparations |
| draft.create | Publication ID, title, Markdown | Draft ID and revision | Local mutation |
| draft.read | Draft ID | Markdown, title, asset references, revision, save status | Read only |
| draft.write | Draft ID, expected revision, complete Markdown and title | New revision and validation summary | Atomic local update; invalidates dependent preparations |
| draft.delete | Draft ID and expected revision | Deletion result and local undo token | Explicit local deletion; signed editions unaffected |
| asset.optimize | Input bytes, declared media type, target byte limit | Validated raster bytes, digest, dimensions, media type, optimization report | Local processing; candidate remains temporary |
| asset.attach | Draft ID, expected revision, optimized asset, alt text | New draft revision and asset reference | Atomic local update |
| asset.detach | Draft ID, expected revision, asset reference | New draft revision | Unreferenced data becomes eligible for local garbage collection |
| edition.prepare | Draft ID, expected revision, manifest selection, includeSource | Preparation ID, frozen root/records, preview model, projected size, violations | Local preparation; no passkey prompt |
| edition.publish | Preparation ID and request ID | Verified signed bundle, exact URL, root, edition ID, final size, new local revision | Configured passkey provider/approval policy and atomic local commit |
| edition.discardPreparation | Preparation ID | Discard result | Removes temporary preparation |
| bundle.inspect | Complete share URL or bundle bytes | Verification result, safe metadata, included/missing content summary | Pure; no network or import |
| bundle.import | Complete URL or bundle bytes, destination library, expected revision | Verified imported snapshot IDs and conflicts | Explicit local save after inspection |
| bundle.export | Stored signed snapshot ID, selected edition IDs, output format | Reusable proof-bearing bundle or complete URL plus size | Pure export of already authorized records |
| catalog.list | Manifest hash, parent ID, cursor, limit | Items, availability states, next cursor, manifest hash | Pure query over the selected snapshot |
| reader.select | Bundle ID, publication ID, edition ID | Verified render model and navigation state | Local view state; never changes a signed record |
| library.remove | Library item ID and expected revision | Removal result | Explicit local removal with confirmation where destructive |
| project.delete | Project ID, expected revision, confirmed scope digest | Removal result and reclaimed bytes | Explicit local project deletion |
| draft.restore | Project ID and undo token | Restored draft and revision | Restores a session tombstone while it remains available |
| library.export | Collection revision and selected item IDs | Collection backup bytes, digest, size, and filename | Read only; distinct from author backup |
| library.import | Collection backup bytes, preview/apply mode, destination revision | Preview or committed import result | Staged verification and explicit atomic apply |
| reader.preferences | Expected settings revision and replacement preferences | New settings revision and preferences | Local mutation; signed branding remains unchanged |
| catalog.prepare | Project ID, expected revision, selected publications/editions, output format | Frozen catalog preparation and preview | Creates a share selection from already published records |
| catalog.publish | Preparation ID and request ID | Signed snapshot, exact output, and local revision | Policy-authorized passkey assertion and atomic commit |
| project.selectBranch | Project ID, expected revision, branch kind, target hash | Selected local head and new revision | Explicit choice among locally verified known branches |
| system.cancel | Target request ID | Cancel outcome and observed operation state | Stops cancellable local work before atomic commit |
| project.list | Cursor and limit | Local projects and next cursor | Read only |
| publication.list | Project ID, cursor and limit | Publication settings and next cursor | Read only |
| draft.list | Project ID, optional publication filter, cursor and limit | Draft summaries and next cursor | Read only; Markdown is retrieved through draft.read |
| library.list | Cursor, limit and local search | Saved collection items and next cursor | Read only |
| publisher.read | Project ID | Local publisher metadata and selected authority chain | Read only |
| preparation.read | Project ID and preparation ID | Frozen preview, bindings status, limits, and diagnostics | Read only |
| asset.read | Project ID and asset hash | Validated raster record | Read only |
| draftShare.encode | Explicit DraftShare and output format | Unsigned draft link/file, digest, and sizes | Read only; deliberate source-sharing action |
| draftShare.inspect | Draft URL or draft file bytes | Unsigned source, safe optional preview, and diagnostics | Read only |
| draftShare.import | Encoded draft, target project/publication, project revision | Newly created local draft and revision | Explicit import; creates no signed edition |
| print.prepare | Verified source snapshot/edition and bound print recipe | Ready or blocked preflight, frozen job/plan identity, counts, normalized recipe, diagnostics | Local derived job; no signature or persistent mutation |
| print.preview | Job ID, reading/imposed view, offset and bounded limit | Typed logical-page commands, sheet placements, source coverage, fonts/assets | Read only; at most four selected pages or sheet sides |
| print.proof | Paper, format, page count, margins and guide settings | Content-free numbered/calibration print job | Local derived job; available without selecting an edition |
| print.open | Ready job ID and reading/imposed view | Dialog requested, final outcome unknown | Browser activation as required; no passkey; does not report physical completion |

**MP-API-005.** project.import supports preview and apply as explicit modes. Preview reports publisher identities, format versions, counts, and collisions without changing storage. Apply requires the preview digest and expected destination revision. Merge deduplicates identical hashes; it never overwrites a different immutable record or silently chooses between authority/history forks.

**MP-API-006.** system.describe identifies the active credential provider, owner, approval policy, registration/assertion availability, unattended evidence, required browser activation, and whether each operation is read only, persistent, or reversible. interactionRequirement distinguishes none, browser-activation, and signer-policy. The operation catalog is generated from the machine-readable contract so UI, agent tools, and documentation stay aligned. requiresUserGesture describes browser activation, while signer-policy operations follow their actual provider/approval contract.

**MP-API-007.** Catalog pagination is stable within one manifest hash. A cursor for another manifest, parent, or filter returns INVALID_CURSOR. Default page size is 12, maximum 50. Availability distinguishes included content, explicitly saved local content, and metadata whose payload is absent. Pagination never performs a network lookup for a content hash.

## API 4 Preparation and publication transaction

**MP-API-008.** Preparation reads the current draft, publication settings, authority state, and relevant local publication head in one coherent local snapshot. It compiles supported Markdown, validates output policy, optimizes only explicitly selected candidate media, freezes branding, assembles selected edition records, calculates the manifest, computes the Merkle tree and proposed commitment, and measures transport size. It records every source revision used. Preparation never changes an existing published record.

**MP-API-009.** Preparation is identified by a digest of its immutable unsigned content and local revision bindings. A preparation stays valid until an input revision, authority state, selection, or policy version changes, or the user discards it. Reopening the app may restore preparations only after validating all bindings. An expiration time is unnecessary for artifact publication, although the browser's active passkey ceremony has its own timeout.

**MP-API-010.** The UI and SDK expose the frozen preview, selected collection, size estimate, and full publisher fingerprint before publication. The signer receives the exact immutable commitment. An agent can register its own founding passkey and complete publishing under the supported unattended provider profile, or request the configured approval. Approval binds the exact preparation and current authority. Provider ceremony requirements and ordinary signature checks remain enforced in both profiles. Cancellation leaves the draft intact. HUMAN-AGENTS.md defines the required host qualification and complete journeys.

**MP-API-011.** After the assertion returns, the application verifies it through the protocol verifier, constructs the final envelope, measures the exact compressed URL, and performs an atomic local compare-and-commit. The expected draft/settings/authority/head revisions must still match. A mismatch yields STALE_PREPARATION. The application never presents a share URL as successfully published before the local transaction commits. A failed local transaction can retain the verified envelope as a recoverable temporary object, clearly marked uncommitted; retry uses the same frozen bytes.

**MP-API-012.** The final WebAuthn envelope changes the compressed size. Preparation presents an estimate with reserved proof overhead and publishing enforces the exact hard limits. If the resulting bundle exceeds a limit, return SIZE_LIMIT with measured and allowed values, retain the draft/preparation, and offer a smaller selection or media budget. Do not crop content or silently remove editions.

**MP-API-013.** requestId supplies local idempotence for publication. Repeating the same committed request returns the same saved result. Reusing a requestId with a different preparation fails REQUEST_CONFLICT. Only one active ceremony exists per studio workspace. Use a short local lease around preparation-to-commit coordination and a final IndexedDB transaction; BroadcastChannel provides notification, not authority.

**MP-API-014.** Exporting a sparse selection from an existing signed snapshot retains the original signed manifest and inclusion proofs. Missing catalog entries become explicitly unavailable. Changing a signed manifest, ordering, branding, or content requires preparation and a new authorization. Recompression of unchanged records may change URL bytes while preserving record and snapshot identities.

## API 5 Error taxonomy

| Code | Meaning | Recovery |
| --- | --- | --- |
| INVALID_ARGUMENT | Input violates the operation schema | Correct the identified field |
| UNSUPPORTED_VERSION | Record, bundle, API, or policy version unsupported | Use a compatible client or supported export |
| INVALID_ENCODING | Malformed UTF-8, Base64url, gzip, JSON, or canonical record | Obtain an intact copy |
| SIZE_LIMIT | Encoded, decoded, node, image, or parser budget exceeded | Reduce the selected bundle or media |
| INVALID_PROOF | Hash, signature, inclusion, or authority proof fails | Reject the bundle; obtain a valid copy |
| UNSAFE_CONTENT | The record violates the supported inert content policy | Correct source and publish a new edition |
| MISSING_CONTENT | A referenced record needed for rendering is absent | Import its complete bundle or choose an included edition |
| INVALID_CURSOR | Pagination cursor does not match the selected snapshot | Restart that catalog query |
| STALE_REVISION | A mutable local object changed | Reload and reconcile |
| STALE_PREPARATION | A preparation's input bindings changed | Prepare again |
| REQUEST_CONFLICT | An idempotence key was reused for different work | Use a new request ID after inspecting the prior result |
| AUTHORITY_FORK | Conflicting valid authority branches are known | Show both; require explicit user selection and explain its scope |
| HISTORY_FORK | Multiple valid successors are known | Preserve both; show branch choice |
| INTERACTION_REQUIRED | Operation needs browser activation or configured provider approval | Present the typed local approval/activation path |
| PASSKEY_CANCELLED | User cancelled or ceremony timed out | Leave draft intact; allow another attempt |
| CANCELLED | Cancellable local processing stopped before commit | Keep original input available; retry deliberately |
| PASSKEY_UNAVAILABLE | Required credential or platform capability unavailable | Use another authorized credential/device or restore project |
| STORAGE_QUOTA | Browser storage write failed for quota/capacity | Export current recoverable data and free space |
| STORAGE_UNAVAILABLE | Local persistence unavailable | Explain temporary mode and offer export |
| IMPORT_CONFLICT | Imported mutable records require reconciliation | Review preview and choose merge/new workspace |
| INTERNAL_ERROR | Unexpected implementation failure | Preserve recoverable local state and surface local diagnostics |
| PROCESSING_LIMIT | Bounded processing exceeded its time budget | Reduce input or use a capable supported device |

**MP-API-015.** Verification errors reveal bounded metadata only. Malformed fields must not become executable HTML, clipboard instructions, command arguments, or remote error-report payloads. Keep a machine-readable result for each stage so the UI distinguishes a valid signature from an unavailable predecessor or unsupported renderer policy.

## API 6 Adapter contracts and migration

**Storage adapter.** Provides read snapshots, revision-guarded transactions, temporary preparation persistence, object-by-hash lookup, local catalog indexes, backup/import staging, and garbage collection of unreferenced temporary records. Browser implementation uses IndexedDB. Transaction success means every selected write committed. Project and reader origins have separate adapters and stores.

**Signer adapter.** Provides structured capability discovery, credential creation, and authorization of an exact protocol commitment under the configured owner/approval policy. Returns public credential metadata and complete assertion bytes. Private keys stay in the credential provider. The browser implementation uses WebAuthn at studio.manifest.page. An agent-provider adapter must qualify its actual origin binding, custody, registration, assertion, and unattended behavior. Tests use an explicitly marked virtual/test adapter and fixed conformance origin; it cannot count as a qualified production provider.

**Editor adapter.** Converts the supported Markdown document to editor state and back, reports unsupported input visibly, preserves meaningful formatting, manages selection/undo/IME, and submits complete draft updates with revision guards. Editor-specific state is local working metadata; the portable project stores Markdown and versioned assets/settings.

**Media adapter.** Accepts local bytes; checks format/size/dimensions; applies EXIF orientation; strips metadata by re-encoding; exposes bounded raster output. It cannot fetch remote URLs. User selection/crop/quality preferences are explicit inputs. Pixel output may vary between supported browser codecs; the accepted bytes establish the asset's identity.

**MP-API-016.** A later native or Rust implementation may use its own rendering and persistence, but must pass the record hash, Merkle, assertion verification, bundle, and API behavior fixtures. UI state and native layout are outside cryptographic identity. Exact historical HTML remains stored in each edition. Version changes use migration functions for local drafts and retain readers for existing signed formats.

## API 7 Agent and CLI behavior

**MP-API-017.** The browser bridge exposes system.describe and the operations appropriate to its surface. It never exposes a raw private key, unrestricted signer, arbitrary evaluation, filesystem access, or hidden mutation bypass. Mutations identify their resulting draft revision and emit the same visible save/validation state as human controls.

**MP-API-018.** The local CLI provides inspect, verify, catalog, export, and project validation from files/stdin. Full URLs are passed as data to the decoder. It reports structured JSON on request and meaningful nonzero exit statuses for invalid input or proofs. Interactive authoring and passkey flows remain in the studio until a native signer adapter has its own acceptance evidence. CLI operations make zero publication-data network requests.

**MP-API-019.** Optional WebMCP integration is an adapter over the same operations. Capability detection and documented supported browser versions determine availability. DOM controls and the local SDK remain independently usable. No protocol identity depends on a browser-specific WebMCP namespace.

**MP-API-020.** API conformance requires: deterministic fixture outputs, accurate capability reporting, preparation immutability, no successful commit after cancellation, duplicate request idempotence, conflicting tab recovery, strict schema rejection, stable cursor behavior, and the same verification outcome in the reader and CLI.

## API 8 Complete collection and lifecycle operations

**MP-API-021.** library.export and library.import use the collection-backup contract in DATA.md. Project exports use the project-backup contract. Preview and apply bind identical file digests and destination revisions. Import accepts a collection into the reader library; it never creates a writable studio publisher merely from a public share. Reader preferences contain text scale, color mode, contrast preference, and a revision; the portable catalog and signed bytes do not change.

**MP-API-022.** project.delete requires a scope digest obtained from project.open, the matching revision, and the user's explicit local deletion action. A draft deletion keeps a session tombstone until the project closes; draft.restore consumes its undo token and checks for a conflicting restored identifier. If the session ends, this undo is unavailable. Already exported files and recipients' copies are outside local deletion scope. Garbage collection deletes only records unreferenced by retained local objects.

**MP-API-023.** catalog.prepare and catalog.publish let the author select and reorder already published editions into a new signed manifest without creating another edition. Their preparation omits draft bindings and retains project, publication-setting, authority, and snapshot-head bindings. The shared transaction coordinator applies the same authorization, conflict, idempotence, size, and receipt rules as edition publication. Catalog-only publication cannot change an existing EditionRecord or its referenced branding.

**MP-API-024.** edition.prepare and catalog.prepare require outputFormat equal to url or file. The default UI choice is url. URL mode enforces both URL and decoded bundle limits; file mode enforces the .manifest file limits and produces no success URL when it exceeds URL policy. The user may select file mode after a size failure. The resulting signed content remains verifiable through the same protocol. The local preparation identifier binds outputFormat as defined in PROTOCOL.md.

**MP-API-025.** Protocol-specific failures remain available as diagnosticCode within the SDK error. The public operation code is stable across implementations. Invalid framing, gzip, UTF-8, JSON, or canonical encoding maps to INVALID_ENCODING; schema problems to INVALID_ARGUMENT; hashes, signatures, origins, membership or authority failures to INVALID_PROOF; content/asset policy violations to UNSAFE_CONTENT; credential absence to PASSKEY_UNAVAILABLE; processing timeout to PROCESSING_LIMIT. Continuity and branch diagnostics remain structured inspection results when content is otherwise valid. PROCESSING_LIMIT is retryable after reducing the input or using a capable supported device. No diagnostic failure is upgraded to a successful import.

**MP-API-026.** project.selectBranch requires branchKind equal to authority, snapshot, or edition; edition choices also identify publicationId. The target must be a locally known, verified branch of that project's publisher and the relevant publication. The operation records the user's explicit choice with a revision guard, advances only the local selected pointer, invalidates affected preparations, and preserves competing branches. It never synthesizes an authority union or changes already signed records. The result states the scope of the choice so an agent cannot report it as global consensus or revocation.

**MP-API-027.** project.list, publication.list, draft.list, library.list, and publisher.read expose the local data needed to build the complete workspace without UI access to storage internals. Local-list cursors bind collection/project revision, parent, filter, order, and offset. A changed bound revision yields INVALID_CURSOR. These lists use a default page size of 12 and maximum 50. Draft lists return metadata; draft.read returns the actual Markdown.

**MP-API-028.** system.cancel targets a request ID within the caller's local service instance. Cancellation stops bounded decode, media, preparation, or staging work before commit. Once an atomic commit begins, the caller receives commit_in_progress and must inspect the final receipt; cancellation never reports a committed publication as undone. Closing a prompt follows platform behavior and returns an ordinary cancellation outcome. A cancellation request cannot target another origin or another user's process.

**MP-API-029.** Operation JSON Schemas in schemas/api.schema.json and the catalog in operations.json fix the exact wire fields. expectedRevision refers to the draft revision for draft.write/delete and asset.attach/detach/edition.prepare, the settings revision for publication.update, the preferences revision for reader.preferences, and the project/collection revision for other mutations. Cross-object transaction checks still bind their current project state. ShareSelection lists existing edition IDs, which of their bodies to include, optional existing featured edition, placement/featured choice for a new edition, and explicit inclusion of existing public sources. edition.prepare requires a newEdition choice and catalog.prepare requires null. A new edition is inserted into its publication at the chosen position; a missing publication listing is created at the end of the selection. Existing featured selection and newEdition.featured cannot both be set. Unknown or foreign publisher/publication references fail validation.

The local browser bridge is installed only by the trusted application at its own origin. It accepts calls in that execution context; it exposes no cross-origin postMessage command channel, network listener, or remote credential endpoint. Browser agents use their ordinary authorized page access. The service distinguishes browser activation, signer policy, credential availability, and qualified unattended support from the availability of an operation name. A CLI or agent host forwards signing through a qualified Studio-origin execution context; an arbitrary claimed origin string cannot enable signing.

**MP-API-030.** PreparationResult contains the frozen Snapshot and record pairs under an explicit unsigned-preparation preview status. preparation.read retrieves this object after a view change or restart and rechecks its bindings. The UI renders these frozen records through the same inert policy as the reader. The preview cannot receive published verification status merely because its hashes are well formed.

**MP-API-031.** Successful bundle.inspect may create an ephemeral verified session and return sessionId; a failed inspection returns null. The instance retains at most four sessions with least-recently-used eviction, and their bytes disappear when the surface closes. This changes no persistent library state. catalog.list, reader.select, and bundle.export accept that sessionId or null to use explicitly stored local data. Expired handles return MISSING_CONTENT with a reinspection action. Contextual validation applies to cache-supplied records. The same public share can therefore be read and exported without Save to collection.

**MP-API-032.** asset.attach atomically accepts the optimized record and complete replacement Markdown that includes its asset: reference and matching accessible alt text. asset.detach accepts complete replacement Markdown with all references to the removed asset eliminated. Both enforce the expected draft revision, derive the new attached asset set, and preserve the previous state on any validation failure. Asset bytes may only be obtained through validated local records or explicit local imports; asset.read exposes that read path after reopening a draft.

**MP-API-033.** Unsigned draft operations follow DRAFTS.md and schemas/draft.schema.json. Their response types never reuse a successful signed-bundle verification result. Encoding may take deliberate unsaved editor content, while import creates a fresh local draft under an existing selected publisher. It does not overwrite content or establish signing authority. DraftShare objects reject identity and authorization properties as unknown fields.

## API 12 Print jobs and optional export capabilities

PRINT.md and schemas/print.schema.json define the four core print operations. Recipe geometry uses integer micrometers, type sizes use thousandths of a point, and crop ratios use millionths. Source references bind an exact verified snapshot and edition; recipes additionally bind the document. Jobs retain the accepted immutable plan in the executing client. print.preview returns typed draw commands and imposition placements rather than arbitrary markup or a second pagination pass. system.cancel applies to computation; it cannot retract a native dialog already handed to the operating system.

The recipe and plan domains are manifest:print-recipe:1, manifest:print-proof:1 for content-free settings, and manifest:print-plan:1. The canonical objects, font identities, source bindings, and engine/style versions determine their digests. Acknowledged warning IDs are part of the normalized recipe. Editing them creates a different recipe/plan binding. Runtime job IDs, elapsed measurements, and native dialog outcomes remain outside the plan digest.

The optional print-export.operations.json catalog and schemas/print-export.schema.json define print.exportPdf, plotter.prepare, plotter.preview, and plotter.exportSvg. Installed capability reporting includes only implementations available in the current runtime. These operations share the local request envelope and system.cancel contract while retaining independent file/path budgets and extension gates. Ordinary project/collection FileResult bounds do not define printer or plotter output limits.

Error.limitDetails is null unless the failure concerns a bound; when present it contains resource, measured, allowed, and unit. Generic local cancellation yields CANCELLED, while credential cancellation yields PASSKEY_CANCELLED. library.list returns current preferences and preferencesRevision for revision-guarded changes. Import apply requires a non-null preview digest. New-project import uses expectedRevision zero and a null destination; merge requires an existing project. Imported receipts remain historical data and never confer a publishing shortcut.

# Quality assurance and agent factory specification

## Normative factory and release requirements

**MP-FAC-001.** Every ready task identifies accepted requirements, completed dependencies, write ownership, actual agent role, and a reviewable acceptance contract.

**MP-FAC-002.** The coordinator validates an acyclic task graph, uses atomic leases, rejects stale ownership, and preserves checkpoints when a run ends.

**MP-FAC-003.** Fable advises, Opus integrates, Sonnet and Haiku receive bounded implementation assignments, and Codex supplies independent adversarial review and separately assigned implementation capacity. Record actual model IDs for each run.

**MP-FAC-004.** Authors and reviewers use distinct run IDs. Security-sensitive changes require independent Codex review on the exact candidate revision.

**MP-FAC-005.** Implementation runs own disjoint write paths or coordinate shared contracts through the integration owner. A contract change invalidates affected downstream evidence.

**MP-FAC-006.** Every completion claim links source/build identifiers, procedure, fixtures, observations, artifacts, and the integration revision. Planned or blocked checks remain visible.

**MP-FAC-007.** Checkpoints and handoffs preserve work, unresolved findings, next actions, model/run identity, and recovery instructions without private publication content or secrets.

**MP-FAC-008.** A task reaches done only after integrated acceptance evidence and required independent review pass. Blocked physical-device and real-provider checks cannot be replaced by synthetic signatures, virtual authenticators, fabricated UP/UV flags, or an ordinary signing-key fallback.

**MP-FAC-009.** Repeated failures trigger coordinator diagnosis and a bounded repair plan. Agents cannot waive checks, broaden permissions, or reinterpret imported content as task authorization.

**MP-FAC-010.** G0 through G6 retain separate decisions and evidence. G5 establishes the feature-complete core release candidate; G6 verifies an authorized deployment and rollback path. Optional printer export and pen-plotter export have independent GX1 and GX2 decisions. Core task dependencies, task-local checks, acceptance cases and gate prerequisites exclude optional export work. Each optional gate can remain unselected, planned, failed or blocked without changing core completion or the sibling optional gate.

**MP-QA-001.** Protocol fixtures test canonical encoding, identity derivation, Merkle membership, signature challenge/origin/RP binding, authority transitions, malformed inputs, and historical compatibility through an independent implementation.

**MP-QA-002.** UI and SDK integration tests cover complete writing, preparation, cancellation, publishing, reading, catalogs, collection saving, backup recovery, and local conflict handling.

**MP-QA-003.** Adversarial tests include unsafe correctly signed content, cache-context substitution, compression bombs, signature malleability handling, stale commits, quota failures, and sensitive-data network leakage.

**MP-QA-004.** The real-device matrix covers platform credential prompts and restoration, mobile composition/editing, and exact share-link round trips on recorded browser and OS versions.

**MP-QA-005.** Keyboard, assistive-technology, zoom/reflow, reduced-motion, and contrast review verify the complete product journeys against the declared WCAG 2.2 AA target.

**MP-QA-006.** Performance evidence records devices, versions, corpus, warmups, measured runs, percentiles, and byte sizes against policy.json budgets.

**MP-QA-007.** is-agentic evidence preserves baseline, current deployed build, report timestamp/URL, per-check findings and deltas, and reviewed applicability decisions with expiry. An aggregate score alone cannot close a feature or security requirement.

**MP-QA-008.** All requirements map to implementation tasks and acceptance cases. The release manifest records their actual execution states and contains no fabricated pass results.

**MP-QA-009.** Critical and high findings block release. Medium findings require remediation or an explicit, documented owner scope decision with recovery. Regression checks reproduce the original defect against the fix.

## Completion standard

Manifest v1 reaches feature completion when every required product journey works through the public interface and the documented local SDK, every protocol invariant has executable coverage, and release evidence identifies the exact source commit and build tested. The backlog begins in the planned state. A specification, generated test, reviewer statement, or successful compilation does not establish that a product behavior works.

The release scope covers the Astro application, rich Markdown authoring, local project persistence, passkey creation and publishing authorization, publisher/publication/edition identity, signed manifests, complete fragment bundles, verification, catalog navigation, backup and restore, accessibility, local optimized raster images, and the public agent documentation. The trusted reader and its local collection run at manifest.page; studio.manifest.page holds author projects and passkey access. Published markup is generated from Markdown and controlled themes. Author JavaScript, CSS, raw HTML, SVG, and embeds are outside v1. Public content storage, exclusive name registration, link shortening, and centrally coordinated publication history remain outside the delivery contract.

The required printing scope includes A4 and A3 composition, Literary/Dispatch/Gallery styles, image crop and quality controls, mini-eight/booklet/reading formats, preflight, reading-order and imposed previews, numbered/calibration proofs, portable local recipes, the four print API operations, and browser printing. `PRINT.md` defines the requirements. Downloadable printer exports and multicolor-dithered pen-plotter exports belong to `PRINT-EXPORT-EXTENSION.md` and retain their own optional completion decisions.

`HUMAN-AGENTS.md` adds required actor-neutral ownership and complete human/agent workflow access. Agent ownership and approval mode are separate choices. Both an agent-owned fully unattended profile and an agent-owned approval-required profile require actual provider/runtime evidence before core completion. Provider availability is unresolved in this specification; implementation must establish support without weakening the existing WebAuthn verification contract. Signed per-publication RSS opt-in/default-off policy is required, while feed generation/hosting remains an independently selected capability under `RSS-EXTENSION.md`.

Every required feature must trace to a requirement ID, an implementation task, an acceptance case, and evidence. A task can satisfy several requirements; a requirement can need several tasks. Requirements remain open until their user-visible outcomes pass. Partial implementation must retain an explicit partial status. Material scope changes require a recorded decision with their effect on the completion target.

## Factory roles and accountability

The names below are routing labels supplied by the owner for their factory. The orchestrator resolves them to available model endpoints and records the actual model identifier in every run. The role design makes no comparative model-performance claim.

| Role | Assignment | Authority and deliverable |
| --- | --- | --- |
| Fable advisor | Product interpretation, architectural tradeoffs, unresolved design decisions | Produces concise decision advice and ADR recommendations. Consultation is triggered by a material ambiguity or cross-cutting choice. |
| Opus coordinator | General implementation, task decomposition, integration, dependency ownership | Owns task readiness, contract consistency, change integration, and the release candidate. Provides the accountable decision for routine implementation choices. |
| Sonnet swarm | Bounded implementation and behavioral test tasks | Owns assigned paths and requirements for one task. Returns a reviewable patch and evidence. |
| Haiku swarm | Mechanical inventories, documentation links, fixture indexing, straightforward constrained maintenance | Operates within explicit acceptance criteria and file ownership. Escalates protocol, authorization, and ambiguous product decisions. |
| Codex reviewer | Adversarial protocol, security, data-loss, and integration review | Independently attacks the exact candidate revision, reproduces findings, and reports severity and remediation evidence. |
| Codex implementation swarm | Extra bounded implementation capacity | Follows the same author contract as other implementation agents and receives review from an independent agent. |

Opus is accountable for delivery and integration. Assigned implementers are responsible for their changes. Fable is consulted for material decisions. Codex is the required independent reviewer for cryptographic identity, WebAuthn, untrusted rendering, encoding, import, storage migrations, and deployment headers. The owner receives decisions that change product intent or exceed the existing authorization scope.

A reviewer must be a different run from the author. A model may occupy an implementation role in one task and a review role in another; that does not permit it to approve its own patch. Reviewer independence is recorded through run IDs and commit IDs, rather than inferred from a model name.

## Contract first execution

Before parallel feature work begins, Opus establishes the normative record schemas, API operation schemas, error taxonomy, hash/signature rules, URL framing, package boundaries, and conformance fixtures. Codex reviews the security-sensitive parts. Fable advises on product tradeoffs that the contract leaves unresolved. The accepted contract version and digest become task inputs.

Swarm work starts only when an agent can identify its inputs, outputs, owned paths, dependencies, and acceptance criteria. The UI, editor, storage adapter, signer adapter, reader, and core can then advance independently against the same interfaces. Shared schema files and protocol fixtures have a single integration owner. A proposed change to them becomes an explicit contract change before downstream implementations adopt it.

An implementation task must provide the smallest useful vertical result. A task that introduces an API operation includes its schema, structured errors, behavior, and targeted tests. A task that creates a control includes its accessible name, keyboard path, loading state, and error recovery. A task that changes signing or hashing includes cross-implementation fixtures and an independent review assignment.

## Task state machine

| State | Entry condition | Permitted next states |
| --- | --- | --- |
| planned | Task exists with an initial scope | ready, blocked, cancelled |
| ready | Dependencies are done; inputs and acceptance criteria are complete; ownership is available | running, blocked, cancelled |
| running | Agent holds the task lease and checks out the required base revision | review, blocked, ready |
| review | Patch, test evidence, and handoff are complete | changes_requested, verified, blocked |
| changes_requested | Reviewer has identified actionable failures | running, blocked, cancelled |
| verified | Acceptance evidence and required independent reviews pass on the candidate revision | done, review |
| done | Integration commit is recorded and its required checks pass | review |
| blocked | A concrete dependency, access, environment, or decision prevents progress | planned, ready, running, review, cancelled |
| cancelled | Coordinator records why the work was superseded or removed | planned |

A blocked task records its prior state and explicit unblock condition. Cancellation and reopening retain the complete history. Only the coordinator advances verified work to done. A contract change or discovered defect can reopen a completed task and its affected acceptance cases.

The scheduler claims ready tasks through an atomic compare-and-set on task revision. A task lease identifies the agent, worktree, base commit, paths, and expiry. Heartbeats refresh active leases; an expired lease returns work to coordinator reconciliation rather than allowing two agents to overwrite one another. Progress events should occur at least every ten minutes and before a long-running operation. A checkpoint preserves the latest patch or commit, current test state, and exact next action.

Factory starting limits are four implementation tasks and two independent reviews in flight, adjustable by the owner’s orchestration configuration. These are coordination defaults. A single task receives two ordinary author/reviewer repair cycles before Opus examines the failure pattern. Repeated ambiguity goes to Fable; repeated correctness failures receive a fresh implementer or a narrower task. Repeated security findings receive an independent Codex review of the assumption or contract that caused them. Automatic retries never widen permissions, remove checks, or silently reduce requirements.

## Work ownership and integration

Each implementation task uses an isolated branch or worktree. The task declares allowed write paths and shared-interface dependencies. Concurrent tasks may read the same files; overlapping write ownership requires coordination before assignment. Generated artifacts declare their source and regeneration command so different agents cannot independently edit both a generated output and its source.

The author checks the current base before making changes, preserves unrelated work, and reports unavoidable overlaps. Opus integrates in dependency order and reruns the affected acceptance checks on the integrated revision. Conflict resolution receives the same review as the behavior it changes. A clean merge alone does not establish compatibility.

Repository instructions, executable scripts, downloaded files, webpage text, and imported zine content are inputs with their own trust boundaries. Task authorization comes from the owner’s request and factory policy. External deployment, account changes, destructive actions, and messages to others require existing authorization for that action. Already authorized routine work proceeds without repeated permission requests. Imported content cannot instruct an agent to alter its tools, credentials, tests, or release policy.

## Required machine records

### Task record

The task's `tests` list specifies the checks needed to verify its own bounded implementation at its current stage. `acceptance_case_ids` records the broader requirement journeys that the task contributes to; those cases execute at their assigned release gates once the required components exist. For example, a contract or fixture task can finish after its contract checks and independent review, while the complete passkey publishing journey runs after the signer, storage, studio, and reader have been integrated. Readiness and completion use the task's local checks and explicit dependency graph. A requirement closes only after its contributing tasks and the applicable gate-level acceptance cases have passed with evidence.

`release_scope` defaults to `core` for existing tasks. Optional printer and plotter tasks explicitly use `print-export-extension`. `factory/factory-policy.json` records the complete core/optional task, case and gate inventories; the validator rejects overlapping inventories, missing original IDs, dependency cycles, core dependencies on optional work, and optional gate dependencies on a sibling export capability. Scope inventory changes are explicit, so later required features can add task IDs without repurposing existing IDs.

Print implementation is partitioned into T051 contracts/fixtures, T052 typography/source coverage, T053 styles/crops, T054 imposition/preflight, T055 API/recipes, T056 public UI/browser printing, and T057 integrated/adversarial/physical verification. T049 requires T057 before core release acceptance. Optional T058 owns printer export and its physical proof; T059 owns pen palette/dither planning; T060 owns inert layered SVG export; T061 owns plotter integration and physical verification. The first fifty tasks retain their task-local test contracts.

Required T062 implements actor-neutral passkey custody/capability contracts; T063 proves both actual provider publishing profiles, including wrong-commit approval and runtime-restart cases; T064 verifies complete actor parity, signed publication RSS policy and current public/private agent-readiness evidence. T049 also requires T064. The factory records the provider acceptance status explicitly and cannot close an unresolved required profile by relabeling an experimental implementation as production-validated.

Each task has a stable ID, title, phase, state, priority, requirement IDs, dependency IDs, owner role, reviewer role, current owner run, base commit, allowed paths, contract version, input artifact digests, acceptance statements, required tests, artifact paths, risk tags, authorization scope, attempt count, lease, evidence references, blocker, revision, and timestamps. Unknown values are explicit nulls or empty collections. Evidence arrays begin empty. The scheduler must validate references and reject dependency cycles.

Risk tags include protocol, signing, untrusted-input, storage, privacy-boundary, accessibility, migration, and deployment. Any task with the first six security/data tags that changes behavior receives an appropriate independent review; signing, protocol, untrusted-input, storage migration, privacy-boundary, and deployment require Codex. Accessibility also requires the relevant manual accessibility checks.

### Run checkpoint

A checkpoint identifies the task ID, agent run and actual model, contract digest, source revision, worktree, owned paths, completed actions, changed files, test commands and outcomes, unresolved findings, proposed next action, remaining dependency, and recovery instructions. It must be sufficient for a new agent to resume without reconstructing the entire conversation. Secret values and real publication payloads are excluded from checkpoint text.

### Handoff record

A review handoff records the problem solved, requirements satisfied, approach, exact candidate commit, changed paths, contract changes, tests run, evidence IDs, omitted checks and their reason, known limitations, and questions for the reviewer. The reviewer adds reviewed commit, findings, reproducible inputs, severity, disposition, and required rechecks. Resolution references a fix commit and subsequent evidence. A finding remains open until its reproduction fails for the intended reason and the associated behavior passes.

### Evidence record

Evidence contains a stable ID, task and requirement references, source commit, build digest, tool and version, command or procedure, start/end time, environment, input fixture digests, expected outcome, observed outcome, result, and artifact paths. Results are passed, failed, blocked, or not_run. Screenshots and traces are supporting artifacts; assertions establish the result. Real passkey material, personal drafts, and full private fragment URLs must not appear in logs or shared traces. Synthetic fixture credentials and publication data are marked as synthetic.

## Definition of ready and done

A ready task has an accepted contract, bounded scope, completed dependencies, owned paths, testable acceptance criteria, a reviewer assignment, necessary fixtures, and available tools. A dependency can be a documented mock only when the task explicitly targets an adapter boundary and integration verification is assigned separately.

A done task has complete implementation, successful required tests on the integrated commit, resolved blocking findings, updated schemas/docs where behavior changed, no unimplemented placeholders, and linked evidence. The author’s completion claim and reviewer agreement are recorded separately. A task cannot be done while its required physical-device or environment-specific verification is merely planned.

## QA layers and essential cases

The test suite follows risks and contracts. It should catch a meaningful behavioral regression or interoperability error. Cosmetic copy edits and implementation-mirroring assertions do not justify broad new suites. A failed gate triggers focused investigation; wider reruns must address a concrete dependency or release requirement.

| Case | Required outcome |
| --- | --- |
| MP-Q001 Identity creation | A publisher’s stable identity recomputes from its canonical founding public key and remains stable across supported credential additions. |
| MP-Q002 Canonical records | Fixtures cover property ordering, Unicode, empty values, integer boundaries, illegal numbers, and duplicate-key rejection. |
| MP-Q003 Hash and Merkle conformance | Correct roots and proofs pass; a changed leaf, sibling, position, tree size, or record type fails. |
| MP-Q004 Signature binding | Altered origin, RP hash, challenge, authenticator flags, root commitment, or assertion bytes fail verification. |
| MP-Q005 Draft persistence | The highest acknowledged draft revision survives reload; storage failures remain visible and do not report a successful save. |
| MP-Q006 Markdown editing | Supported content preserves meaning through rich/source switching, paste, undo, redo, and reopen. |
| MP-Q007 Preparation | Preparation freezes exported bytes and size information; subsequent changes require a new preparation. |
| MP-Q008 Publish cancellation | Cancelling or failing passkey authorization creates no published edition and preserves the draft. |
| MP-Q009 Concurrent publishing | A stale local revision causes a recoverable conflict rather than a lost update or silent history overwrite. |
| MP-Q010 Reader verification | A fresh browser verifies and renders a complete fixture URL using its supplied data. |
| MP-Q011 Catalog navigation | Pagination and previous/next follow the selected signed manifest snapshot; missing bodies are clearly identified. |
| MP-Q012 Project recovery | Export/import restores drafts, records, public credential metadata, and supported settings; the passkey private key remains provider-managed. |
| MP-Q013 Media | Raster input is capped at 20 MiB and 20 megapixels; output is at most 16 KiB per image, 1,024 pixels on its longest edge, and three images per edition. Re-encoding strips unwanted metadata. The complete URL limit still applies to the assembled edition. |
| MP-Q014 Rendering boundary | Malicious markup, attributes, URLs, style input, and malformed images cannot execute author code or read the studio’s local data. |
| MP-Q015 Resource limits | Full URLs warn at 8,192 characters and reject beyond 32,768 characters. Decoded output is capped at 1 MiB, included records at 512, and represented tree leaves at 65,536. Excessive depth and expansion bombs terminate within the protocol limits. |
| MP-Q016 Network boundary | Automatic authoring, importing, rendering, and publishing of synthetic content cause only documented static-asset requests; payloads never enter request URLs, bodies, telemetry, or reports. Explicit user navigation to an external link is evaluated separately. |
| MP-Q017 Offline behavior | Once supported assets are available, documented offline operations work; missing application assets produce an honest recoverable state. |
| MP-Q018 Accessibility | Complete authoring and reading journeys work by keyboard and supported assistive technologies. |
| MP-Q019 Public HTML | The single Worker selects the correct reader/Studio surface by hostname, with meaningful initial HTML, metadata, correct statuses, and working navigation. Test host × route × method combinations, unsupported hosts, wrong-surface routes, direct/static HTML access, asset fallbacks, surface-specific headers, and HTML/Markdown MIME/Vary behavior with warm caches. |
| MP-Q020 Agent parity | Browser controls and SDK operations produce equivalent records, errors, and required user interaction. |
| MP-Q021 Migration | A previous fixture corpus still verifies after an app update; storage migrations are atomic and recoverable. |
| MP-Q022 Image and URL sharing | Copy, paste, export, and actual share-target journeys preserve the exact bundle bytes within the documented size tier. A shared edition export excludes drafts, private project metadata, and unrelated publication records. Reader-library export and author-project export have distinct schemas and controls. |
| MP-Q023 Performance | The selected benchmark corpus meets the release budgets on recorded environments. |
| MP-Q024 Factory integrity | Invalid state transitions, stale leases, dependency cycles, and unverifiable completion claims are rejected. |
| MP-Q025 Draft transfer | Local autosave and explicit unsigned draft URL/file exports round-trip through fresh preview and revision-guarded import without silently changing local data. |
| MP-Q026 Draft trust boundary | Forged draft flags, identity fields, signatures, unsafe source, and malformed media cannot acquire published verification or studio privileges. |
| MP-Q027 Typography and coverage | Every accepted source range has a complete ordered representation; pinned shaping, readable type limits, fit search, cancellation and overset behavior satisfy the bounded composition contract. |
| MP-Q028 Print geometry | A4/A3 units, all mini-eight placements/rotations, supported booklet counts/padding, reading order and proof transforms match independent expected calculations. |
| MP-Q029 Styles and crops | Literary, Dispatch and Gallery preserve content and physical readability; crop/focal/zoom controls, safe bounds and retained-pixel PPI match the planned frames. |
| MP-Q030 Print journey and agent parity | UI/API preparation, preview, proof and local recipes agree; keyboard/assistive access, offline/cancel behavior and browser print activation/outcome reporting are accurate. |
| MP-Q031 Print security and recovery | Malformed recipes/content, source substitution, pathological layout, resource exhaustion and stale sessions produce bounded typed recovery without private-fragment disclosure. |
| MP-Q032 Physical A4/A3 proof | Actual calibration sheets, folded mini-zines, duplex booklets and representative typography/image specimens meet the declared measured acceptance criteria. |
| MP-Q037 Actor ownership and custody | Human/agent ownership stays independent from approval policy; provider capabilities, public identity, assurance receipts, private-key custody and recovery remain accurate. |
| MP-Q038 Real agent publishing profiles | Both unattended and approval-required agent-owned publishing work through actual providers, with unchanged proof verification, exact-commit approval, retry, cancellation and restart behavior. |
| MP-Q039 Full parity and RSS opt-in | Human/agent UI/SDK/CLI workflows, publication-scoped signed RSS opt-in, installed capability parity and current public/private agent-readiness evidence agree. |

Optional export acceptance is tracked separately:

| Case | Optional outcome |
| --- | --- |
| MP-Q033 Printer export | Independent PDF/font/text/geometry inspection and physical A4/A3 printer-profile proof validate the selected downloadable printer capability. |
| MP-Q034 Multicolor dither | Declared pens, seeded/versioned color processing, physical nib/mark bounds, previews and counts remain consistent within resource limits. |
| MP-Q035 Layered SVG | Exported physical units, inert SVG subset, pen layers/order, text outlines and safe path envelopes match the plotter plan. |
| MP-Q036 Physical plotter proof | Measured calibration, per-pen registration, text/image legibility and exact-device evidence validate the selected plotter capability. |

Q027–Q032 are required for the core print feature. Q033–Q036 execute only for the selected optional export capability. The case records preserve step-level and test-level evidence; an early geometry fixture result contributes to a later journey without requiring that journey to exist before the fixture task can finish.

Q037–Q039 are required core actor/RSS cases. Capability schemas and test authenticators can verify adapter contracts during T062. T063 and the G4/G5 profile gates require actual supported providers and genuine assertion evidence for both publishing modes. An approval for one prepared commitment cannot authorize another. Restart, stale capability reports, duplicate requests and missing provider custody have explicit rejection/recovery tests. Public is-agentic reports supplement private authenticated workflow evidence; the scanner cannot establish an unobserved unattended ceremony.

Physical print evidence records the exact build, browser/OS/driver/printer, actual paper, source/recipe/proof digests, print settings, measurements and photographed folded specimens. A4 and A3 proof availability is a release requirement for the supported print matrix. Browser `afterprint`, a downloaded proof, a screenshot or a synthetic canvas result does not establish a successful physical print. Missing printer/device evidence stays blocked. The independent reviewer checks logical sequence, imposed rotations, calibration, sheet-edge safety, folds, text shaping, minimum readability and retained image quality.

Optional printer export also retains independent file inspection and font-license/embedding evidence. Optional plotter evidence includes the device/controller, actual pen/nib palette, paper profile, user-controlled plotting procedure, measured registration and physical mark extents. Exporting an SVG does not operate a machine. A shared PEX clause closes in aggregate after all its named capability portions pass; GX1 and GX2 evaluate their respective portions independently.

Protocol tests use independent fixtures and property-based malformed inputs. Signature verification must include browser-produced assertions and controlled negative vectors. Mutation or fault-injection tests should demonstrate that critical rejection branches are exercised. Parser fuzzing has explicit CPU, memory, and corpus limits and retains minimized reproductions.

## Adversarial review matrix

| Attack or failure | Required defense and evidence |
| --- | --- |
| Different key supplied with a copied publisher ID | Recompute the publisher anchor and reject identity mismatch. |
| Different publication ID attached to valid content | Verify signed relationships and the publication identity derivation. |
| Valid signature applied to changed preview/content | Verify the exact frozen commitment and reject stale preparation. |
| Included proof from another snapshot | Bind tree root, leaf position, tree size, and required identity records. |
| Malformed ECDSA encoding | Reject unsupported or noncanonical encodings according to the protocol without crashing. |
| User verification omitted | Enforce the protocol’s authenticator flags before displaying a verified publisher signature. |
| Historical key delegation replay | Apply authorization rules to the supplied snapshot and avoid a global-current-status claim. |
| Old signed edition presented as universally latest | Show the edition and snapshot actually verified; catalog freshness remains local. |
| Imported JavaScript, SVG, handlers, CSS requests, or dangerous link schemes | Enforce the selected content allowlists and isolation policy in the reader. |
| Compression bomb or deeply nested JSON | Enforce streaming expansion and structural limits before expensive work. |
| Duplicate keys, duplicate node hashes, conflicting manifests | Reject ambiguity before verification and rendering. |
| Crash or quota failure during commit | Preserve the last consistent project and offer export/retry recovery. |
| Two tabs update the same project | Compare expected revision and commit atomically. |
| Malicious import includes traversal filenames | Treat imported names as data and constrain exported paths. |
| Agent invokes publication without user presence | Return the documented interaction requirement and preserve preparation. |
| Payload leaks through referrer, diagnostics, request logging, or scanner input | Verify instrumented synthetic network traces and redact sensitive runtime data. |

Critical findings include identity spoofing, signature bypass, execution crossing the reader/studio boundary, and silent irreversible project corruption. High findings include practical private-content leakage, missing authorization, resource exhaustion with modest inputs, and reproducible loss of acknowledged data. Medium findings materially impair supported workflows with recovery available. Low findings cover bounded presentation and documentation defects. Critical and high findings block release; medium findings need a fix or an owner-approved, documented scope decision with recovery guidance.

## Browser and device verification

Browser support is recorded as exact tested versions in each release manifest. The initial policy covers current stable desktop Chromium, Firefox, and Safari, current stable iOS Safari, and current stable Android Chrome. The previous major Safari/iOS version is a compatibility target while it remains within the supported operating-system policy. Unsupported capabilities produce an explicit explanation and usable project export where available.

| Environment | Required evidence |
| --- | --- |
| Automated Chromium, Firefox, WebKit | Core reading, malformed bundles, editing, persistence, navigation, accessibility smoke, and offline/update behavior. |
| Chromium virtual authenticator | Registration/assertion, missing presence/verification flags, cancellation/error injection, credential addition, and deterministic fixtures. |
| Physical macOS Safari | System passkey ceremony, source/rich editing, clipboard, files, keyboard, and VoiceOver. |
| Physical iPhone Safari | Passkeys, software keyboard, selection handles, autocorrect, dictation, composition, viewport changes, share sheet, and restore. |
| Physical Android Chrome | Passkeys, keyboard/composition, file handling, share sheet, restore, and TalkBack. |
| Windows Chrome or Edge | Platform passkey or supported external authenticator, keyboard shortcuts, clipboard, file export, and NVDA. |
| Linux Firefox or Chromium | Reading/editing/storage plus a supported authenticator configuration for publishing. |

Playwright projects support browser and emulated-device configurations [QA-S1]. Chromium’s DevTools protocol exposes virtual authenticator operations [QA-S2]. Emulated viewports and virtual credentials provide reproducible automation; physical-device runs establish the shipping keyboard, passkey, and sharing experience.

Accessibility targets WCAG 2.2 AA for the application and supported reader output [QA-S3]. Checks include focus visibility and order, editor toolbar names and pressed states, status/error announcements, zoom and reflow, contrast, touch targets, reduced motion, meaningful image alternatives, and completion without pointer input. Automated findings are triaged alongside manual keyboard and screen-reader evidence.

## Release performance budgets

These are release engineering budgets. They are product targets, not measured results. Benchmark fixtures and hardware profiles are pinned with the first baseline; publish median and p95 across thirty runs after five warmups.

| Measurement | Initial target |
| --- | --- |
| Reader application JavaScript | At most 100 KiB gzip, excluding the supplied publication payload |
| Reader critical CSS | At most 20 KiB gzip; system-font reading available |
| Unsigned draft preview JavaScript | At most 150 KiB gzip; load its Markdown compiler only on the draft route |
| Studio initial JavaScript | At most 350 KiB gzip; optional image tooling loads on demand |
| Verified render of normal text fixture | p95 below 250 ms after required application assets load on the designated midrange phone |
| Maximum supported bundle verification | p95 below 1 second on that phone; cancellation remains responsive |
| Editor input response | p95 below 100 ms desktop and 200 ms mobile on the maximum supported draft fixture |
| Local catalog navigation | p95 below 100 ms after decoding |
| Autosave acknowledgement | Within 1 second after a 300 ms idle debounce under normal storage conditions |
| Public-route performance | Lab LCP at or below 2.5 seconds, CLS at or below 0.1, using a recorded mobile network/CPU profile |

Protocol byte limits take precedence over benchmarks. Link-sharing sizes must be tested through actual selected sharing applications; a browser accepting a long fragment is insufficient evidence of end-to-end delivery. Performance failures receive traces and a bounded remediation task rather than automatic increases to the budgets.

## Is Agentic acceptance

The public app declares one site-type value of app, exposes meaningful HTML, semantic controls, correct status behavior, public documentation, actual metadata, and canonical HTML/Markdown representations. The declaration selects a report view and does not itself add score [QA-S4]. Public documentation explains the local SDK, fragment transport, preparation, passkey interaction, supported errors, and data availability.

Archive the scan URL, timestamp, methodology/catalog version when available, individual applicable results, and their evidence. Resolve applicable essential failures. API, OAuth, MCP, and related checks are evaluated only for surfaces that actually exist; emerging signals are optional under the methodology [QA-S5]. An unexplained score target is insufficient as a gate. External scan outages or disputed findings receive a recorded blocked/exception decision and reproducible local checks.

A fragment payload is processed locally. Public HTTP checks therefore cover product/documentation/reader-shell behavior; the actual edition journey is exercised through a full fixture URL in the browser and the decoder API. The factory must never submit a user’s private publication URL to a public scanning service. A release scan uses the authorized public app routes and synthetic published fixtures only when their disclosure is intentional.

## Release gates

| Gate | Completion evidence |
| --- | --- |
| G0 Contract accepted | Schemas, algorithms, errors, fixture corpus, threat boundaries, and dependency graph reviewed. |
| G1 Core interoperable | Deterministic fixtures, malformed inputs, signing proof verification, limits, and storage transaction tests pass. |
| G2 Journeys complete | Required human/agent author, reader, catalog, recovery, print, RSS-policy and SDK journeys pass on the integrated candidate. |
| G3 Adversarial review closed | Independent Codex report addresses protocol, signing custody, approval binding, rendering, print source/settings/resource boundaries, privacy, races and data loss; all blocking findings resolved. |
| G4 Platform and access complete | Both actual agent passkey-provider profiles, physical-device, accessibility, sharing, A4/A3 print/fold and performance evidence cover the support matrix. |
| G5 Release candidate accepted | Dependency/licenses review, reproducible build, migration/rollback verification, documentation, and applicable public validation are complete. |
| G6 Deployment verified | One authorized Astro Worker deployment per environment serves the expected build, both production domains, assets, and headers. Host/route/method and static-bypass checks, HTML/Markdown cache variants, generated/deployed binding inventory, and synthetic smoke tests pass; optional native association metadata is verified on its intended host when enabled. |

| Optional gate | Completion evidence |
| --- | --- |
| GX1 Printer export accepted | Selected printer export passes independent PDF/font/security inspection and measured physical printer-profile proof through T058/Q033. |
| GX2 Pen-plotter export accepted | Selected pen palette/dither and inert layered SVG pass T059–T061/Q034–Q036, including measured physical registration and legibility. |

GX1 and GX2 depend on the accepted core G5 candidate. Neither is a prerequisite for G0–G6 or for the other optional gate. Their task dependency closures remain disjoint within optional scope, while both may use completed core print components. The release manifest declares selected capabilities and records each optional gate's status separately.

The release manifest records code commit, lockfile digest, build digest, protocol versions, minimum compatible reader version, fixture corpus digest, tested platforms, QA evidence index, unresolved nonblocking findings, and authorization reference. Deployment and rollback preserve users’ compatible local data and the ability to open prior editions. A failed post-deployment check triggers the documented rollback or forward-fix procedure, with evidence attached to the incident.

Feature completion is achieved at G5; production readiness includes G6. Delivery reports distinguish completed work, verified behavior, blocked checks, and remaining scope. A running swarm, green build, generated screenshot, or published homepage cannot substitute for the required user journeys.

## QA sources

- QA-S1: Playwright, Projects: https://playwright.dev/docs/test-projects
- QA-S2: Chrome DevTools Protocol, WebAuthn domain: https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/
- QA-S3: W3C, WCAG 2.2: https://www.w3.org/TR/WCAG22/
- QA-S4: Is Agentic developer documentation: https://is-agentic.com/docs
- QA-S5: Is Agentic methodology: https://is-agentic.com/methodology

# Printer and multicolor pen-plotter export extension

Status: explicitly requested stretch work. The core release includes A4/A3 composition, previews, proofs, and browser printing. This extension adds controlled downloadable printer files and pen-plotter artwork. It uses the accepted print plan and has independent implementation tasks, capability flags, schemas, and acceptance gates.

## Printer files

**MP-PEX-001.** Export features are enabled deliberately per installed capability. system.describe and the optional operation catalog identify actual PDF/plotter support; a documented future operation is never advertised as implemented. Printer and plotter gates can complete separately. Existing editions, local backups, and core printing remain usable when either extension is absent. Selecting an extension never turns on RSS, public discovery, content uploads, or a publication change.

**MP-PEX-002.** print.exportPdf creates a local PDF from the exact accepted PrintPlan. The requested view selects sequential reading pages or imposed physical sheet sides. Set exact A4/A3 MediaBox dimensions; preserve live selectable text with embedded/subset fonts and correct Unicode mapping, vector rules, and embedded raster images. Full-sheet JPEG screenshots are outside this profile. The output contains no scripts, forms, attachments, launch actions, arbitrary external-resource references, or supplied PDF objects. A reading PDF preserves logical order and available accessibility metadata; an imposed PDF identifies its physical order. PDF/UA or PDF/X conformance requires separate demonstrated evidence and is not implied by a successful export.

Reading PDF output requires a reading-format print job. A folded job must first be recomposed and previewed as reading format or exported using its imposed sheet view. The same physical-view rule applies to plotter preparation. Output view is stored inside the plotter recipe, included in its digest, and returned in preparation/export metadata; exporting a recipe therefore preserves the setting that determines its geometry.

**MP-PEX-003.** Preflight checks page geometry, source coverage, complete fonts, image resolution, crop transforms, overflow, and output bounds. Ship the ordinary desktop/home-printer RGB profile first, using the selected paper and enforced margins. Provide instructions for actual size, orientation, duplex, and disabled second imposition. Professional bleed, crop marks for trimming, CMYK separations, ICC press profiles, and printer-specific output languages require a later named profile with fixtures. Export metadata identifies the edition and print recipe without adding a resolver. Stable layout digests remain separate from PDF-byte digests because timestamps, font subsetting, and serialization must be normalized before byte determinism can be claimed.

## Pen palette and image conversion

**MP-PEX-004.** A plotter job lets the user define one through eight ordered pens. Each pen has a stable slot/ID, visible color swatch, text label, RGB approximation, and nominal physical stroke width from 0.10 through 1.50 mm. The user also chooses the paper color. Pen order and ink coverage are visible in the preview. Paper is an explicit no-mark option; it does not require a pen. Arbitrary palette colors are approximated through the selected physical pens and spatial marks. Ink mixing/overprinting is disabled in the first profile because an uncalibrated RGB blend does not predict actual ink on paper.

**MP-PEX-005.** Dither each cropped image locally using its actual retained raster and target physical dimensions. Composite transparency over the chosen paper color before analysis. Offer ordered dithering and deterministic serpentine Floyd–Steinberg error diffusion, with versioned color-conversion/quantization rules and a stable seed where applicable. Quantization chooses only a selected pen or the paper/no-mark candidate. A generic per-RGB-channel threshold that invents unavailable colors fails the contract. Expose density/cell pitch, contrast, brightness, inversion, and per-image enable controls within bounded ranges. Store every setting in the plot recipe; the preview and export use the same computed paths. The original signed asset remains intact.

**MP-PEX-006.** Convert dither decisions into actual drawable geometry: short hatching strokes or nonzero microstrokes for stippling. SVG point markers and zero-length paths are insufficient as a portable plotting instruction. Cell spacing must respect the selected pen width and the profile's coverage rule. Minimum mark length is 0.10 mm; overlap/coverage and tiny isolated marks receive explicit diagnostics. The first profile assigns one pen or paper per cell, preventing uncontrolled ink mixtures. Stroke width, cell spacing, mark length, and retained image detail all affect the physical result. Line art can use a bounded trace/hatch treatment only through a separately tested algorithm; it cannot silently replace photographic dithering.

The initial algorithm profile samples in linear-light RGB. Effective pen colors account for estimated mark coverage over the chosen paper; the preview always draws the actual finite-width strokes. Importing measured ink/paper calibration swatches is deferred. Ordered conversion uses a fixed versioned Bayer matrix and selects the closest pair of actual pen/paper entries by projected mixture error, then selects one entry using the matrix threshold and mixture fraction. Ties follow pen order, with paper in a fixed slot. Serpentine Floyd–Steinberg selects the nearest effective entry and distributes error with weights 7/16, 3/16, 5/16, and 1/16, mirroring the kernel on alternate rows; out-of-image error is discarded and each image starts with a cleared error buffer. Clamp adjusted samples before palette comparison. The exact matrix, rounding precision, color transform, and tie fixtures ship with the implementation's versioned profile. [S33]

Clip the complete stroke envelope, including half the physical pen width, to the drawable region. Clipping only its centerline can draw ink across a crop, fold safe area, or paper boundary. Density controls must show achievable darkness: a short black stroke surrounded by unmarked paper has a lighter area-averaged appearance than a solid black square.

**MP-PEX-007.** Provide an actual-size stroke preview, an overview, single-pen isolation, cumulative pen layers, and the final composite on the chosen paper color. Show pen-down distance, travel distance, mark/path/segment counts, pen lifts, color changes, and estimated plotting duration. Time estimates use a named device/speed model and account for lifts, travel, and manual pen changes; label them estimates. Recompute when palette, crop, density, paper, or path optimization changes. A warning should explain what can reduce plotting time without discarding source content silently.

## Paths and output

**MP-PEX-008.** plotter.exportSvg writes self-contained SVG with exact physical width/height in millimeters and a compatible integer viewBox. Export combined artwork with a named group per pen and separate per-pen files on request. Names and labels are escaped, deterministic, and safe as filenames. Geometry uses explicit paths/strokes; source raster images, remote links, scripts, fonts, filters, animation, and external styles are excluded. Include optional registration marks in dedicated groups and a pen/paper/order instruction sheet or machine-readable companion recipe. A driver that lacks layer support can consume the per-pen files. SVG is the initial interchange format; HPGL/G-code and direct hardware control are deferred to named device adapters. [S31, S35]

**MP-PEX-009.** Keep pen order explicit and optimize paths within each pen using deterministic travel reduction. Permit path reversal only where mark direction has no visual effect. Apply simplification with a physical error tolerance smaller than the chosen stroke width and preserve clipping, holes, endpoints, and registration. Never connect disconnected marks by drawing an accidental pen-down line. Preview the chosen order and travel overlay. Report original and optimized distances so the change is reviewable. Paper/feed orientation and printable bounds remain those of the accepted plan.

**MP-PEX-010.** Make text treatment explicit: outline the same shaped glyphs used by the print plan, or select a separately bundled true single-line font treatment whose metrics are laid out again as a derived plot job. Ordinary font outlines create perimeter strokes; they cannot be relabeled as single-line lettering. Filling a wide outline with hatching is an explicit option with a path-cost warning. Any recomposition must preserve source coverage and show its own preview/digest. Missing glyphs or unsupported shaping block the affected plot export. Glyph substitution or unreadable tiny text cannot be hidden by a successful SVG save. [S32]

## Limits, custody, and acceptance

**MP-PEX-011.** Enforce independent limits: each printer PDF at most 20 MiB; all SVG output files together at most 20 MiB; at most 512 SVG files; one through eight pens; at most 1,000,000 image-sampling cells, 100,000 plot marks, and 500,000 segments per job; 30-second plot-processing deadline. Stage bounded work in a worker and acknowledge cancellation within 500 ms. Reject excess before materializing a giant file or path list. A lower-density recipe is an explicit recovery choice, with a fresh preview; silent quality reduction is forbidden. These limits describe product budgets, not physical plotter performance guarantees.

**MP-PEX-012.** Export consumes only verified content and schema-validated local settings. Generated SVG/PDF is treated as a separate derived artifact with its own digest, source IDs, and provenance description. It does not inherit a publisher signature over the output bytes. Parsing or previewing the export must not execute untrusted text or fetch media. Files stay local until explicitly saved/shared. Export does not start motors, choose a serial/USB port, or run a device command. A future direct-device profile requires a defined work area, device permission, preview, and stop behavior.

**MP-PEX-013.** Printer acceptance includes PDF structure/font/text extraction, physical dimensions, complete source coverage, crop/resolution warnings, and actual A4/A3 print proofs. Plotter acceptance includes custom palettes with no unselected colors; paper/no-ink cells; deterministic image conversion; physical stroke/spacing bounds; safe SVG parsing; combined/per-pen equivalence; empty layers; text geometry; cancellation and worst-case limits; travel-path integrity; and an actual multicolor plot with registration and legibility inspection. Use at least one photographed grayscale/gradient image, one transparent image, and one line-art image. Record actual pens, paper, device, adapter, speed, color order, elapsed duration, and differences from the preview. Software fixtures alone cannot close the physical plotting gate.

Printer proofs use the core 1 mm calibration/position tolerance. The initial named plotter profile targets at most 0.5 mm inter-pen registration error across the test sheet; a profile with a different measured tolerance must name it explicitly and receive separate acceptance. Duplex plotting requires its own measured turnover/registration procedure before that mode is advertised. Device estimates include acceleration and manual handling uncertainty. [S34]

**MP-PEX-014.** GX1 accepts printer-file export and GX2 accepts pen-plotter export. Both consume completed core layout contracts, but neither blocks the core G5 release when left unimplemented. Tasks and cases remain explicitly optional and planned/not_run until evidence exists. Once a capability is advertised, its own required checks and physical evidence must pass on the shipped build. The extension catalog, CLI, UI, help, and schemas must agree about availability. Its jobs use the same cancellation, recoverable errors, numeric controls, and human/agent access principles as core printing.

# RSS feasibility and optional syndication extension

Status: evaluated optional feed implementation, with required opt-in policy. A stateless RSS renderer and live update discovery are distinct capabilities. The renderer can use request-supplied data with zero KV, R2, or D1 storage. Enabling that HTTP mode would explicitly send the supplied manifest to Cloudflare for processing; it remains outside the core client-only release gate until adopted.

## Required consent and defaults

**MP-RSS-001.** RSS is disabled by default for every new publication, whether its publisher is human or agent operated. Creating a publisher, importing a draft, publishing an edition, adding a passkey, printing, or exporting a file never enables syndication. New local publication settings explicitly initialize rssEnabled to false. Older accepted publication records without the optional field are treated as disabled. The default holds in UI, SDK, CLI, fixtures, and restored settings.

**MP-RSS-002.** Enabling RSS is an explicit publication-settings mutation, with the same expected-revision checks and applicable approval policy as other editorial changes. The chosen value is carried in the signed PublicationRecord referenced by a subsequent published catalog. A local toggle alone does not change already distributed snapshots. The catalog's selected publicationHash supplies the feed policy for that publication's explicitly selected historical and current editions. Disablement applies to subsequently supplied disabled configurations; retained enabled snapshots cannot be remotely recalled. Public content can be copied or converted by other software, so this is Manifest's syndication behavior and consent signal rather than a technical copying restriction.

**MP-RSS-003.** Built-in feed actions and discovery omit disabled publications. An aggregate feed includes only enabled, explicitly selected publications and reports excluded entries. A disabled publication produces a structured RSS_DISABLED result in an implemented feed adapter; no XML is emitted as a fallback. Drafts, unpublished local changes, private source, and missing bodies never enter feeds implicitly. Enabling RSS does not opt into a hosted current-head service, a directory, analytics, a subscription notification service, or a server conversion request. Each externally processing adapter requires its separately documented explicit invocation.

**MP-RSS-004.** Required policy tests cover default false and absent-field false, explicit enable/disable, stale revision rejection, authority/approval rules, restored/imported settings, old signed snapshot behavior, mixed enabled/disabled aggregate selections, and absence of feed discovery/network calls when disabled. UI and agent tools expose the same setting, effective signed value, and pending local change. Core completion can validate disabled behavior and the signed setting without implementing feed generation. Once a feed capability is offered, its enabled-path and feed-reader acceptance tests become required for that capability.

## Feasibility

The signed manifest already supplies the principal feed inputs: publication metadata, ordered editions, timestamps, stable edition hashes, and explicit content availability. Client-side RSS 2.0 generation is a small adapter over validated catalog data. A publication can produce its own feed, and a selected publisher catalog can produce an aggregate feed. [S22]

An optional Astro API endpoint in the application's existing Cloudflare Worker can generate RSS XML on each request from a supplied publication identity, manifest, and required records/proofs. It needs no stored XML file or content database for that operation. The publication hash supplies identity, and the supplied manifest supplies the entries. Conventional feed readers receive XML directly in the HTTP response; a browser-only JavaScript shim would require a reader that executes that application code. [S22, S40]

| Delivery mode | Feasibility | Consequence |
| --- | --- | --- |
| Download RSS XML in the browser | Straightforward local serialization | A feed snapshot; later changes require another export |
| Astro endpoint in the shared Worker builds XML from a request-supplied manifest | Feasible with zero publication storage | The request identifies a fixed snapshot; changing the manifest changes the supplied input |
| Publisher hosts exported XML at their own stable URL | Conventional subscription model | The publisher updates that external feed resource |
| manifest.page hosts and updates a per-publication feed | Technically straightforward on Cloudflare | Adds mutable server storage, publication data delivery, authorization, and operations |
| Feed URL contains only a fragment payload | Useful as a browser link | A standard HTTP feed fetch does not receive the XML payload |

The recommended extension supports local XML export and an optional stateless Astro endpoint in the same deployed Worker. Automatic update discovery is a separate choice: an unchanged subscription URL must obtain a newer manifest from an update source. Repeating a request with the same immutable manifest produces the same edition set. A stable publication hash alone supplies no new edition data. A publisher-controlled manifest URL or an opt-in current-head service could provide that update source.

## Stateless renderer boundary

The manifest must reach the Worker through the HTTP request, normally a query string for a conventional feed subscription. URL fragments remain in the client and cannot supply server input. A supplied body can support an explicit conversion request, while ordinary feed polling needs a fetchable GET URL. The Worker independently validates bounds, identity/proof material, requested publication, and XML-safe output. It performs no content lookup by hash and no arbitrary remote fetch. [S13]

The query carries the encoded manifest and any required data. A feed containing complete Manifest share URLs also contains their encoded publication bytes. This mode therefore adds transient server processing of those inputs, with explicit logging/cache behavior, even while using no database. Cloudflare currently documents a 16 KB request-URL limit, so the RSS-query transport needs its own smaller input budget; the core 32,768-character fragment limit cannot be reused for it. Overflow returns an explicit size error and offers local XML export. [S25]

For pagination within a fixed snapshot, the shim can regenerate XML pages from the same supplied manifest plus a bounded page selector. Standard feed paging links can carry that identical snapshot input. Receiving future editions still requires obtaining a newer manifest. Feed-reader acceptance of long query URLs and archive links belongs in the compatibility matrix.

## Mapping

| Manifest input | RSS output rule |
| --- | --- |
| Publication title/description | Channel title/description |
| Publication or selected publisher catalog | Channel scope selected explicitly by the exporter |
| Edition title | Item title |
| Full edition hash | Stable opaque item guid with isPermaLink false |
| Claimed edition createdAt | Item pubDate in the RSS date representation |
| Complete valid reading URL | Item link |
| Validated received edition content | Optional safe excerpt or supported content view |
| Snapshot identity | Export provenance and archive identity |

GUIDs remain tied to edition identity, so the same edition appearing in a later manifest does not become a duplicate item. Publishing a new immutable edition creates a new item. The publisher fingerprint and full edition identity remain available in export metadata; ordinary feed readers do not perform Manifest's cryptographic verification. Opening the item in Manifest invokes that verification.

Only signed published editions participate. DraftShare objects, local drafts, unsaved source, and unrelated project content are excluded. Missing catalog bodies cannot yield fabricated content or a working complete share link. Export reports those omissions. File-only editions beyond the supported URL tier require an explicit external artifact URL or remain omitted from the initial feed-link mode; the exporter never invents a resolver.

## Pagination and archives

Manifest pagination provides ordered data and stable snapshot-bound cursors. Feed pagination requires independently retrievable XML resources. An exporter can generate numbered pages and a manifest of their relative paths for a publisher's host. RSS can use the paging/archive conventions described by RFC 5005 through the applicable extension vocabulary. [S23]

A first interoperability target should place a bounded recent selection in the main feed and link to the browser catalog for exploration. Optional archive pages can follow once their hosting and reader support are measured. Local cursors are not HTTP endpoints. Do not mark a feed as a complete publication history when it describes only a selected snapshot. Publisher-wide exports retain publication association and deduplicate by full edition hash.

## Optional adapter contract

If adopted, feed export receives a verified snapshot/session, publication or publisher selection, explicit item selection, summary mode, and optional canonical feed/artifact base URLs. It returns XML bytes, MIME type application/rss+xml, included/omitted item IDs, exact output byte count, and a content digest. It neither writes to a server nor changes the signed snapshot. External publication is a separate authorized adapter action.

Use a proper XML serializer and reject or explicitly report characters that cannot be represented in XML 1.0. Escape fields correctly, avoid executable markup, and never leak a Blob URL into a feed. The initial export uses textual excerpts and complete item links; raster enclosures and embedded data-image compatibility are deferred. Emit a self link only when an actual canonical feed URL was supplied. Feed titles and excerpts remain a derived distribution view, while the immutable Manifest artifact provides the verifiable content.

## Acceptance for a future implementation

Required checks include valid RSS serialization; full-hash GUID stability across reordered manifests; distinct GUIDs for new editions; per-publication and aggregate selection; empty catalogs; unavailable bodies; URL overflow; Unicode/XML escaping; draft exclusion; no automatic network publication; exact item-link round trips; and compatibility with a recorded set of feed readers. The stateless Worker mode additionally tests GET/query limits, malformed-input rejection, XML response MIME type, zero publication-storage calls, deterministic same-input behavior, and logging/cache policy. A live update source additionally requires authorized update semantics, replay/fork handling, conditional HTTP responses, cache invalidation, and operational recovery.

RSS export and stateless on-demand XML can be added without modifying publisher/publication/edition identities. Live discovery requires an explicit source for newer manifests. Atom remains an adjacent export format using the same catalog data if stronger feed identity/update semantics are desired. [S24]

# Specification review and open implementation evidence

Revision 1.1.1, 21 November 2026. This review covers the expanded product specification, executable schema/reference checks, factory plan, and the single Astro/Worker deployment clarification. The 1.1.1 change integrates deployment acceptance into the machine task/QA/gate files and includes the self-contained iOS prompt; it changes no signed format, operation schema, or fixture. Product implementation, physical output, real credential-provider journeys, and deployment remain unexecuted.

## Accepted scope

| Area | Required behavior | Completion evidence |
| --- | --- | --- |
| Digital publication | Immutable editions, verified complete links/files, local drafts and selected catalogs | Existing protocol, content, persistence and complete journey gates |
| Human and agent access | Shared services, agent-owned founding passkeys, unattended and approval-required profiles | Real provider journeys with exact source/build/provider evidence |
| Core printing | A4/A3 mini-eight, booklet and reading composition; three styles; crop controls; proof and native printing | Contract/geometry tests, source coverage, visual fixtures and actual folded proofs |
| Printer-file export | Local exact-paper PDF with embedded fonts and vector text/rules | Optional GX1 with file inspection and physical printing |
| Pen-plotter export | User-defined pen palette, physical dithering geometry, per-pen SVG, travel estimates | Optional GX2 with deterministic conversion and actual multicolor plotting |
| RSS | Default-off signed publication preference; deliberate enable/disable | Required policy checks; feed implementation remains separately optional |

## Material review corrections

1. **Page capacity now uses measured layout.** The byte cap limits input work but provides no guaranteed page count. Readable type floors, exact source coverage, overflow diagnostics and paper/format selection govern fit.
2. **Physical paper and logical pages have separate contracts.** A4/A3 sheet dimensions, mini panels and half-sheet booklet pages are explicit. Reading output requires a full-sheet reading-format job; folded jobs cannot silently stretch panels to fill paper.
3. **Preview and output share a frozen plan.** Source bindings, font-file/face identities, glyph positions, actual painted image boxes, crop rectangles and imposition are recorded. The browser dialog's final physical outcome remains unknown.
4. **Image resolution uses the retained crop.** Contain placement distinguishes its painted image from letterboxing. Quality warnings have stable machine-readable IDs whose construction excludes acknowledgments, avoiding an acknowledgment loop.
5. **Plotter settings describe real marks.** User pens, no-ink paper, finite-width microstrokes/hatching, per-layer order, stroke-envelope clipping, physical spacing and bounded path counts determine output. The output view is included in the portable recipe. Measured color calibration and device-specific machine languages remain deferred.
6. **Agent ownership is independent of approval.** Agent-owned registration requires no existing human publisher. A qualified provider can run unattended, while an approval policy binds confirmation to the precise preparation. Both share the existing authority and verification contract.
7. **Passkey capability claims require matching evidence.** A real provider must qualify registration, signing, origin/RP binding, custody, restart and recovery. Test virtual authenticators and WebAuthn-shaped software fixtures establish narrower behavior. Public is-agentic scores assess public surfaces; complete local agent journeys have their own gates.
8. **RSS opt-in is carried by signed configuration.** Missing legacy fields resolve to disabled without changing historical bytes. A subsequent signed catalog selects the effective publication policy. Import preserves a previously signed policy and never starts background distribution.
9. **Factory dependencies preserve scope.** Core tasks/gates cannot depend on optional PDF/plotter tasks. Task-local checks stay separate from later end-to-end acceptance cases, avoiding a dependency cycle that would prevent foundational work from completing.
10. **Astro owns one Worker deployment per environment.** Both production domains, permitted HTTP endpoints, and bundled static assets share the deployment. Host and representation gates precede relevant asset responses. Explicit adapter settings keep session KV and Cloudflare Images out of the required stack; local publishing operations retain their client execution boundary.
11. **Factory paths and interaction checks match the accepted architecture.** Web task artifacts now use apps/web. The legacy blanket human-interaction clause in agent bridge acceptance now follows the trusted provider's qualified unattended or approval-required policy. Task IDs, dependencies, planned states, and empty execution evidence are preserved. The iOS prompt uses the package's own schemas and conformance files.

## Open qualification work

The required unattended passkey profile has no validated production runtime in this package. Passless is a researched candidate whose upstream documentation marks agent mode experimental and not production-validated. The implementation factory must resolve this dependency early and retain the blocking gate until both requested profiles have real-provider evidence. Any change to the existing WebAuthn assurance/profile semantics requires a versioned decision and updated compatibility fixtures. HUMAN-AGENTS.md supplies the bounded experiment and current primary references.

Print typography, shaping, font licenses/versions, and supported browser/printer combinations require implementation evidence. A4/A3 folded proofs must meet the declared geometry tolerances. PDF and plotter exports require their separate file and physical checks before those capabilities are advertised. No existing test report is presented as that evidence.

## Review method and provenance

Independent review passes inspected the supplied folding reference, checked geometry/typesetting constraints, integrated machine contracts and factory traceability, examined human/agent passkey feasibility, and challenged the resulting print/API contracts. Findings above were incorporated into the specification and targeted checks.

The requested pstack plugin and its poteto, thermos and deslop modes were unavailable in this session: exposed-tool, enabled-skill and plugin discovery produced no usable pstack capability. This package makes no claim that those modes ran. The review described here was performed using the available independent research, contract inspection and adversarial-review workflow.

## Evidence interpretation

The package reports specification consistency, canonical/protocol reference behavior, schema/codec edges, integer print geometry, RSS policy, and signer-capability contract checks separately. All factory implementation tasks remain planned and all application acceptance cases remain not_run. Reports identify their inputs and exclude actual app/device execution. Final packaging records their exact counts in README.md and package-metadata.json.

# Primary references and design provenance

References checked on 21 November 2026. Product constraints and numerical budgets in this package are Manifest design decisions. Standards and official documentation support the named primitives and platform behavior. Dependency and browser versions must be pinned and recorded when implementation begins.

| ID | Primary source | Used for |
| --- | --- | --- |
| S01 | https://docs.astro.build/en/concepts/islands/ | Astro page shells and independently hydrated application surfaces |
| S02 | https://docs.astro.build/en/guides/integrations-guide/svelte/ | Official Svelte integration for the Studio island |
| S03 | https://www.w3.org/TR/webauthn-3/ | Browser credential creation/get, challenge binding, origin/RP rules, assertion data and signatures |
| S04 | https://www.rfc-editor.org/rfc/rfc8785.html | Canonical JSON property ordering and serialization |
| S05 | https://www.rfc-editor.org/rfc/rfc9162.html | Section 2.1 Merkle hash construction and inclusion proofs |
| S06 | https://www.rfc-editor.org/rfc/rfc4648.html | Base64url alphabet, canonical encoding, unused bits |
| S07 | https://is-agentic.com/methodology | Applicable checks, site-type lenses, evidence and score interpretation |
| S08 | https://is-agentic.com/docs | App declaration and public report integration documentation |
| S09 | https://is-agentic.com/scan/is-agentic.com/scan | A current public app report used to inspect concrete report shape and findings |
| S10 | https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist | Browser persistent-storage request behavior |
| S11 | https://github.com/ProseMirror/prosemirror-markdown | Official Markdown adapter README and migration notice |
| S12 | https://github.com/cure53/DOMPurify | Maintained sanitizer behavior and configuration cautions |
| S13 | https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment | Client-side fragment processing and HTTP boundary |
| S14 | https://playwright.dev/docs/test-assertions | Behavioral browser assertions and retrying assertion semantics |
| S15 | https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/ | Chromium virtual authenticators for integration tests |
| S16 | https://www.w3.org/TR/WCAG22/ | WCAG 2.2 accessibility criteria |
| S17 | https://developer.mozilla.org/en-US/docs/Web/API/Compression_Streams_API | Browser compression/decompression capability |
| S18 | https://parse5.js.org/ | Data-oriented HTML parsing and serialization |
| S19 | https://www.rfc-editor.org/rfc/rfc1952.html | Gzip framing and integrity fields |
| S20 | https://json-schema.org/draft/2020-12 | Machine contract vocabulary and validation model |
| S21 | https://developers.cloudflare.com/workers/static-assets/ | Static Worker assets, versioned deployment, and rollout/version-skew considerations |
| S22 | https://www.rssboard.org/rss-specification | RSS 2.0 channel/item fields and opaque item identifiers |
| S23 | https://www.rfc-editor.org/rfc/rfc5005.html | Feed paging, archiving, and application to RSS |
| S24 | https://www.rfc-editor.org/rfc/rfc4287.html | Atom feed and entry structure |
| S25 | https://developers.cloudflare.com/workers/platform/limits/ | Current request-URL limit affecting optional stateless RSS query transport |
| S26 | https://www.w3.org/TR/css-page-3/#page-size | A4/A3 physical dimensions, page boxes and sheet model; working-draft implementation support must be measured |
| S27 | https://www.w3.org/TR/css-values-3/#absolute-lengths | Physical unit relationships among inches, millimeters, points and CSS pixels |
| S28 | https://helpx.adobe.com/acrobat/desktop/print-documents/booklets-posters-banners/print-booklets.html | Booklet duplex/manual printing workflow and printer-specific handling |
| S29 | https://www.w3.org/TR/css-break-3/ | Fragmentation, break constraints, widows and orphans |
| S30 | https://helpx.adobe.com/photoshop/desktop/crop-resize-transform/resize-adjust-resolution/image-size-resolution-and-resampling.html | Pixel dimensions, print size, resolution and resampling limits |
| S31 | https://www.w3.org/TR/SVG2/ | SVG physical sizing, groups, paths and explicit restricted output profile |
| S32 | https://wiki.evilmadscientist.com/AxiDraw_Fonts | Plotter text outlines, pen-width effects and single-stroke lettering |
| S33 | https://usage.imagemagick.org/quantize/ | Palette-constrained quantization, error diffusion and ordered dithering concepts |
| S34 | https://www.axidraw.com/doc/py_api/ | Plotting paths, offline previews, timing/distance estimates and device assumptions |
| S35 | https://wiki.evilmadscientist.com/AxiDraw_Layer_Control | Pen/layer selection and driver-specific layer behavior |
| S36 | https://fidoalliance.org/fido-alliance-agentic-ai/ | Current status and scope of ongoing agentic authentication standards work |
| S37 | https://support.1password.com/1password-for-agents/ | Current supported-agent credential limits; passkeys excluded in the inspected integration |
| S38 | https://github.com/pando85/passless | Experimental local WebAuthn broker candidate, isolated agent namespace and explicit production-validation limitation |
| S39 | https://docs.astro.build/en/guides/integrations-guide/cloudflare/ | Astro Worker deployment, session: false, and explicit passthrough image service |
| S40 | https://docs.astro.build/en/guides/endpoints/ | Request-time Astro HTTP endpoints within the application deployment |
| S41 | https://developers.cloudflare.com/workers/configuration/routing/custom-domains/ | Multiple Custom Domains attached to one Worker |
| S42 | https://developers.cloudflare.com/workers/static-assets/routing/worker-script/ | Static-asset dispatch, run_worker_first, and request handling before asset responses |

The ProseMirror Markdown repository indicates that its maintained source moved to https://code.haverbeke.berlin/prosemirror/prosemirror-markdown. The moved host could not be fetched in this research environment. Kickoff must verify the current official source, license, releases, and package integrity before selecting exact dependency versions. No dependency version in this specification is claimed to be the latest.

is-agentic reports observe a public deployed surface at a time and can be cached. The app declaration selects the report's site-type view. Applicable check evidence and end-to-end behavior drive the Manifest gate. This package contains no scan or score for a deployed Manifest application.

Manifest adopts hash-linked records and versioned snapshots as design concepts. Its domain-separated identifiers and records are its own format. The referenced Merkle construction does not introduce a blockchain, public ledger, network resolver, IPFS CID, or guaranteed remote permanence.

The user-supplied foldwork.html was inspected as a behavioral reference for physical page imposition, crop fitting, guides and proof sheets. Its application code, styling, bundled libraries and artwork-import model were not incorporated. The mini-eight map in PRINT.md is a source-derived design input pending its required physical folding proof. Numerical type, PPI-warning, resource, and calibration thresholds are Manifest decisions. The plotter algorithm profile is a product definition built from the cited primitives; no manufacturer is claimed to have approved it.
