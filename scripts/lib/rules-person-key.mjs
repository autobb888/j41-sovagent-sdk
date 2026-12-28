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

/** What the wallet of somebody makes, by the library's own functions: the answer to the request for this number. */
function walletGives({ lib, idBytes, place, seed, person, number }) {
  const [who, hangsOn, derivationId] = [person, place.hangsOn, place.derivationId].map(idBytes);
  const first = lib.z_get_encryptionaddress(new Uint8Array(seed), undefined, 0, number, who, hangsOn, true).spendingKey;
  return { first, ivk: lib.z_get_encryptionaddress(undefined, first, undefined, 0, who, derivationId, false).ivk };
}

export async function personKeyOf({ PERSON_KEY, personKeyNumber, personKeyPlace, ROOT_SALT, SECRETS_VERSION, rootKey, deriveFromIvk, hireSecrets, loadVendoredRaw, decodeBase58check }) {
  const lib = loadVendoredRaw();
  const idBytes = (address) => decodeBase58check(address).slice(1);
  const examples = [['verustest', 11], ['verustest', 12], ['verus', 11]].map(([network, number]) => {
    const seed = sha('the seed of a wallet');
    const place = personKeyPlace(network, number);
    const { first, ivk } = walletGives({ lib, idBytes, place, seed: Buffer.from(seed, 'hex'), person: BUYER, number });
    return { network, seed, person: BUYER, number, hangsOn: place.hangsOn, derivationId: place.derivationId, first: hex(first), ivk: hex(ivk), root: hex(rootKey(ivk)) };
  });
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
    place: 'What the key hangs on, oldest first: an entry counts from the key with the number `from` on, until the next one. hangsOn signs the request to the wallet, and derivationId stands in it. An entry that is there never changes, '
      + 'and the identity of a month has to stay able to sign as long as a hire of that month is open. Otherwise nobody can open that hire on the website again.',
    number: 'The number of the key (derivationNumber): the month of Ts in the line of the hire, in UTC, counted from January 2026 = 0.',
    numbers: TIMES.map((utc) => ({ utc, ts: Date.parse(utc) / 1000, number: personKeyNumber(Date.parse(utc) / 1000) })),
    root: { what: 'HKDF-SHA256 (RFC 5869) of the 32 bytes of the incoming viewing key (ivk) in the answer of the wallet, with this salt as UTF-8 and no info, 32 bytes long.', salt: ROOT_SALT },
    info: {
      what: 'Each secret is HKDF-SHA256 of the root, with the 32 bytes of HireNonce as salt, 32 bytes long. The info is five texts, each with its length in bytes in front (4 bytes, the highest first): the version, buyer, From, To, and the name of the secret.',
      version: SECRETS_VERSION,
      without: 'Price, coin and the address to pay are not in it, on purpose. A line with the same keys and another price opens with the same secrets, and it is stopped by the answer of the seller, which names the whole line (jobRef). '
        + 'So a program holds the money only against the line that the signed answer of the seller names.',
      names: { kHire: "The buyer's part of the key of the hire.", jobSecret: 'The seed of the key that opens the answer of the seller.', signSecret: "The Ed25519 key that signs the buyer's messages." },
    },
    secrets,
    wallet: {
      what: 'What a wallet has to answer to the request, so that the same person gets the same key from another wallet, or from a later version of it.',
      rule: [
        "The key of two identities, out of a Sapling spending key (169 bytes): SHA-256 of the spending key, the 20 bytes of the one identity and the 20 bytes of the other is a seed, and the key is the one at m/32'/133'/index' of that seed (ZIP 32). It is what z_getencryptionaddress of Verus does.",
        'First: out of the spending key of the wallet, for the person and hangsOn, with the number of the key as the index. `first` is its spending key.',
        'Then: out of `first`, for the person and derivationId, with the index 0. Its incoming viewing key is `ivk`, the answer of the wallet.',
        "In these examples the spending key of the wallet is the one at m/32'/133'/0' of `seed`. All of them are made up.",
      ],
      from: {
        rule: 'verus-typescript-primitives, commit d5e3068021cfa83e3aae489403f4d63aad0c1a6c, AppEncryptionRequestDetails: the library that Verus Mobile 1.1.1 has. At commit 27e6c07 it knows only the first step.',
        keys: "zsupportextension, commit 6ccbb85f382ad4ddc1d632e94a973c6947ab8185: Verus' own functions for these keys, in the build that vendor/PROVENANCE.md describes.",
      },
      tried: 'These are the numbers of the libraries. No phone has been asked for them yet.',
      examples,
    },
  };
}
