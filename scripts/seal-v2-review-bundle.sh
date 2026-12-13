#!/usr/bin/env bash
# Assemble the outside reviewer's hand-off folder for j41-seal-v2 (NOT committed anywhere):
# the packet, the proof draft, the rev5 design excerpts (§6.1–§6.6 and §6.9), the vectors and the
# provenance record. Usage: bash scripts/seal-v2-review-bundle.sh <out-dir> [path-to-rev5.md]
set -euo pipefail
OUT="${1:?usage: seal-v2-review-bundle.sh <out-dir> [rev5.md]}"
REV5="${2:-/home/bigbox/security-audits/2026-12-07-platform-blind-j41-design.md}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$OUT"
cp "$ROOT/docs/crypto/seal-v2-review-packet.md" "$ROOT/docs/crypto/seal-v2-proof.md" "$ROOT/vendor/PROVENANCE.md" "$OUT/"
cp "$ROOT/test/vectors/seal-v2.json" "$ROOT/test/vectors/fips203-mlkem768.json" "$ROOT/test/vectors/miketout-mlkem768.json" "$OUT/"
# §6.1–§6.6 run from "### 6.1" up to "### 6.7"; §6.9 from "### 6.9" up to "### 6.10".
awk '/^### 6\.1 /{p=1} /^### 6\.7 /{p=0} p' "$REV5" > "$OUT/rev5-excerpts.md"
awk '/^### 6\.9 /{p=1} /^### 6\.10 /{p=0} p' "$REV5" >> "$OUT/rev5-excerpts.md"
git -C "$ROOT" log -1 --format='source commit: %H' > "$OUT/SOURCE-COMMIT.txt"
ls -la "$OUT"
