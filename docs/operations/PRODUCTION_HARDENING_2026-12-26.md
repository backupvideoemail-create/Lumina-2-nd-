# Production Performance, Security & Reliability Hardening (Cloud AI, 2026-12-26)

Base: `main` @ `2fb6a0624b945421f3a44a6bbfdd4f28bf3d133a`. Branch: `cloud-ai/production-hardening-on-2fb6a06`. One consolidated PR; NO merge, NO deploy.
Evidence labels: SOURCE (code read), MOCK (in-process servers + in-memory Firestore), BUILD (vite build), BROWSER, CI, LIVE, PRODUCTION.

**Reference video:** `179980.mp4` was not present in this session's uploads (only other, unrelated clips were), so its content was NOT reviewed. The Owner's written task list was used as the specification. Please re-attach the video if a specific item from it is missing.

## 1. Implemented (new)
| Area | Change | Evidence |
|---|---|---|
| Request body limits | Global 150 MB JSON/urlencoded limit replaced by route-aware limits (`src/services/http/requestLimits.ts`): 2 MB for ordinary API routes; the unchanged 150 MB ceiling only for `/api/media/upload`, `/api/ai-avatar/*`, `/api/faceswap/generate`, `/api/generations/create`, `/api/admin/*`. Those large routes now require an `Authorization: Bearer` header BEFORE the body is read (anonymous callers can no longer make the server buffer 150 MB). Over-limit -> JSON 413 `PAYLOAD_TOO_LARGE`; malformed JSON -> 400. Webhook raw bytes (`req.rawBody`) preserved, HMAC verifies. | MOCK 2.1-2.11, A3-A6 |
| Rate limiter | `RateLimitStore`: periodic expiry sweep (30 s), hard cap 20,000 keys (oldest evicted), `Retry-After` header. 100k unique keys stay <= cap. **Per-instance only**; not a distributed limiter (no Redis/Firestore added). | MOCK 1.1-1.5, A10 |
| Compression | Built-in zlib Brotli/Gzip middleware (no dependency), production only, `HTTP_COMPRESSION=off` to disable. Compresses text/JSON/CSS/JS/SVG only; skips media, Range/206, already-encoded, `no-transform`, HEAD, <1 KB, `/api/media/*`, `/api/auth/*`, `/api/payments/*`, `/api/billing/*`, `/api/subscription/*`. `Vary: Accept-Encoding`, strong ETag -> weak when compressed. | MOCK 3.1-3.18 |
| Static caching | `dist/assets/<name>-<hash>.<ext>` -> `Cache-Control: public, max-age=31536000, immutable`; `*.html` -> `no-cache`. API/private/payment responses untouched. | SOURCE |
| Cursor pagination | `getAdminLogsAuthoritative(limit, offset, cursor)`: Firestore `orderBy(timestamp desc, documentId desc)` + `startAfter(ts, id)`, `limit+1` to detect the next page; response adds `nextCursor`; legacy `limit/offset` response shape kept. `GET /api/generations?limit=&cursor=` optional keyset response paging (no `limit` => unchanged full list). | MOCK 4.1-4.7 (local path); Firestore path SOURCE |
| Redundant read | `GET /api/generations` previously ran the same full per-user query twice per request; now once unless a provider poll may have changed state. | SOURCE |
| N+1 | `listAvatarDebitsWithoutGeneration`: per-transaction generation `get()` + per-transaction lock query replaced by one batched `getAll` per <=100 IDs (`findExistingGenerationIds`) and a per-user lock cache. Measured with 60 eligible transactions / 3 users: generation reads 60 -> 0 direct + 1 batched; lock queries 30 -> 3. Result set identical. | MOCK 5.1-5.4 |
| Observability | `requestMetricsMiddleware`: `Server-Timing: app;dur=` header; bounded (200) per-route histogram (route TEMPLATE, method, status, duration, p95 approx, slow count); one structured JSON log line only for slow (>=2000 ms, `SLOW_REQUEST_MS`) or 5xx requests with correlation ID; admin-only `GET /api/admin/perf/request-metrics`. No query strings, IDs, emails, tokens or bodies. Correlation ID / existing Cloud Monitoring alerts unchanged. | MOCK 6.1-6.7, A1-A2, A8 |
| Timeouts / retries | `src/services/http/idempotentFetch.ts`: `idempotentFetch` (timeout + <=2 bounded retries on 408/425/429/5xx/network, read-only calls only) and `timeoutFetch` (single attempt, never retries). Applied to Firebase `accounts:lookup` (8 s, 1 retry; read-only), Google Pub/Sub public-key fetch (8 s, 2 retries), Higgsfield model list (10 s, single attempt). No retry added to any generation submission, payment, credit or SUBMISSION_UNKNOWN path. | MOCK 7.1-7.4 |
| Images | 6 bundled JPEGs (hero/avatar cards) converted to WebP q82: 3,230,321 B -> 482,354 B (-85%), same pixel dimensions, PSNR 37-40 dB, visually identical side-by-side check. `dist` 9.4 MB -> 6.8 MB. Not touched: official logo files, customer uploads, private outputs, favicons/icons, unused JPEGs. | BUILD + BROWSER (visual) |
| Tests | `npm run test:hardening` (63 checks), `npm run test:hardening-server` (10 checks, real `app`). | MOCK |

