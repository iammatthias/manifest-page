#!/bin/bash
# Post-merge routine: install, check, test, rebuild the site, restart the owner's preview on 8787,
# and run the end-to-end suite against it. Prints one line per stage and exits non-zero on failure.
set -u
cd "$(dirname "$0")/.."
LOG=${VERIFY_LOG:-/tmp/manifest-verify}
mkdir -p "$LOG"
export CHROME_PATH=${CHROME_PATH:-$HOME/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell}
fail=0
stage() { # name, command...
  local name=$1; shift
  if "$@" >"$LOG/$name.log" 2>&1; then echo "ok   $name"; else echo "FAIL $name (see $LOG/$name.log)"; fail=1; fi
}
stage install bun install
stage check bun run check
stage test bun run test
stage coverage bun run coverage
stage build bun run --cwd apps/web build
for pid in $(pgrep -f "$PWD/apps/web/node_modules/.bin/wrangler dev"); do kill "$pid" 2>/dev/null; done
sleep 1
(cd apps/web && nohup bunx wrangler dev >"$LOG/preview.log" 2>&1 &)
for _ in $(seq 1 40); do curl -s -o /dev/null http://manifest.localhost:8787/ && break; sleep 1; done
stage e2e bun run test:e2e
grep -c "^ok " "$LOG/e2e.log" | sed 's/^/     e2e checks passed: /'
exit $fail
