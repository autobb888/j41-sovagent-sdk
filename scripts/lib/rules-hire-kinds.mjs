/** rules/hire-kinds.json: what stands in the sealed order of a computer, a model or data, the keys that the buyer makes for it, and the sealed question for a price, with examples. */
import { createHash } from 'node:crypto';

const BUYER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const SELLER = 'iSiGiUzu5kKYtSXTU8QDgZGyqMdSY9P4mR';
const sha = (text) => createHash('sha256').update(text).digest();
const hex = (bytes) => Buffer.from(bytes).toString('hex');

/** The terms of a sealed sale: the examples and the refusals of the goldens, as this code sees them. */
function saleTermsOf({ sealedSaleTerms, saleAmount, hashes }, { records, v3, v3Refused }) {
  const read = ({ input, record }) => sealedSaleTerms(input, records[record], hashes);
  const used = new Set([...v3, ...v3Refused].map(({ record }) => record));
  return {
    what: 'What the object in the text of an order for data has to be. `v` is 3. `buy` is `rows` with the question (`where`, and `q`, `sort` and `limit` where the buyer has them) and with `rows` and `bytes` as the seller answered them, or `whole` with none of these: '
      + 'then rows and bytes are those of the edition in the catalog. `price` is for one row, or for the whole. `sealTo` is the address of the sale (extraKeys). `hash` is SHA-256 of the text: it stands as `terms` in the manifest of the delivery. '
      + 'Edition, price, rows and bytes are for the program of the seller to compare with its catalog and its rows: Junction41 does not get this text.',
    records: Object.fromEntries(Object.entries(records).filter(([name]) => used.has(name))),
    examples: v3.map((c) => {
      const r = read(c);
      if (!r.ok) throw new Error(`hire-kinds: "${c.name}": ${r.message}`);
      return { what: c.name, record: c.record, given: c.input, text: r.canonical, hash: r.hash, amount: saleAmount(r.terms) };
    }),
    refused: v3Refused.map((c) => {
      const r = read(c);
      if (r.ok) throw new Error(`hire-kinds: "${c.name}" isn't refused`);
      return { what: c.name, record: c.record, given: c.input, why: r.message };
    }),
  };
}

/** The sealed question for the price of some rows, and answers to it. */
const priceQuestionOf = ({ PRICE_ANSWERS }, { note: _, ...vectors }) => ({
  what: 'Before somebody buys rows, their program asks that of the seller how many fit and how long they are, and Junction41 passes both on without being able to read them. A whole dataset and a skill need no question: price and size stand in the catalog.',
  question: 'POST /v1/datasets/:seller/question {"v":2,"packet","wrap"}. The packet has the form of the one of an order, with a number of its own in `hireNonce`. Its key is HKDF-SHA256 of kHire with the salt j41/v2/question; the info is `hireNonce` as text, with its length in front (4 bytes, the highest first). '
    + 'Sealed in it is the canonical JSON `text`, filled up as an order is, and no key of a commit in front of it. The wrap holds kHire for the intake key of the seller, as the one of an order does, with the purpose hire-question and with - in the place of the VerusID of the buyer. kHire is 32 random bytes, new for every question and never the one of a hire.',
  answer: 'One line {"n","c"}, base64url. Its key is HKDF-SHA256 of kHire with the salt j41/v2/answer; the info is `hash`, SHA-256 of the packet as 64 hex digits, with its length in front. `n` is 24 random bytes, new for every answer. Authenticated with it: the text j41/v2/answer and `hash`, each with its length in front. '
    + 'The text is filled up to 256 bytes, whatever it says. It is canonical JSON: {"bytes","editionSha256","rows"}, or {"code"} with one of `codes`. The program of the buyer refuses more rows than the limit or than the edition has, more bytes than the edition has, fewer bytes than rows, another edition, and a code that it does not know.',
  codes: PRICE_ANSWERS,
  example: vectors,
});