## 2. Audited, already implemented (not duplicated)
IndexedDB 100 MB LRU media cache + telemetry, HD download queue / Data Saver, lazy posters & preview scheduler, WebP posters, skeleton/empty/retry states, cache-first Home banners, Firebase Auth + server-verified admin RBAC (re-verified: every `/api/admin/*` route registration includes `requireAdmin`, test 8.4), correlation ID, structured logging + redaction, existing provider timeouts, payment/generation idempotency, Firestore keyset pagination for avatar reconciliation.

## 3. Reviewed, deliberately NOT changed
| Item | Reason |
|---|---|
| `src/services/billing/googlePlayService.ts` timeouts | File is hash-protected (test 27.13 + Android Avatar guard). A timeout change was tried, the guard failed, so it was reverted. Recommend the Primary Builder adds `AbortSignal.timeout(15000)` (single attempt, no retry) there under its own hash update. |
| Circuit breaker | A process-local breaker would be per-instance only and misleading on Cloud Run. Deferred until shared state is approved. |
| Background queue (Cloud Tasks/PubSub/Redis) | Not added; existing job advancer/poll workflow reused. No evidence in this PR that a queue is required. |
| Search debounce | No profiling evidence; local catalog filtering is synchronous. Not added. |
| CLS / skeleton / optimistic UI | No verified CLS defect was measured in this session (no browser run against a signed-in app). Not changed. Optimistic UI deliberately not added (no safe, measured candidate; financial/generation states must never be optimistic). |
| Argon2/bcrypt, SQL injection library, cookie sessions, Redis | Not applicable (Firebase Auth, Firestore, Bearer tokens). |
| Customer `/api/generations` true Firestore cursor query | `where userId == X orderBy createdAt, documentId` needs a composite index (Owner `firestore.indexes` deploy). Response paging added now; query-level paging recommended after the index is approved. |

## 4. Measured numbers
| Metric | Before | After | Class |
|---|---|---|---|
| JSON list response (400 templates-like items, 27,791 B) | 27,791 B | gzip 2,130 B (-92.3%), brotli 945 B (-96.6%) | MOCK |
| Bundled hero/card images | 3,230,321 B (JPEG) | 482,354 B (WebP) | SOURCE/BUILD |
| `dist` folder | 9.4 MB | 6.8 MB | BUILD |
| Avatar reconciliation generation reads (60 tx) | 60 | 1 batched | MOCK |
| Avatar reconciliation lock queries (60 tx, 3 users) | 30 | 3 | MOCK |
| `GET /api/generations` Firestore queries | 2 per request | 1 (2 only when provider polling ran) | SOURCE |
| Max body buffered for anonymous callers | 150 MB | 0 on media routes (401 first), 2 MB elsewhere | MOCK |
| Rate-limit map | unbounded | <= 20,000 keys | MOCK |
No production P95 or live Brotli ratio is claimed: those need post-deploy traffic (Cloud Monitoring) and `curl -H "Accept-Encoding: br"` on the live host.

## 5. Cost
One-time: Rs 0. Monthly fixed: Rs 0. No new dependency, service, queue, CDN or paid API. Log volume stays low (only slow/5xx lines). Slightly lower egress/Cloud Run CPU time expected from compression/smaller assets (unquantified).

