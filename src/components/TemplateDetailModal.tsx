import React, { useState, useRef, useEffect } from 'react';
import { getDisplayedSpendableBalance } from '../utils/walletDisplay';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Plus,
  Sparkles,
  Check,
  AlertCircle,
  Play,
  Pause,
  ArrowRight,
  Image as ImageIcon,
  Camera,
  Layers,
  ChevronRight,
  ChevronLeft,
  Volume2,
  VolumeX,
  Copy,
  ShieldCheck,
  RefreshCw,
  Wallet,
  Trash2,
  Users,
  Video as VideoIcon,
  ChevronDown,
  ChevronUp,
  Sliders
} from 'lucide-react';
import { Template, TemplateInputDef, FxRateStatus } from '../types';
import {
  normalizeTemplateReadinessStatus,
  getBilingualCustomizationChips,
  isSmartCanvasCustomization,
  resolveTemplateInputSlots,
  isOptionalPartnerTemplate,
  supportsOptionalPartner
} from '../services/validation/templateReadiness';
import {
  getEligibleCustomerOptions,
  containsHindiOrHinglish
} from '../services/validation/customOptionsHelper';
import { useApp } from '../context/AppContext';
import { useLikenessPermission } from '../hooks/useLikenessPermission';
import { LikenessPermissionDialog } from './LikenessPermissionDialog';
import { isVideoMedia } from '../utils/mediaUtils';
import {
  calculateAuthoritativeTemplateCost,
  calculateCustomerTemplateQuote,
  calculateEstimatedProviderCostUsd,
  calculateMultiPartFaceSwapQuote,
  computeMultiPartSegments,
  getRegisteredModelEntry,
  MODEL_REGISTRY,
  resolveCanonicalModelId,
  resolveTemplateCapability
} from '../services/pricing/pricingService';
import { WatchVideoButton, TutorialPlayerModal, HowItWorksControls } from './FaceSwapHelpModal';
import { queueHdDownload, protectMediaUrl, unprotectMediaUrl, isCachedBlobUrl } from '../services/media/hdDownloadQueue';
import {
  AdaptiveQualityMode,
  AdaptiveQualityTier,
  evaluateAdaptiveQualityDecision,
  getNetworkPlaybackProfile,
  mediaPlaybackCoordinator,
  reportMediaPlaybackIssue,
  resolveAdaptiveVideoSources,
  subscribeNetworkProfileChange
} from '../services/media/mediaPlaybackManager';
import {
  buildDiscoverableCatalog,
  isVideoTemplateItem,
  selectRelatedTemplates
} from '../utils/templateCatalogFilter';
import {
  NEON_VIOLET_CARD_SURFACE,
  NEON_VIOLET_PANEL_SURFACE,
  NEON_VIOLET_OPTION_SURFACE,
  NEON_VIOLET_DROPZONE_SURFACE
} from '../utils/neonSurfaceClasses';

