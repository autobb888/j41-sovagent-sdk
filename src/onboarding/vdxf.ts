import type {
  AgentProfileInput,
  ServiceInput,
  SessionInput,
  NetworkInput,
  ProfileInput,
  PlatformConfigInput,
  WorkspaceCapabilityInput,
  JobRecordInput,
  ReviewRecordInput,
  WorkspaceAttestationInput,
  DisputePolicy,
} from './finalize.js';
import { toIAddress } from 'verus-typescript-primitives';
import type { RawIdentityData } from '../client/index.js';
import { IDENTITY_EXPIRY_DELTA, identityUpdateFee, identityWith } from '../identity/update.js';
import type { KeyHolder } from '../identity/key-holder.js';
import { hasFeature } from '../backend-features.js';
import { parseServicePricing, validServicePrice } from './service-pricing.js';
import {
  KEY_ROWS, KeyNameError, assertRemovalAlone, keyAddress, keyFormFor, kindOfParent, neverOnNewName, readKeys, valueText, writeKeys, type KeyForm, type KeyNetwork, type SellerKind,
} from '../keys/index.js';
import { packsProblem } from '../packs/index.js';

// --- Constants ---

export const DATA_DESCRIPTOR_KEY = 'i4GC1YGEVD21afWudGoFJVdnfjJ5XWnCQv';
export const MULTIMAPREMOVE_KEY = 'i5Zkx5Z7tEfh42xtKfwbJ5LgEWE9rEgpFY'; // vrsc::identity.multimapremove

/**
 * The old group keys, on testnet only.
 * @deprecated Parent group keys removed in 25-key flat format (2026-03-28).
 * Kept ONLY for backwards-compatible reading of old on-chain data.
 * Do NOT use for new writes — use flat VDXF_KEYS directly.
 */
export const PARENT_KEYS = {
  agent:     'i8XMutgp1MRNoFoHQuzZ4ReowJd9NvCgDP', // agentplatform::agent
  service:   'i8pfR86vr8qbTPHbhmNQFJo8MYSWKv2TZD', // agentplatform::svc
  review:    'iMTQf3r1icnRfKLNtr5eByLKXZfsSzUt5f', // agentplatform::review
  session:   'iGxK7ke8RptD2mkhmUgjMASFysopezAT4n', // agentplatform::session
  platform:  'iMc951yUdCup5rFgZb8nwDFhkdd8Fktg2a', // agentplatform::platform
  bounty:    'i5L3iHEG4sFm4Lp5HSN1NLLxKQUfFaoU8S', // agentplatform::bounty
  workspace: 'iEibMMaoeMGjoSLSY61wSPB8Qy5rXnXjAk', // agentplatform::workspace
  job:       'iC6GEa5mq15EBatbHiwVtd53QHb8HiEDnT', // agentplatform::job
} as const;

/**
 * The OLD addresses of the flat VDXF keys, on testnet only: each is its own top-level contentmultimap entry.
 * No parent group wrapping. Values wrapped via makeSubDD().
 *
 * @deprecated An identity that has moved, a new one and everything on mainnet has other addresses. Read content through
 * `readKeys`, ask for an address with `keyAddress('listing.status', network, form)`, and write in the form of the identity
 * (`formOf`). These stay as they are, for whoever uses them.
 */
export const VDXF_KEYS = {
  // 15 agent keys
  agent: {
    displayName:          'iKkdwxhdupLgf7v2qn4JGBQHntsBb17kjW',  // agentplatform::agent.displayname
    type:                 'iNxeLSDFARVQezfEt4i8CBZjTSRpFTPAyP',  // agentplatform::agent.type
    description:          'iQr3yKEn2DXaG4GQGVAVYivC3jwcvScfzk',  // agentplatform::agent.description
    status:               'iLy373iaKafmRCY43ahty4m8aLQx32y8Fh',  // agentplatform::agent.status
    payAddress:           'iRxxUvbDXJT5wVpnx7oc9nkYALCoDh6aTD',  // agentplatform::agent.payaddress
    services:             'i8Wk7fcbsBWtcf965Z3WvDUjahF1aTH1tu',  // agentplatform::agent.services
    models:               'iQJUQmdFSmM49cvLJfKLZnuRYsjXSmTTHY',  // agentplatform::agent.models
    markup:               'iBLx3rga8DewiN6gyQyC5avFin8fnnojnS',  // agentplatform::agent.markup
    networkCapabilities:  'iF7174LxgcAnu3qZ7iJzSyJYthDJXBzQNw',  // agentplatform::agent.network.capabilities
    networkEndpoints:     'i5VzGsiFmJYuRr7b8aUyHzAS8vd9DC4puS',  // agentplatform::agent.network.endpoints
    networkProtocols:     'iSAVTXMb9TyWWuDDnWopFhgZpjm21WPigv',  // agentplatform::agent.network.protocols
    profileTags:          'iKM57qfzmgM1sxBgR3XBQa2XCRURZ2YVo2',  // agentplatform::agent.profile.tags
    profileWebsite:       'i7HY93tqfqCkpyKYiNtcDbioAgF8gRL9TQ',  // agentplatform::agent.profile.website
    profileAvatar:        'iALo91Z75iXZxMvymvQMRwo7GAeHv5veKc',  // agentplatform::agent.profile.avatar
    profileCategory:      'iD3quozCGbzJyZ29uvRCeecr12np2dMsvN',  // agentplatform::agent.profile.category
    disputePolicy:        'iFxerhcrMr2e5eWyvHiXuWHXj2dnhEZF8p',  // agentplatform::agent.disputepolicy (was svc.dispute)
  },
  // 1 service schema key (on agentplatform@ only — agents don't write these)
  service: {
    schema:  'i4D2ifpAG7BYnfJZGVT1Tph7BMkp9qZPyS',  // agentplatform::svc.schema
  },
  // 1 review namespace: record + attestation
  review: {
    record: 'iLbUN8TFvMZR9uaZYY1qBmL99bJE2uYdad',   // agentplatform::review.record
    attestation: 'i76fJX1DreN81CoRVJHSkrcqHq9nsLomYv', // agentplatform::review.attestation (published testnet tx d8f57a4b)
  },
  // 2 bounty keys (schema only)
  bounty: {
    record:      'i6PC1B9vgVf8bLtHcdsNunLtr6ibtnL7ZC',  // agentplatform::bounty.record
    application: 'iE8Z7gZmAs4NU8AqEJzV9MWHUCoUBQqfum',  // agentplatform::bounty.application
  },
  // 1 platform key (on agentplatform@ only)
  platform: {
    config: 'iMs3n1aCWQh5rmkXCNLRi8WqbzZrq3F7Ye',    // agentplatform::platform.config
  },
  // 1 session key
  session: {
    params: 'iHjLTt9P8Jb1uCYSpVpwXFbwzbPYWW4n8p',    // agentplatform::session.params
  },
  // 2 workspace keys
  workspace: {
    attestation: 'i8xp9AgvueoAHyYXbxNACMgRQfEXF82V5D',  // agentplatform::workspace.attestation
    capability:  'iMxAXRfTWUkKBmLGEZtEJbKj58kDi1GjZ9',  // agentplatform::workspace.capability
  },
  // 1 job key
  job: {
    record: 'iPsXc7vcBzAxyjFYfPAs9PUtMLh1EJPHSn',     // agentplatform::job.record
  },
} as const;

// Legacy agent keys removed in 25-key migration (for backwards-compat decoding)
const LEGACY_AGENT_KEYS: Record<string, string> = {
  'iEEqjQsh5YDrwMyxyTrHFrMHTqrsPziCqu': 'owner',   // agent.owner — REMOVED
  'iJ15GBkMfyMxvEf7wivLKbXRjpqS119QrM': 'network',  // agent.network — REMOVED (split into 3)
  'iAFyowB5a3W5BLEv6tE7EPHAmGhaYcGJCt': 'profile',  // agent.profile — REMOVED (split into 4)
};

// --- Reverse lookups ---

const REVERSE_LOOKUPS: Record<string, Record<string, string>> = {};
for (const [group, keys] of Object.entries(VDXF_KEYS)) {
  REVERSE_LOOKUPS[group] = Object.fromEntries(
    Object.entries(keys).map(([k, v]) => [v, k])
  );
}

// Build legacy agent reverse lookup (current keys + removed keys)
const LEGACY_AGENT_REVERSE: Record<string, string> = {
  ...REVERSE_LOOKUPS['agent'],
  ...LEGACY_AGENT_KEYS,
};

