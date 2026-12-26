/**
 * Integration check of the REAL Express `app` exported by server.ts (isolated test mode, in-memory DB, no network).
 * Evidence class: MOCK (real middleware stack + in-memory Firestore).
 */
import http from 'http';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

let passed = 0;
let failed = 0;
function assert(c: boolean, m: string, d?: string) {
  if (c) {
    console.log(`[PASS] ${m}`);
    passed++;
  } else {
    console.error(`[FAIL] ${m}${d ? ' :: ' + d : ''}`);
    failed++;
  }
}
function call(port: number, method: string, p: string, headers: Record<string, string> = {}, body?: string) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }>((resolve, reject) => {
    const h = { ...headers };
    if (body !== undefined) h['Content-Length'] = String(Buffer.byteLength(body));
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function main() {
  const { app } = await import('../server.ts');
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as any).port;
  const J = { 'Content-Type': 'application/json' };
  try {
    const t = await call(port, 'GET', '/api/templates');
    assert(t.status === 200 && /^app;dur=/.test(String(t.headers['server-timing'])), `A1 real app sends Server-Timing (${t.headers['server-timing']})`);
    assert(!!t.headers['x-correlation-id'], 'A2 X-Correlation-Id still present');

    const big = JSON.stringify({ a: 'x'.repeat(3 * 1024 * 1024) });
    const r1 = await call(port, 'POST', '/api/errors/report', J, big);
    assert(r1.status === 413, `A3 3MB body on an ordinary API route -> 413 (got ${r1.status})`);
    const r2 = await call(port, 'POST', '/api/faceswap/generate', J, big);
    assert(r2.status === 401, `A4 large media route without Authorization -> 401 before body is read (got ${r2.status})`);
    const r3 = await call(port, 'POST', '/api/faceswap/generate', { ...J, Authorization: 'Bearer not-a-real-token-value' }, big);
    assert(r3.status === 401 || r3.status === 403, `A5 large media route with a bogus token still fails authentication in the route (got ${r3.status})`);
    const r4 = await call(port, 'POST', '/api/payments/cashfree/webhook', J, JSON.stringify({ x: 1 }));
    assert(r4.status !== 413 && r4.status !== 200, `A6 small webhook body reaches its handler and is not accepted unsigned (got ${r4.status}; 503 = gateway not configured in test mode)`);
    const r5 = await call(port, 'GET', '/api/admin/logs');
    assert(r5.status === 401 || r5.status === 403, `A7 admin logs without admin identity denied (got ${r5.status})`);
    const r6 = await call(port, 'GET', '/api/admin/perf/request-metrics');
    assert(r6.status === 401 || r6.status === 403, `A8 admin request-metrics denied to anonymous (got ${r6.status})`);
    const r7 = await call(port, 'GET', '/api/admin/logs?cursor=%24%24bad');
    assert(r7.status === 401 || r7.status === 403 || r7.status === 400, `A9 malformed cursor never reaches the database as an admin (got ${r7.status})`);

    let limited: { status: number; headers: http.IncomingHttpHeaders } | null = null;
    for (let i = 0; i < 40 && !limited; i++) {
      const r = await call(port, 'POST', '/api/activity/visit', J, JSON.stringify({ visitNonce: `n${i}` }));
      if (r.status === 429) limited = r;
    }
    assert(!!limited && !!limited.headers['retry-after'], 'A10 rate limiter returns 429 with Retry-After after the per-route limit');
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
