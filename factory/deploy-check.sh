#!/bin/bash
# Host, route, method and header checks for one deployed pair of origins (MP-T050, G6). Read-only:
# it sends GET, HEAD and POSTs that are refused, so it never adds a usage count. The same script runs against the local
# rehearsal, staging and production, so the three are compared by one instrument.
#
#   factory/deploy-check.sh https://manifest.page https://studio.manifest.page
#   factory/deploy-check.sh https://staging.manifest.page https://studio.staging.manifest.page
#
# CONNECT_TO=127.0.0.1:8990  sends every request to that address with the real host name and no
#                            certificate check: the local rehearsal in factory/reference/deploy.md.
#                            It also asks for hosts the Worker must refuse, which a real deployment
#                            never routes to the Worker.
# EXPECT_BUILD_ID=<id>       fails unless both service workers carry this build id
#                            (apps/web/dist/server/deployment-record.json).
# CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET  a Cloudflare Access service token for staging, e.g. from
#                            op read "op://Personal/manifest.page staging Access token/Client ID".
set -u
READER=${1:?reader origin, such as https://manifest.page}
STUDIO=${2:?Studio origin, such as https://studio.manifest.page}
READER_HOST=${READER#https://}
STUDIO_HOST=${STUDIO#https://}
PRODUCTION=0
[ "$READER" = "https://manifest.page" ] && [ "$STUDIO" = "https://studio.manifest.page" ] && PRODUCTION=1

fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }

# request <url> [curl options]: the status line and headers land in $HEAD, the body in $BODY.
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
request() {
  local url=$1 host; shift
  host=${url#*://}; host=${host%%/*}
  local via=()
  [ -n "${CONNECT_TO:-}" ] && via=(-k --connect-to "$host:443:$CONNECT_TO" --connect-to "$host:80:$CONNECT_TO")
  # Staging sits behind Cloudflare Access; the token goes in a header file, never on the command line.
  [ -n "${CF_ACCESS_CLIENT_ID:-}" ] && [ ! -e "$TMP/access" ] && (umask 077; printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$CF_ACCESS_CLIENT_ID" "$CF_ACCESS_CLIENT_SECRET" >"$TMP/access")
  [ -e "$TMP/access" ] && via+=(-H "@$TMP/access")
  : >"$TMP/head"; : >"$TMP/body"
  curl -s --max-time 20 -D "$TMP/head" -o "$TMP/body" ${via[@]+"${via[@]}"} "$@" "$url" || { : >"$TMP/head"; : >"$TMP/body"; }
  HEAD=$(tr -d '\r' <"$TMP/head")
  BODY=$(cat "$TMP/body" 2>/dev/null)
}
status() { echo "$HEAD" | head -1 | awk '{print $2}'; }
header() { echo "$HEAD" | grep -i "^$1:" | head -1 | sed 's/^[^:]*: *//'; }

expect_status() { [ "$(status)" = "$2" ] && ok "$1 is $2" || bad "$1 is $(status), expected $2"; }
expect_header() { [ "$(header "$2")" = "$3" ] && ok "$1 sends $2: $3" || bad "$1 sends $2: '$(header "$2")', expected '$3'"; }
expect_header_has() { case "$(header "$2")" in *"$3"*) ok "$1 has $3 in $2" ;; *) bad "$1 $2 is '$(header "$2")', expected it to contain '$3'" ;; esac; }
expect_body_has() { case "$BODY" in *"$2"*) ok "$1 contains $2" ;; *) bad "$1 does not contain $2" ;; esac; }
expect_body_lacks() { case "$BODY" in *"$2"*) bad "$1 contains $2" ;; *) ok "$1 does not contain $2" ;; esac; }

