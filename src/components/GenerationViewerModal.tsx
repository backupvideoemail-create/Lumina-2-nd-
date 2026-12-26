import React, { useState, useEffect } from 'react';
import { getDisplayedSpendableBalance } from '../utils/walletDisplay';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Download,
  Share2,
  RotateCw,
  Sparkles,
  AlertTriangle,
  Flag,
  Check,
  ShieldCheck,
  Film,
  RefreshCw,
  Edit3,
  Minimize2,
  Bell,
  CheckCircle2
} from 'lucide-react';
import { useApp, safeParseJsonResponse } from '../context/AppContext';
import { Generation, Template, GenerationResult, FxRateStatus } from '../types';
import { isVideoMedia } from '../utils/mediaUtils';
import { reportMediaPlaybackIssue } from '../services/media/mediaPlaybackManager';
import { getStoredSessionToken } from '../utils/authSession';
import { useAuthorizedMedia, downloadAuthorizedMedia } from '../utils/authorizedMediaResolver';
import {
  supportsIterativeChanges,
  resolveIterativeEditQuote,
  getBilingualCustomizationChips,
  isSmartCanvasCustomization
} from '../services/validation/templateReadiness';

interface GenerationViewerContentProps {
  gen: Generation;
  setActiveGeneration: (gen: Generation | null) => void;
  templates: Template[];
  setSelectedTemplate: (tpl: Template | null) => void;
  setReportModalGenId: (id: string | null) => void;
  refreshUserData: () => Promise<void>;
  refreshGenerations: () => Promise<void>;
  createGeneration: (
    templateId: string,
    inputMediaUrl: string,
    customPrompt?: string,
    mediaDetails?: {
      inputMediaUrls?: string[];
      inputMedia?: Array<{ slotId: string; role?: string; type: string; media: string }>;
    },
    options?: {
      resolution?: string;
      durationSeconds?: number;
      model?: string;
      wardrobeSource?: string;
      wardrobeSourceA?: string;
      wardrobeSourceB?: string;
      previousGenerationId?: string;
      editMode?: 'iterative_edit';
      idempotencyKey?: string;
    }
  ) => Promise<GenerationResult>;
  walletBalance?: number;
  setInsufficientCreditsModal: (val: { open: boolean; requiredCredits: number; availableCredits: number } | null) => void;
  onMinimize: () => void;
  notifyWhenReadyEnabled: boolean;
  notifyPermissionState: 'default' | 'granted' | 'denied' | 'unsupported';
  onEnableNotify: () => Promise<boolean>;
}

