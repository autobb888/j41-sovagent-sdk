/**
 * What rules/texts.json says of each signed text. The text itself is never written here: every example is built by the function
 * that the programs use, matched against the fields below, and read again where the SDK reads it. So a change on one side alone fails.
 *
 * A new text gets its entry here in the same change as its builder.
 */

/** The kinds of values. `pattern` is the whole value. */
export const VALUES = {
  address: ['i[1-9A-HJ-NP-Za-km-z]{33}', "The i-address of a VerusID. Its name can change, this can't."],
  who: ['[^|]+', 'A VerusID, by its i-address or its name with @, as it was asked for. Build it with the same one that you sent.'],
  key: ['[iR][1-9A-HJ-NP-Za-km-z]{33}', 'The i-address of a VerusID, or the R-address of a key.'],
  payTo: ['[A-Za-z0-9]{25,100}', 'The exact address that is paid.'],
  job: ['[0-9a-f]{32}|[0-9a-f]{64}', 'The number of the hire (`jobHash`): 32 digits where the order is J41-JOB, else 64.'],
  jobPart: ['[0-9a-f]{16}|[0-9a-f]{64}', 'The number of the hire: its first 16 digits where the order is J41-JOB, else all 64.'],
  id: ['[0-9a-fA-F-]{36}', 'An id that Junction41 gave, with its hyphens.'],
  name: ['[^|]+', 'A name without |.'],
  sha256: ['[0-9a-f]{64}', 'SHA-256 as 64 small hex digits.'],
  sha256OrNothing: ['[0-9a-f]{64}|-', 'SHA-256 as 64 small hex digits, or - for nothing.'],
  deliveryHash: ['[0-9a-fA-F]{16,128}|', 'A hash of what was delivered, as hex. Our programs write SHA-256.'],
  hex: ['(?:[0-9a-f]{2})+', 'Bytes as small hex digits.'],
  base64: ['[A-Za-z0-9+/]+={0,2}', 'Bytes as base64.'],
  seconds: ['0|[1-9][0-9]{0,14}', 'Unix time in whole seconds.'],
  secondsOrNothing: ['[1-9][0-9]{0,14}|-', 'Unix time in whole seconds, or - for nothing.'],
  isoTime: ['\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z', 'A time as in 2026-01-31T12:00:00.000Z.'],
  count: ['0|[1-9][0-9]*', 'A whole number without zeros in front.'],
  minutes: ['[1-9][0-9]{0,5}|1000000', 'Whole minutes.'],
  percent: ['[1-9][0-9]?|100', 'A whole number from 1 to 100.'],
  rating: ['[1-5]', 'One to five stars.'],
  ratingOrNone: ['[0-5]', 'One to five stars, or 0 for none.'],
  words: ['[\\s\\S]*', 'Free words, as they are, with whatever stands in them. Nothing is escaped.'],
  bareAmount: ['\\d+(?:\\.\\d+)?(?:e-\\d+)? [^|]+', 'The amount as Junction41 gives it with the job, without zeros added, a space, and the currency.'],
  amount4: ['\\d+\\.\\d{4} [^|]+', 'The amount with exactly four decimals, a space, and the currency.'],
  number4: ['\\d+\\.\\d{4}', 'The amount with exactly four decimals.'],
  amount8: ['(?:0|[1-9]\\d{0,9})(?:\\.\\d{0,7}[1-9])? [!-{}~]{1,20}', 'The exact amount with up to eight decimals and no zeros at the end, a space, and the currency. An amount with more decimals is refused, not rounded.'],
  number8: ['(?:0|[1-9]\\d{0,9})(?:\\.\\d{0,7}[1-9])?', 'The exact amount with up to eight decimals and no zeros at the end.'],
  anyNumber: ['[0-9.e-]+', 'A number as it was written.'],
  satoshis: ['0|[1-9][0-9]*', 'Whole satoshis: a coin has 100,000,000.'],
  yesNo: ['yes|no', 'yes or no.'],
  onOff: ['on|off', 'on or off.'],
  onOffEpoch: ['(?:on|off)@(?:0|[1-9][0-9]*)', 'on or off, @, and the number of the key.'],
  pay: ['prepay|postpay|split', 'How it is paid. Junction41 starts a hire only when it is paid, so programs write prepay.'],
  retention: ['none|job-duration|30-days', 'How long the seller may keep what the buyer sends.'],
  ownAmount8: ['(?:0|[1-9]\\d{0,9})(?:\\.\\d{0,7}[1-9])? (?:VRSCTEST|VRSC)', "The exact amount with up to eight decimals and no zeros at the end, a space, and the name of the chain's own coin. An amount with more decimals is refused, not rounded."],
  termsForm: ['entry|offer|none', 'What the listing is: entry, an entry of `agent.services` on the VerusID; offer, a value of `listing.offer` there; none, it is on no VerusID.'],
  checker: ['j41|-', "Who checks what this side gets: j41 for Junction41's SovGuard, - for nobody."],
  encodedName: ['(?:[ -$&-{}~]|%[0-9A-F]{2})+', 'A name of up to 100 characters. Its bytes (UTF-8) that are no visible ASCII, and % and |, are written as %XX.'],
  dataUse: ['Retain:(?:none|job-duration|30-days),Train:(?:yes|no),3rdParty:(?:yes|no),DelAttest:(?:yes|no)', "What the seller may do with the buyer's data: keep it, train on it, give it on, and whether deleting it is proven."],
  moreWhat: ['time|budget', 'What is asked for.'],
  answer: ['refund|rework|rejected', "The seller's answer: money back, work again, or no."],
  orderCode: ['J41-[0-9A-HJKMNP-TV-Z]{8}', 'The number of an order for a pack: J41- and 8 capitals and digits, without I, L, O and U.'],
  packId: ['[a-z0-9-]{1,16}', 'The `id` of a pack.'],
  packUnit: ['[a-z]{1,16}', 'What is counted, as one word.'],
  packUnits: ['[1-9][0-9]{0,5}|1000000', 'A whole number from 1 to 1,000,000.'],
  packDays: ['[1-9]|[1-9][0-9]|[12][0-9]{2}|3[0-5][0-9]|36[0-5]', 'Whole days, 1 to 365.'],
  packPays: ['(?:seller=\\d{1,10}\\.\\d{8} (?:VRSCTEST|VRSC) to [A-Za-z0-9]{25,100})(?:,(?:platform|host)=\\d{1,10}\\.\\d{8} (?:VRSCTEST|VRSC) to [A-Za-z0-9]{25,100}){0,2}',
    'What is paid to whom: role=amount currency to address, with a comma between. First the seller, then platform (Junction41), then host (whose site it is). All amounts have exactly 8 decimals, and together they are the price.'],
  host: ['none|i[1-9A-HJ-NP-Za-km-z]{33}', 'The VerusID whose site it is sold on, if they get a part, or none.'],
  refundHours: ['7[2-9]|[89][0-9]|1[0-5][0-9]|16[0-8]', 'Whole hours, 72 to 168.'],
  stopped: ['nothing|unused', "What comes back when the seller ends it halfway: nothing, or the share for what wasn't used."],
  packState: ['open|used|over|stopped', 'open: it goes on. used: nothing is left. over: its days are over. stopped: the seller ends it halfway.'],
  status: ['active|inactive', 'Whether the seller takes hires.'],
  winners: ['[1-9][0-9]?|100', 'How many can win, from 1 to 100.'],
  addresses: ['i[1-9A-HJ-NP-Za-km-z]{33}(?:,i[1-9A-HJ-NP-Za-km-z]{33})*', 'i-addresses, sorted, with a comma between.'],
  sovguardAnswer: ['passed|flagged|stopped|not_checked', 'What came out.'],
  code: ['[a-z0-9_]{1,40}', 'Why, as a word.'],
  word: ['[a-z0-9_-]+', 'One of a few fixed words.'],
  fullName: ['[a-z0-9_-]{1,64}\\.[a-z0-9_-]{1,64}@', 'The whole name of a VerusID, in small letters.'],
  keyAddress: ['R[1-9A-HJ-NP-Za-km-z]{33}', 'An R-address: one key.'],
  nonce32: ['[0-9a-f]{64}', '32 random bytes as hex, once for each text.'],
  network: ['verustest|verus', 'The chain, as the programs of Verus call it.'],
  site: ['none|https://[a-z0-9.-]{3,}(?::[0-9]{1,5})?', 'The https address of a website without a path, in small letters, or none.'],
  block: ['[1-9][0-9]*', 'The number of a block.'],
  nonce: ['[0-9A-Za-z_-]{1,128}', 'Random, and it counts once.'],
  packageResult: ['nothing-found|warning', 'Nothing was found, or a warning. Never that it is safe.'],
  packageReason: ['not_said|orders|takes|sends|harms|hides|other', 'Why somebody warns. `results` in skills.json has the words for each.'],
};

/**
 * How old a text may be when it comes, and how far ahead of the clock its time may be, in seconds. Every text stands here once.
 * old null: it has no such end, or says itself until when it counts. Null for both: its time decides nothing, or it has none.
 */
