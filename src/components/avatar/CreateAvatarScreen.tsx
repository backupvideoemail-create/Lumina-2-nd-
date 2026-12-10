import React, { useState, useRef, useEffect } from 'react';
import {
  ArrowLeft,
  Camera,
  Mic,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Info,
  RefreshCw
} from 'lucide-react';
import { AiAvatarProfile } from '../../types';
import { AuthorizedAvatarImage, AuthorizedAvatarAudio } from './AuthorizedAvatarMedia';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

interface CreateAvatarScreenProps {
  existingProfile?: AiAvatarProfile | null;
  activeCount: number;
  maxProfiles: number;
  isDemoMode: boolean;
  onBack: () => void;
  onCreateProfile: (payload: {
    name: string;
    photoBase64: string;
    photoConsentAccepted: boolean;
    voiceSampleBase64?: string;
    voiceSampleName?: string;
    voiceConsentAccepted?: boolean;
  }) => Promise<{ ok: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>;
  onUpdateProfile: (
    profileId: string,
    payload: {
      name?: string;
      photoBase64?: string;
      photoConsentAccepted?: boolean;
      voiceSampleBase64?: string;
      voiceSampleName?: string;
      voiceConsentAccepted?: boolean;
      removeVoiceSample?: boolean;
    }
  ) => Promise<{ ok: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>;
  onSaveDemoProfile: (profile: AiAvatarProfile, goToLipSync: boolean) => void;
  onSaved: (goToLipSync: boolean) => void;
}

export const CreateAvatarScreen: React.FC<CreateAvatarScreenProps> = ({
  existingProfile = null,
  activeCount,
  maxProfiles,
  isDemoMode,
  onBack,
  onCreateProfile,
  onUpdateProfile,
  onSaveDemoProfile,
  onSaved
}) => {
  const isEditing = Boolean(existingProfile);

  const [name, setName] = useState(existingProfile?.name || 'My Studio Avatar');
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string>(existingProfile?.photoPreviewUrl || '');
  const [newPhotoBase64, setNewPhotoBase64] = useState<string>('');
  const [photoReplaced, setPhotoReplaced] = useState(false);

  const [voiceSampleName, setVoiceSampleName] = useState<string>(existingProfile?.voiceSampleName || '');
  const [voiceSamplePreviewUrl, setVoiceSamplePreviewUrl] = useState<string>(
    existingProfile?.voiceSamplePreviewUrl || ''
  );
  const [newVoiceBase64, setNewVoiceBase64] = useState<string>('');
  const [voiceReplacedOrAdded, setVoiceReplacedOrAdded] = useState(false);
  const [voiceRemoved, setVoiceRemoved] = useState(false);

  // Strictly unchecked by default when consent is needed (initial setup or replacement)
  const [photoConsentAccepted, setPhotoConsentAccepted] = useState(false);
  const [voiceConsentAccepted, setVoiceConsentAccepted] = useState(false);

  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const voiceInputRef = useRef<HTMLInputElement>(null);
  const blobUrlsRef = useRef<{ photo?: string; voice?: string }>({});
  const submitInFlightRef = useRef(false);
  const atCreateLimit = !isEditing && activeCount >= maxProfiles;

  useEffect(() => {
    return () => {
      if (blobUrlsRef.current.photo) URL.revokeObjectURL(blobUrlsRef.current.photo);
      if (blobUrlsRef.current.voice) URL.revokeObjectURL(blobUrlsRef.current.voice);
    };
  }, []);

  const needsPhotoConsent = !isEditing || photoReplaced;
  const hasVoiceAttached = Boolean(voiceSamplePreviewUrl && !voiceRemoved);
  const needsVoiceConsent = hasVoiceAttached && (!isEditing || voiceReplacedOrAdded);

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setFormError(null);
    if (file.size > MAX_PHOTO_BYTES) {
      setFormError('Portrait photo must be 10 MB or smaller (JPG, PNG, or WebP).');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (!dataUrl.startsWith('data:image/')) {
        setFormError('Please select a valid JPG, PNG, or WebP portrait image.');
        return;
      }
      if (blobUrlsRef.current.photo) {
        URL.revokeObjectURL(blobUrlsRef.current.photo);
      }
      const localUrl = URL.createObjectURL(file);
      blobUrlsRef.current.photo = localUrl;
      setPhotoPreviewUrl(localUrl);
      setNewPhotoBase64(dataUrl);
      setPhotoReplaced(true);
      setPhotoConsentAccepted(false); // Fresh explicit consent required on new/replaced photo
    } catch {
      setFormError('Could not read the selected portrait photo.');
    }
  };

  const handleVoiceSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setFormError(null);
    if (file.size > MAX_AUDIO_BYTES) {
      setFormError('Voice sample must be 20 MB or smaller (MP3, WAV, M4A, AAC, OGG).');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (!dataUrl.startsWith('data:audio/')) {
        setFormError('Please select a valid MP3, WAV, M4A, AAC, or OGG voice sample.');
        return;
      }
      if (blobUrlsRef.current.voice) {
        URL.revokeObjectURL(blobUrlsRef.current.voice);
      }
      const localUrl = URL.createObjectURL(file);
      blobUrlsRef.current.voice = localUrl;
      setVoiceSampleName(file.name);
      setVoiceSamplePreviewUrl(localUrl);
      setNewVoiceBase64(dataUrl);
      setVoiceReplacedOrAdded(true);
      setVoiceRemoved(false);
      setVoiceConsentAccepted(false); // Fresh explicit consent required on new/replaced voice
    } catch {
      setFormError('Could not read the selected voice sample.');
    }
  };