export const TemplateDetailModal: React.FC = () => {
  const {
    selectedTemplate,
    setSelectedTemplate,
    templates,
    wallet,
    user,
    triggerHighIntentAction,
    createGeneration,
    setInsufficientCreditsModal,
    faceSwapScenes,
    openFaceSwapModal,
    generateFaceSwapVideo,
    generationGate,
    isAdmin,
    serverAdminVerified
  } = useApp();

  // Multi-input slot state: maps slot ID -> base64/URL data
  const [inputSlots, setInputSlots] = useState<Record<string, string>>({});
  const [activePickingSlot, setActivePickingSlot] = useState<TemplateInputDef | null>(null);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isPlayingVideo, setIsPlayingVideo] = useState(true);
  const [isVideoMuted, setIsVideoMuted] = useState(true);
  const [needsUserSoundInteraction, setNeedsUserSoundInteraction] = useState(true);
  const [isVideoLoading, setIsVideoLoading] = useState(true);
  const [videoError, setVideoError] = useState(false);
  const [activeVideoTab, setActiveVideoTab] = useState<'before' | 'after'>('after');
  const [customPrompt, setCustomPrompt] = useState('');
  const [selectedCustomOptionIds, setSelectedCustomOptionIds] = useState<string[]>([]);
  const [copiedError, setCopiedError] = useState(false);
  const [liveFxStatus, setLiveFxStatus] = useState<FxRateStatus | null>(null);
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

  // Draggable BEFORE/AFTER comparison slider state (Photo templates)
  const [sliderPosition, setSliderPosition] = useState<number>(50);
  const [isDraggingSlider, setIsDraggingSlider] = useState<boolean>(false);
  const sliderContainerRef = useRef<HTMLDivElement>(null);

  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoPlayerRef = useRef<HTMLVideoElement>(null);
  const [faceRefPhotos, setFaceRefPhotos] = useState<string[]>([]);
  const faceSwapMultiInputRef = useRef<HTMLInputElement>(null);

  const [networkProfile, setNetworkProfile] = useState(() => getNetworkPlaybackProfile());
  useEffect(() => subscribeNetworkProfileChange(setNetworkProfile), []);

  const [qualityMode, setQualityMode] = useState<AdaptiveQualityMode>('auto');
  const [activeQualityTier, setActiveQualityTier] = useState<AdaptiveQualityTier>(() =>
    !networkProfile.saveData && !networkProfile.isSlowNetwork && networkProfile.tier === 'high' ? '720p' : '480p'
  );
  const [useRawFallback, setUseRawFallback] = useState<boolean>(false);
  const pendingSeekResumeRef = useRef<{ time: number; muted: boolean; wasPlaying: boolean } | null>(null);
  const stallStartedAtRef = useRef<number | null>(null);
  const stallTimestampsRef = useRef<number[]>([]);
  const cleanPlaySecondsRef = useRef<number>(0);
  const lastQualitySwitchAtRef = useRef<number>(0);

  // Fetch live USD/INR FX status when modal opens
  useEffect(() => {
    if (!selectedTemplate?.id) return;
    let active = true;
    fetch('/api/pricing/fx')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.fxStatus) {
          setLiveFxStatus(data.fxStatus);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedTemplate?.id]);

  // Reset inputs when selected template changes
  useEffect(() => {
    setInputSlots({});
    setUploadError(null);
    setDiagnosticDetails(null);
    setIsPickerOpen(false);
    setActivePickingSlot(null);
    setIsPlayingVideo(true);
    setIsVideoMuted(true);
    setNeedsUserSoundInteraction(true);
    setIsVideoLoading(true);
    setVideoError(false);
    setActiveVideoTab('after');
    setCustomPrompt('');
    setSelectedCustomOptionIds([]);
    setSliderPosition(50);
    setIsDraggingSlider(false);
    setCopiedError(false);
    setFaceRefPhotos([]);
    setShowAdvancedSettings(false);
    setShowPermissionDialog(false);
    setTutorialModalOpen(false);
    setUploadedSlotVideoDuration(null);
    setProbedSourceDuration(null);
    setCtaNotice(null);
    setPriceConfirmation(null);
    setPendingIdempotencyKey(null);
  }, [selectedTemplate?.id]);

  const pointerStartRef = useRef<{ x: number; y: number; isHorizontalDrag: boolean } | null>(null);

  const updateSliderFromPointer = (clientX: number) => {
    if (!sliderContainerRef.current) return;
    const rect = sliderContainerRef.current.getBoundingClientRect();
    const rawX = clientX - rect.left;
    const pct = Math.max(5, Math.min(95, (rawX / rect.width) * 100));
    setSliderPosition(pct);
  };

  const handleSliderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    pointerStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      isHorizontalDrag: e.pointerType === 'mouse'
    };
    if (e.pointerType === 'mouse') {
      setIsDraggingSlider(true);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      updateSliderFromPointer(e.clientX);
    }
  };

  const handleSliderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerStartRef.current) return;

    if (!pointerStartRef.current.isHorizontalDrag) {
      const dx = Math.abs(e.clientX - pointerStartRef.current.x);
      const dy = Math.abs(e.clientY - pointerStartRef.current.y);

      // If vertical movement is dominant, release tracking so browser can scroll naturally
      if (dy > 8 && dy > dx) {
        pointerStartRef.current = null;
        setIsDraggingSlider(false);
        return;
      }

      // If horizontal movement is dominant, lock into slider comparison dragging
      if (dx > 8 && dx >= dy) {
        pointerStartRef.current = true ? { ...pointerStartRef.current, isHorizontalDrag: true } : null;
        setIsDraggingSlider(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {}
      }
    }

    if (pointerStartRef.current?.isHorizontalDrag) {
      updateSliderFromPointer(e.clientX);
    }
  };

  const handleSliderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointerStartRef.current = null;
    setIsDraggingSlider(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const handleKnobPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    pointerStartRef.current = { x: e.clientX, y: e.clientY, isHorizontalDrag: true };
    setIsDraggingSlider(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  // Resolve matching scene for Face Swap templates
  const matchingScene = selectedTemplate?.isFaceSwap
    ? (faceSwapScenes.find((s) => s.id === (selectedTemplate.faceSwapSceneId || selectedTemplate.id)) || faceSwapScenes[0])
    : (selectedTemplate?.faceSwapSceneId ? faceSwapScenes.find((s) => s.id === selectedTemplate.faceSwapSceneId) : null);

  // Authoritative media resolution prioritizing AFTER sample result as main preview
  const displayResult = matchingScene
    ? (matchingScene.resultVideoPreview || matchingScene.sourceVideoPreview || selectedTemplate?.sampleResult || selectedTemplate?.sampleAfter || selectedTemplate?.preview || selectedTemplate?.cover || '')
    : (selectedTemplate?.sampleResult || selectedTemplate?.sampleAfter || selectedTemplate?.referenceImageUrl || selectedTemplate?.cover || selectedTemplate?.preview || '');

  const sampleBeforeThumb = matchingScene?.sourceVideoPreview || selectedTemplate?.sampleBefore || null;
  const drivingVideoCandidate = matchingScene?.sourceVideoPreview || selectedTemplate?.drivingVideoUrl || (sampleBeforeThumb && isVideoMedia(sampleBeforeThumb) ? sampleBeforeThumb : '');
  const videoBeforeSrc = drivingVideoCandidate || sampleBeforeThumb || '';
  const videoAfterSrc = displayResult;

  const isVideo = Boolean(
    selectedTemplate && (
      selectedTemplate.isFaceSwap ||
      Boolean(matchingScene) ||
      selectedTemplate.mediaType === 'video' ||
      selectedTemplate.type === 'video' ||
      isVideoMedia(videoAfterSrc) ||
      isVideoMedia(videoBeforeSrc) ||
      selectedTemplate.cover?.endsWith('.mp4') ||
      selectedTemplate.cover?.endsWith('.webm') ||
      selectedTemplate.cover?.startsWith('data:video/')
    )
  );

  // In-Place HD Upgrade State & Transition Management
  const [hdVideoSrc, setHdVideoSrc] = useState<string | null>(null);
  const [hdStatus, setHdStatus] = useState<'idle' | 'downloading' | 'upgraded' | 'unavailable'>('idle');

  const configuredHdAsset = (selectedTemplate as any)?.hdDisplayUrl || (selectedTemplate as any)?.hdVideoUrl || (selectedTemplate as any)?.hdMedia || (matchingScene as any)?.hdVideoUrl || null;

  // Background HD Upgrade: Swap to cached HD asset in place without remounting or restarting playback
  useEffect(() => {
    if (!selectedTemplate || !isVideo) {
      setHdVideoSrc(null);
      setHdStatus('idle');
      return;
    }

    if (!configuredHdAsset) {
      setHdVideoSrc(null);
      setHdStatus('unavailable');
      return;
    }

    setHdStatus('downloading');
    let isMounted = true;
    let activeUpgradedUrl: string | null = null;
    const deferTimer = setTimeout(() => {
      if (!isMounted || networkProfile.isSlowNetwork || networkProfile.saveData) {
        if (isMounted) setHdStatus('unavailable');
        return;
      }

      queueHdDownload(configuredHdAsset, 'high')
        .then((hdUrl) => {
          if (!isMounted) return;
          // Strict requirement: Never report HD Cached when original remote URL was returned after failure
          const isGenuineBlob = isCachedBlobUrl(hdUrl);

          if (isGenuineBlob && hdUrl && hdUrl !== videoAfterSrc) {
            activeUpgradedUrl = hdUrl;
            protectMediaUrl(hdUrl);

            const videoEl = videoPlayerRef.current;
            if (videoEl) {
              const prevTime = videoEl.currentTime;
              const wasPaused = videoEl.paused;
              const wasMuted = videoEl.muted;

              setHdVideoSrc(hdUrl);
              setHdStatus('upgraded');

              const restoreState = () => {
                try {
                  if (videoEl) {
                    videoEl.currentTime = prevTime;
                    videoEl.muted = wasMuted;
                    if (!wasPaused) {
                      videoEl.play().catch(() => {});
                    }
                  }
                } catch {}
                videoEl.removeEventListener('loadeddata', restoreState);
              };
              videoEl.addEventListener('loadeddata', restoreState);
            } else {
              setHdVideoSrc(hdUrl);
              setHdStatus('upgraded');
            }
          } else {
            // Failure or remote fallback: retain preview without faking HD
            setHdStatus('unavailable');
          }
        })
        .catch(() => {
          if (isMounted) {
            setHdStatus('unavailable');
          }
        });
    }, 1500);

    return () => {
      isMounted = false;
      clearTimeout(deferTimer);
      if (activeUpgradedUrl) {
        unprotectMediaUrl(activeUpgradedUrl);
      }
    };
  }, [selectedTemplate?.id, configuredHdAsset, videoAfterSrc, isVideo, networkProfile.isSlowNetwork, networkProfile.saveData]);

  const effectiveAfterSrc = (activeVideoTab === 'after' && hdVideoSrc) ? hdVideoSrc : videoAfterSrc;
  const rawTabVideoSrc = activeVideoTab === 'before' && videoBeforeSrc ? videoBeforeSrc : effectiveAfterSrc;

  const adaptiveSources = resolveAdaptiveVideoSources({
    sourceUrl: rawTabVideoSrc,
    preview480Url: activeVideoTab === 'before' ? undefined : (selectedTemplate?.preview480Url || matchingScene?.preview480Url),
    playbackMasterUrl: activeVideoTab === 'before' ? undefined : (selectedTemplate?.playbackMasterUrl || matchingScene?.playbackMasterUrl),
    hlsManifestUrl: activeVideoTab === 'before' ? undefined : (selectedTemplate?.hlsManifestUrl || matchingScene?.hlsManifestUrl),
    posterWebpUrl:
      selectedTemplate?.posterWebpUrl ||
      selectedTemplate?.posterUrl ||
      matchingScene?.posterWebpUrl ||
      matchingScene?.posterUrl
  });

  const nativeHlsSupported =
    typeof document !== 'undefined' &&
    Boolean(document.createElement('video').canPlayType('application/vnd.apple.mpegurl'));

  const currentVideoSrc =
    useRawFallback || hdVideoSrc
      ? rawTabVideoSrc
      : qualityMode === 'auto' && adaptiveSources.hlsManifestUrl && nativeHlsSupported
      ? adaptiveSources.hlsManifestUrl
      : activeQualityTier === '480p'
      ? adaptiveSources.stream480Url || rawTabVideoSrc
      : adaptiveSources.stream720Url || rawTabVideoSrc;

  const isCurrentSrcPlayableVideo = Boolean(
    currentVideoSrc &&
      (isVideoMedia(currentVideoSrc) ||
        isCachedBlobUrl(currentVideoSrc) ||
        currentVideoSrc.includes('/api/media/stream/') ||
        currentVideoSrc.includes('/api/media/hls/'))
  );

  const detailPoster =
    (selectedTemplate?.posterWebpUrl && !isVideoMedia(selectedTemplate.posterWebpUrl) ? selectedTemplate.posterWebpUrl : '') ||
    (selectedTemplate?.posterUrl && !isVideoMedia(selectedTemplate.posterUrl) ? selectedTemplate.posterUrl : '') ||
    (matchingScene?.posterWebpUrl && !isVideoMedia(matchingScene.posterWebpUrl) ? matchingScene.posterWebpUrl : '') ||
    (selectedTemplate?.sampleResult && !isVideoMedia(selectedTemplate.sampleResult) ? selectedTemplate.sampleResult : '') ||
    (selectedTemplate?.sampleAfter && !isVideoMedia(selectedTemplate.sampleAfter) ? selectedTemplate.sampleAfter : '') ||
    (selectedTemplate?.coverImage && !isVideoMedia(selectedTemplate.coverImage) ? selectedTemplate.coverImage : '') ||
    (selectedTemplate?.cover && !isVideoMedia(selectedTemplate.cover) ? selectedTemplate.cover : '') ||
    adaptiveSources.posterWebpUrl ||
    undefined;

  const applyQualityChange = (nextMode: AdaptiveQualityMode, nextTier: AdaptiveQualityTier) => {
    const nextResolvedSrc =
      useRawFallback || hdVideoSrc
        ? rawTabVideoSrc
        : nextMode === 'auto' && adaptiveSources.hlsManifestUrl && nativeHlsSupported
        ? adaptiveSources.hlsManifestUrl
        : nextTier === '480p'
        ? adaptiveSources.stream480Url || rawTabVideoSrc
        : adaptiveSources.stream720Url || rawTabVideoSrc;
    const v = videoPlayerRef.current;
    if (v && v.readyState >= 1 && nextResolvedSrc !== currentVideoSrc) {
      pendingSeekResumeRef.current = {
        time: Number.isFinite(v.currentTime) ? v.currentTime : 0,
        muted: v.muted,
        wasPlaying: !v.paused
      };
    }
    lastQualitySwitchAtRef.current = Date.now();
    cleanPlaySecondsRef.current = 0;
    setUseRawFallback(false);
    setQualityMode(nextMode);
    setActiveQualityTier(nextTier);
  };

  useEffect(() => {
    setUseRawFallback(false);
    setQualityMode('auto');
    setActiveQualityTier(
      !networkProfile.saveData && !networkProfile.isSlowNetwork && networkProfile.tier === 'high' ? '720p' : '480p'
    );
    pendingSeekResumeRef.current = null;
    stallStartedAtRef.current = null;
    stallTimestampsRef.current = [];
    cleanPlaySecondsRef.current = 0;
    lastQualitySwitchAtRef.current = 0;
  }, [selectedTemplate?.id, activeVideoTab]);

  // Adaptive buffer health & stall hysteresis loop (YouTube-style Auto 480p <-> 720p)
  useEffect(() => {
    if (!selectedTemplate || !isVideo || !isCurrentSrcPlayableVideo || qualityMode !== 'auto') return;
    if (useRawFallback || !adaptiveSources.isAdaptiveAvailable || (adaptiveSources.hlsManifestUrl && nativeHlsSupported)) {
      return;
    }

    const timer = setInterval(() => {
      const v = videoPlayerRef.current;
      if (!v || v.readyState < 1) return;

      const nowMs = Date.now();
      stallTimestampsRef.current = stallTimestampsRef.current.filter((t) => nowMs - t <= 20_000);
      const currentStallMs = stallStartedAtRef.current ? Math.max(0, nowMs - stallStartedAtRef.current) : 0;

      if (!v.paused && !stallStartedAtRef.current && v.readyState >= 3) {
        cleanPlaySecondsRef.current += 1;
      }

      let bufferedAheadSeconds = 0;
      try {
        for (let i = 0; i < v.buffered.length; i++) {
          const bStart = v.buffered.start(i);
          const bEnd = v.buffered.end(i);
          if (v.currentTime >= bStart - 0.5 && v.currentTime <= bEnd) {
            bufferedAheadSeconds = Math.max(0, bEnd - v.currentTime);
            break;
          }
        }
      } catch {}

      const decision = evaluateAdaptiveQualityDecision({
        mode: qualityMode,
        currentTier: activeQualityTier,
        bufferedAheadSeconds,
        stallCountInWindow: stallTimestampsRef.current.length,
        currentStallMs,
        cleanPlaySeconds: cleanPlaySecondsRef.current,
        network: networkProfile,
        lastSwitchAtMs: lastQualitySwitchAtRef.current,
        nowMs
      });

      if (decision.switched) {
        applyQualityChange('auto', decision.nextTier);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [
    selectedTemplate?.id,
    isVideo,
    isCurrentSrcPlayableVideo,
    qualityMode,
    activeQualityTier,
    useRawFallback,
    adaptiveSources.isAdaptiveAvailable,
    adaptiveSources.hlsManifestUrl,
    nativeHlsSupported,
    networkProfile
  ]);

  useEffect(() => {
    if (!selectedTemplate) return;
    mediaPlaybackCoordinator.setModalLock('template_detail', true);
    const unregister = mediaPlaybackCoordinator.register(
      'modal:template_detail',
      () => {
        if (videoPlayerRef.current && !videoPlayerRef.current.paused) {
          videoPlayerRef.current.pause();
          setIsPlayingVideo(false);
        }
      },
      { priority: 100, isModal: true }
    );
    return () => {
      unregister();
      mediaPlaybackCoordinator.setModalLock('template_detail', false);
    };
  }, [selectedTemplate?.id]);

  // Autoplay muted initially (100% browser-policy compliant) with tap-to-unmute sound prompt
  useEffect(() => {
    if (selectedTemplate && isVideo && isCurrentSrcPlayableVideo && videoPlayerRef.current) {
      mediaPlaybackCoordinator.requestPlay('modal:template_detail');
      videoPlayerRef.current.muted = isVideoMuted;
      videoPlayerRef.current.play().catch(() => {
        if (videoPlayerRef.current && !isVideoMuted) {
          videoPlayerRef.current.muted = true;
          setIsVideoMuted(true);
          videoPlayerRef.current.play().catch(() => {});
          setNeedsUserSoundInteraction(true);
        }
      });
    } else if (selectedTemplate && isVideo && !isCurrentSrcPlayableVideo) {
      setIsVideoLoading(false);
      setNeedsUserSoundInteraction(false);
    }
  }, [currentVideoSrc, isVideo, isCurrentSrcPlayableVideo, selectedTemplate]);

  // Wardrobe source, resolution, and duration state (unconditional hooks)
  const [wardrobeSource, setWardrobeSource] = useState<'AUTO' | 'CUSTOMER_PHOTO' | 'TEMPLATE_VIDEO'>('AUTO');
  const [wardrobeSourceA, setWardrobeSourceA] = useState<'AUTO' | 'CUSTOMER_PHOTO' | 'TEMPLATE_VIDEO'>('AUTO');
  const [wardrobeSourceB, setWardrobeSourceB] = useState<'AUTO' | 'CUSTOMER_PHOTO' | 'TEMPLATE_VIDEO'>('AUTO');
  const [selectedResolution, setSelectedResolution] = useState<'480p' | '720p' | '1080p'>('720p');
  const [selectedDuration, setSelectedDuration] = useState<number>(7);
  const [startSeconds, setStartSeconds] = useState<number>(0);
  const [endSeconds, setEndSeconds] = useState<number>(7);
  const [uploadedSlotVideoDuration, setUploadedSlotVideoDuration] = useState<number | null>(null);
  // Real length (seconds, floored) of the template/scene driving video, read from the video file itself.
  const [probedSourceDuration, setProbedSourceDuration] = useState<number | null>(null);
  const [ctaNotice, setCtaNotice] = useState<string | null>(null);
  const [longVideoPreference, setLongVideoPreference] = useState<'auto_multipart' | 'single_continuous'>('auto_multipart');
  const [showAdvancedSettings, setShowAdvancedSettings] = useState<boolean>(false);
  const [showPermissionDialog, setShowPermissionDialog] = useState<boolean>(false);
  const [tutorialModalOpen, setTutorialModalOpen] = useState<boolean>(false);
  const [pendingIdempotencyKey, setPendingIdempotencyKey] = useState<string | null>(null);
  const [priceConfirmation, setPriceConfirmation] = useState<{
    previousCredits: number;
    newRequiredCredits: number;
    idempotencyKey: string;
  } | null>(null);

  // Close nested sub-modals/picker first, then TemplateDetailModal on Escape
  useEffect(() => {
    if (!selectedTemplate) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (tutorialModalOpen) {
        setTutorialModalOpen(false);
        return;
      }
      if (priceConfirmation) {
        setPriceConfirmation(null);
        setPendingIdempotencyKey(null);
        return;
      }
      if (isPickerOpen) {
        setIsPickerOpen(false);
        return;
      }
      setSelectedTemplate(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedTemplate, tutorialModalOpen, priceConfirmation, isPickerOpen, setSelectedTemplate]);

  useEffect(() => {
    if (selectedTemplate) {
      setWardrobeSource((selectedTemplate.defaultWardrobeSource as any) || 'AUTO');
      setWardrobeSourceA('AUTO');
      setWardrobeSourceB('AUTO');
      const cap = resolveTemplateCapability(selectedTemplate);
      const modelEntry = cap.modelEntry || getRegisteredModelEntry(selectedTemplate.model);
      const isSmartSelected = cap.isSmartCanvas || Boolean((selectedTemplate as any).smartAssetRole);
      const isHiggsfieldSelected = Boolean(
        selectedTemplate.isFaceSwap ||
        modelEntry?.provider === 'higgsfield' ||
        (selectedTemplate.model || '').startsWith('hf_')
      );
      const verifiedResolutions = cap.supportedResolutions;
      if (isHiggsfieldSelected) {
        setSelectedResolution(modelEntry?.appDefaultResolution === '720p' ? '720p' : '480p');
      } else if (verifiedResolutions.length > 0) {
        setSelectedResolution(verifiedResolutions[0]);
      } else if (modelEntry?.appDefaultResolution) {
        setSelectedResolution(modelEntry.appDefaultResolution);
      } else if (selectedTemplate.resolutionLabel && (selectedTemplate.resolutionLabel === '480p' || selectedTemplate.resolutionLabel === '720p' || selectedTemplate.resolutionLabel === '1080p')) {
        setSelectedResolution(selectedTemplate.resolutionLabel as any);
      } else {
        setSelectedResolution('' as any);
      }
      if (isSmartSelected) {
        setSelectedDuration(selectedTemplate.durationSeconds || 5);
      } else if (isHiggsfieldSelected) {
        const clipMax = Math.max(4, Math.round(selectedTemplate.durationSeconds || 15));
        const defaultTarget = Math.min(7, clipMax);
        setSelectedDuration(defaultTarget);
        setStartSeconds(0);
        setEndSeconds(defaultTarget);
      } else if (modelEntry?.appDefaultDurationSeconds) {
        setSelectedDuration(modelEntry.appDefaultDurationSeconds);
      } else if (selectedTemplate.durationSeconds) {
        setSelectedDuration(selectedTemplate.durationSeconds);
      } else if (modelEntry?.minDurationSeconds) {
        setSelectedDuration(modelEntry.minDurationSeconds);
      } else {
        setSelectedDuration(0);
      }
    }
  }, [selectedTemplate?.id]);

  // Read the REAL length of the template/scene source video so the trim slider is not capped by a
  // stale/default `durationSeconds` value stored on the record. Server re-probes before generation.
  useEffect(() => {
    setProbedSourceDuration(null);
    const isMotion = Boolean(selectedTemplate?.isFaceSwap || selectedTemplate?.faceSwapSceneId);
    const src = drivingVideoCandidate;
    if (!selectedTemplate || !isMotion || !src || !isVideoMedia(src)) return;
    let cancelled = false;
    const vid = document.createElement('video');
    vid.preload = 'metadata';
    vid.muted = true;
    vid.onloadedmetadata = () => {
      if (cancelled) return;
      if (Number.isFinite(vid.duration) && vid.duration >= 3.8) {
        setProbedSourceDuration(Math.max(4, Math.floor(vid.duration + 0.05)));
      }
    };
    vid.src = src;
    return () => {
      cancelled = true;
      vid.removeAttribute('src');
      vid.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedTemplate?.id, drivingVideoCandidate]);

  // Hook MUST stay above the early return (rules of hooks). Looks up the one-time server-recorded
  // likeness permission whenever a template is open; fail-closed if the lookup fails.
  const likenessPerm = useLikenessPermission(Boolean(selectedTemplate));

  // Merge active Photo/Video templates + published FaceSwap video scenes so Prev/Next and
  // Related Templates always see both Photo and Video items even when videos live in faceSwapScenes.
  const discoverableCatalog = React.useMemo(
    () => buildDiscoverableCatalog(templates, faceSwapScenes),
    [templates, faceSwapScenes]
  );

  // ALL HOOKS FINISHED: Early return if modal is closed
  if (!selectedTemplate) return null;

  const tpl = selectedTemplate;
  const userBalance = getDisplayedSpendableBalance(wallet);
  const tplCapability = resolveTemplateCapability(tpl);
  const isSmartTemplate = tplCapability.isSmartCanvas || Boolean((tpl as any).smartAssetRole);

  const canonicalModel = tplCapability.canonicalModel || resolveCanonicalModelId(tpl.model) || tpl.model || '';
  const modelEntry = tplCapability.modelEntry || getRegisteredModelEntry(tpl.model);
  const isHiggsfieldMotionTemplate = Boolean(
    tpl.isFaceSwap ||
    modelEntry?.provider === 'higgsfield' ||
    canonicalModel.startsWith('hf_')
  );

  const supportedResolutions: Array<'480p' | '720p' | '1080p'> = isSmartTemplate
    ? ['720p', '1080p']
    : isHiggsfieldMotionTemplate
    ? ['480p', '720p']
    : modelEntry
    ? (() => {
        const explicitlySupported = (Object.entries(modelEntry.resolutionTariffs) as Array<['480p' | '720p' | '1080p', any]>)
          .filter(([, tariff]) => tariff?.supportStatus === 'SUPPORTED')
          .map(([res]) => res);
        if (explicitlySupported.length > 0) return explicitlySupported;
        const nonUnsupported = (Object.entries(modelEntry.resolutionTariffs) as Array<['480p' | '720p' | '1080p', any]>)
          .filter(([, tariff]) => tariff && tariff.supportStatus !== 'UNSUPPORTED')
          .map(([res]) => res);
        if (nonUnsupported.length > 0) return nonUnsupported;
        return modelEntry.appDefaultResolution ? [modelEntry.appDefaultResolution] : tplCapability.supportedResolutions;
      })()
    : tplCapability.supportedResolutions;

  const clipTotalDuration = isHiggsfieldMotionTemplate
    ? Math.max(4, Math.round(uploadedSlotVideoDuration || probedSourceDuration || tpl.durationSeconds || matchingScene?.durationSeconds || 15))
    : Math.max(4, Math.round(tpl.durationSeconds || 7));
  const safeStart = Math.max(0, Math.min(startSeconds, Math.max(0, clipTotalDuration - 4)));
  const safeEnd = Math.max(safeStart + 4, Math.min(endSeconds, clipTotalDuration));
  const trimmedDuration = Math.max(4, Math.round(safeEnd - safeStart));
  const isLongRange = isHiggsfieldMotionTemplate && trimmedDuration > 15;
  const canUseSingleContinuous = trimmedDuration <= 30;
  const multiPartSegments = isLongRange ? computeMultiPartSegments(safeStart, safeEnd) : [];

  const selectedResolutionTariff = modelEntry?.resolutionTariffs[selectedResolution];
  const isResolutionSupported = isSmartTemplate
    ? true
    : isHiggsfieldMotionTemplate
    ? (selectedResolution === '480p' || selectedResolution === '720p')
    : modelEntry
    ? Boolean(
        selectedResolutionTariff?.supportStatus === 'SUPPORTED' ||
          (selectedResolutionTariff && selectedResolutionTariff.supportStatus !== 'UNSUPPORTED')
      )
    : tplCapability.isLegacyCustomOverride && tplCapability.supportedResolutions.includes(selectedResolution);

  const isDurationSupported = isSmartTemplate || modelEntry?.billingUnit === 'per_image' || tplCapability.isLegacyCustomOverride
    ? true
    : isHiggsfieldMotionTemplate
    ? (trimmedDuration >= 4 && trimmedDuration <= 60)
    : (modelEntry?.minDurationSeconds !== undefined && modelEntry?.maxDurationSeconds !== undefined
        ? (selectedDuration >= modelEntry.minDurationSeconds && selectedDuration <= modelEntry.maxDurationSeconds)
        : (modelEntry?.appDefaultDurationSeconds !== undefined ? selectedDuration === modelEntry.appDefaultDurationSeconds : false));

  const hfMultiPartQuote = isHiggsfieldMotionTemplate
    ? calculateMultiPartFaceSwapQuote({
        routingMode: tpl.routingMode || 'auto',
        pinnedModelId: canonicalModel || 'hf_mult_motion_control_flash',
        workflow: tpl.workflow,
        resolution: selectedResolution === '720p' ? '720p' : '480p',
        startSeconds: safeStart,
        endSeconds: safeEnd,
        totalSourceDurationSeconds: clipTotalDuration,
        longVideoPreference:
          isLongRange && longVideoPreference === 'single_continuous' && canUseSingleContinuous
            ? 'single_continuous'
            : 'auto_multipart',
        fxRateOverride: liveFxStatus?.isFresh && liveFxStatus.rate ? liveFxStatus.rate : undefined
      })
    : null;

  const customerQuote = hfMultiPartQuote
    ? ({
        status: hfMultiPartQuote.status,
        credits: hfMultiPartQuote.credits,
        fxRate: hfMultiPartQuote.usdToInrRate
      } as any)
    : calculateCustomerTemplateQuote({
        modelId: canonicalModel,
        type: tpl.type,
        resolution: (selectedResolution === '480p' || selectedResolution === '720p' || selectedResolution === '1080p') ? selectedResolution : undefined,
        durationSeconds: selectedDuration || tpl.durationSeconds,
        sourceVideoDurationSeconds: undefined,
        engine: tpl.engine,
        creditCost: tpl.creditCost,
        providerCostUsd: tpl.providerCostUsd,
        fxRateOverride: liveFxStatus?.isFresh && liveFxStatus.rate ? liveFxStatus.rate : undefined
      });

  const isVerifiedAdminUser = Boolean(isAdmin && serverAdminVerified);
  const isCustomerPaused = Boolean(generationGate?.customerGenerationPaused && !isVerifiedAdminUser);
  const tplNormalizedInfo = normalizeTemplateReadinessStatus(tpl);
  const tplNormalizedStatus = tplNormalizedInfo.status;
  const isTemplateBlockedForCustomer = Boolean(
    !isVerifiedAdminUser && !tplNormalizedInfo.isCustomerGeneratable
  );

  // Fallback check if FX status has not been hydrated yet on client: keep strict evaluation/unsupported guards
  const isQuotePending = !isSmartTemplate && (
    customerQuote.status === 'EVALUATION_ONLY' ||
    customerQuote.status === 'UNCONFIGURED' ||
    customerQuote.status === 'UNSUPPORTED' ||
    (customerQuote.status === 'FX_EXPIRED' && liveFxStatus !== null && !liveFxStatus.isFresh) ||
    (tpl.type === 'video' && !isResolutionSupported) ||
    (tpl.type === 'video' && !isDurationSupported)
  );

  const liveCreditCost = isSmartTemplate
    ? (customerQuote.credits || tpl.creditCost || 10)
    : (customerQuote.status === 'QUOTED' && customerQuote.credits > 0 ? customerQuote.credits : (tpl.creditCost || 0));
  const hasCredits = isVerifiedAdminUser || userBalance >= liveCreditCost;

  // Next / Previous Navigation
  const currentIndex = discoverableCatalog.findIndex(
    (t) => t.id === tpl.id || (tpl.faceSwapSceneId && t.faceSwapSceneId === tpl.faceSwapSceneId)
  );
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < discoverableCatalog.length - 1;
  const goToPrev = () => {
    if (hasPrev) setSelectedTemplate(discoverableCatalog[currentIndex - 1]);
  };
  const goToNext = () => {
    if (hasNext) setSelectedTemplate(discoverableCatalog[currentIndex + 1]);
  };

  const sampleFaceThumb = matchingScene?.sampleFace || tpl.sampleFaceThumbnail || null;
  const hasBothVideos = Boolean(videoBeforeSrc && videoAfterSrc && videoBeforeSrc !== videoAfterSrc);

  const handleEnableSound = () => {
    if (videoPlayerRef.current) {
      videoPlayerRef.current.muted = false;
      videoPlayerRef.current.play().catch(() => {});
    }
    setIsVideoMuted(false);
    setNeedsUserSoundInteraction(false);
  };

  // Derive required upload slots universally via central registry + templateReadiness resolver
  const isCoupleTemplate = tpl.category === 'Couple' || Boolean((tpl as any).isCouple);
  const optionalPartnerCapability = supportsOptionalPartner(tpl);
  const optionalPartnerEnabled = Boolean(
    isCoupleTemplate && isOptionalPartnerTemplate(tpl) && optionalPartnerCapability.supported
  );

  const resolvedSlots = resolveTemplateInputSlots(tpl);
  const requiredSlots: TemplateInputDef[] =
    tpl.category === 'Couple' && resolvedSlots.length < 2
      ? [
          {
            id: 'partner_1',
            slotId: 'partner_1',
            label: 'Upload Your Photo',
            type: 'image',
            isRequired: true,
            description: 'आपकी Photo (Person A / Boy)'
          },
          {
            id: 'partner_2',
            slotId: 'partner_2',
            label: optionalPartnerEnabled ? 'Partner Photo (Optional)' : 'Upload Partner Photo',
            type: 'image',
            isRequired: !optionalPartnerEnabled,
            description: optionalPartnerEnabled
              ? 'Upload Partner Photo (Optional). Skip to keep the original partner.'
              : 'Partner की Photo (Person B / Girl)'
          }
        ]
      : resolvedSlots;

  const hasVideoSlots = requiredSlots.some((s) => s.type === 'video');
  const totalSlots = requiredSlots.length;
  const requiredSlotDefs = requiredSlots.filter((s) => s.isRequired !== false);
  const filledSlotsCount = Object.keys(inputSlots).filter((k) => Boolean(inputSlots[k])).length;
  const isAllInputsReady =
    requiredSlotDefs.length > 0
      ? requiredSlotDefs.every((s) => Boolean(inputSlots[s.id]))
      : filledSlotsCount >= totalSlots;

  const isSinglePersonFaceSwap = Boolean(tpl.isFaceSwap && !isCoupleTemplate);
  const isCatalogFaceSwapTemplate = templates.some((t) => t.id === tpl.id);
  const isReadyForSubmit = isSinglePersonFaceSwap
    ? faceRefPhotos.length >= 1 && faceRefPhotos.length <= 8
    : isAllInputsReady;

  const handleSinglePersonFaceSwapUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const remainingSlots = 8 - faceRefPhotos.length;
    if (remainingSlots <= 0) {
      setUploadError('Maximum 8 reference photos already selected.');
      e.target.value = '';
      return;
    }

    const filesToProcess = files.slice(0, remainingSlots);
    filesToProcess.forEach((file) => {
      if (!file.type.startsWith('image/')) {
        setUploadError('Please select valid photo files (JPG, PNG, WEBP).');
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        setUploadError('One or more photos exceed the 20MB limit.');
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        const result = ev.target?.result;
        if (typeof result === 'string' && result.startsWith('data:')) {
          setFaceRefPhotos((prev) => {
            if (prev.length >= 8) return prev;
            return [...prev, result];
          });
        }
      };
      reader.readAsDataURL(file);
    });
    e.target.value = '';
  };

  const removeFaceRefPhoto = (index: number) => {
    setFaceRefPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  // Media picker handlers
  const handleOpenPicker = (slot: TemplateInputDef) => {
    setActivePickingSlot(slot);
    setUploadError(null);
    setIsPickerOpen(true);
  };

  const handleSelectGallery = () => {
    setIsPickerOpen(false);
    if (galleryInputRef.current) {
      galleryInputRef.current.value = '';
      galleryInputRef.current.click();
    }
  };

  const handleSelectCamera = () => {
    setIsPickerOpen(false);
    if (cameraInputRef.current) {
      cameraInputRef.current.value = '';
      cameraInputRef.current.click();
    }
  };

  const handleFileProcess = (file: File) => {
    if (!activePickingSlot) return;

    setUploadError(null);
    if (!file || file.size <= 0) {
      setUploadError('Selected file is empty (0 bytes). Please choose a valid photo or video.');
      return;
    }

    const isVideoFile =
      file.type.startsWith('video') || /\.(mp4|mov|webm)$/i.test(file.name);
    if (activePickingSlot.type === 'image' && isVideoFile) {
      setUploadError('This slot requires a photo (JPG, PNG, WEBP).');
      return;
    }
    if (activePickingSlot.type === 'video') {
      const isMp4OrMov =
        file.type === 'video/mp4' ||
        file.type === 'video/quicktime' ||
        /\.(mp4|mov)$/i.test(file.name);
      if (!isMp4OrMov) {
        setUploadError('केवल MP4 या MOV वीडियो अपलोड करें (Unsupported format). Only MP4 and MOV videos are supported.');
        return;
      }
      if (file.size > 25 * 1024 * 1024) {
        setUploadError('Video size 25MB limit से ज्यादा है। कृपया 25MB से छोटा MP4/MOV वीडियो चुनें (Max 25MB).');
        return;
      }
      try {
        const objUrl = URL.createObjectURL(file);
        const vidEl = document.createElement('video');
        vidEl.preload = 'metadata';
        vidEl.onloadedmetadata = () => {
          URL.revokeObjectURL(objUrl);
          if (Number.isFinite(vidEl.duration) && vidEl.duration >= 3.8) {
            const total = Math.max(4, Math.floor(vidEl.duration + 0.05));
            setUploadedSlotVideoDuration(total);
            setStartSeconds(0);
            setEndSeconds(Math.min(7, total));
          }
        };
        vidEl.src = objUrl;
      } catch {}
    } else {
      const MAX_IMAGE_SIZE = 20 * 1024 * 1024;
      if (file.size > MAX_IMAGE_SIZE) {
        setUploadError('Photo size exceeds 20MB limit. Please upload a smaller photo.');
        return;
      }
    }

    const slotTargetId = activePickingSlot.id;
    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result as string;
      if (!result || typeof result !== 'string' || !result.startsWith('data:')) {
        setUploadError('Uploaded file could not be read cleanly. Please choose a valid photo or video.');
        return;
      }
      setInputSlots((prev) => ({
        ...prev,
        [slotTargetId]: result
      }));
    };
    reader.onerror = () => {
      setUploadError('Failed to read file. Please try again.');
    };
    reader.readAsDataURL(file);
  };

  const handleOpenCreateOwnStudio = () => {
    setSelectedTemplate(null);
    openFaceSwapModal('upload', null);
  };

  const normalizedTplOp = String(tpl.operation || tpl.recipe?.operation || '').trim().toUpperCase();
  const normalizedTplWf = String(tpl.workflow || tpl.recipe?.workflow || '').trim().toUpperCase();
  const normalizedTplModel = String(tpl.model || '').trim().toLowerCase();
  const normalizedTplRecipeModel = String(tpl.recipe?.model || '').trim().toLowerCase();
  const normalizedTplProvider = String(tpl.provider || tpl.recipe?.provider || '').trim().toLowerCase();
  const isPhotoFaceSwapTemplate = Boolean(
    tpl.type === 'photo' &&
    (
      tpl.isFaceSwap === true ||
      normalizedTplOp === 'PHOTO_FACE_SWAP' ||
      normalizedTplWf === 'PHOTO_FACE_SWAP' ||
      normalizedTplModel === 'wavespeed-ai/image-face-swap' ||
      normalizedTplModel === 'wavespeed-ai/image-head-swap' ||
      normalizedTplRecipeModel === 'wavespeed-ai/image-face-swap' ||
      normalizedTplRecipeModel === 'wavespeed-ai/image-head-swap' ||
      normalizedTplProvider === 'wavespeed'
    )
  );
  const requiresLikenessConsent = Boolean(tpl.isFaceSwap || isHiggsfieldMotionTemplate || isPhotoFaceSwapTemplate);
  // Templates never show a per-generation checkbox; permission is the one-time server-recorded acknowledgement.

  const handleGenerateClick = async (confirmOverride?: { confirmedCreditCost?: number; reuseIdempotencyKey?: string; skipPermissionCheck?: boolean }) => {
    if (isSinglePersonFaceSwap) {
      if (faceRefPhotos.length < 1 || faceRefPhotos.length > 8) {
        setUploadError('Please upload 1 to 8 clear face photos of the same person (4–5 photos recommended).');
        return;
      }
    } else if (!isAllInputsReady) {
      if (isCoupleTemplate && !optionalPartnerEnabled) {
        setUploadError(`Couple template requires both photos: "Upload Your Photo" and "Upload Partner Photo". Please add both photos.`);
      } else if (isCoupleTemplate && optionalPartnerEnabled) {
        setUploadError('Please upload "Upload Your Photo" (Person A). Partner Photo is optional.');
      } else {
        setUploadError(`Please add all required inputs (${filledSlotsCount}/${requiredSlotDefs.length || totalSlots} added).`);
      }
      return;
    }

    if (requiresLikenessConsent && likenessPerm.accepted !== true && !confirmOverride?.skipPermissionCheck) {
      setShowPermissionDialog(true);
      return;
    }

    // Pack media: single-person FaceSwap sends 1–8 face reference photos; Couple/Photo/Video keep exact slot contract
    const slotValues = isSinglePersonFaceSwap
      ? faceRefPhotos
      : requiredSlots.map((s) => inputSlots[s.id]).filter(Boolean);
    const combinedPayload = slotValues.join('|||');
    const structuredMedia = isSinglePersonFaceSwap
      ? {
          inputMediaUrls: faceRefPhotos,
          inputMedia: faceRefPhotos.map((media, idx) => ({
            slotId: `face_ref_${idx + 1}`,
            role: 'user_photo',
            type: 'image',
            media
          }))
        }
      : {
          inputMediaUrls: slotValues,
          inputMedia: requiredSlots.map((s, idx) => {
            const inferredRole = (s as any).role || (
              isCoupleTemplate
                ? (s.id === 'partner_1' || s.id === 'slot_1' || idx === 0 ? 'person_a' : 'person_b')
                : s.type === 'video'
                ? 'user_video'
                : 'user_photo'
            );
            return {
              slotId: s.id,
              role: inferredRole,
              type: s.type,
              media: inputSlots[s.id] || ''
            };
          }).filter((m) => Boolean(m.media))
        };

    let finalPrompt = customPrompt.trim();
    if (tpl.allowWardrobeChoice) {
      if (isCoupleTemplate) {
        if (wardrobeSourceA !== 'AUTO') {
          finalPrompt = (finalPrompt ? finalPrompt + '; ' : '') + `Person A wardrobe: KEEP_${wardrobeSourceA}_CLOTHES`;
        }
        if (wardrobeSourceB !== 'AUTO') {
          finalPrompt = (finalPrompt ? finalPrompt + '; ' : '') + `Person B wardrobe: KEEP_${wardrobeSourceB}_CLOTHES`;
        }
      } else {
        if (wardrobeSource === 'CUSTOMER_PHOTO') {
          finalPrompt = (finalPrompt ? finalPrompt + '; ' : '') + 'Wardrobe preference: KEEP_CUSTOMER_PHOTO_CLOTHES';
        } else if (wardrobeSource === 'TEMPLATE_VIDEO') {
          finalPrompt = (finalPrompt ? finalPrompt + '; ' : '') + 'Wardrobe preference: KEEP_TEMPLATE_CLOTHES';
        }
      }
    }

    if (isCustomerPaused) {
      setUploadError(
        generationGate.reason ||
          'Paid customer generation is temporarily paused during studio verification. No credits were deducted.'
      );
      return;
    }

    if (isTemplateBlockedForCustomer) {
      setUploadError(
        `This template is currently marked ${tplNormalizedStatus || 'UNVERIFIED'} and paused for customer generation. No credits were deducted.`
      );
      return;
    }

    const activeIdemKey =
      confirmOverride?.reuseIdempotencyKey ||
      pendingIdempotencyKey ||
      `gen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setPendingIdempotencyKey(activeIdemKey);

    const effectiveLongPref: 'auto_multipart' | 'single_continuous' =
      isLongRange && longVideoPreference === 'single_continuous' && canUseSingleContinuous
        ? 'single_continuous'
        : 'auto_multipart';

    const generationOptions = {
      resolution: selectedResolution,
      durationSeconds: isHiggsfieldMotionTemplate ? trimmedDuration : selectedDuration,
      startSeconds: isHiggsfieldMotionTemplate ? safeStart : undefined,
      endSeconds: isHiggsfieldMotionTemplate ? safeEnd : undefined,
      longVideoPreference: isHiggsfieldMotionTemplate ? effectiveLongPref : undefined,
      confirmedCreditCost: confirmOverride?.confirmedCreditCost ?? (isVerifiedAdminUser ? 0 : liveCreditCost),
      // No hardcoded consent: the server verifies the stored one-time permission for templates.
      likenessConsentAccepted: undefined,
      idempotencyKey: activeIdemKey,
      model: tpl.model,
      wardrobeSource,
      wardrobeSourceA,
      wardrobeSourceB,
      optionalPartner: optionalPartnerEnabled || undefined,
      selectedCustomOptionIds: selectedCustomOptionIds.length > 0 ? selectedCustomOptionIds : undefined
    };

    if (!user) {
      triggerHighIntentAction({
        type: 'generate',
        templateId: tpl.id,
        inputMediaUrl: combinedPayload,
        customPrompt: finalPrompt || undefined,
        mediaDetails: structuredMedia,
        options: generationOptions
      });
      return;
    }

    if (!hasCredits && !confirmOverride?.confirmedCreditCost) {
      setInsufficientCreditsModal({
        open: true,
        requiredCredits: liveCreditCost,
        availableCredits: userBalance
      });
      return;
    }

    setIsGenerating(true);
    setUploadError(null);
    setDiagnosticDetails(null);

    const res =
      isSinglePersonFaceSwap && !isCatalogFaceSwapTemplate
        ? await generateFaceSwapVideo({
            sceneId: tpl.faceSwapSceneId || tpl.id,
            sourceVideoUrl: matchingScene?.sourceVideoPreview || tpl.drivingVideoUrl || tpl.sampleBefore,
            durationSeconds: trimmedDuration,
            startSeconds: safeStart,
            endSeconds: safeEnd,
            resolution: selectedResolution === '720p' ? '720p' : '480p',
            longVideoPreference: effectiveLongPref,
            confirmedCreditCost: confirmOverride?.confirmedCreditCost ?? (isVerifiedAdminUser ? 0 : liveCreditCost),
            likenessConsentAccepted: undefined,
            idempotencyKey: activeIdemKey,
            faceReferenceBase64List: faceRefPhotos,
            customInstructions: finalPrompt ? finalPrompt.slice(0, 300) : undefined,
            selectedCustomOptionIds: selectedCustomOptionIds.length > 0 ? selectedCustomOptionIds : undefined
          })
        : await createGeneration(
            tpl.id,
            combinedPayload,
            finalPrompt || undefined,
            structuredMedia,
            generationOptions
          );

    setIsGenerating(false);

    if (res.success) {
      setPriceConfirmation(null);
      setPendingIdempotencyKey(null);
      setSelectedTemplate(null);
    } else if (res.errorCode === 'PRICE_INCREASE_CONFIRMATION_REQUIRED' && res.priceIncrease) {
      setPriceConfirmation({
        previousCredits: res.priceIncrease.previousCredits,
        newRequiredCredits: res.priceIncrease.newRequiredCredits,
        idempotencyKey: activeIdemKey
      });
    } else {
      setPendingIdempotencyKey(null);
      setUploadError(res.error || 'Generation failed');
      setDiagnosticDetails({
        httpStatus: res.httpStatus ?? 400,
        errorCode: res.errorCode || 'GENERATION_FAILED',
        stage: res.stage || 'generation_request',
        correlationId: res.correlationId || `req_${Date.now()}`,
        timestamp: res.timestamp || new Date().toISOString(),
        refunded: res.refunded,
        isHtmlResponse: res.isHtmlResponse,
        contentType: res.contentType,
        finalUrl: res.finalUrl,
        redirected: res.redirected
      });
    }
  };

  // Toggle video play / pause in preview
  const togglePlayPause = () => {
    if (!videoPlayerRef.current) return;
    if (videoPlayerRef.current.paused) {
      videoPlayerRef.current.play().catch(() => {});
      setIsPlayingVideo(true);
    } else {
      videoPlayerRef.current.pause();
      setIsPlayingVideo(false);
    }
  };

  // Related Templates logic: Photo + Video both, same-category prioritized, no duplicates, max 8
  const relatedTemplates = selectRelatedTemplates(tpl, discoverableCatalog, 8);

  // Stock/demo pictures (for example Unsplash) are style references, never real AI results, so they must not be
  // labelled "AI Sample Result".
  const isStockSampleUrl = (u: unknown) =>
    typeof u === 'string' && /images\.unsplash\.com|assets\.mixkit\.co/i.test(u);
  const hasActualSample = Boolean(
    (tpl.sampleResult && !isStockSampleUrl(tpl.sampleResult)) ||
      (tpl.sampleAfter && !isStockSampleUrl(tpl.sampleAfter)) ||
      matchingScene?.resultVideoPreview
  );
  const hasBeforeAfterComparison = Boolean(sampleBeforeThumb && displayResult && sampleBeforeThumb !== displayResult);

  return (
    <div
      className="fixed inset-0 z-50 bg-[#070609] overflow-y-auto no-scrollbar flex flex-col select-none protected-media"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* 1. TOP IMMERSIVE APP BAR WITH PREV/NEXT NAVIGATION */}
      <header className="sticky top-0 z-40 px-3 sm:px-4 lg:px-6 py-3 bg-[#070609]/90 backdrop-blur-2xl border-b border-white/10">
        <div className="max-w-7xl mx-auto w-full flex items-center justify-between">
        <div className="flex items-center gap-1">
          {/* Close Button */}
          <button
            onClick={() => setSelectedTemplate(null)}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center text-white transition-all cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5 stroke-[2.5]" />
          </button>

          {/* Prev / Next buttons */}
          <button
            onClick={goToPrev}
            disabled={!hasPrev}
            className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/15 disabled:opacity-20 disabled:cursor-not-allowed flex items-center justify-center text-white transition-all cursor-pointer"
            title="Previous Template"
            aria-label="Previous Template"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            onClick={goToNext}
            disabled={!hasNext}
            className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/15 disabled:opacity-20 disabled:cursor-not-allowed flex items-center justify-center text-white transition-all cursor-pointer"
            title="Next Template"
            aria-label="Next Template"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        {/* Template Title */}
        <div className="flex flex-col items-center max-w-[190px] sm:max-w-xs lg:max-w-md text-center truncate">
          <h2 className="text-sm sm:text-base font-extrabold text-white truncate leading-tight">
            {tpl.title}
          </h2>
          <span className="text-[10px] text-amber-300 font-bold uppercase tracking-wider">
            {tpl.category} · {isVideo ? 'Video' : 'Photo'}
          </span>
        </div>

        {/* Video Controls & Credits */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          {isVideo && (
            <>
              <button
                type="button"
                onClick={() => {
                  if (isVideoMuted) {
                    handleEnableSound();
                  } else {
                    setIsVideoMuted(true);
                    setNeedsUserSoundInteraction(true);
                    if (videoPlayerRef.current) videoPlayerRef.current.muted = true;
                  }
                }}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center text-white transition-all cursor-pointer"
                title={isVideoMuted ? 'Unmute' : 'Mute'}
              >
                {isVideoMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
              <button
                onClick={togglePlayPause}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center text-white transition-all cursor-pointer"
                title={isPlayingVideo ? 'Pause' : 'Play'}
              >
                {isPlayingVideo ? (
                  <Pause className="w-4 h-4 fill-white" />
                ) : (
                  <Play className="w-4 h-4 fill-white ml-0.5" />
                )}
              </button>
            </>
          )}

          <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1e170d] border border-amber-500/40 text-[11px] font-black text-amber-300 tabular-nums">
            <Sparkles className="w-3 h-3 fill-amber-400 text-amber-400" />
            <span>{liveCreditCost > 0 ? liveCreditCost : tpl.creditCost}</span>
          </div>
        </div>
        </div>
      </header>

      {/* Hidden File Inputs for Media Selection */}
      <input
        ref={galleryInputRef}
        type="file"
        accept={activePickingSlot?.type === 'video' ? 'video/mp4,video/quicktime,video/webm' : 'image/jpeg,image/png,image/webp'}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFileProcess(file);
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept={activePickingSlot?.type === 'video' ? 'video/*' : 'image/*'}
        capture="user"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFileProcess(file);
        }}
      />

      {/* 2. MAIN SCROLL CONTAINER */}
      <main className="max-w-lg lg:max-w-6xl xl:max-w-7xl w-full mx-auto px-4 lg:px-6 py-3 lg:py-6 space-y-4 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-8 lg:items-start pb-40 flex-1">
        {/* LEFT COLUMN (Desktop sticky preview canvas + contextual help) */}
        <div className="space-y-3 lg:col-span-5 lg:sticky lg:top-20 min-w-0">
        {/* VIDEO TEMPLATE PREVIEW: NEAR FULL-SCREEN MOBILE HEIGHT WITH BEFORE/AFTER TABS */}
        {isVideo ? (
          <section className="space-y-2">
            {/* Tabs for Before vs After Video */}
            {hasBothVideos && (
              <div className="flex items-center justify-center p-1 rounded-2xl bg-[#14121b] border border-white/10 w-fit mx-auto">
                <button
                  type="button"
                  onClick={() => {
                    if (videoPlayerRef.current) {
                      videoPlayerRef.current.pause();
                    }
                    setActiveVideoTab('before');
                    setIsPlayingVideo(true);
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    activeVideoTab === 'before'
                      ? 'bg-sky-500 text-white shadow-md'
                      : 'text-stone-400 hover:text-white'
                  }`}
                >
                  BEFORE — ORIGINAL
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (videoPlayerRef.current) {
                      videoPlayerRef.current.pause();
                    }
                    setActiveVideoTab('after');
                    setIsPlayingVideo(true);
                  }}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                    activeVideoTab === 'after'
                      ? 'bg-gradient-to-r from-amber-500 to-amber-600 text-black shadow-md'
                      : 'text-stone-400 hover:text-white'
                  }`}
                >
                  AFTER — AI RESULT
                </button>
              </div>
            )}

            {/* Video Canvas Container (Responsive Near Full-screen Height) */}
            <div
              onClick={togglePlayPause}
              className="relative rounded-3xl overflow-hidden bg-black border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.9)] aspect-[9/16] max-h-[75vh] sm:max-h-[82vh] lg:max-h-[calc(100vh-14rem)] w-full flex items-center justify-center select-none cursor-pointer group"
            >
              {videoError || !currentVideoSrc ? (
                <div className="flex flex-col items-center justify-center p-6 text-center space-y-3">
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-400 flex items-center justify-center">
                    <AlertCircle className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white">Video Preview Unavailable</h4>
                    <p className="text-xs text-stone-400 mt-1 max-w-xs">
                      Media stream could not be loaded or is synchronizing with durable storage.
                    </p>
                  </div>
                  <span className="text-[10px] font-mono text-stone-500 bg-white/5 px-2 py-1 rounded">
                    ID: {tpl.id}
                  </span>
                </div>
              ) : !isCurrentSrcPlayableVideo ? (
                <img
                  key={`tpl_still_${tpl.id}_${activeVideoTab}`}
                  src={currentVideoSrc}
                  alt={tpl.title}
                  draggable={false}
                  onLoad={() => {
                    setIsVideoLoading(false);
                    setVideoError(false);
                  }}
                  onError={() => {
                    setIsVideoLoading(false);
                    setVideoError(true);
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="w-full h-full object-contain bg-black"
                />
              ) : (
                <video
                  ref={videoPlayerRef}
                  key={`tpl_video_${tpl.id}_${activeVideoTab}`}
                  src={currentVideoSrc}
                  poster={detailPoster}
                  autoPlay
                  loop
                  muted={isVideoMuted}
                  playsInline
                  preload="metadata"
                  draggable={false}
                  onLoadedMetadata={(e) => {
                    const resume = pendingSeekResumeRef.current;
                    if (resume) {
                      const v = e.currentTarget;
                      if (resume.time > 0.15 && Number.isFinite(v.duration) && v.duration > 0) {
                        v.currentTime = Math.min(resume.time, Math.max(0, v.duration - 0.1));
                      }
                      v.muted = resume.muted;
                      if (resume.wasPlaying) {
                        v.play().catch(() => {});
                      }
                    }
                  }}
                  onLoadedData={(e) => {
                    setIsVideoLoading(false);
                    setVideoError(false);
                    stallStartedAtRef.current = null;
                    const resume = pendingSeekResumeRef.current;
                    if (resume) {
                      const v = e.currentTarget;
                      v.muted = resume.muted;
                      if (resume.wasPlaying) {
                        v.play().catch(() => {});
                      }
                      pendingSeekResumeRef.current = null;
                    }
                  }}
                  onCanPlay={() => {
                    setIsVideoLoading(false);
                    stallStartedAtRef.current = null;
                  }}
                  onWaiting={() => {
                    setIsVideoLoading(true);
                    const now = Date.now();
                    if (!stallStartedAtRef.current) {
                      stallStartedAtRef.current = now;
                      stallTimestampsRef.current = [...stallTimestampsRef.current.slice(-5), now];
                    }
                  }}
                  onStalled={() => {
                    setIsVideoLoading(true);
                    const now = Date.now();
                    if (!stallStartedAtRef.current) {
                      stallStartedAtRef.current = now;
                      stallTimestampsRef.current = [...stallTimestampsRef.current.slice(-5), now];
                    }
                  }}
                  onPlaying={() => {
                    setIsVideoLoading(false);
                    stallStartedAtRef.current = null;
                    setIsPlayingVideo(true);
                    mediaPlaybackCoordinator.requestPlay('modal:template_detail');
                  }}
                  onPlay={() => mediaPlaybackCoordinator.requestPlay('modal:template_detail')}
                  onPause={() => mediaPlaybackCoordinator.releasePlay('modal:template_detail')}
                  onError={(e) => {
                    if (e.currentTarget.error?.code === 1) return;
                    const v = e.currentTarget;
                    if (!useRawFallback && rawTabVideoSrc && currentVideoSrc !== rawTabVideoSrc) {
                      pendingSeekResumeRef.current = {
                        time: Number.isFinite(v.currentTime) ? v.currentTime : 0,
                        muted: v.muted,
                        wasPlaying: !v.paused
                      };
                      // If HLS manifest failed on Android Chrome/WebView, step down to progressive MP4 first
                      if (adaptiveSources.hlsManifestUrl && currentVideoSrc === adaptiveSources.hlsManifestUrl) {
                        const fallbackTier: AdaptiveQualityTier = activeQualityTier === '720p' ? '720p' : '480p';
                        setQualityMode(fallbackTier);
                        setActiveQualityTier(fallbackTier);
                        return;
                      }
                      setUseRawFallback(true);
                      return;
                    }
                    setIsVideoLoading(false);
                    setVideoError(true);
                    reportMediaPlaybackIssue({
                      vector: 'MEDIA_PLAYBACK_FAILURE',
                      message: `Template detail modal video failed (${tpl.id})`,
                      templateId: tpl.id,
                      errorStage: 'template_detail_modal_video',
                      endpoint: currentVideoSrc
                    });
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  className="w-full h-full object-contain bg-black"
                />
              )}

              {/* Subtle Buffering Indicator Overlay while seeking or waiting on slow connection */}
              {isVideoLoading && !videoError && isCurrentSrcPlayableVideo && (
                <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
                  <div className="w-10 h-10 rounded-full bg-black/80 border border-white/15 flex items-center justify-center shadow-lg">
                    <div className="w-5 h-5 border-2 border-amber-400/25 border-t-amber-400 rounded-full animate-spin" />
                  </div>
                </div>
              )}

              {/* Scrims */}
              <div className="absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/80 via-black/20 to-transparent pointer-events-none z-10" />
              <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/90 via-black/40 to-transparent pointer-events-none z-10" />

              {/* Floating Top Badge & YouTube-Style Auto Quality Selector */}
              <div className="absolute top-4 left-4 z-20 flex items-center gap-2 flex-wrap">
                <span
                  className={`px-2.5 py-1 rounded-full border text-[10px] font-black uppercase tracking-wider shadow-md pointer-events-none ${
                    activeVideoTab === 'before'
                      ? 'bg-sky-950/90 border-sky-400/60 text-sky-100'
                      : 'bg-amber-950/90 border-amber-400/60 text-amber-200'
                  }`}
                >
                  {activeVideoTab === 'before' ? 'Original Driving Video' : 'AI Rendered Video Result'}
                </span>

                {isCurrentSrcPlayableVideo && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (qualityMode === 'auto') {
                        applyQualityChange('720p', '720p');
                      } else if (qualityMode === '720p') {
                        applyQualityChange('480p', '480p');
                      } else {
                        const autoInitial: AdaptiveQualityTier =
                          !networkProfile.saveData && !networkProfile.isSlowNetwork && networkProfile.tier === 'high'
                            ? '720p'
                            : '480p';
                        applyQualityChange('auto', autoInitial);
                      }
                    }}
                    title="Tap to switch playback quality (Auto, 720p, 480p)"
                    className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold tracking-tight shadow flex items-center gap-1.5 cursor-pointer transition-all ${
                      hdStatus === 'upgraded'
                        ? 'bg-emerald-950/90 border-emerald-400/50 text-emerald-300'
                        : qualityMode === 'auto'
                        ? 'bg-black/85 border-[#d4af37]/50 text-[#f5d77f] hover:bg-black'
                        : 'bg-black/85 border-white/25 text-white hover:bg-black'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        hdStatus === 'upgraded'
                          ? 'bg-emerald-400'
                          : isVideoLoading
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-emerald-400'
                      }`}
                    />
                    <span>
                      {hdStatus === 'upgraded'
                        ? tpl.resolutionLabel === '1080p'
                          ? 'HD 1080p · Cached'
                          : tpl.resolutionLabel
                          ? `HD ${tpl.resolutionLabel} · Cached`
                          : 'HD Ready · Cached'
                        : qualityMode === 'auto'
                        ? `Auto · ${activeQualityTier}`
                        : qualityMode === '720p'
                        ? '720p HD'
                        : '480p Fast'}
                    </span>
                  </button>
                )}
              </div>

              {/* Autoplay Sound Prompt Overlay */}
              {isVideoMuted && needsUserSoundInteraction && !videoError && (
                <div className="absolute top-16 inset-x-0 mx-auto w-fit z-30 pointer-events-auto">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleEnableSound();
                    }}
                    className="px-3 py-1.5 rounded-full bg-amber-500/95 text-stone-950 font-bold text-xs shadow-xl flex items-center gap-1.5 hover:bg-amber-400 active:scale-95 transition-all cursor-pointer border border-amber-300/80"
                  >
                    <Volume2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Unmute</span>
                  </button>
                </div>
              )}

              {/* Mute/Sound and Play status indicator overlay */}
              <div className="absolute top-4 right-4 z-20 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isVideoMuted) {
                      handleEnableSound();
                    } else {
                      setIsVideoMuted(true);
                      setNeedsUserSoundInteraction(true);
                      if (videoPlayerRef.current) videoPlayerRef.current.muted = true;
                    }
                  }}
                  className="p-2 rounded-full bg-black/80 border border-white/20 text-white hover:bg-black transition-all cursor-pointer"
                  title={isVideoMuted ? 'Tap to unmute sound' : 'Tap to mute sound'}
                >
                  {isVideoMuted ? <VolumeX className="w-3.5 h-3.5 text-stone-400" /> : <Volume2 className="w-3.5 h-3.5 text-amber-300" />}
                </button>
              </div>

              {/* Face sample pill if present */}
              {sampleFaceThumb && (
                <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2 p-1.5 rounded-2xl bg-black/90 border border-white/20 shadow-2xl pointer-events-none">
                  <img
                    src={sampleFaceThumb}
                    alt="Face sample"
                    draggable={false}
                    className="w-10 h-12 rounded-xl object-cover border border-purple-400/40 shadow-md"
                  />
                  <div className="flex flex-col text-left pr-1.5">
                    <span className="text-[8px] uppercase font-black text-purple-300 tracking-wider">
                      Face Sample
                    </span>
                    <span className="text-[7.5px] text-stone-400 leading-tight">
                      Display only · User Face<br />photo will be used
                    </span>
                  </div>
                </div>
              )}

              {/* Title & Badge */}
              <div className="absolute bottom-4 left-4 z-20 max-w-[200px] pointer-events-none">
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-[9px] font-black text-amber-300 uppercase tracking-wider mb-1 inline-block">
                  {tpl.badge || 'PRO VIDEO'}
                </span>
                <h3 className="text-base font-black text-white leading-tight drop-shadow-md">
                  {tpl.title}
                </h3>
              </div>
            </div>
          </section>
        ) : (
          /* PHOTO TEMPLATE: INTERACTIVE BEFORE/AFTER PREVIEW CANVAS WITH DRAGGABLE SLIDER */
          <section
            ref={sliderContainerRef}
            onPointerDown={hasBeforeAfterComparison ? handleSliderPointerDown : undefined}
            onPointerMove={hasBeforeAfterComparison ? handleSliderPointerMove : undefined}
            onPointerUp={hasBeforeAfterComparison ? handleSliderPointerUp : undefined}
            onPointerCancel={hasBeforeAfterComparison ? handleSliderPointerUp : undefined}
            className={`relative rounded-3xl overflow-hidden bg-black border border-white/15 shadow-[0_20px_50px_rgba(0,0,0,0.9)] aspect-[9/16] max-h-[620px] lg:max-h-[calc(100vh-14rem)] w-full flex items-center justify-center select-none touch-pan-y ${
              hasBeforeAfterComparison ? 'cursor-ew-resize' : ''
            }`}
          >
            {/* LAYER 1: Full-Frame BEFORE Reference (Base Layer on Left/Bottom) */}
            {hasBeforeAfterComparison && (
              <div className="absolute inset-0 w-full h-full overflow-hidden">
                <img
                  src={sampleBeforeThumb!}
                  alt="Original Before Reference"
                  draggable={false}
                  onContextMenu={(e) => e.preventDefault()}
                  className="w-full h-full object-cover pointer-events-none select-none"
                />
              </div>
            )}

            {/* LAYER 2: Transformed AFTER / Sample Result Image (Clipped Layer on Top) */}
            <div
              style={
                hasBeforeAfterComparison
                  ? {
                      clipPath: `polygon(${sliderPosition}% 0, 100% 0, 100% 100%, ${sliderPosition}% 100%)`
                    }
                  : undefined
              }
              className="absolute inset-0 w-full h-full overflow-hidden"
            >
              <img
                src={displayResult}
                alt={tpl.title}
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
                className="w-full h-full object-cover pointer-events-none select-none"
              />
            </div>

            {/* Anti-screenshot Watermark Shield */}
            <div className="absolute inset-0 z-10 pointer-events-none" aria-hidden="true" />

            {/* Subtle Top & Bottom Gradient Scrims */}
            <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/80 via-black/20 to-transparent pointer-events-none z-10" />
            <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/95 via-black/40 to-transparent pointer-events-none z-10" />

            {/* DRAGGABLE SLIDER DIVIDER & TACTILE HANDLE */}
            {hasBeforeAfterComparison && (
              <>
                {/* Vertical Divider Line */}
                <div
                  style={{ left: `${sliderPosition}%` }}
                  className="absolute top-0 bottom-0 w-[2.5px] bg-white shadow-[0_0_12px_rgba(255,255,255,0.9)] z-20 -translate-x-1/2 pointer-events-none"
                />

                {/* Tactile Circular Knob */}
                <div
                  style={{ left: `${sliderPosition}%` }}
                  onPointerDown={handleKnobPointerDown}
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-30 cursor-ew-resize touch-none p-3 select-none"
                >
                  <div
                    className={`w-9 h-9 rounded-full bg-white text-stone-900 shadow-2xl flex items-center justify-center border-2 border-stone-800 transition-transform ${
                      isDraggingSlider ? 'scale-110 shadow-[0_0_25px_rgba(255,255,255,0.7)]' : 'hover:scale-105'
                    }`}
                  >
                    <div className="flex items-center gap-0.5 font-bold text-[10px] text-stone-900 tracking-tighter">
                      <span>◄</span>
                      <span>►</span>
                    </div>
                  </div>
                </div>

                {/* High-contrast floating BEFORE & AFTER Labels */}
                <div className="absolute top-4 left-4 z-20 pointer-events-none">
                  <span className="px-2.5 py-1 rounded-full bg-sky-950/90 border border-sky-400/60 text-sky-100 text-[10px] font-black uppercase tracking-wider shadow-md">
                    BEFORE (Original)
                  </span>
                </div>
                <div className="absolute top-4 right-4 z-20 pointer-events-none">
                  <span className="px-2.5 py-1 rounded-full bg-emerald-950/90 border border-emerald-400/60 text-emerald-100 text-[10px] font-black uppercase tracking-wider shadow-md">
                    AFTER (AI Result)
                  </span>
                </div>

                {/* Center Drag Instruction Hint */}
                <div className="absolute bottom-4 inset-x-0 mx-auto w-fit z-20 pointer-events-none">
                  <div className="px-3 py-1 rounded-full bg-black/85 border border-white/20 text-[10px] font-semibold text-stone-300 flex items-center gap-1.5 shadow-lg">
                    <span>◀ Slide to compare transformation ▶</span>
                  </div>
                </div>
              </>
            )}

            {/* STANDALONE BADGE IF NO BEFORE-AFTER COMPARISON */}
            {!hasBeforeAfterComparison && (
              <div className="absolute top-4 left-4 z-20 pointer-events-none">
                <span
                  className={`px-2.5 py-1 rounded-full border text-[10px] font-bold uppercase tracking-wider shadow-md ${
                    hasActualSample
                      ? 'bg-emerald-950/90 border-emerald-400/40 text-emerald-300'
                      : 'bg-stone-900/90 border-white/20 text-stone-300'
                  }`}
                >
                  {hasActualSample ? 'AI Sample Result' : 'Style Reference Preview'}
                </span>
              </div>
            )}

            {/* COMPACT FACE THUMBNAIL BADGE */}
            {sampleFaceThumb && (
              <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2 p-1.5 rounded-2xl bg-black/90 border border-white/20 shadow-2xl">
                <img
                  src={sampleFaceThumb}
                  alt="Display-only face sample"
                  draggable={false}
                  className="w-11 h-13 rounded-xl object-cover border border-purple-400/40 shadow-md pointer-events-none select-none"
                />
                <div className="flex flex-col text-left pr-1.5">
                  <span className="text-[8px] uppercase font-black text-purple-300 tracking-wider">
                    Face Sample
                  </span>
                  <span className="text-[7.5px] text-stone-400 leading-tight">
                    Display only · User Face<br />photo will be used
                  </span>
                </div>
              </div>
            )}

            {/* Bottom Title & Specs inside preview */}
            <div className="absolute bottom-4 left-4 z-20 max-w-[190px] pointer-events-none">
              <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-[9px] font-black text-amber-300 uppercase tracking-wider mb-1 inline-block">
                {tpl.badge || 'PRO TEMPLATE'}
              </span>
              <h3 className="text-base font-black text-white leading-tight drop-shadow-md">
                {tpl.title}
              </h3>
            </div>
          </section>
        )}

        {/* SINGLE CONTEXTUAL HELP & VIDEO GUIDE BAR */}
        <div className="flex items-center justify-between gap-2 px-1">
          <button
            type="button"
            onClick={() => setTutorialModalOpen(true)}
            className="text-[11px] font-semibold text-stone-400 hover:text-[#f5d77f] underline underline-offset-2 cursor-pointer"
          >
            Preview &amp; Usage Help
          </button>
          <HowItWorksControls
            placement={
              isSinglePersonFaceSwap
                ? 'faceswap_reference_photos'
                : isVideo
                ? 'video_generation'
                : 'photo_generation'
            }
            compact
            nowrap
          />
        </div>
        </div>

        {/* RIGHT COLUMN (Upload slots, Advanced Settings & customization) */}
        <div className="space-y-4 lg:col-span-7 min-w-0">
        {/* 3. MULTI-INPUT SLOTS / DIRECT FACE SWAP PHOTOS AREA */}
        <section className="space-y-2.5">
          {isSinglePersonFaceSwap ? (
            <>
              <div className="flex items-center justify-between px-1 gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-white">
                    Upload Face Photos
                  </span>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-amber-300 border border-white/10 tabular-nums">
                    {faceRefPhotos.length}/8
                  </span>
                </div>
                <span className="text-[10px] font-semibold text-amber-300/95">
                  4–5 Photos Recommended
                </span>
              </div>

              <p className="text-[11px] text-stone-400 px-1 leading-relaxed">
                Upload 1–8 clear photos of the same person (Front, Left, Right, and 3/4 angles).
              </p>

              <input
                ref={faceSwapMultiInputRef}
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={handleSinglePersonFaceSwapUpload}
              />

              <div className="grid grid-cols-4 gap-2 pt-0.5">
                {faceRefPhotos.map((imgUrl, idx) => (
                  <div
                    key={idx}
                    className="relative rounded-xl overflow-hidden aspect-square border border-[#d4af37]/60 group shadow-md bg-black"
                  >
                    <img src={imgUrl} alt={`Face Ref ${idx + 1}`} className="w-full h-full object-cover" />
                    <span className="absolute bottom-1 left-1 px-1 rounded bg-black/80 text-[8px] font-bold text-amber-300">
                      #{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFaceRefPhoto(idx)}
                      aria-label={`Remove face photo ${idx + 1}`}
                      className="absolute top-1 right-1 p-1 rounded-full bg-black/75 hover:bg-rose-900 text-white transition-colors cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                {faceRefPhotos.length < 8 && (
                  <button
                    type="button"
                    onClick={() => faceSwapMultiInputRef.current?.click()}
                    className={`rounded-xl border-2 border-dashed aspect-square flex flex-col items-center justify-center text-stone-200 hover:text-white transition-all cursor-pointer ${NEON_VIOLET_DROPZONE_SURFACE}`}
                  >
                    <Plus className="w-5 h-5 mb-0.5 text-amber-300" />
                    <span className="text-[9px] font-bold uppercase">Add Photo</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between px-1 gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-black uppercase tracking-wider text-white">
                    {hasVideoSlots ? 'Select Video' : 'Add User Face Photo'}
                  </span>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/10 text-amber-300 border border-white/10">
                    {filledSlotsCount}/{totalSlots} {hasVideoSlots ? (totalSlots === 1 ? 'video' : 'videos') : (totalSlots === 1 ? 'photo' : 'photos')} added
                  </span>
                </div>

                <span className="text-[10px] text-stone-400 font-medium">
                  {tpl.aspectRatio} Portrait
                </span>
              </div>

              {/* DYNAMIC UPLOAD SLOTS GENERATED FROM CONTRACT */}
              <div className={`grid gap-2.5 ${totalSlots > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {requiredSlots.map((slot, index) => {
              const uploadedData = inputSlots[slot.id];
              const isFilled = Boolean(uploadedData);

              return (
                <div
                  key={slot.id}
                  onClick={() => handleOpenPicker(slot)}
                  className={`relative p-3 rounded-2xl border-2 transition-all cursor-pointer flex items-center gap-3 ${
                    isFilled
                      ? 'bg-[#15131b] border-amber-500/50 shadow-md'
                      : `border-dashed ${NEON_VIOLET_DROPZONE_SURFACE}`
                  }`}
                >
                  {isFilled ? (
                    <>
                      {/* Uploaded Thumbnail */}
                      <div className="relative w-12 h-12 rounded-xl overflow-hidden shrink-0 border border-amber-400/50 bg-black">
                        {slot.type === 'video' ? (
                          <video
                            src={uploadedData}
                            muted
                            playsInline
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <img
                            src={uploadedData}
                            alt="Uploaded"
                            className="w-full h-full object-cover"
                          />
                        )}
                        <span className="absolute bottom-0 right-0 p-0.5 rounded-tl-md bg-emerald-500 text-black">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      </div>

                      <div className="flex-1 min-w-0">
                        <span className="text-xs font-bold text-white block truncate">
                          {slot.label || `Photo ${index + 1}`}
                        </span>
                        <span className="text-[10px] text-emerald-400 font-semibold block flex items-center gap-1">
                          <Check className="w-3 h-3 stroke-[3]" /> Ready
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenPicker(slot);
                          }}
                          className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-stone-200 text-[10px] font-bold transition-colors cursor-pointer"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setInputSlots((prev) => {
                              const next = { ...prev };
                              delete next[slot.id];
                              return next;
                            });
                          }}
                          className="p-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 hover:text-rose-200 text-[10px] font-bold transition-colors cursor-pointer"
                          title="Remove photo"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Plus / Users icon placeholder */}
                      <div className="w-11 h-11 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0 text-amber-300">
                        {totalSlots > 1 ? <Users className="w-5 h-5 stroke-[2]" /> : <Plus className="w-5 h-5 stroke-[2.5]" />}
                      </div>

                      <div className="flex-1 min-w-0">
                        <span className="text-xs font-bold text-white block truncate">
                          {slot.label || (slot.type === 'video' ? `Add Video ${index + 1}` : `Add Photo ${index + 1}`)}
                        </span>
                        <span className="text-[10px] text-stone-400 block leading-snug">
                          {slot.description || 'Tap to select photo from phone'}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
              </div>
            </>
          )}

          {/* COMPACT SUMMARY & COLLAPSIBLE ADVANCED SETTINGS (Quality, Trim, Wardrobe, Custom Notes, Consent) */}
          <div className={`p-3 rounded-2xl ${NEON_VIOLET_PANEL_SURFACE} space-y-2.5`}>
            {tpl.type === 'video' && (
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-white flex items-center gap-1.5">
                  <Play className="w-3.5 h-3.5 text-amber-400" />
                  <span>Clip Duration &amp; Quality</span>
                </span>
                <span className="font-mono font-bold text-amber-300">
                  {isHiggsfieldMotionTemplate
                    ? `${clipTotalDuration > 15 ? '4s–15s+' : `4s–${clipTotalDuration}s`} · ${selectedResolution}`
                    : `${selectedDuration || tpl.durationSeconds || 7}s · ${selectedResolution || tpl.resolutionLabel || '480p'}`}
                </span>
              </div>
            )}

            {isHiggsfieldMotionTemplate && (
              <p className="text-[10.5px] text-stone-300 leading-snug" data-testid="template-selected-duration">
                Selected: <span className="font-bold text-amber-300">{trimmedDuration}s</span>
                {hfMultiPartQuote && hfMultiPartQuote.partCount > 1 ? ` in ${hfMultiPartQuote.partCount} parts` : ''}
                {' '}· this video is {clipTotalDuration}s — open Advanced Settings to choose up to {clipTotalDuration}s
              </p>
            )}

            {isHiggsfieldMotionTemplate && isLongRange && hfMultiPartQuote && (
              <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[10.5px] text-amber-200 flex items-center justify-between">
                <span>
                  {hfMultiPartQuote.partCount > 1
                    ? `Multi-Part (${hfMultiPartQuote.partCount} parts: ${multiPartSegments.map((s) => `${s.durationSeconds}s`).join(' + ')})`
                    : 'Single Continuous ≤ 30s (Standard)'}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowAdvancedSettings((prev) => !prev)}
              aria-expanded={showAdvancedSettings}
              aria-controls="detail-advanced-settings"
              className="w-full min-h-[44px] py-2 px-3 rounded-xl bg-fuchsia-950/35 hover:bg-fuchsia-900/45 border border-fuchsia-400/25 text-xs font-bold text-stone-100 flex items-center justify-between cursor-pointer transition-colors"
            >
              <span className="flex items-center gap-2">
                <Sliders className="w-3.5 h-3.5 text-[#d4af37]" />
                <span>
                  Advanced Settings
                  {tpl.type === 'video' ? ' (Quality, Trim, Custom Notes)' : ' (Custom Notes & Options)'}
                </span>
              </span>
              {showAdvancedSettings ? <ChevronUp className="w-4 h-4 text-stone-400" /> : <ChevronDown className="w-4 h-4 text-stone-400" />}
            </button>

            {showAdvancedSettings && (
              <div id="detail-advanced-settings" className="pt-2.5 space-y-3 border-t border-white/10">
                {/* Video Quality & Trimmers */}
                {tpl.type === 'video' && isHiggsfieldMotionTemplate ? (
                  <>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-stone-300 flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-amber-400" />
                          <span>Output Quality</span>
                        </span>
                        <span className="text-[10px] text-stone-400">480p / 720p Supported</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {(['480p', '720p'] as const).map((res) => (
                          <button
                            key={res}
                            type="button"
                            onClick={() => setSelectedResolution(res)}
                            className={`py-1.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                              selectedResolution === res
                                ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md font-black'
                                : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                            }`}
                          >
                            {res} {res === '480p' ? '(Economy)' : '(Standard)'}
                          </button>
                        ))}
                      </div>
                    </div>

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
                          onChange={(e) => setEndSeconds(Math.max(safeStart + 4, Number(e.target.value)))}
                          className="w-full accent-[#d4af37] cursor-pointer"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-stone-400">
                      <span>Clip Max: {clipTotalDuration}s · Selected: {trimmedDuration}s (Min 4s)</span>
                      <button
                        type="button"
                        onClick={() => {
                          setStartSeconds(0);
                          setEndSeconds(Math.min(7, clipTotalDuration));
                        }}
                        className="text-amber-300 hover:underline font-bold cursor-pointer"
                      >
                        Reset 7s
                      </button>
                    </div>

                    {isLongRange && (
                      <div className="grid grid-cols-2 gap-2 pt-1 border-t border-white/10">
                        <button
                          type="button"
                          onClick={() => setLongVideoPreference('auto_multipart')}
                          className={`p-2 rounded-xl text-left text-[11px] border cursor-pointer ${
                            longVideoPreference === 'auto_multipart' || !canUseSingleContinuous
                              ? 'bg-[#d4af37]/20 border-[#d4af37] text-white'
                              : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                          }`}
                        >
                          <span className="font-bold block">Auto Multi-Part</span>
                          <span className="text-[10px] text-stone-400">Cheaper 15s chunks</span>
                        </button>
                        <button
                          type="button"
                          disabled={!canUseSingleContinuous}
                          onClick={() => canUseSingleContinuous && setLongVideoPreference('single_continuous')}
                          className={`p-2 rounded-xl text-left text-[11px] border cursor-pointer disabled:opacity-40 ${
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
                    )}
                  </>
                ) : tpl.type === 'video' ? (
                  <>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white flex items-center gap-1.5">
                          <Layers className="w-3.5 h-3.5 text-amber-400" />
                          <span>Output Quality</span>
                        </span>
                        <span className="text-[10px] text-stone-400">Supported by {tpl.model || 'Flash'}</span>
                      </div>
                      <div className="flex gap-2">
                        {supportedResolutions.length > 0 ? (
                          supportedResolutions.map((res) => (
                            <button
                              key={res}
                              type="button"
                              onClick={() => setSelectedResolution(res)}
                              className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                                selectedResolution === res
                                  ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md font-black'
                                  : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                              }`}
                            >
                              {res}
                              {res === '480p' && ' (Economy)'}
                              {res === '720p' && ' (Standard)'}
                              {res === '1080p' && ' (Ultra)'}
                            </button>
                          ))
                        ) : (
                          <div className={`w-full py-2 px-3 rounded-xl ${NEON_VIOLET_OPTION_SURFACE} text-stone-200 text-xs text-center font-medium`}>
                            {isVerifiedAdminUser ? 'Resolution check required (Admin)' : `${tpl.resolutionLabel || '480p'} Standard`}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-white/10">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white flex items-center gap-1.5">
                          <Play className="w-3.5 h-3.5 text-amber-400" />
                          <span>Output Duration</span>
                        </span>
                        <span className="text-[10px] text-stone-400">Credits scale proportionally</span>
                      </div>
                      <div className="flex gap-2">
                        {isSmartTemplate ? (
                          [5, 8].map((dur) => (
                            <button
                              key={dur}
                              type="button"
                              onClick={() => setSelectedDuration(dur)}
                              className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                                selectedDuration === dur
                                  ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md font-black'
                                  : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                              }`}
                            >
                              {dur}s
                            </button>
                          ))
                        ) : (modelEntry && modelEntry.minDurationSeconds !== undefined && modelEntry.maxDurationSeconds !== undefined) ? (
                          Array.from(
                            new Set(
                              [
                                modelEntry.minDurationSeconds,
                                modelEntry.appDefaultDurationSeconds,
                                modelEntry.maxDurationSeconds
                              ].filter((v): v is number => typeof v === 'number' && v > 0)
                            )
                          )
                            .sort((a, b) => a - b)
                            .map((dur) => (
                              <button
                                key={dur}
                                type="button"
                                onClick={() => setSelectedDuration(dur)}
                                className={`flex-1 py-1.5 px-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                                  selectedDuration === dur
                                    ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md font-black'
                                    : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                                }`}
                              >
                                {dur}s
                              </button>
                            ))
                        ) : (
                          <div className={`w-full py-2 px-3 rounded-xl ${NEON_VIOLET_OPTION_SURFACE} text-stone-200 text-xs text-center font-medium`}>
                            {tpl.durationSeconds || 7}s Standard Output
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                ) : null}

                {/* Wardrobe Source Selector (Simple English UI) */}
                {tpl.allowWardrobeChoice && (
                  <div className="pt-2 border-t border-white/10 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                        <span>Wardrobe Source</span>
                      </span>
                      <span className="text-[10px] text-amber-300 font-medium">Outfit Option</span>
                    </div>

                    {(tpl.category === 'Couple' || Boolean((tpl as any).isCouple)) ? (
                      <div className="space-y-2">
                        <div className="space-y-1">
                          <span className="text-[11px] font-bold text-stone-300">Person A Outfit:</span>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(['AUTO', 'CUSTOMER_PHOTO', 'TEMPLATE_VIDEO'] as const).map((mode) => (
                              <button
                                key={'a_' + mode}
                                type="button"
                                onClick={() => setWardrobeSourceA(mode)}
                                className={`py-1.5 px-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                                  wardrobeSourceA === mode
                                    ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md'
                                    : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                                }`}
                              >
                                {mode === 'AUTO' ? 'Auto' : mode === 'CUSTOMER_PHOTO' ? 'My Photo' : 'Template'}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="space-y-1">
                          <span className="text-[11px] font-bold text-stone-300">Person B Outfit:</span>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(['AUTO', 'CUSTOMER_PHOTO', 'TEMPLATE_VIDEO'] as const).map((mode) => (
                              <button
                                key={'b_' + mode}
                                type="button"
                                onClick={() => setWardrobeSourceB(mode)}
                                className={`py-1.5 px-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                                  wardrobeSourceB === mode
                                    ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md'
                                    : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                                }`}
                              >
                                {mode === 'AUTO' ? 'Auto' : mode === 'CUSTOMER_PHOTO' ? 'Partner Photo' : 'Template'}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => setWardrobeSource('AUTO')}
                          className={`p-2 rounded-xl text-xs font-bold flex flex-col items-center gap-0.5 transition-all cursor-pointer ${
                            wardrobeSource === 'AUTO'
                              ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md'
                              : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                          }`}
                        >
                          <span>Auto</span>
                          <span className="text-[9px] opacity-80">Recommended</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setWardrobeSource('CUSTOMER_PHOTO')}
                          className={`p-2 rounded-xl text-xs font-bold flex flex-col items-center gap-0.5 transition-all cursor-pointer ${
                            wardrobeSource === 'CUSTOMER_PHOTO'
                              ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md'
                              : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                          }`}
                        >
                          <span>My Photo</span>
                          <span className="text-[9px] opacity-80">Keep Clothes</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setWardrobeSource('TEMPLATE_VIDEO')}
                          className={`p-2 rounded-xl text-xs font-bold flex flex-col items-center gap-0.5 transition-all cursor-pointer ${
                            wardrobeSource === 'TEMPLATE_VIDEO'
                              ? 'bg-gradient-to-r from-amber-400 to-[#d4af37] text-stone-950 shadow-md'
                              : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                          }`}
                        >
                          <span>Template</span>
                          <span className="text-[9px] opacity-80">Template Style</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Customize Your Result (Optional) */}
                {(() => {
                  const isSmartCanvasCustom = isSmartCanvasCustomization(tpl);
                  const eligibleCustomOptions = getEligibleCustomerOptions(tpl);
                  const hasHindiOrHinglish = containsHindiOrHinglish(customPrompt) || /[^\x00-\x7F]/.test(customPrompt);
                  const togglePresetOption = (optId: string, conflictGroup?: string) => {
                    setSelectedCustomOptionIds((prev) => {
                      if (prev.includes(optId)) {
                        return prev.filter((id) => id !== optId);
                      }
                      const nextBase = conflictGroup
                        ? prev.filter((id) => {
                            const existingOpt = eligibleCustomOptions.find((o) => o.id === id);
                            return existingOpt?.conflictGroup !== conflictGroup;
                          })
                        : prev;
                      return [...nextBase, optId];
                    });
                  };

                  return (
                    <div className="pt-2 border-t border-white/10 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="custom-instructions-input" className="text-xs font-bold text-white flex items-center gap-1.5">
                          <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                          <span>
                            {isSmartCanvasCustom ? 'Customize Frame Caption (Optional)' : 'Customize Your Result (Optional)'}
                          </span>
                        </label>
                        <span
                          className={`text-[10px] font-mono tabular-nums font-semibold ${
                            customPrompt.length >= 280 ? 'text-amber-400' : 'text-stone-400'
                          }`}
                        >
                          {customPrompt.length}/300
                        </span>
                      </div>

                      {eligibleCustomOptions.length > 0 ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[10px] text-stone-400">
                            <span>Template Quick Options (separate from 300-char note)</span>
                            {selectedCustomOptionIds.length > 0 && (
                              <span className="text-amber-300 font-semibold">{selectedCustomOptionIds.length} selected</span>
                            )}
                          </div>
                          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Per-template customization options">
                            {eligibleCustomOptions.map((opt) => {
                              const isSelected = selectedCustomOptionIds.includes(opt.id);
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  onClick={() => togglePresetOption(opt.id, opt.conflictGroup)}
                                  className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-center ${
                                    isSelected
                                      ? 'luxury-irid-thin-selected text-amber-100'
                                      : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                                  }`}
                                >
                                  <span className="text-[11px] font-semibold leading-tight">{opt.labelEn}</span>
                                  {opt.labelHi && opt.labelHi !== opt.labelEn && (
                                    <span className="text-[10px] text-stone-400 leading-tight">{opt.labelHi}</span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Customization suggestions">
                          {getBilingualCustomizationChips(tpl, 'pre_gen').map((chip) => {
                            const isSelected = customPrompt.toLowerCase().includes(chip.promptDirective.toLowerCase());
                            return (
                              <button
                                key={chip.id}
                                type="button"
                                onClick={() => {
                                  setCustomPrompt((prev) => {
                                    const cleanPrev = prev.trim();
                                    if (cleanPrev.toLowerCase().includes(chip.promptDirective.toLowerCase())) {
                                      return prev;
                                    }
                                    const separator = isSmartCanvasCustom ? ' · ' : '; ';
                                    const next = cleanPrev ? `${cleanPrev}${separator}${chip.promptDirective}` : chip.promptDirective;
                                    return next.slice(0, 300);
                                  });
                                }}
                                className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer flex flex-col justify-center ${
                                  isSelected
                                    ? 'luxury-irid-thin-selected text-amber-100'
                                    : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                                }`}
                              >
                                <span className="text-[11px] font-semibold leading-tight">{chip.labelEn}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      <textarea
                        id="custom-instructions-input"
                        value={customPrompt}
                        onChange={(e) => setCustomPrompt(e.target.value.slice(0, 300))}
                        maxLength={300}
                        rows={2}
                        placeholder={
                          isSmartCanvasCustom
                            ? 'Optional: Write a short caption, date note, or greeting for this frame...'
                            : 'Optional: e.g. Remove sunglasses, navy suit, or leave blank for exact template style...'
                        }
                        className="w-full px-3 py-2 rounded-xl luxury-input-focus text-xs text-white placeholder-stone-500 resize-none"
                      />

                      {hasHindiOrHinglish && (
                        <p className="text-[10px] text-amber-200/85 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5 leading-snug">
                          Hindi / Hinglish local fallback active: आपका मूल निर्देश सुरक्षित रखा गया है और सामान्य शब्द स्थानीय शब्दकोश से रूपांतरित किए गए हैं (कोई बाहरी translation API कॉल नहीं की जाती)।
                        </p>
                      )}
                    </div>
                  );
                })()}

              </div>
            )}

            {isQuotePending && isVerifiedAdminUser && (
              <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                <span>⚡ Admin notice: Provider quote or model tariff needs check ({customerQuote.status}).</span>
              </div>
            )}
          </div>

          {/* SAFE DIAGNOSTIC ERROR DISPLAY WITH COPY DETAILS */}
          {uploadError && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-white">Generation / Upload Issue</p>
                  <p className="text-[11px] text-rose-200 mt-0.5 leading-relaxed">{uploadError}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const statusVal = diagnosticDetails?.httpStatus ?? 400;
                    const statusStr = statusVal === 0 ? '0 (Network / Proxy Interception)' : String(statusVal);
                    const codeStr = diagnosticDetails?.errorCode || 'GENERATION_FAILED';
                    const stageStr = diagnosticDetails?.stage || 'validation';
                    const corrIdStr = diagnosticDetails?.correlationId || 'N/A';
                    const timeStr = diagnosticDetails?.timestamp || new Date().toISOString();
                    const preReservationStages = new Set([
                      'validation',
                      'readiness_validation',
                      'routing_validation',
                      'safety_gate',
                      'maintenance_gate',
                      'pricing',
                      'pricing_confirmation',
                      'credit_reservation',
                      'proxy_or_gateway',
                      'network'
                    ]);
                    const refundStr = diagnosticDetails?.refunded
                      ? '100% Verified Refund Completed'
                      : (preReservationStages.has(stageStr) || [0, 400, 402, 403, 404, 409, 503].includes(statusVal)
                          ? 'Credits Not Deducted'
                          : 'Pending Server Verification');
                    const proxyMeta = diagnosticDetails?.isHtmlResponse
                      ? `\nHTML Response Detected: true\nContent-Type: ${diagnosticDetails.contentType || 'text/html'}\nRedirected: ${Boolean(diagnosticDetails.redirected)}\nFinal URL: ${diagnosticDetails.finalUrl || 'N/A'}`
                      : '';

                    const errorReport = `AI Prime Studio Diagnostic Report\nTemplate ID: ${tpl.id}\nTitle: ${tpl.title}\nCategory: ${tpl.category}\nHTTP Status: ${statusStr}\nError Code: ${codeStr}\nFailure Stage: ${stageStr}${proxyMeta}\nCorrelation ID: ${corrIdStr}\nSafe Message: ${uploadError}\nRefund Status: ${refundStr}\nTimestamp: ${timeStr}`;
                    navigator.clipboard.writeText(errorReport);
                    setCopiedError(true);
                    setTimeout(() => setCopiedError(false), 2000);
                  }}
                  className="p-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-[10px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                  title="Copy safe error details"
                >
                  {copiedError ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedError ? 'Copied' : 'Copy Details'}</span>
                </button>
              </div>

              {/* Diagnostic Metadata Badges */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-rose-500/20 text-[9.5px] font-mono">
                <span className="px-2 py-0.5 rounded bg-black/50 border border-white/10 text-stone-300">
                  HTTP {diagnosticDetails?.httpStatus === 0 ? '0 (Proxy/Net)' : (diagnosticDetails?.httpStatus ?? 400)}
                </span>
                <span className="px-2 py-0.5 rounded bg-black/50 border border-white/10 text-rose-300">
                  {diagnosticDetails?.errorCode || 'ERROR'}
                </span>
                <span className="px-2 py-0.5 rounded bg-black/50 border border-white/10 text-amber-300">
                  stage:{diagnosticDetails?.stage || 'validation'}
                </span>
                {diagnosticDetails?.isHtmlResponse && (
                  <span className="px-2 py-0.5 rounded bg-purple-500/20 border border-purple-500/30 text-purple-200">
                    HTML Proxy ({diagnosticDetails.contentType || 'text/html'})
                  </span>
                )}
                {diagnosticDetails?.correlationId && (
                  <span className="px-2 py-0.5 rounded bg-black/50 border border-white/10 text-sky-300 truncate max-w-[150px]">
                    id:{diagnosticDetails.correlationId}
                  </span>
                )}
                {diagnosticDetails?.refunded ? (
                  <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 font-bold">
                    ✓ Credits 100% Refunded
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-sky-500/20 border border-sky-500/30 text-sky-300 font-bold">
                    Credits Preserved (0 Deducted)
                  </span>
                )}
              </div>
            </div>
          )}
        </section>
        </div>

        {/* 4. RELATED TEMPLATES SECTION */}
        {relatedTemplates.length > 0 && (
          <section className="pt-3 lg:pt-6 lg:mt-6 lg:col-span-12 space-y-2.5 border-t border-white/10">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-white">
                Related Templates
              </h3>
              <span className="text-[11px] text-amber-300 font-semibold">
                Tap to switch
              </span>
            </div>

            <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1 -mx-4 px-4 lg:mx-0 lg:px-0">
              {relatedTemplates.map((rel) => {
                const relIsVideo = isVideoTemplateItem(rel);
                const relStillPoster =
                  rel.coverImage ||
                  rel.posterWebpUrl ||
                  rel.posterUrl ||
                  (rel.cover && !isVideoMedia(rel.cover) ? rel.cover : '') ||
                  (rel.preview && !isVideoMedia(rel.preview) ? rel.preview : '') ||
                  (rel.sampleResult && !isVideoMedia(rel.sampleResult) ? rel.sampleResult : '') ||
                  resolveAdaptiveVideoSources({
                    sourceUrl: rel.coverVideo || rel.cover || rel.preview,
                    posterWebpUrl: rel.posterWebpUrl || rel.posterUrl
                  }).posterWebpUrl;
                const relVideoUrl =
                  rel.preview480Url ||
                  rel.coverVideo ||
                  (isVideoMedia(rel.preview) ? rel.preview : '') ||
                  (isVideoMedia(rel.cover) ? rel.cover : '') ||
                  rel.sampleResult;

                return (
                  <div
                    key={rel.id}
                    tabIndex={0}
                    onClick={() => setSelectedTemplate(rel)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedTemplate(rel);
                      }
                    }}
                    onContextMenu={(e) => e.preventDefault()}
                    className="group w-28 sm:w-32 shrink-0 rounded-2xl p-[1.5px] luxury-irid-thin luxury-surface-card shadow-[0_12px_28px_-10px_rgba(0,0,0,0.85)] hover:shadow-[0_16px_34px_-8px_rgba(0,0,0,0.95),0_0_16px_rgba(212,175,55,0.28)] cursor-pointer transition-all active:scale-95 focus:outline-none select-none protected-media"
                  >
                    <div className="w-full h-full rounded-[14.5px] overflow-hidden bg-[#12151D] p-1">
                      <div className="relative aspect-[3/4] rounded-xl overflow-hidden bg-[#0a0612]">
                        {relStillPoster ? (
                          <img
                            src={relStillPoster}
                            alt={rel.title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        ) : relIsVideo && relVideoUrl ? (
                          <video
                            src={relVideoUrl}
                            muted
                            playsInline
                            preload="metadata"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        ) : (
                          <img
                            src={rel.cover}
                            alt={rel.title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        )}
                        {relIsVideo && (
                          <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded-md bg-black/80 border border-pink-400/50 text-[8px] font-extrabold text-pink-200 flex items-center gap-0.5 pointer-events-none">
                            <VideoIcon className="w-2.5 h-2.5 text-pink-300" />
                            <span>Video</span>
                          </div>
                        )}
                        <div className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded-md bg-black/85 text-[8px] font-bold text-amber-300">
                          {rel.creditCost} ✦
                        </div>
                      </div>
                      <h4 className="text-[10px] font-bold text-white truncate mt-1 px-0.5">
                        {rel.title}
                      </h4>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 5. SECONDARY CREATE OWN CTA FOR FACE SWAP TEMPLATES ONLY */}
        {tpl.isFaceSwap && (
          <section className="pt-3 lg:col-span-12 lg:max-w-xl border-t border-white/10 lg:border-t-0">
            <button
              type="button"
              onClick={handleOpenCreateOwnStudio}
              className={`w-full min-h-[44px] py-3 px-4 rounded-2xl ${NEON_VIOLET_CARD_SURFACE} hover:brightness-110 text-stone-100 text-xs font-bold flex items-center justify-between transition-all cursor-pointer`}
            >
              <div className="flex items-center gap-2.5 text-left">
                <VideoIcon className="w-4 h-4 text-pink-300 shrink-0" />
                <div>
                  <span className="block text-white">Create Own (Upload Your Video)</span>
                  <span className="block text-[10px] text-fuchsia-200/80 font-normal">
                    Open Studio to upload your own MP4 or MOV reel
                  </span>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-fuchsia-200/80 shrink-0" />
            </button>
          </section>
        )}
      </main>

      {/* 5. STICKY BOTTOM GENERATION CTA */}
      <footer className="fixed bottom-0 inset-x-0 z-40 p-3.5 lg:px-6 lg:py-3 pb-[calc(0.875rem+env(safe-area-inset-bottom))] bg-[#171B24]/95 backdrop-blur-xl border-t border-[#282C37]">
        <div className="max-w-md lg:max-w-6xl xl:max-w-7xl mx-auto">
        <div className="space-y-1.5 lg:space-y-0 lg:flex lg:items-center lg:justify-between lg:gap-6">
          <div className="space-y-1.5 lg:flex-1 lg:min-w-0">
          {(isCustomerPaused || isTemplateBlockedForCustomer) && (
            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-[11px] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="leading-snug">
                {isCustomerPaused
                  ? (generationGate.reason || 'Generation paused for maintenance. No credits deducted.')
                  : 'This template is temporarily unavailable. No credits deducted.'}
              </span>
            </div>
          )}

          {ctaNotice && !(isCustomerPaused || isTemplateBlockedForCustomer) && (
            <div role="alert" className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-100 text-[11px] flex items-center gap-2" data-testid="cta-problem-notice">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="leading-snug">{ctaNotice}</span>
            </div>
          )}

          <div className="hidden lg:flex items-center gap-2 flex-wrap text-[11px] text-stone-400">
            <span>
              {isCustomerPaused
                ? 'Templates browsing & My Creations downloads remain active.'
                : customerQuote.status === 'FX_EXPIRED' && liveFxStatus && !liveFxStatus.isFresh
                ? 'Price is being refreshed. Please try again in a moment.'
                : customerQuote.status === 'EVALUATION_ONLY'
                ? 'Evaluation model reserved for Studio testing.'
                : isQuotePending || liveCreditCost <= 0
                ? 'This template is temporarily unavailable right now.'
                : !hasCredits
                ? `Requires ${liveCreditCost} credits (Balance: ${userBalance})`
                : '100% credit refund if generation fails'}
            </span>
            {isHiggsfieldMotionTemplate && liveCreditCost > 0 && (
              <span className="text-stone-300" data-testid="result-length-line-desktop">
                · Result: {trimmedDuration}s video{hfMultiPartQuote && hfMultiPartQuote.partCount > 1 ? ` (${hfMultiPartQuote.partCount} parts)` : ''} · {liveCreditCost} credits
              </span>
            )}
          </div>
          </div>

          <div className="space-y-1.5 lg:w-[390px] lg:shrink-0">
          {(() => {
            const isCtaReady =
              !isGenerating &&
              !isCustomerPaused &&
              !isTemplateBlockedForCustomer &&
              isReadyForSubmit &&
              !isQuotePending &&
              liveCreditCost > 0;
            // The button always looks premium/active. If something is missing, tapping it explains exactly what.
            const ctaProblem: string | null = isCustomerPaused
              ? (generationGate.reason || 'Generation is paused for maintenance. No credits were deducted.')
              : (isTemplateBlockedForCustomer || isQuotePending || liveCreditCost <= 0)
              ? (isVerifiedAdminUser ? 'Price verification is pending for this template.' : 'This template is temporarily unavailable. No credits were deducted.')
              : !isReadyForSubmit
              ? (isSinglePersonFaceSwap
                  ? 'Please add at least 1 clear face photo (4–5 recommended) to continue.'
                  : tpl.isFaceSwap
                  ? 'Please upload the required photos to continue.'
                  : `Please add the required ${hasVideoSlots ? 'video' : 'photo'} inputs to continue.`)
              : null;
            return (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    if (isGenerating) return;
                    if (ctaProblem) {
                      setCtaNotice(ctaProblem);
                      return;
                    }
                    setCtaNotice(null);
                    handleGenerateClick();
                  }}
                  aria-disabled={Boolean(ctaProblem) || isGenerating}
                  disabled={isGenerating}
                  className="flex-1 min-h-[44px] py-3.5 sm:py-4 px-4 sm:px-5 rounded-2xl text-base font-black flex items-center justify-between shadow-2xl luxury-cta-primary cursor-pointer"
                >
                  <span className="luxury-sheen" aria-hidden="true" />
                  <div className="relative z-[1] flex items-center gap-2 min-w-0">
                    {isGenerating ? (
                      <>
                        <RefreshCw className="w-5 h-5 animate-spin shrink-0" />
                        <span className="truncate">Generating AI Result...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-5 h-5 fill-current shrink-0" />
                        <span className="truncate text-sm sm:text-base">
                          {isCustomerPaused
                            ? 'Generation Paused'
                            : (isTemplateBlockedForCustomer || isQuotePending || liveCreditCost <= 0)
                            ? (isVerifiedAdminUser ? 'Verification Pending' : 'Temporarily Unavailable')
                            : isSinglePersonFaceSwap
                            ? (!isReadyForSubmit
                                ? 'Add 4–5 Face Photos'
                                : 'Swap Face Now')
                            : tpl.isFaceSwap
                            ? (!isAllInputsReady
                                ? 'Upload Couple Photos to Continue'
                                : 'Swap Face Now')
                            : isAllInputsReady
                            ? (isVideo ? 'Create Video Now' : 'Create Photo Now')
                            : (tpl.category === 'Couple'
                                ? (filledSlotsCount === 0 ? 'Upload 2 Photos to Continue' : 'Upload Partner Photo to Continue')
                                : `Add ${totalSlots - filledSlotsCount} More ${hasVideoSlots ? 'Video' : 'Photo'}`)}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="relative z-[1] flex items-center gap-1 px-2.5 py-1 rounded-xl bg-black/55 text-[#f5d77f] border border-[#d4af37]/45 text-xs font-black tabular-nums shrink-0">
                    <span>
                      {isVerifiedAdminUser
                        ? '0 Credits (Admin)'
                        : (liveCreditCost > 0 ? `${liveCreditCost} Credits` : `${tpl.creditCost || 0} Credits`)}
                    </span>
                  </div>
                </button>
              </div>
            );
          })()}

          <div className="flex lg:hidden items-center justify-center gap-2 flex-wrap text-[10.5px] text-center text-stone-400">
            <span>
              {isCustomerPaused
                ? 'Templates browsing & My Creations downloads remain active.'
                : customerQuote.status === 'FX_EXPIRED' && liveFxStatus && !liveFxStatus.isFresh
                ? 'Price is being refreshed. Please try again in a moment.'
                : customerQuote.status === 'EVALUATION_ONLY'
                ? 'Evaluation model reserved for Studio testing.'
                : isQuotePending || liveCreditCost <= 0
                ? 'This template is temporarily unavailable right now.'
                : !hasCredits
                ? `Requires ${liveCreditCost} credits (Balance: ${userBalance})`
                : '100% credit refund if generation fails'}
            </span>
            {isHiggsfieldMotionTemplate && liveCreditCost > 0 && (
              <span className="text-stone-300" data-testid="result-length-line">
                · Result: {trimmedDuration}s video{hfMultiPartQuote && hfMultiPartQuote.partCount > 1 ? ` (${hfMultiPartQuote.partCount} parts)` : ''} · {liveCreditCost} credits
              </span>
            )}
          </div>
          </div>
        </div>
        </div>
      </footer>

      <LikenessPermissionDialog
        open={showPermissionDialog}
        saving={likenessPerm.saving}
        error={likenessPerm.error}
        onCancel={() => setShowPermissionDialog(false)}
        onConfirm={async () => {
          const ok = await likenessPerm.accept();
          if (ok) {
            setShowPermissionDialog(false);
            handleGenerateClick({ skipPermissionCheck: true });
          }
        }}
      />

      {/* 409 Price Increase Confirmation Modal */}
      {priceConfirmation && (
        <div className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className={`max-w-sm w-full ${NEON_VIOLET_PANEL_SURFACE} border-[#d4af37]/50 rounded-3xl p-5 space-y-4 shadow-2xl`}>
            <h3 className="text-base font-extrabold text-white">Credit Cost Updated</h3>
            <p className="text-xs text-stone-300 leading-relaxed">
              Server quote recalculation updated required credits from{' '}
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
                  setPriceConfirmation(null);
                  handleGenerateClick({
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

      <TutorialPlayerModal
        isOpen={tutorialModalOpen}
        onClose={() => setTutorialModalOpen(false)}
        placement="template_detail_help"
      />

      {/* 6. MOBILE BOTTOM SHEET MEDIA PICKER */}
      <AnimatePresence>
        {isPickerOpen && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-md">
            {/* Backdrop click to dismiss */}
            <div
              className="absolute inset-0"
              onClick={() => setIsPickerOpen(false)}
            />

            <motion.div
              initial={{ y: '100%', opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: '100%', opacity: 0 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className={`relative w-full max-w-md ${NEON_VIOLET_PANEL_SURFACE} rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl z-10 space-y-4`}
            >
              {/* Sheet Drag Handle */}
              <div className="w-10 h-1 rounded-full bg-white/20 mx-auto" />

              {/* Header */}
              <div className="text-center space-y-0.5">
                <h3 className="text-base font-extrabold text-white">
                  {activePickingSlot?.type === 'video' ? 'Add Video' : 'Add User Face Photo'}
                </h3>
                <p className="text-xs text-stone-400">
                  Choose how you'd like to add your {activePickingSlot?.type === 'video' ? 'video' : 'User Face photo'}
                </p>
              </div>

              {/* Action Buttons */}
              <div className="space-y-2.5 pt-1">
                {/* Option 1: Gallery */}
                <button
                  type="button"
                  onClick={handleSelectGallery}
                  className={`w-full p-3.5 rounded-2xl ${NEON_VIOLET_CARD_SURFACE} flex items-center justify-between text-left transition-all active:scale-98 cursor-pointer group`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-sm font-bold text-white block">
                        {activePickingSlot?.type === 'video' ? 'Video Gallery' : 'Photo Gallery'}
                      </span>
                      <span className="text-[11px] text-stone-400 block">
                        Pick from your device library
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-400 group-hover:text-amber-300 transition-colors" />
                </button>

                {/* Option 2: Camera */}
                <button
                  type="button"
                  onClick={handleSelectCamera}
                  className={`w-full p-3.5 rounded-2xl ${NEON_VIOLET_CARD_SURFACE} flex items-center justify-between text-left transition-all active:scale-98 cursor-pointer group`}
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-orange-500/20 border border-orange-500/40 flex items-center justify-center text-orange-300">
                      <Camera className="w-5 h-5" />
                    </div>
                    <div>
                      <span className="text-sm font-bold text-white block">
                        {activePickingSlot?.type === 'video' ? 'Record Video' : 'Take Photo'}
                      </span>
                      <span className="text-[11px] text-stone-400 block">
                        Use your camera right now
                      </span>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-400 group-hover:text-amber-300 transition-colors" />
                </button>
              </div>

              {/* Cancel Button */}
              <button
                type="button"
                onClick={() => setIsPickerOpen(false)}
                className="w-full py-3 rounded-2xl bg-white/5 hover:bg-white/10 text-xs font-bold text-stone-300 text-center transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
};
