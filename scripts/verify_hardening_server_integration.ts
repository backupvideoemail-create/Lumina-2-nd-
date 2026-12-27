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
  const serverMod: any = await import('../server.ts');
  const { app } = serverMod;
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

    /* ---- P0: authenticate BEFORE parsing large bodies (real server.ts middleware stack) ---- */
    const { AUTHORIZED_ADMIN_EMAILS } = await import('../src/config/adminConfig.ts');
    const adminEmail = String((AUTHORIZED_ADMIN_EMAILS as readonly string[])[0]);
    serverMod.__setServerTestDeps({
      verifyFirebaseToken: async (tok: string) => {
        if (tok === 'tok_plain_user') return { uid: 'uid_plain_user', email: 'plain.user.hardening@example.test', emailVerified: true, signInProvider: 'google.com' };
        if (tok === 'tok_admin_user') return { uid: 'uid_admin_user', email: adminEmail, emailVerified: true, signInProvider: 'google.com' };
        return null;
      }
    });
    const login = async (idToken: string) =>
      JSON.parse((await call(port, 'POST', '/api/auth/firebase-session', J, JSON.stringify({ idToken }))).text);
    const userSess = await login('tok_plain_user');
    const adminSess = await login('tok_admin_user');
    assert(!!userSess.token && !!adminSess.token, 'P0.0 test sessions created through the real Firebase-session route');
    const forged = await login('tok_forged_by_attacker');
    assert(!forged.token, 'P0.0b forged Firebase ID token cannot obtain a session');

    // Sends headers + a declared large Content-Length but only 64 KB of body, then waits for the server's verdict.
    // A server that parsed first would hang waiting for the rest; an early verdict proves it rejected BEFORE parsing.
    const partial = (p: string, auth: string | null, declared: number) =>
      new Promise<{ status: number; early: boolean; text: string }>((resolve) => {
        const headers: Record<string, string> = { ...J, 'Content-Length': String(declared) };
        if (auth) headers.Authorization = auth;
        let done = false;
        const t0 = Date.now();
        const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers }, (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            if (done) return;
            done = true;
            resolve({ status: res.statusCode || 0, early: Date.now() - t0 < 3000, text: Buffer.concat(chunks).toString('utf8') });
          });
        });
        req.on('error', () => {
          if (!done) {
            done = true;
            resolve({ status: 0, early: false, text: '' });
          }
        });
        req.write('{"a":"' + 'x'.repeat(64 * 1024));
        setTimeout(() => {
          if (!done) {
            done = true;
            resolve({ status: -1, early: false, text: 'HUNG: server was waiting for the body' });
          }
          req.destroy();
        }, 4000);
      });
    const MB = 1024 * 1024;
    const f1 = await partial('/api/ai-avatar/profiles', 'Bearer forged-token-abcdefghijkl', 100 * MB);
    assert(f1.status === 401 && f1.early, `P0.1 forged Bearer on large avatar upload -> 401 before body parsing (got ${f1.status}, early=${f1.early})`);
    const f2 = await partial('/api/media/upload', null, 100 * MB);
    assert(f2.status === 401 && f2.early, `P0.2 missing token on media upload -> 401 before body parsing (got ${f2.status})`);
    const f3 = await partial('/api/admin/upload-media', 'Bearer forged-token-abcdefghijkl', 100 * MB);
    assert(f3.status === 401 && f3.early, `P0.3 forged Bearer on admin upload -> 401 before body parsing (got ${f3.status})`);
    const f4 = await partial('/api/admin/upload-media', `Bearer ${userSess.token}`, 100 * MB);
    assert(f4.status === 403 && f4.early && /ADMIN_AUTH_REQUIRED/.test(f4.text), `P0.4 valid NON-admin session on admin upload -> 403 before body parsing (got ${f4.status})`);
    const f5 = await partial('/api/admin/upload-media', `Bearer ${adminSess.token}`, 100 * MB);
    assert(f5.status !== 401 && f5.status !== 403 && f5.status !== 413, `P0.5 verified admin passes the gate on the exact upload route (got ${f5.status})`);
    const f6 = await partial('/api/admin/templates', `Bearer ${adminSess.token}`, 30 * MB);
    assert(f6.status === 413, `P0.6 other admin routes are NOT 150MB: 30MB declared -> 413 (got ${f6.status})`);
    const f7 = await partial('/api/admin/templates', `Bearer ${userSess.token}`, 10 * MB);
    assert(f7.status === 403 && f7.early, `P0.7 non-admin on non-upload admin route -> 403 before parsing (got ${f7.status})`);
    const f8 = await partial('/api/faceswap/generate', `Bearer ${userSess.token}`, 100 * MB);
    assert(f8.status !== 401 && f8.status !== 413, `P0.8 valid user keeps the 150MB tier on the exact generation route (got ${f8.status})`);
    const f9 = await partial('/api/ai-avatar/jobs/abc', `Bearer ${userSess.token}`, 30 * MB);
    assert(f9.status === 413, `P0.9 non-upload avatar sub-route capped at 25MB (got ${f9.status})`);
    const f10 = await call(port, 'POST', '/api/errors/report', { ...J, Authorization: 'Bearer forged-token-abcdefghijkl' }, big);
    assert(f10.status === 413, `P0.10 ordinary route stays 2MB regardless of token (got ${f10.status})`);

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
