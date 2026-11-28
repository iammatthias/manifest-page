# The A3 sheet of several entries: what it needs

Status: not built. The owner, 2026-11-22: "Publication owners should be allowed to typeset multiple posts on an A3 sheet." An entry's own page prints on A4 only (`factory/amendments.md`, same date). This file lists what was found while testing print at `65732d1`, so the build starts from facts.

## What exists

- `@manifest/print` composes A3 for all three formats, and `@manifest/print-browser` has the `@page` rules for A3 portrait and landscape. `tests/e2e/print.ts` at `65732d1` printed an A3 mini and A3 pages to PDF at 420 × 297 mm and 297 × 420 mm. Its unit tests still cover A3 geometry.
- Nothing in a browser journey prints A3 after the A4 rule. The first A3 journey belongs to this work.
- The `print.*` operations still accept `paper: 'A3'` for one entry. Decide whether the SDK keeps that or follows the page.

## What is missing

1. **A place in Studio.** Studio has no print path. `/print` is on the reader's origin, takes one link fragment and verifies it with the reader's verifier. The print fonts are served to the reader's origin only, the service worker policy leaves them out of Studio, and `tests/e2e/print.ts` asserts Studio never loads them. Studio needs its own page, the fonts, and that assertion changed.
2. **A job of several entries.** A job, a recipe and every warning digest are bound to one edition: `EditionSource.binding` is one `editionHash` and one `documentHash`, `print.prepare` takes one `editionHash`, and the recipe schema is closed (`spec/schemas/print.schema.json`, MP-PRT-001, MP-PRT-019, MP-PRT-020). A sheet of several entries needs a new job and recipe shape that lists entries in order, and an amendments row for those three requirements.
3. **Verified sources without a link.** A link carries one entry. The sheet has to take the owner's entries from Studio's store and still check each one the way the reader does before composing (MP-PRT-001). An expired entry must be refused per entry, as `/print` refuses it today.
4. **Composition.** The typesetter flows one document after one cover. It needs a flow of several documents: a heading per entry, a decision on whether an entry may start mid-page, a colophon that names several editions, and a coverage map per entry so that no entry's text can be lost unnoticed.
5. **Capacity.** About 2,040 plain words did not fit an A3 mini at the default size (one page over). An A3 mini holds six body panels of 105 × 148.5 mm. The sheet needs a fit report per entry, not one "does not fit" for the whole.
6. **Images.** A photo is at most 1,024 px wide. Across an A3 page it prints at 100 ppi, and in an A3 booklet at 140 ppi, both under the 150 ppi line that turns Print off until acknowledged. Dots, dither and duotone are drawn at 2,400 px and stay above 200 ppi. An external image prints as its 64 px placeholder drawn as dots (DESIGN MP2 section on external images), with nothing on paper to say so.
7. **Who may use it.** "Publication owners" means the page sits behind Studio's lock and the publication's passkey. Printing needs no signature (MP-PRT-001); decide whether opening the sheet does.
8. **Proofs.** MP-PRT-028 asks for A3 sheets printed, cut and folded. None exists.