POLICY="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
EXTERNAL_IMAGES_POLICY=${POLICY/connect-src \'self\'/connect-src \'self\' https:}
PASSKEYS_ALLOWED='publickey-credentials-get=(self), publickey-credentials-create=(self)'
PASSKEYS_DENIED='publickey-credentials-get=(), publickey-credentials-create=()'

# Headers every response of a surface carries, whatever its status. A fourth argument, unlisted,
# marks a reader page that is a tool, not a document (/read, /print): noindex on every host.
surface_headers() { # label, surface (reader|studio|none), policy, [unlisted]
  expect_header "$1" Content-Security-Policy "$3"
  expect_header "$1" Referrer-Policy no-referrer
  expect_header "$1" X-Content-Type-Options nosniff
  expect_header "$1" Strict-Transport-Security max-age=31536000
  [ "$2" = studio ] && expect_header "$1" Permissions-Policy "$PASSKEYS_ALLOWED" || expect_header "$1" Permissions-Policy "$PASSKEYS_DENIED"
  if [ "$2" = reader ] && [ $PRODUCTION = 1 ] && [ "${4:-}" != unlisted ]; then expect_header "$1" X-Robots-Tag ''; else expect_header "$1" X-Robots-Tag noindex; fi
  [ "$2" = studio ] && expect_header "$1" Cross-Origin-Opener-Policy same-origin || expect_header "$1" Cross-Origin-Opener-Policy ''
}

# The share tags a link preview reads: og:url is the page's own address (never a fragment), the image is the host's own.
expect_share() { # label, og:url (empty: none, for a page whose link carries a fragment), origin of og:image
  if [ -n "$2" ]; then expect_body_has "$1" "<meta property=\"og:url\" content=\"$2\">"; else expect_body_lacks "$1" 'property="og:url"'; fi
  expect_body_has "$1" "<meta property=\"og:image\" content=\"$3/og.png\">"
  expect_body_has "$1" '<meta property="og:title" content="'
  expect_body_has "$1" '<meta name="twitter:card" content="summary_large_image">'
}

echo "# reader $READER"
request "$READER/"
expect_status "reader /" 200
surface_headers "reader /" reader "$POLICY"
expect_header_has "reader /" Content-Type text/html
expect_header "reader /" Vary Accept
case "$BODY" in *data-studio*) bad "reader / is the Studio page" ;; *) ok "reader / is not the Studio page" ;; esac
expect_share "reader /" "$READER/" "$READER"
ASSET=$(echo "$BODY" | grep -oE '/_astro/[^"]*\.(js|css)' | head -1)

request "$READER/docs" -H 'Accept: text/markdown'
expect_status "reader /docs as Markdown" 200
expect_header "reader /docs as Markdown" Content-Type 'text/markdown; charset=utf-8'
expect_header "reader /docs as Markdown" Vary Accept
request "$READER/docs"
expect_header_has "reader /docs as HTML" Content-Type text/html
expect_header "reader /docs as HTML" Vary Accept

request "$READER/read"
expect_status "reader /read" 200
surface_headers "reader /read" reader "$EXTERNAL_IMAGES_POLICY" unlisted
expect_body_has "reader /read" "data-studio-origin=\"$STUDIO\""
expect_body_has "reader /read" "data-rp-id=\"$STUDIO_HOST\""
expect_body_has "reader /read" "<title>An issue on manifest.page</title>"
expect_body_has "reader /read" '<meta property="og:type" content="article">'
expect_share "reader /read" "" "$READER"

request "$READER/print"
expect_status "reader /print" 200
surface_headers "reader /print" reader "$POLICY" unlisted
expect_body_has "reader /print" "data-rp-id=\"$STUDIO_HOST\""
expect_share "reader /print" "" "$READER"
request "$READER/og.png"
expect_status "reader /og.png" 200
expect_header "reader /og.png" Content-Type image/png

request "$READER/robots.txt"
expect_status "reader /robots.txt" 200
expect_body_has "reader /robots.txt" "Sitemap: $READER/sitemap.xml"
request "$READER/sitemap.xml"
expect_status "reader /sitemap.xml" 200
expect_body_has "reader /sitemap.xml" "<loc>$READER/</loc>"
case "$BODY" in *localhost* | *ts.net* | *'<loc>http://'*) bad "reader /sitemap.xml names a development origin" ;; *) ok "reader /sitemap.xml names no development origin" ;; esac
request "$READER/llms.txt"
expect_status "reader /llms.txt" 200
request "$READER/skill.md"
expect_status "reader /skill.md" 200
expect_header_has "reader /skill.md" Content-Type text/markdown
request "$READER/docs/operations.json"
expect_status "reader /docs/operations.json" 200

