/**
 * Standing-access terms (harness-gateway stage 1, map §3.3): the `contractTerms` object a seller puts inside a
 * listing's existing JSON entry. The buyer, the seller and Junction41 each parse it and hash it, and the hash is signed
 * into J41-CONTRACT as `Terms:`. So the parse must be identical in every repo: the backend has a copy of this module,
 * and both are pinned to test/fixtures/contract-terms-goldens.json.
 *
 * Every price is a decimal string after parsing (never a number), so JCS cannot render it differently anywhere.
 * Anything malformed returns null; nothing here throws.
 */
import { createHash } from 'node:crypto';
import { canonicalize } from 'json-canonicalize';

export type ContractMode = 'per_request' | 'metered_term' | 'pass';
export type TermsKind = 'agent' | 'compute' | 'data' | 'model' | 'general';

export interface ContractTerms {
  modes: ContractMode[];
  unit: string;
  unitPrice: string;
  termOptions: { days: number; passPrice: string }[];
  fairUse: { rps: number; concurrent: number; dailyUnits: number | null };
  capacity: { maxContracts: number; maxConcurrent: number };
  uptimeTarget: number;
  minDeposit: string;
  tokenizer: string | null;
}

/** The canonical order of modes; a listing's modes are deduplicated and sorted into it. */
export const CONTRACT_MODES: readonly ContractMode[] = ['per_request', 'metered_term', 'pass'];

/** Tokenizers `countUnits` implements (map §5 ruling 6). The stage 1C preflight extends this list. */
export const SUPPORTED_TOKENIZERS: readonly string[] = ['j41-utf8-4'];

/** The unit each kind is sold in. Kinds missing here (agent, general) are not sold by contract. */
const UNIT_BY_KIND: Partial<Record<TermsKind, readonly string[]>> = {
  model: ['token'],
  data: ['query'],
  compute: ['cpu_second', 'gpu_minute'],
};

/** D4 fair-use defaults. */
const DEFAULT_RPS = 2;
const DEFAULT_CONCURRENT = 2;
const DEFAULT_UPTIME_TARGET = 95;
const MAX_TERM_OPTIONS = 10;

const DECIMAL = /^(\d{1,10})(?:\.(\d{1,8}))?$/;

/** A non-negative amount as the hire texts write it: up to 8 decimals, no trailing zeros. null if not one. */
export function decimalAmount(v: unknown): string | null {
  let s: string;
  if (typeof v === 'number') {
    if (!Number.isFinite(v) || v < 0 || v >= 1e10) return null;
    s = v.toFixed(8);
  } else if (typeof v === 'string') {
    s = v;
  } else {
    return null;
  }
  const m = DECIMAL.exec(s);
  if (!m) return null;
  const int = m[1].replace(/^0+(?=\d)/, '');
  const frac = (m[2] ?? '').replace(/0+$/, '');
  return frac ? `${int}.${frac}` : int;
}

function positiveInt(v: unknown, max = 1_000_000_000): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The terms of one listing, or null when the entry offers none or offers them malformed. */
export function parseContractTerms(raw: unknown, kind: TermsKind): ContractTerms | null {
  try {
    return parse(raw, kind);
  } catch {
    return null;
  }
}

function parse(raw: unknown, kind: TermsKind): ContractTerms | null {
  if (!isRecord(raw)) return null;
  const units = UNIT_BY_KIND[kind];
  if (!units) return null;

  if (!Array.isArray(raw.modes) || raw.modes.length === 0) return null;
  const modeSet = new Set<ContractMode>();
  for (const m of raw.modes) {
    if (typeof m !== 'string' || !(CONTRACT_MODES as readonly string[]).includes(m)) return null;
    modeSet.add(m as ContractMode);
  }

  const unit = raw.unit === undefined ? units[0] : raw.unit;
  if (typeof unit !== 'string' || !units.includes(unit)) return null;

  const metered = modeSet.has('per_request') || modeSet.has('metered_term');
  const unitPrice = raw.unitPrice === undefined && !metered ? '0' : decimalAmount(raw.unitPrice);
  if (unitPrice === null) return null;
  const minDeposit = raw.minDeposit === undefined ? '0' : decimalAmount(raw.minDeposit);
  if (minDeposit === null) return null;

  const rawOptions = raw.termOptions === undefined ? [] : raw.termOptions;
  if (!Array.isArray(rawOptions) || rawOptions.length > MAX_TERM_OPTIONS) return null;
  const termOptions: { days: number; passPrice: string }[] = [];
  for (const o of rawOptions) {
    if (!isRecord(o)) return null;
    const days = positiveInt(o.days, 365);
    if (days === null) return null;
    const passPrice = o.passPrice === undefined && !modeSet.has('pass') ? '0' : decimalAmount(o.passPrice);
    if (passPrice === null) return null;
    if (termOptions.some((t) => t.days === days)) return null;
    termOptions.push({ days, passPrice });
  }
  termOptions.sort((a, b) => a.days - b.days);
  if ((modeSet.has('pass') || modeSet.has('metered_term')) && termOptions.length === 0) return null;

  const fu = raw.fairUse === undefined ? {} : raw.fairUse;
  if (!isRecord(fu)) return null;
  const rps = fu.rps === undefined ? DEFAULT_RPS : positiveInt(fu.rps, 10_000);
  const concurrent = fu.concurrent === undefined ? DEFAULT_CONCURRENT : positiveInt(fu.concurrent, 10_000);
  const dailyUnits = fu.dailyUnits === undefined || fu.dailyUnits === null ? null : positiveInt(fu.dailyUnits);
  if (rps === null || concurrent === null) return null;
  if (fu.dailyUnits !== undefined && fu.dailyUnits !== null && dailyUnits === null) return null;
  if (modeSet.has('pass') && dailyUnits === null) return null;

  if (!isRecord(raw.capacity)) return null;
  const maxContracts = positiveInt(raw.capacity.maxContracts, 100_000);
  const maxConcurrent = positiveInt(raw.capacity.maxConcurrent, 100_000);
  if (maxContracts === null || maxConcurrent === null) return null;

  const uptimeTarget = raw.uptimeTarget === undefined ? DEFAULT_UPTIME_TARGET : positiveInt(raw.uptimeTarget, 100);
  if (uptimeTarget === null) return null;

  let tokenizer: string | null = null;
  if (kind === 'model') {
    tokenizer = typeof raw.tokenizer === 'string' && SUPPORTED_TOKENIZERS.includes(raw.tokenizer) ? raw.tokenizer : null;
    if (tokenizer === null) {
      // Map §5 ruling 6: metered model access needs a unit both sides can count. Without one, only passes remain.
      modeSet.delete('per_request');
      modeSet.delete('metered_term');
    }
  }
  const modes = CONTRACT_MODES.filter((m) => modeSet.has(m));
  if (modes.length === 0) return null;

  return {
    modes,
    unit,
    unitPrice,
    termOptions,
    fairUse: { rps, concurrent, dailyUnits },
    capacity: { maxContracts, maxConcurrent },
    uptimeTarget,
    minDeposit,
    tokenizer,
  };
}

/** sha256 hex of the JCS of parsed terms: the `Terms:` field of J41-CONTRACT. */
export function termsHash(t: ContractTerms): string {
  return createHash('sha256').update(canonicalize(t), 'utf8').digest('hex');
}
