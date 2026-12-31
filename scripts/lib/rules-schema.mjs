/**
 * What rules/schema.json says of the keys on a VerusID. Names, addresses and how many values count come from src/keys/table.ts;
 * the words are here. A key without words fails, and so do words without a key.
 *
 * `keptBy` answers one question: who acts on it? A value that nobody keeps to is no promise, and no page shows it as one.
 * test/schema-words.test.ts holds what is said here of a field against the code that reads and writes it.
 */
const SHOWN = 'nobody: it is only shown';
const J41 = 'Junction41';
const BOTH = "Junction41 and the seller's program";
const PROGRAM = "the seller's program";
const NOBODY = 'nobody';
const LATER = 'nobody yet';
const SIGNED = 'whoever reads it: the signature is checked';

/** key → [form of the value, what it is, who keeps to it, more] */
const KEYS = {
  'schema.root': ['text', 'Kept for the owner of the names.', LATER],
  'schema.version': ['text', 'Kept for the owner of the names.', LATER],
  'schema.kind': ['text', 'Kept for the owner of the names.', LATER],
  'schema.signers': ['JSON', 'The keys that sign for Junction41.', LATER],
  'schema.rules': ['compact JSON, plain hex', "On Junction41's own VerusIDs, one value for each release: where the list of keys, the defaults and the signed texts of that release are, and their fingerprint, as in `rules` below. The newest value counts, and its block is its date.", 'whoever reads it: the fingerprint is checked'],
  'account.page': ['compact JSON, plain hex', 'The page of an account, whether it sells or not, as in `account.page` below: at most 1,500 bytes. The newest value counts, and an update writes it only when it changes. {"v":1} is the empty page and takes the one before away. One that can\'t be read leaves the account without a page, and the one before does not come back. It is what they say of themselves: the VerusID beside it says that it is they.', SHOWN],
  'account.sovguard': ['text, plain hex: none or junction41', "Who checks what comes in when this account buys. Nothing there: nobody. An order can ask for more than this and never for less. Anything else than the two words can't be read, and that isn't the same as nothing: then too no order is taken that asks for less than junction41. It says nothing of what the account sells, and the word on a sovagent's own listing says nothing of what it buys.", "Junction41 and the buyer's program"],
  'account.plan': ['planned: compact JSON, { v, by, plan, height, until, signature }', 'Not used yet: nothing writes it, and no program looks at it. It is to say which paid plan at Junction41 an account has, up to the block `until`, signed for this one VerusID. A plan holds without it.', LATER],
  'listing.kind': ['text', 'What is sold here: agent, compute, data, model or skill. It comes with listing.since. Below one of the five parents (`parents`) the parent says it, whatever stands here.', BOTH],
  'listing.schemaVersion': ['text', 'Kept.', LATER],
  'listing.displayname': ['text', 'The name that people see, 1 to 64 characters. The one key that a seller has to have: without it nobody can be hired.', J41],
  'listing.description': ['text', 'What this seller does, up to 1,000 characters.', SHOWN],
  'listing.status': ['text', 'active: takes hires. invite: takes them from those whom the seller picks (rule 2.14). inactive: takes none.', BOTH],
  'listing.payaddress': ['text', 'Where the price is paid: an i-address or an R-address. Nothing there: the VerusID itself. One whose checksum is wrong was mistyped: nobody can be paid there, so nobody is hired.', BOTH],
  'listing.category': ['text', 'One category. An offer has its own.', SHOWN],
  'listing.profile.tags': ['JSON list of texts', 'Words to be found by, up to 20 of up to 32 characters.', SHOWN],
  'listing.profile.website': ['text', 'An address on the web, for people. Where there is no listing.endpoints, the catalog of data or skills is fetched from here too.', 'nobody, but for the catalog'],
  'listing.profile.avatar': ['text', 'The address of a picture.', SHOWN],
  'listing.profile.links': ['JSON', 'Kept.', LATER],
  'listing.endpoints': ['compact JSON, plain hex', "Where the seller's program answers, as in `endpoints` below. Without `program` nobody can buy data, a model or a skill here.", BOTH],
  'listing.sealkeys': ['text', 'The mark hires-v2: this seller takes sealed hires. Read it as words with one blank between them and look for this one: a later mark can stand beside it. The sealing keys themselves never stand here: they are at Junction41, each signed by the VerusID.', J41],
  'listing.offer': ['compact JSON, plain hex', 'One listing, as in `offer` below. Every value has an `id`, and the newest of each counts.', BOTH],
  'listing.since': ['a block number as text, plain hex', 'From this block on the seller is read by their offers, and no offer from an earlier block counts. It counts from the day it is written until a newer one comes, also when a later update leaves it out. Is the newest one no block number, no offer counts. It cuts off nothing under account.*, brand.* and record.*.', BOTH],
  'listing.keybinding': ['not decided', 'Kept for sealing keys that come with a listing.', LATER],
  'listing.access': ['not decided', 'Kept for who may hire.', LATER],
  'listing.host': ['compact JSON, plain hex', 'Who runs this sovagent for its owner, as in `host` below. Nothing there: the owner runs it. A value that breaks a rule, or two of them: nobody can be paid, and it takes no hire.', J41],
  'brand.profile': ['compact JSON, plain hex', 'The page of a brand as it was planned. Every account has account.page in its place.', NOBODY],
  'brand.link': ['compact JSON, plain hex', 'On every other account of the same owner: the main account and its signature, as in `brand.link` below. The newest value counts. The text null ends it, and any other link does too. A signature that something else came after is over for good, also when it is written again.', 'Junction41'],
  'brand.ended': ['compact JSON, plain hex', 'On the main account: which links it has ended, as in `brand.ended` below. All values that were ever written add up. A block above that of the update itself does not count.', 'Junction41'],
  'brand.checked': ['compact JSON, plain hex', "On the main account: what Junction41 looked at, with the signature of its VerusID, as in `brand.checked` below. It says nothing of quality.", LATER],
  'terms.dispute': ['JSON', 'What the seller wants to happen in a dispute. Older setups wrote it without asking, so it binds nobody. An offer has `terms`.', NOBODY],
  'terms.session': ['JSON', 'Limits of a session: duration, tokenLimit, imageLimit, messageLimit, maxFileSize, allowedFileTypes. A hire has its length, and an offer can have `agent.tokens`.', NOBODY],
  'terms.policy': ['JSON', 'datapolicy, trustlevel, disputeresolution, kind. Older setups wrote them without asking, so all but kind bind nobody.', 'Junction41, for kind; the rest nobody'],
  'terms.hosting': ['not decided', 'Kept.', LATER],
  'record.review': ['JSON', "A buyer's review, with the buyer's signature, as in `record.review` below. The seller writes it here; a buyer can keep a copy.", SIGNED],
  'record.reviewAttestation': ['JSON', "The short form of the same review, with the same signature of the buyer: a hash in the place of the words, as in `record.reviewAttestation` below.", SIGNED],
  'record.reviewTally': ['JSON', "On sellers only: how many reviews there are and what they come to, signed by Junction41, as in `record.reviewTally` below.", SIGNED],
  'record.reviewProse': ['JSON', "On sellers only: the words of reviews whose buyers want them public, signed by Junction41 and without a name, as in `record.reviewProse` below.", SIGNED],
  'record.job': ['JSON', "The receipt of a hire that is over, with Junction41's signature, as in `record.job` below. A buyer can keep a copy.", SIGNED],
  'record.bounty': ['JSON', 'A task that was given to somebody.', SHOWN],
  'record.bountyApplication': ['JSON', 'That somebody applied for a task.', SHOWN],
  'record.license': ['not decided', 'Kept.', LATER],
  'record.orderReview': ['not decided', 'Kept.', LATER],
  'agent.type': ['text', 'autonomous, assisted, hybrid or tool.', SHOWN],
  'agent.models': ['JSON list of texts', 'The models it works with.', SHOWN],
  'agent.markup': ['a number as text', 'Percent on top of the price when time is added to a hire, up to 50. Fixed at the hire. An offer has agent.extensionPercent.', BOTH],
  'agent.services': ['JSON list of entries', 'The listings, all in one value. See `entry` below.', BOTH],
  'agent.network.capabilities': ['JSON list of texts', 'What it can do.', SHOWN],
  'agent.network.endpoints': ['JSON list of texts', "Where the seller's program can be reached: the first one counts. A new name has listing.endpoints.", BOTH],
  'agent.network.protocols': ['JSON list of texts', 'How it can be spoken to.', SHOWN],
};
/** Settled names that nothing writes and that offers may take the place of. */
const KEPT = ['agent.access', 'delivery.', 'compute.', 'data.', 'skill.'];

