import React, { useState, useRef, useEffect } from 'react';
import { getDisplayedSpendableBalance } from '../utils/walletDisplay';
import {
  X,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  Check,
  Video as VideoIcon,
  Wand2,
  AlertCircle,
  Clock,
  Layers,
  ShieldCheck,
  Plus,
  Copy,
  HelpCircle,
  ChevronDown,
  ChevronUp,
  Sliders
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import {
  FaceSwapScene,
  FaceSwapGenerateRequest,
  Template,
  TutorialPlacementId,
  MAX_CUSTOMER_FREE_TEXT_LENGTH
} from '../types';
import { isVideoMedia } from '../utils/mediaUtils';
import { computeMultiPartSegments } from '../services/pricing/pricingService';
import { useLikenessPermission } from '../hooks/useLikenessPermission';
import { LikenessPermissionDialog } from './LikenessPermissionDialog';
import { isRealVideoMediaRef } from '../services/validation/templateReadiness';
import { FaceSwapHelpModal, TutorialPlayerModal, HowItWorksControls } from './FaceSwapHelpModal';
import {
  containsHindiOrHinglish,
  getEligibleCustomerOptions
} from '../services/validation/customOptionsHelper';
import {
  NEON_VIOLET_CARD_SURFACE,
  NEON_VIOLET_PANEL_SURFACE,
  NEON_VIOLET_OPTION_SURFACE,
  NEON_VIOLET_DROPZONE_SURFACE
} from '../utils/neonSurfaceClasses';

const MAX_FACESWAP_VIDEO_BYTES = 25 * 1024 * 1024;
const DEFAULT_FACESWAP_DURATION_SECONDS = 7;

export const FaceSwapModal: React.FC = () => {
  const {
    faceSwapModalOpen,
    setFaceSwapModalOpen,
    faceSwapInitialMode,
    faceSwapHelpOpen,
    setFaceSwapHelpOpen,
    faceSwapHelpPlacement,
    setFaceSwapHelpPlacement,
    openFaceSwapHelp,
    faceSwapScenes,
    templates,
    setSelectedTemplate,
    selectedFaceSwapScene,
    setSelectedFaceSwapScene,
    generateFaceSwapVideo,
    wallet,
    isAdmin,
    serverAdminVerified,
    setInsufficientCreditsModal,
    setPlansModalOpen,
    setTopUpModalOpen,
    hasActivePlan,
    isIntroEligible,
    introOfferState
  } = useApp();

  const isVerifiedAdminUser = Boolean(isAdmin && serverAdminVerified);

  const validCustomerScenes = faceSwapScenes.filter(
    (s) => s.isActive !== false && s.status !== 'draft' && isRealVideoMediaRef(s.sourceVideoPreview)
  );
  const activeScene =
    (selectedFaceSwapScene && isRealVideoMediaRef(selectedFaceSwapScene.sourceVideoPreview)
      ? selectedFaceSwapScene
      : null) || validCustomerScenes[0];

  // 1. Source Video State
  const [videoSourceMode, setVideoSourceMode] = useState<'upload' | 'preset'>('upload');
  const [sourceVideoFile, setSourceVideoFile] = useState<File | null>(null);
  const [sourceVideoBase64, setSourceVideoBase64] = useState<string | null>(null);
  const [selectedPresetVideo, setSelectedPresetVideo] = useState<string>(
    activeScene?.sourceVideoPreview || ''
  );

  // Duration & Trim State (7s default, Start/End trimmers inside Advanced Settings)
  const [detectedVideoDuration, setDetectedVideoDuration] = useState<number | null>(null);
  // Real length (floored) of the preset scene's source video, read from the file (server re-probes before generation).
  const [presetProbedDuration, setPresetProbedDuration] = useState<number | null>(null);
  const [ctaNotice, setCtaNotice] = useState<string | null>(null);
  const [startSeconds, setStartSeconds] = useState<number>(0);
  const [endSeconds, setEndSeconds] = useState<number>(DEFAULT_FACESWAP_DURATION_SECONDS);
  const [selectedResolution, setSelectedResolution] = useState<'480p' | '720p'>('480p');
  const [longVideoPreference, setLongVideoPreference] = useState<'auto_multipart' | 'single_continuous'>('auto_multipart');
  const [showAdvancedSettings, setShowAdvancedSettings] = useState<boolean>(false);

  // Face Reference Images (1 to 8 photos)
  const [referenceImages, setReferenceImages] = useState<string[]>([]);

  // Custom Instructions & Per-Scene Presets (Optional)
  const [customInstructions, setCustomInstructions] = useState<string>('');
  const [selectedCustomOptionIds, setSelectedCustomOptionIds] = useState<string[]>([]);

  // Required Likeness Consent
  const [likenessConsentAccepted, setLikenessConsentAccepted] = useState<boolean>(false);

  // Tutorial Modal State
  const [tutorialModalPlacement, setTutorialModalPlacement] = useState<TutorialPlacementId | null>(null);

  // Authoritative Credit Calculation (starts at 0 until server quote resolves)
  const [calculatedCredits, setCalculatedCredits] = useState<number>(0);
  const [quoteCostUsd, setQuoteCostUsd] = useState<number | null>(null);
  const [quoteUsdToInr, setQuoteUsdToInr] = useState<number | null>(null);
  const [quotePartCount, setQuotePartCount] = useState<number>(1);
  const [quoteModelUsed, setQuoteModelUsed] = useState<string>('hf_mult_motion_control_flash');
  const [isCalculating, setIsCalculating] = useState<boolean>(false);
  const [fxUnavailableMessage, setFxUnavailableMessage] = useState<string | null>(null);
  // Raw server/technical reason (never shown as the main message). Shown only inside a small
  // "Technical details" fold-out so the Owner / Manager can copy it when reporting a problem.
  const [fxTechDetail, setFxTechDetail] = useState<string | null>(null);

  // Price-Increase Confirmation State (409 flow)
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string | null>(null);
  const [priceConfirmation, setPriceConfirmation] = useState<{
    previousCredits: number;
    newRequiredCredits: number;
    idempotencyKey: string;
  } | null>(null);

  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copiedDetails, setCopiedDetails] = useState<boolean>(false);
  const [diagnosticDetails, setDiagnosticDetails] = useState<{
    httpStatus?: number;
    errorCode?: string;
    stage?: string;
    correlationId?: string;
    timestamp?: string;
    refunded?: boolean;
    isHtmlResponse?: boolean;
    contentType?: string;
    finalUrl?: string;
    redirected?: boolean;
  } | null>(null);

  const videoInputRef = useRef<HTMLInputElement>(null);
  const imagesInputRef = useRef<HTMLInputElement>(null);
  const consentSectionRef = useRef<HTMLDivElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement>(null);
  const [highlightConsent, setHighlightConsent] = useState<boolean>(false);
  const [showPermissionDialog, setShowPermissionDialog] = useState<boolean>(false);
  const [pendingSubmitOpts, setPendingSubmitOpts] = useState<{ confirmedCreditCost?: number; reuseIdempotencyKey?: string }>({});

  // Create Own (customer-uploaded video) = explicit checkbox next to Generate.
  // Template / preset scene = one-time server-recorded permission (no per-generation checkbox).
  const isCreateOwn = videoSourceMode === 'upload';
  const likenessPerm = useLikenessPermission(Boolean(faceSwapModalOpen) && !isCreateOwn);

  const handleReviewPermissions = () => {
    setHighlightConsent(true);
    setTimeout(() => {
      consentSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
    setTimeout(() => setHighlightConsent(false), 2600);
  };

  useEffect(() => {
    if (activeScene) {
      setSelectedPresetVideo(activeScene.sourceVideoPreview || '');
      const resInit = activeScene.resolution === '720p' ? '720p' : '480p';
      setSelectedResolution(resInit);
    }
  }, [activeScene]);

  useEffect(() => {
    if (!faceSwapModalOpen) return;
    setVideoSourceMode(faceSwapInitialMode === 'preset' ? 'preset' : 'upload');
    setPriceConfirmation(null);
    setPendingIdempotencyKey(null);
    setSelectedCustomOptionIds([]);
    if (faceSwapInitialMode === 'upload' && !selectedFaceSwapScene) {
      setSelectedPresetVideo('');
    }
    if (faceSwapInitialMode === 'preset' && activeScene) {
      const clipLen = Math.max(4, Math.round(activeScene.durationSeconds || DEFAULT_FACESWAP_DURATION_SECONDS));
      setStartSeconds(0);
      setEndSeconds(Math.min(DEFAULT_FACESWAP_DURATION_SECONDS, clipLen));
    }
  }, [faceSwapModalOpen, faceSwapInitialMode, selectedFaceSwapScene]);

  // Reset selected per-scene custom option IDs when switching scenes or source mode
  useEffect(() => {
    setSelectedCustomOptionIds([]);
  }, [activeScene?.id, videoSourceMode]);

  // Close nested sub-modals first, then FaceSwapModal on Escape
  useEffect(() => {
    if (!faceSwapModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (tutorialModalPlacement) {
        setTutorialModalPlacement(null);
        return;
      }
      if (faceSwapHelpOpen) {
        setFaceSwapHelpOpen(false);
        return;
      }
      if (priceConfirmation) {
        setPriceConfirmation(null);
        setPendingIdempotencyKey(null);
        return;
      }
      setFaceSwapModalOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [faceSwapModalOpen, tutorialModalPlacement, faceSwapHelpOpen, priceConfirmation, setFaceSwapHelpOpen, setFaceSwapModalOpen]);

  useEffect(() => {
    setPresetProbedDuration(null);
    const src = activeScene?.sourceVideoPreview;
    if (!faceSwapModalOpen || videoSourceMode !== 'preset' || !src) return;
    let cancelled = false;
    const vid = document.createElement('video');
    vid.preload = 'metadata';
    vid.muted = true;
    vid.onloadedmetadata = () => {
      if (!cancelled && Number.isFinite(vid.duration) && vid.duration >= 3.8) {
        setPresetProbedDuration(Math.max(4, Math.floor(vid.duration + 0.05)));
      }
    };
    vid.src = src;
    return () => {
      cancelled = true;
      vid.removeAttribute('src');
      vid.load();
    };
  }, [faceSwapModalOpen, videoSourceMode, activeScene?.id, activeScene?.sourceVideoPreview]);

  const clipTotalDuration =
    videoSourceMode === 'upload'
      ? Math.max(4, detectedVideoDuration || DEFAULT_FACESWAP_DURATION_SECONDS)
      : Math.max(4, Math.round(presetProbedDuration || activeScene?.durationSeconds || 15));

  const safeStart = Math.max(0, Math.min(startSeconds, Math.max(0, clipTotalDuration - 4)));
  const safeEnd = Math.max(safeStart + 4, Math.min(endSeconds, clipTotalDuration));
  const selectedDuration = Math.max(4, Math.round(safeEnd - safeStart));
  const isLongRange = selectedDuration > 15;
  const canUseSingleContinuous = selectedDuration <= 30;
  const multiPartSegments = isLongRange ? computeMultiPartSegments(safeStart, safeEnd) : [];

  // Move the uploaded-video preview to the start of the selected part whenever the range changes.
  useEffect(() => {
    const v = previewVideoRef.current;
    if (!v) return;
    try {
      if (v.currentTime < safeStart || v.currentTime > safeEnd) v.currentTime = safeStart;
    } catch {
      /* metadata not ready yet */
    }
  }, [safeStart, safeEnd]);

  const hasSourceForRange = Boolean(videoSourceMode === 'upload' ? sourceVideoBase64 : activeScene || selectedPresetVideo);
  const maxSelectableSeconds = clipTotalDuration;
  const formatClock = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t) % 60).padStart(2, '0')}`;
  const setSelectedLength = (len: number) => {
    const nextLen = Math.max(4, Math.min(maxSelectableSeconds, Math.round(len)));
    const nextStart = Math.min(safeStart, Math.max(0, maxSelectableSeconds - nextLen));
    setStartSeconds(nextStart);
    setEndSeconds(nextStart + nextLen);
  };

  // Dynamic server cost calculation whenever selection or resolution changes
  useEffect(() => {
    let isMounted = true;
    const fetchCost = async () => {
      setIsCalculating(true);
      setFxUnavailableMessage(null);
      setFxTechDetail(null);
      try {
        const effectiveLongPref =
          isLongRange && longVideoPreference === 'single_continuous' && canUseSingleContinuous
            ? 'single_continuous'
            : 'auto_multipart';
        const res = await fetch('/api/faceswap/calculate-cost', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            startSeconds: safeStart,
            endSeconds: safeEnd,
            durationSeconds: selectedDuration,
            sourceVideoDurationSeconds: clipTotalDuration,
            sceneId: videoSourceMode === 'preset' ? activeScene?.id : undefined,
            model: activeScene?.model,
            resolution: selectedResolution,
            longVideoPreference: effectiveLongPref
          })
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data && typeof data.credits === 'number' && data.credits > 0) {
          if (isMounted) {
            setCalculatedCredits(data.credits);
            setQuoteCostUsd(typeof data.costUsd === 'number' ? data.costUsd : null);
            setQuoteUsdToInr(typeof data.usdToInrRate === 'number' ? data.usdToInrRate : null);
            setQuotePartCount(Number(data.partCount || 1));
            setQuoteModelUsed(String(data.modelId || 'hf_mult_motion_control_flash'));
            setFxUnavailableMessage(null);
          }
        } else if (isMounted) {
          const rawReason = [data?.code, data?.error].filter(Boolean).join(' | ') || `HTTP ${res.status}`;
          if (res.status === 503 || data?.code === 'FX_RATE_EXPIRED') {
            setFxUnavailableMessage('Price is being refreshed. Please wait a moment and try again. Your credits are safe.');
            setFxTechDetail(`Live USD/INR exchange-rate could not be fetched by the server, so the credit price cannot be calculated safely. Generation is blocked on purpose (fail-closed) and nothing is charged. Raw reason: ${rawReason}`);
            setCalculatedCredits(0);
          } else if (data?.code === 'EVALUATION_ONLY') {
            setFxUnavailableMessage('This scene is not available right now. Please try another scene.');
            setFxTechDetail(`Scene model is flagged EVALUATION_ONLY (reserved for Owner testing, not for customers). Raw reason: ${rawReason}`);
            setCalculatedCredits(0);
          } else {
            setFxUnavailableMessage('We could not calculate the price for this selection. Please change the settings or try again.');
            setFxTechDetail(`Server quote request was rejected. Raw reason: ${rawReason}`);
          }
        }
      } catch (err) {
        if (isMounted) {
          setFxUnavailableMessage('Could not reach the server. Please check your internet connection and try again.');
          setFxTechDetail(`Network error while calling /api/faceswap/calculate-cost: ${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        if (isMounted) setIsCalculating(false);
      }
    };

    fetchCost();
    return () => {
      isMounted = false;
    };
  }, [
    safeStart,
    safeEnd,
    selectedDuration,
    clipTotalDuration,
    selectedResolution,
    longVideoPreference,
    isLongRange,
    canUseSingleContinuous,
    videoSourceMode,
    activeScene?.id,
    activeScene?.model
  ]);

  if (!faceSwapModalOpen) return null;

  const userBalance = getDisplayedSpendableBalance(wallet);
  const hasCredits = isVerifiedAdminUser || (calculatedCredits > 0 && userBalance >= calculatedCredits);

  // Handle Video Upload (Unified 25MB MP4/MOV limit)
  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMessage(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const isMp4OrMov =
      file.type === 'video/mp4' ||
      file.type === 'video/quicktime' ||
      /\.(mp4|mov)$/i.test(file.name);
    if (!isMp4OrMov) {
      setErrorMessage('केवल MP4 या MOV वीडियो अपलोड करें (Unsupported format). Only MP4 and MOV videos are supported.');
      return;
    }

    if (file.size > MAX_FACESWAP_VIDEO_BYTES) {
      setErrorMessage('Video size 25MB limit से ज्यादा है। कृपया 25MB से छोटा MP4/MOV वीडियो चुनें (Max 25MB).');
      return;
    }

    const tempVideoUrl = URL.createObjectURL(file);
    const tempVideo = document.createElement('video');
    tempVideo.preload = 'metadata';
    tempVideo.onloadedmetadata = () => {
      URL.revokeObjectURL(tempVideoUrl);
      const dur = tempVideo.duration;
      if (!Number.isFinite(dur) || dur < 3.8) {
        setErrorMessage(`Video is too short (${Number.isFinite(dur) ? dur.toFixed(1) : '0'}s). Minimum 4 seconds required.`);
        setSourceVideoFile(null);
        setSourceVideoBase64(null);
        setDetectedVideoDuration(null);
        return;
      }
      // Floor (never round UP) so the selectable range can never exceed the real video length.
      const roundedTotal = Math.max(4, Math.floor(dur + 0.05));
      setDetectedVideoDuration(roundedTotal);
      // Keep default selection strictly at 7s (or full clip if 4-6s); NEVER silently expand to full clip!
      setStartSeconds(0);
      setEndSeconds(Math.min(DEFAULT_FACESWAP_DURATION_SECONDS, roundedTotal));
      if (roundedTotal > 15) {
        setLongVideoPreference('auto_multipart');
      }
    };
    tempVideo.src = tempVideoUrl;

    setSourceVideoFile(file);
    const reader = new FileReader();
    reader.onload = (ev) => {
      setSourceVideoBase64(ev.target?.result as string);
    };
    reader.readAsDataURL(file);
  };

  // Handle Multiple Face Reference Images Upload (1 to 8 images)
  const handleImagesUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMessage(null);
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const remainingSlots = 8 - referenceImages.length;
    if (remainingSlots <= 0) {
      setErrorMessage('Maximum 8 reference images already selected.');
      return;
    }

    const filesToProcess = files.slice(0, remainingSlots);
    filesToProcess.forEach((file) => {
      if (file.size > 20 * 1024 * 1024) {
        setErrorMessage('One or more images exceed 20MB limit.');
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        if (ev.target?.result) {
          setReferenceImages((prev) => {
            if (prev.length >= 8) return prev;
            return [...prev, ev.target!.result as string];
          });
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const removeReferenceImage = (index: number) => {
    setReferenceImages((prev) => prev.filter((_, i) => i !== index));
  };

  const handleOpenPresetDetail = (scene: FaceSwapScene) => {
    const existingTemplate = templates.find(
      (t) => t.faceSwapSceneId === scene.id || t.id === scene.id
    );
    const sceneCover =
      scene.coverSource === 'original'
        ? scene.sourceVideoPreview
        : (scene.resultVideoPreview || scene.sourceVideoPreview);

    const targetTemplate: Template = existingTemplate || {
      id: scene.id,
      title: scene.title,
      type: 'video',
      category: 'Trending',
      cover: sceneCover,
      preview: sceneCover,
      sampleFaceThumbnail: scene.sampleFace,
      sampleBefore: scene.sourceVideoPreview,
      sampleResult: scene.resultVideoPreview,
      sampleAfter: scene.resultVideoPreview,
      description: scene.description,
      aspectRatio: scene.aspectRatio || '9:16',
      inputType: 'IMAGE_OR_VIDEO',
      requiredInputs: [
        {
          id: 'user_face',
          label: 'Upload Your Photo',
          type: 'image',
          description: 'Clear front-facing portrait photo'
        }
      ],
      creditCost: scene.creditCost || 45,
      durationSeconds: scene.durationSeconds || DEFAULT_FACESWAP_DURATION_SECONDS,
      resolutionLabel: scene.resolution || '480p',
      engine: 'AI_GENERATION',
      provider: scene.provider || 'higgsfield',
      adapter: scene.adapter || 'faceSwapAdapter',
      model: scene.model || 'hf_mult_motion_control_flash',
      workflow: scene.workflow || 'MOTION_TRANSFER',
      drivingVideoUrl: scene.sourceVideoPreview,
      sortOrder: 1,
      isFeatured: false,
      isActive: true,
      tags: scene.tags || ['Face Swap', 'Viral'],
      isFaceSwap: true,
      faceSwapSceneId: scene.id
    };

    setSelectedFaceSwapScene(scene);
    setFaceSwapModalOpen(false);
    setSelectedTemplate(targetTemplate);
  };

  const submitGenerationRequest = async (opts?: { confirmedCreditCost?: number; reuseIdempotencyKey?: string; skipPermissionCheck?: boolean }) => {
    setErrorMessage(null);
    const videoUrl = videoSourceMode === 'upload' ? sourceVideoBase64 : selectedPresetVideo;
    if (!videoUrl) {
      setErrorMessage('Please upload a source video (MP4/MOV, max 25MB) or select a preset scene.');
      return;
    }
    if (referenceImages.length === 0) {
      setErrorMessage('Please upload at least 1 face reference image (4–5 photos recommended).');
      return;
    }
    if (isCreateOwn && !likenessConsentAccepted) {
      setErrorMessage('Please tick the permission box above the Generate button before continuing.');
      handleReviewPermissions();
      return;
    }
    if (!isCreateOwn && likenessPerm.accepted !== true && !opts?.skipPermissionCheck) {
      // One-time permission is recorded server-side; ask once, then continue automatically.
      setPendingSubmitOpts(opts || {});
      setShowPermissionDialog(true);
      return;
    }
    if (!hasCredits && !opts?.confirmedCreditCost) {
      setInsufficientCreditsModal({
        open: true,
        requiredCredits: calculatedCredits,
        availableCredits: userBalance
      });
      return;
    }

    const activeIdemKey =
      opts?.reuseIdempotencyKey ||
      pendingIdempotencyKey ||
      `fsv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setPendingIdempotencyKey(activeIdemKey);

    setIsGenerating(true);
    setDiagnosticDetails(null);

    const payload: FaceSwapGenerateRequest = {
      sceneId: videoSourceMode === 'preset' ? activeScene?.id : undefined,
      sourceVideoUrl: videoSourceMode === 'preset' ? (activeScene?.sourceVideoPreview || selectedPresetVideo) : undefined,
      sourceVideoBase64: videoSourceMode === 'upload' ? sourceVideoBase64! : undefined,
      durationSeconds: selectedDuration,
      startSeconds: safeStart,
      endSeconds: safeEnd,
      resolution: selectedResolution,
      longVideoPreference:
        isLongRange && longVideoPreference === 'single_continuous' && canUseSingleContinuous
          ? 'single_continuous'
          : 'auto_multipart',
      confirmedCreditCost: opts?.confirmedCreditCost ?? (isVerifiedAdminUser ? 0 : calculatedCredits),
      // Create Own sends the customer's real checkbox value. Preset scenes rely on the server-recorded one-time permission.
      likenessConsentAccepted: isCreateOwn ? likenessConsentAccepted === true : undefined,
      idempotencyKey: activeIdemKey,
      faceReferenceBase64List: referenceImages,
      selectedCustomOptionIds:
        videoSourceMode === 'preset' && selectedCustomOptionIds.length > 0
          ? selectedCustomOptionIds
          : undefined,
      customInstructions: customInstructions.trim()
        ? customInstructions.trim().slice(0, MAX_CUSTOMER_FREE_TEXT_LENGTH)
        : undefined
    };

    const res = await generateFaceSwapVideo(payload);
    setIsGenerating(false);

    if (res.success) {
      setPriceConfirmation(null);
      setPendingIdempotencyKey(null);
      setFaceSwapModalOpen(false);
    } else if (res.errorCode === 'PRICE_INCREASE_CONFIRMATION_REQUIRED' && res.priceIncrease) {
      setPriceConfirmation({
        previousCredits: res.priceIncrease.previousCredits,
        newRequiredCredits: res.priceIncrease.newRequiredCredits,
        idempotencyKey: activeIdemKey
      });
    } else {
      setPendingIdempotencyKey(null);
      setErrorMessage(res.error || 'Face swap request failed');
      setDiagnosticDetails({
        httpStatus: res.httpStatus ?? 400,
        errorCode: res.errorCode || 'FACESWAP_FAILED',
        stage: res.stage || 'validation',
        correlationId: res.correlationId || `fsv_${Date.now()}`,
        timestamp: res.timestamp || new Date().toISOString(),
        refunded: res.refunded,
        isHtmlResponse: res.isHtmlResponse,
        contentType: res.contentType,
        finalUrl: res.finalUrl,
        redirected: res.redirected
      });
    }
  };

  const hasSourceVideo = Boolean(videoSourceMode === 'upload' ? sourceVideoBase64 : selectedPresetVideo);
  const missingInputsHint = !hasSourceVideo
    ? 'Upload source MP4/MOV video (max 25MB) or pick a preset'
    : referenceImages.length === 0
    ? 'Upload at least 1 face reference photo (4–5 recommended)'
    : isCreateOwn && !likenessConsentAccepted
    ? 'Tick the permission box above to continue'
    : !hasCredits
    ? `Need ${calculatedCredits} credits (Balance: ${userBalance})`
    : null;

  const isReadyToGenerate =
    hasSourceVideo &&
    referenceImages.length >= 1 &&
    (!isCreateOwn || likenessConsentAccepted) &&
    hasCredits &&
    !isCalculating &&
    !fxUnavailableMessage &&
    calculatedCredits > 0;

  return (
    <div className="fixed inset-0 z-50 bg-[#08080a] flex flex-col justify-between overflow-y-auto no-scrollbar">
      {/* Top Header */}
      <header className="sticky top-0 z-30 px-3 sm:px-4 lg:px-6 py-3 bg-[#08080a]/90 backdrop-blur-xl border-b border-white/5">
        <div className="max-w-6xl mx-auto w-full flex items-center justify-between gap-2">
        <button
          onClick={() => setFaceSwapModalOpen(false)}
          className="min-h-[36px] flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 text-stone-300 hover:text-white transition-colors text-xs font-semibold cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>

        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
          <h1 className="text-xs sm:text-sm font-bold text-white font-display tracking-wider uppercase truncate">
            Face &amp; Character Video
          </h1>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1b1914] border border-[#d4af37]/40 text-xs font-bold text-[#f5d77f]">
            <Sparkles className="w-3.5 h-3.5 fill-[#d4af37]" />
            <span>{userBalance} ✦</span>
          </div>
        </div>
        </div>
      </header>

      {/* Main Form Body */}
      <main className="max-w-2xl lg:max-w-6xl w-full mx-auto px-4 lg:px-6 py-5 space-y-5 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start pb-44 flex-1">
        {/* Architecture & Single Consolidated Help Bar */}
        <section className={`p-4 rounded-3xl ${NEON_VIOLET_CARD_SURFACE} space-y-2.5 lg:col-span-12`}>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#d4af37] text-black text-[10px] font-black uppercase tracking-wider">
              {quoteModelUsed === 'hf_genjutsu_motion_transfer_standard'
                ? 'Face & Character Swap · Standard'
                : 'Face & Character Swap'}
            </span>
            <span className="text-[10px] text-amber-200/90 font-mono font-bold">
              {hasSourceForRange ? `${selectedResolution} · ${selectedDuration}s selected` : `${selectedResolution} · 4s–15s+`}
              {quotePartCount > 1 ? ` · ${quotePartCount} Parts` : ''}
            </span>
          </div>
          <h2 className="text-base sm:text-lg font-bold text-white leading-snug">
            Motion Transfer Face &amp; Character Synthesis
          </h2>
          <p className="text-xs text-stone-300 leading-relaxed">
            Default 7-second clip selection keeps credits affordable. Customize trim, resolution, or notes in Advanced Settings.
          </p>
          <div className="pt-0.5">
            <HowItWorksControls
              placement={videoSourceMode === 'upload' ? 'faceswap_create_own' : 'faceswap_studio'}
              compact
              nowrap
              onOpenHelp={(pl) => openFaceSwapHelp(pl)}
              onOpenVideo={(pl) => setTutorialModalPlacement(pl)}
            />
          </div>
        </section>

        {/* Left Column on Desktop: Source Video, Face Photos, Advanced Options */}
        <div className="space-y-5 lg:col-span-7 min-w-0">
        {/* STEP 1: Source Video Selection & Start/End Trimming */}
        <section className={`space-y-3 p-4 rounded-3xl ${NEON_VIOLET_CARD_SURFACE}`}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="text-xs font-bold uppercase tracking-wider text-stone-200 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-[#ff9f00] text-black flex items-center justify-center text-[10px] font-black">1</span>
              <span>Select or Upload Source Video</span>
            </label>
            <div className="flex items-center p-0.5 rounded-full bg-[#10081c] border border-fuchsia-400/25 text-[10px] font-bold">
              <button
                type="button"
                onClick={() => setVideoSourceMode('upload')}
                className={`px-2.5 py-1 rounded-full transition-all cursor-pointer ${
                  videoSourceMode === 'upload' ? 'bg-[#d4af37] text-black shadow' : 'text-stone-400 hover:text-white'
                }`}
              >
                Upload Video
              </button>
              <button
                type="button"
                onClick={() => setVideoSourceMode('preset')}
                className={`px-2.5 py-1 rounded-full transition-all cursor-pointer ${
                  videoSourceMode === 'preset' ? 'bg-[#d4af37] text-black shadow' : 'text-stone-400 hover:text-white'
                }`}
              >
                Preset Scene
              </button>
            </div>
          </div>

          {videoSourceMode === 'upload' ? (
            <div>
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/quicktime,.mp4,.mov"
                className="hidden"
                onChange={handleVideoUpload}
              />
              {!sourceVideoBase64 ? (
                <div
                  onClick={() => videoInputRef.current?.click()}
                  className={`p-6 rounded-2xl border-2 border-dashed ${NEON_VIOLET_DROPZONE_SURFACE} text-center cursor-pointer transition-all`}
                >
                  <VideoIcon className="w-8 h-8 text-stone-400 mx-auto mb-2" />
                  <p className="text-xs font-bold text-white">Tap to upload your video (MP4 / MOV)</p>
                  <p className="text-[10px] text-stone-400 mt-1">
                    Max 25MB · MP4 or MOV only
                  </p>
                </div>
              ) : (
                <div className="relative rounded-2xl overflow-hidden bg-black aspect-video max-h-56 flex items-center justify-center border border-amber-500/40">
                  <video
                    ref={previewVideoRef}
                    src={sourceVideoBase64}
                    controls
                    playsInline
                    onLoadedMetadata={(e) => {
                      try { e.currentTarget.currentTime = safeStart; } catch { /* ignore */ }
                    }}
                    onTimeUpdate={(e) => {
                      const v = e.currentTarget;
                      // Keep preview inside the exact selected part.
                      if (v.currentTime >= safeEnd || v.currentTime < safeStart - 0.25) {
                        try { v.currentTime = safeStart; } catch { /* ignore */ }
                      }
                    }}
                    className="w-full h-full object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSourceVideoBase64(null);
                      setSourceVideoFile(null);
                      setDetectedVideoDuration(null);
                      setStartSeconds(0);
                      setEndSeconds(DEFAULT_FACESWAP_DURATION_SECONDS);
                    }}
                    className="absolute top-2 right-2 p-1.5 rounded-full bg-black/80 hover:bg-rose-900/80 text-white transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
              {validCustomerScenes.map((scene) => {
                const isSelected = activeScene?.id === scene.id || selectedPresetVideo === scene.sourceVideoPreview;
                const candidateMedia =
                  scene.coverSource === 'original'
                    ? scene.sourceVideoPreview
                    : (scene.resultVideoPreview || scene.sourceVideoPreview);
                const isVideo = isVideoMedia(candidateMedia);

                return (
                  <div
                    key={scene.id}
                    onClick={() => handleOpenPresetDetail(scene)}
                    className={`relative rounded-xl overflow-hidden aspect-[9/16] cursor-pointer transition-all ${
                      isSelected
                        ? 'luxury-irid-thin-selected'
                        : 'border border-white/10 opacity-75 hover:opacity-100'
                    }`}
                  >
                    {isVideo ? (
                      <video
                        src={candidateMedia}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-cover pointer-events-none"
                      />
                    ) : (
                      <img
                        src={candidateMedia}
                        alt={scene.title}
                        loading="lazy"
                        className="w-full h-full object-cover pointer-events-none"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent pointer-events-none" />
                    <div className="absolute bottom-1.5 inset-x-1.5 pointer-events-none">
                      <p className="text-[10px] font-bold text-white truncate">{scene.title}</p>
                      <span className="text-[9px] text-[#f5d77f] font-medium">{scene.category}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Selected Range Summary + Collapsible Advanced Settings */}
          <div className={`p-3.5 rounded-2xl ${NEON_VIOLET_PANEL_SURFACE} space-y-2.5 mt-3`}>
            {!hasSourceForRange ? (
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 space-y-1" data-testid="duration-capability-card">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Video length: 4s – 15s+ supported</span>
                </div>
                <p className="text-[10px] text-stone-300 leading-relaxed">
                  Minimum 4s, default 7s. Longer videos are automatically split into parts of up to 15s and joined in order.
                  Upload your video to pick the exact part — you can choose any length up to your video's real duration.
                </p>
              </div>
            ) : (
              <div className="space-y-2" data-testid="selected-duration-panel">
                <div className="flex items-end justify-between gap-2">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-stone-400 block">Selected Duration</span>
                    <span className="text-2xl font-black text-amber-300 font-mono tabular-nums leading-none">{selectedDuration}s</span>
                  </div>
                  <div className="text-right text-[10px] text-stone-400 leading-snug">
                    <span className="block font-mono text-stone-200">{formatClock(safeStart)} → {formatClock(safeEnd)}</span>
                    <span className="block">of {formatClock(maxSelectableSeconds)} · {selectedResolution}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease duration"
                    disabled={selectedDuration <= 4}
                    onClick={() => setSelectedLength(selectedDuration - 1)}
                    className={`w-9 h-9 rounded-xl ${NEON_VIOLET_OPTION_SURFACE} text-stone-100 font-black disabled:opacity-35 cursor-pointer`}
                  >
                    −
                  </button>
                  <input
                    type="range"
                    aria-label="Selected duration"
                    min={4}
                    max={Math.max(4, maxSelectableSeconds)}
                    step={1}
                    value={selectedDuration}
                    onChange={(e) => setSelectedLength(Number(e.target.value))}
                    className="flex-1 accent-[#d4af37] cursor-pointer"
                  />
                  <button
                    type="button"
                    aria-label="Increase duration"
                    disabled={selectedDuration >= maxSelectableSeconds}
                    onClick={() => setSelectedLength(selectedDuration + 1)}
                    className={`w-9 h-9 rounded-xl ${NEON_VIOLET_OPTION_SURFACE} text-stone-100 font-black disabled:opacity-35 cursor-pointer`}
                  >
                    +
                  </button>
                </div>
                <p className="text-[10px] text-stone-400">
                  {videoSourceMode === 'upload' ? 'Your video' : 'This scene'} is {maxSelectableSeconds}s — choose 4s to {maxSelectableSeconds}s.
                  {videoSourceMode === 'upload' ? ' Preview plays only the selected part.' : ''}
                </p>
              </div>
            )}

            {isLongRange && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 space-y-1">
                <div className="font-bold flex items-center justify-between">
                  <span>Long Video ({selectedDuration}s &gt; 15s)</span>
                  <span className="font-mono">
                    {quotePartCount > 1 ? `${quotePartCount} Parts` : 'Continuous ≤30s'}
                  </span>
                </div>
                {quotePartCount > 1 && multiPartSegments.length > 1 && (
                  <p className="text-[10px] text-amber-300/90 font-mono">
                    Split Plan: {multiPartSegments.map((seg) => `${seg.durationSeconds}s`).join(' + ')}
                  </p>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowAdvancedSettings((prev) => !prev)}
              className="w-full py-2 px-3 rounded-xl bg-fuchsia-950/35 hover:bg-fuchsia-900/45 border border-fuchsia-400/25 text-xs font-bold text-stone-100 flex items-center justify-between cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2">
                <Sliders className="w-3.5 h-3.5 text-[#d4af37]" />
                <span>Advanced Settings (Resolution, Start/End Trim{isLongRange ? ', Multi-Part' : ''})</span>
              </span>
              {showAdvancedSettings ? <ChevronUp className="w-4 h-4 text-stone-400" /> : <ChevronDown className="w-4 h-4 text-stone-400" />}
            </button>

            {showAdvancedSettings && (
              <div className="pt-2 space-y-3 border-t border-white/10">
                {/* Quality Selection: 480p / 720p only (1080p Unsupported) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-stone-300 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-amber-400" />
                      <span>Output Quality</span>
                    </span>
                    <span className="text-[10px] text-stone-400">1080p Unsupported</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['480p', '720p'] as const).map((res) => (
                      <button
                        key={res}
                        type="button"
                        onClick={() => setSelectedResolution(res)}
                        className={`py-2 px-3 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                          selectedResolution === res
                            ? 'bg-gradient-to-r from-[#f5d77f] to-[#d4af37] text-stone-950 font-black shadow'
                            : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                        }`}
                      >
                        {res} {res === '480p' ? '(Economy)' : '(HD 720p)'}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Start & End Time Trimmers */}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-stone-300 mb-1">
                      <span className="font-bold">Start Time</span>
                      <span className="font-mono text-amber-300">{safeStart}s</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, clipTotalDuration - 4)}
                      step={1}
                      value={safeStart}
                      onChange={(e) => {
                        const nextStart = Number(e.target.value);
                        setStartSeconds(nextStart);
                        if (endSeconds < nextStart + 4) {
                          setEndSeconds(Math.min(clipTotalDuration, nextStart + 4));
                        }
                      }}
                      className="w-full accent-[#d4af37] cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-[11px] text-stone-300 mb-1">
                      <span className="font-bold">End Time</span>
                      <span className="font-mono text-amber-300">{safeEnd}s</span>
                    </div>
                    <input
                      type="range"
                      min={Math.min(clipTotalDuration, safeStart + 4)}
                      max={clipTotalDuration}
                      step={1}
                      value={safeEnd}
                      onChange={(e) => {
                        const nextEnd = Number(e.target.value);
                        setEndSeconds(Math.max(safeStart + 4, nextEnd));
                      }}
                      className="w-full accent-[#d4af37] cursor-pointer"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between text-[10px] text-stone-400">
                  <span>Clip Duration: {clipTotalDuration}s · Selected: {selectedDuration}s</span>
                  <button
                    type="button"
                    onClick={() => {
                      setStartSeconds(0);
                      setEndSeconds(Math.min(DEFAULT_FACESWAP_DURATION_SECONDS, clipTotalDuration));
                    }}
                    className="text-amber-300 hover:underline font-bold cursor-pointer"
                  >
                    Reset to Default 7s
                  </button>
                </div>

                {/* Multi-Part vs Single Continuous Toggle for > 15s */}
                {isLongRange && (
                  <div className="space-y-1.5 pt-1 border-t border-white/10">
                    <span className="text-[11px] font-bold text-stone-300 block">
                      Long Range Mode (&gt;15s)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setLongVideoPreference('auto_multipart')}
                        className={`p-2 rounded-xl text-left text-[11px] border transition-all cursor-pointer ${
                          longVideoPreference === 'auto_multipart' || !canUseSingleContinuous
                            ? 'bg-[#d4af37]/20 border-[#d4af37] text-white'
                            : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                        }`}
                      >
                        <span className="font-bold block">Auto Multi-Part (Cheaper)</span>
                        <span className="text-[10px] text-stone-400">Split into 15s parts</span>
                      </button>
                      <button
                        type="button"
                        disabled={!canUseSingleContinuous}
                        onClick={() => canUseSingleContinuous && setLongVideoPreference('single_continuous')}
                        className={`p-2 rounded-xl text-left text-[11px] border transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          longVideoPreference === 'single_continuous' && canUseSingleContinuous
                            ? 'bg-[#d4af37]/20 border-[#d4af37] text-white'
                            : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                        }`}
                      >
                        <span className="font-bold block">Single Continuous ≤30s</span>
                        <span className="text-[10px] text-stone-400">
                          {canUseSingleContinuous ? 'Single smooth clip' : 'Unavailable >30s'}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* STEP 2: 1 to 8 Face Reference Images (Recommended 4-5) */}
        <section className={`space-y-3 p-4 rounded-3xl ${NEON_VIOLET_CARD_SURFACE}`}>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="text-xs font-bold uppercase tracking-wider text-stone-200 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-[#ff9f00] text-black flex items-center justify-center text-[10px] font-black">2</span>
              <span>Upload Face Photos ({referenceImages.length}/8)</span>
            </label>
            <span className="text-[10px] font-semibold text-amber-300/90">
              4–5 Photos Recommended
            </span>
          </div>

          <input
            ref={imagesInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleImagesUpload}
          />

          <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 pt-1">
            {referenceImages.map((imgUrl, idx) => (
              <div
                key={idx}
                className="relative rounded-xl overflow-hidden aspect-square border border-[#d4af37]/60 group shadow-md"
              >
                <img src={imgUrl} alt={`Ref ${idx + 1}`} className="w-full h-full object-cover" />
                <span className="absolute bottom-1 left-1 px-1 rounded bg-black/80 text-[8px] font-bold text-amber-300">
                  #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => removeReferenceImage(idx)}
                  className="absolute top-1 right-1 p-1 rounded-full bg-black/70 hover:bg-rose-900 text-white transition-colors cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}

            {referenceImages.length < 8 && (
              <button
                type="button"
                onClick={() => imagesInputRef.current?.click()}
                className={`rounded-xl border-2 border-dashed ${NEON_VIOLET_DROPZONE_SURFACE} aspect-square flex flex-col items-center justify-center text-stone-200 hover:text-white transition-all cursor-pointer`}
              >
                <Plus className="w-5 h-5 mb-0.5 text-amber-300" />
                <span className="text-[9px] font-bold uppercase">Add</span>
              </button>
            )}
          </div>
        </section>
        </div>

        {/* Right Column on Desktop: Options, Sticky Cost Summary & Diagnostics */}
        <div className="space-y-4 lg:col-span-5 lg:sticky lg:top-20 min-w-0">
        {/* STEP 3: Advanced Settings (Custom Instructions & Required Consent inside collapsible drawer) */}
        <section className={`p-4 rounded-3xl ${NEON_VIOLET_CARD_SURFACE} space-y-2.5`}>
          <button
            type="button"
            onClick={() => setShowAdvancedSettings((prev) => !prev)}
            className="w-full flex items-center justify-between gap-2 flex-wrap cursor-pointer text-left"
          >
            <span className="text-xs font-bold uppercase tracking-wider text-stone-200 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-[#d4af37]" />
              <span>Options</span>
            </span>
            <span className="flex items-center gap-2">
              {showAdvancedSettings ? <ChevronUp className="w-4 h-4 text-stone-400" /> : <ChevronDown className="w-4 h-4 text-stone-400" />}
            </span>
          </button>

          {showAdvancedSettings && (
            <div className="space-y-3 pt-2 border-t border-white/10">
              {videoSourceMode === 'preset' && activeScene && (() => {
                const scenePresetOptions = getEligibleCustomerOptions(activeScene);
                if (scenePresetOptions.length === 0) return null;
                return (
                  <div className="space-y-2 pb-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-stone-200">
                        Scene Presets ({selectedCustomOptionIds.length}/{scenePresetOptions.length})
                      </span>
                      {selectedCustomOptionIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedCustomOptionIds([])}
                          className="text-[10px] font-semibold text-amber-300 hover:text-amber-200 underline cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {scenePresetOptions.map((opt) => {
                        const isSelected = selectedCustomOptionIds.includes(opt.id);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setSelectedCustomOptionIds((prev) =>
                                prev.includes(opt.id)
                                  ? prev.filter((id) => id !== opt.id)
                                  : [...prev, opt.id]
                              )
                            }
                            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                              isSelected
                                ? 'bg-[#d4af37]/20 border-[#d4af37] text-[#f5d77f]'
                                : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                            }`}
                          >
                            {isSelected ? '✓ ' : '+ '}
                            {opt.labelEn}
                            {opt.labelHi && opt.labelHi !== opt.labelEn ? ` · ${opt.labelHi}` : ''}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-stone-200">
                    Custom Instructions (Optional)
                  </label>
                  <span className="text-[10px] text-stone-400">
                    {customInstructions.length}/{MAX_CUSTOMER_FREE_TEXT_LENGTH}
                  </span>
                </div>
                <div className="relative rounded-2xl p-2.5 luxury-input-focus focus-within:border-[#f5d77f]/70">
                  <textarea
                    value={customInstructions}
                    onChange={(e) =>
                      setCustomInstructions(e.target.value.slice(0, MAX_CUSTOMER_FREE_TEXT_LENGTH))
                    }
                    placeholder="Optional: e.g. Keep natural skin tone, soft lighting, or leave blank..."
                    rows={2}
                    maxLength={MAX_CUSTOMER_FREE_TEXT_LENGTH}
                    className="w-full bg-transparent text-xs text-white placeholder-stone-500 focus:outline-none resize-none leading-relaxed"
                  />
                </div>
                {containsHindiOrHinglish(customInstructions) && (
                  <p className="text-[10px] text-amber-200/80 leading-relaxed">
                    हिंदी / Hinglish निर्देश सुरक्षित रूप से सहेजे जाएंगे (सामान्य बदलाव स्थानीय नियम से समझे जाते हैं; जटिल निर्देशों के लिए आसान अंग्रेज़ी लिखना बेहतर रहेगा)।
                  </p>
                )}
              </div>

            </div>
          )}
        </section>

        {/* STEP 5: Authoritative Real-Time Cost Calculation Card */}
        <section className={`p-4 rounded-3xl ${NEON_VIOLET_CARD_SURFACE} space-y-3`}>
          {isVerifiedAdminUser && (
            <div className="rounded-2xl border border-emerald-500/45 bg-emerald-950/45 px-3.5 py-2.5 text-xs text-emerald-100 space-y-0.5">
              <div className="flex items-center gap-2 font-extrabold tracking-wide text-emerald-300">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED</span>
              </div>
              <p className="text-[11px] text-emerald-200/90">
                {typeof quoteCostUsd === 'number'
                  ? `Actual Provider Cost: $${quoteCostUsd.toFixed(4)} USD${
                      typeof quoteUsdToInr === 'number' && quoteUsdToInr > 0
                        ? ` (~₹${(quoteCostUsd * quoteUsdToInr).toFixed(2)} INR)`
                        : ''
                    } · Customer Price Ref: ${calculatedCredits} Credits`
                  : 'Server-verified Owner/Admin session · 0 wallet credits deducted.'}
              </p>
            </div>
          )}

          <div className="flex items-center justify-between text-xs">
            <span className="text-stone-300 font-bold uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>Authoritative Credit Cost</span>
            </span>
            <span className="text-[11px] font-mono text-stone-400">
              {selectedResolution} · {selectedDuration}s{quotePartCount > 1 ? ` (${quotePartCount} Parts)` : ''}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className={`p-3 rounded-2xl ${NEON_VIOLET_PANEL_SURFACE} flex items-center justify-between`}>
              <div>
                <span className="text-[10px] uppercase font-bold text-stone-400 block">Required</span>
                <span className="text-xl font-black text-amber-300 font-mono tabular-nums">
                  {isCalculating
                    ? 'Calculating...'
                    : isVerifiedAdminUser
                    ? '0 ✦'
                    : calculatedCredits > 0
                    ? `${calculatedCredits} ✦`
                    : fxUnavailableMessage
                    ? 'Updating...'
                    : 'Quote Pending'}
                </span>
                <span className="text-[9px] text-stone-400 block">
                  {isCalculating
                    ? 'Fetching live quote…'
                    : isVerifiedAdminUser
                    ? calculatedCredits > 0
                      ? `Admin Free Test (User: ${calculatedCredits}✦)`
                      : 'Admin Free Test'
                    : fxUnavailableMessage
                    ? 'Price updating…'
                    : 'Credits Only'}
                </span>
              </div>
              <div className="w-8 h-8 rounded-full bg-amber-500/20 flex items-center justify-center text-amber-400">
                <Sparkles className="w-4 h-4 fill-current" />
              </div>
            </div>

            <div className={`p-3 rounded-2xl luxury-irid-thin flex items-center justify-between ${
              hasCredits ? 'ring-1 ring-emerald-500/25' : 'ring-1 ring-rose-500/25'
            }`}>
              <div>
                <span className="text-[10px] uppercase font-bold text-stone-400 block">Your Balance</span>
                <span className={`text-xl font-black font-mono ${hasCredits ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {userBalance} ✦
                </span>
                <span className="text-[9px] text-stone-500 block">
                  {isVerifiedAdminUser
                    ? 'Admin Free Test'
                    : hasCredits
                    ? 'Eligible to run'
                    : 'Top-up needed'}
                </span>
              </div>
              <div className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center text-stone-300">
                {hasCredits ? <Check className="w-4 h-4 text-emerald-400" /> : <AlertCircle className="w-4 h-4 text-rose-400" />}
              </div>
            </div>
          </div>

          {!hasCredits && calculatedCredits > 0 && (
            <div className="pt-2 space-y-2" data-testid="credit-shortfall-options">
              <p className="text-[11px] text-amber-200 leading-relaxed">
                {selectedDuration}s needs {calculatedCredits} credits; you have {userBalance}. Shorten the video or add credits.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={selectedDuration <= 4}
                  onClick={() => {
                    setShowAdvancedSettings(true);
                    // Shorter selection is the quickest fix; quote and billable parts update automatically.
                    if (selectedDuration > 4) setSelectedLength(Math.max(4, Math.min(selectedDuration - 1, 15)));
                  }}
                  className={`py-2 px-3 rounded-xl ${NEON_VIOLET_OPTION_SURFACE} text-stone-100 text-xs font-black cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
                >
                  Trim Video
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (hasActivePlan) {
                      setTopUpModalOpen(true);
                    } else {
                      setPlansModalOpen(true);
                    }
                  }}
                  className="py-2 px-3 rounded-xl bg-gradient-to-r from-amber-400 to-[#d4af37] text-black text-xs font-black flex items-center justify-center gap-1.5 shadow-md cursor-pointer"
                >
                  <span>Top Up Credits</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              {!hasActivePlan && (
                <p className="text-[10px] text-stone-400">
                  {introOfferState === 'pending_reconciliation'
                    ? 'Verify Pending ₹1 Payment'
                    : isIntroEligible
                    ? 'Unlock Credits · ₹1 Intro Offer'
                    : 'Unlock Credits · View Plans'}
                </p>
              )}
            </div>
          )}
        </section>

        {errorMessage && (
          <div className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/30 text-rose-200 text-xs space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-300 font-bold">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>Face Swap Request Diagnostic</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const statusVal = diagnosticDetails?.httpStatus ?? 400;
                  const statusStr = statusVal === 0 ? '0 (Network / Proxy Interception)' : String(statusVal);
                  const safeLog = JSON.stringify({
                    reportType: 'AI Prime Studio FaceSwap Diagnostic Report',
                    sceneId: activeScene?.id || 'custom_upload',
                    selectedDuration,
                    startSeconds: safeStart,
                    endSeconds: safeEnd,
                    resolution: selectedResolution,
                    httpStatus: statusStr,
                    errorCode: diagnosticDetails?.errorCode || 'FACESWAP_FAILED',
                    stage: diagnosticDetails?.stage || 'validation',
                    correlationId: diagnosticDetails?.correlationId || 'N/A',
                    error: errorMessage,
                    timestamp: diagnosticDetails?.timestamp || new Date().toISOString()
                  }, null, 2);
                  navigator.clipboard?.writeText(safeLog);
                  setCopiedDetails(true);
                  setTimeout(() => setCopiedDetails(false), 2000);
                }}
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-stone-300 hover:text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
              >
                {copiedDetails ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedDetails ? 'Copied' : 'Copy Details'}</span>
              </button>
            </div>
            <p className="text-xs text-rose-200 leading-relaxed">{errorMessage}</p>
          </div>
        )}

        {fxUnavailableMessage && (
          <div className="p-3 rounded-2xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
            <div className="min-w-0 space-y-1">
              <span className="block">{fxUnavailableMessage}</span>
              {fxTechDetail && (
                <details className="text-[10px] text-amber-200/70">
                  <summary className="cursor-pointer select-none underline underline-offset-2">Technical details (for support)</summary>
                  <p className="mt-1 break-words select-text leading-relaxed">{fxTechDetail}</p>
                </details>
              )}
            </div>
          </div>
        )}
        </div>
      </main>

      {/* Sticky Bottom Generate Button (Static subtle gold border when disabled) */}
      <footer className="sticky bottom-0 inset-x-0 z-40 p-4 lg:px-6 lg:py-3 pb-[calc(1rem+env(safe-area-inset-bottom))] bg-[#171B24]/95 backdrop-blur-xl border-t border-[#282C37]">
        <div className="max-w-md lg:max-w-6xl mx-auto space-y-2 lg:space-y-0 lg:flex lg:items-center lg:justify-between lg:gap-6">
          <div className="space-y-2 lg:flex-1 lg:min-w-0">
          {isCreateOwn && (
            <div
              ref={consentSectionRef}
              className={`rounded-xl px-3 py-2 transition-all ${
                highlightConsent
                  ? 'bg-[#12151D] border border-[#d4af37] ring-2 ring-[#d4af37]/60 shadow-[0_0_20px_rgba(212,175,55,0.35)]'
                  : NEON_VIOLET_PANEL_SURFACE
              }`}
            >
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  data-testid="create-own-consent"
                  checked={likenessConsentAccepted}
                  onChange={(e) => setLikenessConsentAccepted(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#d4af37] shrink-0 cursor-pointer"
                />
                <span className="text-[11px] text-stone-200 leading-snug">
                  I own or have clear permission to use these photos and video. Unauthorized impersonation is prohibited.
                </span>
              </label>
            </div>
          )}
          {ctaNotice && (
            <div role="alert" data-testid="cta-problem-notice" className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-100 text-[11px] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="leading-snug">{ctaNotice}</span>
            </div>
          )}
          </div>
          <div className="space-y-1.5 lg:w-[390px] lg:shrink-0">
          <button
            type="button"
            onClick={() => {
              if (isGenerating) return;
              const problem = fxUnavailableMessage || (isCalculating ? 'Calculating your price — please wait a moment.' : null) || missingInputsHint || (calculatedCredits <= 0 ? 'Price is not available yet. Please try again in a moment.' : null);
              if (!isReadyToGenerate && problem) {
                setCtaNotice(problem);
                if (isCreateOwn && !likenessConsentAccepted && hasSourceVideo && referenceImages.length > 0) handleReviewPermissions();
                return;
              }
              setCtaNotice(null);
              submitGenerationRequest();
            }}
            aria-disabled={isGenerating || !isReadyToGenerate}
            disabled={isGenerating}
            className="w-full min-h-[44px] py-3.5 sm:py-4 px-5 sm:px-6 rounded-2xl text-base font-black flex items-center justify-between shadow-2xl luxury-cta-primary cursor-pointer"

          >
            <span className="luxury-sheen" aria-hidden="true" />
            <div className="relative z-[1] flex items-center gap-2 min-w-0">
              <Wand2 className="w-5 h-5 fill-current shrink-0" />
              <span className="text-sm sm:text-base truncate">
                {isGenerating
                  ? 'Creating your video...'
                  : fxUnavailableMessage
                  ? 'Price updating — try again'
                  : `Generate Face Video (${selectedDuration}s)`}
              </span>
            </div>

            <div className="relative z-[1] flex items-center gap-1 px-3 py-1 rounded-xl bg-black/55 text-[#f5d77f] border border-[#d4af37]/45 text-xs font-bold tabular-nums shrink-0">
              <span>
                {isCalculating
                  ? 'Calculating...'
                  : isVerifiedAdminUser
                  ? '0 Credits (Admin)'
                  : calculatedCredits > 0
                  ? `${calculatedCredits} Credits`
                  : fxUnavailableMessage
                  ? 'Updating...'
                  : 'Quote Pending'}
              </span>
            </div>
          </button>

          <div className="flex items-center justify-center gap-2 flex-wrap text-[11px] text-center text-stone-400">
            <span>
              {fxUnavailableMessage
                ? fxUnavailableMessage
                : missingInputsHint
                ? missingInputsHint
                : isVerifiedAdminUser
                ? 'ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED.'
                : '100% automatic credit refund if generation fails.'}
            </span>
            {hasSourceForRange && calculatedCredits > 0 && !fxUnavailableMessage && (
              <span className="text-stone-300" data-testid="result-length-line">
                · Result: {selectedDuration}s video{quotePartCount > 1 ? ` (${quotePartCount} parts)` : ''} ·{' '}
                {isVerifiedAdminUser
                  ? `0 Credits (Admin${typeof quoteCostUsd === 'number' ? ` · Est. $${quoteCostUsd.toFixed(4)} USD` : ''})`
                  : `${calculatedCredits} credits`}
              </span>
            )}
          </div>
          </div>
        </div>
      </footer>

      {/* 409 Price Increase Confirmation Modal */}
      {priceConfirmation && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className={`max-w-sm w-full ${NEON_VIOLET_PANEL_SURFACE} border-[#d4af37]/50 rounded-3xl p-5 space-y-4 shadow-2xl`}>
            <h3 className="text-base font-extrabold text-white">Credit Cost Updated</h3>
            <p className="text-xs text-stone-300 leading-relaxed">
              Server routing / clip range recalculation updated the required credits from{' '}
              <strong className="text-stone-100">{priceConfirmation.previousCredits} Credits</strong> to{' '}
              <strong className="text-[#f5d77f]">{priceConfirmation.newRequiredCredits} Credits</strong>.
              आपकी पुष्टि के बिना कोई अतिरिक्त क्रेडिट नहीं काटा गया है।
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setPriceConfirmation(null);
                  setPendingIdempotencyKey(null);
                }}
                className="flex-1 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-stone-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const confirmCredits = priceConfirmation.newRequiredCredits;
                  const idem = priceConfirmation.idempotencyKey;
                  setCalculatedCredits(confirmCredits);
                  setPriceConfirmation(null);
                  submitGenerationRequest({
                    confirmedCreditCost: confirmCredits,
                    reuseIdempotencyKey: idem
                  });
                }}
                className="flex-1 py-2.5 rounded-xl gold-button text-xs font-black cursor-pointer"
              >
                Confirm {priceConfirmation.newRequiredCredits} ✦
              </button>
            </div>
          </div>
        </div>
      )}

      <LikenessPermissionDialog
        open={showPermissionDialog}
        saving={likenessPerm.saving}
        error={likenessPerm.error}
        onCancel={() => setShowPermissionDialog(false)}
        onConfirm={async () => {
          const ok = await likenessPerm.accept();
          if (ok) {
            setShowPermissionDialog(false);
            // Server now holds the permission record; continue the original request.
            submitGenerationRequest({ ...pendingSubmitOpts, skipPermissionCheck: true });
          }
        }}
      />

      <FaceSwapHelpModal
        isOpen={faceSwapHelpOpen}
        placement={faceSwapHelpPlacement}
        onClose={() => setFaceSwapHelpOpen(false)}
      />

      <TutorialPlayerModal
        isOpen={Boolean(tutorialModalPlacement)}
        onClose={() => setTutorialModalPlacement(null)}
        placement={tutorialModalPlacement || 'faceswap_create_own'}
      />
    </div>
  );
};
