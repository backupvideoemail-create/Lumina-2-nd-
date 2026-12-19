import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Camera,
  Image as ImageIcon,
  Mic,
  ShieldCheck,
  AlertCircle,
  Check,
  Pencil,
  RefreshCw,
  Upload,
  ChevronDown,
  ChevronUp,
  Eye,
  Trash2,
  UserRound,
  X,
  ArrowRight
} from 'lucide-react';
import {
  AVATAR_LOOK_BODY_BUILDS,
  AVATAR_LOOK_CATEGORIES,
  AiAvatarProfile,
  AvatarLookBodyBuild,
  AvatarLookCategory,
  AvatarLookTemplateItem
} from '../../types';
import { AuthorizedAvatarImage, AuthorizedAvatarAudio } from './AuthorizedAvatarMedia';
import { AvatarAudioRecorderCard } from './AvatarAudioRecorderCard';
import { AvatarFrontCameraModal } from './AvatarFrontCameraModal';
import { AvatarPhotoGuideVisual } from './AvatarPhotoGuideVisual';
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

const BODY_BUILD_LABELS: Record<AvatarLookBodyBuild, string> = {
  slim: 'Slim',
  average: 'Average',
  athletic_broad: 'Athletic / Broad',
  fuller: 'Fuller'
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

function makeClientIdempotencyKey(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `profhs_${rand}`;
}

interface CreateAvatarScreenProps {
  existingProfile?: AiAvatarProfile | null;
  activeCount: number;
  maxProfiles: number;
  isDemoMode: boolean;
  headSwapPaused?: boolean;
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
      removePreparedLook?: boolean;
    }
  ) => Promise<{ ok: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>;
  onPrepareCustomLook?: (
    profileId: string,
    payload: {
      lookTemplateId: string;
      headSwapConsentAccepted: boolean;
      idempotencyKey?: string;
    }
  ) => Promise<{
    ok: boolean;
    profile?: AiAvatarProfile;
    headSwapCustomerCredits?: number;
    code?: string;
    error?: string;
  }>;
  onFetchLookTemplates?: (category?: AvatarLookCategory) => Promise<{
    ok: boolean;
    templates: AvatarLookTemplateItem[];
    headSwapGate?: {
      enabled: boolean;
      killSwitchEnabled: boolean;
      spendLimitReached?: boolean;
      reason?: string;
      dailyLimit: number;
      dailyUsed: number;
      dailyRemaining: number;
    };
    error?: string;
  }>;
  onSaveDemoProfile: (profile: AiAvatarProfile, goToLipSync: boolean) => void;
  onSaved: (goToLipSync: boolean) => void;
  onOpenLipSync?: () => void;
  onOpenSpeakScript?: () => void;
  onGoHome?: () => void;
}

