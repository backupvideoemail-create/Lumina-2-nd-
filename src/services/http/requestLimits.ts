import express from 'express';

/**
 * Route-aware request body limits.
 *
 * Previously every route accepted a 150 MB JSON/urlencoded body, so any unauthenticated caller could make the
 * server buffer 150 MB. Now ordinary API payloads are capped small, and ONLY the media-carrying routes keep the
 * previous 150 MB ceiling (so Face Swap / Create Own / Avatar / admin media uploads are unchanged).
 *
 * Large-body routes additionally require an Authorization header BEFORE the body is read, so anonymous clients can
 * never make the server buffer a large body. Real token verification still happens in the route middleware.
 * Webhooks stay on the small limit and still receive `req.rawBody` for HMAC verification.
 */
export const DEFAULT_JSON_LIMIT_BYTES = 2 * 1024 * 1024; // 2 MB: ordinary API payloads
export const LARGE_BODY_LIMIT_BYTES = 150 * 1024 * 1024; // unchanged ceiling for media-carrying routes

const LARGE_BODY_PATTERNS: RegExp[] = [
  /^\/api\/media\/upload\/?$/,
  /^\/api\/ai-avatar\//,
  /^\/api\/faceswap\/generate\/?$/,
  /^\/api\/generations\/create\/?$/,
  /^\/api\/admin\//
];

export function isLargeBodyRoute(path: string): boolean {
  return LARGE_BODY_PATTERNS.some((re) => re.test(path));
}

export function resolveBodyLimitBytes(path: string): number {
  return isLargeBodyRoute(path) ? LARGE_BODY_LIMIT_BYTES : DEFAULT_JSON_LIMIT_BYTES;
}

function captureRawBody(req: any, _res: express.Response, buf: Buffer): void {
  req.rawBody = buf;
}

export function createBodyParsers(): express.RequestHandler[] {
  const smallJson = express.json({ limit: DEFAULT_JSON_LIMIT_BYTES, verify: captureRawBody });
  const largeJson = express.json({ limit: LARGE_BODY_LIMIT_BYTES, verify: captureRawBody });
  const smallUrl = express.urlencoded({ extended: true, limit: DEFAULT_JSON_LIMIT_BYTES });
  const largeUrl = express.urlencoded({ extended: true, limit: LARGE_BODY_LIMIT_BYTES });

  const dispatcher: express.RequestHandler = (req, res, next) => {
    const hasBodyMethod = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE';
    if (!hasBodyMethod) return next();
    const large = isLargeBodyRoute(req.path);
    if (large) {
      const auth = req.headers['authorization'];
      if (typeof auth !== 'string' || !auth.startsWith('Bearer ') || auth.length < 12) {
        return res.status(401).json({
          error: 'Authentication required. Please sign in to continue.',
          code: 'AUTH_REQUIRED_BEFORE_UPLOAD'
        });
      }
    }
    const jsonParser = large ? largeJson : smallJson;
    const urlParser = large ? largeUrl : smallUrl;
    jsonParser(req, res, (err?: any) => {
      if (err) return next(err);
      urlParser(req, res, next);
    });
  };

  const tooLargeHandler: express.ErrorRequestHandler = (err, _req, res, next) => {
    if (err && (err.type === 'entity.too.large' || err.status === 413 || err.statusCode === 413)) {
      return res.status(413).json({ error: 'Request body is too large for this endpoint.', code: 'PAYLOAD_TOO_LARGE' });
    }
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Malformed request body.', code: 'BAD_REQUEST_BODY' });
    }
    return next(err);
  };

  return [dispatcher, tooLargeHandler as unknown as express.RequestHandler];
}
