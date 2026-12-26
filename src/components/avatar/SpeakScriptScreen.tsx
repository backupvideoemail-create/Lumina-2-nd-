import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  AudioLines,
  ChevronRight,
  HelpCircle,
  Layers,
  Lock,
  Mic,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Volume2,
  Wallet
} from 'lucide-react';
import {
  AiAvatarDemoResult,
  AiAvatarProfile,
  AiAvatarQuoteResponse,
  AiAvatarVoiceLanguage,
  AiAvatarVoiceMode
} from '../../types';
import { useApp } from '../../context/AppContext';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';
import { AuthorizedAvatarAudio, AuthorizedAvatarImage } from './AuthorizedAvatarMedia';
import { shouldPreserveAvatarIdempotencyKey } from './LipSyncScreen';
import { loadAvatarVoiceSample } from './avatarVoiceSamples';
import {
  CURATED_HINDI_FIRST_PRESET_VOICES,
  DEFAULT_PRESET_VOICE_ID,
  type GeminiPresetVoiceId
} from '../../config/avatarVoiceCatalog';
import speakScriptPreviewImg from '../../assets/images/avatar_mode_speak_script_1796661330416.webp';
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

type PresetVoiceId = GeminiPresetVoiceId;
type VoiceGenderFilter = 'male' | 'female' | 'all';

// One shared list (src/config/avatarVoiceCatalog.ts) is used by the screen AND the server, so they can never differ.
const PRESET_VOICES = CURATED_HINDI_FIRST_PRESET_VOICES;
const VOICE_FILTERS: Array<{ id: VoiceGenderFilter; label: string }> = [
  { id: 'male', label: 'Male' },
  { id: 'female', label: 'Female' },
  { id: 'all', label: 'All' }
];

const SPEED_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0.85, label: '0.85x Slow' },
  { value: 1.0, label: '1.0x Normal' },
  { value: 1.15, label: '1.15x Fast' }
];

export const AI_PRIME_STUDIO_INTRO_SCRIPTS: Record<AiAvatarVoiceLanguage, string> = {
  'en-IN':
    'Hello! I am your AI avatar created with AI Prime Studio. I am ready to present your message in your chosen voice and style. Tell me, what should I say today?',
  'hi-IN':
    'नमस्कार! मैं AI Prime Studio द्वारा बनाया गया आपका AI अवतार हूँ। मैं आपकी चुनी हुई आवाज़ और अंदाज़ में आपका संदेश प्रस्तुत करने के लिए तैयार हूँ। बताइए, आज मैं क्या कहलवाऊँ?'
};

function createJobSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `job_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `job_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

interface SpeakScriptScreenProps {
  avatars: AiAvatarProfile[];
  walletBalance: number;
  isVerifiedAdminUser?: boolean;
  isAuthenticated: boolean;
  isDemoMode: boolean;
  isGateOff: boolean;
  isModeBReady: boolean;
  isModeBPresetReady: boolean;
  isModeBMyVoiceReady: boolean;
  onRequireAuth: () => void;
  onBack: () => void;
  onTryLipSync?: () => void;
  onCreateNewAvatar: () => void;
  onEditAvatar: (profile: AiAvatarProfile) => void;
  onPreviewResult: (result: AiAvatarDemoResult) => void;
}

