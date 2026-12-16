/**
 * Writes test/fixtures/sovdata-wallet-answer.json: what a phone wallet answers to a key request, in the bytes Verus's
 * own verus-typescript-primitives writes. The website reads the same file.
 *
 *   npx tsx scripts/make-wallet-answer-vectors.mjs <path to verus-typescript-primitives>
 *
 * The path is an argument because the wallet's version is the one the backend pins, newer than this repo's. The keys
 * come from fixed seeds; sealing is random, so a second run gives other ciphertexts for the same answers.
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { loadVendoredRaw } from '../src/crypto/seal-v2/verus-lib.ts';

const OUT = path.join(import.meta.dirname, '..', 'test', 'fixtures', 'sovdata-wallet-answer.json');
const SELLER = new Uint8Array(20).fill(2);
const BUYER = new Uint8Array(20).fill(3);

if (process.argv.length !== 3) {
  console.error('Usage: npx tsx scripts/make-wallet-answer-vectors.mjs <path to verus-typescript-primitives>');
  process.exit(2);
}
const require = createRequire(import.meta.url);
const P = require(path.resolve(process.argv[2]));
const { toBase58Check } = require(path.resolve(process.argv[2], 'dist/utils/address'));
const raw = loadVendoredRaw();
const hex = (b) => Buffer.from(b).toString('hex');
/** The raw library, because the answer holds the extended viewing key, which our own wrapper throws away. */
const keys = (seed, index, spending = false) =>
  raw.z_get_encryptionaddress(new Uint8Array(32).fill(seed), undefined, undefined, index, BUYER, SELLER, spending);
const read = (object, bytes) => {
  object.fromBuffer(Buffer.from(bytes));
  return object;
};

function answer(name, n, { withRequestId = false, wrapped = false, spending = false }) {
  const requestId = Buffer.from(Array.from({ length: 20 }, (_, i) => 16 * n + i));
  const oneTime = keys(100 + n, 0);
  const sale = keys(n, n, spending);
  const details = new P.AppEncryptionResponseDetails({
    requestID: withRequestId ? P.CompactIAddressObject.fromAddress(toBase58Check(requestId, P.I_ADDR_VERSION)) : undefined,
    incomingViewingKey: Buffer.from(sale.ivk),
    extendedViewingKey: read(new P.SaplingExtendedViewingKey(), sale.extfvk),
    address: read(new P.SaplingPaymentAddress(), sale.address),
    extendedSpendingKey: spending ? read(new P.SaplingExtendedSpendingKey(), sale.spendingKey) : undefined,
  });
  const bare = details.toBuffer();
  const plain = wrapped
    ? new P.VdxfUniValue({ values: [{ [P.DataDescriptorKey.vdxfid]: new P.DataDescriptor({ objectdata: bare }) }] }).toBuffer()
    : bare;
  const sealed = raw.encrypt_v_data(oneTime.address, new Uint8Array(plain), false);
  return {
    name,
    oneTime: { address: hex(oneTime.address), ivk: hex(oneTime.ivk) },
    epk: hex(sealed.ephemeralPublicKey),
    objectdata: hex(sealed.encryptedData),
    expect: spending
      ? { refused: 'SEAL_SPENDING_KEY' }
      : {
          address: hex(sale.address),
          ivk: hex(sale.ivk),
          requestId: withRequestId ? hex(requestId) : null,
          wrapped,
        },
  };
}

const fixture = {
  note: 'Throwaway keys, made for this file by scripts/make-wallet-answer-vectors.mjs from fixed seeds. Nothing else was ever sealed to them.',
  answers: [
    answer('bare, no request id', 1, {}),
    answer('bare, with a request id', 2, { withRequestId: true }),
    answer('wrapped, no request id', 3, { wrapped: true }),
    answer('wrapped, with a request id', 4, { wrapped: true, withRequestId: true }),
    answer('with a spending key', 5, { withRequestId: true, spending: true }),
  ],
};
writeFileSync(OUT, JSON.stringify(fixture, null, 2) + '\n');
console.log(`${fixture.answers.length} answers written to ${path.relative(process.cwd(), OUT)}`);