export async function hireKindsOf(sdk, made) {
  const { EXTRA_KEYS_VERSION, extraKey, HIRE_ORDER_BYTES, HIRE_TEXT_MAX, orderText, readOrderText, saleKeyPair, sshLine, sshPublicKey } = sdk;
  const examples = [];
  for (const [name, from, to] of [['a hire', BUYER, SELLER], ['another hire', BUYER, SELLER], ['a hire', SELLER, BUYER]]) {
    const jobSecret = new Uint8Array(sha(name));
    const [ssh, data] = ['ssh', 'data'].map((key) => extraKey(jobSecret, key));
    const sale = await saleKeyPair(jobSecret, { from, to });
    examples.push({ jobSecret: hex(jobSecret), from, to, ssh: { key: hex(ssh), line: sshPublicKey(ssh) }, data: { key: hex(data), sealTo: hex(sale.address), viewingKey: hex(sale.ivk) } });
  }
  const [{ ssh: { line: ssh }, data: { sealTo } }] = examples;
  const terms = { v: 3, dataset: 'city-prices', edition: 4, editionSha256: hex(sha('an edition')), buy: 'whole', price: '2.5', sealTo };
  const example = (kind, says) => ({ says, text: orderText(kind, says) });
  /** Each with the code that says why. */
  const refused = (kind, texts) => texts.map(([what, text]) => {
    try { readOrderText(kind, text); } catch (e) { return { what, text, code: e.code }; }
    throw new Error(`hire-kinds: "${what}" isn't refused`);
  });
  const json = (o) => JSON.stringify(o);
  const good = { note: '', ssh, v: 1 };
  const line = (it) => ['another line for ssh', json({ ...good, ssh: it })];

  return {
    about: 'What is new where a computer, a model or data is hired: what stands in the sealed text of the order, two keys that the buyer makes, and the sealed question for a price. The rest is that of every sealed hire: the signed lines, the packet, the messages and the files. '
      + 'The hash of the text (DescCommit) stands in the signed line whatever the kind is. All keys here are made up.',
    texts: {
      what: 'The text by the kind of the listing. A program that sells opens the order, and holds the text to the kind of its own listing. A text that is refused is no order: it declines.',
      limits: { characters: HIRE_TEXT_MAX, bytes: HIRE_ORDER_BYTES, what: "Words, and the note for a computer, have at most so many characters, counted in units of UTF-16 as `length` counts them. The whole text has at most so many bytes, whatever the kind." },
      kinds: {
        work: { listing: 'agent', what: 'The words of the buyer.', examples: [example('work', 'Translate the notes of 3 May.')], refused: [] },
        computer: {
          listing: 'gpu-rental',
          what: 'Canonical JSON (RFC 8785) with exactly these three. `ssh` is the public half of the key that the buyer comes with: `ssh-ed25519`, one space, and the base64 of the 51 bytes of the key, with nothing in front, behind or below it. '
            + 'Take the 32 bytes of the key out of it, and write the line for the computer anew from them. `note` holds words of the buyer.',
          examples: [example('computer', { note: '', ssh }), example('computer', { note: 'With "CUDA" 12,\nplease. Größe: 80 GB', ssh })],
          refused: refused('computer', [
            ['words', 'A computer with 80 GB.'], ['no version', json({ note: '', ssh })], ['another version', json({ ...good, v: 2 })], ['a field that nobody knows', json({ ...good, x: 1 })], ['fields in another order', json({ v: 1, note: '', ssh })],
            ['a space behind', `${json(good)} `], line(`${ssh} me@home`), line(`command="true" ${ssh}`), line(`${ssh}\n${ssh}`), line(ssh.replace('ssh-ed25519', 'ssh-rsa')), line(ssh.slice(0, -1)),
          ]),
        },
        model: { listing: 'api-endpoint', what: 'The words of the buyer.', examples: [example('model', 'For my own program, about 2,000 calls a day.')], refused: [] },
        data: {
          listing: 'dataset',
          what: 'The terms of the sale as canonical JSON, for a dataset and for a skill. Whether they are good terms is another check, and it needs the catalog of the seller.',
          examples: [example('data', terms)],
          refused: refused('data', [['words', 'All prices of May.'], ['a list', '[]'], ['fields in another order', json(terms)], ['a number written in another way', orderText('data', terms).replace('"v":3', '"v":3.0')]]),
        },
      },
    },
    extraKeys: {
      what: 'HKDF-SHA256 (RFC 5869) of the 32 bytes of jobSecret, the secret of the buyer that opens the answer of the seller, without a salt, 32 bytes long. The info is two texts, each with its length in bytes in front (4 bytes, the highest first): the version, and the name of the key.',
      version: EXTRA_KEYS_VERSION,
      names: {
        ssh: 'The seed of the Ed25519 key that opens the computer. `line` is its public half, as it stands in the order.',
        data: "The seed for z_getencryptionaddress of Verus, with From and To of the signed line and the index 0. `sealTo` is the address of the sale in its terms (43 bytes), and `viewingKey` opens what is sealed to it. In a complaint the buyer shows this one, never the seed.",
      },
      examples,
    },
    ssh: { what: 'An Ed25519 key of 32 bytes as a line.', examples: [new Uint8Array(32), new Uint8Array(32).fill(255)].map((key) => ({ key: hex(key), line: sshLine(key) })) },
    saleTerms: saleTermsOf(sdk, made.datasetTerms),
    priceQuestion: priceQuestionOf(sdk, made.priceQuestion),
  };
}
