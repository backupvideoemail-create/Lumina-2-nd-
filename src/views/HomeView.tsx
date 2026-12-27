import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Menu,
  Sparkles,
  Search,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
  Flame,
  Camera,
  Play,
  Heart,
  MessageCircle,
  Share2,
  Cake,
  HeartHandshake,
  Music2,
  Crown,
  X,
  Pause,
  Volume2,
  VolumeX,
  ArrowLeft,
  Image as ImageIcon,
  Video,
  Wand2,
  ArrowRight,
  Lock
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { NotificationBell } from '../components/NotificationBell';
import { TemplateCard } from '../components/TemplateCard';
import { FaceSwapFeaturedCard } from '../components/FaceSwapFeaturedCard';
import { FaceSwapSceneGallery } from '../components/FaceSwapSceneGallery';
import { useApp } from '../context/AppContext';
import {
  HOME_HERO_BANNERS,
  QUICK_PILL_TAGS,
  HomeBannerItem,
  normalizeBannerDurationSeconds
} from '../config/homeBannersConfig';
import { Template } from '../types';
import { queueHdDownload, protectMediaUrl, unprotectMediaUrl } from '../services/media/hdDownloadQueue';
import { mediaCacheStorage } from '../services/media/mediaCacheStorage';
import {
  NEON_VIOLET_PANEL_SURFACE,
  NEON_VIOLET_OPTION_SURFACE
} from '../utils/neonSurfaceClasses';
import { isVideoMedia } from '../utils/mediaUtils';
import {
  getNetworkPlaybackProfile,
  mediaPlaybackCoordinator,
  reportHtmlVideoError,
  reportMediaPlaybackIssue,
  resolveAdaptiveVideoSources,
  selectMediaRendition
} from '../services/media/mediaPlaybackManager';
import avatarBannerClapperImg from '../assets/images/home_avatar_banner_clapper.webp';
import avatarBannerFilmImg from '../assets/images/home_avatar_banner_film.webp';

const HERO_POSTERS_CACHE_KEY = 'lumina_hero_posters_v1';

/**
 * AI Avatar promo banner (Owner-approved Home reference, Image 1).
 * Visual-only: same feature-gate branches and the same `openAvatarStudio(previewDemo)` callback as before.
 * Opens the AI Avatar Studio Landing (studioSubView = 'avatar'); never touches FaceSwap, scenes or Home previews.
 * Sizes use container units (cqw) so the compact horizontal layout scales with the banner width.
 */
const AVATAR_BANNER_FRAME =
  'relative overflow-hidden rounded-2xl p-[1.5px] bg-[linear-gradient(100deg,#8f6b1a_0%,#f5d77f_22%,#b8892a_48%,#f5d77f_74%,#8f6b1a_100%)] ' +
  'shadow-[0_0_18px_-6px_rgba(212,175,55,0.55)]';

const AVATAR_BANNER_CTA =
  'relative z-10 inline-flex min-h-[32px] shrink-0 items-center justify-center gap-[1.2cqw] whitespace-nowrap rounded-full ' +
  'px-[2.2cqw] py-[1.4cqw] text-[length:max(12px,3.3cqw)] font-extrabold transition active:scale-[0.98] ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d77f]';

const AVATAR_BANNER_GOLD =
  'bg-gradient-to-b from-[#ffe45e] via-[#ffd21f] to-[#f5b800] text-[#1a1203] ' +
  'shadow-[0_6px_18px_-6px_rgba(255,200,40,0.7)] hover:brightness-105 cursor-pointer';

