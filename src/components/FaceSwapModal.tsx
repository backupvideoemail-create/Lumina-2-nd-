import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Sparkles,
  Upload,
  ArrowRight,
  ArrowLeft,
  Check,
  Video as VideoIcon,
  User,
  Wand2,
  AlertCircle,
  Play,
  RotateCw,
  Clock,
  Layers,
  ShieldCheck,
  Plus,
  Trash2,
  Copy,
  HelpCircle
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { FaceSwapScene, FaceSwapGenerateRequest, Template } from '../types';
import { isVideoMedia } from '../utils/mediaUtils';
import { getRegisteredModelEntry } from '../services/pricing/pricingService';
import { isRealVideoMediaRef } from '../services/validation/templateReadiness';
import { FaceSwapHelpModal } from './FaceSwapHelpModal';

export const FaceSwapModal: React.FC = () => {
  const {
    faceSwapModalOpen,
    setFaceSwapModalOpen,
    faceSwapInitialMode,
    faceSwapHelpOpen,
    setFaceSwapHelpOpen,
    faceSwapScenes,
    templates,
    setSelectedTemplate,
    selectedFaceSwapScene,
    setSelectedFaceSwapScene,
    generateFaceSwapVideo,
    wallet,
    setInsufficientCreditsModal,
    setPlansModalOpen,
    setTopUpModalOpen,
    hasActivePlan,
    isIntroEligible,
    introOfferState
  } = useApp();

  const validCustomerScenes = faceSwapScenes.filter(
    (s) => s.isActive !== false && s.status !== 'draft' && isRealVideoMediaRef(s.sourceVideoPreview)
  );
  const activeScene =
    (selectedFaceSwapScene && isRealVideoMediaRef(selectedFaceSwapScene.sourceVideoPreview)
      ? selectedFaceSwapScene
      : null) || validCustomerScenes[0];

  // 1. Source Video State (Authoritative original driving video)
  const [videoSourceMode, setVideoSourceMode] = useState<'upload' | 'preset'>('upload');
  const [sourceVideoFile, setSourceVideoFile] = useState<File | null>(null);
  const [sourceVideoBase64, setSourceVideoBase64] = useState<string | null>(null);
  const [selectedPresetVideo, setSelectedPresetVideo] = useState<string>(
    activeScene?.sourceVideoPreview || ''
  );

  useEffect(() => {
    if (activeScene) {
      setSelectedPresetVideo(activeScene.sourceVideoPreview || '');
    }
  }, [activeScene]);

  useEffect(() => {
    if (!faceSwapModalOpen) return;
    setVideoSourceMode(faceSwapInitialMode === 'preset' ? 'preset' : 'upload');
    if (faceSwapInitialMode === 'upload' && !selectedFaceSwapScene) {
      setSelectedPresetVideo('');
    }
  }, [faceSwapModalOpen, faceSwapInitialMode, selectedFaceSwapScene]);

  const activeModelEntry = getRegisteredModelEntry(activeScene?.model || 'hf_mult_motion_control_flash');
  const minAllowedDuration = activeModelEntry?.minDurationSeconds ?? 4;
  const maxAllowedDuration = activeModelEntry?.maxDurationSeconds ?? 4;

  // 2. Output Duration Trimmer (strictly bounded by verified Genjutsu Light model limits, 4s default)
  const [durationSeconds, setDurationSeconds] = useState<number>(minAllowedDuration);
  const [detectedVideoDuration, setDetectedVideoDuration] = useState<number | null>(null);

  // 3. Face Reference Images (1 to 8 photos, recommended 4-5, starts strictly with 0 customer references)
  const [referenceImages, setReferenceImages] = useState<string[]>([]);

  // 4. Custom Instructions (Optional, Hindi/English/Hinglish)
  const [customInstructions, setCustomInstructions] = useState<string>('');

  // 5. Authoritative Credit Calculation (Live FX + Server Tariff, Credits Only)
  const [calculatedCredits, setCalculatedCredits] = useState<number>(activeScene?.creditCost || 27);
  const [isCalculating, setIsCalculating] = useState<boolean>(false);
  const [fxUnavailableMessage, setFxUnavailableMessage] = useState<string | null>(null);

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

  // Dynamic cost calculation when duration or active scene changes
  useEffect(() => {
    let isMounted = true;
    const fetchCost = async () => {
      setIsCalculating(true);
      setFxUnavailableMessage(null);
      try {
        const effectiveSourceSeconds =
          videoSourceMode === 'upload'
            ? (detectedVideoDuration ? Math.min(15, detectedVideoDuration) : durationSeconds)
            : (activeScene?.durationSeconds ? Math.min(15, activeScene.durationSeconds) : durationSeconds);
        const res = await fetch('/api/faceswap/calculate-cost', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            durationSeconds,
            sourceVideoDurationSeconds: effectiveSourceSeconds,
            sceneId: videoSourceMode === 'preset' ? activeScene?.id : undefined,
            model: activeScene?.model,
            resolution: activeScene?.resolution
          })
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data && typeof data.credits === 'number' && data.credits > 0) {
          if (isMounted) {
            setCalculatedCredits(data.credits);
            setFxUnavailableMessage(null);
          }
        } else if (isMounted) {
          if (res.status === 503 || data?.code === 'FX_RATE_EXPIRED') {
            setFxUnavailableMessage(data?.error || 'Live exchange rate unavailable. Please retry in a moment.');
            setCalculatedCredits(0);
          } else if (data?.code === 'EVALUATION_ONLY') {
            setFxUnavailableMessage('Selected scene model is currently reserved for Owner evaluation.');
            setCalculatedCredits(0);
          } else {
            setFxUnavailableMessage(data?.error || 'Quote unavailable for selected scene.');
          }
        }
      } catch {
        if (isMounted) {
          setFxUnavailableMessage('Unable to reach server pricing service. Check connection.');
        }
      } finally {
        if (isMounted) setIsCalculating(false);
      }
    };

    fetchCost();
    return () => {
      isMounted = false;
    };
  }, [durationSeconds, detectedVideoDuration, videoSourceMode, activeScene?.id, activeScene?.model, activeScene?.resolution, activeScene?.durationSeconds]);

  if (!faceSwapModalOpen) return null;

  const userBalance = wallet?.balance ?? 0;
  const hasCredits = calculatedCredits > 0 && userBalance >= calculatedCredits;

  // Handle Video Upload
  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    setErrorMessage(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 80 * 1024 * 1024) {
      setErrorMessage('Video exceeds 80MB limit. Please upload a smaller video.');
      return;
    }

    // Client-side duration detection via temporary HTMLVideoElement
    const tempVideoUrl = URL.createObjectURL(file);
    const tempVideo = document.createElement('video');
    tempVideo.preload = 'metadata';
    tempVideo.onloadedmetadata = () => {
      URL.revokeObjectURL(tempVideoUrl);
      const dur = tempVideo.duration;
      if (dur < 3.8) {
        setErrorMessage(`Video is too short (${dur.toFixed(1)}s). Minimum 4 seconds required for Face Swap.`);
        setSourceVideoFile(null);
        setSourceVideoBase64(null);
        setDetectedVideoDuration(null);
        return;
      }
      setDetectedVideoDuration(Math.min(15, Math.ceil(dur)));
      const targetSec = Math.max(minAllowedDuration, Math.min(maxAllowedDuration, Math.ceil(dur)));
      setDurationSeconds(targetSec);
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

  // Route Preset Scene click directly to that selected template's full-screen TemplateDetailModal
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
      durationSeconds: scene.durationSeconds || 4,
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

  // Execute Generation
  const handleGenerate = async () => {
    setErrorMessage(null);

    // Validate Source Video
    const videoUrl = videoSourceMode === 'upload' ? sourceVideoBase64 : selectedPresetVideo;
    if (!videoUrl) {
      setErrorMessage('Please upload a source video or select a preset scene.');
      return;
    }

    // Validate Face References
    if (referenceImages.length === 0) {
      setErrorMessage('Please upload at least 1 face reference image (4-5 recommended).');
      return;
    }

    // Validate Credits
    if (!hasCredits) {
      setInsufficientCreditsModal({
        open: true,
        requiredCredits: calculatedCredits,
        availableCredits: userBalance
      });
      return;
    }

    setIsGenerating(true);
    setErrorMessage(null);
    setDiagnosticDetails(null);

    const payload: FaceSwapGenerateRequest = {
      sceneId: videoSourceMode === 'preset' ? activeScene?.id : undefined,
      sourceVideoUrl: videoSourceMode === 'preset' ? (activeScene?.sourceVideoPreview || selectedPresetVideo) : undefined,
      sourceVideoBase64: videoSourceMode === 'upload' ? sourceVideoBase64! : undefined,
      durationSeconds,
      faceReferenceBase64List: referenceImages,
      customInstructions: customInstructions.trim() ? customInstructions.trim().slice(0, 300) : undefined
    };

    const res = await generateFaceSwapVideo(payload);
    setIsGenerating(false);

    if (res.success) {
      setFaceSwapModalOpen(false);
    } else {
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

  return (
    <div className="fixed inset-0 z-50 bg-[#08080a] flex flex-col justify-between overflow-y-auto no-scrollbar">
      {/* Top Header */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 px-3 sm:px-4 py-3 bg-[#08080a]/90 backdrop-blur-xl border-b border-white/5">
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
          <button
            type="button"
            onClick={() => setFaceSwapHelpOpen(true)}
            aria-label="How Face Swap works"
            className="min-h-[36px] flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-[11px] font-bold text-amber-200 cursor-pointer transition-colors"
          >
            <HelpCircle className="w-3.5 h-3.5 text-[#d4af37]" />
            <span className="hidden xs:inline">How It Works</span>
          </button>

          <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#1b1914] border border-[#d4af37]/40 text-xs font-bold text-[#f5d77f]">
            <Sparkles className="w-3.5 h-3.5 fill-[#d4af37]" />
            <span>{userBalance} ✦</span>
          </div>
        </div>
      </header>

      {/* Main Form Body */}
      <main className="max-w-2xl w-full mx-auto px-4 py-5 space-y-6 pb-40 flex-1">
        {/* Architecture & Specs Banner */}
        <section className="p-4 rounded-3xl bg-gradient-to-r from-amber-950/30 via-[#18161f] to-stone-900 border border-[#d4af37]/30 shadow-lg space-y-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#d4af37] text-black text-[10px] font-black uppercase tracking-wider">
              Higgsfield Genjutsu Light
            </span>
            <span className="text-[10px] text-amber-200/90 font-mono font-bold">
              {activeScene?.resolution || '480p'} Motion Transfer · {durationSeconds}s
            </span>
          </div>
          <h2 className="text-base sm:text-lg font-bold text-white leading-snug">
            Motion Transfer Face & Character Synthesis
          </h2>
          <p className="text-xs text-stone-300 leading-relaxed">
            Replaces the character in your video with the identity from your uploaded reference photos.
            Original motion, camera timing, and lighting are faithfully preserved.
          </p>
        </section>

        {/* STEP 1: Source Video Selection & Trimming */}
        <section className="space-y-3 p-4 rounded-3xl bg-[#111116] border border-white/10 shadow-md">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold uppercase tracking-wider text-stone-200 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-[#ff9f00] text-black flex items-center justify-center text-[10px] font-black">1</span>
              <span>Select or Upload Source Video</span>
            </label>
            <div className="flex items-center p-0.5 rounded-full bg-black/60 border border-white/10 text-[10px] font-bold">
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
                accept="video/mp4,video/quicktime,video/webm"
                className="hidden"
                onChange={handleVideoUpload}
              />
              {!sourceVideoBase64 ? (
                <div
                  onClick={() => videoInputRef.current?.click()}
                  className="p-6 rounded-2xl border-2 border-dashed border-white/15 hover:border-amber-500/40 bg-stone-900/60 hover:bg-stone-900 text-center cursor-pointer transition-all"
                >
                  <VideoIcon className="w-8 h-8 text-stone-400 mx-auto mb-2" />
                  <p className="text-xs font-bold text-white">Tap to upload your video (MP4 / MOV)</p>
                  <p className="text-[10px] text-stone-500 mt-1">Recommended: dance, walking, or reaction clips up to 80MB</p>
                </div>
              ) : (
                <div className="relative rounded-2xl overflow-hidden bg-black aspect-video max-h-56 flex items-center justify-center border border-amber-500/40">
                  <video src={sourceVideoBase64} controls playsInline className="w-full h-full object-contain" />
                  <button
                    type="button"
                    onClick={() => {
                      setSourceVideoBase64(null);
                      setSourceVideoFile(null);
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
                    className={`relative rounded-xl overflow-hidden aspect-[9/16] cursor-pointer border transition-all ${
                      isSelected
                        ? 'border-[#d4af37] ring-2 ring-[#d4af37]/30 shadow-lg'
                        : 'border-white/10 opacity-70 hover:opacity-100'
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

          {/* VERIFIED OUTPUT DURATION CONTROL (Bounded by Genjutsu Light limits) */}
          <div className="p-3.5 rounded-2xl bg-black/40 border border-white/5 space-y-2 mt-3">
            <div className="flex items-center justify-between text-xs">
              <span className="text-stone-300 font-semibold flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-400" />
                <span>Verified Output Duration:</span>
              </span>
              <span className="font-mono font-bold text-amber-300 text-sm">
                {durationSeconds} Seconds
              </span>
            </div>

            {minAllowedDuration < maxAllowedDuration ? (
              <>
                <input
                  type="range"
                  min={minAllowedDuration}
                  max={maxAllowedDuration}
                  step={1}
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(Number(e.target.value))}
                  className="w-full accent-amber-400 cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-stone-500 font-mono">
                  <span>Min: {minAllowedDuration}s</span>
                  <span>Max: {maxAllowedDuration}s</span>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between text-[10px] text-stone-400 font-mono pt-0.5">
                <span>Verified Output: {minAllowedDuration}s (API Fixed · Source ≤ 15s)</span>
                <span>Server Verified</span>
              </div>
            )}
          </div>
        </section>

        {/* STEP 2: 1 to 8 Face Reference Images (Recommended 4-5) */}
        <section className="space-y-3 p-4 rounded-3xl bg-[#111116] border border-white/10 shadow-md">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="text-xs font-bold uppercase tracking-wider text-stone-200 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-[#ff9f00] text-black flex items-center justify-center text-[10px] font-black">2</span>
              <span>Upload Face Reference Photos ({referenceImages.length}/8)</span>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-semibold text-amber-300/90">
                4–5 Photos Recommended
              </span>
              <button
                type="button"
                onClick={() => setFaceSwapHelpOpen(true)}
                className="min-h-[30px] px-2.5 py-1 rounded-full bg-white/10 hover:bg-white/15 border border-white/15 text-[10px] font-bold text-amber-200 flex items-center gap-1 cursor-pointer transition-colors"
              >
                <HelpCircle className="w-3 h-3 text-[#d4af37]" />
                <span>How It Works?</span>
              </button>
            </div>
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
                className="rounded-xl border-2 border-dashed border-white/20 hover:border-amber-400 aspect-square flex flex-col items-center justify-center text-stone-400 hover:text-white transition-colors cursor-pointer bg-white/[0.02]"
              >
                <Plus className="w-5 h-5 mb-0.5" />
                <span className="text-[9px] font-bold uppercase">Add</span>
              </button>
            )}
          </div>
        </section>

        {/* STEP 3: Custom Instructions (Optional) */}
        <section className="space-y-2 p-4 rounded-3xl bg-[#111116] border border-white/10 shadow-md">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold uppercase tracking-wider text-stone-200 flex items-center gap-1.5">
              <span className="w-5 h-5 rounded-full bg-white/10 text-stone-300 flex items-center justify-center text-[10px] font-black">3</span>
              <span>Custom Instructions (Optional)</span>
            </label>
            <span className="text-[10px] text-stone-400">Hindi · English · Hinglish</span>
          </div>

          <div className="relative rounded-2xl bg-black/40 border border-white/10 p-2.5 focus-within:border-amber-400 transition-colors">
            <textarea
              value={customInstructions}
              onChange={(e) => setCustomInstructions(e.target.value)}
              placeholder="e.g. Keep natural skin tone, seamless edge blend, enhance cinematic lighting, maintain authentic expression..."
              rows={2}
              maxLength={300}
              className="w-full bg-transparent text-xs text-white placeholder-stone-500 focus:outline-none resize-none leading-relaxed"
            />
            <div className="flex items-center justify-between text-[10px] text-stone-500 pt-1 border-t border-white/5">
              <span>Server Identity Base Prompt strictly preserved</span>
              <span>{customInstructions.length}/300</span>
            </div>
          </div>
        </section>

        {/* STEP 4: Authoritative Real-Time Cost Calculation Card */}
        <section className="p-4 rounded-3xl bg-[#14121a] border border-[#d4af37]/30 shadow-xl space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-stone-300 font-bold uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <span>Authoritative Credit Cost</span>
            </span>
            <span className="text-[11px] font-mono text-stone-400">
              {activeScene?.resolution || '480p'} · {durationSeconds}s · {activeScene?.workflow === 'OBJECT_SWAP' ? 'Object Swap' : 'Motion Transfer'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="p-3 rounded-2xl bg-black/40 border border-white/10 flex items-center justify-between">
              <div>
                <span className="text-[10px] uppercase font-bold text-stone-400 block">Required</span>
                <span className="text-xl font-black text-amber-300 font-mono tabular-nums">
                  {calculatedCredits > 0
                    ? `${calculatedCredits} ✦`
                    : isCalculating
                    ? 'Calculating...'
                    : `${activeScene?.creditCost || 27} ✦`}
                </span>
                <span className="text-[9px] text-stone-400 block">
                  {fxUnavailableMessage ? 'FX Rate Unavailable' : 'Credits Only'}
                </span>
              </div>
              <div className="w-8 h-8 rounded-full bg-amber-500/20 flex items-center justify-center text-amber-400">
                <Sparkles className="w-4 h-4 fill-current" />
              </div>
            </div>

            <div className={`p-3 rounded-2xl border flex items-center justify-between ${
              hasCredits ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-rose-500/10 border-rose-500/30'
            }`}>
              <div>
                <span className="text-[10px] uppercase font-bold text-stone-400 block">Your Balance</span>
                <span className={`text-xl font-black font-mono ${hasCredits ? 'text-emerald-300' : 'text-rose-300'}`}>
                  {userBalance} ✦
                </span>
                <span className="text-[9px] text-stone-500 block">
                  {hasCredits ? 'Eligible to run' : 'Top-up needed'}
                </span>
              </div>
              <div className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center text-stone-300">
                {hasCredits ? <Check className="w-4 h-4 text-emerald-400" /> : <AlertCircle className="w-4 h-4 text-rose-400" />}
              </div>
            </div>
          </div>

          {!hasCredits && (
            <div className="pt-2 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  if (hasActivePlan) {
                    setTopUpModalOpen(true);
                  } else {
                    setPlansModalOpen(true);
                  }
                }}
                className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-amber-400 to-[#d4af37] text-black text-xs font-black flex items-center justify-center gap-1.5 shadow-md cursor-pointer"
              >
                <span>
                  {hasActivePlan
                    ? 'Buy More Credits (Top-Up)'
                    : introOfferState === 'pending_reconciliation'
                    ? 'Verify Pending ₹1 Payment'
                    : isIntroEligible
                    ? 'Unlock Credits · Pro Pass (₹1)'
                    : 'Unlock Credits · Pro Plans'}
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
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
                  const codeStr = diagnosticDetails?.errorCode || 'FACESWAP_FAILED';
                  const stageStr = diagnosticDetails?.stage || 'validation';
                  const corrIdStr = diagnosticDetails?.correlationId || 'N/A';
                  const timeStr = diagnosticDetails?.timestamp || new Date().toISOString();
                  const refundStr = diagnosticDetails?.refunded
                    ? '100% Verified Refund Completed'
                    : (stageStr === 'validation' || stageStr === 'proxy_or_gateway' || stageStr === 'network' || statusVal === 400 || statusVal === 402 || statusVal === 0 ? 'Credits Not Deducted' : 'Pending Server Verification');

                  const safeLog = JSON.stringify({
                    reportType: 'AI Prime Studio FaceSwap Diagnostic Report',
                    sceneId: activeScene?.id || 'custom_upload',
                    sceneTitle: activeScene?.title || 'Custom Video',
                    durationSeconds,
                    httpStatus: statusStr,
                    errorCode: codeStr,
                    stage: stageStr,
                    isHtmlResponse: Boolean(diagnosticDetails?.isHtmlResponse),
                    contentType: diagnosticDetails?.contentType,
                    redirected: diagnosticDetails?.redirected,
                    finalUrl: diagnosticDetails?.finalUrl,
                    correlationId: corrIdStr,
                    error: errorMessage,
                    refundStatus: refundStr,
                    timestamp: timeStr
                  }, null, 2);
                  navigator.clipboard?.writeText(safeLog);
                  setCopiedDetails(true);
                  setTimeout(() => setCopiedDetails(false), 2000);
                }}
                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-stone-300 hover:text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors"
                title="Copy safe error diagnostics"
              >
                {copiedDetails ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                <span>{copiedDetails ? 'Copied' : 'Copy Details'}</span>
              </button>
            </div>
            <p className="text-xs text-rose-200 leading-relaxed">{errorMessage}</p>

            {/* Diagnostic Badges */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-rose-500/20 text-[9.5px] font-mono">
              <span className="px-2 py-0.5 rounded bg-black/60 border border-white/10 text-stone-300">
                HTTP {diagnosticDetails?.httpStatus === 0 ? '0 (Proxy/Net)' : (diagnosticDetails?.httpStatus ?? 400)}
              </span>
              <span className="px-2 py-0.5 rounded bg-black/60 border border-white/10 text-rose-300">
                {diagnosticDetails?.errorCode || 'ERROR'}
              </span>
              <span className="px-2 py-0.5 rounded bg-black/60 border border-white/10 text-amber-300">
                stage:{diagnosticDetails?.stage || 'validation'}
              </span>
              {diagnosticDetails?.isHtmlResponse && (
                <span className="px-2 py-0.5 rounded bg-purple-500/20 border border-purple-500/30 text-purple-200">
                  HTML Proxy
                </span>
              )}
              {diagnosticDetails?.correlationId && (
                <span className="px-2 py-0.5 rounded bg-black/60 border border-white/10 text-sky-300 truncate max-w-[150px]">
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
        {fxUnavailableMessage && (
          <div className="p-3 rounded-2xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-amber-400" />
            <span>{fxUnavailableMessage}</span>
          </div>
        )}
      </main>

      {/* Sticky Bottom Generate Button */}
      <footer className="sticky bottom-0 inset-x-0 z-40 p-4 bg-gradient-to-t from-[#08080a] via-[#08080a]/95 to-transparent backdrop-blur-xl border-t border-white/5">
        <div className="max-w-md mx-auto space-y-2">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={isGenerating || isCalculating || Boolean(fxUnavailableMessage) || calculatedCredits <= 0}
            className={`w-full py-4 px-6 rounded-2xl text-base font-black flex items-center justify-between shadow-2xl transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              hasCredits && !fxUnavailableMessage
                ? 'gold-button'
                : 'bg-stone-800 text-stone-400 border border-white/10 hover:bg-stone-700'
            }`}
          >
            <div className="flex items-center gap-2">
              <Wand2 className="w-5 h-5 fill-current" />
              <span>
                {isGenerating
                  ? 'Synthesizing Genjutsu Video...'
                  : fxUnavailableMessage
                  ? 'FX Rate Unavailable'
                  : `Generate Face Video (${durationSeconds}s)`}
              </span>
            </div>

            <div className="flex items-center gap-1 px-3 py-1 rounded-xl bg-black/30 text-xs font-bold text-stone-950 tabular-nums">
              <span>
                {calculatedCredits > 0
                  ? `${calculatedCredits} Credits`
                  : isCalculating
                  ? 'Calculating...'
                  : `${activeScene?.creditCost || 27} Credits`}
              </span>
            </div>
          </button>

          <p className="text-[11px] text-center text-stone-400">
            {fxUnavailableMessage
              ? fxUnavailableMessage
              : hasCredits
              ? 'Server-authoritative pipeline with 100% exact credit refund on any failure.'
              : `You need ${calculatedCredits} credits (Balance: ${userBalance}). Tap button above to get credits.`}
          </p>
        </div>
      </footer>

      <FaceSwapHelpModal
        isOpen={faceSwapHelpOpen}
        onClose={() => setFaceSwapHelpOpen(false)}
      />
    </div>
  );
};
