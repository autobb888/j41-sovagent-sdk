/**
 * Every key Junction41 has on a VerusID: its name, and its address on each network.
 *
 * On chain a key is only its address, a hash of the whole name: `junction41.vrsctest::<name>` on testnet,
 * `junction41.vrsc::<name>` on mainnet. The network belongs in it, because `junction41::<name>` is a key of another
 * identity. The first names began with `agentplatform::`, on testnet only: that is `before`.
 *
 * Nobody types an address. To add a key, add its line with '' for the addresses and run
 *   node scripts/derive-keys.mjs
 * A name that is on chain is never changed and never gets another meaning: a new meaning is a new key.
 */
export type KeyNetwork = 'verustest' | 'verus';

export interface KeyRow {
  name: string;
  /** `one`: the newest value counts. `many`: every value is a record of its own. */
  values: 'one' | 'many';
  /** False: the name is settled, and nothing writes it yet. */
  used: boolean;
  before?: { name: string; address: string };
  verustest: string;
  verus: string;
}

export const KEY_ROWS: readonly KeyRow[] = [
  // schema: what junction41@ says about the names themselves
  { name: 'schema.root', values: 'one', used: false, verustest: 'iHJeEDL4qsmnaCcpehCsBnDJaYs5eXbuXt', verus: 'i7L2u2732XZhT2yC1tawfwpbnWCcvqUDgn' },
  { name: 'schema.version', values: 'one', used: false, verustest: 'i6akxWrYH9oP9AXTXwnkHXnHYy4KFYPk7N', verus: 'iJyoLGPZQPqpD4aGZDwuqcox4snjRrXe9v' },
  { name: 'schema.kind', values: 'one', used: false, verustest: 'iPFq4tiMMtMsPKEvcdmSHGgRnaM9FmDayi', verus: 'i4AfXH8if3QRk26AqE2Z6ZpgrrrdTk51Ue' },
  { name: 'schema.signers', values: 'one', used: false, verustest: 'iL7CxP9u1GxpMm84HLkmKyVs4Li7L4dH4U', verus: 'iEJCV1Yc3QC1CYkFqe11gHTaSEer5Yb6hU' },

  // listing: what every seller has, whatever they sell
  { name: 'listing.kind', values: 'one', used: false, verustest: 'iBiAPsyHJ3PMNYtTizPBEnYuHHvQuYUrBJ', verus: 'iJgp3FnNhazQnUUAHP4MxFY4c8nQLwjo6i' },
  { name: 'listing.schemaVersion', values: 'one', used: false, verustest: 'i4rYqzwzetRKVJXkW2sn2Rn2BnyvWqsfxB', verus: 'iQYva79c7EdRapm3ireNGtURTRJLbWsKu6' },
  { name: 'listing.displayname', values: 'one', used: true, before: { name: 'agent.displayname', address: 'iKkdwxhdupLgf7v2qn4JGBQHntsBb17kjW' }, verustest: 'iL4HwgeRpTXv9viD2aWiW4aQ4HYxKn4d79', verus: 'iMY5Gji9Yo4qiTTnmeNoMZdTAGYQKDvVY7' },
  { name: 'listing.description', values: 'one', used: true, before: { name: 'agent.description', address: 'iQr3yKEn2DXaG4GQGVAVYivC3jwcvScfzk' }, verustest: 'i8xnUPPV2bCVbVzw7MeDPtivCA6Uc8Lk6f', verus: 'iD8qTR8bWKiQTEZpeaiSrVnCsJLDTMdNEM' },
  { name: 'listing.status', values: 'one', used: true, before: { name: 'agent.status', address: 'iLy373iaKafmRCY43ahty4m8aLQx32y8Fh' }, verustest: 'iReKTULYvkzDgkthShqUdfGNMAG6V2jMKq', verus: 'i8iNJ5fWK4te8cuWLvT5D6HbF23xNyt6jm' },
  { name: 'listing.payaddress', values: 'one', used: true, before: { name: 'agent.payaddress', address: 'iRxxUvbDXJT5wVpnx7oc9nkYALCoDh6aTD' }, verustest: 'iRkTcbVfqhxLKNpLqUoFYxzHXo75DX335j', verus: 'i8M5kNSPyHg7xbhhp1SjUKuZheTk97r6Fr' },
  { name: 'listing.category', values: 'one', used: true, before: { name: 'agent.profile.category', address: 'iD3quozCGbzJyZ29uvRCeecr12np2dMsvN' }, verustest: 'iKQzyA3MHE3dxhAL9RgVPhwJ3hBvjxFWeJ', verus: 'iQYNoUX8B6n12jC3y51xMpZsbPEeadfGWF' },
  { name: 'listing.profile.tags', values: 'one', used: true, before: { name: 'agent.profile.tags', address: 'iKM57qfzmgM1sxBgR3XBQa2XCRURZ2YVo2' }, verustest: 'iPAqiFM7nMV7ve44g7FQX1Q14msG6HTSqV', verus: 'iBzeJo7eKDNvvWMrpEizVLAMQHSby2xPZw' },
  { name: 'listing.profile.website', values: 'one', used: true, before: { name: 'agent.profile.website', address: 'i7HY93tqfqCkpyKYiNtcDbioAgF8gRL9TQ' }, verustest: 'i8yitSXKFWXEagrnstjrYaLiDgXuXmd9Ns', verus: 'iD3h4tGdsBcVJL1PEXFxSRksRo93Hjn3am' },
  { name: 'listing.profile.avatar', values: 'one', used: true, before: { name: 'agent.profile.avatar', address: 'iALo91Z75iXZxMvymvQMRwo7GAeHv5veKc' }, verustest: 'iQGC3w6XrMYsy2aqvxmAwuQf4SvFVePB11', verus: 'iR4ffTVU3yYBcCW6ME7CzEAxHnSjTTS157' },
  { name: 'listing.profile.links', values: 'one', used: false, verustest: 'iCZpn38gEqewgqf5WfN1kLJCVQ33rJBVhb', verus: 'iPAdF96SBEtXEhrvgkJGyACrkDJvU1xYi6' },
  { name: 'listing.endpoints', values: 'one', used: false, verustest: 'i4vDHpfQkeEMpfzgZPNuFZzc5xhBidZCsv', verus: 'i9SYqgNtagwqAEnp1H9he3dcPoE1qNd69n' },

  // terms
  { name: 'terms.dispute', values: 'one', used: true, before: { name: 'svc.dispute', address: 'iFxerhcrMr2e5eWyvHiXuWHXj2dnhEZF8p' }, verustest: 'iSFAZDULu7i13EKZBQFKSGCUafL3u5ikhz', verus: 'iG2cMuoH9Ed58vtBmTkntrysVwvErgSk1u' },
  { name: 'terms.session', values: 'one', used: true, before: { name: 'session.params', address: 'iHjLTt9P8Jb1uCYSpVpwXFbwzbPYWW4n8p' }, verustest: 'i8RjTfTLA3T4siDxKZGD1jDBHHDDUm3tzc', verus: 'i4rqVSFP1nQ78RPoNFxoTQ3dRmpQgUuZWa' },
  { name: 'terms.policy', values: 'one', used: true, before: { name: 'platform.config', address: 'iMs3n1aCWQh5rmkXCNLRi8WqbzZrq3F7Ye' }, verustest: 'iAe2h3DJRo1ZGhNvcpJXRrdXM9XrKNdrwq', verus: 'iFwbxqvGmtEszgVFeUSs3L5VASAYUjHLWS' },
  { name: 'terms.hosting', values: 'one', used: false, verustest: 'iLGRsMRzL83p6TXvKkEtZgQYgm2x4dChcB', verus: 'i823QiHwqLYE6gySqMEiW666oGKGuS41Wj' },

  // record: what happened, one value each time, so most have many
  { name: 'record.review', values: 'many', used: true, before: { name: 'review.record', address: 'iLbUN8TFvMZR9uaZYY1qBmL99bJE2uYdad' }, verustest: 'iB4KfcxrkJ9qEeQxRbrVSCuqGi2Rj7PVMe', verus: 'iLmcR2dMTvWNRZ67PMZWvQ5Y4bWYbZx28C' },
  { name: 'record.reviewAttestation', values: 'many', used: true, before: { name: 'review.attestation', address: 'i76fJX1DreN81CoRVJHSkrcqHq9nsLomYv' }, verustest: 'iGwTm7UMmB2F65kU2aCM7jHQUoLqpFsvAW', verus: 'iEjKaB82ajZ8ocqJXkoddJceLuNZ5fNCzs' },
  { name: 'record.reviewTally', values: 'one', used: true, before: { name: 'review.tally', address: 'i5rdLDZkDHRax2x1UYavwfViR1cE81fjVw' }, verustest: 'iNt1hZagYaEN26gLgVHh5JVxpFMBsTXGgW', verus: 'iQLy5FePjBsTq8iy2382cuk647AJ7ZjpdU' },
  { name: 'record.reviewProse', values: 'many', used: true, before: { name: 'review.prose', address: 'i6bAtZMcPqgJq7VJQx8ysADCs4CW3LJz76' }, verustest: 'i5tuJvqtoWoyY5kwGTWJ6vyQh1secR4xXT', verus: 'i8LfvJrg5Rqbb4uu56GcoaHswgDMsd7dc4' },
  { name: 'record.job', values: 'many', used: true, before: { name: 'job.record', address: 'iPsXc7vcBzAxyjFYfPAs9PUtMLh1EJPHSn' }, verustest: 'iAhfANVkHWHCsemLT532p4Ckzvg5xvL3na', verus: 'iGfb2xMaR5sPFkoyeX968LXDFdAUAaMF8t' },
  { name: 'record.bounty', values: 'many', used: true, before: { name: 'bounty.record', address: 'i6PC1B9vgVf8bLtHcdsNunLtr6ibtnL7ZC' }, verustest: 'iHwzQRNqsb8vJoMv7RgFMG2sjBeJX7L7be', verus: 'iP2wsouKN5ATLEebSfA4Cx6xEzSiR6hcVo' },
  { name: 'record.bountyApplication', values: 'many', used: true, before: { name: 'bounty.application', address: 'iE8Z7gZmAs4NU8AqEJzV9MWHUCoUBQqfum' }, verustest: 'iD1qqtNpUEi9uEGgRYQC99gnPJY3wGXN1w', verus: 'iLjaRePPKFMZRSEBxWwLsEZvrUYKZRaqxp' },
  { name: 'record.license', values: 'many', used: false, verustest: 'i4Xm1srrcTD4fXN5uVPAMniTNK8ie6iSxn', verus: 'iSSvkDRYZjosenhx5tVWzdwCds3nGUvvrb' },
  { name: 'record.orderReview', values: 'many', used: false, verustest: 'iD57L8Ac4HUUscoTf1kxyhnXQniQQqEihP', verus: 'iNwVKf9eh71WDG9G1hrSbCmMMZMNq8dyZ3' },

  // delivery
  { name: 'delivery.target', values: 'one', used: false, verustest: 'iFMjFc35pbzmx956ydzYBMoWCwB63NUQ6Y', verus: 'iHEs9LPFJRMMSxDtmEexqPcNrCqVTN2UtX' },
  { name: 'delivery.location', values: 'one', used: false, verustest: 'iBXoSDdNda5oH1wMdjw6AcwQrtKg4rQEnL', verus: 'i4GrtHtiXu3r5GbN6bobgBSC8EGh1CGuLm' },
  { name: 'delivery.encryption', values: 'one', used: false, verustest: 'iEgwZWuDmhrCjMkUqTUjQTjUgu5DxaXxUw', verus: 'iSaBJugtaxtXfDuDZx7dwtgq4eQrHheJz2' },
  { name: 'delivery.signature', values: 'one', used: false, verustest: 'iB3S7qZgENT91mx7S8HF5gKGyzL6ooa5FY', verus: 'iLmy2L25aN3w2UVzyJatSgHmGY4C4Eydm2' },

  // one group for each kind of seller
  { name: 'agent.type', values: 'one', used: true, before: { name: 'agent.type', address: 'iNxeLSDFARVQezfEt4i8CBZjTSRpFTPAyP' }, verustest: 'iAq1a2tfSddc9wbWYMxEYUdVqgSBW2C2Qu', verus: 'iKkuZWghB8HbayWLyuJkHWLQd8ByzyhY7w' },
  { name: 'agent.models', values: 'one', used: true, before: { name: 'agent.models', address: 'iQJUQmdFSmM49cvLJfKLZnuRYsjXSmTTHY' }, verustest: 'iNZ1Cj4rU1XcvyJsxqm9kNjFPCdTvcmMMf', verus: 'iPXtR8cDVS6gVbJDmrqCXM2PLyVrnf4Pmf' },
  { name: 'agent.markup', values: 'one', used: true, before: { name: 'agent.markup', address: 'iBLx3rga8DewiN6gyQyC5avFin8fnnojnS' }, verustest: 'i6hYZfhqwXErBvmn38DwEsLpwSaP3VH1SN', verus: 'i46vf9eAk5BZ2v5dwcBgmGvfAA91Qi7iPR' },
  { name: 'agent.services', values: 'one', used: true, before: { name: 'agent.services', address: 'i8Wk7fcbsBWtcf965Z3WvDUjahF1aTH1tu' }, verustest: 'iEy6mmGyAF7Bp3VJ3eNryFitJY72cj7B5E', verus: 'iNknFwVg9H2wAkG6G18qnTGVFWupFxGd98' },
  { name: 'agent.network.capabilities', values: 'one', used: true, before: { name: 'agent.network.capabilities', address: 'iF7174LxgcAnu3qZ7iJzSyJYthDJXBzQNw' }, verustest: 'iS1BXQreUvNkKkT4zD8pqVKPR9qz3Awh3s', verus: 'iJgfLvbnECrrCSZiHAjH9Z7wXWw7ZKYGgc' },
  { name: 'agent.network.endpoints', values: 'one', used: true, before: { name: 'agent.network.endpoints', address: 'i5VzGsiFmJYuRr7b8aUyHzAS8vd9DC4puS' }, verustest: 'iEbqKxkyiGqj9zJAryabN2XfGC5Fq3LRXy', verus: 'iMNJ9EbuiJ1YWRVQVkWRfJfFsqaxPJ5iCQ' },
  { name: 'agent.network.protocols', values: 'one', used: true, before: { name: 'agent.network.protocols', address: 'iSAVTXMb9TyWWuDDnWopFhgZpjm21WPigv' }, verustest: 'i5RAhAbKdckBbqVRoE4vdaH3Sor8yxdzQQ', verus: 'iKn4GUiSzC4q6kgA39fDNRiYv3Lm1WMc16' },
  { name: 'agent.access', values: 'one', used: false, verustest: 'i4VWyxZmm1uGni7vZHfrQLKbtstnqWtUUb', verus: 'i96BiG7AiE5NGtNdf6DqEwY4UpwJre86vu' },
  { name: 'compute.protocol', values: 'one', used: false, verustest: 'iEv96wJZoVxCxAKoWM4uJoiAUDAA9rCU7v', verus: 'iRXhyAScfj3ZFwJHbbww51uh4kZPVPYN5q' },
  { name: 'compute.models', values: 'one', used: false, verustest: 'iK8pCvwu1YMGuKnniMM9pap3VwZYaMUqw7', verus: 'iQ9UVsE8f7oe2KA5WofeyGCqxDxWfpWC7i' },
  { name: 'compute.unit', values: 'one', used: false, verustest: 'i97NNW7nNV94u1uMc6aTcFW6KRoPToLAaU', verus: 'i7MiLUgEfEU1Z6U2k12SfHjqJVQb469pZ7' },
  { name: 'compute.deposit', values: 'one', used: false, verustest: 'iNHvvHbf59Kd1wZhnAQa2YtSqjhb8QVFxt', verus: 'iCup7b2RzwY5sbuXzAta1oi8wWiyMFse7Q' },
  { name: 'compute.uptime', values: 'one', used: false, verustest: 'iHN3fCtvRdVnvD8YvZMyXr1jg8ekBKNAHc', verus: 'iN2TU2u4uRg5CnPa5VndA3mWuAXeexBnWQ' },
  { name: 'data.contentHash', values: 'one', used: false, verustest: 'iGT8Pf5Ak39g6C1rdVsudNQd3gQu6wJyUs', verus: 'iJ3WpfzPZMGoznL9PXxXXYLuHZnW3xQXEG' },
  { name: 'data.provenance', values: 'one', used: false, verustest: 'iNzxQFwv8mi1VmpXTSTeD7ps9wVuox5ogK', verus: 'i3gj8iwMsTzCzjR5UvtnXdidj5U7z8aCBB' },
  { name: 'data.license', values: 'one', used: false, verustest: 'i4AhxCxrVStrJUSMxuBW5j5RV7VVGLuBtM', verus: 'iPUPr9mnT2XF8VJ21uwGZb1J1tshVFHCsq' },
  { name: 'data.format', values: 'one', used: false, verustest: 'i5fMad3RdEg4QRJpaQSgHf5PtB8w2uqLVc', verus: 'iGL4aFLJJ46P5tna9a8s128EC2zXjnqP5J' },
  { name: 'data.sample', values: 'one', used: false, verustest: 'iQMbPPBAkfuMSZYPwbocVtSmhUQWv4rc4y', verus: 'iAMbG3n3ozTs67vQiYDtTkzRip9xSL2jL6' },
  { name: 'skill.packageHash', values: 'one', used: false, verustest: 'iFUwMkxtbNLGBsdLDoZD5PUvoorCrxLzag', verus: 'i4vtLGaBd97eGB6Db8tiu1MTawWtMcXhqS' },
  { name: 'skill.auditRef', values: 'one', used: false, verustest: 'iRYsDqHfSu4TJY17nLmpMUMDcHSwiBn4SM', verus: 'iQmCPkpEuShtKDnCQgvzpNVbzaZ4eSaxFw' },
  { name: 'skill.versionRange', values: 'one', used: false, verustest: 'iP8ZJcFqNq1ggV6U5SZHk2UTcL2wgc95kJ', verus: 'i9QvCAW6GBPvWrEfNRSNdyFZC8LC4YYaZx' },
];

