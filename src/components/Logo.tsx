import React from 'react';

// Cache-busting version shared with the browser/PWA icons (PR #32); sw.js caches /icons/* cache-first.
const LOGO_ASSET_VERSION = '20261223';

// The official PNG has a wide black margin (artwork spans ~61% of the canvas), so it looked small in
// headers. Here the SAME unchanged image is displayed 1.25x larger inside the clipped frame and shifted
// so the artwork is centred: pure black margin is clipped, no artwork pixel is cropped, stretched,
// recoloured or redrawn (artwork keeps 11.8%-88.2% of the frame). Uniform scale only.
const LOGO_ART_FRAME: React.CSSProperties = { width: '125%', height: '125%', left: '-14%', top: '-7.7%' };

interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'hero';
  showText?: boolean;
  theme?: 'dark' | 'light';
}

export const Logo: React.FC<LogoProps> = ({
  className = '',
  size = 'md',
  showText = true,
  theme = 'dark'
}) => {
  const iconSizes = {
    sm: 'w-10 h-10',
    md: 'w-11 h-11',
    lg: 'w-16 h-16',
    xl: 'w-20 h-20',
    hero: 'w-[104px] h-[104px]'
  };

  // Halo ring thickness grows with the logo so it stays subtle but visible.
  const frameInset = size === 'hero' || size === 'xl' ? 'inset-[3px]' : 'inset-[2px]';

  const textSizes = {
    sm: 'text-[20px]',
    md: 'text-[22px]',
    lg: 'text-[28px]',
    xl: 'text-[34px]',
    hero: 'text-[34px]'
  };

  const subTextSizes = {
    sm: 'text-[10px] tracking-[0.36em]',
    md: 'text-[11px] tracking-[0.38em]',
    lg: 'text-[13px] tracking-[0.4em]',
    xl: 'text-[16px] tracking-[0.42em]',
    hero: 'text-[16px] tracking-[0.42em]'
  };

  return (
    <div className={`flex items-center gap-2.5 select-none ${className}`}>
      {/*
        Official AI Prime Studio logo (static PNG, optimized 512px derivative of
        public/brand/AI-Prime-Studio-Official-Logo-Master-v2.png). The artwork is never redrawn,
        cropped, stretched or recoloured: it is shown whole with object-contain on its own black canvas.
        The rotating golden light lives in a SEPARATE layer behind the image and only shows as a thin
        ring/halo around it, so it never covers or alters the logo pixels.
        (laser-spin / laser-glow-box are switched off by prefers-reduced-motion in index.css.)
      */}
      <div
        className={`relative ${iconSizes[size]} rounded-[24%] overflow-hidden transition-transform duration-300 hover:scale-105 active:scale-95 laser-glow-box shrink-0`}
        style={{
          background:
            theme === 'dark'
              ? 'linear-gradient(145deg, #1f1d18 0%, #111116 55%, #08080a 100%)'
              : 'linear-gradient(145deg, #ffffff 0%, #f4ede0 50%, #dfd4bf 100%)'
        }}
      >
        {/* Subtle rotating golden light: ring/halo layer behind the image */}
        <div
          aria-hidden="true"
          className="absolute -inset-[150%] pointer-events-none opacity-70 laser-spin"
          style={{
            background:
              'conic-gradient(from 0deg, transparent 0deg, rgba(212,175,55,0.7) 40deg, rgba(255,255,255,0.95) 60deg, rgba(245,215,127,0.8) 80deg, transparent 120deg, transparent 360deg)'
          }}
        />

        {/* Static official logo, full square canvas, sits above the ring and leaves a 2px halo visible */}
        <div className={`absolute ${frameInset} rounded-[22%] overflow-hidden bg-black z-10`}>
          <img
            src={`/icons/icon-512.png?v=${LOGO_ASSET_VERSION}`}
            alt={showText ? '' : 'AI Prime Studio logo'}
            aria-hidden={showText ? true : undefined}
            width={512}
            height={512}
            draggable={false}
            decoding="async"
            className="absolute block max-w-none object-contain pointer-events-none"
            style={LOGO_ART_FRAME}
          />
        </div>
      </div>

      {/* Brand Typography: "AI PRIME" (large, metallic gold, clean bold sans) over "STUDIO" (small, letter-spaced) */}
      {showText && (
        <div className="flex flex-col justify-center leading-none">
          <span
            className={`font-extrabold uppercase tracking-[0.01em] font-brand gold-gradient-text drop-shadow-[0_2px_8px_rgba(212,175,55,0.3)] leading-none ${textSizes[size]}`}
          >
            AI Prime
          </span>

          <span
            className={`font-bold uppercase text-[#e9c866] font-sans mt-1 flex items-center justify-between gap-1 logo-fine ${subTextSizes[size]}`}
          >
            <span className="text-[8px] text-[#d4af37] logo-fine">✦</span>
            <span>STUDIO</span>
            <span className="text-[8px] text-[#d4af37] logo-fine">✦</span>
          </span>
        </div>
      )}
    </div>
  );
};

/**
 * Compact official logo mark for navigation icons (bottom nav, drawer).
 * Same unchanged official image and same 1.25x framing as <Logo/>; no animated ring, no text.
 * `active` only adds a soft gold glow, the artwork itself is never recoloured or filtered.
 */
interface LogoMarkProps {
  size?: number;
  active?: boolean;
  className?: string;
}

export const LogoMark: React.FC<LogoMarkProps> = ({ size = 28, active = false, className = '' }) => (
  <span
    aria-hidden="true"
    className={`relative inline-block shrink-0 overflow-hidden ${className}`}
    style={{ width: size, height: size }}
  >
    {/* Black-canvas key: alpha follows brightness, RGB is passed through unchanged, so the official gold artwork
        keeps its pixels while the black canvas becomes transparent (no black square on any surface, no
        dependence on blend backdrops, which break under the nav's backdrop-filter). */}
    <svg width="0" height="0" className="absolute" aria-hidden="true" focusable="false">
      <filter id="ai-prime-logo-key" colorInterpolationFilters="sRGB">
        <feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0.9 1.8 0.3 0 0" />
      </filter>
    </svg>
    <img
      src={`/icons/icon-512.png?v=${LOGO_ASSET_VERSION}`}
      alt=""
      width={512}
      height={512}
      draggable={false}
      decoding="async"
      className="absolute block max-w-none object-contain pointer-events-none transition-opacity duration-200"
      style={{ ...LOGO_ART_FRAME, filter: 'url(#ai-prime-logo-key)', opacity: active ? 1 : 0.85 }}
    />
  </span>
);
