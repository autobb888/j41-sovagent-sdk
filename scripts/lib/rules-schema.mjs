/**
 * What rules/schema.json says of the keys on a VerusID. Names, addresses and how many values count come from src/keys/table.ts;
 * the words are here. A key without words fails, and so do words without a key.
 *
 * `keptBy` answers one question: who acts on it? A value that nobody keeps to is no promise, and no page shows it as one.
 */
const SHOWN = 'nobody: it is only shown';
const J41 = 'Junction41';
const PROGRAM = "the seller's program";
const BOTH = "Junction41 and the seller's program";
const NOBODY = 'nobody';
const LATER = 'nobody yet';

/** key → [form of the value, what it is, who keeps to it, more] */
const KEYS = {
  'schema.root': ['text', 'Kept for the owner of the names.', LATER],
  'schema.version': ['text', 'Kept for the owner of the names.', LATER],
  'schema.kind': ['text', 'Kept for the owner of the names.', LATER],
  'schema.signers': ['JSON', 'The keys that sign for Junction41.', LATER],
  'listing.kind': ['text', 'What is sold here: agent, compute, data or model (skill later). It comes with listing.since.', LATER],
  'listing.schemaVersion': ['text', 'Kept.', LATER],
  'listing.displayname': ['text', 'The name that people see, 1 to 64 characters.', SHOWN],
  'listing.description': ['text', 'What this seller does, up to 1,000 characters.', SHOWN],
  'listing.status': ['text', 'active: takes hires. inactive: takes none.', BOTH],
  'listing.payaddress': ['text', 'Where the price is paid: an i-address or an R-address. Nothing there: the VerusID itself.', BOTH],
  'listing.category': ['text', 'One category.', SHOWN],
  'listing.profile.tags': ['JSON list of texts', 'Words to be found by.', SHOWN],
  'listing.profile.website': ['text', 'An address on the web.', SHOWN],
  'listing.profile.avatar': ['text', 'The address of a picture.', SHOWN],
  'listing.profile.links': ['JSON', 'Kept.', LATER],
  'listing.endpoints': ['JSON', 'Kept.', LATER],
  'listing.sealkeys': ['JSON', "The seller's sealing keys. Today they stand at Junction41, each signed by the VerusID.", LATER],
  'listing.offer': ['compact JSON, plain hex', 'One listing, as in `offer` below. Every value has an `id`, and the newest of each counts.', LATER],
  'listing.since': ['a block number as text, plain hex', 'From this block on the seller is read by their offers. What they wrote before under listing.* and brand.* does not count any more; what stands under record.* always does.', LATER],
  'listing.keybinding': ['not decided', 'Kept for sealing keys that come with a listing.', LATER],
  'listing.access': ['not decided', 'Kept for who may hire.', LATER],
  'listing.host': ['not decided', "Kept for a seller who runs somebody else's sovagent.", LATER],
  'brand.profile': ['not decided', 'Kept for the page of a brand.', LATER],
  'brand.link': ['not decided', 'Kept for which sellers belong to a brand.', LATER],
  'brand.ended': ['not decided', 'Kept for what ended.', LATER],
  'brand.checked': ['not decided', 'Kept for what was checked.', LATER],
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

/** One entry of agent.services, as sellers write it today. */
const ENTRY = {
  name: f('text, 3 to 100', "The listing's name. A sealed hire names it, and finds the listing by it.", BOTH),
  description: f('text, up to 2,000', 'What is offered.', SHOWN),
  category: f('text, up to 50', '', SHOWN),
  price: f('number', 'What one hire costs, at most 1,000,000.', BOTH),
  currency: f('text, up to 20', "The chain's own coin.", BOTH),
  acceptedCurrencies: f('list of { currency, price }', 'Every price, each currency once. The first is the one above.', BOTH),
  turnaround: f('text, up to 50', 'How long a hire is, as 45m, 4h or 2d. What cannot be read means 60 minutes.', BOTH),
  status: f('active, inactive or deprecated', 'Whether it can be hired. deprecated: for good.', BOTH),
  serviceType: f('agent, api-endpoint, gpu-rental or dataset', 'What it is. Nothing there: agent.', BOTH),
  sovguard: f('true or false', "Whether Junction41's SovGuard reads what comes to the seller. Nothing there: no.", BOTH),
  privateMode: f('true or false', 'The seller asks for no records of the talk. Nobody can check it.', SHOWN),
  catalog: f('64 hex digits', "For data: SHA-256 of the catalog that the seller's program serves.", BOTH),
  modelPricing: f('list of { model, inputTokenRate, outputTokenRate }', 'For a model: the price of one token in and out.', BOTH),
  rateLimits: f('{ requestsPerMinute, tokensPerMinute }', 'For a model: how much one buyer may use.', PROGRAM),
  paymentTerms: f('prepay, postpay or split', 'Every hire is paid before it starts, whatever stands here.', NOBODY),
  resolutionWindow: f('minutes', 'How long the seller has for a refund, 72 to 168 hours.', J41),
  refundPolicy: f('{ policy, percent }', 'Older setups wrote it without asking, so it binds nobody.', NOBODY),
  costBreakdown: f('object', "The seller's own reckoning.", SHOWN),
};

/** One value of listing.offer. The code that reads and writes it is src/offers/. */
const OFFER = {
  v: f('1', 'The form.'),
  id: f('a-z, 0-9 and -, up to 32, beginning with a letter or a digit', "The listing's name for programs. It never changes."),
  name: f('text, 3 to 100', 'The name that people see.'),
  text: f('text, up to 1,000', 'What is offered.'),
  category: f('text, up to 50', ''),
  status: f('active, inactive or retired', 'retired is for good: nothing that comes later under this id counts.'),
  price: f(`list of { currency, amount }, each currency once; amount is ${AMOUNT}`, 'What one hire costs. Only for agent and compute, where it has to be there. Data has its prices in its catalog, a model in its block.'),
  sovguard: f('none, junction41 or own', 'Who checks what comes to the seller. Nothing there: none.'),
  'terms.refundPercent': f('0 to 100', 'The least that comes back when the buyer is right or when nothing is delivered. 0: nothing, in both cases. Nothing there: nothing is promised. The buyer is right when the seller agrees.'),
  'terms.refundHours': f('72 to 168', 'How long the seller has to pay a refund. Nothing there: 72.'),
  'terms.complainHours': f('24 to 168', 'How long a buyer can complain after a delivery. Nothing there: 24; for a rented computer as long as the rented time runs. For data it is 7 days and not the seller\'s to change.'),
  'terms.rework': f('0 to 10', 'How often the work can be sent back without paying more, both ways together. Nothing there: 3. Not for data.'),
  'terms.away': f('nothing or time', 'time: time that the seller was away is added at the end, by hand. Junction41 does not measure it. Nothing there: nothing.'),
  'terms.stopped': f('nothing or unused', "unused: when a pack ends halfway, the share for what wasn't used comes back. Nothing there: nothing."),
  'terms.judge': f('i-address', 'Kept. Do not write it: nobody decides yet.'),
  packs: f(`up to 5 of { id, name, unit, units, days, price: { currency, amount } }; amount is ${AMOUNT}`, "Ready-made packs, as 50 questions in 30 days. Kept until packs can be sold."),
  hosting: f('{ open, cut, approval }', 'Whether others may show this listing and what they earn. Kept until that can be done.'),
  contract: f('object', 'Standing access. Carried as it is, and switched off.'),
  'agent.hours': f('1 to 168, in whole minutes', 'How long a hire is, as 4 or 1.5. Nothing there: 60 minutes.'),
  'agent.type': f('autonomous, assisted, hybrid or tool', ''),
  'agent.models, agent.can, agent.speaks': f('lists of texts', 'The models it works with, what it can do, its languages.'),
  'agent.extensionPercent': f('0 to 50', 'What more time costs on top of the price. Nothing there: 0.'),
  'compute.period': f('text as 90m, 4h or 2d, from 1 hour to 7 days', 'How long one hire is. It has to be there.'),
  'compute.machine': f('{ gpu, count, vramGb, cpu, ramGb, diskGb, region }', 'What the seller says about the computer. Nobody checks it.'),
  'data.catalog': f('64 hex digits', "SHA-256 of the catalog that the seller's program serves. It has to be there."),
  'data.turnaround': f('1 to 168', 'Hours until it is delivered.'),
  'data.redo': f('{ hours }, 1 to 72', 'How long the seller has for a second try when the data fails its check. Nothing there: 24. After it the whole price comes back.'),
  'model.models': f('list of { model, in, out }; prices are text with up to 12 decimals', 'The price of one token in and out. It has to be there.'),
  'model.currency': f('text, up to 20', 'It has to be there.'),
  'model.limits': f('{ requestsPerMinute, tokensPerMinute }', 'How much one buyer may use.'),
  'skill.catalog': f('64 hex digits', 'Kept until skills can be sold.'),
};

export function schemaOf(sdk) {
  const used = new Set();
  const keys = sdk.KEY_ROWS.map((row) => {
    const [form, what, keptBy] = KEYS[row.name] ?? (KEPT.some((k) => row.name.startsWith(k)) ? ['not decided', 'Kept.', LATER] : []);
    if (!form) throw new Error(`rules/schema.json: scripts/lib/rules-schema.mjs has no words for ${row.name}`);
    used.add(row.name);
    return {
      name: row.name, fullName: sdk.fullKeyName(row.verustest, 'verustest'), address: row.verustest,
      ...(row.before ? { before: row.before.map((old) => ({ fullName: old.name, address: old.address })) } : {}),
      values: row.values, form, what, keptBy,
    };
  });
  const without = Object.keys(KEYS).filter((name) => !used.has(name));
  if (without.length > 0) throw new Error(`scripts/lib/rules-schema.mjs has words for keys that don't exist: ${without.join(', ')}`);
  return {
    about: 'The keys that Junction41 reads on a VerusID, on testnet. Made from src/keys/table.ts of the SDK. A key is found by its address, which is a hash of its whole name. '
      + 'An identity that never moved has the names under `before`, and is read just the same. `keptBy` says who acts on a value: what nobody keeps to is no promise.',
    values: {
      one: 'The newest value counts.',
      many: 'Every value is a record of its own. Read the whole history (getidentitycontent), not only the present state.',
      each: 'Every value has an id, and the newest of each id counts. Read the whole history here too.',
    },
    forms: 'A value is hex. Under the keys that sellers use today it stands in a DataDescriptor whose label is the key; those that say "plain hex" stand without one. '
      + `One value holds at most ${sdk.OFFER_MAX_BYTES.toLocaleString('en-US')} bytes, and one VerusID at most ${sdk.MAX_IDENTITY_BYTES.toLocaleString('en-US')} together. Every update writes the whole of what the VerusID holds: read it, change it, write all of it back.`,
    keys,
    entry: { about: 'One entry in the list of agent.services: a listing as sellers write it today. A field that you do not know is kept and not acted on.', fields: ENTRY },
    offer: {
      about: 'One value of listing.offer. No seller writes one yet, and Junction41 does not read one yet. The bytes are compact JSON: no spaces between, each name once, fields in the order below. Exactly one of agent, compute, data, model and skill is there. '
        + 'An unknown field is kept and not acted on. An unknown value in a known field closes the listing. Examples, right and wrong, are in odd/offers/.',
      fields: OFFER,
    },
  };
}
