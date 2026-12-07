import React, { useState } from 'react';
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
import faceSwapCardImg from '../assets/images/studio_card_faceswap.webp';
import avatarCardImg from '../assets/images/studio_card_avatar.webp';
import photoTemplatesCardImg from '../assets/images/studio_card_photo_tpl.webp';
import videoTemplatesCardImg from '../assets/images/studio_card_video_tpl.webp';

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

  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const markImageBroken = (key: string) =>
    setBrokenImages((prev) => (prev[key] ? prev : { ...prev, [key]: true }));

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
            className="relative overflow-hidden text-left p-5 sm:p-6 rounded-3xl bg-gradient-to-br from-[#231b0e] via-[#15120d] to-[#12151D] border border-[#d4af37]/50 hover:border-[#f5d77f] shadow-xl flex flex-col justify-between gap-5 min-h-[218px] sm:min-h-[236px] cursor-pointer transition-colors group"
          >
            {!brokenImages.faceswap && (
              <img
                src={faceSwapCardImg}
                alt="Cinematic creator filming by sports car on neon city street"
                loading="eager"
                decoding="async"
                draggable={false}
                referrerPolicy="no-referrer"
                onError={() => markImageBroken('faceswap')}
                className="absolute inset-0 w-full h-full object-cover object-[72%_30%] pointer-events-none select-none"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#090A0F]/95 via-[#0E0C09]/80 to-[#141008]/35 pointer-events-none"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#07080C]/90 via-transparent to-black/35 pointer-events-none"
            />

            <div className="relative z-10 space-y-3 max-w-[82%] sm:max-w-[76%]">
              <div className="w-12 h-12 rounded-2xl gold-button flex items-center justify-center shadow-lg">
                <Wand2 className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-2xl font-extrabold font-display tracking-tight text-white drop-shadow-sm group-hover:text-[#f5d77f] transition-colors">
                  Create Own / FaceSwap
                </h2>
                <p className="text-xs sm:text-sm text-stone-200 mt-1.5 leading-relaxed">
                  Upload your own reel or choose a preset scene to swap your face into viral videos.
                </p>
              </div>
            </div>

            <div className="relative z-10 flex items-center justify-between pt-3 border-t border-white/15 text-xs sm:text-sm font-extrabold text-[#f5d77f]">
              <span>Launch FaceSwap Studio</span>
              <ArrowRight className="w-4 h-4" />
            </div>
          </button>

          {/* 2. Large AI Avatar Studio Card */}
          {aiAvatarGate.enabled || canPreviewAvatarShell ? (
            <button
              type="button"
              onClick={() => openAvatarStudio(isAvatarGateOff)}
              className="relative overflow-hidden text-left p-5 sm:p-6 rounded-3xl bg-gradient-to-br from-[#22142b] via-[#161322] to-[#12151D] border border-purple-500/45 hover:border-pink-400 shadow-xl flex flex-col justify-between gap-5 min-h-[218px] sm:min-h-[236px] cursor-pointer transition-colors group"
            >
              {!brokenImages.avatar && (
                <img
                  src={avatarCardImg}
                  alt="Creator speaking beside studio microphone under purple and pink lighting"
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => markImageBroken('avatar')}
                  className="absolute inset-0 w-full h-full object-cover object-[68%_22%] pointer-events-none select-none"
                />
              )}
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-r from-[#0A0812]/95 via-[#130C1E]/82 to-[#1D1029]/35 pointer-events-none"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-[#07080C]/90 via-transparent to-black/35 pointer-events-none"
              />

              <div className="relative z-10 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center text-white shadow-lg">
                    <UserRound className="w-6 h-6" />
                  </div>
                  {isAvatarGateOff && (
                    <span className="text-xs font-bold text-purple-100 bg-black/55 border border-purple-400/35 px-2.5 py-1 rounded-lg inline-flex items-center gap-1 backdrop-blur-sm">
                      <Lock className="w-3.5 h-3.5 text-pink-300" />
                      Gate OFF · UI Preview
                    </span>
                  )}
                </div>
                <div className="max-w-[82%] sm:max-w-[76%]">
                  <h2 className="text-2xl font-extrabold font-display tracking-tight text-white drop-shadow-sm group-hover:text-pink-200 transition-colors">
                    AI Avatar Studio
                  </h2>
                  <p className="text-xs sm:text-sm text-stone-200 mt-1.5 leading-relaxed">
                    Create your talking or singing photo avatar with Speak My Script or Lip-Sync with My Audio.
                  </p>
                </div>
              </div>

              <div className="relative z-10 flex items-center justify-between pt-3 border-t border-white/15 text-xs sm:text-sm font-extrabold text-pink-300">
                <span>{isAvatarGateOff ? 'Open UI Shell Preview' : 'Open AI Avatar Studio'}</span>
                <ArrowRight className="w-4 h-4" />
              </div>
            </button>
          ) : (
            <div
              aria-disabled="true"
              className="relative overflow-hidden text-left p-5 sm:p-6 rounded-3xl bg-[#12151D] border border-white/10 opacity-75 flex flex-col justify-between gap-5 min-h-[218px] sm:min-h-[236px] cursor-not-allowed"
            >
              {!brokenImages.avatar && (
                <img
                  src={avatarCardImg}
                  alt="AI Avatar Studio preview portrait"
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => markImageBroken('avatar')}
                  className="absolute inset-0 w-full h-full object-cover object-[68%_22%] opacity-45 pointer-events-none select-none"
                />
              )}
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-r from-[#090A0F]/95 via-[#0E0C18]/88 to-[#12151D]/65 pointer-events-none"
              />
              <div className="relative z-10 space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-purple-500/20 border border-purple-400/35 flex items-center justify-center text-purple-300">
                  <Lock className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-2xl font-extrabold font-display text-stone-200">
                    AI Avatar Studio
                  </h2>
                  <p className="text-xs sm:text-sm text-stone-300 mt-1 leading-relaxed">
                    Currently unavailable while release checks are completed.
                  </p>
                </div>
              </div>
              <div className="relative z-10 pt-3 border-t border-white/10 text-xs font-bold text-stone-400">
                Unavailable · Coming Soon
              </div>
            </div>
          )}
        </div>

        {/* Secondary Row: 2 Smaller Template Cards (with heightened vertical framing for background photography) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* 3. Smaller Photo Templates Card */}
          <button
            type="button"
            onClick={() => {
              setFilterType('photo');
              setSelectedCategory('All');
              setSelectedCategories([]);
              setActiveTab('templates');
            }}
            className="relative overflow-hidden text-left p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-cyan-500/40 hover:border-cyan-400/80 shadow-lg flex flex-col justify-between gap-4 min-h-[144px] sm:min-h-[156px] cursor-pointer transition-colors group"
          >
            {!brokenImages.photo && (
              <img
                src={photoTemplatesCardImg}
                alt="Editorial luxury fashion portrait photography"
                loading="lazy"
                decoding="async"
                draggable={false}
                referrerPolicy="no-referrer"
                onError={() => markImageBroken('photo')}
                className="absolute inset-0 w-full h-full object-cover object-[72%_20%] pointer-events-none select-none"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#080B12]/95 via-[#0B121C]/82 to-[#0D1A26]/30 pointer-events-none"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#07080C]/85 via-transparent to-black/30 pointer-events-none"
            />

            <div className="relative z-10 flex items-center justify-between gap-3">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-400/45 flex items-center justify-center text-cyan-200 backdrop-blur-sm shrink-0">
                <ImageIcon className="w-5 h-5" />
              </div>
              <ArrowRight className="w-4 h-4 text-cyan-300 shrink-0" />
            </div>

            <div className="relative z-10 max-w-[78%]">
              <h3 className="text-lg sm:text-xl font-extrabold font-display tracking-tight text-white drop-shadow-sm group-hover:text-cyan-200 transition-colors">
                Photo Templates
              </h3>
              <p className="text-xs text-stone-200 mt-1 leading-snug">
                Portraits, outfits &amp; studio looks
              </p>
            </div>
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
            className="relative overflow-hidden text-left p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-teal-500/40 hover:border-emerald-400/80 shadow-lg flex flex-col justify-between gap-4 min-h-[144px] sm:min-h-[156px] cursor-pointer transition-colors group"
          >
            {!brokenImages.video && (
              <img
                src={videoTemplatesCardImg}
                alt="Cinematic movie camera rig filming in atmospheric teal rain scene"
                loading="lazy"
                decoding="async"
                draggable={false}
                referrerPolicy="no-referrer"
                onError={() => markImageBroken('video')}
                className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none select-none"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-[#070D0E]/95 via-[#0A1718]/82 to-[#0D2120]/35 pointer-events-none"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-[#07080C]/85 via-transparent to-black/30 pointer-events-none"
            />

            <div className="relative z-10 flex items-center justify-between gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-500/20 border border-teal-400/45 flex items-center justify-center text-emerald-200 backdrop-blur-sm shrink-0">
                <Video className="w-5 h-5" />
              </div>
              <ArrowRight className="w-4 h-4 text-emerald-300 shrink-0" />
            </div>

            <div className="relative z-10 max-w-[78%]">
              <h3 className="text-lg sm:text-xl font-extrabold font-display tracking-tight text-white drop-shadow-sm group-hover:text-emerald-200 transition-colors">
                Video Templates
              </h3>
              <p className="text-xs text-stone-200 mt-1 leading-snug">
                Reels, motion &amp; cinematic scenes
              </p>
            </div>
          </button>
        </div>
      </div>
    </div>
  );
};
