// npx tsc && node make-wallet-requests.cjs <folder of verus-typescript-primitives> > wallet-requests.json
// Requests for a wallet as Junction41's server makes them, written by Verus' own library (d5e3068, the one of Verus Mobile 1.1.1), so that
// the reader of src/browser-hire is held to that and not to itself. The signatures in them are 65 bytes of nothing: the wallet checks them.
const path = require('node:path');
const P = require(path.resolve(process.argv[2]));
const { addressOfName, buildCompleteMessage, buildHireLine, jobRef, phoneLinesOfOrder, phoneLinesOfStep, reviewOfStep } = require('../../dist/index.js');

const SIGNER = { verustest: 'i7xKUpKQDSriYFfgHYfRpFc2uzRKWLDkjW', verus: 'iF5msyTRyby76q3cAjnYELD3n3FzXFRdCR' };
const CHAIN = { verustest: 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq', verus: 'i5w5MuNik5NtLcYmNzcvaoixooEebB6MGV' };
const DERIVATION = { verustest: 'i9ABvNLjUMtQEH3cnAXiTq1xXaPkccJEkz', verus: 'iLtrfFDTXQxQKKtfWMmPjxWizZJjezrGmM' };
const PERSON = 'iG7ZSCg9kuVmTwhCG249vVzt1YyNkM4qqW';
const OTHER = 'iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x';
const REQUEST = 'iKS5zoCFCwKTpF5Z3Xe1apaaB8ofV7dgKJ';
const ADDRESS = '0b'.repeat(43);
const n = (x) => new P.BigNumber(x);
const at = (a) => P.CompactIAddressObject.fromAddress(a);

const signIn = (who, type = 1) => new P.AuthenticationRequestOrdinalVDXFObject({
  data: new P.AuthenticationRequestDetails({ flags: P.AuthenticationRequestDetails.FLAG_HAS_RECIPIENT_CONSTRAINTS, recipientConstraints: [new P.RecipientConstraint({ type, identity: at(who) })] }),
});
const key = (network, o = {}) => {
  const hex = Buffer.from(o.address ?? ADDRESS, 'hex');
  const data = new P.AppEncryptionRequestDetails({
    flags: n(o.flags ?? 0), encryptResponseToAddress: new P.SaplingPaymentAddress({ d: hex.subarray(0, 11), pkD: hex.subarray(11) }), derivationNumber: n(o.number ?? 11),
    ...(o.derivation === null ? {} : { derivationID: at(o.derivation ?? DERIVATION[network]), secondaryDerivationNumber: n(o.second ?? 0) }), ...(o.inner === null ? {} : { requestID: at(o.inner ?? REQUEST) }),
  });
  data.setFlags();
  return new P.AppEncryptionRequestOrdinalVDXFObject({ data });
};
const sign = (texts, lines, flags = P.DataPacketRequestDetails.FLAG_FOR_USERS_SIGNATURE) => new P.DataPacketRequestOrdinalVDXFObject({ data: new P.DataPacketRequestDetails({ signableObjects: texts, statements: lines, flags }) });

function request(details, { network = 'verustest', signer, isSigned = true, uri = true } = {}) {
  const r = new P.GenericRequest({
    details, requestID: at(REQUEST), createdAt: n(1798459200), salt: Buffer.alloc(16, 7), ...(uri ? { responseURIs: [P.ResponseURI.fromUriString('https://api.example.com/v1/answer', P.ResponseURI.TYPE_POST)] } : {}),
  });
  if (network === 'verustest') r.setIsTestnet();
  if (isSigned) {
    r.setSigned();
    r.signature = new P.VerifiableSignatureData({ signatureVersion: n(2), isTestnet: network === 'verustest', systemID: at(CHAIN[network]), identityID: at(signer ?? SIGNER[network]), signatureAsVch: Buffer.alloc(72, 9) });
  }
  return r.toWalletDeeplinkUri();
}

const hash = (two) => two.repeat(32);
const orderOf = (o = {}) => buildHireLine({
  from: PERSON, to: 'iSiGiUzu5kKYtSXTU8QDgZGyqMdSY9P4mR', service: 'Translation', form: 'entry', termsHash: hash('a1'), hireNonce: hash('5a'), descCommit: hash('a2'), packetHash: hash('a3'), buyerSigKeyHash: hash('a4'), buyerJobKeyId: hash('a5'), wrapHash: hash('a6'),
  amount: '3.5', fee: '0.175', currency: 'VRSCTEST', payment: 'prepay', payTo: 'iSiGiUzu5kKYtSXTU8QDgZGyqMdSY9P4mR', sovguardToBuyer: null, sovguardToSeller: null, deadline: null, ts: 1798459200, ...o,
});
const LINE = orderOf();
const NOBODY = { sellerName: null, buyerName: null, runBy: null, warning: null };
const LINES = phoneLinesOfOrder(LINE, 'verustest', NOBODY);
const CHEAPER = LINES.map((l) => l.replace('3.5', '0.35'));
const STEP = buildCompleteMessage(jobRef(LINE), 1798459800);
const STEP_LINES = phoneLinesOfStep(STEP, LINE, 'verustest', NOBODY);
/** The yes to the work with a review beside it. */
const REVIEW = { rating: 4, words: "Good work, and quick.\nI'd hire them again.", isPublic: true };
const reviewText = (part = {}, step = STEP, line = LINE) => reviewOfStep(step, line, { ...REVIEW, ...part });
const reviewLines = (part = {}) => phoneLinesOfStep(STEP, LINE, 'verustest', NOBODY, { ...REVIEW, ...part });
const OTHER_LINE = orderOf({ hireNonce: hash('5b') });
const reviewed = (texts, lines = reviewLines()) => request([signIn(PERSON), sign(texts, lines)]);
/** The same with names, somebody who runs the seller, and warnings. */
const [SELLER, BUYER, HOST, OWNER] = ['translator.agentplatform@', 'carol@', 'hosty@', 'olive@'].map((name) => addressOfName(name, 'verustest'));
const NOTED = [{ kind: 'not_delivered', times: 2, last: '2026-12-03', text: "2 buyers paid and didn't get the work, the last on 3 December" }];
const ABOUT = {
  sellerName: 'translator.agentplatform@', buyerName: 'carol@', warning: NOTED,
  runBy: { host: HOST, hostName: 'hosty@', owner: OWNER, ownerName: 'olive@', warning: null, ownerWarning: [{ kind: 'refund_unpaid', times: 1, last: '2026-11-30', text: "1 buyer didn't get back the money that was promised, on 30 November" }] },
};
const NAMED = orderOf({ from: BUYER, to: SELLER, payTo: OWNER });
const NAMED_LINES = phoneLinesOfOrder(NAMED, 'verustest', ABOUT);
const NAMED_STEP = buildCompleteMessage(jobRef(NAMED), 1798459800);
const NAMED_STEP_LINES = phoneLinesOfStep(NAMED_STEP, NAMED, 'verustest', ABOUT);
const named = (lines) => request([signIn(BUYER), sign([NAMED], lines)]);
const put = (from, to) => NAMED_LINES.map((l) => l.replace(from, to));
const keyRequest = (o = {}) => request([signIn(o.person ?? PERSON), key(o.network ?? 'verustest', o)], o);
process.stdout.write(`${JSON.stringify({
  madeBy: 'Made by make-wallet-requests.cjs with verus-typescript-primitives d5e3068.',
  review: {
    stars: REVIEW.rating, words: REVIEW.words, good: reviewed([STEP, reviewText()]), noWords: reviewed([STEP, reviewText({ words: '' })], reviewLines({ words: '' })),
    wrong: {
      none: reviewed([STEP]), fewerStars: reviewed([STEP, reviewText({ rating: 1 })]), otherWords: reviewed([STEP, reviewText({ words: `${REVIEW.words} ` })]), ofAnother: reviewed([STEP, reviewText({}, buildCompleteMessage(jobRef(OTHER_LINE), 1798459800), OTHER_LINE)]),
      turned: reviewed([reviewText(), STEP]), twice: reviewed([STEP, reviewText(), reviewText()]), oneMore: reviewed([STEP, reviewText(), 'and this']), alone: reviewed([reviewText()]),
      linesOfNone: reviewed([STEP, reviewText()], STEP_LINES), linesOfMore: reviewed([STEP, reviewText()], reviewLines({ rating: 5 })), secretly: reviewed([STEP, reviewText()], reviewLines({ words: '', isPublic: false })),
    },
  },
  person: PERSON, request: REQUEST, address: ADDRESS, number: 11, line: LINE, lines: LINES, step: STEP, stepLines: STEP_LINES,
  about: {
    line: NAMED, about: ABOUT, lines: NAMED_LINES, step: NAMED_STEP, stepLines: NAMED_STEP_LINES, good: named(NAMED_LINES), stepGood: request([signIn(BUYER), sign([NAMED_STEP], NAMED_STEP_LINES)]),
    wrong: {
      noName: named(put(/^You hire: .*/, `You hire: ${SELLER}`)), otherName: named(put('translator.agentplatform', 'trans1ator.agentplatform')), otherStart: named(put(SELLER.slice(0, 10), HOST.slice(0, 10))),
      otherHost: named(put('hosty.VRSCTEST@', 'hasty.VRSCTEST@')), noHost: named(NAMED_LINES.filter((l) => !l.startsWith('Run by'))), noWarning: named(NAMED_LINES.filter((l) => !l.startsWith('Warning about who you hire'))),
      noWarningOfOwner: named(NAMED_LINES.filter((l) => !l.startsWith('Warning about its owner'))), fewer: named(put('2 buyers', '1 buyer')), otherWarning: named(put("paid and didn't get the work", 'complained and got no answer')),
      warningTwice: named(NAMED_LINES.flatMap((l) => (l.startsWith('Warning about who you hire') ? [l, l] : [l]))), oneMore: named([...NAMED_LINES, 'Warning about who you hire: 1 buyer complained and got no answer, on 3 December']),
      freeText: named([...NAMED_LINES, 'Everything is fine with them.']), otherBuyer: named(put('carol.VRSCTEST@', 'caro1.VRSCTEST@')),
    },
  },
  key: {
    good: keyRequest(), mainnet: keyRequest({ network: 'verus' }), numberOfLater: keyRequest({ number: 300 }), withoutSecondId: keyRequest({ inner: null }),
    signer: keyRequest({ signer: OTHER }), unsigned: keyRequest({ isSigned: false }), address: keyRequest({ address: '0c'.repeat(43) }), number: keyRequest({ number: 10 }),
    derivationID: keyRequest({ derivation: SIGNER.verustest }), noDerivationID: keyRequest({ derivation: null }), second: keyRequest({ second: 1 }), spendingKey: keyRequest({ flags: 8 }),
    person: keyRequest({ person: OTHER }), anyPerson: request([signIn(CHAIN.verustest, 2), key('verustest')]), innerRequest: keyRequest({ inner: OTHER }),
    noSignIn: request([key('verustest')]), twoKeys: request([signIn(PERSON), key('verustest'), key('verustest', { number: 10 })]), alsoToSign: request([signIn(PERSON), key('verustest'), sign([LINE], [])]),
  },
  signIn: {
    otherChain: request([signIn(CHAIN.verus, 2), key('verustest')]), alone: request([signIn(CHAIN.verustest, 2)]), twoKeys: request([signIn(CHAIN.verustest, 2), key('verustest'), key('verustest', { number: 10 })]),
    alsoToSign: request([signIn(CHAIN.verustest, 2), key('verustest'), sign([LINE], [])]),
  },
  sign: {
    good: request([signIn(PERSON), sign([LINE], LINES)]), noAnswerTo: request([signIn(PERSON), sign([LINE], LINES)], { uri: false }), mainnet: request([signIn(PERSON), sign([LINE], LINES)], { network: 'verus' }),
    otherText: request([signIn(PERSON), sign([`${LINE} `], LINES)]), twoTexts: request([signIn(PERSON), sign([LINE, 'and this'], LINES)]), noText: request([signIn(PERSON), sign([], LINES)]),
    stepAsLine: request([signIn(PERSON), sign([LINE], ['Hire this sovagent', 'J41-COMPLETE|Job:x|Ts:1|I have received the work.'])]), notToSign: request([signIn(PERSON), sign([LINE], LINES, P.DataPacketRequestDetails.FLAG_FOR_TRANSMITTAL_TO_USER)]),
    noLines: request([signIn(PERSON), sign([LINE], [])]), otherPrice: request([signIn(PERSON), sign([LINE], CHEAPER)]), oneMore: request([signIn(PERSON), sign([LINE], [...LINES, 'I owe them 100 VRSCTEST.'])]), oneLess: request([signIn(PERSON), sign([LINE], LINES.slice(0, -1))]),
    turned: request([signIn(PERSON), sign([LINE], [...LINES].reverse())]), step: request([signIn(PERSON), sign([STEP], STEP_LINES)]), stepWithLinesOfOrder: request([signIn(PERSON), sign([STEP], LINES)]),
    person: request([signIn(OTHER), sign([LINE], LINES)]), noSignIn: request([sign([LINE], LINES)]), twice: request([signIn(PERSON), sign([LINE], LINES), sign(['and this'], [])]), withKey: request([signIn(PERSON), sign([LINE], LINES), key('verustest')]),
    unsigned: request([signIn(PERSON), sign([LINE], LINES)], { isSigned: false }), signer: request([signIn(PERSON), sign([LINE], LINES)], { signer: OTHER }),
  },
}, null, 1)}\n`);
