import React, { useState, useRef, useEffect } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ChevronRight,
  FolderOpen,
  HelpCircle,
  Info,
  Layers,
  Lock,
  Mic,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  Wallet
} from 'lucide-react';
import { AiAvatarProfile, AiAvatarDemoResult, AiAvatarQuoteResponse } from '../../types';
import { useApp } from '../../context/AppContext';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';
import { AuthorizedAvatarImage } from './AuthorizedAvatarMedia';
import { AvatarAudioRecorderCard } from './AvatarAudioRecorderCard';
import type { ConvertedRecordedAudio } from './avatarMediaCapture';
// Served from /public so this module stays importable by Node-side audit scripts (no asset import).
const MODE_A_ART_URL = '/avatar/avatar_modea_art.webp';
import {
  AvatarPageHeader,
  AvatarScreenShell,
  FOCUS,
  FRAME,
  FRAME_OFF,
  GOLD_CTA,
  GOLD_OFF,
  InfoChip,
  INNER,
  INNER_OFF,
  PermissionRow,
  PURPLE_CTA,
  PURPLE_OFF
} from './avatarUi';

const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

function createJobSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `job_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected audio file.'));
    reader.readAsDataURL(file);
  });
}

export function shouldPreserveAvatarIdempotencyKey(res: {
  status?: number;
  code?: string;
  refunded?: boolean;
  refundStatus?: string;
}): boolean {
  if (!res.status) return true;
  if (
    res.code === 'IDEMPOTENCY_IN_PROGRESS' ||
    res.code === 'PREVIOUS_ATTEMPT_REFUND_PENDING' ||
    res.code === 'AUTHORITATIVE_DB_UNAVAILABLE' ||
    res.code === 'IDEMPOTENCY_LEASE_PREEMPTED'
  ) {
    return true;
  }
  if (res.status >= 500 && res.status !== 501 && !res.refunded && res.refundStatus !== 'refunded') {
    return true;
  }
  return false;
}

interface LipSyncScreenProps {
  avatars: AiAvatarProfile[];
  walletBalance: number;
  isVerifiedAdminUser?: boolean;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  isGateOff: boolean;
  isModeAReady: boolean;
  onRequireAuth: () => void;
  onBack: () => void;
  onCreateNewAvatar: () => void;
  onPreviewResult: (result: AiAvatarDemoResult) => void;
}

export const LipSyncScreen: React.FC<LipSyncScreenProps> = ({
  avatars,
  walletBalance,
  isVerifiedAdminUser = false,
  isAuthenticated,
  isDemoMode,
  isGateOff,
  isModeAReady,
  onRequireAuth,
  onBack,
  onCreateNewAvatar,
  onPreviewResult
}) => {
  const { getAiAvatarQuote, startAiAvatarLipSync, setInsufficientCreditsModal } = useApp();
  const atProfileLimit = avatars.length >= 5;

  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(avatars[0]?.id || '');
  const [audioName, setAudioName] = useState<string>('');
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>('');
  const [audioBase64, setAudioBase64] = useState<string>('');
  const [audioRightsAccepted, setAudioRightsAccepted] = useState<boolean>(false);
  const [jobSessionId, setJobSessionId] = useState<string>(() => createJobSessionId());
  const [visualDirection, setVisualDirection] = useState<string>('');

  const [quote, setQuote] = useState<AiAvatarQuoteResponse | null>(null);
  const [quoteExpiredNow, setQuoteExpiredNow] = useState<number>(() => Date.now());
  const [isQuoting, setIsQuoting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isBusy = isSubmitting || isQuoting;
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [priceIncreasePrompt, setPriceIncreasePrompt] = useState<{
    previousCredits: number;
    newRequiredCredits: number;
    quote?: AiAvatarQuoteResponse;
  } | null>(null);

  const [directionOpen, setDirectionOpen] = useState(false);
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);

  const audioInputRef = useRef<HTMLInputElement>(null);
  const audioBlobUrlRef = useRef<string | null>(null);
  const quoteInFlightRef = useRef<boolean>(false);
  const submitInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    if (avatars.length > 0 && !avatars.some((a) => a.id === selectedAvatarId)) {
      setSelectedAvatarId(avatars[0].id);
    }
  }, [avatars, selectedAvatarId]);

  useEffect(() => {
    return () => {
      if (audioBlobUrlRef.current) {
        URL.revokeObjectURL(audioBlobUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!quote?.expiresAt) return;
    const expiryMs = Date.parse(quote.expiresAt);
    if (!Number.isFinite(expiryMs)) return;
    const remainingMs = expiryMs - Date.now();
    if (remainingMs <= 0) {
      setQuoteExpiredNow(Date.now());
      return;
    }
    const timer = setTimeout(() => setQuoteExpiredNow(Date.now()), remainingMs + 50);
    return () => clearTimeout(timer);
  }, [quote?.expiresAt]);

  const selectedAvatar = avatars.find((a) => a.id === selectedAvatarId) || avatars[0];
  const quoteExpiryMs = quote?.expiresAt ? Date.parse(quote.expiresAt) : NaN;
  const isQuoteExpired = Boolean(quote && Number.isFinite(quoteExpiryMs) && quoteExpiredNow >= quoteExpiryMs);

  const requiredCreditsForAction = priceIncreasePrompt
    ? priceIncreasePrompt.newRequiredCredits
    : quote?.creditsRequired;
  const hasInsufficientCredits =
    !isDemoMode &&
    !isVerifiedAdminUser &&
    typeof requiredCreditsForAction === 'number' &&
    walletBalance < requiredCreditsForAction;

  const handleAudioSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    setFormError(null);
    setPriceIncreasePrompt(null);
    setIdempotencyKey(null);
    setAudioRightsAccepted(false);

    if (file.size > MAX_AUDIO_BYTES) {
      setFormError('Audio file must be 20 MB or smaller (MP3, WAV, M4A, AAC, OGG).');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (!dataUrl.startsWith('data:audio/')) {
        setFormError('Please select a valid audio track (MP3, WAV, M4A, AAC, or OGG).');
        return;
      }
      if (audioBlobUrlRef.current) {
        URL.revokeObjectURL(audioBlobUrlRef.current);
      }
      const localUrl = URL.createObjectURL(file);
      audioBlobUrlRef.current = localUrl;

      setAudioName(file.name);
      setAudioPreviewUrl(localUrl);
      setAudioBase64(dataUrl);
      setQuote(null);
      setJobSessionId(createJobSessionId());
      setRecorderOpen(false);
    } catch {
      setFormError('Could not read the selected audio track.');
    }
  };

  const handleUseRecordedAudio = (recording: ConvertedRecordedAudio) => {
    setFormError(null);
    setPriceIncreasePrompt(null);
    setIdempotencyKey(null);
    setAudioRightsAccepted(false);

    if (audioBlobUrlRef.current) {
      URL.revokeObjectURL(audioBlobUrlRef.current);
    }
    const localUrl = URL.createObjectURL(recording.blob);
    audioBlobUrlRef.current = localUrl;

    setAudioName(recording.fileName);
    setAudioPreviewUrl(localUrl);
    setAudioBase64(recording.dataUrl);
    setQuote(null);
    setJobSessionId(createJobSessionId());
    setRecorderOpen(false);
  };

  const handlePreviewPrice = async () => {
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!selectedAvatar || selectedAvatar.isLocalDemo) {
      setFormError('Please create and select a saved Avatar Profile first.');
      return;
    }
    if (!audioBase64 && !quote?.audioFileId) {
      setFormError('Please upload a song or audio clip to preview live pricing.');
      return;
    }
    if (!audioRightsAccepted) {
      setFormError('Please tick the confirmation box below to continue.');
      return;
    }
    if (quoteInFlightRef.current || submitInFlightRef.current || isQuoting || isSubmitting) return;

    quoteInFlightRef.current = true;
    setFormError(null);
    setPriceIncreasePrompt(null);
    setIsQuoting(true);

    try {
      const res = await getAiAvatarQuote({
        profileId: selectedAvatar.id,
        jobSessionId,
        ...(quote?.audioFileId
          ? { audioFileId: quote.audioFileId }
          : { audioBase64, audioFileName: audioName || 'track.mp3' }),
        audioRightsAcknowledged: audioRightsAccepted,
        visualDirection: visualDirection.trim() || undefined
      });
      if (!res.ok || !res.quote) {
        setFormError(res.error || 'Unable to fetch official WaveSpeed pricing quote.');
        return;
      }
      setQuote(res.quote);
      setQuoteExpiredNow(Date.now());
    } finally {
      quoteInFlightRef.current = false;
      setIsQuoting(false);
    }
  };

  const submitGeneration = async (confirmedOverrideCredits?: number) => {
    if (submitInFlightRef.current || isSubmitting) return;

    if (!selectedAvatar) {
      setFormError('Please select or create an Avatar Profile first.');
      return;
    }
    if (!audioPreviewUrl) {
      setFormError('Please upload a song or audio clip to lip-sync.');
      return;
    }
    if (!audioRightsAccepted) {
      setFormError('Please confirm audio rights ownership/permission before generating.');
      return;
    }

    // Pure visitor UI preview when AI_AVATAR_ENABLED=false
    if (!isAuthenticated && isDemoMode) {
      setFormError(null);
      onPreviewResult({
        id: `avatar_lipsync_demo_${Date.now()}`,
        mode: 'lip_sync',
        avatarName: selectedAvatar.name,
        avatarPhotoUrl: selectedAvatar.preparedAvatarPreviewUrl || selectedAvatar.photoPreviewUrl,
        audioName: audioName || 'Uploaded Audio Track',
        visualDirection: visualDirection.trim() || undefined,
        stage: 'creating_video',
        createdAt: new Date().toISOString(),
        isDemoPreview: true
      });
      return;
    }

    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }

    if (selectedAvatar.isLocalDemo) {
      setFormError('Please save a real Avatar Profile first.');
      return;
    }

    if (isGateOff || !isModeAReady) {
      setFormError('AI Avatar Mode A is currently unavailable on the server.');
      return;
    }

    if (confirmedOverrideCredits === undefined) {
      if (!quote) {
        setFormError('Your price is still being calculated. Please wait a moment and tap Generate again.');
        return;
      }
      if (isQuoteExpired) {
        setFormError('Your price is being refreshed. Please wait a moment and tap Generate again.');
        return;
      }
    }

    const expectedCredits = confirmedOverrideCredits ?? quote?.creditsRequired ?? 0;
    if (!isVerifiedAdminUser && walletBalance < expectedCredits) {
      setFormError(
        `Insufficient credits. Need ${expectedCredits} Credits, available balance is ${walletBalance} Credits.`
      );
      return;
    }

    const activeIdemKey = idempotencyKey || `av_sync_${jobSessionId}_${Date.now()}`;
    if (!idempotencyKey) {
      setIdempotencyKey(activeIdemKey);
    }

    submitInFlightRef.current = true;
    setFormError(null);
    setIsSubmitting(true);

    try {
      const activeQuote = priceIncreasePrompt?.quote || quote;
      const res = await startAiAvatarLipSync({
        profileId: selectedAvatar.id,
        jobSessionId,
        ...(activeQuote?.quoteId ? { quoteId: activeQuote.quoteId } : {}),
        ...(activeQuote?.audioFileId
          ? { audioFileId: activeQuote.audioFileId }
          : { audioBase64, audioFileName: audioName || 'track.mp3' }),
        audioRightsAcknowledged: audioRightsAccepted,
        visualDirection: visualDirection.trim() || undefined,
        confirmedCreditCost: confirmedOverrideCredits ?? quote?.creditsRequired,
        idempotencyKey: activeIdemKey
      });

      if (!res.ok) {
        if (res.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED' && res.priceIncrease) {
          if (res.priceIncrease.quote) {
            setQuote(res.priceIncrease.quote);
            setQuoteExpiredNow(Date.now());
          }
          setPriceIncreasePrompt({
            previousCredits: res.priceIncrease.previousCredits,
            newRequiredCredits: res.priceIncrease.newRequiredCredits,
            quote: res.priceIncrease.quote
          });
          return;
        }

        const preserveKey = shouldPreserveAvatarIdempotencyKey(res);
        if (!preserveKey) {
          setIdempotencyKey(null);
        }

        const baseMsg = res.error || 'Could not start Lip-Sync video generation.';
        if (res.refunded || res.refundStatus === 'refunded') {
          setFormError(`${baseMsg} Credits have been automatically refunded to your wallet.`);
        } else if (res.code === 'PREVIOUS_ATTEMPT_REFUND_PENDING') {
          setFormError(`${baseMsg} Your previous attempt refund is still finalizing.`);
        } else {
          setFormError(baseMsg);
        }
        return;
      }

      if (res.generation) {
        setPriceIncreasePrompt(null);
        onPreviewResult({
          id: res.generation.id,
          generationId: res.generation.id,
          mode: 'lip_sync',
          avatarProfileId: selectedAvatar.id,
          avatarName: selectedAvatar.name,
          avatarPhotoUrl: selectedAvatar.preparedAvatarPreviewUrl || selectedAvatar.photoPreviewUrl,
          audioName: audioName || 'Uploaded Audio Track',
          visualDirection: visualDirection.trim() || undefined,
          resultVideoUrl: res.generation.resultMediaUrl,
          creditCost: res.generation.creditCost,
          chargeStatus: res.generation.chargeStatus,
          providerCostUsd:
            res.generation.actualProviderCostUsd ??
            res.generation.pricingSnapshot?.estimatedProviderCostUsd ??
            activeQuote?.providerDiscountedPriceUsd,
          usdToInrRate: res.generation.pricingSnapshot?.usdToInrRate ?? activeQuote?.usdToInrRate,
          stage: res.stage || 'creating_video',
          status: res.generation.status,
          providerStatus: res.generation.providerStatus,
          submissionState: res.generation.submissionState,
          refundStatus: res.generation.refundStatus,
          createdAt: res.generation.createdAt,
          completedAt: res.generation.completedAt,
          isDemoPreview: false,
          errorMessage: res.generation.error || res.message
        });
      }
    } finally {
      submitInFlightRef.current = false;
      setIsSubmitting(false);
    }
  };

  const canPreviewLivePrice =
    Boolean(audioPreviewUrl && selectedAvatar && audioRightsAccepted) &&
    !isQuoting &&
    !isSubmitting &&
    !isGateOff &&
    isModeAReady;

  const canSubmitLiveGeneration =
    !isSubmitting &&
    !isQuoting &&
    Boolean(selectedAvatar && audioPreviewUrl && audioRightsAccepted) &&
    !isGateOff &&
    isModeAReady &&
    Boolean(quote) &&
    !isQuoteExpired &&
    !hasInsufficientCredits;

  const generateDisabled = isDemoMode
    ? isSubmitting || isQuoting || !selectedAvatar || !audioPreviewUrl || !audioRightsAccepted
    : !canSubmitLiveGeneration;

  // AUTO PRICE (no separate "Preview Price" step): once the audio is added and the one rights tick is done, the
  // live price is fetched automatically from the same server quote. The server still re-validates the quote,
  // credits and rights at Generate time, so billing safety is unchanged.
  const autoQuoteSigRef = useRef<string>('');
  const autoQuoteSignature = [
    selectedAvatar?.id || '',
    jobSessionId,
    audioName,
    audioBase64.length,
    audioRightsAccepted ? 1 : 0,
    quote?.quoteId || (quote ? 'q' : 'noquote')
  ].join('|');
  useEffect(() => {
    if (isDemoMode || !isAuthenticated || !canPreviewLivePrice) return;
    if (priceIncreasePrompt) return;
    if (quote && !isQuoteExpired) return;
    const sig = `${autoQuoteSignature}|${isQuoteExpired ? 'expired' : 'fresh'}`;
    if (autoQuoteSigRef.current === sig) return; // this exact input set was already tried (prevents error loops)
    const timer = setTimeout(() => {
      autoQuoteSigRef.current = sig;
      void handlePreviewPrice();
    }, 500);
    return () => clearTimeout(timer);
  }, [autoQuoteSignature, canPreviewLivePrice, isQuoteExpired, priceIncreasePrompt, isDemoMode, isAuthenticated]);

  const retryPrice = () => {
    autoQuoteSigRef.current = '';
    void handlePreviewPrice();
  };

  return (
    <AvatarScreenShell size="wide">
      <AvatarPageHeader onBack={onBack} backLabel="Back to AI Avatar Studio">
        Sing / Lip-Sync
        <br />
        with My Audio
      </AvatarPageHeader>

      {isVerifiedAdminUser && (
        <div className="mb-3 rounded-2xl border border-emerald-500/45 bg-emerald-950/45 px-3.5 py-2.5 text-xs text-emerald-100 space-y-0.5">
          <div className="flex items-center gap-2 font-extrabold tracking-wide text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED</span>
          </div>
          <p className="text-[11px] text-emerald-200/90">
            {quote
              ? `Actual Provider Cost: $${quote.providerDiscountedPriceUsd.toFixed(4)} USD${
                  quote.usdToInrRate ? ` (~₹${(quote.providerDiscountedPriceUsd * quote.usdToInrRate).toFixed(2)} INR)` : ''
                } · Customer Rate Ref: ${quote.creditsRequired} Credits`
              : 'Server-verified Owner/Admin session · Provider cost shown once audio is added (0 wallet credits charged).'}
          </p>
        </div>
      )}

      {formError && (
        <div role="alert" className="mb-3 flex items-center gap-2.5 rounded-2xl border border-rose-500/45 bg-rose-950/60 p-3.5 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      <div className="space-y-3 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start">
      {/* Left Column: Avatar Selection, Audio Upload / Recording & Rights */}
      <div className="space-y-3 lg:col-span-6 min-w-0">
      {/* My Avatar */}
      {avatars.length === 0 ? (
        <button type="button" onClick={onCreateNewAvatar} className={`${FRAME} mb-3 block w-full cursor-pointer text-left ${FOCUS}`}>
          <span className={`${INNER} flex min-h-[52px] items-center gap-3 px-3`}>
            <span className="flex-1 text-base font-bold text-white">Create My Avatar first</span>
            <ChevronRight className="h-5 w-5 text-white" aria-hidden="true" />
          </span>
        </button>
      ) : (
        <div className="mb-3">
          <div className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1">
            {avatars.map((avatar) => {
              const isSelected = selectedAvatar?.id === avatar.id;
              return (
                <button
                  key={avatar.id}
                  type="button"
                  aria-pressed={isSelected}
                  disabled={isBusy}
                  onClick={() => {
                    setSelectedAvatarId(avatar.id);
                    setQuote(null);
                    setPriceIncreasePrompt(null);
                    setIdempotencyKey(null);
                  }}
                  className={`${isSelected ? FRAME : FRAME_OFF} min-w-[190px] shrink-0 cursor-pointer text-left ${avatars.length === 1 ? 'w-full' : ''} ${FOCUS}`}
                >
                  <span className={`${isSelected ? INNER : INNER_OFF} flex min-h-[52px] items-center gap-3 px-2.5`}>
                    <AuthorizedAvatarImage src={avatar.preparedAvatarPreviewUrl || avatar.photoPreviewUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover object-top ring-1 ring-white/30" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-bold leading-tight text-white">{avatar.name}</span>
                      {!avatar.preparedAvatarPreviewUrl && avatar.pendingLookTemplateId && (
                        <span className="block truncate text-[11px] font-semibold text-purple-300">Look Pending</span>
                      )}
                    </span>
                    {avatars.length === 1 && <ChevronRight className="h-5 w-5 text-white" aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            disabled={isBusy || atProfileLimit}
            onClick={onCreateNewAvatar}
            className={`mt-1 min-h-11 cursor-pointer rounded-xl px-2 text-xs font-bold text-[#f5d77f] hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
          >
            {atProfileLimit ? '5 / 5 Profiles Saved' : '+ New Avatar'}
          </button>
        </div>
      )}

      {/* Add audio */}
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/*"
        onChange={handleAudioSelect}
        className="hidden"
      />
      <div className={FRAME}>
        <div className={`${INNER} px-3 pb-3 pt-2 text-center`}>
          <span className="relative mx-auto block aspect-[246/111] w-[88%] max-w-[360px] overflow-hidden rounded-xl">
            <img src={MODE_A_ART_URL} alt="" className="absolute inset-0 h-full w-full object-cover" />
          </span>
          <p className="mt-1 text-xl font-extrabold text-white">Add Your Audio</p>
          {audioPreviewUrl ? (
            <div className="mt-2 space-y-2 text-left">
              <p className="truncate text-center text-[13px] font-semibold text-cyan-200">{audioName}</p>
              <audio controls src={audioPreviewUrl} className="h-10 w-full" />
            </div>
          ) : (
            <p className="text-[13px] text-stone-300">Upload any music or audio clip.</p>
          )}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            setRecorderOpen(false);
            audioInputRef.current?.click();
          }}
          className={`${FRAME} block cursor-pointer disabled:opacity-60 ${FOCUS}`}
        >
          <span className={`${INNER} flex min-h-[96px] flex-col items-center justify-center gap-1.5 px-2 py-2.5 text-center`}>
            <span className="flex items-center gap-1.5 text-fuchsia-300">
              <Upload className="h-5 w-5" aria-hidden="true" />
              <FolderOpen className="h-5 w-5" aria-hidden="true" />
            </span>
            <span className="text-[13.5px] font-bold leading-tight text-white">
              {audioPreviewUrl ? 'Change Audio / Library' : 'Upload / From Library'}
            </span>
            <span className="text-[11px] leading-tight text-stone-300">Music or audio files</span>
          </span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          onClick={() => {
            setFormError(null);
            setRecorderOpen((prev) => !prev);
          }}
          className={`${FRAME} block cursor-pointer disabled:opacity-60 ${FOCUS}`}
        >
          <span className={`${INNER} flex min-h-[96px] flex-col items-center justify-center gap-1.5 px-2 py-2.5 text-center`}>
            <Mic className="h-6 w-6 text-[#f5d77f]" aria-hidden="true" />
            <span className="text-[13.5px] font-bold leading-tight text-white">
              {audioPreviewUrl ? 'Record / Re-record' : 'Record Audio'}
            </span>
            <span className="text-[11px] leading-tight text-stone-300">Voice or song via mic</span>
          </span>
        </button>
      </div>

      {recorderOpen && (
        <AvatarAudioRecorderCard
          title="Record Audio for Lip-Sync"
          subtitle="Record your voice or song, preview it, and re-record anytime."
          filePrefix="LipSync_Recording"
          useLabel="Use Recorded Audio"
          disabled={isBusy}
          onUseRecording={handleUseRecordedAudio}
          onClose={() => setRecorderOpen(false)}
        />
      )}

      <p className="mt-3 flex items-start gap-2.5 text-[13px] leading-snug text-stone-200">
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-white/80" aria-hidden="true" />
        Use any permitted audio: song, rap, reel soundtrack or dialogue. MP3, WAV or M4A, up to 20 MB.
      </p>
      <PermissionRow
        disabled={isBusy}
        checked={audioRightsAccepted}
        onChange={(v) => {
          setAudioRightsAccepted(v);
          setFormError(null);
        }}
      >
        <span>
          <strong className="block text-[13px] text-white">Audio Rights Confirmation (Required)</strong>
          I own this audio or have permission to use it.
        </span>
      </PermissionRow>
      </div>

      {/* Right Column: Visual Direction, Credits Quote & Action Controls */}
      <div className="space-y-3 lg:col-span-6 lg:sticky lg:top-6 min-w-0 lg:rounded-3xl lg:border lg:border-white/10 lg:bg-[#0e0a1a]/80 lg:p-5 lg:shadow-xl">
      {/* Visual direction (optional) */}
      <button
        type="button"
        aria-expanded={directionOpen}
        onClick={() => setDirectionOpen((o) => !o)}
        className={`${FRAME} mt-3 lg:mt-0 block w-full cursor-pointer text-left ${FOCUS}`}
      >
        <span className={`${INNER} flex min-h-[52px] items-center gap-3 px-3`}>
          <SlidersHorizontal className="h-5 w-5 text-white" aria-hidden="true" />
          <span className="flex-1 text-[15px] font-bold text-white">Visual Direction (Optional)</span>
          <ChevronRight className={`h-5 w-5 text-white transition-transform ${directionOpen ? 'rotate-90' : ''}`} aria-hidden="true" />
        </span>
      </button>
      {directionOpen && (
        <textarea
          id="lipsync-visual-direction"
          aria-label="Visual direction"
          rows={2}
          maxLength={400}
          disabled={isBusy}
          value={visualDirection}
          onChange={(e) => {
            setVisualDirection(e.target.value);
            setPriceIncreasePrompt(null);
          }}
          placeholder="e.g., Expressive singing mood, natural head movement, warm stage lighting"
          className="mt-2 w-full resize-y rounded-xl border border-white/15 bg-[#0c0b14] p-3 text-sm text-white placeholder-stone-500 focus:border-fuchsia-400 focus:outline-none"
        />
      )}

      {/* Credits */}
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <InfoChip
          icon={<Layers className="h-5 w-5" aria-hidden="true" />}
          label="Required Credits"
          sub={
            isVerifiedAdminUser
              ? quote
                ? `0 Credits (Admin · User: ${quote.creditsRequired}✦)`
                : isQuoting
                ? '0 Credits (Admin · Calculating…)'
                : '0 Credits (Admin)'
              : quote
              ? isQuoteExpired
                ? `${quote.creditsRequired} Credits (updating…)`
                : `${quote.creditsRequired} Credits`
              : isQuoting
              ? 'Calculating…'
              : '(Shown automatically)'
          }
        />
        <InfoChip icon={<Wallet className="h-5 w-5" aria-hidden="true" />} label="Available Balance" sub={`${walletBalance} Credits`} />
      </div>

      {quote && quote.includesPendingLookSetup && !isVerifiedAdminUser && (
        <div className="mt-2 space-y-1 rounded-xl border border-purple-400/35 bg-purple-950/30 px-3 py-2.5 text-[11.5px] leading-snug text-stone-200">
          <p className="font-bold text-[#f5d77f]">Combined First-Video Quote</p>
          <div className="flex items-center justify-between">
            <span>One-time Look Setup (no markup)</span>
            <span className="tabular-nums font-semibold text-white">{quote.lookSetupCredits ?? 4} Credits</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Audio Lip-Sync Video (incl. {quote.videoMarkupPercent ?? quote.markupPercent}% markup)</span>
            <span className="tabular-nums font-semibold text-white">{quote.videoCreditsOnly ?? Math.max(0, quote.creditsRequired - (quote.lookSetupCredits ?? 4))} Credits</span>
          </div>
          <div className="flex items-center justify-between border-t border-white/10 pt-1 font-extrabold text-[#f5d77f]">
            <span>Total Credits</span>
            <span className="tabular-nums">{quote.combinedTotalCredits ?? quote.creditsRequired} Credits</span>
          </div>
        </div>
      )}

      {isVerifiedAdminUser && quote && (
        <div className="mt-2 rounded-xl border border-emerald-500/35 bg-emerald-950/35 px-3 py-2 text-[11.5px] text-emerald-200 leading-snug">
          <strong>ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED</strong> · Actual Provider Cost:{' '}
          <strong>${quote.providerDiscountedPriceUsd.toFixed(4)} USD</strong>
          {quote.usdToInrRate ? ` (~₹${(quote.providerDiscountedPriceUsd * quote.usdToInrRate).toFixed(2)} INR)` : ''} · Customer price reference:{' '}
          {quote.creditsRequired} Credits
          {quote.includesPendingLookSetup ? ` (incl. ${quote.lookSetupCredits ?? 4}cr Look Setup + ${quote.videoCreditsOnly ?? 0}cr Video)` : ''}.
        </div>
      )}

      {hasInsufficientCredits && (
        <div role="alert" className="mt-3 flex flex-col gap-2 rounded-xl border border-rose-500/45 bg-rose-950/50 p-3 text-xs text-rose-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>
              Not enough credits: this video needs <strong>{requiredCreditsForAction} Credits</strong> and you have{' '}
              <strong>{walletBalance} Credits</strong>.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setInsufficientCreditsModal({
                open: true,
                requiredCredits: Number(requiredCreditsForAction || 0),
                availableCredits: walletBalance
              })
            }
            className={`min-h-11 cursor-pointer rounded-xl bg-amber-400 px-3 py-1.5 font-bold text-black hover:bg-amber-300 ${FOCUS}`}
          >
            Add Credits
          </button>
        </div>
      )}

      {priceIncreasePrompt ? (
        <div role="alert" className="mt-3 space-y-2.5 rounded-xl border border-amber-400/50 bg-amber-950/50 p-3.5 text-xs">
          <div className="flex items-start gap-2 text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>
              The price changed from <strong>{priceIncreasePrompt.previousCredits} Credits</strong> to{' '}
              <strong>{priceIncreasePrompt.newRequiredCredits} Credits</strong>. No credits were deducted.
            </span>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={isSubmitting || hasInsufficientCredits || !audioRightsAccepted}
              onClick={() => submitGeneration(priceIncreasePrompt.newRequiredCredits)}
              className={`min-h-11 w-full cursor-pointer rounded-xl bg-amber-400 px-4 py-2 font-extrabold text-black hover:bg-amber-300 disabled:opacity-50 ${FOCUS}`}
            >
              {isSubmitting ? 'Starting…' : `Confirm Updated Price (${priceIncreasePrompt.newRequiredCredits} Credits) & Generate`}
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setPriceIncreasePrompt(null)}
              className={`min-h-11 w-full cursor-pointer rounded-xl bg-white/10 px-4 py-2 font-bold text-stone-200 hover:bg-white/15 disabled:opacity-50 ${FOCUS}`}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <>
      {quote?.audioRightsAuditRef && (
        <p className="mt-2 truncate text-center font-mono text-[11px] text-stone-400">Rights Audit Ref: {quote.audioRightsAuditRef}</p>
      )}

      {!isDemoMode && isAuthenticated && canPreviewLivePrice && !quote && !isQuoting && autoQuoteSigRef.current !== '' && (
        <button
          type="button"
          onClick={retryPrice}
          className={`mt-3 flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-sm ${PURPLE_CTA} ${FOCUS}`}
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" />
          <span>Retry price</span>
        </button>
      )}

        <button
          type="button"
          disabled={generateDisabled}
          onClick={() => submitGeneration()}
          className={`mt-3 flex min-h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full px-4 text-lg leading-tight active:scale-[0.98] disabled:cursor-not-allowed ${
            generateDisabled ? GOLD_OFF : GOLD_CTA
          } ${FOCUS}`}
        >
          {isSubmitting ? (
            <>
              <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" />
              <span>Starting…</span>
            </>
          ) : isDemoMode ? (
            <span>Preview Result</span>
          ) : isGateOff || !isModeAReady ? (
            <>
              <Lock className="h-5 w-5" aria-hidden="true" />
              <span>Not Available Right Now</span>
            </>
          ) : !quote || isQuoting ? (
            <>
              {isQuoting && <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" />}
              <span>{isQuoting ? 'Calculating price…' : 'Generate Video'}</span>
            </>
          ) : isQuoteExpired ? (
            <>
              <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" />
              <span>Updating price…</span>
            </>
          ) : hasInsufficientCredits ? (
            <>
              <Lock className="h-5 w-5" aria-hidden="true" />
              <span>Not Enough Credits</span>
            </>
          ) : (
            <>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1a1203]">
                <Play className="h-3.5 w-3.5 fill-[#ffc933] text-[#ffc933]" aria-hidden="true" />
              </span>
              <span>
                {isVerifiedAdminUser
                  ? 'Generate Video (0 Credits · Admin)'
                  : `Generate Video (${quote.creditsRequired} Credits)`}
              </span>
            </>
          )}
        </button>
        </>
      )}

      <button
        type="button"
        onClick={() => setTutorialOpen(true)}
        className={`mx-auto mt-3 flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-[#f5d77f] hover:bg-white/10 ${FOCUS}`}
      >
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
        How It Works
      </button>
      </div>
      </div>

      <TutorialPlayerModal isOpen={tutorialOpen} onClose={() => setTutorialOpen(false)} placement="ai_avatar_lipsync" />
    </AvatarScreenShell>
  );
};
