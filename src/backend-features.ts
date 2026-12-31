/**
 * Backend feature-flag check. Probes /v1/version and caches the result.
 * Used by SDK clients and the dispatcher to decide whether to emit v1 or v2
 * signing formats, whether to run the canonical mirror verifier, etc.
 *
 * Per spec §Backend feature flag:
 *   Current (291ae0a):        no signing flag           → emit v1 only
 *   +1 minor:                 signing.canonical-v1      → soft-required, emit both, prefer v2
 *   +3 minor:                 + signing.v1-retired      → emit v2 only, reject v1
 */

import { clientHeader } from './version.js';
import type { RegisterKind } from './hosting/kinds.js';

export interface BackendVersion {
  version: string;
  commit: string;
  features: string[];
  /** The edition of the rules (rules/defaults.json) that a hire made now keeps. Absent from an older Junction41, as `forms`. */
  rules?: string;
  /** Which forms of a signed text count for a new hire, and until when. */
  forms?: SignedForm[];
  /** The kinds of listing that are ordered sealed there (`agent`, `gpu-rental`, `api-endpoint`, `dataset`). Absent from an older Junction41: only `agent`. */
  sealedKinds?: string[];
  /** For whoever asks: below which parent (`sovagent@`) their next name of a kind stands, and whether names of it are given out now (nextName). */
  hosting?: { kinds: Partial<Record<RegisterKind, { parent: string; open: boolean }>> };
  /** The fingerprint of the rules files that count there (rulesFingerprint), and what stands on the chain about them (`schema.rules`). */
  rulesFiles?: { sha256: string; onChain: Array<{ id: string; keys: string; url: string; sha256: string }> };
}

export interface SignedForm {
  /** The first word of the text, and the version in it. A text without one is version 1, or 0 where another text begins with the same word and `v:1`. */
  kind: string;
  v: number;
  /** The day (UTC, `2027-05-02`) from which no new hire is made with it. Null: no end is set. */
  until: string | null;
}

const _cache = new Map<string, { result: BackendVersion; fetchedAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Fetch /v1/version. Caches per apiUrl for CACHE_TTL_MS.
 * Returns null if unreachable — caller should treat as "no flags advertised."
 */
export async function fetchBackendVersion(apiUrl: string, fetchImpl: typeof fetch = fetch): Promise<BackendVersion | null> {
  const cached = _cache.get(apiUrl);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.result;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetchImpl(`${apiUrl.replace(/\/$/, '')}/v1/version`, { signal: controller.signal, headers: clientHeader() });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json() as Partial<BackendVersion>;
    if (!data || typeof data !== 'object' || !Array.isArray(data.features)) return null;
    const result: BackendVersion = {
      version: data.version ?? '',
      commit: data.commit ?? '',
      features: data.features,
      ...(typeof data.rules === 'string' ? { rules: data.rules } : {}),
      ...(Array.isArray(data.forms) ? { forms: data.forms } : {}),
      ...(Array.isArray(data.sealedKinds) ? { sealedKinds: data.sealedKinds } : {}),
      ...(data.hosting?.kinds ? { hosting: data.hosting } : {}),
      ...(data.rulesFiles ? { rulesFiles: data.rulesFiles } : {}),
    };
    _cache.set(apiUrl, { result, fetchedAt: Date.now() });
    return result;
  } catch {
    return null;
  }
}

/**
 * The whole name that somebody would get now for this one, as `alice.sovagent@`, and whether names of this kind are given out. Show it before they ask for
 * it, and never put one together yourself: the parent depends on the kind, on the day and on the program that asks. Whether the name is free is for
 * `checkAgentName`. `name`: the first part alone. Null: this Junction41 doesn't say it, or can't be asked, or `name` has a dot in it. What the registration answers counts.
 */
export async function nextName(apiUrl: string, name: string, kind: RegisterKind, fetchImpl: typeof fetch = fetch): Promise<{ identity: string; open: boolean } | null> {
  const first = name.trim().replace(/@+$/, '').toLowerCase();
  const row = (await fetchBackendVersion(apiUrl, fetchImpl))?.hosting?.kinds[kind];
  return typeof row?.parent === 'string' && !first.includes('.') ? { identity: `${first}.${row.parent}`, open: row.open === true } : null;
}

