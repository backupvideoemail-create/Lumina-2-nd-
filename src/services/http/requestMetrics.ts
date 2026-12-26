import type express from 'express';

/**
 * Safe request-completion metrics for the existing Cloud Logging / Cloud Monitoring setup.
 *
 * Records ONLY: route template (never the raw URL / query / IDs), HTTP method, status code, duration (ms),
 * correlation ID, slow flag. No emails, phone numbers, tokens, query strings, bodies or media.
 *  - Sends a `Server-Timing: app;dur=<ms>` header (visible in browser DevTools / RUM).
 *  - Keeps a small in-process histogram per route template (bounded) for the admin metrics endpoint.
 *  - Emits ONE structured JSON log line only for slow (>= SLOW_REQUEST_MS) or 5xx requests, so log volume (and
 *    Cloud Logging cost) stays near zero. Per-instance memory; production P95 must come from Cloud Monitoring.
 */
export const DEFAULT_SLOW_REQUEST_MS = 2000;
export const MAX_TRACKED_ROUTES = 200;
const BUCKETS_MS = [50, 100, 250, 500, 1000, 2000, 5000, 10000];

export interface RouteMetric {
  method: string;
  route: string;
  count: number;
  errors5xx: number;
  slow: number;
  totalMs: number;
  maxMs: number;
  buckets: number[]; // counts for BUCKETS_MS, plus a final +Inf bucket
}

const metrics = new Map<string, RouteMetric>();

export function routeTemplate(req: express.Request): string {
  const routePath = (req as any).route?.path;
  if (typeof routePath === 'string') {
    return `${req.baseUrl || ''}${routePath}`.slice(0, 120) || '/';
  }
  if (Array.isArray(routePath) && typeof routePath[0] === 'string') {
    return `${req.baseUrl || ''}${routePath[0]}`.slice(0, 120);
  }
  return 'unmatched';
}

export function recordRequest(method: string, route: string, status: number, durationMs: number, slowMs: number): RouteMetric | null {
  const key = `${method} ${route}`;
  let m = metrics.get(key);
  if (!m) {
    if (metrics.size >= MAX_TRACKED_ROUTES) return null; // bounded memory
    m = { method, route, count: 0, errors5xx: 0, slow: 0, totalMs: 0, maxMs: 0, buckets: new Array(BUCKETS_MS.length + 1).fill(0) };
    metrics.set(key, m);
  }
  m.count++;
  if (status >= 500) m.errors5xx++;
  if (durationMs >= slowMs) m.slow++;
  m.totalMs += durationMs;
  if (durationMs > m.maxMs) m.maxMs = durationMs;
  let i = BUCKETS_MS.findIndex((b) => durationMs <= b);
  if (i < 0) i = BUCKETS_MS.length;
  m.buckets[i]++;
  return m;
}

/** Approximate percentile from the histogram (upper bucket bound). Per-instance only. */
export function approxPercentileMs(m: RouteMetric, p: number): number {
  const target = Math.ceil(m.count * p);
  let acc = 0;
  for (let i = 0; i < m.buckets.length; i++) {
    acc += m.buckets[i];
    if (acc >= target) return i < BUCKETS_MS.length ? BUCKETS_MS[i] : m.maxMs;
  }
  return m.maxMs;
}

export function getRequestMetricsSnapshot(): Array<RouteMetric & { avgMs: number; p95Ms: number }> {
  return Array.from(metrics.values())
    .map((m) => ({ ...m, avgMs: m.count ? Math.round(m.totalMs / m.count) : 0, p95Ms: approxPercentileMs(m, 0.95) }))
    .sort((a, b) => b.count - a.count);
}

export function resetRequestMetrics(): void {
  metrics.clear();
}

export function requestMetricsMiddleware(opts: { slowMs?: number; log?: (line: string) => void } = {}): express.RequestHandler {
  const slowMs = opts.slowMs ?? (Number(process.env.SLOW_REQUEST_MS) || DEFAULT_SLOW_REQUEST_MS);
  const log = opts.log ?? ((line: string) => console.log(line));
  return (req, res, next) => {
    const start = process.hrtime.bigint();
    const origWriteHead = res.writeHead.bind(res) as (...a: any[]) => express.Response;
    (res as any).writeHead = (...args: any[]) => {
      if (!res.headersSent) {
        const ms = Number(process.hrtime.bigint() - start) / 1e6;
        try {
          res.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`);
        } catch {
          /* headers already flushed */
        }
      }
      return origWriteHead(...args);
    };
    res.on('finish', () => {
      const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
      const route = routeTemplate(req);
      const status = res.statusCode;
      recordRequest(req.method, route, status, durationMs, slowMs);
      const slow = durationMs >= slowMs;
      if (slow || status >= 500) {
        log(
          JSON.stringify({
            severity: status >= 500 ? 'ERROR' : 'WARNING',
            message: slow ? 'slow_request' : 'http_5xx',
            route,
            method: req.method,
            status,
            durationMs,
            slow,
            correlationId: (res.locals as any)?.correlationId
          })
        );
      }
    });
    next();
  };
}