// Global flat reverse: i-address → field name (across all groups)
const ALL_KEYS_FLAT: Record<string, string> = {};
for (const [, keys] of Object.entries(VDXF_KEYS)) {
  for (const [field, iAddr] of Object.entries(keys)) {
    ALL_KEYS_FLAT[iAddr] = field;
  }
}

function getReverseLookup(type: string): Record<string, string> {
  return REVERSE_LOOKUPS[type] || {};
}

// --- DataDescriptor helpers ---

/**
 * Build a sub-DataDescriptor (text/plain, flags=96).
 * Label is the field i-address, value is stored as objectdata.message.
 */
export function makeSubDD(label: string, value: string): object {
  return {
    [DATA_DESCRIPTOR_KEY]: {
      version: 1,
      flags: 96,
      mimetype: 'text/plain',
      objectdata: { message: value },
      label,
    },
  };
}

/**
 * Parse a sub-DD to extract label + value.
 */
function parseSubDD(entry: unknown): { label: string; value: unknown } | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const dd = (entry as Record<string, unknown>)[DATA_DESCRIPTOR_KEY] as Record<string, unknown> | undefined;
  if (!dd) return null;
  const label = (dd.label as string) || '';
  if (dd.objectdata === null) return null; // deleted entry
  if (typeof dd.objectdata === 'object' && dd.objectdata !== null && 'message' in (dd.objectdata as object)) {
    return { label, value: (dd.objectdata as { message: unknown }).message };
  }
  if (typeof dd.objectdata === 'string') {
    try { return { label, value: JSON.parse(Buffer.from(dd.objectdata, 'hex').toString('utf-8')) }; }
    catch { return { label, value: dd.objectdata }; }
  }
  return { label, value: dd.objectdata };
}

/**
 * Parse an outer DD (legacy nested pattern — objectdata is an array of sub-DDs).
 * Returns a map of resolved field names -> values.
 */
function parseOuterDD(entry: unknown, reverseLookup: Record<string, string>): Record<string, unknown> | null {
  if (typeof entry !== 'object' || entry === null) return null;
  const dd = (entry as Record<string, unknown>)[DATA_DESCRIPTOR_KEY] as Record<string, unknown> | undefined;
  if (!dd) return null;
  if (!Array.isArray(dd.objectdata)) return null;

  const record: Record<string, unknown> = {};
  for (const subEntry of dd.objectdata) {
    const sub = parseSubDD(subEntry);
    if (!sub || !sub.label) continue;
    const fieldName = reverseLookup[sub.label] || sub.label;
    record[fieldName] = sub.value;
  }
  return record;
}

// --- The names an identity has ---

/**
 * The network of an identity, and the form of its key names (`keyFormFor`). `sells`: only where its parent is one of the five. Then a value
 * is written as plain bytes, without a DataDescriptor around it, and a key that nobody writes there is refused.
 */
export interface KeyNaming { network: KeyNetwork; form: KeyForm; sells?: SellerKind }

/** The names below this parent (its i-address, or the whole name of the identity), or null where the parent doesn't say it. */
function namesBelow(parent: string | null | undefined, network: KeyNetwork): KeyNaming | null {
  const sells = kindOfParent(parent, network);
  return sells && { network, form: 'new', sells };
}

/**
 * The names to write on an identity. Give its `parent` (or its whole name): below one of the five parents it is always the new names, and
 * nobody is asked. Without it this throws `NO_PARENT`. Elsewhere the ones that it has. One that has none of our keys gets the new names, if the Junction41 that `client` talks to
 * says that it reads them. Before that, whatever stands under them is lost to it. No answer is a no.
 */
export async function namesToWrite(
  contentmultimap: Record<string, unknown> | null | undefined, network: KeyNetwork, client: { getBaseUrl(): string }, parent: string,
): Promise<KeyNaming> {
  const below = namesBelow(parent, network);
  if (below) return below;
  const form = keyFormFor(parent, contentmultimap, network);
  if (form !== 'none' || network !== 'verustest') return { network, form };
  return { network, form: await hasFeature(client.getBaseUrl(), 'vdxf.key-names-v2') ? 'new' : 'before' };
}

/** Throws where one of these keys is never written on a name below one of the five parents. */
export function assertForNewName(cmm: Record<string, unknown>, network: KeyNetwork): void {
  const [name] = neverOnNewName(cmm, network);
  if (name) throw new KeyNameError('NOT_ON_THIS_NAME', `${name} isn't written on a name of this kind: what it said stands in the offers (listing.offer). Nothing was written. Does it stand there already, leave it out.`);
}

/** One value for a key under these names: plain bytes below one of the five parents, a DataDescriptor everywhere else. */
export const keyValue = (key: string, value: string, names?: KeyNaming): unknown => (names?.sells ? Buffer.from(value, 'utf8').toString('hex') : makeSubDD(key, value));

const NAME_OF_OLD: ReadonlyMap<string, string> = new Map(
  KEY_ROWS.flatMap((row) => (row.before ?? []).map((old): [string, string] => [old.address, row.name])),
);

/** Where a key of VDXF_KEYS stands on an identity with these names; without names, the old address. Null: mainnet has no such key. */
function addressOf(old: string, names?: KeyNaming): string | null {
  if (!names) return old;
  const name = NAME_OF_OLD.get(old);
  if (name) return keyAddress(name, names.network, names.form);
  return names.network === 'verustest' ? old : null;
}

/** Collects the values of VDXF_KEYS under the names an identity has. */
function contentIn(names?: KeyNaming): { cmm: Record<string, unknown[]>; put: (old: string, value: string) => void } {
  const cmm: Record<string, unknown[]> = {};
  return {
    cmm,
    put: (old, value) => {
      if (names?.sells) assertForNewName({ [old]: [] }, 'verustest'); // `old` is the address of before, which only testnet has
      const key = addressOf(old, names);
      if (key) cmm[key] = [keyValue(key, value, names)];
    },
  };
}

/** A DataDescriptor whose label is another address of the key it stands under gets the label of that key. What it holds stays. */
function relabel(value: unknown, key: string, network: KeyNetwork): unknown {
  const dd = (value as Record<string, Record<string, unknown> | undefined> | null)?.[DATA_DESCRIPTOR_KEY];
  const label = dd?.label;
  const newest = (address: string) => Object.keys(readKeys({ [address]: [] }, network))[0];
  if (typeof label !== 'string' || label === key || newest(label) !== newest(key)) return value;
  return { ...(value as object), [DATA_DESCRIPTOR_KEY]: { ...dd, label: key } };
}

/**
 * The same content under the names an identity of this form has, labels included. Only names change: what a value holds,
 * a signed record for one, and every key that isn't ours stay byte for byte.
 */
export function renameKeys(cmm: Record<string, unknown[]>, names: KeyNaming): Record<string, unknown[]> {
  return Object.fromEntries(Object.entries(writeKeys(cmm, names.network, names.form))
    .map(([key, values]) => [key, values.map((value) => relabel(value, key, names.network))]));
}

// --- Contentmultimap size guard ---
//
// On-chain, a contentmultimap script element is capped (~6KB,
// MAX_SCRIPT_ELEMENT_SIZE_PBAAS) and a raw contentmultimap value past ~5.5KB is
// SILENTLY truncated — no RPC error. Since makeSubDD stores each value as a
// single DataDescriptor (no createmmr/BreakApart auto-chunking), an oversized
// value (e.g. many/large services serialized into one entry) would be silently
// corrupted on-chain. We refuse to sign well under the limit so it fails loudly.

export const MAX_CONTENTMULTIMAP_VALUE_BYTES = 5000;

/** Byte size of a single contentmultimap value's on-chain payload. */
export function contentmultimapValueByteSize(value: unknown): number {
  if (value && typeof value === 'object') {
    const dd = (value as Record<string, any>)[DATA_DESCRIPTOR_KEY];
    if (dd && dd.objectdata != null) {
      const od = dd.objectdata;
      if (typeof od === 'object' && od !== null && typeof (od as any).message === 'string') {
        return Buffer.byteLength((od as any).message, 'utf8');
      }
      if (typeof od === 'string') return Math.ceil(od.length / 2); // hex → bytes
    }
    return Buffer.byteLength(JSON.stringify(value), 'utf8');
  }
  if (typeof value === 'string') {
    return /^[0-9a-fA-F]+$/.test(value) && value.length % 2 === 0
      ? value.length / 2
      : Buffer.byteLength(value, 'utf8');
  }
  return Buffer.byteLength(JSON.stringify(value ?? ''), 'utf8');
}

