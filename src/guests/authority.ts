/**
 * J41-AUTHORITY: whoever may revoke and recover a VerusID says so with a signature, before they are written on it. It proves that this VerusID is there
 * and that somebody holds it: the node takes any i-address, and a mistyped one would give the VerusID to a stranger, or to nobody.
 *
 * Whether that VerusID can do it at all, which one that is revoked can't, says authorityFault in runner.ts.
 */
import { type GuestNetwork } from './form.js';

export interface AuthorityText {
  network: GuestNetwork;
  /** The VerusID that can be taken back, by i-address. */
  of: string;
  /** Who may take it back, and who signs. Never the same one: whoever has its key would have this right too. */
  by: string;
  /** Unix time in seconds. */
  ts: number;
}

export class AuthorityError extends Error {
  constructor(readonly code: 'AUTHORITY_VALUE' | 'AUTHORITY_TEXT') {
    super(code === 'AUTHORITY_VALUE' ? 'The right to take a VerusID back needs two different VerusIDs, by i-address, and a time.' : 'This isn\'t the text with which somebody takes the right to revoke and recover a VerusID.');
    this.name = 'AuthorityError';
  }
}

const SAYS = 'I take the right to revoke this VerusID and to recover it.';
const FORM = /^J41-AUTHORITY\|v:1\|Net:(verustest|verus)\|Of:(i[1-9A-HJ-NP-Za-km-z]{33})\|By:(i[1-9A-HJ-NP-Za-km-z]{33})\|Ts:([1-9]\d{0,11})\|(.*)$/;

function said(text: unknown): AuthorityText | null {
  const [, network, of, by, ts, sentence] = (typeof text === 'string' && FORM.exec(text)) || [];
  return sentence === SAYS && of !== by ? { network: network as GuestNetwork, of, by, ts: Number(ts) } : null;
}

export function buildAuthorityText(p: AuthorityText): string {
  const text = `J41-AUTHORITY|v:1|Net:${p.network}|Of:${p.of}|By:${p.by}|Ts:${p.ts}|${SAYS}`;
  if (!said(text)) throw new AuthorityError('AUTHORITY_VALUE');
  return text;
}

/** What such a text says. There is one way to write it. Who signed it is checked apart (authoritySigned). */
export function readAuthorityText(text: unknown): AuthorityText {
  const is = said(text);
  if (!is) throw new AuthorityError('AUTHORITY_TEXT');
  return is;
}
