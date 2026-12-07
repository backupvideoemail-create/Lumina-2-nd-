import React from 'react';
import {
  Wand2,
  UserRound,
  Image as ImageIcon,
  Video,
  ArrowRight,
  Lock
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Logo } from '../components/Logo';
import { AvatarStudioShell } from '../components/avatar/AvatarStudioShell';

export const StudioView: React.FC = () => {
  const {
    studioSubView,
    setStudioSubView,
    openFaceSwapModal,
    openAvatarStudio,
    setFilterType,
    setSelectedCategory,
    setSelectedCategories,
    setActiveTab,
    aiAvatarGate,
    isAdmin,
    serverAdminVerified
  } = useApp();

  if (studioSubView === 'avatar') {
    return <AvatarStudioShell onBackToStudioHub={() => setStudioSubView('hub')} />;
  }

  const canPreviewAvatarShell =
    aiAvatarGate.enabled || Boolean(isAdmin && serverAdminVerified) || import.meta.env.DEV;
  const isAvatarGateOff = !aiAvatarGate.enabled;

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      {/* Header with Original AI Prime Studio Logo & "Creator Studio" Title */}
      <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Logo size="sm" showText={false} />
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-extrabold font-display tracking-tight text-white truncate">
                Creator Studio
              </h1>
              <p className="text-xs text-stone-400 truncate">
                AI Prime Studio · Choose a creation workspace
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-5xl mx-auto px-4 pt-6 space-y-5">
        {/* Primary Row: 2 Large Studio Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* 1. Large Create Own / FaceSwap Card */}
          <button
            type="button"
            onClick={() => openFaceSwapModal('upload', null)}
            className="text-left p-5 sm:p-6 rounded-3xl bg-gradient-to-br from-[#231b0e] via-[#15120d] to-[#12151D] border border-[#d4af37]/50 hover:border-[#f5d77f] shadow-xl flex flex-col justify-between gap-5 min-h-[190px] cursor-pointer transition-all group"
          >
            <div className="space-y-3">
              <div className="w-12 h-12 rounded-2xl gold-button flex items-center justify-center">
                <Wand2 className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-xl font-extrabold font-display text-white group-hover:text-[#f5d77f] transition-colors">
                  Create Own / FaceSwap
                </h2>
                <p className="text-xs sm:text-sm text-stone-300 mt-1 leading-relaxed">
                  Upload your own reel or choose a preset scene to swap your face into viral videos.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-white/10 text-xs sm:text-sm font-extrabold text-[#f5d77f]">
              <span>Launch FaceSwap Studio</span>
              <ArrowRight className="w-4 h-4" />
            </div>
          </button>

          {/* 2. Large AI Avatar Studio Card */}
          {aiAvatarGate.enabled || canPreviewAvatarShell ? (
            <button
              type="button"
              onClick={() => openAvatarStudio(isAvatarGateOff)}
              className="text-left p-5 sm:p-6 rounded-3xl bg-gradient-to-br from-[#22142b] via-[#161322] to-[#12151D] border border-purple-500/45 hover:border-pink-400 shadow-xl flex flex-col justify-between gap-5 min-h-[190px] cursor-pointer transition-all group"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-white shadow-lg">
                    <UserRound className="w-6 h-6" />
                  </div>
                  {isAvatarGateOff && (
                    <span className="text-xs font-bold text-purple-200 inline-flex items-center gap-1">
                      <Lock className="w-3.5 h-3.5 text-pink-300" />
                      Gate OFF · UI Preview
                    </span>
                  )}
                </div>
                <div>
                  <h2 className="text-xl font-extrabold font-display text-white group-hover:text-pink-200 transition-colors">
                    AI Avatar Studio
                  </h2>
                  <p className="text-xs sm:text-sm text-stone-300 mt-1 leading-relaxed">
                    Create your talking or singing photo avatar with Speak My Script or Lip-Sync with My Audio.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-white/10 text-xs sm:text-sm font-extrabold text-pink-300">
                <span>{isAvatarGateOff ? 'Open UI Shell Preview' : 'Open AI Avatar Studio'}</span>
                <ArrowRight className="w-4 h-4" />
              </div>
            </button>
          ) : (
            <div
              aria-disabled="true"
              className="text-left p-5 sm:p-6 rounded-3xl bg-[#12151D] border border-white/10 opacity-75 flex flex-col justify-between gap-5 min-h-[190px] cursor-not-allowed"
            >
              <div className="space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-purple-500/15 border border-purple-400/30 flex items-center justify-center text-purple-300">
                  <Lock className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-xl font-extrabold font-display text-stone-200">
                    AI Avatar Studio
                  </h2>
                  <p className="text-xs sm:text-sm text-stone-400 mt-1 leading-relaxed">
                    Currently unavailable while release checks are completed.
                  </p>
                </div>
              </div>
              <div className="pt-3 border-t border-white/10 text-xs font-bold text-stone-400">
                Unavailable · Coming Soon
              </div>
            </div>
          )}
        </div>

        {/* Secondary Row: 2 Smaller Template Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {/* 3. Smaller Photo Templates Card */}
          <button
            type="button"
            onClick={() => {
              setFilterType('photo');
              setSelectedCategory('All');
              setSelectedCategories([]);
              setActiveTab('templates');
            }}
            className="text-left p-4 sm:p-5 rounded-2xl bg-[#12151D] hover:bg-[#171C27] border border-cyan-500/35 hover:border-cyan-400/70 flex items-center justify-between gap-4 min-h-[96px] cursor-pointer transition-all group"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center text-cyan-300 shrink-0">
                <ImageIcon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-extrabold font-display text-white group-hover:text-cyan-200 transition-colors">
                  Photo Templates
                </h3>
                <p className="text-xs text-stone-400 mt-0.5 truncate">
                  Portraits, outfits &amp; studio looks
                </p>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-cyan-300 shrink-0" />
          </button>

          {/* 4. Smaller Video Templates Card */}
          <button
            type="button"
            onClick={() => {
              setFilterType('video');
              setSelectedCategory('All');
              setSelectedCategories([]);
              setActiveTab('templates');
            }}
            className="text-left p-4 sm:p-5 rounded-2xl bg-[#12151D] hover:bg-[#171C27] border border-teal-500/35 hover:border-emerald-400/70 flex items-center justify-between gap-4 min-h-[96px] cursor-pointer transition-all group"
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-teal-500/15 border border-teal-400/35 flex items-center justify-center text-emerald-300 shrink-0">
                <Video className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-extrabold font-display text-white group-hover:text-emerald-200 transition-colors">
                  Video Templates
                </h3>
                <p className="text-xs text-stone-400 mt-0.5 truncate">
                  Reels, motion &amp; cinematic scenes
                </p>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-emerald-300 shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
};
