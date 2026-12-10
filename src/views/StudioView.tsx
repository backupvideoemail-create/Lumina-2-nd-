import React, { useState } from 'react';
import { ScanFace, Clapperboard, Image as ImageIcon, ArrowRight, Lock } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Logo } from '../components/Logo';
import { AvatarStudioShell } from '../components/avatar/AvatarStudioShell';
import faceSwapCardImg from '../assets/images/studio_card_faceswap_beforeafter.webp';
import avatarCardImg from '../assets/images/studio_card_avatar_hero.webp';

/**
 * Creator Studio Hub — premium visual layer.
 *
 * Visual-only: every callback, argument and feature-gate branch below is the same as before.
 *
 * Motion note: the "running light" on the two hero cards is a single oversized conic-gradient that is
 * rotated with `transform` (the existing `laser-spin` utility). That animation is compositor-only
 * (no layout / no paint per frame) and is switched off by the global `prefers-reduced-motion` rule.
 * It only exists while this screen is mounted, so no other screen is affected.
 * The two template buttons use a static glowing outline (no animation).
 */

// Comet-style travelling light: magenta/violet tail, white head, plus a small cyan comet on the opposite side.
const RUNNING_LIGHT =
  'conic-gradient(from 0deg, transparent 0deg 205deg, rgba(139,92,246,0.85) 262deg, #ff29a9 318deg, #ffffff 352deg, transparent 360deg),' +
  'conic-gradient(from 180deg, transparent 0deg 250deg, rgba(0,213,255,0.8) 330deg, transparent 356deg)';

const HERO_FRAME =
  'group relative block h-full overflow-hidden rounded-3xl p-[2px] text-left ' +
  'bg-gradient-to-br from-violet-500/60 via-fuchsia-500/40 to-violet-600/60 ' +
  'shadow-[0_0_26px_-4px_rgba(217,70,239,0.55),0_0_60px_-24px_rgba(106,0,255,0.8)] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d77f]';

const HERO_INNER =
  'relative flex h-full flex-col rounded-[22px] bg-gradient-to-b from-[#1d1338] via-[#130e26] to-[#0b0a15] p-3 sm:p-4';

const TEMPLATE_FRAME =
  'group relative block min-h-[84px] rounded-2xl p-[1.5px] text-left ' +
  'bg-gradient-to-br from-fuchsia-400 via-violet-500 to-fuchsia-500 ' +
  'shadow-[0_0_20px_-3px_rgba(217,70,239,0.6),0_0_44px_-18px_rgba(106,0,255,0.9)] transition ' +
  'hover:brightness-110 active:scale-[0.98] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d77f]';

const TEMPLATE_INNER =
  'flex min-h-[81px] items-center gap-2.5 rounded-[14.5px] bg-gradient-to-br from-[#2b1552] via-[#1a0d34] to-[#120a24] px-3 py-3 sm:gap-3 sm:px-4';

// Bright reference gold, scoped to the two hero CTAs only (the shared `gold-button` token is left untouched).
const CTA_PILL =
  'relative z-10 -mt-6 mx-auto w-[84%] min-h-12 rounded-full inline-flex items-center justify-center gap-2 shrink-0 ' +
  'bg-gradient-to-b from-[#ffd95a] via-[#ffc933] to-[#f0a800] text-[#1a1203] text-base font-bold ' +
  'shadow-[0_8px_24px_-6px_rgba(255,200,60,0.55)] transition active:scale-[0.98] group-hover:brightness-105';

