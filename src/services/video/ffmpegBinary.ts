/**
 * Canonical FFmpeg & FFprobe Binary Resolver.
 *
 * Ensures video/audio probing, trimming, streaming renditions, HLS, Smart Canvas video
 * rendering, and AI Avatar audio-duration validation work seamlessly across BOTH:
 * 1) Docker / Debian Cloud Run images (`apt-get install -y ffmpeg` on system PATH)
 * 2) Node.js 22 Cloud Buildpack / source-only runtimes without system apt binaries
 *    (automatic fallback to bundled `ffmpeg-static` and `@ffprobe-installer/ffprobe`).
 */

import fs from 'fs';
import { execFileSync } from 'child_process';
import ffmpegStaticPath from 'ffmpeg-static';
import ffprobeInstaller from '@ffprobe-installer/ffprobe';

export type MediaBinarySource = 'env' | 'system' | 'ffmpeg-static' | 'ffprobe-installer' | 'missing';

export interface MediaBinaryDiagnostics {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegSource: MediaBinarySource;
  ffprobeSource: MediaBinarySource;
  ffmpegVersion: string | null;
  ffprobeVersion: string | null;
}

interface ResolvedBinary {
  binPath: string;
  available: boolean;
  source: MediaBinarySource;
  version: string | null;
}

let cachedFfmpeg: ResolvedBinary | null = null;
let cachedFfprobe: ResolvedBinary | null = null;

function ensureExecutablePermission(filePath: string): void {
  try {
    if (process.platform !== 'win32' && fs.existsSync(filePath)) {
      const st = fs.statSync(filePath);
      if ((st.mode & 0o111) === 0) {
        fs.chmodSync(filePath, 0o755);
      }
    }
  } catch {
    // Non-fatal: read-only filesystem or managed container layer
  }
}

function probeBinaryVersion(binPath: string): string | null {
  try {
    const out = execFileSync(binPath, ['-version'], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const firstLine = String(out || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return firstLine || 'available';
  } catch {
    return null;
  }
}

function resolveFfmpeg(): ResolvedBinary {
  if (cachedFfmpeg) return cachedFfmpeg;

  const envPath = (process.env.FFMPEG_PATH || '').trim();
  if (envPath) {
    ensureExecutablePermission(envPath);
    const ver = probeBinaryVersion(envPath);
    if (ver) {
      cachedFfmpeg = { binPath: envPath, available: true, source: 'env', version: ver };
      return cachedFfmpeg;
    }
  }

  // Prefer system PATH binary when available (e.g. Docker `apt-get install -y ffmpeg`)
  const sysVer = probeBinaryVersion('ffmpeg');
  if (sysVer) {
    cachedFfmpeg = { binPath: 'ffmpeg', available: true, source: 'system', version: sysVer };
    return cachedFfmpeg;
  }

  // Fallback to bundled `ffmpeg-static` (works in Node.js 22 Buildpack images with zero apt packages)
  const staticPath = typeof ffmpegStaticPath === 'string' ? ffmpegStaticPath.trim() : '';
  if (staticPath && fs.existsSync(staticPath)) {
    ensureExecutablePermission(staticPath);
    const staticVer = probeBinaryVersion(staticPath);
    if (staticVer) {
      cachedFfmpeg = {
        binPath: staticPath,
        available: true,
        source: 'ffmpeg-static',
        version: staticVer
      };
      return cachedFfmpeg;
    }
  }

  cachedFfmpeg = { binPath: 'ffmpeg', available: false, source: 'missing', version: null };
  return cachedFfmpeg;
}

function resolveFfprobe(): ResolvedBinary {
  if (cachedFfprobe) return cachedFfprobe;

  const envPath = (process.env.FFPROBE_PATH || '').trim();
  if (envPath) {
    ensureExecutablePermission(envPath);
    const ver = probeBinaryVersion(envPath);
    if (ver) {
      cachedFfprobe = { binPath: envPath, available: true, source: 'env', version: ver };
      return cachedFfprobe;
    }
  }

  // Prefer system PATH binary when available (e.g. Docker `apt-get install -y ffmpeg`)
  const sysVer = probeBinaryVersion('ffprobe');
  if (sysVer) {
    cachedFfprobe = { binPath: 'ffprobe', available: true, source: 'system', version: sysVer };
    return cachedFfprobe;
  }

  // Fallback to bundled `@ffprobe-installer/ffprobe` (works in Node.js 22 Buildpack images with zero apt packages)
  const installerPath = typeof ffprobeInstaller?.path === 'string' ? ffprobeInstaller.path.trim() : '';
  if (installerPath && fs.existsSync(installerPath)) {
    ensureExecutablePermission(installerPath);
    const installerVer = probeBinaryVersion(installerPath);
    if (installerVer) {
      cachedFfprobe = {
        binPath: installerPath,
        available: true,
        source: 'ffprobe-installer',
        version: installerVer
      };
      return cachedFfprobe;
    }
  }

  cachedFfprobe = { binPath: 'ffprobe', available: false, source: 'missing', version: null };
  return cachedFfprobe;
}

export function getFfmpegPath(): string {
  return resolveFfmpeg().binPath;
}

export function getFfprobePath(): string {
  return resolveFfprobe().binPath;
}

export function getMediaBinaryDiagnostics(): MediaBinaryDiagnostics {
  const ffmpegInfo = resolveFfmpeg();
  const ffprobeInfo = resolveFfprobe();
  return {
    ffmpegAvailable: ffmpegInfo.available,
    ffprobeAvailable: ffprobeInfo.available,
    ffmpegSource: ffmpegInfo.source,
    ffprobeSource: ffprobeInfo.source,
    ffmpegVersion: ffmpegInfo.version,
    ffprobeVersion: ffprobeInfo.version
  };
}

/**
 * Isolated unit tests only: clears cached resolution so PATH/env fallback can be re-evaluated.
 */
export function resetMediaBinaryCacheForTest(): void {
  cachedFfmpeg = null;
  cachedFfprobe = null;
}
