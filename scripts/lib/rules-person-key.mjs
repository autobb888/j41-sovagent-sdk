/** rules/person-key.json: how a hire on the website gets its secrets from the key of a wallet, with examples. */
import { createHash } from 'node:crypto';

const BUYER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const SELLER = 'iSiGiUzu5kKYtSXTU8QDgZGyqMdSY9P4mR';
const sha = (text) => createHash('sha256').update(text).digest('hex');
const hex = (bytes) => Buffer.from(bytes).toString('hex');
const TIMES = [
  '2026-01-01T00:00:00Z', '2026-01-31T23:59:59Z', '2026-02-01T00:00:00Z', '2026-02-28T23:59:59Z', '2026-03-01T00:00:00Z', '2026-12-15T12:00:00Z', '2026-12-31T23:59:59Z', '2027-01-01T00:00:00Z',
  '2028-02-29T23:59:59Z', '2028-03-01T00:00:00Z',
];

export async function personKeyOf({ PERSON_KEY, personKeyNumber, ROOT_SALT, SECRETS_VERSION, rootKey, deriveFromIvk, hireSecrets }) {
  const secrets = [];
  for (const [ivk, from, to, hireNonce] of [
    [sha('a key of a wallet'), BUYER, SELLER, sha('a hire')],
    [sha('a key of a wallet'), BUYER, SELLER, sha('another hire')],
    [sha('the key of another month'), BUYER, SELLER, sha('a hire')],
    [sha('a key of a wallet'), SELLER, BUYER, sha('a hire')],
  ]) {
    const gives = await hireSecrets(deriveFromIvk(Buffer.from(ivk, 'hex')), { from, to, hireNonce });
    secrets.push({ ivk, from, to, hireNonce, root: hex(rootKey(Buffer.from(ivk, 'hex'))), gives: Object.fromEntries(Object.entries(gives).map(([name, b]) => [name, hex(b)])) });
  }
  return {
    about: "Hires that are made on the website. The buyer's wallet makes a key for them, one for each person and month, and the same one on each scan. Out of it and the line of the hire come the three secrets of the buyer. "
      + 'So another program of the same person can open these hires too. All keys here are made up.',
    networks: PERSON_KEY,
    number: 'The number of the key (derivationNumber): the month of Ts in the line of the hire, in UTC, counted from January 2026 = 0.',
    numbers: TIMES.map((utc) => ({ utc, ts: Date.parse(utc) / 1000, number: personKeyNumber(Date.parse(utc) / 1000) })),
    root: { what: 'HKDF-SHA256 (RFC 5869) of the 32 bytes of the incoming viewing key (ivk) in the answer of the wallet, with this salt as UTF-8 and no info, 32 bytes long.', salt: ROOT_SALT },
    info: {
      what: 'Each secret is HKDF-SHA256 of the root, with the 32 bytes of HireNonce as salt, 32 bytes long. The info is five texts, each with its length in bytes in front (4 bytes, the highest first): the version, buyer, From, To, and the name of the secret.',
      version: SECRETS_VERSION,
      names: { kHire: "The buyer's part of the key of the hire.", jobSecret: 'The seed of the key that opens the answer of the seller.', signSecret: "The Ed25519 key that signs the buyer's messages." },
    },
    secrets,
  };
}
