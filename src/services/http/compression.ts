import zlib from 'zlib';
import type express from 'express';

/**
 * Dependency-free Brotli/Gzip response compression (Node built-in zlib).
 *
 * Compresses only text-like payloads (HTML, CSS, JS, JSON, SVG, XML, manifest). Never touches:
 *  - already-compressed binary media (video/audio/image/zip/octet-stream) or any Range / partial response,
 *  - responses that already carry Content-Encoding (no double compression) or `Cache-Control: no-transform`,
 *  - 204/304/1xx responses and HEAD requests,
 *  - private media routes (/api/media/*) and auth/payment/billing routes (secrets in bodies: BREACH-style risk),
 *  - bodies smaller than the threshold when Content-Length is known.
 * Always sets `Vary: Accept-Encoding` on eligible text responses so shared caches stay correct.
 */
const COMPRESSIBLE_TYPE =
  /^(text\/[\w.+-]+|application\/(json|javascript|x-javascript|ecmascript|xml|manifest\+json|ld\+json|rss\+xml|atom\+xml)|image\/svg\+xml)(\s*;|$)/i;

const EXCLUDED_PATH_PREFIXES = [
  '/api/media/',
  '/api/auth/',
  '/api/payments/',
  '/api/billing/',
  '/api/razorpay/',
  '/api/subscription/'
];

export const COMPRESSION_MIN_BYTES = 1024;

export type ContentEncoding = 'br' | 'gzip';

export function negotiateEncoding(acceptEncoding: string | undefined): ContentEncoding | null {
  if (!acceptEncoding) return null;
  const prefs = new Map<string, number>();
  for (const part of acceptEncoding.split(',')) {
    const [nameRaw, ...params] = part.trim().split(';');
    const name = nameRaw.trim().toLowerCase();
    if (!name) continue;
    let q = 1;
    for (const p of params) {
      const m = p.trim().match(/^q=([0-9.]+)$/i);
      if (m) q = Number(m[1]);
    }
    prefs.set(name, Number.isFinite(q) ? q : 1);
  }
  const star = prefs.get('*');
  const qOf = (n: string) => (prefs.has(n) ? prefs.get(n)! : star ?? 0);
  const br = qOf('br');
  const gz = qOf('gzip');
  if (br > 0 && br >= gz) return 'br';
  if (gz > 0) return 'gzip';
  return null;
}

export function isExcludedPath(path: string): boolean {
  return EXCLUDED_PATH_PREFIXES.some((p) => path.startsWith(p));
}

export function isCompressibleContentType(contentType: string): boolean {
  return COMPRESSIBLE_TYPE.test(contentType.trim());
}

export function compressionMiddleware(): express.RequestHandler {
  return (req, res, next) => {
    if (req.method === 'HEAD' || req.method === 'OPTIONS' || isExcludedPath(req.path)) return next();
    const encoding = negotiateEncoding(req.headers['accept-encoding'] as string | undefined);

    const origWrite = res.write.bind(res) as (...a: any[]) => boolean;
    const origEnd = res.end.bind(res) as (...a: any[]) => express.Response;
    let decided = false;
    let stream: zlib.BrotliCompress | zlib.Gzip | null = null;

    const decide = (): void => {
      decided = true;
      const ct = String(res.getHeader('Content-Type') || '');
      if (!isCompressibleContentType(ct)) return;
      // Eligible text response: caches must key on Accept-Encoding whether or not we compress this one.
      res.vary('Accept-Encoding');
      if (!encoding) return;
      const status = res.statusCode;
      if (status < 200 || status === 204 || status === 304) return;
      if (res.getHeader('Content-Encoding') || res.getHeader('Content-Range') || req.headers['range']) return;
      if (/no-transform/i.test(String(res.getHeader('Cache-Control') || ''))) return;
      const len = Number(res.getHeader('Content-Length'));
      if (Number.isFinite(len) && len > 0 && len < COMPRESSION_MIN_BYTES) return;

      stream =
        encoding === 'br'
          ? zlib.createBrotliCompress({
              params: {
                [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
                ...(Number.isFinite(len) && len > 0 ? { [zlib.constants.BROTLI_PARAM_SIZE_HINT]: len } : {})
              }
            })
          : zlib.createGzip({ level: 6 });
      res.setHeader('Content-Encoding', encoding);
      res.removeHeader('Content-Length');
      const etag = res.getHeader('ETag');
      if (typeof etag === 'string' && !etag.startsWith('W/')) res.setHeader('ETag', `W/${etag}`);
      stream.on('data', (chunk: Buffer) => {
        // Slow client: hold the compressor until the socket drains.
        if (!origWrite(chunk)) {
          stream?.pause();
          res.once('drain', () => stream?.resume());
        }
      });
      // res.write() below returns the compressor's backpressure flag, so piping sources (express.static)
      // wait for 'drain' on res. Forward it, otherwise large assets stall forever mid-response.
      stream.on('drain', () => {
        res.emit('drain');
      });
      stream.on('end', () => {
        origEnd();
      });
      stream.on('error', () => {
        res.destroy();
      });
      res.on('close', () => {
        if (stream) stream.destroy();
      });
    };

    (res as any).write = (chunk: any, encodingArg?: any, cb?: any): boolean => {
      if (!decided) decide();
      if (!stream) return origWrite(chunk, encodingArg, cb);
      const callback = typeof encodingArg === 'function' ? encodingArg : cb;
      const enc = typeof encodingArg === 'string' ? encodingArg : undefined;
      return stream.write(chunk, (enc ?? 'utf8') as BufferEncoding, callback);
    };

    (res as any).end = (chunk?: any, encodingArg?: any, cb?: any): express.Response => {
      if (!decided) decide();
      if (!stream) return origEnd(chunk, encodingArg, cb);
      const callback = typeof chunk === 'function' ? chunk : typeof encodingArg === 'function' ? encodingArg : cb;
      const enc = typeof encodingArg === 'string' ? encodingArg : undefined;
      if (chunk && typeof chunk !== 'function') stream.write(chunk, (enc ?? 'utf8') as BufferEncoding);
      if (typeof callback === 'function') res.once('finish', callback);
      stream.end();
      return res;
    };

    next();
  };
}
