import React from 'react';

// Cache-busting version shared with the browser/PWA icons (PR #32); sw.js caches /icons/* cache-first.
const LOGO_ASSET_VERSION = '20261223';

interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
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
    sm: 'w-8 h-8',
    md: 'w-10 h-10',
    lg: 'w-14 h-14',
    xl: 'w-20 h-20'
  };

  const textSizes = {
    sm: 'text-sm',
    md: 'text-base',
    lg: 'text-2xl',
    xl: 'text-3xl'
  };

  const subTextSizes = {
    sm: 'text-[7.5px] tracking-[0.28em]',
    md: 'text-[9px] tracking-[0.32em]',
    lg: 'text-[12px] tracking-[0.34em]',
    xl: 'text-[15px] tracking-[0.38em]'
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
        <div className="absolute inset-[2px] rounded-[22%] overflow-hidden bg-black z-10">
          <img
            src={`/icons/icon-512.png?v=${LOGO_ASSET_VERSION}`}
            alt={showText ? '' : 'AI Prime Studio logo'}
            aria-hidden={showText ? true : undefined}
            width={512}
            height={512}
            draggable={false}
            decoding="async"
            className="block w-full h-full object-contain pointer-events-none"
          />
        </div>
      </div>

      {/* Brand Typography: "AI Prime" & "STUDIO" */}
      {showText && (
        <div className="flex flex-col justify-center leading-none">
          <div className="flex items-center gap-1.5">
            <span
              className={`font-black tracking-wide font-display gold-gradient-text drop-shadow-[0_2px_10px_rgba(212,175,55,0.35)] ${textSizes[size]}`}
            >
              AI Prime
            </span>
            <span className="inline-block w-1.5 h-1.5 rounded-full bg-[#f5d77f] shadow-[0_0_8px_#f5d77f] animate-pulse" />
          </div>

          <span
            className={`font-bold uppercase text-amber-200/80 font-sans mt-0.5 flex items-center gap-1.5 ${subTextSizes[size]}`}
          >
            <span className="text-[7px] text-[#d4af37] opacity-75">✦</span>
            <span>STUDIO</span>
            <span className="text-[7px] text-[#d4af37] opacity-75">✦</span>
          </span>
        </div>
      )}
    </div>
  );
};