const GenerationViewerContent: React.FC<GenerationViewerContentProps> = ({
  gen,
  setActiveGeneration,
  templates,
  setSelectedTemplate,
  setReportModalGenId,
  refreshUserData,
  refreshGenerations,
  createGeneration,
  walletBalance,
  setInsufficientCreditsModal,
  onMinimize,
  notifyWhenReadyEnabled,
  notifyPermissionState,
  onEnableNotify
}) => {
  const [copied, setCopied] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadSuccessName, setDownloadSuccessName] = useState<string | null>(null);
  const [showMakeChanges, setShowMakeChanges] = useState(false);
  const [editInstructions, setEditInstructions] = useState('');
  const [isSubmittingEdit, setIsSubmittingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editErrorRefunded, setEditErrorRefunded] = useState(false);
  const [editIdempotencyKey, setEditIdempotencyKey] = useState<string | null>(null);
  const [liveFxStatus, setLiveFxStatus] = useState<FxRateStatus | null>(null);

  const isProcessing =
    gen.status === 'preparing' ||
    gen.status === 'uploading' ||
    gen.status === 'processing' ||
    gen.status === 'finalizing';

  const rawMediaUrl = gen.resultMediaUrl || '';
  const {
    resolvedUrl: resolvedMediaUrl,
    mimeType: resolvedMimeType,
    loading: mediaAuthLoading,
    error: mediaAuthError,
    refresh: refreshAuthorizedMedia,
    handleMediaLoadError
  } = useAuthorizedMedia(rawMediaUrl, {
    isActive: !isProcessing && gen.status !== 'failed' && gen.status !== 'submission_unknown' && Boolean(rawMediaUrl)
  });

  useEffect(() => {
    setDownloadError(null);
    setDownloadSuccessName(null);
    setShowMakeChanges(false);
    setEditInstructions('');
    setEditError(null);
    setEditErrorRefunded(false);
    setEditIdempotencyKey(null);
  }, [gen.id, gen.resultMediaUrl]);

  useEffect(() => {
    if (!showMakeChanges) return;
    let active = true;
    fetch('/api/pricing/fx')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.fxStatus) {
          setLiveFxStatus(data.fxStatus);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [showMakeChanges, gen.templateId]);

  // Active polling and live elapsed seconds counter
  useEffect(() => {
    if (!isProcessing) return;

    // Initialize elapsed seconds
    const initialElapsed = gen.createdAt
      ? Math.max(0, Math.floor((Date.now() - new Date(gen.createdAt).getTime()) / 1000))
      : 0;
    setElapsedSeconds(initialElapsed);

    // Live 1-second elapsed counter
    const timer = setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);

    // Active server polling every 2.5 seconds
    let isMounted = true;
    const pollStatus = async () => {
      try {
        const token = getStoredSessionToken();
        const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
        const res = await fetch(`/api/generations/${gen.id}/status`, {
          headers,
          credentials: 'include'
        });
        const parsed = await safeParseJsonResponse<{ generation?: Generation & { elapsedSeconds?: number } }>(res);
        if (!parsed.ok || !isMounted || !parsed.data?.generation) return;
        const rawGen = parsed.data.generation;
        const updatedGen: Generation = rawGen;
        if (typeof rawGen.elapsedSeconds === 'number') {
          setElapsedSeconds(rawGen.elapsedSeconds);
        }

        // Terminal state transition (completed or failed)
        if (updatedGen.status === 'completed' || updatedGen.status === 'failed') {
          setActiveGeneration(updatedGen);
          if (refreshUserData) await refreshUserData();
          if (refreshGenerations) await refreshGenerations();
        }
      } catch (err) {
        console.warn('[GenerationViewerModal] Polling note:', err);
      }
    };

    const pollInterval = setInterval(pollStatus, 2500);
    pollStatus(); // Immediate first check

    return () => {
      isMounted = false;
      clearInterval(timer);
      clearInterval(pollInterval);
    };
  }, [gen.id, isProcessing, setActiveGeneration, refreshUserData, refreshGenerations]);

  const handleDownload = async () => {
    const targetUrl = gen.resultMediaUrl || '';
    if (!targetUrl || isDownloading) return;
    setIsDownloading(true);
    setDownloadError(null);
    setDownloadSuccessName(null);

    const mediaKind: 'photo' | 'video' =
      gen.templateType === 'video' || resolvedMimeType.startsWith('video/') || isVideoMedia(targetUrl)
        ? 'video'
        : 'photo';

    const result = await downloadAuthorizedMedia({
      rawUrl: targetUrl,
      preferredFilename: `aiprime_${gen.templateTitle}_${gen.id}`,
      mediaKind
    });

    setIsDownloading(false);
    if (result.ok) {
      setDownloadSuccessName(result.filename || 'Saved');
      setTimeout(() => setDownloadSuccessName(null), 3500);
    } else {
      setDownloadError(result.error || 'Download failed. Please retry.');
    }
  };

  const handleShare = async () => {
    const shareData = {
      title: `${gen.templateTitle} · AI Prime Studio`,
      text: `Created with ${gen.templateTitle} on AI Prime Studio`,
      url: window.location.href
    };

    if (navigator.share && navigator.canShare && navigator.canShare(shareData)) {
      try {
        await navigator.share(shareData);
      } catch (err) {
        console.log('Share dismissed');
      }
    } else {
      navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const currentTemplate = templates.find((t) => t.id === gen.templateId);
  const iterativeCapability = supportsIterativeChanges(currentTemplate);
  const editQuote = resolveIterativeEditQuote({
    template: currentTemplate,
    previousGeneration: gen,
    liveFxStatus
  });
  const editCreditCost = editQuote.valid ? editQuote.credits : null;

  const handleGenerateChanges = async () => {
    const trimmed = editInstructions.trim().slice(0, 300);
    if (!trimmed) {
      setEditError('Please describe or tap at least one change before generating.');
      return;
    }
    if (editCreditCost === null || editCreditCost <= 0) {
      setEditError(editQuote.reason || 'Valid credit quote is unavailable right now. Please wait or try again.');
      return;
    }
    if (isSubmittingEdit) return;
    if (typeof walletBalance === 'number' && walletBalance < editCreditCost) {
      setInsufficientCreditsModal({
        open: true,
        requiredCredits: editCreditCost,
        availableCredits: walletBalance
      });
      return;
    }

    const activeIdemKey = editIdempotencyKey || `edit_${gen.id}_${Date.now()}`;
    if (!editIdempotencyKey) {
      setEditIdempotencyKey(activeIdemKey);
    }

    setIsSubmittingEdit(true);
    setEditError(null);
    setEditErrorRefunded(false);

    const res = await createGeneration(
      gen.templateId,
      '',
      trimmed,
      undefined,
      {
        resolution: gen.resolution,
        durationSeconds: gen.durationSeconds,
        model: gen.model,
        wardrobeSource: gen.wardrobeSource,
        previousGenerationId: gen.id,
        editMode: 'iterative_edit',
        idempotencyKey: activeIdemKey
      }
    );

    setIsSubmittingEdit(false);
    if (res.success) {
      setShowMakeChanges(false);
      setEditInstructions('');
      setEditIdempotencyKey(null);
    } else {
      setEditError(res.error || 'Could not apply changes. Please try again.');
      setEditErrorRefunded(Boolean(res.refunded));
      setEditIdempotencyKey(null);
    }
  };

  const handleCreateAgain = () => {
    const tpl = templates.find((t) => t.id === gen.templateId);
    if (tpl) {
      setActiveGeneration(null);
      setSelectedTemplate(tpl);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#08080a] flex flex-col justify-between overflow-y-auto no-scrollbar">
      {/* Top Header */}
      <div className="sticky top-0 z-30 flex items-center justify-between gap-2 px-4 py-3 bg-[#08080a]/85 backdrop-blur-md border-b border-white/5">
        <div className="flex items-center gap-2 min-w-0">
          <div className={`w-2.5 h-2.5 rounded-full bg-[#d4af37] ${isProcessing ? 'animate-pulse' : ''} shrink-0`} />
          <span className="text-xs font-semibold text-white tracking-wide uppercase truncate">
            {isProcessing ? 'Rendering Studio' : 'Generation Result'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isProcessing && (
            <button
              type="button"
              onClick={onMinimize}
              className="min-h-[40px] px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-stone-100 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              aria-label="Minimize to background"
            >
              <Minimize2 className="w-3.5 h-3.5 text-[#f5d77f]" />
              <span>Minimize</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => (isProcessing ? onMinimize() : setActiveGeneration(null))}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center text-stone-400 hover:text-white rounded-full bg-white/5 hover:bg-white/10 transition-colors cursor-pointer"
            aria-label={isProcessing ? 'Minimize rendering window' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="max-w-xl w-full mx-auto px-4 py-6 flex-1 flex flex-col items-center justify-center">
        {isProcessing ? (
          /* TRUTHFUL PROGRESSIVE STAGE & BACKGROUND-SAFE PROCESSING UI */
          <div className="w-full flex flex-col items-center text-center space-y-6 py-8">
            {/* Pulsating Metallic Ring */}
            <div className="relative w-36 h-36 flex items-center justify-center">
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 6, repeat: Infinity, ease: 'linear' }}
                className="absolute inset-0 rounded-full border-2 border-dashed border-[#d4af37]/60"
              />
              <motion.div
                animate={{ scale: [1, 1.1, 1], opacity: [0.3, 0.7, 0.3] }}
                transition={{ duration: 2.5, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute inset-4 rounded-full bg-gradient-to-tr from-[#d4af37]/30 to-amber-500/10 blur-xl"
              />
              <div className="relative z-10 w-20 h-20 rounded-2xl bg-stone-900/90 border border-white/15 flex items-center justify-center shadow-2xl">
                <Sparkles className="w-9 h-9 text-[#f5d77f] fill-[#f5d77f] animate-pulse" />
              </div>
            </div>

            {(() => {
              const pStat = String(gen.providerStatus || '').toLowerCase();
              const activeStageIdx =
                gen.status === 'preparing' || gen.status === 'uploading'
                  ? 0
                  : gen.status === 'finalizing'
                  ? 3
                  : pStat.includes('queue') || pStat === 'submitted' || pStat === 'pending'
                  ? 1
                  : 2;
              const stageHeadline =
                activeStageIdx === 0
                  ? 'Preparing Inputs'
                  : activeStageIdx === 1
                  ? 'In AI Queue'
                  : activeStageIdx === 2
                  ? 'Rendering Frames'
                  : 'Saving Private Output';
              const typicalEta = gen.templateType === 'video' ? 'Usually takes 2–5 minutes' : 'Usually takes 15–45 seconds';
              const steps = [
                { label: 'Upload' },
                { label: 'Queue' },
                { label: 'Render' },
                { label: 'Save' }
              ];

              return (
                <>
                  <div className="space-y-2">
                    <h3 className="text-2xl font-bold font-display text-white tracking-tight">
                      {stageHeadline}
                    </h3>
                    <p className="text-sm text-stone-300 max-w-sm mx-auto leading-relaxed">
                      {gen.templateTitle} · {typicalEta}
                    </p>
                    {elapsedSeconds >= 90 && (
                      <p className="text-xs text-amber-300/90 max-w-xs mx-auto">
                        Taking a little longer than average — high-detail frames are still actively rendering in the cloud.
                      </p>
                    )}
                  </div>

                  {/* Live Elapsed Counter (Truthful seconds, zero fake percentage) */}
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-stone-900/90 border border-[#d4af37]/30 text-xs font-mono tabular-nums text-[#f5d77f] shadow-lg">
                    <span className="w-2 h-2 rounded-full bg-[#d4af37] animate-pulse" />
                    <span>
                      Elapsed: {elapsedSeconds >= 60 ? `${Math.floor(elapsedSeconds / 60)}m ${elapsedSeconds % 60}s` : `${elapsedSeconds}s`}
                    </span>
                  </div>

                  {/* Real 4-Stage Pipeline Tracker */}
                  <div className="w-full max-w-sm grid grid-cols-4 gap-2 text-center">
                    {steps.map((step, idx) => {
                      const done = idx < activeStageIdx;
                      const current = idx === activeStageIdx;
                      return (
                        <div
                          key={step.label}
                          className={`py-2 px-1 rounded-xl border text-[11px] font-semibold transition-colors ${
                            current
                              ? 'bg-[#d4af37]/15 border-[#d4af37]/60 text-[#f5d77f]'
                              : done
                              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                              : 'bg-white/[0.03] border-white/10 text-stone-500'
                          }`}
                        >
                          {step.label}
                        </div>
                      );
                    })}
                  </div>
                </>
              );
            })()}

            {/* Background Safety Notice + Minimize & Notify Controls */}
            <div className="w-full max-w-sm rounded-2xl bg-[#121218] border border-white/10 p-4 space-y-3 text-left">
              <p className="text-xs text-stone-300 leading-relaxed">
                Tap <strong className="text-white">Minimize</strong> to keep browsing other templates while we track progress live and notify you here. If you close the app, rendering stays safe with the provider and finishes saving to <strong className="text-[#f5d77f]">My Creations</strong> when you reopen the app.
              </p>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={onMinimize}
                  className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl gold-button text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Minimize2 className="w-4 h-4" />
                  <span>Minimize & Continue</span>
                </button>

                {notifyPermissionState !== 'unsupported' && notifyPermissionState !== 'denied' && (
                  <button
                    type="button"
                    onClick={onEnableNotify}
                    disabled={notifyWhenReadyEnabled}
                    className={`min-h-[44px] py-2.5 px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      notifyWhenReadyEnabled
                        ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300 cursor-default'
                        : 'bg-white/5 hover:bg-white/10 border-white/15 text-stone-200'
                    }`}
                  >
                    {notifyWhenReadyEnabled ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Alerts On</span>
                      </>
                    ) : (
                      <>
                        <Bell className="w-4 h-4 text-[#f5d77f]" />
                        <span>Notify When Ready</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : gen.status === 'submission_unknown' ? (
          /* SUBMISSION_UNKNOWN STATE: NO BLIND RE-SUBMIT OR PREMATURE REFUND */
          <div className="w-full text-center space-y-5 py-12">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-950/60 border border-amber-500/50 flex items-center justify-center">
              <RefreshCw className="w-8 h-8 text-amber-300" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-white">Verifying Provider Submission</h3>
              <p className="text-sm text-stone-300 mt-2 max-w-sm mx-auto leading-relaxed">
                Provider response timed out before returning a job ID. To prevent duplicate charges or duplicate jobs, this request is held safely for verification rather than re-submitted automatically.
              </p>
              {gen.partCount && gen.partCount > 1 && gen.partIndex && (
                <p className="text-xs font-mono text-[#f5d77f] mt-2">
                  Part {gen.partIndex} of {gen.partCount}
                </p>
              )}
            </div>
          </div>
        ) : gen.status === 'failed' ? (
          /* FAILED STATE WITH AUTOMATIC REFUND CONFIRMATION */
          <div className="w-full text-center space-y-6 py-12">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-red-950/60 border border-red-800/80 flex items-center justify-center">
              <AlertTriangle className="w-8 h-8 text-red-400" />
            </div>
            <div>
              <h3 className="text-xl font-bold text-white">Generation Failed</h3>
              <p className="text-sm text-stone-400 mt-2 max-w-xs mx-auto">
                {gen.error || 'The model encountered an unexpected timeout during rendering.'}
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-stone-900 border border-white/10 max-w-sm mx-auto flex items-center gap-3 text-left">
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="text-xs">
                <p className="font-semibold text-emerald-300">Credits Refunded</p>
                <p className="text-stone-400 mt-0.5">
                  {gen.creditCost} credits were automatically returned to your ledger.
                </p>
              </div>
            </div>

            <button
              onClick={handleCreateAgain}
              className="py-3 px-6 gold-button rounded-xl text-sm font-semibold inline-flex items-center gap-2"
            >
              <RotateCw className="w-4 h-4" />
              <span>Retry Template</span>
            </button>
          </div>
        ) : (
          /* COMPLETED RESULT SCREEN */
          <div className="w-full space-y-6">
            {/* Visual Result Frame */}
            <div className="relative rounded-3xl overflow-hidden bg-black border border-white/15 shadow-2xl">
              <div
                className={`relative w-full overflow-hidden flex items-center justify-center ${
                  gen.aspectRatio === '9:16'
                    ? 'aspect-[9/16] max-h-[580px]'
                    : gen.aspectRatio === '4:5'
                    ? 'aspect-[4/5] max-h-[520px]'
                    : 'aspect-square max-h-[460px]'
                }`}
              >
                {(() => {
                  if (mediaAuthLoading) {
                    return (
                      <div className="flex flex-col items-center justify-center p-8 text-center space-y-3">
                        <RefreshCw className="w-8 h-8 text-[#d4af37] animate-spin" />
                        <p className="text-xs font-semibold text-stone-300">
                          Securing private media stream…
                        </p>
                      </div>
                    );
                  }
                  if (mediaAuthError || !resolvedMediaUrl) {
                    return (
                      <div className="flex flex-col items-center justify-center p-6 text-center space-y-3 max-w-xs">
                        <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
                          <AlertTriangle className="w-6 h-6" />
                        </div>
                        <div>
                          <h4 className="text-sm font-bold text-white">Preview Unavailable</h4>
                          <p className="text-xs text-stone-400 mt-1">
                            {mediaAuthError || 'Unable to load authorized output preview.'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => refreshAuthorizedMedia()}
                          className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RotateCw className="w-3.5 h-3.5" />
                          <span>Retry Preview</span>
                        </button>
                      </div>
                    );
                  }

                  const isVid =
                    gen.templateType === 'video' ||
                    resolvedMimeType.startsWith('video/') ||
                    isVideoMedia(rawMediaUrl) ||
                    isVideoMedia(resolvedMediaUrl);

                  if (isVid) {
                    return (
                      <video
                        key={resolvedMediaUrl}
                        src={resolvedMediaUrl}
                        controls
                        playsInline
                        loop
                        preload="metadata"
                        onError={async () => {
                          const retried = await handleMediaLoadError();
                          if (!retried) {
                            reportMediaPlaybackIssue({
                              vector: 'MEDIA_PLAYBACK_FAILURE',
                              message: `Generated video viewer failed (${gen.templateId})`,
                              templateId: gen.templateId,
                              errorStage: 'generation_viewer_video',
                              endpoint: rawMediaUrl
                            });
                          }
                        }}
                        className="w-full h-full object-contain bg-black"
                      />
                    );
                  }
                  return (
                    <img
                      key={resolvedMediaUrl}
                      src={resolvedMediaUrl}
                      alt={gen.templateTitle}
                      onError={async () => {
                        const retried = await handleMediaLoadError();
                        if (!retried) {
                          reportMediaPlaybackIssue({
                            vector: 'MEDIA_PLAYBACK_FAILURE',
                            message: `Generated photo viewer failed (${gen.templateId})`,
                            templateId: gen.templateId,
                            errorStage: 'generation_viewer_image',
                            endpoint: rawMediaUrl
                          });
                        }
                      }}
                      className="w-full h-full object-cover"
                    />
                  );
                })()}

                {/* AI Generated Official Badge */}
                <div className="absolute top-4 left-4 z-10 flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[11px] font-medium text-stone-200">
                  <Sparkles className="w-3 h-3 text-[#d4af37]" />
                  <span>AI Generated · AI Prime Studio</span>
                </div>

                {/* Template Aspect Ratio badge */}
                <div className="absolute top-4 right-4 z-10 px-2.5 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-[11px] font-semibold text-stone-300">
                  {gen.aspectRatio}
                </div>
              </div>
            </div>

            {/* Generation Details & Report */}
            <div className="p-4 rounded-2xl bg-[#121217] border border-white/10 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-base font-bold text-white">{gen.templateTitle}</h4>
                  <p className="text-xs text-stone-400 mt-0.5">
                    Rendered via{' '}
                    {gen.templateId === 'ai_avatar_lip_sync' ||
                    gen.templateId === 'ai_avatar_speak_script' ||
                    gen.model === 'wavespeed-ai/infinitetalk-fast'
                      ? gen.voiceMode === 'my_voice'
                        ? 'WaveSpeed OmniVoice + InfiniteTalk Fast'
                        : gen.voiceMode === 'preset_ai'
                        ? 'Studio Voice TTS + WaveSpeed InfiniteTalk Fast'
                        : 'WaveSpeed InfiniteTalk Fast'
                      : gen.engine === 'AI_GENERATION'
                      ? 'Gemini AI Studio'
                      : 'Smart Motion Engine'}
                  </p>
                </div>
                <button
                  onClick={() => setReportModalGenId(gen.id)}
                  className="flex items-center gap-1.5 text-xs text-stone-400 hover:text-red-400 transition-colors px-2.5 py-1 rounded-lg hover:bg-white/5"
                  title="Report inappropriate content"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span>Report</span>
                </button>
              </div>
            </div>

            {/* Action Bar */}
            <div className="grid grid-cols-2 gap-3">
              <button
                onClick={handleDownload}
                disabled={isDownloading || !rawMediaUrl}
                className="py-3.5 px-4 gold-button rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
              >
                {isDownloading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Saving…</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>Download</span>
                  </>
                )}
              </button>

              <button
                onClick={handleShare}
                className="py-3.5 px-4 bg-stone-800 hover:bg-stone-700 text-white border border-white/10 rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400" />
                    <span>Link Copied</span>
                  </>
                ) : (
                  <>
                    <Share2 className="w-4 h-4" />
                    <span>Share</span>
                  </>
                )}
              </button>
            </div>

            {downloadSuccessName && (
              <div className="p-2.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-300 text-center font-medium">
                Saved cleanly as {downloadSuccessName}
              </div>
            )}

            {downloadError && (
              <div className="p-3 rounded-xl bg-red-950/60 border border-red-500/40 text-xs text-red-200 flex items-center justify-between gap-2">
                <span className="flex-1">{downloadError}</span>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold text-white shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            {iterativeCapability.supported && (() => {
              const isSmartCanvasCustom = isSmartCanvasCustomization(currentTemplate);
              const editKind = iterativeCapability.editKind;
              const isCaptionRerender = editKind === 'caption_rerender' || isSmartCanvasCustom;
              const isInstructionRerender = editKind === 'instruction_rerender' && !isCaptionRerender;

              const buttonLabel = isCaptionRerender
                ? 'Make More Changes · Edit Caption'
                : isInstructionRerender
                ? 'Make More Changes · Re-Render Video'
                : 'Make More Changes · Edit Photo';

              const drawerHeading = isCaptionRerender
                ? 'Edit Frame Caption & Text'
                : isInstructionRerender
                ? 'Re-Render With Updated Instructions'
                : 'Edit Generated Photo';

              const drawerHelperText = isCaptionRerender
                ? 'Updates the frame caption text only; your uploaded photo stays unchanged.'
                : isInstructionRerender
                ? 'Re-renders a fresh video from your original photo and updated instructions (not frame-level pixel editing).'
                : 'Edits your generated photo directly while keeping your original face identity locked.';

              const inputLabel = isCaptionRerender
                ? 'Enter new frame caption'
                : isInstructionRerender
                ? 'Describe updated video instructions'
                : 'Describe your photo changes';

              const inputPlaceholder = isCaptionRerender
                ? 'E.g., Happy Anniversary · Sunset memories · Wishing you joy...'
                : isInstructionRerender
                ? 'E.g., Smoother slow-motion feel, richer golden lighting, crisp facial clarity...'
                : 'E.g., Remove sunglasses, change shirt colour to navy blue, keep pose unchanged...';

              return (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMakeChanges((prev) => !prev);
                      setEditError(null);
                    }}
                    className={`w-full min-h-[46px] py-3 px-4 rounded-2xl text-sm font-semibold flex items-center justify-center gap-2 border transition-colors cursor-pointer ${
                      showMakeChanges
                        ? 'bg-amber-400/15 text-amber-200 border-amber-400/50'
                        : 'bg-[#121217] hover:bg-stone-800 text-white border-white/15'
                    }`}
                  >
                    <Edit3 className="w-4 h-4 text-[#d4af37]" />
                    <span>{buttonLabel}</span>
                  </button>

                  {showMakeChanges && (
                    <div className="p-4 rounded-2xl bg-[#121018] border border-white/15 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h5 className="text-sm font-bold text-white flex items-center gap-1.5">
                            <Sparkles className="w-4 h-4 text-amber-400" />
                            <span>{drawerHeading}</span>
                          </h5>
                          <p className="text-[11px] text-stone-400 mt-0.5">
                            {drawerHelperText}
                          </p>
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/30 text-[11px] font-mono tabular-nums font-bold text-amber-200 shrink-0">
                          {editCreditCost !== null ? `${editCreditCost} Credits` : 'Quote unavailable'}
                        </span>
                      </div>

                      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Edit suggestion chips">
                        {getBilingualCustomizationChips(currentTemplate, 'post_edit').map((chip) => {
                          const isSelected = editInstructions.toLowerCase().includes(chip.promptDirective.toLowerCase());
                          return (
                            <button
                              key={chip.id}
                              type="button"
                              onClick={() => {
                                setEditIdempotencyKey(null);
                                setEditInstructions((prev) => {
                                  const cleanPrev = prev.trim();
                                  if (cleanPrev.toLowerCase().includes(chip.promptDirective.toLowerCase())) {
                                    return prev;
                                  }
                                  const separator = isCaptionRerender ? ' · ' : '; ';
                                  const next = cleanPrev ? `${cleanPrev}${separator}${chip.promptDirective}` : chip.promptDirective;
                                  return next.slice(0, 300);
                                });
                              }}
                              className={`min-h-[44px] px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-center ${
                                isSelected
                                  ? 'bg-amber-400/15 border-amber-400/70 text-amber-100'
                                  : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-stone-200'
                              }`}
                            >
                              <span className="text-[11px] font-semibold leading-tight">{chip.labelEn}</span>
                              <span className="text-[10px] text-stone-400 leading-tight">{chip.labelHi}</span>
                            </button>
                          );
                        })}
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-stone-400">
                          <label htmlFor="make-more-changes-input" className="font-semibold text-stone-300">
                            {inputLabel}
                          </label>
                          <span className="font-mono tabular-nums">
                            {editInstructions.length}/300
                          </span>
                        </div>
                        <textarea
                          id="make-more-changes-input"
                          value={editInstructions}
                          onChange={(e) => {
                            setEditIdempotencyKey(null);
                            setEditInstructions(e.target.value.slice(0, 300));
                          }}
                          maxLength={300}
                          rows={2}
                          placeholder={inputPlaceholder}
                          className="w-full px-3 py-2 rounded-xl bg-black/60 border border-white/15 text-xs text-white placeholder-stone-500 focus:outline-none focus:border-amber-400 transition-colors resize-none"
                        />
                      </div>

                    {editError && (
                      <div className="p-2.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 space-y-1">
                        <p>{editError}</p>
                        {editErrorRefunded && (
                          <p className="text-[11px] text-emerald-300 font-semibold">
                            Credits automatically refunded to your wallet.
                          </p>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowMakeChanges(false)}
                        disabled={isSubmittingEdit}
                        className="min-h-[44px] py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 text-stone-300 border border-white/10 text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleGenerateChanges}
                        disabled={!editInstructions.trim() || isSubmittingEdit || editCreditCost === null}
                        className="min-h-[44px] py-2.5 px-3 gold-button rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        {isSubmittingEdit ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Applying…</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-3.5 h-3.5" />
                            <span className="tabular-nums">
                              {editCreditCost !== null ? `Generate Changes (${editCreditCost} cr)` : 'Quote Unavailable'}
                            </span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
              );
            })()}

            {currentTemplate && (
              <div className="text-center pt-2">
                <button
                  onClick={handleCreateAgain}
                  className="text-xs text-stone-400 hover:text-[#d4af37] transition-colors inline-flex items-center gap-1.5"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>Create another version with this template</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const GenerationViewerModal: React.FC = () => {
  const {
    activeGeneration,
    setActiveGeneration,
    templates,
    setSelectedTemplate,
    setReportModalGenId,
    refreshUserData,
    refreshGenerations,
    createGeneration,
    wallet,
    setInsufficientCreditsModal,
    minimizeActiveGeneration,
    notifyWhenReadyEnabled,
    notifyPermissionState,
    enableNotifyWhenReady
  } = useApp();

  if (!activeGeneration) return null;

  return (
    <GenerationViewerContent
      gen={activeGeneration}
      setActiveGeneration={setActiveGeneration}
      templates={templates}
      setSelectedTemplate={setSelectedTemplate}
      setReportModalGenId={setReportModalGenId}
      refreshUserData={refreshUserData}
      refreshGenerations={refreshGenerations}
      createGeneration={createGeneration}
      walletBalance={getDisplayedSpendableBalance(wallet)}
      setInsufficientCreditsModal={setInsufficientCreditsModal}
      onMinimize={minimizeActiveGeneration}
      notifyWhenReadyEnabled={notifyWhenReadyEnabled}
      notifyPermissionState={notifyPermissionState}
      onEnableNotify={enableNotifyWhenReady}
    />
  );
};