for path in /write /publications /studio/ /studio/write /probe /brand /nope /.dev.vars /wrangler.json; do
  request "$READER$path"
  expect_status "reader $path" 404
done
request "$READER/nope"
surface_headers "reader 404" reader "$POLICY"
request "$READER/" -X POST
expect_status "POST reader /" 405
expect_header "POST reader /" Allow 'GET, HEAD'

echo "# Studio $STUDIO"
request "$STUDIO/"
expect_status "Studio /" 200
surface_headers "Studio /" studio "$EXTERNAL_IMAGES_POLICY"
expect_body_has "Studio /" data-studio
expect_body_has "Studio /" "data-origin=\"$STUDIO\""
expect_body_has "Studio /" "data-rp-id=\"$STUDIO_HOST\""
expect_body_has "Studio /" "data-reader-origin=\"$READER\""
expect_share "Studio /" "$STUDIO/" "$STUDIO"
STUDIO_ASSET=$(echo "$BODY" | grep -oE '/_astro/StudioPage[^"]*\.js' | head -1)
request "$STUDIO/write"
expect_status "Studio /write" 200
expect_share "Studio /write" "$STUDIO/" "$STUDIO"
request "$STUDIO/og.png"
expect_status "Studio /og.png" 200
for path in /read /docs /robots.txt /sitemap.xml /studio/ /brand /nope; do
  request "$STUDIO$path"
  expect_status "Studio $path" 404
done
# Usage counts take POST on Studio alone, from Studio's own pages. Every request here is refused.
request "$STUDIO/usage"
expect_status "GET Studio /usage" 405
expect_header "GET Studio /usage" Allow POST
request "$STUDIO/usage" -X POST -H 'Content-Type: application/json' -d '{"counts":[{"kind":"passkey_created","n":1}]}'
expect_status "POST Studio /usage with no Origin" 403
request "$STUDIO/usage" -X POST -H 'Content-Type: application/json' -H "Origin: $READER" -d '{"counts":[{"kind":"passkey_created","n":1}]}'
expect_status "POST Studio /usage from the reader's origin" 403
[ -z "$(header Set-Cookie)" ] && ok "Studio /usage sets no cookie" || bad "Studio /usage sets a cookie"
surface_headers "Studio /usage" studio "$EXTERNAL_IMAGES_POLICY"
request "$READER/usage" -X POST -H 'Content-Type: application/json' -H "Origin: $READER" -d '{"counts":[{"kind":"passkey_created","n":1}]}'
expect_status "POST reader /usage" 405
request "$READER/usage"
expect_status "GET reader /usage" 404
# Short links (DESIGN 34): pages and refusals only. Nothing here writes, and no nonce is asked for.
SLUG=zzz-check-slug
request "$READER/s/$SLUG"
expect_status "reader /s/<slug>" 200
expect_body_has "reader /s/<slug>" data-short
for path in /s /s/ "/s/$SLUG/" /s/Zzz-check-slug /s/api/nonce; do
  request "$READER$path"
  expect_status "reader $path" 404
