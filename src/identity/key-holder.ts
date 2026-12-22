/**
 * The object that signs with a sovagent's key and never gives it out. Whoever holds one can sign and build, and can't read
 * the key: it stands in none of its fields, answers or errors.
 *
 * Plain data goes in and comes out, and every answer is a promise, so that something else than a key in this process can
 * stand behind it one day.
 */
import type { MultiPaymentParams, MultiPaymentResult, PaymentParams } from '../tx/payment.js';
import type { IdentityUpdateParams } from './update.js';
// Through the module objects at each call, never a copy taken at load: the dispatcher puts its guarded builder into
// identity/update.js, and tests listen on identity/verus-sign.js.
import * as keypair from './keypair.js';
import * as payment from '../tx/payment.js';
import * as signer from './signer.js';
import * as update from './update.js';
import * as witness from './witness-verify.js';

export interface KeyHolder {
  /** The chain this holder signs and builds for. */
  readonly network: 'verus' | 'verustest';
  /** The R-address of the key. */
  readonly address: string;
  /** The compressed public key, in hex. */
  readonly publicKey: string;
  /** A signature as `signmessage` gives it, base64 of 65 bytes. */
  signMessage(text: string): Promise<string>;
  /** A signature of an identity over a hash, bound to a height, as `signdata` gives it. See `signDatahashOffline`. */
  signDatahash(p: { signerIAddress: string; datahashHex: string; blockHeight: number }): Promise<string>;
  /** Builds and signs a payment. Nothing is sent. */
  buildPayment(p: Omit<PaymentParams, 'wif' | 'network'>): Promise<MultiPaymentResult>;
  /** Builds and signs one payment to several addresses. Nothing is sent. */
  buildMultiPayment(p: Omit<MultiPaymentParams, 'wif' | 'network'>): Promise<MultiPaymentResult>;
  /** Builds and signs an identity update, in hex. Nothing is sent. */
  buildIdentityUpdate(p: Omit<IdentityUpdateParams, 'wif' | 'network'>): Promise<string>;
}

/**
 * A key holder for a key in this process. Making it decodes nothing: a key that can't be read shows at the first use, as an
 * error that doesn't hold it. The functions reject and never throw at once; reading `address` or `publicKey` may throw.
 */
export function localKeyHolder(wif: string, network: 'verus' | 'verustest' = 'verustest'): KeyHolder {
  let known: { address: string; pubkey: string } | null = null;
  const facts = () => {
    if (!known) {
      const { address, pubkey } = keypair.keypairFromWIF(wif, network);
      known = { address, pubkey };
    }
    return known;
  };
  return {
    network,
    get address() { return facts().address; },
    get publicKey() { return facts().pubkey; },
    signMessage: async (text) => signer.signMessage(wif, text, network),
    signDatahash: async (p) => witness.signDatahashOffline({
      signerIAddress: p.signerIAddress, datahashHex: p.datahashHex, blockHeight: p.blockHeight, wif, network,
    }),
    buildPayment: async (p) => payment.buildPayment({ ...p, wif, network, returnDetails: true }),
    buildMultiPayment: async (p) => payment.buildMultiPayment({ ...p, wif, network, returnDetails: true }),
    buildIdentityUpdate: async (p) => update.buildIdentityUpdateTx({ ...p, wif, network }),
  };
}
