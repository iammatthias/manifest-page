#!/bin/sh
# Installs the manifest command from a GitHub release of iammatthias/manifest-page.
#
#   curl -fsSL https://raw.githubusercontent.com/iammatthias/manifest-page/main/install.sh | sh
#   curl -fsSL https://raw.githubusercontent.com/iammatthias/manifest-page/main/install.sh | sh -s -- 0.1.0
#
# With no version it installs the newest release tagged cli-v*. It checks the download against the
# release's SHA256SUMS and installs to ~/.local/bin/manifest, or to $MANIFEST_INSTALL_DIR.
set -eu

REPO=iammatthias/manifest-page

fail() {
  echo "manifest install: $*" >&2
  exit 1
}

main() {
  version=${1:-}
  api=${MANIFEST_RELEASES_API:-https://api.github.com/repos/$REPO/releases?per_page=100}
  base=${MANIFEST_DOWNLOAD_BASE:-https://github.com/$REPO/releases/download}
  dir=${MANIFEST_INSTALL_DIR:-$HOME/.local/bin}

  case $(uname -s) in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "no build for $(uname -s). Builds exist for macOS and Linux." ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "no build for $(uname -m). Builds exist for x64 and arm64." ;;
  esac
  # A shell running under Rosetta reports x86_64 on an Apple silicon Mac.
  if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then
    arch=arm64
  fi
  if [ "$os" = linux ] && { ls /lib/ld-musl-* >/dev/null 2>&1 || ldd --version 2>&1 | grep -qi musl; }; then
    fail "the Linux builds need glibc, and this system uses musl."
  fi
  asset=manifest-$os-$arch

  case $version in
    '')
      releases=$(curl -fsSL "$api") || fail "could not list the releases at $api."
      # GitHub lists the newest release first.
      tag=$(printf '%s\n' "$releases" | grep -o '"tag_name": *"cli-v[^"]*"' | head -n 1 | sed 's/.*"\(cli-v[^"]*\)"$/\1/')
      [ -n "$tag" ] || fail "no release tagged cli-v* at $api."
      ;;
    cli-v*) tag=$version ;;
    v*) tag=cli-$version ;;
    *) tag=cli-v$version ;;
  esac

  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL -o "$tmp/$asset" "$base/$tag/$asset" || fail "could not download $base/$tag/$asset."
  curl -fsSL -o "$tmp/SHA256SUMS" "$base/$tag/SHA256SUMS" || fail "could not download $base/$tag/SHA256SUMS."

  expected=$(awk -v f="$asset" '$2 == f { print $1 }' "$tmp/SHA256SUMS")
  [ -n "$expected" ] || fail "SHA256SUMS in $tag has no line for $asset."
  if command -v sha256sum >/dev/null 2>&1; then
    actual=$(sha256sum "$tmp/$asset" | awk '{ print $1 }')
  elif command -v shasum >/dev/null 2>&1; then
    actual=$(shasum -a 256 "$tmp/$asset" | awk '{ print $1 }')
  else
    fail "found neither sha256sum nor shasum to check the download."
  fi
  [ "$actual" = "$expected" ] || fail "$asset does not match SHA256SUMS in $tag. Nothing was installed."

  chmod 755 "$tmp/$asset"
  mkdir -p "$dir"
  mv "$tmp/$asset" "$dir/manifest"
  echo "Installed manifest ${tag#cli-v} to $dir/manifest"
  case ":$PATH:" in
    *":$dir:"*) ;;
    *) echo "$dir is not on your PATH. Add it, or run $dir/manifest." ;;
  esac
}

main "$@"
