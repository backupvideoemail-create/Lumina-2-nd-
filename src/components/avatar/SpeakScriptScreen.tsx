import React, { useState, useRef, useEffect } from 'react';
import {
  ArrowLeft,
  Volume2,
  Mic,
  Sparkles,
  UserPlus,
  AlertCircle,
  Info,
  Lock,
  HelpCircle,
  Languages,
  Square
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

interface SpeakScriptScreenProps {
  avatars: AiAvatarProfile[];
  walletBalance: number;
  isGateOff: boolean;
  onBack: () => void;
  onCreateNewAvatar: () => void;
  onPreviewResult: (result: AiAvatarDemoResult) => void;
}

export const SpeakScriptScreen: React.FC<SpeakScriptScreenProps> = ({
  avatars,
  walletBalance,
  isGateOff,
  onBack,
  onCreateNewAvatar,
  onPreviewResult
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
  const [formError, setFormError] = useState<string | null>(null);
  const [tutorialOpen, setTutorialOpen] = useState(false);

  const staticAudioRef = useRef<HTMLAudioElement | null>(null);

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
   * Zero-per-preview-cost preview:
   * 1) Preferred: Play one pre-saved static R2 sample audio URL (₹0 per preview, 0 TTS API calls).
   * 2) Optional device SpeechSynthesis fallback: Must strictly use a matching hi-IN (or en-*) voice.
   *    Never silently fall back to English when Hindi is selected.
   */
  const handlePreviewPresetVoice = () => {
    if (isPlayingPreview) {
      stopAllPreviews();
      setVoicePreviewStatus(null);
      return;
    }

    setVoicePreviewWarning(null);
    setVoicePreviewStatus(null);

    // 1. Preferred zero-cost static pre-saved R2 clip (when uploaded in Batch 2)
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

    // 2. Device-local browser SpeechSynthesis preview (strictly ₹0, zero paid TTS calls)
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
          // Strict rule: Do NOT silently fall back to English when Hindi is selected.
          setVoicePreviewWarning(
            `No Hindi (hi-IN) device voice is installed on this browser/device. Silent English fallback is blocked. Final AI generation uses Gemini prebuilt voice "${selectedPreset.voiceId}"; static R2 studio samples (₹0/preview) will play here once uploaded.`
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
          if (hindiVoices.length === 1) {
            setVoicePreviewWarning(
              'Note: Your device only has 1 Hindi browser voice installed, so browser previews sound identical across presets. Final Gemini AI output uses distinct studio voices.'
            );
          } else {
            setVoicePreviewWarning(
              'Truthful notice: Device preview voice may differ from final Gemini AI voice. Zero paid TTS APIs called.'
            );
          }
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

      // English option (en-IN preferred, then en-*)
      const englishVoices = allVoices.filter((v) => v.lang.toLowerCase().startsWith('en'));
      if (englishVoices.length === 0) {
        setVoicePreviewWarning(
          'No English speech voice found on this device. Pre-saved static R2 studio samples will play here once uploaded.'
        );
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
        setVoicePreviewWarning(
          pool.length <= 1
            ? 'Your device provides only 1 English browser voice; final Gemini AI output uses distinct prebuilt voices. Zero paid TTS APIs called.'
            : 'Truthful notice: Device preview may differ from final Gemini AI voice. Zero paid TTS APIs called.'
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

  const handleGeneratePreview = () => {
    if (!selectedAvatar) {
      setFormError('Please select or create an Avatar first.');
      return;
    }
    if (!spokenScript.trim()) {
      setFormError('Please enter your Spoken Script before previewing.');
      return;
    }
    if (voiceMode === 'my_voice' && !selectedAvatar.voiceSamplePreviewUrl) {
      setFormError(
        'Selected avatar has no My Voice reference yet. Choose AI Preset Voice or add a voice in Create My Avatar.'
      );
      return;
    }
    setFormError(null);

    // Note: Visual Direction is kept strictly separate from spokenScript (never merged into TTS text).
    onPreviewResult({
      id: `avatar_demo_${Date.now()}`,
      mode: 'speak_script',
      avatarName: selectedAvatar.name,
      avatarPhotoUrl: selectedAvatar.photoPreviewUrl,
      spokenScript: spokenScript.trim(),
      visualDirection: visualDirection.trim() || undefined,
      voiceMode,
      voiceLanguage,
      presetVoiceId: voiceMode === 'preset_ai' ? selectedPreset.voiceId : undefined,
      presetVoiceLabel:
        voiceMode === 'preset_ai'
          ? `${selectedPreset.customerLabel} (Gemini ID: ${selectedPreset.voiceId})`
          : selectedAvatar.voiceSampleName || 'My Voice Reference',
      stage: 'preparing_audio',
      createdAt: new Date().toISOString(),
      isDemoPreview: true
    });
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
                Speak My Script
              </h1>
              <p className="text-xs text-stone-400 truncate">
                Hindi / English Script → AI or My Voice → InfiniteTalk Fast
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

        {/* 1. Select Avatar */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-white">1. Select Avatar</h2>
            <button
              type="button"
              onClick={onCreateNewAvatar}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>New Avatar</span>
            </button>
          </div>

          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
            {avatars.map((avatar) => {
              const isSelected = selectedAvatar?.id === avatar.id;
              return (
                <button
                  key={avatar.id}
                  type="button"
                  onClick={() => setSelectedAvatarId(avatar.id)}
                  className={`min-w-[140px] p-2.5 rounded-2xl border text-left transition-all cursor-pointer shrink-0 ${
                    isSelected
                      ? 'bg-[#1B1F29] border-[#d4af37] shadow-[0_0_16px_rgba(212,175,55,0.25)]'
                      : 'bg-[#07080C] border-white/10 hover:border-white/25'
                  }`}
                >
                  <img
                    src={avatar.photoPreviewUrl}
                    alt={avatar.name}
                    referrerPolicy="no-referrer"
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
        </section>

        {/* 2. Spoken Voice Language (Hindi Default + English Option) & Script Field */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-purple-500/35 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="avatar-spoken-script" className="text-sm sm:text-base font-extrabold text-white">
              2. Spoken Script
            </label>
            <span className="text-xs font-mono tabular-nums text-stone-400">
              {spokenScript.length} characters
            </span>
          </div>

          {/* Voice Language Toggle (Hindi Default for Indian creators) */}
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
                  setVoicePreviewStatus(null);
                  setVoicePreviewWarning(null);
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
                  setVoicePreviewStatus(null);
                  setVoicePreviewWarning(null);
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
            rows={4}
            value={spokenScript}
            onChange={(e) => {
              setSpokenScript(e.target.value);
              setFormError(null);
            }}
            placeholder={
              voiceLanguage === 'hi-IN'
                ? 'यहाँ हिंदी (Devanagari) या Hinglish में अपनी स्क्रिप्ट लिखें...'
                : 'Write your spoken script in English...'
            }
            className="w-full p-3.5 rounded-xl bg-[#07080C] border border-white/15 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-pink-400 resize-y"
          />

          <p className="text-[11px] text-stone-400 flex items-start gap-1.5 leading-relaxed">
            <Info className="w-3.5 h-3.5 text-purple-300 shrink-0 mt-0.5" />
            <span>
              Published OmniVoice pricing: &lt;100 chars $0.005 · 500 chars $0.025 · 1,000 chars $0.05 (exact character caps unhardcoded pending API verification). Hindi / Devanagari OmniVoice output quality remains NOT TESTED until Owner-approved testing.
            </span>
          </p>
        </section>

        {/* 3. AI Preset Voice (Gemini TTS Catalog) vs My Voice (OmniVoice) */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-3.5">
          <h2 className="text-sm sm:text-base font-extrabold text-white">
            3. Select Voice Source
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
              {/* Curated 4 Hindi-First Voices Mapped to Real Official Gemini Prebuilt Voice IDs */}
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
                        setVoicePreviewStatus(null);
                        setVoicePreviewWarning(null);
                      }}
                      className={`min-h-[64px] p-3 rounded-xl border text-left transition-all cursor-pointer space-y-1 ${
                        isSel
                          ? 'bg-purple-500/15 border-purple-400 text-white shadow-sm'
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

              {/* Zero-Cost Voice Preview Controls */}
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
                        : `Preview ${selectedPreset.voiceId} (${voiceLanguage === 'hi-IN' ? 'Hindi' : 'English'})`}
                    </span>
                  </button>

                  <span className="text-[11px] text-emerald-300 font-semibold">
                    ₹0 Preview · Zero Paid TTS Calls
                  </span>
                </div>

                {voicePreviewStatus && (
                  <p className="text-[11px] text-purple-200 leading-relaxed">
                    {voicePreviewStatus}
                  </p>
                )}
                {voicePreviewWarning && (
                  <p className="text-[11px] text-amber-200 leading-relaxed">
                    {voicePreviewWarning}
                  </p>
                )}
                {!voicePreviewStatus && !voicePreviewWarning && (
                  <p className="text-[11px] text-stone-400 leading-relaxed">
                    Zero-cost strategy: Approved static Hindi R2 clips play at ₹0 once uploaded ({GEMINI_TTS_CANDIDATE_CONFIG.candidateModels.join(' / ')} pending entitlement, Hindi QA &amp; privacy confirmation). Device preview strictly uses a real {voiceLanguage} voice without silent English fallback.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="p-3.5 rounded-xl bg-[#07080C] border border-purple-400/30 space-y-2">
              {selectedAvatar?.voiceSamplePreviewUrl ? (
                <>
                  <p className="text-xs font-semibold text-purple-200">
                    Using voice reference from {selectedAvatar.name}: {selectedAvatar.voiceSampleName || 'Uploaded Voice'}
                  </p>
                  <audio controls src={selectedAvatar.voiceSamplePreviewUrl} className="w-full h-10" />
                  <p className="text-[11px] text-stone-400">
                    OmniVoice requires reference audio + text on every speech-generation request (no reusable provider Voice ID or trained Digital Twin).
                  </p>
                </>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-xs text-stone-300">
                    No voice sample attached to <strong className="text-white">{selectedAvatar?.name}</strong> yet.
                  </p>
                  <button
                    type="button"
                    onClick={onCreateNewAvatar}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/45 text-xs font-bold text-purple-200 cursor-pointer shrink-0"
                  >
                    Create Avatar with My Voice
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* 4. Separate Optional Visual Direction (NEVER sent into spoken TTS text) */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-teal-500/30 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="avatar-visual-direction" className="text-sm sm:text-base font-extrabold text-white">
              4. Visual Direction (Optional)
            </label>
            <span className="text-[11px] font-semibold text-teal-300">Video Motion Only</span>
          </div>

          <textarea
            id="avatar-visual-direction"
            rows={2}
            value={visualDirection}
            onChange={(e) => setVisualDirection(e.target.value)}
            placeholder="e.g., Gentle smile, steady eye contact, warm studio lighting (optional)"
            className="w-full p-3 rounded-xl bg-[#07080C] border border-white/15 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-teal-400 resize-y"
          />

          <p className="text-[11px] text-stone-400">
            Visual Direction is strictly separated from your Spoken Script and is never sent into TTS spoken audio.
          </p>
        </section>

        {/* 5. Estimated Credits & Balance + Generate */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-[#d4af37]/35 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#07080C] border border-white/10">
              <span className="text-stone-400 block">Estimated Credits</span>
              <span className="text-sm font-bold text-[#f5d77f] mt-0.5 block">
                Pending Live Pricing API Quote
              </span>
              <span className="text-[11px] text-stone-500">
                Uses live input quote &amp; receipt (no hardcoded 3s/5s min)
              </span>
            </div>
            <div className="p-3 rounded-xl bg-[#07080C] border border-white/10">
              <span className="text-stone-400 block">Available Balance</span>
              <span className="text-base font-extrabold tabular-nums text-white mt-0.5 block">
                {walletBalance} Credits
              </span>
              <span className="text-[11px] text-emerald-300">
                Batch 1.1 Preview · 0 credits deducted
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleGeneratePreview}
            className="w-full min-h-[48px] py-3.5 px-5 rounded-2xl gold-button text-sm sm:text-base font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          >
            {isGateOff ? <Lock className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
            <span>
              {isGateOff ? 'Preview Result Screen (Demo · Gate OFF)' : 'Preview Result Screen (Batch 1.1 Demo)'}
            </span>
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