export const CreateAvatarScreen: React.FC<CreateAvatarScreenProps> = ({
  existingProfile = null,
  activeCount,
  maxProfiles,
  isDemoMode,
  headSwapPaused = false,
  onBack,
  onCreateProfile,
  onUpdateProfile,
  onPrepareCustomLook,
  onFetchLookTemplates,
  onSaveDemoProfile,
  onSaved,
  onOpenLipSync,
  onOpenSpeakScript,
  onGoHome
}) => {
  const isEditing = Boolean(existingProfile);
  const existingHasPreparedLook = Boolean(
    existingProfile?.preparedAvatarPhotoFileId && existingProfile?.preparedAvatarPreviewUrl
  );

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

  // Strictly unchecked by default when consent is needed
  const [photoConsentAccepted, setPhotoConsentAccepted] = useState(false);
  const [voiceConsentAccepted, setVoiceConsentAccepted] = useState(false);

  // Optional Custom Look state (default OFF; Full Body Photo stays strictly on-device!)
  const [customLookEnabled, setCustomLookEnabled] = useState(false);
  const [editLookAction, setEditLookAction] = useState<'keep' | 'replace' | 'revert'>(
    existingHasPreparedLook ? 'keep' : 'replace'
  );
  const [bodyGuidePreviewUrl, setBodyGuidePreviewUrl] = useState<string>('');
  const [showPhotoGuide, setShowPhotoGuide] = useState(false);
  const [lookTemplates, setLookTemplates] = useState<AvatarLookTemplateItem[]>([]);
  const [loadingLooks, setLoadingLooks] = useState(false);
  const [looksLoaded, setLooksLoaded] = useState(false);
  const [looksError, setLooksError] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<AvatarLookCategory | 'All'>('All');
  const [selectedBodyBuild, setSelectedBodyBuild] = useState<AvatarLookBodyBuild | 'All'>('All');
  const [selectedLookId, setSelectedLookId] = useState<string>('');
  const [previewLookItem, setPreviewLookItem] = useState<AvatarLookTemplateItem | null>(null);
  const [headSwapConsentAccepted, setHeadSwapConsentAccepted] = useState(false);
  const [gateUnavailableReason, setGateUnavailableReason] = useState<string | null>(null);
  const [gatePausedLive, setGatePausedLive] = useState<boolean>(headSwapPaused);

  // Success screen after Custom Look profile completes
  const [readySuccessProfile, setReadySuccessProfile] = useState<AiAvatarProfile | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [savingStageText, setSavingStageText] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [voiceRecorderOpen, setVoiceRecorderOpen] = useState(false);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const bodyPhotoInputRef = useRef<HTMLInputElement>(null);
  const voiceInputRef = useRef<HTMLInputElement>(null);
  const blobUrlsRef = useRef<{ photo?: string; voice?: string; bodyGuide?: string }>({});
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const submitInFlightRef = useRef(false);
  const createdProfileIdRef = useRef<string | null>(existingProfile?.id || null);
  const headSwapIdempotencyKeyRef = useRef<string>(makeClientIdempotencyKey());
  const atCreateLimit = !isEditing && !createdProfileIdRef.current && activeCount >= maxProfiles;

  useEffect(() => {
    setGatePausedLive(headSwapPaused);
  }, [headSwapPaused]);

  useEffect(() => {
    return () => {
      if (blobUrlsRef.current.photo) URL.revokeObjectURL(blobUrlsRef.current.photo);
      if (blobUrlsRef.current.voice) URL.revokeObjectURL(blobUrlsRef.current.voice);
      if (blobUrlsRef.current.bodyGuide) URL.revokeObjectURL(blobUrlsRef.current.bodyGuide);
      stopMediaStream(cameraStreamRef.current);
      cameraStreamRef.current = null;
    };
  }, []);

  const loadLookTemplates = useCallback(async () => {
    if (!onFetchLookTemplates || isDemoMode) {
      setLooksLoaded(true);
      setLookTemplates([]);
      return;
    }
    setLoadingLooks(true);
    setLooksError(null);
    const res = await onFetchLookTemplates();
    setLoadingLooks(false);
    setLooksLoaded(true);
    if (!res.ok) {
      setLooksError(res.error || 'Could not load look templates right now.');
      return;
    }
    setLookTemplates(res.templates);
    if (res.headSwapGate) {
      const paused =
        !res.headSwapGate.enabled ||
        res.headSwapGate.killSwitchEnabled ||
        res.headSwapGate.spendLimitReached === true;
      setGatePausedLive(paused);
      if (paused) {
        setGateUnavailableReason(
          res.headSwapGate.spendLimitReached
            ? 'Custom Look setup is temporarily paused. You can still save your original Avatar.'
            : res.headSwapGate.reason ||
              'Custom Look setup is temporarily paused. You can still save your original Avatar.'
        );
      } else {
        setGateUnavailableReason(null);
      }
    }
  }, [isDemoMode, onFetchLookTemplates]);

  useEffect(() => {
    if (customLookEnabled && !looksLoaded && !loadingLooks) {
      loadLookTemplates();
    }
  }, [customLookEnabled, looksLoaded, loadingLooks, loadLookTemplates]);

  // If original Face Photo is replaced during edit, automatically invalidate keeping the previous Custom Look
  const willInvalidateOldLook = Boolean(existingHasPreparedLook && photoReplaced);
  const effectiveLookAction: 'keep' | 'replace' | 'revert' = willInvalidateOldLook
    ? customLookEnabled
      ? 'replace'
      : 'revert'
    : editLookAction;

  const isRunningNewCustomLook = Boolean(
    customLookEnabled &&
      effectiveLookAction === 'replace' &&
      !isDemoMode &&
      !gatePausedLive &&
      lookTemplates.length > 0
  );

  const filteredTemplates = useMemo(() => {
    return lookTemplates.filter((item) => {
      if (selectedCategory !== 'All' && item.avatarLook.category !== selectedCategory) return false;
      if (selectedBodyBuild !== 'All' && item.avatarLook.bodyBuild !== selectedBodyBuild) return false;
      return true;
    });
  }, [lookTemplates, selectedCategory, selectedBodyBuild]);

  const selectedTemplate = useMemo(
    () => lookTemplates.find((t) => t.id === selectedLookId) || null,
    [lookTemplates, selectedLookId]
  );

  const needsPhotoConsent = !isEditing || photoReplaced;
  const hasVoiceAttached = Boolean(voiceSamplePreviewUrl && !voiceRemoved);
  const needsVoiceConsent = hasVoiceAttached && (!isEditing || voiceReplacedOrAdded);
  const needsHeadSwapConsent = isRunningNewCustomLook && Boolean(selectedLookId);

  const hasPhoto = Boolean(photoPreviewUrl || newPhotoBase64);
  const canSave =
    !atCreateLimit &&
    Boolean(name.trim()) &&
    hasPhoto &&
    (!needsPhotoConsent || photoConsentAccepted) &&
    (!needsVoiceConsent || voiceConsentAccepted) &&
    (!isRunningNewCustomLook || (Boolean(selectedLookId) && headSwapConsentAccepted));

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
      setPhotoConsentAccepted(false);
      setHeadSwapConsentAccepted(false);
      headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
      if (existingHasPreparedLook) {
        setEditLookAction('replace');
      }
    } catch {
      setFormError('Could not read the selected portrait photo.');
    }
  };

  const handleRemoveFacePhoto = () => {
    if (blobUrlsRef.current.photo) {
      URL.revokeObjectURL(blobUrlsRef.current.photo);
      blobUrlsRef.current.photo = undefined;
    }
    setPhotoPreviewUrl('');
    setNewPhotoBase64('');
    setPhotoReplaced(Boolean(isEditing));
    setPhotoConsentAccepted(false);
    setHeadSwapConsentAccepted(false);
    setFormError(null);
  };

  // Full Body Photo is strictly on-device only — NEVER uploaded to R2 or sent to server APIs
  const handleBodyGuideSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setFormError(null);
    if (!file.type.startsWith('image/')) {
      setFormError('Please select a JPG, PNG, or WebP full-body photo.');
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setFormError('Full Body Photo must be 10 MB or smaller.');
      return;
    }
    if (blobUrlsRef.current.bodyGuide) {
      URL.revokeObjectURL(blobUrlsRef.current.bodyGuide);
    }
    const localUrl = URL.createObjectURL(file);
    blobUrlsRef.current.bodyGuide = localUrl;
    setBodyGuidePreviewUrl(localUrl);
  };

  const handleRemoveBodyGuide = () => {
    if (blobUrlsRef.current.bodyGuide) {
      URL.revokeObjectURL(blobUrlsRef.current.bodyGuide);
      blobUrlsRef.current.bodyGuide = undefined;
    }
    setBodyGuidePreviewUrl('');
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
      setVoiceConsentAccepted(false);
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
    setPhotoConsentAccepted(false);
    setHeadSwapConsentAccepted(false);
    headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
    if (existingHasPreparedLook) {
      setEditLookAction('replace');
    }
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
    setVoiceConsentAccepted(false);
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
    if (isRunningNewCustomLook) {
      if (!selectedLookId) {
        setFormError('Please select a look template or turn off Create My Custom Look to save your original Avatar.');
        return;
      }
      if (!headSwapConsentAccepted) {
        setFormError('Please accept the Custom Look permission checkbox to continue.');
        return;
      }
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
    setSavingStageText('Saving profile…');
    try {
      let targetProfile: AiAvatarProfile | undefined;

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
            : {}),
          ...(effectiveLookAction === 'revert' && !isRunningNewCustomLook ? { removePreparedLook: true } : {})
        });
        if (!res.ok || !res.profile) {
          setFormError(res.error || 'Could not update Avatar Profile.');
          return;
        }
        targetProfile = res.profile;
        createdProfileIdRef.current = res.profile.id;
      } else if (createdProfileIdRef.current) {
        // Retry path after a previous Custom Look failure: profile already exists safely, update if edited
        const res = await onUpdateProfile(createdProfileIdRef.current, {
          name: cleanName,
          ...(photoReplaced && newPhotoBase64
            ? { photoBase64: newPhotoBase64, photoConsentAccepted: true }
            : {})
        });
        if (!res.ok || !res.profile) {
          setFormError(res.error || 'Could not save Avatar Profile.');
          return;
        }
        targetProfile = res.profile;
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
        if (!res.ok || !res.profile) {
          setFormError(res.error || 'Could not save Avatar Profile.');
          return;
        }
        targetProfile = res.profile;
        createdProfileIdRef.current = res.profile.id;
      }

      if (isRunningNewCustomLook && onPrepareCustomLook && targetProfile) {
        setSavingStageText('Preparing your Custom Look…');
        const hsRes = await onPrepareCustomLook(targetProfile.id, {
          lookTemplateId: selectedLookId,
          headSwapConsentAccepted: true,
          idempotencyKey: headSwapIdempotencyKeyRef.current
        });
        if (!hsRes.ok || !hsRes.profile) {
          // Rotate key ONLY on definite rejection/failure — keep key on ambiguous/in-flight/network errors
          const preserveKey =
            hsRes.code === 'HEAD_SWAP_IN_FLIGHT' ||
            hsRes.code === 'HEAD_SWAP_SUBMISSION_UNKNOWN' ||
            hsRes.code === 'HEAD_SWAP_STILL_PROCESSING' ||
            hsRes.code === 'NETWORK_ERROR';
          if (!preserveKey) {
            headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
          }
          setFormError(
            `${hsRes.error || 'Could not create your Custom Look right now.'} Your original Avatar Profile is safely saved.`
          );
          return;
        }
        headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
        setReadySuccessProfile(hsRes.profile);
        return;
      }

      onSaved(goToLipSync);
    } finally {
      submitInFlightRef.current = false;
      setIsSaving(false);
      setSavingStageText('');
    }
  };

  // Post-save Custom Look Success Screen (Owner-confirmed Q1)
  if (readySuccessProfile) {
    return (
      <AvatarScreenShell>
        <AvatarPageHeader onBack={() => (onGoHome ? onGoHome() : onSaved(false))} backLabel="Back to AI Avatar Studio">
          Avatar Ready
        </AvatarPageHeader>

        <div className={`${FRAME} mt-2`}>
          <div className={`${INNER} flex flex-col items-center gap-4 p-5 text-center`}>
            <div className="relative h-48 w-36 overflow-hidden rounded-2xl border border-[#f5d77f]/50 bg-[#0b0d14]">
              <AuthorizedAvatarImage
                src={readySuccessProfile.preparedAvatarPreviewUrl || readySuccessProfile.photoPreviewUrl}
                alt={readySuccessProfile.name}
                className="h-full w-full object-cover object-top"
              />
            </div>

            <div className="space-y-1.5">
              <p className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-300">
                <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
                Saved to My Avatar Profiles
              </p>
              <h2 className="font-display text-2xl font-extrabold text-white">Your Custom Avatar is Ready!</h2>
              <p className="text-sm leading-relaxed text-stone-300">
                You can now use this Avatar for Sing / Lip-Sync and Speak My Script.
              </p>
            </div>

            <div className="w-full space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => (onOpenLipSync ? onOpenLipSync() : onSaved(true))}
                className={`flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl px-4 text-sm font-extrabold ${GOLD_CTA} ${FOCUS}`}
              >
                <span>Sing / Lip-Sync with My Audio</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => (onOpenSpeakScript ? onOpenSpeakScript() : onSaved(false))}
                className={`flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/10 px-4 text-sm font-bold text-white hover:bg-white/15 ${FOCUS}`}
              >
                <span>Speak My Script</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => (onGoHome ? onGoHome() : onSaved(false))}
                className={`flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl text-xs font-semibold text-stone-300 hover:bg-white/5 hover:text-white ${FOCUS}`}
              >
                Back to Avatar Home
              </button>
            </div>
          </div>
        </div>
      </AvatarScreenShell>
    );
  }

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
      <input ref={bodyPhotoInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleBodyGuideSelect} className="hidden" />
      <input
        ref={voiceInputRef}
        type="file"
        accept="audio/mpeg,audio/wav,audio/mp4,audio/x-m4a,audio/*"
        onChange={handleVoiceSelect}
        className="hidden"
      />

      {/* Face Photo */}
      <div className={FRAME}>
        <div className="relative aspect-[5/4] overflow-hidden rounded-[14.5px] bg-[#14101f]">
          {hasPhoto ? (
            <>
              <AuthorizedAvatarImage src={photoPreviewUrl} alt="Selected avatar portrait" className="absolute inset-0 h-full w-full object-cover object-top" />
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

      {/* Optional Custom Look Setup (inside Create My Avatar) */}
      <section className="mt-4 rounded-2xl border border-white/12 bg-[#11141c] p-3.5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white">Customize My Avatar Look (Optional)</h2>
            <p className="mt-0.5 text-xs leading-snug text-stone-400">
              Create your personalized look once and reuse it in Lip-Sync &amp; Speak My Script.
            </p>
          </div>
          {!existingHasPreparedLook || willInvalidateOldLook ? (
            <button
              type="button"
              role="switch"
              aria-checked={customLookEnabled}
              aria-label="Create My Custom Look"
              onClick={() => {
                setCustomLookEnabled((prev) => {
                  const next = !prev;
                  if (next) setEditLookAction('replace');
                  return next;
                });
                setFormError(null);
              }}
              className={`min-h-11 shrink-0 cursor-pointer rounded-xl px-3 text-xs font-bold transition-colors ${
                customLookEnabled
                  ? 'bg-[#f5d77f] text-[#1a1203]'
                  : 'border border-white/15 bg-white/5 text-stone-200 hover:bg-white/10'
              } ${FOCUS}`}
            >
              {customLookEnabled ? 'ON' : 'Create My Custom Look'}
            </button>
          ) : null}
        </div>

        {/* Editing an existing Custom Look profile */}
        {existingHasPreparedLook && !willInvalidateOldLook && (
          <div className="space-y-2.5 border-t border-white/10 pt-2.5">
            <div className="flex items-center gap-3">
              <div className="h-16 w-12 shrink-0 overflow-hidden rounded-lg border border-[#f5d77f]/40 bg-black">
                <AuthorizedAvatarImage
                  src={existingProfile!.preparedAvatarPreviewUrl!}
                  alt={existingProfile!.preparedAvatarLookTitle || 'Current Custom Look'}
                  className="h-full w-full object-cover object-top"
                />
              </div>
              <div className="min-w-0 flex-1 text-xs">
                <p className="truncate font-bold text-white">
                  Current Look: {existingProfile!.preparedAvatarLookTitle || 'Custom Look'}
                </p>
                <p className="text-stone-400">
                  {existingProfile!.preparedAvatarLookCategory || 'Saved'} ·{' '}
                  {existingProfile!.preparedAvatarLookPose === 'sitting' ? 'Sitting' : 'Standing'}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditLookAction('keep');
                  setCustomLookEnabled(false);
                }}
                className={`min-h-11 cursor-pointer rounded-xl px-2 text-xs font-semibold ${
                  editLookAction === 'keep'
                    ? 'bg-[#f5d77f] text-[#1a1203]'
                    : 'bg-white/5 text-stone-200 hover:bg-white/10'
                } ${FOCUS}`}
              >
                Keep Look
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditLookAction('replace');
                  setCustomLookEnabled(true);
                }}
                className={`min-h-11 cursor-pointer rounded-xl px-2 text-xs font-semibold ${
                  editLookAction === 'replace' && customLookEnabled
                    ? 'bg-[#f5d77f] text-[#1a1203]'
                    : 'bg-white/5 text-stone-200 hover:bg-white/10'
                } ${FOCUS}`}
              >
                Change Look
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditLookAction('revert');
                  setCustomLookEnabled(false);
                }}
                className={`min-h-11 cursor-pointer rounded-xl px-2 text-xs font-semibold ${
                  editLookAction === 'revert'
                    ? 'bg-rose-500/25 text-rose-100 ring-1 ring-rose-400/50'
                    : 'bg-white/5 text-stone-300 hover:bg-white/10'
                } ${FOCUS}`}
              >
                Use Original
              </button>
            </div>
            {editLookAction === 'revert' && (
              <p className="text-[11.5px] text-amber-200">
                Saving will remove the Custom Look and switch this profile back to your original face photo.
              </p>
            )}
          </div>
        )}

        {willInvalidateOldLook && (
          <p className="rounded-xl border border-amber-400/35 bg-amber-950/30 p-2.5 text-[11.5px] leading-snug text-amber-100">
            Original photo changed — your previous Custom Look will be cleared when saved. Turn on Create My Custom Look to make a new one for this face.
          </p>
        )}

        {customLookEnabled && (
          <div className="space-y-3 border-t border-white/10 pt-3">
            {/* Compact Side-by-Side Photo Cards on Mobile */}
            <div className="grid grid-cols-2 gap-2.5">
              {/* Card 1: Reused Face Photo */}
              <div className="flex flex-col gap-1.5 rounded-xl border border-white/10 bg-[#0A0D14] p-2">
                <p className="truncate text-[11px] font-bold text-white">Face Photo</p>
                <div className="relative aspect-[4/5] w-full overflow-hidden rounded-lg bg-[#141722]">
                  {hasPhoto ? (
                    <AuthorizedAvatarImage
                      src={photoPreviewUrl}
                      alt="Face photo preview"
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className={`flex h-full w-full cursor-pointer flex-col items-center justify-center gap-1 p-2 text-center text-[11px] text-stone-300 ${FOCUS}`}
                    >
                      <Upload className="h-4 w-4 text-[#f5d77f]" aria-hidden="true" />
                      <span>Upload</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className={`min-h-9 flex-1 cursor-pointer rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/15 ${FOCUS}`}
                  >
                    {hasPhoto ? 'Change' : 'Upload'}
                  </button>
                  {hasPhoto && (
                    <button
                      type="button"
                      onClick={handleRemoveFacePhoto}
                      aria-label="Remove face photo"
                      className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/5 text-rose-300 hover:bg-rose-950/60 ${FOCUS}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {/* Card 2: Full Body Photo (On-Device Template Guide Only) */}
              <div className="flex flex-col gap-1.5 rounded-xl border border-white/10 bg-[#0A0D14] p-2">
                <p className="truncate text-[11px] font-bold text-white">Full Body Photo</p>
                <div className="relative aspect-[4/5] w-full overflow-hidden rounded-lg bg-[#141722]">
                  {bodyGuidePreviewUrl ? (
                    <img
                      src={bodyGuidePreviewUrl}
                      alt="Full body guide preview"
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => bodyPhotoInputRef.current?.click()}
                      className={`flex h-full w-full cursor-pointer flex-col items-center justify-center gap-1 p-2 text-center text-[11px] text-stone-300 ${FOCUS}`}
                    >
                      <UserRound className="h-4 w-4 text-purple-300" aria-hidden="true" />
                      <span>Upload</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => bodyPhotoInputRef.current?.click()}
                    className={`min-h-9 flex-1 cursor-pointer rounded-lg bg-white/10 px-2 text-[11px] font-semibold text-white hover:bg-white/15 ${FOCUS}`}
                  >
                    {bodyGuidePreviewUrl ? 'Change' : 'Upload'}
                  </button>
                  {bodyGuidePreviewUrl && (
                    <button
                      type="button"
                      onClick={handleRemoveBodyGuide}
                      aria-label="Remove full body photo"
                      className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/5 text-rose-300 hover:bg-rose-950/60 ${FOCUS}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            <p className="text-[11px] leading-snug text-stone-400">
              Full Body Photo stays on your device as a template-matching guide only. Your outfit, body, pose &amp; background come from the selected template.
            </p>

            {/* Collapsed Animated Photo Guide */}
            <button
              type="button"
              onClick={() => setShowPhotoGuide((v) => !v)}
              className={`flex min-h-11 w-full cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-[#0A0D14] px-3 text-xs font-semibold text-[#f5d77f] hover:bg-white/5 ${FOCUS}`}
            >
              <span>How to Upload Photos</span>
              {showPhotoGuide ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
            </button>
            {showPhotoGuide && <AvatarPhotoGuideVisual mode="both" />}

            {/* Paused / Spend Limit Notice */}
            {gatePausedLive && (
              <div role="status" className="rounded-xl border border-amber-400/35 bg-amber-950/30 p-2.5 text-xs text-amber-100">
                {gateUnavailableReason || 'Custom Look setup is temporarily paused. You can still save your original Avatar.'}
              </div>
            )}

            {/* Verified Single-Person Template Gallery */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-white">Choose a Look Template</p>
                <button
                  type="button"
                  onClick={loadLookTemplates}
                  className={`inline-flex min-h-9 cursor-pointer items-center gap-1 rounded-lg bg-white/5 px-2.5 text-[11px] font-semibold text-stone-200 hover:bg-white/10 ${FOCUS}`}
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>Refresh</span>
                </button>
              </div>

              {/* 5 Category Filters */}
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {(['All', ...AVATAR_LOOK_CATEGORIES] as Array<'All' | AvatarLookCategory>).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`min-h-10 shrink-0 whitespace-nowrap cursor-pointer rounded-xl px-3 text-[11.5px] font-semibold ${
                      selectedCategory === cat
                        ? 'bg-[#f5d77f] text-[#1a1203]'
                        : 'border border-white/10 bg-[#0A0D14] text-stone-300'
                    } ${FOCUS}`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Body Build / Fit Filters (template descriptors only) */}
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                <button
                  type="button"
                  onClick={() => setSelectedBodyBuild('All')}
                  className={`min-h-9 shrink-0 whitespace-nowrap cursor-pointer rounded-lg px-2.5 text-[11px] font-semibold ${
                    selectedBodyBuild === 'All'
                      ? 'bg-purple-500 text-white'
                      : 'border border-white/10 bg-[#0A0D14] text-stone-300'
                  } ${FOCUS}`}
                >
                  All Fits
                </button>
                {AVATAR_LOOK_BODY_BUILDS.map((fit) => (
                  <button
                    key={fit}
                    type="button"
                    onClick={() => setSelectedBodyBuild(fit)}
                    className={`min-h-9 shrink-0 whitespace-nowrap cursor-pointer rounded-lg px-2.5 text-[11px] font-semibold ${
                      selectedBodyBuild === fit
                        ? 'bg-purple-500 text-white'
                        : 'border border-white/10 bg-[#0A0D14] text-stone-300'
                    } ${FOCUS}`}
                  >
                    {BODY_BUILD_LABELS[fit]}
                  </button>
                ))}
              </div>

              {loadingLooks ? (
                <div className="rounded-xl border border-white/10 bg-[#0A0D14] p-4 text-center text-xs text-stone-400">
                  Loading verified templates…
                </div>
              ) : looksError ? (
                <div role="alert" className="rounded-xl border border-rose-500/35 bg-rose-950/35 p-3 text-xs text-rose-200">
                  {looksError}
                </div>
              ) : lookTemplates.length === 0 || filteredTemplates.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/15 bg-[#0A0D14] p-4 text-center space-y-1">
                  <p className="text-xs font-bold text-white">
                    {lookTemplates.length === 0
                      ? 'Custom Looks are temporarily unavailable. You can still save your original Avatar.'
                      : 'No verified templates match this filter yet.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  {filteredTemplates.map((item) => {
                    const isSelected = selectedLookId === item.id;
                    const metaParts = [
                      item.avatarLook.outfitSummary,
                      item.avatarLook.bodyBuild ? BODY_BUILD_LABELS[item.avatarLook.bodyBuild] : undefined,
                      item.avatarLook.pose === 'sitting' ? 'Sitting' : 'Standing',
                      item.avatarLook.headAngle,
                      item.avatarLook.framingNote,
                      item.avatarLook.backgroundSummary
                    ].filter(Boolean);
                    return (
                      <div
                        key={item.id}
                        className={`overflow-hidden rounded-xl border bg-[#0A0D14] ${
                          isSelected ? 'border-[#f5d77f] ring-1 ring-[#f5d77f]/60' : 'border-white/10'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setPreviewLookItem(item)}
                          className={`relative block aspect-[3/4] w-full cursor-pointer overflow-hidden bg-black ${FOCUS}`}
                        >
                          <img
                            src={item.coverUrl || item.imageUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover object-top"
                          />
                          {isSelected && (
                            <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#f5d77f] text-[#1a1203]">
                              <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
                            </span>
                          )}
                        </button>
                        <div className="space-y-1 p-2">
                          <p className="truncate text-xs font-bold text-white">{item.title}</p>
                          <p className="line-clamp-2 text-[10.5px] leading-snug text-stone-400">
                            {metaParts.join(' · ')}
                          </p>
                          <div className="flex gap-1 pt-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedLookId(item.id);
                                setHeadSwapConsentAccepted(false);
                                headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
                              }}
                              className={`min-h-9 flex-1 cursor-pointer rounded-lg text-[11px] font-bold ${
                                isSelected ? 'bg-[#f5d77f] text-[#1a1203]' : 'bg-white/10 text-white hover:bg-white/15'
                              } ${FOCUS}`}
                            >
                              {isSelected ? 'Selected' : 'Select'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPreviewLookItem(item)}
                              aria-label={`Preview ${item.title}`}
                              className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/5 text-[#f5d77f] hover:bg-white/10 ${FOCUS}`}
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {selectedTemplate && !gatePausedLive && (
                <p className="text-[11px] text-emerald-300">
                  Selected: <strong className="text-white">{selectedTemplate.title}</strong> · Prepared once when you save.
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Profile Name */}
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

      {/* Optional Private Voice Sample (Mode B · My Voice) */}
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
            subtitle="Speak naturally for 5–30 seconds. Saved only for Mode B."
            filePrefix="My_Voice_Sample"
            useLabel="Use Voice Sample"
            disabled={isSaving}
            onUseRecording={handleUseRecordedVoice}
            onClose={() => setVoiceRecorderOpen(false)}
          />
        )}
      </div>

      {/* Permissions */}
      <div className="mt-3 space-y-2">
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
        {needsHeadSwapConsent && (
          <PermissionRow
            checked={headSwapConsentAccepted}
            onChange={(v) => {
              setHeadSwapConsentAccepted(v);
              setFormError(null);
            }}
          >
            I allow placing my face onto the selected look template. Outfit, body, pose &amp; background come from the template.
          </PermissionRow>
        )}
        {!needsPhotoConsent && !needsVoiceConsent && !needsHeadSwapConsent && (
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
        className={`mt-3 flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-xl text-lg disabled:opacity-60 ${
          canSave ? `${GOLD_CTA} active:scale-[0.98]` : GOLD_OFF
        } ${FOCUS}`}
      >
        {isSaving && <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />}
        <span>
          {isSaving && savingStageText
            ? savingStageText
            : isRunningNewCustomLook
            ? 'Save My Avatar Profile'
            : isEditing
            ? 'Save Changes'
            : 'Save Avatar Profile'}
        </span>
      </button>
      <p className="mt-2 text-center text-xs text-stone-400">
        {isDemoMode
          ? 'Preview mode — not uploaded to your account.'
          : `Saved privately to your account. Up to ${maxProfiles} profiles (${Math.min(activeCount, maxProfiles)} used).`}
      </p>
      <p className="mt-1 text-center text-[11px] text-stone-500">A saved profile is not a provider-trained Digital Twin.</p>

      {/* Template Preview Modal (Zero Paid API Call) */}
      {previewLookItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${previewLookItem.title}`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 p-3 backdrop-blur-sm sm:items-center"
        >
          <div className="w-full max-w-sm overflow-hidden rounded-3xl border border-white/15 bg-[#12151D] shadow-2xl">
            <div className="relative aspect-[3/4] max-h-[58vh] w-full bg-black">
              <img
                src={previewLookItem.coverUrl || previewLookItem.imageUrl}
                alt={previewLookItem.title}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover object-top"
              />
              <button
                type="button"
                onClick={() => setPreviewLookItem(null)}
                aria-label="Close preview"
                className={`absolute right-2.5 top-2.5 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white ${FOCUS}`}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-2.5 p-4">
              <div>
                <h3 className="text-base font-extrabold text-white">{previewLookItem.title}</h3>
                <p className="mt-0.5 text-xs text-stone-300">
                  {[
                    previewLookItem.avatarLook.category,
                    previewLookItem.avatarLook.pose === 'sitting' ? 'Sitting' : 'Standing',
                    previewLookItem.avatarLook.bodyBuild
                      ? BODY_BUILD_LABELS[previewLookItem.avatarLook.bodyBuild]
                      : undefined
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
              <p className="text-xs leading-relaxed text-stone-400">
                {[
                  previewLookItem.avatarLook.outfitSummary,
                  previewLookItem.avatarLook.headAngle,
                  previewLookItem.avatarLook.framingNote,
                  previewLookItem.avatarLook.backgroundSummary
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Verified single-person template. Outfit, body, pose & background come from this look.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSelectedLookId(previewLookItem.id);
                  setHeadSwapConsentAccepted(false);
                  headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
                  setPreviewLookItem(null);
                }}
                className={`flex min-h-12 w-full cursor-pointer items-center justify-center rounded-xl text-sm font-extrabold ${GOLD_CTA} ${FOCUS}`}
              >
                Select This Look
              </button>
            </div>
          </div>
        </div>
      )}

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
