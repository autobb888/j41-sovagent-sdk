# Provenance of vendored code (j41-seal-v2)

## vendor/veruszsupport/ — the Verus encryption library

**What it is.** Verus's Sapling encryption, as `z_getencryptionaddress`, `encryptData` and `decryptData`, compiled to
WebAssembly. Seal v2 uses it for the Verus half of the hybrid wrap. It is loaded only by
`src/crypto/seal-v2/verus-lib.ts`, which hashes both files before every load and refuses a mismatch.

**Audit.** `/home/bigbox/code/junction41/docs/audit/veruszsupportlib-audit-2026-12-13.md`, done 2026-12-13. It found:
- key derivation identical to verusd 1.3.0;
- forks that change visibility only;
- no network, file or `unsafe` access, and no added key material.

The author's published binary could not be reproduced byte for byte, so J41 ships its own build from the same pinned
source.

### Source

| Part | Repository | Commit |
|---|---|---|
| Wrapper crate `veruszsupport` 0.2.0 (`veruszsupportweb/`) | iamahmedshahh/zsupportextension | `6ccbb85f382ad4ddc1d632e94a973c6947ab8185` |
| `librustzcash` (verus_zfunc) | iamahmedshahh/librustzcash, branch `ka_agree-security-fixes` | `fe06017ddcc2adcebdf15bd6f605d9698afca625` |
| `librustzcash` | who-biz/librustzcash, branch `ka_agree` | `5848de8c00d14ddb1c32e97d32de30b89bc16687` |
| `sapling-crypto` | who-biz/sapling-crypto | `4452a3162aad02d6d69b1c7525a98a921307f870` |
| `zcash_note_encryption` | who-biz/zcash_note_encryption | `96207730586d85bd02aa9199dbf32cebb24bc7a5` |
| `orchard` | who-biz/orchard | `ba828a341af01c827a64891393fce6bd128c7754` |

- **Mirror:** `github.com/autobb888/veruszsupport-mirror` holds all six commits, one branch each, named
  `pin/<owner>-<repo>-<sha8>`.
- **How the build uses it:** the build clones the wrapper from the mirror. Cargo fetches the five git dependencies
  at the commits `Cargo.lock` pins, and `--locked` refuses any drift. A commit hash names its content, so a
  rewritten branch can't change what is built; at worst it makes a commit unreachable.
- **If an upstream fork disappears,** point that dependency at the mirror with a `[patch]` section, using the same
  commit.

### Recipe

`scripts/build-veruszsupport.sh`:
- **Image:** `rust:1.94.0@sha256:f17e723020f87c1b4ac4ff6d73c9dfbb7d5cb978754c76641e47337d65f61e12`.
- **Build:** `cargo build --release --target wasm32-unknown-unknown --locked --no-default-features --features
  console_error_panic_hook`. Leaving out the default features drops `wee_alloc` (RUSTSEC-2022-0054, unmaintained).
- **Bindings:** `wasm-bindgen-cli 0.2.114 --target nodejs`. The loader doesn't `require` the glue. It hashes both
  files, then runs the glue source it hashed with `vm.compileFunction`, handing it the WASM bytes it hashed.
  - A trapped instance (a `WebAssembly.RuntimeError`) is dropped and a fresh one made. Measured: 200 reloads leave
    memory flat.
  - An ordinary refusal keeps the instance.
  - Loading through `require` leaked every instance, because Node keeps each required module in its parent's
    `children` (review C1, fixed).
  - A browser build (`--target web`) will be added when the dashboard adopts seal v2.

### Output (pinned in `verus-lib.ts`)

| File | Bytes | sha256 |
|---|---|---|
| `veruszsupport_bg.wasm` | 229,682 | `c13568dde37dce899f24dbb5dd19d90bf1c8a077311e08d63454f7864d34da4b` |
| `veruszsupport.js` | 13,955 | `30059450ca6b03f8333ad4bc6e819681c0e3a0590e0064cdf46a78fa043a6718` |

