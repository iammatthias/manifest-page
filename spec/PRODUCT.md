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
