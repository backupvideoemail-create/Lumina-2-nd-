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
  ArrowRight,
  HelpCircle,
  Sparkles,
  Clock
} from 'lucide-react';
import {
  AVATAR_LOOK_BODY_BUILDS,
  AVATAR_LOOK_CATEGORIES,
  AiAvatarProfile,
  AvatarLookBodyBuild,
  AvatarLookCategory,
  AvatarLookTemplateItem
} from '../../types';
import readyLookCardImg from '../../assets/images/avatar_ready_look_card_1797753757279.webp';
import designAiCardImg from '../../assets/images/avatar_design_ai_card_1797753754978.webp';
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
  onUploadReadyLook?: (
    profileId: string,
    payload: { photoBase64: string; readyLookConsentAccepted: boolean }
  ) => Promise<{ ok: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>;
  onSavePendingLook?: (
    profileId: string,
    payload: { lookTemplateId: string; pendingLookConsentAccepted: boolean }
  ) => Promise<{ ok: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>;
  onGetPreviewLookQuote?: (
    profileId: string,
    lookTemplateId: string
  ) => Promise<{
    ok: boolean;
    quote?: {
      lookTemplateId: string;
      lookTemplateTitle: string;
      creditsRequired: number;
      markupApplied: boolean;
      markupPercent: number;
      isAdminFree: boolean;
      currentBalance: number;
      hasSufficientBalance: boolean;
      headSwapEnabled: boolean;
      spendLimitReached: boolean;
      dailyRemaining: number;
    };
    code?: string;
    error?: string;
  }>;
  onCheckPreviewLookStatus?: (
    profileId: string,
    jobId: string
  ) => Promise<{
    ok: boolean;
    status?: string;
    profile?: AiAvatarProfile;
    refunded?: boolean;
    remainingCredits?: number;
    code?: string;
    error?: string;
  }>;
  onPrepareCustomLook?: (
    profileId: string,
    payload: {
      lookTemplateId: string;
      headSwapConsentAccepted: boolean;
      confirmedCreditCost?: number;
      idempotencyKey?: string;
    }
  ) => Promise<{
    ok: boolean;
    status?: string;
    submissionUnknown?: boolean;
    previewJobId?: string;
    refunded?: boolean;
    remainingCredits?: number;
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
  onUploadReadyLook,
  onSavePendingLook,
  onGetPreviewLookQuote,
  onCheckPreviewLookStatus,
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
  const existingHasPendingLook = Boolean(
    !existingHasPreparedLook && existingProfile?.pendingLookTemplateId
  );
  const existingHasAnyLook = existingHasPreparedLook || existingHasPendingLook;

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

  // Optional two-option look selection (default 'original' = skip)
  const [lookOption, setLookOption] = useState<'original' | 'ready_look' | 'design_ai'>('original');
  const [designSubAction, setDesignSubAction] = useState<'preview' | 'pending'>('preview');
  const [readyLookPreviewUrl, setReadyLookPreviewUrl] = useState<string>('');
  const [newReadyLookBase64, setNewReadyLookBase64] = useState<string>('');
  const [readyLookConsentAccepted, setReadyLookConsentAccepted] = useState(false);
  const [readyCardImgErr, setReadyCardImgErr] = useState(false);
  const [designCardImgErr, setDesignCardImgErr] = useState(false);
  const [helpSheetOpen, setHelpSheetOpen] = useState(false);

  const [editLookAction, setEditLookAction] = useState<'keep' | 'replace' | 'revert'>(
    existingHasAnyLook ? 'keep' : 'replace'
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
  const [previewQuoteCredits, setPreviewQuoteCredits] = useState<number>(4);
  const [previewQuoteBalance, setPreviewQuoteBalance] = useState<number | null>(null);
  const [previewQuoteLoading, setPreviewQuoteLoading] = useState(false);
  const [previewQuoteError, setPreviewQuoteError] = useState<string | null>(null);
  const [unknownPreviewJobId, setUnknownPreviewJobId] = useState<string | null>(null);
  const [checkingPreviewStatus, setCheckingPreviewStatus] = useState(false);
  const [gateUnavailableReason, setGateUnavailableReason] = useState<string | null>(null);
  const [gatePausedLive, setGatePausedLive] = useState<boolean>(headSwapPaused);

  // Success screen after Ready Look Upload / AI Preview / Pending Look save
  const [readySuccessProfile, setReadySuccessProfile] = useState<AiAvatarProfile | null>(null);
  const [readySuccessMode, setReadySuccessMode] = useState<'ready' | 'pending'>('ready');

  const [isSaving, setIsSaving] = useState(false);
  const [savingStageText, setSavingStageText] = useState<string>('');
  const [formError, setFormError] = useState<string | null>(null);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [isStartingCamera, setIsStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [voiceRecorderOpen, setVoiceRecorderOpen] = useState(false);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const readyLookInputRef = useRef<HTMLInputElement>(null);
  const bodyPhotoInputRef = useRef<HTMLInputElement>(null);
  const voiceInputRef = useRef<HTMLInputElement>(null);
  const blobUrlsRef = useRef<{ photo?: string; readyLook?: string; voice?: string; bodyGuide?: string }>({});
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
      if (blobUrlsRef.current.readyLook) URL.revokeObjectURL(blobUrlsRef.current.readyLook);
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
    if (lookOption === 'design_ai' && !looksLoaded && !loadingLooks) {
      loadLookTemplates();
    }
  }, [lookOption, looksLoaded, loadingLooks, loadLookTemplates]);

  // Load authoritative flat 4-credit setup quote when editing/existing profile selects a template for Preview
  useEffect(() => {
    const pid = existingProfile?.id || createdProfileIdRef.current;
    if (
      lookOption !== 'design_ai' ||
      designSubAction !== 'preview' ||
      !selectedLookId ||
      !pid ||
      !onGetPreviewLookQuote ||
      isDemoMode
    ) {
      setPreviewQuoteError(null);
      return;
    }
    let cancelled = false;
    setPreviewQuoteLoading(true);
    setPreviewQuoteError(null);
    onGetPreviewLookQuote(pid, selectedLookId).then((res) => {
      if (cancelled) return;
      setPreviewQuoteLoading(false);
      if (res.ok && res.quote) {
        setPreviewQuoteCredits(res.quote.creditsRequired);
        setPreviewQuoteBalance(res.quote.currentBalance);
        if (res.quote.spendLimitReached || !res.quote.headSwapEnabled) {
          setGatePausedLive(true);
        }
      } else {
        setPreviewQuoteError(res.error || 'Could not load setup quote.');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lookOption, designSubAction, selectedLookId, existingProfile?.id, onGetPreviewLookQuote, isDemoMode]);

  // If original Face Photo is replaced during edit, automatically invalidate keeping the previous Prepared or Pending Look
  const willInvalidateOldLook = Boolean(existingHasAnyLook && photoReplaced);
  const effectiveLookAction: 'keep' | 'replace' | 'revert' = willInvalidateOldLook
    ? lookOption !== 'original'
      ? 'replace'
      : 'revert'
    : editLookAction;

  const isRunningReadyLookUpload = Boolean(
    lookOption === 'ready_look' &&
      effectiveLookAction === 'replace' &&
      Boolean(newReadyLookBase64) &&
      !isDemoMode
  );

  const isRunningDesignAi = Boolean(
    lookOption === 'design_ai' &&
      effectiveLookAction === 'replace' &&
      !isDemoMode &&
      lookTemplates.length > 0 &&
      Boolean(selectedLookId)
  );
  const isRunningAiPreview = Boolean(isRunningDesignAi && designSubAction === 'preview' && !gatePausedLive);
  const isRunningAiPending = Boolean(isRunningDesignAi && designSubAction === 'pending');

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
  const needsReadyLookConsent = isRunningReadyLookUpload;
  const needsHeadSwapConsent = isRunningAiPreview || isRunningAiPending;

  const hasPhoto = Boolean(photoPreviewUrl || newPhotoBase64);
  const canSave =
    !atCreateLimit &&
    Boolean(name.trim()) &&
    hasPhoto &&
    (!needsPhotoConsent || photoConsentAccepted) &&
    (!needsVoiceConsent || voiceConsentAccepted) &&
    (!needsReadyLookConsent || readyLookConsentAccepted) &&
    (!needsHeadSwapConsent || headSwapConsentAccepted) &&
    !(lookOption === 'ready_look' && effectiveLookAction === 'replace' && !newReadyLookBase64 && !isDemoMode) &&
    !(lookOption === 'design_ai' && effectiveLookAction === 'replace' && lookTemplates.length > 0 && !selectedLookId);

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

  const handleReadyLookSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    setFormError(null);
    if (file.size > MAX_PHOTO_BYTES) {
      setFormError('Ready Look photo must be 10 MB or smaller (JPG, PNG, or WebP).');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (!dataUrl.startsWith('data:image/')) {
        setFormError('Please select a valid JPG, PNG, or WebP photo.');
        return;
      }
      if (blobUrlsRef.current.readyLook) {
        URL.revokeObjectURL(blobUrlsRef.current.readyLook);
      }
      const localUrl = URL.createObjectURL(file);
      blobUrlsRef.current.readyLook = localUrl;
      setReadyLookPreviewUrl(localUrl);
      setNewReadyLookBase64(dataUrl);
      setReadyLookConsentAccepted(false);
      setLookOption('ready_look');
      setEditLookAction('replace');
      setUnknownPreviewJobId(null);
    } catch {
      setFormError('Could not read the selected Ready Look photo.');
    }
  };

  const handleRemoveReadyLook = () => {
    if (blobUrlsRef.current.readyLook) {
      URL.revokeObjectURL(blobUrlsRef.current.readyLook);
      blobUrlsRef.current.readyLook = undefined;
    }
    setReadyLookPreviewUrl('');
    setNewReadyLookBase64('');
    setReadyLookConsentAccepted(false);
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

  const handleCheckUnknownPreviewStatus = async () => {
    const pid = existingProfile?.id || createdProfileIdRef.current;
    if (!pid || !unknownPreviewJobId || !onCheckPreviewLookStatus || checkingPreviewStatus) return;
    setCheckingPreviewStatus(true);
    setFormError(null);
    try {
      const res = await onCheckPreviewLookStatus(pid, unknownPreviewJobId);
      if (res.status === 'completed' && res.profile) {
        setUnknownPreviewJobId(null);
        headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
        setReadySuccessMode('ready');
        setReadySuccessProfile(res.profile);
        return;
      }
      if (res.status === 'failed') {
        setUnknownPreviewJobId(null);
        headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
        setFormError(
          res.error ||
            (res.refunded
              ? 'Look creation failed and your setup credits were refunded. Your original profile is safe.'
              : 'Look creation failed. Your original profile is safe.')
        );
        return;
      }
      setFormError(res.error || 'Still processing your look. Please check again in a few seconds.');
    } finally {
      setCheckingPreviewStatus(false);
    }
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
    if (lookOption === 'ready_look' && effectiveLookAction === 'replace' && !isDemoMode) {
      if (!newReadyLookBase64) {
        setFormError('Please upload your Ready Look photo or switch to another option.');
        return;
      }
      if (!readyLookConsentAccepted) {
        setFormError('Please confirm that your Ready Look photo shows the same person or someone whose permission you have.');
        return;
      }
    }
    if (isRunningDesignAi) {
      if (!selectedLookId) {
        setFormError('Please select a look template or choose another option.');
        return;
      }
      if (!headSwapConsentAccepted) {
        setFormError('Please accept the look permission checkbox to continue.');
        return;
      }
    }

    setFormError(null);

    if (isDemoMode) {
      const demoAvatar: AiAvatarProfile = {
        id: existingProfile?.id || `avatar_local_${Date.now()}`,
        name: cleanName,
        photoPreviewUrl,
        ...(lookOption === 'ready_look' && readyLookPreviewUrl
          ? { preparedAvatarPreviewUrl: readyLookPreviewUrl, preparedAvatarSourceType: 'ready_look_upload' as const }
          : {}),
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
          ...(effectiveLookAction === 'revert' && !isRunningReadyLookUpload && !isRunningDesignAi
            ? { removePreparedLook: true }
            : {})
        });
        if (!res.ok || !res.profile) {
          setFormError(res.error || 'Could not update Avatar Profile.');
          return;
        }
        targetProfile = res.profile;
        createdProfileIdRef.current = res.profile.id;
      } else if (createdProfileIdRef.current) {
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

      // Route B: Upload a Ready Look (0 credits, 0 AI calls, separate likeness consent)
      if (isRunningReadyLookUpload && onUploadReadyLook && targetProfile) {
        setSavingStageText('Saving Ready Look photo…');
        const rlRes = await onUploadReadyLook(targetProfile.id, {
          photoBase64: newReadyLookBase64,
          readyLookConsentAccepted: true
        });
        if (!rlRes.ok || !rlRes.profile) {
          setFormError(
            `${rlRes.error || 'Could not save your Ready Look photo.'} Your original Avatar Profile is safely saved.`
          );
          return;
        }
        setReadySuccessMode('ready');
        setReadySuccessProfile(rlRes.profile);
        return;
      }

      // Route C — Save Without Preview (0 credits now, 0 AI calls, Pending Look)
      if (isRunningAiPending && onSavePendingLook && targetProfile) {
        setSavingStageText('Saving selected look…');
        const pendRes = await onSavePendingLook(targetProfile.id, {
          lookTemplateId: selectedLookId,
          pendingLookConsentAccepted: true
        });
        if (!pendRes.ok || !pendRes.profile) {
          setFormError(
            `${pendRes.error || 'Could not save your look selection.'} Your original Avatar Profile is safely saved.`
          );
          return;
        }
        setReadySuccessMode('pending');
        setReadySuccessProfile(pendRes.profile);
        return;
      }

      // Route C — Preview My Look (Strict Quote → Reserve 4 Credits → Persist Job → Single Provider Call)
      if (isRunningAiPreview && onPrepareCustomLook && targetProfile) {
        setSavingStageText('Creating your personalized look…');
        let confirmedCost = previewQuoteCredits;
        if (onGetPreviewLookQuote) {
          const qRes = await onGetPreviewLookQuote(targetProfile.id, selectedLookId);
          if (qRes.ok && qRes.quote) {
            confirmedCost = qRes.quote.creditsRequired;
            setPreviewQuoteCredits(qRes.quote.creditsRequired);
            setPreviewQuoteBalance(qRes.quote.currentBalance);
            if (qRes.quote.spendLimitReached || !qRes.quote.headSwapEnabled) {
              setGatePausedLive(true);
              setFormError('Personalized look creation is paused right now. Your original Avatar Profile is safely saved.');
              return;
            }
          }
        }
        const hsRes = await onPrepareCustomLook(targetProfile.id, {
          lookTemplateId: selectedLookId,
          headSwapConsentAccepted: true,
          confirmedCreditCost: confirmedCost,
          idempotencyKey: headSwapIdempotencyKeyRef.current
        });
        if (hsRes.submissionUnknown && hsRes.previewJobId) {
          setUnknownPreviewJobId(hsRes.previewJobId);
          setFormError(
            hsRes.error ||
              'Your look is still processing. Tap Check Status to verify without charging again.'
          );
          return;
        }
        if (!hsRes.ok || !hsRes.profile) {
          const preserveKey =
            hsRes.code === 'HEAD_SWAP_IN_FLIGHT' ||
            hsRes.code === 'HEAD_SWAP_SUBMISSION_UNKNOWN' ||
            hsRes.code === 'SUBMISSION_UNKNOWN' ||
            hsRes.code === 'HEAD_SWAP_STILL_PROCESSING' ||
            hsRes.code === 'NETWORK_ERROR';
          if (!preserveKey) {
            headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
          }
          setFormError(
            `${hsRes.error || 'Could not create your personalized look right now.'} Your original Avatar Profile is safely saved.`
          );
          return;
        }
        setUnknownPreviewJobId(null);
        headSwapIdempotencyKeyRef.current = makeClientIdempotencyKey();
        setReadySuccessMode('ready');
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

  // Post-save Success Screen — distinct copy for Pending Look vs Ready Look / Completed AI Preview
  if (readySuccessProfile) {
    const isPendingSuccess = readySuccessMode === 'pending';
    return (
      <AvatarScreenShell>
        <AvatarPageHeader onBack={() => (onGoHome ? onGoHome() : onSaved(false))} backLabel="Back to AI Avatar Studio">
          {isPendingSuccess ? 'Profile Saved' : 'Avatar Ready'}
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
              <p className={`inline-flex items-center gap-1.5 text-sm font-bold ${isPendingSuccess ? 'text-purple-300' : 'text-emerald-300'}`}>
                {isPendingSuccess ? (
                  <Clock className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
                )}
                {isPendingSuccess ? 'Look Pending' : 'Saved to My Avatar Profiles'}
              </p>
              <h2 className="font-display text-2xl font-extrabold text-white">
                {isPendingSuccess ? 'Your Avatar Profile is Saved' : 'Your Custom Avatar is Ready!'}
              </h2>
              <p className="text-sm leading-relaxed text-stone-300">
                {isPendingSuccess
                  ? `Your chosen look${readySuccessProfile.pendingLookTitle ? ` (${readySuccessProfile.pendingLookTitle})` : ''} will be created during your first video generation. You will see the full itemized quote before anything starts.`
                  : 'You can now use this Avatar for Sing / Lip-Sync and Speak My Script.'}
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
      <input ref={readyLookInputRef} type="file" accept="image/jpeg,image/png,image/webp" onChange={handleReadyLookSelect} className="hidden" />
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

      {/* Optional HeyGen-Style Two-Option Look Selection */}
      <section className="mt-4 rounded-2xl border border-white/12 bg-[#11141c] p-3.5 space-y-3">
        <div className="space-y-0.5">
          <h2 className="text-[15px] font-extrabold text-white">Customize Your Avatar Look (Optional)</h2>
          <p className="text-xs leading-snug text-stone-400">
            Skip this step to use your uploaded photo as-is.
          </p>
        </div>

        {/* Editing an existing saved look (Ready Look / AI Prepared Look / Pending Look) */}
        {existingHasAnyLook && !willInvalidateOldLook && (
          <div className="space-y-2.5 rounded-xl border border-white/10 bg-[#0A0D14] p-2.5">
            <div className="flex items-center gap-3">
              <div className="h-14 w-11 shrink-0 overflow-hidden rounded-lg border border-[#f5d77f]/40 bg-black">
                <AuthorizedAvatarImage
                  src={existingProfile!.preparedAvatarPreviewUrl || existingProfile!.photoPreviewUrl}
                  alt={existingProfile!.preparedAvatarLookTitle || existingProfile!.pendingLookTitle || 'Current Look'}
                  className="h-full w-full object-cover object-top"
                />
              </div>
              <div className="min-w-0 flex-1 text-xs">
                <p className="truncate font-bold text-white">
                  {existingHasPreparedLook
                    ? existingProfile!.preparedAvatarSourceType === 'ready_look_upload'
                      ? 'Current: Ready Look'
                      : `Current: ${existingProfile!.preparedAvatarLookTitle || 'Custom Look'}`
                    : `Look Pending: ${existingProfile!.pendingLookTitle || 'Selected Style'}`}
                </p>
                <p className="text-stone-400">
                  {existingHasPreparedLook
                    ? `${existingProfile!.preparedAvatarLookCategory || 'Saved'} · ${existingProfile!.preparedAvatarLookPose === 'sitting' ? 'Sitting' : 'Standing'}`
                    : 'Created on your first video generation'}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEditLookAction('keep');
                  setLookOption('original');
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
                }}
                className={`min-h-11 cursor-pointer rounded-xl px-2 text-xs font-semibold ${
                  editLookAction === 'replace'
                    ? 'bg-[#f5d77f] text-[#1a1203]'
                    : 'bg-white/5 text-stone-200 hover:bg-white/10'
                } ${FOCUS}`}
              >
                Replace
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditLookAction('revert');
                  setLookOption('original');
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
                Saving will clear the saved/pending look and use your original face photo.
              </p>
            )}
          </div>
        )}

        {willInvalidateOldLook && (
          <p className="rounded-xl border border-amber-400/35 bg-amber-950/30 p-2.5 text-[11.5px] leading-snug text-amber-100">
            Original photo changed — your previous saved or pending look will be cleared when you save. Choose an option below to set a new look for this face.
          </p>
        )}

        {/* Two Equal Visual Cards (HeyGen-style) */}
        {(!existingHasAnyLook || willInvalidateOldLook || editLookAction === 'replace') && (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              {/* Card 1: Upload a Ready Look */}
              <div
                className={`flex flex-col overflow-hidden rounded-2xl border bg-[#0A0D14] transition-transform ${
                  lookOption === 'ready_look'
                    ? 'border-[#f5d77f] ring-1 ring-[#f5d77f]/60'
                    : 'border-white/12'
                }`}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-[#2a1647] via-[#120d1f] to-[#0a0b12]">
                  {!readyCardImgErr ? (
                    <img
                      src={readyLookCardImg}
                      alt="Upload a Ready Look"
                      width={1200}
                      height={896}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => setReadyCardImgErr(true)}
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Upload className="h-8 w-8 text-[#f5d77f]" aria-hidden="true" />
                    </div>
                  )}
                  {lookOption === 'ready_look' && (
                    <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#f5d77f] text-[#1a1203]">
                      <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                  <div className="space-y-1">
                    <h3 className="text-[13px] font-extrabold leading-tight text-white">Upload a Ready Look</h3>
                    <p className="text-[11px] leading-snug text-stone-400">
                      Upload your photo with your preferred look and background already applied.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLookOption('ready_look');
                      setEditLookAction('replace');
                      setFormError(null);
                      if (!readyLookPreviewUrl) {
                        readyLookInputRef.current?.click();
                      }
                    }}
                    className={`min-h-11 w-full cursor-pointer rounded-xl px-2 text-xs font-extrabold ${
                      lookOption === 'ready_look'
                        ? GOLD_CTA
                        : 'border border-white/15 bg-white/10 text-white hover:bg-white/15'
                    } ${FOCUS}`}
                  >
                    Upload Photo
                  </button>
                </div>
              </div>

              {/* Card 2: Design with AI */}
              <div
                className={`flex flex-col overflow-hidden rounded-2xl border bg-[#0A0D14] transition-transform ${
                  lookOption === 'design_ai'
                    ? 'border-[#f5d77f] ring-1 ring-[#f5d77f]/60'
                    : 'border-white/12'
                }`}
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-[#34185c] via-[#130e22] to-[#0a0b12]">
                  {!designCardImgErr ? (
                    <img
                      src={designAiCardImg}
                      alt="Design with AI three-step flow"
                      width={1200}
                      height={896}
                      decoding="async"
                      referrerPolicy="no-referrer"
                      onError={() => setDesignCardImgErr(true)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Sparkles className="h-8 w-8 text-purple-300" aria-hidden="true" />
                    </div>
                  )}
                  {lookOption === 'design_ai' && (
                    <span className="absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#f5d77f] text-[#1a1203]">
                      <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                  <div className="space-y-1">
                    <h3 className="text-[13px] font-extrabold leading-tight text-white">Design with AI</h3>
                    <p className="text-[11px] leading-snug text-stone-400">
                      Choose a style template and let us create your personalized look.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLookOption('design_ai');
                      setEditLookAction('replace');
                      setFormError(null);
                    }}
                    className={`min-h-11 w-full cursor-pointer rounded-xl px-2 text-xs font-extrabold ${
                      lookOption === 'design_ai'
                        ? GOLD_CTA
                        : 'border border-purple-400/35 bg-purple-500/20 text-purple-100 hover:bg-purple-500/30'
                    } ${FOCUS}`}
                  >
                    Explore Looks
                  </button>
                </div>
              </div>
            </div>

            {/* Quiet Hindi Help Trigger (Closed by Default) */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setHelpSheetOpen(true)}
                className={`inline-flex min-h-10 cursor-pointer items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-stone-300 hover:bg-white/5 hover:text-[#f5d77f] ${FOCUS}`}
              >
                <HelpCircle className="h-4 w-4 text-[#f5d77f]" aria-hidden="true" />
                <span>How does it work?</span>
              </button>
              {lookOption !== 'original' && (
                <button
                  type="button"
                  onClick={() => {
                    setLookOption('original');
                    setFormError(null);
                  }}
                  className={`min-h-10 cursor-pointer rounded-xl px-2.5 text-xs font-semibold text-stone-400 hover:bg-white/5 hover:text-white ${FOCUS}`}
                >
                  Use Original Photo
                </button>
              )}
            </div>
          </>
        )}

        {/* Route B Panel: Upload a Ready Look (0 Credits, Zero AI Calls, Separate Identity Consent) */}
        {lookOption === 'ready_look' && effectiveLookAction === 'replace' && (
          <div className="space-y-3 border-t border-white/10 pt-3">
            <div className="flex items-center gap-3">
              <div className="relative h-24 w-20 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-[#0A0D14]">
                {readyLookPreviewUrl ? (
                  <img
                    src={readyLookPreviewUrl}
                    alt="Ready Look preview"
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => readyLookInputRef.current?.click()}
                    className={`flex h-full w-full cursor-pointer flex-col items-center justify-center gap-1 text-[10.5px] text-stone-300 ${FOCUS}`}
                  >
                    <Upload className="h-5 w-5 text-[#f5d77f]" aria-hidden="true" />
                    <span>Upload</span>
                  </button>
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <p className="text-xs font-bold text-white">Ready Look Photo · <span className="tabular-nums text-emerald-300">0 Extra Credits</span></p>
                <p className="text-[11px] leading-snug text-stone-400">
                  Saved directly to your profile with zero extra processing.
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => readyLookInputRef.current?.click()}
                    className={`min-h-10 cursor-pointer rounded-xl bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/15 ${FOCUS}`}
                  >
                    {readyLookPreviewUrl ? 'Change' : 'Choose Photo'}
                  </button>
                  {readyLookPreviewUrl && (
                    <button
                      type="button"
                      onClick={handleRemoveReadyLook}
                      aria-label="Remove Ready Look photo"
                      className={`inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-xl bg-white/5 px-3 text-xs font-semibold text-rose-300 hover:bg-rose-950/60 ${FOCUS}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Route C Panel: Design with AI (Compact Optional Body Guide + Templates + Preview/Pending Sub-Actions) */}
        {lookOption === 'design_ai' && effectiveLookAction === 'replace' && (
          <div className="space-y-3 border-t border-white/10 pt-3">
            {/* Compact Optional On-Device Full Body Guide */}
            <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-[#0A0D14] p-2">
              <div className="relative h-14 w-12 shrink-0 overflow-hidden rounded-lg bg-[#141722]">
                {bodyGuidePreviewUrl ? (
                  <img
                    src={bodyGuidePreviewUrl}
                    alt="Full body guide preview"
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <UserRound className="h-5 w-5 text-purple-300" aria-hidden="true" />
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11.5px] font-bold text-white">Optional Body Guide (On-Device Only)</p>
                <p className="text-[10.5px] leading-snug text-stone-400">
                  Helps you match a template. Never uploaded or saved.
                </p>
              </div>
              <button
                type="button"
                onClick={() => bodyPhotoInputRef.current?.click()}
                className={`min-h-10 shrink-0 cursor-pointer rounded-lg bg-white/10 px-2.5 text-[11px] font-semibold text-white hover:bg-white/15 ${FOCUS}`}
              >
                {bodyGuidePreviewUrl ? 'Change' : 'Add'}
              </button>
              {bodyGuidePreviewUrl && (
                <button
                  type="button"
                  onClick={handleRemoveBodyGuide}
                  aria-label="Remove full body guide"
                  className={`flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-white/5 text-rose-300 hover:bg-rose-950/60 ${FOCUS}`}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>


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
                <div
                  className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory pb-2 [-webkit-overflow-scrolling:touch]"
                  data-testid="avatar-look-horizontal-rail"
                >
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
                        className={`w-[calc((100%-0.625rem)/2)] shrink-0 snap-start overflow-hidden rounded-xl border bg-[#0A0D14] ${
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
                            loading="lazy"
                            decoding="async"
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

              {selectedTemplate && (
                <div className="space-y-2.5 rounded-xl border border-[#f5d77f]/35 bg-[#0A0D14] p-3">
                  <p className="text-xs font-bold text-white">
                    Selected: <span className="text-[#f5d77f]">{selectedTemplate.title}</span>
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={gatePausedLive}
                      onClick={() => setDesignSubAction('preview')}
                      className={`flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-xl px-2 py-1.5 text-center transition-colors disabled:opacity-45 ${
                        designSubAction === 'preview' && !gatePausedLive
                          ? 'border border-[#f5d77f] bg-[#f5d77f]/15 text-[#f5d77f]'
                          : 'border border-white/12 bg-white/5 text-stone-200 hover:bg-white/10'
                      } ${FOCUS}`}
                    >
                      <span className="text-[11.5px] font-extrabold">Preview My Look</span>
                      <span className="tabular-nums text-[10.5px] opacity-90">{previewQuoteCredits} Credits (once)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDesignSubAction('pending')}
                      className={`flex min-h-12 cursor-pointer flex-col items-center justify-center rounded-xl px-2 py-1.5 text-center transition-colors ${
                        designSubAction === 'pending' || gatePausedLive
                          ? 'border border-purple-400 bg-purple-500/20 text-purple-100'
                          : 'border border-white/12 bg-white/5 text-stone-200 hover:bg-white/10'
                      } ${FOCUS}`}
                    >
                      <span className="text-[11.5px] font-extrabold">Save Without Preview</span>
                      <span className="tabular-nums text-[10.5px] opacity-90">0 Credits Now</span>
                    </button>
                  </div>

                  {designSubAction === 'preview' && !gatePausedLive ? (
                    <div className="space-y-1 text-[11px] leading-snug text-stone-300">
                      <p>
                        One-time look setup: <strong className="tabular-nums text-[#f5d77f]">{previewQuoteCredits} Credits</strong> (no extra markup).
                        {previewQuoteBalance !== null && (
                          <span className="text-stone-400"> · Balance: <span className="tabular-nums">{previewQuoteBalance}</span></span>
                        )}
                      </p>
                      {previewQuoteLoading && <p className="text-stone-400">Checking live quote…</p>}
                      {previewQuoteError && <p className="text-rose-300">{previewQuoteError}</p>}
                    </div>
                  ) : (
                    <p className="text-[11px] leading-snug text-stone-400">
                      No credits are charged now. Your chosen look will be created during your first video generation, after you confirm the full itemized quote.
                    </p>
                  )}

                  {unknownPreviewJobId && (
                    <button
                      type="button"
                      disabled={checkingPreviewStatus}
                      onClick={handleCheckUnknownPreviewStatus}
                      className={`flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-amber-400/45 bg-amber-950/40 px-3 text-xs font-bold text-amber-100 hover:bg-amber-900/45 disabled:opacity-60 ${FOCUS}`}
                    >
                      {checkingPreviewStatus ? <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Clock className="h-3.5 w-3.5" aria-hidden="true" />}
                      <span>{checkingPreviewStatus ? 'Checking Status…' : 'Check Status'}</span>
                    </button>
                  )}
                </div>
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
            This photo is mine or I have clear permission to use it. Unauthorized impersonation is prohibited.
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
            This voice sample is mine or I have the speaker&apos;s clear permission. Unauthorized voice impersonation is prohibited.
          </PermissionRow>
        )}
        {needsReadyLookConsent && (
          <PermissionRow
            checked={readyLookConsentAccepted}
            onChange={(v) => {
              setReadyLookConsentAccepted(v);
              setFormError(null);
            }}
          >
            This photo shows the same person as my original Avatar photo, or a person whose explicit permission I have.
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
        {!needsPhotoConsent && !needsVoiceConsent && !needsReadyLookConsent && !needsHeadSwapConsent && (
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
            : isRunningAiPreview
            ? `Preview My Look (${previewQuoteCredits} Credits)`
            : isRunningAiPending
            ? 'Save Without Preview (0 Credits Now)'
            : isRunningReadyLookUpload
            ? 'Save Ready Look (0 Extra Credits)'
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
                decoding="async"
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

      {/* Compact Hindi Help Bottom Sheet (Closed by default) */}
      {helpSheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="यह कैसे काम करता है?"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-4"
        >
          <div className="w-full max-w-md rounded-t-3xl border border-white/15 bg-[#12151D] p-5 shadow-2xl sm:rounded-3xl">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20 sm:hidden" aria-hidden="true" />
            <div className="mb-3 flex items-center justify-between gap-3">
              <h3 className="text-base font-extrabold text-white">यह कैसे काम करता है?</h3>
              <button
                type="button"
                onClick={() => setHelpSheetOpen(false)}
                aria-label="Close help"
                className={`flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/15 ${FOCUS}`}
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="space-y-3 text-xs leading-relaxed text-stone-200">
              <div className="rounded-xl border border-white/10 bg-[#0A0D14] p-3">
                <p className="font-bold text-[#f5d77f]">1. Upload a Ready Look (तैयार लुक अपलोड करें)</p>
                <p className="mt-1 text-stone-300">
                  अगर आपके पास पहले से ही पसंदीदा कपड़े और बैकग्राउंड वाली फोटो है, तो उसे अपलोड करें। यह बिल्कुल मुफ्त (0 अतिरिक्त क्रेडिट) है और तुरंत सेव हो जाती है।
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#0A0D14] p-3">
                <p className="font-bold text-purple-300">2. Design with AI (नया लुक बनाएँ)</p>
                <p className="mt-1 text-stone-300">
                  अपनी पसंद का स्टाइल टेम्प्लेट चुनें और अपने चेहरे से नया लुक तैयार करें। आप इसे <strong>Preview My Look</strong> (4 क्रेडिट, एक बार) से अभी देख सकते हैं, या <strong>Save Without Preview</strong> (अभी 0 क्रेडिट — पहली वीडियो बनाते समय तैयार होगा) चुन सकते हैं।
                </p>
              </div>
              <div className="rounded-xl border border-white/10 bg-[#0A0D14] p-3">
                <p className="font-bold text-white">3. Original Photo (मूल फोटो)</p>
                <p className="mt-1 text-stone-300">
                  आप इस हिस्से को छोड़कर अपनी अपलोड की हुई फोटो जैसी है वैसी ही इस्तेमाल कर सकते हैं।
                </p>
              </div>
              <p className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 p-3 text-emerald-100">
                <strong>बार-बार उपयोग:</strong> एक बार तैयार हुआ लुक आपकी प्रोफाइल में सेव हो जाता है और आप इसे <strong>Sing / Lip-Sync</strong> और <strong>Speak My Script</strong> दोनों मोड में बिना दोबारा सेटअप शुल्क के इस्तेमाल कर सकते हैं।
              </p>
            </div>
            <button
              type="button"
              onClick={() => setHelpSheetOpen(false)}
              className={`mt-4 flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl text-sm font-extrabold ${GOLD_CTA} ${FOCUS}`}
            >
              Close
            </button>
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
