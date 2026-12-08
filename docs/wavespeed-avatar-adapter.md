# WaveSpeed AI Avatar Provider Adapter — Integration Notes

Status: **ISOLATED ADAPTER, MOCK-TESTED ONLY. Not wired into router / pricing / wallet / server / UI.**
Live WaveSpeed behaviour, Hindi/Devanagari quality, real uploads, real billing: **NOT TESTED**.

Base: `main` @ `6c231fd7dc6c0bd9c8b4b141e7b3f5ae26dec985`
Branch: `cloud-ai/wavespeed-avatar-adapter-on-6c231fd`

## Files (all new; nothing existing was edited)

| File | Purpose |
|---|---|
| `src/services/ai/waveSpeedCommon.ts` | Injectable fetch, timeout wrapper, URL safety, diagnostic sanitizer |
| `src/services/ai/waveSpeedMediaUpload.ts` | Direct upload helper (`POST /api/v3/media/uploads` + signed PUT) |
| `src/services/ai/waveSpeedAvatarAdapter.ts` | InfiniteTalk Fast + OmniVoice submit, prediction result/wait, quote contract |
| `scripts/verify_wavespeed_avatar_adapter.ts` | Focused mock tests (no network) |
| `docs/wavespeed-avatar-adapter.md` | This document |

Run tests: `npx tsx scripts/verify_wavespeed_avatar_adapter.ts` (`package.json` was intentionally not touched).

## Official schemas used (checked 2026-12-07/08 against wavespeed.ai docs)

**Upload ticket** `POST https://api.wavespeed.ai/api/v3/media/uploads` — body `{ filename, size, content_type? }`;
response `data.{type, download_url, filename, size, upload.{method:"PUT", url, headers, expires_at}}`.
Signed `PUT` of the exact bytes with only `data.upload.headers`; **never** the Authorization header. Limit 200 MB. Files kept ~7 days, for WaveSpeed inference inputs only.

**InfiniteTalk Fast** `POST /api/v3/wavespeed-ai/infinitetalk-fast` — required `image`, `audio`; optional `prompt`, `mask_image`, `seed` (int, -1 = random). **No `resolution` field exists.**

**OmniVoice** `POST /api/v3/wavespeed-ai/omnivoice/voice-clone` — required `text`, `audio` (reference voice); optional `reference_text`, `speed` (0.1–5, default 1). Reference audio is required on **every** request; there is no persistent provider voice id.

**Prediction** — submit returns `data.id` (+ `data.urls.get`); poll `GET /api/v3/predictions/{id}/result`.
`completed` = success; `failed | cancelled | timeout | deleted` = terminal failure; `data.outputs` is read only when `completed`.

**Quote** — `POST /api/v3/model/price` body `{ model_id, input }`; response `data.{model_id, price, discounted_price, discount_rate, currency}`; failures: HTTP 400 with `code` 4005 / 4006 / 4007.
Quote `input` fields: InfiniteTalk Fast → `image`, `audio`; OmniVoice → `text`, `audio`. (Media duration is measured from the URLs, so quote **after** upload.)
Sanitized fixture (values arbitrary, not a real price):

```json
{ "request": { "model_id": "wavespeed-ai/infinitetalk-fast", "input": { "image": "<https download_url>", "audio": "<https download_url>" } },
  "response": { "code": 200, "message": "success", "data": { "model_id": "wavespeed-ai/infinitetalk-fast", "price": 0.45, "discounted_price": 0.45, "discount_rate": 100, "currency": "USD" } } }
```

## Public API (adapter)

- `uploadMediaToWaveSpeed({ bytes, kind, contentType, originalFilename, allowedTypes? }, deps)` → `{ ok:true, downloadUrl, sanitized } | { ok:false, code, retryable }`
- `submitInfiniteTalkFast(input, deps)` / `submitOmniVoiceVoiceClone(input, deps)` → `WaveSpeedSubmitResult`
- `getPredictionResult({ predictionId, resultUrl? }, deps)` → `WaveSpeedPredictionState`
- `waitForPrediction(ref, deps, options)` → terminal state or `poll_timeout`
- `buildQuoteRequest`, `parseQuoteResponse`, `requestModelQuote`, `QUOTE_INPUT_FIELDS`
- `deps = { apiKey?, fetchImpl?, timeoutMs? }`; the key defaults to `process.env.WAVESPEED_API_KEY` (server only).

### Result contracts (sanitized)

```
SUBMITTED           { predictionId, model, providerStatus, resultUrl, resultUrlSource:'provider'|'fallback', statusUrlWarning? }
SUBMISSION_UNKNOWN  { reason: NETWORK_ERROR|TIMEOUT|HTTP_5XX|MISSING_PREDICTION_ID|UNREADABLE_RESPONSE, requiresReconciliation:true, doNotAutoRetry:true }
REJECTED            { code: MISSING_API_KEY|INVALID_INPUT|AUTH_INVALID|AUTH_FORBIDDEN|RATE_LIMITED|PROVIDER_REJECTED, httpStatus?, providerCode? }

pending | unknown_status | completed{outputUrls, primaryOutputUrl, inferenceMs?} | failed{reason} | error{code, retryable}
```

## Submission safety (SUBMISSION_UNKNOWN)

- One model POST per call. The module has no retry loop and no fallback POST.
- Ambiguous outcomes (network error, timeout, any 5xx, 2xx with no usable `data.id`, unreadable 2xx body) return `SUBMISSION_UNKNOWN`.
  Primary must persist that state on the job and reconcile against WaveSpeed prediction history before any new submission.
