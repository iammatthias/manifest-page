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
