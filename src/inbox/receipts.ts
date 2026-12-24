/**
 * Is the receipt of a hire (its job record) on chain already?
 *
 * All job records of an identity stand under one key, and each update of the identity replaces what is there. So its content has the
 * newest receipt only, and an older one stands in its history. Whoever looks at the content alone writes the older one again when it
 * comes again, and pays for it again.
 *
 * A receipt is known by its `jobHash`. It may come again with a newer signature of Junction41: that is the same receipt.
 */
import type { J41Client, RawIdentityData } from '../client/index.js';
import { decodeRecordValue, extractVdxfHistory, type IdentityHistorySnapshot } from '../identity/history.js';
import { keyAddress, type KeyNetwork } from '../keys/index.js';
import { errMsg } from './vdxf-gate.js';

/** The longest wait for the history, with all repeats of the question. */
const LOOK_MS = 15_000;
/** A block comes about every minute. Twice as many as that, and these on top, so that no receipt lies before the first block asked for. */
const SPARE_BLOCKS = 1_000;

/** What is known of one receipt. `unchecked`: nobody could look, and why. */
export interface ReceiptLook { isOnChain: boolean; unchecked: string | null }

interface Receipt { jobHash: string | null; isWitnessed: boolean; endedAt: number }

function readReceipt(value: unknown): Receipt {
  const record = decodeRecordValue(value) ?? {};
  const witness = record.witness as { signature?: unknown } | null | undefined;
  return {
    jobHash: typeof record.jobHash === 'string' ? record.jobHash : null,
    isWitnessed: typeof witness === 'object' && witness !== null && typeof witness.signature === 'string',
    endedAt: typeof record.completedAt === 'string' ? Date.parse(record.completedAt) : NaN,
  };
}

/** The first block that can have it: a receipt is written after the end of its hire. 0 when it doesn't say when that was. */
function firstBlockFor({ endedAt }: Receipt, tip: number): number {
  const minutes = (Date.now() - endedAt) / 60_000;
  return minutes >= 0 ? Math.max(0, Math.floor(tip - 2 * minutes - SPARE_BLOCKS)) : 0;
}

/**
 * Looks for the receipt of each entry (`additions` from buildInboxVdxfAdditions) in the identity as it is now, and for those that
 * aren't there once in its history. It never throws, and waits 15 seconds at most: who gets no answer writes as if nothing were there, and says so.
 */
export async function lookForReceipts(
  client: Pick<J41Client, 'getChainInfo' | 'getIdentityHistory'>,
  identityData: RawIdentityData,
  network: KeyNetwork,
  entries: Array<Record<string, unknown[]>>,
): Promise<ReceiptLook[]> {
  const receipts = entries.map((additions) => {
    const values = Object.values(additions).flat();
    return readReceipt(values.length === 1 ? values[0] : null);
  });
  const standsIn = (snapshots: IdentityHistorySnapshot[]) => {
    const there = extractVdxfHistory(snapshots, keyAddress('record.job', network), network).map((e) => readReceipt(e.value));
    return (r: Receipt) => there.some((t) => t.jobHash === r.jobHash && (t.isWitnessed || !r.isWitnessed));
  };

  const isThereNow = standsIn([{ identity: identityData.identity }]);
  const looks = receipts.map((r): ReceiptLook => (r.jobHash
    ? { isOnChain: isThereNow(r), unchecked: null }
    : { isOnChain: false, unchecked: 'the entry does not hold one receipt that names its hire' }));
  const open = receipts.map((_, i) => i).filter((i) => !looks[i].isOnChain && looks[i].unchecked === null);
  if (open.length === 0) return looks;

  try {
    const { blockHeight } = await client.getChainInfo();
    const { data } = await client.getIdentityHistory({ heightStart: Math.min(...open.map((i) => firstBlockFor(receipts[i], blockHeight))) }, { deadlineMs: LOOK_MS });
    if (!Array.isArray(data?.history)) throw new Error('the history came in another form');
    const wasThere = standsIn(data.history as IdentityHistorySnapshot[]);
    for (const i of open) looks[i].isOnChain = wasThere(receipts[i]);
  } catch (e) {
    for (const i of open) looks[i].unchecked = errMsg(e);
  }
  return looks;
}
