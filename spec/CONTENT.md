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
