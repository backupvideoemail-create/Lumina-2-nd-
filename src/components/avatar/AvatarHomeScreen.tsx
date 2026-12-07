import React, { useState } from 'react';
import {
  ArrowLeft,
  UserPlus,
  Music2,
  MessageSquareText,
  Film,
  Lock,
  ChevronRight,
  Globe,
  ShieldAlert,
  UserRound
} from 'lucide-react';
import { AiAvatarProfile } from '../../types';

interface AvatarHomeScreenProps {
  previewImageUrl: string;
  savedAvatars: AiAvatarProfile[];
  isGateOff: boolean;
  onBackToStudioHub: () => void;
  onCreateAvatar: () => void;
  onSelectLipSync: () => void;
  onSelectSpeakScript: () => void;
}

const HOW_IT_WORKS_STEPS = {
  en: [
    {
      step: '01',
      title: 'Create Avatar Profile',
      desc: 'Upload 1 clear front portrait photo. Optionally add your own voice reference or a video clip for clip-based jobs.'
    },
    {
      step: '02',
      title: 'Pick Your Avatar Mode',
      desc: 'Choose "Sing / Lip-Sync with My Audio" for songs/audio tracks, or "Speak My Script" to turn text into speech.'
    },
    {
      step: '03',
      title: 'Voice & Visual Direction',
      desc: 'Pick an AI voice or your own voice sample, and optionally add Visual Direction (camera/mood only, never spoken).'
    },
    {
      step: '04',
      title: 'Private Preview & Safe Share',
      desc: 'Track Preparing Audio → Creating Video → Saving Result, download privately, share to WhatsApp, or flag any issue.'
    }
  ],
  hi: [
    {
      step: '01',
      title: 'अपना Avatar प्रोफ़ाइल बनाएँ',
      desc: '1 साफ़ फ्रंट पोर्ट्रेट फोटो अपलोड करें। चाहें तो अपनी आवाज़ का सैंपल या वीडियो क्लिप भी जोड़ें।'
    },
    {
      step: '02',
      title: 'सही मोड चुनें',
      desc: 'गाने या अपनी ऑडियो के लिए "Sing / Lip-Sync with My Audio" चुनें, या स्क्रिप्ट बोलने के लिए "Speak My Script" चुनें।'
    },
    {
      step: '03',
      title: 'आवाज़ और विज़ुअल निर्देश',
      desc: 'AI Voice या My Voice चुनें। Visual Direction केवल कैमरे और हाव-भाव के लिए है — यह आवाज़ में नहीं बोला जाता।'
    },
    {
      step: '04',
      title: 'प्राइवेट प्रीव्यू और सुरक्षित शेयर',
      desc: 'Preparing Audio → Creating Video → Saving Result स्टेप देखें, डाउनलोड करें, WhatsApp पर शेयर करें या Report करें।'
    }
  ]
};

