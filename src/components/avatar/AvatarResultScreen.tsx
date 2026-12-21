import React, { useState, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  Download,
  Share2,
  Flag,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  MessageCircle,
  ShieldCheck,
  X,
  Clock,
  FolderHeart,
  Minimize2,
  Bell
} from 'lucide-react';
import { AiAvatarDemoResult, AiAvatarJobStage, GenerationState } from '../../types';
import { useApp } from '../../context/AppContext';
import { downloadAuthorizedMedia } from '../../utils/authorizedMediaResolver';
import { AuthorizedAvatarImage, AuthorizedAvatarVideo } from './AuthorizedAvatarMedia';
import {
  createAvatarPollGuardState,
  runGuardedAvatarPoll,
  AvatarPollGuardState
} from './avatarPolling';

interface AvatarResultScreenProps {
  result: AiAvatarDemoResult;
  isVerifiedAdminUser?: boolean;
  onBack: () => void;
  onMinimize?: () => void;
  onOpenCreations?: () => void;
  onRetryVideo?: (generationId: string) => Promise<{ ok: boolean; error?: string }>;
}

const STAGE_STEPS: Array<{ id: AiAvatarJobStage; label: string }> = [
  { id: 'preparing_audio', label: 'Preparing Audio' },
  { id: 'creating_video', label: 'Creating Video' },
  { id: 'saving_result', label: 'Saving Result' },
  { id: 'completed', label: 'Completed' }
];

const CUSTOM_LOOK_STAGE_STEPS: Array<{ id: AiAvatarJobStage; label: string }> = [
  { id: 'creating_look', label: 'Creating Look' },
  { id: 'preparing_audio', label: 'Preparing Audio' },
  { id: 'creating_video', label: 'Creating Video' },
  { id: 'saving_result', label: 'Saving Result' },
  { id: 'completed', label: 'Completed' }
];

