/**
 * WaveSpeed AI Avatar provider adapter (isolated; NOT wired into aiRouter / pricing / wallet).
 *
 * Models (Owner-selected):
 *  - wavespeed-ai/infinitetalk-fast        photo + supplied audio -> talking/singing video
 *      POST https://api.wavespeed.ai/api/v3/wavespeed-ai/infinitetalk-fast
 *      required: image, audio   optional: prompt, mask_image, seed   (NO resolution input exists)
 *  - wavespeed-ai/omnivoice/voice-clone    reference voice + text -> speech audio
 *      POST https://api.wavespeed.ai/api/v3/wavespeed-ai/omnivoice/voice-clone
 *      required: text, audio   optional: reference_text, speed (0.1..5, default 1)
 *      Reference audio must accompany EVERY request. No persistent provider voice id.
 *
 * Prediction lifecycle (official):
 *   submit once -> data.id (+ data.urls.get) -> GET result URL until data.status is terminal
 *   completed = success; failed | cancelled | timeout | deleted = terminal failure.
 *   data.outputs is read ONLY when status === 'completed'.
 *
 * CRITICAL SAFETY:
 *  - A model POST is sent at most ONCE per call. This module never retries a POST.
 *  - After any ambiguous outcome (network error, timeout, 5xx, 2xx without a prediction id)
 *    the result is SUBMISSION_UNKNOWN. The Primary Builder must reconcile against WaveSpeed
 *    prediction history before any new submission.
 *  - Status requests only go to https://api.wavespeed.ai/api/v3/predictions/{id}/result.
 *  - No prices are hardcoded here. Quotes come from the official pricing endpoint via the
 *    Primary-owned Central Pricing Service.
 *  - Diagnostics never contain the API key, signed URLs, media URLs, scripts or raw provider bodies.
 *  - Output URLs are TEMPORARY provider URLs: copy to private R2 promptly, never store/deliver them.
 */

import {
  WAVESPEED_API_BASE_URL,
  WAVESPEED_API_HOST,
  asRecord,
  fetchWithTimeout,
  isSafeHttpsUrl,
  readJsonObject,
  resolveApiKey,
  resolveFetch,
  sanitizeDiagnostic,
  type WaveSpeedDeps
} from './waveSpeedCommon.ts';

export const INFINITETALK_FAST_MODEL_ID = 'wavespeed-ai/infinitetalk-fast';
export const OMNIVOICE_VOICE_CLONE_MODEL_ID = 'wavespeed-ai/omnivoice/voice-clone';
export const HEAD_SWAP_MODEL_ID = 'wavespeed-ai/image-head-swap';
export const HEAD_SWAP_PUBLISHED_USD_PER_RUN = 0.025;
export const IMAGE_FACE_SWAP_MODEL_ID = 'wavespeed-ai/image-face-swap';
export const IMAGE_FACE_SWAP_PUBLISHED_USD_PER_RUN = 0.01;
export type WaveSpeedAvatarModelId =
  | typeof INFINITETALK_FAST_MODEL_ID
  | typeof OMNIVOICE_VOICE_CLONE_MODEL_ID
  | typeof HEAD_SWAP_MODEL_ID;
export type WaveSpeedModelId = WaveSpeedAvatarModelId | typeof IMAGE_FACE_SWAP_MODEL_ID;

/**
 * Official pricing route per https://wavespeed.ai/docs/pricing-api and /docs/how-pricing-works:
 *   POST /api/v3/model/price  { model_id, input }
 * NOTE: the Owner task text says "/api/v3/model/pricing". The official docs say "/model/price".
 * The official path is used; see docs/wavespeed-avatar-adapter.md (blocker B1).
 */
export const WAVESPEED_PRICING_ENDPOINT = `${WAVESPEED_API_BASE_URL}/api/v3/model/price`;

/**
 * OmniVoice reference-sample length guidance is CONTRADICTORY in the official docs
 * (schema: 3-10 s recommended; README tips: 6-30 s). Intentionally NOT enforced here.
 */
export const OMNIVOICE_REFERENCE_SAMPLE_GUIDANCE = {
  schemaRecommendedSeconds: { min: 3, max: 10 },
  readmeTipSeconds: { min: 6, max: 30 },
  enforcedByAdapter: false
} as const;

