/**
 * WaveSpeed direct media upload helper (isolated).
 *
 * Official flow (https://wavespeed.ai/docs/upload-files-api, "direct upload"):
 *   1. POST https://api.wavespeed.ai/api/v3/media/uploads  (Bearer key)
 *        body: { filename, size, content_type? }
 *        -> data.upload.{method,url,headers,expires_at}, data.download_url, data.filename, data.size, data.type
 *   2. PUT the exact bytes to data.upload.url with ONLY data.upload.headers.
 *        Never send Authorization / API key to the signed URL. 2xx = success.
 *   3. Use data.download_url as the model input (usable immediately, retained ~7 days,
 *        intended only for WaveSpeed inference inputs, max 200 MB).
 *
 * Privacy / safety rules implemented:
 * - The customer's filename is NEVER sent; a random safe filename is used.
 * - The signed URL, download URL and API key are never logged and never placed in sanitized metadata.
 * - download_url is returned to the caller for immediate inference use only.
 *   It must NOT be persisted as customer media storage (use private R2 for that).
 * - No hostname is hardcoded for the storage URL; it must just be https without credentials.
 * - No automatic retries.
 */

import { randomUUID } from 'crypto';
import {
  WAVESPEED_API_BASE_URL,
  asRecord,
  fetchWithTimeout,
  isSafeHttpsUrl,
  readJsonObject,
  resolveApiKey,
  resolveFetch,
  sanitizeDiagnostic,
  type WaveSpeedDeps
} from './waveSpeedCommon.ts';

export const WAVESPEED_UPLOAD_ENDPOINT = `${WAVESPEED_API_BASE_URL}/api/v3/media/uploads`;
/** Official limit for direct upload: 200 MB. */
export const WAVESPEED_UPLOAD_MAX_BYTES = 209_715_200;
const DEFAULT_TIMEOUT_MS = 60_000;

export type WaveSpeedMediaKind = 'image' | 'audio' | 'video';

/**
 * WaveSpeed accepts common image/audio/video formats (the filename extension sets the file type).
 * This default is a deliberately NARROWER allowlist, chosen for the current customer workflows
 * (portrait photo, song/voice audio, source clip). It is CONFIGURABLE per call via `allowedTypes`.
 */
export const DEFAULT_ALLOWED_MEDIA_TYPES: Record<WaveSpeedMediaKind, Record<string, string[]>> = {
  image: { 'image/jpeg': ['jpg', 'jpeg'], 'image/png': ['png'], 'image/webp': ['webp'] },
  audio: {
    'audio/mpeg': ['mp3'],
    'audio/wav': ['wav'],
    'audio/x-wav': ['wav'],
    'audio/mp4': ['m4a', 'mp4'],
    'audio/x-m4a': ['m4a'],
    'audio/aac': ['aac'],
    'audio/ogg': ['ogg'],
    'audio/webm': ['webm']
  },
  video: { 'video/mp4': ['mp4'], 'video/quicktime': ['mov'], 'video/webm': ['webm'] }
};

export type UploadErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_MEDIA'
  | 'UNSUPPORTED_TYPE'
  | 'TOO_LARGE'
  | 'AUTH_INVALID'
  | 'AUTH_FORBIDDEN'
  | 'RATE_LIMITED'
  | 'PROVIDER_REJECTED'
  | 'PROVIDER_ERROR'
  | 'INVALID_TICKET'
  | 'UPLOAD_PUT_FAILED'
  | 'NETWORK_ERROR';

export interface WaveSpeedUploadInput {
  /** Already validated server-side bytes (ownership/consent checks belong to the Primary route). */
  bytes: Uint8Array;
  kind: WaveSpeedMediaKind;
  contentType: string;
  /** Used only to derive/verify the extension. Never sent to the provider. */
  originalFilename: string;
  allowedTypes?: Record<string, string[]>;
}

