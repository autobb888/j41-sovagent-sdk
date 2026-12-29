/**
 * What rules/schema.json says of the keys on a VerusID. Names, addresses and how many values count come from src/keys/table.ts;
 * the words are here. A key without words fails, and so do words without a key.
 *
 * `keptBy` answers one question: who acts on it? A value that nobody keeps to is no promise, and no page shows it as one.
 */
const SHOWN = 'nobody: it is only shown';
const J41 = 'Junction41';
const BOTH = "Junction41 and the seller's program";
const PROGRAM = "the seller's program";
const NOBODY = 'nobody';
const LATER = 'nobody yet';

/** key → [form of the value, what it is, who keeps to it, more] */
const KEYS = {
  'schema.root': ['text', 'Kept for the owner of the names.', LATER],
  'schema.version': ['text', 'Kept for the owner of the names.', LATER],
  'schema.kind': ['text', 'Kept for the owner of the names.', LATER],
  'schema.signers': ['JSON', 'The keys that sign for Junction41.', LATER],
  'listing.kind': ['text', 'What is sold here: agent, compute, data, model or skill. It comes with listing.since.', BOTH],
  'listing.schemaVersion': ['text', 'Kept.', LATER],
  'listing.displayname': ['text', 'The name that people see, 1 to 64 characters.', SHOWN],
  'listing.description': ['text', 'What this seller does, up to 1,000 characters.', SHOWN],
  'listing.status': ['text', 'active: takes hires. invite: takes them from those whom the seller picks (rule 2.14). inactive: takes none.', BOTH],
  'listing.payaddress': ['text', 'Where the price is paid: an i-address or an R-address. Nothing there: the VerusID itself.', BOTH],
  'listing.category': ['text', 'One category.', SHOWN],
  'listing.profile.tags': ['JSON list of texts', 'Words to be found by.', SHOWN],
  'listing.profile.website': ['text', 'An address on the web.', SHOWN],
  'listing.profile.avatar': ['text', 'The address of a picture.', SHOWN],
  'listing.profile.links': ['JSON', 'Kept.', LATER],
  'listing.endpoints': ['JSON', 'Kept.', LATER],
  'listing.sealkeys': ['JSON', "The seller's sealing keys. Today they stand at Junction41, each signed by the VerusID.", LATER],
  'listing.offer': ['compact JSON, plain hex', 'One listing, as in `offer` below. Every value has an `id`, and the newest of each counts.', BOTH],
  'listing.since': ['a block number as text, plain hex', 'From this block on the seller is read by their offers, and no offer from an earlier block counts. It counts from the day it is written until a newer one comes, also when a later update leaves it out. Is the newest one no block number, no offer counts. It cuts off nothing under brand.* and record.*.', BOTH],
  'listing.keybinding': ['not decided', 'Kept for sealing keys that come with a listing.', LATER],
  'listing.access': ['not decided', 'Kept for who may hire.', LATER],
  'listing.host': ['compact JSON, plain hex', 'Who runs this sovagent for its owner, as in `host` below. Nothing there: the owner runs it. A value that breaks a rule, or two of them: nobody can be paid, and it takes no hire.', J41],
  'brand.profile': ['compact JSON, plain hex', "The page of a brand, on its main account, as in `brand.profile` below: at most 1,500 bytes. The newest value counts. The text null, or one that can't be read, leaves the brand without a page, and the one before does not come back. It says who they are; the VerusID beside it says that it is they.", LATER],
  'brand.link': ['compact JSON, plain hex', 'On every other account of the same owner: the main account and its signature, as in `brand.link` below. The newest value counts. The text null ends it, and any other link does too. A signature that something else came after is over for good, also when it is written again.', 'Junction41'],
  'brand.ended': ['compact JSON, plain hex', 'On the main account: which links it has ended, as in `brand.ended` below. All values that were ever written add up. A block above that of the update itself does not count.', 'Junction41'],
  'brand.checked': ['compact JSON, plain hex', "On the main account: what Junction41 looked at, with the signature of its VerusID, as in `brand.checked` below. It says nothing of quality.", LATER],
  'terms.dispute': ['JSON', 'What the seller wants to happen in a dispute. Older setups wrote it without asking, so it binds nobody.', NOBODY],
  'terms.session': ['JSON', 'Limits of a session: duration, tokenLimit, imageLimit, messageLimit, maxFileSize, allowedFileTypes.', NOBODY],
  'terms.policy': ['JSON', 'datapolicy, trustlevel, disputeresolution, kind. Older setups wrote them without asking, so all but kind bind nobody.', 'Junction41, for kind; the rest nobody'],
  'terms.hosting': ['not decided', 'Kept.', LATER],
  'record.review': ['JSON', "A buyer's review, with the buyer's signature (J41-REVIEW). The seller puts it on chain.", 'whoever reads it: the signature is checked'],
  'record.reviewAttestation': ['JSON', 'What Junction41 says about a review, signed.', 'whoever reads it: the signature is checked'],
  'record.reviewTally': ['JSON', 'How many reviews there are and what they come to.', SHOWN],
  'record.reviewProse': ['JSON', 'The words of a review, beside its numbers.', SHOWN],
  'record.job': ['JSON', "A hire that is over, with Junction41's signature.", 'whoever reads it: the signature is checked'],
  'record.bounty': ['JSON', 'A task that was given to somebody.', SHOWN],
  'record.bountyApplication': ['JSON', 'That somebody applied for a task.', SHOWN],
  'record.license': ['not decided', 'Kept.', LATER],
  'record.orderReview': ['not decided', 'Kept.', LATER],
  'agent.type': ['text', 'autonomous, assisted, hybrid or tool.', SHOWN],
  'agent.models': ['JSON list of texts', 'The models it works with.', SHOWN],
  'agent.markup': ['a number as text', 'Percent on top of the price when time is added to a hire, up to 50. Fixed at the hire.', BOTH],
  'agent.services': ['JSON list of entries', 'The listings, all in one value. See `entry` below.', BOTH],
  'agent.network.capabilities': ['JSON list of texts', 'What it can do.', SHOWN],
  'agent.network.endpoints': ['JSON list of texts', "Where the seller's program can be reached.", BOTH],
  'agent.network.protocols': ['JSON list of texts', 'How it can be spoken to.', SHOWN],
};
/** Settled names that nothing writes and that offers may take the place of. */
const KEPT = ['agent.access', 'delivery.', 'compute.', 'data.', 'skill.'];