export const OMNIVOICE_SPEED_RANGE = { min: 0.1, max: 5, default: 1 } as const;

const DEFAULT_SUBMIT_TIMEOUT_MS = 60_000;
const DEFAULT_STATUS_TIMEOUT_MS = 30_000;
const PREDICTION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function modelEndpoint(model: WaveSpeedModelId): string {
  return `${WAVESPEED_API_BASE_URL}/api/v3/${model}`;
}

// ---------------------------------------------------------------------------
// Request builders (validate; send ONLY documented fields)
// ---------------------------------------------------------------------------

export interface InfiniteTalkFastInput {
  /** download_url from waveSpeedMediaUpload (or another https URL the provider can fetch). */
  imageUrl: string;
  audioUrl: string;
  /** Visual direction only. Never spoken text. */
  prompt?: string;
  /** Optional person mask. No automatic mask is generated; never pass a full-frame mask. */
  maskImageUrl?: string;
  /** Integer; -1 means random. */
  seed?: number;
}

export interface OmniVoiceInput {
  /** Script to speak. Sent unmodified (no silent translation). */
  text: string;
  /** Reference voice sample URL. Required on every request. */
  referenceAudioUrl: string;
  referenceText?: string;
  speed?: number;
}

export interface HeadSwapInput {
  /** Selected look template image URL (outfit, body, pose, background come strictly from this template). */
  templateImageUrl: string;
  /** Customer clear face portrait URL (identity source). */
  faceImageUrl: string;
  /** Documented image output format supported by wavespeed-ai/image-head-swap. */
  outputFormat?: 'jpeg' | 'png' | 'webp';
}

export type BuildResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; code: 'INVALID_INPUT'; field: string; message: string };

function invalid(field: string, message: string): BuildResult {
  return { ok: false, code: 'INVALID_INPUT', field, message };
}

export function buildInfiniteTalkFastRequest(input: InfiniteTalkFastInput): BuildResult {
  if (!isSafeHttpsUrl(input?.imageUrl)) return invalid('image', 'image must be an https URL.');
  if (!isSafeHttpsUrl(input?.audioUrl)) return invalid('audio', 'audio must be an https URL.');
  const body: Record<string, unknown> = { image: input.imageUrl, audio: input.audioUrl };
  if (input.prompt !== undefined) {
    if (typeof input.prompt !== 'string') return invalid('prompt', 'prompt must be a string.');
    if (input.prompt.trim().length > 0) body.prompt = input.prompt;
  }
  if (input.maskImageUrl !== undefined) {
    if (!isSafeHttpsUrl(input.maskImageUrl)) return invalid('mask_image', 'mask_image must be an https URL.');
    body.mask_image = input.maskImageUrl;
  }
  if (input.seed !== undefined) {
    if (!Number.isInteger(input.seed) || input.seed < -1) {
      return invalid('seed', 'seed must be an integer (-1 = random).');
    }
    body.seed = input.seed;
  }
  return { ok: true, body };
}

export function buildOmniVoiceRequest(input: OmniVoiceInput): BuildResult {
  if (typeof input?.text !== 'string' || input.text.trim().length === 0) {
    return invalid('text', 'text is required.');
  }
  if (!isSafeHttpsUrl(input.referenceAudioUrl)) {
    return invalid('audio', 'Reference audio (https URL) is required on every OmniVoice request.');
  }
  const body: Record<string, unknown> = { text: input.text, audio: input.referenceAudioUrl };
  if (input.referenceText !== undefined) {
    if (typeof input.referenceText !== 'string') return invalid('reference_text', 'reference_text must be a string.');
    if (input.referenceText.trim().length > 0) body.reference_text = input.referenceText;
  }
  if (input.speed !== undefined) {
    if (
      typeof input.speed !== 'number' ||
      !Number.isFinite(input.speed) ||
      input.speed < OMNIVOICE_SPEED_RANGE.min ||
      input.speed > OMNIVOICE_SPEED_RANGE.max
    ) {
      return invalid('speed', `speed must be between ${OMNIVOICE_SPEED_RANGE.min} and ${OMNIVOICE_SPEED_RANGE.max}.`);
    }
    body.speed = input.speed;
  }
  return { ok: true, body };
}

