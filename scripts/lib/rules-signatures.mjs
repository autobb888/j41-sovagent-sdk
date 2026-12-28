/**
 * rules/signatures.json: VerusIDs with one, two and three keys, and what counts as signed by them. The keys are made up here, out of a
 * word each, and hold nothing. The right answers are written down by hand; make-rules asks the SDK whether it says the same.
 */
import { createHash } from 'node:crypto';

const CHAIN = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq';
const TEXT = 'J41-ACCEPT|Job:b94935ea07301b82e718cba854d2fe06|Buyer:iPiVpd42L8USkzhvXNttuQCgioesR3Xf9x|Amt:2.5 VRSCTEST|Ts:1766469600|I accept this job and commit to delivering the work.';
const NOW = 1766469660;
const HEIGHT = 1390000;

export function signaturesOf({ sdk, utxolib, bs58check }) {
  const network = utxolib.networks.verustest;
  const sha = (data) => createHash('sha256').update(data).digest();
  const id = (word) => bs58check.encode(Buffer.concat([Buffer.from([102]), sha(`rules/signatures ${word}`).subarray(0, 20)]));
  const key = (word) => {
    const wif = bs58check.encode(Buffer.concat([Buffer.from([network.wif]), sha(`rules/signatures key ${word}`), Buffer.from([1])]));
    return { wif, pair: utxolib.ECPair.fromWIF(wif, network), address: utxolib.ECPair.fromWIF(wif, network).getAddress() };
  };
  const [A, B, C, X] = ['a', 'b', 'c', 'nobody'].map(key);
  const [ONE, TWO, THREE, NAMESAKE] = ['one', 'two', 'three', 'namesake'].map(id);

  /** What a node makes for a whole VerusID: version, height, and the signature of each key. */
  const whole = (version, iaddress, keys, { text = TEXT, height = HEIGHT } = {}) => {
    const each = keys.map(({ pair }) => {
      const signature = new utxolib.IdentitySignature(network, version, 5, height, [], CHAIN, iaddress);
      if (version === 1) signature.signMessageOffline(text, pair);
      else return Buffer.from(sdk.signDatahashOffline({ wif: pair.toWIF(), signerIAddress: iaddress, datahashHex: sha(text).toString('hex'), blockHeight: height, network: 'verustest' }), 'base64').subarray(8);
      return signature.signatures[0];
    });
    const head = Buffer.alloc(5);
    head.writeUInt8(version, 0);
    head.writeUInt32LE(height, 1);
    const start = version === 1 ? head : Buffer.concat([head.subarray(0, 1), Buffer.from([5]), head.subarray(1)]);
    return Buffer.concat([start, Buffer.from([each.length]), ...each.map((s) => Buffer.concat([Buffer.from([65]), s]))]).toString('base64');
  };
  const node = (...args) => whole(1, ...args);
  const data = (...args) => whole(2, ...args);
  const phone = (...args) => `dp1:${data(...args)}`;
  const single = (k, text = TEXT) => sdk.signMessage(k.wif, text, 'verustest');

  /** What a main account signs for another account of the same owner. */
  const LINK = (brand, member = ONE) => sdk.buildBrandLinkText({ network: 'verustest', brand, member });

  const keys = (iaddress, list, minimumSignatures, more = {}) => ({ iaddress, primaryAddresses: list.map((k) => k.address), minimumSignatures, readAt: NOW - 30, ...more });
  const one = { iaddress: ONE, keys: keys(ONE, [A], 1) };
  const two = { iaddress: TWO, keys: keys(TWO, [A, B], 2) };
  const three = { iaddress: THREE, keys: keys(THREE, [A, B, C], 2) };
  const now = { now: NOW };
  const inWebLetters = (signature) => {
    if (!/[+/]/.test(signature)) throw new Error('rules/signatures.json: this signature has neither + nor /, so its example would show nothing');
    return signature.replaceAll('+', '-').replaceAll('/', '_');
  };
  /** A text whose signature has a / as the first of four letters and no other letter of that kind: a loose reader takes the _ in its place for a /. */
  const LOOSE = Array.from({ length: 5000 }, (_, i) => `${TEXT} (${i + 1})`).find((text) => /^([A-Za-z0-9]{4})*\/[A-Za-z0-9]{3}([A-Za-z0-9]{4})*[A-Za-z0-9]{3}=$/.test(single(A, text)));
  const example = (what, identity, signatures, says, { form = 'step', at = now, text = TEXT } = {}) => ({ what, identity, text, signatures, form, at, says });
  const but = (identity, more) => ({ ...identity, keys: { ...identity.keys, ...more } });

  return {
    about: 'Has this VerusID signed this text? Each example has the one right answer: ok, or why not. `identity.keys` is what was looked up; `readAt` is when. '
      + '`form`: message (signmessage), data (signdata over SHA-256 of the text), or step (either; a phone writes dp1: in front). A single text in `signatures` is one signature, a list means that the text allows several. '
      + '`at`: now for a step, height for what stands on the chain. There the block in the signature is only what its signer wrote, so ask first whether the record was mined before those keys changed. The keys are made up and hold nothing.',
    network: 'verustest',
    examples: [
      example('One key, signed by it alone.', one, single(A), 'ok'),
      example('One key, signed by a node for the whole VerusID.', one, node(ONE, [A]), 'ok'),
      example('One key, signed with a phone.', one, phone(ONE, [A]), 'ok'),
      example('A key that is not one of theirs.', one, single(X), 'TOO_FEW_KEYS'),
      example('Their key under another text.', one, single(A, `${TEXT} `), 'TOO_FEW_KEYS'),
      example('A phone, another text.', one, phone(ONE, [A], { text: `${TEXT} ` }), 'TOO_FEW_KEYS'),
      example('Two keys are asked for, and both signed in one signature.', two, node(TWO, [A, B]), 'ok'),
      example('The same with a phone.', two, phone(TWO, [A, B]), 'ok'),
      example('Two keys are asked for, and each signed by itself. The text allows a list.', two, [single(A), single(B)], 'ok', { form: 'message' }),
      example('Two keys are asked for, and one signed.', two, single(A), 'TOO_FEW_KEYS'),
      example('Two keys are asked for, and one signed twice.', two, [single(A), single(A)], 'TOO_FEW_KEYS', { form: 'message' }),
      example('One key twice in one signature is one key.', two, node(TWO, [A, A]), 'TOO_FEW_KEYS'),
      example('A phone with one of two keys.', two, phone(TWO, [A]), 'TOO_FEW_KEYS'),
      example('One of theirs and one of somebody else.', two, [single(A), single(X)], 'TOO_FEW_KEYS', { form: 'message' }),
      example('Three keys, two are asked for: the first and the last.', three, node(THREE, [A, C]), 'ok'),
      example('Three keys, two are asked for: one signed.', three, node(THREE, [C]), 'TOO_FEW_KEYS'),
      example('Three keys, one is asked for: any of them.', but(three, { minimumSignatures: 1 }), single(C), 'ok'),
      example('Revoked: nobody can sign for it.', but(one, { isRevoked: true }), single(A), 'REVOKED'),
      example('The keys were looked up ten minutes ago.', but(one, { readAt: NOW - 600 }), single(A), 'ok'),
      example('The keys were looked up longer ago.', but(one, { readAt: NOW - 601 }), single(A), 'KEYS_OLD'),
      example('Nobody says when the keys were looked up.', { iaddress: ONE, keys: { ...one.keys, readAt: undefined } }, single(A), 'KEYS_OLD'),
      example('The keys of a namesake: another VerusID.', { iaddress: ONE, keys: keys(NAMESAKE, [A], 1) }, single(A), 'WRONG_IDENTITY'),
      example('Signed by a node for a namesake with the same key.', one, node(NAMESAKE, [A]), 'TOO_FEW_KEYS'),
      example('Asked for by name, and the keys name nobody but that name. Only an i-address says who it is.', { iaddress: 'one@', keys: { ...one.keys, iaddress: 'one@' } }, single(A), 'WRONG_IDENTITY'),
      example('No keys were found.', but(one, { primaryAddresses: [] }), single(A), 'NO_KEYS'),
      example('It asks for no key at all: that cannot be.', but(one, { minimumSignatures: 0 }), single(A), 'NO_KEYS'),
      example('A line end after it, as a program prints it.', one, `${single(A)}\n`, 'ok'),
      example('The = at the end left out. A signature is written in the usual base64.', one, single(A).replace('=', ''), 'SIGNATURE_FORM'),
      example('Written with - and _, as in addresses on the web.', one, inWebLetters(single(A)), 'SIGNATURE_FORM'),
      example('The same where the _ is the first of four letters, which a loose reader takes for a /.', one, inWebLetters(single(A, LOOSE)), 'SIGNATURE_FORM', { text: LOOSE }),
      example('No signature.', one, '', 'SIGNATURE_FORM'),
      example('Words in place of a signature.', one, 'signed, honestly', 'SIGNATURE_FORM'),
      example("A phone's signature where only signmessage counts.", one, phone(ONE, [A]), 'SIGNATURE_FORM', { form: 'message' }),
      example("A single key's signature where only signdata counts.", one, single(A), 'SIGNATURE_FORM', { form: 'data' }),
      example('On the chain: the keys at the block that the signature names.', { iaddress: TWO, keys: { ...two.keys, readAt: undefined } }, data(TWO, [A, B]), 'ok', { form: 'data', at: { height: HEIGHT } }),
      example('On the chain, by a single key: that signature names no block, so `height` is the block in which the record stands, and the keys are those of then.', { iaddress: ONE, keys: { ...one.keys, readAt: undefined } }, single(A), 'ok', { at: { height: HEIGHT + 20 } }),
      example("A brand's link on the chain, signed by both keys that the main account asks for (signmessage).", two, node(TWO, [A, B], { text: LINK(TWO) }), 'ok', { form: 'message', at: { height: HEIGHT }, text: LINK(TWO) }),
      example('The same with two of three keys, signed as data.', three, data(THREE, [B, C], { text: LINK(THREE) }), 'ok', { form: 'data', at: { height: HEIGHT }, text: LINK(THREE) }),
      example('The same with one key where two are asked for.', three, data(THREE, [B], { text: LINK(THREE) }), 'TOO_FEW_KEYS', { form: 'data', at: { height: HEIGHT }, text: LINK(THREE) }),
      example('The same signature under a link with another member.', two, node(TWO, [A, B], { text: LINK(TWO) }), 'TOO_FEW_KEYS', { form: 'message', at: { height: HEIGHT }, text: LINK(TWO, THREE) }),
      example('On the chain: the signature names another block.', two, data(TWO, [A, B], { height: HEIGHT + 1 }), 'WRONG_HEIGHT', { form: 'data', at: { height: HEIGHT } }),
    ],
  };
}
