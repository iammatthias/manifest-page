#!/bin/bash
# Keeps the owner's preview on port 8787 at the newest commit of main: when HEAD changes, rebuild
# the site and restart the Worker. Logs to /tmp/manifest-preview-watch.log. Stop it by PID
# (/tmp/manifest-preview-watch.pid). The built Worker keeps the real content policy and service
# worker, which the Astro dev server on 4321 does not.
cd "$(dirname "$0")/.."
echo $$ > /tmp/manifest-preview-watch.pid
STATE=/tmp/manifest-preview-watch.head
answers() { curl -s -o /dev/null -m 3 http://manifest.localhost:8787/; }
# A restarted watcher keeps the build that is already being served.
last=""
if answers && [ -f "$STATE" ]; then last=$(cat "$STATE"); fi
while true; do
  head=$(git rev-parse HEAD 2>/dev/null)
  if [ -n "$head" ] && [ "$head" != "$last" ] && [ ! -f .git/MERGE_HEAD ]; then
    echo "$(date '+%H:%M:%S') building $head"
    if bun install >/dev/null 2>&1 && bun run --cwd apps/web build >/tmp/manifest-preview-build.log 2>&1; then
      for pid in $(pgrep -f "$PWD/apps/web/node_modules/.bin/wrangler dev"); do kill "$pid" 2>/dev/null; done
      sleep 1
      (cd apps/web && nohup bunx wrangler dev >/tmp/manifest-preview.log 2>&1 &)
      up=0
      for _ in $(seq 1 40); do if answers; then up=1; break; fi; sleep 1; done
      if [ "$up" = 1 ]; then
        echo "$(date '+%H:%M:%S') serving $head"
        last=$head
        echo "$head" > "$STATE"
      else
        # The Worker can fail to start, for example when a test has pointed wrangler's deploy
        # redirect at a temporary build. Say so and try again instead of claiming to serve.
        echo "$(date '+%H:%M:%S') the Worker did not start for $head (see /tmp/manifest-preview.log); retrying"
        sleep 20
      fi
    else
      # Workers edit this checkout in place, so a build can catch someone's half-saved step.
      # Leave `last` alone and try again shortly instead of waiting for the next commit.
      echo "$(date '+%H:%M:%S') build failed for $head (see /tmp/manifest-preview-build.log); still serving the previous build, retrying"
      sleep 30
    fi
  elif [ -n "$last" ] && ! answers; then
    # The Worker died after it was serving. Forget the build so the next pass restarts it.
    sleep 5
    if ! answers; then echo "$(date '+%H:%M:%S') the preview stopped answering; restarting"; last=""; fi
  fi
  sleep 10
done
