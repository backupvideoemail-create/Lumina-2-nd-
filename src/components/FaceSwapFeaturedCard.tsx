import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Play,
  Pause,
  Sparkles,
  Wand2,
  ArrowRight,
  Video,
  Flame,
  Volume2,
  VolumeX,
  Eye,
  CheckCircle2
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { FaceSwapScene } from '../types';
import { isVideoMedia } from '../utils/mediaUtils';
import { isRealVideoMediaRef } from '../services/validation/templateReadiness';
import {
  captureFirstFramePoster,
  getNetworkPlaybackProfile,
  mediaPlaybackCoordinator,
  reportHtmlVideoError,
  selectMediaRendition,
  subscribeNetworkProfileChange
} from '../services/media/mediaPlaybackManager';
import { HowItWorksControls } from './FaceSwapHelpModal';

export const FaceSwapFeaturedCard: React.FC = () => {
  const {
    faceSwapScenes,
    templates,
    setSelectedTemplate,
    openFaceSwapModal
  } = useApp();

  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Decoupled local state for featured banner: does NOT get mutated when user clicks gallery cards below
  const [localFeaturedScene, setLocalFeaturedScene] = useState<FaceSwapScene | null>(null);

  // Active scene for the featured banner: local featured scene if selected, otherwise first scene
  const activeScene = localFeaturedScene || faceSwapScenes[0] || {
    id: 'fsv_trending_dance_stage',
    title: 'Viral Instagram Reels Sequence',
    description: 'Electrifying neon stage choreography with fluid hip-hop footwork.',
    sourceVideoPreview: 'https://images.unsplash.com/photo-1547153760-18fc86324498?auto=format&fit=crop&w=900&q=80',
    resultVideoPreview: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?auto=format&fit=crop&w=900&q=80',
    sampleFace: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80',
    creditCost: 45,
    durationSeconds: 9,
    aspectRatio: '9:16' as const,
    category: 'Dance & Viral',
    tags: ['Face Swap', 'Dance', 'Instagram Reels']
  };

  const isDeadExternalVideo = (url?: string): boolean => Boolean(url && url.includes('assets.mixkit.co/'));

  const [liveDemoVideoUrl, setLiveDemoVideoUrl] = useState<string>('');
  const [failedMediaUrls, setFailedMediaUrls] = useState<string[]>([]);

  // Fetch live admin-managed global demo video from server
  useEffect(() => {
    let isMounted = true;
    fetch('/api/faceswap/config')
      .then((res) => res.json())
      .then((data) => {
        if (isMounted && data.demoVideoUrl && !isDeadExternalVideo(data.demoVideoUrl)) {
          setLiveDemoVideoUrl(data.demoVideoUrl);
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, []);

  const demoCandidates = [
    liveDemoVideoUrl,
    !isDeadExternalVideo(activeScene.demoVideoUrl) ? activeScene.demoVideoUrl : '',
    activeScene.resultVideoPreview,
    activeScene.sourceVideoPreview
  ].filter((u): u is string => Boolean(u && !failedMediaUrls.includes(u)));

  const rawCurrentMediaUrl = localFeaturedScene
    ? (localFeaturedScene.preview480Url ||
        localFeaturedScene.resultVideoPreview ||
        localFeaturedScene.sourceVideoPreview ||
        demoCandidates[0] ||
        '')
    : (demoCandidates[0] || activeScene.preview480Url || activeScene.resultVideoPreview || activeScene.sourceVideoPreview || '');

  const [networkProfile, setNetworkProfile] = useState(() => getNetworkPlaybackProfile());
  useEffect(() => subscribeNetworkProfileChange(setNetworkProfile), []);

  const rendition = selectMediaRendition({
    previewUrl: activeScene.preview480Url || rawCurrentMediaUrl,
    hdUrl: activeScene.playbackMasterUrl || (activeScene as any)?.hdVideoUrl || rawCurrentMediaUrl,
    network: networkProfile
  });
  const currentMediaUrl = rendition.selectedUrl || rawCurrentMediaUrl;
  const isCurrentVideo = isVideoMedia(currentMediaUrl);
  const [capturedPoster, setCapturedPoster] = useState<string>('');
  const [isFrameReady, setIsFrameReady] = useState<boolean>(false);

  const posterImage =
    activeScene.posterWebpUrl ||
    activeScene.posterUrl ||
    (!isVideoMedia(activeScene.resultVideoPreview) && activeScene.resultVideoPreview ? activeScene.resultVideoPreview : undefined) ||
    (!isVideoMedia(activeScene.sourceVideoPreview) && activeScene.sourceVideoPreview ? activeScene.sourceVideoPreview : undefined) ||
    capturedPoster ||
    undefined;

  useEffect(() => {
    setIsFrameReady(false);
  }, [currentMediaUrl]);

  // Register featured player with global coordinator
  useEffect(() => {
    const unregister = mediaPlaybackCoordinator.register(
      'faceswap_featured_card',
      () => {
        if (videoRef.current && !videoRef.current.paused) {
          videoRef.current.pause();
          setIsPlaying(false);
        }
      },
      {
        priority: 5,
        screen: 'home',
        play: () => {
          if (videoRef.current) {
            videoRef.current.muted = isMuted;
            videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
          }
        }
      }
    );
    return unregister;
  }, []);

  // Maintain seamless video playback and muted status across scene transitions
  useEffect(() => {
    if (isCurrentVideo && videoRef.current && networkProfile.allowAutoPlay) {
      videoRef.current.muted = isMuted;
      if (mediaPlaybackCoordinator.requestPlay('faceswap_featured_card')) {
        videoRef.current.play().then(() => {
          setIsPlaying(true);
        }).catch(() => {
          // Autoplay may wait for user gesture if unmuted; fallback to muted
          if (!isMuted && videoRef.current) {
            videoRef.current.muted = true;
            setIsMuted(true);
            videoRef.current.play().catch(() => {});
          }
        });
      }
    }
  }, [currentMediaUrl, isCurrentVideo, networkProfile.allowAutoPlay]);

  // Real, functioning audio toggle (respects browser autoplay restrictions)
  const handleToggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!videoRef.current) return;
    const nextMuted = !isMuted;
    videoRef.current.muted = nextMuted;
    setIsMuted(nextMuted);
    if (!nextMuted && mediaPlaybackCoordinator.requestPlay('faceswap_featured_card')) {
      videoRef.current.play().catch(() => {});
      setIsPlaying(true);
    }
  };

  // Real, functioning play/pause toggle
  const handleTogglePlay = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      if (mediaPlaybackCoordinator.requestPlay('faceswap_featured_card')) {
        videoRef.current.play().then(() => {
          setIsPlaying(true);
        }).catch(() => {});
      }
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
      mediaPlaybackCoordinator.releasePlay('faceswap_featured_card');
    }
  };

  // Viewport-aware video playback: pause when scrolled off-screen & arbitrate most-visible card
  useEffect(() => {
    const el = containerRef.current;
    const video = videoRef.current;
    if (!el || !video || !isCurrentVideo) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.3 && networkProfile.allowAutoPlay) {
            mediaPlaybackCoordinator.updateVisibility('faceswap_featured_card', entry.intersectionRatio, () => {
              if (videoRef.current) {
                videoRef.current.muted = isMuted;
                videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
              }
            });
          } else {
            video.pause();
            setIsPlaying(false);
            mediaPlaybackCoordinator.updateVisibility('faceswap_featured_card', 0);
            mediaPlaybackCoordinator.releasePlay('faceswap_featured_card');
          }
        });
      },
      { threshold: [0, 0.15, 0.35, 0.65, 0.9] }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [isCurrentVideo, currentMediaUrl, isMuted, networkProfile.allowAutoPlay]);

  const resolveLinkedTemplateForScene = (scene: FaceSwapScene) => {
    const explicitLinkedId = (scene as any)?.linkedTemplateId || (scene as any)?.targetTemplateId;
    if (explicitLinkedId) {
      const byExplicit = templates.find(
        (t) => t.id === explicitLinkedId && t.isActive !== false && (t as any).status !== 'draft'
      );
      if (byExplicit) return byExplicit;
    }
    return (
      templates.find(
        (t) =>
          (t.faceSwapSceneId === scene.id || t.id === scene.id) &&
          t.isActive !== false &&
          (t as any).status !== 'draft'
      ) || null
    );
  };

  const hasValidSceneGenerationRecord = (scene: FaceSwapScene): boolean =>
    Boolean(
      scene &&
        scene.id &&
        scene.isActive !== false &&
        scene.status !== 'draft' &&
        isRealVideoMediaRef(scene.sourceVideoPreview)
    );

  const handleSelectSceneChip = (scene: FaceSwapScene) => {
    setLocalFeaturedScene(scene);
    const linkedTemplate = resolveLinkedTemplateForScene(scene);
    if (linkedTemplate) {
      setSelectedTemplate(linkedTemplate);
      return;
    }
    if (hasValidSceneGenerationRecord(scene)) {
      openFaceSwapModal('preset', scene);
    }
    // Demo-only items lacking a valid linked template or driving source remain preview-only on the card
  };

  const handleOpenFaceSwap = () => {
    if (localFeaturedScene) {
      const linkedTemplate = resolveLinkedTemplateForScene(localFeaturedScene);
      if (linkedTemplate) {
        setSelectedTemplate(linkedTemplate);
        return;
      }
      if (hasValidSceneGenerationRecord(localFeaturedScene)) {
        openFaceSwapModal('preset', localFeaturedScene);
        return;
      }
    }
    openFaceSwapModal('upload', null);
  };

  const handleScrollToGallery = (e: React.MouseEvent) => {
    e.stopPropagation();
    const galleryEl = document.getElementById('face-swap-scene-gallery');
    if (galleryEl) {
      galleryEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div ref={containerRef} id="face-swap-featured-card" className="relative w-full max-w-5xl mx-auto px-0.5 sm:px-3 mt-0.5 mb-1">
      {/* Liquid-Glass Outer Frame with Gold Ambient Glow */}
      <motion.div
        whileHover={{ y: -2 }}
        transition={{ type: 'spring', stiffness: 350, damping: 25 }}
        className="relative rounded-[20px] overflow-hidden luxury-irid-thin shadow-[0_12px_32px_rgba(0,0,0,0.85),0_0_24px_rgba(212,175,55,0.18)] group"
      >
        {/* Warm golden ambient wash (static, no animation) */}
        <div className="absolute inset-0 bg-gradient-to-br from-[#d4af37]/22 via-[#8a6a1c]/10 to-[#d4af37]/14 pointer-events-none z-0" aria-hidden="true" />
        {/* Top reflection sweep */}
        <div className="absolute top-0 inset-x-0 h-[1.5px] bg-gradient-to-r from-transparent via-[#f5d77f]/60 to-transparent pointer-events-none z-20" />

        {/* Top Badges & Priority Ribbon */}
        <div className="relative z-20 px-2.5 py-1.5 sm:px-4 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#d4af37] text-stone-950 text-[10px] font-black tracking-wide uppercase whitespace-nowrap shrink-0 shadow-[0_0_12px_rgba(212,175,55,0.45)]">
              <Flame className="w-3 h-3 fill-stone-950 shrink-0" />
              <span>TOP AI VIDEO</span>
            </span>

            <button
              type="button"
              onClick={handleScrollToGallery}
              title="Browse all Face Swap Trending Scenes below"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-stone-200 hover:text-white text-[10px] sm:text-[11px] font-semibold border border-white/10 cursor-pointer transition-all truncate"
            >
              <Video className="w-3 h-3 text-[#d4af37] shrink-0" />
              <span className="truncate">Trending Dance &amp; Character Swap</span>
            </button>
          </div>
        </div>

        {/* Center Visual: Full-Bleed Aspect-Video / 21:9 Frame (No Black Side Gutters) */}
        <div className="relative px-2 sm:px-3.5">
          <div
            onClick={isCurrentVideo ? () => handleTogglePlay() : undefined}
            className={`relative rounded-2xl overflow-hidden aspect-video sm:aspect-[21/9] max-h-[205px] sm:max-h-[250px] w-full bg-[#16141d] border border-white/10 shadow-2xl flex items-center justify-center ${
              isCurrentVideo ? 'cursor-pointer' : ''
            }`}
          >
            {isCurrentVideo ? (
              <div className="relative w-full h-full flex items-center justify-center bg-[#16141d] overflow-hidden">
                {posterImage ? (
                  <img
                    src={posterImage}
                    alt={activeScene.title}
                    loading="lazy"
                    className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none select-none z-[1]"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(212,175,55,0.22),rgba(22,20,29,0.95))] pointer-events-none z-[1]"
                  />
                )}
                <video
                  ref={videoRef}
                  key={currentMediaUrl}
                  src={currentMediaUrl}
                  poster={posterImage}
                  autoPlay
                  preload={networkProfile.maxPreload}
                  playsInline
                  loop
                  muted={isMuted}
                  onContextMenu={(e) => e.preventDefault()}
                  onLoadedData={(e) => {
                    setIsFrameReady(true);
                    if (!posterImage) {
                      const frame = captureFirstFramePoster(e.currentTarget);
                      if (frame) setCapturedPoster(frame);
                    }
                    if (mediaPlaybackCoordinator.requestPlay('faceswap_featured_card')) {
                      e.currentTarget.play().then(() => setIsPlaying(true)).catch(() => {});
                    }
                  }}
                  onCanPlay={() => setIsFrameReady(true)}
                  onPlay={() => {
                    setIsFrameReady(true);
                    mediaPlaybackCoordinator.requestPlay('faceswap_featured_card');
                    setIsPlaying(true);
                  }}
                  onPause={() => {
                    mediaPlaybackCoordinator.releasePlay('faceswap_featured_card');
                    setIsPlaying(false);
                  }}
                  onError={(e) => {
                    if (e.currentTarget.error?.code === 1) return;
                    setIsFrameReady(false);
                    const hasFallbackRemaining = demoCandidates.some(
                      (u) => u !== currentMediaUrl && !failedMediaUrls.includes(u)
                    );
                    if (currentMediaUrl && !failedMediaUrls.includes(currentMediaUrl)) {
                      setFailedMediaUrls((prev) => [...prev, currentMediaUrl]);
                    }
                    if (hasFallbackRemaining) {
                      return;
                    }
                    reportHtmlVideoError({
                      videoEl: e.currentTarget,
                      contextLabel: `Featured FaceSwap video load failed (${activeScene.id})`,
                      templateId: activeScene.id,
                      errorStage: 'faceswap_featured_video',
                      endpoint: currentMediaUrl
                    });
                  }}
                  className={`relative z-10 w-full h-full object-cover object-center select-none transition-opacity duration-300 ${
                    isFrameReady ? 'opacity-100' : 'opacity-0'
                  }`}
                />
              </div>
            ) : (
              <div className="relative w-full h-full flex items-center justify-center bg-[#16141d] overflow-hidden">
                <img
                  src={currentMediaUrl}
                  alt={activeScene.title}
                  onContextMenu={(e) => e.preventDefault()}
                  draggable={false}
                  className="relative z-10 w-full h-full object-cover object-center select-none"
                />
              </div>
            )}

            {/* Subtle Top & Bottom Cinematic Edge Gradients */}
            <div className="absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-black/55 to-transparent pointer-events-none z-10" />
            <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/60 to-transparent pointer-events-none z-10" />

            {/* Top Right: Audio & Pause/Play Controls */}
            {isCurrentVideo && (
              <div className="absolute top-2 right-2 z-20 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleMute}
                  title={isMuted ? 'Tap to unmute sound' : 'Sound active · Tap to mute'}
                  className={`px-2 py-1 rounded-full text-[10px] font-bold flex items-center gap-1 border transition-all cursor-pointer ${
                    isMuted
                      ? 'bg-black/85 border-white/20 text-stone-300 hover:text-white hover:bg-black'
                      : 'bg-[#d4af37] border-[#d4af37] text-stone-950 shadow-[0_0_12px_rgba(212,175,55,0.5)]'
                  }`}
                >
                  {isMuted ? (
                    <>
                      <VolumeX className="w-3 h-3 text-amber-400" />
                      <span className="hidden xs:inline">Muted</span>
                    </>
                  ) : (
                    <>
                      <Volume2 className="w-3 h-3 text-stone-950 fill-current" />
                      <span className="hidden xs:inline">Sound ON</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleTogglePlay}
                  title={isPlaying ? 'Pause' : 'Play'}
                  className="w-7 h-7 rounded-full bg-black/85 border border-white/20 text-stone-200 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
                >
                  {isPlaying ? (
                    <Pause className="w-3 h-3" />
                  ) : (
                    <Play className="w-3 h-3 fill-current ml-0.5 text-amber-400" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Bottom Headline, Subtitle and Two-Button Action CTA Row */}
        <div className="px-2.5 py-2 sm:px-3.5 sm:py-2.5 space-y-1.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 mb-0.5">
                <Sparkles className="w-3 h-3 text-[#d4af37] shrink-0" />
                <span className="text-[10px] sm:text-[11px] font-black uppercase tracking-wider text-[#f5d77f] truncate">
                  {localFeaturedScene
                    ? (activeScene.title || 'VIRAL INSTAGRAM REELS SEQUENCE').toUpperCase()
                    : 'VIRAL INSTAGRAM REELS SEQUENCE'}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-black font-display text-white tracking-tight leading-tight">
                FACE SWAP VIDEO
              </h2>
              <p className="text-[10.5px] sm:text-xs text-stone-300 mt-0.5 max-w-md line-clamp-1 sm:line-clamp-none">
                Create a cinematic video with your face. Star in viral reels sequences, supercars, and red carpet epics.
              </p>
            </div>

            {/* Strictly TWO CTA buttons in 1 horizontal row without Play button */}
            <div className="flex flex-nowrap items-center gap-2 w-full sm:w-auto shrink-0">
              <motion.button
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.96 }}
                onClick={handleOpenFaceSwap}
                className="flex-1 sm:flex-initial min-h-[48px] py-2 px-3 sm:px-5 luxury-cta-primary text-[#1a1305]! bg-[linear-gradient(to_bottom,#fbe7a1,#e9c35a,#c9972b)]! border-[1px]! border-[#fff1b8]/70! animate-none! shadow-[0_6px_18px_-4px_rgba(212,175,55,0.55),inset_0_1px_0_rgba(255,255,255,0.55)]! hover:brightness-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d77f] focus-visible:ring-offset-2 focus-visible:ring-offset-black rounded-xl text-[12px] sm:text-[13px] font-black tracking-wide flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <span className="luxury-sheen" aria-hidden="true" />
                <Wand2 className="w-3.5 h-3.5 text-[#1a1305] relative z-[1] shrink-0" aria-hidden="true" />
                <span className="relative z-[1]">Try Face Swap</span>
                <ArrowRight className="w-3.5 h-3.5 relative z-[1] shrink-0" />
              </motion.button>
              <HowItWorksControls placement="faceswap_studio" compact nowrap hidePlayButton tone="gold" />
            </div>
          </div>

          {/* Quick Scene Chips */}
          <div className="pt-1 border-t border-white/5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[9px] uppercase font-bold text-stone-500 whitespace-nowrap">
              Scenes:
            </span>
            {faceSwapScenes
              .filter((s) => s.isActive !== false && s.status !== 'draft')
              .map((scene) => {
                const isSelected = activeScene.id === scene.id;
                const isLinkedOrRunnable =
                  Boolean(resolveLinkedTemplateForScene(scene)) ||
                  hasValidSceneGenerationRecord(scene);
                return (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => handleSelectSceneChip(scene)}
                    title={
                      isLinkedOrRunnable
                        ? `Open ${scene.title}`
                        : `${scene.title} (Preview only)`
                    }
                    className={`px-2 py-0.5 rounded-lg text-[10px] whitespace-nowrap transition-all flex items-center gap-1 cursor-pointer ${
                      isSelected
                        ? 'bg-gradient-to-r from-amber-400/20 to-[#d4af37]/20 border border-[#d4af37] text-amber-200 font-bold shadow-[0_0_8px_rgba(212,175,55,0.25)]'
                        : 'bg-white/5 hover:bg-white/10 border border-white/5 text-stone-300 hover:text-white'
                    }`}
                  >
                    <Video className="w-2.5 h-2.5 text-[#d4af37]" />
                    <span>{scene.title}</span>
                  </button>
                );
              })}
          </div>
        </div>
      </motion.div>
    </div>
  );
};
