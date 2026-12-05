/**
 * Production Video Trimmer & Validator Service.
 * 
 * Uses system FFmpeg & FFprobe to physically trim videos:
 * - Validates input video duration (rejects < 4.0 seconds)
 * - Physically trims source video to user-selected duration (4 - 15 seconds)
 * - Verifies output duration with FFprobe to ensure provider input duration matches billing
 * - Produces actual trimmed MP4 file for Higgsfield Genjutsu input
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import { exec } from 'child_process';
import { promisify } from 'util';
import { Readable } from 'stream';
import { mediaStorage, verifySignedMediaToken } from '../storage/mediaStorage.ts';

const execAsync = promisify(exec);
const TEMP_DIR = path.resolve(process.cwd(), '.data', 'temp_trim');
const UPLOADS_DIR = path.resolve(process.cwd(), '.data', 'uploads');
const MAX_REMOTE_VIDEO_BYTES = 150 * 1024 * 1024;
export const MAX_FACESWAP_VIDEO_BYTES = 25 * 1024 * 1024;

export interface VideoTrimResult {
  trimmedFilePath: string;
  originalDurationSeconds: number;
  trimmedDurationSeconds: number;
  billableDurationSeconds: number;
  startSeconds?: number;
  endSeconds?: number;
  startFrame?: number;
  endFrame?: number;
  fps?: number;
}

export interface VideoStreamInfo {
  durationSeconds: number;
  fps: number;
  totalFrames: number;
  hasAudio: boolean;
}

export interface VideoNormalizationResult {
  buffer: Buffer;
  transcoded: boolean;
  originalCodec: string;
}

export function isPrivateOrReservedIp(ipRaw: string): boolean {
  const clean = String(ipRaw || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return true;
  const zoneIdx = clean.indexOf('%');
  const ip = zoneIdx !== -1 ? clean.slice(0, zoneIdx) : clean;

  if (ip.startsWith('::ffff:')) {
    const mappedV4 = ip.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) {
      return isPrivateOrReservedIp(mappedV4);
    }
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local + GCP/AWS metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true;
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true; // unspecified / loopback
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true; // unique local fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true; // link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true; // multicast
    return false;
  }

  return true;
}

function getTrustedStudioAppHosts(extraHosts?: string[]): Set<string> {
  const hosts = new Set<string>([
    'ai-prime-studio.ai.studio',
    'ai-prime-studio-photo-video.ai.studio'
  ]);
  for (const envUrl of [process.env.PUBLIC_APP_URL, process.env.APP_URL, process.env.PROD_SERVER_URL]) {
    if (envUrl && envUrl.trim()) {
      try {
        hosts.add(new URL(envUrl.trim()).hostname.toLowerCase());
      } catch {}
    }
  }
  for (const h of extraHosts || []) {
    if (h && h.trim()) hosts.add(h.trim().toLowerCase());
  }
  return hosts;
}

function isTrustedStudioOrigin(parsedUrl: URL, extraHosts?: string[]): boolean {
  if (parsedUrl.protocol !== 'https:') return false;
  const host = parsedUrl.hostname.toLowerCase();
  if (getTrustedStudioAppHosts(extraHosts).has(host)) return true;
  if (host.endsWith('.run.app') || host.endsWith('.ai.studio')) return true;
  return false;
}

function normalizeR2AccountOrigin(): string | null {
  const rawAcc = (process.env.R2_ACCOUNT_ID || '').trim();
  if (!rawAcc) return null;
  if (rawAcc.startsWith('https://')) {
    try {
      return new URL(rawAcc).origin.toLowerCase();
    } catch {
      return null;
    }
  }
  if (/^[a-z0-9-]+$/i.test(rawAcc)) {
    return `https://${rawAcc.toLowerCase()}.r2.cloudflarestorage.com`;
  }
  return null;
}

function extractOwnR2BucketObjectKey(parsedUrl: URL): string | null {
  const bucket = (process.env.R2_BUCKET_NAME || '').trim();
  const accountOrigin = normalizeR2AccountOrigin();
  if (!bucket || !accountOrigin) return null;
  const host = parsedUrl.hostname.toLowerCase();
  const expectedHost = new URL(accountOrigin).hostname.toLowerCase();
  if (host === expectedHost) {
    const cleanPath = parsedUrl.pathname.replace(/^\/+/, '');
    if (cleanPath.startsWith(`${bucket}/`)) {
      return cleanPath.slice(bucket.length + 1) || null;
    }
  }
  if (host === `${bucket.toLowerCase()}.${expectedHost}`) {
    return parsedUrl.pathname.replace(/^\/+/, '') || null;
  }
  return null;
}

export async function validateRemoteVideoUrl(
  rawUrl: string,
  options?: {
    strictR2Only?: boolean;
    dnsLookup?: (hostname: string) => Promise<Array<{ address: string }>>;
  }
): Promise<{
  allowed: boolean;
  reason?: string;
  parsedUrl?: URL;
  ownR2ObjectKey?: string;
}> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { allowed: false, reason: 'Invalid remote video URL syntax.' };
  }

  if (parsed.protocol !== 'https:') {
    return { allowed: false, reason: 'Remote video URL must use HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { allowed: false, reason: 'Remote video URL must not contain embedded credentials.' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { allowed: false, reason: 'Remote video URL must use standard HTTPS port 443.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { allowed: false, reason: 'Blocked private or local hostname in remote video URL.' };
  }
  if (net.isIP(hostname) !== 0) {
    return { allowed: false, reason: 'Direct IP addresses are not permitted in remote video URLs.' };
  }

  const strictR2Only = options?.strictR2Only !== false;
  const ownR2Key = extractOwnR2BucketObjectKey(parsed);

  if (strictR2Only) {
    const r2PublicBase = (process.env.R2_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
    let matchesConfiguredR2Public = false;
    if (r2PublicBase) {
      try {
        const baseParsed = new URL(r2PublicBase);
        if (baseParsed.protocol === 'https:' && parsed.origin.toLowerCase() === baseParsed.origin.toLowerCase()) {
          const basePathPrefix = baseParsed.pathname.replace(/\/+$/, '');
          matchesConfiguredR2Public =
            !basePathPrefix ||
            parsed.pathname === basePathPrefix ||
            parsed.pathname.startsWith(`${basePathPrefix}/`);
        }
      } catch {}
    }

    if (!matchesConfiguredR2Public && !ownR2Key) {
      return {
        allowed: false,
        reason:
          'SECURITY_POLICY: Only internal /api/media/* storage paths and configured Cloudflare R2 URLs are permitted for video processing.'
      };
    }
  }

  // DNS resolution SSRF defense (blocks DNS rebinding / split-horizon private or metadata IPs)
  const lookupFn =
    options?.dnsLookup ||
    ((host: string) => dns.lookup(host, { all: true }));
  let records: Array<{ address: string }>;
  try {
    records = await lookupFn(hostname);
  } catch {
    return { allowed: false, reason: 'Failed to resolve remote video hostname via DNS.' };
  }
  if (!records || records.length === 0) {
    return { allowed: false, reason: 'Remote video hostname resolved to zero IP addresses.' };
  }
  for (const rec of records) {
    if (isPrivateOrReservedIp(rec.address)) {
      return {
        allowed: false,
        reason: `SECURITY_BLOCKED_SSRF: Remote video host resolved to private or reserved IP address.`
      };
    }
  }

  return {
    allowed: true,
    parsedUrl: parsed,
    ownR2ObjectKey: ownR2Key || undefined
  };
}

function isAllowedVideoContentType(contentTypeHeader: string | null): boolean {
  if (!contentTypeHeader) return true; // Some signed/R2 responses omit Content-Type; FFprobe validates container below
  const mime = contentTypeHeader.split(';')[0].trim().toLowerCase();
  if (!mime) return true;
  if (mime.startsWith('video/')) return true;
  if (mime === 'application/octet-stream' || mime === 'binary/octet-stream') return true;
  return false;
}

export async function safeFetchAllowedVideoBuffer(
  rawUrl: string,
  options?: {
    strictR2Only?: boolean;
    maxBytes?: number;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
    dnsLookup?: (hostname: string) => Promise<Array<{ address: string }>>;
  }
): Promise<Buffer> {
  const validation = await validateRemoteVideoUrl(rawUrl, {
    strictR2Only: options?.strictR2Only ?? true,
    dnsLookup: options?.dnsLookup
  });
  if (!validation.allowed) {
    throw new Error(validation.reason || 'Remote video URL rejected by security policy.');
  }

  const maxBytes = options?.maxBytes ?? MAX_REMOTE_VIDEO_BYTES;
  const fetchFn = options?.fetchImpl || fetch;

  const res = await fetchFn(rawUrl.trim(), {
    redirect: 'error',
    signal: AbortSignal.timeout(options?.timeoutMs ?? 30000)
  });

  if (res.status >= 300 && res.status < 400) {
    throw new Error(`SECURITY_BLOCKED_REDIRECT: HTTP redirects are not permitted for remote video URLs (HTTP ${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch remote source video (HTTP ${res.status}).`);
  }

  const contentType = res.headers.get('content-type');
  if (!isAllowedVideoContentType(contentType)) {
    throw new Error(`SECURITY_INVALID_MIME: Unsupported remote media Content-Type '${contentType}'.`);
  }

  const contentLen = Number(res.headers.get('content-length') || '0');
  if (contentLen > maxBytes) {
    throw new Error(`Remote source video exceeds maximum supported size (${Math.round(maxBytes / (1024 * 1024))}MB).`);
  }

  const buf = await readStreamToBuffer(res.body, maxBytes);
  if (buf.length === 0) {
    throw new Error('Remote source video returned empty payload.');
  }
  if (buf.length > maxBytes) {
    throw new Error(`Remote source video exceeds maximum supported size (${Math.round(maxBytes / (1024 * 1024))}MB).`);
  }
  return buf;
}

async function readStreamToBuffer(body: any, maxBytes = MAX_REMOTE_VIDEO_BYTES): Promise<Buffer> {
  if (!body) throw new Error('Empty media stream body.');
  if (Buffer.isBuffer(body)) {
    if (body.length > maxBytes) {
      throw new Error(`Remote source video exceeds maximum supported size (${Math.round(maxBytes / (1024 * 1024))}MB).`);
    }
    return body;
  }
  if (typeof body.transformToByteArray === 'function' && typeof body.getReader !== 'function' && typeof body.pipe !== 'function') {
    const arr = await body.transformToByteArray();
    const buf = Buffer.from(arr);
    if (buf.length > maxBytes) {
      throw new Error(`Remote source video exceeds maximum supported size (${Math.round(maxBytes / (1024 * 1024))}MB).`);
    }
    return buf;
  }
  const nodeStream: Readable =
    typeof body.pipe === 'function'
      ? body
      : typeof body.getReader === 'function' && typeof Readable.fromWeb === 'function'
      ? Readable.fromWeb(body)
      : (() => {
          throw new Error('Unsupported stream body type');
        })();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of nodeStream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        if (typeof (nodeStream as any).destroy === 'function') {
          (nodeStream as any).destroy();
        }
        throw new Error(`Remote source video exceeds maximum supported size (${Math.round(maxBytes / (1024 * 1024))}MB).`);
      }
      chunks.push(buf);
    }
  } catch (err) {
    if (typeof (nodeStream as any).destroy === 'function') {
      (nodeStream as any).destroy();
    }
    throw err;
  }
  return Buffer.concat(chunks);
}

export class VideoTrimmerService {
  constructor() {
    if (!fs.existsSync(TEMP_DIR)) {
      fs.mkdirSync(TEMP_DIR, { recursive: true });
    }
  }

  /**
   * Resolves a Buffer, Base64 Data URL, local file path, internal /api/media/... path,
   * /api/media/signed/:token, or verified Cloudflare R2 HTTPS URL into a readable local file path.
   */
  private async resolveSourceToTempPath(
    inputPathOrBuffer: string | Buffer,
    options?: { ownerUserId?: string; trustedAppHosts?: string[] }
  ): Promise<{ sourcePath: string; shouldCleanupSource: boolean }> {
    if (Buffer.isBuffer(inputPathOrBuffer)) {
      const sourcePath = path.join(TEMP_DIR, `src_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp4`);
      fs.writeFileSync(sourcePath, inputPathOrBuffer);
      return { sourcePath, shouldCleanupSource: true };
    }

    if (typeof inputPathOrBuffer !== 'string' || !inputPathOrBuffer.trim()) {
      throw new Error('Missing video input source.');
    }

    const trimmedInput = inputPathOrBuffer.trim();

    if (trimmedInput.startsWith('data:')) {
      const matches = trimmedInput.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
      const b64Data = matches ? matches[2] : trimmedInput.replace(/^data:.*?;base64,/, '');
      const sourcePath = path.join(TEMP_DIR, `src_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp4`);
      fs.writeFileSync(sourcePath, Buffer.from(b64Data, 'base64'));
      return { sourcePath, shouldCleanupSource: true };
    }

    if (fs.existsSync(trimmedInput)) {
      return { sourcePath: trimmedInput, shouldCleanupSource: false };
    }

    // Extract internal /api/media/signed/:token or /api/media/:fileId ONLY if bare path or trusted studio origin
    let apiMediaPath = trimmedInput;
    if (/^https?:\/\//i.test(trimmedInput)) {
      try {
        const parsed = new URL(trimmedInput);
        if (parsed.pathname.startsWith('/api/media/') && isTrustedStudioOrigin(parsed, options?.trustedAppHosts)) {
          apiMediaPath = parsed.pathname;
        }
      } catch {
        // Handled by strict URL validator below
      }
    }

    if (apiMediaPath.startsWith('/api/media/signed/')) {
      const token = apiMediaPath.replace('/api/media/signed/', '').split('?')[0];
      const verification = verifySignedMediaToken(token);
      if (!verification.valid || !verification.fileName) {
        throw new Error(verification.error || 'Signed media URL is invalid or expired.');
      }
      const fileId = path.basename(verification.fileName);
      const localUpload = path.join(UPLOADS_DIR, fileId);
      if (fs.existsSync(localUpload)) {
        return { sourcePath: localUpload, shouldCleanupSource: false };
      }
      const streamRes = await mediaStorage.getAuthorizedObjectStream(fileId, undefined);
      if (streamRes.error || !streamRes.body) {
        throw new Error(streamRes.error || `Failed to retrieve signed media '${fileId}' from storage.`);
      }
      const buf = await readStreamToBuffer(streamRes.body);
      if (buf.length === 0) throw new Error(`Retrieved media '${fileId}' is empty.`);
      const sourcePath = path.join(TEMP_DIR, `src_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp4`);
      fs.writeFileSync(sourcePath, buf);
      return { sourcePath, shouldCleanupSource: true };
    }

    if (apiMediaPath.startsWith('/api/media/')) {
      const fileId = path.basename(apiMediaPath.split('?')[0]);
      const meta = await mediaStorage.getMetadata(fileId);
      if (meta && !meta.isPublic && meta.ownerUserId && options?.ownerUserId !== meta.ownerUserId) {
        throw new Error('Unauthorized: Private video source belongs to another user.');
      }
      const localUpload = path.join(UPLOADS_DIR, fileId);
      if (fs.existsSync(localUpload)) {
        return { sourcePath: localUpload, shouldCleanupSource: false };
      }
      const streamRes = await mediaStorage.getAuthorizedObjectStream(fileId, options?.ownerUserId);
      if (streamRes.error || !streamRes.body) {
        throw new Error(streamRes.error || `Failed to retrieve media '${fileId}' from storage.`);
      }
      const buf = await readStreamToBuffer(streamRes.body);
      if (buf.length === 0) throw new Error(`Retrieved media '${fileId}' is empty.`);
      const sourcePath = path.join(TEMP_DIR, `src_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp4`);
      fs.writeFileSync(sourcePath, buf);
      return { sourcePath, shouldCleanupSource: true };
    }

    if (/^https?:\/\//i.test(trimmedInput)) {
      const validation = await validateRemoteVideoUrl(trimmedInput, { strictR2Only: true });
      if (!validation.allowed) {
        throw new Error(validation.reason || 'Remote video URL rejected.');
      }

      // If URL points directly to our own R2 bucket S3 endpoint and R2_PUBLIC_BASE_URL is unset, try authorized R2 object read first
      if (validation.ownR2ObjectKey) {
        const fileId = path.basename(validation.ownR2ObjectKey);
        const streamRes = await mediaStorage.getAuthorizedObjectStream(fileId, options?.ownerUserId);
        if (!streamRes.error && streamRes.body) {
          const r2Buf = await readStreamToBuffer(streamRes.body);
          if (r2Buf.length > 0) {
            const sourcePath = path.join(TEMP_DIR, `src_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp4`);
            fs.writeFileSync(sourcePath, r2Buf);
            return { sourcePath, shouldCleanupSource: true };
          }
        }
      }

      const buf = await safeFetchAllowedVideoBuffer(trimmedInput, { strictR2Only: true });
      const sourcePath = path.join(TEMP_DIR, `src_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp4`);
      fs.writeFileSync(sourcePath, buf);
      return { sourcePath, shouldCleanupSource: true };
    }

    throw new Error(`Video file does not exist: ${trimmedInput}`);
  }

  /**
   * Probes video duration using ffprobe (supports local files, /api/media paths, signed URLs, and remote HTTP(S) URLs).
   */
  async probeDuration(videoPathOrUrl: string, options?: { ownerUserId?: string }): Promise<number> {
    const { sourcePath, shouldCleanupSource } = await this.resolveSourceToTempPath(videoPathOrUrl, options);

    try {
      const { stdout } = await execAsync(
        `ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${sourcePath}"`,
        { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
      );
      const parsed = parseFloat(stdout.trim());
      if (isNaN(parsed) || parsed <= 0) {
        throw new Error('Could not parse valid video duration.');
      }
      return parsed;
    } catch (err: any) {
      throw new Error(`FFprobe failed to inspect video: ${err.message}`);
    } finally {
      if (shouldCleanupSource && fs.existsSync(sourcePath)) {
        try {
          fs.unlinkSync(sourcePath);
        } catch {}
      }
    }
  }

  /**
   * Probes primary video stream codec and pixel format.
   */
  async probeVideoCodec(videoPath: string): Promise<{ codec: string; pixFmt: string }> {
    const { stdout } = await execAsync(
      `ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,pix_fmt -of default=noprint_wrappers=1:nokey=1 "${videoPath}"`,
      { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
    );
    const lines = stdout
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return {
      codec: (lines[0] || 'unknown').toLowerCase(),
      pixFmt: (lines[1] || 'unknown').toLowerCase()
    };
  }

  /**
   * Normalizes future administrative video uploads (e.g. HEVC/H.265 -> H.264 yuv420p +faststart)
   * so browsers/Android WebViews can decode previews reliably without touching existing R2 assets.
   */
  async normalizeVideoBufferForBrowser(inputBuffer: Buffer, sourceExt: string = '.mp4'): Promise<VideoNormalizationResult> {
    const cleanExt = sourceExt && sourceExt.startsWith('.') ? sourceExt.replace(/[^a-zA-Z0-9.]/g, '') : '.mp4';
    const srcPath = path.join(TEMP_DIR, `norm_src_${Date.now()}_${crypto.randomBytes(3).toString('hex')}${cleanExt}`);
    const outPath = path.join(TEMP_DIR, `norm_out_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp4`);
    try {
      fs.writeFileSync(srcPath, inputBuffer);
      const { codec, pixFmt } = await this.probeVideoCodec(srcPath);
      const isBrowserStandardH264 = codec === 'h264' && pixFmt === 'yuv420p';
      if (isBrowserStandardH264 && cleanExt === '.mp4') {
        return { buffer: inputBuffer, transcoded: false, originalCodec: codec };
      }
      await execAsync(
        `ffmpeg -y -i "${srcPath}" -c:v libx264 -preset veryfast -crf 22 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart "${outPath}"`,
        { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
      );
      if (!fs.existsSync(outPath)) {
        return { buffer: inputBuffer, transcoded: false, originalCodec: codec };
      }
      const normalized = fs.readFileSync(outPath);
      return {
        buffer: normalized.length > 0 ? normalized : inputBuffer,
        transcoded: normalized.length > 0,
        originalCodec: codec
      };
    } catch (err: any) {
      console.warn('[VideoNormalization Note]: Keeping original buffer after check/transcode notice:', err?.message || err);
      return { buffer: inputBuffer, transcoded: false, originalCodec: 'unknown' };
    } finally {
      for (const p of [srcPath, outPath]) {
        if (fs.existsSync(p)) {
          try {
            fs.unlinkSync(p);
          } catch {}
        }
      }
    }
  }

  /**
   * Physically prepares/trims video using ffmpeg up to targetSeconds (4 - 15 seconds).
   */
  async trimVideo(
    inputPathOrBuffer: string | Buffer,
    targetSeconds: number = 15,
    options?: { ownerUserId?: string }
  ): Promise<VideoTrimResult> {
    const { sourcePath, shouldCleanupSource } = await this.resolveSourceToTempPath(inputPathOrBuffer, options);

    try {
      // 1. Validate original duration
      const originalDuration = await this.probeDuration(sourcePath);
      if (originalDuration < 3.8) {
        throw new Error(`Uploaded video duration is ${originalDuration.toFixed(1)}s. Minimum allowed duration is 4.0 seconds.`);
      }

      // 2. Clamp target duration strictly between 4 and 15 seconds (never exceeding originalDuration)
      const clampedTarget = Math.max(4, Math.min(15, Math.min(originalDuration, targetSeconds)));

      // 3. Physically trim video with FFmpeg (universal H.264 + yuv420p + faststart)
      const outFileName = `trim_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`;
      const outputPath = path.join(TEMP_DIR, outFileName);

      const ffmpegCmd = `ffmpeg -y -ss 0 -i "${sourcePath}" -t ${clampedTarget} -c:v libx264 -preset veryfast -crf 22 -pix_fmt yuv420p -c:a aac -b:a 128k -avoid_negative_ts 1 -movflags +faststart "${outputPath}"`;
      await execAsync(ffmpegCmd, { timeout: 60000, maxBuffer: 10 * 1024 * 1024 });

      if (!fs.existsSync(outputPath)) {
        throw new Error('FFmpeg completed but output trimmed file was not generated.');
      }

      // 4. Measure actual trimmed file duration
      const actualDuration = await this.probeDuration(outputPath);
      const billableDuration = Math.max(4, Math.min(15, Math.ceil(actualDuration)));

      return {
        trimmedFilePath: outputPath,
        originalDurationSeconds: Number(originalDuration.toFixed(2)),
        trimmedDurationSeconds: Number(actualDuration.toFixed(2)),
        billableDurationSeconds: billableDuration
      };
    } finally {
      if (shouldCleanupSource && fs.existsSync(sourcePath)) {
        try {
          fs.unlinkSync(sourcePath);
        } catch {
          // Ignored
        }
      }
    }
  }

  private parseFrameRate(rawRate: string | undefined): number {
    const clean = String(rawRate || '').trim();
    if (!clean) return 30;
    if (clean.includes('/')) {
      const [numStr, denStr] = clean.split('/');
      const num = Number(numStr);
      const den = Number(denStr);
      if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) {
        const computed = num / den;
        if (computed >= 5 && computed <= 120) return Number(computed.toFixed(4));
      }
      return 30;
    }
    const parsed = Number(clean);
    return Number.isFinite(parsed) && parsed >= 5 && parsed <= 120 ? Number(parsed.toFixed(4)) : 30;
  }

  /**
   * Probes duration, stream FPS, estimated total frames, and audio presence via FFprobe.
   */
  async probeVideoStreamInfo(
    videoPathOrUrl: string,
    options?: { ownerUserId?: string }
  ): Promise<VideoStreamInfo> {
    const { sourcePath, shouldCleanupSource } = await this.resolveSourceToTempPath(videoPathOrUrl, options);
    try {
      const [formatRes, videoStreamRes, audioStreamRes] = await Promise.all([
        execAsync(
          `ffprobe -v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 "${sourcePath}"`,
          { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
        ),
        execAsync(
          `ffprobe -v error -select_streams v:0 -show_entries stream=r_frame_rate,avg_frame_rate,nb_frames -of default=noprint_wrappers=1 "${sourcePath}"`,
          { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
        ),
        execAsync(
          `ffprobe -v error -select_streams a:0 -show_entries stream=codec_type -of default=noprint_wrappers=1:nokey=1 "${sourcePath}"`,
          { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
        ).catch(() => ({ stdout: '' }))
      ]);

      const durationSeconds = parseFloat(formatRes.stdout.trim());
      if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        throw new Error('Could not parse valid video duration.');
      }

      const streamMeta: Record<string, string> = {};
      for (const line of videoStreamRes.stdout.split(/\r?\n/)) {
        const eqIdx = line.indexOf('=');
        if (eqIdx > 0) {
          streamMeta[line.slice(0, eqIdx).trim()] = line.slice(eqIdx + 1).trim();
        }
      }
      const fps = this.parseFrameRate(streamMeta.avg_frame_rate || streamMeta.r_frame_rate);
      const parsedNb = Number(streamMeta.nb_frames);
      const totalFrames =
        Number.isFinite(parsedNb) && parsedNb > 0
          ? parsedNb
          : Math.max(1, Math.round(durationSeconds * fps));
      const hasAudio = audioStreamRes.stdout.trim().toLowerCase().includes('audio');

      return {
        durationSeconds,
        fps,
        totalFrames,
        hasAudio
      };
    } finally {
      if (shouldCleanupSource && fs.existsSync(sourcePath)) {
        try {
          fs.unlinkSync(sourcePath);
        } catch {}
      }
    }
  }

  private async runFrameTrimOnResolvedSource(params: {
    sourcePath: string;
    streamInfo: VideoStreamInfo;
    startSeconds: number;
    endSeconds: number;
    startFrame: number;
    endFrame: number;
    maxSegmentSeconds?: number;
  }): Promise<VideoTrimResult> {
    const { sourcePath, streamInfo, startSeconds, endSeconds, startFrame, endFrame } = params;
    const outFileName = `trim_fa_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`;
    const outputPath = path.join(TEMP_DIR, outFileName);
    const tStart = Math.max(0, startSeconds).toFixed(4);
    const tEnd = Math.max(startSeconds + 0.1, endSeconds).toFixed(4);

    let ffmpegCmd: string;
    if (streamInfo.hasAudio) {
      ffmpegCmd =
        `ffmpeg -y -i "${sourcePath}" ` +
        `-filter_complex "[0:v]trim=start_frame=${startFrame}:end_frame=${endFrame},setpts=PTS-STARTPTS[v];` +
        `[0:a]atrim=start=${tStart}:end=${tEnd},asetpts=PTS-STARTPTS[a]" ` +
        `-map "[v]" -map "[a]" -c:v libx264 -preset veryfast -crf 22 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart "${outputPath}"`;
    } else {
      ffmpegCmd =
        `ffmpeg -y -i "${sourcePath}" ` +
        `-vf "trim=start_frame=${startFrame}:end_frame=${endFrame},setpts=PTS-STARTPTS" ` +
        `-an -c:v libx264 -preset veryfast -crf 22 -pix_fmt yuv420p -movflags +faststart "${outputPath}"`;
    }

    await execAsync(ffmpegCmd, { timeout: 90000, maxBuffer: 10 * 1024 * 1024 });
    if (!fs.existsSync(outputPath)) {
      throw new Error('FFmpeg frame-accurate trim completed without generating an output file.');
    }

    const actualDuration = await this.probeDuration(outputPath);
    const maxBound = params.maxSegmentSeconds ?? 30;
    const billableDuration = Math.max(4, Math.min(maxBound, Math.ceil(actualDuration)));

    return {
      trimmedFilePath: outputPath,
      originalDurationSeconds: Number(streamInfo.durationSeconds.toFixed(2)),
      trimmedDurationSeconds: Number(actualDuration.toFixed(3)),
      billableDurationSeconds: billableDuration,
      startSeconds: Number(startSeconds.toFixed(3)),
      endSeconds: Number(endSeconds.toFixed(3)),
      startFrame,
      endFrame,
      fps: streamInfo.fps
    };
  }

  /**
   * Physically trims a single [startSeconds, endSeconds] range using FFmpeg half-open [F_start, F_end) frame bounds.
   */
  async trimVideoRangeFrameAccurate(
    inputPathOrBuffer: string | Buffer,
    params: {
      startSeconds: number;
      endSeconds: number;
      maxSegmentSeconds?: number;
      ownerUserId?: string;
    }
  ): Promise<VideoTrimResult> {
    const { sourcePath, shouldCleanupSource } = await this.resolveSourceToTempPath(inputPathOrBuffer, {
      ownerUserId: params.ownerUserId
    });
    try {
      const info = await this.probeVideoStreamInfo(sourcePath);
      if (info.durationSeconds < 3.8) {
        throw new Error(`Uploaded video duration is ${info.durationSeconds.toFixed(1)}s. Minimum allowed duration is 4.0 seconds.`);
      }
      const cleanStart = Math.max(0, Math.min(info.durationSeconds - 3.8, Number(params.startSeconds) || 0));
      const maxAllowedEnd = Math.min(info.durationSeconds, cleanStart + (params.maxSegmentSeconds ?? 30));
      const cleanEnd = Math.max(cleanStart + 3.8, Math.min(maxAllowedEnd, Number(params.endSeconds) || maxAllowedEnd));
      const startFrame = Math.max(0, Math.round(cleanStart * info.fps));
      const endFrame = Math.min(info.totalFrames, Math.max(startFrame + 1, Math.round(cleanEnd * info.fps)));

      return await this.runFrameTrimOnResolvedSource({
        sourcePath,
        streamInfo: info,
        startSeconds: cleanStart,
        endSeconds: cleanEnd,
        startFrame,
        endFrame,
        maxSegmentSeconds: params.maxSegmentSeconds
      });
    } finally {
      if (shouldCleanupSource && fs.existsSync(sourcePath)) {
        try {
          fs.unlinkSync(sourcePath);
        } catch {}
      }
    }
  }

  /**
   * Splits a source video into contiguous non-overlapping half-open [F_start, F_end) frame segments
   * where part[i+1].startFrame === part[i].endFrame with zero overlap and zero gaps.
   */
  async trimVideoSegmentsFrameAccurate(
    inputPathOrBuffer: string | Buffer,
    segments: Array<{ partIndex: number; startSeconds: number; endSeconds: number }>,
    options?: { ownerUserId?: string; maxSegmentSeconds?: number }
  ): Promise<{
    originalDurationSeconds: number;
    fps: number;
    totalFrames: number;
    results: Array<VideoTrimResult & { partIndex: number }>;
  }> {
    if (!Array.isArray(segments) || segments.length === 0) {
      throw new Error('At least one segment is required for frame-accurate splitting.');
    }
    const { sourcePath, shouldCleanupSource } = await this.resolveSourceToTempPath(inputPathOrBuffer, options);
    const createdFiles: string[] = [];
    try {
      const info = await this.probeVideoStreamInfo(sourcePath);
      if (info.durationSeconds < 3.8) {
        throw new Error(`Uploaded video duration is ${info.durationSeconds.toFixed(1)}s. Minimum allowed duration is 4.0 seconds.`);
      }

      const sorted = [...segments].sort((a, b) => a.partIndex - b.partIndex);
      const results: Array<VideoTrimResult & { partIndex: number }> = [];
      let prevEndFrame: number | null = null;

      for (let i = 0; i < sorted.length; i++) {
        const seg = sorted[i];
        const segStartSec = Math.max(0, Math.min(info.durationSeconds, Number(seg.startSeconds) || 0));
        const segEndSec = Math.max(segStartSec + 0.1, Math.min(info.durationSeconds, Number(seg.endSeconds) || info.durationSeconds));

        const startFrame: number = prevEndFrame !== null ? prevEndFrame : Math.max(0, Math.round(segStartSec * info.fps));
        const endFrame: number =
          i === sorted.length - 1
            ? Math.min(info.totalFrames, Math.max(startFrame + 1, Math.round(segEndSec * info.fps)))
            : Math.min(info.totalFrames - (sorted.length - 1 - i), Math.max(startFrame + 1, Math.round(segEndSec * info.fps)));

        prevEndFrame = endFrame;

        const trimmed = await this.runFrameTrimOnResolvedSource({
          sourcePath,
          streamInfo: info,
          startSeconds: segStartSec,
          endSeconds: segEndSec,
          startFrame,
          endFrame,
          maxSegmentSeconds: options?.maxSegmentSeconds ?? 15
        });
        createdFiles.push(trimmed.trimmedFilePath);
        results.push({
          ...trimmed,
          partIndex: seg.partIndex
        });
      }

      return {
        originalDurationSeconds: Number(info.durationSeconds.toFixed(2)),
        fps: info.fps,
        totalFrames: info.totalFrames,
        results
      };
    } catch (err) {
      for (const f of createdFiles) {
        if (fs.existsSync(f)) {
          try { fs.unlinkSync(f); } catch {}
        }
      }
      throw err;
    } finally {
      if (shouldCleanupSource && fs.existsSync(sourcePath)) {
        try {
          fs.unlinkSync(sourcePath);
        } catch {}
      }
    }
  }
}

export const videoTrimmer = new VideoTrimmerService();
