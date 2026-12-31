/**
 * Why there are too few coins for what is to be sent: there are none, or they wait for a block. An update and a payment spend whole coins, and what comes
 * back of them can be spent once a block has it, so whoever has one coin has none for a minute or two.
 */
import type { J41Client, Utxo } from '../client/index.js';
import { IdentityWriteError } from '../identity/carried.js';

/** Whoever holds the key builds, and each says it in words of its own (KeyHolder). */
const TOO_FEW = /^(?:No spendable |No UTXOs |Insufficient funds)/;
const isTooFew = (e: unknown): e is TooFew => e instanceof Error && TOO_FEW.test(e.message) && [undefined, 'COINS_HOLD_MORE'].includes((e as TooFew).code);
/** What tooFewCoins makes. Of another builder it has only the message. */
type TooFew = Error & { code?: string; need?: number; have?: number; ifNone?: string };

/**
 * Satoshis that a transaction without a block is spending. Junction41's list has only what can be spent, and its balance counts such a coin until the block.
 * What somebody else has just sent is in neither. At which of the account's two addresses they wait, nobody says: where it is the other one, the next try says
 * what is missing. Null: Junction41 doesn't say it.
 */
async function waitingIn(client: Pick<J41Client, 'getBalance'>, coins: readonly Utxo[]): Promise<number | null> {
  const satoshis = await client.getBalance().then((all) => all.balances[0].satoshis, () => null).catch(() => null);
  return Number.isSafeInteger(satoshis) ? Math.max(0, satoshis! - coins.reduce((sum, coin) => sum + coin.satoshis, 0)) : null;
}

/** `e`, or in its place what holds where it is about too few coins. `coins`: all that Junction41 lists as spendable. `not`: what didn't happen. */
export async function whyTooFew(client: Pick<J41Client, 'getBalance'>, coins: readonly Utxo[], e: unknown, not: 'written' | 'sent'): Promise<unknown> {
  if (!isTooFew(e)) return e;
  const waiting = await waitingIn(client, coins), { need, have = 0, ifNone } = e;
  if (waiting === null) {
    if (e.message.startsWith('Insufficient funds')) e.message = `${e.message.replace(/\.$/, '')}. Coins that wait for a block aren't counted.`;
    return e;
  }
  // How much of them comes back, nobody says. Where even all of it would be too little, waiting doesn't help.
  if (waiting > 0 && !(need !== undefined && have + waiting < need)) {
    const which = have > 0 ? `Some of your coins are waiting for the next block, and the others are too few: ${need} satoshis are needed, and ${have} can be spent now.` : 'Your coins are waiting for the next block.';
    const message = `${which} Try again in a minute or two. Nothing was ${not}.`;
    return not === 'written' ? new IdentityWriteError('COINS_WAIT_FOR_BLOCK', message) : Object.assign(new Error(message), { code: 'COINS_WAIT_FOR_BLOCK' });
  }
  if (ifNone) e.message = ifNone;
  return e;
}

/** What `build` gives. Only where it finds too few coins, Junction41 is asked why. */
export async function orWhyTooFew<T>(client: Pick<J41Client, 'getBalance'>, coins: readonly Utxo[], not: 'written' | 'sent', build: () => Promise<T>): Promise<T> {
  try { return await build(); } catch (e) { throw await whyTooFew(client, coins, e, not); }
}