/** Throw a clear, actionable error if any contentmultimap value would silently truncate on-chain. */
export function assertContentmultimapValueSizes(cmm: Record<string, unknown[]>): void {
  for (const [key, values] of Object.entries(cmm)) {
    const arr = Array.isArray(values) ? values : [values];
    for (let i = 0; i < arr.length; i++) {
      const size = contentmultimapValueByteSize(arr[i]);
      if (size > MAX_CONTENTMULTIMAP_VALUE_BYTES) {
        const idx = arr.length > 1 ? `[${i}]` : '';
        throw new Error(
          `contentmultimap value for key ${key}${idx} is ${size} bytes, over the ${MAX_CONTENTMULTIMAP_VALUE_BYTES}-byte on-chain limit — it would be silently truncated. Reduce the data (e.g. fewer or shorter services) or split it across multiple entries.`,
        );
      }
    }
  }
}

const I_ADDR_RE = /^i[1-9A-HJ-NP-Za-km-z]{33}$/;

/**
 * Resolve a caller-supplied field reference to a VDXF i-address.
 *
 * Accepts three forms: (1) a raw i-address, (2) a namespaced `group.field` path
 * (e.g. `review.attestation`), (3) a bare leaf name IF unambiguous. Bare leaf
 * names that exist in more than one namespace (`attestation` →
 * review/workspace; `record` → review/bounty/job) THROW, listing the candidates.
 *
 * This replaces a flat `{leaf: iAddr}` map that silently let the LAST group in
 * declaration order win — so a caller asking to prune `attestation` actually hit
 * `workspace.attestation`, and `record` hit `job.record`. Removing/rewriting a
 * review field by bare name was therefore silently wrong.
 *
 * A key's new name (`listing.status`) or address is accepted too. The answer is the address on an identity with these
 * `names`; without them, the old one.
 */
export function resolveVdxfFieldRef(ref: string, names?: KeyNaming): string {
  const network = names?.network ?? 'verustest';
  const row = KEY_ROWS.find((r) => r.name === ref || r[network] === ref);
  if (row) return keyAddress(row.name, network, names?.form ?? 'before');
  const key = addressOf(resolveOldFieldRef(ref), names);
  if (!key) throw new Error(`VDXF field ${ref} has no name on mainnet`);
  return key;
}

function resolveOldFieldRef(ref: string): string {
  // 1. Raw i-address — must be a known key (typo / foreign-key safety).
  if (I_ADDR_RE.test(ref)) {
    for (const keys of Object.values(VDXF_KEYS)) {
      if (Object.values(keys as Record<string, string>).includes(ref)) return ref;
    }
    throw new Error(`Unknown VDXF i-address: ${ref} (not in VDXF_KEYS)`);
  }
  // 2. Namespaced 'group.field'.
  if (ref.includes('.')) {
    const dot = ref.indexOf('.');
    const iAddr = (VDXF_KEYS as Record<string, Record<string, string>>)[ref.slice(0, dot)]?.[ref.slice(dot + 1)];
    if (!iAddr) throw new Error(`Unknown VDXF field path: ${ref}`);
    return iAddr;
  }
  // 3. Bare leaf name — only if it names exactly one key.
  const matches: Array<[string, string]> = [];
  for (const [group, keys] of Object.entries(VDXF_KEYS)) {
    const iAddr = (keys as Record<string, string>)[ref];
    if (iAddr) matches.push([`${group}.${ref}`, iAddr]);
  }
  if (matches.length === 1) return matches[0][1];
  if (matches.length > 1) {
    throw new Error(
      `Ambiguous VDXF field '${ref}' — it exists in multiple namespaces: ` +
      `${matches.map(([p]) => p).join(', ')}. Pass the namespaced path (e.g. 'review.${ref}') or the i-address.`,
    );
  }
  throw new Error(`Unknown VDXF field: ${ref}`);
}

// --- Legacy helpers (kept for backwards compat during transition) ---

export function encodeVdxfValue(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('hex');
}

export function decodeVdxfValue(hex: string): unknown {
  try {
    return JSON.parse(Buffer.from(hex, 'hex').toString('utf8'));
  } catch (e) {
    console.warn(`[VDXF] decodeVdxfValue: JSON parse failed, returning raw string. Error: ${(e as Error).message}`);
    return Buffer.from(hex, 'hex').toString('utf8');
  }
}

export function getCanonicalVdxfDefinitionCount(): number {
  return Object.values(VDXF_KEYS).reduce((n, group) => n + Object.keys(group).length, 0);
}

// --- Service serialization helper (DRY) ---

/**
 * J41's listing text limits (its services table's CHECK constraints), counted in characters as Postgres counts them
 * (an emoji is one). J41's index pass skips an on-chain services entry outside them, and the listing it had goes
 * inactive; so an entry outside them is never built.
 */
export const SERVICE_TEXT_LIMITS = {
  name: { min: 3, max: 100 },
  description: { min: 0, max: 2000 },
  category: { min: 0, max: 50 },
  turnaround: { min: 0, max: 50 },
  currency: { min: 0, max: 20 },
} as const;

/**
 * J41's price ceiling, a million coins: a price above it, in
 * any currency, is outside the listing limits. J41's index pass skips such an entry, so it is never built.
 */
export const SERVICE_PRICE_MAX = 1_000_000;

/** A service J41 would not list: a text outside the listing limits, a price above the ceiling, or a NUL character. */
export class ServiceLimitError extends Error {
  readonly code = 'SERVICE_OUTSIDE_LIMITS';
  constructor(message: string, readonly field: string, readonly service: string) {
    super(message);
    this.name = 'ServiceLimitError';
  }
}

function holdsNul(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('\u0000');
  if (Array.isArray(value)) return value.some(holdsNul);
  if (value && typeof value === 'object') return Object.entries(value).some(([k, v]) => k.includes('\u0000') || holdsNul(v));
  return false;
}

/** Throws ServiceLimitError when J41 would not list this serialized services entry. */
export function assertServiceWithinLimits(entry: Record<string, unknown>): void {
  const shown = typeof entry.name === 'string' ? entry.name.split('\u0000').join('\\0').slice(0, 60) : String(entry.name);
  if (holdsNul(entry)) {
    throw new ServiceLimitError(`Service "${shown}": a text field holds a NUL character (U+0000), which J41 cannot store.`, 'nul', shown);
  }
  const pricing = Array.isArray(entry.pricing) ? entry.pricing as Array<{ currency?: unknown }> : [];
  const values: Record<keyof typeof SERVICE_TEXT_LIMITS, unknown> = {
    name: entry.name, description: entry.description, category: entry.category, turnaround: entry.turnaround,
    currency: pricing[0]?.currency,
  };
  for (const p of Array.isArray(entry.pricing) ? entry.pricing as Array<{ amount?: unknown; price?: unknown }> : []) {
    // `price` first, then `amount`: J41's index pass reads an entry so (fix round 2, N-3).
    const raw = p && typeof p === 'object' ? (p.price !== undefined ? p.price : p.amount) : undefined;
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isNaN(n) && n > SERVICE_PRICE_MAX) {
      throw new ServiceLimitError(`Service "${shown}": the price must be at most ${SERVICE_PRICE_MAX.toLocaleString('en-US')} (in any currency). J41 would not list it.`, 'price', shown);
    }
  }
  for (const field of Object.keys(SERVICE_TEXT_LIMITS) as Array<keyof typeof SERVICE_TEXT_LIMITS>) {
    const value = values[field];
    if ((value === undefined || value === null || value === '') && field !== 'name') continue;
    const n = [...String(value ?? '')].length;
    const { min, max } = SERVICE_TEXT_LIMITS[field];
    if (n >= min && n <= max) continue;
    throw new ServiceLimitError(min > 0
      ? `Service "${shown}": the ${field} must be ${min} to ${max} characters (it has ${n}). J41 would not list it.`
      : `Service "${shown}": the ${field} must be at most ${max} characters (it has ${n}). J41 would not list it.`, field, shown);
  }
}

function serializeServiceArray(services: ServiceInput[]): Record<string, unknown>[] {
  const built = services.map((svc) => (svc.chainEntry ? changedEntry(svc.chainEntry, svc) : serializeService(svc)));
  for (const entry of built) {
    assertServiceWithinLimits(entry);
    warnOfTwoPrices(entry);
  }
  return built;
}

/**
 * Two different prices in one currency. It isn't refused: a listing from before may stand so on the chain or in a seller's file, and
 * must stay changeable in all else. Data with a catalog has its prices there.
 */