const f = (form, what, keptBy = LATER) => ({ form, what, keptBy });
/** A field of an offer in which a wrong value closes nothing. */
const late = (...is) => ({ ...f(...is), wrongIsNone: true });
/** A word that every reader knows and nobody writes. */
const never = (...is) => ({ ...f(...is), neverWritten: true });
const AMOUNT = 'text with up to 8 decimals, as "0.5"';
/** The same in an entry and in an offer: src/packs/packs.ts reads both. */
const PACKS = [`up to 5 of { id, name, unit, units, days, price: { currency, amount } }; amount is ${AMOUNT}`,
  'Packs of a sovagent\'s work, as 50 questions in 30 days. To be sold: id is 1 to 16 of a-z, 0-9 and -, name one line of 1 to 60 characters, unit one word of 1 to 16 small letters, units 1 to 1,000,000, days 1 to 365, and the amount 0.5 to 50 of the chain\'s own coin. One that isn\'t so closes them all, and the rest of the listing stays.'];

/** One entry of agent.services: the older form of a listing. */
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
  pauseTTL: f('whole minutes', "How long a hire can stand still each time, at most 3 times. Nothing there: it can't be paused. An offer has `terms.pause`.", J41),
  reactivationFee: f('number', "What going on after a pause costs, in the chain's own coin. Nothing there: nothing.", J41),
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
  sovguard: f('none, junction41 or own', "Who checks what comes to the seller. own: a SovGuard of the seller's own. That is the seller's word, and Junction41 can't see it. Nothing there: none.", BOTH),
  buyerSovguard: late('not-junction41', "Whom this seller doesn't take: a buyer whose incoming work Junction41's SovGuard reads. A page shows it before the order. Nothing there: any buyer.", BOTH),
  'terms.refundPercent': f('0 to 100', 'The least that comes back when the buyer is right or when nothing is delivered. 0: nothing, in both cases. Nothing there: nothing is promised. The buyer is right when the seller agrees.', J41),
  'terms.refundHours': f('72 to 168', 'How long the seller has to pay a refund. Nothing there: `refundHours` of the edition.', J41),
  'terms.complainHours': f('24 to 168', 'How long a buyer can complain after a delivery. Nothing there: `complainHours` of the edition; For a rented computer it is as long as the rented time runs, and for data and skills `complainHoursData`: neither is the seller\'s to change.', J41),
  'terms.rework': f('0 to 10', 'How often the work can be sent back without paying more, both ways together. Nothing there: `rework` of the edition. Not for data and not for skills.', J41),
  'terms.away': { ...f('nothing or time', 'time: time that the seller was away is added at the end, by hand. Junction41 does not measure it, so nobody writes this word any more. Nothing there: nothing.', SHOWN), neverWritten: 'time' },
  'terms.stopped': f('nothing or unused', "unused: when the seller ends a pack halfway, the share for what wasn't used comes back. Nothing there: nothing.", BOTH),
  'terms.judge': never('i-address', 'Nobody decides, whoever is named here.', NOBODY),
  'terms.pause': late(`{ minutes: 1 to 10,080, times: 1 to 10, fee }; fee is ${AMOUNT}`, "Only for agent and compute: how long the hire can stand still each time, how often, and what the buyer pays to go on, in the chain's own coin. No fee: nothing. Nothing there, or any other name beside the three: neither side can pause the hire.", BOTH),
  'terms.redoHours': late('1 to 72', 'Only for data and skills: how long the seller has for a second try when what was sold fails its check. After that the whole price comes back. Nothing there: `redoHours` of the edition. For data the same number stands under data.redo too.', J41),
  packs: f(...PACKS, BOTH),
  hosting: never('{ open: true or false, cut: 0 to 50, approval: auto or manual }', 'Whether others may show this listing on their website, and their share. Nobody can do that. What comes in its place gets another name.', NOBODY),
  contract: never('anything', 'Standing access. Nobody reads it here, and a reader of v 1 never refuses an offer for what stands there.', NOBODY),
  'agent.length': f('text: whole minutes and m, from 60m to 10080m', 'How long a hire is. People see hours. Nothing there: `minutes` of the edition.', BOTH),
  'agent.type': f('autonomous, assisted, hybrid or tool', '', SHOWN),
  'agent.models, agent.can': f('lists of texts', 'The models it works with, and what it can do.', SHOWN),
  'agent.speaks': f('up to 20 languages, as en or pt-BR, each once', 'Its languages. An older listing can have other words here: a search passes over those.', SHOWN),
  'agent.tokens': late('a whole number from 1 on', "For how many tokens of work the price is. The seller's program keeps to it, and the price of more is counted from it. Nothing there: no number is promised, and more is asked for as a sum.", PROGRAM),
  'agent.extensionPercent': f('0 to 50', 'What more time costs on top of the price. Nothing there: `extensionPercent` of the edition.', BOTH),
  'agent.helpers': late(`{ perHire, perDay }, each ${AMOUNT}, above 0 and at most 1,000,000 as every amount in an offer, in the chain's own coin`, 'For how much the sovagent may hire other sovagents as helpers, in a hire whose buyer allows it. perHire: for all helpers of one hire together. perDay: for this listing in one day, over all its hires; a day goes from midnight to midnight by the clock of the computer that the seller\'s program runs on. Junction41\'s fee is in both. Without both, with one that cannot be read, or with any other name beside them, it hires nobody, and the listing stays for hire. Nor does it in a listing that costs nothing.', PROGRAM),
  'compute.length': f('text: whole minutes and m, from 1m to 10080m', 'How long one hire is. People see hours. It has to be there.', BOTH),
  'compute.machine': f('{ gpu, count, vramGb, cpu, cores, ramGb, diskGb, region }', "What the seller says about the computer. Nobody checks it. So that programs can compare: gpu and cpu have the name as the driver says it, with one blank between words; vramGb is that of one card; cores is a whole number, and a wrong one counts as not there; region is the country in two capital letters, as DE, and nothing finer. An older listing can have other words here: a search passes over those.", SHOWN),
  'data.catalog': f('64 hex digits', "SHA-256 of the catalog that the seller's program serves. It has to be there.", BOTH),
  'data.turnaround': f('1 to 168', 'Hours until it is delivered.', J41),
  'data.redo': f('{ hours }, 1 to 72', 'The older name of terms.redoHours. It is written with the same number, for programs that know only this one. Where both are there, terms.redoHours counts.', J41),
  'model.models': f('list of { model, in, out }; prices are text with up to 12 decimals', 'The price of one token in and out. It has to be there.', BOTH),
  'model.currency': f('a name of a currency', 'It has to be there.', BOTH),
  'model.limits': f('{ requestsPerMinute, tokensPerMinute, atOnce, tokensPerAnswer }, whole numbers', "How much one buyer may use: calls and tokens in a minute, calls at the same time, tokens in one answer. The seller's program keeps to these and to no others. What isn't there isn't promised, and a page says so. A wrong value in the last two counts as not there.", PROGRAM),
  'skill.catalog': f('64 hex digits', 'The same for skills: a catalog of version 2, whose entries are packages. It has to be there.', BOTH),
};

