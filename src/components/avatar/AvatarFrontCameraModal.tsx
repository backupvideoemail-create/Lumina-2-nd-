import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Camera, Check, Image as ImageIcon, RefreshCw, X } from 'lucide-react';
import { captureVideoFrameAsJpeg, stopMediaStream } from './avatarMediaCapture';
import { FOCUS, FRAME, GOLD_CTA } from './avatarUi';

interface AvatarFrontCameraModalProps {
  isOpen: boolean;
  stream: MediaStream | null;
  isInitializing: boolean;
  error: string | null;
  onRetryCamera: () => void;
  onFallbackGallery: () => void;
  onUseCapturedPhoto: (capture: { blob: Blob; dataUrl: string }) => void;
  onClose: () => void;
}

export const AvatarFrontCameraModal: React.FC<AvatarFrontCameraModalProps> = ({
  isOpen,
  stream,
  isInitializing,
  error,
  onRetryCamera,
  onFallbackGallery,
  onUseCapturedPhoto,
  onClose
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [captured, setCaptured] = useState<{ blob: Blob; dataUrl: string; previewUrl: string } | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);

  const revokeCaptured = (target?: { previewUrl: string } | null) => {
    if (target?.previewUrl) {
      URL.revokeObjectURL(target.previewUrl);
    }
  };

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (isOpen && stream && !captured) {
      videoEl.srcObject = stream;
      void videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
    }
  }, [isOpen, stream, captured]);

  useEffect(() => {
    if (!isOpen && captured) {
      revokeCaptured(captured);
      setCaptured(null);
      setCaptureError(null);
    }
  }, [isOpen, captured]);

  useEffect(() => {
    return () => {
      revokeCaptured(captured);
    };
  }, [captured]);

  if (!isOpen) return null;

  const handleCaptureFrame = async () => {
    if (!videoRef.current || isCapturing) return;
    setCaptureError(null);
    setIsCapturing(true);
    try {
      const result = await captureVideoFrameAsJpeg(videoRef.current);
      const previewUrl = URL.createObjectURL(result.blob);
      revokeCaptured(captured);
      setCaptured({ ...result, previewUrl });
      stopMediaStream(stream);
    } catch (err: unknown) {
      setCaptureError(err instanceof Error ? err.message : 'Could not capture photo from camera.');
    } finally {
      setIsCapturing(false);
    }
  };

  const handleRetake = () => {
    revokeCaptured(captured);
    setCaptured(null);
    setCaptureError(null);
    onRetryCamera();
  };

  const handleConfirm = () => {
    if (!captured) return;
    const { blob, dataUrl } = captured;
    setCaptured(null);
    onUseCapturedPhoto({ blob, dataUrl });
  };

  const activeError = captureError || error;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Take Avatar Photo with Front Camera"
    >
      <div className={`${FRAME} w-full max-w-md`}>
        <div className="space-y-3 rounded-[14.5px] bg-[#110d1c] p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-extrabold text-white">Take Avatar Photo</h3>
              <p className="text-xs text-stone-300">Front camera · Look straight at the camera in good light</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close camera"
              className={`flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-white/10 text-stone-200 hover:bg-white/15 ${FOCUS}`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {activeError && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/45 bg-rose-950/60 p-3 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
              <span>{activeError}</span>
            </div>
          )}

          <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl border border-white/15 bg-black">
            {captured ? (
              <img
                src={captured.previewUrl}
                alt="Captured front camera preview"
                className="h-full w-full object-cover"
              />
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full -scale-x-100 object-cover"
                />
                {isInitializing && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/75 text-xs font-semibold text-stone-200">
                    <RefreshCw className="h-6 w-6 animate-spin text-[#f5d77f]" aria-hidden="true" />
                    <span>Starting front camera…</span>
                  </div>
                )}
                {!isInitializing && stream && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center"
                  >
                    <div className="h-[62%] w-[58%] rounded-full border-2 border-dashed border-[#f5d77f]/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.28)]" />
                  </div>
                )}
              </>
            )}
          </div>

          {captured ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleRetake}
                className={`inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 text-sm font-bold text-white hover:bg-white/15 ${FOCUS}`}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Retake</span>
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className={`inline-flex min-h-12 flex-[1.4] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-extrabold ${GOLD_CTA} ${FOCUS}`}
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>Use Photo</span>
              </button>
            </div>
          ) : error ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onRetryCamera}
                className={`inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 text-sm font-bold text-white hover:bg-white/15 ${FOCUS}`}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Retry Camera</span>
              </button>
              <button
                type="button"
                onClick={onFallbackGallery}
                className={`inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-bold ${GOLD_CTA} ${FOCUS}`}
              >
                <ImageIcon className="h-4 w-4" aria-hidden="true" />
                <span>Gallery</span>
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className={`inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-white/10 px-3 text-sm font-semibold text-stone-200 hover:bg-white/15 ${FOCUS}`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isInitializing || !stream || isCapturing}
                onClick={handleCaptureFrame}
                className={`inline-flex min-h-12 flex-[1.6] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold disabled:opacity-50 ${GOLD_CTA} ${FOCUS}`}
              >
                <Camera className="h-4 w-4" aria-hidden="true" />
                <span>{isCapturing ? 'Capturing…' : 'Capture Photo'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