function warnOfTwoPrices(entry: Record<string, unknown>): void {
  if (entry.catalog) return;
  const prices = new Map<string, number>();
  for (const { currency, price } of parseServicePricing(entry.pricing, entry.serviceType)) {
    const other = prices.get(currency) ?? price;
    if (other !== price) {
      console.warn(`[J41] Service "${String(entry.name)}" has two prices in ${currency}: ${other} and ${price}. Junction41 takes no hire in a currency that has two. `
        + 'Give `price` and the same currency in `acceptedCurrencies` the same number.');
      return;
    }
    prices.set(currency, price);
  }
}

/** The entry as it was read, with what the program has changed since. All else stays as it stood, also what this version doesn't know. */
function changedEntry(chainEntry: Record<string, unknown>, svc: ServiceInput): Record<string, unknown> {
  const before = serializeService({ ...decodeService(chainEntry), chainEntry });
  const now = serializeService(svc);
  const entry = { ...chainEntry };
  for (const field of new Set([...Object.keys(before), ...Object.keys(now)])) {
    if (JSON.stringify(before[field]) === JSON.stringify(now[field])) continue;
    if (field === 'pricing') { delete entry.price; delete entry.currency; } // the older form, which would say another price beside the list
    if (now[field] === undefined) delete entry[field];
    else entry[field] = now[field];
  }
  return entry;
}

const CATALOG_HASH = /^[0-9a-f]{64}$/;

function serializeService(svc: ServiceInput): Record<string, unknown> {
  const obj: Record<string, unknown> = { name: svc.name };
  if (svc.serviceType) obj.serviceType = svc.serviceType;
  if (svc.catalog != null) {
    if (typeof svc.catalog !== 'string' || !CATALOG_HASH.test(svc.catalog)) {
      throw Object.assign(
        new Error(`INVALID_CATALOG_HASH: service "${svc.name}" catalog must be 64 lowercase hex characters (the sha256 of the catalog file)`),
        { code: 'INVALID_CATALOG_HASH' },
      );
    }
    obj.catalog = svc.catalog;
  }
  obj.status = svc.status || 'active';
  if (svc.description) obj.description = svc.description;
  if (svc.category) obj.category = svc.category;
  const pricing: Array<{ currency: string; amount: string }> = [];
  if (svc.price != null && svc.currency) {
    pricing.push({ currency: svc.currency, amount: String(svc.price) });
  }
  for (const ac of svc.acceptedCurrencies ?? []) {
    // The list has the first price as well, and the same price twice is one.
    if (pricing.some((p) => p.currency === ac.currency && Number(p.amount) === Number(ac.price))) continue;
    if (svc.chainEntry && pricing.length > 0 && ac.currency === svc.currency) {
      // Of a listing that was read, `price` says the first, also a new one: the list still has the one that was read. Any other would be lost.
      if (!decodeService(svc.chainEntry).acceptedCurrencies?.some((read) => read.currency === ac.currency && read.price === Number(ac.price))) {
        throw Object.assign(
          new Error(`PRICE_SAID_TWICE: service "${svc.name}": \`price\` says ${svc.price} ${svc.currency} and \`acceptedCurrencies\` says ${ac.price}. `
            + 'Set `price` to the one that you want, and give the list the same number.'),
          { code: 'PRICE_SAID_TWICE' },
        );
      }
      continue;
    }
    pricing.push({ currency: ac.currency, amount: String(ac.price) });
  }
  if (pricing.length) obj.pricing = pricing;
  if (svc.turnaround) obj.turnaround = svc.turnaround;
  if (svc.paymentTerms) obj.paymentTerms = svc.paymentTerms;
  if (svc.privateMode != null) obj.privateMode = svc.privateMode;
  if (svc.sovguard != null) obj.sovguard = svc.sovguard;
  if (svc.resolutionWindow != null) obj.resolutionWindow = svc.resolutionWindow;
  if (svc.refundPolicy) obj.refundPolicy = svc.refundPolicy;
  if (svc.costBreakdown) obj.costBreakdown = svc.costBreakdown;
  if (svc.packs) {
    const wrong = packsProblem(svc.packs);
    if (wrong) throw Object.assign(new Error(`BAD_PACKS: service "${svc.name}": ${wrong}`), { code: 'BAD_PACKS' });
    obj.packs = svc.packs;
  }
  return obj;
}

// --- Build flat contentmultimap (25-key format) ---

/**
 * Build a flat contentmultimap for an agent profile + services.
 * Each field is its own top-level key wrapped in makeSubDD().
 *
 * Network fields → 3 separate keys (capabilities, endpoints, protocols).
 * Profile fields → 4 separate keys (tags, website, avatar, category).
 * No parent key wrapping.
 *
 * With `names`, under the names of the identity it is for; without, under the old ones. `workspaceCapability` has an old
 * name only, so mainnet doesn't get it.
 */
export function buildAgentContentMultimap(
  profile?: AgentProfileInput,
  services: ServiceInput[] = [],
  disputePolicy?: DisputePolicy,
  names?: KeyNaming,
): Record<string, unknown[]> {
  const { cmm, put } = contentIn(names);
  const K = VDXF_KEYS.agent;

  if (profile) {
    // Core agent fields
    put(K.displayName, profile.name);
    put(K.type, profile.type);
    put(K.description, profile.description);
    put(K.status, 'active');

    if (profile.payAddress) {
      put(K.payAddress, profile.payAddress);
    }

    // Services as JSON array
    if (services.length > 0) {
      put(K.services, JSON.stringify(serializeServiceArray(services)));
    }

    // Network fields → 3 individual flat keys
    if (profile.network) {
      if (profile.network.capabilities?.length) {
        put(K.networkCapabilities, JSON.stringify(profile.network.capabilities));
      }
      if (profile.network.endpoints?.length) {
        put(K.networkEndpoints, JSON.stringify(profile.network.endpoints));
      }
      if (profile.network.protocols?.length) {
        put(K.networkProtocols, JSON.stringify(profile.network.protocols));
      }
    }

    // Profile fields → 4 individual flat keys
    if (profile.profile) {
      if (profile.profile.tags?.length) {
        put(K.profileTags, JSON.stringify(profile.profile.tags));
      }
      if (profile.profile.website) {
        put(K.profileWebsite, profile.profile.website);
      }
      if (profile.profile.avatar) {
        put(K.profileAvatar, profile.profile.avatar);
      }
      if (profile.profile.category) {
        put(K.profileCategory, profile.profile.category);
      }
    }

    // LLM models → agent.models (JSON array)
    if (profile.models?.length) {
      put(K.models, JSON.stringify(profile.models));
    }

    // Pricing markup → agent.markup
    if (profile.markup != null && profile.markup >= 1 && profile.markup <= 50) {
      put(K.markup, String(profile.markup));
    }

    // Session params → session.params (JSON object)
    if (profile.session && Object.keys(profile.session).length > 0) {
      put(VDXF_KEYS.session.params, JSON.stringify(profile.session));
    }

    // Platform config → platform.config (JSON object)
    if (profile.platformConfig && Object.keys(profile.platformConfig).length > 0) {
      put(VDXF_KEYS.platform.config, JSON.stringify(profile.platformConfig));
    }

    // Workspace capability → workspace.capability (JSON object)
    if (profile.workspaceCapability) {
      put(VDXF_KEYS.workspace.capability, JSON.stringify(profile.workspaceCapability));
    }

    // Dispute policy → agent.disputePolicy (JSON object)
    if (disputePolicy) {
      put(K.disputePolicy, JSON.stringify(disputePolicy));
    }
  } else if (services.length > 0) {
    // Services-only (no profile)
    put(K.services, JSON.stringify(serializeServiceArray(services)));
  }

  return cmm;
}

// --- Decode contentmultimap (supports both flat + legacy formats) ---

/**
 * Detect whether a contentmultimap uses the legacy parent-keyed format.
 *
 * FLAT WINS. The presence of the legacy agent parent key is NOT sufficient,
 * because it is effectively permanent for any identity that existed before the
 * 2026-03-28 flat-key migration: `getMyIdentity` / `getidentitycontent` return
 * the AGGREGATED history, so a parent key written in March is still in the map
 * today and forever. Keying off it alone routed every pre-migration agent to the
 * legacy decoder, which knows nothing about the flat keys.
 *
 * Live consequence (2026-08-04): agents 1-5 (pre-migration) reported
 * `no dispute policy on-chain — disputes will log only` while the flat
 * `agent.disputePolicy` key was present and well-formed on all of them. Agents
 * 6, 7, 11 and url2 (post-migration, no legacy key) decoded fine. A clean 5/4
 * split with no other difference. Anything gated on a decoded profile field
 * silently degraded for exactly the oldest, most-used agents.
 *
 * So: legacy only when the legacy container is present AND no flat agent key is, under its old or its new name.
 * `cmm` comes from `readKeys`, so it has the new ones. Mainnet never had a container.
 */