  const handleRemoveVoice = () => {
    if (blobUrlsRef.current.voice) {
      URL.revokeObjectURL(blobUrlsRef.current.voice);
      blobUrlsRef.current.voice = undefined;
    }
    setVoiceSampleName('');
    setVoiceSamplePreviewUrl('');
    setNewVoiceBase64('');
    setVoiceReplacedOrAdded(false);
    setVoiceRemoved(Boolean(isEditing && existingProfile?.voiceSamplePreviewUrl));
    setVoiceConsentAccepted(false);
    setFormError(null);
  };

  const validateAndSave = async (goToLipSync: boolean) => {
    if (isSaving || submitInFlightRef.current) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError('Please enter a name for your Avatar Profile.');
      return;
    }
    if (atCreateLimit) {
      setFormError(`Maximum ${maxProfiles} active Avatar Profiles allowed. Please delete one first.`);
      return;
    }
    if (!photoPreviewUrl && !newPhotoBase64) {
      setFormError('Please upload a clear portrait photo first (Required Photo).');
      return;
    }
    if (needsPhotoConsent && !photoConsentAccepted) {
      setFormError('Please accept the Photo / Likeness Consent checkbox to continue.');
      return;
    }
    if (needsVoiceConsent && !voiceConsentAccepted) {
      setFormError('You attached an optional voice sample. Please also accept Voice Cloning Consent.');
      return;
    }

    setFormError(null);

    if (isDemoMode) {
      const demoAvatar: AiAvatarProfile = {
        id: existingProfile?.id || `avatar_local_${Date.now()}`,
        name: cleanName,
        photoPreviewUrl,
        voiceSampleName: hasVoiceAttached ? voiceSampleName || 'Voice Reference' : undefined,
        voiceSamplePreviewUrl: hasVoiceAttached ? voiceSamplePreviewUrl : undefined,
        photoConsentAccepted: isEditing && !photoReplaced ? Boolean(existingProfile?.photoConsentAccepted) : photoConsentAccepted,
        voiceConsentAccepted: hasVoiceAttached
          ? isEditing && !voiceReplacedOrAdded
            ? Boolean(existingProfile?.voiceConsentAccepted)
            : voiceConsentAccepted
          : false,
        createdAt: existingProfile?.createdAt || new Date().toISOString(),
        isLocalDemo: true
      };
      onSaveDemoProfile(demoAvatar, goToLipSync);
      return;
    }

    submitInFlightRef.current = true;
    setIsSaving(true);
    try {
      if (isEditing && existingProfile) {
        const res = await onUpdateProfile(existingProfile.id, {
          name: cleanName,
          ...(photoReplaced && newPhotoBase64
            ? { photoBase64: newPhotoBase64, photoConsentAccepted: true }
            : {}),
          ...(voiceRemoved
            ? { removeVoiceSample: true }
            : voiceReplacedOrAdded && newVoiceBase64
            ? {
                voiceSampleBase64: newVoiceBase64,
                voiceSampleName: voiceSampleName || 'Voice Reference',
                voiceConsentAccepted: true
              }
            : {})
        });
        if (!res.ok) {
          setFormError(res.error || 'Could not update Avatar Profile.');
          return;
        }
        onSaved(goToLipSync);
      } else {
        const res = await onCreateProfile({
          name: cleanName,
          photoBase64: newPhotoBase64,
          photoConsentAccepted: true,
          ...(newVoiceBase64
            ? {
                voiceSampleBase64: newVoiceBase64,
                voiceSampleName: voiceSampleName || 'Voice Reference',
                voiceConsentAccepted: true
              }
            : {})
        });
        if (!res.ok) {
          setFormError(res.error || 'Could not save Avatar Profile.');
          return;
        }
        onSaved(goToLipSync);
      }
    } finally {
      submitInFlightRef.current = false;
      setIsSaving(false);
    }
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
                {isEditing ? 'Edit Avatar Profile' : 'Create My Avatar'}
              </h1>
              <p className="text-xs text-stone-400 truncate">
                {isDemoMode
                  ? 'Demo preview mode (not uploaded to cloud)'
                  : `Saved privately to your account (${Math.min(activeCount, maxProfiles)} / ${maxProfiles} slots)`}
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 pt-5 space-y-5">
        {atCreateLimit && (
          <div className="p-3.5 rounded-2xl bg-amber-950/50 border border-amber-400/45 text-xs text-amber-200 flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              Maximum {maxProfiles} active Avatar Profiles reached. Delete one existing profile before creating a new one.
            </span>
          </div>
        )}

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
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Nikhil Studio Portrait"
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#07080C] border border-white/15 text-sm text-white placeholder-stone-500 focus:outline-none focus:border-[#d4af37]"
          />
        </section>