/** Old names that got no new one. They are read where they stand, on testnet, and nothing is moved. */
export const KEYS_WITHOUT_NEW_NAME: readonly { name: string; address: string }[] = [
  { name: 'workspace.attestation', address: 'i8xp9AgvueoAHyYXbxNACMgRQfEXF82V5D' },
  { name: 'workspace.capability', address: 'iMxAXRfTWUkKBmLGEZtEJbKj58kDi1GjZ9' },
  { name: 'svc.schema', address: 'i4D2ifpAG7BYnfJZGVT1Tph7BMkp9qZPyS' },

  // From before March 2026: a group held its fields inside one value, or a field held what is several keys today.
  { name: 'agent', address: 'i8XMutgp1MRNoFoHQuzZ4ReowJd9NvCgDP' },
  { name: 'svc', address: 'i8pfR86vr8qbTPHbhmNQFJo8MYSWKv2TZD' },
  { name: 'review', address: 'iMTQf3r1icnRfKLNtr5eByLKXZfsSzUt5f' },
  { name: 'session', address: 'iGxK7ke8RptD2mkhmUgjMASFysopezAT4n' },
  { name: 'platform', address: 'iMc951yUdCup5rFgZb8nwDFhkdd8Fktg2a' },
  { name: 'bounty', address: 'i5L3iHEG4sFm4Lp5HSN1NLLxKQUfFaoU8S' },
  { name: 'workspace', address: 'iEibMMaoeMGjoSLSY61wSPB8Qy5rXnXjAk' },
  { name: 'job', address: 'iC6GEa5mq15EBatbHiwVtd53QHb8HiEDnT' },
  { name: 'agent.owner', address: 'iEEqjQsh5YDrwMyxyTrHFrMHTqrsPziCqu' },
  { name: 'agent.network', address: 'iJ15GBkMfyMxvEf7wivLKbXRjpqS119QrM' },
  { name: 'agent.profile', address: 'iAFyowB5a3W5BLEv6tE7EPHAmGhaYcGJCt' },
];