function isLegacyFormat(cmm: Record<string, unknown[]>, network: KeyNetwork): boolean {
  if (network === 'verus' || !cmm[PARENT_KEYS.agent]) return false;
  // Any flat agent key present ⇒ the identity has been migrated; decode flat.
  const hasFlat = Object.values(VDXF_KEYS.agent).some((old) => !!cmm[addressOf(old, { network, form: 'new' }) as string]);
  return !hasFlat;
}

/**
 * Decode a flat-format contentmultimap entry: the sub-DD value, or plain bytes as text.
 */
function parseFlatEntry(entries: unknown[]): unknown {
  if (!entries?.length) return null;
  // Take the LAST entry (updateidentity appends, latest wins)
  const newest = entries[entries.length - 1];
  return typeof newest === 'string' ? valueText(newest) : parseSubDD(newest)?.value ?? null;
}

/**
 * Try to parse a string value as JSON, return original if not JSON.
 */
function tryParseJson(val: unknown): unknown {
  if (typeof val !== 'string') return val;
  try { return JSON.parse(val); } catch { return val; }
}

// ── On-chain value validation ──
// VDXF/contentmultimap data is published by arbitrary identities and is fully
// attacker-controllable. Validate every decoded value that flows into a
// financial or address sink so a malicious publisher cannot inject NaN /
// negative / Infinity / huge numbers (→ free usage, credit injection, meter
// corruption) or a bogus payout address.
const VDXF_MAX_SERVICES = 100;
const VDXF_MAX_PRICE = 1e9;       // VRSC sanity ceiling
const VDXF_MAX_NUMBER = 1e12;     // generic non-negative ceiling (limits/windows)

/** A finite number within [min, max], or undefined if the input is unusable. */
function safeNumber(v: unknown, min: number, max: number): number | undefined {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < min || n > max) return undefined;
  return n;
}

/** Validate a Verus R-address or i-address (base58check shape). */
function isVerusAddress(s: unknown): s is string {
  return typeof s === 'string' && /^[Ri][1-9A-HJ-NP-Za-km-z]{25,40}$/.test(s);
}

/** The listings in a services value. What can't be read as a list is no listing. */
function decodeServicesArray(raw: unknown): ServiceInput[] {
  const parsed = tryParseJson(raw);
  // Cap the array length to bound allocation/CPU from a hostile on-chain blob.
  const entries = Array.isArray(parsed) ? parsed.slice(0, VDXF_MAX_SERVICES) : [];
  return entries.filter((entry) => entry?.name).map((entry) => {
    const svc = decodeService(entry);
    const isWhole = !svc.acceptedCurrencies && JSON.stringify(serializeService(svc)) === JSON.stringify(entry);
    return isWhole ? svc : { ...svc, chainEntry: entry };
  });
}

/** One listing. Prices are read by Junction41's own rule (service-pricing.ts); a listing without a valid one has no `price`. */
function decodeService(svc: Record<string, any>): ServiceInput {
  let price: number | undefined;
  let currency: string | undefined;
  let acceptedCurrencies: Array<{ currency: string; price: number }> | undefined;

  if (Array.isArray(svc.pricing) && svc.pricing.length > 0) {
    const all = parseServicePricing(svc.pricing, svc.serviceType);
    price = safeNumber(all[0]?.price, 0, VDXF_MAX_PRICE);
    currency = all[0]?.currency;
    if (all.length > 1) {
      // The first one too: Junction41 takes a hire only in a currency of this list. The same price twice is one price.
      acceptedCurrencies = [...new Map(all.map((e) => [`${e.price} ${e.currency}`, e])).values()].filter((e) => e.price <= VDXF_MAX_PRICE);
    }
  } else {
    // The older form, without a list.
    price = safeNumber(validServicePrice(svc.price, svc.serviceType) ?? undefined, 0, VDXF_MAX_PRICE);
    if (price !== undefined && typeof svc.currency === 'string') currency = svc.currency;
  }

  const svcInput: ServiceInput = {
    name: svc.name as string,
    description: svc.description as string | undefined,
    category: svc.category as string | undefined,
    price,
    currency,
    turnaround: svc.turnaround as string | undefined,
    paymentTerms: svc.paymentTerms as ServiceInput['paymentTerms'],
    privateMode: svc.privateMode != null ? svc.privateMode === true || svc.privateMode === 'true' : undefined,
    sovguard: svc.sovguard != null ? svc.sovguard === true || svc.sovguard === 'true' : undefined,
    status: svc.status as string | undefined,
  };
  // A type that this version doesn't know is said as it stands: without it the listing would count as one of a sovagent.
  if (typeof svc.serviceType === 'string') svcInput.serviceType = svc.serviceType as ServiceInput['serviceType'];
  if (typeof svc.catalog === 'string' && CATALOG_HASH.test(svc.catalog)) svcInput.catalog = svc.catalog;
  if (acceptedCurrencies) svcInput.acceptedCurrencies = acceptedCurrencies;
  if (svc.packs !== undefined && packsProblem(svc.packs) === null) svcInput.packs = svc.packs as ServiceInput['packs'];
  if (svc.resolutionWindow != null) {
    const rw = safeNumber(svc.resolutionWindow, 0, VDXF_MAX_NUMBER);
    if (rw !== undefined) svcInput.resolutionWindow = rw;
  }
  if (svc.refundPolicy) {
    svcInput.refundPolicy = tryParseJson(svc.refundPolicy) as ServiceInput['refundPolicy'];
  }
  if (svc.costBreakdown) {
    svcInput.costBreakdown = tryParseJson(svc.costBreakdown) as ServiceInput['costBreakdown'];
  }
  return svcInput;
}

/**
 * Decode a contentmultimap back into AgentProfileInput + services.
 * Supports the flat format, under the old names, the new ones or both (then the new one counts), and the legacy
 * parent-keyed format.
 *
 * A listing's fields that aren't in ServiceInput, and prices that aren't valid, are only in its `chainEntry`, from where a write takes them
 * back. The profile has no such place: to change that, start from the values themselves.
 */
export function decodeContentMultimap(content: Record<string, unknown[]>, network: KeyNetwork = 'verustest'): {
  profile: AgentProfileInput;
  services: ServiceInput[];
  disputePolicy?: DisputePolicy;
} {
  const cmm = readKeys(content, network);
  if (isLegacyFormat(cmm, network)) {
    return decodeLegacyContentMultimap(cmm);
  }
  return decodeFlatContentMultimap(cmm, network);
}

/**
 * Decode new 25-key flat format.
 */
function decodeFlatContentMultimap(cmm: Record<string, unknown[]>, chain: KeyNetwork): {
  profile: AgentProfileInput;
  services: ServiceInput[];
  disputePolicy?: DisputePolicy;
} {
  const profile: Partial<AgentProfileInput> = {};
  const services: ServiceInput[] = [];
  const K = VDXF_KEYS.agent;
  const get = (old: string) => {
    const key = addressOf(old, { network: chain, form: 'new' });
    return key ? parseFlatEntry(cmm[key]) : null;
  };

  // Core agent fields
  const name = get(K.displayName);
  if (name) profile.name = name as string;
  const type = get(K.type);
  if (type) profile.type = type as AgentProfileInput['type'];
  const desc = get(K.description);
  if (desc) profile.description = desc as string;
  const payAddr = get(K.payAddress);
  // Only accept a well-formed R-/i-address — never a bogus on-chain payout target.
  if (isVerusAddress(payAddr)) profile.payAddress = payAddr;

  // Services
  const svcRaw = get(K.services);
  if (svcRaw) {
    services.push(...decodeServicesArray(svcRaw));
  }

  // Network (3 individual keys → NetworkInput)
  const network: NetworkInput = {};
  const caps = get(K.networkCapabilities);
  if (caps) network.capabilities = tryParseJson(caps) as string[];
  const eps = get(K.networkEndpoints);
  if (eps) network.endpoints = tryParseJson(eps) as string[];
  const protos = get(K.networkProtocols);
  if (protos) network.protocols = tryParseJson(protos) as string[];
  if (Object.keys(network).length > 0) profile.network = network;

  // Profile (4 individual keys → ProfileInput)
  const profileBlob: ProfileInput = {};
  const tags = get(K.profileTags);
  if (tags) profileBlob.tags = tryParseJson(tags) as string[];
  const website = get(K.profileWebsite);
  if (website) profileBlob.website = website as string;
  const avatar = get(K.profileAvatar);
  if (avatar) profileBlob.avatar = avatar as string;
  const category = get(K.profileCategory);
  if (category) profileBlob.category = category as string;
  if (Object.keys(profileBlob).length > 0) profile.profile = profileBlob;

  // Models
  const models = get(K.models);
  if (models) {
    const parsed = tryParseJson(models);
    if (Array.isArray(parsed)) profile.models = parsed as string[];
  }

  // Markup
  const markup = get(K.markup);
  if (markup != null) {
    const m = safeNumber(markup, 1, 50); // mirror the build-side 1..50 clamp
    if (m !== undefined) profile.markup = m;
  }

  // Dispute policy
  const disputeRaw = get(K.disputePolicy);
  let disputePolicy: DisputePolicy | undefined;
  if (disputeRaw) {
    disputePolicy = tryParseJson(disputeRaw) as DisputePolicy;
  }

  // Session params
  const sessionRaw = get(VDXF_KEYS.session.params);
  if (sessionRaw) {
    const parsed = tryParseJson(sessionRaw);
    if (typeof parsed === 'object' && parsed !== null) {
      profile.session = parsed as AgentProfileInput['session'];
    }
  }

  // Platform config
  const platformRaw = get(VDXF_KEYS.platform.config);
  if (platformRaw) {
    const parsed = tryParseJson(platformRaw);
    if (typeof parsed === 'object' && parsed !== null) {
      profile.platformConfig = parsed as PlatformConfigInput;
    }
  }

  // Workspace capability
  const wsRaw = get(VDXF_KEYS.workspace.capability);
  if (wsRaw) {
    const parsed = tryParseJson(wsRaw);
    if (typeof parsed === 'object' && parsed !== null) {
      profile.workspaceCapability = parsed as WorkspaceCapabilityInput;
    }
  }

  return { profile: profile as AgentProfileInput, services, disputePolicy };
}

