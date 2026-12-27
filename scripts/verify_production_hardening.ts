/**
 * Production hardening verification (local, mock-only: no network, no paid APIs, no production DB).
 * Evidence class: SOURCE + MOCK (unit/integration against in-process Express servers and the in-memory Firestore mock).
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import zlib from 'zlib';
import express from 'express';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';

let passed = 0;
let failed = 0;
function assert(cond: boolean, msg: string, detail?: string) {
  if (cond) {
    console.log(`[PASS] ${msg}`);
    passed++;
  } else {
    console.error(`[FAIL] ${msg}${detail ? ' :: ' + detail : ''}`);
    failed++;
  }
}

interface Resp {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}
function request(port: number, method: string, urlPath: string, opts: { headers?: Record<string, string>; body?: Buffer | string } = {}): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: urlPath, headers: opts.headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}
async function withServer<T>(app: express.Express, fn: (port: number) => Promise<T>): Promise<T> {
  const server = http.createServer(app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as any).port;
  try {
    return await fn(port);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}

async function main() {
  console.log('=== PRODUCTION HARDENING VERIFICATION ===');
  const { RateLimitStore } = await import('../src/services/http/rateLimiter.ts');
  const { createBodyParsers, resolveBodyLimitBytes, DEFAULT_JSON_LIMIT_BYTES, LARGE_BODY_LIMIT_BYTES } = await import(
    '../src/services/http/requestLimits.ts'
  );
  const { compressionMiddleware, negotiateEncoding } = await import('../src/services/http/compression.ts');
  const { encodeCursor, decodeCursor, pageDescending } = await import('../src/services/http/cursor.ts');
  const { requestMetricsMiddleware, getRequestMetricsSnapshot, resetRequestMetrics, MAX_TRACKED_ROUTES, recordRequest } = await import(
    '../src/services/http/requestMetrics.ts'
  );
  const { idempotentFetch, timeoutFetch, OutboundTimeoutError } = await import('../src/services/http/idempotentFetch.ts');

  /* ---------- 1. Rate limiter: expiry + bounded capacity ---------- */
  {
    let t = 1_000_000;
    const s = new RateLimitStore({ maxEntries: 100, sweepIntervalMs: 1000, now: () => t });
    for (let i = 0; i < 5000; i++) s.hit(`ip${i}_/p${i}`, 60_000, 10);
    assert(s.size <= 100, `1.1 bounded memory under 5000 unique keys (size=${s.size}, evictions=${s.evictions})`);
    s.clear();
    for (let i = 0; i < 50; i++) s.hit(`k${i}`, 1000, 5);
    t += 1500;
    s.hit('trigger', 1000, 5); // sweep interval elapsed -> expired entries removed
    assert(s.size === 1, `1.2 expired windows swept deterministically (size=${s.size})`);
    s.clear();
    const d = [1, 2, 3, 4].map(() => s.hit('a', 60_000, 3));
    assert(d[0].allowed && d[1].allowed && d[2].allowed && !d[3].allowed && d[3].retryAfterMs > 0, '1.3 limit enforced with retryAfterMs');
    t += 60_001;
    assert(s.hit('a', 60_000, 3).allowed, '1.4 window renews after expiry');
    const big = new RateLimitStore({ maxEntries: 20_000 });
    const t0 = Date.now();
    for (let i = 0; i < 100_000; i++) big.hit(`ip${i}_/x`, 60_000, 5);
    assert(big.size <= 20_000, `1.5 100k unique keys stay <= cap (size=${big.size}) in ${Date.now() - t0}ms`);
  }

  /* ---------- 2. Request body limits ---------- */
  {
    assert(resolveBodyLimitBytes('/api/payments/verify') === DEFAULT_JSON_LIMIT_BYTES, '2.1 payment route uses the small limit');
    assert(resolveBodyLimitBytes('/api/faceswap/generate') === LARGE_BODY_LIMIT_BYTES, '2.2 faceswap generate keeps the 150MB media ceiling');
    assert(resolveBodyLimitBytes('/api/ai-avatar/profiles') === LARGE_BODY_LIMIT_BYTES, '2.3 avatar upload keeps the 150MB media ceiling');
    assert(resolveBodyLimitBytes('/api/admin/templates') < LARGE_BODY_LIMIT_BYTES && resolveBodyLimitBytes('/api/admin/logs') < LARGE_BODY_LIMIT_BYTES, '2.3b ordinary admin routes are NOT 150MB');
    assert(resolveBodyLimitBytes('/api/admin/upload-media') === LARGE_BODY_LIMIT_BYTES, '2.3c only the exact admin upload route keeps 150MB');
    assert(resolveBodyLimitBytes('/api/payments/cashfree/webhook') === DEFAULT_JSON_LIMIT_BYTES, '2.4 webhook uses the small limit');

    const app = express();
    let authCalls = 0;
    app.use(
      ...createBodyParsers({
        authenticate: async (req) => {
          authCalls++;
          const tok = String(req.headers.authorization || '').replace('Bearer ', '');
          if (tok === 'good-user') return { user: { id: 'u1', role: 'user' } };
          if (tok === 'good-admin') return { user: { id: 'a1', role: 'admin' } };
          if (tok === 'flaky') return { user: null, transientError: true };
          return { user: null };
        },
        isAdmin: (u) => u?.role === 'admin'
      })
    );
    app.post('/api/payments/cashfree/webhook', (req: any, res) => {
      res.json({ raw: req.rawBody ? req.rawBody.toString('utf8') : null, len: req.rawBody?.length || 0 });
    });
    app.post('/api/payments/verify', (req, res) => res.json({ ok: true, keys: Object.keys(req.body || {}) }));
    app.post('/api/faceswap/generate', (req, res) => res.json({ ok: true, size: JSON.stringify(req.body).length }));
    app.post('/api/admin/templates', (req, res) => res.json({ ok: true }));

    await withServer(app, async (port) => {
      const big = JSON.stringify({ blob: 'x'.repeat(3 * 1024 * 1024) });
      const hdr = { 'Content-Type': 'application/json' };
      const r1 = await request(port, 'POST', '/api/payments/verify', { headers: { ...hdr, 'Content-Length': String(Buffer.byteLength(big)) }, body: big });
      assert(r1.status === 413 && JSON.parse(r1.body.toString()).code === 'PAYLOAD_TOO_LARGE', `2.5 3MB body on ordinary route -> 413 (got ${r1.status})`);
      const small = JSON.stringify({ orderId: 'o1' });
      const r2 = await request(port, 'POST', '/api/payments/verify', { headers: { ...hdr, 'Content-Length': String(Buffer.byteLength(small)) }, body: small });
      assert(r2.status === 200, '2.6 normal payload accepted');
      const r3 = await request(port, 'POST', '/api/faceswap/generate', { headers: { ...hdr, 'Content-Length': String(Buffer.byteLength(big)) }, body: big });
      assert(r3.status === 401, `2.7 large route without Authorization is rejected before the body is read (got ${r3.status})`);
      const r4 = await request(port, 'POST', '/api/faceswap/generate', {
        headers: { ...hdr, Authorization: 'Bearer good-user', 'Content-Length': String(Buffer.byteLength(big)) },
        body: big
      });
      assert(r4.status === 200 && JSON.parse(r4.body.toString()).size > 3 * 1024 * 1024, '2.8 authenticated media route still accepts multi-MB payloads');
      const r5 = await request(port, 'POST', '/api/admin/templates', { headers: { ...hdr, 'Content-Length': String(Buffer.byteLength(big)) }, body: big });
      assert(r5.status === 401, '2.9 admin route requires Authorization before parsing');
      const r4b = await request(port, 'POST', '/api/faceswap/generate', {
        headers: { ...hdr, Authorization: 'Bearer forged-token-12345', 'Content-Length': String(Buffer.byteLength(big)) },
        body: big
      });
      assert(r4b.status === 401 && JSON.parse(r4b.body.toString()).code === 'AUTH_INVALID_BEFORE_UPLOAD', `2.8b forged Bearer on a large route is rejected by real verification, not just header presence (got ${r4b.status})`);
      const r5b = await request(port, 'POST', '/api/admin/templates', {
        headers: { ...hdr, Authorization: 'Bearer good-user', 'Content-Length': String(Buffer.byteLength(big)) },
        body: big
      });
      assert(r5b.status === 403, `2.9b valid non-admin user on admin route -> 403 before parsing (got ${r5b.status})`);
      const r5c = await request(port, 'POST', '/api/admin/templates', {
        headers: { ...hdr, Authorization: 'Bearer good-admin', 'Content-Length': String(Buffer.byteLength(big)) },
        body: big
      });
      assert(r5c.status === 200, `2.9c verified admin passes the gate on a 3MB admin JSON (got ${r5c.status})`);
      const r5d = await request(port, 'POST', '/api/faceswap/generate', {
        headers: { ...hdr, Authorization: 'Bearer flaky', 'Content-Length': String(Buffer.byteLength(big)) },
        body: big
      });
      assert(r5d.status === 503, `2.9d transient auth backend failure fails closed with 503 (got ${r5d.status})`);
      const callsBefore = authCalls;
      await request(port, 'POST', '/api/payments/verify', { headers: { ...hdr, 'Content-Length': '2' }, body: '{}' });
      assert(authCalls === callsBefore, '2.9e default-tier routes never trigger the upload-auth lookup');
      assert(createBodyParsers().length === 2, '2.9f parser factory still returns dispatcher + error handler');
      const payload = JSON.stringify({ event: 'PAYMENT_SUCCESS', data: { order: { order_id: 'ord_1' } } });
      const secret = 'whsec_test';
      const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
      const r6 = await request(port, 'POST', '/api/payments/cashfree/webhook', { headers: { ...hdr, 'Content-Length': String(Buffer.byteLength(payload)) }, body: payload });
      const echoed = JSON.parse(r6.body.toString()).raw as string;
      const sig2 = crypto.createHmac('sha256', secret).update(echoed).digest('hex');
      assert(echoed === payload && sig === sig2, '2.10 webhook raw body bytes preserved exactly -> HMAC signature still verifies');
      const r7 = await request(port, 'POST', '/api/payments/verify', { headers: { ...hdr, 'Content-Length': '9' }, body: '{not json' });
      assert(r7.status === 400, `2.11 malformed JSON -> 400 (got ${r7.status})`);
    });
  }

  /* ---------- 3. Compression ---------- */
  {
    assert(negotiateEncoding('gzip, deflate, br') === 'br', '3.1 prefers br when offered');
    assert(negotiateEncoding('gzip') === 'gzip', '3.2 gzip fallback');
    assert(negotiateEncoding('identity') === null && negotiateEncoding(undefined) === null, '3.3 no compression when not accepted');
    assert(negotiateEncoding('br;q=0, gzip') === 'gzip', '3.4 honours q=0');

    const jsonBody = { items: Array.from({ length: 400 }, (_, i) => ({ id: i, title: `Template number ${i}`, tags: ['ai', 'video', 'face'] })) };
    const app = express();
    app.use(compressionMiddleware());
    app.get('/api/templates', (_req, res) => res.json(jsonBody));
    app.get('/api/tiny', (_req, res) => res.json({ ok: true }));
    app.get('/styles.css', (_req, res) => res.type('text/css').send('a{color:red}'.repeat(500)));
    app.get('/video.mp4', (_req, res) => res.type('video/mp4').send(Buffer.alloc(200_000, 7)));
    app.get('/api/media/secret', (_req, res) => res.type('application/json').send(JSON.stringify(jsonBody)));
    app.get('/api/auth/me', (_req, res) => res.json(jsonBody));
    app.get('/api/payments/config', (_req, res) => res.json(jsonBody));
    app.get('/pre-encoded', (_req, res) => {
      res.setHeader('Content-Encoding', 'gzip');
      res.type('application/json').send(zlib.gzipSync(JSON.stringify(jsonBody)));
    });
    app.get('/range', (_req, res) => res.status(206).type('text/plain').send('x'.repeat(5000)));
    app.get('/stream', (_req, res) => {
      res.type('text/plain');
      res.write('hello '.repeat(400));
      res.write('world '.repeat(400));
      res.end();
    });

    await withServer(app, async (port) => {
      const plain = await request(port, 'GET', '/api/templates', { headers: { 'Accept-Encoding': 'identity' } });
      const br = await request(port, 'GET', '/api/templates', { headers: { 'Accept-Encoding': 'br, gzip' } });
      const gz = await request(port, 'GET', '/api/templates', { headers: { 'Accept-Encoding': 'gzip' } });
      assert(br.headers['content-encoding'] === 'br' && /Accept-Encoding/i.test(String(br.headers['vary'])), '3.5 JSON compressed with Brotli + Vary');
      assert(JSON.parse(zlib.brotliDecompressSync(br.body).toString()).items.length === 400, '3.6 Brotli body decodes to the identical JSON');
      assert(gz.headers['content-encoding'] === 'gzip' && JSON.parse(zlib.gunzipSync(gz.body).toString()).items.length === 400, '3.7 Gzip path decodes correctly');
      const brPct = (100 - (100 * br.body.length) / plain.body.length).toFixed(1);
      const gzPct = (100 - (100 * gz.body.length) / plain.body.length).toFixed(1);
      console.log(`[MEASURE] /api/templates-like JSON: identity=${plain.body.length}B  gzip=${gz.body.length}B (-${gzPct}%)  br=${br.body.length}B (-${brPct}%)`);
      assert(br.body.length < plain.body.length * 0.2, `3.8 transfer size reduced by >80% (br -${brPct}%)`);
      assert(!br.headers['content-length'] || Number(br.headers['content-length']) === br.body.length, '3.9 Content-Length not stale');

      const tiny = await request(port, 'GET', '/api/tiny', { headers: { 'Accept-Encoding': 'br' } });
      assert(!tiny.headers['content-encoding'], '3.10 tiny body not compressed');
      const css = await request(port, 'GET', '/styles.css', { headers: { 'Accept-Encoding': 'gzip' } });
      assert(css.headers['content-encoding'] === 'gzip', '3.11 CSS compressed');
      const vid = await request(port, 'GET', '/video.mp4', { headers: { 'Accept-Encoding': 'br, gzip' } });
      assert(!vid.headers['content-encoding'] && vid.body.length === 200_000, '3.12 video/binary media NOT compressed');
      const media = await request(port, 'GET', '/api/media/secret', { headers: { 'Accept-Encoding': 'br' } });
      assert(!media.headers['content-encoding'], '3.13 private media route NOT compressed');
      const auth = await request(port, 'GET', '/api/auth/me', { headers: { 'Accept-Encoding': 'br' } });
      const pay = await request(port, 'GET', '/api/payments/config', { headers: { 'Accept-Encoding': 'br' } });
      assert(!auth.headers['content-encoding'] && !pay.headers['content-encoding'], '3.14 auth/payment responses NOT compressed (secret-bearing)');
      const pre = await request(port, 'GET', '/pre-encoded', { headers: { 'Accept-Encoding': 'br, gzip' } });
      assert(pre.headers['content-encoding'] === 'gzip' && JSON.parse(zlib.gunzipSync(pre.body).toString()).items.length === 400, '3.15 no double compression');
      const rng = await request(port, 'GET', '/range', { headers: { 'Accept-Encoding': 'gzip', Range: 'bytes=0-99' } });
      assert(!rng.headers['content-encoding'], '3.16 Range/206 responses NOT compressed');
      const head = await request(port, 'HEAD', '/api/templates', { headers: { 'Accept-Encoding': 'gzip' } });
      assert(head.status === 200 && head.body.length === 0, '3.17 HEAD handled');
      const st = await request(port, 'GET', '/stream', { headers: { 'Accept-Encoding': 'gzip' } });
      assert(st.headers['content-encoding'] === 'gzip' && zlib.gunzipSync(st.body).toString().includes('world'), '3.18 chunked/streamed writes compress correctly');
    });
  }

  /* ---------- 4. Keyset pagination (duplicate timestamps) ---------- */
  {
    const rows = Array.from({ length: 53 }, (_, i) => ({ id: `log_${String(i).padStart(3, '0')}`, timestamp: `2026-12-25T10:00:0${Math.floor(i / 20)}.000Z` }));
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const after = decodeCursor(cursor);
      const page = pageDescending(rows, (r) => ({ c: r.timestamp, i: r.id }), 10, after);
      seen.push(...page.items.map((r) => r.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 20);
    assert(seen.length === 53 && new Set(seen).size === 53, `4.1 keyset pages with identical timestamps: 53 rows, 0 dupes, 0 missing (pages=${pages})`);
    const sortedExpected = [...rows].sort((a, b) => (a.timestamp === b.timestamp ? (a.id < b.id ? 1 : -1) : a.timestamp < b.timestamp ? 1 : -1)).map((r) => r.id);
    assert(JSON.stringify(seen) === JSON.stringify(sortedExpected), '4.2 deterministic newest-first (timestamp desc, id desc) order');
    assert(decodeCursor('!!notbase64!!') === null && decodeCursor('x'.repeat(600)) === null && decodeCursor(undefined) === null, '4.3 invalid cursors rejected');
    assert(decodeCursor(Buffer.from('{"c":1,"i":2}').toString('base64url')) === null, '4.4 wrongly-typed cursor payload rejected');
    assert(decodeCursor(encodeCursor({ c: 'a', i: 'b' }))?.i === 'b', '4.5 cursor round-trip');

    const { ProductionDatabase } = await import('../src/services/db/database.ts');
    const dbPath = path.resolve(process.cwd(), '.data', `verify_hardening_${Date.now()}.json`);
    const db = new ProductionDatabase(dbPath, { persistToDisk: false });
    await db.readyPromise;
    (db as any).db.adminLogs = rows.map((r) => ({ id: r.id, timestamp: r.timestamp, actorEmail: 'a', action: 'X', details: '' }));
    const got: string[] = [];
    let cur: string | null = null;
    let n = 0;
    do {
      const pg: any = await db.getAdminLogsAuthoritative(10, 0, cur);
      got.push(...pg.logs.map((l: any) => l.id));
      cur = pg.nextCursor;
      n++;
    } while (cur && n < 20);
    assert(new Set(got).size === 53 && got.length === 53, `4.6 getAdminLogsAuthoritative cursor walk returns all 53 logs without duplicates (${n} pages)`);
    const legacy: any = await db.getAdminLogsAuthoritative(10, 10);
    assert(legacy.logs.length === 10 && 'nextCursor' in legacy && typeof legacy.total === 'number', '4.7 legacy limit/offset response shape preserved (+nextCursor)');
  }

  /* ---------- 5. N+1 batching ---------- */
  {
    const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
    const fsMock: any = new InMemoryFirestoreMock();
    const counters = { genGet: 0, getAll: 0, lockQueries: 0 };
    const origCollection = fsMock.collection.bind(fsMock);
    fsMock.collection = (name: string) => {
      const col = origCollection(name);
      if (name === 'generations') {
        const origDoc = col.doc.bind(col);
        col.doc = (id: string) => {
          const ref = origDoc(id);
          const rawGet = ref.get;
          ref.rawGet = rawGet;
          ref.get = async () => {
            counters.genGet++;
            return rawGet();
          };
          return ref;
        };
      }
      if (name === 'avatar_idempotency_locks') {
        const origWhere = col.where.bind(col);
        col.where = (...a: any[]) => {
          counters.lockQueries++;
          return origWhere(...a);
        };
      }
      return col;
    };
    fsMock.getAll = async (...refs: any[]) => {
      counters.getAll++;
      return Promise.all(refs.map((r) => (r.rawGet ? r.rawGet() : r.get())));
    };
    const dbPath = path.resolve(process.cwd(), '.data', `verify_hardening_n1_${Date.now()}.json`);
    const db = new ProductionDatabase(dbPath, { firestoreOverride: fsMock, persistToDisk: false });
    await db.readyPromise;

    const N = 60;
    const old = new Date(Date.now() - 3 * 3600_000).toISOString();
    let missing = 0;
    for (let i = 0; i < N; i++) {
      const userId = `user_${i % 3}`;
      const id = `tx_${String(i).padStart(3, '0')}`;
      await fsMock.collection('transactions').doc(id).set({ id, userId, type: 'generation', amount: -10, referenceId: `gen_av_${i}`, createdAt: old, description: 'x' });
      if (i % 2 === 0) {
        await fsMock.collection('generations').doc(`gen_av_${i}`).set({ id: `gen_av_${i}`, userId, status: 'completed' });
      } else missing++;
    }
    counters.genGet = 0;
    counters.getAll = 0;
    counters.lockQueries = 0;
    const res = await db.listAvatarDebitsWithoutGeneration({ sinceIso: new Date(0).toISOString(), minAgeMs: 60_000, limit: 200, pageSize: 200 });
    assert(res.items.length === missing, `5.1 result unchanged: ${res.items.length} debits without generation (expected ${missing})`);
    console.log(`[MEASURE] N+1: eligible transactions=${N}; BEFORE per-record generation reads=${N}, lock queries=${missing}; AFTER direct generation reads=${counters.genGet}, batched getAll calls=${counters.getAll}, lock queries=${counters.lockQueries}`);
    assert(counters.genGet === 0 && counters.getAll === 1, `5.2 generation existence resolved with ${counters.getAll} batched read instead of ${N} single reads`);
    assert(counters.lockQueries <= 3, `5.3 lock queries cached per user (${counters.lockQueries} <= 3 users instead of ${missing})`);
    const ids = await db.findExistingGenerationIds(['gen_av_0', 'gen_av_1', 'gen_av_2', 'gen_av_2', '']);
    assert(ids.has('gen_av_0') && !ids.has('gen_av_1') && ids.has('gen_av_2') && ids.size === 2, '5.4 findExistingGenerationIds correct + de-duplicated');
  }

  /* ---------- 6. Request metrics / Server-Timing ---------- */
  {
    resetRequestMetrics();
    const lines: string[] = [];
    const app = express();
    app.use((_req, res, next) => {
      res.locals.correlationId = 'req_test_123';
      next();
    });
    app.use(requestMetricsMiddleware({ slowMs: 50, log: (l) => lines.push(l) }));
    app.get('/api/items/:id', async (req, res) => {
      if (req.params.id === 'slow') await new Promise((r) => setTimeout(r, 80));
      res.json({ ok: true });
    });
    app.get('/api/boom', (_req, res) => res.status(500).json({ error: 'x' }));
    await withServer(app, async (port) => {
      const a = await request(port, 'GET', '/api/items/user@example.com?token=SECRET_TOKEN_123');
      const b = await request(port, 'GET', '/api/items/slow?secret=abc');
      await request(port, 'GET', '/api/boom');
      assert(/^app;dur=\d/.test(String(a.headers['server-timing'])), `6.1 Server-Timing header present (${a.headers['server-timing']})`);
      assert(b.status === 200, '6.2 slow request completes');
    });
    const snap = getRequestMetricsSnapshot();
    const item = snap.find((m) => m.route === '/api/items/:id');
    assert(!!item && item.count === 2 && item.slow === 1, '6.3 route TEMPLATE aggregated (not raw URL): /api/items/:id count=2 slow=1');
    assert(snap.every((m) => !m.route.includes('SECRET') && !m.route.includes('@') && !m.route.includes('?')), '6.4 no query/PII/ID in metric route keys');
    const joined = lines.join('\n');
    assert(lines.length === 2 && joined.includes('slow_request') && joined.includes('http_5xx') && joined.includes('req_test_123'), `6.5 only slow/5xx logged, with correlationId (${lines.length} lines)`);
    assert(!joined.includes('SECRET_TOKEN_123') && !joined.includes('user@example.com') && !joined.includes('secret=abc'), '6.6 logs contain no query secrets, emails or tokens');
    resetRequestMetrics();
    for (let i = 0; i < MAX_TRACKED_ROUTES + 50; i++) recordRequest('GET', `/r${i}`, 200, 5, 1000);
    assert(getRequestMetricsSnapshot().length === MAX_TRACKED_ROUTES, '6.7 metric table bounded');
    resetRequestMetrics();
  }

  /* ---------- 7. Provider timeout / retry safety ---------- */
  {
    let calls = 0;
    const flaky: typeof fetch = (async () => {
      calls++;
      return calls < 3 ? new Response('busy', { status: 503 }) : new Response('ok', { status: 200 });
    }) as any;
    const r = await idempotentFetch('https://example.invalid/status', {}, { retries: 2, backoffMs: 1, sleep: async () => {}, fetchImpl: flaky });
    assert(r.status === 200 && calls === 3, `7.1 idempotent read retries 503 with backoff then succeeds (calls=${calls})`);
    calls = 0;
    const always: typeof fetch = (async () => {
      calls++;
      return new Response('x', { status: 503 });
    }) as any;
    const r2 = await idempotentFetch('https://example.invalid/x', {}, { retries: 2, backoffMs: 1, sleep: async () => {}, fetchImpl: always });
    assert(r2.status === 503 && calls === 3, '7.2 retries are bounded (max 3 attempts)');
    calls = 0;
    const bad: typeof fetch = (async () => {
      calls++;
      return new Response('nope', { status: 400 });
    }) as any;
    await idempotentFetch('https://example.invalid/x', {}, { retries: 2, sleep: async () => {}, fetchImpl: bad });
    assert(calls === 1, '7.3 non-retryable 4xx is not retried');
    calls = 0;
    const hang: typeof fetch = ((_u: any, init: any) => {
      calls++;
      return new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('t'), { name: 'TimeoutError' }))));
    }) as any;
    let timedOut = false;
    const keepAlive = setInterval(() => {}, 1000); // AbortSignal.timeout timers are unref'd; real sockets keep the loop alive
    try {
      await timeoutFetch('https://example.invalid/pay', { method: 'POST' }, 30, hang);
    } catch (e) {
      timedOut = e instanceof OutboundTimeoutError;
    }
    clearInterval(keepAlive);
    assert(timedOut && calls === 1, '7.4 timeoutFetch (used for non-idempotent calls) aborts on timeout and NEVER retries');
  }

  /* ---------- 8. Static source guarantees ---------- */
  {
    const server = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert(!/limit:\s*'150mb'/.test(server), "8.1 no global 150mb body limit remains in server.ts");
    assert(/createBodyParsers\(/.test(server) && /isServerVerifiedAdmin\(user\)/.test(server) && /compressionMiddleware\(\)/.test(server) && /requestMetricsMiddleware\(\)/.test(server), '8.2 hardening middleware wired in server.ts');
    assert(!/const rateLimitMap/.test(server), '8.3 unbounded rateLimitMap removed');
    // Admin RBAC coverage: every /api/admin route registration includes requireAdmin/withAdminAuth
    const re = /app\.(get|post|put|patch|delete)\(\s*(\[[^\]]*\]|'[^']*'|`[^`]*`)\s*,([\s\S]{0,160}?)(?:async|\(req|\(_req|handle|function)/g;
    let m: RegExpExecArray | null;
    let adminRoutes = 0;
    const unprotected: string[] = [];
    while ((m = re.exec(server))) {
      if (!/\/api\/admin\//.test(m[2])) continue;
      adminRoutes++;
      if (!/requireAdmin|withAdminAuth/.test(m[3])) unprotected.push(`${m[1].toUpperCase()} ${m[2].slice(0, 70)}`);
    }
    assert(adminRoutes > 40 && unprotected.length === 0, `8.4 admin RBAC coverage: ${adminRoutes} /api/admin routes inspected, unprotected=${unprotected.length}`, unprotected.join(' | '));
    // Secrets: no VITE_ secret-looking variables, no private key material tracked in src
    const viteSecretUse = (fs.readdirSync('src', { recursive: true }) as string[])
      .filter((f) => /\.(ts|tsx)$/.test(f))
      .filter((f) => /import\.meta\.env\.VITE_[A-Z_]*(SECRET|PRIVATE|API_KEY|TOKEN|PASSWORD)/.test(fs.readFileSync(path.join('src', f), 'utf8')));
    assert(viteSecretUse.length === 0, `8.5 no secret-looking VITE_ variables read by the browser bundle (${viteSecretUse.join(',') || 'none'})`);
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    assert(!pkg.dependencies?.argon2 && !pkg.dependencies?.bcrypt && !pkg.dependencies?.redis && !pkg.dependencies?.compression, '8.6 no new auth/redis/compression dependencies');
    const imgDir = 'src/assets/images';
    const webps = [
      'nikhil_creator_hero_1791103631854',
      'avatar_studio_preview_1796656568819',
      'avatar_ready_look_card_1797753757279',
      'avatar_design_ai_card_1797753754978',
      'avatar_mode_speak_script_1796661330416',
      'avatar_mode_lipsync_1796661329858'
    ];
    const total = webps.reduce((s, f) => s + fs.statSync(path.join(imgDir, `${f}.webp`)).size, 0);
    assert(total < 600_000 && webps.every((f) => !fs.existsSync(path.join(imgDir, `${f}.jpg`))), `8.7 bundled hero/card images converted to WebP (total ${total}B, was 3,230,321B JPEG)`);
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
