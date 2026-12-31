/**
 * Every key Junction41 has on a VerusID: its name, and its address on each network.
 *
 * On chain a key is only its address, a hash of the whole name: `agentplatform.vrsctest::<name>` on testnet,
 * `junction41.vrsc::<name>` on mainnet. The network belongs in it: without it the key is another one, and belongs to
 * another identity. The first names were such ones, `agentplatform::<name>`, on testnet only: they stand in `before`.
 *
 * Nobody types an address. To add a key, add its line with '' for the addresses and run
 *   node scripts/derive-keys.mjs
 * A name that is on chain is never changed and never gets another meaning: a new meaning is a new key.
 */
export type KeyNetwork = 'verustest' | 'verus';

/**
 * The VerusID that owns the names, on each network. To give them to another one, put the name that every row has now in
 * front in its `before`, change the owner here, and run the script.
 */
export const KEY_OWNER = { verustest: 'agentplatform', verus: 'junction41' } as const;

/** A name from earlier, whole, with its address. */
export interface OldKey { name: string; address: string }

export interface KeyRow {
  name: string;
  /**
   * `one`: the present state counts, so every update writes it again (keysToRepeat). Only `listing.since` counts from its first
   * write until a newer one, also where a later update left it out. `many`: every value is a record of its own. `each`: every value
   * has an `id`, and the newest of each `id` counts. So `many`, `each` and `listing.since` are read over the whole history
   * (`getidentitycontent`), and an update writes only what is new there: a value written again counts as new.
   *
   * A key can be taken out of service (`vrsc::identity.multimapremove`): then that answer leaves it out, though it stays on the chain. For
   * `record.*` this counts for nothing, so whoever reads those asks with `keepdeleted`, or reads every state of the identity (extractVdxfHistory).
   * `keepdeleted` works only with a `vdxfkey`, and that is no filter: the answer has all keys of each update that holds this one. So ask once for
   * each address, and take only that key from each answer.
   */
  values: 'one' | 'many' | 'each';
  /** False: the name is settled, and nothing writes it yet. */
  used: boolean;
  /**
   * Only on a name that nothing uses, and such a name isn't in the list on the owner's VerusID. `dropped`: no program wrote it and
   * none will. Its line stays here, so that nobody gives the name another meaning. `waits`: it is planned, but its form isn't settled.
   */
  state?: 'dropped' | 'waits';
  /**
   * Never written on a name below one of the five parents (parents.ts): what it said is said by an offer there, or by nobody. On every
   * other name it is read and written as before. Ask neverOnNewName.
   */
  onlyBefore?: true;
  /** The names it had before, on testnet, the newest first. */
  before?: readonly OldKey[];
  verustest: string;
  verus: string;
}

/** The mark under `listing.sealkeys`, and the word in a seller's sealing key at Junction41: their program takes sealed hires. */
export const TAKES_SEALED_HIRES = 'hires-v2';

