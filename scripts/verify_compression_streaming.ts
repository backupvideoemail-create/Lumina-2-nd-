/**
 * Regression test: large static assets must finish streaming through compressionMiddleware.
 * Isolated (local loopback + temp dir only). No Firebase, network, payments or DB.
 */
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { compressionMiddleware } from '../src/services/http/compression.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compress-'));
// Partly random so the compressed output stays far above stream buffer sizes, like a real bundle.
const body = Array.from({ length: 40000 }, (_, i) => `export const v${i}="${crypto.randomBytes(24).toString('base64')}";\n`).join('');
fs.writeFileSync(path.join(dir, 'bundle.js'), body);

const app = express();
app.use(compressionMiddleware());
app.use(express.static(dir));
const server = app.listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const port = (server.address() as any).port;

function get(encoding: string): Promise<{ done: boolean; ms: number; wire: number; intact: boolean }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const chunks: Buffer[] = [];
    const finish = (done: boolean) => {
      clearTimeout(timer);
      const raw = Buffer.concat(chunks);
      let intact = false;
      if (done) {
        const out = encoding === 'br' ? zlib.brotliDecompressSync(raw) : encoding === 'gzip' ? zlib.gunzipSync(raw) : raw;
        intact = out.toString() === body;
      }
      req.destroy();
      resolve({ done, ms: Date.now() - started, wire: raw.length, intact });
    };
    const req = http.get({ port, host: '127.0.0.1', path: '/bundle.js', headers: { 'accept-encoding': encoding } }, (res) => {
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => finish(true));
    });
    req.on('error', () => {});
    const timer = setTimeout(() => finish(false), 8000);
  });
}

let failed = 0;
console.log(`source bytes=${body.length}`);
for (const enc of ['identity', 'gzip', 'br']) {
  const r = await get(enc);
  const ok = r.done && r.intact;
  if (!ok) failed++;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${enc}: completed=${r.done} wireBytes=${r.wire} intact=${r.intact} ms=${r.ms}`);
}
server.closeAllConnections();
server.close();
fs.rmSync(dir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