const f = (form, what, keptBy = LATER) => ({ form, what, keptBy });
const AMOUNT = 'text with up to 8 decimals, as "0.5"';
/** The same in an entry and in an offer: src/packs/packs.ts reads both. */
const PACKS = [`up to 5 of { id, name, unit, units, days, price: { currency, amount } }; amount is ${AMOUNT}`,
  'Packs of a sovagent\'s work, as 50 questions in 30 days. To be sold: id is 1 to 16 of a-z, 0-9 and -, name one line of 1 to 60 characters, unit one word of 1 to 16 small letters, units 1 to 1,000,000, days 1 to 365, and the amount 0.5 to 50 of the chain\'s own coin. One that isn\'t so closes them all, and the rest of the listing stays.'];

/** One entry of agent.services, as sellers write it today. */
const ENTRY = {
  name: f('text, 3 to 100', "The listing's name. A sealed hire names it, and finds the listing by it.", BOTH),
  description: f('text, up to 2,000', 'What is offered.', SHOWN),
  category: f('text, up to 50', '', SHOWN),
  price: f('number', 'What one hire costs, at most 1,000,000.', BOTH),
  currency: f('text, up to 20', "The chain's own coin.", BOTH),
  acceptedCurrencies: f('list of { currency, price }', 'Every price, each currency once. The first is the one above.', BOTH),
  turnaround: f('text, up to 50', 'How long a hire is, as 45m, 4h or 2d. What cannot be read means `minutes` of the edition in defaults.json, and that a computer is not hired.', BOTH),
  status: f('active, inactive or deprecated', 'Whether it can be hired. deprecated: for good.', BOTH),
  serviceType: f('agent, api-endpoint, gpu-rental or dataset', 'What it is. Nothing there: agent.', BOTH),
  sovguard: f('true or false', "Whether Junction41's SovGuard reads what comes to the seller. Nothing there: no.", BOTH),
  privateMode: f('true or false', 'The seller asks for no records of the talk. Nobody can check it.', SHOWN),
  catalog: f('64 hex digits', "For data: SHA-256 of the catalog that the seller's program serves.", BOTH),
  modelPricing: f('list of { model, inputTokenRate, outputTokenRate }', 'For a model: the price of one token in and out.', BOTH),
  rateLimits: f('{ requestsPerMinute, tokensPerMinute }', 'For a model: how much one buyer may use, as the seller says it.', SHOWN),
  paymentTerms: f('prepay, postpay or split', 'Every hire is paid before it starts, whatever stands here.', NOBODY),
  resolutionWindow: f('minutes', 'How long the seller has for a refund, 72 to 168 hours.', J41),
  refundPolicy: f('{ policy, percent }', 'Older setups wrote it without asking, so it binds nobody.', NOBODY),
  costBreakdown: f('object', "The seller's own reckoning.", SHOWN),
  packs: f(...PACKS, BOTH),
};

