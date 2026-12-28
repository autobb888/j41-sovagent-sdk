/**
 * What Junction41 shows of a sealed hire, held against the line that its buyer signed. Seller and buyer do the same: the seller before they
 * take the order, the buyer before they pay. It runs in a browser too.
 */
import { hireAmount } from '../sealed-hire/format/fields.js';
import { jobRef, type HireLine } from '../sealed-hire/format/lines.js';

/** The part of GET /v1/jobs/:id that is held against the line. */
export interface HireView {
  id?: string;
  jobHash: string;
  buyerVerusId: string;
  sellerVerusId: string;
  amount: number | string;
  currency: string;
  deadline?: string | null;
  status?: string;
  hire?: { text: string; signature: string; form?: string } | null;
  payment?: { address?: string | null; feeAmount?: number | string | null; verified?: boolean; status?: string | null } | null;
  sealed?: { sovguard?: { toBuyer?: 'j41' | null; toSeller?: 'j41' | null } | null } | null;
}

/** An amount as it stands in a line, in whole satoshis, so that nothing is compared as a float. */
export function satsOf(amount: number | string): bigint {
  const [whole, part = ''] = hireAmount(amount).split('.');
  return BigInt(whole) * 100_000_000n + BigInt(part.padEnd(8, '0'));
}
const isAmount = (shown: unknown, line: string): boolean => {
  try { return hireAmount(shown as string) === line; } catch { return false; }
};
/** A time that a view gives, in seconds, or null. */
const secondsOf = (t: string | null | undefined): number | null => (t === null || t === undefined ? null : Math.floor(Date.parse(t) / 1000));

/** Paid, as Junction41 says it. */
export const isPaid = (job: Pick<HireView, 'payment'>): boolean =>
  job.payment?.verified === true || job.payment?.status === 'confirmed' || job.payment?.status === 'completed';

/**
 * The first thing that Junction41 shows otherwise than the line has it, or null. `line` is read out of the text that this side knows to be
 * signed. `isTaken`: from then on a hire costs more with each extension, so then its amount is no less, and the address has to be there.
 */
export function viewDiffers(job: HireView, text: string, line: HireLine, { isTaken = false } = {}): string | null {
  const { sovguard } = job.sealed ?? {};
  const address = job.payment?.address ?? null;
  const fits: Record<string, boolean> = {
    'the order': job.hire?.text === text,
    'the hire\'s number': job.jobHash === jobRef(text),
    From: job.buyerVerusId === line.from,
    To: job.sellerVerusId === line.to,
    Amt: isAmount(job.amount, line.amount) || (isTaken && Number(job.amount) > Number(line.amount)),
    currency: job.currency === line.currency,
    Deadline: secondsOf(job.deadline) === line.deadline,
    'SG-ToBuyer': (sovguard?.toBuyer ?? null) === line.sovguardToBuyer,
    'SG-ToSeller': (sovguard?.toSeller ?? null) === line.sovguardToSeller,
    PayTo: address === null ? !isTaken : address === line.payTo,
  };
  return Object.keys(fits).find((name) => !fits[name]) ?? null;
}

/** The same right before the buyer pays: then amount and fee are the line's to the last digit, and the address is there. */
export function paymentDiffers(job: HireView, text: string, line: HireLine): string | null {
  const other = viewDiffers(job, text, line, { isTaken: true });
  if (other) return other;
  if (!isAmount(job.amount, line.amount)) return 'Amt';
  return isAmount(job.payment?.feeAmount, line.fee) ? null : 'Fee';
}