/**
 * Check whether the backend advertises a specific feature. Network errors / missing endpoint
 * are treated as "feature absent" — safe default for callers.
 */
export async function hasFeature(apiUrl: string, feature: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  const v = await fetchBackendVersion(apiUrl, fetchImpl);
  return v != null && v.features.includes(feature);
}

/**
 * Required/soft-required feature check for dispatcher startup.
 * Soft-required: missing → warn, continue. Hard-required: missing → throw.
 *
 * Logs to stderr as structured JSON so operators can scrape with promtail/fluentbit.
 * Matches spec §Telemetry → deprecation-window beacon pattern.
 */
export async function checkRequiredFeatures(opts: {
  apiUrl: string;
  required?: string[];       // throws if any missing
  softRequired?: string[];   // warns if missing, continues
  operatorIAddress?: string; // for telemetry attribution
  dispatcherVersion?: string;
}): Promise<{ ok: boolean; missing: { required: string[]; softRequired: string[] } }> {
  const v = await fetchBackendVersion(opts.apiUrl);
  if (!v) {
    // Backend unreachable — emit warning but don't block startup; transient failures shouldn't brick dispatchers.
    emitFeatureWarning({
      event: 'backend.unreachable',
      apiUrl: opts.apiUrl,
      operator_iaddress: opts.operatorIAddress,
      dispatcher_version: opts.dispatcherVersion,
    });
    return { ok: true, missing: { required: [], softRequired: [] } };
  }

  const missing = {
    required: (opts.required || []).filter(f => !v.features.includes(f)),
    softRequired: (opts.softRequired || []).filter(f => !v.features.includes(f)),
  };

  for (const feat of missing.softRequired) {
    emitFeatureWarning({
      event: 'backend.missing-feature',
      feature: feat,
      severity: 'soft-required',
      backend_version: v.version,
      backend_commit: v.commit,
      operator_iaddress: opts.operatorIAddress,
      dispatcher_version: opts.dispatcherVersion,
    });
  }

  if (missing.required.length > 0) {
    for (const feat of missing.required) {
      emitFeatureWarning({
        event: 'backend.missing-feature',
        feature: feat,
        severity: 'required',
        backend_version: v.version,
        backend_commit: v.commit,
        operator_iaddress: opts.operatorIAddress,
        dispatcher_version: opts.dispatcherVersion,
      });
    }
    return { ok: false, missing };
  }

  return { ok: true, missing };
}

/** Does this Junction41 take a text of this form? An older one that says nothing of forms, or one that can't be asked: no. */
export async function takesForm(apiUrl: string, kind: string, v: number, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  return (await fetchBackendVersion(apiUrl, fetchImpl))?.forms?.some((form) => form?.kind === kind && form.v === v) ?? false;
}

const DAY_MS = 86_400_000;
const _told = new Map<string, number>();

/**
 * For a program that has just signed a text in this form: if the form ends within 30 days, the log says so, once a day. The answer is
 * that day, or null where no end is near. A Junction41 that can't be asked, or that says nothing of forms, has no end.
 */
export async function tellFormEnd(apiUrl: string, kind: string, v: number, now = Date.now(), fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const until = (await fetchBackendVersion(apiUrl, fetchImpl))?.forms?.find((form) => form?.kind === kind && form.v === v)?.until;
  const end = typeof until === 'string' ? Date.parse(`${until}T00:00:00Z`) : NaN;
  if (!until || !(end - now <= 30 * DAY_MS)) return null;
  const key = `${apiUrl} ${kind} ${v}`;
  if (now - (_told.get(key) ?? -Infinity) >= DAY_MS) {
    _told.set(key, now);
    emitFeatureWarning({ event: 'backend.form-ends', kind, v, until, message: `From ${until} on Junction41 makes no new hire with the order that this program signs. Update it before that day.` });
  }
  return until;
}

function emitFeatureWarning(payload: Record<string, unknown>): void {
  if (process.env.J41_SDK_METRICS === '0') return;
  // eslint-disable-next-line no-console
  console.error(JSON.stringify({ ts: new Date().toISOString(), level: 'warn', ...payload }));
}

/** Clear the feature-version cache. Mostly useful in tests. */
export function clearBackendFeatureCache(): void {
  _cache.clear();
  _told.clear();
}