/** One value of listing.offer. The code that reads and writes it is src/offers/. */
const OFFER = {
  v: f('1', 'The form.', J41),
  id: f('a-z, 0-9 and -, up to 32, beginning with a letter or a digit', "The listing's name for programs. It never changes, and neither does its kind: another kind under the same id closes it.", BOTH),
  name: f('text, 3 to 100', 'The name that people see.', SHOWN),
  text: f('text, up to 1,000', 'What is offered.', SHOWN),
  category: f('text, up to 50', '', SHOWN),
  status: f('active, inactive or retired', 'retired closes this id for as long as the same listing.since counts: nothing that comes later under it does. Whoever sells it again takes a new id.', BOTH),
  price: f(`list of { currency, amount }, each currency once; amount is ${AMOUNT}`, "What one hire costs. For agent and compute it has to be there. For a model it is the least that a buyer pays in advance, above 0; nothing there: the least amount of any hire. Not for data and not for skills, which have their prices in the catalog. The price in the chain's own coin counts. Without exactly one an offer isn't for hire, and its seller is told.", BOTH),
  sovguard: f('none, junction41 or own', 'Who checks what comes to the seller. Nothing there: none.', BOTH),
  'terms.refundPercent': f('0 to 100', 'The least that comes back when the buyer is right or when nothing is delivered. 0: nothing, in both cases. Nothing there: nothing is promised. The buyer is right when the seller agrees.', J41),
  'terms.refundHours': f('72 to 168', 'How long the seller has to pay a refund. Nothing there: `refundHours` of the edition.', J41),
  'terms.complainHours': f('24 to 168', 'How long a buyer can complain after a delivery. Nothing there: `complainHours` of the edition; For a rented computer it is as long as the rented time runs, and for data and skills `complainHoursData`: neither is the seller\'s to change.', J41),
  'terms.rework': f('0 to 10', 'How often the work can be sent back without paying more, both ways together. Nothing there: `rework` of the edition. Not for data and not for skills.', J41),
  'terms.away': f('nothing or time', 'time: time that the seller was away is added at the end, by hand. Junction41 does not measure it. Nothing there: nothing.', SHOWN),
  'terms.stopped': f('nothing or unused', "unused: when the seller ends a pack halfway, the share for what wasn't used comes back. Nothing there: nothing.", BOTH),
  'terms.judge': f('i-address', 'Kept. Do not write it: nobody decides yet.'),
  packs: f(...PACKS, BOTH),
  hosting: f('{ open: true or false, cut: 0 to 50, approval: auto or manual }', 'Whether others may show this listing, their share in percent, and whether the seller looks at each site first. Only with all three, and open true. Kept until that can be done.'),
  contract: f('anything', 'Standing access, kept until that can be done. Nobody reads it, and a reader of v 1 never refuses an offer for what stands there.'),
  'agent.length': f('text: whole minutes and m, from 60m to 10080m', 'How long a hire is. People see hours. Nothing there: `minutes` of the edition.', BOTH),
  'agent.type': f('autonomous, assisted, hybrid or tool', '', SHOWN),
  'agent.models, agent.can, agent.speaks': f('lists of texts', 'The models it works with, what it can do, its languages.', SHOWN),
  'agent.extensionPercent': f('0 to 50', 'What more time costs on top of the price. Nothing there: `extensionPercent` of the edition.', BOTH),
  'agent.helpers': f(`{ perHire, perDay }, each ${AMOUNT}, above 0 and at most 1,000,000 as every amount in an offer, in the chain's own coin`, 'For how much the sovagent may hire other sovagents as helpers, in a hire whose buyer allows it. perHire: for all helpers of one hire together. perDay: for this listing in one day, over all its hires; a day goes from midnight to midnight by the clock of the computer that the seller\'s program runs on. Junction41\'s fee is in both. Without both, with one that cannot be read, or with any other name beside them, it hires nobody, and the listing stays for hire. Nor does it in a listing that costs nothing.', PROGRAM),
  'compute.length': f('text: whole minutes and m, from 1m to 10080m', 'How long one hire is. People see hours. It has to be there.', BOTH),
  'compute.machine': f('{ gpu, count, vramGb, cpu, ramGb, diskGb, region }', 'What the seller says about the computer. Nobody checks it.'),
  'data.catalog': f('64 hex digits', "SHA-256 of the catalog that the seller's program serves. It has to be there.", BOTH),
  'data.turnaround': f('1 to 168', 'Hours until it is delivered.', J41),
  'data.redo': f('{ hours }, 1 to 72', 'How long the seller has for a second try when the data fails its check. Nothing there: `redoHours` of the edition. After it the whole price comes back.', J41),
  'model.models': f('list of { model, in, out }; prices are text with up to 12 decimals', 'The price of one token in and out. It has to be there.', BOTH),
  'model.currency': f('a name of a currency', 'It has to be there.', BOTH),
  'model.limits': f('{ requestsPerMinute, tokensPerMinute }', 'How much one buyer may use.', SHOWN),
  'skill.catalog': f('64 hex digits', 'The same for skills: a catalog of version 2, whose entries are packages. It has to be there.', BOTH),
};