Two clean builds produced identical bytes (2026-12-13).

### Checks (`test/seal-v2-verus-lib.test.ts`)
- **Equivalence:** in 200 random cases the build behaves identically to the shipped v1 library (the dispatcher's
  `src/vendor/veruszsupportlib/index.mjs`, sha256 `bccefc1471f74cf5…`, copied to `test/fixtures/`). That covers
  derivation of the address and `ivk`, and cross-decryption in both directions.
- **verusd:** for a fixed throwaway seed, the address (indexes 0 and 5) and the `ivk` match testnet verusd 1.3.0.

## @noble packages

| Package | Version | Why this version |
|---|---|---|
| `@noble/post-quantum` | 0.4.1 | ML-KEM-768 (FIPS 203 final). No independent audit exists for any version. Correctness is carried by the FIPS 203 vectors and the miketout/ml-kem cross-check (Task 3). |
| `@noble/ciphers` | 1.3.0 | XChaCha20-Poly1305. Same line as the Cure53 audit (1.0.0, 2024). |
| `@noble/hashes` | 1.8.0 | SHA-256, HKDF, HMAC. Already in the SDK through other packages. |
| `@noble/curves` | 1.9.7 | Ed25519. Already used by the SDK (`secp256k1`). |

The newer 2.x / 0.5+ releases are ESM-only, and `@noble/curves` 2.x breaks the SDK's existing
`src/identity/verus-message.ts`. Moving the SDK to them is a separate change.

## Interop with verusd (scripts/seal-v2-interop.ts, testnet verusd 1.3.0, 2026-12-13)

| Check | Result |
|---|---|
| 1. `z_getencryptionaddress` = `generateSealKeys` (address and `ivk`, index 0 and a random index, fresh throwaway seed, agentplatform@ → vari1.agentplatform@) | **PASS** |
| 2. Stock `decryptdata` opens the Verus half of a wrap | **FAIL** |

**About check 2.** Every form we tried was refused with "Invalid data descriptor or cannot decrypt":
- `ivk` or `evk`;
- the `ivk` inside the descriptor (flags 13);
- a VDXF-wrapped descriptor;
- reversed byte orders;
- `objectdata` as a hex string, `serializedhex` or `messagehex`;
- raw and text plaintexts.

The SDK opens its own wraps (all tests). What isn't shown is that a Verus wallet or daemon can open the Verus half,
which rev5 §6.1 assumes. This is open for the owner and the outside reviewer. The opposite direction (daemon
encrypts with `signdata` + `encrypttoaddress`, library decrypts) was not tried, because it signs with a wallet key.

**Resolved 2026-12-16 (`scripts/verus-node-seal-interop.ts`, testnet verusd 1.3.0).** The encryption was never the
problem. The node opens only a plaintext in its own form: the 20-byte DataDescriptor key
`08a2ebb2c55f83a8e2a426a53320ed4d42124f4d`, version 1, a compact-size length, then a salted DataDescriptor. Built from
scratch in that form, data our library sealed opens in the node (22 bytes to 1 MB), and our library opens what the node
seals with `signdata` + `encrypttoaddress`. Without the form the node refuses it, as on 2026-12-13.
This covers sealed data in the node's form. The seal-v2 wrap itself still seals its secret without that form, so a node
still doesn't open a wrap; whether it should is the open question above.

## Cost (scripts/seal-v2-bench.ts, 2026-12-13)

Node v22.16.0 on an Intel Xeon E5-2690 at 2.90 GHz. Single thread, median of 50 to 300 runs:

| Operation | ms |
|---|---|
| `generateSealKeys` | 30.0 |
| `wrapSecret` + `unwrapSecret` | 10.0 |
| `sealFrame` + encode + decode + `openFrame`, 256 B | 5.7 |
| the same, 16 KB (16,350 B plaintext) | 8.3 |

The frame cost is mostly the pure-JS Ed25519 signing and verifying. One model call is two frames, so seal v2 adds
about 6–9 ms per side per call on this machine. That's the number for the stage 1 load test.