## 6. Owner actions (not done here, need permissions/cost)
1. Firestore scheduled backups / PITR: enable in the Firebase console (daily backup with retention, e.g. 7-14 days); run one restore into a TEST database to verify before relying on it. Cost: storage-based usage charges.
2. Cloudflare R2: enable bucket versioning/lifecycle for the private media bucket (or periodic copy to a second bucket); verify one object restore. Cost: storage-based.
3. Cloud Run rollback runbook (no automation added): `gcloud run revisions list --service <svc> --region <region>`, then `gcloud run services update-traffic <svc> --region <region> --to-revisions <previous-good>=100`. Keep the previous revision until the new one is verified; never delete it during release. Deploy new revisions with `--no-traffic` + a tagged URL for a smoke test, then shift traffic.
4. After deploy: confirm `content-encoding: br` on `/assets/*.js` and `/index.html`, `cache-control: immutable` on hashed assets, and `server-timing` on `/api/*`; watch Cloud Logging for `slow_request` lines; compare real P95 in Cloud Monitoring.
5. Deploy `firestore.rules` from the previous FACE-SAFE release if not yet done; consider the composite index for per-user generations.
6. Do not change Cloud Run concurrency/instances/CPU/memory based on this PR.


## Image loading & CLS follow-up (PR #38)

Scope: native lazy loading for genuine below-the-fold images, `fetchpriority="high"` only on first-screen hero images, intrinsic `width`/`height` on avatar/studio artwork, and one reserved-space fix on Home. The six WebP conversions are unchanged. Home video autoplay/mute/loop, the preview scheduler and TemplateCard loading are untouched.

| Component | Change |
|---|---|
| AvatarHomeScreen | hero: eager + `fetchPriority=high` + 1376x768; lip-sync/speak cards, Reels strip, 3 shortcut buttons: `loading=lazy`, `decoding=async`, intrinsic sizes |
| SpeakScriptScreen | hero: eager + `fetchPriority=high` + 1400x700 |
| CreateAvatarScreen | mode cards eager (first screen) + 1200x896; look-grid thumbnails lazy; preview modal `decoding=async` |
| StudioView | FaceSwap art eager + high priority; bottom three buttons lazy; intrinsic sizes on all |
| CreationsView | grid images lazy + async decode |
| PlansModal | `decoding=async` (modal content only mounts when opened) |
| HomeView | 34 px placeholder row reserved until the catalogue arrives, so the category pill row no longer pushes cards down |

Measured with headless Chrome against a static build, mocked `/api/templates` (38 posters ~300 KB each) and one image banner. Same probe, before vs after:

| Width | Initial img requests / bytes | After full scroll | CLS before | CLS after |
|---|---|---|---|---|
| 360 | 11 / 2.81 MB | 41 / 11.8 MB | 0.094 | 0.064 |
| 390 | 11 / 2.81 MB | 41 / 11.8 MB | 0.087 | 0.058 |
| 768 | 9 / 2.21 MB | 41 / 11.8 MB | 0.137 | 0.080 |
| 1280 | 11 / 2.81 MB | 41 / 11.8 MB | 0.038 | 0.038 |

Home: no duplicate downloads, no broken images, no horizontal overflow. 38 of 43 images were already lazy. LCP is the hero banner `<img>` (already `fetchpriority=high`). Remaining ~0.06 comes from the hero card's entrance transition, left alone on purpose.

Not measured in a browser: Avatar, Studio, Create Avatar, Plans and Creations screens (sign-in gated) and Android WebView. Those changes are verified by tsc, build and the test suites only.


## Review corrections (2026-12-27)

* **Main sync:** merged `origin/main` (wallet channel isolation + App Check) without conflicts.
* **Upload authentication (P0):** `createBodyParsers` now authenticates BEFORE reading any non-default body. It calls the same authoritative session lookup as `requireAuth` (server-issued session token created only after cryptographic Firebase ID-token verification) and, on `/api/admin/*`, the server-verified admin allowlist. Forged/unknown token -> 401, non-admin on admin route -> 403, auth backend error -> 503 (fail closed), declared Content-Length above tier -> 413, all before parsing. Tiers: 2 MB default; 25 MB authenticated medium (admin JSON, avatar sub-routes); 150 MB only for exact media routes (`/api/media/upload`, `/api/admin/upload-media`, faceswap/generations create, avatar generate/quote/custom-look/profiles/voice-samples). Webhooks keep `req.rawBody`. Tests: `test:hardening` (71) and `test:hardening-server` (22, real server + real session tokens; partial-body probe proves rejection happens before the body is read).
* **Home CLS:** placeholder for the category pill row is reserved until the catalogue arrives; remembered via a localStorage hint so catalogues with <= 1 category do not keep a gap.
* **Video derivatives:** see `VIDEO_DERIVATIVES_2026-12-27.md`.
