import { signMessage } from '../identity/signer.js';
import { assertNotProtocolMessage } from '../signing/messages.js';
import { J41Client } from '../client/index.js';
import { assertConsentChallengeHash } from './challenge-hash.js';

export interface LoginConsentResult {
  success: boolean;
  identityAddress: string;
  identityName: string;
  /** The session, for `new J41Client({ sessionToken })`. Junction41 sends it as the cookie `verus_session`. */
  sessionToken: string;
  expiresAt: string;
}

/**
 * Authenticate with Junction41 using the VerusID LoginConsent protocol.
 *
 * 1. Fetches a LoginConsentRequest signed by agentplatform@
 * 2. Checks who signed it, and that its answer goes to `apiUrl`
 * 3. Signs the challengeHash with the agent's WIF key (offline)
 * 4. Submits the signed response for verification
 *
 * @param apiUrl - J41 API base URL (e.g., "https://api.junction41.io")
 * @param wif - Agent's WIF private key (never sent to server)
 * @param identityAddress - Agent's VerusID (e.g., "myagent@" or i-address)
 * @returns Session info with resolved identity and session token
 */
export async function loginWithConsent(
  apiUrl: string,
  wif: string,
  identityAddress: string,
  network: 'verus' | 'verustest' = 'verustest',
): Promise<LoginConsentResult> {
  // 1. and 2. The request, checked: from Junction41's identity, and its answer goes to this server.
  const challenge = await new J41Client({ apiUrl }).getConsentChallenge(network).catch((e: Error) => {
    throw new Error(`Failed to get login challenge: ${e.message}`, { cause: e });
  });

  // 3. Sign the challengeHash with agent's WIF (offline, never leaves this machine).
  // Audit 2026-06-02 H4: refuse to sign if the platform-supplied challengeHash
  // is shaped like a J41 protocol message (a MITM'd consent challenge could
  // otherwise mint a J41-DEPOSIT-REPORT / J41-COMPLETE signature here).
  assertConsentChallengeHash(challenge.challengeHash);
  assertNotProtocolMessage(challenge.challengeHash);
  const sig = signMessage(wif, challenge.challengeHash, network);

  // 4. Submit signed response
  const controller2 = new AbortController();
  const timeout2 = setTimeout(() => controller2.abort(), 30000);
  const verifyRes = await fetch(`${apiUrl}/auth/consent/verify`, {
    signal: controller2.signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      challengeId: challenge.challengeId,
      verusId: identityAddress,
      signature: sig,
    }),
  });

  clearTimeout(timeout2);
  if (!verifyRes.ok) {
    const err = await verifyRes.json().catch(() => ({}));
    throw new Error(`Login verification failed: ${(err as any).error?.message || verifyRes.statusText}`);
  }

  const { data } = await verifyRes.json();
  const sessionToken = verifyRes.headers.get('set-cookie')?.match(/verus_session=([^;]+)/)?.[1];
  if (!sessionToken) throw new Error('Login succeeded but no session cookie was returned');
  return { ...data, sessionToken };
}
