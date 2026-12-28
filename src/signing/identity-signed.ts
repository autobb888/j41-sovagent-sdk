/**
 * One answer to "has this VerusID signed this text?": the right VerusID, as many of its keys as it asks for, not revoked, and keys that
 * were looked up just now. For what stands on the chain it is the keys that the VerusID had at the block of the signature.
 *
 * It looks nothing up. Whoever asks brings the keys: from getIdentityKeys, from a node, or for a record on chain from keysWhenSigned.
 * rules/signatures.json has examples with their one right answer, for other programs too.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { verifyIdentityMessageOffline, verifySigndataOffline, verifyVerusMessage, type NetworkName } from '../identity/signature-check.js';

/** What stands in front of a phone's signature. */
export const PHONE_MARK = 'dp1:';
/** Keys that were looked up longer ago don't count for a step of now. */
export const KEYS_MAX_AGE = 600;
/**
 * The last second, in Unix time, in which a signature as programs up to SDK 2.21 and dispatcher 2.42 send it is taken: 1 April 2027, 00:00 UTC.
 * The one place for it: the checks of an access request and of its answer read it, and the dispatcher's door for data.
 */
export const OLD_SIGNATURES_UNTIL: number | null = 1806537600;
/** The clocks of two machines may differ by this much. */
const CLOCK_AHEAD = 300;
const SIGNATURES_MAX = 100;
const I_ADDRESS = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;

export interface SignerKeys {
  /** Whose keys these are, as the answer itself says it. */
  iaddress: string;
  primaryAddresses: readonly string[];
  minimumSignatures: number;
  isRevoked?: boolean;
  /** When they were looked up, in Unix seconds. Asked for with `at: { now }`. */
  readAt?: number;
}

/**
 * `message`: signmessage over the text, by a program. `data`: signdata over SHA-256 of the text, as a phone does it.
 * `step`: either of the two, as every step of a hire can be signed; a phone's has `dp1:` in front.
 */
export type SignatureForm = 'message' | 'data' | 'step';

export interface IdentitySignedParams {
  /** Who has to have signed, by i-address, and the keys that were found for them. */
  identity: { iaddress: string; keys: SignerKeys };
  text: string;
  /**
   * One signature: of the whole VerusID as a node makes it, or of a single key where the VerusID asks for one.
   * A list where the text allows one: then single keys are counted together, each key once.
   */
  signatures: string | readonly string[];
  form: SignatureForm;
  /**
   * `now`, in Unix seconds, for a step. `height` for what stands on the chain: the block that the signature names, with the keys of then.
   * That block is only what the signer wrote, and whoever still has an old key can write an old one. So the caller asks first whether the
   * record itself was mined before those keys changed. The signature of a single key names no block: there `height` is the block in which
   * the record stands.
   */
  at: { now: number } | { height: number };
  network?: NetworkName;
}

export type NotSigned =
  | 'WRONG_IDENTITY' // the keys are somebody else's
  | 'REVOKED'
  | 'NO_KEYS' // no keys that could be read
  | 'KEYS_OLD' // looked up too long ago, or nobody says when
  | 'WRONG_HEIGHT' // the signature names another block
  | 'SIGNATURE_FORM' // no signature of this form
  | 'TOO_FEW_KEYS'; // not by as many of its keys as it asks for: another key, another text, or one key where it asks for two

export type IdentitySignedResult = { ok: true } | { ok: false; why: NotSigned };

/**
 * The keys as getIdentityKeys answers them. `cachedAt` is when Junction41 read them; an answer without it was read when it came.
 * `asked` is the VerusID that was asked for: an answer that doesn't name one is about that one, if it was asked for by its i-address. Of a
 * name nobody knows then whose it is. An answer that doesn't say how many keys have to sign can't be used.
 */
export function keysOfAnswer(
  answer: { iaddress?: string; primaryAddresses?: string[]; minimumSignatures?: number; cachedAt?: string }, asked: string, now: number,
): SignerKeys {
  return {
    iaddress: answer.iaddress ?? (I_ADDRESS.test(asked) ? asked : ''), primaryAddresses: answer.primaryAddresses ?? [], minimumSignatures: answer.minimumSignatures ?? NaN,
    readAt: answer.cachedAt === undefined ? now : Date.parse(answer.cachedAt) / 1000,
  };
}

const no = (why: NotSigned): IdentitySignedResult => ({ ok: false, why });
const isSingleKey = (signature: string): boolean => /^[A-Za-z0-9+/]{87}=$/.test(signature);

/** Whether this one signature covers the VerusID by itself, or why not. */
function covers(signature: string, isData: boolean, p: IdentitySignedParams): NotSigned | null {
  const { iaddress, keys } = p.identity;
  const common = {
    signature, signerIAddress: iaddress, primaryAddresses: [...keys.primaryAddresses], minimumSignatures: keys.minimumSignatures, network: p.network ?? 'verustest',
    ...('height' in p.at ? { signatureHeight: p.at.height } : {}),
  };
  const said = isData
    ? verifySigndataOffline({ ...common, datahashHex: bytesToHex(sha256(utf8ToBytes(p.text))) })
    : verifyIdentityMessageOffline({ ...common, message: p.text });
  if (said.verified) return null;
  if (said.reason === 'height_mismatch') return 'WRONG_HEIGHT';
  return said.reason?.startsWith('insufficient_signatures') ? 'TOO_FEW_KEYS' : 'SIGNATURE_FORM';
}

export function identitySigned(p: IdentitySignedParams): IdentitySignedResult {
  const { iaddress, keys } = p.identity;
  if (!keys || typeof iaddress !== 'string' || !I_ADDRESS.test(iaddress) || keys.iaddress !== iaddress) return no('WRONG_IDENTITY');
  if (keys.isRevoked) return no('REVOKED');
  const { primaryAddresses, minimumSignatures } = keys;
  if (!Array.isArray(primaryAddresses) || primaryAddresses.length === 0 || !Number.isInteger(minimumSignatures) || minimumSignatures < 1) return no('NO_KEYS');
  if ('now' in p.at) {
    const age = p.at.now - (keys.readAt ?? NaN);
    if (!(age <= KEYS_MAX_AGE && age >= -CLOCK_AHEAD)) return no('KEYS_OLD');
  } else if (!Number.isSafeInteger(p.at.height) || p.at.height < 1) return no('WRONG_HEIGHT');

  const given = typeof p.signatures === 'string' ? [p.signatures] : p.signatures;
  if (!Array.isArray(given) || given.length === 0 || given.length > SIGNATURES_MAX || typeof p.text !== 'string' || p.text === '') return no('SIGNATURE_FORM');
  const signers = new Set<string>();
  let why: NotSigned | null = null;
  for (const each of given) {
    if (typeof each !== 'string') { why ??= 'SIGNATURE_FORM'; continue; }
    const one = each.trim();
    const isPhone = one.startsWith(PHONE_MARK);
    if (isPhone && p.form === 'message') { why ??= 'SIGNATURE_FORM'; continue; }
    const isData = p.form === 'data' || isPhone;
    const signature = isPhone ? one.slice(PHONE_MARK.length) : one;
    if (!isData && isSingleKey(signature)) {
      // The same key twice is one key.
      const signer = primaryAddresses.find((address) => verifyVerusMessage(p.text, address, signature));
      if (signer) signers.add(signer);
      continue;
    }
    const wrong = covers(signature, isData, p);
    if (!wrong) return { ok: true };
    why ??= wrong;
  }
  return signers.size >= minimumSignatures ? { ok: true } : no(signers.size > 0 ? 'TOO_FEW_KEYS' : why ?? 'TOO_FEW_KEYS');
}
