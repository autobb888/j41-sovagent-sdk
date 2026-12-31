/**
 * The order, from both ends: the buyer seals it and builds the line from what comes out; the seller opens it.
 *
 * Who calls checks the signatures: the seller that of the buyer's VerusID over the line, before anything is opened, and the
 * buyer that of the seller's VerusID over the answer, before anything is paid. Both against the chain.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { SealError } from '../crypto/seal-v2/errors';
import { generateSealKeys, type SealKeyPair, type SealPublicKey } from '../crypto/seal-v2/keys';
import { pad } from '../crypto/seal-v2/primitives';
import { unwrapSecret, wrapSecret, type WrapContext } from '../crypto/seal-v2/wrap';
import { decodeSealPublicKey, decodeWrap, encodeSealPublicKey, encodeWrap, wrapHash } from '../contracts/wire';
import { b64u, concat, equalText, hashOf, isHash, toHex, utf8 } from './format/bytes.js';
import { SealedHireError } from './format/errors.js';
import { buildAccept, jobRef, parseHireLine, type HireLine, type HireLineFacts } from './format/lines.js';
import {
  checkAcceptParts, checkHireParts, encodePacket, NONCE_BYTES, packetHeaderBytes, parsePacket, textCommit, wireHash, type HireAnswer, type HireParts, type ShownOrder,
} from './format/packet.js';
import { readOrderText, type OrderKind, type OrderSays } from './format/order.js';
import { confirmTag, fresh, isSigKey, jobKeys, key32, packetKey, type HireKeys, type RandomBytes } from './keys';
import { openPacketWithKey } from './open';

/** The part of a line that sealHirePacket makes. */
export type SealedFacts = Pick<HireLineFacts, 'hireNonce' | 'descCommit' | 'packetHash' | 'buyerSigKeyHash' | 'buyerJobKeyId' | 'wrapHash'>;

/** The buyer's secrets of one hire, 32 bytes each. They are saved, encrypted, before the line is sent. */
export interface BuyerSecrets {
  kHire: Uint8Array;
  /** Opens the seller's answer. Not needed any more once `s` is saved. */
  jobSecret: Uint8Array;
  /** Signs the buyer's messages. */
  signSecret: Uint8Array;
}

/** Verus or ML-KEM can't work with a key that somebody gave: that is said about the value, not about the library. */
const NOT_USABLE = new Set(['SEAL_KEY', 'SEAL_SCOPE', 'SEAL_LIB']);
export async function using<T>(error: SealedHireError, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    throw e instanceof SealError && NOT_USABLE.has(e.code) ? error : e;
  }
}

/** The content and the key of its commit, filled up and sealed. */
export function sealText(key: Uint8Array, nonce: Uint8Array, k: Uint8Array, content: Uint8Array, header: Uint8Array): Uint8Array {
  const body = concat(k, content);
  const padded = pad(body);
  const ct = xchacha20poly1305(key, nonce, header).encrypt(padded);
  body.fill(0);
  padded.fill(0);
  return ct;
}

const intakeContext = (line: { hireNonce: string; from: string; to: string }, keyId: Uint8Array): WrapContext => ({
  jobRef: line.hireNonce, senderIAddr: line.from, recipientIAddr: line.to, recipientKeyId: keyId, purpose: 'hire-intake',
});
const acceptContext = (ref: string, line: HireLine, keyId: Uint8Array): WrapContext => ({
  jobRef: ref, senderIAddr: line.to, recipientIAddr: line.from, recipientKeyId: keyId, purpose: 'hire-accept',
});

/**
 * Seals an order for the seller. `intakeKey` comes from the seller's key binding, checked against the chain. Afterwards:
 * buildHireLine({ …, ...facts }), save `keep`, sign the line with the buyer's VerusID, send line, signature and `send`.
 *
 * `kind` is what is ordered, and `text` is what orderText makes for it. It can be a function of the hire's secrets, for a text that names a key which comes out
 * of them (extraKey).
 *
 * `secretsFor`: for a buyer who can make the secrets again from the hire's number (hireSecrets), and so doesn't save them. Else
 * they are random.
 */