export const AvatarResultScreen: React.FC<AvatarResultScreenProps> = ({
  result,
  isVerifiedAdminUser = false,
  onBack,
  onMinimize,
  onOpenCreations,
  onRetryVideo
}) => {
  const {
    pollAiAvatarJob,
    refreshGenerations,
    refreshUserData,
    reportAiAvatarGeneration,
    setActiveTab,
    notifyWhenReadyEnabled,
    notifyPermissionState,
    enableNotifyWhenReady
  } = useApp();

  const [stage, setStage] = useState<AiAvatarJobStage>(result.stage);
  const [status, setStatus] = useState<GenerationState | undefined>(result.status);
  const [resultVideoUrl, setResultVideoUrl] = useState<string | undefined>(result.resultVideoUrl);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(result.errorMessage);
  const [refundStatus, setRefundStatus] = useState<AiAvatarDemoResult['refundStatus']>(result.refundStatus);
  const [creditCost, setCreditCost] = useState<number | undefined>(result.creditCost);
  const [chargeStatus, setChargeStatus] = useState<AiAvatarDemoResult['chargeStatus']>(result.chargeStatus);
  const [providerCostUsd, setProviderCostUsd] = useState<number | undefined>(result.providerCostUsd);
  const [usdToInrRate, setUsdToInrRate] = useState<number | undefined>(result.usdToInrRate);
  const [pollError, setPollError] = useState<string | null>(null);
  const [isManualPolling, setIsManualPolling] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [headSwapFileId, setHeadSwapFileId] = useState<string | undefined>(result.headSwapFileId);
  const [headSwapPreviewUrl, setHeadSwapPreviewUrl] = useState<string | undefined>(result.headSwapPreviewUrl);
  const [videoRetryEligible, setVideoRetryEligible] = useState<boolean>(Boolean(result.videoRetryEligible));
  const [isRetryingVideo, setIsRetryingVideo] = useState<boolean>(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  const isCustomLook = result.mode === 'custom_look';
  const activeSteps = isCustomLook ? CUSTOM_LOOK_STAGE_STEPS : STAGE_STEPS;

  const pollGuardRef = useRef<AvatarPollGuardState>(createAvatarPollGuardState());
  const isMountedRef = useRef(true);
  const activeGenerationIdRef = useRef<string | undefined>(result.generationId);

  const [isDownloading, setIsDownloading] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Likeness or voice consent concern');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeGenerationIdRef.current = result.generationId;
    pollGuardRef.current = createAvatarPollGuardState();
    setStage(result.stage);
    setStatus(result.status);
    setResultVideoUrl(result.resultVideoUrl);
    setErrorMessage(result.errorMessage);
    setRefundStatus(result.refundStatus);
    setCreditCost(result.creditCost);
    setChargeStatus(result.chargeStatus);
    setProviderCostUsd(result.providerCostUsd);
    setUsdToInrRate(result.usdToInrRate);
    setHeadSwapFileId(result.headSwapFileId);
    setHeadSwapPreviewUrl(result.headSwapPreviewUrl);
    setVideoRetryEligible(Boolean(result.videoRetryEligible));
    setRetryError(null);
    setPollError(null);
    setIsManualPolling(false);
  }, [result]);

  // Demo-only progression strictly isolated to isDemoPreview === true
  useEffect(() => {
    if (!result.isDemoPreview) return;
    if (stage === 'completed' || stage === 'failed') return;
    const order: AiAvatarJobStage[] = ['preparing_audio', 'creating_video', 'saving_result', 'completed'];
    const idx = order.indexOf(stage);
    if (idx < 0 || idx >= order.length - 1) return;
    const timer = setTimeout(() => {
      setStage(order[idx + 1]);
    }, 1100);
    return () => clearTimeout(timer);
  }, [result.isDemoPreview, stage]);

  const isLiveJobActive =
    !result.isDemoPreview &&
    Boolean(result.generationId) &&
    stage !== 'completed' &&
    stage !== 'failed' &&
    status !== 'submission_unknown';

  const pollOnce = React.useCallback(
    async (trigger: 'auto' | 'manual' = 'auto') => {
      const targetGenerationId = result.generationId;
      if (!targetGenerationId) return;

      await runGuardedAvatarPoll({
        state: pollGuardRef.current,
        trigger,
        generationId: targetGenerationId,
        pollJob: pollAiAvatarJob,
        onManualLoadingChange: (loading) => {
          if (isMountedRef.current && activeGenerationIdRef.current === targetGenerationId) {
            setIsManualPolling(loading);
          }
        },
        onPollError: (message) => {
          if (isMountedRef.current && activeGenerationIdRef.current === targetGenerationId) {
            setPollError(message);
          }
        },
        onPollSuccess: async (res) => {
          if (!isMountedRef.current || activeGenerationIdRef.current !== targetGenerationId) return;
          if (!res.generation) return;

          setPollError(null);
          const gen = res.generation;
          if (res.stage) setStage(res.stage);
          setStatus(gen.status);
          if (gen.resultMediaUrl) setResultVideoUrl(gen.resultMediaUrl);
          if (gen.error) setErrorMessage(gen.error);
          if (gen.refundStatus) setRefundStatus(gen.refundStatus);
          if (typeof gen.creditCost === 'number') setCreditCost(gen.creditCost);
          if (gen.chargeStatus) setChargeStatus(gen.chargeStatus);
          const resolvedCostUsd = gen.actualProviderCostUsd ?? gen.pricingSnapshot?.estimatedProviderCostUsd;
          if (typeof resolvedCostUsd === 'number' && Number.isFinite(resolvedCostUsd)) {
            setProviderCostUsd(resolvedCostUsd);
          }
          if (typeof gen.pricingSnapshot?.usdToInrRate === 'number' && Number.isFinite(gen.pricingSnapshot.usdToInrRate)) {
            setUsdToInrRate(gen.pricingSnapshot.usdToInrRate);
          }
          if (gen.headSwapFileId) setHeadSwapFileId(gen.headSwapFileId);
          if (gen.headSwapPreviewUrl) setHeadSwapPreviewUrl(gen.headSwapPreviewUrl);
          if (typeof gen.videoRetryEligible === 'boolean') setVideoRetryEligible(gen.videoRetryEligible);

          if (gen.status === 'completed' || gen.status === 'failed' || gen.status === 'submission_unknown') {
            await Promise.allSettled([refreshGenerations(), refreshUserData()]);
          }
        }
      });
    },
    [result.generationId, pollAiAvatarJob, refreshGenerations, refreshUserData]
  );

  // Live backend polling for Mode A real jobs (single stable interval until terminal state)
  useEffect(() => {
    if (!isLiveJobActive) return;

    let cancelled = false;
    const runPoll = async () => {
      if (cancelled) return;
      await pollOnce('auto');
    };

    const interval = setInterval(runPoll, 2500);
    runPoll();

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [isLiveJobActive, pollOnce]);

  // Live elapsed timer for active Avatar jobs
  useEffect(() => {
    if (stage === 'completed' || stage === 'failed' || status === 'submission_unknown') return;
    const baseMs = result.createdAt ? Date.parse(result.createdAt) : Date.now();
    const updateElapsed = () => {
      if (Number.isFinite(baseMs)) {
        setElapsedSeconds(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
      }
    };
    updateElapsed();
    const timer = setInterval(updateElapsed, 1000);
    return () => clearInterval(timer);
  }, [result.createdAt, stage, status]);

  const handleManualStatusRefresh = async () => {
    if (!result.generationId || isManualPolling) return;
    await pollOnce('manual');
  };

  const handleNavigateCreations = () => {
    if (onOpenCreations) {
      onOpenCreations();
    } else {
      setActiveTab('creations');
    }
  };

  const isSubmissionUnknown = !result.isDemoPreview && status === 'submission_unknown';
  const canShareOrDownload = result.isDemoPreview || (stage === 'completed' && !isSubmissionUnknown);

  const handleDownload = async () => {
    if (result.isDemoPreview) {
      setDownloadNotice('Download is disabled in Demo preview (no real MP4 rendered).');
      return;
    }
    if (!resultVideoUrl || isDownloading) {
      setDownloadNotice('Final video file is not ready yet.');
      return;
    }
    setIsDownloading(true);
    setDownloadNotice(null);
    const dl = await downloadAuthorizedMedia({
      rawUrl: resultVideoUrl,
      preferredFilename: `aiprime_avatar_${result.avatarName}_${result.generationId || result.id}`,
      mediaKind: 'video'
    });
    setIsDownloading(false);
    if (dl.ok) {
      setDownloadNotice(`Saved cleanly as ${dl.filename || 'video.mp4'}`);
    } else {
      setDownloadNotice(dl.error || 'Download failed. Please retry.');
    }
  };

  const handleShare = async () => {
    const shareText = `AI-generated Avatar video from AI Prime Studio (${result.avatarName})`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'AI Prime Studio · AI Avatar',
          text: shareText,
          url: window.location.href
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // Ignore clipboard failure in restricted iframe
    }
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(
    `Check out my AI-generated Avatar video from AI Prime Studio: ${window.location.href}`
  )}`;

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setReportError(null);

    if (result.isDemoPreview) {
      setReportSubmitted(true);
      setTimeout(() => {
        setReportSubmitted(false);
        setReportOpen(false);
        setReportDetails('');
      }, 1500);
      return;
    }

    setReportSubmitting(true);
    const res = await reportAiAvatarGeneration({
      generationId: result.generationId,
      reason: reportReason,
      details: reportDetails.trim()
    });
    setReportSubmitting(false);
    if (!res.ok) {
      setReportError(res.error || 'Could not submit report.');
      return;
    }
    setReportSubmitted(true);
    setTimeout(() => {
      setReportSubmitted(false);
      setReportOpen(false);
      setReportDetails('');
    }, 1500);
  };

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 md:px-6 lg:px-8 py-3">
        <div className="max-w-3xl lg:max-w-6xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Back to Avatar Editor"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold font-display text-white truncate">
                {result.isDemoPreview
                  ? 'Avatar Result Preview'
                  : result.mode === 'custom_look'
                  ? 'Custom Look Avatar Result'
                  : result.mode === 'speak_script'
                  ? 'Avatar Speak Script Result'
                  : 'Avatar Lip-Sync Result'}
              </h1>
              <p className="text-xs text-stone-400 truncate">
                {result.isDemoPreview
                  ? 'Demo preview mode · Zero credits charged'
                  : chargeStatus === 'admin_free' || (isVerifiedAdminUser && creditCost === 0)
                  ? 'Admin Test · 0 Credits Deducted · Saved in My Creations'
                  : `Saved in My Creations${typeof creditCost === 'number' ? ` · ${creditCost} Credits` : ''}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onMinimize && stage !== 'completed' && stage !== 'failed' && !result.isDemoPreview && (
              <button
                type="button"
                onClick={onMinimize}
                className="min-h-[44px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                aria-label="Minimize to background"
              >
                <Minimize2 className="w-4 h-4 text-[#f5d77f]" />
                <span>Minimize</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-rose-950/50 border border-white/10 hover:border-rose-500/40 text-xs font-semibold text-stone-200 hover:text-rose-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Flag className="w-4 h-4 text-rose-400" />
              <span>Report / Flag</span>
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-3xl lg:max-w-6xl mx-auto px-4 md:px-6 lg:px-8 pt-5 space-y-5">
        {!result.isDemoPreview && (chargeStatus === 'admin_free' || (isVerifiedAdminUser && creditCost === 0)) && (
          <div className="rounded-2xl border border-emerald-500/45 bg-emerald-950/45 px-4 py-3 text-xs text-emerald-100 space-y-1">
            <div className="flex items-center gap-2 font-extrabold tracking-wide text-emerald-300">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED</span>
            </div>
            <p className="text-[11.5px] text-emerald-200/90">
              {typeof providerCostUsd === 'number'
                ? `Actual Provider Cost: $${providerCostUsd.toFixed(4)} USD${
                    typeof usdToInrRate === 'number' && usdToInrRate > 0
                      ? ` (~₹${(providerCostUsd * usdToInrRate).toFixed(2)} INR)`
                      : ''
                  } · Customer Balance Deducted: 0 Credits`
                : 'Provider usage cost is tracked separately under Admin Test Logs · Customer Balance Deducted: 0 Credits'}
            </p>
          </div>
        )}

        {/* Stage Switcher strictly ONLY for Demo Preview */}
        {result.isDemoPreview && (
          <div className="p-3.5 rounded-2xl bg-[#12151D] border border-white/10 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-white">Pipeline Status (Demo Inspector)</span>
              <span className="text-stone-400">Tap any state to inspect UI</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                ...STAGE_STEPS,
                { id: 'failed' as AiAvatarJobStage, label: 'Failed' }
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStage(item.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                    stage === item.id
                      ? item.id === 'failed'
                        ? 'bg-rose-600 text-white'
                        : 'bg-[#d4af37] text-black'
                      : 'bg-[#07080C] text-stone-300 border border-white/10 hover:border-white/25'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="space-y-5 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start">
        {/* Private Preview / Live Video Card */}
        <section className="rounded-3xl overflow-hidden bg-[#12151D] border border-purple-500/35 shadow-2xl lg:col-span-5 lg:sticky lg:top-24">
          <div className="relative aspect-[9/16] max-h-[520px] lg:max-h-[calc(100vh-14rem)] w-full bg-[#090A0F] flex items-center justify-center overflow-hidden">
            {stage === 'completed' && !result.isDemoPreview && resultVideoUrl ? (
              <AuthorizedAvatarVideo src={resultVideoUrl} className="w-full h-full object-contain bg-black" />
            ) : (
              <>
                <AuthorizedAvatarImage
                  src={isCustomLook && headSwapPreviewUrl ? headSwapPreviewUrl : result.avatarPhotoUrl}
                  alt={result.avatarName}
                  className={`w-full h-full object-cover ${
                    stage !== 'completed' || isSubmissionUnknown ? 'brightness-50 blur-[2px]' : ''
                  }`}
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-black/40" />
              </>
            )}

            {/* Mandatory AI-generated Transparency Label + Private Output Tag (flex-wrap prevents 360px overlap) */}
            <div className="absolute top-3 inset-x-3 z-10 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-black/75 backdrop-blur-md border border-white/20 text-[11px] sm:text-xs font-bold text-white">
                <Sparkles className="w-3.5 h-3.5 text-[#f5d77f] shrink-0" />
                <span>AI-generated · AI Prime Studio</span>
              </div>

              <div className="px-2.5 py-1 rounded-xl bg-black/75 border border-white/15 text-[11px] font-semibold text-purple-200">
                {result.isDemoPreview ? 'Private Demo Preview' : 'Private Studio Output'}
              </div>
            </div>

            {/* Submission Unknown Overlay (Freeze state — zero auto-refund / zero retry) */}
            {isSubmissionUnknown && (
              <div className="absolute inset-0 z-10 flex items-center justify-center p-6 text-center">
                <div className="max-w-sm space-y-3 bg-black/75 backdrop-blur-md p-5 rounded-2xl border border-amber-400/45">
                  <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-950/80 border border-amber-400/60 flex items-center justify-center">
                    <Clock className="w-6 h-6 text-amber-300" />
                  </div>
                  <h2 className="text-base font-extrabold text-white">Submission Verification In Progress</h2>
                  <p className="text-xs text-stone-300 leading-relaxed">
                    {errorMessage ||
                      'Provider request timed out before returning a job ID. Held safely in My Creations to prevent duplicate charges or retries.'}
                  </p>
                </div>
              </div>
            )}

            {/* Center Stage Status Overlay */}
            {!isSubmissionUnknown && stage !== 'completed' && stage !== 'failed' && (
              <div className="absolute inset-0 z-10 flex items-center justify-center p-6 text-center">
                <div className="max-w-xs space-y-3">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-black/70 border border-[#d4af37]/50 flex items-center justify-center">
                    <RefreshCw className="w-7 h-7 text-[#f5d77f] animate-spin" />
                  </div>
                  <h2 className="text-lg font-extrabold text-white">
                    {activeSteps.find((s) => s.id === stage)?.label}
                  </h2>
                  <p className="text-xs text-stone-300">
                    {stage === 'creating_look' && 'Applying your face to the selected Avatar Look template...'}
                    {stage === 'preparing_audio' &&
                      (isCustomLook
                        ? 'Preparing your speech audio for natural lip-sync...'
                        : result.mode === 'speak_script'
                        ? result.voiceMode === 'my_voice'
                          ? 'Generating speech in your saved voice with OmniVoice...'
                          : 'Synthesizing studio preset voice audio...'
                        : 'Preparing audio track for lip-sync alignment...')}
                    {stage === 'creating_video' &&
                      (result.isDemoPreview
                        ? 'Rendering avatar facial motion (Demo preview)...'
                        : isCustomLook
                        ? 'Creating your talking AI Avatar video...'
                        : 'WaveSpeed InfiniteTalk Fast is rendering your talking video...')}
                    {stage === 'saving_result' && 'Saving verified video privately to your Creations library...'}
                  </p>
                </div>
              </div>
            )}

            {stage === 'failed' && !isSubmissionUnknown && (
              <div className="absolute inset-0 z-10 flex items-center justify-center p-6 text-center">
                <div className="max-w-sm space-y-3 bg-black/75 backdrop-blur-md p-5 rounded-2xl border border-rose-500/45">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-950/80 border border-rose-500/60 flex items-center justify-center">
                    <AlertTriangle className="w-7 h-7 text-rose-400" />
                  </div>
                  <h2 className="text-lg font-extrabold text-white">Generation Failed</h2>
                  <p className="text-xs text-stone-300">
                    {errorMessage || 'Provider failed to generate this Avatar video.'}
                  </p>
                  <div className="p-3 rounded-xl bg-black/70 border border-emerald-500/40 text-xs text-emerald-300 inline-flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>
                      {result.isDemoPreview
                        ? 'UI preview mode · No credits charged'
                        : refundStatus === 'refunded'
                        ? typeof creditCost === 'number' && creditCost > 0
                          ? `${creditCost} Credits automatically refunded`
                          : 'Credits automatically refunded'
                        : refundStatus === 'refund_pending'
                        ? 'Credit refund pending verification — check Wallet or Support'
                        : creditCost === 0
                        ? 'No credits charged'
                        : 'Refund verification in progress — check Wallet'}
                    </span>
                  </div>
                  {isCustomLook &&
                    videoRetryEligible &&
                    headSwapFileId &&
                    onRetryVideo &&
                    result.generationId && (
                      <div className="pt-1 space-y-1.5">
                        <button
                          type="button"
                          disabled={isRetryingVideo}
                          onClick={async () => {
                            setIsRetryingVideo(true);
                            setRetryError(null);
                            const r = await onRetryVideo(result.generationId!);
                            setIsRetryingVideo(false);
                            if (!r.ok) {
                              setRetryError(r.error || 'Could not retry video right now.');
                            }
                          }}
                          className="w-full min-h-[48px] rounded-xl bg-gradient-to-b from-[#ffd95a] to-[#f0a800] px-4 text-xs font-extrabold text-[#1a1203] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                        >
                          <RefreshCw className={`h-4 w-4 ${isRetryingVideo ? 'animate-spin' : ''}`} />
                          <span>{isRetryingVideo ? 'Retrying Video…' : 'Retry Video Only (Same Avatar Look)'}</span>
                        </button>
                        {retryError && <p className="text-[11px] text-rose-300">{retryError}</p>}
                      </div>
                    )}
                </div>
              </div>
            )}

            {stage === 'completed' && result.isDemoPreview && (
              <div className="absolute bottom-4 inset-x-4 z-10 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" /> Completed (Demo Preview)
                  </p>
                  <p className="text-xs text-stone-200 mt-0.5">
                    {result.avatarName} · {result.mode === 'speak_script' ? 'Speak My Script' : 'Sing / Lip-Sync'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Mode B Script Summary */}
          {result.mode === 'speak_script' && (result.spokenScript || result.presetVoiceLabel || result.voiceMode) && (
            <div className="px-4 pt-3 pb-1 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="min-w-0 flex-1">
                <p className="text-stone-400 font-semibold">
                  {result.voiceMode === 'my_voice'
                    ? `My Voice (OmniVoice)${result.voiceLanguage ? ` · ${result.voiceLanguage}` : ''}`
                    : `${result.presetVoiceLabel || result.presetVoiceId || 'AI Preset Voice'}${result.voiceLanguage ? ` · ${result.voiceLanguage}` : ''}`}
                </p>
                {result.spokenScript && (
                  <p className="text-stone-200 line-clamp-2 mt-0.5">“{result.spokenScript}”</p>
                )}
              </div>
              {stage === 'completed' && (
                <span className="px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/35 text-[11px] font-semibold text-emerald-300 shrink-0">
                  Final settled cost
                </span>
              )}
            </div>
          )}

          {/* Pipeline Progress Bar */}
          <div className={`p-4 border-t border-white/10 grid gap-2 text-center ${isCustomLook ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-4'}`}>
            {activeSteps.map((step, index) => {
              const currentIdx = activeSteps.findIndex((s) => s.id === stage);
              const isDone =
                !isSubmissionUnknown &&
                (stage === 'completed' || (currentIdx >= 0 && index <= currentIdx));
              return (
                <div
                  key={step.id}
                  className={`p-2 rounded-xl text-[11px] font-bold border ${
                    stage === 'failed' || isSubmissionUnknown
                      ? 'bg-[#07080C] border-white/10 text-stone-500'
                      : isDone
                      ? 'bg-emerald-950/40 border-emerald-500/45 text-emerald-200'
                      : 'bg-[#07080C] border-white/10 text-stone-400'
                  }`}
                >
                  {step.label}
                </div>
              );
            })}
          </div>
        </section>

        <div className="space-y-5 lg:col-span-7 min-w-0">

        {/* Background-Safe Minimize & Patience Banner during Live Avatar Render */}
        {isLiveJobActive && (
          <section className="rounded-2xl bg-[#12151D] border border-white/10 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-stone-200">
                Cloud rendering · Usually takes 2–4 minutes
              </span>
              <span className="text-xs font-mono tabular-nums text-[#f5d77f]">
                Elapsed: {elapsedSeconds >= 60 ? `${Math.floor(elapsedSeconds / 60)}m ${elapsedSeconds % 60}s` : `${elapsedSeconds}s`}
              </span>
            </div>
            <p className="text-xs text-stone-400 leading-relaxed">
              Tap <strong className="text-white">Minimize</strong> to keep using other sections while we track progress live and notify you here. If you close the app, rendering stays safe with the provider and finishes saving to <strong className="text-[#f5d77f]">My Creations</strong> when you reopen the app.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              {onMinimize && (
                <button
                  type="button"
                  onClick={onMinimize}
                  className="flex-1 min-h-[44px] py-2.5 px-4 rounded-xl gold-button text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Minimize2 className="w-4 h-4" />
                  <span>Minimize & Continue in Background</span>
                </button>
              )}
              {notifyPermissionState !== 'unsupported' && notifyPermissionState !== 'denied' && (
                <button
                  type="button"
                  onClick={enableNotifyWhenReady}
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
          </section>
        )}

        {/* Download, My Creations & Share (with WhatsApp destination) */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <button
            type="button"
            disabled={isDownloading || !canShareOrDownload}
            onClick={handleDownload}
            className="min-h-[48px] py-3 px-4 rounded-2xl gold-button text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isDownloading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            <span>{isDownloading ? 'Saving MP4…' : 'Download'}</span>
          </button>

          <button
            type="button"
            onClick={handleNavigateCreations}
            className="min-h-[48px] py-3 px-4 rounded-2xl bg-[#1B1F29] hover:bg-[#252A38] border border-[#d4af37]/35 text-sm font-bold text-[#f5d77f] flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <FolderHeart className="w-4 h-4" />
            <span>Open My Creations</span>
          </button>

          {canShareOrDownload ? (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[48px] py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              <span>WhatsApp</span>
            </a>
          ) : (
            <button
              type="button"
              disabled
              className="min-h-[48px] py-3 px-4 rounded-2xl bg-emerald-600/40 text-white/60 text-sm font-bold flex items-center justify-center gap-2 cursor-not-allowed"
            >
              <MessageCircle className="w-4 h-4" />
              <span>WhatsApp</span>
            </button>
          )}

          <button
            type="button"
            disabled={!canShareOrDownload}
            onClick={handleShare}
            className="min-h-[48px] py-3 px-4 rounded-2xl bg-[#1B1F29] hover:bg-[#252A38] border border-white/15 text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Share2 className="w-4 h-4" />
            <span>{copiedShare ? 'Link Copied' : 'Share'}</span>
          </button>
        </section>

        {pollError && isLiveJobActive && (
          <div className="p-3 rounded-xl bg-[#12151D] border border-amber-500/35 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>{pollError}</span>
            <button
              type="button"
              disabled={isManualPolling}
              onClick={handleManualStatusRefresh}
              className="min-h-[36px] px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 font-bold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isManualPolling ? 'animate-spin' : ''}`} />
              <span>Check Status Now</span>
            </button>
          </div>
        )}

        {downloadNotice && (
          <div className="p-3 rounded-xl bg-[#12151D] border border-amber-500/35 text-xs text-amber-200 text-center">
            {downloadNotice}
          </div>
        )}
        </div>
        </div>
      </div>

      {/* In-App Report / Flag Dialog */}
      {reportOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="relative w-full max-w-sm bg-[#12151D] border border-white/15 rounded-3xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white font-bold text-sm">
                <Flag className="w-4 h-4 text-rose-400" />
                <span>Report / Flag AI Avatar Output</span>
              </div>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-stone-400 hover:text-white cursor-pointer"
                aria-label="Close report dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!reportSubmitted ? (
              <form onSubmit={handleSubmitReport} className="space-y-3">
                {reportError && (
                  <p className="text-xs text-rose-300 bg-rose-950/60 border border-rose-500/40 p-2 rounded-lg">
                    {reportError}
                  </p>
                )}

                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#07080C] border border-white/15 text-xs text-white"
                >
                  <option value="Likeness or voice consent concern">Likeness or voice consent concern</option>
                  <option value="Lip-sync or audio defect">Lip-sync or audio defect</option>
                  <option value="Inappropriate or unsafe content">Inappropriate or unsafe content</option>
                  <option value="Other quality concern">Other quality concern</option>
                </select>

                <textarea
                  rows={3}
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="Optional details..."
                  className="w-full p-3 rounded-xl bg-[#07080C] border border-white/15 text-xs text-white placeholder-stone-500"
                />

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    className="flex-1 min-h-[44px] rounded-xl bg-white/10 text-xs font-bold text-stone-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={reportSubmitting}
                    className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                  >
                    {reportSubmitting ? 'Submitting…' : 'Submit Flag'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="py-5 text-center space-y-2">
                <CheckCircle2 className="w-9 h-9 text-emerald-400 mx-auto" />
                <p className="text-sm font-bold text-white">
                  {result.isDemoPreview ? 'Flag Recorded (Demo Preview)' : 'Report Submitted'}
                </p>
                <p className="text-xs text-stone-400">
                  {result.isDemoPreview
                    ? 'In live mode this submits directly to safety review via /api/reports.'
                    : 'Your safety report has been recorded for review.'}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
