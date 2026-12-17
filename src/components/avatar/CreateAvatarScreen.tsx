import React, { useState, useRef, useEffect } from 'react';
import {
  Camera,
  ChevronRight,
  Image as ImageIcon,
  Mic,
  ShieldCheck,
  AlertCircle,
  Check,
  Pencil,
  RefreshCw,
  Upload
} from 'lucide-react';
import { AiAvatarProfile } from '../../types';
import { AuthorizedAvatarImage, AuthorizedAvatarAudio } from './AuthorizedAvatarMedia';
import { AvatarAudioRecorderCard } from './AvatarAudioRecorderCard';
import { AvatarFrontCameraModal } from './AvatarFrontCameraModal';
import {
  ConvertedRecordedAudio,
  requestFrontCameraStream,
  stopMediaStream
} from './avatarMediaCapture';
import {
  AvatarPageHeader,
  AvatarScreenShell,
  FOCUS,
  FRAME,
  GOLD_CTA,
  GOLD_OFF,
  IconTile,
  INNER,
  PermissionRow
} from './avatarUi';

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

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [voiceRecorderOpen, setVoiceRecorderOpen] = useState(false);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const voiceInputRef = useRef<HTMLInputElement>(null);
  const blobUrlsRef = useRef<{ photo?: string; voice?: string }>({});
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const submitInFlightRef = useRef(false);
  const atCreateLimit = !isEditing && activeCount >= maxProfiles;

  useEffect(() => {
    return () => {
      if (blobUrlsRef.current.photo) URL.revokeObjectURL(blobUrlsRef.current.photo);
      if (blobUrlsRef.current.voice) URL.revokeObjectURL(blobUrlsRef.current.voice);
      stopMediaStream(cameraStreamRef.current);
      cameraStreamRef.current = null;
    };
  }, []);

  const needsPhotoConsent = !isEditing || photoReplaced;
  const hasVoiceAttached = Boolean(voiceSamplePreviewUrl && !voiceRemoved);
  const needsVoiceConsent = hasVoiceAttached && (!isEditing || voiceReplacedOrAdded);

  const hasPhoto = Boolean(photoPreviewUrl || newPhotoBase64);
  const canSave =
    !atCreateLimit &&
    Boolean(name.trim()) &&
    hasPhoto &&
    (!needsPhotoConsent || photoConsentAccepted) &&
    (!needsVoiceConsent || voiceConsentAccepted);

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
      setVoiceRecorderOpen(false);
    } catch {
      setFormError('Could not read the selected voice sample.');
    }
  };

  const handleCloseFrontCamera = () => {
    stopMediaStream(cameraStreamRef.current);
    cameraStreamRef.current = null;
    setCameraStream(null);
    setCameraError(null);
    setIsStartingCamera(false);
    setCameraOpen(false);
  };

  // Requested ONLY on explicit Take Photo / Retake / Retry click (never on screen mount)
  const handleTakePhotoClick = async () => {
    setFormError(null);
    setCameraError(null);
    stopMediaStream(cameraStreamRef.current);
    cameraStreamRef.current = null;
    setCameraStream(null);
    setCameraOpen(true);
    setIsStartingCamera(true);
    try {
      const stream = await requestFrontCameraStream();
      cameraStreamRef.current = stream;
      setCameraStream(stream);
    } catch (err: unknown) {
      const domName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: string }).name) : '';
      if (domName === 'NotAllowedError' || domName === 'PermissionDeniedError') {
        setCameraError('Camera permission was denied. Please allow camera access and tap Retry Camera, or choose a photo from Gallery.');
      } else if (domName === 'NotFoundError' || domName === 'DevicesNotFoundError') {
        setCameraError('No front camera found on this device. Please choose a photo from your Gallery.');
      } else {
        setCameraError(err instanceof Error ? err.message : 'Unable to start front camera. Please retry or use Gallery.');
      }
    } finally {
      setIsStartingCamera(false);
    }
  };

  const handleUseCameraPhoto = (capture: { blob: Blob; dataUrl: string }) => {
    if (blobUrlsRef.current.photo) {
      URL.revokeObjectURL(blobUrlsRef.current.photo);
    }
    const localUrl = URL.createObjectURL(capture.blob);
    blobUrlsRef.current.photo = localUrl;
    setPhotoPreviewUrl(localUrl);
    setNewPhotoBase64(capture.dataUrl);
    setPhotoReplaced(true);
    setPhotoConsentAccepted(false); // Fresh explicit consent required on camera photo capture
    setFormError(null);
    handleCloseFrontCamera();
  };

  const handleUseRecordedVoice = (recording: ConvertedRecordedAudio) => {
    if (blobUrlsRef.current.voice) {
      URL.revokeObjectURL(blobUrlsRef.current.voice);
    }
    const localUrl = URL.createObjectURL(recording.blob);
    blobUrlsRef.current.voice = localUrl;
    setVoiceSampleName(recording.fileName);
    setVoiceSamplePreviewUrl(localUrl);
    setNewVoiceBase64(recording.dataUrl);
    setVoiceReplacedOrAdded(true);
    setVoiceRemoved(false);
    setVoiceConsentAccepted(false); // Fresh explicit voice consent required on new/re-recorded sample
    setVoiceRecorderOpen(false);
    setFormError(null);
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
    setVoiceRecorderOpen(false);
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
    <AvatarScreenShell>
      <AvatarPageHeader onBack={onBack} backLabel="Back to AI Avatar Studio">
        {isEditing ? 'Edit Avatar Profile' : 'Create My Avatar'}
      </AvatarPageHeader>

      <div className="mb-3 flex justify-center">
        <span className="rounded-full border border-violet-300/40 bg-gradient-to-b from-[#6d28d9] to-[#4c1d95] px-4 py-1.5 text-sm font-bold text-white shadow-[0_0_18px_-4px_rgba(139,92,246,0.9)]">
          {hasPhoto ? 'Step 2 of 2 · Review & Save' : 'Step 1 of 2 · Add Your Photo'}
        </span>
      </div>

      {atCreateLimit && (
        <div role="alert" className="mb-3 flex items-center gap-2.5 rounded-2xl border border-amber-400/45 bg-amber-950/50 p-3.5 text-xs text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          <span>Maximum {maxProfiles} Avatar Profiles reached. Delete one before creating a new one.</span>
        </div>
      )}

      {formError && (
        <div role="alert" className="mb-3 flex items-center gap-2.5 rounded-2xl border border-rose-500/45 bg-rose-950/60 p-3.5 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
          <span>{formError}</span>
        </div>
      )}

      <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoSelect} className="hidden" />
      <input
        ref={voiceInputRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/*"
        onChange={handleVoiceSelect}
        className="hidden"
      />

      {/* Photo */}
      <div className={FRAME}>
        <div className="relative aspect-[5/4] overflow-hidden rounded-[14.5px] bg-[#14101f]">
          {hasPhoto ? (
            <>
              <AuthorizedAvatarImage src={photoPreviewUrl} alt="Selected avatar portrait" className="absolute inset-0 h-full w-full object-cover" />
              <span
                aria-hidden="true"
                className="absolute bottom-0 right-0 h-24 w-24 bg-[radial-gradient(circle_at_bottom_right,rgba(10,8,20,0.97)_35%,transparent_72%)]"
              />
              <button
                type="button"
                aria-label={isEditing ? 'Replace photo' : 'Change photo'}
                onClick={() => photoInputRef.current?.click()}
                className={`absolute bottom-2.5 right-2.5 flex h-12 w-12 cursor-pointer items-center justify-center rounded-xl border border-white/30 bg-black/70 text-white ${FOCUS}`}
              >
                <ImageIcon className="h-6 w-6" aria-hidden="true" />
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => photoInputRef.current?.click()}
              className={`absolute inset-2 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#d4af37]/50 bg-[#20242F]/60 px-3 text-center ${FOCUS}`}
            >
              <ImageIcon className="h-10 w-10 text-[#f5d77f]" aria-hidden="true" />
              <span className="text-base font-bold text-white">Add a clear portrait photo</span>
              <span className="text-xs text-stone-300">Required · JPG, PNG or WebP · up to 10 MB</span>
            </button>
          )}
        </div>
      </div>
      {hasPhoto && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          {photoReplaced ? 'New photo ready to save' : isEditing ? 'Saved photo active (permission already recorded)' : 'Photo ready'}
        </p>
      )}

      {/* Name (required by the existing save flow) */}
      <label className="mt-3 flex min-h-12 cursor-text items-center gap-2 rounded-xl border border-white/15 bg-[#0c0b14] px-3">
        <span className="shrink-0 text-xs font-semibold text-stone-400">Profile name</span>
        <input
          id="avatar-profile-name"
          type="text"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., My Avatar"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-right text-sm font-semibold text-white placeholder-stone-500 outline-none"
        />
        <Pencil className="h-4 w-4 shrink-0 text-stone-400" aria-hidden="true" />
      </label>

      <h2 className="mb-1 mt-4 font-display text-xl font-extrabold text-white">Photo Tips</h2>
      <ul className="space-y-1.5">
        {['Face clearly visible', 'One person only', 'Good lighting'].map((t) => (
          <li key={t} className="flex items-center gap-3 text-[15px] text-stone-100">
            <Check className="h-4 w-4 shrink-0 text-white" strokeWidth={3} aria-hidden="true" />
            {t}
          </li>
        ))}
      </ul>

      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => photoInputRef.current?.click()}
          className={`flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl px-3 text-sm font-extrabold active:scale-[0.98] ${GOLD_CTA} ${FOCUS}`}
        >
          <ImageIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span>{hasPhoto ? 'Gallery Photo' : 'Choose from Gallery'}</span>
        </button>
        <button
          type="button"
          onClick={handleTakePhotoClick}
          className={`${FRAME} flex min-h-14 cursor-pointer items-center justify-center active:scale-[0.98] ${FOCUS}`}
        >
          <span className={`${INNER} flex h-full w-full items-center justify-center gap-2 px-3 text-sm font-extrabold text-white`}>
            <Camera className="h-5 w-5 shrink-0 text-[#f5d77f]" aria-hidden="true" />
            <span>{hasPhoto ? 'Retake Selfie' : 'Take Photo'}</span>
          </span>
        </button>
      </div>

      {/* Optional Private Voice Sample (Mode B · My Voice / OmniVoice) */}
      <p className="mb-2 mt-4 text-[15px]">
        <span className="font-bold text-white">Optional Voice Sample </span>
        <span className="font-semibold text-violet-300">(Mode B · My Voice)</span>
      </p>

      <div className="space-y-2.5">
        {hasVoiceAttached ? (
          <div className={FRAME}>
            <div className={`${INNER} space-y-2.5 p-3`}>
              <div className="flex items-center gap-3">
                <IconTile>
                  <Mic className="h-5 w-5" aria-hidden="true" />
                </IconTile>
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-bold leading-tight text-white">My Voice Sample</span>
                  <span className="block truncate text-[12.5px] text-stone-300">{voiceSampleName || 'Voice sample'}</span>
                </span>
              </div>
              <AuthorizedAvatarAudio src={voiceSamplePreviewUrl} />
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => voiceInputRef.current?.click()}
                  className={`min-h-11 cursor-pointer rounded-xl bg-white/10 px-2 text-xs font-semibold text-white hover:bg-white/15 ${FOCUS}`}
                >
                  Upload File
                </button>
                <button
                  type="button"
                  onClick={() => setVoiceRecorderOpen(true)}
                  className={`min-h-11 cursor-pointer rounded-xl bg-white/10 px-2 text-xs font-semibold text-[#f5d77f] hover:bg-white/15 ${FOCUS}`}
                >
                  Re-record
                </button>
                <button
                  type="button"
                  onClick={handleRemoveVoice}
                  className={`min-h-11 cursor-pointer rounded-xl bg-rose-950/50 px-2 text-xs font-semibold text-rose-200 hover:bg-rose-900/50 ${FOCUS}`}
                >
                  Remove
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => voiceInputRef.current?.click()}
              className={`${FRAME} block w-full cursor-pointer text-left ${FOCUS}`}
            >
              <span className={`${INNER} flex min-h-[86px] flex-col items-center justify-center gap-1.5 px-2.5 py-2.5 text-center`}>
                <Upload className="h-5 w-5 text-fuchsia-300" aria-hidden="true" />
                <span className="text-sm font-bold leading-tight text-white">Upload Voice</span>
                <span className="text-[11px] leading-tight text-stone-300">MP3, WAV or M4A</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setVoiceRecorderOpen((prev) => !prev)}
              className={`${FRAME} block w-full cursor-pointer text-left ${FOCUS}`}
            >
              <span className={`${INNER} flex min-h-[86px] flex-col items-center justify-center gap-1.5 px-2.5 py-2.5 text-center`}>
                <Mic className="h-5 w-5 text-[#f5d77f]" aria-hidden="true" />
                <span className="text-sm font-bold leading-tight text-white">Record My Voice</span>
                <span className="text-[11px] leading-tight text-stone-300">Mic preview &amp; re-record</span>
              </span>
            </button>
          </div>
        )}

        {voiceRecorderOpen && (
          <AvatarAudioRecorderCard
            title="Record Voice Sample for My Voice"
            subtitle="Speak naturally for 5–30 seconds. Saved only for Mode B (OmniVoice)."
            filePrefix="My_Voice_Sample"
            useLabel="Use Voice Sample"
            disabled={isSaving}
            onUseRecording={handleUseRecordedVoice}
            onClose={() => setVoiceRecorderOpen(false)}
          />
        )}
      </div>

      {/* Permissions (existing rules: photo permission on new/replaced photo; voice permission only when a voice is attached) */}
      <div className="mt-3">
        {needsPhotoConsent && (
          <PermissionRow
            checked={photoConsentAccepted}
            onChange={(v) => {
              setPhotoConsentAccepted(v);
              setFormError(null);
            }}
          >
            I have permission to use this photo.
          </PermissionRow>
        )}
        {needsVoiceConsent && (
          <PermissionRow
            checked={voiceConsentAccepted}
            onChange={(v) => {
              setVoiceConsentAccepted(v);
              setFormError(null);
            }}
          >
            This voice is mine, or I have the speaker&apos;s permission to use it.
          </PermissionRow>
        )}
        {!needsPhotoConsent && !needsVoiceConsent && (
          <p className="flex items-center gap-2.5 rounded-2xl border border-emerald-500/30 bg-emerald-950/25 p-3 text-xs text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            Permission is already saved for your media. Renaming doesn&apos;t need it again.
          </p>
        )}
      </div>

      <button
        type="button"
        disabled={isSaving || atCreateLimit}
        aria-disabled={!canSave}
        onClick={() => validateAndSave(false)}
        className={`mt-2 flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-xl text-lg disabled:opacity-60 ${
          canSave ? `${GOLD_CTA} active:scale-[0.98]` : GOLD_OFF
        } ${FOCUS}`}
      >
        {isSaving && <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />}
        <span>{isEditing ? 'Save Changes' : 'Save Avatar Profile'}</span>
      </button>
      <p className="mt-2 text-center text-xs text-stone-400">
        {isDemoMode
          ? 'Preview mode — not uploaded to your account.'
          : `Saved privately to your account. Up to ${maxProfiles} profiles (${Math.min(activeCount, maxProfiles)} used).`}
      </p>
      <p className="mt-1 text-center text-[11px] text-stone-500">A saved profile is not a provider-trained Digital Twin.</p>

      <AvatarFrontCameraModal
        isOpen={cameraOpen}
        stream={cameraStream}
        isInitializing={isStartingCamera}
        error={cameraError}
        onRetryCamera={handleTakePhotoClick}
        onFallbackGallery={() => {
          handleCloseFrontCamera();
          photoInputRef.current?.click();
        }}
        onUseCapturedPhoto={handleUseCameraPhoto}
        onClose={handleCloseFrontCamera}
      />
    </AvatarScreenShell>
  );
};
