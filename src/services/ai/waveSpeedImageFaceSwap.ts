/**
 * WaveSpeed Image Face Swap Runner (Main Photo Template — Single & Couple Two-Pass).
 *
 * Reuses the existing shared WaveSpeed infrastructure:
 *   - WAVESPEED_API_KEY & helpers from waveSpeedCommon.ts
 *   - Direct signed uploads from waveSpeedMediaUpload.ts
 *   - submitPrediction / waitForPrediction / requestModelQuote from waveSpeedAvatarAdapter.ts
 *   - Private media persistence & magic-byte validation from mediaStorage.ts
 *
 * Official endpoint: POST https://api.wavespeed.ai/api/v3/wavespeed-ai/image-face-swap
 * Documented schema: { image, face_image, target_index?, target_gender?, output_format? }
 *
 * STRICT RULES:
 * - NO natural-language `prompt`, `extra_prompt`, or `PHOTO_GLOBAL_PROMPT` parameter exists or is ever sent.
 * - NO silent fallback to Gemini on failure, rejection, timeout, or SUBMISSION_UNKNOWN.
 * - NO automatic retry on SUBMISSION_UNKNOWN (reconcile prediction state first).
 * - Couple Person A / Person B runs TWO sequential calls (Pass 1 -> Pass 2) using separate customer photos.
 *   No blanket `coupleTwoPassVerified` lock: availability is governed by existing Admin Active Live / Publish.
 */

import crypto from 'crypto';
import {
  asRecord,
  fetchWithTimeout,
  isSafeHttpsUrl,
  resolveFetch,
  sanitizeDiagnostic,
  type WaveSpeedDeps
} from './waveSpeedCommon.ts';
import {
  IMAGE_FACE_SWAP_MODEL_ID,
  IMAGE_FACE_SWAP_PUBLISHED_USD_PER_RUN,
  requestModelQuote,
  submitPrediction,
  waitForPrediction,
  type BuildResult,
  type ParsedQuote,
  type WaitOptions,
  type WaveSpeedSubmitResult
} from './waveSpeedAvatarAdapter.ts';
import {
  uploadMediaToWaveSpeed,
  type WaveSpeedUploadInput,
  type WaveSpeedUploadResult
} from './waveSpeedMediaUpload.ts';
import {
  detectMediaFormatFromBuffer,
  extractMediaFileIdFromRef,
  mediaStorage
} from '../storage/mediaStorage.ts';
import type { ImageFaceSwapParams, ProviderResult } from '../types.ts';
import type {
  CoupleFaceTargetMapping,
  FaceSwapTargetGender,
  PhotoFaceSwapTargetConfig,
  SingleFaceTargetMapping
} from '../../types/index.ts';

export { IMAGE_FACE_SWAP_MODEL_ID, IMAGE_FACE_SWAP_PUBLISHED_USD_PER_RUN };

export const IMAGE_FACE_SWAP_ENDPOINT = `https://api.wavespeed.ai/api/v3/${IMAGE_FACE_SWAP_MODEL_ID}`;

export const ALLOWED_TARGET_GENDERS = new Set<FaceSwapTargetGender>(['all', 'male', 'female']);
export const ALLOWED_OUTPUT_FORMATS = new Set<'jpeg' | 'png' | 'webp'>(['jpeg', 'png', 'webp']);

export interface ImageFaceSwapInput {
  /** Authoritative base template photo (or Pass 1 output for Couple Pass 2). Must be https URL. */
  templateImageUrl: string;
  /** Customer-authorized face photo. Must be https URL. */
  faceImageUrl: string;
  /** Admin-verified target face index (non-negative integer). */
  targetIndex?: number;
  /** Admin-verified target gender filter ('all' | 'male' | 'female'). */
  targetGender?: FaceSwapTargetGender;
  /** Supported output format ('jpeg' | 'png' | 'webp'). */
  outputFormat?: 'jpeg' | 'png' | 'webp';
}

export interface FaceSwapExecutionDeps extends WaveSpeedDeps {
  pollOptions?: WaitOptions;
  /** Optional per-pass preSendGuard factory (e.g., passIndex 1 for Pass 1, 2 for Pass 2). */
  preSendGuardForPass?: (passIndex: 1 | 2) => (() => Promise<boolean> | boolean) | undefined;
  /** Injectable upload helper for tests (defaults to shared uploadMediaToWaveSpeed). */
  uploadMediaFn?: (input: WaveSpeedUploadInput, deps?: WaveSpeedDeps) => Promise<WaveSpeedUploadResult>;
  /** Injectable output downloader for tests. */
  downloadImageFn?: (url: string, deps: WaveSpeedDeps) => Promise<Buffer>;
  /** Injectable local/private media reader for tests. */
  readLocalMediaFn?: (ref: string) => Promise<{ bytes: Buffer; mimeType: string } | null>;
  /** Injectable private R2 storage saver for tests. */
  saveMediaFn?: (
    bytes: Buffer,
    folder: string,
    filename: string,
    ownerUserId?: string,
    isPublic?: boolean
  ) => Promise<{ publicUrl: string; mimeType?: string; sizeBytes?: number }>;
}