/**
 * Documented wavespeed-ai/image-head-swap input schema:
 *   { image, face_image, output_format }
 * No body_image parameter exists in this model schema; never attach body_image.
 */
export function buildHeadSwapRequest(input: HeadSwapInput): BuildResult {
  if (!isSafeHttpsUrl(input?.templateImageUrl)) {
    return invalid('image', 'templateImageUrl (image) must be an https URL.');
  }
  if (!isSafeHttpsUrl(input?.faceImageUrl)) {
    return invalid('face_image', 'faceImageUrl (face_image) must be an https URL.');
  }
  const outputFormat = input.outputFormat || 'jpeg';
  if (outputFormat !== 'jpeg' && outputFormat !== 'png' && outputFormat !== 'webp') {
    return invalid('output_format', 'output_format must be jpeg, png, or webp.');
  }
  return {
    ok: true,
    body: {
      image: input.templateImageUrl,
      face_image: input.faceImageUrl,
      output_format: outputFormat
    }
  };
}

// ---------------------------------------------------------------------------
// Status URL validation
// ---------------------------------------------------------------------------

export type StatusUrlCheck = { ok: true; predictionId: string } | { ok: false };

/** Accepts only https://api.wavespeed.ai/api/v3/predictions/{id}/result (no port, creds, query). */
export function validateStatusUrl(url: unknown, expectedPredictionId?: string): StatusUrlCheck {
  if (typeof url !== 'string') return { ok: false };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false };
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== WAVESPEED_API_HOST ||
    parsed.port !== '' ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    return { ok: false };
  }
  const match = /^\/api\/v3\/predictions\/([A-Za-z0-9_-]{1,128})\/result$/.exec(parsed.pathname);
  if (!match) return { ok: false };
  if (expectedPredictionId && match[1] !== expectedPredictionId) return { ok: false };
  return { ok: true, predictionId: match[1] };
}

export function fallbackResultUrl(predictionId: string): string {
  return `${WAVESPEED_API_BASE_URL}/api/v3/predictions/${predictionId}/result`;
}

// ---------------------------------------------------------------------------
// Submit (exactly one POST, never retried)
// ---------------------------------------------------------------------------

export type SubmissionUnknownReason =
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'HTTP_5XX'
  | 'MISSING_PREDICTION_ID'
  | 'UNREADABLE_RESPONSE'
  | 'DISPATCH_GUARD_BLOCKED';

export type SubmitRejectCode =
  | 'MISSING_API_KEY'
  | 'INVALID_INPUT'
  | 'AUTH_INVALID'
  | 'AUTH_FORBIDDEN'
  | 'RATE_LIMITED'
  | 'PROVIDER_REJECTED';

export type WaveSpeedSubmitResult =
  | {
      status: 'SUBMITTED';
      model: WaveSpeedModelId;
      predictionId: string;
      providerStatus: string;
      resultUrl: string;
      resultUrlSource: 'provider' | 'fallback';
      statusUrlWarning?: string;
    }
  | {
      /** Provider may or may not have created (and billed) a task. DO NOT resubmit. Reconcile first. */
      status: 'SUBMISSION_UNKNOWN';
      model: WaveSpeedModelId;
      reason: SubmissionUnknownReason;
      httpStatus?: number;
      requiresReconciliation: true;
      doNotAutoRetry: true;
      message: string;
    }
  | {
      /** The provider definitively did not accept the request (no task created). */
      status: 'REJECTED';
      model: WaveSpeedModelId;
      code: SubmitRejectCode;
      httpStatus?: number;
      field?: string;
      providerCode?: number;
      message: string;
    };