const AvatarPromoBanner: React.FC<{
  gateEnabled: boolean;
  canPreview: boolean;
  onOpen: (previewDemo?: boolean) => void;
}> = ({ gateEnabled, canPreview, onOpen }) => {
  const [artBroken, setArtBroken] = useState(false);

  return (
    <div className="mx-auto w-full max-w-[640px] lg:max-w-none px-0.5 sm:px-3 lg:px-0">
      <div className={AVATAR_BANNER_FRAME}>
        {/* Subtle golden light sweep around the border: separate layer behind the card surface (off for reduced motion) */}
        <div
          aria-hidden="true"
          className="laser-spin pointer-events-none absolute left-1/2 top-1/2 -ml-[700px] -mt-[700px] h-[1400px] w-[1400px] opacity-60"
          style={{
            background:
              'conic-gradient(from 0deg, transparent 0deg, rgba(255,236,170,0.0) 20deg, rgba(255,244,200,0.95) 36deg, rgba(255,236,170,0.0) 52deg, transparent 360deg)'
          }}
        />
        <div className="@container relative flex aspect-[812/162] min-h-[60px] items-center overflow-hidden rounded-[14.5px] bg-[radial-gradient(ellipse_at_26%_50%,#2b2010_0%,#17110a_55%,#0b0906_100%)]">
          {!artBroken && (
            <>
              <img
                src={avatarBannerClapperImg}
                alt=""
                aria-hidden="true"
                draggable={false}
                onError={() => setArtBroken(true)}
                className="pointer-events-none absolute inset-y-0 left-0 h-full w-auto max-w-none select-none"
                style={{
                  WebkitMaskImage: 'linear-gradient(to right, #000 72%, transparent 100%)',
                  maskImage: 'linear-gradient(to right, #000 72%, transparent 100%)'
                }}
              />
              <img
                src={avatarBannerFilmImg}
                alt=""
                aria-hidden="true"
                draggable={false}
                className="pointer-events-none absolute bottom-0 right-0 h-[31%] w-auto max-w-none select-none"
                style={{
                  WebkitMaskImage:
                    'linear-gradient(to right, transparent 0%, #000 40%), linear-gradient(to bottom, transparent 0%, #000 45%)',
                  WebkitMaskComposite: 'source-in',
                  maskImage:
                    'linear-gradient(to right, transparent 0%, #000 40%), linear-gradient(to bottom, transparent 0%, #000 45%)',
                  maskComposite: 'intersect'
                }}
              />
            </>
          )}

          <div className="relative z-10 flex h-full w-full items-center pl-[24%] pr-[2.5%]">
            <h3 className="min-w-0 flex-1 whitespace-nowrap font-display text-[length:max(14px,4.1cqw)] font-extrabold leading-tight tracking-tight text-white">
              Create <span className="text-[#ffd23f]">AI Avatar</span>
            </h3>

            <span
              aria-hidden="true"
              className="mx-[1.6cqw] h-[56%] w-px shrink-0 bg-gradient-to-b from-transparent via-[#f5d77f]/70 to-transparent"
            />

            {gateEnabled ? (
              <button
                type="button"
                onClick={() => onOpen(false)}
                className={`${AVATAR_BANNER_CTA} ${AVATAR_BANNER_GOLD}`}
              >
                <span>Go to Studio</span>
                <ArrowRight className="h-[1.15em] w-[1.15em] shrink-0" aria-hidden="true" />
              </button>
            ) : canPreview ? (
              <button
                type="button"
                onClick={() => onOpen(true)}
                aria-label="Go to Studio (UI preview — Avatar generation is switched off)"
                className={`${AVATAR_BANNER_CTA} ${AVATAR_BANNER_GOLD}`}
              >
                <Lock className="hidden h-[1em] w-[1em] shrink-0 min-[400px]:block" aria-hidden="true" />
                <span>Go to Studio</span>
                <ArrowRight className="h-[1.15em] w-[1.15em] shrink-0" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                disabled
                aria-disabled="true"
                className={`${AVATAR_BANNER_CTA} cursor-not-allowed border border-white/10 bg-[#161922] text-stone-400`}
              >
                <Lock className="hidden h-[1em] w-[1em] shrink-0 min-[400px]:block" aria-hidden="true" />
                <span>Coming Soon</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const resolveBannerMedia = (banner: HomeBannerItem, templatesList: Template[]) => {
  const targetId = banner.linkedTemplateId || banner.targetTemplateId;
  const linkedTpl =
    banner.type === 'LINKED_TEMPLATE' && targetId
      ? templatesList.find((t) => t.id === targetId && t.isActive !== false && (t as any).status !== 'draft')
      : null;

  const effectiveVideoUrl =
    banner.videoUrl ||
    (isVideoMedia(banner.image) ? banner.image : undefined) ||
    linkedTpl?.coverVideo ||
    (isVideoMedia(linkedTpl?.cover) ? linkedTpl?.cover : undefined);

  const effectiveImage =
    (!isVideoMedia(banner.image) && banner.image ? banner.image : '') ||
    linkedTpl?.coverImage ||
    (!isVideoMedia(linkedTpl?.cover) ? linkedTpl?.cover : '') ||
    (!isVideoMedia(linkedTpl?.preview) ? linkedTpl?.preview : '') ||
    '';

  const rawPoster =
    (banner.coverMedia && !isVideoMedia(banner.coverMedia) ? banner.coverMedia : '') ||
    effectiveImage ||
    '';

  const isVideoBanner = Boolean(
    banner.mediaType === 'video' ||
      effectiveVideoUrl ||
      isVideoMedia(banner.image)
  );

  const primaryMediaUrl = isVideoBanner
    ? (effectiveVideoUrl || banner.image || '')
    : effectiveImage;

  const adaptive = isVideoBanner
    ? resolveAdaptiveVideoSources({ sourceUrl: primaryMediaUrl })
    : null;
  const derivedPosterUrl =
    adaptive?.isPublicStreamingEligible ? adaptive.posterWebpUrl : '';
  const derivedStream480Url =
    adaptive?.isPublicStreamingEligible ? adaptive.stream480Url : '';

  return {
    linkedTpl,
    effectiveVideoUrl,
    effectiveImage,
    rawPoster,
    derivedPosterUrl,
    derivedStream480Url,
    isVideoBanner,
    primaryMediaUrl
  };
};

export const HomeView: React.FC = () => {
  const {
    templates,
    wallet,
    setDrawerOpen,
    setPlansModalOpen,
    selectedCategory,
    setSelectedCategory,
    selectedCategories,
    setSelectedCategories,
    searchQuery,
    setSearchQuery,
    filterType,
    setFilterType,
    setSelectedTemplate,
    openFaceSwapModal,
    setActiveTab,
    aiAvatarGate,
    openAvatarStudio,
    isAdmin,
    serverAdminVerified
  } = useApp();

  const searchInputRef = useRef<HTMLInputElement>(null);

  // Auto-rotating Hero Carousel State (8.0s timer with reset on interaction & swipe gestures)
  // Cache-first: Load last verified real admin banners from localStorage to eliminate dummy banner flash
  const [banners, setBanners] = useState<HomeBannerItem[]>(() => {
    try {
      const cached = localStorage.getItem('lumina_admin_banners_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [];
  });
  const [bannersLoading, setBannersLoading] = useState<boolean>(() => {
    try {
      const cached = localStorage.getItem('lumina_admin_banners_cache');
      return !cached;
    } catch {
      return true;
    }
  });
  const [currentBannerIndex, setCurrentBannerIndex] = useState(0);
  const [swipeDirection, setSwipeDirection] = useState<1 | -1>(1);
  const [isPaused, setIsPaused] = useState(false);
  const [timerResetKey, setTimerResetKey] = useState(0);
  const heroContainerRef = useRef<HTMLDivElement>(null);

  // Swipe Gesture Coordinates
  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const pointerStartXRef = useRef<number | null>(null);
  const isSwipingRef = useRef(false);

  // Fullscreen / Responsive Video Player for Hero Banner Videos
  const [fullVideoBanner, setFullVideoBanner] = useState<HomeBannerItem | null>(null);
  const [isPlayingFullVideo, setIsPlayingFullVideo] = useState(true);
  const [isFullVideoMuted, setIsFullVideoMuted] = useState(true);
  const [videoCurrentTime, setVideoCurrentTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState(0);
  const fullVideoRef = useRef<HTMLVideoElement>(null);

  const resetTimer = () => {
    setTimerResetKey((k) => k + 1);
  };

  const closeFullVideoPlayer = () => {
    setFullVideoBanner(null);
    setIsPaused(false);
    resetTimer();
  };

  const nextBanner = () => {
    if (banners.length <= 1) return;
    setSwipeDirection(1);
    setCurrentBannerIndex((prev) => (prev + 1) % banners.length);
    resetTimer();
  };

  const prevBanner = () => {
    if (banners.length <= 1) return;
    setSwipeDirection(-1);
    setCurrentBannerIndex((prev) => (prev - 1 + banners.length) % banners.length);
    resetTimer();
  };

  // Gesture Deduplication and Lock
  const lastGestureTimestampRef = useRef<number>(0);

  // Pause carousel & hero video when browser tab loses visibility or overlays open
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        setIsPaused(true);
        if (heroVideoRef.current && !heroVideoRef.current.paused) {
          heroVideoRef.current.pause();
        }
        if (fullVideoRef.current && !fullVideoRef.current.paused) {
          fullVideoRef.current.pause();
        }
      } else if (!fullVideoBanner) {
        setIsPaused(false);
        const profile = getNetworkPlaybackProfile();
        if (profile.allowAutoPlay && heroVideoRef.current && mediaPlaybackCoordinator.requestPlay('home_hero_banner')) {
          heroVideoRef.current.play().catch(() => {});
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [fullVideoBanner]);

  useEffect(() => {
    const unregisterHero = mediaPlaybackCoordinator.register(
      'home_hero_banner',
      () => {
        if (heroVideoRef.current && !heroVideoRef.current.paused) {
          heroVideoRef.current.pause();
        }
      },
      {
        priority: 10,
        screen: 'home',
        play: () => {
          const profile = getNetworkPlaybackProfile();
          if (profile.allowAutoPlay && heroVideoRef.current) {
            heroVideoRef.current.muted = true;
            heroVideoRef.current.play().catch(() => {});
          }
        }
      }
    );
    return unregisterHero;
  }, []);

  // Scroll-aware visibility for hero banner video so off-screen hero pauses and resumes on return
  useEffect(() => {
    const el = heroContainerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.3) {
            mediaPlaybackCoordinator.updateVisibility('home_hero_banner', entry.intersectionRatio, () => {
              const profile = getNetworkPlaybackProfile();
              if (profile.allowAutoPlay && heroVideoRef.current) {
                heroVideoRef.current.muted = true;
                heroVideoRef.current.play().catch(() => {});
              }
            });
          } else {
            if (heroVideoRef.current && !heroVideoRef.current.paused) {
              heroVideoRef.current.pause();
            }
            mediaPlaybackCoordinator.updateVisibility('home_hero_banner', 0);
            mediaPlaybackCoordinator.releasePlay('home_hero_banner');
          }
        });
      },
      { threshold: [0, 0.25, 0.5, 0.85] }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [banners.length]);

  useEffect(() => {
    mediaPlaybackCoordinator.setModalLock('hero_fullscreen', Boolean(fullVideoBanner));
    if (!fullVideoBanner) return;
    const unregisterFull = mediaPlaybackCoordinator.register(
      'modal:hero_fullscreen',
      () => {
        if (fullVideoRef.current && !fullVideoRef.current.paused) {
          fullVideoRef.current.pause();
          setIsPlayingFullVideo(false);
        }
      },
      { priority: 100, isModal: true }
    );
    return unregisterFull;
  }, [fullVideoBanner]);

  // Touch Swipe Handlers (36px threshold, circular boundary wrapping, allows swiping over hero <video> directly on mobile)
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

    // Vertical safeguard: horizontal swipe must dominate vertical page scroll
    if (Math.abs(diffX) >= 36 && Math.abs(diffX) > Math.abs(diffY) * 1.1) {
      lastGestureTimestampRef.current = now;
      isSwipingRef.current = true;
      if (diffX < 0) {
        nextBanner();
      } else {
        prevBanner();
      }
    }
    touchStartXRef.current = null;
    touchStartYRef.current = null;
  };

  const handleTouchCancel = () => {
    touchStartXRef.current = null;
    touchStartYRef.current = null;
    isSwipingRef.current = false;
  };

  // Pointer Drag Handlers (Mouse / Stylus only; bypasses touch to prevent double navigation)
  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'touch') return; // Handled by touch events natively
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
      if (diffX < 0) {
        nextBanner();
      } else {
        prevBanner();
      }
    }
    pointerStartXRef.current = null;
  };

  const handlePointerCancel = () => {
    pointerStartXRef.current = null;
    isSwipingRef.current = false;
  };

  // Fetch live admin-managed banners dynamically
  useEffect(() => {
    let isMounted = true;
    fetch('/api/banners')
      .then((res) => res.json())
      .then((data) => {
        if (isMounted) {
          if (data.banners && Array.isArray(data.banners) && data.banners.length > 0) {
            const active = data.banners.filter((b: any) => b.isActive !== false);
            if (active.length > 0) {
              setBanners(active);
              try {
                localStorage.setItem('lumina_admin_banners_cache', JSON.stringify(active));
              } catch {}
            }
          }
          setBannersLoading(false);
        }
      })
      .catch(() => {
        if (isMounted) setBannersLoading(false);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  // Individual per-banner auto-cycle rotation timer (defaults cleanly to 5s for legacy banners without duration)
  useEffect(() => {
    if (isPaused || fullVideoBanner !== null || banners.length <= 1) return;
    const currentBanner = banners[currentBannerIndex] || banners[0];
    const durationMs = normalizeBannerDurationSeconds(currentBanner?.displayDurationSeconds) * 1000;
    const timeout = setTimeout(() => {
      setSwipeDirection(1);
      setCurrentBannerIndex((prev) => (prev + 1) % banners.length);
    }, durationMs);
    return () => clearTimeout(timeout);
  }, [isPaused, fullVideoBanner, banners, currentBannerIndex, timerResetKey]);

  const [bannerHdUrls, setBannerHdUrls] = useState<Record<string, string>>({});
  const [heroRetryUrls, setHeroRetryUrls] = useState<Record<string, string>>({});
  const [hero480FallbackIds, setHero480FallbackIds] = useState<Record<string, boolean>>({});
  const [heroPosterFailedIds, setHeroPosterFailedIds] = useState<Record<string, boolean>>({});
  const heroRetryCountRef = useRef<Record<string, number>>({});
  const [heroPosters, setHeroPosters] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(HERO_POSTERS_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {}
    return {};
  });
  const [readyHeroIds, setReadyHeroIds] = useState<Record<string, boolean>>({});
  const heroVideoRef = useRef<HTMLVideoElement>(null);

  const captureHeroFramePoster = (bannerId: string, videoEl: HTMLVideoElement) => {
    if (!bannerId || !videoEl || heroPosters[bannerId]) return;
    try {
      const vw = videoEl.videoWidth;
      const vh = videoEl.videoHeight;
      if (!vw || !vh) return;
      const targetWidth = Math.min(360, vw);
      const targetHeight = Math.round((vh / vw) * targetWidth);
      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(videoEl, 0, 0, targetWidth, targetHeight);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        setHeroPosters((prev) => {
          if (prev[bannerId]) return prev;
          const next = { ...prev, [bannerId]: dataUrl };
          const keys = Object.keys(next);
          if (keys.length > 8) {
            delete next[keys[0]];
          }
          try {
            localStorage.setItem(HERO_POSTERS_CACHE_KEY, JSON.stringify(next));
          } catch {}
          return next;
        });
      }
    } catch {
      // Canvas may be tainted on strict third-party CORS; ignore safely
    }
  };

  // Immediate IndexedDB Hydration (0 bytes downloaded) + Click-Triggered Full HD Download (prevents multi-video lag)
  useEffect(() => {
    if (!banners || banners.length === 0) return;
    let cancelled = false;

    const hydrateExistingCache = async () => {
      // Read ONLY already-cached IndexedDB Blob URLs (0 network requests, 0 lag)
      await Promise.all(
        banners.map(async (b) => {
          const { primaryMediaUrl, rawPoster } = resolveBannerMedia(b, templates);
          if (primaryMediaUrl) {
            const cachedPrimary = await mediaCacheStorage.get(primaryMediaUrl).catch(() => null);
            if (!cancelled && cachedPrimary?.objectUrl) {
              setBannerHdUrls((prev) =>
                prev[b.id] === cachedPrimary.objectUrl ? prev : { ...prev, [b.id]: cachedPrimary.objectUrl }
              );
            }
          }
          if (rawPoster && rawPoster !== primaryMediaUrl) {
            const cachedPoster = await mediaCacheStorage.get(rawPoster).catch(() => null);
            if (!cancelled && cachedPoster?.objectUrl) {
              setHeroPosters((prev) => (prev[b.id] ? prev : { ...prev, [b.id]: cachedPoster.objectUrl }));
            }
          }
        })
      );

      // Warm ONLY lightweight still poster image (never heavy Full-HD video) for current active banner if uncached
      const current = banners[currentBannerIndex];
      if (!cancelled && current) {
        const { rawPoster } = resolveBannerMedia(current, templates);
        if (rawPoster && !isVideoMedia(rawPoster) && mediaCacheStorage.isCacheablePublicMedia(rawPoster)) {
          queueHdDownload(rawPoster, 'low')
            .then((cachedPosterUrl) => {
              if (!cancelled && cachedPosterUrl && cachedPosterUrl.startsWith('blob:')) {
                setHeroPosters((prev) => ({ ...prev, [current.id]: cachedPosterUrl }));
              }
            })
            .catch(() => {});
        }
      }
    };

    hydrateExistingCache();

    const active = banners[currentBannerIndex];
    const activeUrl = active ? resolveBannerMedia(active, templates).primaryMediaUrl : '';
    if (activeUrl) protectMediaUrl(activeUrl);

    return () => {
      cancelled = true;
      if (activeUrl) unprotectMediaUrl(activeUrl);
    };
  }, [currentBannerIndex, banners, templates]);

  const activeBanner: HomeBannerItem | null = (banners.length > 0 ? (banners[currentBannerIndex] || banners[0]) : null);

  const handleBannerClick = (banner: HomeBannerItem) => {
    setFullVideoBanner(banner);
    setIsPlayingFullVideo(true);
    setIsFullVideoMuted(true);
    setIsPaused(true);

    // Download/cache Full HD Hero Banner asset ONLY when user actually clicks it
    const { primaryMediaUrl } = resolveBannerMedia(banner, templates);
    if (primaryMediaUrl && mediaCacheStorage.isCacheablePublicMedia(primaryMediaUrl)) {
      queueHdDownload(primaryMediaUrl, 'high')
        .then((hdUrl) => {
          if (hdUrl && hdUrl !== primaryMediaUrl) {
            setBannerHdUrls((prev) => ({ ...prev, [banner.id]: hdUrl }));
          }
        })
        .catch(() => {});
    }
  };

  const formatTime = (seconds: number) => {
    if (!seconds || isNaN(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  };

  const isVideoTpl = (t: Template): boolean =>
    Boolean(
      t.type === 'video' ||
      t.mediaType === 'video' ||
      t.isFaceSwap ||
      t.coverVideo ||
      isVideoMedia(t.cover) ||
      isVideoMedia(t.preview)
    );

  // Dynamic Data-Driven Category Rails - Filtered by active status AND filterType
  const allActiveTemplates = templates.filter((t) => t.isActive !== false);
  const homePhotoCount = allActiveTemplates.filter((t) => !isVideoTpl(t)).length;
  const homeVideoCount = allActiveTemplates.filter((t) => isVideoTpl(t)).length;
  const hasMultipleHomeFormats = homePhotoCount > 0 && homeVideoCount > 0;

  useEffect(() => {
    if (allActiveTemplates.length === 0) return;
    if (filterType === 'video' && homeVideoCount === 0) {
      setFilterType('all');
    } else if (filterType === 'photo' && homePhotoCount === 0) {
      setFilterType('all');
    }
  }, [allActiveTemplates.length, filterType, homePhotoCount, homeVideoCount, setFilterType]);

  const activeTemplates = allActiveTemplates.filter((t) => {
    if (filterType === 'video') return isVideoTpl(t);
    if (filterType === 'photo') return !isVideoTpl(t);
    return true;
  });

  const preferredCategoryOrder = [
    'Trending',
    'Devotional',
    'Retro 80s',
    'Royal Swag',
    'Couple',
    'Daily Status',
    'Birthday',
    'Dance',
    'Luxury',
    'Cinematic',
    'Fashion',
    'Portrait',
    'Travel',
    'Festival',
    'Creative',
    'Professional'
  ];

  // Discover all distinct active categories from templates
  const activeCategories = Array.from(
    new Set(activeTemplates.map((t) => t.category || 'Trending'))
  );

  // Sort categories according to preferred order, keeping any custom admin categories right next
  const sortedCategories = activeCategories.sort((a, b) => {
    const idxA = preferredCategoryOrder.indexOf(a);
    const idxB = preferredCategoryOrder.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });

  // CLS hint: remember whether the category pill row was ever shown so a catalogue that genuinely has <= 1 category
  // does not keep a blank placeholder for returning visitors. Pure UI hint; failures are ignored.
  const PILL_HINT_KEY = 'lumina_home_pill_row_v1';
  const [pillRowKnownEmpty] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PILL_HINT_KEY) === '0';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (templates.length === 0) return;
    try {
      localStorage.setItem(PILL_HINT_KEY, sortedCategories.length > 1 ? '1' : '0');
    } catch {}
  }, [templates.length, sortedCategories.length]);

  const searchResults = searchQuery.trim()
    ? activeTemplates.filter(
        (t) =>
          t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
          t.category.toLowerCase().includes(searchQuery.toLowerCase()) ||
          (t.tags && t.tags.some((tag) => tag.toLowerCase().includes(searchQuery.toLowerCase())))
      )
    : [];

  // Helper icon renderer for Quick Category Circles
  const renderQuickIcon = (type: string) => {
    switch (type) {
      case 'birthday':
        return <Cake className="w-6 h-6 text-amber-300" />;
      case 'wedding':
        return <HeartHandshake className="w-6 h-6 text-orange-300" />;
      case 'dance':
        return <Music2 className="w-6 h-6 text-yellow-300" />;
      case 'horse':
        return <Crown className="w-6 h-6 text-amber-300" />;
      default:
        return <Sparkles className="w-6 h-6 text-amber-300" />;
    }
  };

  return (
    <div className="min-h-screen bg-[#070609] pb-28 text-stone-100 overflow-x-hidden">
      {/* 1. TOP APP BAR */}
      <header className="sticky top-0 z-40 px-4 md:px-6 lg:px-8 py-3 bg-[#070609]/90 backdrop-blur-2xl border-b border-white/5">
        <div className="max-w-7xl mx-auto w-full flex items-center justify-between gap-3 lg:gap-6">
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setDrawerOpen(true)}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-stone-300 hover:text-white transition-colors cursor-pointer"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
          <Logo size="sm" />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
        <NotificationBell />
        {/* Pro / Credits Entry Button */}
        <button
          onClick={() => setPlansModalOpen(true)}
          className="hit-44 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-[#2a1d0d] via-[#1b140f] to-[#25170c] border border-[#ff9f00]/50 shadow-[0_0_15px_rgba(255,159,0,0.25)] hover:border-[#ff9f00] transition-all cursor-pointer"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#ffb703] fill-[#ffb703]" />
          <span className="text-sm sm:text-[15px] font-black text-[#ffb703]">
            {wallet && wallet.balance > 0 ? `${wallet.balance} Credits` : 'Get Pro'}
          </span>
          <span className="text-[10px] font-bold text-amber-300/80 pl-1 border-l border-white/10 uppercase">
            ✦
          </span>
        </button>
        </div>
        </div>
      </header>

      {/* Responsive top showcase: exact vertical stack on mobile/tablet; balanced 2-column showcase on desktop */}
      <div className="flex flex-col lg:grid lg:grid-cols-12 lg:gap-x-6 lg:gap-y-3 lg:items-start lg:max-w-7xl lg:mx-auto lg:px-8 lg:pt-2">
      {/* 2. ROTATING HERO CAROUSEL BANNER (Auto-cycles every 8.0 seconds) */}
      <section
        className="px-3 lg:px-0 pt-1.5 lg:pt-0 pb-1 lg:pb-0 relative flex justify-center lg:col-span-5 lg:row-span-2 lg:order-1 lg:self-center"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
      >
        {bannersLoading && banners.length === 0 ? (
          <div className="relative rounded-3xl overflow-hidden shadow-[0_15px_45px_rgba(0,0,0,0.85)] border border-white/10 aspect-square w-full max-w-[460px] lg:max-w-none bg-[#121118] flex flex-col justify-end p-6 animate-pulse">
            <div className="absolute inset-0 bg-gradient-to-t from-black via-black/40 to-transparent" />
            <div className="relative z-10 space-y-3">
              <div className="h-6 w-3/4 rounded-xl bg-white/10" />
              <div className="h-4 w-1/2 rounded-lg bg-white/5" />
              <div className="h-9 w-32 rounded-xl bg-[#ff9f00]/20" />
            </div>
          </div>
        ) : banners.length === 0 ? (
          <div className="relative rounded-3xl overflow-hidden shadow-[0_15px_45px_rgba(0,0,0,0.85)] border border-amber-500/20 min-h-[360px] aspect-square w-full max-w-[460px] lg:max-w-none bg-gradient-to-b from-[#1a141e] via-[#0d0c14] to-[#070609] flex flex-col justify-between p-6">
            <div className="flex items-center justify-between z-10">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black tracking-wide uppercase bg-gradient-to-r from-[#ff9f00]/20 to-[#ea580c]/20 text-[#ffb703] border border-[#ff9f00]/30 shadow-sm">
                <Sparkles className="w-3.5 h-3.5 text-[#ffb703] fill-[#ffb703]" /> AI Prime Studio
              </span>
              <span className="text-[11px] font-semibold text-stone-400">Featured Showcase</span>
            </div>

            <div className="relative z-10 space-y-2.5 my-auto text-center py-2">
              <div className="w-12 h-12 mx-auto rounded-2xl bg-gradient-to-br from-[#ff9f00]/20 to-orange-600/10 border border-amber-500/30 flex items-center justify-center text-[#ffb703] shadow-[0_0_25px_rgba(255,159,0,0.2)]">
                <Sparkles className="w-6 h-6" />
              </div>
              <h2 className="text-[28px] sm:text-[32px] font-extrabold font-brand uppercase tracking-tight leading-[1.1] text-white drop-shadow-[0_2px_12px_rgba(0,0,0,0.6)]">
                Create Viral <span className="gold-gradient-text">AI Magic</span>
              </h2>
              <p className="text-sm text-stone-300 max-w-[300px] mx-auto leading-relaxed">
                Transform any photo into cinematic videos, vintage portraits & royal avatars with 1-click AI templates.
              </p>
            </div>

            <div className="z-10 pt-3 border-t border-white/5 flex items-center justify-between text-xs text-stone-400">
              <span className="text-[11px] text-amber-300/80 font-medium">✦ Select a template below to start</span>
              <button
                onClick={() => setPlansModalOpen(true)}
                className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-[#ff9f00] to-[#ea580c] text-black text-sm sm:text-base font-black hover:brightness-110 transition shadow-[0_0_15px_rgba(255,159,0,0.4)] cursor-pointer"
              >
                Get Pro
              </button>
            </div>
          </div>
        ) : activeBanner ? (
          <div
            ref={heroContainerRef}
            className="relative rounded-3xl overflow-hidden shadow-[0_15px_45px_rgba(0,0,0,0.85)] border border-white/10 aspect-square w-full max-w-[460px] lg:max-w-none bg-[#16141d] group select-none touch-pan-y"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={handleTouchCancel}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
          >
          <AnimatePresence initial={false} mode="wait">
            <motion.div
              key={activeBanner.id}
              initial={{ opacity: 0.75, x: swipeDirection * 24 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0.75, x: swipeDirection * -24 }}
              transition={{ duration: 0.28, ease: 'easeOut' }}
              onClick={() => {
                if (isSwipingRef.current) {
                  isSwipingRef.current = false;
                  return;
                }
                handleBannerClick(activeBanner);
              }}
              className="absolute inset-0 cursor-pointer"
            >
              {/* Media Container: Clean 1:1 Square Frame with Instant Still Preview & Zero Dark Scrim Shadow Overlays */}
              {(() => {
                const {
                  effectiveImage,
                  rawPoster,
                  derivedPosterUrl,
                  derivedStream480Url,
                  isVideoBanner,
                  primaryMediaUrl
                } = resolveBannerMedia(activeBanner, templates);

                const cropStyle: React.CSSProperties = activeBanner.crop ? {
                  transform: `scale(${activeBanner.crop.zoom || 1}) translate(${activeBanner.crop.positionX || 0}%, ${activeBanner.crop.positionY || 0}%)`,
                  transformOrigin: 'center center'
                } : {};

                const networkProfile = getNetworkPlaybackProfile();
                const usableDerivedPoster =
                  derivedPosterUrl && !heroPosterFailedIds[activeBanner.id] ? derivedPosterUrl : '';
                const instantPoster = heroPosters[activeBanner.id] || rawPoster || usableDerivedPoster || '';
                const use480Preview = Boolean(
                  derivedStream480Url && !hero480FallbackIds[activeBanner.id]
                );
                const rendition = selectMediaRendition({
                  previewUrl: use480Preview ? derivedStream480Url : primaryMediaUrl,
                  hdUrl: bannerHdUrls[activeBanner.id] || (use480Preview ? primaryMediaUrl : null),
                  network: networkProfile,
                  preferHd: Boolean(bannerHdUrls[activeBanner.id])
                });
                const heroVideoSrc =
                  heroRetryUrls[activeBanner.id] ||
                  rendition.selectedUrl ||
                  primaryMediaUrl;
                const heroImageSrc = bannerHdUrls[activeBanner.id] || effectiveImage;
                const isReady = Boolean(readyHeroIds[activeBanner.id]);

                return isVideoBanner ? (
                  <div className="relative w-full h-full overflow-hidden flex items-center justify-center bg-[#181522]">
                    {instantPoster ? (
                      <img
                        src={instantPoster}
                        alt={activeBanner.title}
                        fetchPriority="high"
                        decoding="async"
                        style={cropStyle}
                        onError={() => {
                          if (instantPoster === derivedPosterUrl && !heroPosterFailedIds[activeBanner.id]) {
                            setHeroPosterFailedIds((prev) => ({ ...prev, [activeBanner.id]: true }));
                          }
                        }}
                        className="absolute inset-0 z-[2] w-full h-full object-cover object-center"
                      />
                    ) : !isReady ? (
                      <div className="absolute inset-0 z-[2] bg-gradient-to-br from-[#231e31] via-[#191624] to-[#13111c] animate-pulse flex flex-col items-center justify-center gap-2 pointer-events-none">
                        <div className="w-8 h-8 border-2 border-amber-400/25 border-t-amber-400 rounded-full animate-spin" />
                        <span className="text-[11px] font-semibold text-amber-200/80 tracking-wide">Loading preview…</span>
                      </div>
                    ) : null}

                    <video
                      ref={heroVideoRef}
                      key={`hero_fg_${activeBanner.id}`}
                      src={heroVideoSrc}
                      poster={instantPoster || undefined}
                      autoPlay={networkProfile.allowAutoPlay}
                      muted
                      loop
                      playsInline
                      preload="metadata"
                      onLoadedData={(e) => {
                        setReadyHeroIds((prev) => ({ ...prev, [activeBanner.id]: true }));
                        captureHeroFramePoster(activeBanner.id, e.currentTarget);
                        if (networkProfile.allowAutoPlay && mediaPlaybackCoordinator.requestPlay('home_hero_banner')) {
                          e.currentTarget.play().catch(() => {});
                        }
                      }}
                      onPlay={() => mediaPlaybackCoordinator.requestPlay('home_hero_banner')}
                      onPause={() => mediaPlaybackCoordinator.releasePlay('home_hero_banner')}
                      onError={(e) => {
                        const errCode = e.currentTarget.error?.code ?? 0;
                        if (errCode === 1) return;
                        // Fallback cleanly if cached blob ObjectURL was evicted/invalidated
                        if (heroVideoSrc.startsWith('blob:') && bannerHdUrls[activeBanner.id]) {
                          setBannerHdUrls((prev) => {
                            const next = { ...prev };
                            delete next[activeBanner.id];
                            return next;
                          });
                          return;
                        }
                        // Fallback cleanly to original video URL if derived 480p rendition is unavailable
                        if (use480Preview && heroVideoSrc === derivedStream480Url) {
                          setHero480FallbackIds((prev) => ({ ...prev, [activeBanner.id]: true }));
                          return;
                        }
                        // Retry once on transient network error before reporting MEDIA_PLAYBACK_FAILURE
                        const attempts = heroRetryCountRef.current[activeBanner.id] || 0;
                        if (errCode === 2 && attempts < 1 && primaryMediaUrl && !primaryMediaUrl.startsWith('data:')) {
                          heroRetryCountRef.current[activeBanner.id] = attempts + 1;
                          const sep = primaryMediaUrl.includes('?') ? '&' : '?';
                          const retryUrl = `${primaryMediaUrl}${sep}retry=${attempts + 1}`;
                          setTimeout(() => {
                            setHeroRetryUrls((prev) => ({ ...prev, [activeBanner.id]: retryUrl }));
                          }, 350);
                          return;
                        }
                        reportHtmlVideoError({
                          videoEl: e.currentTarget,
                          contextLabel: `Hero banner video failed to load (${activeBanner.id})`,
                          templateId: activeBanner.targetTemplateId || activeBanner.id,
                          errorStage: 'hero_banner_video',
                          endpoint: heroVideoSrc
                        });
                      }}
                      style={cropStyle}
                      className="relative z-10 w-full h-full object-cover object-center"
                    />
                  </div>
                ) : (
                  <div className="relative w-full h-full overflow-hidden flex items-center justify-center bg-[#181522]">
                    {!isReady && (
                      <div className="absolute inset-0 z-[2] bg-gradient-to-br from-[#231e31] via-[#191624] to-[#13111c] animate-pulse flex flex-col items-center justify-center gap-2 pointer-events-none">
                        <div className="w-8 h-8 border-2 border-amber-400/25 border-t-amber-400 rounded-full animate-spin" />
                        <span className="text-[11px] font-semibold text-amber-200/80 tracking-wide">Loading preview…</span>
                      </div>
                    )}
                    <img
                      src={heroImageSrc}
                      alt={activeBanner.title}
                      fetchPriority="high"
                      decoding="async"
                      style={cropStyle}
                      onLoad={() => {
                        setReadyHeroIds((prev) => ({ ...prev, [activeBanner.id]: true }));
                      }}
                      className="relative z-10 w-full h-full object-cover object-center"
                    />
                  </div>
                );
              })()}

              {/* Floating PRO Badge with Video Play Icon (Top Right) */}
              <div className="absolute top-4 right-4 z-20 flex items-center gap-1.5 px-3 py-1 rounded-full bg-gradient-to-r from-[#ff9f00] to-[#ea580c] text-black text-xs font-black shadow-[0_0_20px_rgba(255,159,0,0.5)]">
                <Play className="w-3 h-3 fill-black text-black" />
                <span>{activeBanner.badge}</span>
              </div>

              {/* Banner Text Overlays (Clean text shadow only — zero dark background shadow over Hero Banner media) */}
              <div className="absolute bottom-5 inset-x-5 z-20 max-w-[280px] sm:max-w-md space-y-1">
                <h2 className="text-[28px] sm:text-[32px] font-black text-white leading-tight font-display tracking-tight drop-shadow-[0_2px_10px_rgba(0,0,0,0.92)]">
                  <span className="text-[#ffb703]">{activeBanner.title}</span>
                  <br />
                  <span className="text-white text-[20px] sm:text-2xl font-extrabold">
                    {activeBanner.highlightText}
                  </span>
                </h2>

                <p className="text-[11px] sm:text-xs text-stone-100 font-medium line-clamp-1 drop-shadow-[0_1px_6px_rgba(0,0,0,0.92)]">
                  {activeBanner.subtitle}
                </p>
              </div>
            </motion.div>
          </AnimatePresence>

          {/* Previous / Next Subtle Manual Controls (when 2+ banners exist) */}
          {banners.length > 1 && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  prevBanner();
                }}
                aria-label="Previous banner"
                className="hidden sm:flex absolute left-2.5 top-1/2 -translate-y-1/2 z-30 w-8 h-8 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md border border-white/15 items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  nextBanner();
                }}
                aria-label="Next banner"
                className="hidden sm:flex absolute right-2.5 top-1/2 -translate-y-1/2 z-30 w-8 h-8 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md border border-white/15 items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}

          {/* Carousel Pagination Dots (Center Bottom) */}
          <div className="absolute bottom-2.5 inset-x-0 z-30 flex items-center justify-center gap-1.5">
            {banners.map((banner, idx) => (
              <button
                key={banner.id || idx}
                onClick={(e) => {
                  e.stopPropagation();
                  setSwipeDirection(idx >= currentBannerIndex ? 1 : -1);
                  setCurrentBannerIndex(idx);
                  resetTimer();
                }}
                className={`transition-all duration-300 rounded-full cursor-pointer ${
                  currentBannerIndex === idx
                    ? 'w-6 h-1.5 bg-[#ff9f00] shadow-[0_0_8px_rgba(255,159,0,0.8)]'
                    : 'w-1.5 h-1.5 bg-white/40 hover:bg-white/70'
                }`}
                aria-label={`Go to slide ${idx + 1}`}
              />
            ))}
          </div>
        </div>
        ) : null}
      </section>

      {/* 3. COMPACT 1-ROW QUICK ACTION BAR (Create Own, Photo, Video, Trending) */}
      <section className="px-3 lg:px-0 pt-1 pb-0.5 max-w-4xl lg:max-w-none mx-auto lg:mx-0 w-full lg:col-span-5 lg:order-4">
        <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => openFaceSwapModal('upload', null)}
            className="min-h-[56px] sm:min-h-[56px] px-0.5 sm:px-2.5 py-2 rounded-xl bg-[#1b150d]/90 hover:bg-[#241b10] border border-[#d4af37]/45 hover:border-[#f5d77f]/75 text-[#f5d77f] text-[11px] sm:text-xs font-black tracking-tight flex flex-col items-center justify-center gap-1 whitespace-nowrap overflow-hidden transition-all active:scale-95 cursor-pointer shadow-sm"
          >
            <Wand2 className="w-5 h-5 shrink-0 text-[#f5d77f]" />
            <span>CREATE OWN</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterType('photo');
              setSelectedCategory('All');
              setSelectedCategories([]);
              setActiveTab('templates');
            }}
            className="min-h-[56px] sm:min-h-[56px] px-0.5 sm:px-2.5 py-2 rounded-xl bg-gradient-to-b from-[#2b2211] to-[#16120b] border border-[#d4af37]/40 hover:border-[#f5d77f]/70 shadow-[0_3px_10px_-3px_rgba(212,175,55,0.35),inset_0_1px_0_rgba(245,215,127,0.2)] text-[#fbe7a1] text-[11px] sm:text-xs font-black tracking-tight flex flex-col items-center justify-center gap-1 whitespace-nowrap overflow-hidden transition-all active:scale-95 cursor-pointer"
          >
            <ImageIcon className="w-5 h-5 shrink-0 text-amber-300" />
            <span>PHOTO</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterType('video');
              setSelectedCategory('All');
              setSelectedCategories([]);
              setActiveTab('templates');
            }}
            className="min-h-[56px] sm:min-h-[56px] px-0.5 sm:px-2.5 py-2 rounded-xl bg-gradient-to-b from-[#2b2211] to-[#16120b] border border-[#d4af37]/40 hover:border-[#f5d77f]/70 shadow-[0_3px_10px_-3px_rgba(212,175,55,0.35),inset_0_1px_0_rgba(245,215,127,0.2)] text-[#fbe7a1] text-[11px] sm:text-xs font-black tracking-tight flex flex-col items-center justify-center gap-1 whitespace-nowrap overflow-hidden transition-all active:scale-95 cursor-pointer"
          >
            <Video className="w-5 h-5 shrink-0 text-amber-300" />
            <span>VIDEO</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFilterType('all');
              setSelectedCategory('Trending');
              setActiveTab('templates');
            }}
            className="min-h-[56px] sm:min-h-[56px] px-0.5 sm:px-2.5 py-2 rounded-xl bg-gradient-to-b from-[#2b2211] to-[#16120b] border border-[#d4af37]/40 hover:border-[#f5d77f]/70 shadow-[0_3px_10px_-3px_rgba(212,175,55,0.35),inset_0_1px_0_rgba(245,215,127,0.2)] text-[#fbe7a1] text-[11px] sm:text-xs font-black tracking-tight flex flex-col items-center justify-center gap-1 whitespace-nowrap overflow-hidden transition-all active:scale-95 cursor-pointer"
          >
            <Flame className="w-5 h-5 shrink-0 text-[#ff9f00]" />
            <span>TRENDING</span>
          </button>
        </div>
      </section>

      {/* 4. OVERLAPPING SEARCH BAR WITH SLIDER FILTER */}
      <section className="px-3 lg:px-0 pt-1 pb-0.5 max-w-4xl lg:max-w-none mx-auto lg:mx-0 w-full lg:col-span-7 lg:order-5">
        <div className={`relative flex items-center rounded-2xl ${NEON_VIOLET_PANEL_SURFACE} luxury-input-focus p-1 focus-within:border-[#f5d77f]/70 focus-within:shadow-[0_0_0_3px_rgba(212,175,55,0.16),0_0_20px_-4px_rgba(245,215,127,0.36)]`}>
          {/* Amber Magnifying Glass */}
          <div className="w-8 h-8 rounded-xl bg-gradient-to-r from-[#ff9f00] to-[#ea580c] flex items-center justify-center ml-1 text-black shadow-md shrink-0">
            <Search className="w-4 h-4 stroke-[3]" />
          </div>

          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search templates, effects..."
            className="w-full bg-transparent px-3 py-1.5 text-xs sm:text-sm text-white placeholder-stone-400 focus:outline-none"
          />

          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="px-2 text-stone-400 hover:text-white text-xs cursor-pointer"
            >
              Clear
            </button>
          )}

          {/* Sliders Filter Button */}
          <button
            type="button"
            onClick={() => {
              if (hasMultipleHomeFormats) {
                setFilterType(
                  filterType === 'all'
                    ? 'video'
                    : filterType === 'video'
                    ? 'photo'
                    : 'all'
                );
              } else {
                setActiveTab('templates');
              }
            }}
            className={`p-2 rounded-xl transition-colors cursor-pointer mr-1 ${
              filterType !== 'all'
                ? 'text-[#ff9f00] bg-amber-500/15'
                : 'text-stone-300 hover:text-[#ff9f00] hover:bg-white/5'
            }`}
            title={hasMultipleHomeFormats ? `Filter: ${filterType}` : 'Open Template Gallery Filters'}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* 5. QUICK PILL TAGS UNDER SEARCH BAR (Only Active Categories when 2+ exist) */}
      {sortedCategories.length > 1 && (
        <section className="px-3 lg:px-0 pt-1 pb-0.5 max-w-4xl lg:max-w-none mx-auto lg:mx-0 w-full lg:col-span-12 lg:order-6">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-[9px] -my-[8px]">
            {sortedCategories.map((cat) => {
              const isSelected = cat === 'All' ? selectedCategories.length === 0 : selectedCategories.includes(cat);
              return (
                <button
                  key={cat}
                  onClick={() => {
                    if (cat === 'All') {
                      setSelectedCategory('All');
                      setSelectedCategories([]);
                    } else {
                      const exists = selectedCategories.includes(cat);
                      const updated = exists
                        ? selectedCategories.filter((c) => c !== cat)
                        : [...selectedCategories, cat];
                      setSelectedCategories(updated);
                      setSelectedCategory(
                        updated.length === 1 ? updated[0] : (updated.length === 0 ? 'All' : updated.join(', '))
                      );
                    }
                  }}
                  className={`hit-44 px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-all shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-gradient-to-r from-[#ff9f00] to-[#ea580c] text-black font-bold shadow-[0_0_12px_rgba(255,159,0,0.35)]'
                      : `${NEON_VIOLET_OPTION_SURFACE} text-stone-200 hover:text-white`
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* CLS: while the catalogue has not arrived yet, reserve the pill row's height so the cards below do not jump down when categories appear */}
      {sortedCategories.length <= 1 && templates.length === 0 && !pillRowKnownEmpty && (
        <section
          aria-hidden="true"
          className="h-[34px] px-3 lg:px-0 pt-1 pb-0.5 w-full lg:col-span-12 lg:order-6"
        />
      )}

      {/* PRIORITY 1: TOP FEATURED FACE SWAP VIDEO */}
      <div className="px-2 sm:px-3 lg:px-0 pt-1 lg:pt-0 lg:col-span-7 lg:order-2">
        <FaceSwapFeaturedCard />
      </div>

      {/* SEPARATE AI AVATAR CTA (Respects AI_AVATAR_ENABLED kill switch; never alters Try FaceSwap or Home previews) */}
      <div className="px-2 sm:px-3 lg:px-0 pt-1.5 lg:pt-0 lg:col-span-7 lg:order-3">
        <AvatarPromoBanner
          gateEnabled={aiAvatarGate.enabled}
          canPreview={aiAvatarGate.enabled || Boolean(isAdmin && serverAdminVerified) || import.meta.env.DEV}
          onOpen={openAvatarStudio}
        />
      </div>
      </div>

      {/* PRIORITY 1.5: DYNAMIC FACE SWAP SCENE GALLERY */}
      <div className="px-2 sm:px-3 pt-1.5">
        <FaceSwapSceneGallery />
      </div>

      {/* 6. DENSE TEMPLATE SECTIONS & HORIZONTAL RAILS (Dynamic Data-Driven System) */}
      <div className="max-w-4xl md:max-w-7xl mx-auto px-3 md:px-6 lg:px-8 space-y-4 mt-2 lg:mt-4">
        {searchQuery.trim() ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-white">
                Search Results ({searchResults.length})
              </h3>
            </div>
            {searchResults.length === 0 ? (
              <div className="text-center py-12 text-stone-400 text-sm">
                No templates found matching "{searchQuery}". Try another keyword or browse categories below.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 lg:gap-4">
                {searchResults.map((tpl) => (
                  <TemplateCard key={tpl.id} template={tpl} size="compact" fillGrid />
                ))}
              </div>
            )}
          </div>
        ) : (
          sortedCategories
            .filter((category) => selectedCategories.length === 0 || selectedCategories.includes(category))
            .map((category) => {
              const catTemplates = activeTemplates.filter(
                (t) => (t.category || 'Trending') === category
              );
              if (catTemplates.length === 0) return null;

            return (
              <div key={category} className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-0.5 text-[#10b981] font-mono text-sm font-black tracking-tighter">
                      <span className="w-1 h-3.5 rounded-full bg-[#10b981]" />
                      <span className="w-1 h-3.5 rounded-full bg-[#10b981]" />
                    </span>
                    <h3 className="text-[18px] sm:text-xl font-extrabold font-display text-white tracking-tight">
                      {category}
                    </h3>
                  </div>
                  <button
                    onClick={() => {
                      setSelectedCategory(category);
                      setActiveTab('templates');
                    }}
                    className="text-xs font-bold text-[#ff9f00] hover:text-[#fbbf24] transition-colors flex items-center gap-0.5 cursor-pointer"
                  >
                    <span>View All</span>
                    <ChevronRight className="w-3.5 h-3.5 stroke-[2.5]" />
                  </button>
                </div>

                <div className="flex gap-2.5 sm:gap-3 overflow-x-auto no-scrollbar pb-2 pt-0.5 -mx-3.5 px-3.5 md:grid md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 md:gap-3.5 lg:gap-4 md:overflow-visible md:mx-0 md:px-0">
                  {catTemplates.slice(0, 8).map((tpl) => (
                    <TemplateCard key={tpl.id} template={tpl} size="compact" fillGrid />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* FULLSCREEN / RESPONSIVE HERO BANNER VIDEO MODAL */}
      <AnimatePresence>
        {fullVideoBanner && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/95 backdrop-blur-2xl flex flex-col justify-between"
            onClick={closeFullVideoPlayer}
          >
            {/* Header Bar */}
            <div
              className="flex items-center justify-between px-4 py-3 bg-gradient-to-b from-black/80 to-transparent z-20 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={closeFullVideoPlayer}
                className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-all cursor-pointer"
                aria-label="Back to carousel"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              <div className="flex flex-col items-center max-w-[200px] truncate text-center">
                <span className="text-xs font-bold text-white truncate">{fullVideoBanner.title}</span>
                <span className="text-[10px] text-amber-300 font-semibold">{fullVideoBanner.badge || 'PRO REEL'}</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (fullVideoRef.current) {
                      fullVideoRef.current.muted = !isFullVideoMuted;
                      setIsFullVideoMuted(!isFullVideoMuted);
                    }
                  }}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer"
                  title={isFullVideoMuted ? 'Unmute' : 'Mute'}
                >
                  {isFullVideoMuted ? <VolumeX className="w-4 h-4 text-amber-300" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
                </button>
                <button
                  type="button"
                  onClick={closeFullVideoPlayer}
                  className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Main Media Viewport (Full original native aspect ratio without any crop) */}
            <div
              className="relative flex-1 flex items-center justify-center overflow-hidden p-2"
              onClick={(e) => e.stopPropagation()}
            >
              {Boolean(
                fullVideoBanner.mediaType === 'video' ||
                fullVideoBanner.videoUrl ||
                fullVideoBanner.image?.endsWith('.mp4') ||
                fullVideoBanner.image?.endsWith('.webm') ||
                fullVideoBanner.image?.startsWith('data:video/')
              ) ? (
                <>
                  <video
                    ref={fullVideoRef}
                    src={bannerHdUrls[fullVideoBanner.id] || fullVideoBanner.videoUrl || fullVideoBanner.image}
                    poster={heroPosters[fullVideoBanner.id] || (!isVideoMedia(fullVideoBanner.coverMedia) ? fullVideoBanner.coverMedia : undefined)}
                    autoPlay
                    playsInline
                    loop
                    preload="metadata"
                    muted={isFullVideoMuted}
                    onPlay={() => mediaPlaybackCoordinator.requestPlay('modal:hero_fullscreen')}
                    onPause={() => mediaPlaybackCoordinator.releasePlay('modal:hero_fullscreen')}
                    onError={(e) => {
                      const activeFullSrc = bannerHdUrls[fullVideoBanner.id] || fullVideoBanner.videoUrl || fullVideoBanner.image;
                      if (e.currentTarget.error?.code === 1) return;
                      if (activeFullSrc?.startsWith('blob:') && bannerHdUrls[fullVideoBanner.id]) {
                        setBannerHdUrls((prev) => {
                          const next = { ...prev };
                          delete next[fullVideoBanner.id];
                          return next;
                        });
                        return;
                      }
                      reportHtmlVideoError({
                        videoEl: e.currentTarget,
                        contextLabel: `Fullscreen hero banner playback failed (${fullVideoBanner.id})`,
                        templateId: fullVideoBanner.targetTemplateId || fullVideoBanner.id,
                        errorStage: 'hero_fullscreen_video',
                        endpoint: activeFullSrc
                      });
                    }}
                    onTimeUpdate={() => {
                      if (fullVideoRef.current) {
                        setVideoCurrentTime(fullVideoRef.current.currentTime);
                        setVideoDuration(fullVideoRef.current.duration || 0);
                      }
                    }}
                    onLoadedMetadata={() => {
                      if (fullVideoRef.current) {
                        setVideoDuration(fullVideoRef.current.duration || 0);
                      }
                    }}
                    onClick={() => {
                      if (!fullVideoRef.current) return;
                      if (fullVideoRef.current.paused) {
                        fullVideoRef.current.play().catch(() => {});
                        setIsPlayingFullVideo(true);
                      } else {
                        fullVideoRef.current.pause();
                        setIsPlayingFullVideo(false);
                      }
                    }}
                    className="max-h-full max-w-full object-contain rounded-2xl shadow-2xl cursor-pointer"
                  />

                  {/* Center Play/Pause Overlay Indicator when paused */}
                  {!isPlayingFullVideo && (
                    <div
                      onClick={() => {
                        if (fullVideoRef.current) {
                          fullVideoRef.current.play().catch(() => {});
                          setIsPlayingFullVideo(true);
                        }
                      }}
                      className="absolute inset-0 flex items-center justify-center bg-black/40 cursor-pointer"
                    >
                      <div className="w-16 h-16 rounded-full bg-white/20 backdrop-blur-md flex items-center justify-center text-white border border-white/30 shadow-2xl">
                        <Play className="w-8 h-8 fill-white ml-1" />
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <img
                  src={bannerHdUrls[fullVideoBanner.id] || fullVideoBanner.image}
                  alt={fullVideoBanner.title}
                  className="max-h-full max-w-full object-contain rounded-2xl shadow-2xl"
                />
              )}
            </div>

            {/* Bottom Controls Bar (Play/Pause, Scrubber, Time, CTA) */}
            <div
              className="p-4 bg-gradient-to-t from-black via-black/90 to-transparent z-20 space-y-3 shrink-0 max-w-lg mx-auto w-full"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Scrubber & Time (Only for Videos) */}
              {Boolean(
                fullVideoBanner.mediaType === 'video' ||
                fullVideoBanner.videoUrl ||
                fullVideoBanner.image?.endsWith('.mp4') ||
                fullVideoBanner.image?.endsWith('.webm') ||
                fullVideoBanner.image?.startsWith('data:video/')
              ) && (
                <div className="space-y-1">
                  <input
                    type="range"
                    min={0}
                    max={videoDuration || 100}
                    step={0.1}
                    value={videoCurrentTime}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      setVideoCurrentTime(val);
                      if (fullVideoRef.current) {
                        fullVideoRef.current.currentTime = val;
                      }
                    }}
                    className="w-full accent-[#ff9f00] cursor-pointer h-1.5 bg-white/20 rounded-lg"
                  />
                  <div className="flex items-center justify-between text-[11px] text-stone-400 font-mono">
                    <span>{formatTime(videoCurrentTime)}</span>
                    <span className="text-[10px] text-stone-500 font-sans">{isFullVideoMuted ? 'Muted Preview' : 'Audio On'}</span>
                    <span>{formatTime(videoDuration)}</span>
                  </div>
                </div>
              )}

              {/* Control Actions */}
              <div className="flex items-center justify-between gap-3">
                {Boolean(
                  fullVideoBanner.mediaType === 'video' ||
                  fullVideoBanner.videoUrl ||
                  fullVideoBanner.image?.endsWith('.mp4') ||
                  fullVideoBanner.image?.endsWith('.webm') ||
                  fullVideoBanner.image?.startsWith('data:video/')
                ) && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        if (!fullVideoRef.current) return;
                        if (fullVideoRef.current.paused) {
                          fullVideoRef.current.play().catch(() => {});
                          setIsPlayingFullVideo(true);
                        } else {
                          fullVideoRef.current.pause();
                          setIsPlayingFullVideo(false);
                        }
                      }}
                      className="p-3 rounded-2xl bg-white/10 hover:bg-white/20 text-white transition-all cursor-pointer"
                      title={isPlayingFullVideo ? 'Pause' : 'Play'}
                    >
                      {isPlayingFullVideo ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white ml-0.5" />}
                    </button>
                  </div>
                )}

                {/* Conditional CTA: SHOWCASE_ONLY vs LINKED_TEMPLATE */}
                {(() => {
                  const isShowcaseOnly = fullVideoBanner.type === 'SHOWCASE_ONLY';
                  const targetId = fullVideoBanner.linkedTemplateId || fullVideoBanner.targetTemplateId;
                  const targetTpl = targetId
                    ? templates.find((t) => t.id === targetId && t.isActive !== false && (t as any).status !== 'draft')
                    : null;

                  if (isShowcaseOnly || !targetTpl) {
                    return (
                      <div className="flex-1 py-3 px-4 rounded-2xl bg-white/5 border border-white/10 text-stone-300 text-xs font-bold text-center flex items-center justify-center gap-2">
                        <Sparkles className="w-4 h-4 text-amber-400" />
                        <span>Showcase Media • High-Fidelity AI Showcase</span>
                      </div>
                    );
                  }

                  return (
                    <button
                      type="button"
                      onClick={() => {
                        closeFullVideoPlayer();
                        setSelectedTemplate(targetTpl);
                      }}
                      className="flex-1 py-3 px-5 rounded-2xl bg-gradient-to-r from-[#ff9f00] to-[#ea580c] text-black text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-amber-500/25 hover:brightness-110 active:scale-95 transition-all cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 fill-black" />
                      <span>Use This Template</span>
                    </button>
                  );
                })()}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
