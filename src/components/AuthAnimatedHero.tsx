import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles } from 'lucide-react';
import { Logo } from './Logo';
import './AuthAnimatedHero.css';

export type AuthHeroMode = 'discover' | 'return' | 'signin' | 'signup';

interface AuthAnimatedHeroProps {
  title: string;
  subtitle: string;
  mode?: AuthHeroMode;
  heroRef?: React.RefObject<HTMLElement | null>;
  onPulseEnd?: () => void;
}

export const AuthAnimatedHero: React.FC<AuthAnimatedHeroProps> = ({
  title,
  subtitle,
  mode = 'discover',
  heroRef,
  onPulseEnd
}) => {
  return (
    <section
      ref={heroRef}
      className="authfx-hero"
      data-mode={mode}
      aria-label="AI Prime Studio welcome"
      onAnimationEnd={(e) => {
        if (e.animationName === 'authfx-tap-ripple') {
          onPulseEnd?.();
        }
      }}
    >
      {/* Animated broad diagonal ribbon stage over dominant #07080C near-black */}
      <motion.div
        className="authfx-hero__stage"
        aria-hidden="true"
        initial={{ opacity: 0, scale: 1.06 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.75, ease: [0.22, 1, 0.36, 1] }}
      >
        {/* Subtle depth auras behind ribbons (black negative space remains visible) */}
        <div className="authfx-aura authfx-aura--cyan" />
        <div className="authfx-aura authfx-aura--violet" />
        <div className="authfx-aura authfx-aura--pink" />

        <svg
          className="authfx-ribbons-svg"
          viewBox="0 0 800 360"
          preserveAspectRatio="xMidYMid slice"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            {/* Soft depth blurs kept lightweight for mobile GPU */}
            <filter id="authfx-soft-glow" x="-20%" y="-25%" width="140%" height="150%">
              <feGaussianBlur stdDeviation="9" />
            </filter>
            <filter id="authfx-micro-glow" x="-15%" y="-15%" width="130%" height="130%">
              <feGaussianBlur stdDeviation="3.5" />
            </filter>

            {/* Ribbon 1: Deep Indigo -> Cobalt -> Violet */}
            <linearGradient id="authfx-grad-indigo" x1="0%" y1="90%" x2="100%" y2="10%">
              <stop offset="0%" stopColor="#1e3a8a" stopOpacity="0.15" />
              <stop offset="28%" stopColor="#4f46e5" stopOpacity="0.82" />
              <stop offset="66%" stopColor="#7c3aed" stopOpacity="0.78" />
              <stop offset="100%" stopColor="#2563eb" stopOpacity="0.2" />
            </linearGradient>

            {/* Ribbon 2: Sculptural Royal Violet -> Electric Blue -> Cyan */}
            <linearGradient id="authfx-grad-violet-blue" x1="5%" y1="100%" x2="95%" y2="0%">
              <stop offset="0%" stopColor="#312e81" stopOpacity="0.12" />
              <stop offset="25%" stopColor="#6d28d9" stopOpacity="0.88" />
              <stop offset="58%" stopColor="#2563eb" stopOpacity="0.92" />
              <stop offset="86%" stopColor="#22d3ee" stopOpacity="0.78" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.08" />
            </linearGradient>

            {/* Ribbon 3: Luminous Cyan -> Sky Blue -> Indigo */}
            <linearGradient id="authfx-grad-cyan-silk" x1="0%" y1="75%" x2="100%" y2="25%">
              <stop offset="0%" stopColor="#0891b2" stopOpacity="0.08" />
              <stop offset="30%" stopColor="#22d3ee" stopOpacity="0.86" />
              <stop offset="64%" stopColor="#3b82f6" stopOpacity="0.84" />
              <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.12" />
            </linearGradient>

            {/* Ribbon 4: Violet -> Subtle Pink / Magenta -> Indigo fold */}
            <linearGradient id="authfx-grad-pink-fold" x1="0%" y1="10%" x2="100%" y2="90%">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.08" />
              <stop offset="34%" stopColor="#7c3aed" stopOpacity="0.76" />
              <stop offset="62%" stopColor="#ec4899" stopOpacity="0.62" />
              <stop offset="86%" stopColor="#a855f7" stopOpacity="0.54" />
              <stop offset="100%" stopColor="#1e1b4b" stopOpacity="0.08" />
            </linearGradient>

            {/* Ribbon 5: Upper sweeping Cyan -> Indigo -> Pink edge highlight */}
            <linearGradient id="authfx-grad-prism" x1="12%" y1="0%" x2="92%" y2="100%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.74" />
              <stop offset="46%" stopColor="#6366f1" stopOpacity="0.66" />
              <stop offset="78%" stopColor="#ec4899" stopOpacity="0.52" />
              <stop offset="100%" stopColor="#7c3aed" stopOpacity="0.06" />
            </linearGradient>

            {/* Ribbon 6: Crisp rim highlight stroke */}
            <linearGradient id="authfx-grad-rim" x1="0%" y1="80%" x2="100%" y2="20%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
              <stop offset="35%" stopColor="#e0f2fe" stopOpacity="0.68" />
              <stop offset="65%" stopColor="#f5d0fe" stopOpacity="0.62" />
              <stop offset="100%" stopColor="#f5d77f" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* LAYER 1: Broad deep indigo diagonal anchor band (glowing underlayer) */}
          <g className="authfx-layer--1">
            <g className="authfx-plane-parallax">
              <g className="authfx-plane-pulse">
                <g className="authfx-plane-flow">
                  <path
                    d="M-60 296 C90 220 220 120 390 132 C540 144 650 42 860 -28 L860 58 C668 128 552 224 388 214 C236 205 112 292 -60 368 Z"
                    fill="url(#authfx-grad-indigo)"
                    filter="url(#authfx-soft-glow)"
                  />
                </g>
              </g>
            </g>
          </g>

          {/* LAYER 2: Broad violet-to-blue sculptural S-ribbon sweeping bottom-left to top-right */}
          <g className="authfx-layer--2">
            <g className="authfx-plane-parallax">
              <g className="authfx-plane-pulse">
                <g className="authfx-plane-flow">
                  <path
                    d="M-40 340 C120 258 245 310 412 198 C552 104 652 28 855 -18 L855 46 C672 96 576 178 440 264 C280 365 136 306 -40 388 Z"
                    fill="url(#authfx-grad-violet-blue)"
                  />
                </g>
              </g>
            </g>
          </g>

          {/* LAYER 3: Broad luminous cyan-blue silk ribbon arcing across upper-right */}
          <g className="authfx-layer--3">
            <g className="authfx-plane-parallax">
              <g className="authfx-plane-pulse">
                <g className="authfx-plane-flow">
                  <path
                    d="M140 252 C288 188 378 88 538 72 C652 60 738 110 860 66 L860 116 C726 160 644 108 536 120 C392 136 308 238 140 302 Z"
                    fill="url(#authfx-grad-cyan-silk)"
                    opacity="0.9"
                  />
                </g>
              </g>
            </g>
          </g>

          {/* LAYER 4: Broad violet + subtle pink diagonal fold overlapping from upper-center */}
          <g className="authfx-layer--4">
            <g className="authfx-plane-parallax">
              <g className="authfx-plane-pulse">
                <g className="authfx-plane-flow">
                  <path
                    d="M235 -36 C362 28 430 132 562 170 C676 202 746 166 862 204 L862 262 C740 218 660 258 538 220 C402 178 330 70 198 -6 Z"
                    fill="url(#authfx-grad-pink-fold)"
                    filter="url(#authfx-soft-glow)"
                  />
                </g>
              </g>
            </g>
          </g>

          {/* LAYER 5: Sweeping top-right cyan-indigo-pink prism ribbon */}
          <g className="authfx-layer--5">
            <g className="authfx-plane-parallax">
              <g className="authfx-plane-pulse">
                <g className="authfx-plane-flow">
                  <path
                    d="M368 -32 C484 10 560 98 696 86 C762 80 812 52 864 26 L864 70 C808 98 756 124 684 130 C542 142 464 56 322 10 Z"
                    fill="url(#authfx-grad-prism)"
                    opacity="0.88"
                  />
                </g>
              </g>
            </g>
          </g>

          {/* LAYER 6: Delicate specular silk rim curves for cinematic depth */}
          <g className="authfx-layer--6">
            <g className="authfx-plane-parallax">
              <g className="authfx-plane-pulse">
                <g className="authfx-plane-flow">
                  <path
                    d="M-30 338 C126 254 248 308 416 196 C556 102 654 26 850 -16"
                    fill="none"
                    stroke="url(#authfx-grad-rim)"
                    strokeWidth="2.4"
                    filter="url(#authfx-micro-glow)"
                  />
                  <path
                    d="M150 252 C294 188 380 88 540 72 C654 60 738 110 858 66"
                    fill="none"
                    stroke="url(#authfx-grad-rim)"
                    strokeWidth="1.6"
                    opacity="0.72"
                  />
                </g>
              </g>
            </g>
          </g>
        </svg>
      </motion.div>

      {/* Subtle obsidian scrim preserving black negative space & crisp copy contrast */}
      <div className="authfx-hero__scrim" aria-hidden="true" />

      {/* Existing official AI Prime Studio gold logo */}
      <motion.div
        className="authfx-hero__brand"
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
      >
        <Logo size="md" showText={false} />
        <div className="authfx-hero__brand-name">
          AI PRIME STUDIO
          <span className="authfx-hero__brand-dot">✦</span>
        </div>
      </motion.div>

      {/* Mode-aware animated welcome heading & contextual subtitle */}
      <div className="authfx-hero__copy">
        <div className="authfx-hero__eyebrow">
          <Sparkles size={13} />
          <span>YOUR CREATIVE STUDIO</span>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={`${mode}:${title}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
          >
            <h2 className="authfx-hero__title">{title}</h2>
            <p className="authfx-hero__subtitle">{subtitle}</p>
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Delicate champagne-gold hairline transition seam */}
      <div className="authfx-hero__bottom-glow" aria-hidden="true" />
    </section>
  );
};
