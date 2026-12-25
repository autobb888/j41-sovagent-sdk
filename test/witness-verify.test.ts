import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { canonicalize } from 'json-canonicalize';

import { generateKeypair } from '../src/identity/keypair.js';
import { jcsDatahash, signDatahashOffline, verifyWitness, type NetworkName, type WitnessBlock } from '../src/identity/witness-verify.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'witness-golden.json'), 'utf-8'),
);

// A client stub matching the REAL getIdentityKeys response shape.
function mockClient(addresses: string[], minimumSignatures: number) {
  return {
    async getIdentityKeys(idOrName: string) {
      return {
        iaddress: idOrName,
        name: 'agentplatform.VRSCTEST@',
        primaryAddresses: addresses,
        minimumSignatures,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Stage 1 — canonicalization
// ---------------------------------------------------------------------------

test('stage1: JCS(record) equals golden _jcs', () => {
  assert.equal(canonicalize(golden.record), golden._jcs);
});

test('stage1: jcsDatahash(record) equals golden _datahash', () => {
  assert.equal(jcsDatahash(golden.record), golden._datahash);
});

// ---------------------------------------------------------------------------
// Stage 2 — signature verification (the acceptance gate)
// ---------------------------------------------------------------------------

test('stage2: golden record + witness -> verified:true', async () => {
  const client = mockClient(golden._signerAddresses, golden._minimumsignatures);
  const res = await verifyWitness(golden.record, golden.witness, client, golden._network);
  assert.deepEqual(res, { verified: true });
});

test('stage2: tampered record (amount+1) -> verified:false', async () => {
  const client = mockClient(golden._signerAddresses, golden._minimumsignatures);
  const tampered = { ...golden.record, amount: golden.record.amount + 1 };
  const res = await verifyWitness(tampered, golden.witness, client, golden._network);
  assert.equal(res.verified, false);
});

test('stage2: tampered signature -> verified:false', async () => {
  const client = mockClient(golden._signerAddresses, golden._minimumsignatures);
  const sig = golden.witness.signature as string;
  // NB: flipping the *last* base64 char of this blob is a no-op — the trailing
  // padding bits decode to identical bytes. Tamper a meaningful content byte
  // (char 10, inside the signature body) so the decoded signature truly differs.
  const pos = 10;
  const flipped = sig[pos] === 'A' ? 'B' : 'A';
  const tamperedSig = sig.slice(0, pos) + flipped + sig.slice(pos + 1);
  assert.notEqual(
    Buffer.from(sig, 'base64').toString('hex'),
    Buffer.from(tamperedSig, 'base64').toString('hex'),
    'tamper must change the decoded signature bytes',
  );
  const witness: WitnessBlock = { ...golden.witness, signature: tamperedSig };
  const res = await verifyWitness(golden.record, witness, client, golden._network);
  assert.equal(res.verified, false);
});

test('stage2: unsupported algorithm -> verified:false reason unsupported_algorithm', async () => {
  const client = mockClient(golden._signerAddresses, golden._minimumsignatures);
  const witness: WitnessBlock = { ...golden.witness, algorithm: 'ed25519' };
  const res = await verifyWitness(golden.record, witness, client, golden._network);
  assert.deepEqual(res, { verified: false, reason: 'unsupported_algorithm' });
});

test('stage2: signer not in primaryAddresses -> verified:false', async () => {
  // A valid signature but the resolver returns an unrelated address.
  const client = mockClient(['RHgk1DtAdtFxmAB6MsDqrKHDesbNRSXAfa'], 1);
  const res = await verifyWitness(golden.record, golden.witness, client, golden._network);
  assert.equal(res.verified, false);
});

test("stage2: a keys answer for another identity (a replayed genuine response) -> verified:false", async () => {
  const client = {
    async getIdentityKeys() {
      return { iaddress: 'i9zVRJfR62cPyjL4HB9pUbRbqtba1kVCEL', name: 'attacker@', primaryAddresses: golden._signerAddresses, minimumSignatures: 1 };
    },
  };
  const res = await verifyWitness(golden.record, golden.witness, client, golden._network);
  assert.deepEqual(res, { verified: false, reason: 'signer_keys_mismatch' });
});

// ---------------------------------------------------------------------------
// Who signed: Junction41's identity, or nobody
// ---------------------------------------------------------------------------

const PLATFORM = golden.witness.signedBy as string;
const OTHER = 'i9zVRJfR62cPyjL4HB9pUbRbqtba1kVCEL';
const KEY = generateKeypair('verustest');

/** The golden record, signed by KEY for the identity `signer`. `signedBy` is what the witness says about that. */
function signedFor(signer: string, { signedBy = signer, network = 'verustest' as NetworkName } = {}): WitnessBlock {
  const signature = signDatahashOffline({ wif: KEY.wif, signerIAddress: signer, datahashHex: jcsDatahash(golden.record), blockHeight: 1000, network });
  return { ...golden.witness, signedBy, signature, signatureHeight: 1000 };
}
/** Every identity has KEY, and always had. The answer names the i-address, as Junction41's does, also when a name was asked for. */
const client = {
  getIdentityKeys: async (id: string) => ({ ...(await mockClient([KEY.address], 1).getIdentityKeys(id)), iaddress: id.endsWith('@') ? PLATFORM : id }),
  getIdentityHistory: async ({ identity }: { identity: string }) => ({
    data: { history: [{ height: 1, identity: { identityaddress: identity, name: 'x', flags: 0, primaryaddresses: [KEY.address], minimumsignatures: 1 } }] },
  }),
};
const ON_CHAIN = { onChain: { minedAt: 1001, history: client.getIdentityHistory } };

async function withPlatform<T>(iAddress: string | undefined, run: () => Promise<T>): Promise<T> {
  const was = process.env.J41_PLATFORM_IADDRESS;
  if (iAddress === undefined) delete process.env.J41_PLATFORM_IADDRESS;
  else process.env.J41_PLATFORM_IADDRESS = iAddress;
  try {
    return await run();
  } finally {
    if (was === undefined) delete process.env.J41_PLATFORM_IADDRESS;
    else process.env.J41_PLATFORM_IADDRESS = was;
  }
}

for (const [where, opts] of Object.entries({ 'before it is written': {}, 'on chain': ON_CHAIN })) {
  const check = (witness: WitnessBlock, network?: NetworkName, more = {}) => verifyWitness(golden.record, witness, client, network, { ...opts, ...more });

  test(`signer, ${where}: a record that another identity signed isn't Junction41's`, async () => {
    await withPlatform(undefined, async () => {
      assert.deepEqual(await check(signedFor(PLATFORM)), { verified: true });
      assert.deepEqual(await check(signedFor(OTHER)), { verified: false, reason: 'signer_mismatch' });
    });
  });

  test(`signer, ${where}: an installation of one's own names its identity`, async () => {
    await withPlatform(OTHER, async () => {
      assert.deepEqual(await check(signedFor(OTHER)), { verified: true });
      assert.deepEqual(await check(signedFor(PLATFORM)), { verified: false, reason: 'signer_mismatch' });
      assert.deepEqual(await check(signedFor(PLATFORM), 'verustest', { platformIAddress: PLATFORM }), { verified: true });
    });
  });

  test(`signer, ${where}: where Junction41's identity isn't known, nothing is verified`, async () => {
    const onMainnet = signedFor(OTHER, { network: 'verus' });
    await withPlatform(undefined, async () => {
      assert.deepEqual(await check(onMainnet, 'verus'), { verified: false, reason: 'platform_iaddress_unpinned' });
      for (const network of ['mainnet', 'constructor', '']) {
        assert.deepEqual(await check(signedFor(OTHER), network as NetworkName), { verified: false, reason: 'unknown_network' });
      }
    });
    await withPlatform('', async () => {
      assert.deepEqual(await check(onMainnet, 'verus'), { verified: false, reason: 'platform_iaddress_unpinned' });
    });
    await withPlatform(OTHER, async () => {
      assert.deepEqual(await check(onMainnet, 'verus'), { verified: true });
    });
  });

  test(`signer, ${where}: a record with Junction41's name instead of its i-address counts, if that identity signed it`, async () => {
    await withPlatform(undefined, async () => {
      for (const signedBy of ['agentplatform@', 'agentplatform.VRSCTEST@']) {
        assert.deepEqual(await check(signedFor(PLATFORM, { signedBy })), { verified: true });
        assert.match((await check(signedFor(OTHER, { signedBy }))).reason ?? '', /^insufficient_signatures/);
      }
      assert.deepEqual(await check(signedFor(PLATFORM, { signedBy: 'somebody@' })), { verified: false, reason: 'signer_mismatch' });
    });
  });
}
