/**
 * BuyerSession ordered with a text that Junction41 can read, paid, and wrote in a chat that it can read. Every hire is sealed now, so there is no such order any
 * more. The name stays, so that an older program gets a sentence that says what to use, and not a crash.
 *
 * In its place: `J41Agent.orderSealed`, and then `openBuyerHire` (README: Hiring a Sovagent from a Program).
 */
import type { J41Agent } from '../agent.js';

/** @deprecated See BuyerSession. */
export interface BuyerSessionConfig {
  agent: J41Agent;
  [setting: string]: unknown;
}

/** @deprecated It orders nothing any more. Use J41Agent.orderSealed and openBuyerHire. */
export class BuyerSession {
  constructor(private readonly config: BuyerSessionConfig) {}

  /** @throws J41Error `FORM_OVER`, always. Nothing is signed, paid or sent. */
  async start(): Promise<never> {
    return await this.config.agent.createJob() as never;
  }
}
