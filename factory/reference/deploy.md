# Deploying manifest.page to Cloudflare

One Worker per environment serves the reader and Studio. Staging and production are both live. `factory/trail.md` lists every deploy with its version and commit.

Ask the owner before each production deploy. Staging needs no question. `AGENTS.md` says which checks each one waits for.

| Script | What it does |
| --- | --- |
| `factory/deploy-preflight.sh <staging\|production>` | Builds that environment in a clean clone and checks its Worker name, hosts, bindings and secrets |
| `factory/deploy-rehearse.sh <port>` | Serves that build on `https://127.0.0.1:<port>` under its real host names |
| `factory/deploy-check.sh <reader origin> <Studio origin>` | Checks hosts, routes, methods and headers. It is read-only |
| `tests/e2e/hosts.ts` | Makes a passkey, publishes, and opens the link on the other host. Takes `STUDIO_URL` and `READER_URL` |

## Deploy

```sh
# 1. A clean clone of the commit. Never deploy from the main checkout.
git clone --branch main https://github.com/iammatthias/manifest-page.git "$TMPDIR/manifest-release"
cd "$TMPDIR/manifest-release" && bun install --frozen-lockfile

# 2. Build and check. For production, write production here and use the production hosts in step 4.
factory/deploy-preflight.sh staging
BUILD=$(bun -e "console.log(require('./apps/web/dist/server/deployment-record.json').buildId)")

# 3. Deploy the build. Check that the printed Worker name is the one you meant.
(cd apps/web && bunx wrangler deploy --strict --message "staging <commit>")

# 4. Check what is live.
EXPECT_BUILD_ID=$BUILD factory/deploy-check.sh https://staging.manifest.page https://studio.staging.manifest.page
STUDIO_URL=https://studio.staging.manifest.page READER_URL=https://staging.manifest.page CHROME_PATH=... bun tests/e2e/hosts.ts
```

Then add a row to `factory/trail.md` with the version, the commit and the build id.

- Never pass `--env` to `wrangler deploy`. Wrangler deploys whatever was built last, and the preflight checks which build that is.
- Staging is behind Cloudflare Access. The checks need its service token, read from 1Password when they run.
- For production, compare `dig +short MX manifest.page` and `dig +short TXT manifest.page` before and after. A deploy must not change the email records.
- Staging and production builds of one commit share a build id. The Worker name and the origins in the `deploy-check.sh` output tell them apart.
- Workers Logs are off in every environment, and turning them on is the owner's decision. To watch a live error, run `wrangler tail --name <worker>`.

To run step 4 before you deploy, serve the build locally under its real host names. Stop the server by its PID afterward.

```sh
factory/deploy-rehearse.sh 8990 & REHEARSAL=$!
CONNECT_TO=127.0.0.1:8990 EXPECT_BUILD_ID=$BUILD factory/deploy-check.sh https://staging.manifest.page https://studio.staging.manifest.page
kill $REHEARSAL
```

## Roll back

```sh
(cd apps/web && bunx wrangler versions list --name manifest-page)
(cd apps/web && bunx wrangler rollback <version id> --name manifest-page --message "<reason>" --yes)
```

Then run `deploy-check.sh` again. A rollback returns the code and the static files together. It does not change domains or databases. Drafts stay, because they belong to the origin and not to the version. It reaches the 100 most recent versions.

## Databases, secrets and limiters

The build and the preflight refuse any binding or secret that is not in this table.

| | Usage counts (DESIGN 30) | Short links (DESIGN 34) |
| --- | --- | --- |
| D1 binding | `USAGE` | `SHORT` |
| Staging database | `manifest-usage-staging` | `manifest-short-staging` |
| Production database | `manifest-usage` | `manifest-short` |
| Secret | `USAGE_HASH_KEY` | `SHORT_NONCE_KEY` |
| Limiters | `USAGE_LIMIT` | `SHORT_LIMIT_WRITE`, `SHORT_LIMIT_READ` |
| Staging limiter ids | 4202 | 4212, 4222 |
| Production limiter ids | 4203 | 4213, 4223 |
| Also | | The variable `SHORT_LINK_ADMINS` and a daily Cron Trigger, `17 4 * * *` |