export async function submitPrediction(
  model: WaveSpeedModelId,
  built: BuildResult,
  deps: WaveSpeedDeps
): Promise<WaveSpeedSubmitResult> {
  if (!built.ok) {
    return { status: 'REJECTED', model, code: 'INVALID_INPUT', field: built.field, message: built.message };
  }
  const apiKey = resolveApiKey(deps);
  if (!apiKey) {
    return { status: 'REJECTED', model, code: 'MISSING_API_KEY', message: 'WAVESPEED_API_KEY is not configured on the server.' };
  }
  const secrets = [apiKey];

  // Window 1: last-instant dispatch-ownership guard. A blocked guard means NO request was sent.
  if (deps.preSendGuard) {
    let allowed = false;
    try {
      allowed = (await deps.preSendGuard()) === true;
    } catch {
      allowed = false;
    }
    if (!allowed) {
      return {
        status: 'SUBMISSION_UNKNOWN',
        model,
        reason: 'DISPATCH_GUARD_BLOCKED',
        requiresReconciliation: true,
        doNotAutoRetry: true,
        message: 'Dispatch ownership guard blocked the provider request. No request was sent by this process.'
      };
    }
  }

  // The single POST. No loop, no retry, no fallback endpoint.
  const outcome = await fetchWithTimeout(
    resolveFetch(deps),
    modelEndpoint(model),
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(built.body)
    },
    deps.timeoutMs ?? DEFAULT_SUBMIT_TIMEOUT_MS
  );

  if (outcome.kind === 'network_error') {
    return {
      status: 'SUBMISSION_UNKNOWN',
      model,
      reason: outcome.timedOut ? 'TIMEOUT' : 'NETWORK_ERROR',
      requiresReconciliation: true,
      doNotAutoRetry: true,
      message: 'Submission outcome is unknown. Reconcile with WaveSpeed prediction history before any retry.'
    };
  }

  const { response } = outcome;
  const httpStatus = response.status;

  if (httpStatus >= 500) {
    return {
      status: 'SUBMISSION_UNKNOWN',
      model,
      reason: 'HTTP_5XX',
      httpStatus,
      requiresReconciliation: true,
      doNotAutoRetry: true,
      message: 'Provider server error. A task may have been created. Reconcile before any retry.'
    };
  }
  if (httpStatus === 401) {
    return { status: 'REJECTED', model, code: 'AUTH_INVALID', httpStatus, message: 'WaveSpeed rejected the API key.' };
  }
  if (httpStatus === 403) {
    return { status: 'REJECTED', model, code: 'AUTH_FORBIDDEN', httpStatus, message: 'WaveSpeed key lacks permission (role, IP allowlist or model access).' };
  }
  if (httpStatus === 429) {
    return { status: 'REJECTED', model, code: 'RATE_LIMITED', httpStatus, message: 'WaveSpeed rate limit or quota reached.' };
  }

  const body = await readJsonObject(response);

  if (httpStatus < 200 || httpStatus > 299) {
    const providerCode = typeof body?.code === 'number' ? body.code : undefined;
    return {
      status: 'REJECTED',
      model,
      code: 'PROVIDER_REJECTED',
      httpStatus,
      ...(providerCode !== undefined ? { providerCode } : {}),
      message: sanitizeDiagnostic(
        typeof body?.message === 'string' ? body.message : `WaveSpeed rejected the request (HTTP ${httpStatus}).`,
        secrets
      )
    };
  }

  // HTTP 2xx from here: the provider may have accepted the task.
  if (!body) {
    return {
      status: 'SUBMISSION_UNKNOWN',
      model,
      reason: 'UNREADABLE_RESPONSE',
      httpStatus,
      requiresReconciliation: true,
      doNotAutoRetry: true,
      message: 'Provider answered 2xx but the body was unreadable. Reconcile before any retry.'
    };
  }

  const data = asRecord(body.data);
  const id = typeof data?.id === 'string' ? data.id.trim() : '';
  if (!id || !PREDICTION_ID_PATTERN.test(id)) {
    return {
      status: 'SUBMISSION_UNKNOWN',
      model,
      reason: 'MISSING_PREDICTION_ID',
      httpStatus,
      requiresReconciliation: true,
      doNotAutoRetry: true,
      message: 'Provider answered 2xx without a usable prediction id. Reconcile before any retry.'
    };
  }

  const providerStatus = typeof data?.status === 'string' ? data.status : 'created';
  const urls = asRecord(data?.urls);
  const providerGet = urls?.get;

  let resultUrl = fallbackResultUrl(id);
  let resultUrlSource: 'provider' | 'fallback' = 'fallback';
  let statusUrlWarning: string | undefined;
  if (providerGet === undefined || providerGet === null || providerGet === '') {
    // documented fallback: provider simply did not return a result URL
  } else if (validateStatusUrl(providerGet, id).ok) {
    resultUrl = providerGet as string;
    resultUrlSource = 'provider';
  } else {
    // Unexpected host/path: never request it. Prediction exists, so fall back to the documented route.
    statusUrlWarning = 'Provider returned an unexpected status URL; it was ignored and the documented result route is used.';
  }

  return {
    status: 'SUBMITTED',
    model,
    predictionId: id,
    providerStatus,
    resultUrl,
    resultUrlSource,
    ...(statusUrlWarning ? { statusUrlWarning } : {})
  };
}

