# j41-seal-v2: security argument (DRAFT for the outside reviewer)

> **Draft.** Written by the implementer, not a cryptographer, and not yet reviewed. It states what the wrap and the
> frames are meant to achieve, the assumptions, and a game-based argument the reviewer can check or replace (a
> CryptoVerif model is welcome). Nothing built on seal v2 is called "sealed" or "encrypted" to users until the
> outside review passes.

Code: `src/crypto/seal-v2/` (`wrap.ts`, `frame.ts`, `keys.ts`, `verus-lib.ts`, `primitives.ts`, `wire.ts`).
The checks around the Verus library, the small-order `epk` check and the error codes are in `src/sovdata/`
(`verus-raw.ts`, `epk.ts`, `errors.ts`).
Vectors: `test/vectors/seal-v2.json`.

## 1. Objects

**Recipient key.** `pk = (A_R, ek_R)`, `sk = (ivk_R, dk_R)`.
- `A_R = (d, pk_d)` is a Sapling payment address from Verus's `z_getencryptionaddress(seed, fromId, toId, index)`,
  with `pk_d = [ivk_R]·g_d` and `g_d` the diversified base.
- `(ek_R, dk_R)` is an ML-KEM-768 key pair from `keygen(d‖z)`, with `d` and `z` drawn from HKDF over the same seal
  secret, the suite and the scope.
- `keyId = SHA-256(lp("j41/v2/keyid", A_R, ek_R))`.

**The Verus layer, as a KEM `K_V`.** Encaps picks a random 32-byte `r` and returns `(c_V = (epk, C_V), r)`:
- `esk` is random, `epk = [esk]·g_d`, `ss = [esk]·pk_d`;
- `k_V = BLAKE2b-256("Zcash_SaplingKDF", repr(ss) ‖ epk)`;
- `C_V = ChaCha20-Poly1305(k_V, nonce 0, r)`.

Decaps computes `ss = [ivk]·epk` (cofactor-cleared) and opens `C_V`. The KDF does **not** hash `pk_d` (§4.2).

**The ML-KEM layer, as a KEM `K_M`.** ML-KEM-768 (FIPS 203), with implicit rejection.

**The wrap.** This is a KEM-DEM. The hybrid KEM `K_H` returns `c = (epk, C_V, ct_M)` and
`W = HKDF-SHA256(salt "j41/v2/hybrid-wrap", ikm ss_M ‖ r, info lp(ct_M, epk, C_V, A_R, SHA-256(ek_R), ctx))`, where
`ctx = lp(suite, jobRef, sender, recipient, keyId, purpose)`. The DEM is XChaCha20-Poly1305 under `W`, with a random
192-bit nonce and `aad = ctx`, sealing the 32-byte secret `S`.

**Decaps of `K_H`.**
1. If `epk` is a small-order point or a non-canonical encoding, or `C_V` doesn't open, set
   `r = HKDF("j41/v2/r-fallback", dk_R, lp(epk, C_V))`.
2. `ss_M = ML-KEM.Decaps(dk_R, ct_M)`, which rejects implicitly.
3. Recompute `W`.

Every failure surfaces at the DEM as `SEAL_OPEN_FAILED`.

## 2. Goals

- **G1. IND-CCA of the wrap, if either layer holds.** An adversary who knows `pk`, sees the challenge wrap of
  `S_0` or `S_1` (chosen by it), and can ask to open any other `(wrap, ctx)` learns nothing about the bit. This
  holds if gap-DH on Jubjub holds **or** ML-KEM-768 is IND-CCA, with the other primitives as in §3.
