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
  SlidersHorizontal,
  Upload,
  Wallet
} from 'lucide-react';
import { AiAvatarProfile, AiAvatarDemoResult, AiAvatarQuoteResponse } from '../../types';
import { useApp } from '../../context/AppContext';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';
import { AuthorizedAvatarImage } from './AuthorizedAvatarMedia';
import modeAArt from '../../assets/images/avatar_modea_art.webp';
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
  const { getAiAvatarQuote, startAiAvatarLipSync } = useApp();

  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(avatars[0]?.id || '');
  const [audioName, setAudioName] = useState<string>('');
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string>('');
  const [audioBase64, setAudioBase64] = useState<string>('');
  const [jobSessionId, setJobSessionId] = useState<string>(() => createJobSessionId());
  const [visualDirection, setVisualDirection] = useState<string>('');

  const [quote, setQuote] = useState<AiAvatarQuoteResponse | null>(null);
  const [isQuoting, setIsQuoting] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [priceIncreasePrompt, setPriceIncreasePrompt] = useState<{
    previousCredits: number;
    newRequiredCredits: number;
    quote?: AiAvatarQuoteResponse;
  } | null>(null);

  const [audioRightsConfirmed, setAudioRightsConfirmed] = useState(false);
  const [directionOpen, setDirectionOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const audioInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (avatars.length > 0 && !avatars.some((a) => a.id === selectedAvatarId)) {
      setSelectedAvatarId(avatars[0].id);
    }
  }, [avatars, selectedAvatarId]);

  const selectedAvatar = avatars.find((a) => a.id === selectedAvatarId) || avatars[0];

  const handleAudioSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    setPriceIncreasePrompt(null);
    setIdempotencyKey(null);
    if (file.size > MAX_AUDIO_BYTES) {
      setFormError('Audio file must be 20 MB or smaller (MP3, WAV, M4A, AAC, OGG).');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setAudioName(file.name);
      setAudioPreviewUrl(URL.createObjectURL(file));
      setAudioBase64(dataUrl);
      setQuote(null);
      setAudioRightsConfirmed(false);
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
    if (!isDemoMode && !audioRightsConfirmed) {
      setFormError('Please confirm you own this audio or have permission to use it.');
      return;
    }
    if (isQuoting || isSubmitting) return;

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
        audioRightsAcknowledged: true,
        visualDirection: visualDirection.trim() || undefined
      });
      if (!res.ok || !res.quote) {
        setFormError(res.error || 'Unable to get the price right now. Please try again.');
        return;
      }
      setQuote(res.quote);
    } finally {
      setIsQuoting(false);
    }
  };

  const submitGeneration = async (confirmedOverrideCredits?: number) => {
    if (!selectedAvatar) {
      setFormError('Please select or create an Avatar Profile first.');
      return;
    }
    if (!audioPreviewUrl) {
      setFormError('Please upload a song or audio clip to lip-sync.');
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
      setFormError('Lip-Sync video creation is not available right now.');
      return;
    }

    if (!isDemoMode && !audioRightsConfirmed) {
      setFormError('Please confirm you own this audio or have permission to use it.');
      return;
    }

    if (isSubmitting) return;

    const activeIdemKey =
      confirmedOverrideCredits !== undefined
        ? `av_sync_${jobSessionId}_${Date.now()}`
        : idempotencyKey || `av_sync_${jobSessionId}_${Date.now()}`;
    setIdempotencyKey(activeIdemKey);

    setFormError(null);
    setIsSubmitting(true);

    try {
      const res = await startAiAvatarLipSync({
        profileId: selectedAvatar.id,
        jobSessionId,
        ...(quote?.quoteId ? { quoteId: quote.quoteId } : {}),
        ...(quote?.audioFileId
          ? { audioFileId: quote.audioFileId }
          : { audioBase64, audioFileName: audioName || 'track.mp3' }),
        audioRightsAcknowledged: true,
        visualDirection: visualDirection.trim() || undefined,
        confirmedCreditCost: confirmedOverrideCredits ?? quote?.creditsRequired,
        idempotencyKey: activeIdemKey
      });

      if (!res.ok) {
        if (res.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED' && res.priceIncrease) {
          if (res.priceIncrease.quote) {
            setQuote(res.priceIncrease.quote);
          }
          setPriceIncreasePrompt({
            previousCredits: res.priceIncrease.previousCredits,
            newRequiredCredits: res.priceIncrease.newRequiredCredits,
            quote: res.priceIncrease.quote
          });
          setIdempotencyKey(null);
          return;
        }
        setIdempotencyKey(null);
        setFormError(res.error || 'Could not start Lip-Sync video generation.');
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
      setIsSubmitting(false);
    }
  };

  const generateDisabled =
    isSubmitting || isQuoting || !selectedAvatar || !audioPreviewUrl || (!isDemoMode && (isGateOff || !isModeAReady));
  const previewDisabled =
    isQuoting || isSubmitting || !audioPreviewUrl || !selectedAvatar || isGateOff || !isModeAReady;

  return (
    <AvatarScreenShell>
      <AvatarPageHeader onBack={onBack} backLabel="Back to AI Avatar Studio">
        Sing / Lip-Sync
        <br />
        with My Audio
      </AvatarPageHeader>

      {formError && (
        <div role="alert" className="mb-3 flex items-center gap-2.5 rounded-2xl border border-rose-500/45 bg-rose-950/60 p-3.5 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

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
                  onClick={() => {
                    setSelectedAvatarId(avatar.id);
                    setQuote(null);
                    setPriceIncreasePrompt(null);
                    setIdempotencyKey(null);
                  }}
                  className={`${isSelected ? FRAME : FRAME_OFF} min-w-[190px] shrink-0 cursor-pointer text-left ${avatars.length === 1 ? 'w-full' : ''} ${FOCUS}`}
                >
                  <span className={`${isSelected ? INNER : INNER_OFF} flex min-h-[52px] items-center gap-3 px-2.5`}>
                    <AuthorizedAvatarImage src={avatar.photoPreviewUrl} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover ring-1 ring-white/30" />
                    <span className="min-w-0 flex-1 truncate text-base font-bold text-white">{avatar.name}</span>
                    {avatars.length === 1 && <ChevronRight className="h-5 w-5 text-white" aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onCreateNewAvatar}
            className={`mt-1 min-h-11 cursor-pointer rounded-xl px-2 text-xs font-bold text-[#f5d77f] hover:bg-white/10 ${FOCUS}`}
          >
            + New Avatar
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
          <span className="relative mx-auto block aspect-[246/111] w-[88%] overflow-hidden rounded-xl">
            <img src={modeAArt} alt="" className="absolute inset-0 h-full w-full object-cover" />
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

      <div className="mt-3 grid grid-cols-3 gap-2.5">
        <button type="button" onClick={() => audioInputRef.current?.click()} className={`${FRAME} block cursor-pointer ${FOCUS}`}>
          <span className={`${INNER} flex min-h-[88px] flex-col items-center justify-center gap-1.5 px-1 py-2 text-center`}>
            <Upload className="h-6 w-6 text-fuchsia-300" aria-hidden="true" />
            <span className="text-[13.5px] font-bold leading-tight text-white">{audioPreviewUrl ? 'Change Audio' : 'Upload Audio'}</span>
          </span>
        </button>
        {[
          { label: 'Record Audio', icon: <Mic className="h-6 w-6" aria-hidden="true" /> },
          { label: 'From Library', icon: <FolderOpen className="h-6 w-6" aria-hidden="true" /> }
        ].map((t) => (
          <div key={t.label} aria-disabled="true" className={`${FRAME_OFF} relative cursor-not-allowed`}>
            <span className={`${INNER_OFF} flex min-h-[88px] flex-col items-center justify-center gap-1.5 px-1 py-2 text-center`}>
              <span className="text-white/40">{t.icon}</span>
              <span className="text-[13.5px] font-bold leading-tight text-white/55">{t.label}</span>
            </span>
            <span className="absolute right-1.5 top-1.5 rounded-full border border-[#f5d77f]/50 bg-[#0f0c1e] px-1.5 text-[10px] font-bold leading-4 text-[#f5d77f]">Soon</span>
          </div>
        ))}
      </div>

      <p className="mt-3 flex items-start gap-2.5 text-[13px] leading-snug text-stone-200">
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-white/80" aria-hidden="true" />
        Use any permitted audio: song, rap, reel soundtrack or dialogue. MP3, WAV or M4A, up to 20 MB.
      </p>
      {!isDemoMode && (
        <PermissionRow
          checked={audioRightsConfirmed}
          onChange={(v) => {
            setAudioRightsConfirmed(v);
            setFormError(null);
          }}
        >
          I own this audio or have permission to use it.
        </PermissionRow>
      )}

      {/* Visual direction (optional) */}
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
        <textarea
          id="lipsync-visual-direction"
          aria-label="Visual direction"
          rows={2}
          maxLength={400}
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
          sub={quote ? `${quote.creditsRequired} Credits` : '(Live Quote)'}
        />
        <InfoChip icon={<Wallet className="h-5 w-5" aria-hidden="true" />} label="Available Balance" sub={`${walletBalance} Credits`} />
      </div>

      {priceIncreasePrompt && (
        <div role="alert" className="mt-3 space-y-2.5 rounded-xl border border-amber-400/50 bg-amber-950/50 p-3.5 text-xs">
          <div className="flex items-start gap-2 text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>
              The price changed from <strong>{priceIncreasePrompt.previousCredits} Credits</strong> to{' '}
              <strong>{priceIncreasePrompt.newRequiredCredits} Credits</strong>. No credits were deducted.
            </span>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => submitGeneration(priceIncreasePrompt.newRequiredCredits)}
            className={`min-h-11 w-full cursor-pointer rounded-xl bg-amber-400 px-4 py-2 font-extrabold text-black hover:bg-amber-300 disabled:opacity-50 ${FOCUS}`}
          >
            Confirm New Price ({priceIncreasePrompt.newRequiredCredits} Credits) &amp; Generate
          </button>
        </div>
      )}

      {!isDemoMode && (
        <button
          type="button"
          disabled={previewDisabled}
          onClick={handlePreviewPrice}
          className={`mt-4 flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-full text-lg disabled:cursor-not-allowed ${
            previewDisabled ? PURPLE_OFF : PURPLE_CTA
          } ${FOCUS}`}
        >
          {isQuoting ? <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" /> : null}
          <span>{quote ? 'Refresh Price' : 'Preview Price'}</span>
          {!isQuoting && <ArrowRight className="h-5 w-5" aria-hidden="true" />}
        </button>
      )}

      <button
        type="button"
        disabled={generateDisabled}
        onClick={() => submitGeneration()}
        className={`mt-3 flex min-h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full px-4 text-lg active:scale-[0.98] disabled:cursor-not-allowed ${
          generateDisabled ? GOLD_OFF : GOLD_CTA
        } ${FOCUS}`}
      >
        {isSubmitting ? (
          <>
            <RefreshCw className="h-5 w-5 animate-spin" aria-hidden="true" />
            <span>Starting…</span>
          </>
        ) : !isDemoMode && (isGateOff || !isModeAReady) ? (
          <>
            <Lock className="h-5 w-5" aria-hidden="true" />
            <span>Not Available Right Now</span>
          </>
        ) : (
          <>
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#1a1203]">
              <Play className="h-3.5 w-3.5 fill-[#ffc933] text-[#ffc933]" aria-hidden="true" />
            </span>
            <span>{isDemoMode ? 'Preview Result' : 'Generate Video'}</span>
          </>
        )}
      </button>

      <button
        type="button"
        onClick={() => setTutorialOpen(true)}
        className={`mx-auto mt-3 flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-[#f5d77f] hover:bg-white/10 ${FOCUS}`}
      >
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
        How It Works
      </button>

      <TutorialPlayerModal isOpen={tutorialOpen} onClose={() => setTutorialOpen(false)} placement="ai_avatar_lipsync" />
    </AvatarScreenShell>
  );
};
