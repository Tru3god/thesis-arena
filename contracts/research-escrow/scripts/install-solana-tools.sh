#!/usr/bin/env bash
# Official pinned release archive; no install script or floating release URL.
set -euo pipefail
readonly version='4.1.2'
readonly checksum='5991d027a686eb419a709a479178b33eb83501e8a2bfbf599a81a286bfcbf770'
readonly root="${RUNNER_TEMP:?RUNNER_TEMP is required}/thesis-solana-v${version}"
readonly archive="${RUNNER_TEMP}/thesis-solana-v${version}.tar.bz2"
readonly url="https://github.com/anza-xyz/agave/releases/download/v${version}/solana-release-x86_64-unknown-linux-gnu.tar.bz2"
if [[ "$(uname -s)" != Linux || "$(uname -m)" != x86_64 ]]; then
  echo 'Pinned Solana CI tools require Linux x86_64.' >&2
  exit 1
fi
if [[ ! -f "$archive" ]]; then
  partial="$(mktemp "${RUNNER_TEMP}/thesis-solana-download.XXXXXX")"
  trap 'rm -f -- "$partial"' EXIT
  curl --fail --location --proto '=https' --proto-redir '=https' \
    --retry 3 --retry-delay 2 --connect-timeout 20 --max-time 180 \
    --silent --show-error "$url" --output "$partial"
  printf '%s  %s\n' "$checksum" "$partial" | sha256sum --check
  mv -- "$partial" "$archive"
fi
# Validate cached files too. A mismatched archive must never be extracted/executed.
printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check
mkdir -p "$root"
tar --extract --bzip2 --file "$archive" --directory "$root" --no-same-owner
readonly bin="${root}/solana-release/bin"
test -x "${bin}/solana"
test -x "${bin}/cargo-build-sbf"
"${bin}/solana" --version
"${bin}/cargo-build-sbf" --version
printf '%s\n' "$bin" >> "${GITHUB_PATH:?GITHUB_PATH is required}"
