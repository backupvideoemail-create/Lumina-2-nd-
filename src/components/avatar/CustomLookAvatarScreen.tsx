import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  Mic,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  Volume2,
  X
} from 'lucide-react';
import {
  AVATAR_LOOK_CATEGORIES,
  AVATAR_PERFORMANCE_PRESETS,
  AiAvatarCustomLookQuoteResponse,
  AiAvatarDemoResult,
  AiAvatarProfile,
  AiAvatarVoiceLanguage,
  AvatarLookCategory,
  AvatarLookTemplateItem,
  AvatarPerformanceStyle
} from '../../types';
import {
  CURATED_HINDI_FIRST_PRESET_VOICES,
  DEFAULT_PRESET_VOICE_ID,
  type GeminiPresetVoiceId
} from '../../config/avatarVoiceCatalog';
import { useApp } from '../../context/AppContext';
import { AvatarPhotoGuideVisual } from './AvatarPhotoGuideVisual';
import { loadAvatarVoiceSample } from './avatarVoiceSamples';
import { shouldPreserveAvatarIdempotencyKey } from './LipSyncScreen';
import { FOCUS, GOLD_CTA, GOLD_OFF, PermissionRow } from './avatarUi';

interface CustomLookAvatarScreenProps {
  avatars: AiAvatarProfile[];
  walletBalance: number;
  isVerifiedAdminUser: boolean;
  isAuthenticated: boolean;
  isGateOff: boolean;
  isModeAReady: boolean;
  isModeBPresetReady: boolean;
  isModeBMyVoiceReady: boolean;
  onRequireAuth: () => void;
  onBack: () => void;
  onPreviewResult: (result: AiAvatarDemoResult) => void;
}

const STARTER_SCRIPTS: Array<{ label: string; lang: AiAvatarVoiceLanguage; text: string }> = [
  {
    label: 'Studio Intro',
    lang: 'hi-IN',
    text: 'नमस्ते! AI Prime Studio में आपका स्वागत है। आज हम आपके लिए एक शानदार नया वीडियो लेकर आए हैं।'
  },
  {
    label: 'Business Pitch',
    lang: 'en-IN',
    text: 'Hello! I help growing brands create studio-quality talking videos in minutes with zero studio hassle.'
  },
  {
    label: 'Creator Greeting',
    lang: 'hi-IN',
    text: 'हेलो दोस्तों! अगर आपको यह वीडियो पसंद आए तो लाइक करें, शेयर करें और कमेंट में अपनी राय बताएं।'
  },
  {
    label: 'Product Update',
    lang: 'en-IN',
    text: 'Quick update for our customers! Our newest collection is live now — tap the link to explore it today.'
  },
  {
    label: 'Festive Wish',
    lang: 'hi-IN',
    text: 'आप सभी को ढेर सारी शुभकामनाएँ! यह त्योहार आपके और आपके परिवार के लिए खुशियाँ और तरक्की लेकर आए।'
  }
];

const LOOK_POSE_LABELS: Record<string, string> = {
  sitting: 'Sitting',
  standing: 'Standing'
};

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });
}

function makeClientIdempotencyKey(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `cl_${rand}`;
}