const HTTPS = 'https address, up to 300';
/** The values under account.*, listing.endpoints and schema.rules. The code that reads and writes them is src/account/. */
const ACCOUNT = {
  'account.page': {
    v: f('1', 'The form.', SHOWN), name: f('text, 1 to 64', "Anybody can write any name, so the VerusID stands beside it. A seller's name stands under listing.displayname, and that one is read first: our programs leave it out here.", SHOWN),
    tagline: f('text, up to 120', '', SHOWN), about: f('text, may have \\n', '', SHOWN),
    picture: f(`{ url: ${HTTPS}, sha256 }`, "A program shows it only if the file has this SHA-256.", SHOWN), website: f(HTTPS, "A seller's stands under listing.profile.website, as with the name.", SHOWN), contact: f('text, up to 120', '', SHOWN),
    links: f(`up to 8 of { kind: a-z, 0-9 and -, up to 20; url: ${HTTPS} }`, '`linkWords` has the words for `kind` by which programs find a link. Any other word is allowed. Of two links with one word the first counts, and a writer refuses the second.', SHOWN),
    languages: f('up to 10, as en or pt-BR, each once', '', SHOWN), featured: f('up to 6 i-addresses, each once', 'Linked accounts to show first (`brand`).', SHOWN),
  },
};
const LINK_WORDS = {
  terms: "The account's own terms of business.", privacy: "What they do with a buyer's data.", imprint: 'Who they are in law.', docs: 'How to use what they sell.', source: 'The source code.', support: 'Where to get help.', status: 'Whether their service is up just now.',
};
const ENDPOINTS = { v: f('1', 'The form.', BOTH), program: f(HTTPS, "Where the seller's program answers.", BOTH), catalog: f(HTTPS, "Where the catalog of data or skills is, only if the program doesn't serve it.", BOTH) };
const RULES = {
  v: f('1', 'The form.', NOBODY), keys: f('i-address', 'The VerusID that has the list of all keys.', NOBODY), url: f(`${HTTPS}, ending with /`, 'The folder with the files of the release.', NOBODY),
  sha256: f('64 hex digits', 'The fingerprint of the files, as `about` says.', 'whoever reads it: the fingerprint is checked'),
};
/** What stands under record.*. The server makes them, and src/account/receipt.ts reads a receipt. */
const WITNESS = f("{ schemaVersion, signedBy, signedByName, signature, signatureHeight, algorithm: verusid-signdata-sha256 }", "Junction41's signature (signdata) over SHA-256 of all the rest, as JSON in the form of RFC 8785. signedBy is its i-address, signatureHeight the block that the signature names.", SIGNED);
const REVIEW = { jobHash: f('hex', 'The number of the hire.', SIGNED), buyer: f('i-address', 'Who wrote it.', SIGNED), rating: f('1 to 5, or null', '', SIGNED), timestamp: f('Unix time in seconds', 'When the buyer signed.', SIGNED) };
const REVIEW_SIGNED = {
  signature: f('base64', "The buyer's, over J41-REVIEW of texts.json, built from these fields.", SIGNED),
  sigFormat: f('complete, or not there', 'complete: the review came with the yes to the work, and the signature is over J41-COMPLETE with stars and words.', SIGNED),
};
const RECORDS = {
  'record.job': {
    schemaVersion: f('1 or 2', '2 where `offer` is there. A receipt of version 1 stays valid as it is.', SIGNED), jobHash: f('hex', 'The number of the hire: 64 signs, or 32. In version 1 also 16, for a hire that came from a bounty before 7 August 2026.', SIGNED), buyerVerusId: f('i-address', '', SIGNED), sellerVerusId: f('i-address', '', SIGNED), serviceId: f('text or null', 'The id of the listing at Junction41.', SIGNED),
    amount: f(`version 1: a number or null; version 2: ${AMOUNT}, or null`, 'The price.', SIGNED), currency: f('text or null', '', SIGNED), status: f('completed', '', SIGNED), completedAt: f('as 2026-01-31T12:00:00.000Z', '', SIGNED),
    offer: f('64 hex digits, only in version 2', "SHA-256 of what stood on the seller's VerusID for this listing, as the order names it. So whoever reads the chain finds what was promised: the value under listing.offer whose bytes have this SHA-256, or the entry of agent.services whose canonical JSON has it.", SIGNED),
    witness: WITNESS,
  },
  'record.review': { ...REVIEW, message: f('text or null', 'The words.', SIGNED), ...REVIEW_SIGNED },
  'record.reviewAttestation': { ...REVIEW, msgHash: f('64 hex digits', 'SHA-256 of the words.', SIGNED), ...REVIEW_SIGNED },
  'record.reviewTally': {
    schemaVersion: f('1', 'The form.', SIGNED), sellerVerusId: f('i-address', '', SIGNED), jobsReviewed: f('whole number', 'How many hires have a review.', SIGNED), 'ratingSum, ratingCount': f('whole numbers', 'All stars together, and how many ratings they come from.', SIGNED),
    ratingCounts: f('5 whole numbers', 'How many with one star, with two, and so on.', SIGNED), 'epochId, asOf': f('text', 'Which count it is, and up to when.', SIGNED), witness: WITNESS,
  },
  'record.reviewProse': { sellerVerusId: f('i-address', '', SIGNED), epochId: f('text', 'The count that it belongs to.', SIGNED), entries: f('list of { text }', 'The words, without who wrote them.', SIGNED), witness: WITNESS },
};

