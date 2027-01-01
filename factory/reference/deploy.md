# Deploying manifest.page to Cloudflare

One Worker per environment serves both surfaces: the reader and Studio. This file is the procedure, the release checklist, and the facts a first deploy makes permanent. Nothing in it has been run against the Cloudflare account. Every local step was run in a clean clone at commit `97dc84d` on 2026-11-23, and the results are in section 9. `main` moves; run them again at the tag.

Three scripts do the checking, so the same instrument reads the rehearsal, staging and production:

| Script | What it does | Needs a login |
| --- | --- | --- |
| `factory/deploy-preflight.sh <staging\|production>` | Builds that environment in a clean clone and checks the result is the thing to deploy | No |
| `factory/deploy-rehearse.sh <port>` | Serves that build on `https://127.0.0.1:<port>` under its real host names | No |
| `factory/deploy-check.sh <reader origin> <Studio origin>` | Host, route, method and header matrix. Read-only | No |

## 1. What the first deploy makes permanent

| Fact | Value | Where the code fixes it |
| --- | --- | --- |
| Reader origin | `https://manifest.page` | `apps/web/src/surfaces.ts` (`PRODUCTION`), `packages/protocol/src/limits.ts` (`ORIGINS.reader`) |
| Studio origin | `https://studio.manifest.page` | `surfaces.ts`, `limits.ts` (`ORIGINS.studio`), `packages/cli/src/store.ts` |
| Passkey RP ID | `studio.manifest.page` | `surfaces.ts` (`rpIdFor`), `limits.ts` (`ORIGINS.rpId`), `store.ts` |
| Worker names | `manifest-page`, `manifest-page-staging` | `apps/web/wrangler.jsonc` |

How the Worker tells the hosts apart. `apps/web/src/worker.ts` runs before every static file (`assets.run_worker_first`). It builds a host profile from `MANIFEST_ENV` and calls `surfaceForUrl`, which needs the exact scheme, no port and the exact host name. The production profile is a constant: it ignores `READER_HOST`, `STUDIO_HOST`, the preview origins and every forwarded header. Any other host gets a plain 404, versioned files and the service worker included. The middleware then refuses a route of the other surface.

Where each value is bound.

- A passkey is created with `rp.id` set to the RP ID (`apps/web/src/studio/credentials.ts`, `apps/web/src/studio/passkey.ts`). The authenticator stores it. The browser offers that passkey only on `studio.manifest.page`.
- Every signature is a WebAuthn assertion. Its `authenticatorData` carries the SHA-256 of the RP ID and its `clientDataJSON` carries the Studio origin. Both travel inside the link.
- The reader checks both against the profile the page hands it: `data-studio-origin` and `data-rp-id` in `apps/web/src/pages/read.astro` and `print.astro`. A link signed on staging or on a preview does not verify on production, and the other way round.
- A share link is `<reader origin>/read#...` (`packages/protocol/src/codec.ts`). The host of the link is not signed. The entry lives in the fragment, which never reaches the Worker.
- The link format's compression dictionary contains the Studio origin and the RP ID (`packages/protocol/src/v2/dictionary.ts`).

What cannot change after the first real passkey exists.

1. The RP ID `studio.manifest.page`. A passkey cannot be moved to another RP ID. Change it and every writer loses the ability to sign as the same publisher.
2. The Studio origin. Every published entry names it. A reader on a new origin profile would refuse every old link unless the protocol gained a second profile (MP-ARC-005 calls that a new protocol profile and a migration decision).
3. The Studio origin again, as storage. Drafts, publications and the publisher record are in IndexedDB under `https://studio.manifest.page`. Another origin starts empty.
4. `https://manifest.page/read`. Every link already shared points there. The path, the fragment formats it decodes and the dictionary must keep working for as long as old links should open.
5. HTTPS on both hosts for one year from each visit (`Strict-Transport-Security: max-age=31536000`).

The same holds for staging with `staging.manifest.page` and `studio.staging.manifest.page`: once a staging passkey exists, renaming the staging hosts strands it. Staging passkeys are test data, so that costs little, but decide the staging names before the first staging passkey.