export async function sealHirePacket(p: {
  kind?: OrderKind; text: string | ((secrets: BuyerSecrets) => string | Promise<string>); from: string; to: string; intakeKey: SealPublicKey; secretsFor?: (hireNonce: string) => Promise<BuyerSecrets>; random?: RandomBytes;
}): Promise<{ facts: SealedFacts; send: HireParts; keep: BuyerSecrets }> {
  const { kind = 'work' } = p;
  const held = (text: string): string => { readOrderText(kind, text); return text; };
  const given = typeof p.text === 'function' ? null : held(p.text);
  const drawn = p.secretsFor ? null : { kHire: fresh(p.random, 32), jobSecret: fresh(p.random, 32), signSecret: fresh(p.random, 32) };
  const kd = fresh(p.random, 32);
  const hireNonce = toHex(fresh(p.random, 32));
  const nonce = fresh(p.random, NONCE_BYTES);
  const { kHire, jobSecret, signSecret } = drawn ?? await p.secretsFor!(hireNonce);
  for (const [name, secret] of Object.entries({ kHire, jobSecret, signSecret })) key32(name, secret);

  const jobKey = await using(new SealedHireError('HIRE_VALUE', 'from or to'), generateSealKeys(jobSecret, { fromIAddr: p.from, toIAddr: p.to, index: 0 }));
  if (!(p.intakeKey?.keyId instanceof Uint8Array)) throw new SealedHireError('HIRE_VALUE', 'intakeKey');
  const wrap = encodeWrap(await using(new SealedHireError('HIRE_VALUE', 'intakeKey'), wrapSecret(kHire, p.intakeKey, intakeContext({ hireNonce, from: p.from, to: p.to }, p.intakeKey.keyId))));

  const text = utf8(given ?? held(await (p.text as (secrets: BuyerSecrets) => string | Promise<string>)({ kHire, jobSecret, signSecret })));
  const header = { hireNonce, intakeKey: toHex(p.intakeKey.keyId) };
  const key = packetKey(kHire, hireNonce);
  const packet = encodePacket({ header, nonce, ct: sealText(key, nonce, kd, text, packetHeaderBytes(header)) });
  key.fill(0);
  const sigKey = ed25519.getPublicKey(signSecret);
  return {
    facts: { hireNonce, descCommit: textCommit(kd, text), packetHash: wireHash(packet), buyerSigKeyHash: hashOf(sigKey), buyerJobKeyId: toHex(jobKey.pub.keyId), wrapHash: wrapHash(wrap) },
    send: { packet, wrap, buyerJobKey: encodeSealPublicKey(jobKey.pub), buyerSigKey: b64u(sigKey) },
    keep: { kHire, jobSecret, signSecret },
  };
}

export interface OpenedHire<K extends OrderKind = 'work'> {
  line: HireLine;
  /** jobRef of the line. */
  ref: string;
  text: string;
  /** What the text says, by the kind of the order. For work it is the text. */
  says: OrderSays[K];
  kHire: Uint8Array;
}

/**
 * Opens an order. `intakeKeys` are all of this sovagent's keys that are still kept. Refuses whatever isn't what the line
 * names. Before this, the caller checks the buyer's signature and that the line is one this sovagent takes. `kind` is that of the seller's own
 * listing that the line names (orderKindOf): a text of another kind is refused, and the seller declines. So is a `v:4` for anything but work.
 */
export async function openHirePacket<K extends OrderKind = 'work'>(p: HireParts & { line: string }, intakeKeys: readonly SealKeyPair[], kind: K = 'work' as K): Promise<OpenedHire<K>> {
  const line = checkHireParts(p);
  // A line that was read has this only as `v:4`: an award, or a yes to helpers. Both are for work.
  if (kind !== 'work' && line.bountyHash !== undefined) throw new SealedHireError('HIRE_ORDER_FORM', 'line');
  const { intakeKey } = parsePacket(p.packet).header;
  const mine = intakeKeys.find((k) => toHex(k.pub.keyId) === intakeKey);
  if (!mine) throw new SealedHireError('HIRE_OTHER_INTAKE_KEY');
  let kHire: Uint8Array;
  try {
    kHire = await unwrapSecret(decodeWrap(p.wrap), mine, intakeContext(line, mine.pub.keyId));
  } catch (e) {
    throw e instanceof SealError && e.code === 'SEAL_OPEN_FAILED' ? new SealedHireError('HIRE_NOT_OPENED') : e;
  }
  const { text } = openPacketWithKey(line, p.packet, packetKey(kHire, line.hireNonce));
  const says = readOrderText(kind, text);
  // The answer will be sealed for this key: a key that can't be used is found now, and not after the hire was taken.
  const ref = jobRef(p.line);
  const buyerKey = decodeSealPublicKey(p.buyerJobKey);
  await using(new SealedHireError('HIRE_BUYER_KEY_UNUSABLE'), wrapSecret(new Uint8Array(32), buyerKey, acceptContext(ref, line, buyerKey.keyId)));
  if (!isSigKey(p.buyerSigKey)) throw new SealedHireError('HIRE_BUYER_KEY_UNUSABLE');
  return { line, ref, text, says, kHire };
}

