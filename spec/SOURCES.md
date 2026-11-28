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