export function submitInfiniteTalkFast(
  input: InfiniteTalkFastInput,
  deps: WaveSpeedDeps = {}
): Promise<WaveSpeedSubmitResult> {
  return submitPrediction(INFINITETALK_FAST_MODEL_ID, buildInfiniteTalkFastRequest(input), deps);
}

export function submitOmniVoiceVoiceClone(
  input: OmniVoiceInput,
  deps: WaveSpeedDeps = {}
): Promise<WaveSpeedSubmitResult> {
  return submitPrediction(OMNIVOICE_VOICE_CLONE_MODEL_ID, buildOmniVoiceRequest(input), deps);
}

// ---------------------------------------------------------------------------
// Prediction result (idempotent GET; safe to repeat)
// ---------------------------------------------------------------------------

// Only documented spellings are treated as confirmed provider states:
//   in progress: created, processing   |   terminal failure: failed, cancelled, timeout, deleted
// Anything else (e.g. "canceled", "queued", "pending", "running", "in_progress") is NOT assumed:
// it becomes `unknown_status` (never success, never an automatic refund).
const PENDING_STATUSES = new Set(['created', 'processing']);
const FAILED_STATUSES = new Set(['failed', 'cancelled', 'timeout', 'deleted']);

export type PredictionErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_STATUS_URL'
  | 'AUTH_INVALID'
  | 'AUTH_FORBIDDEN'
  | 'RATE_LIMITED'
  | 'PROVIDER_ERROR'
  | 'NETWORK_ERROR'
  | 'TIMEOUT'
  | 'INVALID_RESPONSE'
  | 'PREDICTION_ID_MISMATCH'
  /** Provider answered HTTP 404 for this prediction GET. */
  | 'PREDICTION_NOT_FOUND'
  /** Provider answered HTTP 410 for this prediction GET. */
  | 'PREDICTION_GONE';

export type WaveSpeedPredictionState =
  | { state: 'pending'; predictionId: string; providerStatus: string; idVerified?: boolean }
  /** A status string this adapter does not know. Never treated as success. Keep polling or reconcile manually. */
  | { state: 'unknown_status'; predictionId: string; providerStatus: string; idVerified?: boolean }
  | {
      state: 'completed';
      predictionId: string;
      /** TEMPORARY provider URLs. Copy to private R2 promptly; never persist or deliver these. */
      outputUrls: string[];
      primaryOutputUrl: string;
      inferenceMs?: number;
      idVerified?: boolean;
    }
  | {
      state: 'failed';
      predictionId: string;
      providerStatus: string;
      reason: 'PROVIDER_FAILED' | 'COMPLETED_WITHOUT_OUTPUT';
      providerError?: string;
      idVerified?: boolean;
    }
  | {
      state: 'error';
      code: PredictionErrorCode;
      httpStatus?: number;
      /** Retrying the GET is safe (it is idempotent). */
      retryable: boolean;
      message: string;
    };

export interface PredictionRef {
  predictionId: string;
  /** Provider-returned data.urls.get. Validated before use; fallback route used if omitted. */
  resultUrl?: string;
}

function stateError(
  code: PredictionErrorCode,
  message: string,
  retryable: boolean,
  httpStatus?: number
): WaveSpeedPredictionState {
  return { state: 'error', code, message, retryable, ...(httpStatus ? { httpStatus } : {}) };
}

