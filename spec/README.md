# manifest.page specification package

Version 1.1.1 · 21 November 2026 · Implementation baseline

Start with **PRD.md** for the complete combined specification. The component documents contain the same normative chapters in smaller files. **PRINT.md** defines required A4/A3 composition and browser printing. **HUMAN-AGENTS.md** defines agent-owned and approval-based publishing. **PRINT-EXPORT-EXTENSION.md** contains the optional PDF/plotter scope. **RSS-EXTENSION.md** fixes default-off syndication policy and documents optional local/stateless feed generation. **REVIEW.md** records material review corrections and open qualification evidence.

This complete factory package integrates the single Astro/Cloudflare Worker deployment into the source chapters, task seed, QA cases, and release gates. Both production domains and permitted Astro HTTP endpoints share one Worker per environment. Explicit session/image settings keep automatic KV and Cloudflare Images bindings out of the required stack. **IOS-QUICKSTART.md** contains the future native-client prompt and references the schemas and fixtures bundled here.

## Package inventory

| File or directory | Purpose |
| --- | --- |
| PRD.md | Complete product, protocol, API, data, content, drafts, A4/A3 printing, human/agent, QA/factory, export and RSS specification |
| OVERVIEW.md | Product direction, explicit decisions, artifact model, size policy, and delivery order |
| PRODUCT.md | User journeys and 57 product/accessibility acceptance requirements |
| DRAFTS.md | Local autosave, explicit unsigned draft links/files, preview/import, and trust boundaries |
| ARCHITECTURE.md | Astro/Svelte/ProseMirror composition, origins, hosting, operations, security, and agents |
| PROTOCOL.md | Canonical records, IDs, Merkle construction, authority, assertions, transport, and verification |
| CONTENT.md | Markdown/HTML policy, raster pipeline, exact branding tokens, and interactions |
| DATA.md | Mutable revisions, portable backup schemas, receipts, merge/conflict recovery, and migration |
| API.md and operations.json | 49 core local operation contracts, signer-policy metadata, and exact request/response schema references |
| HUMAN-AGENTS.md | Agent-owned registration/publishing, approval policies, provider qualification and parity |
| PRINT.md | Required A4/A3 composition, styles, crops, source coverage, imposition, proof and printing |
| PRINT-EXPORT-EXTENSION.md | Optional printer PDF and custom-palette dithered pen-plotter SVG |
| print-export.operations.json | Four capability-gated optional export operations |
| REVIEW.md | Material review corrections, method and unresolved implementation evidence |
| QA-FACTORY.md | Role assignments, handoffs, acceptance layers, device matrix, budgets, and release gates |
| AGENTS.md | Ready-to-copy repository instructions for the owner's implementation factory |
| IOS-QUICKSTART.md | Native iOS kickoff prompt v1.0.2, with local protocol/schema/fixture references and the final PRD checksum |
| requirements.json | 259 requirement definitions (245 core, 14 optional) with bidirectional task and acceptance traceability |
| tasks.json | 64 dependency-ordered task seeds (60 core, four optional), all planned |
| factory/ | Task/evidence/checkpoint schemas, routing/gate policy, and 39 not-run QA cases (35 core, four optional) |
| schemas/ | Strict protocol, local-data, unsigned-draft, signer-capability, print, optional export and operation JSON Schemas |
| policy.json | Exact shared limits, origins, content rules, and release budgets |
| conformance/ | Runnable cryptographic reference, canonical vectors, actual URL/files, negative fixtures |
| fixtures/ | Actual unsigned draft source, gzip file, and complete URL fixture |
| scripts/ | Contract/PRD generation, specification validation, draft/schema, print geometry, RSS, signer, and isolated factory-scope checks |
| specification-validation.json | Recorded specification consistency result |
| contract-edge-validation.json | Recorded unsigned-draft/schema/codec result |
| print-contract-validation.json | Recorded integer geometry and print/export schema result |
| rss-contract-validation.json | Recorded signed opt-in and default-off policy result |
| signer-contract-validation.json | Recorded actor/provider capability contract result |
| factory-scope-validation.json | Isolated negative checks for core/optional dependencies and provider-evidence gates |
| factory-task-preservation.json | Current task/check preservation against the previous full package, with named corrections and historical context |
| conformance/check-report.json | Recorded software-signature conformance result |
| SOURCES.md | Primary references and research limitations |

## Run the supplied checks

From this package directory with Python 3.10 or newer:

```sh
python3 -m pip install -r conformance/requirements.txt
python3 scripts/validate_spec.py --report specification-validation.json
python3 conformance/reference.py check
python3 scripts/check_contract_edges.py
python3 scripts/check_print_contracts.py
python3 scripts/check_rss_contracts.py
python3 scripts/check_signer_contracts.py
python3 scripts/check_factory_scopes.py
python3 conformance/reference.py verify conformance/fixtures/valid.manifest
```

