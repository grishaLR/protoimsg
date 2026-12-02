#!/usr/bin/env bash
# Copy the paid art (bought packs we may use but not redistribute) from the
# private art repo into packages/web/public/assets/paid/.
#
#   PAID_ASSETS_REPO   owner/name of the private repo (default below)
#   PAID_ASSETS_REF    branch or tag to fetch (default: main)
#   PAID_ASSETS_TOKEN  a read-only token (CI); without it, your own SSH access is used
set -euo pipefail

REPO="${PAID_ASSETS_REPO:-grishaLR/protoimsg-art}"
REF="${PAID_ASSETS_REF:-main}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/packages/web/public/assets/paid"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

if [ -n "${PAID_ASSETS_TOKEN:-}" ]; then
  # The token goes in a header, never the URL, so it can't end up in a log line.
  auth="$(printf 'x-access-token:%s' "$PAID_ASSETS_TOKEN" | base64 | tr -d '\n')"
  git -c "http.extraheader=AUTHORIZATION: basic $auth" \
    clone --quiet --depth 1 --branch "$REF" "https://github.com/$REPO.git" "$tmp/art"
elif [ -n "${CI:-}" ]; then
  echo "fetch-paid-assets: PAID_ASSETS_TOKEN isn't set — add it as a repository secret." >&2
  exit 1
else
  git clone --quiet --depth 1 --branch "$REF" "git@github.com:$REPO.git" "$tmp/art"
fi

mkdir -p "$DEST"
rsync -a --delete --exclude README.md --exclude .git --exclude sources/ "$tmp/art/" "$DEST/"
echo "fetch-paid-assets: $(find "$DEST" -type f ! -name README.md | wc -l | tr -d ' ') files from $REPO@$REF"
