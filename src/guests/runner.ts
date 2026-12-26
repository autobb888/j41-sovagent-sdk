/**
 * Who runs a sovagent, who is paid for it, and whether its VerusID still is what host and owner signed. Everything is read out of getidentity's
 * answers; nothing is looked up here.
 *
 * The host's key can write the content map and change the key, and nothing else that matters: it can't change who revokes and who recovers. So
 * the owner is read from those two, and never from something that the host could have written.
 */
import { keyAddress } from '../keys/index.js';
import { GuestError, readListingHost, type GuestNetwork } from './form.js';

/** A VerusID as getidentity answers it, as far as it is needed here. */
export interface ChainIdentity {
  status?: string;
  identity: {
    identityaddress: string;
    primaryaddresses?: string[];
    minimumsignatures?: number;
    flags?: number;
    timelock?: number;
    privateaddress?: string;
    revocationauthority?: string;
    recoveryauthority?: string;
    contentmultimap?: Record<string, unknown>;
  };
}

/** What both signed, as far as the VerusID has to show it. */
export interface GuestAgreement { host: string; owner: string; key: string }

export interface Runner {
  /** Who runs it, by i-address. */
  host: string;
  /** Who is paid. Null: the two who may revoke and recover it aren't one owner beside it and the host, so nobody can be paid. */
  owner: string | null;
}

const REVOKED = 0x8000;
const LOCKED = 0x2;

export const isRevokedOnChain = (id: ChainIdentity): boolean => id.status === 'revoked' || (Number(id.identity.flags ?? 0) & REVOKED) !== 0;
/** Locked, when `height` is the newest block? A lock can stand as a mark, or as the block up to which it lasts. */
export const isLockedAt = (id: ChainIdentity, height: number): boolean =>
  !isRevokedOnChain(id) && ((Number(id.identity.flags ?? 0) & LOCKED) !== 0 || !(Number(id.identity.timelock ?? 0) <= height));

/** Who runs this sovagent, or null: its owner does. Throws GuestError HOST_UNREADABLE when something stands there that can't be read. */
export function readRunner(id: ChainIdentity, network: GuestNetwork): Runner | null {
  const held = id.identity.contentmultimap?.[keyAddress('listing.host', network)];
  const values = held === undefined || held === null ? [] : Array.isArray(held) ? held : [held];
  if (values.length === 0) return null;
  const said = values.length === 1 ? readListingHost(values[0]) : { ok: false as const, field: 'more than one' };
  if (!said.ok) throw new GuestError('HOST_UNREADABLE', said.field);
  const { host } = said.value;
  const { identityaddress: self, revocationauthority: revokes, recoveryauthority: recovers } = id.identity;
  const isOne = !!revokes && revokes === recovers && revokes !== self && revokes !== host && host !== self;
  return { host, owner: isOne ? revokes : null };
}

/**
 * Why a VerusID can't be somebody's right to take a sovagent back, or null. The node takes one that is revoked, and then nobody could. `needs_two_keys` is
 * no refusal but a warning: a phone can't revoke or recover with such a VerusID, a computer can.
 */
export function authorityFault(id: ChainIdentity, height: number): 'revoked' | 'locked' | 'needs_two_keys' | null {
  if (isRevokedOnChain(id)) return 'revoked';
  if (isLockedAt(id, height)) return 'locked';
  return id.identity.minimumsignatures === 1 ? null : 'needs_two_keys';
}

export type GuestFault =
  | 'revoked' // the owner took it back, or is about to
  | 'host' // listing.host is gone, can't be read, or names somebody else
  | 'authorities' // not the owner alone may revoke and recover it
  | 'key' // another key than the agreed one, or more than one
  | 'state' // locked, or a currency of its own
  | 'private_address'
  | 'owner_revoked'
  | 'owner_locked';

/**
 * Does this VerusID still say what host and owner signed? Null: yes. Ask it with the answer of now and, for a new hire, with the one that counts
 * what waits for a block too (`getidentity <id> -1`): then a revoke that waits is seen.
 */
export function guestFault(p: { identity: ChainIdentity; owner: ChainIdentity; agreement: GuestAgreement; network: GuestNetwork; height: number }): GuestFault | null {
  const { identity: { identity: id }, agreement: { host, owner, key } } = p;
  if (isRevokedOnChain(p.identity)) return 'revoked';
  let runner: Runner | null = null;
  try { runner = readRunner(p.identity, p.network); } catch (e) { if (!(e instanceof GuestError)) throw e; }
  if (runner?.host !== host) return 'host';
  if (runner.owner !== owner) return 'authorities';
  if (id.primaryaddresses?.length !== 1 || id.primaryaddresses[0] !== key || id.minimumsignatures !== 1) return 'key';
  if (Number(id.flags ?? 0) !== 0 || isLockedAt(p.identity, p.height)) return 'state';
  if (id.privateaddress) return 'private_address';
  if (p.owner.identity.identityaddress !== owner || isRevokedOnChain(p.owner)) return 'owner_revoked';
  return isLockedAt(p.owner, p.height) ? 'owner_locked' : null;
}
export const guestFits = (p: Parameters<typeof guestFault>[0]): boolean => guestFault(p) === null;

/**
 * The addresses that count as paying this sovagent now. Hosted: only its owner's VerusID, and none at all when that can't be said for sure. Else its
 * own: the VerusID, and its keys while one of them is enough to sign.
 *
 * `agreement`: for whoever knows of one (Junction41). Without it the VerusID alone decides, as in a buyer's program.
 */
export function payAddressesOf(id: ChainIdentity, network: GuestNetwork, agreement?: { is: GuestAgreement; owner: ChainIdentity; height: number }): string[] {
  if (agreement) return guestFits({ identity: id, network, agreement: agreement.is, owner: agreement.owner, height: agreement.height }) ? [agreement.is.owner] : [];
  let runner: Runner | null;
  try {
    runner = readRunner(id, network);
  } catch (e) {
    if (e instanceof GuestError) return [];
    throw e;
  }
  if (runner) return runner.owner ? [runner.owner] : [];
  const { identityaddress, primaryaddresses, minimumsignatures } = id.identity;
  const isOneKey = !isRevokedOnChain(id) && Number(minimumsignatures ?? 1) <= 1;
  return [identityaddress, ...(isOneKey && Array.isArray(primaryaddresses) ? primaryaddresses.filter((a) => typeof a === 'string' && a.length > 0) : [])];
}