The final packaging run passed 5,503 specification checks, 121 protocol/cryptographic reference checks, 40 unsigned-draft/schema/codec checks, 158 print contract/geometry checks, 38 RSS policy checks, and 43 signer-capability checks. Five isolated mutation probes verified core/optional gate isolation and the required real-provider evidence rules. All 26 original canonical fixture/vector files remain byte-identical. The cryptographic fixtures use explicitly public software test keys. The reference returns contentPolicyValidated false and realPasskeyCeremonyValidated false; application rendering, actual passkeys, persistence, and real-device QA are separate implementation obligations.

No product task is marked implemented. All application acceptance cases remain not_run with empty evidence. The complete URLs in fixtures carry synthetic test content. They are encoding artifacts and do not assert that a live Manifest application is deployed at the target domain.

## Regeneration

```sh
python3 scripts/build_contracts.py
python3 scripts/build_prd.py
python3 scripts/check_contract_edges.py --generate
python3 scripts/validate_spec.py --refresh-index --report specification-validation.json
```

The first command regenerates operation/local-data/draft/print/export schemas and both operation catalogs. The PRD builder also refreshes the checksum binding in IOS-QUICKSTART.md. The protocol schema and cryptographic vectors are generated by conformance/reference.py; follow its README when changing that contract and keep schemas/protocol.schema.json byte-identical to conformance/protocol.schema.json. The traceability refresher protects execution evidence and refuses to reset a live completed-work record. After regeneration, rerun the applicable checks above and refresh the report counts and checksum inventory before packaging.

## Factory bootstrap

Import tasks.json as the immutable initial task seed into the factory's runtime task store. Keep runtime lease, commit, review, and evidence records separate from this package baseline. The factory validates those live records with factory/task.schema.json and the corresponding evidence/checkpoint schemas. The specification checker validates the supplied planning package; it is not a running swarm scheduler.

Resolve the user's routing labels to actual available endpoints: Fable advisor, Opus coordinator, Sonnet/Haiku bounded swarms, and independent Codex review plus separate Codex implementation capacity. Record actual model/run IDs. Begin with G0 and the contract tasks, assign disjoint write ownership, and integrate by dependency. Task-local tests belong to each bounded task. acceptance_case_ids identify its contribution to larger journeys, which execute at their assigned integration/release gates.

The 64 task seeds describe the current web/core factory. IOS-QUICKSTART.md provides the subsequent native-client kickoff and its implementation slices; native implementation and device evidence remain future work. Its inclusion does not mark native features complete or expand the web core gates implicitly.

## Contract ownership and conflicts

PROTOCOL.md owns wire identities, proofs, and verification semantics. CONTENT.md owns Markdown/HTML/branding behavior. DATA.md owns local state and backup semantics. DRAFTS.md owns unsigned transfers. PRINT.md owns measured composition and physical output; PRINT-EXPORT-EXTENSION.md owns the optional file profiles. HUMAN-AGENTS.md owns actor/provider/approval parity and its qualification gates. RSS-EXTENSION.md owns the required consent policy. API.md and JSON Schemas own the serialized operation boundary. PRODUCT.md owns user-visible acceptance. policy.json centralizes repeated numeric limits. QA-FACTORY.md and factory policy define evidence and gates.

These sources must agree. A discrepancy is a specification defect requiring a versioned correction and affected verification; an agent must not silently choose an easier rule. The combined PRD is generated from those components. Optional RSS generation/hosting, PDF/plotter exports and future native adapters have separately defined activation and completion scopes. Core default-off RSS policy and both human/agent credential profiles are required.

## Preservation and integrity

SHA256SUMS inventories the packaged files. The archive contains the complete specification and executable reference tools. Project samples and signature fixtures contain synthetic data only. Production dependency versions, platform owners, build commands, and current external scan evidence are established by the implementation factory at kickoff.

## Baseline versioning

This is specification revision 1.1.1 for the unimplemented v1 product/protocol baseline. It carries the accepted one-Astro/one-Worker deployment through the full factory and adds the bundled iOS prompt. Web task paths now share apps/web, and provider interaction checks follow the existing unattended/approval policy. Signed records, API version 1, schemas, and canonical fixtures retain their prior bytes. The optional RSS field preserves the supplied older canonical fixtures and treats absence as disabled. This package makes no claim that an already deployed strict decoder accepts a newly expanded contract. Once a wire version ships, incompatible field or assurance changes require explicit versioning and compatibility evidence.