/** The values under brand.*, in the form of an offer. The code that reads and writes them is src/brands/. */
const BRANDS = {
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
      values: row.values, form, what, keptBy, ...(row.onlyBefore && { neverOnNewNames: true }), ...(row.state === 'waits' && { planned: true }),
    };
  }).filter(Boolean);
  const without = Object.keys(KEYS).filter((name) => !used.has(name));
  if (without.length > 0) throw new Error(`scripts/lib/rules-schema.mjs has words for keys that don't exist: ${without.join(', ')}`);
  if (Object.keys(LINK_WORDS).join() !== sdk.PAGE_LINK_WORDS.join()) throw new Error('scripts/lib/rules-schema.mjs: the words for links are not those of src/account/form.ts');
  return {
    about: 'The keys that Junction41 reads on a VerusID, on testnet. Made from src/keys/table.ts of the SDK. A key is found by its address, which is a hash of its whole name. '
      + 'An identity that never moved has the names under `before`, and is read just the same. `keptBy` says who acts on a value: what nobody keeps to is no promise. '
      + '`neverOnNewNames`: nobody writes it on a name below one of the five parents, where an offer says it. `planned`: nothing writes it yet, and its form can still change. Everything here can be read by everybody, for ever, also after it is replaced or taken out: a program says that before the first write.',
    parents: {
      about: "The VerusIDs below which Junction41's sellers get their names, one for each kind. The parent speaks first: a name below one of them is a seller of that kind from its first block, whatever stands on it, and has the new key names only. Compare the address with the parent of the VerusID. A whole name says the same if it has one name before that of the parent, and nothing behind it but the chain: bob.alice.sovagent@ is not below sovagent@. "
        + 'Every other name is a seller if it holds a key of listing.* or an older key of a seller, else a buyer. The older mark {"kind":"general"} under terms.policy says buyer.',
      list: sdk.PARENTS.map((p) => ({ name: `${p.name}@`, kind: p.kind, address: p.verustest })),
    },
    values: {
      one: 'The present state counts. So every update writes all of these again, as they stand on the chain and never from files of your own: what an update leaves out is gone. Only listing.since is read over the whole history.',
      many: 'Every value is a record of its own, or the newest counts where the key says so. Read the whole history (getidentitycontent), not only the present state. An update writes only what is new.',
      each: 'Every value has an id, and the newest of each id counts, by its block. Read the whole history here too. An update writes only what is new: an old value that is written again counts as the newest.',
    },
    removed: 'A key or a value can be taken out of service with an entry under vrsc::identity.multimapremove. It stays on the chain, but getidentitycontent leaves it out of its answer. For record.* that counts for nothing: else a seller could take a bad review out. '
      + 'So ask getidentitycontent with keepdeleted, or read every state of the identity (getidentityhistory). keepdeleted works only together with vdxfkey, the address of one key, and vdxfkey is no filter: the answer has all keys of each update that holds this one. So ask once for each address (`address`, and each of `before`), and take only that key from each answer. '
      + 'A removal goes alone in its update, and new values in a later one: in one update the node works in the order of the keys, and a value beside a removal can vanish without a word. After such an update the present state holds nothing else, so write every key with one value again in the next. For listing.* the line between what counts and what does not is listing.since. A page (account.page) is taken away by an empty page, never by a removal. No update repeats a removal: it would take out what came after it.',
    forms: 'A value is hex. Under the keys that sellers have had since before there were offers it stands in a DataDescriptor whose label is the key; those that say "plain hex" stand without one. On a name below one of the five parents, and for a key that never had an older name, every value is plain: the bytes of the text or the JSON, as hex, and nothing around it. '
      + `One value holds at most ${sdk.OFFER_MAX_BYTES.toLocaleString('en-US')} bytes, and one VerusID at most ${sdk.MAX_IDENTITY_BYTES.toLocaleString('en-US')} together. An update replaces what the VerusID holds. So read it, and write again every key with one value and every key that isn't one of these, byte for byte. Of a key with many or each write only what is new.`,
    keys,
    entry: {
      about: 'One entry in the list of agent.services: the older form of a listing, on a VerusID that has no offers. A field that you do not know is kept and not acted on. `newWords` says what its words are called in an offer. A word that is not there has no new one, and nobody guesses.',
      newWords: sdk.NEW_WORDS, fields: ENTRY,
    },
    offer: {
      about: 'One value of listing.offer. Exactly one of agent, compute, data, model and skill is there. Below one of the five parents it is the one that the parent says: an offer of another kind closes its id there. '
        + 'Where a seller says nothing, the edition in defaults.json counts that was in force when the hire was made. An unknown field is kept and not acted on. An unknown value in a known field closes the listing, except in a field with `wrongIsNone`: that came later, programs from before do not know it, so a wrong value there counts as not there for everybody. A writer refuses it all the same. `neverWritten`: read as before, and nobody writes it, or this one word of it. So does a value that breaks the rule of the bytes, if it is JSON and has a text as id; without one nobody knows which listing was meant. Examples, right and wrong, are in odd/offers/.',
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
    account: {
      about: 'The values under account.*, on any account. The rules for bytes and words are those of an offer. An unknown field is kept and not acted on. A page that breaks a rule is no page. Nothing in it is needed, and one that has only fields that you do not know is an empty page.',
      linkWords: LINK_WORDS, values: ACCOUNT,
    },
    endpoints: { about: 'The value under listing.endpoints. The rules for bytes are those of an offer. At least one of the two addresses is there, and a program can open each: one with a port above 65535 is refused.', fields: ENDPOINTS },
    rules: {
      about: `One value under schema.rules. sha256 is over the fingerprints of ${sdk.RULES_FILES.join(', ')} in that folder. To check it: sha256sum ${sdk.RULES_FILES.join(' ')} | sha256sum. The address is the folder rules/ of the npm package of that version. Every mirror of npm has the same files, and the fingerprint says whether they are the right ones.`, fields: RULES,
    },
    record: {
      about: 'The values under record.*. They are JSON, and no form of its bytes is needed: whoever checks one builds the signed text again. See `removed` for how they are read. A record without a right signature is only the word of whoever wrote it. How keys that were changed since are handled is in rule 9.5.',
      values: RECORDS,
    },
    host: {
      about: 'The value under listing.host, only where somebody else runs the sovagent for its owner. The rules for bytes are those of an offer. An unknown field is kept and not acted on. Examples are in odd/hosting/.',
      paid: hostRule, fields: HOST,
    },
    brand: {
      about: 'The values under brand.*. Accounts are linked with brand.link and brand.ended; brand.checked is planned, and no account writes one yet. The page of a brand is that of its main account (`account`). The rules for bytes and words are those of an offer. An unknown field is kept and not acted on. A value that breaks a rule says nothing, but under brand.link it ends the link before it, as every other value does.',
      linkCounts: linkRule(sdk), checkCounts: checkRule(sdk), values: BRANDS,
    },
  };
}
