import React, { useState, useRef, useEffect, useMemo } from 'react';
import { motion } from 'motion/react';
import { Sparkles, Video, Wand2, Upload } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { FaceSwapScene, Template } from '../types';
import { isVideoMedia } from '../utils/mediaUtils';
import { groupPublishedFaceSwapScenesByCategory } from '../utils/templateCatalogFilter';
import {
  captureFirstFramePoster,
  getNetworkPlaybackProfile,
  mediaPlaybackCoordinator,
  reportHtmlVideoError,
  resolveAdaptiveVideoSources,
  selectMediaRendition,
  subscribeNetworkProfileChange
} from '../services/media/mediaPlaybackManager';

export const FaceSwapSceneGallery: React.FC = () => {
  const [visibleScenes, setVisibleScenes] = useState<Record<string, boolean>>({});
  const [readyVideos, setReadyVideos] = useState<Record<string, boolean>>({});
  const [failedVideos, setFailedVideos] = useState<Record<string, boolean>>({});
  const [fallbackOriginalVideos, setFallbackOriginalVideos] = useState<Record<string, boolean>>({});
  const [failedDerivedPosters, setFailedDerivedPosters] = useState<Record<string, boolean>>({});
  const [scenePosters, setScenePosters] = useState<Record<string, string>>({});
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const [networkProfile, setNetworkProfile] = useState(() => getNetworkPlaybackProfile());

  useEffect(() => subscribeNetworkProfileChange(setNetworkProfile), []);

  const {
    faceSwapScenes,
    faceSwapCategories,
    templates,
    selectedTemplate,
    setSelectedTemplate,
    selectedFaceSwapScene,
    openFaceSwapModal
  } = useApp();

  // Group active, published real-video scenes into ordered Category horizontal rows (zero empty rows)
  const categoryRows = useMemo(
    () => groupPublishedFaceSwapScenesByCategory(faceSwapScenes, faceSwapCategories),
    [faceSwapScenes, faceSwapCategories]
  );

  const rowSignature = useMemo(
    () =>
      categoryRows
        .map((row) => `${row.category}:${row.scenes.map((s) => s.id).join(',')}`)
        .join('|'),
    [categoryRows]
  );

  const totalUniqueScenes = useMemo(() => {
    const unique = new Set<string>();
    categoryRows.forEach((row) => row.scenes.forEach((s) => unique.add(s.id)));
    return unique.size;
  }, [categoryRows]);

  // Automatic concurrent autoplay for ALL visible FaceSwap video scenes across category rows
  useEffect(() => {
    if (categoryRows.length === 0) return;

    const cleanups: Array<() => void> = [];
    const observers: IntersectionObserver[] = [];

    categoryRows.forEach((row) => {
      row.scenes.forEach((scene) => {
        const instanceKey = `${row.category}::${scene.id}`;
        const previewMedia =
          scene.coverSource === 'original'
            ? scene.sourceVideoPreview
            : (scene.resultVideoPreview || scene.sourceVideoPreview);
        if (!isVideoMedia(previewMedia)) return;

        const el = cardRefs.current[instanceKey];
        const coordId = `faceswap_gallery_${instanceKey}`;

        const startPlayback = () => {
          setVisibleScenes((prev) => (prev[instanceKey] ? prev : { ...prev, [instanceKey]: true }));
          const vid = videoRefs.current[instanceKey];
          if (vid) {
            vid.muted = true;
            vid.play().catch(() => {});
          }
        };

        const unreg = mediaPlaybackCoordinator.register(
          coordId,
          () => {
            const vid = videoRefs.current[instanceKey];
            if (vid && !vid.paused) {
              vid.pause();
            }
          },
          {
            priority: 4,
            screen: 'home',
            play: startPlayback
          }
        );
        cleanups.push(unreg);

        if (!el || typeof IntersectionObserver === 'undefined') {
          setVisibleScenes((prev) => ({ ...prev, [instanceKey]: true }));
          mediaPlaybackCoordinator.updateVisibility(coordId, 1, startPlayback);
          return;
        }

        const obs = new IntersectionObserver(
          (entries) => {
            entries.forEach((entry) => {
              if (entry.isIntersecting) {
                setVisibleScenes((prev) => (prev[instanceKey] ? prev : { ...prev, [instanceKey]: true }));
                mediaPlaybackCoordinator.updateVisibility(
                  coordId,
                  Math.max(0.25, entry.intersectionRatio),
                  startPlayback
                );
              } else {
                const vid = videoRefs.current[instanceKey];
                if (vid && !vid.paused) {
                  vid.pause();
                }
                mediaPlaybackCoordinator.updateVisibility(coordId, 0);
                mediaPlaybackCoordinator.releasePlay(coordId);
              }
            });
          },
          { threshold: [0, 0.05, 0.25], rootMargin: '220px' }
        );
        obs.observe(el);
        observers.push(obs);
      });
    });

    return () => {
      observers.forEach((o) => o.disconnect());
      cleanups.forEach((fn) => fn());
    };
  }, [rowSignature]);

  if (categoryRows.length === 0) return null;

  const handlePreviewScene = (scene: FaceSwapScene) => {
    const explicitLinkedId = (scene as any)?.linkedTemplateId || (scene as any)?.targetTemplateId;
    const existingTemplate =
      (explicitLinkedId
        ? templates.find(
            (t) => t.id === explicitLinkedId && t.isActive !== false && (t as any).status !== 'draft'
          )
        : undefined) ||
      templates.find(
        (t) =>
          (t.faceSwapSceneId === scene.id || t.id === scene.id) &&
          t.isActive !== false &&
          (t as any).status !== 'draft'
      );
    if (existingTemplate) {
      setSelectedTemplate(existingTemplate);
    } else if (scene.sourceVideoPreview) {
      const sceneCover =
        scene.coverSource === 'original'
          ? scene.sourceVideoPreview
          : (scene.resultVideoPreview || scene.sourceVideoPreview);

      const sceneTemplate: Template = {
        id: scene.id,
        title: scene.title,
        type: 'video',
        category: (scene.category as any) || 'Trending',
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
      setSelectedTemplate(sceneTemplate);
    }
  };

  const handleCreateOwn = () => {
    openFaceSwapModal('upload', null);
  };

  const handleUseScene = (scene: FaceSwapScene) => {
    handlePreviewScene(scene);
  };

  return (
    <div id="face-swap-scene-gallery" className="relative w-full max-w-5xl md:max-w-7xl mx-auto px-0.5 sm:px-3 md:px-6 lg:px-8 space-y-4">
      {/* Section Header */}
      <div className="flex items-center justify-between px-0.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-amber-400 to-[#d4af37] flex items-center justify-center text-stone-950 shadow-md shrink-0">
            <Sparkles className="w-4 h-4 fill-stone-950" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-extrabold text-white tracking-tight flex items-center gap-1.5 flex-wrap">
              <span>Face Swap Video Scenes</span>
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 text-[10px] font-bold border border-amber-500/30">
                AI Face Swap
              </span>
            </h3>
            <p className="text-[11px] text-stone-400 line-clamp-1">
              Tap any scene to preview the transformation or swap your face directly
            </p>
          </div>
        </div>

        <div className="text-right shrink-0">
          <span className="text-[10.5px] font-bold text-stone-400 bg-white/5 px-2 py-0.5 rounded-full border border-white/10 whitespace-nowrap">
            {totalUniqueScenes} Scenes
          </span>
        </div>
      </div>

      {/* Category-Wise Horizontal Video Rows (Only non-empty categories, in Admin Category Order) */}
      <div className="space-y-4">
        {categoryRows.map((row) => (
          <section key={row.category} data-faceswap-category={row.category} className="space-y-2">
            {/* Category Row Header */}
            <div className="flex items-center justify-between px-0.5">
              <div className="flex items-center gap-2 min-w-0">
                <span className="flex items-center gap-0.5 shrink-0" aria-hidden="true">
                  <span className="w-1 h-3.5 rounded-full bg-amber-400" />
                  <span className="w-1 h-3.5 rounded-full bg-[#d4af37]" />
                </span>
                <h4 className="text-sm sm:text-base font-extrabold font-display text-white tracking-tight truncate">
                  {row.category}
                </h4>
              </div>
              <span className="text-[10px] font-bold text-amber-300/90 bg-amber-500/10 px-2 py-0.5 rounded-full border border-amber-500/25 shrink-0">
                {row.scenes.length} {row.scenes.length === 1 ? 'Video' : 'Videos'}
              </span>
            </div>

            {/* Horizontal Scroll Row on mobile; balanced multi-column grid on tablet/desktop */}
            <div className="flex gap-2.5 sm:gap-3 overflow-x-auto pb-1.5 pt-0.5 no-scrollbar md:grid md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 md:gap-3.5 lg:gap-4 md:overflow-visible">
              {row.scenes.map((scene) => {
                const instanceKey = `${row.category}::${scene.id}`;
                const coordId = `faceswap_gallery_${instanceKey}`;
                const isSelected =
                  selectedTemplate?.faceSwapSceneId === scene.id ||
                  selectedTemplate?.id === scene.id ||
                  selectedFaceSwapScene?.id === scene.id;
                const rawPreviewMedia =
                  scene.coverSource === 'original'
                    ? scene.sourceVideoPreview
                    : (scene.preview480Url || scene.resultVideoPreview || scene.sourceVideoPreview);
                const derivedAdaptive = resolveAdaptiveVideoSources({ sourceUrl: rawPreviewMedia });
                const derived480Url =
                  derivedAdaptive.isPublicStreamingEligible && !fallbackOriginalVideos[instanceKey]
                    ? derivedAdaptive.stream480Url
                    : '';
                const derivedPosterUrl =
                  derivedAdaptive.isPublicStreamingEligible && !failedDerivedPosters[instanceKey]
                    ? derivedAdaptive.posterWebpUrl
                    : '';
                const rendition = selectMediaRendition({
                  previewUrl: scene.preview480Url || derived480Url || rawPreviewMedia,
                  hdUrl: scene.playbackMasterUrl || (scene as any).hdVideoUrl || rawPreviewMedia,
                  network: networkProfile
                });
                const previewMedia = rendition.selectedUrl || rawPreviewMedia;
                const isVideo = isVideoMedia(previewMedia);
                const explicitPoster =
                  scene.posterWebpUrl ||
                  scene.posterUrl ||
                  (!isVideoMedia(scene.resultVideoPreview) && scene.resultVideoPreview
                    ? scene.resultVideoPreview
                    : (!isVideoMedia(scene.sourceVideoPreview) && scene.sourceVideoPreview ? scene.sourceVideoPreview : undefined));
                const videoPoster = explicitPoster || scenePosters[scene.id] || derivedPosterUrl || undefined;
                const isCardVisible = Boolean(visibleScenes[instanceKey] || visibleScenes[scene.id]);
                const isVideoReady = Boolean(readyVideos[instanceKey]);
                const hasFailed = Boolean(failedVideos[instanceKey]);

                return (
                  <motion.div
                    key={instanceKey}
                    ref={(node) => {
                      cardRefs.current[instanceKey] = node;
                    }}
                    tabIndex={0}
                    whileHover={{ y: -4, scale: 1.015 }}
                    whileTap={{ scale: 0.97 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 25 }}
                    onContextMenu={(e) => e.preventDefault()}
                    className={`group relative flex-shrink-0 w-[205px] sm:w-[220px] md:w-full rounded-[24px] p-[1.5px] transition-all duration-300 select-none protected-media gpu-accelerated focus:outline-none ${
                      isSelected
                        ? 'luxury-irid-thin-selected faceswap-card-selected-glow'
                        : 'luxury-irid-thin luxury-surface-card'
                    } shadow-[0_16px_36px_-10px_rgba(0,0,0,0.85)] hover:shadow-[0_22px_45px_-8px_rgba(0,0,0,0.95),0_0_20px_rgba(212,175,55,0.25)]`}
                  >
                    {/* Full-Frame Card Chassis matching Photo TemplateCard */}
                    <div className="relative w-full h-full rounded-[22.5px] overflow-hidden bg-[#12151D] flex flex-col justify-between">
                    {/* Media Card Preview: Automatic muted inline loop for all visible FaceSwap scenes + guaranteed poster/frame fallback */}
                    <div
                      onClick={() => handlePreviewScene(scene)}
                      className="relative aspect-[9/12.7] w-full bg-[#12151D] overflow-hidden cursor-pointer"
                    >
                      {isVideo ? (
                        <>
                          {/* Non-black loading shimmer while fetching poster/first frame */}
                          {!isVideoReady && !videoPoster && (
                            <div className="absolute inset-0 z-[1] bg-gradient-to-br from-[#231e31] via-[#181523] to-[#12101a] animate-pulse flex flex-col items-center justify-center gap-2 pointer-events-none">
                              <div className="w-6 h-6 border-2 border-amber-400/25 border-t-amber-400 rounded-full animate-spin" />
                              <span className="text-[10px] text-amber-200/80 font-medium">Loading preview…</span>
                            </div>
                          )}

                          {/* Underlying Real Poster or Captured First Frame (always prevents black screen on weak network) */}
                          {videoPoster && (
                            <img
                              src={videoPoster}
                              alt={scene.title}
                              loading="lazy"
                              decoding="async"
                              onError={() => {
                                if (videoPoster === derivedPosterUrl && !failedDerivedPosters[instanceKey]) {
                                  setFailedDerivedPosters((prev) => ({ ...prev, [instanceKey]: true }));
                                }
                              }}
                              className="absolute inset-0 z-[1] w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 pointer-events-none"
                            />
                          )}

                          {/* Autoplaying Muted Inline Video Layer (fades in only once first frame is decoded) */}
                          {isCardVisible && !hasFailed && (
                            <video
                              ref={(el) => {
                                videoRefs.current[instanceKey] = el;
                              }}
                              src={previewMedia}
                              poster={videoPoster}
                              muted
                              loop
                              playsInline
                              autoPlay
                              preload={networkProfile.maxPreload}
                              onLoadedData={(e) => {
                                setReadyVideos((prev) => (prev[instanceKey] ? prev : { ...prev, [instanceKey]: true }));
                                if (!videoPoster) {
                                  const frame = captureFirstFramePoster(e.currentTarget);
                                  if (frame) setScenePosters((prev) => ({ ...prev, [scene.id]: frame }));
                                }
                                if (mediaPlaybackCoordinator.requestPlay(coordId)) {
                                  e.currentTarget.muted = true;
                                  e.currentTarget.play().catch(() => {});
                                }
                              }}
                              onCanPlay={(e) => {
                                setReadyVideos((prev) => (prev[instanceKey] ? prev : { ...prev, [instanceKey]: true }));
                                if (!videoPoster) {
                                  const frame = captureFirstFramePoster(e.currentTarget);
                                  if (frame) setScenePosters((prev) => ({ ...prev, [scene.id]: frame }));
                                }
                                if (e.currentTarget.paused && mediaPlaybackCoordinator.requestPlay(coordId)) {
                                  e.currentTarget.muted = true;
                                  e.currentTarget.play().catch(() => {});
                                }
                              }}
                              onPlaying={() => {
                                setReadyVideos((prev) => (prev[instanceKey] ? prev : { ...prev, [instanceKey]: true }));
                              }}
                              onError={(e) => {
                                if (e.currentTarget.error?.code === 1) return;
                                if (derived480Url && previewMedia === derived480Url) {
                                  setFallbackOriginalVideos((prev) => ({ ...prev, [instanceKey]: true }));
                                  return;
                                }
                                setFailedVideos((prev) => ({ ...prev, [instanceKey]: true }));
                                setReadyVideos((prev) => ({ ...prev, [instanceKey]: false }));
                                reportHtmlVideoError({
                                  videoEl: e.currentTarget,
                                  contextLabel: `FaceSwap scene preview failed (${scene.id})`,
                                  templateId: scene.id,
                                  errorStage: 'faceswap_gallery_preview',
                                  endpoint: previewMedia
                                });
                              }}
                              className={`relative z-[2] w-full h-full object-cover transition-opacity duration-300 group-hover:scale-105 pointer-events-none ${
                                isVideoReady ? 'opacity-100' : 'opacity-0'
                              }`}
                            />
                          )}
                        </>
                      ) : (
                        <img
                          src={previewMedia}
                          alt={scene.title}
                          loading="lazy"
                          className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 pointer-events-none"
                        />
                      )}

                      {/* Clean Bottom Gradient Scrim (no bulky box) */}
                      <div className="absolute inset-0 z-[3] bg-gradient-to-t from-black/90 via-black/30 to-transparent pointer-events-none" />

                      {/* Top Badges: Category Pill + Duration Badge (zero collision with bottom title) */}
                      <div className="absolute top-2 inset-x-2 z-[4] flex items-center justify-between gap-1.5 pointer-events-none">
                        <span className="px-2 py-0.5 rounded-full bg-black/80 border border-white/15 text-[9.5px] font-bold text-stone-200 truncate max-w-[130px]">
                          {row.category || scene.category || 'Reel Scene'}
                        </span>
                        <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/80 text-[9px] font-bold text-stone-200 border border-white/10 shrink-0">
                          <Video className="w-2.5 h-2.5 text-amber-400" />
                          <span>{scene.durationSeconds || 8}s</span>
                        </span>
                      </div>

                      {/* Single Scene Title Inside Bottom Image Gradient Overlay */}
                      <div className="absolute bottom-2 inset-x-2.5 z-[4] pointer-events-none">
                        <h4 className="text-xs font-extrabold text-white line-clamp-1 leading-tight drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
                          {scene.title}
                        </h4>
                      </div>
                    </div>

                    {/* Compact 2-Button Action Row (duplicate title & description removed) */}
                    <div className="p-2 grid grid-cols-2 gap-1.5 bg-[#12151D]">
                      <button
                        type="button"
                        onClick={handleCreateOwn}
                        className="min-h-[44px] py-1.5 px-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-stone-200 hover:text-white text-[10px] font-bold flex items-center justify-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3 h-3 text-cyan-400 shrink-0" />
                        <span>Create Own</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleUseScene(scene)}
                        className="min-h-[44px] py-1.5 px-2 rounded-xl gold-button text-stone-950 text-[10px] font-black flex items-center justify-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <Wand2 className="w-3 h-3 fill-stone-950 shrink-0" />
                        <span>Use This</span>
                      </button>
                    </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
};

