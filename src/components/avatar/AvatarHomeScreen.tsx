import React, { useState } from 'react';
import {
  ArrowLeft,
  UserPlus,
  Music2,
  MessageSquareText,
  Film,
  Lock,
  ChevronRight,
  HelpCircle,
  ShieldAlert,
  UserRound,
  PlayCircle
} from 'lucide-react';
import { AiAvatarProfile, TutorialPlacementId } from '../../types';
import { TutorialPlayerModal } from '../FaceSwapHelpModal';
import lipSyncPreviewImg from '../../assets/images/avatar_mode_lipsync_1796661329858.jpg';
import speakScriptPreviewImg from '../../assets/images/avatar_mode_speak_script_1796661330416.jpg';

interface AvatarHomeScreenProps {
  previewImageUrl: string;
  savedAvatars: AiAvatarProfile[];
  isGateOff: boolean;
  onBackToStudioHub: () => void;
  onCreateAvatar: () => void;
  onSelectLipSync: () => void;
  onSelectSpeakScript: () => void;
}

export const AvatarHomeScreen: React.FC<AvatarHomeScreenProps> = ({
  previewImageUrl,
  savedAvatars,
  isGateOff,
  onBackToStudioHub,
  onCreateAvatar,
  onSelectLipSync,
  onSelectSpeakScript
}) => {
  const [heroImgError, setHeroImgError] = useState(false);
  const [lipSyncImgError, setLipSyncImgError] = useState(false);
  const [speakImgError, setSpeakImgError] = useState(false);
  const [tutorialPlacement, setTutorialPlacement] = useState<TutorialPlacementId | null>(null);

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBackToStudioHub}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Back to Creator Studio"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-extrabold font-display tracking-tight text-white truncate">
                AI Avatar Studio
              </h1>
              <p className="text-xs text-stone-400 truncate">
                {savedAvatars.length} saved local profile{savedAvatars.length === 1 ? '' : 's'} ·{' '}
                {isGateOff ? 'Gate OFF (Preview)' : 'Preview Mode'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTutorialPlacement('ai_avatar_studio')}
            className="min-h-[42px] px-3 py-1.5 rounded-xl luxury-irid-thin text-[#f5d77f] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5 shrink-0" />
            <span>How It Works</span>
          </button>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 pt-5 space-y-7">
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

        {/* 1. Hero Sample Preview & Primary CTA */}
        <section className="rounded-3xl overflow-hidden bg-[#12151D] border border-purple-500/35 shadow-2xl">
          <div className="relative aspect-video w-full max-h-[380px] bg-[#181B25] overflow-hidden">
            {!heroImgError ? (
              <img
                src={previewImageUrl}
                alt="AI Avatar Studio presenter preview"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgError(true)}
                className="w-full h-full object-cover object-center"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-[#1e1530] via-[#12151D] to-[#0c1a1f] flex flex-col items-center justify-center p-6 text-center gap-2">
                <UserRound className="w-12 h-12 text-purple-300" />
                <p className="text-sm font-bold text-white">AI Avatar Studio Sample Preview</p>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#07080C]/95 via-[#07080C]/35 to-transparent" />
            <div className="absolute bottom-4 inset-x-4 sm:bottom-6 sm:inset-x-7 space-y-1.5">
              <p className="text-xs font-semibold text-pink-300 tracking-wide">
                Talking &amp; Singing Photo Avatar
              </p>
              <h2 className="text-2xl sm:text-4xl font-extrabold font-display text-white tracking-tight text-balance leading-[1.15]">
                Bring Your Photo to Life
              </h2>
              <p className="text-xs sm:text-sm text-stone-200 max-w-2xl leading-relaxed">
                Make your portrait speak Hindi or English scripts in AI or your own voice, or lip-sync seamlessly to any song or audio track.
              </p>
            </div>
          </div>

          <div className="p-4 sm:p-5 bg-[#12151D] border-t border-white/10 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <button
              type="button"
              onClick={onCreateAvatar}
              className="flex-1 min-h-[48px] py-3.5 px-6 rounded-2xl gold-button text-sm sm:text-base font-extrabold flex items-center justify-center gap-2.5 cursor-pointer"
            >
              <UserPlus className="w-5 h-5 shrink-0" />
              <span>Create My Avatar</span>
              <ChevronRight className="w-5 h-5 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setTutorialPlacement('ai_avatar_studio')}
              className="min-h-[48px] px-5 py-3 rounded-2xl bg-[#1B1F29] hover:bg-[#232836] border border-[#d4af37]/35 text-xs sm:text-sm font-bold text-[#f5d77f] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap"
            >
              <PlayCircle className="w-4 h-4 shrink-0" />
              <span>How It Works (हिंदी / EN)</span>
            </button>
          </div>
        </section>

        {/* 2. Avatar Modes Section */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold font-display tracking-tight text-white">
                Choose Avatar Mode
              </h2>
              <p className="text-xs sm:text-sm text-stone-400 mt-0.5">
                Pick a workflow or tap How It Works for a Hindi video &amp; step guide
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTutorialPlacement('ai_avatar_studio')}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <HelpCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Avatar Guide</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Mode A: Sing / Lip-Sync with My Audio */}
            <div
              role="button"
              tabIndex={0}
              onClick={onSelectLipSync}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectLipSync();
                }
              }}
              className="text-left rounded-3xl overflow-hidden bg-[#12151D] hover:bg-[#161B26] border border-teal-500/35 hover:border-cyan-400/70 transition-all flex flex-col justify-between cursor-pointer group shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              <div>
                <div className="relative aspect-video w-full bg-[#0c151a] overflow-hidden">
                  {!lipSyncImgError ? (
                    <img
                      src={lipSyncPreviewImg}
                      alt="Sing and lip-sync with your audio studio preview"
                      referrerPolicy="no-referrer"
                      onError={() => setLipSyncImgError(true)}
                      className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-[#0e242a] to-[#12151D] flex items-center justify-center">
                      <Music2 className="w-10 h-10 text-cyan-300" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#12151D] via-black/30 to-transparent" />
                  <div className="absolute bottom-3 left-4 flex items-center gap-2 text-xs font-bold text-cyan-300">
                    <Music2 className="w-4 h-4 shrink-0" />
                    <span>Photo + Audio Track</span>
                  </div>
                </div>

                <div className="p-5 pb-3 space-y-1.5">
                  <h3 className="text-lg sm:text-xl font-extrabold font-display tracking-tight text-white group-hover:text-cyan-200 transition-colors">
                    Sing / Lip-Sync with My Audio
                  </h3>
                  <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
                    Upload your photo + song or audio clip. Direct lip-sync without extra voice cloning or TTS steps.
                  </p>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-white/10 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTutorialPlacement('ai_avatar_lipsync');
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>How It Works</span>
                </button>

                <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-extrabold text-cyan-300 whitespace-nowrap">
                  Open Mode <ChevronRight className="w-4 h-4" />
                </span>
              </div>
            </div>

            {/* Mode B: Speak My Script */}
            <div
              role="button"
              tabIndex={0}
              onClick={onSelectSpeakScript}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSpeakScript();
                }
              }}
              className="text-left rounded-3xl overflow-hidden bg-[#12151D] hover:bg-[#171B26] border border-purple-500/40 hover:border-pink-400/75 transition-all flex flex-col justify-between cursor-pointer group shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-400"
            >
              <div>
                <div className="relative aspect-video w-full bg-[#1a1326] overflow-hidden">
                  {!speakImgError ? (
                    <img
                      src={speakScriptPreviewImg}
                      alt="Speak my script digital presenter studio preview"
                      referrerPolicy="no-referrer"
                      onError={() => setSpeakImgError(true)}
                      className="w-full h-full object-cover object-center group-hover:scale-[1.02] transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-[#231433] to-[#12151D] flex items-center justify-center">
                      <MessageSquareText className="w-10 h-10 text-pink-300" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#12151D] via-black/30 to-transparent" />
                  <div className="absolute bottom-3 left-4 flex items-center gap-2 text-xs font-bold text-pink-300">
                    <MessageSquareText className="w-4 h-4 shrink-0" />
                    <span>Hindi / English Script + AI or My Voice</span>
                  </div>
                </div>

                <div className="p-5 pb-3 space-y-1.5">
                  <h3 className="text-lg sm:text-xl font-extrabold font-display tracking-tight text-white group-hover:text-pink-200 transition-colors">
                    Speak My Script
                  </h3>
                  <p className="text-xs sm:text-sm text-stone-300 leading-relaxed">
                    Type any script in Hindi or English and speak with a curated AI voice or your own reference voice sample.
                  </p>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-white/10 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTutorialPlacement('ai_avatar_speak_script');
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-xs font-bold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>How It Works</span>
                </button>

                <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-extrabold text-pink-300 whitespace-nowrap">
                  Open Mode <ChevronRight className="w-4 h-4" />
                </span>
              </div>
            </div>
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
      </div>

      {/* Central Multi-Placement Bottom Sheet / Modal (Hindi Default + Admin R2 Video & Text) */}
      {tutorialPlacement && (
        <TutorialPlayerModal
          isOpen={true}
          onClose={() => setTutorialPlacement(null)}
          placement={tutorialPlacement}
        />
      )}
    </div>
  );
};