/** The seller's secrets of one hire, 32 bytes each. They are saved, encrypted and with `send`, before the answer is sent. */
export interface SellerSecrets {
  s: Uint8Array;
  /** Signs the seller's messages. */
  signSecret: Uint8Array;
}

/**
 * The seller's answer: they take the hire. Save kHire, `keep` and `send` first, then sign `send.text` with the seller's
 * VerusID and send it. After a restart the same `send` goes out again: another call gives another answer, with another key.
 */
export async function sealAccept(p: { line: string; buyerJobKey: string; kHire: Uint8Array; ts: number; random?: RandomBytes }): Promise<{
  send: HireAnswer; keep: SellerSecrets; keys: HireKeys;
}> {
  const line = parseHireLine(p.line);
  const ref = jobRef(p.line);
  let buyerKey: SealPublicKey;
  try {
    buyerKey = decodeSealPublicKey(p.buyerJobKey);
  } catch {
    throw new SealedHireError('HIRE_BUYER_KEY_CHANGED');
  }
  if (toHex(buyerKey.keyId) !== line.buyerJobKeyId) throw new SealedHireError('HIRE_BUYER_KEY_CHANGED');
  const s = fresh(p.random, 32);
  const signSecret = fresh(p.random, 32);
  const keys = jobKeys(p.kHire, s, ref);
  const swrap = encodeWrap(await using(new SealedHireError('HIRE_BUYER_KEY_UNUSABLE'), wrapSecret(s, buyerKey, acceptContext(ref, line, buyerKey.keyId))));
  const sigKey = ed25519.getPublicKey(signSecret);
  const text = buildAccept({ ref, sellerSigKeyHash: hashOf(sigKey), swrapHash: wrapHash(swrap), ts: p.ts });
  return { send: { text, swrap, sellerSigKey: b64u(sigKey), confirm: confirmTag(keys, 'seller') }, keep: { s, signSecret }, keys };
}

/**
 * The buyer opens the seller's answer. Save `s`; after that `jobSecret` can go. Nothing is paid before this and the check of
 * the seller's VerusID over `text`. `line` is the buyer's own copy, not one that somebody sends back.
 */
export async function openAccept(p: HireAnswer & { line: string }, my: Pick<BuyerSecrets, 'kHire' | 'jobSecret'>): Promise<{
  keys: HireKeys; s: Uint8Array; ts: number;
}> {
  const line = parseHireLine(p.line);
  const ref = jobRef(p.line);
  const accept = checkAcceptParts(ref, p);
  if (!isSigKey(p.sellerSigKey)) throw new SealedHireError('HIRE_SELLER_KEY_UNUSABLE');
  const mine = await generateSealKeys(key32('jobSecret', my.jobSecret), { fromIAddr: line.from, toIAddr: line.to, index: 0 });
  if (toHex(mine.pub.keyId) !== line.buyerJobKeyId) throw new SealedHireError('HIRE_VALUE', 'jobSecret');
  let s: Uint8Array;
  try {
    s = await unwrapSecret(decodeWrap(p.swrap), mine, acceptContext(ref, line, mine.pub.keyId));
  } catch (e) {
    throw e instanceof SealError && e.code === 'SEAL_OPEN_FAILED' ? new SealedHireError('HIRE_ACCEPT_NOT_OPENED') : e;
  }
  const keys = jobKeys(my.kHire, s, ref);
  if (!isHash(p.confirm) || !equalText(p.confirm, confirmTag(keys, 'seller'))) throw new SealedHireError('HIRE_KEYS_DIFFER');
  return { keys, s, ts: accept.ts };
}

/** The text of the order with its proof, to be shown in a dispute. Both sides have what it takes. See verifyShownOrder. */
export function showOrder(p: { line: string; packet: string }, kHire: Uint8Array): ShownOrder {
  const line = parseHireLine(p.line);
  const { text, kd } = openPacketWithKey(line, p.packet, packetKey(kHire, line.hireNonce));
  return { text, kd: b64u(kd) };
}