export async function getPredictionResult(
  ref: PredictionRef,
  deps: WaveSpeedDeps = {}
): Promise<WaveSpeedPredictionState> {
  const apiKey = resolveApiKey(deps);
  if (!apiKey) return stateError('MISSING_API_KEY', 'WAVESPEED_API_KEY is not configured on the server.', false);
  const secrets = [apiKey];

  if (typeof ref?.predictionId !== 'string' || !PREDICTION_ID_PATTERN.test(ref.predictionId)) {
    return stateError('INVALID_STATUS_URL', 'Prediction id is missing or malformed.', false);
  }
  const url = ref.resultUrl ?? fallbackResultUrl(ref.predictionId);
  if (!validateStatusUrl(url, ref.predictionId).ok) {
    // Fail closed BEFORE any network request.
    return stateError('INVALID_STATUS_URL', 'Status URL is not an official WaveSpeed result URL for this prediction.', false);
  }

  const outcome = await fetchWithTimeout(
    resolveFetch(deps),
    url,
    { method: 'GET', headers: { Authorization: `Bearer ${apiKey}` } },
    deps.timeoutMs ?? DEFAULT_STATUS_TIMEOUT_MS
  );
  if (outcome.kind === 'network_error') {
    return outcome.timedOut
      ? stateError('TIMEOUT', 'Status request timed out.', true)
      : stateError('NETWORK_ERROR', 'Status request failed.', true);
  }
  const { response } = outcome;
  const httpStatus = response.status;
  if (httpStatus === 401) return stateError('AUTH_INVALID', 'WaveSpeed rejected the API key.', false, httpStatus);
  if (httpStatus === 403) return stateError('AUTH_FORBIDDEN', 'WaveSpeed key lacks permission.', false, httpStatus);
  if (httpStatus === 429) return stateError('RATE_LIMITED', 'WaveSpeed rate limit reached.', true, httpStatus);
  if (httpStatus >= 500) return stateError('PROVIDER_ERROR', `WaveSpeed server error (HTTP ${httpStatus}).`, true, httpStatus);
  // Actual provider 404 / 410 on a prediction GET (distinct from malformed/unexpected responses). Non-retryable per call,
  // but the caller tracks the EPISODE; a single 404 is never proof the job did not run.
  if (httpStatus === 404) return stateError('PREDICTION_NOT_FOUND', 'WaveSpeed reports the prediction as not found (HTTP 404).', false, httpStatus);
  if (httpStatus === 410) return stateError('PREDICTION_GONE', 'WaveSpeed reports the prediction as gone (HTTP 410).', false, httpStatus);
  if (httpStatus < 200 || httpStatus > 299) {
    return stateError('INVALID_RESPONSE', `Unexpected HTTP ${httpStatus} from status endpoint.`, false, httpStatus);
  }

  const body = await readJsonObject(response);
  const data = asRecord(body?.data);
  const returnedId = typeof data?.id === 'string' ? data.id : '';
  const providerStatusRaw = typeof data?.status === 'string' ? data.status : '';
  if (!data || !providerStatusRaw) {
    return stateError('INVALID_RESPONSE', 'Status response is missing data.status.', false, httpStatus);
  }
  if (returnedId && returnedId !== ref.predictionId) {
    return stateError('PREDICTION_ID_MISMATCH', 'Status response belongs to a different prediction.', false, httpStatus);
  }

  const providerStatus = providerStatusRaw.toLowerCase();
  const predictionId = ref.predictionId;
  // True only when the provider echoed the SAME prediction id (a response without an id is accepted for compatibility
  // but does not count as proof that the prediction is reachable again).
  const idVerified = returnedId === ref.predictionId;

  if (providerStatus === 'completed') {
    // Outputs are read ONLY for a completed prediction.
    const rawOutputs = Array.isArray(data.outputs) ? data.outputs : [];
    const outputUrls = rawOutputs.filter((o): o is string => typeof o === 'string' && isSafeHttpsUrl(o));
    if (outputUrls.length === 0) {
      return { state: 'failed', predictionId, providerStatus, reason: 'COMPLETED_WITHOUT_OUTPUT', idVerified };
    }
    const timings = asRecord(data.timings);
    const inferenceMs = typeof timings?.inference === 'number' ? timings.inference : undefined;
    return {
      state: 'completed',
      predictionId,
      outputUrls,
      primaryOutputUrl: outputUrls[0],
      idVerified,
      ...(inferenceMs !== undefined ? { inferenceMs } : {})
    };
  }
  if (FAILED_STATUSES.has(providerStatus)) {
    const providerError =
      typeof data.error === 'string' && data.error.trim() ? sanitizeDiagnostic(data.error, secrets) : undefined;
    return {
      state: 'failed',
      predictionId,
      providerStatus,
      reason: 'PROVIDER_FAILED',
      idVerified,
      ...(providerError ? { providerError } : {})
    };
  }
  if (PENDING_STATUSES.has(providerStatus)) {
    return { state: 'pending', predictionId, providerStatus, idVerified };
  }
  return { state: 'unknown_status', predictionId, providerStatus: sanitizeDiagnostic(providerStatus, secrets, 40), idVerified };
}

