import React, { useState } from 'react';
import { ArrowRight, Clapperboard, Image as ImageIcon, Lock, Menu, Play, Sparkles } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Logo } from '../components/Logo';
import { AvatarStudioShell } from '../components/avatar/AvatarStudioShell';
import { TutorialPlayerModal } from '../components/FaceSwapHelpModal';
import faceSwapArtImg from '../assets/images/studio_hub_faceswap_art.webp';
import avatarArtImg from '../assets/images/studio_hub_avatar_art.webp';

/**
 * Creator Studio Hub — Owner-approved final layout (Image 2).
 *
 * Visual-only: every callback, argument and Avatar feature-gate branch below is the same as before
 * (openFaceSwapModal('upload', null), openAvatarStudio(isAvatarGateOff), openTemplates('video' | 'photo')).
 * The only new button is "Tutorial Video", which opens the existing TutorialPlayerModal
 * (placement `profile_support` = "Studio Tutorials & Support Guide"); no new route, API or state store.
 *
 * Both hero cards use the approved artwork as a background and keep the text/CTA as real HTML on top:
 * the artwork sits in a CSS container (`@container`) so the tagline, title and CTA pill scale together
 * with the card width (cqw units) and always line up with the picture.
 *
 * Motion note: the "running light" on the two hero cards is a single oversized conic-gradient that is
 * rotated with `transform` (the existing `laser-spin` utility). That animation is compositor-only
 * (no layout / no paint per frame) and is switched off by the global `prefers-reduced-motion` rule.
 * It only exists while this screen is mounted, so no other screen is affected.
 * The three bottom buttons use a static glowing outline (no animation).
 *
 * Size pass (visual only): the top bar is the same as Home's (menu, logo, Get Pro / Credits),
 * the side padding is slightly smaller so both hero cards are a little wider, and the three bottom buttons
 * keep their compact size. The content block is vertically centred in the space above the bottom navigation, so the whole
 * hub fits on one phone screen with no empty band at the bottom. Artwork aspect ratios and every overlay
 * position are unchanged, so the baked-in buttons in the artwork still line up with the HTML pills.
 */

// Comet-style travelling lights. Gold for the Face Swap card, magenta/violet + cyan for the Avatar card.
const GOLD_LIGHT =
  'conic-gradient(from 0deg, transparent 0deg 205deg, rgba(255,150,0,0.85) 262deg, #ffd95a 318deg, #ffffff 352deg, transparent 360deg),' +
  'conic-gradient(from 180deg, transparent 0deg 250deg, rgba(255,120,40,0.75) 330deg, transparent 356deg)';

const VIOLET_LIGHT =
  'conic-gradient(from 0deg, transparent 0deg 205deg, rgba(139,92,246,0.85) 262deg, #ff29a9 318deg, #ffffff 352deg, transparent 360deg),' +
  'conic-gradient(from 180deg, transparent 0deg 250deg, rgba(0,213,255,0.8) 330deg, transparent 356deg)';

const FRAME_BASE =
  'group relative block w-full overflow-hidden rounded-3xl p-[2px] text-left ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d77f]';

// Gold rim (Face Swap card)
const FACESWAP_FRAME =
  `${FRAME_BASE} bg-gradient-to-br from-[#ffe08a] via-[#f5b21c] to-[#ff9a2e] ` +
  'shadow-[0_0_26px_-4px_rgba(255,184,40,0.6),0_0_60px_-22px_rgba(255,140,0,0.75)]';

// Violet / magenta rim (Avatar card)
const AVATAR_FRAME =
  `${FRAME_BASE} bg-gradient-to-br from-fuchsia-400 via-violet-500 to-fuchsia-500 ` +
  'shadow-[0_0_26px_-4px_rgba(217,70,239,0.6),0_0_60px_-22px_rgba(106,0,255,0.85)]';

const ART_BOX = '@container relative block w-full overflow-hidden rounded-[22px] bg-[#14101f]';

// Bright reference gold CTA, scoped to the two hero cards only (the shared `gold-button` token is left untouched).
// It is positioned (inline style) exactly over the button of the approved artwork.
const CTA_PILL =
  'absolute z-10 flex items-center justify-center gap-[2cqw] rounded-full whitespace-nowrap ' +
  'bg-gradient-to-b from-[#ffe45e] via-[#ffd21f] to-[#f5b800] font-bold text-[#1a1203] ' +
  'text-[length:max(14px,4.1cqw)] shadow-[0_6px_22px_-4px_rgba(255,190,40,0.65)] ' +
  'transition group-active:scale-[0.985] group-hover:brightness-105';

const CTA_PILL_OFF =
  'absolute z-10 flex items-center justify-center gap-[2cqw] rounded-full whitespace-nowrap ' +
  'border border-white/15 bg-[#1b1f29] font-bold text-stone-400 text-[length:max(13px,3.6cqw)]';