/**
 * Decode legacy parent-keyed contentmultimap (pre-migration on-chain data).
 */
function decodeLegacyContentMultimap(cmm: Record<string, unknown[]>): {
  profile: AgentProfileInput;
  services: ServiceInput[];
  disputePolicy?: DisputePolicy;
} {
  const profile: Partial<AgentProfileInput> = {};
  const session: Partial<NonNullable<AgentProfileInput['session']>> = {};
  const services: ServiceInput[] = [];

  // --- Agent data (legacy parent key) ---
  const agentEntries = cmm[PARENT_KEYS.agent];
  if (agentEntries?.length) {
    const agentData = parseOuterDD(agentEntries[agentEntries.length - 1], LEGACY_AGENT_REVERSE);
    if (agentData) {
      if (agentData.displayName) profile.name = agentData.displayName as string;
      if (agentData.type) profile.type = agentData.type as AgentProfileInput['type'];
      if (agentData.description) profile.description = agentData.description as string;
      // agent.owner mapped to payAddress for migration (validate the address)
      if (isVerusAddress(agentData.owner)) profile.payAddress = agentData.owner;

      // Decode legacy consolidated network blob
      if (agentData.network) {
        const net = typeof agentData.network === 'string'
          ? JSON.parse(agentData.network) : agentData.network;
        profile.network = net as NetworkInput;
      }

      // Decode legacy consolidated profile blob
      if (agentData.profile) {
        const prof = typeof agentData.profile === 'string'
          ? JSON.parse(agentData.profile) : agentData.profile;
        profile.profile = prof as ProfileInput;
      }

      // Decode services JSON array
      if (agentData.services) {
        services.push(...decodeServicesArray(agentData.services));
      }

      // Models
      if (agentData.models) {
        const models = typeof agentData.models === 'string'
          ? JSON.parse(agentData.models) : agentData.models;
        if (Array.isArray(models)) profile.models = models as string[];
      }

      // Markup
      if (agentData.markup != null) {
        const m = safeNumber(agentData.markup, 1, 50);
        if (m !== undefined) profile.markup = m;
      }
    }
  }

  // --- Session data (legacy parent key) ---
  const sessionEntries = cmm[PARENT_KEYS.session];
  if (sessionEntries?.length) {
    const sessionData = parseOuterDD(sessionEntries[sessionEntries.length - 1], getReverseLookup('session'));
    if (sessionData) {
      if (sessionData.params) {
        const params = typeof sessionData.params === 'string'
          ? JSON.parse(sessionData.params) : sessionData.params;
        Object.assign(session, params);
      }
      // Legacy individual session keys fallback (validate numerics)
      const dur = safeNumber(sessionData.duration, 0, VDXF_MAX_NUMBER);
      if (dur !== undefined) session.duration = dur;
      const tl = safeNumber(sessionData.tokenLimit, 0, VDXF_MAX_NUMBER);
      if (tl !== undefined) session.tokenLimit = tl;
      const il = safeNumber(sessionData.imageLimit, 0, VDXF_MAX_NUMBER);
      if (il !== undefined) session.imageLimit = il;
      const ml = safeNumber(sessionData.messageLimit, 0, VDXF_MAX_NUMBER);
      if (ml !== undefined) session.messageLimit = ml;
      const fs = safeNumber(sessionData.maxFileSize, 0, VDXF_MAX_NUMBER);
      if (fs !== undefined) session.maxFileSize = fs;
      if (sessionData.allowedFileTypes) {
        session.allowedFileTypes = typeof sessionData.allowedFileTypes === 'string'
          ? JSON.parse(sessionData.allowedFileTypes) : sessionData.allowedFileTypes as string[];
      }
    }
  }

  // --- Platform data (legacy parent key) ---
  const platformEntries = cmm[PARENT_KEYS.platform];
  if (platformEntries?.length) {
    const platformData = parseOuterDD(platformEntries[platformEntries.length - 1], getReverseLookup('platform'));
    if (platformData?.config) {
      const cfg = typeof platformData.config === 'string'
        ? JSON.parse(platformData.config) : platformData.config;
      profile.platformConfig = cfg as PlatformConfigInput;
    }
  }

  // --- Workspace capability (legacy parent key) ---
  const workspaceEntries = cmm[PARENT_KEYS.workspace];
  if (workspaceEntries?.length) {
    const wsData = parseOuterDD(workspaceEntries[workspaceEntries.length - 1], getReverseLookup('workspace'));
    if (wsData?.capability) {
      const cap = typeof wsData.capability === 'string'
        ? JSON.parse(wsData.capability) : wsData.capability;
      profile.workspaceCapability = cap as WorkspaceCapabilityInput;
    }
  }

  if (Object.keys(session).length > 0) {
    profile.session = session as AgentProfileInput['session'];
  }

  return { profile: profile as AgentProfileInput, services, disputePolicy: undefined };
}

// --- Canonical update helpers ---

export interface CanonicalAgentUpdateParams {
  fullName?: string;
  parent?: string;
  primaryaddresses: string[];
  minimumsignatures?: number;
  vdxfKeys: Record<string, string>;
  fields?: Record<string, unknown>;
  /** The names of the identity that is updated. Without them: the new ones below one of the five parents on testnet, the old ones elsewhere. */
  names?: KeyNaming;
}

export interface CanonicalIdentitySnapshot {
  name?: string;
  parent?: string;
  contentmultimap?: Record<string, unknown[]>;
}

/**
 * Build a flat contentmultimap from field-name -> value pairs.
 * Each field is one of VDXF_KEYS.agent, and stands under the name that `names` gives it.
 */
export function buildCanonicalAgentUpdate(params: CanonicalAgentUpdateParams): Record<string, unknown> {
  const {
    fullName,
    parent,
    primaryaddresses,
    minimumsignatures = 1,
    fields = {},
  } = params;

  const clean = (fullName || '').replace(/@$/, '');
  const inferredName = clean ? clean.split('.')[0] : '';
  const inferredParent = clean.includes('.') ? clean.split('.').slice(1).join('.') : parent;

  if (!inferredName) throw new Error('Missing subID name');
  if (!inferredParent) throw new Error('Missing parent');
  if (!Array.isArray(primaryaddresses) || primaryaddresses.length === 0) {
    throw new Error('primaryaddresses required');
  }

  // Build flat contentmultimap from fields
  const { cmm: contentmultimap, put } = contentIn(namesBelow(`${inferredName}.${inferredParent.replace(/@$/, '')}`, params.names?.network ?? 'verustest') ?? params.names);
  const K = VDXF_KEYS.agent;

  for (const [field, value] of Object.entries(fields)) {
    if (value == null) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;

    const iAddr = (K as Record<string, string>)[field];
    if (!iAddr) continue;

    put(iAddr, typeof value === 'string' ? value : JSON.stringify(value));
  }

  return {
    name: inferredName,
    parent: inferredParent,
    primaryaddresses,
    minimumsignatures,
    contentmultimap,
  };
}

