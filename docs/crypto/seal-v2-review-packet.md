# j41-seal-v2: packet for the outside cryptographic review

**What we ask.** Please review the j41-seal-v2 suite: the hybrid wrap and the frames. Tell us whether it meets its
goals under the stated assumptions, and what must change before anything built on it is called "sealed" or
"encrypted" to users. Release is gated on your review (spec §8 D1).

**How to get the full folder.** Run `bash scripts/seal-v2-review-bundle.sh <out-dir>` from the SDK at the commit
under review. It assembles:
- this packet;
- the proof draft;
- the design excerpts (rev5 §6.1–§6.6 and §6.9);
- the vectors;
- the provenance record.

## 1. What the suite is for

Junction41 is a marketplace where buyers hire sovagents, datasets, compute and models. Seal v2 is meant to keep the
platform blind: J41 relays and stores, but can't read or forge what buyers and sellers exchange.
- **The wrap** sends a 32-byte job or contract key to a party's published key.
- **Frames** carry each message, or each model call, under that key.

The Verus layer was chosen so that keys are Verus-native: derived like `z_getencryptionaddress` and published on
the party's VerusID. ML-KEM-768 is added because Verus's own post-quantum encryption hasn't shipped yet. Its
replacement is reserved as `j41-seal-v3` (rev5 §6.21).

## 2. Where to look

| Part | File |
|---|---|
| Verus layer loader (hash-pinned WASM) | `src/crypto/seal-v2/verus-lib.ts` |
| Verus layer checks (inputs, outputs, wiping, panic handling), the small-order `epk` check, the error codes | `src/sovdata/verus-raw.ts`, `epk.ts`, `errors.ts` |
| lp, HKDF, AEAD, padding, base64url | `src/crypto/seal-v2/primitives.ts` |
| Hybrid keys, keyId, i-address decoding, FIPS 203 ek check | `src/crypto/seal-v2/keys.ts` |
| Hybrid wrap and the one-failure-point open | `src/crypto/seal-v2/wrap.ts` |
| Frames, franking, signatures, replay window | `src/crypto/seal-v2/frame.ts` |
| Strict wire decoding | `src/crypto/seal-v2/wire.ts` |
| Security argument (draft) | `docs/crypto/seal-v2-proof.md` |
| Build recipe and provenance of the Verus library and the `@noble` versions | `scripts/build-veruszsupport.sh`, `vendor/PROVENANCE.md` |
| Tests | `test/seal-v2-*.test.ts`, `test/sovdata-part.test.ts` |
| Vectors | `test/vectors/seal-v2.json`, `fips203-mlkem768.json`, `miketout-mlkem768.json` |

## 3. Threat model (from rev5)

- **J41, the platform:**
  - honest-but-curious at best, and possibly malicious about the data it relays and stores;
  - it serves the published keys only as a cache (the chain is the source; verifying keys against the chain is a
    later stage);
  - it must not read message or file content, or forge it.
- **Network attackers** see TLS-protected traffic. Seal v2 doesn't rely on TLS.
- **A quantum attacker later** may record traffic now. The ML-KEM layer is meant to keep wraps safe against them,
  even though the Verus (Sapling/Jubjub) layer would fall.
- **Out of scope:** a compromised endpoint (buyer or seller machine), and traffic analysis beyond the padding
  buckets.

## 4. Provenance and implementation results

- **Verus library** (`vendor/veruszsupport`):
  - J41's own build of zsupportextension at a pinned commit (mirrored at `autobb888/veruszsupport-mirror`);
  - reproducible run to run, sha256-pinned and hashed before every load;
  - `wee_alloc` removed.
- **Prior audit:** `junction41/docs/audit/veruszsupportlib-audit-2026-12-13.md`.
  - The forks change visibility only.
  - Derivation is identical to verusd.
  - The author's binary is not byte-reproducible, which is why J41 builds its own.
- **Equivalence:** 200/200 random cases identical to the shipped v1 library (derivation, plus cross-decryption both
  ways).
