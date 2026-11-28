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