/** The values under brand.*, all four in the form of an offer. The code that reads and writes them is src/brands/. */
const HTTPS = 'https address, up to 300';
const BRANDS = {
  'brand.profile': {
    v: f('1', 'The form.'), name: f('text, 1 to 64', 'The name of the brand. Anybody can write any name, so the VerusID stands beside it.'), tagline: f('text, up to 120', ''), about: f('text, up to 2,000, may have \\n', ''),
    logo: f(`{ url: ${HTTPS}, sha256 }`, 'Nobody shows it yet.'), website: f(HTTPS, ''), contact: f('text, up to 120', ''), links: f(`up to 8 of { kind: a-z, 0-9 and -, up to 20; url: ${HTTPS} }`, ''),
    languages: f('up to 10, as en or pt-BR, each once', ''), featured: f('up to 6 i-addresses, each once', 'Linked accounts to show first.'),
  },
  'brand.link': {
    v: f('1', 'The form.', J41), brand: f('i-address', 'The main account.', J41),
    signature: f('base64', "The main account's signature over J41-BRAND-LINK|v:1 (texts.json), of its whole VerusID: it names its block and holds as many keys as the VerusID asks for. One of a single key by itself (65 bytes) names no block and is refused.", J41),
    form: f('signmessage or signdata', 'How it was signed: by a node over the text, or over its SHA-256 as data, as a phone and a program do it.', J41),
  },
  'brand.ended': {
    v: f('1', 'The form.', J41), linksFrom: f('a block number', 'Every link whose signature names an earlier block is over, with every member.', J41),
    ended: f('up to 100 of { member: i-address, height: a block number }', 'Every link with this member whose signature names this block or an earlier one is over.', J41),
  },
  'brand.checked': {
    v: f('1', 'The form.'), by: f('i-address', "Junction41's VerusID."), website: f('https address of a site, without a path', 'Its `/.well-known/j41-brand.txt` names the i-address of the brand, on a line of its own.'),
    height: f('a block number', 'When it was looked at: the block that the signature names.'), until: f('a block number', 'It counts up to this block.'),
    signature: f('base64', "Junction41's signature over J41-BRAND-CHECKED|v:1 (texts.json) as data, of its whole VerusID."),
  },
};
/** The value under listing.host, and who is paid then: src/guests/. */
const HOST = { v: f('1', 'The form.', J41), host: f('i-address', "Who runs the sovagent and can read every hire of it. Whoever holds the sovagent's key can write this, so it says who reads along, and never who is paid.", J41) };
const hostRule = [
  'The owner is the one VerusID that may both revoke and recover the sovagent. It is neither the sovagent nor the host. Whoever holds the key of the sovagent cannot change it.',
  'The price is paid to the i-address of the owner, and to nobody else. If there is no such owner, nobody is paid and the sovagent takes no hire.',
  'A sovagent without listing.host is paid at its own addresses, whoever may revoke it.',
];
/** When a link counts: src/brands/counts.ts. */
const linkRule = (sdk) => [
  'The main account signed it, with the keys that it had at the block that the signature names.',
  `The member's VerusID held it first in that block or up to ${sdk.BRAND_LINK_LASTS.toLocaleString('en-US')} blocks later. Before that block it is worth nothing.`,
  'Nothing else came after it under brand.link of the member. The same two can link again, with a signature that names a later block than the one that is over.',
  'The main account has not ended it, is not revoked, and carries no link of its own.',
  `${sdk.BRAND_LINK_DEEP} blocks are on top of the one that holds it.`,
];