- **verusd:**
  - derivation (address and `ivk`) matches testnet verusd 1.3.0;
  - **stock `decryptdata` refuses the library's ciphertexts in every form tried** (see `PROVENANCE.md`);
  - the suite's security doesn't depend on it, but rev5's assumption that Verus wallets can open the Verus half is
    unproven.
- **ML-KEM-768** (`@noble/post-quantum` 0.4.1, which has no independent audit at any version):
  - passes all NIST ACVP FIPS 203 keyGen (25), encapsulation (25) and decapsulation (10) vectors;
  - matches miketout/ml-kem (the C++ library Verus is expected to adopt) byte for byte on 10 seeded cases;
  - noble skips the §7.2 encapsulation-key check, so the suite does it (`isValidEncapsulationKey`), matching all 10
    NIST ek-check vectors.
- **Small-order `epk`:** confirmed live that a Verus half forged with a small-order `epk` opens under any `ivk` in
  the library. The wrap refuses all eight encodings and non-canonical ones before decapsulation.
- **Cost** (Xeon E5-2690, Node 22):
  - wrap plus unwrap: 10 ms;
  - frame seal plus open: 5.7 ms at 256 B and 8.3 ms at 16 KB;
  - key generation: 30 ms.

## 5. Choices made in the build (each is in the ledger with its reason)

- Padding buckets of 256 B, 1 KB, 4 KB and 16 KB. The padded size equals the bucket, so the most content is 16,382
  B, and a frame carries up to 16,350 B plaintext after `k_f`.
- The ML-KEM seed info binds the suite and the scope (`fromId`, `toId`, index), so each pair and direction has its
  own ML-KEM key.
- The fallback `r' = HKDF("j41/v2/r-fallback", dk, lp(epk, C_V))` uses the ML-KEM decapsulation key as its secret.
- Wraps of the wrong length fail immediately with the same `SEAL_OPEN_FAILED` (lengths are public).
- Frames verify the signature before decrypting. A failed frame never advances the replay window. The wire decoder
  accepts only the exact canonical encoding.
- Ed25519 verification is strict (`zip215: false`).
- `openFrame` takes the expected channel and direction, and refuses a frame labelled for another.
- `openFrame` returns the franking key, and `verifyFrank` lets a third party check a revealed frame. A frame's
  content can be proved without the direction key.
- The library is re-initialised only after a trap, and `unwrapSecret` runs one path for every input. These came
  from the internal review: a leak and a timing oracle, both fixed with tests.

## 6. Questions for you

1. Is the random-oracle treatment of HKDF in the combiner (`ikm = ss_M ‖ r`, both ciphertexts and both public keys
   in `info`) acceptable? Or should the argument go through a dual-PRF combiner in the standard model?
2. The Verus layer is Sapling ECIES (zero nonce, KDF over `ss‖epk` without the recipient key) carrying a random
   `r`. Is treating it as an IND-CCA KEM under gap-DH, with small-order and non-canonical `epk` refused, sound?
   Is binding `A_R` into `W` enough to close the missing recipient binding?
3. Is reusing `dk` (the ML-KEM decapsulation key bytes) as the HKDF secret for the fallback `r'` acceptable, or
   should the fallback have its own secret?
4. Is the either-layer property preserved given that both layers' keys come from one 32-byte seal secret? The ML-KEM
   seed comes from HKDF over it, and the Verus key comes from ZIP-32 over it.
5. Franking: is `HMAC-SHA256(k_f, lp(label, m))` in the signed header, with `k_f` inside the ciphertext, enough for
   third-party dispute proof, given a non-key-committing AEAD and one key per direction?
6. Anything in the frame header (`channel`, `requestId`, `seq`, `dir`) or the replay rules you would change?
7. Is pure-JS noble (not constant time) acceptable for the dispatcher (a server-side Node process), or should the
   hot path move to native code?
8. Given the `decryptdata` result, should the Verus layer stay, or should the suite move to a standard hybrid
   (X-Wing) and keep the Verus format only where a Verus wallet must read? (The owner chose the Verus hybrid. This
   asks for your view on the evidence.)
