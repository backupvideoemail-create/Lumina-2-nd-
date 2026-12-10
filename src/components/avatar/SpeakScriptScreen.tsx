import React, { useState, useRef, useEffect } from 'react';
import {
  ArrowLeft,
  Volume2,
  Mic,
  Sparkles,
  UserPlus,
  Info,
  Lock,
  HelpCircle,
  Languages,
  Square,
  ShieldAlert
} from 'lucide-react';
import {
  AiAvatarProfile,
  AiAvatarVoiceMode,
  AiAvatarVoiceLanguage,
  AiAvatarDemoResult
} from '../../types';
import {
  CURATED_HINDI_FIRST_PRESET_VOICES,
  GEMINI_TTS_CANDIDATE_CONFIG
} from '../../config/avatarVoiceCatalog';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';
import { AuthorizedAvatarImage, AuthorizedAvatarAudio } from './AuthorizedAvatarMedia';

interface SpeakScriptScreenProps {
  avatars: AiAvatarProfile[];
  walletBalance: number;
  isGateOff: boolean;
  isModeBReady: boolean;
  onBack: () => void;
  onCreateNewAvatar: () => void;
  onPreviewResult: (result: AiAvatarDemoResult) => void;
}

export const SpeakScriptScreen: React.FC<SpeakScriptScreenProps> = ({
  avatars,
  walletBalance,
  isGateOff,
  isModeBReady,
  onBack,
  onCreateNewAvatar
}) => {
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(avatars[0]?.id || '');
  const [voiceLanguage, setVoiceLanguage] = useState<AiAvatarVoiceLanguage>('hi-IN');
  const [spokenScript, setSpokenScript] = useState<string>('');
  const [voiceMode, setVoiceMode] = useState<AiAvatarVoiceMode>('preset_ai');
  const [selectedPresetVoiceId, setSelectedPresetVoiceId] = useState<string>(
    CURATED_HINDI_FIRST_PRESET_VOICES[0].voiceId
  );
  const [visualDirection, setVisualDirection] = useState<string>('');
  const [voicePreviewStatus, setVoicePreviewStatus] = useState<string | null>(null);
  const [voicePreviewWarning, setVoicePreviewWarning] = useState<string | null>(null);
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [tutorialOpen, setTutorialOpen] = useState(false);

  const staticAudioRef = useRef<HTMLAudioElement | null>(null);
  const atProfileLimit = avatars.length >= 5;

  useEffect(() => {
    if (avatars.length > 0 && !avatars.some((a) => a.id === selectedAvatarId)) {
      setSelectedAvatarId(avatars[0].id);
    }
  }, [avatars, selectedAvatarId]);

  const selectedAvatar = avatars.find((a) => a.id === selectedAvatarId) || avatars[0];
  const selectedPresetIndex = Math.max(
    0,
    CURATED_HINDI_FIRST_PRESET_VOICES.findIndex((v) => v.voiceId === selectedPresetVoiceId)
  );
  const selectedPreset =
    CURATED_HINDI_FIRST_PRESET_VOICES[selectedPresetIndex] || CURATED_HINDI_FIRST_PRESET_VOICES[0];

  const stopAllPreviews = () => {
    if (staticAudioRef.current) {
      staticAudioRef.current.pause();
      staticAudioRef.current.currentTime = 0;
      staticAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cleanup errors
      }
    }
    setIsPlayingPreview(false);
  };

  useEffect(() => {
    return () => stopAllPreviews();
  }, []);

  /**
   * Zero-cost local browser preview ONLY (0 paid TTS API calls, 0 WaveSpeed calls).
   */
  const handlePreviewPresetVoice = () => {
    if (isPlayingPreview) {
      stopAllPreviews();
      setVoicePreviewStatus(null);
      return;
    }

    setVoicePreviewWarning(null);
    setVoicePreviewStatus(null);

    if (selectedPreset.staticSampleAudioUrl) {
      try {
        const audio = new Audio(selectedPreset.staticSampleAudioUrl);
        staticAudioRef.current = audio;
        audio.onplay = () => {
          setIsPlayingPreview(true);
          setVoicePreviewStatus(
            `Playing saved studio sample: ${selectedPreset.customerLabel} (Gemini ID: ${selectedPreset.voiceId}) · ₹0 API cost.`
          );
        };
        audio.onended = () => {
          setIsPlayingPreview(false);
          setVoicePreviewStatus(null);
        };
        audio.onerror = () => {
          setIsPlayingPreview(false);
          setVoicePreviewWarning('Saved sample audio could not be loaded.');
        };
        audio.play().catch(() => {
          setIsPlayingPreview(false);
          setVoicePreviewWarning('Tap again to allow audio playback in your browser.');
        });
        return;
      } catch {
        setIsPlayingPreview(false);
      }
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setVoicePreviewWarning(
        'Device browser speech preview is unavailable here. Pre-saved static R2 studio clips (₹0/preview) will play once uploaded.'
      );
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const allVoices = window.speechSynthesis.getVoices() || [];

      if (voiceLanguage === 'hi-IN') {
        const hindiVoices = allVoices.filter((v) => v.lang.toLowerCase().startsWith('hi'));
        if (hindiVoices.length === 0) {
          setVoicePreviewWarning(
            `No Hindi (hi-IN) device voice is installed on this browser/device. Silent English fallback is blocked.`
          );
          return;
        }

        const assignedDeviceVoice = hindiVoices[selectedPresetIndex % hindiVoices.length];
        const textToSpeak = spokenScript.trim() || selectedPreset.sampleScriptHi;
        const utterance = new SpeechSynthesisUtterance(textToSpeak.slice(0, 180));
        utterance.voice = assignedDeviceVoice;
        utterance.lang = assignedDeviceVoice.lang || 'hi-IN';

        utterance.onstart = () => {
          setIsPlayingPreview(true);
          setVoicePreviewStatus(
            `Device Hindi preview (${assignedDeviceVoice.name}) for "${selectedPreset.voiceId}".`
          );
        };
        utterance.onend = () => {
          setIsPlayingPreview(false);
          setVoicePreviewStatus(null);
        };
        utterance.onerror = () => {
          setIsPlayingPreview(false);
          setVoicePreviewWarning('Hindi device preview failed on this browser.');
        };
        window.speechSynthesis.speak(utterance);
        return;
      }

      const englishVoices = allVoices.filter((v) => v.lang.toLowerCase().startsWith('en'));
      if (englishVoices.length === 0) {
        setVoicePreviewWarning('No English speech voice found on this device.');
        return;
      }

      const indianEnglish = englishVoices.filter((v) => v.lang.toLowerCase() === 'en-in');
      const pool = indianEnglish.length > 0 ? indianEnglish : englishVoices;
      const assignedVoice = pool[selectedPresetIndex % pool.length];
      const textToSpeak = spokenScript.trim() || selectedPreset.sampleScriptEn;
      const utterance = new SpeechSynthesisUtterance(textToSpeak.slice(0, 180));
      utterance.voice = assignedVoice;
      utterance.lang = assignedVoice.lang || 'en-IN';

      utterance.onstart = () => {
        setIsPlayingPreview(true);
        setVoicePreviewStatus(
          `Device English preview (${assignedVoice.name}) for "${selectedPreset.voiceId}".`
        );
      };
      utterance.onend = () => {
        setIsPlayingPreview(false);
        setVoicePreviewStatus(null);
      };
      utterance.onerror = () => {
        setIsPlayingPreview(false);
        setVoicePreviewWarning('English device preview failed on this browser.');
      };
      window.speechSynthesis.speak(utterance);
    } catch {
      setIsPlayingPreview(false);
      setVoicePreviewWarning('Browser voice preview unavailable on this device.');
    }
  };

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
              <h1 className="text-lg sm:text-xl font-extrabold font-display tracking-tight text-white truncate">
                Speak My Script (Not Ready)
              </h1>
              <p className="text-xs text-stone-400 truncate">
                Disabled in Batch 2 · Pending TTS &amp; OmniVoice Verification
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
        {/* Strict Mode B Not Ready Banner */}
        <div className="p-4 rounded-2xl bg-amber-950/40 border border-amber-400/45 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-100 leading-relaxed space-y-1">
            <p className="font-bold text-amber-200">
              Speak My Script (Mode B) — NOT READY in Batch 2
            </p>
            <p>
              Mode B generation is disabled on both client and server (HTTP 501 MODE_B_NOT_READY, 0 API calls, 0 credits deducted) until Hindi TTS, OmniVoice duration caps, and voice safety verification are completed. You can use <strong>Sing / Lip-Sync with My Audio</strong> (Mode A) right now.
            </p>
          </div>
        </div>

        {/* 1. Select Avatar */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-white">1. Saved Avatar</h2>
            <button
              type="button"
              disabled={atProfileLimit}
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
                onClick={onCreateNewAvatar}
                className="min-h-[40px] px-4 py-2 rounded-xl gold-button text-xs font-bold cursor-pointer"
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
                    onClick={() => setSelectedAvatarId(avatar.id)}
                    className={`min-w-[140px] max-w-[160px] p-2.5 rounded-2xl border text-left transition-all cursor-pointer shrink-0 ${
                      isSelected
                        ? 'bg-[#1B1F29] border-[#d4af37]'
                        : 'bg-[#07080C] border-white/10 hover:border-white/25'
                    }`}
                  >
                    <AuthorizedAvatarImage
                      src={avatar.photoPreviewUrl}
                      alt={avatar.name}
                      className="w-full h-24 rounded-xl object-cover mb-2"
                    />
                    <p className="text-xs font-bold text-white truncate">{avatar.name}</p>
                    <p className="text-[11px] text-stone-400 truncate">
                      {avatar.voiceSamplePreviewUrl ? 'Photo + My Voice' : 'Photo Profile'}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Spoken Script Preview (Read-only planning / voice sample inspection) */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-purple-500/25 space-y-3 opacity-85">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="avatar-spoken-script" className="text-sm sm:text-base font-extrabold text-white">
              2. Spoken Script (Preview Only)
            </label>
            <span className="text-xs font-mono tabular-nums text-stone-400">
              {spokenScript.length} characters
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-[#07080C] border border-white/10">
            <span className="text-xs font-semibold text-stone-300 inline-flex items-center gap-1.5">
              <Languages className="w-4 h-4 text-pink-300 shrink-0" />
              <span>Avatar Voice Language</span>
            </span>
            <div className="inline-flex items-center p-1 rounded-xl bg-[#12151D] border border-white/10">
              <button
                type="button"
                onClick={() => {
                  stopAllPreviews();
                  setVoiceLanguage('hi-IN');
                }}
                className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  voiceLanguage === 'hi-IN'
                    ? 'bg-gradient-to-r from-purple-500 to-pink-500 text-white'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                Hindi (Default)
              </button>
              <button
                type="button"
                onClick={() => {
                  stopAllPreviews();
                  setVoiceLanguage('en-IN');
                }}
                className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  voiceLanguage === 'en-IN'
                    ? 'bg-gradient-to-r from-purple-500 to-pink-500 text-white'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                English
              </button>
            </div>
          </div>

          <textarea
            id="avatar-spoken-script"
            rows={3}
            value={spokenScript}
            onChange={(e) => setSpokenScript(e.target.value)}
            placeholder={
              voiceLanguage === 'hi-IN'
                ? 'यहाँ हिंदी (Devanagari) या Hinglish में अपनी स्क्रिप्ट टेस्ट कर सकते हैं (जनरेशन अभी बंद है)...'
                : 'Draft script for browser voice preview only (generation disabled)...'
            }
            className="w-full p-3.5 rounded-xl bg-[#07080C] border border-white/15 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-pink-400 resize-y"
          />
        </section>

        {/* 3. Voice Source Inspection (₹0 local browser preview) */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-3.5">
          <h2 className="text-sm sm:text-base font-extrabold text-white">
            3. Inspect Voice Options
          </h2>

          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#07080C] border border-white/10">
            <button
              type="button"
              onClick={() => {
                stopAllPreviews();
                setVoiceMode('preset_ai');
              }}
              className={`min-h-[44px] py-2 px-3 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                voiceMode === 'preset_ai'
                  ? 'bg-gradient-to-r from-purple-500 to-pink-500 text-white'
                  : 'text-stone-300 hover:text-white'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>AI Preset Voice</span>
            </button>
            <button
              type="button"
              onClick={() => {
                stopAllPreviews();
                setVoiceMode('my_voice');
              }}
              className={`min-h-[44px] py-2 px-3 rounded-lg text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                voiceMode === 'my_voice'
                  ? 'bg-gradient-to-r from-purple-500 to-pink-500 text-white'
                  : 'text-stone-300 hover:text-white'
              }`}
            >
              <Mic className="w-4 h-4" />
              <span>My Voice</span>
            </button>
          </div>

          {voiceMode === 'preset_ai' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {CURATED_HINDI_FIRST_PRESET_VOICES.map((voice) => {
                  const isSel = selectedPresetVoiceId === voice.voiceId;
                  return (
                    <button
                      key={voice.voiceId}
                      type="button"
                      onClick={() => {
                        stopAllPreviews();
                        setSelectedPresetVoiceId(voice.voiceId);
                      }}
                      className={`min-h-[64px] p-3 rounded-xl border text-left transition-all cursor-pointer space-y-1 ${
                        isSel
                          ? 'bg-purple-500/15 border-purple-400 text-white'
                          : 'bg-[#07080C] border-white/10 text-stone-300 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-white truncate">
                          {voice.customerLabel}
                        </span>
                        <span className="text-[10px] font-mono text-pink-300 shrink-0">
                          ID: {voice.voiceId}
                        </span>
                      </div>
                      <p className="text-[11px] text-stone-400 leading-snug">
                        {voiceLanguage === 'hi-IN' ? voice.descriptionHi : voice.descriptionEn}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="p-3 rounded-xl bg-[#07080C] border border-white/10 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handlePreviewPresetVoice}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-2 cursor-pointer"
                  >
                    {isPlayingPreview ? (
                      <Square className="w-3.5 h-3.5 text-pink-300 fill-pink-300" />
                    ) : (
                      <Volume2 className="w-4 h-4 text-pink-300" />
                    )}
                    <span>
                      {isPlayingPreview
                        ? 'Stop Preview'
                        : `Local Device Preview (${voiceLanguage === 'hi-IN' ? 'Hindi' : 'English'})`}
                    </span>
                  </button>
                  <span className="text-[11px] text-emerald-300 font-semibold">
                    ₹0 Preview · Zero Paid TTS Calls
                  </span>
                </div>
                {voicePreviewStatus && <p className="text-[11px] text-purple-200">{voicePreviewStatus}</p>}
                {voicePreviewWarning && <p className="text-[11px] text-amber-200">{voicePreviewWarning}</p>}
                {!voicePreviewStatus && !voicePreviewWarning && (
                  <p className="text-[11px] text-stone-400 flex items-start gap-1.5">
                    <Info className="w-3.5 h-3.5 text-purple-300 shrink-0 mt-0.5" />
                    <span>
                      Candidate models ({GEMINI_TTS_CANDIDATE_CONFIG.candidateModels.join(' / ')}) and OmniVoice remain NOT READY in Batch 2.
                    </span>
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-[#07080C] border border-purple-400/30 space-y-2">
              {selectedAvatar?.voiceSamplePreviewUrl ? (
                <>
                  <p className="text-xs font-semibold text-purple-200">
                    Saved private Voice Sample ({selectedAvatar.name}): {selectedAvatar.voiceSampleName || 'Voice Reference'}
                  </p>
                  <AuthorizedAvatarAudio src={selectedAvatar.voiceSamplePreviewUrl} />
                  <p className="text-[11px] text-stone-400">
                    Safely stored in your private Avatar Profile for future Mode B release.
                  </p>
                </>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs text-stone-300">
                    {selectedAvatar
                      ? (
                        <>
                          No voice sample attached to <strong className="text-white">{selectedAvatar.name}</strong> yet.
                        </>
                      )
                      : 'No saved Avatar Profile yet.'}
                  </p>
                  <button
                    type="button"
                    disabled={atProfileLimit}
                    onClick={onCreateNewAvatar}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/45 text-xs font-bold text-purple-200 cursor-pointer shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {atProfileLimit ? 'Edit a Saved Avatar to Add Voice' : 'Create Avatar with Voice Sample'}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Disabled Generate Section */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-3 opacity-80">
          <div className="flex items-center justify-between text-xs text-stone-400">
            <span>Available Balance: <strong className="text-white tabular-nums">{walletBalance} Credits</strong></span>
            <span className="text-amber-300 font-semibold">Mode B Disabled</span>
          </div>

          <input
            type="hidden"
            value={visualDirection}
            onChange={(e) => setVisualDirection(e.target.value)}
          />

          <button
            type="button"
            disabled={isGateOff || !isModeBReady}
            className="w-full min-h-[48px] py-3.5 px-5 rounded-2xl bg-white/10 border border-white/15 text-sm sm:text-base font-extrabold text-stone-400 flex items-center justify-center gap-2 cursor-not-allowed"
          >
            <Lock className="w-4 h-4 text-amber-300" />
            <span>Speak My Script — NOT READY (Disabled in Batch 2)</span>
          </button>
        </section>
      </div>

      <TutorialPlayerModal
        isOpen={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
        placement="ai_avatar_speak_script"
      />
    </div>
  );
};