export interface WaitOptions {
  pollIntervalMs?: number;
  maxWaitMs?: number;
  /** Consecutive retryable GET errors tolerated before giving up (GET is idempotent). */
  maxConsecutiveErrors?: number;
  /** Injectable for tests. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export type WaitResult =
  | Exclude<WaveSpeedPredictionState, { state: 'pending' }>
  /** Local wait budget exhausted. The prediction may STILL be running and billed. NEVER resubmit; keep reconciling. */
  | { state: 'poll_timeout'; predictionId: string; lastProviderStatus?: string };

export async function waitForPrediction(
  ref: PredictionRef,
  deps: WaveSpeedDeps = {},
  options: WaitOptions = {}
): Promise<WaitResult> {
  const interval = options.pollIntervalMs ?? 2000;
  const maxWait = options.maxWaitMs ?? 5 * 60_000;
  const maxErrors = options.maxConsecutiveErrors ?? 5;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const startedAt = now();

  let consecutiveErrors = 0;
  let lastProviderStatus: string | undefined;
  for (;;) {
    const result = await getPredictionResult(ref, deps);
    if (result.state === 'completed' || result.state === 'failed') return result;
    if (result.state === 'error') {
      if (!result.retryable) return result;
      consecutiveErrors += 1;
      if (consecutiveErrors >= maxErrors) return result;
    } else {
      consecutiveErrors = 0;
      lastProviderStatus = result.providerStatus;
    }
    if (now() - startedAt >= maxWait) {
      return { state: 'poll_timeout', predictionId: ref.predictionId, lastProviderStatus };
    }
    await sleep(interval);
  }
}

// ---------------------------------------------------------------------------
// Quote support (documentation + request/response shape ONLY; no price is computed here)
// ---------------------------------------------------------------------------

export function submitHeadSwap(
  input: HeadSwapInput,
  deps: WaveSpeedDeps = {}
): Promise<WaveSpeedSubmitResult> {
  return submitPrediction(HEAD_SWAP_MODEL_ID, buildHeadSwapRequest(input), deps);
}

/** Exact model input fields the official pricing endpoint needs for a live quote of each Avatar model. */
export const QUOTE_INPUT_FIELDS = {
  [INFINITETALK_FAST_MODEL_ID]: ['image', 'audio'],
  [OMNIVOICE_VOICE_CLONE_MODEL_ID]: ['text', 'audio'],
  [HEAD_SWAP_MODEL_ID]: ['image', 'face_image'],
  [IMAGE_FACE_SWAP_MODEL_ID]: ['image', 'face_image']
} as const;

export function buildQuoteRequest(model: WaveSpeedModelId, input: Record<string, unknown>) {
  return { model_id: model, input };
}

export type ParsedQuote =
  | {
      ok: true;
      modelId: string;
      /** USD before discount (provider list price for this exact input). */
      price: number;
      /** USD payable after the effective discount. Feed this to Central Pricing as the provider cost. */
      discountedPrice: number;
      discountRate: number;
      currency: string;
    }
  | { ok: false; code: 'INVALID_QUOTE_RESPONSE' | 'QUOTE_FAILED'; providerCode?: number; message: string };

/** Pure parser of the documented response: { code, message, data:{ model_id, price, discounted_price, discount_rate, currency } }. */
export function parseQuoteResponse(httpStatus: number, json: unknown): ParsedQuote {
  const body = asRecord(json);
  const providerCode = typeof body?.code === 'number' ? body.code : undefined;
  if (httpStatus !== 200 || providerCode !== 200) {
    // 4005 price not computable, 4006 media duration not measurable, 4007 image dimensions unreadable
    return {
      ok: false,
      code: 'QUOTE_FAILED',
      ...(providerCode !== undefined ? { providerCode } : {}),
      message: sanitizeDiagnostic(typeof body?.message === 'string' ? body.message : `Quote failed (HTTP ${httpStatus}).`)
    };
  }
  const data = asRecord(body?.data);
  const price = data?.price;
  const discounted = data?.discounted_price;
  const rate = data?.discount_rate;
  if (
    typeof data?.model_id !== 'string' ||
    typeof price !== 'number' ||
    typeof discounted !== 'number' ||
    typeof rate !== 'number' ||
    typeof data?.currency !== 'string' ||
    !Number.isFinite(price) ||
    !Number.isFinite(discounted) ||
    price < 0 ||
    discounted < 0
  ) {
    return { ok: false, code: 'INVALID_QUOTE_RESPONSE', message: 'Quote response did not match the documented schema.' };
  }
  return {
    ok: true,
    modelId: data.model_id,
    price,
    discountedPrice: discounted,
    discountRate: rate,
    currency: data.currency
  };
}

/**
 * Documented InfiniteTalk Fast billing (https://wavespeed.ai/docs/docs-api/wavespeed-ai/infinitetalk-fast, checked 2026-12-10):
 * $0.015 per second of audio, rounded up to whole seconds, minimum 3 billed seconds ($0.045), maximum 600 billed seconds ($9.00).
 * Used ONLY as a plausibility guard around the live quote; the live /api/v3/model/price result stays the price authority.
 */
export const INFINITETALK_FAST_MAX_AUDIO_SECONDS = 600;
export const INFINITETALK_FAST_DOCUMENTED_MAX_USD = 9;
/** Slack above the documented $9 cap so a modest provider price change never blocks customers, but a runaway quote does. */
export const AVATAR_QUOTE_MAX_PLAUSIBLE_LIST_USD = 15;

export type AvatarQuoteSanity =
  | { ok: true }
  | { ok: false; code: 'WAVESPEED_ZERO_PRICE' | 'WAVESPEED_IMPLAUSIBLE_PRICE'; message: string };

/**
 * Fail-closed sanity check of a parsed live quote BEFORE it is turned into customer credits.
 * - price <= 0 / discounted_price <= 0 would produce a 0-credit (free) paid generation while the provider still bills us.
 * - discounted_price above the list price, or a list price far above the documented maximum, means the quote is not trustworthy.
 */
export function assessAvatarQuoteSanity(quote: { price: number; discountedPrice: number }): AvatarQuoteSanity {
  const { price, discountedPrice } = quote;
  if (!Number.isFinite(price) || !Number.isFinite(discountedPrice) || price <= 0 || discountedPrice <= 0) {
    return {
      ok: false,
      code: 'WAVESPEED_ZERO_PRICE',
      message: 'The provider quote returned a zero or invalid price, so generation was blocked. No credits were deducted.'
    };
  }
  if (discountedPrice > price * 1.000001 || price > AVATAR_QUOTE_MAX_PLAUSIBLE_LIST_USD) {
    return {
      ok: false,
      code: 'WAVESPEED_IMPLAUSIBLE_PRICE',
      message: 'The provider quote was outside the expected range, so generation was blocked. No credits were deducted.'
    };
  }
  return { ok: true };
}

/** Network wrapper for the quote endpoint. */
export async function requestModelQuote(
  model: WaveSpeedModelId,
  input: Record<string, unknown>,
  deps: WaveSpeedDeps = {}
): Promise<ParsedQuote | { ok: false; code: 'MISSING_API_KEY' | 'NETWORK_ERROR'; message: string }> {
  const apiKey = resolveApiKey(deps);
  if (!apiKey) return { ok: false, code: 'MISSING_API_KEY', message: 'WAVESPEED_API_KEY is not configured on the server.' };
  const outcome = await fetchWithTimeout(
    resolveFetch(deps),
    WAVESPEED_PRICING_ENDPOINT,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildQuoteRequest(model, input))
    },
    deps.timeoutMs ?? DEFAULT_STATUS_TIMEOUT_MS
  );
  if (outcome.kind === 'network_error') {
    return { ok: false, code: 'NETWORK_ERROR', message: 'Quote request failed.' };
  }
  const json = await readJsonObject(outcome.response);
  return parseQuoteResponse(outcome.response.status, json);
}
