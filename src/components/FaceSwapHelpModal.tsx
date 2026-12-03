import React, { useState } from 'react';
import { X, CheckCircle2, AlertTriangle, Video, Camera, Sparkles, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';

interface FaceSwapHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const FaceSwapHelpModal: React.FC<FaceSwapHelpModalProps> = ({ isOpen, onClose }) => {
  const { faceSwapTutorialVideo } = useApp();
  const [lang, setLang] = useState<'hi' | 'en'>('hi');

  if (!isOpen) return null;

  const isHi = lang === 'hi';
  const hasPublishedTutorial = Boolean(
    faceSwapTutorialVideo?.isPublished && faceSwapTutorialVideo?.videoUrl
  );

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={isHi ? 'Face Swap गाइड' : 'Face Swap How It Works'}
    >
      <div
        className={`relative w-full ${
          hasPublishedTutorial ? 'max-w-5xl' : 'max-w-3xl'
        } bg-[#0e0d13] border border-[#d4af37]/35 rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden`}
      >
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-6 border-b border-white/10 bg-[#14121b] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
              {isHi ? 'Face Swap कैसे काम करता है?' : 'How Face Swap Works'}
            </h2>
            <p className="text-[11px] sm:text-xs text-stone-400">
              {isHi
                ? 'बेहतर वीडियो रिजल्ट के लिए 3 आसान कदम'
                : '3 simple steps for cleaner, natural face swap video results'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Hindi / English Toggle */}
            <div className="flex items-center p-1 rounded-xl bg-black/60 border border-white/15">
              <button
                type="button"
                onClick={() => setLang('hi')}
                className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  isHi ? 'bg-[#d4af37] text-stone-950' : 'text-stone-300 hover:text-white'
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  !isHi ? 'bg-[#d4af37] text-stone-950' : 'text-stone-300 hover:text-white'
                }`}
              >
                English
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close help"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-stone-200 hover:text-white border border-white/10 cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Independent Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className={hasPublishedTutorial ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start' : ''}>
            {hasPublishedTutorial && faceSwapTutorialVideo?.videoUrl && (
              <section className="lg:col-span-5 p-4 rounded-2xl bg-[#15141c] border border-[#d4af37]/35 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-[#d4af37]/20 border border-[#d4af37]/40 text-[#f5d77f] flex items-center justify-center shrink-0">
                      <Video className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-sm font-extrabold text-white truncate">
                        {faceSwapTutorialVideo.title || (isHi ? 'Create Own ट्यूटोरियल वीडियो' : 'Create Own Tutorial Video')}
                      </h3>
                      <span className="text-[10px] text-amber-300/90 font-semibold block">
                        {isHi ? 'देखकर सीखें · Play दबाएँ' : 'Tap Play to Watch'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="relative rounded-xl overflow-hidden bg-black border border-white/10 aspect-[9/14] max-h-[420px] w-full flex items-center justify-center">
                  <video
                    src={faceSwapTutorialVideo.videoUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full h-full object-contain"
                  />
                </div>

                <p className="text-[11px] text-stone-300 leading-relaxed">
                  {isHi
                    ? 'अपना वीडियो और 4–5 अलग एंगल की साफ फोटो कैसे चुनें — इस छोटे वीडियो में देखें।'
                    : 'Watch how to select your own source video and 4–5 clear multi-angle face photos.'}
                </p>
              </section>
            )}

            <div className={`${hasPublishedTutorial ? 'lg:col-span-7' : ''} space-y-5`}>
              {/* STEP 1: Choose or Upload Video */}
              <section className="p-4 rounded-2xl bg-[#15141c] border border-white/10 space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full bg-[#d4af37] text-stone-950 font-black text-xs flex items-center justify-center shrink-0">
                1
              </span>
              <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <Video className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{isHi ? 'वीडियो चुनें — अपना अपलोड करें या Preset लें' : 'Step 1: Upload Your Video or Pick a Preset Scene'}</span>
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <p className="text-xs sm:text-[13px] text-stone-300 leading-relaxed">
                {isHi
                  ? 'आप "Upload Video" से अपनी खुद की MP4/MOV रील डाल सकते हैं, या "Preset Scene" से तैयार ट्रेंडिंग सीन चुन सकते हैं। वीडियो की ओरिजिनल मूवमेंट, डांस, कैमरा एंगल और लाइटिंग वैसी ही रहती है।'
                  : 'Upload your own MP4/MOV clip using "Upload Video", or select any ready scene under "Preset Scene". Original body motion, camera framing, and lighting stay intact.'}
              </p>

              {/* Local Inline SVG Diagram: Upload vs Preset */}
              <div className="p-3 rounded-xl bg-black/50 border border-white/10">
                <svg viewBox="0 0 280 96" className="w-full h-auto" aria-hidden="true">
                  <rect x="6" y="10" width="110" height="76" rx="10" fill="#1c1926" stroke="#d4af37" strokeWidth="1.5" />
                  <polygon points="52,36 74,48 52,60" fill="#d4af37" />
                  <text x="61" y="76" textAnchor="middle" fill="#e7e5e4" fontSize="10" fontWeight="700">
                    {isHi ? 'अपना वीडियो' : 'Your Video'}
                  </text>

                  <text x="140" y="52" textAnchor="middle" fill="#a8a29e" fontSize="11" fontWeight="700">
                    {isHi ? 'या' : 'OR'}
                  </text>

                  <rect x="164" y="10" width="110" height="76" rx="10" fill="#1c1926" stroke="#fbbf24" strokeOpacity="0.6" strokeWidth="1.5" />
                  <rect x="180" y="22" width="32" height="38" rx="5" fill="#292536" stroke="#fbbf24" strokeWidth="1" />
                  <rect x="224" y="22" width="32" height="38" rx="5" fill="#292536" stroke="#a8a29e" strokeWidth="1" />
                  <text x="219" y="76" textAnchor="middle" fill="#fde68a" fontSize="10" fontWeight="700">
                    {isHi ? 'Preset सीन' : 'Preset Scene'}
                  </text>
                </svg>
              </div>
            </div>
          </section>

          {/* STEP 2: 4-5 Multi-Angle Photos of Same Person */}
          <section className="p-4 rounded-2xl bg-[#15141c] border border-[#d4af37]/30 space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full bg-[#d4af37] text-stone-950 font-black text-xs flex items-center justify-center shrink-0">
                2
              </span>
              <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <Camera className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{isHi ? 'एक ही व्यक्ति की 4–5 साफ फोटो (अलग-अलग एंगल)' : 'Step 2: Upload 4–5 Clear Multi-Angle Photos of the Same Person'}</span>
              </h3>
            </div>

            <p className="text-xs sm:text-[13px] text-amber-200/95 leading-relaxed">
              {isHi
                ? 'एक ही व्यक्ति की 4–5 साफ तस्वीरें दें — सामने से (Front), बाईं ओर से (Left), दाईं ओर से (Right) और 3/4 Angle से। अलग-अलग चेहरे की फोटो न मिलाएं।'
                : 'Upload 4–5 clear photos of the SAME person: Front, Left, Right and 3/4 Angle. Do not mix photos of different people.'}
            </p>

            {/* Local Inline SVG Multi-Angle Diagram */}
            <div className="p-3 rounded-xl bg-black/50 border border-white/10">
              <svg viewBox="0 0 360 100" className="w-full h-auto" aria-hidden="true">
                {[
                  { x: 12, label: isHi ? 'सामने (Front)' : 'Front', eyeOffset: 0 },
                  { x: 98, label: isHi ? 'बायाँ (Left)' : 'Left Side', eyeOffset: -5 },
                  { x: 184, label: isHi ? 'दायाँ (Right)' : 'Right Side', eyeOffset: 5 },
                  { x: 270, label: '3/4 Angle', eyeOffset: 3 }
                ].map((item, idx) => (
                  <g key={idx} transform={`translate(${item.x}, 8)`}>
                    <rect width="74" height="82" rx="10" fill="#181622" stroke="#d4af37" strokeOpacity="0.65" strokeWidth="1.2" />
                    <circle cx="37" cy="30" r="14" fill="#2e293d" stroke="#f5d77f" strokeWidth="1.2" />
                    <circle cx={32 + item.eyeOffset} cy="28" r="1.8" fill="#fde68a" />
                    <circle cx={42 + item.eyeOffset} cy="28" r="1.8" fill="#fde68a" />
                    <path d={`M ${32 + item.eyeOffset} 36 Q ${37 + item.eyeOffset} 39 ${42 + item.eyeOffset} 36`} stroke="#fde68a" strokeWidth="1.2" fill="none" />
                    <path d="M21 56 C21 47, 53 47, 53 56" fill="#2e293d" />
                    <text x="37" y="73" textAnchor="middle" fill="#e7e5e4" fontSize="9" fontWeight="700">
                      {item.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>

            {/* Good vs Avoid Checklist */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/30 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{isHi ? 'अच्छी फोटो (क्या करें)' : 'Best Photos (Do)'}</span>
                </div>
                <ul className="text-[11px] text-stone-300 space-y-1 list-disc list-inside">
                  <li>{isHi ? 'साफ रोशनी और सीधा दिखता चेहरा' : 'Bright, even lighting with clear facial features'}</li>
                  <li>{isHi ? 'हर फोटो में केवल वही एक व्यक्ति' : 'Only the same single person in every photo'}</li>
                  <li>{isHi ? 'बिना फिल्टर के सामान्य हाव-भाव' : 'Natural expressions without heavy filters'}</li>
                </ul>
              </div>

              <div className="p-3 rounded-xl bg-rose-950/25 border border-rose-500/30 space-y-1.5">
                <div className="flex items-center gap-1.5 text-xs font-bold text-rose-300">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{isHi ? 'इनसे बचें (न करें)' : 'Avoid These (Don’t)'}</span>
                </div>
                <ul className="text-[11px] text-stone-300 space-y-1 list-disc list-inside">
                  <li>{isHi ? 'काला चश्मा, मास्क या ढका हुआ चेहरा' : 'Sunglasses, masks, hands or hair covering face'}</li>
                  <li>{isHi ? 'धुंधली, बहुत अंधेरी या ग्रुप फोटो' : 'Blurry, dark, or group photos with multiple faces'}</li>
                  <li>{isHi ? 'अलग-अलग लोगों की मिक्स फोटो' : 'Mixing photos of different people together'}</li>
                </ul>
              </div>
            </div>
          </section>

          {/* STEP 3: Generate & Credit Protection */}
          <section className="p-4 rounded-2xl bg-[#15141c] border border-white/10 space-y-2">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full bg-[#d4af37] text-stone-950 font-black text-xs flex items-center justify-center shrink-0">
                3
              </span>
              <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{isHi ? 'वीडियो बनाएं और सुरक्षित डाउनलोड करें' : 'Step 3: Generate & Save Your Video'}</span>
              </h3>
            </div>
            <p className="text-xs sm:text-[13px] text-stone-300 leading-relaxed">
              {isHi
                ? 'चाहें तो अतिरिक्त निर्देश लिखें और "Generate Face Video" दबाएं। तैयार वीडियो सीधे "My Creations" में सेव होगा।'
                : 'Optionally add styling notes and tap "Generate Face Video". Your finished video saves straight to My Creations.'}
            </p>
              <div className="flex items-center gap-2 text-[11px] text-emerald-300 pt-1">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {isHi
                    ? 'यदि किसी तकनीकी कारण से वीडियो नहीं बनता है, तो आपके 100% क्रेडिट ऑटोमेटिक वापस हो जाते हैं।'
                    : 'If generation fails for any reason, 100% of credits are automatically refunded.'}
                </span>
              </div>
            </section>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-6 border-t border-white/10 bg-[#14121b] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#f5d77f] to-[#d4af37] text-stone-950 font-black text-xs sm:text-sm cursor-pointer hover:brightness-105 active:scale-95 transition-all"
          >
            {isHi ? 'समझ गया / शुरू करें' : 'Got It'}
          </button>
        </div>
      </div>
    </div>
  );
};
