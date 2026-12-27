/**
 * Additive video derivative pipeline (never replaces or deletes an original):
 *
 *   Poster.webp -> Preview_480p.mp4 -> Playback (480p/720p HLS master + 720p MP4 fallback) -> private Driving_Source.mp4
 *
 * Generation REUSES the production code paths in `videoTrimmer` (same FFmpeg flags, same HLS packaging), so what the
 * batch tool produces is byte-for-byte what the on-demand endpoints serve. Persistence targets the PRIVATE R2 bucket
 * under the `derived/<fileId>/` namespace only. Everything here is DRY-RUN unless the caller passes `apply: true`
 * AND a store (the CLI additionally demands an explicit environment approval flag).
 */
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { getFfmpegPath, getFfprobePath } from './ffmpegBinary.ts';
import { videoTrimmer } from './videoTrimmer.ts';

const execFileAsync = promisify(execFile);

export const DERIVATIVE_NAMES = {
  poster: 'poster.webp',
  preview480: 'preview_480p.mp4',
  playback720: 'playback_720p.mp4',
  hlsMaster: 'master.m3u8',
  hls480: '480p.m3u8',
  hls720: '720p.m3u8',
  driving: 'driving_source.mp4'
} as const;

/** Maps the production on-demand variant names to their persisted object names. */
export const VARIANT_TO_DERIVED_NAME: Record<'480p' | '720p' | 'poster', string> = {
  '480p': DERIVATIVE_NAMES.preview480,
  '720p': DERIVATIVE_NAMES.playback720,
  poster: DERIVATIVE_NAMES.poster
};

export function derivedKey(fileId: string, name: string): string {
  return `derived/${path.basename(fileId)}/${name}`;
}

export interface SourceProbe {
  fileId: string;
  sizeBytes: number;
  durationSec: number;
  codec: string;
  pixFmt: string;
  width: number;
  height: number;
  fps: number;
  bitRate: number;
  hasAudio: boolean;
  browserSafe: boolean;
}

function parseFps(rate: string | undefined): number {
  if (!rate) return 0;
  const [n, d] = rate.split('/').map(Number);
  return d ? n / d : n || 0;
}

export async function probeSource(filePath: string, fileId = path.basename(filePath)): Promise<SourceProbe> {
  const { stdout } = await execFileAsync(
    getFfprobePath(),
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 30000, maxBuffer: 8 * 1024 * 1024 }
  );
  const j = JSON.parse(stdout);
  const v = (j.streams || []).find((s: any) => s.codec_type === 'video') || {};
  const a = (j.streams || []).find((s: any) => s.codec_type === 'audio');
  const fps = parseFps(v.avg_frame_rate) || parseFps(v.r_frame_rate);
  const pixFmt = String(v.pix_fmt || '');
  const codec = String(v.codec_name || '');
  return {
    fileId,
    sizeBytes: Number(j.format?.size || fs.statSync(filePath).size),
    durationSec: Number(j.format?.duration || v.duration || 0),
    codec,
    pixFmt,
    width: Number(v.width || 0),
    height: Number(v.height || 0),
    fps: Math.round(fps * 100) / 100,
    bitRate: Number(v.bit_rate || j.format?.bit_rate || 0),
    hasAudio: Boolean(a),
    browserSafe: codec === 'h264' && (pixFmt === 'yuv420p' || pixFmt === 'yuvj420p') && fps > 0 && fps <= 30.5
  };
}

export interface DerivativeFile {
  name: string;
  key: string;
  localPath: string;
  bytes: number;
  contentType: string;
}

function contentTypeFor(name: string): string {
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl';
  if (name.endsWith('.ts')) return 'video/mp2t';
  return 'video/mp4';
}

/** Private H.264 "driving source" copy for Face Swap / provider input. Only made when the original is not already safe. */
export async function ensureDrivingSource(
  sourcePath: string,
  probe: SourceProbe,
  outPath: string
): Promise<{ path: string; reusedOriginal: boolean }> {
  if (probe.browserSafe) return { path: sourcePath, reusedOriginal: true };
  const longEdge = Math.max(probe.width, probe.height);
  const scale =
    longEdge > 1920
      ? `scale='if(gte(iw,ih),1920,-2)':'if(gte(iw,ih),-2,1920)',scale=trunc(iw/2)*2:trunc(ih/2)*2`
      : `scale=trunc(iw/2)*2:trunc(ih/2)*2`;
  const fpsPrefix = probe.fps > 30.5 ? 'fps=30,' : '';
  await execFileAsync(
    getFfmpegPath(),
    [
      '-y', '-i', sourcePath, '-map', '0:v:0', '-map', '0:a:0?',
      '-c:v', 'libx264', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-crf', '18', '-preset', 'medium',
      '-vf', `${fpsPrefix}${scale}`, '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', outPath
    ],
    { timeout: 300000 }
  );
  return { path: outPath, reusedOriginal: false };
}

