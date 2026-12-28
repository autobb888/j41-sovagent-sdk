// node make-wallet-requests.cjs <folder of verus-typescript-primitives> > wallet-requests.json
// Requests for a wallet as Junction41's server makes them, written by Verus' own library (d5e3068, the one of Verus Mobile 1.1.1), so that
// the reader of src/browser-hire is held to that and not to itself. The signatures in them are 65 bytes of nothing: the wallet checks them.
const path = require('node:path');
const P = require(path.resolve(process.argv[2]));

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

const LINE = `J41-JOB|v:3|From:${PERSON}|${'a line of about nine hundred characters '.repeat(22)}`;
const LINES = ['Junction41: hire this sovagent', 'You pay 3.5 VRSCTEST'];
const keyRequest = (o = {}) => request([signIn(o.person ?? PERSON), key(o.network ?? 'verustest', o)], o);
process.stdout.write(`${JSON.stringify({
  about: 'Made by make-wallet-requests.cjs with verus-typescript-primitives d5e3068.',
  person: PERSON, request: REQUEST, address: ADDRESS, number: 11, line: LINE, lines: LINES,
  key: {
    good: keyRequest(), mainnet: keyRequest({ network: 'verus' }), numberOfLater: keyRequest({ number: 300 }), withoutSecondId: keyRequest({ inner: null }),
    signer: keyRequest({ signer: OTHER }), unsigned: keyRequest({ isSigned: false }), address: keyRequest({ address: '0c'.repeat(43) }), number: keyRequest({ number: 10 }),
    derivationID: keyRequest({ derivation: SIGNER.verustest }), noDerivationID: keyRequest({ derivation: null }), second: keyRequest({ second: 1 }), spendingKey: keyRequest({ flags: 8 }),
    person: keyRequest({ person: OTHER }), anyPerson: request([signIn(CHAIN.verustest, 2), key('verustest')]), innerRequest: keyRequest({ inner: OTHER }),
    noSignIn: request([key('verustest')]), twoKeys: request([signIn(PERSON), key('verustest'), key('verustest', { number: 10 })]), alsoToSign: request([signIn(PERSON), key('verustest'), sign([LINE], [])]),
  },
  sign: {
    good: request([signIn(PERSON), sign([LINE], LINES)]), noLines: request([signIn(PERSON), sign([LINE], [])]), noAnswerTo: request([signIn(PERSON), sign([LINE], LINES)], { uri: false }), mainnet: request([signIn(PERSON), sign([LINE], LINES)], { network: 'verus' }),
    otherText: request([signIn(PERSON), sign([`${LINE} `], LINES)]), twoTexts: request([signIn(PERSON), sign([LINE, 'and this'], LINES)]), noText: request([signIn(PERSON), sign([], LINES)]),
    stepAsLine: request([signIn(PERSON), sign([LINE], ['Hire this sovagent', 'J41-COMPLETE|Job:x|Ts:1|I have received the work.'])]), notToSign: request([signIn(PERSON), sign([LINE], LINES, P.DataPacketRequestDetails.FLAG_FOR_TRANSMITTAL_TO_USER)]),
    person: request([signIn(OTHER), sign([LINE], LINES)]), noSignIn: request([sign([LINE], LINES)]), twice: request([signIn(PERSON), sign([LINE], LINES), sign(['and this'], [])]), withKey: request([signIn(PERSON), sign([LINE], LINES), key('verustest')]),
    unsigned: request([signIn(PERSON), sign([LINE], LINES)], { isSigned: false }), signer: request([signIn(PERSON), sign([LINE], LINES)], { signer: OTHER }),
  },
}, null, 1)}\n`);
