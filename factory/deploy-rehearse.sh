#!/bin/bash
# Serves the build that factory/deploy-preflight.sh just made on https://127.0.0.1:PORT, with a
# self-signed certificate, until interrupted. The Worker code, variables and static files are the
# ones a deploy would upload. One thing differs: the custom domains are left out of the copy of the
# configuration it runs, because `wrangler dev` otherwise rewrites every request to the first of
# them and the Worker never sees which host was asked for.
#
#   factory/deploy-rehearse.sh 8990 &
#   CONNECT_TO=127.0.0.1:8990 factory/deploy-check.sh https://manifest.page https://studio.manifest.page
set -eu
PORT=${1:-8990}
cd "$(dirname "$0")/../apps/web"
bun -e "const c = require('./dist/server/wrangler.json'); delete c.routes; require('fs').writeFileSync('dist/server/wrangler.rehearsal.json', JSON.stringify(c))"
exec ./node_modules/.bin/wrangler dev --config dist/server/wrangler.rehearsal.json --ip 127.0.0.1 --port "$PORT" --inspector-port "$((PORT + 1000))" --local-protocol https --upstream-protocol https