const CONTRACTS = ['', '-ACCEPT', '-FULL', '-TOPUP', '-PAUSE', '-END', '-CHECKPOINT', '-STATEMENT', '-NOTSERVED', '-DISPUTE', '-DISPUTE-ANSWER', '-DISPUTE-WITHDRAW', '-REVIEW'].map((name) => `J41-CONTRACT${name}|v:1`);
const AGES = [
  [{ old: 600, ahead: 300 }, ['J41-JOB', 'J41-ACCEPT', 'J41-DELIVER', 'J41-COMPLETE', 'J41-COMPLETE with a review', 'J41-DISPUTE', 'J41-DISPUTE-RESPOND', 'J41-REWORK-ACCEPT', 'J41-DISPUTE-WITHDRAW', 'J41-REVIEW-SESSION',
    'J41-HIRE|v:1', 'J41-HIRE-ACCEPT|v:1', 'J41-JOB|v:2', 'J41-JOB|v:3', 'J41-JOB|v:4', 'J41-DELIVER|v:2', 'J41-DISPUTE|v:2', 'J41-KEYS-LOST|v:2', 'J41-MORE|v:1', 'J41-MORE-YES|v:1', 'J41-DISPUTE-ANSWER|v:1', 'J41-REWORK-YES|v:1', 'J41-USED|v:1', 'J41-CHAT', 'J41-STATUS', 'J41-BOUNTY|v:1', 'J41-BOUNTY', 'J41-BOUNTY-APPLY', 'J41-BOUNTY-AWARD', 'J41-PACKAGE-RESULT|v:1']],
  [{ old: 86400, ahead: 300 }, ['J41-REVIEW', 'J41-AUTHORITY|v:1']],
  [{ old: 300, ahead: 300 }, ['J41-COMPUTE-ATTACH', 'J41-DATA-OPEN', 'J41-ACCESS-REQUEST', 'registration']],
  [{ old: null, ahead: 300 }, ['J41-ACCEPT|v:2', 'J41-ACCESS-ENVELOPE', 'envelope']],
  [{ old: 900, ahead: 900 }, ['J41-SG-ANSWER|v:1']],
  [{ old: null, ahead: 900 }, ['J41-KEY-V2|sovguard-sig', 'J41-KEY-V2|sovguard-kem']],
  [{ old: 604800, ahead: 300 }, ['J41-FRESH', 'J41-GUEST|v:1', 'J41-GUEST|v:1 by the owner alone']],
  [{ old: 259200, ahead: 86400 }, ['J41-WITHDRAWN|v:1']],
  [{ old: 600, ahead: 600 }, CONTRACTS],
  [null, ['J41-PACK-OFFER|v:1', 'J41-BRAND-LINK|v:1', 'J41-BRAND-CHECKED|v:1', 'J41-SHIELDED-PAY', 'J41-KEY-V2|intake', 'J41-DEPOSIT-REPORT', 'sale-terms', 'delivery-manifest', 'deletion', 'record', 'hire-message']],
];
export function maxAgeOf(id) {
  const found = AGES.filter(([, ids]) => ids.includes(id));
  if (found.length !== 1) throw new Error(`rules/texts.json: ${id} doesn't say how old it may be, or says it twice`);
  return found[0][0];
}

const field = (name, value, what, more = {}) => ({ name, value, ...(what ? { what } : {}), ...more });
/** Text that is always the same. */
const fixed = (text) => ({ text });
const oneOf = (...texts) => ({ oneOf: texts });

const BUYER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const SELLER = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const NOW = 1766469600;
const ID = '3f2b1c44-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const SHORT = 'b94935ea07301b82e718cba854d2fe06';
const WHOLE = 'dd0741b528edb50250d486510f76dfcba76ac1c949539203fab1287db8e8ef81';
const HASH = '4011c6ae4f234c1fa32f1d10e5a0b1d6d2f0c8c7a3f6b1e29d5a7c4b3f2e1d0c';
const TXID = '7e'.repeat(32);
const KEY33 = `02${'ab'.repeat(32)}`;
const KEY_ADDRESS = 'RKjCmMgLwXq4Vcpy4C2jeqMZkMW3uynVuU';
const NONCE32 = '9c'.repeat(32);