export const CustomLookAvatarScreen: React.FC<CustomLookAvatarScreenProps> = ({
  avatars,
  walletBalance,
  isVerifiedAdminUser,
  isAuthenticated,
  isGateOff,
  isModeAReady,
  isModeBPresetReady,
  isModeBMyVoiceReady,
  onRequireAuth,
  onBack,
  onPreviewResult
}) => {
  const {
    aiAvatarGate,
    fetchCustomLookTemplates,
    getCustomLookAvatarQuote,
    startCustomLookAvatarGeneration
  } = useApp();

  // Photo 1: Clear Face Photo (required)
  const [facePhotoDataUrl, setFacePhotoDataUrl] = useState<string>('');
  const [facePhotoName, setFacePhotoName] = useState<string>('');
  const [showFaceGuide, setShowFaceGuide] = useState<boolean>(false);

  // Photo 2: Full Body Photo (required — template-fit guide only)
  const [bodyPhotoDataUrl, setBodyPhotoDataUrl] = useState<string>('');
  const [bodyPhotoName, setBodyPhotoName] = useState<string>('');
  const [showBodyGuide, setShowBodyGuide] = useState<boolean>(false);

  // Look Gallery (verified single-person templates)
  const [selectedCategory, setSelectedCategory] = useState<AvatarLookCategory | 'All'>('All');
  const [lookTemplates, setLookTemplates] = useState<AvatarLookTemplateItem[]>([]);
  const [loadingLooks, setLoadingLooks] = useState<boolean>(true);
  const [looksError, setLooksError] = useState<string | null>(null);
  const [selectedLookId, setSelectedLookId] = useState<string>('');
  const [previewLookItem, setPreviewLookItem] = useState<AvatarLookTemplateItem | null>(null);
  const [dailyLimit, setDailyLimit] = useState<number>(aiAvatarGate.headSwapDailyLimit ?? 3);
  const [dailyRemaining, setDailyRemaining] = useState<number>(aiAvatarGate.headSwapDailyRemaining ?? 3);
  const [headSwapPausedByAdmin, setHeadSwapPausedByAdmin] = useState<boolean>(
    aiAvatarGate.headSwapKillSwitchEnabled === false
  );
  const [headSwapPauseReason, setHeadSwapPauseReason] = useState<string | undefined>(
    aiAvatarGate.headSwapKillSwitchReason
  );

  // Speech / Audio
  const [speechSource, setSpeechSource] = useState<'write_script' | 'upload_audio'>('write_script');
  const [audioBase64, setAudioBase64] = useState<string>('');
  const [audioFileName, setAudioFileName] = useState<string>('');
  const [voiceMode, setVoiceMode] = useState<'preset_ai' | 'my_voice'>('preset_ai');
  const [voiceLanguage, setVoiceLanguage] = useState<AiAvatarVoiceLanguage>('hi-IN');
  const [presetVoiceId, setPresetVoiceId] = useState<GeminiPresetVoiceId>(DEFAULT_PRESET_VOICE_ID);
  const [voiceSpeed, setVoiceSpeed] = useState<number>(1.0);
  const [spokenScript, setSpokenScript] = useState<string>(STARTER_SCRIPTS[0].text);
  const [selectedVoiceProfileId, setSelectedVoiceProfileId] = useState<string>('');
  const [playingSampleVoiceId, setPlayingSampleVoiceId] = useState<string | null>(null);
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null);

  // Performance Style & Note
  const [performanceStyle, setPerformanceStyle] = useState<AvatarPerformanceStyle>('natural');
  const [customerInstruction, setCustomerInstruction] = useState<string>('');

  // Consent, Quote & Submission
  const [rightsAcknowledged, setRightsAcknowledged] = useState<boolean>(false);
  const [quote, setQuote] = useState<AiAvatarCustomLookQuoteResponse | null>(null);
  const [isQuoting, setIsQuoting] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [priceIncreaseNotice, setPriceIncreaseNotice] = useState<{
    previousCredits: number;
    newRequiredCredits: number;
  } | null>(null);

  const idempotencyKeyRef = useRef<string>(makeClientIdempotencyKey());
  const jobSessionIdRef = useRef<string>(`cljob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  const savedVoiceProfiles = useMemo(
    () => avatars.filter((p) => Boolean(p.voiceSamplePreviewUrl && p.voiceConsentAccepted)),
    [avatars]
  );

  useEffect(() => {
    if (!selectedVoiceProfileId && savedVoiceProfiles.length > 0) {
      setSelectedVoiceProfileId(savedVoiceProfiles[0].id);
    }
  }, [savedVoiceProfiles, selectedVoiceProfileId]);

  // Cleanup audio preview on unmount
  useEffect(() => {
    return () => {
      if (sampleAudioRef.current) {
        sampleAudioRef.current.pause();
        sampleAudioRef.current = null;
      }
    };
  }, []);

  const loadTemplates = useCallback(async () => {
    setLoadingLooks(true);
    setLooksError(null);
    const res = await fetchCustomLookTemplates();
    setLoadingLooks(false);
    if (!res.ok) {
      setLooksError(res.error || 'Could not load Avatar Look templates right now.');
      return;
    }
    setLookTemplates(res.templates);
    if (res.headSwapGate) {
      setDailyLimit(res.headSwapGate.dailyLimit);
      setDailyRemaining(res.headSwapGate.dailyRemaining);
      setHeadSwapPausedByAdmin(res.headSwapGate.killSwitchEnabled);
      if (res.headSwapGate.reason) setHeadSwapPauseReason(res.headSwapGate.reason);
    }
    if (res.templates.length > 0) {
      setSelectedLookId((prev) =>
        prev && res.templates.some((t) => t.id === prev) ? prev : res.templates[0].id
      );
    }
  }, [fetchCustomLookTemplates]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  // Reset quote whenever any input changes
  useEffect(() => {
    setQuote(null);
    setPriceIncreaseNotice(null);
  }, [
    selectedLookId,
    facePhotoDataUrl,
    bodyPhotoDataUrl,
    speechSource,
    audioBase64,
    voiceMode,
    voiceLanguage,
    presetVoiceId,
    voiceSpeed,
    spokenScript,
    selectedVoiceProfileId,
    performanceStyle,
    customerInstruction,
    rightsAcknowledged
  ]);

  const filteredLooks = useMemo(() => {
    if (selectedCategory === 'All') return lookTemplates;
    return lookTemplates.filter((item) => item.avatarLook.category === selectedCategory);
  }, [lookTemplates, selectedCategory]);

  const selectedLook = useMemo(
    () => lookTemplates.find((t) => t.id === selectedLookId) || null,
    [lookTemplates, selectedLookId]
  );

  const isFeaturePaused = isGateOff || !isModeAReady || headSwapPausedByAdmin || aiAvatarGate.headSwapEnabled === false;
  const isDailyLimitExhausted = !isVerifiedAdminUser && dailyRemaining <= 0;

  const handleImagePick = async (
    event: React.ChangeEvent<HTMLInputElement>,
    target: 'face' | 'body'
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setActionError('Please upload a JPG, PNG, or WebP photo.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setActionError('Photo must be 15 MB or smaller.');
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setActionError(null);
      if (target === 'face') {
        setFacePhotoDataUrl(dataUrl);
        setFacePhotoName(file.name);
      } else {
        setBodyPhotoDataUrl(dataUrl);
        setBodyPhotoName(file.name);
      }
    } catch (err: any) {
      setActionError(err?.message || 'Could not read image file.');
    }
  };

  const handleAudioPick = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|m4a|aac|ogg|webm)$/i.test(file.name)) {
      setActionError('Please upload a valid MP3, WAV, M4A, or AAC audio file.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setActionError('Audio file must be 25 MB or smaller.');
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      setActionError(null);
      setAudioBase64(dataUrl);
      setAudioFileName(file.name);
    } catch (err: any) {
      setActionError(err?.message || 'Could not read audio file.');
    }
  };

  const handlePlayVoiceSample = async (voiceId: string) => {
    if (playingSampleVoiceId === voiceId && sampleAudioRef.current) {
      sampleAudioRef.current.pause();
      sampleAudioRef.current = null;
      setPlayingSampleVoiceId(null);
      return;
    }
    if (sampleAudioRef.current) {
      sampleAudioRef.current.pause();
      sampleAudioRef.current = null;
    }
    setPlayingSampleVoiceId(voiceId);
    try {
      const loaded = await loadAvatarVoiceSample(voiceId, voiceLanguage);
      if (!loaded.ok) {
        setPlayingSampleVoiceId(null);
        return;
      }
      const audio = new Audio(loaded.url);
      sampleAudioRef.current = audio;
      audio.onended = () => setPlayingSampleVoiceId(null);
      audio.onerror = () => setPlayingSampleVoiceId(null);
      await audio.play();
    } catch {
      setPlayingSampleVoiceId(null);
    }
  };

  const canBuildPayload = useMemo(() => {
    if (!facePhotoDataUrl || !bodyPhotoDataUrl || !selectedLookId) return false;
    if (!rightsAcknowledged) return false;
    if (speechSource === 'upload_audio') {
      return Boolean(audioBase64);
    }
    if (!spokenScript.trim()) return false;
    if (voiceMode === 'my_voice') {
      return Boolean(selectedVoiceProfileId);
    }
    return true;
  }, [
    facePhotoDataUrl,
    bodyPhotoDataUrl,
    selectedLookId,
    rightsAcknowledged,
    speechSource,
    audioBase64,
    spokenScript,
    voiceMode,
    selectedVoiceProfileId
  ]);

  const buildPayload = () => ({
    lookTemplateId: selectedLookId,
    facePhotoBase64: facePhotoDataUrl,
    bodyGuidePhotoBase64: bodyPhotoDataUrl,
    speechSource,
    ...(speechSource === 'upload_audio'
      ? { audioBase64, audioFileName }
      : {
          voiceMode,
          voiceLanguage,
          spokenScript: spokenScript.trim(),
          voiceSpeed,
          ...(voiceMode === 'preset_ai'
            ? { presetVoiceId }
            : { voiceProfileId: selectedVoiceProfileId })
        }),
    performanceStyle,
    ...(customerInstruction.trim() ? { customerInstruction: customerInstruction.trim().slice(0, 300) } : {}),
    rightsAcknowledged,
    jobSessionId: jobSessionIdRef.current
  });

  const handleCheckQuote = async (): Promise<AiAvatarCustomLookQuoteResponse | null> => {
    if (!isAuthenticated) {
      onRequireAuth();
      return null;
    }
    if (!canBuildPayload) {
      setActionError('Please upload both photos, pick an Avatar Look, add audio or script, and confirm permission.');
      return null;
    }
    setIsQuoting(true);
    setActionError(null);
    const res = await getCustomLookAvatarQuote(buildPayload());
    setIsQuoting(false);
    if (!res.ok || !res.quote) {
      setActionError(res.error || 'Could not calculate live price right now.');
      return null;
    }
    setQuote(res.quote);
    setDailyLimit(res.quote.dailyLimit);
    setDailyRemaining(res.quote.dailyRemaining);
    return res.quote;
  };

  const handleGenerate = async (confirmedOverride?: number) => {
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (isFeaturePaused) {
      setActionError(headSwapPauseReason || 'Custom Look AI Avatar is temporarily paused right now.');
      return;
    }
    if (isDailyLimitExhausted) {
      setActionError(`You have used all ${dailyLimit} free Custom Look Head Swaps for today. Please try again tomorrow.`);
      return;
    }
    if (!canBuildPayload) {
      setActionError('Please complete all steps: Face Photo, Full Body Photo, Avatar Look, Audio/Script, and confirmation.');
      return;
    }

    setActionError(null);
    setPriceIncreaseNotice(null);

    let activeQuote = quote;
    if (!activeQuote) {
      activeQuote = await handleCheckQuote();
      if (!activeQuote) return;
    }

    setIsGenerating(true);
    const genRes = await startCustomLookAvatarGeneration({
      ...buildPayload(),
      quoteId: activeQuote.quoteId,
      confirmedCreditCost: confirmedOverride ?? activeQuote.creditsRequired,
      idempotencyKey: idempotencyKeyRef.current
    });
    setIsGenerating(false);

    if (genRes.ok && genRes.generation) {
      idempotencyKeyRef.current = makeClientIdempotencyKey();
      const g = genRes.generation;
      onPreviewResult({
        id: g.id,
        generationId: g.id,
        mode: 'custom_look',
        avatarName: selectedLook?.title || 'Custom Look Avatar',
        avatarPhotoUrl: facePhotoDataUrl,
        lookTemplateId: selectedLook?.id,
        lookTemplateTitle: selectedLook?.title,
        headSwapFileId: g.headSwapFileId,
        headSwapPreviewUrl: g.headSwapPreviewUrl,
        videoRetryEligible: g.videoRetryEligible,
        spokenScript: speechSource === 'write_script' ? spokenScript.trim() : undefined,
        voiceMode: speechSource === 'write_script' ? voiceMode : undefined,
        voiceLanguage: speechSource === 'write_script' ? voiceLanguage : undefined,
        stage: genRes.stage || 'creating_look',
        status: g.status,
        providerStatus: g.providerStatus,
        creditCost: g.creditCost,
        chargeStatus: g.chargeStatus,
        refundStatus: g.refundStatus,
        createdAt: g.createdAt,
        isDemoPreview: false
      });
      return;
    }

    if (genRes.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED' && genRes.priceIncrease) {
      setPriceIncreaseNotice({
        previousCredits: genRes.priceIncrease.previousCredits,
        newRequiredCredits: genRes.priceIncrease.newRequiredCredits
      });
      return;
    }

    if (!shouldPreserveAvatarIdempotencyKey(genRes)) {
      idempotencyKeyRef.current = makeClientIdempotencyKey();
    }
    setActionError(genRes.error || 'Could not start AI Avatar generation. Any video credits were safely returned.');
  };

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      {/* Compact Sticky Top App Bar (<= 56px) */}
      <header className="sticky top-0 z-30 h-14 border-b border-white/10 bg-[#07080C]/95 px-3 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-5xl items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to AI Avatar Studio"
              className={`flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-white hover:bg-white/10 ${FOCUS}`}
            >
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <h1 className="truncate font-display text-base font-extrabold text-white sm:text-lg">
              Custom Look AI Avatar
            </h1>
          </div>

          <div className="shrink-0 text-right tabular-nums">
            {isVerifiedAdminUser ? (
              <span className="text-xs font-bold text-emerald-300">Admin Free</span>
            ) : (
              <span className="text-xs font-bold text-[#f5d77f]">{walletBalance} Credits</span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 pt-4">
        {isFeaturePaused && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2.5 rounded-2xl border border-amber-500/40 bg-amber-950/35 p-3.5 text-xs text-amber-100"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <div>
              <p className="font-bold text-white">Custom Look Avatar Temporarily Paused</p>
              <p className="mt-0.5 text-amber-200/90">
                {headSwapPauseReason || 'This mode is temporarily paused for maintenance. Please try again shortly.'}
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* Left Column: 2 Required Photos + Avatar Look Template Gallery */}
          <div className="space-y-5 lg:col-span-7">
            {/* Steps 1 & 2: Two Required Photos */}
            <section className="rounded-3xl border border-white/10 bg-[#12151D] p-4 sm:p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-extrabold text-white">1. Upload Your Two Photos</h2>
                  <p className="mt-0.5 text-xs text-stone-400">
                    Clear Face Photo + Full Body Photo (both required).
                  </p>
                </div>
                <span className="shrink-0 text-xs font-semibold tabular-nums text-[#f5d77f]">
                  {isVerifiedAdminUser ? 'Admin Unlimited' : `${dailyRemaining}/${dailyLimit} Free Today`}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Face Photo Card */}
                <div className="space-y-2 rounded-2xl border border-white/10 bg-[#0B0E14] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">Clear Face Photo *</span>
                    <button
                      type="button"
                      onClick={() => setShowFaceGuide((v) => !v)}
                      className={`inline-flex min-h-[32px] cursor-pointer items-center gap-1 text-[11px] font-semibold text-[#f5d77f] hover:underline ${FOCUS}`}
                    >
                      <span>Guide</span>
                      {showFaceGuide ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  {facePhotoDataUrl ? (
                    <div className="relative aspect-[3/4] overflow-hidden rounded-xl border border-emerald-500/40 bg-black">
                      <img src={facePhotoDataUrl} alt="Selected face" className="h-full w-full object-cover object-top" />
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-2">
                        <span className="truncate text-[11px] text-white">{facePhotoName || 'Face photo'}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setFacePhotoDataUrl('');
                            setFacePhotoName('');
                          }}
                          aria-label="Remove face photo"
                          className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-black/70 text-rose-300 hover:bg-rose-950/80 ${FOCUS}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label
                      className={`flex aspect-[3/4] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#f5d77f]/45 bg-[#12151D] p-3 text-center transition-colors hover:border-[#f5d77f] hover:bg-white/[0.03] ${FOCUS}`}
                    >
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => handleImagePick(e, 'face')}
                        className="sr-only"
                      />
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#f5d77f]/15 text-[#f5d77f]">
                        <Upload className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="text-xs font-bold text-white">Upload Clear Face</span>
                      <span className="text-[11px] text-stone-400">Front-facing · Good light</span>
                    </label>
                  )}

                  {facePhotoDataUrl && (
                    <label className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-white/5 text-xs font-semibold text-stone-200 hover:bg-white/10">
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => handleImagePick(e, 'face')}
                        className="sr-only"
                      />
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Replace Face Photo</span>
                    </label>
                  )}
                </div>

                {/* Full Body Photo Card (Guide Only) */}
                <div className="space-y-2 rounded-2xl border border-white/10 bg-[#0B0E14] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-white">Full Body Photo *</span>
                    <button
                      type="button"
                      onClick={() => setShowBodyGuide((v) => !v)}
                      className={`inline-flex min-h-[32px] cursor-pointer items-center gap-1 text-[11px] font-semibold text-[#f5d77f] hover:underline ${FOCUS}`}
                    >
                      <span>Guide</span>
                      {showBodyGuide ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                  </div>

                  {bodyPhotoDataUrl ? (
                    <div className="relative aspect-[3/4] overflow-hidden rounded-xl border border-emerald-500/40 bg-black">
                      <img src={bodyPhotoDataUrl} alt="Selected full body guide" className="h-full w-full object-cover object-top" />
                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-1 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-2">
                        <span className="truncate text-[11px] text-white">{bodyPhotoName || 'Body guide'}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setBodyPhotoDataUrl('');
                            setBodyPhotoName('');
                          }}
                          aria-label="Remove full body photo"
                          className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-black/70 text-rose-300 hover:bg-rose-950/80 ${FOCUS}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label
                      className={`flex aspect-[3/4] cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-purple-400/45 bg-[#12151D] p-3 text-center transition-colors hover:border-purple-300 hover:bg-white/[0.03] ${FOCUS}`}
                    >
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => handleImagePick(e, 'body')}
                        className="sr-only"
                      />
                      <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-purple-500/15 text-purple-200">
                        <UserRound className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="text-xs font-bold text-white">Upload Full Body</span>
                      <span className="text-[11px] text-stone-400">Template-matching guide</span>
                    </label>
                  )}

                  {bodyPhotoDataUrl && (
                    <label className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-white/5 text-xs font-semibold text-stone-200 hover:bg-white/10">
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => handleImagePick(e, 'body')}
                        className="sr-only"
                      />
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Replace Full Body Photo</span>
                    </label>
                  )}
                </div>
              </div>

              {showFaceGuide && <AvatarPhotoGuideVisual mode="face" />}
              {showBodyGuide && <AvatarPhotoGuideVisual mode="body" />}

              <p className="text-[11.5px] leading-relaxed text-stone-300">
                <strong className="text-[#f5d77f]">Important:</strong> Your Full Body Photo is a template-matching guide only. Your final body, outfit, pose, and background will come from the Avatar Look template you choose below.
              </p>
            </section>

            {/* Step 3: Avatar Look Template Gallery */}
            <section className="rounded-3xl border border-white/10 bg-[#12151D] p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-base font-extrabold text-white">2. Choose an Avatar Look</h2>
                  <p className="mt-0.5 text-xs text-stone-400">Verified single-person templates only.</p>
                </div>
                <button
                  type="button"
                  onClick={loadTemplates}
                  className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-xl bg-white/5 px-3 text-xs font-semibold text-stone-200 hover:bg-white/10 ${FOCUS}`}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Refresh</span>
                </button>
              </div>

              {/* 5 Category Tabs */}
              <div className="flex gap-2 overflow-x-auto pb-1">
                {(['All', ...AVATAR_LOOK_CATEGORIES] as Array<'All' | AvatarLookCategory>).map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`min-h-[40px] shrink-0 cursor-pointer rounded-xl px-3.5 text-xs font-bold transition-colors ${
                        active
                          ? 'bg-[#f5d77f] text-[#1a1203]'
                          : 'border border-white/10 bg-[#0B0E14] text-stone-300 hover:border-white/25'
                      } ${FOCUS}`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              {loadingLooks ? (
                <div className="rounded-2xl border border-white/10 bg-[#0B0E14] p-6 text-center text-xs text-stone-400">
                  Loading verified Avatar Look templates…
                </div>
              ) : looksError ? (
                <div role="alert" className="rounded-2xl border border-rose-500/40 bg-rose-950/40 p-4 text-xs text-rose-200">
                  {looksError}
                </div>
              ) : filteredLooks.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/15 bg-[#0B0E14] p-6 text-center space-y-1.5">
                  <p className="text-sm font-bold text-white">No Avatar Looks Available Yet</p>
                  <p className="text-xs text-stone-400 leading-relaxed">
                    No single-person templates are tagged for this category yet. Please check another category or ask the studio admin to enable Avatar Look templates.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {filteredLooks.map((item) => {
                    const isSelected = selectedLookId === item.id;
                    const poseLabel = LOOK_POSE_LABELS[item.avatarLook.pose] || item.avatarLook.pose;
                    return (
                      <div
                        key={item.id}
                        className={`overflow-hidden rounded-2xl border bg-[#0B0E14] transition-colors ${
                          isSelected ? 'border-[#f5d77f] ring-1 ring-[#f5d77f]/60' : 'border-white/10 hover:border-white/25'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedLookId(item.id)}
                          className={`relative block aspect-[3/4] w-full cursor-pointer overflow-hidden bg-black text-left ${FOCUS}`}
                        >
                          <img
                            src={item.coverUrl || item.imageUrl}
                            alt={item.title}
                            className="h-full w-full object-cover object-top"
                          />
                          {isSelected && (
                            <span className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full bg-[#f5d77f] text-[#1a1203] shadow">
                              <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
                            </span>
                          )}
                        </button>
                        <div className="space-y-1.5 p-2.5">
                          <p className="truncate text-xs font-bold text-white">{item.title}</p>
                          <p className="truncate text-[11px] text-stone-400">
                            {item.avatarLook.category} · {poseLabel}
                          </p>
                          <button
                            type="button"
                            onClick={() => setPreviewLookItem(item)}
                            className={`inline-flex min-h-[36px] w-full cursor-pointer items-center justify-center gap-1 rounded-lg bg-white/5 text-[11px] font-semibold text-stone-200 hover:bg-white/10 ${FOCUS}`}
                          >
                            <Eye className="h-3.5 w-3.5 text-[#f5d77f]" aria-hidden="true" />
                            <span>Preview Look</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right Column (Sticky on Desktop): Speech, Performance Style, Consent, Live Quote & CTA */}
          <div className="space-y-5 lg:col-span-5 lg:sticky lg:top-18">
            {/* Step 4: Speech / Audio */}
            <section className="rounded-3xl border border-white/10 bg-[#12151D] p-4 sm:p-5 space-y-3.5">
              <h2 className="font-display text-base font-extrabold text-white">3. Add Voice or Script</h2>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSpeechSource('write_script')}
                  className={`min-h-[44px] cursor-pointer rounded-xl px-3 text-xs font-bold transition-colors ${
                    speechSource === 'write_script'
                      ? 'bg-[#f5d77f] text-[#1a1203]'
                      : 'border border-white/10 bg-[#0B0E14] text-stone-300'
                  } ${FOCUS}`}
                >
                  Write My Script
                </button>
                <button
                  type="button"
                  onClick={() => setSpeechSource('upload_audio')}
                  className={`min-h-[44px] cursor-pointer rounded-xl px-3 text-xs font-bold transition-colors ${
                    speechSource === 'upload_audio'
                      ? 'bg-[#f5d77f] text-[#1a1203]'
                      : 'border border-white/10 bg-[#0B0E14] text-stone-300'
                  } ${FOCUS}`}
                >
                  Upload My Audio
                </button>
              </div>

              {speechSource === 'upload_audio' ? (
                <div className="space-y-2.5">
                  {audioBase64 ? (
                    <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-500/40 bg-[#0B0E14] p-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <Volume2 className="h-4 w-4 shrink-0 text-emerald-400" />
                        <span className="truncate text-xs font-semibold text-white">{audioFileName || 'Audio track ready'}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAudioBase64('');
                          setAudioFileName('');
                        }}
                        className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/5 text-rose-300 hover:bg-rose-950/60 ${FOCUS}`}
                        aria-label="Remove audio"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <label
                      className={`flex min-h-[112px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-white/20 bg-[#0B0E14] p-4 text-center hover:border-[#f5d77f]/70 ${FOCUS}`}
                    >
                      <input
                        type="file"
                        accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.webm"
                        onChange={handleAudioPick}
                        className="sr-only"
                      />
                      <Mic className="h-5 w-5 text-[#f5d77f]" aria-hidden="true" />
                      <span className="text-xs font-bold text-white">Tap to Upload Audio</span>
                      <span className="text-[11px] text-stone-400">MP3, WAV, M4A or AAC · Max 10 min</span>
                    </label>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Language + Speed */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex gap-1.5">
                      {(['hi-IN', 'en-IN'] as AiAvatarVoiceLanguage[]).map((lang) => (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => setVoiceLanguage(lang)}
                          className={`min-h-[36px] cursor-pointer rounded-lg px-3 text-xs font-bold ${
                            voiceLanguage === lang
                              ? 'bg-purple-500 text-white'
                              : 'border border-white/10 bg-[#0B0E14] text-stone-300'
                          } ${FOCUS}`}
                        >
                          {lang === 'hi-IN' ? 'Hindi' : 'English'}
                        </button>
                      ))}
                    </div>

                    <div className="flex gap-1">
                      {[0.85, 1.0, 1.15].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => setVoiceSpeed(spd)}
                          className={`min-h-[36px] cursor-pointer rounded-lg px-2.5 text-[11px] font-bold tabular-nums ${
                            voiceSpeed === spd
                              ? 'bg-white/20 text-[#f5d77f]'
                              : 'border border-white/10 bg-[#0B0E14] text-stone-400'
                          } ${FOCUS}`}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Starter Chips */}
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {STARTER_SCRIPTS.map((chip) => (
                      <button
                        key={chip.label}
                        type="button"
                        onClick={() => {
                          setVoiceLanguage(chip.lang);
                          setSpokenScript(chip.text);
                        }}
                        className={`min-h-[34px] shrink-0 cursor-pointer rounded-lg border border-white/10 bg-[#0B0E14] px-2.5 text-[11px] font-semibold text-stone-200 hover:border-[#f5d77f]/50 ${FOCUS}`}
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  <textarea
                    rows={4}
                    value={spokenScript}
                    onChange={(e) => setSpokenScript(e.target.value)}
                    placeholder="Write what you want your AI Avatar to say..."
                    className="w-full rounded-2xl border border-white/15 bg-[#0B0E14] p-3 text-sm text-white placeholder-stone-500 focus:border-[#f5d77f] focus:outline-none"
                  />

                  {/* Voice Mode */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setVoiceMode('preset_ai')}
                      className={`min-h-[40px] cursor-pointer rounded-xl px-2 text-xs font-bold ${
                        voiceMode === 'preset_ai'
                          ? 'border border-[#f5d77f]/60 bg-[#f5d77f]/15 text-[#f5d77f]'
                          : 'border border-white/10 bg-[#0B0E14] text-stone-300'
                      } ${FOCUS}`}
                    >
                      Preset Studio Voices
                    </button>
                    <button
                      type="button"
                      onClick={() => setVoiceMode('my_voice')}
                      disabled={!isModeBMyVoiceReady && savedVoiceProfiles.length === 0}
                      className={`min-h-[40px] cursor-pointer rounded-xl px-2 text-xs font-bold disabled:opacity-50 ${
                        voiceMode === 'my_voice'
                          ? 'border border-[#f5d77f]/60 bg-[#f5d77f]/15 text-[#f5d77f]'
                          : 'border border-white/10 bg-[#0B0E14] text-stone-300'
                      } ${FOCUS}`}
                    >
                      My Saved Voice
                    </button>
                  </div>

                  {voiceMode === 'preset_ai' ? (
                    <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                      {!isModeBPresetReady && (
                        <p className="text-[11px] text-amber-300">Preset studio voices are currently unavailable.</p>
                      )}
                      {CURATED_HINDI_FIRST_PRESET_VOICES.map((voice) => {
                        const active = presetVoiceId === voice.voiceId;
                        const playing = playingSampleVoiceId === voice.voiceId;
                        return (
                          <div
                            key={voice.voiceId}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                              active ? 'border-[#f5d77f] bg-[#f5d77f]/10' : 'border-white/10 bg-[#0B0E14]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setPresetVoiceId(voice.voiceId)}
                              className="min-w-0 flex-1 cursor-pointer text-left"
                            >
                              <p className="truncate text-xs font-bold text-white">{voice.customerLabel}</p>
                              <p className="truncate text-[11px] text-stone-400">
                                {voice.genderHint === 'female' ? 'Female' : 'Male'} · {voice.displayTone || voice.toneTag}
                              </p>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePlayVoiceSample(voice.voiceId)}
                              aria-label={playing ? `Stop ${voice.customerLabel} preview` : `Preview ${voice.customerLabel}`}
                              className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/10 text-[#f5d77f] hover:bg-white/15 ${FOCUS}`}
                            >
                              {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : savedVoiceProfiles.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-white/15 bg-[#0B0E14] p-3 text-xs text-stone-400">
                      No saved personal voice found yet. Save your voice sample inside your Avatar Profile first, or choose a Preset Studio Voice.
                    </p>
                  ) : (
                    <select
                      value={selectedVoiceProfileId}
                      onChange={(e) => setSelectedVoiceProfileId(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0B0E14] px-3 text-xs text-white"
                    >
                      {savedVoiceProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </section>

            {/* Step 5: Performance Style */}
            <section className="rounded-3xl border border-white/10 bg-[#12151D] p-4 sm:p-5 space-y-3">
              <h2 className="font-display text-base font-extrabold text-white">4. Performance Style</h2>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {AVATAR_PERFORMANCE_PRESETS.map((preset) => {
                  const active = performanceStyle === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setPerformanceStyle(preset.id)}
                      className={`min-h-[44px] cursor-pointer rounded-xl border px-2.5 py-2 text-left transition-colors ${
                        active
                          ? 'border-[#f5d77f] bg-[#f5d77f]/15 text-white'
                          : 'border-white/10 bg-[#0B0E14] text-stone-300 hover:border-white/25'
                      } ${FOCUS}`}
                    >
                      <span className="block text-xs font-bold">{preset.label}</span>
                      <span className="block text-[10px] text-stone-400">{preset.hint}</span>
                    </button>
                  );
                })}
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-stone-400">
                  <label htmlFor="custom-look-note">Optional Note (delivery / expression)</label>
                  <span className="tabular-nums">{customerInstruction.length}/300</span>
                </div>
                <input
                  id="custom-look-note"
                  type="text"
                  maxLength={300}
                  value={customerInstruction}
                  onChange={(e) => setCustomerInstruction(e.target.value)}
                  placeholder="e.g. Slight warm smile, gentle head nods"
                  className="min-h-[44px] w-full rounded-xl border border-white/15 bg-[#0B0E14] px-3 text-xs text-white placeholder-stone-500 focus:border-[#f5d77f] focus:outline-none"
                />
              </div>
            </section>

            {/* Step 6: Rights Confirmation, Live Quote & Single Primary CTA */}
            <section className="rounded-3xl border border-[#f5d77f]/35 bg-[#12151D] p-4 sm:p-5 space-y-3.5">
              <PermissionRow checked={rightsAcknowledged} onChange={setRightsAcknowledged}>
                I confirm I own or have permission to use these photos, audio, and script.
              </PermissionRow>

              <div className="space-y-1.5 rounded-2xl border border-white/10 bg-[#0B0E14] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-400">Head Swap Look</span>
                  <span className="font-bold text-emerald-300">
                    FREE (Launch Offer)
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-stone-400">Remaining Free Swaps Today</span>
                  <span className="font-bold tabular-nums text-white">
                    {isVerifiedAdminUser ? 'Admin Unlimited' : `${dailyRemaining}/${dailyLimit}`}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-1.5">
                  <span className="font-bold text-white">Video Creation</span>
                  <span className="font-extrabold tabular-nums text-[#f5d77f]">
                    {isVerifiedAdminUser
                      ? 'ADMIN TEST · 0 Credits'
                      : quote
                      ? `${quote.creditsRequired} Credits`
                      : 'Calculated live before start'}
                  </span>
                </div>
              </div>

              {actionError && (
                <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/50 p-3 text-xs text-rose-200">
                  {actionError}
                </div>
              )}

              {priceIncreaseNotice && (
                <div className="space-y-2 rounded-xl border border-amber-500/45 bg-amber-950/40 p-3 text-xs text-amber-100">
                  <p>
                    Video price updated from <strong>{priceIncreaseNotice.previousCredits}</strong> to{' '}
                    <strong>{priceIncreaseNotice.newRequiredCredits}</strong> credits (Head Swap Look stays FREE).
                  </p>
                  <button
                    type="button"
                    onClick={() => handleGenerate(priceIncreaseNotice.newRequiredCredits)}
                    className={`min-h-[44px] w-full cursor-pointer rounded-xl ${GOLD_CTA} text-xs`}
                  >
                    Confirm {priceIncreaseNotice.newRequiredCredits} Credits & Generate
                  </button>
                </div>
              )}

              {!quote && canBuildPayload && !isFeaturePaused && !isDailyLimitExhausted && (
                <button
                  type="button"
                  disabled={isQuoting}
                  onClick={handleCheckQuote}
                  className={`min-h-[44px] w-full cursor-pointer rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-bold text-stone-100 hover:bg-white/10 disabled:opacity-50 ${FOCUS}`}
                >
                  {isQuoting ? 'Checking Live Video Price…' : 'Check Live Video Price'}
                </button>
              )}

              <button
                type="button"
                disabled={isGenerating || isQuoting || isFeaturePaused || isDailyLimitExhausted || !canBuildPayload}
                onClick={() => handleGenerate()}
                className={`flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl px-4 text-sm font-extrabold tracking-wide active:scale-[0.98] disabled:cursor-not-allowed ${
                  isGenerating || isQuoting || isFeaturePaused || isDailyLimitExhausted || !canBuildPayload
                    ? GOLD_OFF
                    : GOLD_CTA
                } ${FOCUS}`}
              >
                {isGenerating ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Starting Your AI Avatar…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    <span>GENERATE MY AI AVATAR</span>
                  </>
                )}
              </button>

              <p className="flex items-center justify-center gap-1.5 text-[11px] text-stone-400">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Private studio storage · Video credits refunded if creation fails</span>
              </p>
            </section>
          </div>
        </div>
      </main>

      {/* Zero-API-Cost Avatar Look Template Preview Modal */}
      {previewLookItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewLookItem.title}`}
        >
          <div className="relative w-full max-w-sm overflow-hidden rounded-3xl border border-white/15 bg-[#12151D] shadow-2xl">
            <button
              type="button"
              onClick={() => setPreviewLookItem(null)}
              aria-label="Close look preview"
              className={`absolute right-3 top-3 z-10 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-black/75 text-white hover:bg-black ${FOCUS}`}
            >
              <X className="h-5 w-5" />
            </button>
            <div className="aspect-[3/4] w-full bg-black">
              <img
                src={previewLookItem.imageUrl || previewLookItem.coverUrl}
                alt={previewLookItem.title}
                className="h-full w-full object-cover object-top"
              />
            </div>
            <div className="space-y-2.5 p-4">
              <div>
                <h3 className="text-base font-extrabold text-white">{previewLookItem.title}</h3>
                <p className="text-xs text-stone-400">
                  {previewLookItem.avatarLook.category} ·{' '}
                  {LOOK_POSE_LABELS[previewLookItem.avatarLook.pose] || previewLookItem.avatarLook.pose}
                </p>
                {previewLookItem.description && (
                  <p className="mt-1 text-xs leading-snug text-stone-300">{previewLookItem.description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedLookId(previewLookItem.id);
                  setPreviewLookItem(null);
                }}
                className={`min-h-[44px] w-full cursor-pointer rounded-xl ${GOLD_CTA} text-xs font-extrabold`}
              >
                Use This Look Template
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