        {/* 1. REQUIRED PHOTO */}
        <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-[#d4af37]/35 space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#d4af37]/15 border border-[#d4af37]/35 flex items-center justify-center text-[#f5d77f]">
              <Camera className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white">
                1. Portrait Photo (Required)
              </h2>
              <p className="text-xs text-stone-400">
                Saved privately in your account — not a provider-trained Digital Twin.
              </p>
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
              <AuthorizedAvatarImage
                src={photoPreviewUrl}
                alt="Selected avatar portrait"
                className="w-24 h-24 rounded-xl object-cover border border-[#d4af37]/50 shrink-0"
              />
              <div className="space-y-2 flex-1">
                <p className="text-xs text-emerald-300 font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  {photoReplaced
                    ? 'New portrait photo ready to upload'
                    : isEditing
                    ? 'Saved portrait active (consent already recorded)'
                    : 'Portrait photo ready'}
                </p>
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
                >
                  {isEditing ? 'Replace Photo' : 'Change Photo'}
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
              <span className="text-xs text-stone-400">JPG, PNG, or WebP · Max 10 MB · Front-facing, even lighting</span>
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
                Optional private Voice Sample saved on your profile for future Speak My Script mode. Not required for Lip-Sync with My Audio.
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

          {hasVoiceAttached ? (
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
                    onClick={handleRemoveVoice}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-rose-950/50 hover:bg-rose-900/50 text-xs font-semibold text-rose-200 cursor-pointer"
                  >
                    Remove
                  </button>
                </div>
              </div>
              <AuthorizedAvatarAudio src={voiceSamplePreviewUrl} />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => voiceInputRef.current?.click()}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-[#1B1F29] hover:bg-[#232836] border border-purple-400/35 text-xs sm:text-sm font-bold text-purple-200 flex items-center justify-center gap-2 cursor-pointer transition-colors"
            >
              <Mic className="w-4 h-4 text-pink-300" />
              <span>Add Optional Voice Sample (MP3 / WAV / M4A)</span>
            </button>
          )}

          <p className="text-[11px] text-stone-400 flex items-start gap-1.5">
            <Info className="w-3.5 h-3.5 text-purple-300 shrink-0 mt-0.5" />
            <span>
              Voice samples stay private to your account and are never used until Speak My Script is approved and enabled.
            </span>
          </p>
        </section>

        {/* 3. ONE-TIME EXPLICIT CONSENTS (Shown ONLY on initial creation or when media is replaced) */}
        {(needsPhotoConsent || needsVoiceConsent) ? (
          <section className="p-4 sm:p-5 rounded-2xl bg-[#12151D] border border-white/15 space-y-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-[#d4af37]" />
              <h2 className="text-sm sm:text-base font-extrabold text-white">
                3. One-Time Profile Consent
              </h2>
            </div>

            {/* A. Photo / Likeness Consent */}
            {needsPhotoConsent && (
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
                  <strong className="text-white block mb-0.5">
                    Photo / Likeness Consent (Required)
                  </strong>
                  I confirm that this photo is my own or I have permission from the depicted person to use their likeness for AI Avatar processing.
                </span>
              </label>
            )}

            {/* B. Voice Cloning Consent (Shown separately and ONLY when an optional Voice Sample is attached) */}
            {needsVoiceConsent && (
              <label className="flex items-start gap-3 p-3 rounded-xl bg-[#07080C] border border-purple-400/45 cursor-pointer min-h-[44px]">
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
                    Voice Cloning Consent (Required for Voice Sample)
                  </strong>
                  I confirm that this voice sample is my own voice or I hold explicit permission from the speaker for AI voice processing.
                </span>
              </label>
            )}
          </section>
        ) : (
          <section className="p-3.5 rounded-2xl bg-emerald-950/25 border border-emerald-500/30 flex items-center gap-2.5 text-xs text-emerald-200">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              Active one-time consent is already recorded for your saved media. Renaming does not require re-confirming consent.
            </span>
          </section>
        )}

        {/* Save Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            disabled={isSaving || atCreateLimit}
            onClick={() => validateAndSave(false)}
            className="min-h-[48px] py-3 px-4 rounded-2xl bg-[#1B1F29] hover:bg-[#252A38] border border-white/15 text-sm font-bold text-white cursor-pointer transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
          >
            {isSaving && <RefreshCw className="w-4 h-4 animate-spin" />}
            <span>{isEditing ? 'Save Changes' : 'Save Avatar Profile'}</span>
          </button>
          <button
            type="button"
            disabled={isSaving || atCreateLimit}
            onClick={() => validateAndSave(true)}
            className="min-h-[48px] py-3 px-4 rounded-2xl gold-button text-sm font-extrabold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
          >
            {isSaving && <RefreshCw className="w-4 h-4 animate-spin" />}
            <span>{isEditing ? 'Save & Open Lip-Sync' : 'Save & Open Lip-Sync'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