- There are no migrations. The Worker creates its tables on the first request that needs them.
- Each environment has its own secrets, kept in the password manager. Never put one in the repository or in `apps/web/.dev.vars`.
- Never change `USAGE_HASH_KEY`. Every passkey and publication would count again.
- Changing `SHORT_NONCE_KEY` only voids the one-time codes of the last five minutes. Without it the server refuses every short-link write, and reads still work.
- `SHORT_LINK_ADMINS` is public. It holds each admin's publisher ID and public keys. To add or remove an admin, edit `wrangler.jsonc` and deploy.
- To read the usage counts, run `bun factory/usage-report.ts staging` or `production`.

Production has no short-link database or secret until the owner approves the first release with short links. That deploy needs both first:

```sh
(cd apps/web && bunx wrangler d1 create manifest-short)
(cd apps/web && bunx wrangler secret put SHORT_NONCE_KEY --name manifest-page)
```

## What can never change

| Fact | Value | Where the code fixes it |
| --- | --- | --- |
| Reader origin | `https://manifest.page` | `apps/web/src/surfaces.ts` (`PRODUCTION`), `packages/protocol/src/limits.ts` (`ORIGINS.reader`) |
| Studio origin | `https://studio.manifest.page` | `surfaces.ts`, `limits.ts` (`ORIGINS.studio`), `packages/cli/src/store.ts` |
| Passkey RP ID | `studio.manifest.page` | `surfaces.ts` (`rpIdFor`), `limits.ts` (`ORIGINS.rpId`), `store.ts` |
| Worker names | `manifest-page`, `manifest-page-staging` | `apps/web/wrangler.jsonc` |

How the Worker tells the hosts apart. `apps/web/src/worker.ts` runs before every static file (`assets.run_worker_first`). It builds a host profile from `MANIFEST_ENV` and calls `surfaceForUrl`, which needs the exact scheme, no port and the exact host name. The production profile is a constant: it ignores `READER_HOST`, `STUDIO_HOST`, the preview origins and every forwarded header. Any other host gets a plain 404, versioned files and the service worker included. The middleware then refuses a route of the other surface.

- A passkey is created with `rp.id` set to the RP ID (`apps/web/src/studio/credentials.ts`, `apps/web/src/studio/passkey.ts`). The authenticator stores it. The browser offers that passkey only on `studio.manifest.page`.
- Every signature is a WebAuthn assertion. Its `authenticatorData` carries the SHA-256 of the RP ID and its `clientDataJSON` carries the Studio origin. Both travel inside the link.
- The reader checks both against the profile the page hands it: `data-studio-origin` and `data-rp-id` in `apps/web/src/pages/read.astro` and `print.astro`. A link signed on staging or on a preview does not verify on production, and the other way round.
- A share link is `<reader origin>/read#...` (`packages/protocol/src/codec.ts`). The host of the link is not signed. The issue is in the fragment, which never reaches the Worker.
- The link format's compression dictionary contains the Studio origin and the RP ID (`packages/protocol/src/v2/dictionary.ts`).

These hold for as long as old links and passkeys should work:

1. **The RP ID.** A passkey cannot move to another one. Every writer would lose the ability to sign as the same publisher.
2. **The Studio origin.** Every published issue names it, and every draft is stored under it.
3. **`https://manifest.page/read`.** Every shared link points there. Its path, the formats it decodes and the dictionary must keep working.
4. **HTTPS on both hosts** for one year after each visit, because of the `Strict-Transport-Security` header. `includeSubDomains` would bind every other name in the zone and `preload` cannot be taken back, so the owner decides on both.

Renaming a staging host strands its test passkeys in the same way.

## Domains

Each host name is a Custom Domain of its Worker, set in `wrangler.jsonc`. Cloudflare makes its DNS record and its certificate. `www.manifest.page` has no record. If a deploy refuses a name, find the DNS record that blocks it and ask the owner before you remove it.
