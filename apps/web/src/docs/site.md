---
title: What the site serves
description: For developers and agents. The pages, their Markdown, llms.txt, the schemas, and what the server does not do.
path: /docs/site
---

The server sends the site's own pages and files. It stores short links, encrypted, and runs no operation.

## Pages

- The pages listed in [Documentation](/docs), and the home, about and contact pages.
- A publication's page at `/read`, and the print page at `/print`. Each reads the issue from the text after `#` in your browser.
- Short links at `/s/` and three words. The page fetches the encrypted link and opens it in your browser with the key after `#`.

## Pages as Markdown

Every documentation page also comes as Markdown. Send `Accept: text/markdown`:

```sh
curl -H "Accept: text/markdown" https://manifest.page/docs/links
```

Any other request gets HTML. Responses carry `Vary: Accept`.

## Files for programs

- [llms.txt](/llms.txt): the pages, grouped, with one line each.
- [sitemap.xml](/sitemap.xml) and [robots.txt](/robots.txt).
- [/docs/operations.json](/docs/operations.json): every operation, where it is offered, and where this build runs it.
- The [JSON schemas](#json-schemas) under `/schemas/`.

## JSON schemas

The site serves each file as `application/schema+json`. The files under `v2` describe the current link format and replace the matching definitions under `v1`.

### Format

- [v2/protocol.schema.json](/schemas/v2/protocol.schema.json): the link, the head, the proof, and the publication, edition and asset records.
- [protocol.schema.json](/schemas/v1/protocol.schema.json): the publisher, authority, document and source records, and the older format.
- [draft.schema.json](/schemas/v1/draft.schema.json): unsigned draft links and files.

### Operations

- [v2/api.schema.json](/schemas/v2/api.schema.json): the operations the current format replaces or adds, by name.
- [api.schema.json](/schemas/v1/api.schema.json): the request and result of every other operation.

### Local data and print

- [local-data.schema.json](/schemas/v1/local-data.schema.json): what Studio stores in the browser, except heads and issue lists.
- [print.schema.json](/schemas/v1/print.schema.json): print jobs.
- [print-export.schema.json](/schemas/v1/print-export.schema.json): the optional print exports.

## Methods and status codes

- Every page and file answers `GET` and `HEAD`. Other methods get `405` with `Allow: GET, HEAD`.
- Studio's `/usage` takes only `POST`, from Studio's own pages, and only what a passkey signed. It adds to the counts that [Privacy](/privacy) describes.
- The addresses under `/s/api/` serve Studio and the short-link pages. They are not a public API and can change.
- An unknown address gets a `404` page, as HTML or Markdown.

## What the server does not do

- It has no HTTP API for issues, no OAuth, no sign-up and no MCP server.
- It does not publish, sign, store drafts or decode links.
- It cannot open a short link, because it never gets the key.
- It cannot look up an issue by hash, title or publisher.

Fetching a link returns only the empty page that reads issues. To check a link, decode it on your device. See [Publish from the command line](/docs/agents).