const RunningLight: React.FC<{ seconds: number }> = ({ seconds }) => (
  <span
    aria-hidden="true"
    className="laser-spin pointer-events-none absolute -inset-[150%] opacity-95 will-change-transform"
    style={{ background: RUNNING_LIGHT, animationDuration: `${seconds}s` }}
  />
);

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

  const openTemplates = (type: 'photo' | 'video') => {
    setFilterType(type);
    setSelectedCategory('All');
    setSelectedCategories([]);
    setActiveTab('templates');
  };

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#07080C] pb-28 text-stone-100">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[460px] bg-[radial-gradient(ellipse_at_top,rgba(106,0,255,0.26),transparent_68%)]"
      />

      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#07080C]/85 px-4 py-2.5 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <Logo size="sm" />
          <h1 className="text-sm font-semibold tracking-wide text-stone-200">Creator Studio</h1>
        </div>
      </header>

      <main className="relative mx-auto max-w-5xl px-4 pt-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* 1. Create Own / Face Swap */}
          <button
            type="button"
            onClick={() => openFaceSwapModal('upload', null)}
            className={HERO_FRAME}
          >
            <RunningLight seconds={5} />
            <span className={HERO_INNER}>
              <span className="flex items-center gap-2.5 px-1 pb-3">
                <ScanFace className="h-7 w-7 shrink-0 text-[#f5d77f]" aria-hidden="true" />
                <h2 className="text-xl font-extrabold leading-tight tracking-tight text-white sm:text-2xl">
                  Create Own / <span className="text-[#f5d77f]">Face Swap</span>
                </h2>
              </span>

              <span className="relative block aspect-[16/9] overflow-hidden rounded-2xl bg-[#14101f] ring-1 ring-white/10 md:aspect-auto md:min-h-[170px] md:flex-1">
                {!brokenImages.faceswap && (
                  <img
                    src={faceSwapCardImg}
                    alt="A portrait of a man transformed into a cinematic video look, with a gold play arrow between the two"
                    loading="eager"
                    decoding="async"
                    draggable={false}
                    referrerPolicy="no-referrer"
                    onError={() => markImageBroken('faceswap')}
                    className="absolute inset-0 h-full w-full select-none object-cover object-[45%_center]"
                  />
                )}
              </span>

              <span className={CTA_PILL}>
                Start Now
                <ArrowRight className="h-5 w-5" aria-hidden="true" />
              </span>
            </span>
          </button>

          {/* 2. AI Avatar Studio */}
          {aiAvatarGate.enabled || canPreviewAvatarShell ? (
            <button
              type="button"
              onClick={() => openAvatarStudio(isAvatarGateOff)}
              className={HERO_FRAME}
            >
              <RunningLight seconds={6} />
              <span className={HERO_INNER}>
                <span className="block px-1 pb-3">
                  {isAvatarGateOff && (
                    <span className="mb-2 inline-flex items-center gap-1 rounded-lg border border-purple-400/35 bg-black/55 px-2.5 py-1 text-xs font-bold text-purple-100">
                      <Lock className="h-3.5 w-3.5 text-pink-300" aria-hidden="true" />
                      Gate OFF · UI Preview
                    </span>
                  )}
                  <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-white sm:text-[26px]">
                    AI Avatar <span className="text-[#f5d77f]">Studio</span>
                  </h2>
                  <p className="mt-1 max-w-[19rem] text-[13px] leading-snug text-stone-300 sm:text-sm">
                    Make your photo speak or lip-sync to audio.
                  </p>
                </span>

                <span className="relative block aspect-[11/5] overflow-hidden rounded-2xl bg-[#14101f] ring-1 ring-white/10 md:aspect-auto md:min-h-[150px] md:flex-1">
                  {!brokenImages.avatar && (
                    <img
                      src={avatarCardImg}
                      alt="A creator in sunglasses beside a gold clapperboard and a cyan and pink sound waveform"
                      loading="eager"
                      decoding="async"
                      draggable={false}
                      referrerPolicy="no-referrer"
                      onError={() => markImageBroken('avatar')}
                      className="absolute inset-0 h-full w-full select-none object-cover object-[50%_20%]"
                    />
                  )}
                </span>

                <span className={CTA_PILL}>
                  {isAvatarGateOff ? 'Open UI Shell Preview' : 'Create My Avatar'}
                  <ArrowRight className="h-5 w-5" aria-hidden="true" />
                </span>
              </span>
            </button>
          ) : (
            <div
              aria-disabled="true"
              className="h-full cursor-not-allowed rounded-3xl bg-white/10 p-[1.5px] text-left opacity-80"
            >
              <div className={HERO_INNER}>
                <div className="flex items-start gap-3 px-1 pb-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-purple-400/35 bg-purple-500/20 text-purple-300">
                    <Lock className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-stone-200 sm:text-[26px]">
                      AI Avatar <span className="text-stone-400">Studio</span>
                    </h2>
                    <p className="mt-1 text-[13px] leading-snug text-stone-300 sm:text-sm">
                      Currently unavailable while release checks are completed.
                    </p>
                  </div>
                </div>

                <div className="relative aspect-[11/5] overflow-hidden rounded-2xl bg-[#14101f] ring-1 ring-white/10 md:aspect-auto md:min-h-[150px] md:flex-1">
                  {!brokenImages.avatar && (
                    <img
                      src={avatarCardImg}
                      alt="AI Avatar Studio preview"
                      loading="eager"
                      decoding="async"
                      draggable={false}
                      referrerPolicy="no-referrer"
                      onError={() => markImageBroken('avatar')}
                      className="absolute inset-0 h-full w-full select-none object-cover object-[50%_20%] opacity-40 grayscale"
                    />
                  )}
                </div>

                <span className="relative z-10 mx-auto -mt-6 inline-flex min-h-12 w-[84%] shrink-0 items-center justify-center rounded-full border border-white/15 bg-[#1b1f29] text-sm font-bold text-stone-400">
                  Unavailable · Coming Soon
                </span>
              </div>
            </div>
          )}

          {/* 3 + 4. Template shortcuts: two equal buttons, Video first */}
          <div className="grid grid-cols-2 gap-3 md:col-span-2 md:gap-4">
            <button type="button" onClick={() => openTemplates('video')} className={TEMPLATE_FRAME}>
              <span className={TEMPLATE_INNER}>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-fuchsia-400/60 bg-fuchsia-500/20 text-fuchsia-200 shadow-[0_0_14px_-4px_rgba(217,70,239,0.9)] sm:h-12 sm:w-12">
                  <Clapperboard className="h-6 w-6" aria-hidden="true" />
                </span>
                <span className="text-[15px] font-bold leading-tight text-white sm:text-lg">Video Templates</span>
              </span>
            </button>

            <button type="button" onClick={() => openTemplates('photo')} className={TEMPLATE_FRAME}>
              <span className={TEMPLATE_INNER}>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#f5d77f]/60 bg-[#f5d77f]/10 text-[#f5d77f] shadow-[0_0_14px_-4px_rgba(245,215,127,0.8)] sm:h-12 sm:w-12">
                  <ImageIcon className="h-6 w-6" aria-hidden="true" />
                </span>
                <span className="text-[15px] font-bold leading-tight text-white sm:text-lg">Photo Templates</span>
              </span>
            </button>
          </div>
        </div>
      </main>
    </div>
  );
};