export interface FaceSwapStepDiagnostic {
  pass: 1 | 2;
  role: 'single' | 'person_a' | 'person_b';
  status: 'completed' | 'failed' | 'submission_unknown' | 'poll_timeout' | 'skipped';
  predictionId?: string;
  targetIndex?: number;
  targetGender?: FaceSwapTargetGender;
  errorCode?: string;
  message?: string;
  requiresReconciliation?: boolean;
  doNotAutoRetry?: boolean;
}

export class WaveSpeedFaceSwapError extends Error {
  readonly code: string;
  readonly requiresReconciliation: boolean;
  readonly doNotAutoRetry: boolean;
  readonly partialFailure: boolean;
  readonly steps: FaceSwapStepDiagnostic[];

  constructor(options: {
    code: string;
    message: string;
    requiresReconciliation?: boolean;
    doNotAutoRetry?: boolean;
    partialFailure?: boolean;
    steps?: FaceSwapStepDiagnostic[];
  }) {
    super(`${options.code}: ${options.message}`);
    this.name = 'WaveSpeedFaceSwapError';
    this.code = options.code;
    this.requiresReconciliation = Boolean(options.requiresReconciliation);
    this.doNotAutoRetry = Boolean(options.doNotAutoRetry);
    this.partialFailure = Boolean(options.partialFailure);
    this.steps = options.steps ?? [];
  }
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function invalidBuild(field: string, message: string): BuildResult {
  return { ok: false, code: 'INVALID_INPUT', field, message };
}

// ---------------------------------------------------------------------------
// Target Face Mapping Validation (No blind index 0 assumptions on ambiguous/couple templates)
// ---------------------------------------------------------------------------

export function validateSingleFaceTargetMapping(
  mapping: SingleFaceTargetMapping | undefined,
  options: { requireExplicit?: boolean } = {}
): { ok: true; mapping: SingleFaceTargetMapping } | { ok: false; message: string } {
  if (!mapping) {
    if (options.requireExplicit) {
      return {
        ok: false,
        message: 'Single-person target_index and target_gender mapping is required before running Face Swap.'
      };
    }
    return { ok: true, mapping: { targetIndex: 0, targetGender: 'all' } };
  }
  if (!Number.isInteger(mapping.targetIndex) || mapping.targetIndex < 0) {
    return {
      ok: false,
      message: `Invalid target_index (${String(mapping.targetIndex)}). Must be a non-negative integer.`
    };
  }
  if (!ALLOWED_TARGET_GENDERS.has(mapping.targetGender)) {
    return {
      ok: false,
      message: `Invalid target_gender ('${String(mapping.targetGender)}'). Must be 'all', 'male', or 'female'.`
    };
  }
  return { ok: true, mapping: { targetIndex: mapping.targetIndex, targetGender: mapping.targetGender } };
}

export function validateCoupleFaceTargetMapping(
  mapping: CoupleFaceTargetMapping | undefined
): { ok: true; mapping: CoupleFaceTargetMapping } | { ok: false; message: string } {
  if (!mapping || !mapping.personA || !mapping.personB) {
    return {
      ok: false,
      message:
        'Couple template is missing Person A / Person B target_index and target_gender mapping. Please configure both targets in Admin Gallery before running.'
    };
  }
  if (typeof mapping.targetFaceCount === 'number' && mapping.targetFaceCount > 2) {
    return {
      ok: false,
      message: `Couple two-pass supports at most 2 target faces (template declares ${mapping.targetFaceCount}). Separate manual mapping is required.`
    };
  }
  const aCheck = validateSingleFaceTargetMapping(mapping.personA, { requireExplicit: true });
  if (!aCheck.ok) {
    return { ok: false, message: `Person A mapping invalid: ${aCheck.message}` };
  }
  const bCheck = validateSingleFaceTargetMapping(mapping.personB, { requireExplicit: true });
  if (!bCheck.ok) {
    return { ok: false, message: `Person B mapping invalid: ${bCheck.message}` };
  }
  // Guard against accidental identical target collision (both targeting same face index & same gender filter)
  if (
    aCheck.mapping.targetIndex === bCheck.mapping.targetIndex &&
    aCheck.mapping.targetGender === bCheck.mapping.targetGender
  ) {
    return {
      ok: false,
      message:
        'Couple Person A and Person B cannot share the exact same target_index and target_gender. Please verify target ordering in Admin.'
    };
  }
  return {
    ok: true,
    mapping: {
      personA: aCheck.mapping,
      personB: bCheck.mapping,
      ...(typeof mapping.targetFaceCount === 'number' ? { targetFaceCount: mapping.targetFaceCount } : {})
    }
  };
}

// ---------------------------------------------------------------------------
// Strict Request Builder (ONLY documented WaveSpeed Image Face Swap fields)
// ---------------------------------------------------------------------------

/**
 * Builds the exact payload for POST /api/v3/wavespeed-ai/image-face-swap.
 * Never includes `prompt`, `extra_prompt`, `PHOTO_GLOBAL_PROMPT`, or any invented field.
 */
export function buildImageFaceSwapRequest(input: ImageFaceSwapInput): BuildResult {
  if (!isSafeHttpsUrl(input?.templateImageUrl)) {
    return invalidBuild('image', 'templateImageUrl (image) must be a valid https URL.');
  }
  if (!isSafeHttpsUrl(input?.faceImageUrl)) {
    return invalidBuild('face_image', 'faceImageUrl (face_image) must be a valid https URL.');
  }
  const outputFormat = input.outputFormat || 'jpeg';
  if (!ALLOWED_OUTPUT_FORMATS.has(outputFormat)) {
    return invalidBuild('output_format', 'output_format must be jpeg, png, or webp.');
  }

  const body: Record<string, unknown> = {
    image: input.templateImageUrl,
    face_image: input.faceImageUrl,
    output_format: outputFormat
  };

  if (input.targetIndex !== undefined) {
    if (!Number.isInteger(input.targetIndex) || input.targetIndex < 0) {
      return invalidBuild('target_index', 'target_index must be a non-negative integer.');
    }
    body.target_index = input.targetIndex;
  }

  if (input.targetGender !== undefined) {
    if (!ALLOWED_TARGET_GENDERS.has(input.targetGender)) {
      return invalidBuild('target_gender', "target_gender must be 'all', 'male', or 'female'.");
    }
    body.target_gender = input.targetGender;
  }

  return { ok: true, body };
}

// ---------------------------------------------------------------------------
// Quote & Submit Wrappers (Reuse shared WaveSpeed endpoints & helpers)
// ---------------------------------------------------------------------------

export async function quoteImageFaceSwap(
  input: { templateImageUrl: string; faceImageUrl: string; targetIndex?: number; targetGender?: FaceSwapTargetGender },
  deps: WaveSpeedDeps = {}
): Promise<ParsedQuote | { ok: false; code: 'MISSING_API_KEY' | 'NETWORK_ERROR' | 'INVALID_INPUT'; message: string }> {
  if (!isSafeHttpsUrl(input.templateImageUrl) || !isSafeHttpsUrl(input.faceImageUrl)) {
    return {
      ok: false,
      code: 'INVALID_INPUT',
      message: 'Both templateImageUrl and faceImageUrl must be valid https URLs before requesting a live quote.'
    };
  }
  const quoteInput: Record<string, unknown> = {
    image: input.templateImageUrl,
    face_image: input.faceImageUrl
  };
  if (input.targetIndex !== undefined) quoteInput.target_index = input.targetIndex;
  if (input.targetGender !== undefined) quoteInput.target_gender = input.targetGender;
  return await requestModelQuote(IMAGE_FACE_SWAP_MODEL_ID, quoteInput, deps);
}

export async function quoteCoupleImageFaceSwapTwoPass(
  input: {
    templateImageUrl: string;
    personAFaceUrl: string;
    personBFaceUrl: string;
    targetMapping: CoupleFaceTargetMapping;
  },
  deps: WaveSpeedDeps = {}
): Promise<
  | {
      ok: true;
      pass1: Extract<ParsedQuote, { ok: true }>;
      pass2Estimate: Extract<ParsedQuote, { ok: true }>;
      totalListUsd: number;
      totalDiscountedUsd: number;
      currency: string;
      note: string;
    }
  | { ok: false; code: string; message: string }
> {
  const mappingCheck = validateCoupleFaceTargetMapping(input.targetMapping);
  if (!mappingCheck.ok) return { ok: false, code: 'INVALID_FACE_TARGET_MAPPING', message: mappingCheck.message };

  const q1 = await quoteImageFaceSwap(
    {
      templateImageUrl: input.templateImageUrl,
      faceImageUrl: input.personAFaceUrl,
      targetIndex: mappingCheck.mapping.personA.targetIndex,
      targetGender: mappingCheck.mapping.personA.targetGender
    },
    deps
  );
  if (!q1.ok) return q1;

  // Pass 2 runs on Pass 1 output (same dimensions/class), so estimate Pass 2 using the live pricing API
  const q2 = await quoteImageFaceSwap(
    {
      templateImageUrl: input.templateImageUrl,
      faceImageUrl: input.personBFaceUrl,
      targetIndex: mappingCheck.mapping.personB.targetIndex,
      targetGender: mappingCheck.mapping.personB.targetGender
    },
    deps
  );
  if (!q2.ok) return q2;

  return {
    ok: true,
    pass1: q1,
    pass2Estimate: q2,
    totalListUsd: Number((q1.price + q2.price).toFixed(6)),
    totalDiscountedUsd: Number((q1.discountedPrice + q2.discountedPrice).toFixed(6)),
    currency: q1.currency || q2.currency || 'USD',
    note: 'Combined estimate of two sequential WaveSpeed Image Face Swap runs (Pass 1 Person A + Pass 2 Person B).'
  };
}

export function submitImageFaceSwap(
  input: ImageFaceSwapInput,
  deps: WaveSpeedDeps = {}
): Promise<WaveSpeedSubmitResult> {
  return submitPrediction(IMAGE_FACE_SWAP_MODEL_ID, buildImageFaceSwapRequest(input), deps);
}

// ---------------------------------------------------------------------------
// Media Resolution & Output Validation Helpers
// ---------------------------------------------------------------------------

async function defaultReadLocalMedia(
  ref: string,
  ownerUserId?: string
): Promise<{ bytes: Buffer; mimeType: string } | null> {
  const clean = (ref || '').trim();
  if (!clean) return null;
  if (clean.startsWith('data:')) {
    const commaIdx = clean.indexOf(',');
    if (commaIdx === -1) return null;
    const header = clean.slice(5, commaIdx);
    const mimeType = header.split(';')[0] || 'image/jpeg';
    const bytes = Buffer.from(clean.slice(commaIdx + 1), 'base64');
    return bytes.length > 0 ? { bytes, mimeType } : null;
  }
  const fileId = extractMediaFileIdFromRef(clean);
  if (fileId) {
    const filePath = mediaStorage.getFilePath(fileId);
    if (filePath) {
      const fs = await import('fs');
      const bytes = fs.readFileSync(filePath);
      const extHint = fileId.toLowerCase().endsWith('.png')
        ? 'image/png'
        : fileId.toLowerCase().endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
      return bytes.length > 0 ? { bytes, mimeType: extHint } : null;
    }
    const isSigned = clean.startsWith('/api/media/signed/');
    const streamRes = await mediaStorage.getAuthorizedObjectStream(fileId, ownerUserId, undefined, {
      trustedSignedToken: isSigned
    });
    if (streamRes.body) {
      const chunks: Buffer[] = [];
      if (typeof streamRes.body.transformToByteArray === 'function') {
        chunks.push(Buffer.from(await streamRes.body.transformToByteArray()));
      } else {
        for await (const c of streamRes.body) {
          chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        }
      }
      const bytes = Buffer.concat(chunks);
      return bytes.length > 0 ? { bytes, mimeType: streamRes.mimeType || 'image/jpeg' } : null;
    }
  }
  return null;
}

async function defaultDownloadImage(url: string, deps: WaveSpeedDeps): Promise<Buffer> {
  if (!isSafeHttpsUrl(url)) {
    throw new WaveSpeedFaceSwapError({
      code: 'INVALID_OUTPUT_URL',
      message: 'WaveSpeed output URL was not a safe https URL.'
    });
  }
  const outcome = await fetchWithTimeout(
    resolveFetch(deps),
    url,
    { method: 'GET' },
    deps.timeoutMs ?? 60_000
  );
  if (outcome.kind === 'network_error') {
    throw new WaveSpeedFaceSwapError({
      code: 'OUTPUT_DOWNLOAD_FAILED',
      message: outcome.timedOut ? 'Timed out downloading WaveSpeed output image.' : 'Network error downloading WaveSpeed output image.'
    });
  }
  if (!outcome.response.ok) {
    throw new WaveSpeedFaceSwapError({
      code: 'OUTPUT_DOWNLOAD_FAILED',
      message: `Failed to download WaveSpeed output image (HTTP ${outcome.response.status}).`
    });
  }
  const ab = await outcome.response.arrayBuffer();
  const buf = Buffer.from(ab);
  if (buf.length === 0) {
    throw new WaveSpeedFaceSwapError({
      code: 'EMPTY_OUTPUT',
      message: 'WaveSpeed returned an empty image output.'
    });
  }
  return buf;
}

function defaultSaveMedia(
  bytes: Buffer,
  folder: string,
  filename: string,
  ownerUserId?: string,
  isPublic = false
) {
  return mediaStorage.saveMedia(bytes, folder, filename, ownerUserId, isPublic);
}

async function resolveInputToWaveSpeedUrl(
  rawRef: string,
  label: string,
  deps: FaceSwapExecutionDeps,
  ownerUserId?: string
): Promise<{ httpsUrl: string; sha256?: string }> {
  const clean = (rawRef || '').trim();
  if (!clean) {
    throw new WaveSpeedFaceSwapError({
      code: 'MISSING_INPUT_MEDIA',
      message: `Missing required ${label} media.`
    });
  }

  const readLocal = deps.readLocalMediaFn ?? defaultReadLocalMedia;
  const uploadFn = deps.uploadMediaFn ?? uploadMediaToWaveSpeed;

  // Prefer reading local/data media first so we can hash & upload directly to WaveSpeed
  if (clean.startsWith('data:') || clean.startsWith('/api/media/') || !/^https?:\/\//i.test(clean)) {
    const local = await (deps.readLocalMediaFn ? readLocal(clean) : defaultReadLocalMedia(clean, ownerUserId));
    if (!local || local.bytes.length === 0) {
      throw new WaveSpeedFaceSwapError({
        code: 'MISSING_INPUT_MEDIA',
        message: `Could not read ${label} media bytes for WaveSpeed upload.`
      });
    }
    const detected = detectMediaFormatFromBuffer(local.bytes);
    const mimeType = detected?.mimeType || local.mimeType || 'image/jpeg';
    const ext = detected?.ext || (mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg');
    const upRes = await uploadFn(
      {
        kind: 'image',
        bytes: local.bytes,
        contentType: mimeType,
        originalFilename: `faceswap_input.${ext}`
      },
      deps
    );
    if (!upRes.ok) {
      throw new WaveSpeedFaceSwapError({
        code: 'WAVESPEED_UPLOAD_FAILED',
        message: `Failed to upload ${label} to WaveSpeed: ${sanitizeDiagnostic(upRes.message)}`
      });
    }
    return { httpsUrl: upRes.downloadUrl, sha256: sha256Hex(local.bytes) };
  }

  if (!isSafeHttpsUrl(clean)) {
    throw new WaveSpeedFaceSwapError({
      code: 'INVALID_INPUT_URL',
      message: `${label} URL must be a valid https URL or stored media reference.`
    });
  }

  return { httpsUrl: clean };
}

function extractFirstImageOutputUrl(outputs: unknown): string | null {
  if (!Array.isArray(outputs) || outputs.length === 0) return null;
  for (const item of outputs) {
    if (typeof item === 'string' && isSafeHttpsUrl(item)) return item;
    const rec = asRecord(item);
    if (rec && typeof rec.url === 'string' && isSafeHttpsUrl(rec.url)) return rec.url;
  }
  return null;
}

function resolveCoupleInputsFromParams(params: ImageFaceSwapParams): { personARef: string; personBRef: string } {
  const mediaList = Array.isArray(params.inputMedia) ? params.inputMedia : [];
  if (mediaList.length > 0) {
    const isPersonA = (m: { slotId?: string; role?: string }) =>
      m?.slotId === 'partner_1' ||
      m?.slotId === 'slot_1' ||
      m?.role === 'person_a' ||
      m?.role === 'CUSTOMER_SOURCE_PHOTO_PERSON_A';
    const isPersonB = (m: { slotId?: string; role?: string }) =>
      m?.slotId === 'partner_2' ||
      m?.slotId === 'slot_2' ||
      m?.role === 'person_b' ||
      m?.role === 'CUSTOMER_SOURCE_PHOTO_PERSON_B';

    const aItem = mediaList.find(isPersonA);
    const bItem = mediaList.find(isPersonB);
    const aUrl = (aItem?.media || aItem?.mediaUrl || '').trim();
    const bUrl = (bItem?.media || bItem?.mediaUrl || '').trim();
    if (aUrl && bUrl) {
      return { personARef: aUrl, personBRef: bUrl };
    }
    if (!aUrl || !bUrl) {
      throw new WaveSpeedFaceSwapError({
        code: 'INVALID_COUPLE_INPUTS',
        message: 'Couple Face Swap requires separate Person A and Person B customer face photos.'
      });
    }
  }

  const urls = Array.isArray(params.userImageUrls)
    ? params.userImageUrls.map((u) => (u || '').trim()).filter(Boolean)
    : [];
  if (urls.length < 2) {
    throw new WaveSpeedFaceSwapError({
      code: 'INVALID_COUPLE_INPUTS',
      message: 'Couple Face Swap requires both Person A and Person B customer face photos.'
    });
  }
  return { personARef: urls[0], personBRef: urls[1] };
}

function assertOutputNotUnchanged(
  outputBytes: Buffer,
  prohibitedHashes: Array<{ label: string; sha256?: string }>
): string {
  const outputSha = sha256Hex(outputBytes);
  // Only enforce exact hash equality for real images (> 256 bytes)
  if (outputBytes.length > 256) {
    for (const item of prohibitedHashes) {
      if (item.sha256 && outputSha === item.sha256) {
        throw new WaveSpeedFaceSwapError({
          code: item.label === 'customer' ? 'UNCHANGED_CUSTOMER_INPUT_OUTPUT' : 'UNCHANGED_REFERENCE_OUTPUT',
          message: `WaveSpeed returned an image identical to ${item.label} (unchanged SHA-256). Result rejected.`
        });
      }
    }
  }
  return outputSha;
}

function assertValidImageBytes(bytes: Buffer): { mimeType: string; ext: string } {
  const detected = detectMediaFormatFromBuffer(bytes);
  if (!detected || !detected.mimeType.startsWith('image/')) {
    throw new WaveSpeedFaceSwapError({
      code: 'INVALID_OUTPUT_FORMAT',
      message: 'WaveSpeed output did not contain valid image bytes.'
    });
  }
  return { mimeType: detected.mimeType, ext: detected.ext || 'jpg' };
}

async function runSinglePass(
  passIndex: 1 | 2,
  role: 'single' | 'person_a' | 'person_b',
  request: ImageFaceSwapInput,
  deps: FaceSwapExecutionDeps
): Promise<{ outputUrl: string; outputBytes: Buffer; predictionId: string; diag: FaceSwapStepDiagnostic }> {
  const passDeps: WaveSpeedDeps = {
    ...deps,
    preSendGuard: deps.preSendGuardForPass ? deps.preSendGuardForPass(passIndex) : deps.preSendGuard
  };

  const submitRes = await submitImageFaceSwap(request, passDeps);
  if (submitRes.status === 'SUBMISSION_UNKNOWN') {
    const diag: FaceSwapStepDiagnostic = {
      pass: passIndex,
      role,
      status: 'submission_unknown',
      errorCode: submitRes.reason,
      message: submitRes.message,
      requiresReconciliation: true,
      doNotAutoRetry: true
    };
    throw new WaveSpeedFaceSwapError({
      code: 'SUBMISSION_UNKNOWN',
      message: `Pass ${passIndex} (${role}) submission outcome is unknown. Do not auto-retry; reconcile first.`,
      requiresReconciliation: true,
      doNotAutoRetry: true,
      steps: [diag]
    });
  }
  if (submitRes.status === 'REJECTED') {
    const diag: FaceSwapStepDiagnostic = {
      pass: passIndex,
      role,
      status: 'failed',
      errorCode: submitRes.code,
      message: sanitizeDiagnostic(submitRes.message)
    };
    throw new WaveSpeedFaceSwapError({
      code: submitRes.code,
      message: `Pass ${passIndex} (${role}) rejected by WaveSpeed: ${sanitizeDiagnostic(submitRes.message)}`,
      steps: [diag]
    });
  }

  const waited = await waitForPrediction(
    { predictionId: submitRes.predictionId, resultUrl: submitRes.resultUrl },
    deps,
    deps.pollOptions
  );

  if (waited.state === 'poll_timeout') {
    const diag: FaceSwapStepDiagnostic = {
      pass: passIndex,
      role,
      status: 'poll_timeout',
      predictionId: submitRes.predictionId,
      targetIndex: request.targetIndex,
      targetGender: request.targetGender,
      errorCode: 'POLL_TIMEOUT',
      requiresReconciliation: true,
      doNotAutoRetry: true
    };
    throw new WaveSpeedFaceSwapError({
      code: 'SUBMISSION_UNKNOWN',
      message: `Pass ${passIndex} (${role}) polling timed out. Prediction may still finish; do not auto-retry.`,
      requiresReconciliation: true,
      doNotAutoRetry: true,
      steps: [diag]
    });
  }

  if (waited.state === 'failed' || waited.state === 'error') {
    const errText =
      waited.state === 'error'
        ? waited.message
        : waited.providerError || waited.reason || 'Prediction failed.';
    const diag: FaceSwapStepDiagnostic = {
      pass: passIndex,
      role,
      status: 'failed',
      predictionId: submitRes.predictionId,
      targetIndex: request.targetIndex,
      targetGender: request.targetGender,
      errorCode: waited.state === 'error' ? waited.code : waited.reason || 'PROVIDER_FAILED',
      message: sanitizeDiagnostic(errText)
    };
    throw new WaveSpeedFaceSwapError({
      code: 'WAVESPEED_FACE_SWAP_FAILED',
      message: `Pass ${passIndex} (${role}) failed: ${sanitizeDiagnostic(errText)}`,
      steps: [diag]
    });
  }

  if (waited.state !== 'completed') {
    const diag: FaceSwapStepDiagnostic = {
      pass: passIndex,
      role,
      status: 'poll_timeout',
      predictionId: submitRes.predictionId,
      targetIndex: request.targetIndex,
      targetGender: request.targetGender,
      errorCode: 'UNKNOWN_STATUS',
      requiresReconciliation: true,
      doNotAutoRetry: true
    };
    throw new WaveSpeedFaceSwapError({
      code: 'SUBMISSION_UNKNOWN',
      message: `Pass ${passIndex} (${role}) returned non-terminal status '${waited.state}'. Reconcile prediction before retrying.`,
      requiresReconciliation: true,
      doNotAutoRetry: true,
      steps: [diag]
    });
  }

  const outputUrl =
    (isSafeHttpsUrl(waited.primaryOutputUrl) ? waited.primaryOutputUrl : null) ||
    extractFirstImageOutputUrl(waited.outputUrls);
  if (!outputUrl) {
    const diag: FaceSwapStepDiagnostic = {
      pass: passIndex,
      role,
      status: 'failed',
      predictionId: submitRes.predictionId,
      errorCode: 'MISSING_OUTPUT_IMAGE',
      message: 'WaveSpeed completed without a valid https image output.'
    };
    throw new WaveSpeedFaceSwapError({
      code: 'MISSING_OUTPUT_IMAGE',
      message: `Pass ${passIndex} (${role}) completed without a valid output image URL.`,
      steps: [diag]
    });
  }

  const downloadFn = deps.downloadImageFn ?? defaultDownloadImage;
  const outputBytes = await downloadFn(outputUrl, deps);
  assertValidImageBytes(outputBytes);

  return {
    outputUrl,
    outputBytes,
    predictionId: submitRes.predictionId,
    diag: {
      pass: passIndex,
      role,
      status: 'completed',
      predictionId: submitRes.predictionId,
      targetIndex: request.targetIndex,
      targetGender: request.targetGender
    }
  };
}

// ---------------------------------------------------------------------------
// Public Execution Entry Points (Single & Couple Sequential Two-Pass)
// ---------------------------------------------------------------------------

export async function executeImageFaceSwap(
  params: ImageFaceSwapParams,
  deps: FaceSwapExecutionDeps = {}
): Promise<ProviderResult> {
  const startTime = Date.now();

  if (params.provider && params.provider.trim().toLowerCase() !== 'wavespeed') {
    throw new WaveSpeedFaceSwapError({
      code: 'PROVIDER_ROUTING_MISMATCH',
      message: `ImageFaceSwap requires provider 'wavespeed', received '${params.provider}'.`
    });
  }
  if (params.model && params.model.trim() !== IMAGE_FACE_SWAP_MODEL_ID) {
    throw new WaveSpeedFaceSwapError({
      code: 'PROVIDER_ROUTING_MISMATCH',
      message: `ImageFaceSwap requires model '${IMAGE_FACE_SWAP_MODEL_ID}', received '${params.model}'.`
    });
  }

  // Never allow sampleFaceThumbnail to act as the base template image
  if (
    params.sampleFaceThumbnailUrl &&
    params.templateImageUrl &&
    params.templateImageUrl.trim() === params.sampleFaceThumbnailUrl.trim()
  ) {
    throw new WaveSpeedFaceSwapError({
      code: 'INVALID_BASE_TEMPLATE_ROLE',
      message: 'sampleFaceThumbnail is display-only and cannot be used as the WaveSpeed Face Swap base image.'
    });
  }

  const outputFormat = params.outputFormat || 'jpeg';
  const saveFn = deps.saveMediaFn ?? defaultSaveMedia;

  if (params.isCouple) {
    return await executeCoupleImageFaceSwapTwoPass(params, deps, startTime, outputFormat, saveFn);
  }

  // Single-person execution
  const singleTargetCheck = validateSingleFaceTargetMapping(params.faceSwapTarget?.single, {
    requireExplicit: false
  });
  if (!singleTargetCheck.ok) {
    throw new WaveSpeedFaceSwapError({
      code: 'INVALID_FACE_TARGET_MAPPING',
      message: singleTargetCheck.message
    });
  }

  const customerRef = (params.userImageUrl || params.userImageUrls?.[0] || '').trim();
  if (!customerRef) {
    throw new WaveSpeedFaceSwapError({
      code: 'MISSING_INPUT_MEDIA',
      message: 'Customer face photo is required for WaveSpeed Image Face Swap.'
    });
  }

  const [baseResolved, customerResolved] = await Promise.all([
    resolveInputToWaveSpeedUrl(params.templateImageUrl, 'template base image', deps, params.ownerUserId),
    resolveInputToWaveSpeedUrl(customerRef, 'customer face photo', deps, params.ownerUserId)
  ]);

  const pass1 = await runSinglePass(
    1,
    'single',
    {
      templateImageUrl: baseResolved.httpsUrl,
      faceImageUrl: customerResolved.httpsUrl,
      targetIndex: singleTargetCheck.mapping.targetIndex,
      targetGender: singleTargetCheck.mapping.targetGender,
      outputFormat
    },
    deps
  );

  const outFormat = assertValidImageBytes(pass1.outputBytes);
  const outSha = assertOutputNotUnchanged(pass1.outputBytes, [
    { label: 'template reference', sha256: baseResolved.sha256 },
    { label: 'customer', sha256: customerResolved.sha256 }
  ]);

  const stored = await saveFn(
    pass1.outputBytes,
    'generation',
    `ws_faceswap_${Date.now()}.${outFormat.ext}`,
    params.ownerUserId,
    false
  );

  const elapsedMs = Date.now() - startTime;
  return {
    success: true,
    resultUrl: stored.publicUrl,
    provider: 'wavespeed',
    adapter: 'waveSpeedAvatarAdapter',
    model: IMAGE_FACE_SWAP_MODEL_ID,
    processingTimeMs: elapsedMs,
    diagnostics: {
      provider: 'wavespeed',
      adapter: 'waveSpeedAvatarAdapter',
      model: IMAGE_FACE_SWAP_MODEL_ID,
      workflow: 'PHOTO_FACE_SWAP',
      isCouple: false,
      providerStatus: 'completed',
      processingTimeMs: elapsedMs,
      output: {
        mimeType: stored.mimeType || outFormat.mimeType,
        sizeBytes: stored.sizeBytes || pass1.outputBytes.length,
        sha256Prefix: outSha.slice(0, 16)
      }
    },
    rawSanitizedResponse: {
      steps: [pass1.diag],
      targetIndex: singleTargetCheck.mapping.targetIndex,
      targetGender: singleTargetCheck.mapping.targetGender
    }
  };
}

async function executeCoupleImageFaceSwapTwoPass(
  params: ImageFaceSwapParams,
  deps: FaceSwapExecutionDeps,
  startTime: number,
  outputFormat: 'jpeg' | 'png' | 'webp',
  saveFn: NonNullable<FaceSwapExecutionDeps['saveMediaFn']>
): Promise<ProviderResult> {
  // 1. Validate separate Person A / Person B inputs and Admin-verified target mappings
  const { personARef, personBRef } = resolveCoupleInputsFromParams(params);
  const mappingCheck = validateCoupleFaceTargetMapping(params.faceSwapTarget?.couple);
  if (!mappingCheck.ok) {
    throw new WaveSpeedFaceSwapError({
      code: 'INVALID_FACE_TARGET_MAPPING',
      message: mappingCheck.message
    });
  }

  const { personA: targetA, personB: targetB } = mappingCheck.mapping;

  // 2. Upload/resolve original base template, Person A photo, and Person B photo independently
  const [baseResolved, personAResolved, personBResolved] = await Promise.all([
    resolveInputToWaveSpeedUrl(params.templateImageUrl, 'couple base template image', deps, params.ownerUserId),
    resolveInputToWaveSpeedUrl(personARef, 'Person A face photo', deps, params.ownerUserId),
    resolveInputToWaveSpeedUrl(personBRef, 'Person B face photo', deps, params.ownerUserId)
  ]);

  // 3. PASS 1 — Original Couple Base Template + Person A
  const pass1 = await runSinglePass(
    1,
    'person_a',
    {
      templateImageUrl: baseResolved.httpsUrl,
      faceImageUrl: personAResolved.httpsUrl,
      targetIndex: targetA.targetIndex,
      targetGender: targetA.targetGender,
      outputFormat
    },
    deps
  );

  const pass1Sha = sha256Hex(pass1.outputBytes);

  // 4. PASS 2 — Successful Pass 1 Output + Person B
  // Upload Pass 1 output bytes directly when uploadMediaFn or real WaveSpeed is available,
  // or reuse safe https URL if direct URL is returned and already hosted for inference.
  const uploadFn = deps.uploadMediaFn ?? uploadMediaToWaveSpeed;
  const pass1Format = assertValidImageBytes(pass1.outputBytes);
  let pass2BaseUrl = pass1.outputUrl;
  const pass1Upload = await uploadFn(
    {
      kind: 'image',
      bytes: pass1.outputBytes,
      contentType: pass1Format.mimeType,
      originalFilename: `faceswap_pass1.${pass1Format.ext || 'jpg'}`
    },
    deps
  );
  if (pass1Upload.ok) {
    pass2BaseUrl = pass1Upload.downloadUrl;
  } else if (!isSafeHttpsUrl(pass2BaseUrl)) {
    throw new WaveSpeedFaceSwapError({
      code: 'PARTIAL_COUPLE_FAILURE',
      message: `Couple Pass 1 succeeded, but preparing Pass 1 output for Pass 2 failed: ${sanitizeDiagnostic(pass1Upload.message)}`,
      partialFailure: true,
      steps: [
        pass1.diag,
        { pass: 2, role: 'person_b', status: 'failed', errorCode: 'PASS1_OUTPUT_UPLOAD_FAILED' }
      ]
    });
  }

  let pass2: Awaited<ReturnType<typeof runSinglePass>>;
  try {
    pass2 = await runSinglePass(
      2,
      'person_b',
      {
        templateImageUrl: pass2BaseUrl,
        faceImageUrl: personBResolved.httpsUrl,
        targetIndex: targetB.targetIndex,
        targetGender: targetB.targetGender,
        outputFormat
      },
      deps
    );
  } catch (err: any) {
    // NEVER return Pass 1 partial image as a completed Couple customer result
    if (err instanceof WaveSpeedFaceSwapError) {
      throw new WaveSpeedFaceSwapError({
        code: err.code === 'SUBMISSION_UNKNOWN' ? 'SUBMISSION_UNKNOWN' : 'PARTIAL_COUPLE_FAILURE',
        message: `Couple Pass 1 succeeded (prediction ${pass1.predictionId}), but Pass 2 (Person B) did not complete: ${err.message}`,
        requiresReconciliation: err.requiresReconciliation,
        doNotAutoRetry: err.doNotAutoRetry,
        partialFailure: true,
        steps: [pass1.diag, ...err.steps]
      });
    }
    throw new WaveSpeedFaceSwapError({
      code: 'PARTIAL_COUPLE_FAILURE',
      message: `Couple Pass 1 succeeded (prediction ${pass1.predictionId}), but Pass 2 (Person B) failed.`,
      partialFailure: true,
      steps: [
        pass1.diag,
        { pass: 2, role: 'person_b', status: 'failed', message: sanitizeDiagnostic(err?.message) }
      ]
    });
  }

  // 5. Validate final Pass 2 output and store in Private R2
  const finalFormat = assertValidImageBytes(pass2.outputBytes);
  const finalSha = assertOutputNotUnchanged(pass2.outputBytes, [
    { label: 'couple base template', sha256: baseResolved.sha256 },
    { label: 'Person A input', sha256: personAResolved.sha256 },
    { label: 'Person B input', sha256: personBResolved.sha256 },
    { label: 'Pass 1 intermediate image', sha256: pass1Sha }
  ]);

  const stored = await saveFn(
    pass2.outputBytes,
    'generation',
    `ws_couple_faceswap_${Date.now()}.${finalFormat.ext}`,
    params.ownerUserId,
    false
  );

  const elapsedMs = Date.now() - startTime;
  return {
    success: true,
    resultUrl: stored.publicUrl,
    provider: 'wavespeed',
    adapter: 'waveSpeedAvatarAdapter',
    model: IMAGE_FACE_SWAP_MODEL_ID,
    processingTimeMs: elapsedMs,
    diagnostics: {
      provider: 'wavespeed',
      adapter: 'waveSpeedAvatarAdapter',
      model: IMAGE_FACE_SWAP_MODEL_ID,
      workflow: 'PHOTO_FACE_SWAP',
      isCouple: true,
      providerStatus: 'completed',
      processingTimeMs: elapsedMs,
      output: {
        mimeType: stored.mimeType || finalFormat.mimeType,
        sizeBytes: stored.sizeBytes || pass2.outputBytes.length,
        sha256Prefix: finalSha.slice(0, 16)
      }
    },
    rawSanitizedResponse: {
      mode: 'couple_two_pass',
      steps: [pass1.diag, pass2.diag],
      personA: targetA,
      personB: targetB
    }
  };
}
