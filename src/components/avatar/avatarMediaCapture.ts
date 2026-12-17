/**
 * Shared browser-only media capture helpers for AI Avatar Studio.
 * Lazy-accesses browser globals so server/Node test suites can safely import parent screens.
 */

export const MAX_AVATAR_CAPTURE_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_AVATAR_RECORDED_AUDIO_BYTES = 20 * 1024 * 1024;
export const MAX_AVATAR_RECORDING_SECONDS = 600; // 10 minutes max

export function isAudioRecordingSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';
}

export function isCameraCaptureSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return Boolean(navigator.mediaDevices?.getUserMedia);
}

export function pickSupportedAudioRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus'
  ];
  return candidates.find((mime) => {
    try {
      return MediaRecorder.isTypeSupported(mime);
    } catch {
      return false;
    }
  });
}

export function formatRecordingDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not encode captured media.'));
    reader.readAsDataURL(blob);
  });
}

function writeAsciiString(view: DataView, offset: number, value: string): void {
  for (let i = 0; i < value.length; i++) {
    view.setUint8(offset + i, value.charCodeAt(i));
  }
}

/**
 * Downmixes and resamples a decoded AudioBuffer into a compact 16 kHz mono 16-bit PCM WAV Blob.
 * 16 kHz mono takes ~32 KB/s (~18.7 MB for 10 min) and passes every WaveSpeed / FFmpeg / browser check reliably.
 */
export function encodeMonoWavFromAudioBuffer(buffer: AudioBuffer, targetSampleRate = 16000): Blob {
  const numChannels = Math.max(1, buffer.numberOfChannels);
  const sourceRate = Math.max(8000, buffer.sampleRate || 44100);
  const outRate = Math.min(sourceRate, targetSampleRate);
  const sourceLength = buffer.length;
  const targetLength = Math.max(1, Math.round((sourceLength * outRate) / sourceRate));

  const monoSource = new Float32Array(sourceLength);
  for (let ch = 0; ch < numChannels; ch++) {
    const chData = buffer.getChannelData(ch);
    for (let i = 0; i < sourceLength; i++) {
      monoSource[i] += chData[i] / numChannels;
    }
  }

  const ratio = sourceLength / targetLength;
  const dataByteLength = targetLength * 2;
  const wavBuffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(wavBuffer);

  writeAsciiString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAsciiString(view, 8, 'WAVE');
  writeAsciiString(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, outRate, true);
  view.setUint32(28, outRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeAsciiString(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < targetLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.min(sourceLength - 1, Math.floor(srcPos));
    const idx1 = Math.min(sourceLength - 1, idx0 + 1);
    const frac = srcPos - idx0;
    const sample = monoSource[idx0] * (1 - frac) + monoSource[idx1] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Blob([wavBuffer], { type: 'audio/wav' });
}

export interface ConvertedRecordedAudio {
  blob: Blob;
  dataUrl: string;
  fileName: string;
  mimeType: string;
  durationSeconds: number;
}

export async function convertRecordedBlobToUploadAudio(
  rawBlob: Blob,
  filePrefix: string,
  fallbackSeconds: number
): Promise<ConvertedRecordedAudio> {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  // Try decoding to clean 16 kHz mono WAV first for universal WaveSpeed + FFmpeg compatibility
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (AudioCtx) {
    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
      const rawBytes = await rawBlob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(rawBytes.slice(0));
      const wavBlob = encodeMonoWavFromAudioBuffer(decoded, 16000);
      if (wavBlob.size <= MAX_AVATAR_RECORDED_AUDIO_BYTES) {
        const dataUrl = await blobToDataUrl(wavBlob);
        if (dataUrl.startsWith('data:audio/')) {
          return {
            blob: wavBlob,
            dataUrl,
            fileName: `${filePrefix}_${stamp}.wav`,
            mimeType: 'audio/wav',
            durationSeconds: Math.max(1, Math.round(decoded.duration || fallbackSeconds))
          };
        }
      }
    } catch {
      // Fall back to container blob recorded by MediaRecorder below
    } finally {
      if (ctx) {
        await ctx.close().catch(() => {});
      }
    }
  }

  if (rawBlob.size > MAX_AVATAR_RECORDED_AUDIO_BYTES) {
    throw new Error('Recorded audio exceeds the 20 MB upload limit. Please record a shorter clip.');
  }

  const rawType = (rawBlob.type || 'audio/webm').split(';')[0].trim().toLowerCase();
  const normalizedMime = rawType.startsWith('audio/') ? rawType : 'audio/webm';
  const ext =
    normalizedMime === 'audio/mp4'
      ? 'm4a'
      : normalizedMime === 'audio/ogg'
      ? 'ogg'
      : normalizedMime === 'audio/wav'
      ? 'wav'
      : 'webm';
  const normalizedBlob = rawBlob.type === normalizedMime ? rawBlob : new Blob([rawBlob], { type: normalizedMime });
  const dataUrl = await blobToDataUrl(normalizedBlob);
  if (!dataUrl.startsWith('data:audio/')) {
    throw new Error('Recorded audio could not be formatted as a valid audio track.');
  }
  return {
    blob: normalizedBlob,
    dataUrl,
    fileName: `${filePrefix}_${stamp}.${ext}`,
    mimeType: normalizedMime,
    durationSeconds: Math.max(1, Math.round(fallbackSeconds))
  };
}

export async function requestFrontCameraStream(): Promise<MediaStream> {
  if (!isCameraCaptureSupported()) {
    throw new Error('Camera is unavailable in this browser. Please choose a portrait photo from your gallery.');
  }
  return navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: 'user' },
      width: { ideal: 1280 },
      height: { ideal: 1600 }
    },
    audio: false
  });
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore cleanup error
    }
  }
}

export async function captureVideoFrameAsJpeg(
  video: HTMLVideoElement,
  maxDimension = 1440
): Promise<{ blob: Blob; dataUrl: string }> {
  const srcW = video.videoWidth || 1080;
  const srcH = video.videoHeight || 1440;
  if (srcW <= 0 || srcH <= 0) {
    throw new Error('Camera preview is still loading. Please wait a moment and try again.');
  }

  const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image capture canvas.');
  }
  ctx.drawImage(video, 0, 0, targetW, targetH);

  const toJpegBlob = (quality: number) =>
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Could not capture photo frame.'))),
        'image/jpeg',
        quality
      );
    });

  let blob = await toJpegBlob(0.92);
  if (blob.size > MAX_AVATAR_CAPTURE_PHOTO_BYTES) {
    blob = await toJpegBlob(0.78);
  }
  if (blob.size > MAX_AVATAR_CAPTURE_PHOTO_BYTES) {
    throw new Error('Captured photo exceeds 10 MB limit.');
  }

  const dataUrl = await blobToDataUrl(blob);
  return { blob, dataUrl };
}
