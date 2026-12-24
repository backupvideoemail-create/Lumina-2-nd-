import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Sparkles } from 'lucide-react';
import { Logo } from './Logo';
import './AuthAnimatedHero.css';

export type AuthHeroMode = 'discover' | 'return' | 'signin' | 'signup';

interface AuthAnimatedHeroProps {
  mode?: AuthHeroMode;
  title?: string;
  subtitle?: string;
}

/**
 * Full-viewport near-black (#07080C) lightweight cinematic ribbon background.
 * Preserves all 6 broad diagonal SVG ribbon shapes and gradients with zero
 * touch reactivity, zero SVG Gaussian blur filters, zero large blurred aura
 * divs, and only two slow transform-only CSS idle animations (one on mobile).
 */
export const AuthAnimatedHero: React.FC<AuthAnimatedHeroProps> = ({
  mode = 'discover'
}) => {
  return (
    <div
      className="authfx-ribbon-stage"
      data-mode={mode}
      aria-hidden="true"
    >
      <div className="authfx-ribbon-field">
        <svg
          className="authfx-ribbons-svg"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            {/* 1: Deep Indigo -> Cobalt -> Violet */}
            <linearGradient id="authfx-grad-indigo" x1="0%" y1="90%" x2="100%" y2="10%">
              <stop offset="0%" stopColor="#1e3a8a" stopOpacity="0.14" />
              <stop offset="30%" stopColor="#4f46e5" stopOpacity="0.82" />
              <stop offset="68%" stopColor="#7c3aed" stopOpacity="0.78" />
              <stop offset="100%" stopColor="#2563eb" stopOpacity="0.18" />
            </linearGradient>

            {/* 2: Royal Violet -> Electric Blue -> Cyan */}
            <linearGradient id="authfx-grad-violet-blue" x1="5%" y1="100%" x2="95%" y2="0%">
              <stop offset="0%" stopColor="#312e81" stopOpacity="0.1" />
              <stop offset="26%" stopColor="#6d28d9" stopOpacity="0.86" />
              <stop offset="58%" stopColor="#2563eb" stopOpacity="0.92" />
              <stop offset="86%" stopColor="#22d3ee" stopOpacity="0.76" />
              <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.06" />
            </linearGradient>

            {/* 3: Luminous Cyan -> Sky Blue -> Indigo */}
            <linearGradient id="authfx-grad-cyan-silk" x1="0%" y1="75%" x2="100%" y2="25%">
              <stop offset="0%" stopColor="#0891b2" stopOpacity="0.06" />
              <stop offset="30%" stopColor="#22d3ee" stopOpacity="0.86" />
              <stop offset="64%" stopColor="#3b82f6" stopOpacity="0.84" />
              <stop offset="100%" stopColor="#4f46e5" stopOpacity="0.1" />
            </linearGradient>

            {/* 4: Violet -> Subtle Pink / Magenta -> Indigo fold */}
            <linearGradient id="authfx-grad-pink-fold" x1="0%" y1="10%" x2="100%" y2="90%">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.06" />
              <stop offset="32%" stopColor="#7c3aed" stopOpacity="0.78" />
              <stop offset="62%" stopColor="#ec4899" stopOpacity="0.62" />
              <stop offset="86%" stopColor="#a855f7" stopOpacity="0.54" />
              <stop offset="100%" stopColor="#1e1b4b" stopOpacity="0.06" />
            </linearGradient>

            {/* 5: Sweeping Cyan -> Indigo -> Pink prism highlight */}
            <linearGradient id="authfx-grad-prism" x1="10%" y1="0%" x2="92%" y2="100%">
              <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.72" />
              <stop offset="46%" stopColor="#6366f1" stopOpacity="0.64" />
              <stop offset="78%" stopColor="#ec4899" stopOpacity="0.5" />
              <stop offset="100%" stopColor="#7c3aed" stopOpacity="0.05" />
            </linearGradient>

            {/* 6: Specular silk rim highlight */}
            <linearGradient id="authfx-grad-rim" x1="0%" y1="80%" x2="100%" y2="20%">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0" />
              <stop offset="34%" stopColor="#e0f2fe" stopOpacity="0.68" />
              <stop offset="66%" stopColor="#f5d0fe" stopOpacity="0.6" />
              <stop offset="100%" stopColor="#f5d77f" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* LAYER 1: Broad deep indigo diagonal anchor ribbon (slow idle flow A) */}
          <g className="authfx-layer--1">
            <g className="authfx-plane-flow">
              <path
                d="M-120 740 C160 540 410 280 730 315 C1010 345 1190 95 1560 -65 L1560 120 C1230 285 1030 530 715 505 C425 480 205 695 -120 890 Z"
                fill="url(#authfx-grad-indigo)"
                opacity="0.82"
              />
            </g>
          </g>

          {/* LAYER 2: Broad violet-to-blue S-ribbon (slow idle flow B; static on mobile <= 600px) */}
          <g className="authfx-layer--2">
            <g className="authfx-plane-flow">
              <path
                d="M-100 845 C220 635 450 755 760 475 C1020 240 1205 65 1560 -45 L1560 105 C1240 225 1065 420 815 625 C515 875 245 735 -100 945 Z"
                fill="url(#authfx-grad-violet-blue)"
              />
            </g>
          </g>

          {/* LAYER 3: Broad luminous cyan-blue silk ribbon (static) */}
          <g className="authfx-layer--3">
            <g className="authfx-plane-flow">
              <path
                d="M160 660 C465 495 660 215 975 180 C1190 155 1345 270 1565 160 L1565 275 C1330 385 1170 265 970 295 C690 335 510 610 160 775 Z"
                fill="url(#authfx-grad-cyan-silk)"
                opacity="0.9"
              />
            </g>
          </g>

          {/* LAYER 4: Broad violet + subtle pink diagonal fold (static) */}
          <g className="authfx-layer--4">
            <g className="authfx-plane-flow">
              <path
                d="M320 -95 C585 65 745 340 1015 430 C1235 505 1365 420 1570 515 L1570 650 C1345 545 1200 640 970 545 C705 435 535 165 255 -20 Z"
                fill="url(#authfx-grad-pink-fold)"
                opacity="0.82"
              />
            </g>
          </g>

          {/* LAYER 5: Upper-right sweeping cyan-indigo-pink prism ribbon (static) */}
          <g className="authfx-layer--5">
            <g className="authfx-plane-flow">
              <path
                d="M540 -85 C775 20 960 245 1225 215 C1365 198 1460 125 1575 60 L1575 165 C1450 235 1350 300 1205 315 C930 345 745 130 475 18 Z"
                fill="url(#authfx-grad-prism)"
                opacity="0.88"
              />
            </g>
          </g>

          {/* LAYER 6: Delicate specular silk rim curves (static) */}
          <g className="authfx-layer--6">
            <g className="authfx-plane-flow">
              <path
                d="M-85 840 C235 630 458 750 766 472 C1026 238 1210 62 1550 -40"
                fill="none"
                stroke="url(#authfx-grad-rim)"
                strokeWidth="3.2"
                opacity="0.88"
              />
              <path
                d="M180 658 C475 492 664 212 978 178 C1194 154 1348 266 1560 158"
                fill="none"
                stroke="url(#authfx-grad-rim)"
                strokeWidth="2.2"
                opacity="0.72"
              />
            </g>
          </g>
        </svg>
      </div>

      <div className="authfx-ribbon-vignette" />
    </div>
  );
};

interface AuthCardHeaderProps {
  title: string;
  subtitle: string;
  mode: AuthHeroMode;
}

/**
 * Translucent branding header inside the floating auth card so the
 * full-viewport ribbons remain visible around the modal.
 */
export const AuthCardHeader: React.FC<AuthCardHeaderProps> = ({
  title,
  subtitle,
  mode
}) => {
  return (
    <header className="authfx-card-header" aria-label="AI Prime Studio welcome">
      <div className="authfx-card-header__brand">
        <Logo size="md" showText={false} />
        <div className="authfx-card-header__brand-name">
          AI PRIME STUDIO
          <span className="authfx-card-header__brand-dot">✦</span>
        </div>
      </div>

      <div className="authfx-card-header__eyebrow">
        <Sparkles size={13} />
        <span>YOUR CREATIVE STUDIO</span>
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={`${mode}:${title}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        >
          <h2 className="authfx-card-header__title">{title}</h2>
          <p className="authfx-card-header__subtitle">{subtitle}</p>
        </motion.div>
      </AnimatePresence>
    </header>
  );
};