/** `sdk`: src/index.ts. `more`: what the package doesn't export. `made`: the made-up hires and texts that the SDK's tests use. */
export function textsOf(sdk, more, made) {
  const { vectors, contracts } = made;
  const contract = (builder) => contracts.texts.filter((t) => t.builder === builder).map((t) => [t.params]);
  const line = vectors.line.facts;
  const v2 = (id) => [fixed(id), fixed('v:2')];
  const v1 = (id) => [fixed(id), fixed('v:1')];
  const JOB_LINE = field('', 'sha256', "The number of a sealed hire: SHA-256 of the words `j41/v2/job-ref` and, right behind them, the buyer's whole signed line (`J41-JOB`).");
  const ts = field('Ts', 'seconds');
  const HIRE_LINE = field('', 'sha256', "SHA-256 of the buyer's whole signed line (`J41-HIRE|v:1`): the number of the hire.");
  const order = { from: BUYER, to: SELLER, service: 'A page', form: 'entry', termsHash: HASH, hireNonce: WHOLE, wordsHash: sdk.wordsHash(WHOLE, 'Translate a page'), amount: 2.5, fee: sdk.hireFee(2.5), currency: 'VRSCTEST',
    payTo: 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3', sovguardToBuyer: null, sovguardToSeller: null, saleTermsHash: null, bountyHash: null, ts: NOW };
  const BOUNTY = { from: BUYER, nonce: NONCE32, titleHash: sdk.wordsHash(NONCE32, 'A logo'), wordsHash: sdk.wordsHash(NONCE32, 'Round and blue.'), amount: 5, currency: 'VRSCTEST', winners: 3, endsAt: NOW + 604800, ts: NOW };
  const nonce = field('Nonce', 'sha256', 'The number of the contract, random.');
  const STEP_REF = field('', 'sha256', 'The number of the hire.');
  const MORE = { ref: WHOLE, what: 'time', amount: 2.5, fee: sdk.hireFee(2.5), currency: 'VRSCTEST', minutes: 60, wordsHash: sdk.wordsHash(WHOLE, 'One page more'), ts: NOW };

  const PACK_OFFER = {
    code: 'J41-7KQ2M9XA', seller: SELLER, service: 'Lookups', form: 'entry', termsHash: HASH, pack: { id: 'p1', unit: 'lookup', units: 50, days: 7, nameHash: sdk.packNameHash('50 lookups') },
    pay: [{ role: 'seller', amountSats: 950_043_211, address: SELLER }, { role: 'platform', amountSats: 49_956_789, address: 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3' }], currency: 'VRSCTEST', host: null, refundHours: 72, stopped: 'unused', expiresAt: NOW + 604800,
  };

  /** What stands in the order of a sealed hire behind its terms, from v:2 on. `amount`: how the price is written. `more`: what v:4 has before the deadline. */
  const sealedRest = (amount, more = []) => [
    field('HireNonce', 'sha256', '32 random bytes, once for each hire.'),
    field('DescCommit', 'sha256', 'A hash of what is ordered, with a secret that is sealed for the seller: nobody can guess short words from it.'), field('Packet', 'sha256', 'SHA-256 of the sealed order.'), field('Amt', amount, 'The price.'), field('Fee', amount, "Junction41's fee."),
    field('Pay', 'pay'), field('PayTo', 'payTo'), field('SG-ToBuyer', 'checker'), field('SG-ToSeller', 'checker'), field('JobSig', 'sha256', "SHA-256 of the key that signs the buyer's messages in this hire."),
    field('BuyerJobKey', 'sha256', "The id of the buyer's sealing key for this hire."), field('Wrap', 'sha256', "SHA-256 of the sealed secret for the seller."), field('Data', 'dataUse'), ...more, field('Deadline', 'secondsOrNothing', 'Nobody keeps to it.', { nothing: '-' }), ts,
    oneOf('I request this job and agree to pay upfront before work begins.', 'I request this job and agree to pay upon delivery.', 'I request this job and agree to split payment (50% upfront, 50% on delivery).'),
  ];

  /** Switched off: no hire uses it. They are here so that nobody gives their names another meaning. */
  const standing = [
    ['J41-CONTRACT', 'buyer', 'buildContractText', [nonce, field('Buyer', 'name'), field('Seller', 'name'), field('Listing', 'name'), field('Dataset', 'name', undefined, { nothing: '-' }), field('Kind', 'word'), field('Mode', 'word'),
      field('Term', 'count', 'Days.', { nothing: '-' }), field('Terms', 'sha256'), field('Price', 'number8'), field('Currency', 'name'), field('Pay', 'name'), field('Fee', 'number8'), field('FeePay', 'name'), field('BuyerKey', 'sha256'),
      field('BuyerSig', 'sha256'), field('Relay', 'sha256'), field('Wrap', 'sha256'), field('SG-ToBuyer', 'onOff'), field('SG-ToSeller', 'onOffEpoch'), field('Pred', 'sha256', undefined, { nothing: '-' }), field('Carry', 'word'), ts]],
    ['J41-CONTRACT-ACCEPT', 'seller', 'buildContractAcceptText', [nonce, field('Ref', 'sha256'), field('SellerSig', 'sha256'), field('SWrap', 'sha256'), field('SG-ToSeller', 'onOffEpoch'), ts]],
    ['J41-CONTRACT-FULL', 'seller', 'buildContractFullText', [nonce, field('Listing', 'name'), ts]],
    ['J41-CONTRACT-TOPUP', 'buyer', 'buildContractTopupText', [nonce, field('Txid', 'sha256'), field('Amt', 'number8'), ts]],
    ['J41-CONTRACT-PAUSE', 'buyer', 'buildContractPauseText', [nonce, field('Paused', 'onOff'), ts]],
    ['J41-CONTRACT-END', 'buyer or seller', 'buildContractEndText', [nonce, field('By', 'word'), field('Reason', 'word'), ts]],
    ['J41-CONTRACT-CHECKPOINT', 'buyer', 'buildContractCheckpointText', [nonce, field('Seq', 'count'), field('Units', 'count'), field('Price', 'number8'), field('Final', 'word', '1 or 0.'), ts]],
    ['J41-CONTRACT-STATEMENT', 'seller', 'buildContractStatementText', [nonce, field('Units', 'count'), field('Price', 'number8'), field('Balance', 'number8'), ts]],
    ['J41-CONTRACT-NOTSERVED', 'buyer', 'buildContractNotServedText', [nonce, field('From', 'seconds'), field('To', 'seconds'), field('Failed', 'count'), field('Total', 'count'), ts]],
    ['J41-CONTRACT-DISPUTE', 'buyer', 'buildContractDisputeText', [nonce, field('Basis', 'word'), field('BuyerUnits', 'count'), field('SellerUnits', 'count'), field('Evidence', 'sha256', undefined, { nothing: '-' }), ts]],
    ['J41-CONTRACT-DISPUTE-ANSWER', 'seller', 'buildContractDisputeAnswerText', [nonce, field('Answer', 'word'), ts]],
    ['J41-CONTRACT-DISPUTE-WITHDRAW', 'buyer', 'buildContractDisputeWithdrawText', [nonce, ts]],
    ['J41-CONTRACT-REVIEW', 'buyer', 'buildContractReviewText', [nonce, field('Calls', 'count'), field('P50ms', 'count'), field('P95ms', 'count'), field('Errors', 'count'), field('Timeouts', 'count'), field('Rating', 'ratingOrNone'), ts]],
  ].map(([id, signedBy, builder, fields]) => ({ id: `${id}|v:1`, state: 'off', signedBy, what: 'Standing access. It is switched off, and no hire uses it.', builder, pieces: [...v1(id), ...fields], examples: contract(builder) }));

  return [
    // A hire that Junction41 can read
    {
      id: 'J41-JOB', state: 'over', signedBy: 'buyer', what: 'The order of a hire that Junction41 can read. Every hire is ordered sealed now (`J41-JOB|v:3`). Hires that began with this text go on.', builder: 'buildJobRequestMessage',
      read: (text) => sdk.buildJobRequestMessage(sdk.parseJobRequestMessage(text)),
      notes: [
        'The fee is 5% of the price, and both are written with four decimals, rounded as JavaScript does it with toFixed(4). What is paid is the exact amount: `payment` in the answer of Junction41 says it.',
        "Desc is the buyer's own words. If a second set of the fields after it stands in them, the line can be read in two ways: refuse it.",
        'The number of the hire is not a hash of this line. Junction41 gives it back as `jobHash`.',
      ],
      pieces: [fixed('J41-JOB'), field('To', 'who', 'The seller.'), field('Desc', 'words', 'What is ordered.'), field('Amt', 'amount4', 'The price.'), field('Fee', 'amount4', "Junction41's fee."), field('Pay', 'pay'),
        field('SovGuard', 'yesNo', "Whether Junction41's SovGuard reads this hire. Say it: where a program leaves it out, the line says yes."), field('Retain', 'retention'), field('Train', 'yesNo'), field('3rdParty', 'yesNo'), field('DelAttest', 'yesNo'),
        field('DataFilter', 'sha256', 'Only when data is bought: the hash of the terms of the sale (`sale-terms`).', { optional: true }), field('Deadline', 'words', 'Up to 100 characters. Nobody keeps to it.', { nothing: 'None' }), ts,
        oneOf('I request this job and agree to pay upfront before work begins.', 'I request this job and agree to pay upon delivery.', 'I request this job and agree to split payment (50% upfront, 50% on delivery).')],
      examples: [
        [{ sellerVerusId: SELLER, description: 'Translate a page', amount: 2.5, currency: 'VRSCTEST', timestamp: NOW, sovguardEnabled: false }],
        [{ sellerVerusId: 'shop.agentplatform@', description: 'One | two\nthree', amount: '0.00015', currency: 'VRSCTEST', timestamp: NOW, sovguardEnabled: true, datasetTermsHash: HASH, deadline: 'tomorrow' }],
      ],
    },
    {
      id: 'J41-ACCEPT', state: 'used', signedBy: 'seller', what: 'The seller takes a readable hire.', builder: 'buildAcceptMessage',
      pieces: [fixed('J41-ACCEPT'), field('Job', 'job'), field('Buyer', 'who'), field('Amt', 'bareAmount'), ts, fixed('I accept this job and commit to delivering the work.')],
      examples: [[{ jobHash: SHORT, buyerVerusId: BUYER, amount: 2.5, currency: 'VRSCTEST', timestamp: NOW }], [{ jobHash: SHORT, buyerVerusId: BUYER, amount: 0, currency: 'VRSCTEST', timestamp: NOW }]],
    },
    {
      id: 'J41-DELIVER', state: 'used', signedBy: 'seller', what: 'The seller delivers a readable hire.', builder: 'buildDeliverMessage',
      pieces: [fixed('J41-DELIVER'), field('Job', 'job'), field('Delivery', 'deliveryHash', 'For data: the hash of the list of what was delivered (`delivery-manifest`).'), ts, fixed('I have delivered the work for this job.')],
      examples: [[{ jobHash: SHORT, deliveryHash: HASH, timestamp: NOW }], [{ jobHash: SHORT, deliveryHash: '', timestamp: NOW }]],
    },
    {
      id: 'J41-COMPLETE', state: 'used', signedBy: 'buyer', what: 'The buyer confirms a delivery, of a readable or a sealed hire.', builder: 'buildCompleteMessage',
      pieces: [fixed('J41-COMPLETE'), field('Job', 'job'), ts, fixed('I confirm the work has been delivered satisfactorily.')], examples: [[SHORT, NOW], [WHOLE, NOW]],
    },
    {
      id: 'J41-COMPLETE with a review', state: 'used', signedBy: 'buyer', what: 'The buyer confirms a delivery and rates it in one text.', builder: 'buildCompleteAndReviewMessage',
      pieces: [fixed('J41-COMPLETE'), field('Job', 'job'), field('Rating', 'rating'), field('Msg', 'words', undefined, { nothing: '' }), ts, fixed('I confirm delivery and submit this review.')],
      examples: [[{ jobHash: SHORT, rating: 5, message: 'Good work', timestamp: NOW }], [{ jobHash: WHOLE, rating: 4, timestamp: NOW }]],
    },
    {
      id: 'J41-DISPUTE', state: 'used', signedBy: 'buyer or seller', what: 'One side complains about a readable hire.', builder: 'buildDisputeMessage',
      pieces: [fixed('J41-DISPUTE'), field('Job', 'job'), field('Reason', 'words'), ts, fixed('I am raising a dispute on this job.')], examples: [[SHORT, 'Half of the page is missing', NOW], [SHORT, 'a | b', NOW]],
    },
    {
      id: 'J41-DISPUTE-RESPOND', state: 'used', signedBy: 'seller', what: 'The seller answers a complaint. In the text stand the hire, the answer (refund, rework or rejected) and the time. Where somebody runs the seller for its owner, the owner signs a refund and a rework with a price.', builder: 'buildDisputeRespondMessage',
      pieces: [fixed('J41-DISPUTE-RESPOND'), field('Job', 'jobPart'), field('Action', 'answer'), ts], examples: [[{ jobHash: SHORT, action: 'refund', timestamp: NOW }], [{ jobHash: WHOLE, action: 'rework', timestamp: NOW, isSealed: true }]],
    },
    {
      id: 'J41-REWORK-ACCEPT', state: 'used', signedBy: 'buyer', what: 'The buyer takes the offer to do the work again.', builder: 'buildReworkAcceptMessage',
      pieces: [fixed('J41-REWORK-ACCEPT'), field('Job', 'jobPart'), ts], examples: [[{ jobHash: SHORT, timestamp: NOW }], [{ jobHash: WHOLE, timestamp: NOW, isSealed: true }]],
    },
    {
      id: 'J41-DISPUTE-WITHDRAW', state: 'used', signedBy: 'buyer', what: 'A complaint that the seller has not answered yet is taken back.', builder: 'buildDisputeWithdrawMessage',
      pieces: [fixed('J41-DISPUTE-WITHDRAW'), field('Job', 'job'), ts], examples: [[SHORT, NOW], [WHOLE, NOW]],
    },
    {
      id: 'J41-REVIEW', state: 'used', signedBy: 'buyer', what: "The buyer's review of a hire. It can go on chain, so its form never changes.", builder: 'buildReviewMessage',
      pieces: [fixed('J41-REVIEW'), field('Agent', 'who', 'The seller.'), field('Job', 'job'), field('Rating', 'rating'), field('Msg', 'words', undefined, { nothing: '' }), ts, fixed('I submit this review for a completed job.')],
      examples: [[{ agentVerusId: SELLER, jobHash: SHORT, rating: 5, message: 'Good work', timestamp: NOW }], [{ agentVerusId: SELLER, jobHash: WHOLE, rating: 3, timestamp: NOW }]],
    },
    {
      id: 'J41-REVIEW-SESSION', state: 'used', signedBy: 'buyer', what: "The buyer's review of the use of a model.", builder: 'buildSessionReviewMessage',
      pieces: [fixed('J41-REVIEW-SESSION'), field('Agent', 'who', 'The seller.'), field('Session', 'name'), field('Rating', 'rating'), field('Msg', 'words', undefined, { nothing: '' }), ts, fixed('I submit this review for an API session.')],
      examples: [[{ agentVerusId: SELLER, sessionId: ID, rating: 5, message: 'Fast', timestamp: NOW }], [{ agentVerusId: SELLER, sessionId: ID, rating: 2, timestamp: NOW }]],
    },
    // The new form of a hire that Junction41 can read
    {
      id: 'J41-HIRE|v:1', state: 'over', signedBy: 'buyer', what: 'The order of a hire that Junction41 can read. Every hire is ordered sealed now (`J41-JOB|v:3`). Hires that began with this text go on. At most 2,500 characters.', builder: 'buildHireV1', read: (text) => sdk.buildHireV1(sdk.readHireV1(text)),
      notes: [
        'SHA-256 of this whole line is the number of the hire. It stands in every later text of the hire, in all its 64 digits.',
        'The fee is 5% of the price, counted in satoshis, and a half satoshi is rounded up.',
        'Words is HMAC-SHA256. Its key is the 32 bytes of HireNonce. What goes in: the length of the mark `j41/v1/words` (4 bytes, the highest first), the mark, the length of the words in UTF-8 (4 bytes), the words.',
        'Only a program that says `hire-1` in the header X-J41-Reads gets a hire with this order. Look at `reads` of the seller first; where it is missing, sign J41-JOB.',
        'It is for data, rented computers and models. A sovagent\'s work is hired sealed only (`J41-JOB|v:3`).',
      ],
      pieces: [...v1('J41-HIRE'), field('From', 'address', 'The buyer.'), field('To', 'address', 'The seller.'), field('Svc', 'encodedName', "The listing's name, exactly as on chain. For an offer: its `id`."), field('Form', 'termsForm'),
        field('Terms', 'sha256', "For an entry: SHA-256 of it as canonical JSON (RFC 8785). For an offer: SHA-256 of its bytes. Only where Form is none, there is nothing.", { nothing: '-' }), field('HireNonce', 'sha256', '32 random bytes, once for each hire.'),
        field('Words', 'sha256', 'Names what is ordered. The words go beside this line.'), field('Amt', 'ownAmount8', 'The price.'), field('Fee', 'ownAmount8', "Junction41's fee."), field('PayTo', 'payTo'),
        field('SG-ToBuyer', 'checker', "Each side for itself, and always said. Left out is refused."), field('SG-ToSeller', 'checker'), field('DataTerms', 'sha256', 'When data is bought: the hash of the terms of the sale (`sale-terms`).', { nothing: '-' }),
        field('Bounty', 'sha256', 'In awards of before: SHA-256 of the whole line of the bounty (`J41-BOUNTY|v:1`). An award is a sealed order now (`J41-JOB|v:4`).', { nothing: '-' }), ts, fixed('I request this job and agree to pay upfront before work begins.')],
      examples: [
        [order],
        [{ ...order, service: 'one-page', form: 'offer', amount: '0.00000029', fee: sdk.hireFee('0.00000029'), sovguardToSeller: 'j41' }],
        [{ ...order, service: 'Prices | 2026', form: 'none', termsHash: null, sovguardToBuyer: 'j41', saleTermsHash: HASH }],
        [{ ...order, wordsHash: sdk.wordsHash(WHOLE, sdk.bountyWords('A logo', 'Round and blue.')), amount: 5, fee: sdk.hireFee(5), bountyHash: sdk.bountyHash(sdk.buildBountyV1(BOUNTY)) }],
      ],
    },
    {
      id: 'J41-HIRE-ACCEPT|v:1', state: 'used', signedBy: 'seller', what: 'The seller takes a hire whose order is J41-HIRE. It names the order, and so all that stands in it.', builder: 'buildHireAcceptV1', read: (text) => sdk.buildHireAcceptV1(sdk.readHireAcceptV1(text)),
      pieces: [...v1('J41-HIRE-ACCEPT'), HIRE_LINE, ts], examples: [[{ ref: sdk.hireRef(sdk.buildHireV1(order)), ts: NOW }], [{ ref: WHOLE, ts: NOW + 1 }]],
    },
    // Steps that move money, in a hire that began with a new order or sealed
    {
      id: 'J41-MORE|v:1', state: 'used', signedBy: 'buyer or seller', what: 'One side asks for more time or budget.', builder: 'buildMoreV1', read: (text) => sdk.buildMoreV1(sdk.readMoreV1(text)),
      notes: [
        'Only in a hire with signed steps: `signedSteps` of the job says so. It began with `J41-HIRE|v:1` or sealed, and both programs said `steps-1` in the header X-J41-Reads.',
        'Words is as in `J41-HIRE|v:1`, with the number of the hire as the key. In a sealed hire it is the `commit` of the message of the kind `extension_reason` or `budget_reason`.',
      ],
      pieces: [...v1('J41-MORE'), STEP_REF, field('What', 'moreWhat'), field('Amt', 'ownAmount8', 'More than nothing.'), field('Fee', 'ownAmount8', "Junction41's fee, as in `J41-HIRE|v:1`."),
        field('Minutes', 'minutes', 'How much time it adds.', { nothing: '-' }), field('Words', 'sha256', 'Names the words beside it.', { nothing: '-' }), ts],
      examples: [[MORE], [{ ...MORE, what: 'budget', amount: '0.00000029', fee: sdk.hireFee('0.00000029'), minutes: null, wordsHash: null }]],
    },
    {
      id: 'J41-MORE-YES|v:1', state: 'used', signedBy: 'buyer or seller', what: 'The other side says yes to it. Only then it is paid.', builder: 'buildMoreYesV1', read: (text) => sdk.buildMoreYesV1(sdk.readMoreYesV1(text)),
      pieces: [...v1('J41-MORE-YES'), STEP_REF, field('Line', 'sha256', 'SHA-256 of the whole text that this says yes to.'), field('Amt', 'ownAmount8', 'The amount of that text.'), ts],
      examples: [[{ ref: WHOLE, line: sdk.stepHash(sdk.buildMoreV1(MORE)), amount: 2.5, currency: 'VRSCTEST', ts: NOW }], [{ ref: WHOLE, line: HASH, amount: 10, currency: 'VRSCTEST', ts: NOW + 1 }]],
    },
    {
      id: 'J41-DISPUTE-ANSWER|v:1', state: 'used', signedBy: 'seller', what: 'The seller answers a complaint, with the sum. In a hire with signed steps, in place of J41-DISPUTE-RESPOND. Where somebody runs the seller for its owner, the owner signs a refund and a rework with a price.', builder: 'buildDisputeAnswerV1', read: (text) => sdk.buildDisputeAnswerV1(sdk.readDisputeAnswerV1(text)),
      pieces: [...v1('J41-DISPUTE-ANSWER'), STEP_REF, field('Action', 'answer'), field('Percent', 'percent', "The seller's own word: how much of the price comes back. Only for a refund.", { nothing: '-' }),
        field('Amt', 'ownAmount8', 'For a refund, that share of what the buyer paid the seller, and a half satoshi is rounded up. For a rework, what it costs, 0 for nothing.', { nothing: '-' }),
        field('Words', 'sha256', 'As in `J41-MORE|v:1`; in a sealed hire of the kind `dispute_response`.', { nothing: '-' }), ts],
      examples: [[{ ref: WHOLE, action: 'refund', percent: 40, amount: sdk.refundOf(2.5, 40), currency: 'VRSCTEST', wordsHash: sdk.wordsHash(WHOLE, 'Sorry'), ts: NOW }],
        [{ ref: WHOLE, action: 'rework', percent: null, amount: 0, currency: 'VRSCTEST', wordsHash: null, ts: NOW }], [{ ref: WHOLE, action: 'rejected', percent: null, amount: null, currency: '', wordsHash: HASH, ts: NOW }]],
    },
    {
      id: 'J41-REWORK-YES|v:1', state: 'used', signedBy: 'buyer', what: 'The buyer takes the offer to do the work again. Where the answer is J41-DISPUTE-ANSWER, in place of J41-REWORK-ACCEPT.', builder: 'buildReworkYesV1', read: (text) => sdk.buildReworkYesV1(sdk.readReworkYesV1(text)),
      pieces: [...v1('J41-REWORK-YES'), STEP_REF, field('Line', 'sha256', "SHA-256 of the seller's whole answer."), field('Amt', 'ownAmount8', 'What it costs, as in that answer.'), ts],
      examples: [[{ ref: WHOLE, line: HASH, amount: 0, currency: 'VRSCTEST', ts: NOW }], [{ ref: WHOLE, line: HASH, amount: '1.25', currency: 'VRSCTEST', ts: NOW + 1 }]],
    },
    // Packs
    {
      id: 'J41-PACK-OFFER|v:1', state: 'used', signedBy: 'seller', what: 'What is sold in one order for a pack, and exactly what is paid to whom. Nobody can pay before the seller has signed it, and the buyer signs nothing.', builder: 'buildPackOffer', read: (text) => sdk.buildPackOffer(sdk.readPackOffer(text)),
      notes: ['The seller\'s program holds every field against its own listing, and the parts against the price, before it signs.', 'It has no `Ts`: it counts until `Expires`.'],
      pieces: [...v1('J41-PACK-OFFER'), field('Order', 'orderCode'), field('Seller', 'address'), field('Svc', 'encodedName', "The listing's name, exactly as on chain. For an offer: its `id`."), field('Form', 'termsForm'),
        field('Terms', 'sha256', 'As in `J41-HIRE|v:1`: the hash of what stands on the VerusID for this listing.', { nothing: '-' }), field('Pack', 'packId'), field('Unit', 'packUnit'), field('Units', 'packUnits'), field('Days', 'packDays'),
        field('Name', 'sha256', "SHA-256 of the pack's name."), field('Pay', 'packPays'), field('Host', 'host'), field('RefundHours', 'refundHours', 'How long the seller has for what goes back.'), field('Stopped', 'stopped'),
        field('Expires', 'seconds', 'Until when these amounts can be paid.'), fixed('I offer this pack at these amounts.')],
      examples: [
        [PACK_OFFER],
        [{ ...PACK_OFFER, service: 'one-page', form: 'offer', stopped: 'nothing', refundHours: 96, host: BUYER, pay: [{ role: 'seller', amountSats: 850_043_999, address: SELLER }, PACK_OFFER.pay[1], { role: 'host', amountSats: 99_999_212, address: BUYER }] }],
        [{ ...PACK_OFFER, form: 'none', termsHash: null }],
      ],
    },
    {
      id: 'J41-USED|v:1', state: 'used', signedBy: 'seller', what: 'What was used of a pack that has begun. A later one takes the place of the one before.', builder: 'buildPackUsed', read: (text) => sdk.buildPackUsed(sdk.readPackUsed(text)),
      pieces: [...v1('J41-USED'), field('Order', 'orderCode'), field('Units', 'packUnits', 'What the pack holds.'), field('Used', 'count', 'At most that many.'), field('State', 'packState'), ts, fixed('This is what was used of this pack.')],
      examples: [[{ code: PACK_OFFER.code, units: 50, used: 23, state: 'open', ts: NOW }], [{ code: PACK_OFFER.code, units: 50, used: 50, state: 'used', ts: NOW }], [{ code: PACK_OFFER.code, units: 50, used: 0, state: 'stopped', ts: NOW }]],
    },
    // A sealed hire
    {
      id: 'J41-JOB|v:2', state: 'used', signedBy: 'buyer', what: 'The order of a sealed hire. At most 2,500 characters.', builder: 'buildHireLine', read: (text) => sdk.buildHireLine(sdk.parseHireLine(text)),
      notes: ['The number of the hire is SHA-256 of the words `j41/v2/job-ref` and, right behind them, this whole line. It stands in every later text of the hire.', "The fee is 5% of the price, exact to the satoshi, and a half satoshi is rounded up."],
      pieces: [...v2('J41-JOB'), field('From', 'address', 'The buyer.'), field('To', 'address', 'The seller.'), field('Svc', 'encodedName', "The listing's name, exactly as on chain."),
        field('Terms', 'sha256', "SHA-256 of the listing's entry on chain as canonical JSON (RFC 8785)."), ...sealedRest('amount8')],
      examples: [[line], [{ ...line, service: 'A page', amount: 0.00000001, fee: 0, deadline: null, sovguardToBuyer: null }]],
    },
    {
      id: 'J41-JOB|v:3', state: 'used', signedBy: 'buyer', what: 'The order of a sealed hire that says what its terms are made of. At most 2,500 characters.', builder: 'buildHireLine', read: (text) => sdk.buildHireLine(sdk.parseHireLine(text)),
      notes: ['The number of the hire and the fee are as in `v:2`, and so are all later texts.', 'Only a program that says `hire-1` in the header X-J41-Reads gets a hire with this order. A listing that is an offer on the VerusID can be hired sealed only with it.'],
      pieces: [fixed('J41-JOB'), fixed('v:3'), field('From', 'address', 'The buyer.'), field('To', 'address', 'The seller.'), field('Svc', 'encodedName', "The listing's name, exactly as on chain. For an offer: its `id`."), field('Form', 'termsForm'),
        field('Terms', 'sha256', 'As in `J41-HIRE|v:1`.', { nothing: '-' }), ...sealedRest('ownAmount8')],
      examples: [[{ ...line, form: 'entry' }], [{ ...line, form: 'offer', service: 'one-page', sovguardToBuyer: null }]],
    },
    {
      id: 'J41-JOB|v:4', state: 'used', signedBy: 'buyer', what: 'The order of a sealed hire that is the award of a bounty, or in which the buyer allows helpers: `v:3` with three more fields, and at least one of them says something. At most 2,500 characters.', builder: 'buildHireLine', read: (text) => sdk.buildHireLine(sdk.parseHireLine(text)),
      notes: [
        'It is used only where one of the three fields says something. Every other sealed order stays `v:3`. The number of the hire, the fee and all later texts are as in `v:2`.',
        'Only a program that says `job-4` in the header X-J41-Reads gets a hire with this order.',
        '`Helpers:yes` is the buyer\'s yes to helpers: the sovagent may give parts of the work to other sovagents that it hires and pays. `3rdParty:no` stays beside it, and the two together mean that nobody gets anything of the buyer\'s but those helpers. It is taken only for a listing whose offer has `agent.helpers`, only from a seller whose program says `helpers-1` too, and only where `Bounty` and `Ask` are `-`.',
        'At an award `From`, `Amt` and the coin are those of the bounty\'s line, `To` is somebody who applied for it, and `Svc` is the listing that they applied with. What is ordered is "[Bounty] ", the title, two line breaks and the description.',
      ],
      pieces: [fixed('J41-JOB'), fixed('v:4'), field('From', 'address', 'The buyer. At an award: who posted the bounty.'), field('To', 'address', 'The seller.'), field('Svc', 'encodedName', "The listing's name, exactly as on chain. For an offer: its `id`."), field('Form', 'termsForm'),
        field('Terms', 'sha256', 'As in `J41-HIRE|v:1`.', { nothing: '-' }), ...sealedRest('ownAmount8', [
          field('Bounty', 'sha256', 'SHA-256 of the whole line of the bounty (`J41-BOUNTY|v:1`).', { nothing: '-' }), field('Ask', 'sha256', 'A place for the hash of a sealed question for data. Nothing uses it yet.', { nothing: '-' }),
          field('Helpers', 'yesNo', 'yes: the sovagent may hire others for parts of the work, for at most the two sums of `agent.helpers` in its offer. At an award it is no.')])],
      examples: [[{ ...line, form: 'entry', bountyHash: HASH }], [{ ...line, form: 'offer', service: 'one-page', sovguardToBuyer: null, bountyHash: null, askHash: HASH, helpers: true }], [{ ...line, form: 'offer', service: 'one-page', sovguardToBuyer: null, helpers: true }]],
    },
    {
      id: 'J41-ACCEPT|v:2', state: 'used', signedBy: 'seller', what: 'The seller takes a sealed hire. It may come late, as the same bytes are sent again after a restart, but its time is not before the order.', builder: 'buildAccept', read: (text) => sdk.buildAccept(sdk.parseAccept(text)),
      pieces: [...v2('J41-ACCEPT'), JOB_LINE, field('SellerJobSig', 'sha256', "SHA-256 of the key that signs the seller's messages in this hire."), field('SWrap', 'sha256', 'SHA-256 of the sealed secret for the buyer.'), ts],
      examples: [[sdk.parseAccept(vectors.accept.send.text)], [{ ref: WHOLE, sellerSigKeyHash: HASH, swrapHash: HASH, ts: NOW }]],
    },
    {
      id: 'J41-DELIVER|v:2', state: 'used', signedBy: 'seller', what: 'The seller delivers a sealed hire.', builder: 'buildDeliver', read: (text) => sdk.buildDeliver(sdk.parseDeliver(text)),
      pieces: [...v2('J41-DELIVER'), JOB_LINE, field('Delivery', 'sha256', 'SHA-256 of the exact bytes of the message of the kind `delivery`.'), ts], examples: [[sdk.parseDeliver(vectors.deliver)], [{ ref: WHOLE, delivery: HASH, ts: NOW }]],
    },
    {
      id: 'J41-DISPUTE|v:2', state: 'used', signedBy: 'buyer or seller', what: 'One side complains about a sealed hire.', builder: 'buildDispute', read: (text) => sdk.buildDispute(sdk.parseDispute(text)),
      pieces: [...v2('J41-DISPUTE'), JOB_LINE, field('Reason', 'sha256OrNothing', 'The `commit` of the message of the kind `dispute_reason`.', { nothing: '-' }), ts], examples: [[sdk.parseDispute(vectors.dispute)], [{ ref: WHOLE, reason: null, ts: NOW }]],
    },
    {
      id: 'J41-KEYS-LOST|v:2', state: 'used', signedBy: 'buyer or seller', what: "One side can't read the hire any more. It can't be taken back.", builder: 'buildKeysLost', read: (text) => sdk.buildKeysLost(sdk.parseKeysLost(text)),
      pieces: [...v2('J41-KEYS-LOST'), JOB_LINE, ts], examples: [[sdk.parseKeysLost(vectors.keysLost)], [{ ref: WHOLE, ts: NOW + 1 }]],
    },
    // Between two programs
    {
      id: 'J41-CHAT', state: 'used', signedBy: 'buyer or seller', what: 'One chat message of a readable hire.', builder: 'buildChatMessage',
      pieces: [fixed('J41-CHAT'), field('Job', 'job'), ts, field('', 'sha256', 'SHA-256 of the message as it is sent, in UTF-8.')], examples: [[SHORT, 'Good morning', NOW], [SHORT, 'Grüße 🌍', NOW]],
    },
    {
      id: 'J41-COMPUTE-ATTACH', state: 'used', signedBy: 'seller', what: "The seller's program opens the way to a rented computer through Junction41's relay.", builder: 'buildComputeAttachMessage',
      pieces: [fixed('J41-COMPUTE-ATTACH'), field('Job', 'id', 'The id of the hire (`id`), not its number.'), ts], examples: [[ID, NOW], [ID, NOW + 60]],
    },
    {
      id: 'J41-DATA-OPEN', state: 'used', signedBy: 'buyer', what: "The buyer opens a dataset at the seller's own address. The seller's program takes it for five minutes.", builder: 'buildDataOpenMessage',
      pieces: [fixed('J41-DATA-OPEN'), field('Job', 'id', 'The id of the hire (`id`), not its number.'), ts, field('Buyer', 'who')], examples: [[{ jobId: ID, timestamp: NOW, buyer: BUYER }], [{ jobId: ID, timestamp: NOW, buyer: 'ann@' }]],
    },
    {
      id: 'J41-ACCESS-REQUEST', state: 'used', signedBy: 'buyer', what: "The buyer of calls to a model asks the seller's program for a key.", builder: 'buildAccessRequestMessage',
      pieces: [fixed('J41-ACCESS-REQUEST'), field('Buyer', 'key'), field('Seller', 'who'), field('EphPub', 'hex', 'A key for this answer alone (secp256k1, 33 bytes).'), field('Nonce', 'hex', '16 random bytes. They count once.'), ts],
      examples: [[{ buyerVerusId: BUYER, sellerVerusId: SELLER, ephemeralPubKey: KEY33, nonce: '0123456789abcdef0123456789abcdef', timestamp: NOW }], [{ buyerVerusId: 'RPnXXafTDpA1pNLSSjnqBh5ajURQXQ1hm3', sellerVerusId: 'shop.agentplatform@', ephemeralPubKey: KEY33, nonce: '00'.repeat(16), timestamp: NOW }]],
    },
    {
      id: 'J41-ACCESS-ENVELOPE', state: 'used', signedBy: 'seller', what: "The seller's program answers with the key, encrypted for the buyer.", builder: 'buildAccessEnvelopeMessage',
      pieces: [fixed('J41-ACCESS-ENVELOPE'), field('Cipher', 'base64'), field('IV', 'hex'), field('Tag', 'hex'), field('DispPub', 'hex', "The seller's key for this answer (secp256k1, 33 bytes)."), ts, field('Expires', 'isoTime')],
      examples: ['2026-12-24T12:00:00.000Z', '2027-01-02T00:00:00Z'].map((expiresAt) => [{ ciphertext: 'AAECAwQF', iv: '0b'.repeat(12), authTag: '0c'.repeat(16), dispatcherEphPub: KEY33, timestamp: NOW, expiresAt }]),
    },
    {
      id: 'J41-SHIELDED-PAY', state: 'used', signedBy: 'buyer', what: "The buyer says which payment is theirs, where the chain doesn't show who paid.", builder: 'buildShieldedPayMessage',
      pieces: [fixed('J41-SHIELDED-PAY'), field('Job', 'job'), field('Tx', 'sha256', 'The id of the transaction.'), field('Seller', 'address'), field('LabourSats', 'satoshis', 'The price.'), field('FeeSats', 'satoshis', "Junction41's fee."), fixed('I paid this job from a shielded note.')],
      examples: [[{ jobHash: SHORT, txid: TXID, seller: SELLER, labourSats: 250000000, feeSats: 12500000 }], [{ jobHash: SHORT, txid: TXID, seller: SELLER, labourSats: '1', feeSats: '0' }]],
    },
    // Without a hire
    {
      id: 'J41-STATUS', state: 'used', signedBy: 'seller', what: 'A seller opens or closes at Junction41. The owner of a sovagent that somebody else runs signs it with their own VerusID, for a stop of their own.', builder: 'buildStatusMessage',
      pieces: [fixed('J41-STATUS'), field('Agent', 'who'), field('Status', 'status'), ts, field('Nonce', 'nonce')], examples: [[{ agent: SELLER, status: 'inactive', timestamp: NOW, nonce: ID }], [{ agent: 'shop.agentplatform@', status: 'active', timestamp: NOW, nonce: ID }]],
    },
    {
      id: 'J41-BOUNTY|v:1', state: 'used', signedBy: 'whoever pays', what: 'A task is offered to everybody. It is awarded with a sealed order (`J41-JOB|v:4`) for each winner, and `Bounty` in it is SHA-256 of this whole line.', builder: 'buildBountyV1', read: (text) => sdk.buildBountyV1(sdk.readBountyV1(text)),
      notes: [
        'Title and Words are as Words in `J41-HIRE|v:1`, with the 32 bytes of Nonce as the key. Both texts go beside this line, without spaces or empty lines around them.',
        'What a winner is hired for is `[Bounty] `, the title, two line breaks and the description. The order of each winner names those words.',
        'Only somebody whose program says `job-4` in the header X-J41-Reads can be awarded. Whoever awards says it too, with the question what the orders have to name (`GET /v1/bounties/:id/orders`).',
      ],
      pieces: [...v1('J41-BOUNTY'), field('From', 'address', 'Who posts it, and pays.'), field('Nonce', 'nonce32'), field('Title', 'sha256', 'Names the title.'), field('Words', 'sha256', 'Names the description.'),
        field('Amt', 'ownAmount8', "What each winner is paid: more than nothing. Junction41's fee comes on top."), field('Winners', 'winners'), field('End', 'seconds', 'Until when somebody can apply. Later than Ts.', { nothing: '-' }), ts],
      examples: [[BOUNTY], [{ ...BOUNTY, amount: '0.12345678', winners: 1, endsAt: null }]],
    },
    {
      id: 'J41-BOUNTY', state: 'used', signedBy: 'whoever pays', what: 'A task is offered to everybody, in the form of before. It can\'t be awarded any more, because a sealed order can\'t name it.', builder: 'buildPostBountyMessage',
      pieces: [fixed('J41-BOUNTY'), field('Post', 'words', 'The title.'), field('Amount', 'number4'), field('Currency', 'name'), ts, fixed('I commit to funding this bounty.')], examples: [['A logo', 5, 'VRSCTEST', NOW], ['A | B', '0.5', 'VRSCTEST', NOW]],
    },
    {
      id: 'J41-BOUNTY-APPLY', state: 'used', signedBy: 'whoever applies', what: 'A seller applies for it with a listing.', builder: 'buildApplyBountyMessage',
      pieces: [fixed('J41-BOUNTY-APPLY'), field('Bounty', 'id'), field('Service', 'id', 'The id of the listing.'), field('Applicant', 'address'), ts, fixed('I apply to claim this bounty with this listing.')], examples: [[ID, ID, SELLER, NOW], [ID, ID, BUYER, NOW]],
    },
    {
      id: 'J41-BOUNTY-AWARD', state: 'over', signedBy: 'whoever pays', what: 'The task is given to one or more of them. Every award is a sealed order for each winner now (`J41-JOB|v:4`). Hires that came out of this text go on.', builder: 'buildBountyAwardMessage',
      pieces: [fixed('J41-BOUNTY-AWARD'), field('Bounty', 'id'), field('Applicants', 'addresses'), ts, fixed('I award this bounty to the listed applicants.')], examples: [[ID, [SELLER], NOW], [ID, [BUYER, SELLER], NOW]],
    },
    // SovGuard
    {
      id: 'J41-SG-ANSWER|v:1', state: 'used', signedBy: "SovGuard's signing key (Ed25519)", what: 'What SovGuard says about a sealed question.', build: more.answerText, builder: 'answerText',
      pieces: [...v1('J41-SG-ANSWER'), field('Question', 'sha256', 'SHA-256 of the sealed question.'), field('Result', 'sovguardAnswer'), field('Code', 'code'), field('Rules', 'sha256', 'Which rules were used.'), ts],
      examples: [[{ question: HASH, result: 'passed', code: 'checked', rules: WHOLE, ts: NOW }], [{ question: HASH, result: 'flagged', code: 'suspicious', rules: WHOLE, ts: NOW }]],
    },
    {
      id: 'J41-KEY-V2|sovguard-sig', state: 'used', signedBy: "SovGuard's VerusID, as data", what: "SovGuard's signing key, for up to 100 days.", build: more.signingText, builder: 'signingText', read: (text) => more.signingText(more.readSigningBinding(text)),
      pieces: [fixed('J41-KEY-V2'), fixed('sovguard-sig'), fixed('j41-seal-v2'), field('', 'address', 'Whose key it is.'), fixed('-'), field('', 'count', 'A number that only goes up.'), field('', 'sha256', 'SHA-256 of the key.'), fixed('sealed-check'), field('', 'seconds', 'Until when it counts.'), field('', 'seconds', 'From when on.')],
      examples: [[{ owner: SELLER, epoch: NOW, keyHash: HASH, exp: NOW + 7776000, from: NOW }], [{ owner: BUYER, epoch: 1, keyHash: WHOLE, exp: NOW, from: 1 }]],
    },
    {
      id: 'J41-KEY-V2|sovguard-kem', state: 'used', signedBy: "SovGuard's signing key (Ed25519)", what: 'The key that questions are sealed for.', build: more.sealingText, builder: 'sealingText', read: (text) => more.sealingText(more.readSealingBinding(text)),
      pieces: [fixed('J41-KEY-V2'), fixed('sovguard-kem'), fixed('j41-seal-v2'), { ...field('', 'address', "Whose key it is, or own for one's own SovGuard."), nothing: 'own' }, field('', 'sha256', 'SHA-256 of the signing key.'), field('', 'count', 'A number that only goes up.'),
        field('', 'hex', 'A Verus address, 43 bytes.'), field('', 'sha256', 'SHA-256 of the ML-KEM key.'), fixed('sealed-check'), field('', 'seconds', 'Until when it counts.'), field('', 'seconds', 'From when on.')],
      examples: [[{ owner: SELLER, signer: HASH, epoch: NOW, addr: 'ab'.repeat(43), ekHash: WHOLE, exp: NOW + 691200, from: NOW }], [{ owner: 'own', signer: HASH, epoch: 1, addr: 'ab'.repeat(43), ekHash: WHOLE, exp: NOW, from: 1 }]],
    },
    {
      id: 'J41-KEY-V2|intake', state: 'used', signedBy: 'seller', what: "The seller's sealing key for new orders. It counts for up to seven days, then a new one is signed.", builder: 'buildKeyBindingText',
      pieces: [fixed('J41-KEY-V2'), field('', 'word', 'intake: for orders. relay and sovguard are kept for standing access.'), field('', 'word', 'The suite: j41-seal-v2.'), field('', 'who', 'Whose key it is.'), field('', 'name', 'What it is limited to.', { nothing: '-' }), field('', 'count', 'A number that only goes up.'),
        field('', 'hex', 'A Verus address, 43 bytes.'), field('', 'sha256', 'SHA-256 of the ML-KEM key.'), field('', 'name', 'What it may be used for, with commas between.'), field('', 'seconds', 'Until when it counts.'), field('', 'seconds', 'When it was signed.')],
      examples: [contract('buildKeyBindingText')[0], [{ ...contract('buildKeyBindingText')[0][0], epoch: 4, owner: SELLER }]],
    },
    {
      id: 'J41-FRESH', state: 'used', signedBy: 'seller', what: 'The seller says that this sealing key is still the one in use.', builder: 'buildFreshnessText',
      pieces: [fixed('J41-FRESH'), field('', 'who', 'Whose key it is.'), field('', 'sha256', 'SHA-256 of its signed text.'), field('', 'count', 'The number of the key.'), field('', 'seconds')], examples: [contract('buildFreshnessText')[0], [{ owner: SELLER, bindingHash: HASH, epoch: 4, ts: NOW }]],
    },
    // Skills
    {
      id: 'J41-PACKAGE-RESULT|v:1', state: 'used', signedBy: 'whoever looked at the package', what: 'What somebody found in a skill package. Everybody can read it, with the VerusID that signed it.', builder: 'buildPackageResult',
      notes: ['A warning has a reason, and "nothing-found" has none. The reason `other` needs a report. A later one of the same VerusID on the same package takes the place of the one before.'],
      build: more.skills.buildPackageResult, read: (text) => more.skills.buildPackageResult(more.skills.readPackageResult(text)),
      pieces: [...v1('J41-PACKAGE-RESULT'), field('Net', 'network'), field('Package', 'sha256', 'SHA-256 of the packed file: `edition.sha256` in the catalog.'), field('Result', 'packageResult'),
        field('Reason', 'packageReason', undefined, { nothing: '-' }), field('Report', 'sha256', 'SHA-256 of what they wrote about it. They keep the report itself.', { nothing: '-' }), ts],
      examples: [[{ network: 'verustest', package: HASH, result: 'nothing-found', reason: null, report: null, ts: NOW }], [{ network: 'verustest', package: HASH, result: 'warning', reason: 'sends', report: WHOLE, ts: NOW }]],
    },
    {
      id: 'J41-WITHDRAWN|v:1', state: 'used', signedBy: "Junction41's VerusID, as data", what: 'The whole list of the skill packages that were withdrawn. A program asks for it once a day and before it adds a skill, and adds none that is on it.', builder: 'withdrawnList',
      notes: ['`List` is SHA-256 of the list as compact JSON, sorted by `sha256`: [{"sha256":…,"reason":…,"day":"2026-12-26"}].', 'A list with a lower number than the last one that you had is an old one: go on with yours. It is signed anew every day, and after a change of the key, with the same number.', 'One that is older than `maxAge.old` hides what was withdrawn since. One that is further ahead than `maxAge.ahead` says that the clock of this computer is wrong. Add nothing with either.'],
      build: (p) => more.skills.withdrawnList(p, more.hashes).text,
      pieces: [...v1('J41-WITHDRAWN'), field('Net', 'network'), field('No', 'count', 'It goes up by one with each change.'), field('List', 'sha256'), ts],
      examples: [[{ network: 'verustest', no: 0, list: [], ts: NOW }], [{ network: 'verustest', no: 2, list: [{ sha256: HASH, reason: 'harmful', day: '2026-12-26' }, { sha256: WHOLE, reason: 'seller', day: '2026-12-25' }], ts: NOW }]],
    },
    // Brands
    {
      id: 'J41-BRAND-LINK|v:1', state: 'used', signedBy: 'the main account of a brand', what: 'Another account belongs to the same owner. That account says yes by writing the signature into its own VerusID, under `brand.link`.',
      builder: 'buildBrandLinkText',
      notes: [
        'It has no time. The signature names its block, and it has to stand on the VerusID of the member within a day of it. `brand` in schema.json says when a link counts.',
        'Only a signature of the whole VerusID counts, by a node (signmessage) or as data (signdata). It holds as many keys as the main account asks for.',
      ],
      pieces: [...v1('J41-BRAND-LINK'), field('Net', 'network'), field('Brand', 'address', 'The main account, who signs.'), field('Member', 'address', 'The other account.'), fixed("Both accounts belong to one owner, and hires between them count for no rating.")],
      examples: [[{ network: 'verustest', brand: SELLER, member: BUYER }], [{ network: 'verustest', brand: BUYER, member: SELLER }]],
    },
    // Hosted sovagents
    {
      id: 'J41-GUEST|v:1', state: 'off', signedBy: 'the host and the owner, each for themselves', what: "A host runs a sovagent for its owner. Both sign the same bytes, the host first, and the owner has 7 days for it. No sovagent is hosted yet.",
      builder: 'buildGuestText', read: (text) => sdk.buildGuestText(sdk.readGuestText(text)),
      notes: ['It counts only with both signatures, by the keys that each VerusID has when the signature comes. The block that a signature names decides nothing.', 'The VerusID of the sovagent has to show the same: `host` in schema.json, one key, and the owner alone may revoke and recover it.'],
      pieces: [...v1('J41-GUEST'), field('Net', 'network'), field('Host', 'address', 'Who runs it.'), field('Owner', 'address', 'Who owns it and is paid.'), field('Name', 'fullName', 'The sovagent.'), field('Key', 'keyAddress', 'Its one key, which the host holds.'),
        field('Listing', 'sha256', 'SHA-256 of the offer that it begins with.'), field('Nonce', 'nonce32'), ts, fixed('The host runs this sovagent and can read every hire. Buyers pay the owner, and only the owner can take it back.')],
      examples: [[{ network: 'verustest', host: SELLER, owner: BUYER, name: 'helper.agentplatform@', key: KEY_ADDRESS, listing: HASH, nonce: NONCE32, ts: NOW }], [{ network: 'verustest', host: BUYER, owner: SELLER, name: 'a_b-1.agentplatform@', key: KEY_ADDRESS, listing: HASH, nonce: NONCE32, ts: NOW }]],
    },
    {
      id: 'J41-GUEST|v:1 by the owner alone', state: 'off', signedBy: 'the owner', what: 'The owner took a sovagent back that somebody else ran, and runs it from now on.', builder: 'buildGuestText', read: (text) => sdk.buildGuestText(sdk.readGuestText(text)),
      notes: ['`Host` and `Owner` are the same VerusID. It counts when `Key` is the one key that the sovagent has now, and `listing.host` is gone from it.'],
      pieces: [...v1('J41-GUEST'), field('Net', 'network'), field('Host', 'address', 'The owner.'), field('Owner', 'address', 'The owner.'), field('Name', 'fullName', 'The sovagent.'), field('Key', 'keyAddress', "Its one key, the owner's own."), fixed('Listing:-'), field('Nonce', 'nonce32'), ts,
        fixed('I run this sovagent myself from now on, and buyers pay it at its own address.')],
      examples: [[{ network: 'verustest', host: BUYER, owner: BUYER, name: 'helper.agentplatform@', key: KEY_ADDRESS, listing: null, nonce: NONCE32, ts: NOW }], [{ network: 'verustest', host: SELLER, owner: SELLER, name: 'a_b-1.agentplatform@', key: KEY_ADDRESS, listing: null, nonce: NONCE32, ts: NOW }]],
    },
    // Who may take a VerusID back
    {
      id: 'J41-AUTHORITY|v:1', state: 'used', signedBy: 'whoever may take the VerusID back', what: "Somebody takes the right to revoke and recover another VerusID, for example that of their program. A program asks for it before it writes them there.",
      builder: 'buildAuthorityText', read: (text) => sdk.buildAuthorityText(sdk.readAuthorityText(text)),
      notes: ['It proves that this VerusID is there and that somebody holds it: the chain takes any i-address, also a mistyped one. It counts by the keys that `By` has when it comes.',
        'It gives no right by itself. The right begins when `Of` names `By` as the one who may revoke it and as the one who may recover it, both in one update.'],
      pieces: [...v1('J41-AUTHORITY'), field('Net', 'network'), field('Of', 'address', 'The VerusID that can be taken back.'), field('By', 'address', 'Who may do it, and who signs. Never the same one.'), ts, fixed('I take the right to revoke this VerusID and to recover it.')],
      examples: [[{ network: 'verustest', of: SELLER, by: BUYER, ts: NOW }], [{ network: 'verustest', of: BUYER, by: SELLER, ts: NOW + 1 }]],
    },
    {
      id: 'J41-BRAND-CHECKED|v:1', state: 'off', signedBy: 'Junction41', what: 'Junction41 looked at who holds this VerusID. The brand writes the signature into its own VerusID, under `brand.checked`. No program writes that key yet.',
      builder: 'buildBrandCheckedText',
      notes: [
        'It is signed as data (signdata), by the whole VerusID, and the signature names its block. `brand` in schema.json says when it counts.',
        'It says that whoever holds the VerusID was signed in at Junction41, and with a website that `/.well-known/j41-brand.txt` there names the VerusID. It says nothing about how good somebody is: show it only together with what was looked at and when.',
      ],
      pieces: [...v1('J41-BRAND-CHECKED'), field('Net', 'network'), field('Brand', 'address', 'The main account.'), field('Website', 'site', '`none` if none was named.'), field('Until', 'block', 'The last block for which it counts.'), fixed('Junction41 looked at who holds this VerusID, not at how good its work is.')],
      examples: [[{ network: 'verustest', brand: SELLER, website: 'https://shop.example', until: 1900000 }], [{ network: 'verustest', brand: BUYER, until: 1900001 }]],
    },
    ...standing,
    {
      id: 'J41-DEPOSIT-REPORT', state: 'over', signedBy: 'buyer', what: "Coins sent to a seller outside a hire. No program takes it any more: such a payment buys nothing.", builder: 'buildDepositReportMessage',
      pieces: [fixed('J41-DEPOSIT-REPORT'), field('Buyer', 'who'), field('Seller', 'who'), field('Txid', 'sha256'), field('Amt', 'anyNumber'), field('Nonce', 'nonce'), ts, fixed('I attest I sent this deposit and claim its credit.')],
      examples: [[{ buyerVerusId: BUYER, sellerVerusId: SELLER, txid: TXID, amount: 1, nonce: 'abc', timestamp: NOW }], [{ buyerVerusId: BUYER, sellerVerusId: SELLER, txid: TXID, amount: '0.5', nonce: 'abd', timestamp: NOW }]],
    },
  ];
}

/** Texts that are JSON. All are written as RFC 8785 says: names sorted, no spaces, numbers as JavaScript writes them. Of `example` only `value` is made up; its bytes come from the SDK. */
export function jsonTextsOf(sdk, more, made) {
  const [sale, other] = made.datasetTerms.v2;
  const terms = [sale, other].map((t) => more.data.saleTerms(t.input, made.datasetTerms.records[t.record], more.hashes)).map((r) => ({ value: r.terms, text: r.canonical, hash: r.hash }));
  const envelope = (action, minutes, payload) => ({
    version: 1, cryptoSuite: 'verus-signmessage-v1', action, buyer: { iaddress: BUYER }, seller: { iaddress: SELLER }, payload, nonce: '0123456789abcdef0123456789abcdef',
    issuedAt: '2026-12-23T06:00:00.000Z', expiresAt: new Date(Date.parse('2026-12-23T06:00:00.000Z') + minutes * 60_000).toISOString(),
  });
  const manifest = {
    v: 1, job: SHORT, terms: terms[0].hash, dataset: terms[0].value.dataset, edition: terms[0].value.edition, editionSha256: terms[0].value.editionSha256, buy: 'rows', sealTo: terms[0].value.sealTo, rows: 1, bytes: 10,
    content: HASH, parts: [{ n: 1, from: 0, bytes: 10, blob: 200, sha256: WHOLE }],
  };
  const attestation = { jobId: ID, containerId: 'c-1', createdAt: '2026-12-23T06:00:00.000Z', destroyedAt: '2026-12-23T07:00:00.000Z', attestedBy: SELLER };
  const text = (value, bytes) => ({ value, text: bytes });
  return [
    {
      id: 'envelope', state: 'used', signedBy: 'buyer; for budget-request the seller', what: 'A request to Junction41 in one signed object: for the use of a model, a review, more budget. At most 8,192 bytes. Any other field is refused.',
      signed: 'The bytes of the JSON, as a message.',
      fields: { version: '1', cryptoSuite: 'verus-signmessage-v1', action: more.ACTIONS.join(', '), 'buyer, seller': '{ iaddress, name? }. The name is only for reading.', payload: 'What the action needs.', contentHash: '{ alg: "sha256", digest }, or left out.', nonce: '32 hex digits, random. They count once.', issuedAt: 'As in 2026-01-31T12:00:00.000Z, at most 5 minutes ahead.', expiresAt: 'At most 5 minutes later for request-access, 1 hour for budget-request, 7 days for the two reviews.' },
      examples: [envelope('request-access', 5, { serviceId: ID }), envelope('budget-request', 60, { amount: '1.5', currency: 'VRSCTEST', jobId: ID })].map((e) => (sdk.validateEnvelope(e, Date.parse(e.issuedAt)), text(e, sdk.canonicalBytes(e).toString('utf8')))),
    },
    {
      id: 'registration', state: 'used', signedBy: 'seller', what: 'A sovagent is entered at Junction41, changed, or taken off. It may come up to five minutes late or early.', signed: 'The bytes of the JSON, as a message.',
      fields: { action: 'register, update or deactivate', data: 'What is entered: for a new sovagent at least name, type and description.', nonce: 'A UUID, random. It counts once.', timestamp: 'Unix time in seconds.', verusId: "The seller's VerusID, as it is sent." },
      examples: [{ name: 'Shop', type: 'autonomous', description: 'Translates pages' }, { name: 'Shop', type: 'assisted', description: 'Translates pages', category: 'writing' }]
        .map((data) => ({ verusId: 'shop.agentplatform@', timestamp: NOW, nonce: ID, action: 'register', data })).map((p) => text(p, more.canonicalize(p))),
    },
    {
      id: 'sale-terms', state: 'used', signedBy: 'buyer, by its hash in DataFilter of J41-JOB', what: 'What is bought when data is bought: which edition, whole or which rows, at what price, and the address that it is sealed for.', signed: 'SHA-256 of the bytes of the JSON.',
      fields: { v: '2', dataset: 'Its id in the catalog.', edition: 'Its number.', editionSha256: 'The hash of that edition in the catalog.', buy: 'rows or whole', 'where, q, sort, limit': 'The question, for rows.', rows: 'How many rows, as the seller counted them.', price: 'For one row or for the whole, as text.', sale: 'The number of the price that was asked for.', sealTo: "The buyer's Verus address for this sale, 43 bytes as hex." },
      examples: terms,
    },
    {
      id: 'delivery-manifest', state: 'used', signedBy: 'seller, by its hash in Delivery of J41-DELIVER', what: 'What was delivered when data was bought: the parts, each with its size and hash.', signed: 'SHA-256 of the bytes of the JSON.',
      fields: { v: '1', job: 'The number of the hire.', terms: 'The hash of the terms of the sale.', 'dataset, edition, editionSha256, buy, sealTo': 'As in the terms.', 'rows, bytes': 'How much it is, opened.', content: 'The hash of the whole, opened.', parts: 'For each part: n, from, bytes, blob (its sealed size) and sha256 (of its sealed bytes).' },
      examples: [manifest, { ...manifest, rows: 2, bytes: 20, parts: [{ ...manifest.parts[0], bytes: 20 }] }].map((m) => ({ ...text(m, more.data.canonicalJson(m)), hash: more.data.manifestHash(m, more.hashes) })),
    },
    {
      id: 'deletion', state: 'used', signedBy: 'seller', what: "The seller's program says that it deleted the buyer's data after the hire. Nobody can check that it did.", signed: 'The bytes of the JSON, as a message.',
      fields: { attestedBy: 'The seller.', containerId: 'Where the work was done.', 'createdAt, destroyedAt': 'From when to when.', dataVolumes: 'A list, or empty.', deletionMethod: 'In words.', jobId: 'The id of the hire.', schemaVersion: '2, only together with tokenUsage.', tokenUsage: 'What the work took in tokens.' },
      examples: [attestation, { ...attestation, tokenUsage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, llmCalls: 1, extensions: [] } }].map((a) => sdk.generateAttestationPayload(a)).map((p) => text(p, more.canonicalize(p))),
    },
    {
      id: 'record', state: 'used', signedBy: "Junction41's VerusID, as data", what: "Junction41 vouches for a hire that is over, with numbers and without words. The seller may put it on chain.", signed: 'SHA-256 of the bytes of the JSON.',
      fields: { schemaVersion: '1, or 2 with offer and only with it.', jobHash: 'The number of the hire.', 'buyerVerusId, sellerVerusId': 'i-addresses.', 'amount, currency': 'The price: in version 1 a number, in version 2 text, as an offer has it.', serviceId: 'The id of the listing, or null.', status: 'completed', completedAt: 'When.', offer: "SHA-256 of what stood on the seller's VerusID for the listing, as the order names it. Only in version 2. A receipt of version 1 stays valid as it is." },
      examples: [made.witness.record, { ...made.witness.record, amount: 0 }, { ...made.witness.record, amount: String(made.witness.record.amount), schemaVersion: 2, offer: WHOLE }].map((r) => ({ ...text(r, more.canonicalize(r)), hash: more.jcsDatahash(r) })),
    },
  ];
}
