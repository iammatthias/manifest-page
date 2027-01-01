#!/bin/bash
# Builds one Cloudflare environment and checks that the result is the thing to deploy
# (MP-ARC-006, MP-OPS-001, MP-T049). It deploys nothing and needs no Cloudflare login.
#
#   factory/deploy-preflight.sh staging
#   factory/deploy-preflight.sh production
#
# Run it in a clean clone of the commit to release, never in the shared checkout: `wrangler deploy`
# deploys whatever was built last (apps/web/.wrangler/deploy/config.json points at it), and a build
# copies a local apps/web/.dev.vars into dist/server.
set -u
ENVIRONMENT=${1:?staging or production}
case "$ENVIRONMENT" in
  staging) WORKER=manifest-page-staging; HOSTS="staging.manifest.page studio.staging.manifest.page"; DATABASES=manifest-usage-staging,manifest-short-staging ;;
  production) WORKER=manifest-page; HOSTS="manifest.page studio.manifest.page"; DATABASES=manifest-usage,manifest-short ;;
  *) echo "unknown environment $ENVIRONMENT"; exit 2 ;;
esac
cd "$(dirname "$0")/.."
WEB=apps/web
# Worker size limit, uncompressed, in KiB: 64 MiB on every plan. There is no limit after gzip.
SIZE_LIMIT_KIB=${SIZE_LIMIT_KIB:-65536}

fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }
check() { if [ "$1" = "$2" ]; then ok "$3"; else bad "$3: '$1', expected '$2'"; fi; }

[ -z "$(git status --porcelain)" ] && ok "the checkout has no local change" || bad "the checkout has local changes; release from a clean clone"
[ ! -e $WEB/.dev.vars ] && ok "no $WEB/.dev.vars" || bad "$WEB/.dev.vars exists; a build would copy it into dist/server"
echo "     commit $(git rev-parse HEAD)"
echo "     bun.lock sha256 $(shasum -a 256 bun.lock | cut -d' ' -f1)"

rm -rf $WEB/dist
if ! bun run --cwd $WEB "build:$ENVIRONMENT" >/tmp/manifest-preflight-build.log 2>&1; then
  bad "the build failed (see /tmp/manifest-preflight-build.log)"
  exit 1
fi
ok "built $ENVIRONMENT"

RECORD=$WEB/dist/server/deployment-record.json
CONFIG=$WEB/dist/server/wrangler.json
# field <json file> <expression over v>
field() { bun -e "const v = require('./$1'); const out = $2; console.log(typeof out === 'string' ? out : JSON.stringify(out))"; }
check "$(field $RECORD v.worker)" "$WORKER" "the build is for the Worker $WORKER"
check "$(field $RECORD v.environment)" "$ENVIRONMENT" "the build carries the $ENVIRONMENT profile"
check "$(field $RECORD 'v.routes.map((r) => r.pattern + (r.custom_domain ? "" : " (not a custom domain)")).join(" ")')" "$HOSTS" "the two custom domains"
check "$(field $RECORD v.workersDev)" false "no workers.dev address"
check "$(field $CONFIG v.preview_urls)" false "no preview addresses"
check "$(field $RECORD v.storageBindings)" '["USAGE","SHORT","USAGE_LIMIT","SHORT_LIMIT_WRITE","SHORT_LIMIT_READ"]' "no binding but the usage and short-link databases and their limiters"
check "$(field $CONFIG 'v.d1_databases.map((d) => d.database_name).join()')" "$DATABASES" "the databases are $DATABASES"
check "$(field $CONFIG 'v.secrets?.required ?? []')" '["USAGE_HASH_KEY","SHORT_NONCE_KEY"]' "the secrets the Worker needs are USAGE_HASH_KEY and SHORT_NONCE_KEY, and the configuration holds no value for them"
check "$(field $CONFIG 'v.triggers?.crons ?? []')" '["17 4 * * *"]' "one daily Cron Trigger"
check "$(field $CONFIG 'JSON.parse(v.vars.SHORT_LINK_ADMINS).length')" 1 "SHORT_LINK_ADMINS names one admin"
check "$(field $CONFIG '[v.observability?.enabled, v.observability?.logs?.enabled, v.observability?.traces?.enabled]')" "[false,false,false]" "no request log or trace leaves the Worker"
check "$(field $CONFIG v.assets.run_worker_first)" true "the Worker runs before every static file"
check "$(field $CONFIG 'v.vars.PREVIEW_READER_ORIGIN + v.vars.PREVIEW_STUDIO_ORIGIN')" "" "no preview origin in the variables"
echo "     build id $(field $RECORD v.buildId), compatibility date $(field $CONFIG v.compatibility_date), flags $(field $CONFIG v.compatibility_flags)"

[ ! -e $WEB/dist/server/.dev.vars ] && ok "no .dev.vars in the build" || bad "dist/server/.dev.vars is in the build"
maps=$(find $WEB/dist/client -name '*.map' | wc -l | tr -d ' ')
check "$maps" 0 "no source map among the public files"
# Development addresses. The server holds the CLI guide, which names manifest.localhost on purpose.
# The reader's script holds the bare word localhost in its list of private image hosts
# (packages/content/src/image-host.ts), so the word counts only as part of an address.
leaks=$(grep -rIlE 'ts\.net|/Users/|127\.0\.0\.1|[a-z0-9]\.localhost|//localhost|localhost[:/]' $WEB/dist/client | tr '\n' ' ')
check "$leaks" "" "no development address in the public files"
leaks=$(grep -rIlE 'ts\.net|/Users/' $WEB/dist/server --exclude='*.map' | tr '\n' ' ')
check "$leaks" "" "no tailnet name or home path in the Worker"
[ -s $WEB/dist/client/sw.js ] && ok "the service worker is built" || bad "dist/client/sw.js is missing"

DRY=$( (cd $WEB && bunx wrangler deploy --dry-run) 2>&1)
bindings=$(echo "$DRY" | grep -E '^env\.' | awk '{print $1}' | tr '\n' ' ')
check "$bindings" "env.USAGE env.SHORT env.USAGE_LIMIT env.SHORT_LIMIT_WRITE env.SHORT_LIMIT_READ env.ASSETS env.MANIFEST_ENV env.READER_HOST env.STUDIO_HOST env.PREVIEW_READER_ORIGIN env.PREVIEW_STUDIO_ORIGIN env.SHORT_LINK_ADMINS " "the dry run lists only the two databases, their three limiters, static files and the six variables"
size=$(echo "$DRY" | grep 'Total Upload')
total=$(echo "$size" | sed -E 's/.*Total Upload: ([0-9]+).*/\1/')
echo "     $size"
if [ -n "$total" ] && [ "$total" -lt "$SIZE_LIMIT_KIB" ]; then ok "the Worker is $total KiB, under $SIZE_LIMIT_KIB KiB"; else bad "the Worker size '$total' KiB is not under $SIZE_LIMIT_KIB KiB"; fi
files=$(find $WEB/dist/client -type f | wc -l | tr -d ' ')
largest=$(find $WEB/dist/client -type f -exec stat -f '%z' {} + 2>/dev/null | sort -n | tail -1)
echo "     $files static files, the largest ${largest:-?} bytes (limits: 20,000 files on the Free plan, 25 MiB each)"

[ $fail = 0 ] && echo "PASS $ENVIRONMENT build of $(git rev-parse --short HEAD) is ready to deploy from $WEB" || echo "FAILED"
exit $fail
