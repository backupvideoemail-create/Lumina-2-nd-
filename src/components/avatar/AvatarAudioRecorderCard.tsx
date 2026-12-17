import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Mic, RefreshCw, Square, X } from 'lucide-react';
import {
  ConvertedRecordedAudio,
  MAX_AVATAR_RECORDED_AUDIO_BYTES,
  MAX_AVATAR_RECORDING_SECONDS,
  convertRecordedBlobToUploadAudio,
  formatRecordingDuration,
  isAudioRecordingSupported,
  pickSupportedAudioRecorderMime,
  stopMediaStream
} from './avatarMediaCapture';
import { FOCUS, FRAME, GOLD_CTA, INNER } from './avatarUi';

interface AvatarAudioRecorderCardProps {
  title: string;
  subtitle: string;
  filePrefix: string;
  useLabel?: string;
  disabled?: boolean;
  onUseRecording: (recording: ConvertedRecordedAudio) => void;
  onClose: () => void;
}

export const AvatarAudioRecorderCard: React.FC<AvatarAudioRecorderCardProps> = ({
  title,
  subtitle,
  filePrefix,
  useLabel = 'Use This Recording',
  disabled = false,
  onUseRecording,
  onClose
}) => {
  const [status, setStatus] = useState<'idle' | 'requesting' | 'recording' | 'processing' | 'preview'>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [recordedAudio, setRecordedAudio] = useState<ConvertedRecordedAudio | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const elapsedRef = useRef(0);
  const previewUrlRef = useRef<string>('');
  const mountedRef = useRef(true);

  const clearTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const revokePreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    }
    setPreviewUrl('');
  };

  const releaseActiveRecording = () => {
    clearTimer();
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.onstop = null;
        rec.onerror = null;
        rec.stop();
      } catch {
        // ignore stop errors during cleanup
      }
    }
    recorderRef.current = null;
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    chunksRef.current = [];
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseActiveRecording();
      revokePreview();
    };
  }, []);

  const startRecording = async () => {
    if (disabled) return;
    if (!isAudioRecordingSupported()) {
      setError('Microphone recording is not supported in this browser. Please upload an audio file instead.');
      return;
    }

    releaseActiveRecording();
    revokePreview();
    setRecordedAudio(null);
    setError(null);
    setElapsedSeconds(0);
    elapsedRef.current = 0;
    setStatus('requesting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        video: false
      });

      if (!mountedRef.current) {
        stopMediaStream(stream);
        return;
      }

      streamRef.current = stream;
      const preferredMime = pickSupportedAudioRecorderMime();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onerror = () => {
        releaseActiveRecording();
        if (mountedRef.current) {
          setStatus('idle');
          setError('Microphone recording interrupted. Please retry.');
        }
      };

      recorder.onstop = async () => {
        clearTimer();
        stopMediaStream(streamRef.current);
        streamRef.current = null;
        recorderRef.current = null;

        const chunks = chunksRef.current;
        chunksRef.current = [];
        if (!mountedRef.current) return;

        if (chunks.length === 0) {
          setStatus('idle');
          setError('No audio was captured. Please tap Start Recording and speak clearly.');
          return;
        }

        const rawBlob = new Blob(chunks, { type: recorder.mimeType || preferredMime || 'audio/webm' });
        if (rawBlob.size === 0) {
          setStatus('idle');
          setError('Recorded audio clip was empty. Please try again.');
          return;
        }
        if (rawBlob.size > MAX_AVATAR_RECORDED_AUDIO_BYTES * 2) {
          setStatus('idle');
          setError('Recording is too long. Please record a shorter clip within 20 MB.');
          return;
        }

        setStatus('processing');
        try {
          const converted = await convertRecordedBlobToUploadAudio(rawBlob, filePrefix, elapsedRef.current);
          if (!mountedRef.current) return;
          const nextUrl = URL.createObjectURL(converted.blob);
          revokePreview();
          previewUrlRef.current = nextUrl;
          setPreviewUrl(nextUrl);
          setRecordedAudio(converted);
          setStatus('preview');
        } catch (err: unknown) {
          if (!mountedRef.current) return;
          setStatus('idle');
          setError(err instanceof Error ? err.message : 'Failed to prepare recorded audio.');
        }
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setStatus('recording');

      timerRef.current = setInterval(() => {
        elapsedRef.current += 1;
        if (mountedRef.current) {
          setElapsedSeconds(elapsedRef.current);
        }
        if (elapsedRef.current >= MAX_AVATAR_RECORDING_SECONDS && recorderRef.current?.state === 'recording') {
          recorderRef.current.stop();
        }
      }, 1000);
    } catch (err: unknown) {
      releaseActiveRecording();
      if (!mountedRef.current) return;
      setStatus('idle');
      const domName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name) : '';
      if (domName === 'NotAllowedError' || domName === 'PermissionDeniedError') {
        setError('Microphone permission was denied. Please allow mic access in browser settings and tap Retry.');
      } else if (domName === 'NotFoundError' || domName === 'DevicesNotFoundError') {
        setError('No microphone detected on this device. Please upload an audio file instead.');
      } else {
        setError('Could not start microphone recording. Please check permissions and retry.');
      }
    }
  };

  const stopRecording = () => {
    clearTimer();
    const rec = recorderRef.current;
    if (rec && rec.state === 'recording') {
      try {
        rec.stop();
      } catch {
        releaseActiveRecording();
        setStatus('idle');
      }
    }
  };

  const handleCancel = () => {
    releaseActiveRecording();
    revokePreview();
    onClose();
  };

  const handleConfirm = () => {
    if (!recordedAudio || disabled) return;
    onUseRecording(recordedAudio);
  };

  return (
    <div className={`${FRAME} mt-3`} role="region" aria-label={title}>
      <div className={`${INNER} space-y-3 p-3.5`}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-white">{title}</p>
            <p className="text-xs text-stone-300">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Close audio recorder"
            className={`flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-white/10 text-stone-200 hover:bg-white/15 ${FOCUS}`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/45 bg-rose-950/60 p-2.5 text-xs text-rose-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {(status === 'idle' || status === 'requesting') && (
          <div className="flex flex-col items-center gap-2.5 rounded-xl border border-white/10 bg-[#0d0a18] px-3 py-4 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#f5d77f]/40 bg-[#d4af37]/15 text-[#f5d77f]">
              <Mic className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="text-xs text-stone-300">
              {status === 'requesting'
                ? 'Requesting microphone permission…'
                : 'Mic permission is requested only when you tap Start Recording.'}
            </p>
            <button
              type="button"
              disabled={disabled || status === 'requesting'}
              onClick={startRecording}
              className={`inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold disabled:opacity-60 ${GOLD_CTA} ${FOCUS}`}
            >
              <Mic className="h-4 w-4" aria-hidden="true" />
              <span>{error ? 'Retry Microphone' : 'Start Recording'}</span>
            </button>
          </div>
        )}

        {status === 'recording' && (
          <div className="flex flex-col items-center gap-3 rounded-xl border border-rose-400/50 bg-rose-950/25 px-3 py-4 text-center">
            <div className="flex items-center gap-2 text-sm font-bold text-rose-300">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
              <span>Recording… {formatRecordingDuration(elapsedSeconds)}</span>
            </div>
            <p className="text-[11px] text-stone-300">Speak or sing clearly. Max 20 MB / 10 minutes.</p>
            <button
              type="button"
              onClick={stopRecording}
              className={`inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-500 ${FOCUS}`}
            >
              <Square className="h-4 w-4 fill-current" aria-hidden="true" />
              <span>Stop &amp; Preview</span>
            </button>
          </div>
        )}

        {status === 'processing' && (
          <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#0d0a18] py-4 text-xs font-semibold text-stone-200">
            <RefreshCw className="h-4 w-4 animate-spin text-[#f5d77f]" aria-hidden="true" />
            <span>Preparing audio preview…</span>
          </div>
        )}

        {status === 'preview' && recordedAudio && previewUrl && (
          <div className="space-y-2.5 rounded-xl border border-emerald-400/35 bg-[#0d0a18] p-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate font-bold text-emerald-300">{recordedAudio.fileName}</span>
              <span className="shrink-0 text-stone-300">
                {recordedAudio.durationSeconds}s · {(recordedAudio.blob.size / (1024 * 1024)).toFixed(2)} MB
              </span>
            </div>
            <audio controls src={previewUrl} className="h-10 w-full" />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={disabled}
                onClick={startRecording}
                className={`inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/15 disabled:opacity-50 ${FOCUS}`}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Re-record</span>
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={handleConfirm}
                className={`inline-flex min-h-11 flex-[1.4] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-extrabold disabled:opacity-50 ${GOLD_CTA} ${FOCUS}`}
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>{useLabel}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
