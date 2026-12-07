import React, { useState } from 'react';
import {
  ArrowLeft,
  Volume2,
  Mic,
  Sparkles,
  UserPlus,
  AlertCircle,
  Info,
  Lock
} from 'lucide-react';
import {
  AiAvatarProfile,
  AiAvatarVoiceMode,
  AiAvatarDemoResult
} from '../../types';

interface SpeakScriptScreenProps {
  avatars: AiAvatarProfile[];
  walletBalance: number;
  isGateOff: boolean;
  onBack: () => void;
  onCreateNewAvatar: () => void;
  onPreviewResult: (result: AiAvatarDemoResult) => void;
}

const PRESET_AI_VOICES = [
  {
    id: 'preset_warm_narrator',
    label: 'Warm Studio Host (English)',
    sampleText: 'Welcome to AI Prime Studio. Your avatar is ready for your script.'
  },
  {
    id: 'preset_bright_creator',
    label: 'Bright Reels Creator (English)',
    sampleText: 'Hey everyone, check out this quick update created in AI Prime Studio.'
  },
  {
    id: 'preset_calm_story',
    label: 'Calm Storyteller (English)',
    sampleText: 'Tell your story clearly with natural expression and studio lighting.'
  }
];

export const SpeakScriptScreen: React.FC<SpeakScriptScreenProps> = ({
  avatars,
  walletBalance,
  isGateOff,
  onBack,
  onCreateNewAvatar,
  onPreviewResult
}) => {
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>(avatars[0]?.id || '');
  const [spokenScript, setSpokenScript] = useState<string>('');
  const [voiceMode, setVoiceMode] = useState<AiAvatarVoiceMode>('preset_ai');
  const [selectedPresetVoiceId, setSelectedPresetVoiceId] = useState<string>(PRESET_AI_VOICES[0].id);
  const [visualDirection, setVisualDirection] = useState<string>('');
  const [voicePreviewStatus, setVoicePreviewStatus] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const selectedAvatar = avatars.find((a) => a.id === selectedAvatarId) || avatars[0];
  const selectedPreset = PRESET_AI_VOICES.find((v) => v.id === selectedPresetVoiceId) || PRESET_AI_VOICES[0];

  const handlePreviewPresetVoice = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setVoicePreviewStatus('Browser voice preview is not supported on this device.');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const textToSpeak = spokenScript.trim() || selectedPreset.sampleText;
      const utterance = new SpeechSynthesisUtterance(textToSpeak.slice(0, 180));
      utterance.lang = 'en-US';
      utterance.onstart = () => setVoicePreviewStatus(`Playing preview: ${selectedPreset.label}`);
      utterance.onend = () => setVoicePreviewStatus(null);
      utterance.onerror = () => setVoicePreviewStatus('Voice preview unavailable on this browser.');
      window.speechSynthesis.speak(utterance);
    } catch {
      setVoicePreviewStatus('Voice preview unavailable on this browser.');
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
      setFormError('Selected avatar has no My Voice reference yet. Choose AI Preset Voice or add a voice in Create My Avatar.');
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
      presetVoiceLabel: voiceMode === 'preset_ai' ? selectedPreset.label : selectedAvatar.voiceSampleName || 'My Voice Reference',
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
              <h1 className="text-lg sm:text-xl font-extrabold font-display text-white truncate">
                Speak My Script
              </h1>
              <p className="text-xs text-stone-400 truncate">
                Script → Voice Synthesis → InfiniteTalk Fast (Batch 1 UI Shell)
              </p>
            </div>
          </div>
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

        {/* 2. Spoken Script Field (NO hardcoded 500-char limit) */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-purple-500/35 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="avatar-spoken-script" className="text-sm sm:text-base font-extrabold text-white">
              2. Spoken Script
            </label>
            <span className="text-xs font-mono tabular-nums text-stone-400">
              {spokenScript.length} characters
            </span>
          </div>

          <textarea
            id="avatar-spoken-script"
            rows={4}
            value={spokenScript}
            onChange={(e) => {
              setSpokenScript(e.target.value);
              setFormError(null);
            }}
            placeholder="Write exactly what your avatar should say..."
            className="w-full p-3.5 rounded-xl bg-[#07080C] border border-white/15 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-pink-400 resize-y"
          />

          <p className="text-[11px] text-stone-400 flex items-start gap-1.5 leading-relaxed">
            <Info className="w-3.5 h-3.5 text-purple-300 shrink-0 mt-0.5" />
            <span>
              Published OmniVoice pricing: &lt;100 chars $0.005 · 500 chars $0.025 · 1,000 chars $0.05 (exact character caps unhardcoded pending API verification). Hindi / Devanagari output quality: NOT TESTED yet.
            </span>
          </p>
        </section>

        {/* 3. AI Voice / My Voice Selection */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-3.5">
          <h2 className="text-sm sm:text-base font-extrabold text-white">
            3. Select Voice Source
          </h2>

          <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#07080C] border border-white/10">
            <button
              type="button"
              onClick={() => setVoiceMode('preset_ai')}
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
              onClick={() => setVoiceMode('my_voice')}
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
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {PRESET_AI_VOICES.map((voice) => (
                  <button
                    key={voice.id}
                    type="button"
                    onClick={() => setSelectedPresetVoiceId(voice.id)}
                    className={`min-h-[44px] p-3 rounded-xl border text-left text-xs font-semibold cursor-pointer transition-colors ${
                      selectedPresetVoiceId === voice.id
                        ? 'bg-purple-500/15 border-purple-400 text-white'
                        : 'bg-[#07080C] border-white/10 text-stone-300 hover:border-white/25'
                    }`}
                  >
                    {voice.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={handlePreviewPresetVoice}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white inline-flex items-center gap-2 cursor-pointer"
                >
                  <Volume2 className="w-4 h-4 text-pink-300" />
                  <span>Preview Voice Sample</span>
                </button>
                <span className="text-[11px] text-stone-400">
                  {voicePreviewStatus || 'Gemini TTS candidate pending model & Hindi verification.'}
                </span>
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
                    OmniVoice attaches this voice reference on every speech-generation request (no permanent provider voice ID).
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
                Batch 1 Preview · 0 credits deducted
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
              {isGateOff ? 'Preview Result Screen (Demo · Gate OFF)' : 'Preview Result Screen (Batch 1 Demo)'}
            </span>
          </button>
        </section>
      </div>
    </div>
  );
};
