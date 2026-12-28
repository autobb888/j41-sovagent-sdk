/**
 * The name of a VerusID beside its address, where somebody signs. An address is a hash of its name, so whether a name belongs to an address can be
 * told without asking anybody: nobody can put another name there.
 */
import { ripemd160 } from '@noble/hashes/legacy.js';
import { encodeBase58check } from '../sealed-hire/format/base58check.js';
import { concat, sha256, utf8 } from '../sealed-hire/format/bytes.js';

export type NameNetwork = 'verustest' | 'verus';
/** What every name of the network ends with. */
const ENDING: Readonly<Record<NameNetwork, string>> = { verustest: 'VRSCTEST', verus: 'VRSC' };
/** The first byte of an i-address. */
const I_ADDRESS = 102;
/** Verus takes no longer part of a name. */
const PART_BYTES = 64;
/** A longer name isn't shown on a phone. */
const SHOWN_MOST = 64;
/** Verus takes none of these in a name. */
const FORBIDDEN = /[\\/:*?"<>|@]/;
/** Other letters can look like these, or turn a line round. */
const PLAIN = /^[\x20-\x7e]+$/;
const START = 10;

const isPart = (part: string): boolean => part !== '' && part === part.trim() && !part.includes('  ') && !FORBIDDEN.test(part) && utf8(part).length <= PART_BYTES;
/** Only the letters of ASCII: Verus leaves all others as they are. */
const lower = (part: string): string => part.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** `['alice', 'VRSCTEST']` for `alice@` and for `alice.VRSCTEST@`, or null: no name has this form. */
function partsOf(name: unknown, network: NameNetwork): string[] | null {
  if (typeof name !== 'string' || !name.endsWith('@') || !Object.hasOwn(ENDING, network)) return null;
  const parts = name.slice(0, -1).split('.');
  if (lower(parts.at(-1)!) === lower(ENDING[network])) parts.pop();
  parts.push(ENDING[network]);
  return parts.every(isPart) ? parts : null;
}

const twice = (...parts: Uint8Array[]): Uint8Array => sha256(sha256(concat(...parts)));

/** The i-address of the VerusID with this name, or null for what is no name. */
export function addressOfName(name: string, network: NameNetwork): string | null {
  const parts = partsOf(name, network);
  if (!parts) return null;
  let hash: Uint8Array | null = null;
  for (const part of parts.reverse()) {
    const own = twice(utf8(lower(part)));
    hash = ripemd160(sha256(hash ? twice(hash, own) : own));
  }
  return encodeBase58check(concat(Uint8Array.of(I_ADDRESS), hash!));
}

/** Is this the name of the VerusID with this address? */
export const isNameOf = (name: string, address: string, network: NameNetwork): boolean => addressOfName(name, network) === address;

/**
 * `alice.VRSCTEST@ (iPiVpd42L8…)`, for a name that belongs to the address: the caller asks that first. The address alone, and whole, where the name is long or
 * has letters that could look like others.
 */
export function nameBeside(name: string, address: string, network: NameNetwork): string {
  const full = `${partsOf(name, network)?.join('.')}@`;
  return PLAIN.test(full) && full.length <= SHOWN_MOST ? `${full} (${address.slice(0, START)}…)` : address;
}

/** Has this text the form of a name? For one that stands in a sentence, where nobody says its address. */
export const isName = (name: string, network: NameNetwork): boolean => partsOf(name, network) !== null;
