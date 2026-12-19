import React from 'react';
import { Check, X } from 'lucide-react';

interface AvatarPhotoGuideVisualProps {
  mode: 'face' | 'body';
}

export const AvatarPhotoGuideVisual: React.FC<AvatarPhotoGuideVisualProps> = ({ mode }) => {
  const isFace = mode === 'face';

  const goodItems = isFace
    ? ['साफ़ और सीधी फ़ेस फ़ोटो (front-facing)', 'अच्छी रोशनी, बिना धूप के चश्मे या मास्क के', 'चेहरा फ़्रेम के बीच में साफ़ दिखाई दे']
    : ['सिर से पैरों तक साफ़ फ़ुल-बॉडी फ़ोटो', 'सामान्य सीधी मुद्रा (natural standing pose)', 'अच्छी रोशनी में एक ही व्यक्ति की फ़ोटो'];

  const avoidItems = isFace
    ? ['धुंधली, दूर से या साइड एंगल से ली गई फ़ोटो', 'हाथ, बाल या फ़िल्टर से ढका हुआ चेहरा']
    : ['ग्रुप फ़ोटो या क्रॉप की गई फ़ोटो', 'फ़ुल-बॉडी फ़ोटो केवल लुक मैच करने के लिए गाइड है'];

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0D1017] p-3.5 text-xs text-stone-200">
      <div className="flex items-start gap-3">
        <div
          className="relative h-24 w-20 shrink-0 overflow-hidden rounded-xl border border-[#f5d77f]/35 bg-[#07080C]"
          aria-hidden="true"
        >
          {isFace ? (
            <svg viewBox="0 0 80 96" className="h-full w-full">
              <defs>
                <linearGradient id="faceGuideGlow" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f5d77f" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0.12" />
                </linearGradient>
              </defs>
              <rect x="0" y="0" width="80" height="96" fill="url(#faceGuideGlow)" />
              <ellipse cx="40" cy="40" rx="18" ry="22" fill="none" stroke="#f5d77f" strokeWidth="1.8" strokeDasharray="4 3" />
              <circle cx="33" cy="36" r="2.2" fill="#f5d77f" opacity="0.85" />
              <circle cx="47" cy="36" r="2.2" fill="#f5d77f" opacity="0.85" />
              <path d="M33 48 Q40 53 47 48" fill="none" stroke="#f5d77f" strokeWidth="1.8" strokeLinecap="round" opacity="0.9" />
              <path d="M18 88 C20 68 60 68 62 88" fill="none" stroke="#d8b4fe" strokeWidth="1.6" opacity="0.65" />
              <g className="animate-pulse motion-reduce:animate-none">
                <path d="M14 22 L14 14 L22 14" fill="none" stroke="#34d399" strokeWidth="2.2" strokeLinecap="round" />
                <path d="M66 22 L66 14 L58 14" fill="none" stroke="#34d399" strokeWidth="2.2" strokeLinecap="round" />
                <path d="M14 66 L14 74 L22 74" fill="none" stroke="#34d399" strokeWidth="2.2" strokeLinecap="round" />
                <path d="M66 66 L66 74 L58 74" fill="none" stroke="#34d399" strokeWidth="2.2" strokeLinecap="round" />
              </g>
            </svg>
          ) : (
            <svg viewBox="0 0 80 96" className="h-full w-full">
              <defs>
                <linearGradient id="bodyGuideGlow" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#a855f7" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#f5d77f" stopOpacity="0.12" />
                </linearGradient>
              </defs>
              <rect x="0" y="0" width="80" height="96" fill="url(#bodyGuideGlow)" />
              <circle cx="40" cy="18" r="8" fill="none" stroke="#f5d77f" strokeWidth="1.8" />
              <path d="M29 31 C29 27 51 27 51 31 L54 54 L47 54 L45 84 L41 84 L40 58 L39 84 L35 84 L33 54 L26 54 Z" fill="none" stroke="#f5d77f" strokeWidth="1.6" strokeLinejoin="round" />
              <line x1="18" y1="10" x2="62" y2="10" stroke="#34d399" strokeWidth="1.4" strokeDasharray="3 3" opacity="0.8" />
              <line x1="18" y1="86" x2="62" y2="86" stroke="#34d399" strokeWidth="1.4" strokeDasharray="3 3" opacity="0.8" />
              <g className="animate-pulse motion-reduce:animate-none">
                <line x1="14" y1="48" x2="66" y2="48" stroke="#c084fc" strokeWidth="1.5" opacity="0.65" />
              </g>
            </svg>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-bold text-white">
            {isFace ? 'Clear Face Photo Guide (चेहरे की फ़ोटो)' : 'Full Body Guide (पूरे शरीर की फ़ोटो)'}
          </p>
          <ul className="space-y-1 text-[11.5px] leading-snug text-stone-300">
            {goodItems.map((item) => (
              <li key={item} className="flex items-start gap-1.5">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
            {avoidItems.map((item) => (
              <li key={item} className="flex items-start gap-1.5 text-stone-400">
                <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};