export const SpeakScriptScreen: React.FC<SpeakScriptScreenProps> = ({
  avatars,
  walletBalance,
  isVerifiedAdminUser = false,
  isAuthenticated,
  isDemoMode,
  isGateOff,
  isModeBReady,
  isModeBPresetReady,
  isModeBMyVoiceReady,
  onRequireAuth,
  onBack,
  onCreateNewAvatar,
  onEditAvatar,
  onPreviewResult
}) => {
  const { getAiAvatarSpeakScriptQuote, startAiAvatarSpeakScript, setInsufficientCreditsModal } = useApp();
  const atProfileLimit = avatars.length >= 5;

  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(avatars[0]?.id || '');
  const [spokenScript, setSpokenScript] = useState<string>('');
  const [voiceMode, setVoiceMode] = useState<AiAvatarVoiceMode>('preset_ai');
  const [voiceLanguage, setVoiceLanguage] = useState<AiAvatarVoiceLanguage>('en-IN');
  const [presetVoiceId, setPresetVoiceId] = useState<PresetVoiceId>(DEFAULT_PRESET_VOICE_ID);
  const [voiceFilter, setVoiceFilter] = useState<VoiceGenderFilter>('male');
  const [voiceSpeed, setVoiceSpeed] = useState<number>(1.0);
  const [visualDirection, setVisualDirection] = useState<string>('');
  const [directionOpen, setDirectionOpen] = useState<boolean>(false);
  const [audioRightsAccepted, setAudioRightsAccepted] = useState<boolean>(false);
  const [jobSessionId, setJobSessionId] = useState<string>(() => createJobSessionId());

  const [quote, setQuote] = useState<AiAvatarQuoteResponse | null>(null);
  const [quoteExpiredNow, setQuoteExpiredNow] = useState<number>(() => Date.now());
  const [isQuoting, setIsQuoting] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [priceIncreasePrompt, setPriceIncreasePrompt] = useState<{
    previousCredits: number;
    newRequiredCredits: number;
    quote?: AiAvatarQuoteResponse;
  } | null>(null);

  const [formError, setFormError] = useState<string | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [playingVoiceId, setPlayingVoiceId] = useState<PresetVoiceId | null>(null);
  const [loadingVoiceId, setLoadingVoiceId] = useState<PresetVoiceId | null>(null);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const [imgError, setImgError] = useState<boolean>(false);
  const [tutorialOpen, setTutorialOpen] = useState<boolean>(false);

  const quoteInFlightRef = useRef<boolean>(false);
  const submitInFlightRef = useRef<boolean>(false);
  const isBusy = isQuoting || isSubmitting;

  useEffect(() => {
    if (avatars.length > 0 && !avatars.some((a) => a.id === selectedAvatarId)) {
      setSelectedAvatarId(avatars[0].id);
    }
  }, [avatars, selectedAvatarId]);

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

  useEffect(() => {
    return () => {
      // Stop any playing voice sample when leaving the screen.
      try {
        voiceAudioRef.current?.pause();
      } catch {
        // ignore
      }
      voiceAudioRef.current = null;
    };
  }, []);

  const selectedAvatar = avatars.find((a) => a.id === selectedAvatarId) || avatars[0];
  const selectedPresetVoice = PRESET_VOICES.find((v) => v.voiceId === presetVoiceId) || PRESET_VOICES[0];
  const visibleVoices = PRESET_VOICES.filter((v) => voiceFilter === 'all' || v.genderHint === voiceFilter);
  const voiceCount = (f: VoiceGenderFilter) =>
    PRESET_VOICES.filter((v) => f === 'all' || v.genderHint === f).length;

  const hasSavedVoiceSample = Boolean(selectedAvatar?.voiceSampleFileId && selectedAvatar?.voiceConsentAccepted);
  const isSelectedVoicePathReady =
    voiceMode === 'preset_ai' ? isModeBPresetReady : isModeBMyVoiceReady;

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

  const invalidateQuoteOnInputChange = () => {
    setQuote(null);
    setPriceIncreasePrompt(null);
    setIdempotencyKey(null);
    setFormError(null);
  };

  const applyStarterIntroScript = (targetLang: AiAvatarVoiceLanguage = voiceLanguage) => {
    stopVoiceSample();
    if (targetLang !== voiceLanguage) {
      setVoiceLanguage(targetLang);
    }
    setSpokenScript(AI_PRIME_STUDIO_INTRO_SCRIPTS[targetLang]);
    setJobSessionId(createJobSessionId());
    invalidateQuoteOnInputChange();
  };

  const stopVoiceSample = () => {
    try {
      voiceAudioRef.current?.pause();
    } catch {
      // ignore
    }
    voiceAudioRef.current = null;
    setPlayingVoiceId(null);
  };

  // Male / Female / All switch. If the chosen voice would be hidden by the new filter, the first voice of that
  // gender is selected so the customer never generates with a voice they cannot see.
  const handleVoiceFilterChange = (next: VoiceGenderFilter) => {
    stopVoiceSample();
    setPreviewNotice(null);
    setVoiceFilter(next);
    if (next !== 'all' && selectedPresetVoice.genderHint !== next) {
      const first = PRESET_VOICES.find((v) => v.genderHint === next);
      if (first) {
        setPresetVoiceId(first.voiceId);
        invalidateQuoteOnInputChange();
      }
    }
  };

  // Real AI voice sample (same Gemini voice that is used in the final video). 0 credits for the customer.
  // Never uses the phone/computer voice: if the real sample cannot load, a clear message is shown instead.
  const handlePlayVoiceSample = async (voice: (typeof PRESET_VOICES)[number]) => {
    setPreviewNotice(null);
    if (playingVoiceId === voice.voiceId) {
      stopVoiceSample();
      return;
    }
    stopVoiceSample();
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!isModeBPresetReady || isGateOff) {
      setPreviewNotice('AI voice samples are not available right now.');
      return;
    }
    if (presetVoiceId !== voice.voiceId) {
      setPresetVoiceId(voice.voiceId);
      invalidateQuoteOnInputChange();
    }
    setLoadingVoiceId(voice.voiceId);
    const result = await loadAvatarVoiceSample(voice.voiceId, voiceLanguage);
    setLoadingVoiceId((cur) => (cur === voice.voiceId ? null : cur));
    if (!result.ok) {
      setPreviewNotice(result.message);
      if (result.needsSignIn) onRequireAuth();
      return;
    }
    try {
      const audio = new Audio(result.url);
      voiceAudioRef.current = audio;
      audio.onended = () => setPlayingVoiceId((cur) => (cur === voice.voiceId ? null : cur));
      audio.onerror = () => {
        setPlayingVoiceId(null);
        setPreviewNotice('Could not play this voice sample on your device.');
      };
      setPlayingVoiceId(voice.voiceId);
      await audio.play();
      setPreviewNotice(`${voice.customerLabel} · real AI voice sample · 0 credits`);
    } catch {
      setPlayingVoiceId(null);
      setPreviewNotice('Could not play this voice sample on your device.');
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
    const trimmedScript = spokenScript.trim();
    if (!trimmedScript) {
      setFormError('Please type what your avatar should speak (Hindi or English).');
      return;
    }
    if (trimmedScript.length > 500) {
      setFormError('Spoken script must be 500 characters or fewer.');
      return;
    }
    if (voiceMode === 'my_voice' && !hasSavedVoiceSample) {
      setFormError('Please add a private Voice Sample and accept Voice Cloning Consent in your Avatar Profile first.');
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
      const res = await getAiAvatarSpeakScriptQuote({
        profileId: selectedAvatar.id,
        jobSessionId,
        voiceMode,
        voiceLanguage,
        ...(voiceMode === 'preset_ai' ? { presetVoiceId } : {}),
        spokenScript: trimmedScript,
        voiceSpeed,
        visualDirection: visualDirection.trim() || undefined,
        audioRightsAcknowledged: audioRightsAccepted
      });
      if (!res.ok || !res.quote) {
        setFormError(res.error || 'Unable to fetch live pricing quote for Speak My Script.');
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
    const trimmedScript = spokenScript.trim();
    if (!trimmedScript) {
      setFormError('Please enter a script for your Avatar to speak.');
      return;
    }
    if (trimmedScript.length > 500) {
      setFormError('Spoken script must be 500 characters or fewer.');
      return;
    }
    if (!audioRightsAccepted) {
      setFormError('Please confirm script, likeness, and voice permission before generating.');
      return;
    }

    if (!isAuthenticated && isDemoMode) {
      setFormError(null);
      onPreviewResult({
        id: `avatar_speak_demo_${Date.now()}`,
        mode: 'speak_script',
        avatarName: selectedAvatar.name,
        avatarPhotoUrl: selectedAvatar.preparedAvatarPreviewUrl || selectedAvatar.photoPreviewUrl,
        spokenScript: trimmedScript,
        voiceMode,
        voiceLanguage,
        ...(voiceMode === 'preset_ai'
          ? { presetVoiceId, presetVoiceLabel: selectedPresetVoice.customerLabel }
          : {}),
        visualDirection: visualDirection.trim() || undefined,
        stage: 'preparing_audio',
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

    if (voiceMode === 'my_voice' && !hasSavedVoiceSample) {
      setFormError('Please add a Voice Sample and Voice Consent to this Avatar Profile first.');
      return;
    }

    if (isGateOff || !isModeBReady || !isSelectedVoicePathReady) {
      setFormError('Selected Speak My Script voice path is temporarily unavailable on the server.');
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
        `Insufficient credits. Upfront reserve needs ${expectedCredits} Credits, available balance is ${walletBalance} Credits.`
      );
      return;
    }

    const activeIdemKey = idempotencyKey || `av_speak_${jobSessionId}_${Date.now()}`;
    if (!idempotencyKey) {
      setIdempotencyKey(activeIdemKey);
    }

    submitInFlightRef.current = true;
    setFormError(null);
    setIsSubmitting(true);

    try {
      const activeQuote = priceIncreasePrompt?.quote || quote;
      const res = await startAiAvatarSpeakScript({
        profileId: selectedAvatar.id,
        jobSessionId,
        ...(activeQuote?.quoteId ? { quoteId: activeQuote.quoteId } : {}),
        voiceMode,
        voiceLanguage,
        ...(voiceMode === 'preset_ai' ? { presetVoiceId } : {}),
        spokenScript: trimmedScript,
        voiceSpeed,
        visualDirection: visualDirection.trim() || undefined,
        audioRightsAcknowledged: audioRightsAccepted,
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

        const baseMsg = res.error || 'Could not start Speak My Script generation.';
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
          mode: 'speak_script',
          avatarProfileId: selectedAvatar.id,
          avatarName: selectedAvatar.name,
          avatarPhotoUrl: selectedAvatar.preparedAvatarPreviewUrl || selectedAvatar.photoPreviewUrl,
          spokenScript: trimmedScript,
          voiceMode,
          voiceLanguage,
          ...(voiceMode === 'preset_ai'
            ? { presetVoiceId, presetVoiceLabel: selectedPresetVoice.customerLabel }
            : {}),
          visualDirection: visualDirection.trim() || undefined,
          resultVideoUrl: res.generation.resultMediaUrl,
          creditCost: res.generation.creditCost,
          chargeStatus: res.generation.chargeStatus,
          providerCostUsd:
            res.generation.actualProviderCostUsd ??
            res.generation.pricingSnapshot?.estimatedProviderCostUsd ??
            activeQuote?.providerDiscountedPriceUsd,
          usdToInrRate: res.generation.pricingSnapshot?.usdToInrRate ?? activeQuote?.usdToInrRate,
          stage: res.stage || 'preparing_audio',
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

  const trimmedLength = spokenScript.trim().length;
  const voiceReadyForSubmission = voiceMode === 'preset_ai' || hasSavedVoiceSample;
  const canPreviewLivePrice =
    Boolean(selectedAvatar && trimmedLength > 0 && trimmedLength <= 500 && audioRightsAccepted && voiceReadyForSubmission) &&
    !isQuoting &&
    !isSubmitting &&
    !isGateOff &&
    isModeBReady &&
    isSelectedVoicePathReady;

  const canSubmitLiveGeneration =
    !isSubmitting &&
    !isQuoting &&
    Boolean(selectedAvatar && trimmedLength > 0 && trimmedLength <= 500 && audioRightsAccepted && voiceReadyForSubmission) &&
    !isGateOff &&
    isModeBReady &&
    isSelectedVoicePathReady &&
    Boolean(quote) &&
    !isQuoteExpired &&
    !hasInsufficientCredits;

  const generateDisabled = isDemoMode
    ? isSubmitting || isQuoting || !selectedAvatar || trimmedLength === 0 || !audioRightsAccepted
    : !canSubmitLiveGeneration;

  // AUTO PRICE (no separate "Preview Price" step): as soon as the script, voice and the one rights tick are ready,
  // the live price is fetched automatically from the same server quote. The server still re-validates the quote,
  // credits and rights at Generate time, so billing safety is unchanged.
  const autoQuoteSigRef = useRef<string>('');
  const autoQuoteSignature = [
    selectedAvatar?.id || '',
    voiceMode,
    voiceLanguage,
    presetVoiceId,
    voiceSpeed,
    trimmedLength,
    spokenScript.trim().slice(0, 64),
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
    }, 1100);
    return () => clearTimeout(timer);
  }, [autoQuoteSignature, canPreviewLivePrice, isQuoteExpired, priceIncreasePrompt, isDemoMode, isAuthenticated]);

  const retryPrice = () => {
    autoQuoteSigRef.current = '';
    void handlePreviewPrice();
  };

  return (
    <AvatarScreenShell size="wide">
      <AvatarPageHeader onBack={onBack} backLabel="Back to AI Avatar Studio">
        Speak My Script
      </AvatarPageHeader>

      {isVerifiedAdminUser && (
        <div className="mb-3 rounded-2xl border border-emerald-500/45 bg-emerald-950/45 px-3.5 py-2.5 text-xs text-emerald-100 space-y-0.5">
          <div className="flex items-center gap-2 font-extrabold tracking-wide text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED</span>
          </div>
          <p className="text-[11px] text-emerald-200/90">
            {quote
              ? `Actual Provider Cost (Max Quote): $${quote.providerDiscountedPriceUsd.toFixed(4)} USD${
                  quote.usdToInrRate ? ` (~₹${(quote.providerDiscountedPriceUsd * quote.usdToInrRate).toFixed(2)} INR)` : ''
                } · Customer Rate Ref: ~${quote.estimatedCredits ?? quote.creditsRequired} Credits`
              : 'Server-verified Owner/Admin session · Provider cost shown once script is ready (0 wallet credits charged).'}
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
      {/* Left Column: Avatar Selector, Script Input & Voice Selection */}
      <div className="space-y-3 lg:col-span-6 min-w-0">
      {/* Avatar Profile Selector */}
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
                    invalidateQuoteOnInputChange();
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

      {/* Hero preview */}
      <div className="relative aspect-[227/110] lg:max-h-[210px] w-full overflow-hidden rounded-2xl bg-[#1a1326] ring-1 ring-fuchsia-400/50">
        {!imgError && (
          <img
            src={speakScriptPreviewImg}
            alt="A presenter speaking naturally"
            width={1400}
            height={700}
            fetchPriority="high"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="absolute inset-0 h-full w-full object-cover object-[50%_30%]"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
        <div className="absolute bottom-2.5 inset-x-3 flex items-center justify-between gap-2 text-xs">
          <span className="font-bold text-white">AI Preset Voice or Your Voice (OmniVoice)</span>
          <span className="rounded-full bg-emerald-950/80 border border-emerald-400/40 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
            English &amp; Hindi
          </span>
        </div>
      </div>

      {/* Spoken Script Input */}
      <div className="mt-4">
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <label htmlFor="speak-script-input" className="text-lg font-extrabold text-white">
            What should your avatar say?
          </label>
          <span className={`text-xs font-semibold ${spokenScript.length > 480 ? 'text-amber-300' : 'text-stone-400'}`}>
            {spokenScript.length} / 500
          </span>
        </div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => applyStarterIntroScript(voiceLanguage)}
            className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-[#f5d77f]/45 bg-[#d4af37]/15 px-3 py-1.5 text-xs font-bold text-[#f5d77f] transition-colors hover:bg-[#d4af37]/25 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>AI Prime Studio Intro</span>
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => applyStarterIntroScript(voiceLanguage === 'hi-IN' ? 'en-IN' : 'hi-IN')}
            className={`inline-flex min-h-11 cursor-pointer items-center rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-stone-200 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS}`}
          >
            {voiceLanguage === 'hi-IN' ? 'English Intro' : 'हिंदी Intro'}
          </button>
        </div>
        <div className={FRAME}>
          <div className={`${INNER} p-2.5`}>
            <textarea
              id="speak-script-input"
              rows={4}
              maxLength={500}
              disabled={isBusy}
              value={spokenScript}
              onChange={(e) => {
                setSpokenScript(e.target.value);
                setJobSessionId(createJobSessionId());
                invalidateQuoteOnInputChange();
              }}
              placeholder="Type your script in English or हिंदी (Devanagari) — your Avatar will speak these exact words..."
              className="w-full resize-y bg-transparent text-[15px] leading-relaxed text-white placeholder-stone-500 focus:outline-none"
            />
          </div>
        </div>
        <p className="mt-1 text-[11.5px] text-stone-400">
          Spoken verbatim by your Avatar. Only text typed here is converted into speech audio.
        </p>
      </div>

      {/* Choose Voice Mode */}
      <h2 className="mb-1.5 mt-4 text-base font-bold text-white">Choose Voice</h2>
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          disabled={isBusy}
          aria-pressed={voiceMode === 'preset_ai'}
          onClick={() => {
            setVoiceMode('preset_ai');
            setJobSessionId(createJobSessionId());
            invalidateQuoteOnInputChange();
          }}
          className={`${voiceMode === 'preset_ai' ? FRAME : FRAME_OFF} cursor-pointer text-left ${FOCUS}`}
        >
          <span className={`${voiceMode === 'preset_ai' ? INNER : INNER_OFF} flex min-h-[112px] flex-col items-center justify-center gap-1.5 px-2.5 py-2.5 text-center`}>
            <AudioLines className={`h-6 w-6 ${voiceMode === 'preset_ai' ? 'text-fuchsia-300' : 'text-white/60'}`} aria-hidden="true" />
            <span className="text-[15px] font-bold text-white">AI Preset Voice</span>
            <span className="text-[11.5px] leading-tight text-stone-300">Studio Hindi & English voices</span>
          </span>
        </button>

        <button
          type="button"
          disabled={isBusy}
          aria-pressed={voiceMode === 'my_voice'}
          onClick={() => {
            setVoiceMode('my_voice');
            setJobSessionId(createJobSessionId());
            invalidateQuoteOnInputChange();
          }}
          className={`${voiceMode === 'my_voice' ? FRAME : FRAME_OFF} cursor-pointer text-left ${FOCUS}`}
        >
          <span className={`${voiceMode === 'my_voice' ? INNER : INNER_OFF} flex min-h-[112px] flex-col items-center justify-center gap-1.5 px-2.5 py-2.5 text-center`}>
            <Mic className={`h-6 w-6 ${voiceMode === 'my_voice' ? 'text-[#f5d77f]' : 'text-white/60'}`} aria-hidden="true" />
            <span className="text-[15px] font-bold text-white">My Voice</span>
            <span className="text-[11.5px] leading-tight text-stone-300">Use your saved voice sample</span>
          </span>
        </button>
      </div>

      {/* Voice Source Configuration */}
      {voiceMode === 'preset_ai' ? (
        <div className="mt-3 space-y-3 rounded-2xl border border-white/10 bg-[#110d1c] p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-stone-300">Language</span>
            <div className="flex gap-1.5">
              {[
                { id: 'en-IN' as AiAvatarVoiceLanguage, label: 'English' },
                { id: 'hi-IN' as AiAvatarVoiceLanguage, label: 'हिंदी (Hindi)' }
              ].map((lang) => (
                <button
                  key={lang.id}
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    stopVoiceSample();
                    setVoiceLanguage(lang.id);
                    invalidateQuoteOnInputChange();
                  }}
                  className={`min-h-11 cursor-pointer rounded-xl px-3 text-xs font-bold transition-colors ${
                    voiceLanguage === lang.id
                      ? 'bg-[#d4af37] text-black'
                      : 'bg-white/5 text-stone-300 border border-white/10 hover:bg-white/10'
                  } ${FOCUS}`}
                >
                  {lang.label}
                </button>
              ))}
            </div>
          </div>

          <p className="text-[11.5px] leading-snug text-stone-400">
            Tap ▶ to hear the real AI voice. This is the same voice your video will use — samples are free.
          </p>
          <div role="group" aria-label="Voice type" className="flex gap-1.5">
            {VOICE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                disabled={isBusy}
                aria-pressed={voiceFilter === f.id}
                onClick={() => handleVoiceFilterChange(f.id)}
                className={`min-h-11 flex-1 cursor-pointer rounded-xl px-2 text-xs font-bold transition-colors ${
                  voiceFilter === f.id
                    ? 'bg-[#d4af37] text-black'
                    : 'bg-white/5 text-stone-300 border border-white/10 hover:bg-white/10'
                } ${FOCUS}`}
              >
                {f.label} ({voiceCount(f.id)})
              </button>
            ))}
          </div>
          <div
            data-testid="preset-voice-list"
            className="grid max-h-[23rem] grid-cols-1 gap-2 overflow-y-auto overscroll-contain pr-0.5 sm:grid-cols-2"
          >
            {visibleVoices.map((voice) => {
              const selected = voice.voiceId === presetVoiceId;
              const isPlaying = playingVoiceId === voice.voiceId;
              const isLoadingSample = loadingVoiceId === voice.voiceId;
              return (
                <div
                  key={voice.voiceId}
                  className={`flex items-center gap-1 rounded-xl border pr-1 transition-colors ${
                    selected
                      ? 'border-fuchsia-400 bg-fuchsia-950/40 text-white'
                      : 'border-white/10 bg-[#0b0814] text-stone-300 hover:border-white/25'
                  }`}
                >
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-pressed={selected}
                    onClick={() => {
                      setPresetVoiceId(voice.voiceId);
                      invalidateQuoteOnInputChange();
                    }}
                    className={`min-h-[52px] min-w-0 flex-1 cursor-pointer rounded-xl p-2.5 text-left ${FOCUS}`}
                  >
                    <p className="truncate text-xs font-bold text-white">{voice.customerLabel}</p>
                    <p className="mt-0.5 text-[11px] text-stone-400">
                      {voice.genderHint === 'male' ? 'Male' : 'Female'} · {voice.displayTone ?? voice.toneTag}
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy || isLoadingSample}
                    aria-label={isPlaying ? `Stop ${voice.customerLabel} sample` : `Play ${voice.customerLabel} sample`}
                    onClick={() => handlePlayVoiceSample(voice)}
                    className={`flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#d4af37] text-black hover:bg-[#f5d77f] disabled:opacity-60 ${FOCUS}`}
                  >
                    {isLoadingSample ? (
                      <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : isPlaying ? (
                      <Square className="h-4 w-4 fill-black" aria-hidden="true" />
                    ) : (
                      <Play className="h-4 w-4 fill-black" aria-hidden="true" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
          {previewNotice && (
            <p role="status" className="text-center text-[11px] text-cyan-300">
              {previewNotice}
            </p>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-2.5 rounded-2xl border border-white/10 bg-[#110d1c] p-3">
          {selectedAvatar && hasSavedVoiceSample ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-emerald-300">Voice Sample Ready (OmniVoice)</p>
                  <p className="truncate text-xs text-stone-300">{selectedAvatar.voiceSampleName || 'Saved Private Voice Reference'}</p>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onEditAvatar(selectedAvatar)}
                  className={`min-h-11 shrink-0 cursor-pointer rounded-xl bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/15 ${FOCUS}`}
                >
                  Change Sample
                </button>
              </div>
              {selectedAvatar.voiceSamplePreviewUrl && (
                <AuthorizedAvatarAudio src={selectedAvatar.voiceSamplePreviewUrl} className="h-10 w-full" />
              )}
              <p className="text-[11px] text-stone-400">
                Your private voice sample is sent on-demand for this script only — no permanent provider Voice ID is created.
              </p>
            </>
          ) : (
            <div className="space-y-2.5 text-center py-2">
              <p className="text-xs font-bold text-amber-300">No Voice Sample Saved on Selected Avatar</p>
              <p className="text-[11.5px] text-stone-300 leading-relaxed">
                To speak your script in your own voice, add a short clear voice sample and accept Voice Cloning Consent in your Avatar Profile.
              </p>
              {selectedAvatar ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => onEditAvatar(selectedAvatar)}
                  className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-xs ${PURPLE_CTA} ${FOCUS}`}
                >
                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Voice Sample to "{selectedAvatar.name}"
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onCreateNewAvatar}
                  className={`inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full px-4 text-xs ${PURPLE_CTA} ${FOCUS}`}
                >
                  Create Avatar with Voice Sample
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
            <span className="text-xs font-bold text-stone-300">Script Language</span>
            <div className="flex gap-1.5">
              {[
                { id: 'en-IN' as AiAvatarVoiceLanguage, label: 'English' },
                { id: 'hi-IN' as AiAvatarVoiceLanguage, label: 'हिंदी (Hindi)' }
              ].map((lang) => (
                <button
                  key={lang.id}
                  type="button"
                  disabled={isBusy}
                  onClick={() => {
                    setVoiceLanguage(lang.id);
                    invalidateQuoteOnInputChange();
                  }}
                  className={`min-h-11 cursor-pointer rounded-xl px-3 text-xs font-bold ${
                    voiceLanguage === lang.id
                      ? 'bg-[#d4af37] text-black'
                      : 'bg-white/5 text-stone-300 border border-white/10'
                  } ${FOCUS}`}
                >
                  {lang.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Right Column: Speaking Speed, Visual Direction, Consent, Quote & Generate */}
      <div className="space-y-3 lg:col-span-6 lg:sticky lg:top-6 min-w-0 lg:rounded-3xl lg:border lg:border-white/10 lg:bg-[#0e0a1a]/80 lg:p-5 lg:shadow-xl">
      {/* Speaking Speed */}
      <div className="mt-3 lg:mt-0 flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#110d1c] p-3">
        <span className="text-xs font-bold text-stone-300">Speaking Speed</span>
        <div className="flex gap-1.5">
          {SPEED_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              disabled={isBusy}
              onClick={() => {
                setVoiceSpeed(opt.value);
                invalidateQuoteOnInputChange();
              }}
              className={`min-h-11 cursor-pointer rounded-xl px-2.5 text-xs font-bold ${
                voiceSpeed === opt.value
                  ? 'bg-fuchsia-500 text-white'
                  : 'bg-white/5 text-stone-300 border border-white/10 hover:bg-white/10'
              } ${FOCUS}`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Optional Visual Direction (never spoken) */}
      <button
        type="button"
        aria-expanded={directionOpen}
        onClick={() => setDirectionOpen((o) => !o)}
        className={`${FRAME} mt-3 block w-full cursor-pointer text-left ${FOCUS}`}
      >
        <span className={`${INNER} flex min-h-[52px] items-center gap-3 px-3`}>
          <SlidersHorizontal className="h-5 w-5 text-white" aria-hidden="true" />
          <span className="flex-1 text-[15px] font-bold text-white">Visual Direction (Optional)</span>
          <ChevronRight className={`h-5 w-5 text-white transition-transform ${directionOpen ? 'rotate-90' : ''}`} aria-hidden="true" />
        </span>
      </button>
      {directionOpen && (
        <div className="mt-2 space-y-1">
          <textarea
            id="speak-visual-direction"
            aria-label="Visual direction"
            rows={2}
            maxLength={400}
            disabled={isBusy}
            value={visualDirection}
            onChange={(e) => {
              setVisualDirection(e.target.value);
              setPriceIncreasePrompt(null);
            }}
            placeholder="e.g., Warm confident smile, gentle natural head gestures, studio lighting"
            className="w-full resize-y rounded-xl border border-white/15 bg-[#0c0b14] p-3 text-sm text-white placeholder-stone-500 focus:border-fuchsia-400 focus:outline-none"
          />
          <p className="text-[11px] text-stone-400">
            Controls facial mood and framing only — this direction is never spoken aloud.
          </p>
        </div>
      )}

      {/* Mandatory Rights & Consent Confirmation */}
      <PermissionRow
        disabled={isBusy}
        checked={audioRightsAccepted}
        onChange={(v) => {
          setAudioRightsAccepted(v);
          setFormError(null);
        }}
      >
        <span>
          <strong className="block text-[13px] text-white">Script & Voice Rights Confirmation (Required)</strong>
          I confirm this script, likeness, and selected voice are mine or used with clear permission. Unauthorized impersonation or misleading use is prohibited.
        </span>
      </PermissionRow>

      {/* Transparent Estimated vs Max Upfront Reserve Chips */}
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <InfoChip
          icon={<Layers className="h-5 w-5" aria-hidden="true" />}
          label={
            isVerifiedAdminUser
              ? '0 Credits (Admin)'
              : quote
              ? `Est. ~${quote.estimatedCredits ?? quote.creditsRequired} Credits`
              : 'Required Credits'
          }
          sub={
            isVerifiedAdminUser
              ? quote
                ? `Admin Free Test (User ~${quote.estimatedCredits ?? quote.creditsRequired}✦)`
                : isQuoting
                ? 'Calculating…'
                : 'Admin Free Test'
              : quote
              ? isQuoteExpired
                ? `Max ${quote.creditsRequired} Credits (expired)`
                : `Reserve max ${quote.creditsRequired} Credits`
              : isQuoting
              ? 'Calculating…'
              : '(Shown automatically)'
          }
        />
        <InfoChip icon={<Wallet className="h-5 w-5" aria-hidden="true" />} label="Available Balance" sub={`${walletBalance} Credits`} />
      </div>

      {quote && (
        <div className={`mt-2 space-y-1.5 rounded-xl border px-3 py-2.5 text-[11.5px] leading-snug ${quote.includesPendingLookSetup ? 'border-purple-400/35 bg-purple-950/30 text-stone-200' : 'border-emerald-500/30 bg-emerald-950/35 text-emerald-200'}`}>
          {isVerifiedAdminUser ? (
            <>
              <strong>ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED</strong> · Actual Provider Cost (Max Quote):{' '}
              <strong>${quote.providerDiscountedPriceUsd.toFixed(4)} USD</strong>
              {quote.usdToInrRate ? ` (~₹${(quote.providerDiscountedPriceUsd * quote.usdToInrRate).toFixed(2)} INR)` : ''} · Customer rate reference: ~
              {(quote.estimatedCredits ?? quote.videoCreditsOnly ?? quote.creditsRequired) + (quote.lookSetupCredits ?? 0)} Credits
              {quote.includesPendingLookSetup
                ? ` (Look Setup ${quote.lookSetupCredits ?? 4} + Voice ${quote.speechCredits ?? 0} + Video ~${quote.estimatedVideoCredits ?? 0}, max reserve ${quote.creditsRequired} Credits).`
                : ` (Audio ${quote.speechCredits ?? 0} + Video ~${quote.estimatedVideoCredits ?? 0}, max reserve ${quote.creditsRequired} Credits).`}
            </>
          ) : quote.includesPendingLookSetup ? (
            <>
              <p className="font-bold text-[#f5d77f]">Combined First-Video Quote</p>
              <div className="flex items-center justify-between">
                <span>One-time Look Setup (no markup)</span>
                <span className="tabular-nums font-semibold text-white">{quote.lookSetupCredits ?? 4} Credits</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Voice / TTS (incl. {quote.videoMarkupPercent ?? quote.markupPercent}% markup)</span>
                <span className="tabular-nums font-semibold text-white">{quote.speechCredits ?? 0} Credits</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Video Generation max (incl. {quote.videoMarkupPercent ?? quote.markupPercent}% markup)</span>
                <span className="tabular-nums font-semibold text-white">{quote.maxVideoCredits ?? quote.estimatedVideoCredits ?? 0} Credits</span>
              </div>
              <div className="flex items-center justify-between border-t border-white/10 pt-1 font-extrabold text-[#f5d77f]">
                <span>Total Max Reserve</span>
                <span className="tabular-nums">{quote.combinedTotalCredits ?? quote.creditsRequired} Credits</span>
              </div>
              <p className="text-[11px] text-stone-300">
                Any unused video credits are auto-refunded when your video completes. Your look is saved once and reused free on future videos.
              </p>
            </>
          ) : (
            <>
              Estimated final cost: <strong>~{quote.estimatedCredits ?? quote.creditsRequired} Credits</strong> (Audio{' '}
              {quote.speechCredits ?? 0} + Video ~{quote.estimatedVideoCredits ?? 0}). Upfront max reserve is{' '}
              <strong>{quote.creditsRequired} Credits</strong> — any unused excess credits are auto-refunded when your video completes.
            </>
          )}
        </div>
      )}

      {hasInsufficientCredits && (
        <div role="alert" className="mt-3 flex flex-col gap-2 rounded-xl border border-rose-500/45 bg-rose-950/50 p-3 text-xs text-rose-200">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <span>
              Not enough credits: upfront reserve needs <strong>{requiredCreditsForAction} Credits</strong> and you have{' '}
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
              The max credit reserve changed from <strong>{priceIncreasePrompt.previousCredits} Credits</strong> to{' '}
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
              {isSubmitting ? 'Starting…' : `Confirm Updated Reserve (${priceIncreasePrompt.newRequiredCredits} Credits) & Generate`}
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
            <p className="mt-2 truncate text-center font-mono text-[11px] text-stone-400">
              Rights Audit Ref: {quote.audioRightsAuditRef}
            </p>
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
            ) : isGateOff || !isModeBReady || !isSelectedVoicePathReady ? (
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

      <TutorialPlayerModal isOpen={tutorialOpen} onClose={() => setTutorialOpen(false)} placement="ai_avatar_speak_script" />
    </AvatarScreenShell>
  );
};
