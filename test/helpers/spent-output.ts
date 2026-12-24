/** An identity update starts from the output that it spends, so an answer of Junction41 in a test needs one that holds what it says. */
import { IdentityScript } from 'verus-typescript-primitives';
import { identityWith } from '../../src/identity/update';

/** The same answer, with the output that holds its identity. It changes what it is given. */
export function withOutput<T extends { identity: any; prevOutput: { scriptHex: string } }>(identityData: T): T {
  const identity = identityWith(identityData.identity, identityData.identity.contentmultimap ?? {});
  identityData.prevOutput.scriptHex = IdentityScript.fromIdentity(identity).toBuffer().toString('hex');
  return identityData;
}