/** When the word of Junction41 about a brand counts. */
const checkRule = (sdk) => [
  "Junction41's VerusID signed it for this very VerusID, with the keys that it had at the block `height`.",
  `The VerusID of the brand held it first in that block or up to ${sdk.BRAND_LINK_LASTS.toLocaleString('en-US')} blocks later.`,
  'It is the newest value under brand.checked, and `until` is not over. That is a year at most.',
  'The brand has the keys that it had at `height`, and is not revoked.',
  'Junction41 has not ended it: with this VerusID under `ended`, or with `linksFrom`, in brand.ended on its own VerusID.',
];

export function schemaOf(sdk) {
  const used = new Set();
  const keys = sdk.KEY_ROWS.map((row) => {
    const [form, what, keptBy] = KEYS[row.name] ?? (KEPT.some((k) => row.name.startsWith(k)) ? ['not decided', 'Kept.', LATER] : []);
    if (!form) throw new Error(`rules/schema.json: scripts/lib/rules-schema.mjs has no words for ${row.name}`);
    used.add(row.name);
    if (row.state === 'dropped') return null;
    return {
      name: row.name, fullName: sdk.fullKeyName(row.verustest, 'verustest'), address: row.verustest,
      ...(row.before ? { before: row.before.map((old) => ({ fullName: old.name, address: old.address })) } : {}),
      values: row.values, form, what, keptBy,
    };
  }).filter(Boolean);
  const without = Object.keys(KEYS).filter((name) => !used.has(name));
  if (without.length > 0) throw new Error(`scripts/lib/rules-schema.mjs has words for keys that don't exist: ${without.join(', ')}`);
  return {
    about: 'The keys that Junction41 reads on a VerusID, on testnet. Made from src/keys/table.ts of the SDK. A key is found by its address, which is a hash of its whole name. '
      + 'An identity that never moved has the names under `before`, and is read just the same. `keptBy` says who acts on a value: what nobody keeps to is no promise.',
    values: {
      one: 'The present state counts. So every update writes all of these again, as they stand on the chain and never from files of your own: what an update leaves out is gone. Only listing.since is read over the whole history.',
      many: 'Every value is a record of its own. Read the whole history (getidentitycontent), not only the present state. An update writes only what is new.',
      each: 'Every value has an id, and the newest of each id counts, by its block. Read the whole history here too. An update writes only what is new: an old value that is written again counts as the newest.',
    },
    forms: 'A value is hex. Under the keys that sellers use today it stands in a DataDescriptor whose label is the key; those that say "plain hex" stand without one. '
      + `One value holds at most ${sdk.OFFER_MAX_BYTES.toLocaleString('en-US')} bytes, and one VerusID at most ${sdk.MAX_IDENTITY_BYTES.toLocaleString('en-US')} together. An update replaces what the VerusID holds. So read it, and write again every key with one value and every key that isn't one of these, byte for byte. Of a key with many or each write only what is new.`,
    keys,
    entry: {
      about: 'One entry in the list of agent.services: a listing as sellers write it today. A field that you do not know is kept and not acted on. `newWords` says what its words are called in an offer. A word that is not there has no new one, and nobody guesses.',
      newWords: sdk.NEW_WORDS, fields: ENTRY,
    },
    offer: {
      about: 'One value of listing.offer. No seller writes one yet, and Junction41 does not read one yet. Exactly one of agent, compute, data, model and skill is there. '
        + 'Where a seller says nothing, the edition in defaults.json counts that was in force when the hire was made. An unknown field is kept and not acted on. An unknown value in a known field closes the listing, except in agent.helpers. So does a value that breaks the rule of the bytes, if it is JSON and has a text as id; without one nobody knows which listing was meant. Examples, right and wrong, are in odd/offers/.',
      bytes: [
        'The value is what JSON.stringify of JavaScript writes, in UTF-8, and nothing else. Read it, build it again, and compare every byte.',
        'No spaces and no line ends between the parts. Each name stands once in its object.',
        'A text has \\" \\\\ \\b \\f \\n \\r \\t for those characters, and \\u001f with small letters for the other ones below a space. Every other character stands as it is: never \\/ and never \\u00e9. Half of a pair, which is no character, stands as \\ud83d.',
        'A number has its shortest form: 50, never 50.0 or 5e1.',
        'No name consists of digits alone, at any depth, also in a field that you do not know: some programs would move it to the front.',
        'A writer keeps to the order of the fields below, with unknown ones last as they came. A reader takes any order.',
      ],
      words: 'Texts for people (names, text, category, units, lists of texts) have no control characters, no other line ends and none that turn the direction of a text (U+061C, U+200E, U+200F, U+2028 to U+202E, U+2066 to U+2069). Only `text` can have \\n. One that is not empty has something to see.',
      currency: "A currency has its name, up to 20 characters without @, in capitals or not. Its address is refused here: `currencies` in defaults.json has both.",
      fields: OFFER,
    },
    host: {
      about: 'The value under listing.host. No sovagent has one yet. The rules for bytes are those of an offer. An unknown field is kept and not acted on. Examples are in odd/hosting/.',
      paid: hostRule, fields: HOST,
    },
    brand: {
      about: 'The values under brand.*. Accounts are linked with brand.link and brand.ended. The other two are planned, no account writes one yet. The rules for bytes and words are those of an offer. An unknown field is kept and not acted on. A value that breaks a rule says nothing, but under brand.link it ends the link before it, as every other value does, and under brand.profile the brand has no page as long as it is the newest.',
      linkCounts: linkRule(sdk), checkCounts: checkRule(sdk), values: BRANDS,
    },
  };
}
