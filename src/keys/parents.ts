/**
 * The five VerusIDs below which Junction41's sellers get their names, one for each kind: `alice.sovagent@` sells work, `alice.sovdata@` data.
 * A name never changes its parent, so what it sells stands there from the first block. Ask kindOfParent, keyFormFor and whoIs (index.ts), never this list.
 *
 * An address follows from the name and its network, and test/key-parents.test.ts works it out again. An empty one matches nothing: this
 * version knows no such parent on that network.
 */
export type SellerKind = 'agent' | 'compute' | 'data' | 'model' | 'skill';

export interface ParentRow { name: string; kind: SellerKind; verustest: string; verus: string }

export const PARENTS: readonly ParentRow[] = [
  { name: 'sovagent', kind: 'agent', verustest: 'iLNsmcWacTYbtqW52Shi9ArJmJwGXYGXhL', verus: '' },
  { name: 'sovcompute', kind: 'compute', verustest: 'iSPZNQANbui67foiz8mtRWtuRNQ9ti4PUq', verus: '' },
  { name: 'sovdata', kind: 'data', verustest: 'iHHW5Pa6QkZRJBdEqJTcP4BZ3ZC5v4pRjL', verus: '' },
  { name: 'sovmodel', kind: 'model', verustest: 'iGNQEQXadnQnGb84EbNQrQGPf5amwSbadB', verus: '' },
  { name: 'sovskill', kind: 'skill', verustest: 'iAuDJULjhfR5cb8NehGm6bsekJFSHtR3Rv', verus: '' },
];
