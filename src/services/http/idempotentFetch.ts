/**
 * Timeout + bounded retry for IDEMPOTENT, read-only outbound calls ONLY (status polls, lookups, public key fetches).
 *
 * NEVER use this for: generation submission, payment capture/verify, credit grants, provider dispatch or anything
 * whose side effect could be duplicated (including SUBMISSION_UNKNOWN recovery, which must go through reconciliation).
 * For those, use a single attempt with a timeout (`timeoutFetch`) and surface the uncertain outcome.
 */
export interface IdempotentFetchOptions {
  timeoutMs?: number;
  retries?: number; // additional attempts after the first
  backoffMs?: number; // base backoff (exponential, capped)
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class OutboundTimeoutError extends Error {
  readonly code = 'OUTBOUND_TIMEOUT';
  readonly retryable = true;
  constructor(url: string, ms: number) {
    super(`Outbound request timed out after ${ms}ms`);
    // never include the URL query (may hold keys) in the message
    void url;
  }
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/** Single attempt with a hard timeout. Safe for non-idempotent calls (never retries). */
export async function timeoutFetch(
  input: string | URL,
  init: RequestInit = {},
  timeoutMs = 15000,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  if (init.signal) return fetchImpl(input, init);
  try {
    return await fetchImpl(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new OutboundTimeoutError(String(input), timeoutMs);
    }
    throw err;
  }
}

export async function idempotentFetch(input: string | URL, init: RequestInit = {}, opts: IdempotentFetchOptions = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const timeoutMs = opts.timeoutMs ?? 10000;
  const retries = Math.max(0, Math.min(3, opts.retries ?? 2));
  const backoffMs = opts.backoffMs ?? 300;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  void method;
  let lastErr: any;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await timeoutFetch(input, init, timeoutMs, fetchImpl);
      if (isRetryableStatus(res.status) && attempt < retries) {
        await sleep(Math.min(4000, backoffMs * 2 ** attempt));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt >= retries) break;
      await sleep(Math.min(4000, backoffMs * 2 ** attempt));
    }
  }
  throw lastErr;
}