/**
 * Generates every derivative for a PUBLIC catalogue file already present in `.data/uploads/<fileId>` (or readable
 * from storage) with the production renditioner, and returns the produced local files. No remote writes happen here.
 */
export async function generateDerivativesLocal(fileId: string): Promise<DerivativeFile[]> {
  const out: DerivativeFile[] = [];
  const add = (name: string, localPath: string) => {
    if (fs.existsSync(localPath)) {
      out.push({ name, key: derivedKey(fileId, name), localPath, bytes: fs.statSync(localPath).size, contentType: contentTypeFor(name) });
    }
  };
  const poster = await videoTrimmer.ensurePublicStreamingRendition(fileId, 'poster');
  const r480 = await videoTrimmer.ensurePublicStreamingRendition(fileId, '480p');
  const r720 = await videoTrimmer.ensurePublicStreamingRendition(fileId, '720p');
  if (!poster || !r480 || !r720) throw new Error(`SOURCE_MEDIA_NOT_FOUND:${fileId}`);
  add(DERIVATIVE_NAMES.poster, poster.filePath);
  add(DERIVATIVE_NAMES.preview480, r480.filePath);
  add(DERIVATIVE_NAMES.playback720, r720.filePath);
  const master = await videoTrimmer.ensurePublicHlsAsset(fileId, 'master.m3u8');
  if (master) {
    const hlsDir = path.dirname(master.filePath);
    for (const f of fs.readdirSync(hlsDir).sort()) {
      if (/^(master|480p|720p)\.m3u8$/.test(f) || /^v(480|720)_\d{3,5}\.ts$/.test(f)) add(f, path.join(hlsDir, f));
    }
  }
  return out;
}

export interface DerivativeStore {
  put(key: string, body: Buffer, contentType: string): Promise<{ status: 'created' | 'exists' | 'skipped'; bytes: number }>;
}

export interface PersistReport {
  fileId: string;
  mode: 'dry-run' | 'applied';
  planned: Array<{ key: string; bytes: number }>;
  created: number;
  existing: number;
  skipped: number;
  bytesWritten: number;
}

/** Dry-run unless `apply` AND a store are provided. Never overwrites, never deletes. */
export async function persistDerivatives(
  fileId: string,
  files: DerivativeFile[],
  opts: { apply: boolean; store?: DerivativeStore }
): Promise<PersistReport> {
  const report: PersistReport = {
    fileId,
    mode: opts.apply && opts.store ? 'applied' : 'dry-run',
    planned: files.map((f) => ({ key: f.key, bytes: f.bytes })),
    created: 0,
    existing: 0,
    skipped: 0,
    bytesWritten: 0
  };
  if (!opts.apply || !opts.store) return report;
  for (const f of files) {
    const res = await opts.store.put(f.key, fs.readFileSync(f.localPath), f.contentType);
    if (res.status === 'created') {
      report.created++;
      report.bytesWritten += res.bytes;
    } else if (res.status === 'exists') report.existing++;
    else report.skipped++;
  }
  return report;
}

export function derivativeSizeSummary(sourceBytes: number, files: DerivativeFile[]) {
  const by = (n: string) => files.find((f) => f.name === n)?.bytes ?? 0;
  const hls = files.filter((f) => /\.(m3u8|ts)$/.test(f.name)).reduce((s, f) => s + f.bytes, 0);
  return {
    sourceBytes,
    posterBytes: by(DERIVATIVE_NAMES.poster),
    preview480Bytes: by(DERIVATIVE_NAMES.preview480),
    playback720Bytes: by(DERIVATIVE_NAMES.playback720),
    hlsBytes: hls,
    previewVsSourcePct: sourceBytes ? Math.round((by(DERIVATIVE_NAMES.preview480) / sourceBytes) * 1000) / 10 : 0
  };
}