export interface SanitizedUploadMeta {
  mediaKind: WaveSpeedMediaKind;
  contentType: string;
  size: number;
  ticketExpiresAt?: string;
}

export type WaveSpeedUploadResult =
  | {
      ok: true;
      /** PRIVATE. Use immediately as a model input. Never log, never persist as customer media. */
      downloadUrl: string;
      mediaKind: WaveSpeedMediaKind;
      contentType: string;
      size: number;
      sanitized: SanitizedUploadMeta;
    }
  | {
      ok: false;
      code: UploadErrorCode;
      message: string;
      httpStatus?: number;
      /** True only means a NEW upload ticket may be tried manually later. The helper never retries by itself. */
      retryable: boolean;
    };

function fail(
  code: UploadErrorCode,
  message: string,
  retryable = false,
  httpStatus?: number
): WaveSpeedUploadResult {
  return { ok: false, code, message, retryable, ...(httpStatus ? { httpStatus } : {}) };
}

function extensionOf(filename: string): string {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(filename.trim());
  return match ? match[1].toLowerCase() : '';
}

/** Best-effort magic-byte check so a renamed/forged file is rejected before upload. */
export function sniffMatchesContentType(bytes: Uint8Array, contentType: string): boolean {
  const b = bytes;
  const ascii = (start: number, text: string) =>
    b.length >= start + text.length && [...text].every((ch, i) => b[start + i] === ch.charCodeAt(0));
  switch (contentType) {
    case 'image/jpeg':
      return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'image/png':
      return b.length > 8 && b[0] === 0x89 && ascii(1, 'PNG');
    case 'image/webp':
      return ascii(0, 'RIFF') && ascii(8, 'WEBP');
    case 'audio/wav':
    case 'audio/x-wav':
      return ascii(0, 'RIFF') && ascii(8, 'WAVE');
    case 'audio/mpeg':
      return ascii(0, 'ID3') || (b.length > 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case 'audio/aac':
      return b.length > 2 && b[0] === 0xff && (b[1] & 0xf0) === 0xf0;
    case 'audio/ogg':
      return ascii(0, 'OggS');
    case 'audio/webm':
    case 'video/webm':
      return b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    case 'audio/mp4':
    case 'audio/x-m4a':
    case 'video/mp4':
    case 'video/quicktime':
      return ascii(4, 'ftyp') || ascii(4, 'moov') || ascii(4, 'wide') || ascii(4, 'mdat');
    default:
      return false;
  }
}

function mapHttpFailure(status: number, secrets: string[]): WaveSpeedUploadResult {
  const label = sanitizeDiagnostic(`WaveSpeed upload ticket request failed with HTTP ${status}`, secrets);
  if (status === 400) return fail('PROVIDER_REJECTED', label, false, status);
  if (status === 401) return fail('AUTH_INVALID', label, false, status);
  if (status === 403) return fail('AUTH_FORBIDDEN', label, false, status);
  if (status === 413) return fail('TOO_LARGE', label, false, status);
  if (status === 429) return fail('RATE_LIMITED', label, true, status);
  if (status >= 500) return fail('PROVIDER_ERROR', label, true, status);
  return fail('PROVIDER_REJECTED', label, false, status);
}

export async function uploadMediaToWaveSpeed(
  input: WaveSpeedUploadInput,
  deps: WaveSpeedDeps = {}
): Promise<WaveSpeedUploadResult> {
  const apiKey = resolveApiKey(deps);
  if (!apiKey) {
    return fail('MISSING_API_KEY', 'WAVESPEED_API_KEY is not configured on the server.');
  }
  const secrets = [apiKey];
  const fetchImpl = resolveFetch(deps);
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // ---- Local validation (no network) ----
  const size = input.bytes?.byteLength ?? 0;
  if (size <= 0) return fail('INVALID_MEDIA', 'Media is empty.');
  if (size > WAVESPEED_UPLOAD_MAX_BYTES) return fail('TOO_LARGE', 'Media exceeds the 200 MB WaveSpeed upload limit.');

  const contentType = (input.contentType || '').trim().toLowerCase();
  const allowed = input.allowedTypes ?? DEFAULT_ALLOWED_MEDIA_TYPES[input.kind];
  const allowedExts = allowed?.[contentType];
  if (!allowedExts) {
    return fail('UNSUPPORTED_TYPE', `Content type is not allowed for ${input.kind} uploads.`);
  }
  const ext = extensionOf(input.originalFilename || '');
  if (!ext || !allowedExts.includes(ext)) {
    return fail('INVALID_MEDIA', 'File extension does not match the declared content type.');
  }
  if (!sniffMatchesContentType(input.bytes, contentType)) {
    return fail('INVALID_MEDIA', 'File contents do not match the declared content type.');
  }

  // Random provider-side filename: never leak the customer's filename.
  const providerFilename = `avatar-${randomUUID()}.${ext}`;

  // ---- Step 1: upload ticket ----
  const ticketOutcome = await fetchWithTimeout(
    fetchImpl,
    WAVESPEED_UPLOAD_ENDPOINT,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename: providerFilename, size, content_type: contentType })
    },
    timeoutMs
  );
  if (ticketOutcome.kind === 'network_error') {
    return fail('NETWORK_ERROR', ticketOutcome.timedOut ? 'Upload ticket request timed out.' : 'Upload ticket request failed.', true);
  }
  const ticketResponse = ticketOutcome.response;
  if (!ticketResponse.ok) return mapHttpFailure(ticketResponse.status, secrets);

  const ticketBody = await readJsonObject(ticketResponse);
  const data = asRecord(ticketBody?.data);
  const upload = asRecord(data?.upload);
  const uploadHeaders = asRecord(upload?.headers) ?? {};
  const method = typeof upload?.method === 'string' ? upload.method.toUpperCase() : '';
  const bodyCode = ticketBody?.code;
  if (
    !data ||
    !upload ||
    (typeof bodyCode === 'number' && bodyCode !== 200) ||
    method !== 'PUT' ||
    !isSafeHttpsUrl(upload.url) ||
    !isSafeHttpsUrl(data.download_url) ||
    (typeof data.size === 'number' && data.size !== size)
  ) {
    return fail('INVALID_TICKET', 'WaveSpeed returned an unexpected upload ticket.');
  }

  // Headers exactly as returned by the ticket; Authorization is stripped defensively.
  const putHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(uploadHeaders)) {
    if (typeof value !== 'string') continue;
    if (name.toLowerCase() === 'authorization') continue;
    putHeaders[name] = value;
  }

  // ---- Step 2: signed PUT with the exact bytes (NO Authorization header) ----
  const putOutcome = await fetchWithTimeout(
    fetchImpl,
    upload.url as string,
    { method: 'PUT', headers: putHeaders, body: input.bytes as unknown as BodyInit },
    timeoutMs
  );
  if (putOutcome.kind === 'network_error') {
    return fail('NETWORK_ERROR', putOutcome.timedOut ? 'Signed upload timed out.' : 'Signed upload failed.', true);
  }
  if (putOutcome.response.status < 200 || putOutcome.response.status > 299) {
    return fail(
      'UPLOAD_PUT_FAILED',
      sanitizeDiagnostic(`Signed upload failed with HTTP ${putOutcome.response.status}`, secrets),
      putOutcome.response.status >= 500,
      putOutcome.response.status
    );
  }

  const expiresAt = typeof upload.expires_at === 'string' ? upload.expires_at : undefined;
  return {
    ok: true,
    downloadUrl: data.download_url as string,
    mediaKind: input.kind,
    contentType,
    size,
    sanitized: {
      mediaKind: input.kind,
      contentType,
      size,
      ...(expiresAt ? { ticketExpiresAt: expiresAt } : {})
    }
  };
}