const FACESWAP_PILL_POS: React.CSSProperties = { left: '17.4%', top: '78.8%', width: '65.2%', height: '19.6%' };
const AVATAR_PILL_POS: React.CSSProperties = { left: '14.6%', top: '81.4%', width: '70.8%', height: '17.2%' };

const TEMPLATE_FRAME =
  'group relative block h-full rounded-2xl p-[1.5px] text-center ' +
  'bg-gradient-to-br from-fuchsia-400 via-violet-500 to-fuchsia-500 ' +
  'shadow-[0_0_20px_-3px_rgba(217,70,239,0.6),0_0_44px_-18px_rgba(106,0,255,0.9)] transition ' +
  'hover:brightness-110 active:scale-[0.98] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d77f]';

const TEMPLATE_INNER =
  'flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-[14.5px] ' +
  'bg-gradient-to-br from-[#2b1552] via-[#1a0d34] to-[#120a24] px-1 py-2';

const TEMPLATE_LABEL =
  'whitespace-nowrap text-[length:max(10.5px,3.2cqw)] font-bold leading-tight text-white';

const RunningLight: React.FC<{ seconds: number; light: string }> = ({ seconds, light }) => (
  <span
    aria-hidden="true"
    className="laser-spin pointer-events-none absolute -inset-[150%] opacity-95 will-change-transform"
    style={{ background: light, animationDuration: `${seconds}s` }}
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
    serverAdminVerified,
    wallet,
    setDrawerOpen,
    setPlansModalOpen
  } = useApp();

  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [tutorialOpen, setTutorialOpen] = useState(false);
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
    <div className="relative flex min-h-screen flex-col overflow-x-hidden bg-[#07080C] text-stone-100">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[460px] bg-[radial-gradient(ellipse_at_top,rgba(106,0,255,0.26),transparent_68%)]"
      />

      {/* Same top app bar as Home (menu, logo, Get Pro / Credits), using the same shared drawer and plans actions. */}
      <header className="sticky top-0 z-40 flex items-center justify-between border-b border-white/5 bg-[#070609]/90 px-4 py-3 backdrop-blur-2xl">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="cursor-pointer rounded-xl bg-white/5 p-2 text-stone-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <Logo size="sm" />
        </div>

        <button
          type="button"
          onClick={() => setPlansModalOpen(true)}
          className="flex cursor-pointer items-center gap-1.5 rounded-full border border-[#ff9f00]/50 bg-gradient-to-r from-[#2a1d0d] via-[#1b140f] to-[#25170c] px-3 py-1.5 shadow-[0_0_15px_rgba(255,159,0,0.25)] transition-all hover:border-[#ff9f00]"
        >
          <Sparkles className="h-3.5 w-3.5 fill-[#ffb703] text-[#ffb703]" />
          <span className="text-xs font-black text-[#ffb703]">
            {wallet && wallet.balance > 0 ? `${wallet.balance} Credits` : 'Get Pro'}
          </span>
          <span className="border-l border-white/10 pl-1 text-[10px] font-bold uppercase text-amber-300/80">✦</span>
        </button>
      </header>

      <h1 className="sr-only">Creator Studio</h1>

      {/* The bottom padding keeps the content clear of the floating bottom navigation, so the block is centred in the visible area above it. */}
      <main className="relative mx-auto flex w-full max-w-2xl flex-1 flex-col justify-center gap-4 px-1 pb-[calc(5.4rem+env(safe-area-inset-bottom,0px))] pt-3">
        {/* 1. Create Own / Face Swap */}
        <button
          type="button"
          onClick={() => openFaceSwapModal('upload', null)}
          className={FACESWAP_FRAME}
        >
          <RunningLight seconds={5} light={GOLD_LIGHT} />
          <span className={ART_BOX} style={{ aspectRatio: '944 / 458' }}>
            {!brokenImages.faceswap && (
              <img
                src={faceSwapArtImg}
                alt="A creator in sunglasses beside a cinematic film strip that reads Face Swap Video"
                loading="eager"
                decoding="async"
                draggable={false}
                referrerPolicy="no-referrer"
                onError={() => markImageBroken('faceswap')}
                className="absolute inset-0 h-full w-full select-none object-cover"
              />
            )}

            <span
              className="absolute z-10 block text-[length:max(13px,3.7cqw)] font-medium leading-[1.07] text-white [text-shadow:0_1px_8px_rgba(0,0,0,0.7)]"
              style={{ left: '3%', top: '59.2%', width: '48%' }}
            >
              Star in blockbuster scenes with your face.
            </span>

            <span className={CTA_PILL} style={FACESWAP_PILL_POS}>
              Try Face Swap
              <Play className="h-[3.6cqw] w-[3.6cqw] fill-current" aria-hidden="true" />
            </span>
          </span>
        </button>

        {/* 2. AI Avatar Studio */}
        {aiAvatarGate.enabled || canPreviewAvatarShell ? (
          <button
            type="button"
            onClick={() => openAvatarStudio(isAvatarGateOff)}
            className={AVATAR_FRAME}
          >
            <RunningLight seconds={6} light={VIOLET_LIGHT} />
            <span className={ART_BOX} style={{ aspectRatio: '944 / 506' }}>
              {!brokenImages.avatar && (
                <img
                  src={avatarArtImg}
                  alt="A woman speaking, with a face-detection scan, three avatar profiles and a sound waveform"
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => markImageBroken('avatar')}
                  className="absolute inset-0 h-full w-full select-none object-cover"
                />
              )}

              {isAvatarGateOff && (
                <span className="absolute right-[3%] top-[3%] z-10 inline-flex items-center gap-1 rounded-lg border border-purple-400/35 bg-black/60 px-2 py-0.5 text-[11px] font-bold text-purple-100">
                  <Lock className="h-3 w-3 text-pink-300" aria-hidden="true" />
                  Gate OFF · UI Preview
                </span>
              )}

              <span className="absolute z-10 block" style={{ left: '16.1%', top: '3.4%', width: '56%' }}>
                <span className="block text-[length:max(17px,5.2cqw)] font-extrabold leading-tight tracking-tight text-white">
                  AI Avatar <span className="text-[#f5d77f]">Studio</span>
                </span>
                <span className="mt-[1.6cqw] block whitespace-nowrap text-[length:max(11px,2.95cqw)] leading-[1.14] text-stone-100">
                  Make your photo speak
                  <br />
                  or lip-sync to audio.
                </span>
              </span>

              <span className={CTA_PILL} style={AVATAR_PILL_POS}>
                {isAvatarGateOff ? 'Open UI Shell Preview' : 'Create My Avatar'}
                <ArrowRight className="h-[4.2cqw] w-[4.2cqw]" aria-hidden="true" />
              </span>
            </span>
          </button>
        ) : (
          <div aria-disabled="true" className="w-full cursor-not-allowed rounded-3xl bg-white/10 p-[1.5px] text-left opacity-80">
            <span className={ART_BOX} style={{ aspectRatio: '944 / 506' }}>
              {!brokenImages.avatar && (
                <img
                  src={avatarArtImg}
                  alt="AI Avatar Studio preview"
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => markImageBroken('avatar')}
                  className="absolute inset-0 h-full w-full select-none object-cover opacity-40 grayscale"
                />
              )}

              <span className="absolute z-10 block" style={{ left: '16.1%', top: '3.4%', width: '56%' }}>
                <span className="block text-[length:max(17px,5.2cqw)] font-extrabold leading-tight tracking-tight text-stone-200">
                  AI Avatar <span className="text-stone-400">Studio</span>
                </span>
                <span className="mt-[1.6cqw] block whitespace-nowrap text-[length:max(11px,2.95cqw)] leading-[1.14] text-stone-300">
                  Currently unavailable while
                  <br />
                  release checks are completed.
                </span>
              </span>

              <span className={CTA_PILL_OFF} style={AVATAR_PILL_POS}>
                <Lock className="h-[3.6cqw] w-[3.6cqw]" aria-hidden="true" />
                Unavailable · Coming Soon
              </span>
            </span>
          </div>
        )}

        {/* 3. Bottom row: three equally sized buttons */}
        <div className="@container grid grid-cols-3 gap-2.5 sm:gap-3">
          <button type="button" onClick={() => openTemplates('video')} className={TEMPLATE_FRAME}>
            <span className={TEMPLATE_INNER}>
              <Clapperboard className="h-7 w-7 text-fuchsia-300 drop-shadow-[0_0_8px_rgba(217,70,239,0.85)]" aria-hidden="true" />
              <span className={TEMPLATE_LABEL}>Video Templates</span>
            </span>
          </button>

          <button type="button" onClick={() => openTemplates('photo')} className={TEMPLATE_FRAME}>
            <span className={TEMPLATE_INNER}>
              <ImageIcon className="h-7 w-7 text-[#f5d77f] drop-shadow-[0_0_8px_rgba(245,215,127,0.7)]" aria-hidden="true" />
              <span className={TEMPLATE_LABEL}>Photo Templates</span>
            </span>
          </button>

          <button type="button" onClick={() => setTutorialOpen(true)} className={TEMPLATE_FRAME}>
            <span className={TEMPLATE_INNER}>
              <span className="flex h-7 w-7 items-center justify-center rounded-md border-2 border-[#f5d77f] text-[#f5d77f] drop-shadow-[0_0_8px_rgba(245,215,127,0.7)]">
                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              </span>
              <span className={TEMPLATE_LABEL}>Tutorial Video</span>
            </span>
          </button>
        </div>
      </main>

      {tutorialOpen && (
        <TutorialPlayerModal isOpen={true} onClose={() => setTutorialOpen(false)} placement="profile_support" />
      )}
    </div>
  );
};
