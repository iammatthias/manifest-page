# One format (task/one-format)

## Step 0: the owner's tailnet preview, two origins (2026-11-22)

Evidence class: Chromium's virtual authenticator in headless Chromium, fresh profiles, driven by
`tests/e2e/hosts.ts` (`STUDIO_URL=... READER_URL=... bun tests/e2e/hosts.ts`). Nothing was stopped
or restarted.

**Result: the version 2 Studio at `https://<preview host>:8444/` publishes, but the
reader at `https://<preview host>/` refuses its links: "This edition was signed for
another site. Nothing is shown." (`WRONG_ORIGIN`).**

The cause is the serve layout, not the code. `tailscale serve status`:

| Tailnet origin | Local Worker | Its `.dev.vars` Studio origin |
| --- | --- | --- |
| `https://…ts.net` (443) | 8787, `main` | `:8443` |
| `https://…ts.net:8443` | 8787, `main` | `:8443` |
| `https://…ts.net:8444` | 8788, `v2preview` | `:8444` |

The 8788 Studio signs for origin `https://…ts.net:8444` and hands out links on `https://…ts.net`.
That reader is the 8787 Worker, whose profile says Studio is `:8443`, so it correctly refuses an
edition signed for `:8444`. A reader that accepted it would break the two-origin rule. The 8788
Worker's own reader has no tailnet address.

What passed:

- `:8444` Studio: gate, "Create a passkey", a draft, a publication, publish. The link is
  `https://…ts.net/read#v=2&…` (918 characters). The same link checked by that Studio's own verifier
  (`link.inspect`, profile origin `:8444`, RP ID `<preview host>`) is `valid: true`.
  So the cross-port origin is in the signed data and verifies against its own pair.
- `:8443` Studio with the `:443` reader (both the 8787 Worker): the whole journey passes. The reader
  says "Signature valid for publisher 0f04 74a0 7c5e." No console error or CSP violation. That build
  is still the older format, so this proves the two-port pairing, the RP ID shared across ports and
  the forwarded HTTPS scheme, on the older format.

Nothing to fix in code. Once this task lands, `main` publishes the new format, and the 8787 Worker
(`:443` with `:8443`) is the full pair after its next rebuild. To keep the 8788 Studio usable as
well, give it its own reader origin (for example `tailscale serve --https=8445 http://127.0.0.1:8788`
and `PREVIEW_READER_ORIGIN=https://…ts.net:8445` in that worktree's `.dev.vars`, then restart it).
That is the owner's call, so I did not change it.

Later the same day, after the change below: a new-format link signed by Studio on another port
verifies on the reader, locally. My Worker on 8851 served the reader, a Bun proxy on 8853 forwarded
to it with the original Host (as `tailscale serve` does), and a temporary `.dev.vars` named the two
origins. `hosts.ts` passed: "Signature valid for publisher a760 1751 d805.", no console error or CSP
violation. The proxy and `.dev.vars` were removed. Rerun on the tailnet once the 8787 Worker serves a
fresh build: `STUDIO_URL=https://<preview host>:8443 READER_URL=https://<preview host> bun tests/e2e/hosts.ts`.

## The change: one format

The owner: "Version 1 version 2, this doesn't matter. Nothing is live yet, so backwards compare does
not matter yet" (factory/amendments.md).

- Studio: `apps/web/src/studio/format.ts` is gone; every screen calls the new-format operations and
  opens its database with `studioMigrationsV2`. The "Version 2 test: not for real data" chip and the
  "Older format" chip are removed (an edition waiting for home's "Sign" looks like any unsigned one).
  The open-a-link dialog refuses an older link with "This link cannot bring a publication here. Ask
  the publisher for a new link." The restore dialog lists drafts and publications only (see below).
- Core: `Host.format` defaults to 2. Tests pinned to the spec fixtures pass `format: 1`.
- CLI: no `MANIFEST_PROTOCOL`, no stderr notice, no exit 6; every command speaks the new format.
- Docs: `/docs/operations.json`, `/docs/api` and `/docs/sdk` show the spec's catalog overlaid by
  `factory/protocol-v2/operations.json` (params from `factory/protocol-v2/api.schema.json`), and the Worker
  serves that overlay at `/schemas/v2/api.schema.json` and `/schemas/v2/protocol.schema.json`.
  `format.md` describes the new format; `docs.md`, `sdk.md`, `privacy.md`, `about.md`,
  `agents.md` and `llms.txt` say what is now true.
- Journeys: every script in the root `test:e2e` runs on the default build, plus `v2-identity`,
  `v2-reader`, `v2-studio` (on the shared Worker, no build) and `v2-bridge` (the older database and
  older links: the real older Studio of `a013ebc`, built once by `tests/e2e/workers.ts` into the
  temporary folder, then this checkout's `dist`, on `OLDER_PORT`, 8808 by default). `edition.ts`
  section 4 opens older links made by the engine. `custody.ts` verifies with the new-format
  inspector, so adding and retiring a passkey are verified on the new format, with large-blob devices.
- Harness: `withPasskey` and `copyPasskeys` make large-blob authenticators. `verifyAgain` puts a
  device back after a refused prompt: a large-blob virtual authenticator keeps refusing after
  `setUserVerified(true)` (a Chromium virtual-authenticator quirk; a re-added device works at once).

Open:

- The restore dialog cannot count editions: `project.import`'s summary is the spec's shape, whose
  `snapshots` a new backup leaves at 0. A `project.import` entry in the version 2 overlay with an
  edition count would bring it back.
- RSS has no setting in the new format (owner direction 2026-11-22, coverage MP-RSS-002 to 004).
