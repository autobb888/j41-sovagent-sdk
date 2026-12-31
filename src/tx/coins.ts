/**
 * Which outputs a transaction of ours may spend.
 *
 * On a Verus chain one output can hold the chain's coin and other currencies at once; a wallet makes such change for whoever sends a part of another
 * currency. A transaction has to write out every currency that goes into it, and what is built here writes only the coin. So it spends only outputs that
 * can hold nothing else. Their script says so, and nobody can say a wrong one: a signature covers it, and the node refuses it where the chain has another.
 */
import type { Utxo } from '../client/index.js';

/** The scripts that can hold the coin and nothing else: of a public key, of its address, and of a VerusID (buildP2IDScript). */
const PLAIN = /^(?:21[0-9a-f]{66}ac|76a914[0-9a-f]{40}88ac|050403000000cc1b04030001011504[0-9a-f]{40}75)$/i;

/** An output that a payment can spend without losing anything. Where the script isn't given, it is signed as a plain one, and the node refuses it if it isn't. */
export const isPlainCoin = (coin: Pick<Utxo, 'script' | 'otherCurrencies'>): boolean =>
  !coin.otherCurrencies?.length && (!coin.script || PLAIN.test(coin.script));

/** What a payment leaves where it is: so many outputs, how much of the chain's coin is in them, and what else, as far as Junction41 says it. */
export interface CoinsLeftAlone {
  count: number;
  satoshis: number;
  currencies: Array<{ id: string; name: string; amount: number }>;
}

/** Those of these outputs that no payment takes (isPlainCoin), summed up. One with nothing in it, such as a VerusID itself, isn't counted. */
export function coinsLeftAlone(coins: readonly Utxo[] | null | undefined): CoinsLeftAlone {
  const left = (coins ?? []).filter((c) => !isPlainCoin(c) && (c.satoshis > 0 || c.otherCurrencies?.length));
  const currencies = new Map<string, CoinsLeftAlone['currencies'][number]>();
  for (const other of left.flatMap((c) => c.otherCurrencies ?? [])) {
    const { id, name, amount } = other ?? {};
    if (typeof id !== 'string' || typeof name !== 'string' || typeof amount !== 'number') continue;
    currencies.set(id, { id, name, amount: Math.round(((currencies.get(id)?.amount ?? 0) + amount) * 1e8) / 1e8 });
  }
  return { count: left.length, satoshis: left.reduce((sum, c) => sum + c.satoshis, 0), currencies: [...currencies.values()] };
}

/** "2 outputs that hold another currency too (10 bridge)" */
function inWords({ count, currencies }: CoinsLeftAlone): string {
  const holds = currencies.length ? (count === 1 ? 'holds' : 'hold') : 'may hold';
  return `${count} output${count === 1 ? '' : 's'} that ${holds} another currency too${currencies.length ? ` (${currencies.map((c) => `${c.amount} ${c.name}`).join(', ')})` : ''}`;
}

/**
 * An error of a payment or a write that found too few plain outputs. Where others lie there, it says how much is in them, and has the code
 * COINS_HOLD_MORE. Whoever builds sees only the coins that were given to it: whether others wait for a block, `whyTooFew` finds out (tx/waiting.ts).
 * For that are `need` and `have`, in satoshis, and `ifNone`: the message where none wait, if that is another one.
 */
export function tooFewCoins(message: string, coins: readonly Utxo[], { ifNone, ...sums }: { need: number; have: number; ifNone?: string }): Error {
  const left = coinsLeftAlone(coins);
  const [them, they] = left.count === 1 ? ['it', 'it is safe where it is'] : ['them', 'they are safe where they are'];
  const say = (text: string) => (left.satoshis <= 0 ? text : `${text.replace(/\.$/, '')}. Another ${left.satoshis} satoshis lie in ${inWords(left)}. A payment would lose that currency, so none takes ${them}, and ${they}. `
    + 'Nothing was signed. A Verus wallet that sends all of the other currency away gets the coin back alone.');
  return Object.assign(new Error(say(message)), left.satoshis > 0 && { code: 'COINS_HOLD_MORE' }, sums, ifNone && { ifNone: say(ifNone) });
}

/** The outputs that a payment has to spend one of are unspent, and hold another currency too. Not COIN_NOT_SPENDABLE, which says that they are most likely spent. */
export const mustNotSpend = (coins: readonly Utxo[]): Error => Object.assign(new Error(`This payment has to spend ${inWords(coinsLeftAlone(coins))}, and would lose that currency. Nothing was signed.`), { code: 'COIN_NOT_PLAIN' });

/**
 * Plain outputs for so many satoshis, the largest first, so that they are few.
 * @throws Error 'Insufficient funds: …' (tooFewCoins)
 */
export function takeCoins(coins: readonly Utxo[], satoshis: number, first?: Utxo): { selected: Utxo[]; total: number } {
  const sorted = coins.filter((c) => isPlainCoin(c) && c !== first).sort((a, b) => b.satoshis - a.satoshis);
  const selected: Utxo[] = [];
  let total = 0;
  for (const coin of first ? [first, ...sorted] : sorted) {
    selected.push(coin);
    total += coin.satoshis;
    if (total >= satoshis) break;
  }
  if (total < satoshis) throw tooFewCoins(`Insufficient funds: need ${satoshis} satoshis, have ${total}`, coins, { need: satoshis, have: total });
  return { selected, total };
}