Where a preview or localhost origin could leak into production, and what stops it.

| Path | State |
| --- | --- |
| `PREVIEW_READER_ORIGIN`, `PREVIEW_STUDIO_ORIGIN` variables | Read only when `MANIFEST_ENV` is `local`. Both are empty strings in the staging and production configuration. `tests/unit/surfaces.test.ts` covers production ignoring them |
| `X-Forwarded-Proto` | Read only when a preview origin is set, so only locally |
| `apps/web/.dev.vars` (holds the owner's tailnet origins) | A build copies it to `dist/server/.dev.vars`. Measured with a canary file: the copy is not uploaded as a variable and is not a static file, but it sits beside the Worker. The preflight refuses a checkout that has the file |
| Deploying the wrong build | `wrangler deploy` follows `apps/web/.wrangler/deploy/config.json` to whatever was built last. In the shared checkout that is the local profile, named `manifest-page-local`. `CLOUDFLARE_ENV` at deploy time "will have no effect" on a built configuration (Cloudflare's Vite plugin reference); what `--env` does to one is not documented, so never pass it. The preflight checks the built Worker name and environment |
| `staging` host names | Staging trusts `READER_HOST` and `STUDIO_HOST`. A wrong value there changes the staging hosts. Production cannot be changed this way |
| The CLI guide | `/docs/cli` names `manifest.localhost` on purpose, as the address of a local profile. It is the only development address in the build |

## 2. Custom domains, not routes

Both host names attach to the Worker as Custom Domains (`"custom_domain": true` in `wrangler.jsonc`). The spec requires it (ARCHITECTURE.md section 6) and the documentation agrees:

- "Custom Domains are recommended if you want to connect your Worker to the Internet ... within a Cloudflare zone where the Worker is the origin." A route is for a Worker that sits in front of another server, and needs "a DNS record set up for the domain or subdomain proxied by Cloudflare" that someone creates by hand. This Worker is the origin and there is no other server. ([Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/), [Routes](https://developers.cloudflare.com/workers/configuration/routing/routes/))
- A Custom Domain creates its own DNS record and its own certificate: "Creating a Custom Domain will also generate an Advanced Certificate on your target zone for your target hostname." That settles `studio.staging.manifest.page`. Universal SSL covers only `manifest.page` and `*.manifest.page`, and the same page says the Custom Domain's certificate "covers it instead", with no Advanced Certificate Manager purchase. So the staging names stay as they are. If the certificate for `studio.staging.manifest.page` has still not been issued 30 minutes after the staging deploy, stop and rename staging Studio to `staging-studio.manifest.page` in `wrangler.jsonc`, `packages/cli/src/store.ts` and their tests before any staging passkey is made.
- "You can add multiple Custom Domains." The documentation does not say in so many words that the zone apex may be one. Staging does not test the apex, so the production deploy is the first time it is tried.
- "You cannot create a Custom Domain on a hostname with an existing CNAME DNS record or on a zone you do not own." The zone holds only email records since the cleanup on 2026-11-23 (`factory/trail.md`), so nothing should block the four names. If the deploy refuses a name, do not override: list the DNS records, find the exact record, and ask the owner whether it may go. In a terminal Wrangler asks before it replaces a record. What it does without a terminal is not documented, so run the deploy with `--strict` and read the output before answering any prompt.
- Deleting a Custom Domain later leaves its certificate behind. Remove it by hand if a name is abandoned.

`www.manifest.page` has no record now and should stay that way for the first release. No link or passkey uses it, the Worker refuses it, and a redirect would need its own DNS record and a zone redirect rule. Add that later if people type it. It is the owner's call.

Plain HTTP. The Worker answers `http://` on its two hosts with a 308 to the same address over `https://`, so the zone's "Always Use HTTPS" setting is not needed. Whether Cloudflare passes plain HTTP to a Worker on a Custom Domain is not stated in the documentation. `deploy-check.sh` asks over plain HTTP on staging and accepts a 301 from the edge or a 308 from the Worker.

## 3. Who does what

Needs the owner:

- `wrangler login` in a browser. Done on 2026-11-23.
- Any DNS record that blocks a Custom Domain, and anything in the account that is not this project's.
- A real passkey on staging in Safari on an iPhone and in Chrome, before production. Every passkey so far is Chromium's virtual authenticator. This is G4 evidence and no script can produce it.
- The go for production once staging is green, if the standing authorization of 2026-11-23 is not meant to cover it without a further word.
- Optional settings listed in section 8: Workers Logs, `includeSubDomains` or preload for HSTS, `www`.

The coordinator can run everything else: the builds, the preflight, the inventory, both deploys, the checks, the rollback drill and the records.

## 4. Before touching the account

```sh
# 4.1 A clean clone of the commit to release. Never deploy from the shared checkout.
git clone --branch main git@github.com:<owner>/manifest-page.git /tmp/manifest-release   # or clone the local path
cd /tmp/manifest-release && git checkout <tag> && bun install --frozen-lockfile

# 4.2 The checks of section 7 are green at this commit.

# 4.3 Who am I, and which account.
cd apps/web && bunx wrangler whoami
```

Expect account `ea8e8dd71ce896c57be1f426dae21195`. If `whoami` lists more than one account, export `CLOUDFLARE_ACCOUNT_ID` with that id for every later command.

Inventory, all read-only. Save the output: it is the "before" half of the G6 record. The API calls can go through the coordinator's Cloudflare API connection or `curl` with a token that has Workers Scripts Read and DNS Read.

```sh
A=ea8e8dd71ce896c57be1f426dae21195; Z=b47b581ab1b934ed7a8df8f57ed6d006
GET /accounts/$A/workers/scripts                      # every Worker in the account
GET /accounts/$A/workers/domains?zone_name=manifest.page   # Custom Domains on the zone
GET /zones/$Z/dns_records?per_page=200                # every DNS record
(cd apps/web && bunx wrangler pages project list)
(cd apps/web && bunx wrangler kv namespace list; bunx wrangler d1 list; bunx wrangler r2 bucket list)
dig +short MX manifest.page; dig +short TXT manifest.page
```

What this deploy must not replace. Stop and ask the owner if any of these is not as described.

- A Worker already named `manifest-page` or `manifest-page-staging`. None existed on 2026-11-23. A deploy to an existing name overwrites its code, variables and domains.
- A Custom Domain or a DNS record for `manifest.page`, `studio`, `staging` or `studio.staging`. None existed after the cleanup.
- The email records: three MX, DKIM and SPF, with Email Routing enabled. A Custom Domain on the apex should add its own record and leave MX and TXT alone. That is inferred, not documented, and staging never tries the apex, so this comparison is the check. Compare `dig MX` and `dig TXT` before and after each deploy.
- The KV and R2 lists. They must be the same after the deploy as before. This Worker has no such binding.
- The D1 list. The only difference a deploy may make is two databases per environment: `manifest-usage-staging` and `manifest-short-staging`, `manifest-usage` and `manifest-short` (sections 4.1 and 4.2). Any other change is a stop.

### 4.1 The usage database, its limiter and its secret

Each environment binds one D1 database as `USAGE` and one rate limiter as `USAGE_LIMIT`, and needs one secret, `USAGE_HASH_KEY` (`factory/amendments.md` 2026-11-23, `factory/protocol-v2/DESIGN.md` section 30). The database holds the counters and the hashed rows that stop a count being made twice. The build refuses any other binding and any other secret name.

- `USAGE_HASH_KEY` keys the hashes. Make one value per environment and keep it in the password manager. Never write it in the repository, in `wrangler.jsonc` or in `apps/web/.dev.vars` of a release clone (the preflight refuses that file).

```sh
openssl rand -base64 32    # one value for staging, another for production
```

- `wrangler.jsonc` lists the name under `secrets.required`, so `wrangler deploy` refuses to deploy while it is not set. A Worker that does not exist cannot take `wrangler secret put`, so the first deploy of each environment passes the value in a file outside the repository, holding the one line `USAGE_HASH_KEY=<value>`, and the file is deleted afterwards. Later deploys keep the secret.

```sh
(cd apps/web && bunx wrangler deploy --strict --secrets-file /path/outside/the/repository/usage-secret.env --message "staging <commit>")   # first deploy only
(cd apps/web && bunx wrangler secret put USAGE_HASH_KEY --name manifest-page-staging)                                                   # to set it again later
```

- Changing the value orphans every hashed row: each passkey and publication counts once more. Do not rotate it without resetting the tables.
- A Worker without the secret, as under `wrangler dev` in a checkout, answers every report as usual and counts nothing.

- `wrangler.jsonc` names each database and gives no id. Wrangler 4.45 and later creates a database that does not exist on the first `wrangler deploy` and links it to the Worker (automatic provisioning, an open beta). That has not been run against this account, and not with the generated `dist/server/wrangler.json`.
- If the deploy asks for an id or fails on the binding, create the database and add the id it prints as `"database_id"` beside `"database_name"` in `apps/web/wrangler.jsonc`. The build guard accepts that member.

```sh
(cd apps/web && bunx wrangler d1 create manifest-usage-staging)
(cd apps/web && bunx wrangler d1 create manifest-usage)
```

- There is no migration. The endpoint creates its three tables on its first report.
- The limiter needs nothing created. Its `namespace_id` is a number this account chooses: 4202 for staging and 4203 for production. Check that no other Worker in the account uses them.
- Read the counts with `bun factory/usage-report.ts staging` or `production`. It runs one SELECT.

### 4.2 Short links: their database, limiters, secret, admins and cron

Each environment also binds a D1 database as `SHORT`, two rate limiters `SHORT_LIMIT_WRITE` (20 a minute) and `SHORT_LIMIT_READ` (60 a minute), the secret `SHORT_NONCE_KEY`, the variable `SHORT_LINK_ADMINS` and one daily Cron Trigger (`factory/amendments.md` 2026-12-31, `factory/protocol-v2/DESIGN.md` section 34). Production waits for the owner's go, as does creating `manifest-short` and its secret.

- The database follows 4.1: named in `wrangler.jsonc` with no id, created on the first deploy or by hand. There is no migration; the Worker creates its six tables on the first short-link request.

```sh
(cd apps/web && bunx wrangler d1 create manifest-short-staging)
(cd apps/web && bunx wrangler d1 create manifest-short)
```

- `SHORT_NONCE_KEY` signs the one-time nonces of short-link writes. One value per environment, kept in the password manager, set like `USAGE_HASH_KEY` (a secrets file on the first deploy, `wrangler secret put SHORT_NONCE_KEY --name <worker>` later). Changing it only voids nonces issued in the last five minutes. Without it every write is refused; reads still work.
- The limiters' namespace ids are 4212 and 4222 for staging, 4213 and 4223 for production. Check that no other Worker in the account uses them.
- `SHORT_LINK_ADMINS` is public: each admin's publisher ID and public keys, already in `wrangler.jsonc`. An admin is added or removed by editing it and deploying. A malformed value refuses every admin op and no writer op.
- The Cron Trigger (`17 4 * * *`) tombstones expired short links. `wrangler deploy` registers it; nothing else is needed.

## 5. Staging

```sh
cd /tmp/manifest-release

# 5.1 Build and check. Ends with "PASS staging build of <commit> is ready to deploy".
factory/deploy-preflight.sh staging
BUILD=$(bun -e "console.log(require('./apps/web/dist/server/deployment-record.json').buildId)")

# 5.2 Rehearse the same build locally under the staging names. Stop the server by its PID after.
wait_ready() { for _ in $(seq 1 60); do curl -sk -o /dev/null https://127.0.0.1:8990/ && return; sleep 1; done; echo "the rehearsal did not start"; return 1; }
factory/deploy-rehearse.sh 8990 & REHEARSAL=$!
wait_ready && CONNECT_TO=127.0.0.1:8990 EXPECT_BUILD_ID=$BUILD factory/deploy-check.sh https://staging.manifest.page https://studio.staging.manifest.page
kill $REHEARSAL

# 5.3 Deploy. This is the first command that changes the account. The first deploy adds --secrets-file (section 4.1).
(cd apps/web && bunx wrangler deploy --strict --message "staging <commit>")
```

The deploy prints the Worker name, the two custom domains and a version id. Check that the name is `manifest-page-staging` before anything else. Record the version id.

```sh
# 5.4 The certificates take a few minutes. Wait until both answer, 30 minutes at most (section 2 says what to do then).
wait_live() { for _ in $(seq 1 90); do curl -sf -o /dev/null "$1/" && curl -sf -o /dev/null "$2/" && return; sleep 20; done; echo "not live after 30 minutes"; return 1; }
wait_live https://staging.manifest.page https://studio.staging.manifest.page

# 5.5 Hosts, routes, methods and headers on the real deployment, with the build id.
EXPECT_BUILD_ID=$BUILD factory/deploy-check.sh https://staging.manifest.page https://studio.staging.manifest.page

# 5.6 The passkey journey across the two origins (virtual authenticator, fresh browser profile).
STUDIO_URL=https://studio.staging.manifest.page READER_URL=https://staging.manifest.page \
  CHROME_PATH=... bun tests/e2e/hosts.ts

# 5.7 What was deployed. Wrangler runs from apps/web so it is the pinned version.
(cd apps/web && bunx wrangler deployments status --name manifest-page-staging)
(cd apps/web && bunx wrangler versions view <version id> --name manifest-page-staging --json)
GET /accounts/$A/workers/scripts/manifest-page-staging/settings    # bindings: only USAGE (D1), USAGE_LIMIT (rate limit), ASSETS, the five variables and the secret USAGE_HASH_KEY; observability off
GET /accounts/$A/workers/domains?zone_name=manifest.page           # the two staging names, this Worker
```

Then repeat the inventory of section 4 and compare. The only differences are the Worker, its two domains, their DNS records, their certificates and the D1 database `manifest-usage-staging`.

`deploy-check.sh` sends only refused requests to `/usage`. Studio does not report yet, so no count arrives from a publish. `BASE_PORT=<port> bun tests/e2e/usage-worker.ts` sends reports signed by a software key to a local Worker; it is not for staging or production, where its counts would stay.

Journeys that take a URL. `tests/e2e/hosts.ts` is the one built for it: it reads `STUDIO_URL` and `READER_URL`, makes a passkey, publishes and reads the link on the other origin. Most other journeys import the same two values from `tests/e2e/studio.ts`, but they have only run against `manifest.localhost` and some build their own Worker (`offline.ts`, `update.ts`). Treat any of them against staging as untried. `tests/e2e/worker-gate.test.ts`, `public.test.ts` and `service-worker-headers.test.ts` take only `BASE_PORT`; `deploy-check.sh` is their counterpart for a deployed pair of origins.

Look at staging as a person as well: Studio shows "Test build", `/probe` exists, the reader opens a link made there, and the page works after the network is turned off (visit `/read` or Studio once first; the home page and the documents do not register the service worker).

The owner's real-device checks happen here (section 3).

### One practised rollback

Do this on staging before production, once.

```sh
# A second build of the same commit with a build id that is easy to recognise.
MANIFEST_BUILD_ID=rollback-drill factory/deploy-preflight.sh staging
(cd apps/web && bunx wrangler deploy --strict --message "rollback drill")
EXPECT_BUILD_ID=rollback-drill factory/deploy-check.sh https://staging.manifest.page https://studio.staging.manifest.page

# Back to the first version. --message and --yes skip the prompts.
(cd apps/web && bunx wrangler versions list --name manifest-page-staging)
(cd apps/web && bunx wrangler rollback <first version id> --name manifest-page-staging --message "rollback drill: back to <commit>" --yes)
EXPECT_BUILD_ID=$BUILD factory/deploy-check.sh https://staging.manifest.page https://studio.staging.manifest.page
(cd apps/web && bunx wrangler deployments status --name manifest-page-staging)
```

The build id lives in `sw.js`, which is a static file, so the last check passing shows that code and static files went back together ("Your Worker code, configuration, and static assets belong to a Worker version"). Open Studio in a browser that loaded the drill build and confirm the drafts are still there: local data belongs to the origin, not to the version. Limits: a rollback reaches the 100 most recent versions, and "pages loaded before rollback can still request the newer version's assets". The service worker keeps the previous version's files for that case.

`wrangler rollback` changes which version serves. It does not change domains. To take a deployment off the air entirely, delete the Worker's custom domains in the dashboard; the Worker and its versions remain.

## 6. Production

Only after staging is green, the rollback has been practised, and the gates of section 7 are recorded.

```sh
cd /tmp/manifest-release

# 6.1 Build production from the same commit and check it.
factory/deploy-preflight.sh production
BUILD=$(bun -e "console.log(require('./apps/web/dist/server/deployment-record.json').buildId)")

# 6.2 Rehearse under the production names, with the passkey journey on the production RP ID.
factory/deploy-rehearse.sh 8990 & REHEARSAL=$!
wait_ready && CONNECT_TO=127.0.0.1:8990 EXPECT_BUILD_ID=$BUILD factory/deploy-check.sh https://manifest.page https://studio.manifest.page
CHROME_ARGS=$'--host-resolver-rules=MAP manifest.page:443 127.0.0.1:8990, MAP studio.manifest.page:443 127.0.0.1:8990\n--ignore-certificate-errors' \
  STUDIO_URL=https://studio.manifest.page READER_URL=https://manifest.page CHROME_PATH=... bun tests/e2e/hosts.ts
kill $REHEARSAL

# 6.3 Email before.
dig +short MX manifest.page; dig +short TXT manifest.page

# 6.4 Deploy. Check the printed name is manifest-page and the domains are the two production names. The first deploy adds --secrets-file (section 4.1).
(cd apps/web && bunx wrangler deploy --strict --message "production <tag>")

# 6.5 Wait for both certificates, then the same checks as staging.
wait_live https://manifest.page https://studio.manifest.page
EXPECT_BUILD_ID=$BUILD factory/deploy-check.sh https://manifest.page https://studio.manifest.page
STUDIO_URL=https://studio.manifest.page READER_URL=https://manifest.page CHROME_PATH=... bun tests/e2e/hosts.ts

# 6.6 Email after, and what was deployed.
dig +short MX manifest.page; dig +short TXT manifest.page
(cd apps/web && bunx wrangler deployments status --name manifest-page)
(cd apps/web && bunx wrangler versions view <version id> --name manifest-page --json)
GET /accounts/$A/workers/scripts/manifest-page/settings            # bindings and observability, as on staging
GET /accounts/$A/workers/domains?zone_name=manifest.page
```

The journey in 6.5 creates a passkey in a throwaway browser profile with a virtual authenticator and publishes one entry into a link. Nothing is stored on any server and the profile is deleted. It is the synthetic production smoke check of MP-T050, not evidence of a real passkey.

If a check fails after the production deploy: on a first deploy there is no earlier version, so fix forward, or remove the two custom domains to take the site down. On any later deploy, `(cd apps/web && bunx wrangler rollback <previous version id> --name manifest-page --message "<reason>" --yes)`, then run `deploy-check.sh` again and attach both outputs to the incident.

What to record, under `release/deployments/<date>-<environment>/` (MP-T050):

- the commit and tag, `bun.lock` SHA-256, and the preflight output;
- `apps/web/dist/server/deployment-record.json` and `wrangler.json` (the generated routing and binding configuration, MP-OPS-001);
- the version id and the `deployments status` and `versions view` output;
- the deployed bindings from the settings call, and the KV, D1 and R2 lists before and after;
- the custom domains list and the DNS records before and after;
- the full `deploy-check.sh` output for the rehearsal and for the deployment, and the `hosts.ts` output;
- for staging, the rollback drill outputs;
- the endpoint or model that ran each step (AGENTS.md, role routing).

## 7. Release checklist

G5, the release candidate, at the tagged commit. Each line names its evidence.

| Check | Evidence to record |
| --- | --- |
| `bun run check` (spec checksums, package checks, `astro check`, `svelte-check`) | Output and exit code |
| `bun run test` (unit and package tests, which include `tests/unit/deploy-config.test.ts`: all three environments build, no storage binding, no logs, no workers.dev) | Test counts |
| `bun run coverage` | `factory/coverage.tsv` at the tag: every core requirement has passing evidence or an owner-only blocker |
| `bun run test:e2e` against a local build of the tag | Check counts. Evidence class: virtual authenticator |
| `bun run test:offline` in an archived copy of the tag | Output. It rolls a build back locally and reopens the drafts (MP-OPS-002) |
| `factory/deploy-preflight.sh staging` and `production` in a clean clone | Both outputs: Worker name, profile, domains, bindings, size, build id |
| Rehearsal: `deploy-check.sh` with `CONNECT_TO` for both environments, and `hosts.ts` under the production names | Outputs |
| Independent review of protocol, signing, rendering, sensitive-data boundaries, import and storage migration, and deployment headers (AGENTS.md) | The review reports and the closed findings. Codex is out until 2026-11-27; the trail says a non-author review runs first and the owner is told the gate's state. The header and redirect changes in section 9 have had no independent review yet |
| No critical or high finding open (G3) | The findings list |
| Dependency and licence review, lockfile digest, release checksums (MP-OPS-004) | The reports. Not produced by this work |
| Release manifest (QA-FACTORY.md): commit, lockfile digest, build digest, protocol versions, minimum compatible reader, fixture corpus digest, tested platforms, evidence index, open non-blocking findings, authorization reference | `release/release-manifest.json`, `release/notes.md`, `release/rollback.md` (this file is the rollback plan) |
| G4 device evidence, or its recorded blocker | Real passkeys in Safari and Chrome, real phones. Open: only the owner can supply it |

G6, the deployment, per environment.

| Check | Evidence to record |
| --- | --- |
| The deployed build is the tagged one | `EXPECT_BUILD_ID` lines of `deploy-check.sh`, the version id |
| Both hosts on one Worker version | Custom domains list, `deployments status` |
| Hosts, routes, methods, static files behind the gate, HTML and Markdown variants | `deploy-check.sh` output |
| Binding inventory: `USAGE` (D1), `USAGE_LIMIT` (rate limit) and the secret `USAGE_HASH_KEY`, and no other; no KV, R2, Images, Durable Object or session binding | Worker settings, storage lists before and after |
| Synthetic smoke journey | `hosts.ts` output |
| Rollback path | The staging drill outputs |
| Email untouched | `dig MX` and `dig TXT` before and after |
| Authorization | The owner's words of 2026-11-23 in `factory/trail.md` |

The build id is the same for a staging and a production build of one commit: it hashes the code and the file names, not the variables. The Worker name and the `data-rp-id` and `data-origin` lines of `deploy-check.sh` tell the two apart.

## 8. Knowingly left out of the first release

- Web app manifest and favicon. The build at `97dc84d` has neither; another lane is building the page head. When they land, add them to `deploy-check.sh` so they are shown to pass the host gate.
- `/draft` and `/library` on the reader, and `/import`, `/settings` and `/publications` on Studio. The route table lists them and they answer 404. `/schemas/v1/` has no index; `/schemas/v1/<file>` works.
- Workers Logs and traces are off in every environment (`wrangler.jsonc`). A new Worker has them on by default and the request log records each URL. Fragments never reach the Worker, so a log could not hold an entry, but product telemetry stays local (MP-OPS-006). Turning them on is the owner's decision. With them off, a production error is visible only through `wrangler tail --name manifest-page`, live.
- Server source maps are uploaded with the Worker (Wrangler's default since 4.150) so stack traces are readable. They are not among the public files.
- HSTS covers each host alone for one year. `includeSubDomains` at `manifest.page` would bind every other name in the zone, and preload cannot be taken back. Both are the owner's to add.
- `www.manifest.page`: no record and no redirect.
- Native association files (AASA) and the RSS endpoint: not built, not enabled.
- Real-device, real-provider and physical print evidence (G4), and the Codex review (G3).
- HTML pages send `Content-Type: text/html` without a charset and no `Cache-Control`. Each page declares UTF-8 in its head, Cloudflare does not cache Worker responses, and the service worker handles page versions, so both are left as they are.

## 9. What the local run showed (commit `97dc84d`, 2026-11-23)

Evidence classes: a clean clone, built and served locally by `wrangler dev` 4.166.0; headless Chromium with a virtual authenticator. No deployed observation.

- Production build: Worker `manifest-page`, profile `production`, routes `manifest.page` and `studio.manifest.page` as custom domains, `workers_dev` false, `preview_urls` false, observability off.
- Dry run bindings: `ASSETS` and the five variables at that commit. Since the usage counts change the dry run also lists `USAGE` and `USAGE_LIMIT`. It does not list the secret `USAGE_HASH_KEY`; the preflight reads its name from the generated configuration. No KV, R2, Images, Durable Object, queue or session binding. `session: false` and `imageService: 'passthrough'` are in `apps/web/astro.config.ts`.
- Size: 3,029.60 KiB uploaded, 602.06 KiB after gzip, 32 modules. The limit is 64 MiB uncompressed on every plan; there is no limit after gzip. 109 static files, the largest 1.72 MB; the limits are 20,000 files and 25 MiB each on the Free plan.
- Compatibility date `2026-11-01`, no flags.
- Build id `663c8d8072fefcc5` for both the staging and the production build.
- Leaks: no `ts.net`, home path, `127.0.0.1` or `localhost` in the public files. In the Worker, `localhost` appears only in the CLI guide. No source map among the public files. The `.dev.vars` canary (a file with a tailnet origin and a made-up secret, built for production) was run earlier, at `6e5aeb2`: the file was copied to `dist/server/.dev.vars` and appeared nowhere else, and the dry run's variables stayed empty.
- `deploy-check.sh` under the production names: 124 checks pass. Under the staging names against a staging build: 122 pass. Run with staging expectations against the production build it fails 52 checks, and with a wrong build id it fails both service worker checks, so the script does tell the builds apart.
- `hosts.ts` under the production names: a passkey made with RP ID `studio.manifest.page`, an entry published, the link opened on `https://manifest.page/read` and verified, no console error or policy violation.
- Service worker: registered with scope `/` on each origin, 129 files stored on the reader and 96 on Studio in `manifest-app-<build id>`. With the server stopped, the reader home, `/docs`, `/read`, Studio home and `/write` still opened, and `/write` on the reader did not.
- Plain HTTP: the production build answers `http://manifest.page/docs?x=1` and the Studio equivalent with 308, and `evil.example` and the staging names with 404. `wrangler dev` rewrites the `Location` header to the address the client used, so the header's value is shown only by the unit test (`tests/unit/surfaces.test.ts`) until `deploy-check.sh` reads it on staging.
- The existing header tests (`worker-gate`, `public`, `service-worker-headers`, 324 checks) passed on a local build with the new headers, at `aba323a`.
- The offline check was a scratch script, not kept in the repository. `tests/e2e/offline.ts` is the kept journey; it runs on the local profile.

Changes this work made to what the Worker sends, all awaiting independent review:

| Change | Why |
| --- | --- |
| `Strict-Transport-Security: max-age=31536000` on staging and production | There was no HSTS header |
| `http://` on a served host answers 308 to `https://` on staging and production | It answered a plain 404 |
| `X-Robots-Tag: noindex` on everything except the production reader | Staging copies of the public pages, and Studio, were open to search engines |
| Workers Logs and traces explicitly off | They default to on for a new Worker |

Not verifiable without the account: that the apex accepts a Custom Domain, how long the certificates take and that the two-level staging name gets one, what Cloudflare adds to or changes in the response headers at the edge, whether plain HTTP reaches the Worker, compression and caching at the edge, and the rollback of a deployed version.
