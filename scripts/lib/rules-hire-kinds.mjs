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

/** Orders of data and skills, with the catalog of the seller and what the seller finds in their copy, and what the program of the seller says to each. */
async function saleOrdersOf({ buildHireLine, checkSaleOrder, orderText }, sealTo) {
  const coin = (amount) => ({ currency: 'VRSCTEST', amount });
  const FIELDS = [{ name: 'city', type: 'string' }, { name: 'price', type: 'number' }];
  const prices = { datasetId: 'city-prices', kind: 'rows', fields: FIELDS, rows: 25000, bytes: 900000, pricing: coin('0.001'), wholePrice: coin('12.5'), status: 'active', edition: { number: 4, sha256: hex(sha('an edition')), rowsRoot: hex(sha('its rows')) } };
  const records = {
    prices,
    'prices, dearer': { ...prices, pricing: coin('0.002') },
    'prices, too large': { ...prices, bytes: 104857601 },
    'prices, off sale': { ...prices, status: 'retired' },
    guide: { datasetId: 'guide', kind: 'file', fields: [], rows: 0, bytes: 5000, wholePrice: coin('2'), status: 'active', edition: { number: 1, sha256: hex(sha('a file')), rowsRoot: null } },
    skill: { datasetId: 'tidy-notes', kind: 'package', fields: [], rows: 0, bytes: 700, wholePrice: coin('1.5'), status: 'active', format: 'skill-md', filesSha256: hex(sha('its files')), edition: { number: 2, sha256: hex(sha('a package')), rowsRoot: null } },
  };
  const all = ['prices', 'guide', 'skill'];
  const lineOf = (amount, more) => buildHireLine({
    from: BUYER, to: SELLER, service: 'data', form: 'offer', termsHash: hex(sha('the offer')), hireNonce: hex(sha('nonce')), descCommit: hex(sha('text')), packetHash: hex(sha('packet')), buyerSigKeyHash: hex(sha('key')), buyerJobKeyId: hex(sha('job key')),
    wrapHash: hex(sha('wrap')), amount, fee: '0.01', currency: 'VRSCTEST', payment: 'prepay', payTo: SELLER, sovguardToBuyer: null, sovguardToSeller: null, deadline: null, ts: 1798761600, ...more,
  });
  const whole = { v: 3, dataset: 'city-prices', edition: 4, editionSha256: prices.edition.sha256, buy: 'whole', price: '12.5', sealTo };
  const rows = { ...whole, buy: 'rows', where: [{ field: 'city', op: 'eq', value: 'Rome' }], rows: 100, bytes: 4000, price: '0.001' };
  const many = { rows: 20000, bytes: 700000 };
  const hundred = { rows: 100, bytes: 4000 };
  const the = (name) => ({ dataset: records[name].datasetId, edition: records[name].edition.number, editionSha256: records[name].edition.sha256, price: records[name].wholePrice.amount });
  const given = [
    ['some rows', rows, '0.1', hundred], ['the whole dataset', whole, '12.5', { rows: 25000, bytes: 900000 }], ['a file', { ...whole, ...the('guide') }, '2', { rows: 0, bytes: 5000 }], ['a skill', { ...whole, ...the('skill') }, '1.5', { rows: 0, bytes: 700 }],
    ['the price went up while the order was on its way, and the seller still gives both records', rows, '0.1', hundred, { from: ['prices, dearer', 'prices'] }],
    ['20,000 rows for the price of one', { ...rows, ...many }, '0.001', null], ['the order says one row, and 20,000 answer it', { ...rows, rows: 1, bytes: 40 }, '0.001', many], ['one byte more than was ordered', rows, '0.1', { rows: 100, bytes: 4001 }],
    ['the copy of the seller says nothing', rows, '0.1', {}], ['the copy is larger than one order may be', rows, '0.1', { rows: 25000, bytes: 104857601 }], ['a price of its own', { ...rows, price: '0.0001' }, '0.01', null],
    ['the price for one row, for the whole', { ...whole, price: '0.001' }, '0.001', null], ['the price of before, and the seller gives only the record of now', rows, '0.1', null, { from: ['prices, dearer'] }],
    ['a smallest part less than it costs', rows, '0.09999999', null], ['more than it costs', rows, '0.2', null], ['an edition that is gone', { ...rows, edition: 3 }, '0.1', null], ['a dataset that nobody sells here', { ...rows, dataset: 'films' }, '0.1', null],
    ['a dataset that was taken off sale', rows, '0.1', null, { from: ['prices, off sale'] }], ['another hash for this edition', { ...rows, editionSha256: hex(sha('another')) }, '0.1', null], ['a whole that is larger than one order may be', whole, '12.5', null, { from: ['prices, too large'] }],
    ['a field that the dataset hasn\'t', { ...rows, where: [{ field: 'year', op: 'eq', value: 2026 }] }, '0.1', null], ['terms of before', { ...rows, v: 2, sale: 1 }, '0.1', null], ['words', 'All prices of May.', '0.1', null],
    ['an address that nothing can be sealed for', { ...rows, sealTo: '00'.repeat(43) }, '0.1', null], ['a line that allows helpers (`v:4`)', rows, '0.1', null, { line: { helpers: true } }], ['a line of an award (`v:4`)', rows, '0.1', null, { line: { bountyHash: hex(sha('a bounty')) } }],
    ['paid afterwards', rows, '0.1', null, { line: { payment: 'postpay' } }],
  ];
  const cases = [];
  for (const [what, says, amount, found, { from = all, line: more } = {}] of given) {
    const [line, order] = [lineOf(amount, more), typeof says === 'string' ? says : orderText('data', says)];
    let isCounted = false;
    const is = await checkSaleOrder({ line, order, records: from.map((name) => records[name]), count: () => { isCounted = true; return found; } });
    if (isCounted !== (found !== null)) throw new Error(`hire-kinds: "${what}": ${isCounted ? 'it was counted' : 'it was not counted'}`);
    cases.push({ what, line, order, records: from, found, gives: is.ok ? { ok: true, record: from.find((name) => records[name] === is.record), hash: is.hash, rows: is.rows, bytes: is.bytes, amount: is.amount } : is });
  }
  return {
    what: 'What the program of the seller says to a sealed order of data or a skill, before it takes it (checkSaleOrder). It delivers before the buyer pays, and Junction41 gives the data out for the amount of the line, whatever was ordered: only the seller can hold the two against each other. '
      + '`records` names what the seller sells, with the prices and the edition. `found` is what the own copy of the seller gives for the order, the rows and their bytes; null: the order is refused before anybody counts. In a good answer `hash` is `terms` of the manifest. '
      + '`reason` is the word for POST /v1/jobs/{jobId}/decline, and `field` is for the log of the seller alone. The signature under the line, and whether it names this seller, the listing and the address to pay, are looked at before. The hashes in the lines are made up.',
    records, cases,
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
  const { accessText, EXTRA_KEYS_VERSION, extraKey, HIRE_ORDER_BYTES, HIRE_TEXT_MAX, orderText, readAccess, readOrderText, saleKeyPair, sshFiles, sshLine, sshPublicKey } = sdk;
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
  const refusedBy = (read, texts) => texts.map(([what, text]) => {
    try { read(text); } catch (e) { return { what, text, code: e.code, ...(e.field && { field: e.field }) }; }
    throw new Error(`hire-kinds: "${what}" isn't refused`);
  });
  const refused = (kind, texts) => refusedBy((text) => readOrderText(kind, text), texts);
  const json = (o) => JSON.stringify(o);
  const good = { note: '', ssh, v: 1 };
  const line = (it) => ['another line for ssh', json({ ...good, ssh: it })];

  const hostKey = sshPublicKey(new Uint8Array(sha('the computer')));
  const direct = { at: { host: 'gpu.example.org', port: 2222 }, hostKey, user: 'renter' };
  const relayed = { ...direct, at: 'relay' };
  const access = (part) => json({ ...direct, v: 1, ...part });
  const at = (host, port = 22) => access({ at: { host, port } });
  const files = (it) => {
    const { relay, access: says } = it;
    return { ...it, secret: examples[0].ssh.key, ref: hex(sha('the number of the hire')), gives: sshFiles({ secret: extraKey(new Uint8Array(sha('a hire')), 'ssh'), ref: hex(sha('the number of the hire')), access: says, ...(relay && { relay }) }) };
  };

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
    access: {
      what: 'How the buyer gets into a rented computer: the words of the message of the kind `delivery`, with no list of files. Canonical JSON with exactly these four. `at` is the address, or `relay` where the way goes through Junction41, which then says the port of now '
        + '(POST /v1/jobs/{jobId}/compute-edge/attach). `hostKey` is the key that the computer itself answers with, made new for each hire. `host` is a name or an address, never with `-` in front and never with `%`; `port` is 1 to 65535; `user` is [a-z_][a-z0-9_-]{0,31}. '
        + 'If something changes, the seller sends one more such message, and the last one counts. The words of a seller end up in a command that the buyer runs, so a program refuses every other form and makes nothing of it.',
      examples: [direct, relayed, { ...direct, at: { host: '2001:db8::1', port: 22 }, user: 'root' }].map((says) => ({ says, text: accessText(says) })),
      refused: refusedBy(readAccess, [
        ['words', 'ssh renter@gpu.example.org'], ['no version', json(direct)], ['another version', access({ v: 2 })], ['a field that nobody knows', access({ until: 1798761600 })], ['fields in another order', json({ v: 1, ...direct })], ['a line break behind', `${access()}\n`],
        ['an option for a host', at('-oProxyCommand=touch')], ['a part of the own computer', at('fe80::1%eth0')], ['a second command', at('a.org;id')], ['a user in the host', at('root@a.org')], ['an address written in another way', at('127.1')], ['a line break in the host', at('a.org\n')],
        ['port 0', at('a.org', 0)], ['a port above 65535', at('a.org', 65536)], ['a port as text', at('a.org', '22')], ['an option for a user', access({ user: '-l' })], ['a user in capitals', access({ user: 'Root' })],
        ['two lines for a key', access({ hostKey: `${hostKey}\n* ${hostKey}` })], ['an RSA key', access({ hostKey: hostKey.replace('ed25519', 'rsa') })], ['no key', access({ hostKey: '' })],
      ]),
    },
    sshFiles: {
      what: 'What the program of the buyer makes of it. `secret` is the key `ssh` of extraKeys, `ref` the number of the hire (jobRef of its line), and `relay` what Junction41 says where `at` is `relay`. `keyFile` is the private key as ssh-keygen writes one without a passphrase; its two check numbers are the first 4 bytes of the SHA-256 of the public key, '
        + 'so the same hire gives the same file everywhere. `hostFile` has the key of the computer under the name that the command looks for, so a new port needs no new file, and another computer in its place is refused. `protect` comes before the first use, on Linux and macOS. `fingerprint` is for an app that takes no command: a person compares it at the first contact.',
      examples: [files({ access: direct }), files({ access: relayed, relay: { host: 'relay.example.org', port: 40001 } })],
    },
    ssh: { what: 'An Ed25519 key of 32 bytes as a line.', examples: [new Uint8Array(32), new Uint8Array(32).fill(255)].map((key) => ({ key: hex(key), line: sshLine(key) })) },
    saleTerms: saleTermsOf(sdk, made.datasetTerms),
    saleOrders: await saleOrdersOf(sdk, sealTo),
    priceQuestion: priceQuestionOf(sdk, made.priceQuestion),
  };
}