export const AvatarHomeScreen: React.FC<AvatarHomeScreenProps> = ({
  previewImageUrl,
  savedAvatars,
  isGateOff,
  onBackToStudioHub,
  onCreateAvatar,
  onSelectLipSync,
  onSelectSpeakScript
}) => {
  const [tutorialLang, setTutorialLang] = useState<'en' | 'hi'>('en');
  const [imgError, setImgError] = useState(false);

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToStudioHub}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Back to Studio Hub"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold font-display text-white truncate">
                AI Avatar Studio
              </h1>
              <p className="text-xs text-stone-400 truncate">
                {savedAvatars.length} saved local profile{savedAvatars.length === 1 ? '' : 's'} · Batch 1 UI Shell
              </p>
            </div>
          </div>

          <span className="text-xs font-semibold text-purple-300 shrink-0">
            {isGateOff ? 'Gate: OFF (Preview)' : 'Preview Mode'}
          </span>
        </div>
      </header>

      <div className="max-w-4xl mx-auto px-4 pt-5 space-y-6">
        {/* Batch 1 Honest Readiness Notice */}
        <div className="p-3.5 rounded-2xl bg-[#12151D] border border-purple-500/35 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-pink-300 shrink-0 mt-0.5" />
          <div className="text-xs text-stone-300 leading-relaxed">
            <span className="font-bold text-white">UI Shell Preview (Provider Not Connected Yet):</span>{' '}
            {isGateOff
              ? 'AI_AVATAR_ENABLED is currently OFF. Customer generation is blocked on client and server with zero WaveSpeed calls and zero credit deductions.'
              : 'WaveSpeed provider integration is scheduled for Batch 2. Previews use local sample data with zero credit deductions.'}
          </div>
        </div>

        {/* 1. Single Sample Preview / Hero */}
        <section className="rounded-3xl overflow-hidden bg-[#12151D] border border-purple-500/30 shadow-2xl">
          <div className="relative aspect-video w-full bg-[#181B25] overflow-hidden">
            {!imgError ? (
              <img
                src={previewImageUrl}
                alt="AI Avatar Studio presenter preview"
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="w-full h-full object-cover object-center"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-[#1e1530] via-[#12151D] to-[#0c1a1f] flex flex-col items-center justify-center p-6 text-center gap-2">
                <UserRound className="w-12 h-12 text-purple-300" />
                <p className="text-sm font-bold text-white">AI Avatar Studio Sample Preview</p>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-transparent" />
            <div className="absolute bottom-4 inset-x-4 sm:bottom-5 sm:inset-x-6 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-pink-300">
                  Sample Preview · Talking &amp; Singing Photo Avatar
                </p>
                <h2 className="text-xl sm:text-2xl font-extrabold font-display text-white tracking-tight mt-0.5">
                  Bring Your Photo to Life
                </h2>
                <p className="text-xs sm:text-sm text-stone-300 mt-1 max-w-xl">
                  Make your portrait speak your script in AI or own voice, or lip-sync seamlessly to any song or audio track.
                </p>
              </div>
            </div>
          </div>

          {/* Large Primary "Create My Avatar" Button */}
          <div className="p-4 sm:p-5 bg-[#12151D] border-t border-white/10">
            <button
              type="button"
              onClick={onCreateAvatar}
              className="w-full min-h-[48px] py-3.5 px-5 rounded-2xl gold-button text-sm sm:text-base font-extrabold flex items-center justify-center gap-2.5 cursor-pointer"
            >
              <UserPlus className="w-5 h-5 shrink-0" />
              <span>Create My Avatar</span>
              <ChevronRight className="w-5 h-5 shrink-0" />
            </button>
          </div>
        </section>

        {/* 2. Mode Cards: 2 Active Modes + 1 Coming Soon */}
        <section className="space-y-3">
          <h2 className="text-base sm:text-lg font-extrabold font-display text-white">
            Choose Avatar Mode
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* Mode A: Sing / Lip-Sync with My Audio */}
            <button
              type="button"
              onClick={onSelectLipSync}
              className="text-left p-5 rounded-2xl bg-[#12151D] hover:bg-[#181C27] border border-cyan-500/35 hover:border-cyan-400/70 transition-all flex flex-col justify-between gap-4 min-h-[156px] cursor-pointer group"
            >
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center text-cyan-300">
                  <Music2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold font-display text-white group-hover:text-cyan-200 transition-colors">
                    Sing / Lip-Sync with My Audio
                  </h3>
                  <p className="text-xs sm:text-sm text-stone-300 mt-1 leading-relaxed">
                    Upload your photo + song or audio clip. Direct lip-sync without extra voice cloning or TTS steps.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between text-xs font-bold text-cyan-300 pt-2 border-t border-white/5">
                <span>Photo + Audio Track</span>
                <span className="inline-flex items-center gap-1">
                  Open Mode <ChevronRight className="w-4 h-4" />
                </span>
              </div>
            </button>

            {/* Mode B: Speak My Script */}
            <button
              type="button"
              onClick={onSelectSpeakScript}
              className="text-left p-5 rounded-2xl bg-[#12151D] hover:bg-[#181C27] border border-purple-500/40 hover:border-pink-400/75 transition-all flex flex-col justify-between gap-4 min-h-[156px] cursor-pointer group"
            >
              <div className="space-y-2">
                <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-purple-500/20 to-pink-500/20 border border-pink-400/40 flex items-center justify-center text-pink-300">
                  <MessageSquareText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold font-display text-white group-hover:text-pink-200 transition-colors">
                    Speak My Script
                  </h3>
                  <p className="text-xs sm:text-sm text-stone-300 mt-1 leading-relaxed">
                    Type any script and speak with a preset AI voice or your own reference voice sample.
                  </p>
                </div>
              </div>
              <div className="flex items-center justify-between text-xs font-bold text-pink-300 pt-2 border-t border-white/5">
                <span>Script + AI Voice / My Voice</span>
                <span className="inline-flex items-center gap-1">
                  Open Mode <ChevronRight className="w-4 h-4" />
                </span>
              </div>
            </button>
          </div>

          {/* Mode C: Cinematic Avatar Reels — COMING SOON (Disabled) */}
          <div
            aria-disabled="true"
            className="p-5 rounded-2xl bg-[#101219] border border-white/10 opacity-75 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-not-allowed select-none"
          >
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-stone-400 shrink-0">
                <Film className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-extrabold font-display text-stone-200">
                    Cinematic Avatar Reels
                  </h3>
                  <span className="text-xs font-bold text-amber-300">
                    — COMING SOON
                  </span>
                </div>
                <p className="text-xs text-stone-400 leading-relaxed max-w-2xl">
                  Your main avatar featured across multiple cinematic scenes with background extras, crowd, friends, locations, and cars. Disabled until model selection and pricing are approved.
                </p>
              </div>
            </div>

            <div className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold text-stone-400 shrink-0 self-start sm:self-center">
              <Lock className="w-3.5 h-3.5" />
              <span>Coming Soon</span>
            </div>
          </div>
        </section>

        {/* 3. Simple 4-Step How It Works (English + Hindi) */}
        <section className="p-5 rounded-3xl bg-[#12151D] border border-white/10 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base sm:text-lg font-extrabold font-display text-white">
                How AI Avatar Works
              </h2>
              <p className="text-xs text-stone-400">
                4 simple steps · English &amp; हिन्दी guide
              </p>
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-[#07080C] border border-white/10 self-start">
              <button
                type="button"
                onClick={() => setTutorialLang('en')}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  tutorialLang === 'en'
                    ? 'bg-[#d4af37] text-black'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>English</span>
              </button>
              <button
                type="button"
                onClick={() => setTutorialLang('hi')}
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  tutorialLang === 'hi'
                    ? 'bg-[#d4af37] text-black'
                    : 'text-stone-300 hover:text-white'
                }`}
              >
                हिन्दी
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {HOW_IT_WORKS_STEPS[tutorialLang].map((item) => (
              <div
                key={item.step}
                className="p-4 rounded-2xl bg-[#1B1F29] border border-white/10 space-y-1.5"
              >
                <div className="text-xs font-mono tabular-nums font-bold text-teal-300">
                  Step {item.step}
                </div>
                <h3 className="text-sm font-bold text-white">{item.title}</h3>
                <p className="text-xs text-stone-300 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
