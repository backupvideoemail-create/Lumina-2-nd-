import React, { useState, useRef } from 'react';
import {
  ArrowLeft,
  Camera,
  Mic,
  Video,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Info
} from 'lucide-react';
import { AiAvatarProfile } from '../../types';

interface CreateAvatarScreenProps {
  onBack: () => void;
  onSaveAvatar: (avatar: AiAvatarProfile, goToSpeakScript: boolean) => void;
}

export const CreateAvatarScreen: React.FC<CreateAvatarScreenProps> = ({
  onBack,
  onSaveAvatar
}) => {
  const [name, setName] = useState('My Studio Avatar');
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string>('');
  const [voiceSampleName, setVoiceSampleName] = useState<string>('');
  const [voiceSamplePreviewUrl, setVoiceSamplePreviewUrl] = useState<string>('');
  const [videoClipName, setVideoClipName] = useState<string>('');
  const [videoClipPreviewUrl, setVideoClipPreviewUrl] = useState<string>('');

  // Strictly separate consents: Photo/Likeness vs Voice-Cloning
  const [photoConsentAccepted, setPhotoConsentAccepted] = useState(false);
  const [voiceConsentAccepted, setVoiceConsentAccepted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const voiceInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    const url = URL.createObjectURL(file);
    setPhotoPreviewUrl(url);
  };

  const handleVoiceSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    const url = URL.createObjectURL(file);
    setVoiceSampleName(file.name);
    setVoiceSamplePreviewUrl(url);
  };

  const handleVideoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    const url = URL.createObjectURL(file);
    setVideoClipName(file.name);
    setVideoClipPreviewUrl(url);
  };

  const validateAndSave = (goToSpeakScript: boolean) => {
    if (!photoPreviewUrl) {
      setFormError('Please upload a clear portrait photo first (Required Photo).');
      return;
    }
    if (!photoConsentAccepted) {
      setFormError('Please accept the Photo / Likeness Consent checkbox to continue.');
      return;
    }
    if (voiceSamplePreviewUrl && !voiceConsentAccepted) {
      setFormError('You added a voice reference. Please also accept the separate Voice-Cloning Consent checkbox.');
      return;
    }

    const newAvatar: AiAvatarProfile = {
      id: `avatar_local_${Date.now()}`,
      name: name.trim() || 'My Studio Avatar',
      photoPreviewUrl,
      voiceSampleName: voiceSampleName || undefined,
      voiceSamplePreviewUrl: voiceSamplePreviewUrl || undefined,
      videoClipName: videoClipName || undefined,
      videoClipPreviewUrl: videoClipPreviewUrl || undefined,
      photoConsentAccepted,
      voiceConsentAccepted: Boolean(voiceSamplePreviewUrl && voiceConsentAccepted),
      createdAt: new Date().toISOString(),
      isLocalDemo: true
    };
    onSaveAvatar(newAvatar, goToSpeakScript);
  };

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Back to AI Avatar Studio"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold font-display text-white truncate">
                Create My Avatar
              </h1>
              <p className="text-xs text-stone-400 truncate">
                App-saved profile (local Batch 1 preview · no cloud upload yet)
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 pt-5 space-y-5">
        {formError && (
          <div className="p-3.5 rounded-2xl bg-rose-950/60 border border-rose-500/45 text-xs text-rose-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* Avatar Profile Label */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/10 space-y-2">
          <label htmlFor="avatar-profile-name" className="block text-sm font-bold text-white">
            Avatar Profile Name
          </label>
          <input
            id="avatar-profile-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Nikhil Studio Portrait"
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#07080C] border border-white/15 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-[#d4af37]"
          />
        </section>

        {/* 1. REQUIRED PHOTO */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-[#d4af37]/35 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#d4af37]/15 border border-[#d4af37]/35 flex items-center justify-center text-[#f5d77f]">
                <Camera className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-white">
                  1. Portrait Photo (Required)
                </h2>
                <p className="text-xs text-stone-400">
                  Saved as an app profile only — not a provider-trained Digital Twin.
                </p>
              </div>
            </div>
          </div>

          <input
            ref={photoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handlePhotoSelect}
            className="hidden"
          />

          {photoPreviewUrl ? (
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 p-3 rounded-xl bg-[#07080C] border border-white/10">
              <img
                src={photoPreviewUrl}
                alt="Selected avatar portrait"
                className="w-24 h-24 rounded-xl object-cover border border-[#d4af37]/50 shrink-0"
              />
              <div className="space-y-2 flex-1">
                <p className="text-xs text-emerald-300 font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> Photo ready for local preview
                </p>
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
                >
                  Change Photo
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className="w-full min-h-[110px] rounded-2xl border border-dashed border-[#d4af37]/45 bg-[#20242F]/70 hover:bg-[#20242F] flex flex-col items-center justify-center gap-2 p-4 text-center cursor-pointer transition-colors"
            >
              <Camera className="w-6 h-6 text-[#f5d77f]" />
              <span className="text-sm font-bold text-white">Tap to Upload Clear Portrait Photo</span>
              <span className="text-xs text-stone-400">JPG, PNG, or WebP · Front-facing, even lighting</span>
            </button>
          )}
        </section>

        {/* 2. OPTIONAL ADD MY VOICE */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-purple-500/35 space-y-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-400/35 flex items-center justify-center text-pink-300 shrink-0">
              <Mic className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white">
                2. Add My Voice (Optional)
              </h2>
              <p className="text-xs text-stone-300 mt-0.5 leading-relaxed">
                Optional voice reference for Own Voice Script Generation. Saved privately and attached per speech request — no permanent provider voice ID is created.
              </p>
            </div>
          </div>

          <input
            ref={voiceInputRef}
            type="file"
            accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/*"
            onChange={handleVoiceSelect}
            className="hidden"
          />

          {voiceSamplePreviewUrl ? (
            <div className="p-3 rounded-xl bg-[#07080C] border border-purple-400/30 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-purple-200 truncate">
                  {voiceSampleName || 'Voice Reference Sample'}
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => voiceInputRef.current?.click()}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setVoiceSampleName('');
                      setVoiceSamplePreviewUrl('');
                      setVoiceConsentAccepted(false);
                    }}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/50 text-xs font-semibold text-rose-200 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>
              <audio controls src={voiceSamplePreviewUrl} className="w-full h-10" />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => voiceInputRef.current?.click()}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#1B1F29] hover:bg-[#232836] border border-purple-400/35 text-xs sm:text-sm font-bold text-purple-200 flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Mic className="w-4 h-4 text-pink-300" />
              <span>Add My Voice Reference (MP3 / WAV / M4A)</span>
            </button>
          )}

          <p className="text-[11px] text-stone-400 flex items-start gap-1.5">
            <Info className="w-3.5 h-3.5 text-purple-300 shrink-0 mt-0.5" />
            <span>
              Reference duration guidance is being verified against the exact OmniVoice schema (3–10s schema vs 6–30s tips).
            </span>
          </p>
        </section>

        {/* 3. OPTIONAL USE MY VIDEO CLIP */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-teal-500/35 space-y-3">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-500/15 border border-teal-400/35 flex items-center justify-center text-teal-300 shrink-0">
              <Video className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white">
                3. Use My Video Clip (Optional)
              </h2>
              <p className="text-xs text-stone-300 mt-0.5 leading-relaxed">
                Video Clip is a source for a specific supported video-generation job (silent source video + audio track route), NOT permanent Avatar training or a trained Digital Twin.
              </p>
            </div>
          </div>

          <input
            ref={videoInputRef}
            type="file"
            accept="video/mp4,video/quicktime,video/*"
            onChange={handleVideoSelect}
            className="hidden"
          />

          {videoClipPreviewUrl ? (
            <div className="p-3 rounded-xl bg-[#07080C] border border-teal-400/30 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-teal-200 truncate">
                  {videoClipName || 'Source Video Clip'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setVideoClipName('');
                    setVideoClipPreviewUrl('');
                  }}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/50 text-xs font-semibold text-rose-200 cursor-pointer"
                >
                  Remove
                </button>
              </div>
              <video controls muted playsInline src={videoClipPreviewUrl} className="w-full max-h-48 rounded-lg bg-black" />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#1B1F29] hover:bg-[#232836] border border-teal-400/35 text-xs sm:text-sm font-bold text-teal-200 flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Video className="w-4 h-4 text-teal-300" />
              <span>Attach Video Clip for Job Source (MP4 / MOV)</span>
            </button>
          )}
        </section>

        {/* 4. SEPARATE LIKENESS & VOICE-CLONING CONSENTS */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/15 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#d4af37]" />
            <h2 className="text-sm sm:text-base font-extrabold text-white">
              4. Separate Permissions &amp; Consents
            </h2>
          </div>

          {/* Photo / Likeness Consent */}
          <label className="flex items-start gap-3 p-3 rounded-xl bg-[#07080C] border border-white/10 cursor-pointer min-h-[44px]">
            <input
              type="checkbox"
              checked={photoConsentAccepted}
              onChange={(e) => {
                setPhotoConsentAccepted(e.target.checked);
                setFormError(null);
              }}
              className="mt-0.5 w-5 h-5 accent-[#d4af37] shrink-0 cursor-pointer"
            />
            <span className="text-xs text-stone-200 leading-relaxed">
              <strong className="text-white block mb-0.5">Photo &amp; Likeness Consent (Required)</strong>
              I confirm I own or have explicit permission to use this portrait photo (and optional video clip) to generate AI Avatar videos.
            </span>
          </label>

          {/* Voice-Cloning Consent (Strictly Separate) */}
          <label
            className={`flex items-start gap-3 p-3 rounded-xl bg-[#07080C] border cursor-pointer min-h-[44px] ${
              voiceSamplePreviewUrl ? 'border-purple-400/45' : 'border-white/10 opacity-75'
            }`}
          >
            <input
              type="checkbox"
              checked={voiceConsentAccepted}
              onChange={(e) => {
                setVoiceConsentAccepted(e.target.checked);
                setFormError(null);
              }}
              className="mt-0.5 w-5 h-5 accent-pink-500 shrink-0 cursor-pointer"
            />
            <span className="text-xs text-stone-200 leading-relaxed">
              <strong className="text-pink-200 block mb-0.5">
                Voice-Cloning Consent {voiceSamplePreviewUrl ? '(Required for My Voice)' : '(Optional unless Voice Added)'}
              </strong>
              I confirm this voice sample is my own voice or I hold explicit legal permission for AI speech synthesis, and I understand generated audio will be labeled AI-generated.
            </span>
          </label>
        </section>

        {/* Save Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={() => validateAndSave(false)}
            className="min-h-[48px] py-3 px-4 rounded-2xl bg-[#1B1F29] hover:bg-[#252A38] border border-white/15 text-sm font-bold text-white cursor-pointer transition-colors"
          >
            Save Avatar Profile
          </button>
          <button
            type="button"
            onClick={() => validateAndSave(true)}
            className="min-h-[48px] py-3 px-4 rounded-2xl gold-button text-sm font-extrabold cursor-pointer"
          >
            Save &amp; Speak My Script
          </button>
        </div>
      </div>
    </div>
  );
};
