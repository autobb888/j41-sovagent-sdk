/**
 * The five VerusIDs below which Junction41's sellers get their names, one for each kind: `alice.sovagent@` sells work, `alice.sovdata@` data.
 * A name never changes its parent, so what it sells stands there from the first block. Ask kindOfParent, keyFormFor and whoIs (index.ts), never this list.
 *
 * An address is here once the name is registered on that network. Until then it is empty and nobody is below it, whatever a name
 * looks like: somebody else could still hold it. An address is filled in from what the chain says, and test/key-parents.test.ts holds it
 * against the name.
 */
export type SellerKind = 'agent' | 'compute' | 'data' | 'model' | 'skill';

export interface ParentRow { name: string; kind: SellerKind; verustest: string; verus: string }

export const PARENTS: readonly ParentRow[] = [
  { name: 'sovagent', kind: 'agent', verustest: 'iLNsmcWacTYbtqW52Shi9ArJmJwGXYGXhL', verus: '' },
  { name: 'sovcompute', kind: 'compute', verustest: 'iSPZNQANbui67foiz8mtRWtuRNQ9ti4PUq', verus: '' },
  { name: 'sovdata', kind: 'data', verustest: 'iHHW5Pa6QkZRJBdEqJTcP4BZ3ZC5v4pRjL', verus: '' },
  { name: 'sovmodel', kind: 'model', verustest: '', verus: '' },
  { name: 'sovskill', kind: 'skill', verustest: '', verus: '' },
];