- **G2. No mix-and-match.** Halves of different wraps, or a re-encryption of the same `r` or the same `ss_M`, do not
  open (a consequence of G1's argument).
- **G3. Frames.** A frame:
  - is confidential and integral under the direction key;
  - is unforgeable by anyone without the sender's Ed25519 key, including the platform relaying it;
  - is accepted at most once per (channel, direction), provided the caller keeps that window, including across
    restarts;
  - commits the sender to one plaintext (franking).

## 3. Assumptions

| Name | Used for |
|---|---|
| A1. Gap-DH in Jubjub's prime-order subgroup, with base `g_d` | `K_V` |
| A2. ChaCha20-Poly1305 is a one-time secure AEAD under a fresh uniform key (zero nonce, as in Sapling) | `K_V` |
| A3. HKDF-SHA256 (Extract and Expand) is a random oracle; equivalently, a dual PRF in `ikm` for the standard-model variant of the combiner | `W`, the ML-KEM seeds, `r'` |
| A4. ML-KEM-768 is IND-CCA (FIPS 203) | `K_M` |
| A5. XChaCha20-Poly1305 with random 192-bit nonces is an AEAD (IND-CPA and INT-CTXT) | DEM, frames |
| A6. Ed25519 under strict RFC 8032 verification is SUF-CMA | frames |
| A7. HMAC-SHA256, as a function of both its 32-byte key and its message, is collision-resistant (this reduces to SHA-256 collision resistance) | franking |
| A8. BLAKE2b-256 (Sapling KDF) is a random oracle | `K_V` |

## 4. Argument for G1 (KEM-DEM plus the either-or combiner)

By the KEM-DEM composition theorem (Cramer–Shoup), the wrap is IND-CCA if `K_H` is IND-CCA and the DEM is one-time
AE (A5; the random nonce is harmless). So it suffices to show that `K_H` is IND-CCA if either `K_V` or `K_M` is.
`K_H` has the shape of the random-oracle combiner of Giacon, Heuer and Poettering ("KEM combiners", PKC 2018):
`W = H(k_1, k_2, c_1, c_2)`, with both keys and both ciphertexts in the hash input. Here the input also carries the
two public keys and the context. Their result is that this combiner is IND-CCA if at least one input KEM is. We
check that our differences don't break it.

### 4.1 Case A: `K_V` is IND-CCA (gap-DH holds); ML-KEM may be broken

- **G0.** The IND-CCA game for `K_H`.
- **G1.** The reduction `B` gets `A_R` and a `K_V` decapsulation oracle from its own challenger. It generates
  `(ek_R, dk_R)` itself, so it can compute both `ss_M` and the fallback `r'` (it holds `dk_R`). It embeds its
  `K_V` challenge `(c_V*, r_b)` into the challenge.
- **Decryption queries:**
  - with `(epk, C_V) ≠ c_V*`: answered with `B`'s `K_V` oracle, or with `r'` when the oracle rejects or `epk` is
    unsafe;
  - with `(epk, C_V) = c_V*`: `r` is the unknown challenge value. Every such query has `info ≠ info*`, or `ctx`
    differs, or it is the challenge itself. In the random-oracle model, `W` for such a query is
    `H(ss_M‖r*, info)` with `info ≠ info*`, which `B` answers with fresh random values. It stays consistent
    unless the adversary queries `H` at `ss_M‖r*` for some `info`. That would reveal `r*` and break `K_V`'s
    one-wayness, which IND-CCA implies.
- **G2.** Replace `r*` by a uniform independent value: `|Pr[G1] − Pr[G2]| ≤ Adv^{ind-cca}_{K_V}(B)`. Now `W*` is
  uniform except at points the adversary asks `H` (≤ `q_H · 2^-256`).
- **The fallback matters here.** Because a failed Verus half doesn't stop decapsulation, the decryption oracle
  never reveals *why* a query failed, and `B` can simulate the failure with `dk_R` alone.
- **The code matches.**
  - `unwrapSecret` always calls the library, always computes the fallback, and picks `r` with a mask, not a branch.
  - A test pins that unwrap time doesn't depend on whether the Verus half opened.
  - The first build re-initialised the library on every refusal. That made a failed Verus half about 2.4 ms
    slower, which is an oracle (review I1, fixed).
  - Finer-grained constant time is out of scope (§6).

### 4.2 Case B: `K_M` is IND-CCA; the Verus layer may be broken (for example, a quantum attacker)

- `B` generates the Verus key itself, so it knows `ivk_R` and can run `K_V` decapsulation.
- **The fallback needs a step of its own.** `B` cannot compute the fallback
  `r' = H("j41/v2/r-fallback", dk_R, lp(epk, C_V))`, because `dk_R` belongs to the ML-KEM challenger.
  - In the random-oracle model, `B` answers fallback values with a lazily sampled random function of
    `(epk, C_V)`. This is consistent unless the adversary queries `H` with `dk_R` as the key material.
  - `B` tests every candidate it sees there against `ek_R`, by decapsulating a ciphertext it encapsulated itself.
    So such a query hands `B` the decapsulation key and wins its game.
  - The loss is bounded by `Adv^{ind-cca}_{K_M}`.
  - A fallback secret independent of both layers (a third HKDF output of the seal secret) would remove this step.
    The code follows rev5 and uses `dk_R`. The packet (question 3) asks the reviewer which they prefer.
- It embeds the ML-KEM challenge `(ct_M*, k_b)`. Queries with `ct_M ≠ ct_M*` use the ML-KEM decapsulation oracle.
  Queries with `ct_M = ct_M*` and a different `info` are answered by programming `H`, as above.
- **Why `epk`, `C_V`, `A_R` and `H(ek_R)` must be in `info`.** An adversary who has broken the Verus layer knows
  `r*` and can re-encrypt it as `(epk', C_V') ≠ (epk*, C_V*)` (test: "a re-encrypted Verus half carrying the same r
  fails"). Without `epk` and `C_V` in `info`, that query has the same `ikm` and `info` as the challenge, so the
  oracle would open a query different from the challenge.
- **The Verus KDF gap.** The Verus KDF doesn't hash the recipient's `pk_d`, so one `c_V` can be valid under
  related keys. `A_R` in `info` ties `W` to the intended recipient, so a `c_V` replayed toward another address
  gives a different `W`.

### 4.3 Small-order `epk`

A small-order `epk` makes `ss` the identity under every `ivk`, so `K_V` loses all security for that ciphertext.
That was shown live: such a forged `C_V` opens under any `ivk` in the library.

`K_H` refuses these encodings by taking the fallback:
- the ten encodings of the eight small-order points (two of them, `x = 0` with the sign bit set, are
  non-canonical);
- any `y ≥ q`.

Test: "each of the eight small-order epk encodings is refused, even in an otherwise consistent wrap".

What the check guarantees is that `ss` is never the identity. That is the one case where `ss` doesn't depend on
`ivk`. It does **not** restrict `epk` to the prime-order subgroup: a mixed-order `epk` (an honest point plus a torsion
point) passes the check, and it doesn't need to fail it.
- Decapsulation clears the cofactor, so a torsion shift leaves `ss` unchanged.
- The KDF hashes the `epk` bytes, so a shifted `epk` gives a different `k_V`, and the original `C_V` doesn't open
  under it. The reviewer measured that the library refuses one.
- Only the holder of `esk` can make a new `C_V` for a shifted `epk`. Since `epk` and `C_V` are in `info`, that
  changes `W`.

## 5. Argument for G3 (frames)

- **Confidentiality and integrity.** Each direction has its own key, `HKDF("j41/v2/dir/b2s" | "…/s2b", contractKey,
  lp(suite))`. The body is XChaCha20-Poly1305 (A5) with a random nonce, and the canonical header is the `aad`.
- **Authenticity.** The sender signs `SHA-256(lp("j41/v2/frame", header, nonce‖ct))` with Ed25519 (A6, strict
  verification). The header includes `seq`, `dir`, `channel`, `requestId` and `commit`. The platform can drop or
  delay frames but can't forge or alter them.
- **Replay.** A sliding window of 64 to 4,096 accepts each `seq` at most once.
  - A frame advances the window only after its signature, AEAD and commitment all check.
  - Direction keys are shared by every channel of a contract, so a window belongs to one (channel, direction).
    `openFrame` refuses a frame labelled for another (review I2).
  - Persisting the window across restarts is the caller's job.
- **Franking.**
  - `commit = HMAC-SHA256(k_f, lp("j41/v2/frank", m))`, with `k_f` fresh inside the ciphertext and `commit` in the
    signed header.
  - The recipient refuses a mismatch.
  - To prove content to a third party (a dispute), the recipient reveals `(k_f, m)` with the frame. `openFrame`
    returns `k_f`. The third party runs `verifyFrank`, which checks two things:
    - the sender's signature over the header;
    - `commit = HMAC(k_f, lp(label, m))`, with `k_f` exactly 32 bytes. HMAC zero-pads a shorter key, so `k_f‖00`
      would otherwise give the same `commit`.

    The direction key is never revealed.
  - **Sender binding:** opening to a different `m'` later needs `HMAC(k_f', m') = commit`, a collision (A7).
  - **Receiver binding:** a receiver who wants to show `m' ≠ m` may pick any key `k_f'`. It needs
    `HMAC(k_f', lp(label, m')) = commit` for the honest `(k_f, m)` it holds. That is a second preimage over both
    arguments, which A7 rules out.
  - Poly1305 isn't key-committing. That doesn't matter here: each frame has one key, so the ciphertext opens to one
    plaintext, and franking binds that plaintext.

## 6. What this argument does not cover

1. **Side channels.** The JavaScript primitives (noble) and the WASM Verus library don't claim constant time.
2. **Multi-user and multi-challenge bounds.** The argument is single-key. With `keyId` and `ctx` in `info`, a
   hybrid argument extends it, losing a factor of the number of keys.
3. **Implementation fidelity.** For the Verus layer: a reproducible J41 build, equivalence with the shipped v1
   library, and derivation identical to verusd. Decryption by stock verusd is **not** shown. For ML-KEM: noble
   0.4.1 passes the FIPS 203 ACVP vectors and matches miketout/ml-kem. The FIPS 203 §7.2 encapsulation-key check is
   ours (`isValidEncapsulationKey`), because noble 0.4.1 skips it.
4. **Key custody, rotation and publication on the VerusID.** These are covered by rev5 §6.2–6.6, not here.
