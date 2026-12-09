/**
 * WaveSpeed shared helpers (isolated, dependency-free).
 *
 * Used only by waveSpeedMediaUpload.ts and waveSpeedAvatarAdapter.ts.
 * Server-side only: the API key must never reach the browser bundle.
 *
 * Rules enforced here:
 * - Fetch is injectable (tests never touch the network).
 * - Diagnostics are sanitized: no API key, no Bearer tokens, no URLs.
 * - Only https URLs without credentials and without IP literals / localhost are accepted.
 */

export const WAVESPEED_API_BASE_URL = 'https://api.wavespeed.ai';
export const WAVESPEED_API_HOST = 'api.wavespeed.ai';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface WaveSpeedDeps {
  /** Defaults to process.env.WAVESPEED_API_KEY (server-side only). */
  apiKey?: string;
  /** Defaults to global fetch. Inject a mock in tests. */
  fetchImpl?: FetchLike;
  /** Per-request timeout in ms. */
  timeoutMs?: number;
  /**
   * Window 1: evaluated IMMEDIATELY before the single submit POST. Returning false (or throwing) blocks the
   * POST: nothing is sent and the adapter reports SUBMISSION_UNKNOWN (conservative; never an auto-refund).
   * Submit only. Poll / quote / upload calls never use it.
   */
  preSendGuard?: () => Promise<boolean> | boolean;
}

export function resolveApiKey(deps: WaveSpeedDeps): string | null {
  const key = (deps.apiKey ?? process.env.WAVESPEED_API_KEY ?? '').trim();
  return key.length > 0 ? key : null;
}

export function resolveFetch(deps: WaveSpeedDeps): FetchLike {
  return deps.fetchImpl ?? ((input, init) => fetch(input, init));
}

/**
 * Removes URLs, Bearer tokens and known secret literals from free text.
 * Output is safe for logs and error messages.
 */
export function sanitizeDiagnostic(text: unknown, secrets: string[] = [], maxLength = 300): string {
  let out = typeof text === 'string' ? text : text == null ? '' : String(text);
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[redacted]');
    }
  }
  out = out.replace(/https?:\/\/[^\s"'<>)]+/gi, '[url-redacted]');
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  return out.length > maxLength ? `${out.slice(0, maxLength)}…` : out;
}

function isIpLiteral(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');
}

/** https only, no userinfo, no localhost / IP literal hosts. Hostname is NOT pinned (providers use dynamic storage hosts). */
export function isSafeHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (isIpLiteral(host)) return false;
  return true;
}

export type TimedFetchOutcome =
  | { kind: 'response'; response: Response }
  | { kind: 'network_error'; timedOut: boolean };

/** Never throws. A thrown/aborted fetch is reported as network_error (the request MAY have reached the provider). */
export async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<TimedFetchOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    return { kind: 'response', response };
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    return {
      kind: 'network_error',
      timedOut: controller.signal.aborted || name === 'AbortError' || name === 'TimeoutError'
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Parses a JSON object body; returns null for empty/invalid/non-object bodies. */
export async function readJsonObject(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = await response.json();
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
