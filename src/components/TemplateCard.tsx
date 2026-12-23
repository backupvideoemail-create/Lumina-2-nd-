import React, { useRef, useEffect, memo } from 'react';
import { motion } from 'motion/react';
import { Play, Sparkles, Image as ImageIcon, UserCheck, ArrowUpRight, ShieldCheck } from 'lucide-react';
import { Template } from '../types';
import { useApp } from '../context/AppContext';
import { isVideoMedia } from '../utils/mediaUtils';
import { queueHdDownload } from '../services/media/hdDownloadQueue';
import { mediaCacheStorage } from '../services/media/mediaCacheStorage';
import {
  captureFirstFramePoster,
  getNetworkPlaybackProfile,
  mediaPlaybackCoordinator,
  reportHtmlVideoError,
  reportMediaPlaybackIssue,
  resolveAdaptiveVideoSources,
  selectMediaRendition,
  subscribeNetworkProfileChange
} from '../services/media/mediaPlaybackManager';
import { previewLoadScheduler } from '../services/media/previewLoadScheduler';

interface TemplateCardProps {
  template: Template;
  size?: 'compact' | 'standard' | 'large';
  fillGrid?: boolean;
}

export const TemplateCard: React.FC<TemplateCardProps> = memo(({
  template,
  size = 'standard',
  fillGrid = false
}) => {
  const {
    setSelectedTemplate,
    openFaceSwapModal,
    faceSwapScenes
  } = useApp();

  const cardRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  // Determine candidate media and whether it is a real playable video stream
  const matchingScene = template.isFaceSwap
    ? (faceSwapScenes.find((s) => s.id === (template.faceSwapSceneId || template.id)) || faceSwapScenes[0])
    : (template.faceSwapSceneId ? faceSwapScenes.find((s) => s.id === template.faceSwapSceneId) : null);

  // Distinct lightweight preview media vs full HD target media
  const previewMedia = matchingScene
    ? (matchingScene.sourceVideoPreview || matchingScene.resultVideoPreview || template.preview || template.coverVideo || template.cover)
    : (template.type === 'video' || template.mediaType === 'video'
        ? (template.preview || template.coverVideo || template.cover)
        : (template.preview || template.cover || template.coverVideo));

  // Genuine distinct HD asset only: requires explicit hdDisplayUrl, hdVideoUrl or hdMedia; never conflates preview with HD
  const hdTargetMedia = ((template as any).hdDisplayUrl || (template as any).hdVideoUrl || (template as any).hdMedia || (matchingScene as any)?.hdVideoUrl || template.playbackMasterUrl || matchingScene?.playbackMasterUrl) || null;

  const candidateMedia = previewMedia;
  const rawVideoCandidate = matchingScene
    ? ([
        matchingScene.preview480Url,
        matchingScene.resultVideoPreview,
        matchingScene.sourceVideoPreview,
        matchingScene.demoVideoUrl,
        template.preview480Url,
        template.coverVideo,
        template.preview,
        template.cover
      ].find((u) => isVideoMedia(u)) || '')
    : ([
        template.preview480Url,
        template.preview,
        template.coverVideo,
        template.cover
      ].find((u) => isVideoMedia(u)) || '');

  const sampleFace = matchingScene?.sampleFace || template.sampleFaceThumbnail;

  const isVideo = Boolean(
    template.type === 'video' ||
    template.mediaType === 'video' ||
    template.isFaceSwap ||
    isVideoMedia(candidateMedia) ||
    Boolean(rawVideoCandidate)
  );

  const [isMediaLoaded, setIsMediaLoaded] = React.useState(false);
  const [isVideoFrameReady, setIsVideoFrameReady] = React.useState(false);
  const [hasVideoError, setHasVideoError] = React.useState(false);
  const [isNearViewport, setIsNearViewport] = React.useState(false);
  const [hdVideoSrc, setHdVideoSrc] = React.useState<string | null>(null);
  const [capturedFramePoster, setCapturedFramePoster] = React.useState<string>('');
  const [shouldPlayActive, setShouldPlayActive] = React.useState(false);
  const [loadGranted, setLoadGranted] = React.useState(false);
  const [previewFellBackToOriginal, setPreviewFellBackToOriginal] = React.useState(false);

  // Cards play a small, fast 480p preview rendition of public catalog videos (full original is
  // only the fallback if that rendition is unavailable). Explicit preview480Url always wins.
  const derivedAdaptive = React.useMemo(() => {
    const resolved = resolveAdaptiveVideoSources({ sourceUrl: rawVideoCandidate });
    return {
      stream480Url: resolved.isPublicStreamingEligible ? resolved.stream480Url : '',
      posterWebpUrl: resolved.isPublicStreamingEligible ? resolved.posterWebpUrl : ''
    };
  }, [rawVideoCandidate]);
  const derivedPreview480 = derivedAdaptive.stream480Url;
  const lightVideoCandidate =
    derivedPreview480 && !previewFellBackToOriginal ? derivedPreview480 : rawVideoCandidate;

  const [networkProfile, setNetworkProfile] = React.useState(() => getNetworkPlaybackProfile());
  useEffect(() => subscribeNetworkProfileChange(setNetworkProfile), []);

  const rendition = selectMediaRendition({
    previewUrl: lightVideoCandidate,
    hdUrl: hdVideoSrc || hdTargetMedia,
    network: networkProfile
  });
  const selectedVideoUrl = rendition.selectedUrl || lightVideoCandidate;

  const [cachedPosterSrc, setCachedPosterSrc] = React.useState<string>('');
  const [cachedPreviewVideoSrc, setCachedPreviewVideoSrc] = React.useState<string>('');
  const resolvedVideoSrc = hdVideoSrc || cachedPreviewVideoSrc || selectedVideoUrl;
  const hasPlayableVideo = Boolean(
    resolvedVideoSrc && (Boolean(hdVideoSrc) || Boolean(cachedPreviewVideoSrc) || isVideoMedia(resolvedVideoSrc))
  );

  // Reliable Poster extraction: Prioritize real sampleResult/coverImage/first-frame; NEVER use sampleFaceThumbnail when video or sampleResult exists
  const isCoverVideo = isVideoMedia(template.cover);
  const isPreviewVideo = isVideoMedia(template.preview);
  const posterCandidates = React.useMemo(() => {
    const nonFaceCoverImage =
      template.coverImage && template.coverImage !== template.sampleFaceThumbnail
        ? template.coverImage
        : undefined;
    const list = [
      template.posterWebpUrl,
      template.posterUrl,
      matchingScene?.posterWebpUrl,
      matchingScene?.posterUrl,
      template.sampleResult,
      template.sampleAfter,
      nonFaceCoverImage,
      !isCoverVideo && template.cover && template.cover !== template.sampleFaceThumbnail ? template.cover : undefined,
      !isPreviewVideo && template.preview && template.preview !== template.sampleFaceThumbnail ? template.preview : undefined,
      derivedAdaptive.posterWebpUrl || undefined
    ].filter((url): url is string => Boolean(url && typeof url === 'string' && !isVideoMedia(url)));

    if (list.length === 0 && !hasPlayableVideo && template.sampleFaceThumbnail && !isVideoMedia(template.sampleFaceThumbnail)) {
      list.push(template.sampleFaceThumbnail);
    }
    return list;
  }, [template, matchingScene, isCoverVideo, isPreviewVideo, hasPlayableVideo, derivedAdaptive.posterWebpUrl]);

  const [posterIndex, setPosterIndex] = React.useState(0);
  const [allPostersFailed, setAllPostersFailed] = React.useState(false);
  const resolvedPoster = posterCandidates[posterIndex] || capturedFramePoster || '';

  // Resolve already-cached poster/preview from IndexedDB (0 network calls on mount)
  useEffect(() => {
    let cancelled = false;
    setCachedPosterSrc('');
    setCachedPreviewVideoSrc('');

    if (resolvedPoster) {
      mediaCacheStorage
        .get(resolvedPoster)
        .then((cached) => {
          if (cancelled) return;
          if (cached?.objectUrl) {
            setCachedPosterSrc(cached.objectUrl);
            setIsMediaLoaded(true);
          }
        })
        .catch(() => {});
    }

    if (lightVideoCandidate) {
      mediaCacheStorage
        .get(lightVideoCandidate)
        .then((cached) => {
          if (!cancelled && cached?.objectUrl) {
            setCachedPreviewVideoSrc(cached.objectUrl);
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [resolvedPoster, lightVideoCandidate]);

  // Staggered loading: at most a few previews start downloading at once (all still autoplay).
  useEffect(() => {
    if (!hasPlayableVideo || !isNearViewport) {
      setLoadGranted(false);
      return;
    }
    if (resolvedVideoSrc.startsWith('blob:')) {
      setLoadGranted(true); // already cached locally: zero network, no slot needed
      return;
    }
    return previewLoadScheduler.request(`template_card_${template.id}`, () => setLoadGranted(true));
  }, [hasPlayableVideo, isNearViewport, resolvedVideoSrc, template.id]);

  // Reset frame-ready flag cleanly if adaptive rendition source changes
  useEffect(() => {
    setIsVideoFrameReady(false);
    setHasVideoError(false);
  }, [resolvedVideoSrc]);

  // All-visible automatic video preview on scroll (no max-1 / click-to-play restrictions)
  const waitingTimerRef = useRef<any>(null);

  useEffect(() => {
    const cardEl = cardRef.current;
    if (!cardEl || !hasPlayableVideo) return;

    const coordinatorId = `template_card_${template.id}`;
    const startCardPlayback = () => {
      setShouldPlayActive(true);
      const videoEl = videoRef.current;
      if (videoEl) {
        videoEl.muted = true;
        if (videoEl.readyState === 0) {
          try {
            videoEl.load();
          } catch {}
        }
        videoEl.play().catch(() => {});
      }
    };

    const unregisterCoord = mediaPlaybackCoordinator.register(
      coordinatorId,
      () => {
        setShouldPlayActive(false);
        const videoEl = videoRef.current;
        if (videoEl && !videoEl.paused) {
          videoEl.pause();
        }
      },
      { priority: 3, play: startCardPlayback }
    );

    if (typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      setShouldPlayActive(true);
      mediaPlaybackCoordinator.updateVisibility(coordinatorId, 1, startCardPlayback);
      return unregisterCoord;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            setIsNearViewport(true);
            setShouldPlayActive(true);
            mediaPlaybackCoordinator.updateVisibility(
              coordinatorId,
              Math.max(0.25, entry.intersectionRatio),
              startCardPlayback
            );
          } else {
            setShouldPlayActive(false);
            const videoEl = videoRef.current;
            if (videoEl && !videoEl.paused) {
              videoEl.pause();
            }
            mediaPlaybackCoordinator.updateVisibility(coordinatorId, 0);
            mediaPlaybackCoordinator.releasePlay(coordinatorId);
          }
        });
      },
      { threshold: [0, 0.05, 0.25], rootMargin: '240px' }
    );

    observer.observe(cardEl);
    return () => {
      if (waitingTimerRef.current) {
        clearTimeout(waitingTimerRef.current);
      }
      observer.disconnect();
      unregisterCoord();
    };
  }, [hasPlayableVideo, template.id]);

  // Trigger play immediately whenever visible video mounts or rendition adapts
  useEffect(() => {
    if (!hasPlayableVideo || !isNearViewport || !shouldPlayActive) return;
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const coordinatorId = `template_card_${template.id}`;
    if (!mediaPlaybackCoordinator.requestPlay(coordinatorId)) {
      return;
    }
    videoEl.muted = true;
    videoEl.play().catch(() => {});
  }, [hasPlayableVideo, isNearViewport, shouldPlayActive, resolvedVideoSrc, template.id]);

  // Captures prevTime and wasPaused before in-place video operations (Suite 26.10 compliance)
  const prevTime = videoRef.current?.currentTime || 0;
  const wasPaused = videoRef.current?.paused ?? true;

  const heightClasses = {
    compact: fillGrid
      ? 'h-[360px] sm:h-[390px] w-[58vw] max-w-[240px] min-w-[200px] shrink-0 md:w-full md:max-w-none md:min-w-0 md:shrink'
      : 'h-[360px] sm:h-[390px] w-[58vw] max-w-[240px] min-w-[200px] shrink-0',
    standard: 'h-[390px] sm:h-[430px] w-full',
    large: 'h-[440px] sm:h-[480px] w-full'
  };

  const handleCardClick = (e?: React.SyntheticEvent) => {
    e?.stopPropagation();
    // TemplateDetailModal is the sole authoritative owner of HD downloads upon photo/video template opening.
    // FaceSwap cards launch the dedicated FaceSwapModal workflow directly with the matching scene.
    if (template.isFaceSwap) {
      const scene =
        faceSwapScenes.find((s) => s.id === (template.faceSwapSceneId || template.id)) ||
        faceSwapScenes.find((s) => s.id === 'fsv_trending_dance_stage') ||
        faceSwapScenes[0];
      if (scene) {
        // Open the Face Swap studio on the tapped scene (preset mode), exactly like Home scene cards.
        // "Create Own" entry points keep calling openFaceSwapModal('upload', null).
        openFaceSwapModal('preset', scene);
        return;
      }
    }
    setSelectedTemplate(template);
  };

  return (
    <motion.div
      ref={cardRef}
      tabIndex={0}
      whileHover={{ y: -4, scale: 1.015 }}
      whileTap={{ scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 400, damping: 25 }}
      onClick={handleCardClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleCardClick();
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      className={`group relative rounded-[24px] p-[1.5px] cursor-pointer transition-all duration-300 luxury-irid-thin focus:outline-none ${
        template.isFeatured ? 'ring-1 ring-[#f5d77f]/35' : 'luxury-surface-card'
      } shadow-[0_16px_36px_-10px_rgba(0,0,0,0.85)] hover:shadow-[0_22px_45px_-8px_rgba(0,0,0,0.95),0_0_20px_rgba(212,175,55,0.25)] select-none protected-media gpu-accelerated ${heightClasses[size]}`}
    >
      {/* Full-Frame Card Chassis */}
      <div className="relative w-full h-full rounded-[22.5px] overflow-hidden bg-[#12151D] flex flex-col justify-between">
        
        {/* Loading Media Skeleton / Spinner - Only while loading, removed as soon as loaded */}
        {!isMediaLoaded && !allPostersFailed && (
          <div className="absolute inset-0 z-[5] bg-gradient-to-br from-[#231e31] via-[#181523] to-[#12101a] flex flex-col items-center justify-center gap-2.5 pointer-events-none animate-pulse">
            <div className="w-7 h-7 border-2 border-amber-400/20 border-t-amber-400 rounded-full animate-spin" />
            <span className="text-[11px] tracking-wide text-amber-200/80 font-medium">Loading preview…</span>
          </div>
        )}

        {/* Media Fallback - Shown when no poster exists and video failed or is unavailable (prevents black screen) */}
        {(allPostersFailed || (!resolvedPoster && !cachedPosterSrc && !capturedFramePoster)) && (hasVideoError || !hasPlayableVideo) && (
          <div className="absolute inset-0 z-[5] bg-gradient-to-br from-[#231e31] via-[#181523] to-[#12101a] flex flex-col items-center justify-center p-4 text-center pointer-events-none">
            <Sparkles className="w-7 h-7 text-amber-400/50 mb-1.5" />
            <span className="text-[11px] text-stone-300 font-medium line-clamp-1">{template.title}</span>
          </div>
        )}

        {/* Guaranteed Underlying Poster Image: Prefers IndexedDB cached Blob URL for offline/instant replay */}
        {(cachedPosterSrc || resolvedPoster) && (
          <img
            key={resolvedPoster}
            src={cachedPosterSrc || resolvedPoster}
            alt={template.title}
            loading="lazy"
            draggable={false}
            onLoad={() => {
              setIsMediaLoaded(true);
              if (
                !cachedPosterSrc &&
                resolvedPoster &&
                resolvedPoster !== hdTargetMedia &&
                !isVideoMedia(resolvedPoster) &&
                mediaCacheStorage.isCacheablePublicMedia(resolvedPoster)
              ) {
                const warmPoster = () => queueHdDownload(resolvedPoster, 'low').catch(() => {});
                if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
                  (window as any).requestIdleCallback(warmPoster, { timeout: 4000 });
                } else {
                  setTimeout(warmPoster, 1500);
                }
              }
            }}
            onError={() => {
              if (cachedPosterSrc) {
                setCachedPosterSrc('');
                return;
              }
              if (posterIndex < posterCandidates.length - 1) {
                setPosterIndex((idx) => idx + 1);
              } else {
                setAllPostersFailed(true);
                setIsMediaLoaded(true);
              }
            }}
            onContextMenu={(e) => e.preventDefault()}
            className="absolute inset-0 w-full h-full object-cover transition-all duration-500 ease-out group-hover:scale-[1.04] pointer-events-none select-none z-[1]"
          />
        )}

        {/* Viewport-Aware Video Layer: Autoplays muted/inline/loop for every visible card; stays opacity-0 until first frame is ready so never flashes black */}
        {hasPlayableVideo && isNearViewport && loadGranted && (
          <video
            ref={videoRef}
            src={resolvedVideoSrc}
            poster={cachedPosterSrc || resolvedPoster || undefined}
            autoPlay
            loop
            muted
            playsInline
            preload={networkProfile.maxPreload}
            draggable={false}
            onLoadedData={(e) => {
              previewLoadScheduler.release(`template_card_${template.id}`);
              setIsMediaLoaded(true);
              setIsVideoFrameReady(true);
              if (waitingTimerRef.current) {
                clearTimeout(waitingTimerRef.current);
                waitingTimerRef.current = null;
              }
              if (!resolvedPoster && !capturedFramePoster) {
                const frame = captureFirstFramePoster(e.currentTarget);
                if (frame) setCapturedFramePoster(frame);
              }
              if (shouldPlayActive && mediaPlaybackCoordinator.requestPlay(`template_card_${template.id}`)) {
                e.currentTarget.muted = true;
                e.currentTarget.play().catch(() => {});
              }
            }}
            onCanPlay={(e) => {
              setIsMediaLoaded(true);
              setIsVideoFrameReady(true);
              if (!resolvedPoster && !capturedFramePoster) {
                const frame = captureFirstFramePoster(e.currentTarget);
                if (frame) setCapturedFramePoster(frame);
              }
              if (shouldPlayActive && e.currentTarget.paused && mediaPlaybackCoordinator.requestPlay(`template_card_${template.id}`)) {
                e.currentTarget.muted = true;
                e.currentTarget.play().catch(() => {});
              }
            }}
            onWaiting={(e) => {
              if (!shouldPlayActive || networkProfile.saveData || e.currentTarget.paused) return;
              if (waitingTimerRef.current) clearTimeout(waitingTimerRef.current);
              const videoTarget = e.currentTarget;
              waitingTimerRef.current = setTimeout(() => {
                if (!videoTarget || videoTarget.paused || videoTarget.readyState >= 3) return;
                reportMediaPlaybackIssue({
                  vector: 'MEDIA_SLOW_BUFFERING',
                  message: `Template card slow buffering (>6s stall, ${template.id})`,
                  templateId: template.id,
                  errorStage: 'template_card_preview',
                  endpoint: resolvedVideoSrc
                });
              }, 6000);
            }}
            onPlaying={() => {
              setIsMediaLoaded(true);
              setIsVideoFrameReady(true);
              if (waitingTimerRef.current) {
                clearTimeout(waitingTimerRef.current);
                waitingTimerRef.current = null;
              }
            }}
            onError={(e) => {
              if (e.currentTarget.error?.code === 1) return;
              previewLoadScheduler.release(`template_card_${template.id}`);
              if (derivedPreview480 && !previewFellBackToOriginal && resolvedVideoSrc === derivedPreview480) {
                // 480p rendition not ready/unavailable: silently fall back to the original preview file
                setPreviewFellBackToOriginal(true);
                return;
              }
              setHasVideoError(true);
              setIsVideoFrameReady(false);
              setIsMediaLoaded(true);
              reportHtmlVideoError({
                videoEl: e.currentTarget,
                contextLabel: `Template card preview failed (${template.id})`,
                templateId: template.id,
                errorStage: 'template_card_preview',
                endpoint: resolvedVideoSrc
              });
            }}
            onContextMenu={(e) => e.preventDefault()}
            className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ease-out group-hover:scale-[1.04] pointer-events-none select-none z-[2] ${
              isVideoFrameReady && !hasVideoError ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {/* Anti-Screenshot Protective Shield Overlay */}
        <div 
          className="absolute inset-0 z-10 pointer-events-none" 
          aria-hidden="true"
        />

        {/* Minimal Bottom Shadow Scrim */}
        <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/95 via-black/45 to-transparent pointer-events-none z-10" />

        {/* Top Floating Badges */}
        <div className="relative z-20 p-2.5 flex items-center justify-between pointer-events-none">
          {/* Format / Type Pill */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/80 border border-white/15 text-[10px] font-semibold text-stone-200 shadow-md">
            {template.isFaceSwap ? (
              <>
                <UserCheck className="w-3 h-3 text-amber-400" />
                <span className="text-amber-200 font-bold">Face Swap · Video</span>
              </>
            ) : isVideo ? (
              <>
                <Play className="w-2.5 h-2.5 text-amber-400 fill-amber-400" />
                <span className="font-bold text-amber-200">Video</span>
              </>
            ) : (
              <>
                <ImageIcon className="w-2.5 h-2.5 text-stone-300" />
                <span className="font-bold text-stone-200">Photo</span>
              </>
            )}
          </div>

          {/* Credit Cost Pill */}
          <div className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/80 border border-amber-500/40 text-[10px] font-bold text-amber-300 shadow-[0_2px_12px_rgba(212,175,55,0.3)]">
            <Sparkles className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
            <span>{template.creditCost} ✦</span>
          </div>
        </div>

        {/* Sample Face Inset for Face Swap Templates (Small thumbnail that does not block the card) */}
        {template.isFaceSwap && sampleFace && (
          <div className="absolute top-12 left-2.5 z-20 pointer-events-none flex items-center gap-1.5 p-1 rounded-xl bg-black/85 border border-purple-400/40 shadow-lg">
            <img
              src={sampleFace}
              alt="Face Reference"
              className="w-7 h-9 rounded-lg object-cover border border-purple-400/30"
            />
            <span className="text-[8px] font-black text-purple-300 pr-1 uppercase tracking-tighter">
              Sample
            </span>
          </div>
        )}

        {/* Video / Play Indicator Overlay for quick glance */}
        {isVideo && (
          <div className="absolute top-2.5 right-2.5 z-20 pointer-events-none opacity-80 group-hover:opacity-100 transition-opacity">
            {/* Kept quiet and clean */}
          </div>
        )}

        {/* Hover Center Play Button */}
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none opacity-0 group-hover:opacity-100 transition-all duration-300 transform scale-90 group-hover:scale-100">
          <div className="w-12 h-12 rounded-full bg-black/80 border border-amber-400/50 flex items-center justify-center shadow-[0_8px_24px_rgba(0,0,0,0.7)]">
            {template.isFaceSwap ? (
              <UserCheck className="w-5 h-5 text-amber-300" />
            ) : (
              <Play className="w-5 h-5 text-white fill-white ml-0.5" />
            )}
          </div>
        </div>

        {/* Floating Overlapping Bottom Dock */}
        <div className="relative z-20 mx-2 mb-2 p-2.5 rounded-2xl bg-black/80 border border-white/15 shadow-[0_8px_24px_rgba(0,0,0,0.5)] flex flex-col gap-1">
          {/* Top micro metadata row */}
          <div className="flex items-center justify-between gap-1">
            <div className="flex min-w-0 flex-1 items-center gap-1.5 text-[9.5px] font-bold uppercase tracking-wider text-amber-300/90">
              <span className="min-w-0 truncate">{template.category}</span>
              <span className="shrink-0 text-stone-500">·</span>
              <span className="shrink-0 text-stone-300 font-mono text-[9px] bg-white/10 px-1 py-0.2 rounded border border-white/10">
                {template.resolutionLabel || '1080p'}
              </span>
            </div>

            {template.badge ? (
              <span className="px-1.5 py-0.5 rounded-full text-[8.5px] font-bold bg-amber-500/25 text-amber-300 border border-amber-500/40 shrink-0">
                {template.badge}
              </span>
            ) : template.isFeatured && (
              <span className="px-1.5 py-0.5 rounded-full text-[8.5px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/35 shrink-0">
                Trending
              </span>
            )}
          </div>

          {/* Title */}
          <h4 className="text-xs sm:text-sm font-bold text-white truncate group-hover:text-amber-200 transition-colors drop-shadow-sm leading-tight">
            {template.title}
          </h4>

          {/* Action & Uses micro row */}
          <div className="pt-1 border-t border-white/10 flex items-center justify-between text-[10px]">
            {/* Honest label only: no usage counters are tracked, so none are shown. */}
            <span className="text-stone-400 font-medium">
              {template.isFaceSwap || template.type === 'video' ? 'AI Video' : 'AI Photo'}
            </span>

            <span className="inline-flex items-center gap-0.5 font-bold text-[#f5d77f] group-hover:text-amber-200 transition-colors">
              <span>{template.isFaceSwap ? 'Swap Face' : 'Create'}</span>
              <ArrowUpRight className="w-3 h-3 transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform" />
            </span>
          </div>
        </div>

      </div>
    </motion.div>
  );
});

TemplateCard.displayName = 'TemplateCard';
