#!/bin/sh
# Runs one standalone macOS binary through init, an unattended publisher, a publish and a verify.
#
#   scripts/prove-macos.sh <binary> <empty workdir>     writes <workdir>/link.txt
#
# The key goes to a throwaway keychain file in <workdir>, never the login keychain: a `security`
# shim on PATH appends that keychain to every call the command makes. On exit the keychain file is
# deleted. The run fails if the user's keychain search list changed, or if the number of
# page.manifest.cli items in the login keychain changed.
set -eu
BIN=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
WORK=$2
mkdir -p "$WORK"
[ -z "$(ls -A "$WORK")" ] || { echo "prove-macos: $WORK is not empty" >&2; exit 1; }
WORK=$(cd "$WORK" && pwd)
mkdir "$WORK/shim" "$WORK/zine"
KC="$WORK/manifest-cli-release-TEST-ONLY.keychain-db"
LIST_BEFORE=$(/usr/bin/security list-keychains -d user)
LOGIN_COUNT_BEFORE=$(/usr/bin/security dump-keychain login.keychain 2>/dev/null | grep -c '"page.manifest.cli"' || true)

cleanup() {
  /usr/bin/security delete-keychain "$KC" 2>/dev/null || true
  # The run must leave the user's keychain search list as it found it.
  if [ "$(/usr/bin/security list-keychains -d user)" != "$LIST_BEFORE" ]; then
    echo "prove-macos: the keychain search list changed. It was: $LIST_BEFORE" >&2
    exit 1
  fi
}
trap cleanup EXIT

/usr/bin/security create-keychain -p test-only "$KC"
/usr/bin/security set-keychain-settings "$KC"   # no auto-lock during the run
/usr/bin/security unlock-keychain -p test-only "$KC"

cat > "$WORK/shim/security" <<EOF
#!/bin/sh
case "\$1" in
  -i) read -r line; printf '%s "%s"\n' "\$line" "$KC" | /usr/bin/security -i ;;
  find-generic-password|delete-generic-password) /usr/bin/security "\$@" "$KC" ;;
  *) echo "shim: refused \$1" >&2; exit 1 ;;
esac
EOF
chmod +x "$WORK/shim/security"

cd "$WORK/zine"
# A compiled command must ignore a bunfig.toml preload and a .env in the directory it runs in.
printf 'preload = ["./planted.ts"]\n' > bunfig.toml
printf 'require("fs").writeFileSync("PLANTED-RAN", "")\n' > planted.ts
printf 'MANIFEST_PLANTED=1\n' > .env

export PATH="$WORK/shim:$PATH"
m() { echo "\$ manifest $*" >&2; "$BIN" "$@"; }
m --version
m --help | head -3
m init
m publisher create --policy unattended --owner agent
m publication create --title "Field Notes"
printf '# Issue one\n\nWe walked to the river.\n' > issue-one.md
DRAFT=$("$BIN" draft create --title "Issue one" --file issue-one.md --json | sed -n 's/.*"id": "\([^"]*\)".*/\1/p' | head -1)
echo "draft $DRAFT" >&2
URL=$("$BIN" publish --draft "$DRAFT" --json | sed -n 's/.*"url": "\([^"]*\)".*/\1/p')
echo "$URL" > "$WORK/link.txt"
echo "link ${URL%%&p=*}&p=… ($(printf %s "$URL" | wc -c | tr -d ' ') chars)" >&2
m verify "$URL"
echo "verify exit $?" >&2
test ! -e PLANTED-RAN || { echo "FAIL: bunfig preload ran" >&2; exit 1; }
echo "bunfig preload ignored" >&2
echo "test keychain items: $(/usr/bin/security dump-keychain "$KC" | grep -c '"page.manifest.cli"')" >&2
LOGIN_COUNT_AFTER=$(/usr/bin/security dump-keychain login.keychain 2>/dev/null | grep -c '"page.manifest.cli"' || true)
echo "login keychain page.manifest.cli items before $LOGIN_COUNT_BEFORE after $LOGIN_COUNT_AFTER" >&2
test "$LOGIN_COUNT_BEFORE" = "$LOGIN_COUNT_AFTER"
