import React, { useState, useRef, useEffect } from 'react';
import {
  ArrowLeft,
  Music2,
  UserPlus,
  AlertCircle,
  Sparkles,
  Lock,
  HelpCircle,
  Calculator,
  RefreshCw,
  ShieldCheck,
  AlertTriangle
} from 'lucide-react';
import { AiAvatarProfile, AiAvatarDemoResult, AiAvatarQuoteResponse } from '../../types';
import { useApp } from '../../context/AppContext';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';
import { AuthorizedAvatarImage } from './AuthorizedAvatarMedia';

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
    } catch {
      setFormError('Could not read the selected audio track.');
    }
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
      setFormError('Please check the Audio Rights Confirmation box before requesting a live price quote.');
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
        avatarPhotoUrl: selectedAvatar.photoPreviewUrl,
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
        setFormError('Please tap Preview Price first to view and confirm the live credit cost.');
        return;
      }
      if (isQuoteExpired) {
        setFormError('Your live price quote expired. Please tap Refresh Price before generating.');
        return;
      }
    }

    const expectedCredits = confirmedOverrideCredits ?? quote?.creditsRequired ?? 0;
    if (walletBalance < expectedCredits) {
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
          avatarPhotoUrl: selectedAvatar.photoPreviewUrl,
          audioName: audioName || 'Uploaded Audio Track',
          visualDirection: visualDirection.trim() || undefined,
          resultVideoUrl: res.generation.resultMediaUrl,
          creditCost: res.generation.creditCost,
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

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Back to AI Avatar Studio"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold font-display text-white truncate">
                Sing / Lip-Sync with My Audio
              </h1>
              <p className="text-xs text-stone-400 truncate">
                Direct Photo + Audio → WaveSpeed InfiniteTalk Fast
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTutorialOpen(true)}
            className="min-h-[40px] px-3 py-1.5 rounded-xl luxury-irid-thin text-xs font-bold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5 shrink-0" />
            <span>How It Works</span>
          </button>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 pt-5 space-y-5">
        {formError && (
          <div className="p-3.5 rounded-2xl bg-rose-950/60 border border-rose-500/45 text-xs text-rose-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* 1. Select Avatar (1-tap reuse of saved consent — zero repeated profile consent prompts) */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-white">1. Select Saved Avatar</h2>
            <button
              type="button"
              disabled={isBusy || atProfileLimit}
              onClick={onCreateNewAvatar}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{atProfileLimit ? '5 / 5 Limit' : 'New Avatar'}</span>
            </button>
          </div>

          {avatars.length === 0 ? (
            <div className="p-4 rounded-xl bg-[#07080C] border border-dashed border-white/15 text-center space-y-2">
              <p className="text-xs text-stone-300">No saved Avatar Profiles yet.</p>
              <button
                type="button"
                disabled={isBusy}
                onClick={onCreateNewAvatar}
                className="min-h-[40px] px-4 py-2 rounded-xl gold-button text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Create My Avatar
              </button>
            </div>
          ) : (
            <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
              {avatars.map((avatar) => {
                const isSelected = selectedAvatar?.id === avatar.id;
                return (
                  <button
                    key={avatar.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setSelectedAvatarId(avatar.id);
                      setQuote(null);
                      setPriceIncreasePrompt(null);
                      setIdempotencyKey(null);
                      setFormError(null);
                    }}
                    className={`min-w-[140px] max-w-[160px] p-2.5 rounded-2xl border text-left transition-all cursor-pointer shrink-0 ${
                      isSelected
                        ? 'bg-[#1B1F29] border-cyan-400 shadow-[0_0_16px_rgba(34,211,238,0.2)]'
                        : 'bg-[#07080C] border-white/10 hover:border-white/25'
                    }`}
                  >
                    <AuthorizedAvatarImage
                      src={avatar.photoPreviewUrl}
                      alt={avatar.name}
                      className="w-full h-24 rounded-xl object-cover mb-2"
                    />
                    <p className="text-xs font-bold text-white truncate">{avatar.name}</p>
                    <p className="text-[10px] text-emerald-300 truncate">Consent saved</p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Upload Audio / Song */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-cyan-500/35 space-y-3">
          <h2 className="text-sm sm:text-base font-extrabold text-white">
            2. Upload Your Song or Audio Track
          </h2>
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/*"
            onChange={handleAudioSelect}
            className="hidden"
          />

          {audioPreviewUrl ? (
            <div className="p-3 rounded-xl bg-[#07080C] border border-cyan-400/35 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-cyan-200 truncate">{audioName}</span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => audioInputRef.current?.click()}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                >
                  Change Audio
                </button>
              </div>
              <audio controls src={audioPreviewUrl} className="w-full h-10" />
            </div>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => audioInputRef.current?.click()}
              className="w-full min-h-[100px] rounded-2xl border border-dashed border-cyan-400/45 bg-[#20242F]/70 hover:bg-[#20242F] flex flex-col items-center justify-center gap-2 p-4 text-center cursor-pointer transition-colors disabled:opacity-50"
            >
              <Music2 className="w-6 h-6 text-cyan-300" />
              <span className="text-sm font-bold text-white">Tap to Upload Song or Audio Clip</span>
              <span className="text-xs text-stone-400">MP3, WAV, or M4A · Max 20 MB · Direct InfiniteTalk Fast route</span>
            </button>
          )}
        </section>

        {/* 3. Optional Visual Direction */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-2">
          <label htmlFor="lipsync-visual-direction" className="text-sm sm:text-base font-extrabold text-white block">
            3. Visual Direction (Optional)
          </label>
          <textarea
            id="lipsync-visual-direction"
            rows={2}
            maxLength={400}
            disabled={isBusy}
            value={visualDirection}
            onChange={(e) => {
              setVisualDirection(e.target.value);
              setPriceIncreasePrompt(null);
              setIdempotencyKey(null);
            }}
            placeholder="e.g., Expressive singing mood, natural head movement, warm stage lighting"
            className="w-full p-3 rounded-xl bg-[#07080C] border border-white/15 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-cyan-400 resize-y disabled:opacity-60"
          />
        </section>

        {/* 4. Audio Rights Confirmation, Live Quote & Explicit Confirmed-Credit Generate */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-[#d4af37]/35 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-stone-400">
              Available Balance:{' '}
              <strong className="text-white tabular-nums">{walletBalance} Credits</strong>
            </span>
            <span className="text-[#f5d77f] font-semibold tabular-nums">
              {quote
                ? isQuoteExpired
                  ? `Quote Expired (${quote.creditsRequired} Credits)`
                  : `Quoted: ${quote.creditsRequired} Credits`
                : 'Live WaveSpeed quote via Preview Price'}
            </span>
          </div>

          <label className="flex items-start gap-3 p-3 rounded-xl bg-[#07080C] border border-white/10 cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              disabled={isBusy}
              checked={audioRightsAccepted}
              onChange={(e) => {
                setAudioRightsAccepted(e.target.checked);
                setFormError(null);
              }}
              className="mt-0.5 w-5 h-5 accent-cyan-400 shrink-0 cursor-pointer disabled:opacity-50"
            />
            <span className="text-xs text-stone-300 leading-relaxed">
              <strong className="text-white block mb-0.5">
                Audio Rights Confirmation (Required)
              </strong>
              I confirm that I own this audio track or have permission to use it for AI Avatar Lip-Sync (not a trained Digital Twin).
            </span>
          </label>

          {!isDemoMode && (
            <div className="p-3.5 rounded-xl bg-[#07080C] border border-white/10 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs text-stone-300 leading-relaxed flex-1">
                  <ShieldCheck className="w-3.5 h-3.5 text-cyan-300 inline mr-1.5 -mt-0.5" />
                  {quote
                    ? isQuoteExpired
                      ? 'Your quote expired. Tap Refresh Price to re-lock live WaveSpeed pricing.'
                      : 'Live WaveSpeed quote locked. Confirm credits below to submit.'
                    : 'Tap Preview Price first to inspect live WaveSpeed pricing before generating.'}
                </p>
                <button
                  type="button"
                  disabled={!canPreviewLivePrice}
                  onClick={handlePreviewPrice}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#1B1F29] hover:bg-[#252A38] border border-cyan-400/45 text-xs font-bold text-cyan-200 inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                >
                  {isQuoting ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Calculator className="w-3.5 h-3.5" />
                  )}
                  <span>{quote ? 'Refresh Price' : 'Preview Price'}</span>
                </button>
              </div>

              {quote && (
                <div className="pt-2.5 border-t border-white/10 space-y-2">
                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <span className="text-stone-400 block text-[11px]">Provider Quote</span>
                      <span className="font-mono font-bold text-white tabular-nums">
                        ${quote.providerDiscountedPriceUsd.toFixed(4)}
                      </span>
                    </div>
                    <div>
                      <span className="text-stone-400 block text-[11px]">FX (+40% Margin)</span>
                      <span className="font-mono font-semibold text-stone-200 tabular-nums">
                        ₹{quote.usdToInrRate.toFixed(2)}/USD
                      </span>
                    </div>
                    <div>
                      <span className="text-stone-400 block text-[11px]">Customer Price</span>
                      <span className="font-mono font-extrabold text-[#f5d77f] tabular-nums">
                        {quote.creditsRequired} Credits
                      </span>
                    </div>
                  </div>
                  {quote.audioRightsAuditRef && (
                    <p className="text-[11px] font-mono text-stone-400 truncate">
                      Rights Audit Ref: {quote.audioRightsAuditRef}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {hasInsufficientCredits && (
            <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/45 text-xs text-rose-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>
                  Insufficient balance: this job requires{' '}
                  <strong>{requiredCreditsForAction} Credits</strong>, and you currently have{' '}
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
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-bold cursor-pointer shrink-0"
              >
                Add Credits
              </button>
            </div>
          )}

          {priceIncreasePrompt ? (
            <div className="p-3.5 rounded-xl bg-amber-950/50 border border-amber-400/50 space-y-2.5 text-xs">
              <div className="flex items-start gap-2 text-amber-200">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <span>
                  Live provider price increased from{' '}
                  <strong>{priceIncreasePrompt.previousCredits} Credits</strong> to{' '}
                  <strong>{priceIncreasePrompt.newRequiredCredits} Credits</strong>. Zero credits were deducted.
                </span>
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  disabled={isSubmitting || hasInsufficientCredits || !audioRightsAccepted}
                  onClick={() => submitGeneration(priceIncreasePrompt.newRequiredCredits)}
                  className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-black font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting
                    ? 'Starting Lip-Sync Generation…'
                    : `Confirm Updated Price (${priceIncreasePrompt.newRequiredCredits} Credits) & Generate`}
                </button>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setPriceIncreasePrompt(null)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-stone-200 font-bold cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={
                isDemoMode
                  ? isSubmitting || isQuoting || !selectedAvatar || !audioPreviewUrl || !audioRightsAccepted
                  : !canSubmitLiveGeneration
              }
              onClick={() => submitGeneration()}
              className="w-full min-h-[48px] py-3.5 px-5 rounded-2xl gold-button text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Starting Lip-Sync Generation…</span>
                </>
              ) : isDemoMode ? (
                <>
                  <Lock className="w-4 h-4" />
                  <span>Preview Result Screen (Demo · Gate OFF)</span>
                </>
              ) : isGateOff || !isModeAReady ? (
                <>
                  <Lock className="w-4 h-4" />
                  <span>Mode A Unavailable (AI_AVATAR_ENABLED=false)</span>
                </>
              ) : !quote ? (
                <>
                  <Calculator className="w-4 h-4" />
                  <span>Preview Price Required First</span>
                </>
              ) : isQuoteExpired ? (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>Refresh Expired Quote Above</span>
                </>
              ) : hasInsufficientCredits ? (
                <>
                  <Lock className="w-4 h-4" />
                  <span>Insufficient Credits ({quote.creditsRequired} Required)</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{`Confirm & Generate (${quote.creditsRequired} Credits)`}</span>
                </>
              )}
            </button>
          )}
        </section>
      </div>

      <TutorialPlayerModal
        isOpen={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        placement="ai_avatar_lipsync"
      />
    </div>
  );
};