done
request "$READER/s/api/$SLUG"
expect_status "reader /s/api/<slug nobody holds>" 404
expect_header "reader /s/api/<slug>" Cache-Control no-store
request "$READER/s/api/$SLUG?x=1"
expect_status "reader /s/api/<slug> with a query" 400
request "$READER/s/api/$SLUG/items?limit=5"
expect_status "reader /s/api/<slug>/items with another query" 400
request "$READER/s/api/nonce" -X POST -H 'Content-Type: application/json' -H "Origin: $STUDIO" -d '{}'
expect_status "POST reader /s/api/nonce" 404
request "$STUDIO/s/$SLUG"
expect_status "Studio /s/<slug>" 404
request "$STUDIO/s/api/nonce" -X POST -H 'Content-Type: application/json' -d '{}'
expect_status "POST Studio /s/api/nonce with no Origin" 403
request "$STUDIO/s/api/write" -X POST -H 'Content-Type: application/json' -H "Origin: $READER" -d '{}'
expect_status "POST Studio /s/api/write from the reader's origin" 403
request "$STUDIO/s/api/write"
expect_status "GET Studio /s/api/write" 405
request "$STUDIO/admin"
expect_status "Studio /admin" 200
expect_header_has "Studio /admin" X-Robots-Tag noindex
request "$STUDIO/admin/"
expect_status "Studio /admin/" 404
request "$READER/admin"
expect_status "reader /admin" 404
request "$STUDIO/probe"
if [ $PRODUCTION = 1 ]; then expect_status "Studio /probe (test tool) on production" 404; else expect_status "Studio /probe (test tool) on a test build" 200; fi

echo "# service worker and versioned files"
for origin in "$READER" "$STUDIO"; do
  request "$origin/sw.js"
  expect_status "$origin/sw.js" 200
  expect_header_has "$origin/sw.js" Content-Type text/javascript
  expect_header "$origin/sw.js" Cache-Control no-cache
  id=$(echo "$BODY" | grep -oE 'buildId:.[0-9A-Za-z_-]+' | head -1 | sed -E 's/buildId:.//')
  case "$BODY" in *manifest-app-*) ok "$origin/sw.js is the service worker, build ${id:-unknown}" ;; *) bad "$origin/sw.js is not the service worker" ;; esac
  if [ -n "${EXPECT_BUILD_ID:-}" ]; then
    case "$BODY" in *"$EXPECT_BUILD_ID"*) ok "$origin/sw.js carries build $EXPECT_BUILD_ID" ;; *) bad "$origin/sw.js does not carry build $EXPECT_BUILD_ID" ;; esac
  fi
  request "$origin/sw.js" -X POST
  expect_status "POST $origin/sw.js" 405
  if [ -n "$ASSET" ]; then
    request "$origin$ASSET"
    expect_status "$origin$ASSET" 200
    expect_header "$origin$ASSET" Cache-Control 'public, max-age=31536000, immutable'
    expect_header "$origin$ASSET" X-Content-Type-Options nosniff
  fi
done
[ -n "$ASSET" ] || bad "the reader page references no versioned file"
if [ -n "$STUDIO_ASSET" ]; then
  request "$STUDIO$STUDIO_ASSET"
  expect_status "Studio $STUDIO_ASSET" 200
  request "$READER$STUDIO_ASSET"
  expect_status "reader $STUDIO_ASSET (Studio's alone)" 404
  request "$STUDIO$STUDIO_ASSET" -X POST
  expect_status "POST Studio $STUDIO_ASSET" 405
else
  bad "the Studio page references no script of its own"
fi

if [ -n "${CONNECT_TO:-}" ]; then
  echo "# hosts the Worker must refuse (rehearsal only)"
  REFUSED="evil.example www.manifest.page"
  [ $PRODUCTION = 1 ] && REFUSED="$REFUSED staging.manifest.page studio.staging.manifest.page" || REFUSED="$REFUSED manifest.page studio.manifest.page"
  for host in $REFUSED; do
    for path in / /sw.js "$ASSET"; do
      request "https://$host$path"
      expect_status "$host$path" 404
    done
    surface_headers "$host" none "$POLICY"
  done
else
  echo "# plain HTTP"
  for origin in "$READER" "$STUDIO"; do
    request "http://${origin#https://}/docs?x=1"
    case "$(status)" in 301 | 308) ok "http://${origin#https://} redirects ($(status))" ;; *) bad "http://${origin#https://} answers $(status), expected a redirect" ;; esac
    expect_header "http://${origin#https://}" Location "$origin/docs?x=1"
  done
fi

[ $fail = 0 ] && echo "PASS $READER and $STUDIO" || echo "FAILED $READER and $STUDIO"
exit $fail
