/**
 * Reads what a QR of Junction41's asks a wallet for, before the page shows it: Verus' GenericRequest in a `verus://1/…` link. It takes only
 * the shape that Junction41 makes, byte for byte to its end; anything else is refused, because the wallet could understand it otherwise.
 *
 *   version, flags, the signature, the request's id, time, salt, the details, where the answer goes
 *   a sign-in     who may answer
 *   a key         the one-time address, a number, the id that the key is made for, a second number, the request's id
 *   a text to sign, and the lines that the wallet shows above it and signs too
 */
import { encodeBase58check } from '../crypto/base58check.js';
import { fromB64u, fromUtf8 } from '../sealed-hire/format/bytes.js';
import { ByteReader, toHex } from '../sovdata/bytes.js';

const I_ADDRESS = 102;
const [SIGNED, HAS_ID, HAS_TIME, HAS_DETAILS, IS_TESTNET, HAS_SALT, HAS_ANSWER_TO] = [1, 2, 4, 8, 16, 32, 128];
const FLAGS = SIGNED | HAS_ID | HAS_TIME | HAS_DETAILS | IS_TESTNET | HAS_SALT | HAS_ANSWER_TO;
const [SIGN_IN, KEY, TO_SIGN] = [2, 7, 9];
const ADDRESS_BYTES = 43;

export interface KeyWanted {
  /** The one-time address that the answer is sealed for, as hex. */
  address: string;
  number: number;
  derivationId: string | null;
  second: number;
  requestId: string | null;
  /** The wallet is asked for a key that can spend. */
  isSpending: boolean;
}
export interface WalletRequest {
  network: 'verus' | 'verustest';
  /** Whose signature it carries. The wallet checks it, and makes the key for this VerusID. */
  signer: string;
  requestId: string;
  /** The one VerusID that may answer. */
  person: string | null;
  /** Where nobody is named: every VerusID of this chain may. */
  chain: string | null;
  keys: KeyWanted[];
  toSign: Array<{ texts: string[]; lines: string[] }>;
}

function refuse(what: string): never {
  throw new Error(what);
}

function idOf(r: ByteReader): string {
  if (r.compactSize() !== 1 || r.compactSize() !== 2) refuse('an id that isn\'t an i-address');
  return encodeBase58check(Uint8Array.of(I_ADDRESS, ...r.take(20)));
}
const textOf = (r: ByteReader): string => fromUtf8(r.slice()) ?? refuse('a text that isn\'t UTF-8');
const times = <T>(n: number, one: () => T): T[] => Array.from({ length: n <= 64 ? n : refuse('too many parts') }, one);

/** The signature's own fields: only a version, the chain and who signed. More would change what the signature covers. */
function signerOf(r: ByteReader): string {
  const HAS_CHAIN = 16;
  const SHA256 = 5;
  if (r.varint() > 1) refuse('the version of the signature');
  if (r.compactSize() !== HAS_CHAIN || r.compactSize() !== 2 || r.compactSize() !== SHA256) refuse('the form of the signature');
  idOf(r);
  const signer = idOf(r);
  r.slice();
  return signer;
}

function signInOf(r: ByteReader): Pick<WalletRequest, 'person' | 'chain'> {
  const HAS_CONSTRAINTS = 2;
  const [THIS_ID, THIS_CHAIN] = [1, 2];
  if (r.compactSize() !== HAS_CONSTRAINTS || r.compactSize() !== 1) refuse('the form of the sign-in');
  const kind = r.compactSize();
  const id = idOf(r);
  return { person: kind === THIS_ID ? id : null, chain: kind === THIS_CHAIN ? id : null };
}

function keyOf(r: ByteReader): KeyWanted {
  const [HAS_REQUEST, HAS_ADDRESS, HAS_DERIVATION, SPENDING] = [1, 2, 4, 8];
  const flags = r.compactSize();
  if (flags & ~(HAS_REQUEST | HAS_ADDRESS | HAS_DERIVATION | SPENDING)) refuse('the form of the key request');
  const address = flags & HAS_ADDRESS ? toHex(r.take(ADDRESS_BYTES)) : '';
  const number = r.varint();
  const derivationId = flags & HAS_DERIVATION ? idOf(r) : null;
  const second = flags & HAS_DERIVATION ? r.varint() : 0;
  return { address, number, derivationId, second, requestId: flags & HAS_REQUEST ? idOf(r) : null, isSpending: (flags & SPENDING) !== 0 };
}

function toSignOf(r: ByteReader): { texts: string[]; lines: string[] } {
  const [HAS_LINES, IS_TO_SIGN] = [2, 8];
  const IS_TEXT = 1;
  const flags = r.compactSize();
  if ((flags | HAS_LINES) !== (HAS_LINES | IS_TO_SIGN)) refuse('the form of the text to sign');
  const texts = times(r.compactSize(), () => (r.compactSize() === IS_TEXT ? textOf(r) : refuse('something to sign that isn\'t a text')));
  return { texts, lines: flags & HAS_LINES ? times(r.compactSize(), () => textOf(r)) : [] };
}

/** Throws for whatever isn't such a request. */
export function readWalletRequest(deeplink: string): WalletRequest {
  const m = /^verus:\/\/1\/([A-Za-z0-9_-]+)$/.exec(String(deeplink));
  const bytes = m && fromB64u(m[1]);
  if (!bytes) return refuse('not a link for a wallet');
  const r = new ByteReader(bytes);
  if (r.compactSize() !== 1) refuse('its version');
  const flags = r.compactSize();
  if (flags & ~FLAGS || !(flags & SIGNED) || !(flags & HAS_ID)) refuse('its form');
  const signer = signerOf(r);
  const requestId = idOf(r);
  if (flags & HAS_TIME) r.compactSize();
  if (flags & HAS_SALT) r.slice();
  const is: WalletRequest = { network: flags & IS_TESTNET ? 'verustest' : 'verus', signer, requestId, person: null, chain: null, keys: [], toSign: [] };
  let signIns = 0;
  times(flags & HAS_DETAILS ? r.compactSize() : 1, () => {
    const kind = r.compactSize();
    if (r.varint() !== 1) refuse('the version of a part');
    const part = new ByteReader(r.slice());
    if (kind === SIGN_IN) { Object.assign(is, signInOf(part)); signIns += 1; }
    else if (kind === KEY) is.keys.push(keyOf(part));
    else if (kind === TO_SIGN) is.toSign.push(toSignOf(part));
    else refuse('a part that nobody asked for');
    part.done();
  });
  if (signIns > 1) refuse('two sign-ins');
  if (flags & HAS_ANSWER_TO) times(r.compactSize(), () => { r.compactSize(); r.slice(); });
  r.done();
  return is;
}
