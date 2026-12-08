/**
 * Hire duration (J41 2026-12-06 plan): the SDK's copy of J41's src/utils/session-length.ts, for the
 * interactive onboarding's hire-length prompt. J41 refuses an agent or dataset listing whose
 * turnaround it can't read (400 SESSION_LENGTH_REQUIRED), so the prompt re-asks until it reads.
 *
 * Readable: trimmed, case-insensitive, `N minute(s)`, `N hour(s)`, `N day(s)`, `Nm`, `Nh`, `Nd`,
 * with at most one space between N and the unit, N an ASCII integer >= 1; clamped to [60, 10080]
 * minutes. The golden vectors in test/hire-duration.test.ts are the list J41, the dispatcher, the
 * dashboard and the MCP server pin.
 */
export const SESSION_MIN_MINUTES = 60;
export const SESSION_MAX_MINUTES = 10080; // 7 days

/** J41's refusal (400 SESSION_LENGTH_REQUIRED), word for word. */
export const SESSION_LENGTH_REQUIRED_MESSAGE = 'Set how long a hire lasts, for example "1 hour" or "24h".';

const UNIT_MINUTES: Record<string, number> = {
  m: 1, minute: 1, minutes: 1,
  h: 60, hour: 60, hours: 60,
  d: 1440, day: 1440, days: 1440,
};

const READABLE = /^(\d+) ?(minutes?|hours?|days?|m|h|d)$/;

/** Session minutes from a listing's turnaround, clamped to [60, 10080]; null when unreadable. */
export function sessionMinutesFromTurnaround(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = READABLE.exec(value.trim().toLowerCase());
  if (!m) return null;
  const n = Number(m[1]);
  if (!(n >= 1)) return null;
  const minutes = n * UNIT_MINUTES[m[2]];
  return Math.min(SESSION_MAX_MINUTES, Math.max(SESSION_MIN_MINUTES, minutes));
}