- `401/403/429/4xx` are definite rejections (no task created). `429` may be retried **manually** after backoff.
- Status requests are only sent to `https://api.wavespeed.ai/api/v3/predictions/{id}/result` (https, exact host, no port/credentials/query, id must match).
  A foreign `data.urls.get` is ignored and never requested; the documented route is used instead and `statusUrlWarning` is set.
- GET polling is idempotent and may be retried. `poll_timeout` only means the local wait budget ran out — the task may still be running and billed: **never resubmit**.
- Unknown provider status strings are `unknown_status`, never success. `completed` with no https output is `failed/COMPLETED_WITHOUT_OUTPUT`.

## Privacy

Never logged or returned: API key, signed upload URL, `download_url` (only in the immediate upload result for inference use), output URLs in diagnostics, scripts, reference audio, raw provider bodies.
The customer filename is never sent (random `avatar-<uuid>.<ext>`). Provider `download_url` and output URLs are **temporary**; copy outputs to private R2 promptly and never store or deliver provider URLs.

## Blockers / open points (documented, not invented around)

| # | Item |
|---|---|
| B1 | **Resolved — documentation inconsistency, not an implementation blocker.** The dedicated official Pricing API is `POST /api/v3/model/price` with body `{ model_id, input }`; that is what the code uses. Other general pricing pages/examples (and the original task text) use older or inconsistent forms such as `/model/pricing` and `inputs`. They are not followed. |
| B2 | **Resolved — not a blocker.** `data.urls.get` is explicitly documented as the prediction result URL on both the [InfiniteTalk Fast](https://wavespeed.ai/docs/docs-api/wavespeed-ai/infinitetalk-fast) and [OmniVoice](https://wavespeed.ai/docs/docs-api/wavespeed-ai/omnivoice-voice-clone) model pages (confirmed in the Manager's independent review, 2026-12-08), together with the exact fallback route `https://api.wavespeed.ai/api/v3/predictions/{id}/result`. The adapter uses `data.urls.get` when present, still validates it (https, exact host `api.wavespeed.ai`, path `/api/v3/predictions/{id}/result`, matching id), and uses the documented fallback route when it is missing or unsafe. |
| B3 | **Resolved.** Confirmed statuses use the documented names only: in progress = `created`, `processing`; terminal failure = `failed`, `cancelled`, `timeout`, `deleted`; success = `completed`. Undocumented spellings (`canceled`, `queued`, `pending`, `running`, `in_progress`, …) are NOT assumed; they return `unknown_status` — never success, never an automatic refund. |
| B4 | **Design choice, not a blocker.** The official direct-upload docs describe general support for images, videos and audio (the filename extension sets the file type). Our adapter deliberately uses a narrower, configurable allowlist (`DEFAULT_ALLOWED_MEDIA_TYPES`, override via `allowedTypes`) that fits the current customer workflows. Widen it only when a workflow needs it. |
| B5 | OmniVoice reference length guidance conflicts (3–10 s schema vs 6–30 s tips). Not enforced (`OMNIVOICE_REFERENCE_SAMPLE_GUIDANCE`). |
| B6 | Every 5xx on submit is treated as `SUBMISSION_UNKNOWN` (conservative; avoids duplicate paid tasks). |
| B7 | Quote response has no unit field; the adapter only exposes the USD amounts. Credits/FX/40 % markup stay in Primary Central Pricing (applied once on the aggregate). |
| B8 | `mask_image` is passed through when supplied; the adapter cannot detect a full-frame mask and generates none. |
| B9 | Hindi/Devanagari OmniVoice quality, real lip-sync quality, billing receipts: NOT TESTED (needs Owner-approved capped live test). |
| B10 | Video-to-Video and Gemini TTS are out of scope for this adapter. |

## Shared-interface gap (for Primary; not edited here)

`ProviderResult` in `src/services/types.ts` is synchronous (`success`, `resultUrl`) and cannot express async prediction ids,
`SUBMISSION_UNKNOWN`, or multi-step audio→video jobs. This adapter uses its own typed contracts. Primary should map them into its job record
(`predictionId`, `model`, `resultUrl`, state) rather than widening `ProviderResult`.

## Primary Builder integration steps

1. Route preconditions (before calling anything here): owner-scoped media access, affirmative likeness consent, separate voice-cloning consent, music-rights confirmation, `AI_AVATAR_ENABLED`.
2. Read media from private R2 → `uploadMediaToWaveSpeed` (image, audio, and for Mode B the saved reference voice). Hold `downloadUrl` in memory only.
3. `requestModelQuote` for each step (upload first so duration can be measured) → Central Pricing aggregates `discountedPrice` values, applies FX + the 40 % markup once → show credits → reserve the full amount in the wallet.
4. Persist job + idempotency key **before** the POST. Call `submitOmniVoiceVoiceClone` (Mode B2) then `submitInfiniteTalkFast` once each.
   - `SUBMITTED` → store `predictionId`, `model`, `resultUrl`.
   - `SUBMISSION_UNKNOWN` → store state, do **not** resubmit, reconcile via WaveSpeed prediction history, release/settle exactly once.
   - `REJECTED` → no task exists; release the reservation exactly once.
5. `waitForPrediction` (or a job poller using `getPredictionResult`). For OmniVoice `completed`, upload the generated audio (copy it first; it is temporary) and use it as the InfiniteTalk `audio`.
6. On InfiniteTalk `completed`: download `primaryOutputUrl` immediately → validate → write to private R2 → mark completed → settle the ledger transaction. Provider retention is ~7 days.
7. Receipts: reconcile the actual provider charge against the quote before settlement.
8. Keep `WAVESPEED_API_KEY` server-only. Do not log adapter inputs/outputs; log only the sanitized fields above.
9. Register the two model ids in `MODEL_REGISTRY` and add one small router path in Primary's own PR.
