import express from 'express';

/**
 * Route-aware request body limits with AUTHENTICATE-BEFORE-PARSE for every non-default tier.
 *
 * Tiers (by exact route, never by blanket prefix):
 *  - DEFAULT (2 MB): everything else, including webhooks (which still receive `req.rawBody` for HMAC verification).
 *  - MEDIUM  (25 MB): authenticated JSON that may embed a data-URL (admin template/banner edits, avatar sub-routes).
 *  - LARGE  (150 MB): only the exact media-upload / media-carrying generation routes listed below.
 *
 * For MEDIUM and LARGE routes the caller's session is resolved with the SAME authoritative lookup that `requireAuth`
 * uses (a server-issued session token that exists only after cryptographic Firebase ID-token verification at sign-in;
 * deletion-blocked accounts are rejected) BEFORE a single body byte is read. Admin routes additionally require the
 * server-verified admin allowlist. A forged or unknown Bearer token is therefore rejected with 401 (403 for non-admins
 * on admin routes) and the body is never buffered. Requests declaring a Content-Length above their tier get 413 up front.
 */
export const DEFAULT_JSON_LIMIT_BYTES = 2 * 1024 * 1024;
export const MEDIUM_BODY_LIMIT_BYTES = 25 * 1024 * 1024;
export const LARGE_BODY_LIMIT_BYTES = 150 * 1024 * 1024;

export type BodyTier = 'default' | 'medium' | 'large';

/** Exact routes that genuinely carry large media (base64 JSON or raw upload). */
const LARGE_ROUTES: RegExp[] = [
  /^\/api\/media\/upload\/?$/,
  /^\/api\/admin\/upload-media\/?$/,
  /^\/api\/faceswap\/generate\/?$/,
  /^\/api\/generations\/create\/?$/,
  /^\/api\/ai-avatar\/generate\/?$/,
  /^\/api\/ai-avatar\/quote\/?$/,
  /^\/api\/ai-avatar\/custom-look\/(generate|quote|retry-video)\/?$/,
  /^\/api\/ai-avatar\/profiles\/?$/,
  /^\/api\/ai-avatar\/profiles\/[^/]+\/?$/,
  /^\/api\/ai-avatar\/voice-samples(\/[^/]+)?\/?$/
];

/** Authenticated routes that may carry a moderately large JSON body (data URLs), never 150 MB. */
const MEDIUM_ROUTES: RegExp[] = [/^\/api\/admin\//, /^\/api\/ai-avatar\//];

export function resolveBodyTier(path: string): BodyTier {
  if (LARGE_ROUTES.some((re) => re.test(path))) return 'large';
  if (MEDIUM_ROUTES.some((re) => re.test(path))) return 'medium';
  return 'default';
}

export function isAdminRoute(path: string): boolean {
  return /^\/api\/admin\//.test(path);
}

export function isLargeBodyRoute(path: string): boolean {
  return resolveBodyTier(path) === 'large';
}

export function resolveBodyLimitBytes(path: string): number {
  const tier = resolveBodyTier(path);
  return tier === 'large' ? LARGE_BODY_LIMIT_BYTES : tier === 'medium' ? MEDIUM_BODY_LIMIT_BYTES : DEFAULT_JSON_LIMIT_BYTES;
}

export interface BodyAuthDeps {
  /** Authoritative session lookup (same one requireAuth uses). */
  authenticate: (req: express.Request) => Promise<{ user: any | null; transientError?: boolean }>;
  /** Server-verified admin allowlist check. */
  isAdmin: (user: any) => boolean;
}

function captureRawBody(req: any, _res: express.Response, buf: Buffer): void {
  req.rawBody = buf;
}

export function createBodyParsers(deps?: BodyAuthDeps): express.RequestHandler[] {
  const parsers = {
    default: {
      json: express.json({ limit: DEFAULT_JSON_LIMIT_BYTES, verify: captureRawBody }),
      url: express.urlencoded({ extended: true, limit: DEFAULT_JSON_LIMIT_BYTES })
    },
    medium: {
      json: express.json({ limit: MEDIUM_BODY_LIMIT_BYTES, verify: captureRawBody }),
      url: express.urlencoded({ extended: true, limit: MEDIUM_BODY_LIMIT_BYTES })
    },
    large: {
      json: express.json({ limit: LARGE_BODY_LIMIT_BYTES, verify: captureRawBody }),
      url: express.urlencoded({ extended: true, limit: LARGE_BODY_LIMIT_BYTES })
    }
  };

  const dispatcher: express.RequestHandler = async (req, res, next) => {
    const hasBodyMethod = req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE';
    if (!hasBodyMethod) return next();
    const tier = resolveBodyTier(req.path);

    if (tier !== 'default') {
      const limit = tier === 'large' ? LARGE_BODY_LIMIT_BYTES : MEDIUM_BODY_LIMIT_BYTES;
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > limit) {
        return res.status(413).json({ error: 'Request body is too large for this endpoint.', code: 'PAYLOAD_TOO_LARGE' });
      }
      const auth = req.headers['authorization'];
      if (typeof auth !== 'string' || !auth.startsWith('Bearer ') || auth.length < 12) {
        return res.status(401).json({
          error: 'Authentication required. Please sign in to continue.',
          code: 'AUTH_REQUIRED_BEFORE_UPLOAD'
        });
      }
      if (!deps) {
        // Fail closed: a non-default tier is never parsed without a verifier.
        return res.status(503).json({ error: 'Upload verification unavailable.', code: 'UPLOAD_AUTH_UNAVAILABLE' });
      }
      try {
        const { user, transientError } = await deps.authenticate(req);
        if (!user) {
          if (transientError) {
            return res.status(503).json({
              error: 'Authentication service temporarily unavailable. Please retry.',
              code: 'AUTH_TEMPORARILY_UNAVAILABLE'
            });
          }
          return res.status(401).json({
            error: 'Authentication required. Please sign in to continue.',
            code: 'AUTH_INVALID_BEFORE_UPLOAD'
          });
        }
        if (isAdminRoute(req.path) && !deps.isAdmin(user)) {
          return res.status(403).json({
            error: 'Forbidden: Server-verified admin account required',
            code: 'ADMIN_AUTH_REQUIRED'
          });
        }
        (req as any).user = user;
        (req as any).bodyAuthVerified = true;
      } catch {
        return res.status(503).json({
          error: 'Authentication service temporarily unavailable. Please retry.',
          code: 'AUTH_TEMPORARILY_UNAVAILABLE'
        });
      }
    }

    const set = parsers[tier];
    set.json(req, res, (err?: any) => {
      if (err) return next(err);
      set.url(req, res, next);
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
