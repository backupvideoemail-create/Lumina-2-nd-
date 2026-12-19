import React from 'react';
import { Check } from 'lucide-react';

interface AvatarPhotoGuideVisualProps {
  mode: 'face' | 'body' | 'both';
}

const FaceIllustration: React.FC = () => (
  <svg viewBox="0 0 80 92" className="h-20 w-[70px] shrink-0 rounded-lg bg-[#07080C] ring-1 ring-[#f5d77f]/30" aria-hidden="true">
    <defs>
      <linearGradient id="faceGuideGlowCompact" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#f5d77f" stopOpacity="0.22" />
        <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.08" />
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="80" height="92" fill="url(#faceGuideGlowCompact)" />
    <ellipse cx="40" cy="39" rx="17" ry="21" fill="none" stroke="#f5d77f" strokeWidth="1.7" strokeDasharray="4 3" />
    <circle cx="34" cy="35" r="2" fill="#f5d77f" />
    <circle cx="46" cy="35" r="2" fill="#f5d77f" />
    <path d="M33 47 Q40 52 47 47" fill="none" stroke="#f5d77f" strokeWidth="1.7" strokeLinecap="round" />
    <path d="M18 84 C20 66 60 66 62 84" fill="none" stroke="#d8b4fe" strokeWidth="1.5" opacity="0.65" />
    <g className="animate-pulse motion-reduce:animate-none">
      <path d="M14 21 L14 14 L21 14" fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
      <path d="M66 21 L66 14 L59 14" fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
      <path d="M14 63 L14 70 L21 70" fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
      <path d="M66 63 L66 70 L59 70" fill="none" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
    </g>
  </svg>
);

const BodyIllustration: React.FC = () => (
  <svg viewBox="0 0 80 92" className="h-20 w-[70px] shrink-0 rounded-lg bg-[#07080C] ring-1 ring-purple-400/30" aria-hidden="true">
    <defs>
      <linearGradient id="bodyGuideGlowCompact" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#a855f7" stopOpacity="0.2" />
        <stop offset="100%" stopColor="#f5d77f" stopOpacity="0.08" />
      </linearGradient>
    </defs>
    <rect x="0" y="0" width="80" height="92" fill="url(#bodyGuideGlowCompact)" />
    <circle cx="40" cy="17" r="7.5" fill="none" stroke="#f5d77f" strokeWidth="1.6" />
    <path
      d="M29 29 C29 25 51 25 51 29 L53 51 L47 51 L45 81 L41 81 L40 55 L39 81 L35 81 L33 51 L27 51 Z"
      fill="none"
      stroke="#f5d77f"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <line x1="18" y1="8" x2="62" y2="8" stroke="#34d399" strokeWidth="1.3" strokeDasharray="3 3" opacity="0.85" />
    <line x1="18" y1="84" x2="62" y2="84" stroke="#34d399" strokeWidth="1.3" strokeDasharray="3 3" opacity="0.85" />
    <g className="animate-pulse motion-reduce:animate-none">
      <line x1="14" y1="46" x2="66" y2="46" stroke="#c084fc" strokeWidth="1.4" opacity="0.7" />
    </g>
  </svg>
);

export const AvatarPhotoGuideVisual: React.FC<AvatarPhotoGuideVisualProps> = ({ mode }) => {
  if (mode === 'both') {
    return (
      <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-white/10 bg-[#0B0D14] p-2.5 text-[11px] text-stone-200">
        <div className="flex flex-col items-center gap-1.5 text-center">
          <FaceIllustration />
          <p className="font-bold text-white">1. Face Photo</p>
          <p className="leading-snug text-stone-300">Clear front head &amp; face in good light. One person only.</p>
        </div>
        <div className="flex flex-col items-center gap-1.5 text-center">
          <BodyIllustration />
          <p className="font-bold text-white">2. Full Body Photo</p>
          <p className="leading-snug text-stone-300">Head to toe standing. Used locally to pick a matching template.</p>
        </div>
      </div>
    );
  }

  const isFace = mode === 'face';
  const items = isFace
    ? ['Clear front-facing face photo', 'Good lighting, no sunglasses or mask', 'One person centered in frame']
    : ['Clear head-to-toe standing photo', 'Good lighting, one person only', 'Template-matching guide only'];

  return (
    <div className="flex items-start gap-3 rounded-2xl border border-white/10 bg-[#0D1017] p-3 text-xs text-stone-200">
      {isFace ? <FaceIllustration /> : <BodyIllustration />}
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="font-bold text-white">{isFace ? 'Clear Face Photo Guide' : 'Full Body Photo Guide'}</p>
        <ul className="space-y-1 text-[11.5px] leading-snug text-stone-300">
          {items.map((item) => (
            <li key={item} className="flex items-start gap-1.5">
              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>{item}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
