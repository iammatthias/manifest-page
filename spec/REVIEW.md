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
