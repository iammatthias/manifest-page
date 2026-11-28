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
