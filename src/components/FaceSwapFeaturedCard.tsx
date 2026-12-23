import React, { useState, useRef, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import {
  Play,
  Pause,
  Sparkles,
  Wand2,
  ArrowRight,
  Video,
  Flame,
  Volume2,
  VolumeX
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { FaceSwapScene, Template } from '../types';
import { isVideoMedia } from '../utils/mediaUtils';
import { isRealVideoMediaRef } from '../services/validation/templateReadiness';
import {
  captureFirstFramePoster,
  getNetworkPlaybackProfile,
  mediaPlaybackCoordinator,
  reportHtmlVideoError,
  resolveAdaptiveVideoSources,
  selectMediaRendition,
  subscribeNetworkProfileChange
} from '../services/media/mediaPlaybackManager';
import { HowItWorksControls } from './FaceSwapHelpModal';

// Neutral placeholder used ONLY while no real published scene is available yet (first launch + API down).
// It deliberately carries no demo imagery, no fake scene name and no fake price, so a customer never sees
// stock/demo content that does not exist in the live catalogue. Real scenes replace it as soon as they load.
const FALLBACK_FEATURED_SCENE: FaceSwapScene = {
  id: 'fsv_placeholder_loading',
  title: 'Scenes loading…',
  description: '',
  sourceVideoPreview: '',
  creditCost: 0,
  durationSeconds: 0,
  aspectRatio: '9:16' as const,
  category: 'Face Swap',
  tags: []
};

export const isDeadExternalVideo = (url?: string): boolean =>
  Boolean(url && url.includes('assets.mixkit.co/'));

export function resolveLinkedTemplateForFeaturedScene(
  scene: FaceSwapScene | null | undefined,
  templates: Template[]
): Template | null {
  if (!scene || !Array.isArray(templates)) return null;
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
}

export function hasValidFeaturedSceneGenerationRecord(scene: FaceSwapScene | null | undefined): boolean {
  return Boolean(
    scene &&
      scene.id &&
      scene.isActive !== false &&
      scene.status !== 'draft' &&
      isRealVideoMediaRef(scene.sourceVideoPreview)
  );
}

export function getFeaturedSceneVideoCandidates(
  scene: FaceSwapScene,
  linkedTemplate?: Template | null,
  failedMediaUrls: string[] = []
): string[] {
  const raw = [
    scene.preview480Url,
    scene.playbackMasterUrl,
    (scene as any)?.hdVideoUrl,
    scene.resultVideoPreview,
    scene.sourceVideoPreview,
    !isDeadExternalVideo(scene.demoVideoUrl) ? scene.demoVideoUrl : '',
    linkedTemplate?.preview480Url,
    linkedTemplate?.playbackMasterUrl,
    linkedTemplate?.coverVideo,
    linkedTemplate?.drivingVideoUrl,
    linkedTemplate?.preview
  ];
  const seen = new Set<string>();
  return raw.filter((u): u is string => {
    if (!u || typeof u !== 'string') return false;
    const clean = u.trim();
    if (!clean || seen.has(clean) || failedMediaUrls.includes(clean)) return false;
    seen.add(clean);
    return true;
  });
}

export function isValidPublishedFeaturedVideoScene(
  scene: FaceSwapScene | null | undefined,
  templates: Template[] = [],
  failedMediaUrls: string[] = []
): boolean {
  if (!scene || !scene.id || scene.isActive === false || scene.status === 'draft') {
    return false;
  }
  const linkedTemplate = resolveLinkedTemplateForFeaturedScene(scene, templates);
  const candidates = getFeaturedSceneVideoCandidates(scene, linkedTemplate, failedMediaUrls);
  return candidates.some((url) => isVideoMedia(url));
}

export function resolveNextFeaturedSceneId(
  orderedScenes: FaceSwapScene[],
  currentSceneId: string | null | undefined
): string | null {
  if (!Array.isArray(orderedScenes) || orderedScenes.length === 0) return null;
  if (orderedScenes.length === 1) return orderedScenes[0].id;
  const currentIdx = orderedScenes.findIndex((s) => s.id === currentSceneId);
  const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % orderedScenes.length : 0;
  return orderedScenes[nextIdx]?.id || orderedScenes[0].id;
}

export function resolveSwipeFeaturedSceneId(
  orderedScenes: FaceSwapScene[],
  currentSceneId: string | null | undefined,
  direction: 1 | -1
): string | null {
  if (!Array.isArray(orderedScenes) || orderedScenes.length <= 1) return null;
  const currentIdx = orderedScenes.findIndex((s) => s.id === currentSceneId);
  const baseIdx = currentIdx >= 0 ? currentIdx : 0;
  const nextIdx = (baseIdx + direction + orderedScenes.length) % orderedScenes.length;
  return orderedScenes[nextIdx]?.id || null;
}

export type FeaturedSceneClickAction =
  | { type: 'template'; template: Template }
  | { type: 'preset'; scene: FaceSwapScene }
  | { type: 'preview_only' };

export function resolveFeaturedCardClickAction(
  scene: FaceSwapScene | null | undefined,
  templates: Template[]
): FeaturedSceneClickAction {
  if (!scene) return { type: 'preview_only' };
  const linkedTemplate = resolveLinkedTemplateForFeaturedScene(scene, templates);
  if (linkedTemplate) {
    return { type: 'template', template: linkedTemplate };
  }
  if (hasValidFeaturedSceneGenerationRecord(scene)) {
    return { type: 'preset', scene };
  }
  return { type: 'preview_only' };
}

export const FaceSwapFeaturedCard: React.FC = () => {
  const {
    faceSwapScenes,
    templates,
    setSelectedTemplate,
    openFaceSwapModal
  } = useApp();

  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [selectedSceneId, setSelectedSceneId] = useState<string | null>(null);
  const [swipeDirection, setSwipeDirection] = useState<1 | -1>(1);
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Swipe & click isolation refs (so horizontal swipe never opens a modal)
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const pointerStartXRef = useRef<number | null>(null);
  const isSwipingRef = useRef<boolean>(false);
  const lastGestureTimestampRef = useRef<number>(0);

  const [liveDemoVideoUrl, setLiveDemoVideoUrl] = useState<string>('');
  const [failedMediaUrls, setFailedMediaUrls] = useState<string[]>([]);

  // Fetch live admin-managed global demo video from server (fallback only if no scene video exists)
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

  // Preserve original scene order and filter strictly active + published scenes
  const publishedScenes = useMemo(
    () =>
      (faceSwapScenes || []).filter(
        (s) => Boolean(s && s.id && s.isActive !== false && s.status !== 'draft')
      ),
    [faceSwapScenes]
  );

  const validVideoScenes = useMemo(
    () =>
      publishedScenes.filter((scene) =>
        isValidPublishedFeaturedVideoScene(scene, templates, failedMediaUrls)
      ),
    [publishedScenes, templates, failedMediaUrls]
  );

  // Navigable scene carousel list (valid video scenes take priority; fallback to published scenes)
  const navigableScenes = useMemo(
    () => (validVideoScenes.length > 0 ? validVideoScenes : publishedScenes),
    [validVideoScenes, publishedScenes]
  );

  // Default to the first valid, active, published video scene; preserve explicit selection by stable ID
  const activeScene: FaceSwapScene = useMemo(() => {
    if (selectedSceneId) {
      const explicit = publishedScenes.find((s) => s.id === selectedSceneId);
      if (explicit) return explicit;
    }
    return validVideoScenes[0] || publishedScenes[0] || FALLBACK_FEATURED_SCENE;
  }, [selectedSceneId, publishedScenes, validVideoScenes]);

  const activeLinkedTemplate = useMemo(
    () => resolveLinkedTemplateForFeaturedScene(activeScene, templates),
    [activeScene, templates]
  );

  const demoCandidates = useMemo(() => {
    const sceneOwnCandidates = getFeaturedSceneVideoCandidates(
      activeScene,
      activeLinkedTemplate,
      failedMediaUrls
    );
    const combined =
      liveDemoVideoUrl && !failedMediaUrls.includes(liveDemoVideoUrl) && !sceneOwnCandidates.includes(liveDemoVideoUrl)
        ? [...sceneOwnCandidates, liveDemoVideoUrl]
        : sceneOwnCandidates;
    return combined;
  }, [activeScene, activeLinkedTemplate, failedMediaUrls, liveDemoVideoUrl]);

  const rawCurrentMediaUrl = demoCandidates[0] || '';

  const [networkProfile, setNetworkProfile] = useState(() => getNetworkPlaybackProfile());
  useEffect(() => subscribeNetworkProfileChange(setNetworkProfile), []);

  const derivedAdaptive = useMemo(
    () => resolveAdaptiveVideoSources({ sourceUrl: rawCurrentMediaUrl }),
    [rawCurrentMediaUrl]
  );
  const derived480Url =
    derivedAdaptive.isPublicStreamingEligible && !failedMediaUrls.includes(derivedAdaptive.stream480Url)
      ? derivedAdaptive.stream480Url
      : '';
  const derivedPosterUrl =
    derivedAdaptive.isPublicStreamingEligible && !failedMediaUrls.includes(derivedAdaptive.posterWebpUrl)
      ? derivedAdaptive.posterWebpUrl
      : '';

  const rendition = selectMediaRendition({
    previewUrl: activeScene.preview480Url || activeLinkedTemplate?.preview480Url || derived480Url || rawCurrentMediaUrl,
    hdUrl:
      activeScene.playbackMasterUrl ||
      (activeScene as any)?.hdVideoUrl ||
      activeLinkedTemplate?.playbackMasterUrl ||
      rawCurrentMediaUrl,
    network: networkProfile
  });
  const currentMediaUrl = rendition.selectedUrl || rawCurrentMediaUrl;
  const isCurrentVideo = isVideoMedia(currentMediaUrl);
  const [capturedPoster, setCapturedPoster] = useState<string>('');
  const [isFrameReady, setIsFrameReady] = useState<boolean>(false);

  const posterImage =
    activeScene.posterWebpUrl ||
    activeScene.posterUrl ||
    activeLinkedTemplate?.posterWebpUrl ||
    activeLinkedTemplate?.coverImage ||
    (!isVideoMedia(activeScene.resultVideoPreview) && activeScene.resultVideoPreview
      ? activeScene.resultVideoPreview
      : undefined) ||
    (!isVideoMedia(activeScene.sourceVideoPreview) && activeScene.sourceVideoPreview
      ? activeScene.sourceVideoPreview
      : undefined) ||
    derivedPosterUrl ||
    capturedPoster ||
    undefined;

  useEffect(() => {
    setIsFrameReady(false);
    setCapturedPoster('');
  }, [activeScene.id, currentMediaUrl]);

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

  // Load and play seamlessly when selected/auto-advanced scene changes
  useEffect(() => {
    if (isCurrentVideo && videoRef.current && networkProfile.allowAutoPlay) {
      videoRef.current.muted = isMuted;
      if (mediaPlaybackCoordinator.requestPlay('faceswap_featured_card')) {
        videoRef.current
          .play()
          .then(() => {
            setIsPlaying(true);
          })
          .catch(() => {
            if (!isMuted && videoRef.current) {
              videoRef.current.muted = true;
              setIsMuted(true);
              videoRef.current.play().catch(() => {});
            }
          });
      }
    }
  }, [activeScene.id, currentMediaUrl, isCurrentVideo, networkProfile.allowAutoPlay]);

  // Audio toggle (small side control button only)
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

  // Play/pause toggle (small side control button only)
  const handleTogglePlay = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      if (mediaPlaybackCoordinator.requestPlay('faceswap_featured_card')) {
        videoRef.current
          .play()
          .then(() => {
            setIsPlaying(true);
          })
          .catch(() => {});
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

  // Automatic sequential advance strictly on actual HTMLVideoElement 'ended' event
  const handleVideoEnded = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    if (!e.currentTarget.ended) return;
    if (validVideoScenes.length <= 1) return;
    const nextSceneId = resolveNextFeaturedSceneId(validVideoScenes, activeScene.id);
    if (nextSceneId && nextSceneId !== activeScene.id) {
      setSwipeDirection(1);
      setSelectedSceneId(nextSceneId);
    }
  };

  // Tapping the main featured video area opens ONLY the currently active scene's exact template / preset flow
  const handleMainPreviewClick = () => {
    if (isSwipingRef.current || Date.now() - lastGestureTimestampRef.current < 400) {
      isSwipingRef.current = false;
      return;
    }
    const action = resolveFeaturedCardClickAction(activeScene, templates);
    if (action.type === 'template') {
      setSelectedTemplate(action.template);
      return;
    }
    if (action.type === 'preset') {
      openFaceSwapModal('preset', action.scene);
    }
    // preview_only scenes do not trigger navigation or fabricate paid workflows
  };

  // Tapping a small scene chip switches the preview inside the SAME Featured Card (no navigation / modal open)
  const handleSelectSceneChip = (scene: FaceSwapScene) => {
    if (!scene || !scene.id) return;
    const currentIdx = publishedScenes.findIndex((s) => s.id === activeScene.id);
    const targetIdx = publishedScenes.findIndex((s) => s.id === scene.id);
    setSwipeDirection(targetIdx >= currentIdx ? 1 : -1);
    setSelectedSceneId(scene.id);
  };

  // Try Face Swap button always behaves like Create Own -> direct Upload Source Video flow
  const handleTryFaceSwap = (e: React.MouseEvent) => {
    e.stopPropagation();
    openFaceSwapModal('upload', null);
  };

  // Swipe left/right navigation across Featured Card scenes
  const stepCarousel = (direction: 1 | -1) => {
    const nextId = resolveSwipeFeaturedSceneId(navigableScenes, activeScene.id, direction);
    if (nextId) {
      setSwipeDirection(direction);
      setSelectedSceneId(nextId);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, a, [role="button"], input, select, textarea')) {
      touchStartXRef.current = null;
      touchStartYRef.current = null;
      return;
    }
    if (e.touches.length === 1) {
      touchStartXRef.current = e.touches[0].clientX;
      touchStartYRef.current = e.touches[0].clientY;
      isSwipingRef.current = false;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null) return;
    const now = Date.now();
    if (now - lastGestureTimestampRef.current < 320) {
      touchStartXRef.current = null;
      touchStartYRef.current = null;
      return;
    }
    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;
    const diffX = touchEndX - touchStartXRef.current;
    const diffY = touchStartYRef.current !== null ? touchEndY - touchStartYRef.current : 0;

    if (Math.abs(diffX) >= 36 && Math.abs(diffX) > Math.abs(diffY) * 1.1) {
      lastGestureTimestampRef.current = now;
      isSwipingRef.current = true;
      stepCarousel(diffX < 0 ? 1 : -1);
    }
    touchStartXRef.current = null;
    touchStartYRef.current = null;
  };

  const handleTouchCancel = () => {
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    isSwipingRef.current = false;
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, a, [role="button"], input, select, textarea')) {
      pointerStartXRef.current = null;
      return;
    }
    if (e.button === 0) {
      pointerStartXRef.current = e.clientX;
      isSwipingRef.current = false;
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch' || pointerStartXRef.current === null) return;
    const now = Date.now();
    if (now - lastGestureTimestampRef.current < 450) {
      pointerStartXRef.current = null;
      return;
    }
    const diffX = e.clientX - pointerStartXRef.current;
    if (Math.abs(diffX) >= 40) {
      lastGestureTimestampRef.current = now;
      isSwipingRef.current = true;
      stepCarousel(diffX < 0 ? 1 : -1);
    }
    pointerStartXRef.current = null;
  };

  const handlePointerCancel = () => {
    pointerStartXRef.current = null;
    isSwipingRef.current = false;
  };

  const handleScrollToGallery = (e: React.MouseEvent) => {
    e.stopPropagation();
    const galleryEl = document.getElementById('face-swap-scene-gallery');
    if (galleryEl) {
      galleryEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const activeClickAction = resolveFeaturedCardClickAction(activeScene, templates);
  const canOpenActiveScene = activeClickAction.type !== 'preview_only';

  return (
    <div ref={containerRef} id="face-swap-featured-card" className="relative w-full max-w-5xl lg:max-w-none mx-auto px-0.5 sm:px-3 lg:px-0 mt-0.5 mb-1 lg:mt-0 lg:mb-0">
      {/* Liquid-Glass Outer Frame with Gold Ambient Glow */}
      <motion.div
        tabIndex={0}
        whileHover={{ y: -2 }}
        transition={{ type: 'spring', stiffness: 350, damping: 25 }}
        onContextMenu={(e) => e.preventDefault()}
        className="relative rounded-[20px] p-[1.5px] luxury-irid-thin shadow-[0_12px_32px_rgba(0,0,0,0.85),0_0_24px_rgba(212,175,55,0.18)] group focus:outline-none select-none"
      >
        <div className="relative w-full h-full rounded-[18.5px] overflow-hidden bg-[#12151D]">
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

        {/* Center Visual: Full-Bleed Aspect-Video / 21:9 Frame (Swipeable, Tap Opens Active Scene) */}
        <div className="relative px-2 sm:px-3.5">
          <div
            onClick={handleMainPreviewClick}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchCancel}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            role={canOpenActiveScene ? 'button' : undefined}
            tabIndex={canOpenActiveScene ? 0 : undefined}
            onKeyDown={(e) => {
              if (canOpenActiveScene && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                handleMainPreviewClick();
              }
            }}
            data-swipe-dir={swipeDirection}
            title={canOpenActiveScene ? `Open ${activeScene.title}` : `${activeScene.title} (Preview only)`}
            className={`relative rounded-2xl overflow-hidden aspect-video sm:aspect-[21/9] max-h-[205px] sm:max-h-[250px] lg:max-h-[272px] w-full bg-[#16141d] border border-white/10 shadow-2xl flex items-center justify-center touch-pan-y ${
              canOpenActiveScene ? 'cursor-pointer' : ''
            }`}
          >
            {isCurrentVideo ? (
              <div className="relative w-full h-full flex items-center justify-center bg-[#16141d] overflow-hidden">
                {posterImage ? (
                  <img
                    src={posterImage}
                    alt={activeScene.title}
                    decoding="async"
                    onError={() => {
                      if (posterImage && posterImage === derivedPosterUrl && !failedMediaUrls.includes(posterImage)) {
                        setFailedMediaUrls((prev) => [...prev, posterImage]);
                      }
                    }}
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
                  key={`${activeScene.id}:${currentMediaUrl}`}
                  src={currentMediaUrl}
                  poster={posterImage}
                  autoPlay
                  preload={networkProfile.maxPreload}
                  playsInline
                  loop={validVideoScenes.length <= 1}
                  muted={isMuted}
                  onEnded={handleVideoEnded}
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
                    if (derived480Url && currentMediaUrl === derived480Url) {
                      setFailedMediaUrls((prev) => (prev.includes(derived480Url) ? prev : [...prev, derived480Url]));
                      return;
                    }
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
                {currentMediaUrl ? (
                  <img
                    src={currentMediaUrl}
                    alt={activeScene.title}
                    onContextMenu={(e) => e.preventDefault()}
                    draggable={false}
                    className="relative z-10 w-full h-full object-cover object-center select-none"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(212,175,55,0.22),rgba(22,20,29,0.95))] pointer-events-none"
                  />
                )}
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
                  {(activeScene.title || 'FACE SWAP').toUpperCase()}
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
                onClick={handleTryFaceSwap}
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

          {/* Quick Scene Chips (tap switches preview inside this Featured Card; does not navigate away) */}
          <div className="pt-1 border-t border-white/5 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <span className="text-[9px] uppercase font-bold text-stone-500 whitespace-nowrap">
              Scenes:
            </span>
            {publishedScenes.map((scene) => {
              const isSelected = activeScene.id === scene.id;
              return (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => handleSelectSceneChip(scene)}
                  title={`Preview ${scene.title} here`}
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
        </div>
      </motion.div>
    </div>
  );
};

