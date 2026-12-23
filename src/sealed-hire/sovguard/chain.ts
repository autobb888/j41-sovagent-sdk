/**
 * An identity as it stands on the chain now, by two sources that have to agree. One of them is usually Junction41, and it
 * alone could name keys of its own.
 */
import { NotChecked } from './reasons';

/** The identity in force at a height. */
export interface IdentityState {
  atHeight: number;
  /** The height of the entry itself. */
  height: number;
  primaryaddresses: string[];
  minimumsignatures: number;
  revocationauthority: string;
  recoveryauthority: string;
  revoked: boolean;
}

/** One place where the chain is looked up: a Verus node of one's own choice, or Junction41. The dispatcher's sources are of this form. */
export interface ChainSource {
  getHeight(): Promise<number>;
  /** Null: there is no such identity at that height. */
  getIdentityAt(iAddress: string, height: number): Promise<IdentityState | null>;
}

/** The tips of two nodes may be so many blocks apart. */
const TIP_SLACK = 3;

const isState = (s: any): s is IdentityState =>
  Boolean(s) && Number.isInteger(s.height) && Array.isArray(s.primaryaddresses) && s.primaryaddresses.length > 0 && s.primaryaddresses.every((a: unknown) => typeof a === 'string')
  && Number.isInteger(s.minimumsignatures) && s.minimumsignatures > 0 && typeof s.revoked === 'boolean';

/** All that decides who may sign, and who may change that. */
const said = (s: IdentityState): string =>
  JSON.stringify([s.atHeight, s.height, [...s.primaryaddresses].sort(), s.minimumsignatures, s.revocationauthority, s.recoveryauthority, s.revoked]);

const answered = async <T>(work: Promise<T>): Promise<T> => {
  try {
    return await work;
  } catch {
    throw new NotChecked('chain_missing');
  }
};

/** Throws NotChecked when a source is missing or fails, when the two differ, and when the identity is revoked. */
export async function agreedState(sources: readonly ChainSource[] | undefined, iAddress: string): Promise<IdentityState> {
  const [a, b] = Array.isArray(sources) && sources.length === 2 ? (sources as ChainSource[]) : [];
  if (!a || !b || a === b) throw new NotChecked('chain_missing');
  const both = <T>(ask: (s: ChainSource) => Promise<T>) => answered(Promise.all([a, b].map(async (s) => ask(s))));
  const tips = await both((s) => s.getHeight());
  if (!tips.every((t) => Number.isInteger(t) && t > 0)) throw new NotChecked('chain_missing');
  if (Math.abs(tips[0] - tips[1]) > TIP_SLACK) throw new NotChecked('chain_differs');
  // The lower one: a source can't name an old height where both agree on old keys.
  const [first, second] = await both((s) => s.getIdentityAt(iAddress, Math.min(...tips)));
  if (first === null && second === null) throw new NotChecked('chain_missing');
  if (first === null || second === null) throw new NotChecked('chain_differs');
  if (!isState(first) || !isState(second)) throw new NotChecked('chain_missing');
  if (said(first) !== said(second)) throw new NotChecked('chain_differs');
  if (first.revoked) throw new NotChecked('identity_revoked');
  return first;
}