export const KEY_ROWS: readonly KeyRow[] = [
  // schema: what the owner of the names says about them
  { name: 'schema.root', values: 'one', used: false, state: 'dropped', verustest: 'i4PXZHCGoUTNGxM28JDbCF95eHLmSMF5DT', verus: 'i7L2u2732XZhT2yC1tawfwpbnWCcvqUDgn' },
  { name: 'schema.version', values: 'one', used: false, state: 'dropped', verustest: 'iQNpamXm3xuE4oE1LetLBQnrNBigA1RMN5', verus: 'iJyoLGPZQPqpD4aGZDwuqcox4snjRrXe9v' },
  { name: 'schema.kind', values: 'one', used: false, state: 'dropped', verustest: 'iHfvD6nb8ihHR5XVpNsMGdo5b4QByWcbtY', verus: 'i4AfXH8if3QRk26AqE2Z6ZpgrrrdTk51Ue' },
  { name: 'schema.signers', values: 'one', used: false, state: 'dropped', verustest: 'i6jVbjkMowtbZjoXN5Fo4YuJzxH2RYCCKG', verus: 'iEJCV1Yc3QC1CYkFqe11gHTaSEer5Yb6hU' },
  { name: 'schema.rules', values: 'many', used: true, verustest: 'iMLqcocA3jupbijGSGts7nT51WFLrHsDbv', verus: 'iDg2JSJY7jNPXwAynCaT8UWzU24mhTZ1WA' },

  // account: what every account can have, whether it sells or not
  { name: 'account.page', values: 'many', used: true, verustest: 'i8qgZQsRwbjijEHkyJgF5iqC3b7EG1KyHQ', verus: 'iGFaAthePXXg8Q5exC7mmLX6dZmeXMKimd' },
  { name: 'account.sovguard', values: 'one', used: true, verustest: 'iLwhFdj2CNzi3AkDGHUszJQjh5vYeBGxgF', verus: 'iPoQX3WKZNLHTW183jy9EVN8Qx8p8fdF3p' },
  { name: 'account.plan', values: 'many', used: false, state: 'waits', verustest: 'iDddwn4m9fTd5CGEiTSrim4rvP87N5DruN', verus: 'iHb785hkmqBx1tzRBP2HCTahmpnQKQDfrr' },

  // listing: what every seller has, whatever they sell
  { name: 'listing.kind', values: 'one', used: true, verustest: 'iFG74PPUGNpq695hXXHJi6coBrE26myWim', verus: 'iJgp3FnNhazQnUUAHP4MxFY4c8nQLwjo6i' },
  { name: 'listing.schemaVersion', values: 'one', used: false, state: 'dropped', verustest: 'i8qRdrx9MeQU4i3aqmpXYbz85hsaji3x3g', verus: 'iQYva79c7EdRapm3ireNGtURTRJLbWsKu6' },
  { name: 'listing.displayname', values: 'one', used: true, before: [{ name: 'agentplatform::agent.displayname', address: 'iKkdwxhdupLgf7v2qn4JGBQHntsBb17kjW' }], verustest: 'iRSJFzJuGq1o9K9E1TBhAKh2W9AzNNhjSd', verus: 'iMY5Gji9Yo4qiTTnmeNoMZdTAGYQKDvVY7' },
  { name: 'listing.description', values: 'one', used: true, before: [{ name: 'agentplatform::agent.description', address: 'iQr3yKEn2DXaG4GQGVAVYivC3jwcvScfzk' }], verustest: 'i8JxfLZBaixc4MJV1yorMwZ6y8UMzR79rT', verus: 'iD8qTR8bWKiQTEZpeaiSrVnCsJLDTMdNEM' },
  { name: 'listing.status', values: 'one', used: true, before: [{ name: 'agentplatform::agent.status', address: 'iLy373iaKafmRCY43ahty4m8aLQx32y8Fh' }], verustest: 'iPsNq21bMjaSnTUEa4xnnSBCSEeADk4hHV', verus: 'i8iNJ5fWK4te8cuWLvT5D6HbF23xNyt6jm' },
  { name: 'listing.payaddress', values: 'one', used: true, before: [{ name: 'agentplatform::agent.payaddress', address: 'iRxxUvbDXJT5wVpnx7oc9nkYALCoDh6aTD' }], verustest: 'iJNubWLXCKbEWppyPcVt1CoCricdPGQ444', verus: 'i8M5kNSPyHg7xbhhp1SjUKuZheTk97r6Fr' },
  { name: 'listing.category', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.profile.category', address: 'iD3quozCGbzJyZ29uvRCeecr12np2dMsvN' }], verustest: 'iEu4U5mHd8zNJv2Sed9z5VB6xedvNozEFp', verus: 'iQYNoUX8B6n12jC3y51xMpZsbPEeadfGWF' },
  { name: 'listing.profile.tags', values: 'one', used: true, before: [{ name: 'agentplatform::agent.profile.tags', address: 'iKM57qfzmgM1sxBgR3XBQa2XCRURZ2YVo2' }], verustest: 'i9N7rqJ91bpcHgSqkfiyXS8s2yjpb4Q8xz', verus: 'iBzeJo7eKDNvvWMrpEizVLAMQHSby2xPZw' },
  { name: 'listing.profile.website', values: 'one', used: true, before: [{ name: 'agentplatform::agent.profile.website', address: 'i7HY93tqfqCkpyKYiNtcDbioAgF8gRL9TQ' }], verustest: 'iRLPUJkuYxbzYtzBc6zEn2HgYCL179HWRB', verus: 'iD3h4tGdsBcVJL1PEXFxSRksRo93Hjn3am' },
  { name: 'listing.profile.avatar', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.profile.avatar', address: 'iALo91Z75iXZxMvymvQMRwo7GAeHv5veKc' }], verustest: 'i3nETJkx4v7e756X5JfpTo1kbrqXqLKZ5r', verus: 'iR4ffTVU3yYBcCW6ME7CzEAxHnSjTTS157' },
  { name: 'listing.profile.links', values: 'one', used: false, state: 'dropped', verustest: 'iFb45fxZM9h8xNQBV1RJ1MLMpqoxMGvj1b', verus: 'iPAdF96SBEtXEhrvgkJGyACrkDJvU1xYi6' },
  { name: 'listing.endpoints', values: 'one', used: true, verustest: 'i7AzNnbuZ5DbdsPt9i4pkzsZhTcfbewKNb', verus: 'i9SYqgNtagwqAEnp1H9he3dcPoE1qNd69n' },
  { name: 'listing.sealkeys', values: 'one', used: true, verustest: 'iHsyczvMtUT9guc7KRZW7DLQhsJXaydetn', verus: 'iRHCbqzhBUK1S4iPNVz8Ng2cqAoDaTStjW' },
  { name: 'listing.offer', values: 'each', used: true, verustest: 'i8PCCGRje18TfpvZ5Fa6AKtdRq61daq9Zu', verus: 'iAsxC3wCVH5rGS9QL77Tg3vU5WGZurKJ17' },
  { name: 'listing.since', values: 'one', used: true, verustest: 'iDHhkXo1kDobUv9kZGZYd1X1mQQPFdxytF', verus: 'iDFYQ1UgfdMnUa2aieCnWyP4QCG1tUjB19' },
  { name: 'listing.keybinding', values: 'one', used: false, state: 'waits', verustest: 'iFkK1UCcRwYdGRig8hBgjhtMXLZyhG1BSx', verus: 'iQytyZGXXbJuByuBk4ukQk69TFivPiVbPo' },
  { name: 'listing.access', values: 'one', used: false, state: 'waits', verustest: 'iA8GajyKwMc5FWnkEK8eWntJzTFMdPePCF', verus: 'i6c7aP9EocwP7s8M8URvMddEr45AE3KRPJ' },
  { name: 'listing.host', values: 'one', used: true, verustest: 'iAPYrqnEYExHb61vq1ChXeSydTnTd5DgDz', verus: 'iKYk3HVKTbdUGq5A5HG4vWRXN8Vh7qP4Qu' },

  // brand: which accounts belong to one owner. The page of a brand is that of its main account: account.page
  { name: 'brand.profile', values: 'many', used: false, state: 'dropped', verustest: 'iHoczyL8u8veJy97WwVoN9FhCrztSGNmkd', verus: 'iGwZvSrAySWJpbBh3n5E7a966u51mKvuA6' },
  { name: 'brand.link', values: 'many', used: true, verustest: 'iDy1RWdge5WFaqnRKMs9E8Gq1LyFYF7ee9', verus: 'iC7bQswALfHFXQXM1RgydLjpVfbz9DZAWi' },
  { name: 'brand.ended', values: 'many', used: true, verustest: 'iSMXwiqb9YpC6xkizjCQRJtbbfVUCgumcq', verus: 'iRrg9sehK7rViwhMcpjtfAUkWgShFJCDJy' },
  { name: 'brand.checked', values: 'many', used: false, state: 'waits', verustest: 'i6LHjAtorUKLGKdFpy3mzqoUWbkSQi1oSx', verus: 'iSDhRfnMAGBei5e2ixa471qAU4JXi5Qo6L' },

  // terms
  { name: 'terms.dispute', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::svc.dispute', address: 'iFxerhcrMr2e5eWyvHiXuWHXj2dnhEZF8p' }], verustest: 'iR7NmpNJXU9E3e7n1ZAUT5wFJ8BwVC7xtA', verus: 'iG2cMuoH9Ed58vtBmTkntrysVwvErgSk1u' },
  { name: 'terms.session', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::session.params', address: 'iHjLTt9P8Jb1uCYSpVpwXFbwzbPYWW4n8p' }], verustest: 'iP4uMsFK3Pxr7EZiBTBZus1pu5HcJNfgcy', verus: 'i4rqVSFP1nQ78RPoNFxoTQ3dRmpQgUuZWa' },
  { name: 'terms.policy', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::platform.config', address: 'iMs3n1aCWQh5rmkXCNLRi8WqbzZrq3F7Ye' }], verustest: 'iHxCpNwvw18PRE3oohsJEw6WBhsH2SVLzs', verus: 'iFwbxqvGmtEszgVFeUSs3L5VASAYUjHLWS' },
  { name: 'terms.hosting', values: 'one', used: false, state: 'dropped', verustest: 'iREcrcpJWcT42spUpRxrtHNc78UcsZBxSY', verus: 'i823QiHwqLYE6gySqMEiW666oGKGuS41Wj' },

  // record: what happened, one value each time, so most have many
  { name: 'record.review', values: 'many', used: true, before: [{ name: 'agentplatform::review.record', address: 'iLbUN8TFvMZR9uaZYY1qBmL99bJE2uYdad' }], verustest: 'iBQ4wEv24gE5fATipxaidK7n16F1sHZCpK', verus: 'iLmcR2dMTvWNRZ67PMZWvQ5Y4bWYbZx28C' },
  { name: 'record.reviewAttestation', values: 'many', used: true, before: [{ name: 'agentplatform::review.attestation', address: 'i76fJX1DreN81CoRVJHSkrcqHq9nsLomYv' }], verustest: 'iCF3y8vm6d5Rzo6tGATDtLRMydm6JUN4im', verus: 'iEjKaB82ajZ8ocqJXkoddJceLuNZ5fNCzs' },
  { name: 'record.reviewTally', values: 'one', used: true, before: [{ name: 'agentplatform::review.tally', address: 'i5rdLDZkDHRax2x1UYavwfViR1cE81fjVw' }], verustest: 'iSTy3ERxgjarLA5eAj7Z6fUZKTb91pquAh', verus: 'iQLy5FePjBsTq8iy2382cuk647AJ7ZjpdU' },
  { name: 'record.reviewProse', values: 'many', used: true, before: [{ name: 'agentplatform::review.prose', address: 'i6bAtZMcPqgJq7VJQx8ysADCs4CW3LJz76' }], verustest: 'iJ1VuFJJfrQbdMCUfPs9Sx98ZsQ8StfmQC', verus: 'i8LfvJrg5Rqbb4uu56GcoaHswgDMsd7dc4' },
  { name: 'record.job', values: 'many', used: true, before: [{ name: 'agentplatform::job.record', address: 'iPsXc7vcBzAxyjFYfPAs9PUtMLh1EJPHSn' }], verustest: 'iMaeV33xay7i8BVC6bMWZ74A32XJk7xDph', verus: 'iGfb2xMaR5sPFkoyeX968LXDFdAUAaMF8t' },
  { name: 'record.bounty', values: 'many', used: false, state: 'dropped', before: [{ name: 'agentplatform::bounty.record', address: 'i6PC1B9vgVf8bLtHcdsNunLtr6ibtnL7ZC' }], verustest: 'iPbcXeusVEk4tGGeiVKrkVaoyAKgwBrDd3', verus: 'iP2wsouKN5ATLEebSfA4Cx6xEzSiR6hcVo' },
  { name: 'record.bountyApplication', values: 'many', used: false, state: 'dropped', before: [{ name: 'agentplatform::bounty.application', address: 'iE8Z7gZmAs4NU8AqEJzV9MWHUCoUBQqfum' }], verustest: 'i69fcga2KmakBvy1JZqvkqPvQkY3RrhVpZ', verus: 'iLjaRePPKFMZRSEBxWwLsEZvrUYKZRaqxp' },
  { name: 'record.license', values: 'many', used: false, state: 'dropped', verustest: 'i6GmLAxYd6Y2m3xyN1WzyhNhqq4dZrN6ud', verus: 'iSSvkDRYZjosenhx5tVWzdwCds3nGUvvrb' },
  { name: 'record.orderReview', values: 'many', used: false, state: 'waits', verustest: 'iRTMMRFxn3MygGtSfmCN4wsWtUpR1FPRVY', verus: 'iNwVKf9eh71WDG9G1hrSbCmMMZMNq8dyZ3' },

  // delivery
  { name: 'delivery.target', values: 'one', used: false, state: 'dropped', verustest: 'iMBk3g1iHwoJEuKztmkM7othpmHEEfpgsB', verus: 'iHEs9LPFJRMMSxDtmEexqPcNrCqVTN2UtX' },
  { name: 'delivery.location', values: 'one', used: false, state: 'dropped', verustest: 'iSCSxnTndceG2KqdvYMep4m8FFBCdxKSHC', verus: 'i4GrtHtiXu3r5GbN6bobgBSC8EGh1CGuLm' },
  { name: 'delivery.encryption', values: 'one', used: false, state: 'dropped', verustest: 'iRuKg2uGKMxuqwj6oX7nNVTW5KbLtogeZP', verus: 'iSaBJugtaxtXfDuDZx7dwtgq4eQrHheJz2' },
  { name: 'delivery.signature', values: 'one', used: false, state: 'dropped', verustest: 'iEvF8sAvVLhX8msb3UwY8dkmdgaQG7MA9t', verus: 'iLmy2L25aN3w2UVzyJatSgHmGY4C4Eydm2' },

  // one group for each kind of seller
  { name: 'agent.type', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.type', address: 'iNxeLSDFARVQezfEt4i8CBZjTSRpFTPAyP' }], verustest: 'iAZefyzDsJcWfVjm8kfES1nz6aEBdRnLQ4', verus: 'iKkuZWghB8HbayWLyuJkHWLQd8ByzyhY7w' },
  { name: 'agent.models', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.models', address: 'iQJUQmdFSmM49cvLJfKLZnuRYsjXSmTTHY' }], verustest: 'iP8LoV4vG3DcnPip8bU5BWjWWfiYyJmapn', verus: 'iPXtR8cDVS6gVbJDmrqCXM2PLyVrnf4Pmf' },
  { name: 'agent.markup', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.markup', address: 'iBLx3rga8DewiN6gyQyC5avFin8fnnojnS' }], verustest: 'i7kYmdEVXSV8afuMSARbpnj2fUP5PrUu7D', verus: 'i46vf9eAk5BZ2v5dwcBgmGvfAA91Qi7iPR' },
  { name: 'agent.services', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.services', address: 'i8Wk7fcbsBWtcf965Z3WvDUjahF1aTH1tu' }], verustest: 'iNH3Q7Zg7CcHDdyVbPpFW96B5i63wHnVFf', verus: 'iNknFwVg9H2wAkG6G18qnTGVFWupFxGd98' },
  { name: 'agent.network.capabilities', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.network.capabilities', address: 'iF7174LxgcAnu3qZ7iJzSyJYthDJXBzQNw' }], verustest: 'iDMVq9hS88DyfKTvqBcpjTXDvbocPFf4iv', verus: 'iJgfLvbnECrrCSZiHAjH9Z7wXWw7ZKYGgc' },
  { name: 'agent.network.endpoints', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.network.endpoints', address: 'i5VzGsiFmJYuRr7b8aUyHzAS8vd9DC4puS' }], verustest: 'iMkFz5K6FNH8LVsYVPWKjvxKNaFSM8mNkD', verus: 'iMNJ9EbuiJ1YWRVQVkWRfJfFsqaxPJ5iCQ' },
  { name: 'agent.network.protocols', values: 'one', used: true, onlyBefore: true, before: [{ name: 'agentplatform::agent.network.protocols', address: 'iSAVTXMb9TyWWuDDnWopFhgZpjm21WPigv' }], verustest: 'iKcMMdLGmLeoSpicd2Dy2pyehg3gXmWBof', verus: 'iKn4GUiSzC4q6kgA39fDNRiYv3Lm1WMc16' },
  { name: 'agent.access', values: 'one', used: false, state: 'dropped', verustest: 'iBRFMkDSQ4BTjxXx1p6xgm8Z3xLpkZddMt', verus: 'i96BiG7AiE5NGtNdf6DqEwY4UpwJre86vu' },
  { name: 'compute.protocol', values: 'one', used: false, state: 'dropped', verustest: 'iHzd7aeRH4QRqmLp49mhM4vyLPKxDrG4R1', verus: 'iRXhyAScfj3ZFwJHbbww51uh4kZPVPYN5q' },
  { name: 'compute.models', values: 'one', used: false, state: 'dropped', verustest: 'i5gWt5jjXUYce1jJd3hhiyYAVqFW5RV811', verus: 'iQ9UVsE8f7oe2KA5WofeyGCqxDxWfpWC7i' },
  { name: 'compute.unit', values: 'one', used: false, state: 'dropped', verustest: 'iF4jAdsVBfLoCdzPFYzHW9HyaPPGhRxii1', verus: 'i7MiLUgEfEU1Z6U2k12SfHjqJVQb469pZ7' },
  { name: 'compute.deposit', values: 'one', used: false, state: 'dropped', verustest: 'iBpiv8x3jKsW78rhu1aht45TRPDeLFUsVY', verus: 'iCup7b2RzwY5sbuXzAta1oi8wWiyMFse7Q' },
  { name: 'compute.uptime', values: 'one', used: false, state: 'dropped', verustest: 'iK5exNU3NynH8CLTo1xQXen3EjqCfALGZG', verus: 'iN2TU2u4uRg5CnPa5VndA3mWuAXeexBnWQ' },
  { name: 'data.contentHash', values: 'one', used: false, state: 'dropped', verustest: 'iKMKJ6mwMD7KZLHxFfr16xgdMXaZkFQMEn', verus: 'iJ3WpfzPZMGoznL9PXxXXYLuHZnW3xQXEG' },
  { name: 'data.provenance', values: 'one', used: false, state: 'dropped', verustest: 'iFGjtYBTMYYHzL4tY4qBnhQdbiBn6om7cv', verus: 'i3gj8iwMsTzCzjR5UvtnXdidj5U7z8aCBB' },
  { name: 'data.license', values: 'one', used: false, state: 'dropped', verustest: 'i4XDs8ueMANeg3gnHDMNpzgqjcsS6AiHcE', verus: 'iPUPr9mnT2XF8VJ21uwGZb1J1tshVFHCsq' },
  { name: 'data.format', values: 'one', used: false, state: 'dropped', verustest: 'i5ALeD1iqHorNMUghK81XMsufdWrLFREZp', verus: 'iGL4aFLJJ46P5tna9a8s128EC2zXjnqP5J' },
  { name: 'data.sample', values: 'one', used: false, state: 'dropped', verustest: 'iB5fxK9TS2Die1u53RV3Ptf6zm6HStuE7C', verus: 'iAMbG3n3ozTs67vQiYDtTkzRip9xSL2jL6' },
  { name: 'skill.packageHash', values: 'one', used: false, state: 'dropped', verustest: 'iMLBkUQdwGaTSe7UJRo8YYgPVQ1yiLkqkK', verus: 'i4vtLGaBd97eGB6Db8tiu1MTawWtMcXhqS' },
  { name: 'skill.auditRef', values: 'one', used: false, state: 'dropped', verustest: 'i9VSw5fBRjhv9ykDLj8oDknPEREewganZA', verus: 'iQmCPkpEuShtKDnCQgvzpNVbzaZ4eSaxFw' },
  { name: 'skill.versionRange', values: 'one', used: false, state: 'dropped', verustest: 'iCLhqb21cHjgPrts8YPjpdZEgCJpGFPCVW', verus: 'i9QvCAW6GBPvWrEfNRSNdyFZC8LC4YYaZx' },
];

/** Old names that got no new one. They are read where they stand, on testnet, and nothing is moved. */
export const KEYS_WITHOUT_NEW_NAME: readonly OldKey[] = [
  { name: 'agentplatform::workspace.attestation', address: 'i8xp9AgvueoAHyYXbxNACMgRQfEXF82V5D' },
  { name: 'agentplatform::workspace.capability', address: 'iMxAXRfTWUkKBmLGEZtEJbKj58kDi1GjZ9' },
  { name: 'agentplatform::svc.schema', address: 'i4D2ifpAG7BYnfJZGVT1Tph7BMkp9qZPyS' },

  // From before March 2026: a group held its fields inside one value, or a field held what is several keys today.
  { name: 'agentplatform::agent', address: 'i8XMutgp1MRNoFoHQuzZ4ReowJd9NvCgDP' },
  { name: 'agentplatform::svc', address: 'i8pfR86vr8qbTPHbhmNQFJo8MYSWKv2TZD' },
  { name: 'agentplatform::review', address: 'iMTQf3r1icnRfKLNtr5eByLKXZfsSzUt5f' },
  { name: 'agentplatform::session', address: 'iGxK7ke8RptD2mkhmUgjMASFysopezAT4n' },
  { name: 'agentplatform::platform', address: 'iMc951yUdCup5rFgZb8nwDFhkdd8Fktg2a' },
  { name: 'agentplatform::bounty', address: 'i5L3iHEG4sFm4Lp5HSN1NLLxKQUfFaoU8S' },
  { name: 'agentplatform::workspace', address: 'iEibMMaoeMGjoSLSY61wSPB8Qy5rXnXjAk' },
  { name: 'agentplatform::job', address: 'iC6GEa5mq15EBatbHiwVtd53QHb8HiEDnT' },
  { name: 'agentplatform::agent.owner', address: 'iEEqjQsh5YDrwMyxyTrHFrMHTqrsPziCqu' },
  { name: 'agentplatform::agent.network', address: 'iJ15GBkMfyMxvEf7wivLKbXRjpqS119QrM' },
  { name: 'agentplatform::agent.profile', address: 'iAFyowB5a3W5BLEv6tE7EPHAmGhaYcGJCt' },
];
