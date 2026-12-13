#!/usr/bin/env bash
# Build vendor/veruszsupport/ (the Verus encryption library used by seal v2) from pinned source.
#
# Source: zsupportextension at a pinned commit, from J41's mirror. Its Cargo.lock pins every git
# dependency by commit hash, and `--locked` refuses any drift. Each of those commits is also on
# the mirror (see vendor/veruszsupport/PROVENANCE.md) in case an upstream fork is rewritten.
#
# Output: vendor/veruszsupport/veruszsupport.js and veruszsupport_bg.wasm. Their sha256 values are
# pinned in src/crypto/seal-v2/verus-lib.ts; a rebuild must reproduce them byte for byte.
#
# Needs docker and git. Run from anywhere: bash scripts/build-veruszsupport.sh
set -euo pipefail

IMAGE='rust:1.94.0@sha256:f17e723020f87c1b4ac4ff6d73c9dfbb7d5cb978754c76641e47337d65f61e12'
SRC_REPO="${VERUSZSUPPORT_REPO:-git@github.com:autobb888/veruszsupport-mirror.git}"
SRC_REF='pin/iamahmedshahh-zsupportextension-6ccbb85f'
SRC_SHA='6ccbb85f382ad4ddc1d632e94a973c6947ab8185'
WASM_BINDGEN='0.2.114'

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/vendor/veruszsupport"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

git clone --quiet --branch "$SRC_REF" --single-branch "$SRC_REPO" "$WORK/src"
got="$(git -C "$WORK/src" rev-parse HEAD)"
if [ "$got" != "$SRC_SHA" ]; then
  echo "source is at $got, expected $SRC_SHA" >&2
  exit 1
fi
mkdir -p "$WORK/out" "$OUT"

# The target dir lives inside the container so the mounted source stays clean.
# --no-default-features drops wee_alloc (RUSTSEC-2022-0054); the panic hook stays.
docker run --rm \
  -e HOST_UID="$(id -u)" -e HOST_GID="$(id -g)" -e WASM_BINDGEN="$WASM_BINDGEN" \
  -v "$WORK/src/veruszsupportweb:/src:ro" -v "$WORK/out:/out" \
  "$IMAGE" bash -euo pipefail -c '
    rustup target add wasm32-unknown-unknown >/dev/null 2>&1
    cargo install wasm-bindgen-cli --version "$WASM_BINDGEN" --locked >/dev/null 2>&1
    cp -r /src /build && cd /build
    cargo build --release --target wasm32-unknown-unknown --locked \
      --no-default-features --features console_error_panic_hook
    wasm-bindgen --target nodejs --out-dir /out target/wasm32-unknown-unknown/release/veruszsupport.wasm
    chown -R "$HOST_UID:$HOST_GID" /out'

cp "$WORK/out/veruszsupport.js" "$WORK/out/veruszsupport_bg.wasm" "$OUT/"
cd "$OUT" && sha256sum veruszsupport.js veruszsupport_bg.wasm