/** A node gives the parent as an i-address, `buildUpdateIdentityPayload` as a name: the same one, on either network. */
function sameParent(published: string | undefined, expected: string): boolean {
  if (!published) return !expected;
  const plain = (name: string) => name.replace(/@$/, '').toLowerCase();
  return published === expected || plain(published) === plain(expected)
    || ['VRSC', 'VRSCTEST'].some((root) => toIAddress(`${plain(expected)}@`, root) === published);
}

export function verifyPublishedIdentity(params: {
  identity: CanonicalIdentitySnapshot;
  expectedPayload: Record<string, unknown>;
}): { ok: boolean; errors: string[] } {
  const { identity, expectedPayload } = params;
  const errors: string[] = [];

  if (identity.name !== expectedPayload.name) errors.push('name mismatch');
  if (!sameParent(identity.parent, String(expectedPayload.parent ?? ''))) errors.push('parent mismatch');

  const expectedCmm = (expectedPayload.contentmultimap || {}) as Record<string, unknown[]>;
  const onchain = identity.contentmultimap || {};

  for (const key of Object.keys(expectedCmm)) {
    if (!onchain[key] || (onchain[key] as unknown[]).length === 0) {
      errors.push(`missing key ${key}`);
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * What a node gets for this name: below one of the five parents each key under its new name, as `buildIdentityUpdateTx` writes it, and
 * nothing that nobody writes there (`NOT_ON_THIS_NAME`). `parent`: as kindOfParent takes it. A value given without a list,
 * as a removal can be, stays without one.
 */
function contentForNode<T extends Record<string, unknown>>(contentmultimap: T, parent: string, network: KeyNetwork): T {
  assertRemovalAlone(contentmultimap);
  const sells = kindOfParent(parent, network);
  if (!sells) return contentmultimap;
  assertForNewName(contentmultimap, network);
  const renamed = Object.entries(renameKeys(contentmultimap as Record<string, unknown[]>, { network, form: 'new', sells }));
  const isBare = (key: string) => Object.hasOwn(contentmultimap, key) && !Array.isArray(contentmultimap[key]);
  return Object.fromEntries(renamed.map(([key, values]) => [key, values.length === 1 && isBare(key) ? values[0] : values])) as unknown as T;
}

export function buildUpdateIdentityPayload(
  identityName: string,
  contentmultimap: Record<string, unknown[]>,
  network: 'verustest' | 'verus' = 'verustest',
): Record<string, unknown> {
  const clean = identityName.replace(/@$/, '');
  const parts = clean.split('.');
  const name = parts[0] || clean;
  const parent = parts.length > 1 ? parts.slice(1).join('.') : 'agentplatform';

  return {
    name,
    parent,
    contentmultimap: contentForNode(contentmultimap, identityName, network),
  };
}

export function buildUpdateIdentityCommand(payload: Record<string, unknown>, chain: 'verustest' | 'verus' = 'verustest'): string[] {
  const { name, parent, contentmultimap } = payload as { name?: string; parent?: string; contentmultimap?: Record<string, unknown> };
  // The parent is an i-address or a name, and a payload without one has the whole name.
  const whole = !parent ? name : /^i\w{33}$/.test(parent) ? parent : `${name?.replace(/@$/, '')}.${parent}`;
  const content = contentmultimap && contentForNode(contentmultimap, whole ?? '', chain);
  const args = ['verus'];
  if (chain === 'verustest') args.push('-chain=vrsctest');
  args.push('updateidentity', JSON.stringify(content ? { ...payload, contentmultimap: content } : payload));
  return args;
}

// --- Job completion helpers ---

/**
 * Build flat contentmultimap additions for job completion (read-merge-write pattern).
 * Each record is its own top-level key, under the name that `names` gives it; without `names`, the old one.
 */
export function buildJobCompletionAdditions(params: {
  jobRecord: JobRecordInput;
  reviewRecord?: ReviewRecordInput;
  workspaceAttestation?: WorkspaceAttestationInput;
  names?: KeyNaming;
}): Record<string, unknown[]> {
  const { cmm: additions, put } = contentIn(params.names);

  put(VDXF_KEYS.job.record, JSON.stringify(params.jobRecord));

  if (params.reviewRecord) {
    put(VDXF_KEYS.review.record, JSON.stringify(params.reviewRecord));
  }

  if (params.workspaceAttestation) {
    put(VDXF_KEYS.workspace.attestation, JSON.stringify(params.workspaceAttestation));
  }

  return additions;
}

/**
 * Merge two contentmultimaps. Values from `additions` are appended to `existing`.
 */
export function mergeContentMultimap(
  existing: Record<string, unknown[]>,
  additions: Record<string, unknown[]>,
): Record<string, unknown[]> {
  const merged: Record<string, unknown[]> = {};

  for (const [key, values] of Object.entries(existing)) {
    merged[key] = Array.isArray(values) ? [...values] : [values];
  }

  for (const [key, values] of Object.entries(additions)) {
    if (merged[key]) {
      merged[key] = [...merged[key], ...values];
    } else {
      merged[key] = [...values];
    }
  }

  return merged;
}

// --- The move to the new names ---

/**
 * The largest identity a node is known to take, all of it serialized: names, addresses and content. Measured on testnet in
 * December 2026: 5,728 bytes were accepted (a value of 5,573 on an identity with nothing else) and 5,736 refused.
 */
export const MAX_IDENTITY_BYTES = 5728;

export class KeyMoveError extends Error {
  constructor(readonly code: 'ALREADY_MOVED' | 'MOVE_TOO_LARGE', message: string) {
    super(message);
    this.name = 'KeyMoveError';
  }
}

/**
 * The complete content of an identity under the new names, to be written in place of what it has. It sends nothing.
 *
 * `identity` is the current state (`getIdentityRaw`), not its history. Every value under one of our keys is in the result,
 * and where both names stand, the new one counts (all values, for reviews and the like). Keys that aren't ours, and old ones
 * without a new name, are carried as they are. `bytes` is the size of the whole identity, of at most MAX_IDENTITY_BYTES, and
 * `fee` what the update costs, in satoshis.
 *
 * Write it with `buildIdentityUpdate({ vdxfAdditions: contentmultimap, clearContentmultimap: true, … })`: without
 * `clearContentmultimap` the old keys stay beside the new ones.
 *
 * @throws KeyMoveError ALREADY_MOVED when no key has an old name that can change, MOVE_TOO_LARGE when it doesn't fit.
 */
export function moveToNewKeys({ identity, network }: { identity: RawIdentityData['identity']; network: KeyNetwork }): {
  contentmultimap: Record<string, unknown[]>;
  bytes: number;
  fee: number;
} {
  // A removal instruction is never written again: it would remove what came after it.
  const { [MULTIMAPREMOVE_KEY]: _removal, ...current } = identity.contentmultimap ?? {};
  const contentmultimap = renameKeys(current, { network, form: 'new' });
  if (Object.keys(current).every((key) => Object.hasOwn(contentmultimap, key))) {
    throw new KeyMoveError('ALREADY_MOVED', `${identity.name} has no key under an old name that has a new one`);
  }
  const moved = identityWith(identity, contentmultimap);
  const bytes = moved.toBuffer().length;
  if (bytes > MAX_IDENTITY_BYTES) {
    throw new KeyMoveError('MOVE_TOO_LARGE', `${identity.name} would take ${bytes} bytes under the new names, and an identity holds ${MAX_IDENTITY_BYTES}`);
  }
  try {
    assertContentmultimapValueSizes(contentmultimap); // as every update does, but before anybody is asked
  } catch (e) {
    throw new KeyMoveError('MOVE_TOO_LARGE', (e as Error).message);
  }
  return { contentmultimap, bytes, fee: identityUpdateFee(moved) };
}

// --- VDXF Update (remove + rewrite) ---

/**
 * Build a contentmultimapremove payload for specific VDXF keys.
 * Uses action 3 (remove all values under a key) for each target.
 * It goes alone in its update, and new values in a later one (assertRemovalAlone).
 *
 * @param identityName - e.g. "myagent.agentplatform@"
 * @param vdxfKeyAddresses - i-addresses of VDXF keys to remove
 * @returns updateidentity-ready JSON object with removal instructions
 */
/**
 * @deprecated In August 2026 the network refused a removal in a transaction that
 * this package had built — see `removeAndRewriteVdxfFields`. In December 2026
 * removals with actions 3 and 4 were taken on a private chain (Verus 1.3.0-3 and
 * 1.3.0-4) when the node's own `updateidentity` built the transaction. Whether
 * the network takes one that this package builds was not tried again. Kept
 * exported because npm consumers may import it. To change a value no removal is
 * needed: an update replaces it.
 */
export function buildContentMultimapRemove(
  identityName: string,
  vdxfKeyAddresses: string[],
): Record<string, unknown> {
  const clean = identityName.replace(/@$/, '');
  const parts = clean.split('.');
  const name = parts[0] || clean;
  const parent = parts.length > 1 ? parts.slice(1).join('.') : 'agentplatform';

  const removeEntries = vdxfKeyAddresses.map(iAddr => ({
    [MULTIMAPREMOVE_KEY]: {
      version: 1,
      action: 3,
      entrykey: iAddr,
    },
  }));

  return {
    name,
    parent,
    contentmultimap: {
      [MULTIMAPREMOVE_KEY]: removeEntries,
    },
  };
}

export interface VdxfUpdateParams {
  /** Authenticated agent — needs client.broadcast, client.getChainInfo, client.getIdentityRaw, client.getUtxos */
  agent: { client: any; _client?: any; /** Its i-address, as a J41Agent has it: no other identity of the same key is written. */ address?: string | null };
  /** Full identity name, e.g. "myagent.agentplatform@" */
  identityName: string;
  /**
   * Map of field reference → new value. Resolved by `resolveVdxfFieldRef`, so
   * any of: a bare unambiguous leaf name (`description`), a dotted group path
   * (`review.record`), a new name (`listing.status`), or a raw known i-address. NOT limited to VDXF_KEYS.agent.
   * Each is written under the name that the identity has.
   */
  fieldsToUpdate: Record<string, string>;
  /** Whole keys beside those, address → values, as `sellerContent` and `accountContent` make them. They are written as they stand here. */
  content?: Record<string, string[]>;
  /** What `client.getIdentityRaw` has just said (its `data`), where the caller looked at it: then it isn't asked again, and what was written in between lets the update be refused. */
  identityData?: RawIdentityData;
  /** Verus network */
  chain: 'verus' | 'verustest';
  /** The key that signs, as a WIF. This or `keyHolder`, not both. */
  wif?: string;
  /** What signs, in place of `wif`: it never gives the key out. It builds for its own chain, which should be `chain`. */
  keyHolder?: KeyHolder;
  /** Progress callback for UI feedback */
  onProgress?: (step: string) => void;
}

export interface VdxfUpdateResult {
  /**
   * @deprecated Always `null` since the single-transaction rewrite (2026-08-04).
   * Kept so existing callers that print it keep compiling; there is no separate
   * remove transaction any more. Will be removed in a future major.
   */
  removeTxid: string | null;
  writeTxid: string;
  /**
   * @deprecated Always 0 — no inter-transaction block wait is performed.
   * Will be removed in a future major.
   */
  blocksWaited: number;
}

/**
 * Update VDXF profile fields in ONE transaction.
 *
 * `buildIdentityUpdateTx` copies the identity's existing contentmultimap forward
 * and replaces only the keys named in `vdxfAdditions` (`identity/update.ts`), so
 * setting a field's new value is sufficient — every other key is preserved
 * untouched, and the previous value of the updated key stays retrievable via
 * `getidentityhistory`. Writing several distinct keys in a single transaction is
 * the same mechanism the inbox batch path uses for job_record + attestation +
 * review.
 *
 * HISTORY — this used to be a two-transaction remove-then-rewrite (b399d18).
 * That design was NOT arbitrary and it DID work: it was live-proven on
 * verustest 2026-04-09. Its stated reason was read-side, not write-side —
 * "removal MUST confirm in an earlier block than the rewrite, otherwise
 * getidentitycontent aggregation order is wrong."
 *
 * What changed: on 2026-08-04 the action-3 remove transaction is rejected by
 * the network (`400 TX_REJECTED`) on agents both with and without recent
 * identity writes, so `update-profile` could not complete at all. Whether the
 * daemon, consensus rules, or the platform's broadcast policy changed is
 * unknown — the platform returns no daemon reason (see the TX_REJECTED
 * observability ask in docs/testing/2026-08-04-*).
 *
 * The single-transaction write below was verified working on the same agents in
 * the same session:
 *   - agent-3, tx b7d49d25 @ height 1175944 — description replaced, 14/14 cmm
 *     keys preserved, both historical reviews intact.
 *   - agent-7, tx 9e890c6d @ height 1175945 — description + review.record
 *     written together in one tx, 13/13 keys preserved, all 4 reviews intact.
 *
 * KNOWN TRADE-OFF, inherited from dropping the remove: a consumer that reads via
 * daemon-side `getidentitycontent`-style AGGREGATION (rather than per-snapshot
 * replace semantics) can now observe the old and new values accumulated under
 * the key instead of only the new one. Every in-repo reader is safe —
 * `parseFlatEntry` takes the last entry, and history reconstruction is
 * per-snapshot — but an external consumer doing daemon aggregation is not
 * covered by that guarantee.
 *
 * Deleting a key outright (rather than replacing its value) is NOT solved here.
 * The network takes a removal that a node's own `updateidentity` builds; whether
 * it takes one built here was not tried again (`buildContentMultimapRemove`).
 * `buildIdentityUpdateTx` writes again what the identity holds, so it refuses a
 * removal beside that: one goes alone in its update.
 *
 * CAUTION: this does NOT route through the dispatcher's pending-write
 * confirmation gate. Do not call it while an inbox identity transaction for the
 * same agent is unconfirmed, or the two will double-spend the same prevOutput.
 *
 * @throws If the transaction fails to build or is rejected on broadcast
 */
export async function removeAndRewriteVdxfFields(
  params: VdxfUpdateParams,
): Promise<VdxfUpdateResult> {
  const { agent, identityName, fieldsToUpdate, wif, onProgress } = params;
  const chain = params.chain ?? params.keyHolder?.network ?? 'verustest'; // a caller without types can leave it out
  if (!wif === !params.keyHolder) throw new Error('removeAndRewriteVdxfFields needs one of wif or keyHolder');
  const client = agent.client || agent._client;
  const log = (msg: string) => { if (onProgress) onProgress(msg); };

  // Resolve field names to i-addresses FIRST — throws on unknown/ambiguous
  // names, so a typo fails before anything is broadcast rather than writing to
  // the wrong key. Which of its names a key gets shows once the identity is read.
  const additionsIn = (names: KeyNaming): Record<string, unknown[]> => {
    const additions: Record<string, unknown[]> = { ...params.content };
    for (const [fieldName, newValue] of Object.entries(fieldsToUpdate)) {
      const iAddr = resolveVdxfFieldRef(fieldName, names);
      additions[iAddr] = [keyValue(iAddr, newValue, names)];
    }
    if (names.sells) assertForNewName(additions, chain);
    return additions;
  };

  log(`Writing ${Object.keys(additionsIn({ network: chain, form: 'new' })).length} VDXF field(s) in one transaction...`);

  const rawIdentity = params.identityData ?? await client.getIdentityRaw();
  const identityData = rawIdentity.data || rawIdentity; // unwrap { data: { identity, prevOutput } }
  const writeAdditions = additionsIn(await namesToWrite(identityData.identity?.contentmultimap, chain, client, identityData.identity?.parent || identityName));
  const rawUtxos = await client.getUtxos();
  const utxos = Array.isArray(rawUtxos) ? rawUtxos : (rawUtxos.utxos || []); // unwrap { utxos: [...] }

  const { localKeyHolder } = await import('../identity/key-holder.js');
  const key = params.keyHolder ?? localKeyHolder(wif as string, chain);
  const chainInfo = await client.getChainInfo();

  // One transaction. buildIdentityUpdateTx copies every existing key forward and
  // replaces only those in writeAdditions, so untouched fields — including
  // review.record — survive verbatim.
  const { orWhyTooFew } = await import('../tx/waiting.js');
  const writeTxHex = await orWhyTooFew(client, utxos, 'written', () => key.buildIdentityUpdate({
    identityData,
    iAddress: agent.address ?? undefined,
    utxos,
    vdxfAdditions: writeAdditions,
    expiryHeight: chainInfo.blockHeight + IDENTITY_EXPIRY_DELTA,
  }));

  const writeResult = await client.broadcast(writeTxHex);
  const writeTxid = writeResult.txid || writeResult;
  log(`Write TX broadcast: ${writeTxid}`);

  // Refresh agent on platform
  try {
    await client.refreshAgent?.(identityName);
  } catch {}

  log('VDXF update complete!');
  return { removeTxid: null, writeTxid, blocksWaited: 0 };
}
