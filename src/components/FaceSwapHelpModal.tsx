import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Video,
  Camera,
  Sparkles,
  ShieldCheck,
  Play,
  HelpCircle,
  BookOpen,
  Wand2
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { TutorialPlacementId, TutorialVideoItem } from '../types';
import {
  AdaptiveQualityTier,
  NetworkPlaybackProfile,
  evaluateAdaptiveQualityDecision,
  getNetworkPlaybackProfile,
  reportHtmlVideoError,
  resolveAdaptiveVideoSources,
  subscribeNetworkProfileChange
} from '../services/media/mediaPlaybackManager';

export type TutorialPlaybackStage = 'hls' | '720p' | '480p' | 'legacy';

/**
 * Tutorial startup policy:
 * - Always start at 480p on weak ('conserve'), 'standard', or unknown (!hasNetworkSignal) networks.
 * - Start at 720p only when a real network signal confirms a fast, non-constrained connection.
 */
export function resolveTutorialInitialTier(network: NetworkPlaybackProfile): AdaptiveQualityTier {
  // getNetworkPlaybackProfile() only assigns tier === 'high' when a real fast-4g signal is present;
  // unknown (!signal -> 'standard'), weak ('conserve'), and save-data connections all start at 480p.
  if (
    network.tier === 'high' &&
    !network.saveData &&
    !network.isSlowNetwork &&
    !network.isLowEndDevice
  ) {
    return '720p';
  }
  return '480p';
}

function detectNativeHlsSupport(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const probe = document.createElement('video');
    return Boolean(
      probe.canPlayType('application/vnd.apple.mpegurl') ||
      probe.canPlayType('application/x-mpegURL')
    );
  } catch {
    return false;
  }
}

function getBufferedAheadSeconds(el: HTMLVideoElement): number {
  try {
    const ct = el.currentTime;
    for (let i = 0; i < el.buffered.length; i++) {
      const start = el.buffered.start(i);
      const end = el.buffered.end(i);
      if (ct >= start - 0.25 && ct <= end + 0.25) {
        return Math.max(0, end - ct);
      }
    }
  } catch {}
  return 0;
}

interface AdaptiveTutorialVideoPlayerProps {
  video: TutorialVideoItem;
  isHi: boolean;
}

/**
 * Dedicated tap-to-play adaptive player for Help / How Do Work tutorials.
 * Reuses `mediaPlaybackManager` adaptive rules while preserving native controls, fullscreen,
 * mute, playback position, aspect ratio (`object-contain`), and zero background playback.
 */
export const AdaptiveTutorialVideoPlayer: React.FC<AdaptiveTutorialVideoPlayerProps> = ({
  video,
  isHi
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pendingRestoreRef = useRef<{
    currentTime: number;
    muted: boolean;
    volume: number;
    playbackRate: number;
    wasPlaying: boolean;
  } | null>(null);
  const stallStartedAtRef = useRef<number | null>(null);
  const stallTimestampsRef = useRef<number[]>([]);
  const cleanPlayAccumRef = useRef<number>(0);
  const lastHealthTickMsRef = useRef<number>(0);
  const lastSwitchAtMsRef = useRef<number>(0);

  const [networkProfile, setNetworkProfile] = useState<NetworkPlaybackProfile>(() =>
    getNetworkPlaybackProfile()
  );
  useEffect(() => subscribeNetworkProfileChange(setNetworkProfile), []);

  const canPlayHls = useMemo(() => detectNativeHlsSupport(), []);
  const legacyUrl = useMemo(
    () => String(video.videoUrl || video.originalUrl || '').trim(),
    [video.videoUrl, video.originalUrl]
  );
  const sources = useMemo(
    () =>
      resolveAdaptiveVideoSources({
        sourceUrl: video.originalUrl || video.videoUrl,
        preview480Url: video.preview480Url,
        playbackMasterUrl: video.playback720Url || video.playbackMasterUrl,
        hlsManifestUrl: video.hlsManifestUrl,
        posterWebpUrl: video.posterWebpUrl
      }),
    [
      video.originalUrl,
      video.videoUrl,
      video.preview480Url,
      video.playback720Url,
      video.playbackMasterUrl,
      video.hlsManifestUrl,
      video.posterWebpUrl
    ]
  );

  const adaptiveEligible =
    video.optimizationStatus !== 'failed' &&
    sources.isAdaptiveAvailable;

  const [activeTier, setActiveTier] = useState<AdaptiveQualityTier>(() =>
    resolveTutorialInitialTier(getNetworkPlaybackProfile())
  );
  const [stage, setStage] = useState<TutorialPlaybackStage>(() => {
    if (!adaptiveEligible) return 'legacy';
    const initialTier = resolveTutorialInitialTier(getNetworkPlaybackProfile());
    if (initialTier === '720p') {
      if (canPlayHls && sources.hlsManifestUrl) return 'hls';
      if (sources.stream720Url) return '720p';
    }
    return sources.stream480Url ? '480p' : 'legacy';
  });
  const [hlsFailed, setHlsFailed] = useState(false);
  const [mp4720Failed, setMp4720Failed] = useState(false);
  const [mp4480Failed, setMp4480Failed] = useState(false);

  // Reset state whenever the user selects a different tutorial clip
  useEffect(() => {
    pendingRestoreRef.current = null;
    stallStartedAtRef.current = null;
    stallTimestampsRef.current = [];
    cleanPlayAccumRef.current = 0;
    lastHealthTickMsRef.current = 0;
    lastSwitchAtMsRef.current = 0;
    setHlsFailed(false);
    setMp4720Failed(false);
    setMp4480Failed(false);
    const initialTier = resolveTutorialInitialTier(getNetworkPlaybackProfile());
    setActiveTier(initialTier);
    if (!adaptiveEligible) {
      setStage('legacy');
      return;
    }
    if (initialTier === '720p') {
      if (canPlayHls && sources.hlsManifestUrl) {
        setStage('hls');
        return;
      }
      if (sources.stream720Url) {
        setStage('720p');
        return;
      }
    }
    setStage(sources.stream480Url ? '480p' : 'legacy');
  }, [video.id, adaptiveEligible, canPlayHls, sources.hlsManifestUrl, sources.stream720Url, sources.stream480Url]);

  const activeSrc = useMemo(() => {
    if (stage === 'hls' && sources.hlsManifestUrl && canPlayHls && !hlsFailed) {
      return sources.hlsManifestUrl;
    }
    if (stage === '720p' && sources.stream720Url && !mp4720Failed) {
      return sources.stream720Url;
    }
    if (stage === '480p' && sources.stream480Url && !mp4480Failed) {
      return sources.stream480Url;
    }
    return legacyUrl;
  }, [stage, sources, canPlayHls, hlsFailed, mp4720Failed, mp4480Failed, legacyUrl]);

  const switchStagePreservingPlayback = useCallback(
    (nextStage: TutorialPlaybackStage, nextTier: AdaptiveQualityTier) => {
      const el = videoRef.current;
      if (el) {
        pendingRestoreRef.current = {
          currentTime: Number.isFinite(el.currentTime) ? el.currentTime : 0,
          muted: el.muted,
          volume: el.volume,
          playbackRate: el.playbackRate,
          wasPlaying: !el.paused && !el.ended
        };
      }
      lastSwitchAtMsRef.current = Date.now();
      cleanPlayAccumRef.current = 0;
      stallStartedAtRef.current = null;
      setActiveTier(nextTier);
      setStage(nextStage);
    },
    []
  );

  // React to live network drops while watching (downgrade 720p/HLS -> 480p on slow/saveData)
  useEffect(() => {
    if (!adaptiveEligible) return;
    if (
      activeTier === '720p' &&
      (stage === 'hls' || stage === '720p') &&
      !mp4480Failed &&
      (networkProfile.saveData || networkProfile.isSlowNetwork)
    ) {
      switchStagePreservingPlayback('480p', '480p');
    }
  }, [adaptiveEligible, activeTier, stage, mp4480Failed, networkProfile.saveData, networkProfile.isSlowNetwork, switchStagePreservingPlayback]);

  // Periodic adaptive health check (only runs while playing; never initiates playback)
  useEffect(() => {
    if (!adaptiveEligible) return;
    const timer = window.setInterval(() => {
      const el = videoRef.current;
      if (!el || el.paused || el.ended) return;
      const nowMs = Date.now();
      if (lastHealthTickMsRef.current > 0) {
        const dtSec = Math.min(5, Math.max(0, (nowMs - lastHealthTickMsRef.current) / 1000));
        if (stallStartedAtRef.current === null) {
          cleanPlayAccumRef.current += dtSec;
        }
      }
      lastHealthTickMsRef.current = nowMs;

      // Keep only stalls in the last 30s window
      stallTimestampsRef.current = stallTimestampsRef.current.filter((t) => nowMs - t <= 30_000);
      const currentStallMs = stallStartedAtRef.current !== null ? Math.max(0, nowMs - stallStartedAtRef.current) : 0;
      const bufferedAheadSeconds = getBufferedAheadSeconds(el);

      const decision = evaluateAdaptiveQualityDecision({
        mode: 'auto',
        currentTier: activeTier,
        bufferedAheadSeconds,
        stallCountInWindow: stallTimestampsRef.current.length,
        currentStallMs,
        cleanPlaySeconds: cleanPlayAccumRef.current,
        network: networkProfile,
        lastSwitchAtMs: lastSwitchAtMsRef.current,
        nowMs
      });

      if (!decision.switched) return;

      if (decision.nextTier === '720p') {
        if (canPlayHls && sources.hlsManifestUrl && !hlsFailed) {
          switchStagePreservingPlayback('hls', '720p');
        } else if (sources.stream720Url && !mp4720Failed) {
          switchStagePreservingPlayback('720p', '720p');
        }
      } else if (decision.nextTier === '480p' && sources.stream480Url && !mp4480Failed) {
        switchStagePreservingPlayback('480p', '480p');
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [
    adaptiveEligible,
    activeTier,
    canPlayHls,
    hlsFailed,
    mp4720Failed,
    mp4480Failed,
    networkProfile,
    sources.hlsManifestUrl,
    sources.stream720Url,
    sources.stream480Url,
    switchStagePreservingPlayback
  ]);

  const handleLoadedMetadata = () => {
    const el = videoRef.current;
    const restore = pendingRestoreRef.current;
    if (!el || !restore) return;
    pendingRestoreRef.current = null;
    try {
      el.muted = restore.muted;
      el.volume = restore.volume;
      el.playbackRate = restore.playbackRate;
      if (restore.currentTime > 0 && Number.isFinite(el.duration) && restore.currentTime < el.duration) {
        el.currentTime = restore.currentTime;
      } else if (restore.currentTime > 0) {
        el.currentTime = restore.currentTime;
      }
      if (restore.wasPlaying) {
        el.play().catch(() => {});
      }
    } catch {}
  };

  const handleWaiting = () => {
    const nowMs = Date.now();
    if (stallStartedAtRef.current === null) {
      stallStartedAtRef.current = nowMs;
      stallTimestampsRef.current.push(nowMs);
    }
    cleanPlayAccumRef.current = 0;
  };

  const handlePlaying = () => {
    stallStartedAtRef.current = null;
    lastHealthTickMsRef.current = Date.now();
  };

  const handleError = () => {
    const el = videoRef.current;
    if (stage === 'hls') {
      setHlsFailed(true);
      if (sources.stream720Url && !mp4720Failed) {
        switchStagePreservingPlayback('720p', '720p');
        return;
      }
      if (sources.stream480Url && !mp4480Failed) {
        switchStagePreservingPlayback('480p', '480p');
        return;
      }
      switchStagePreservingPlayback('legacy', activeTier);
      return;
    }
    if (stage === '720p') {
      setMp4720Failed(true);
      if (sources.stream480Url && !mp4480Failed) {
        switchStagePreservingPlayback('480p', '480p');
        return;
      }
      switchStagePreservingPlayback('legacy', activeTier);
      return;
    }
    if (stage === '480p') {
      setMp4480Failed(true);
      if (legacyUrl && legacyUrl !== activeSrc) {
        switchStagePreservingPlayback('legacy', '480p');
        return;
      }
    }
    reportHtmlVideoError({
      videoEl: el,
      contextLabel: `tutorial_help_modal_${video.placement}_${video.id}`,
      errorStage: `tutorial_player_${stage}`,
      endpoint: activeSrc
    });
  };

  const posterUrl =
    video.optimizationStatus !== 'failed'
      ? (video.posterWebpUrl || sources.posterWebpUrl || undefined)
      : undefined;

  const badgeLabel =
    stage === 'hls'
      ? 'HLS'
      : stage === '720p'
        ? '720p'
        : stage === '480p'
          ? '480p'
          : (isHi ? 'ओरिजिनल' : 'Original');

  return (
    <>
      <video
        ref={videoRef}
        key={`${video.id}_${stage}`}
        src={activeSrc}
        poster={posterUrl}
        controls
        playsInline
        preload="metadata"
        onLoadedMetadata={handleLoadedMetadata}
        onWaiting={handleWaiting}
        onStalled={handleWaiting}
        onPlaying={handlePlaying}
        onError={handleError}
        className="w-full h-full object-contain"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-2 right-2 px-2 py-0.5 rounded-md bg-black/65 border border-white/15 text-[10px] font-mono text-stone-200 backdrop-blur-sm"
      >
        {badgeLabel}
      </span>
    </>
  );
};

interface PlacementGuideCopy {
  titleEn: string;
  titleHi: string;
  subtitleEn: string;
  subtitleHi: string;
  stepsHi: string[];
  stepsEn: string[];
}

const PLACEMENT_GUIDE_COPY: Record<TutorialPlacementId, PlacementGuideCopy> = {
  photo_generation: {
    titleEn: 'AI Photo Generation & Editing Guide',
    titleHi: 'AI फोटो जनरेशन और एडिटिंग गाइड',
    subtitleEn: 'Clean steps for sharp, realistic photo results',
    subtitleHi: 'साफ़ और असली जैसे AI फोटो बनाने के आसान कदम',
    stepsHi: [
      'सामने से साफ रोशनी वाली अपनी पोर्ट्रेट फोटो अपलोड करें (चश्मा, मास्क या धुंधली फोटो न लगाएं)।',
      'यदि यह Couple या Multi-Person टेम्पलेट है, तो हर स्लॉट में सही व्यक्ति की अलग साफ फोटो चुनें।',
      'चाहें तो Custom Instructions में कपड़ों, रोशनी या बैकग्राउंड के लिए छोटा निर्देश लिखें और "Create Photo Now" दबाएं।',
      'यदि किसी तकनीकी कारण से फोटो जनरेट न हो, तो आपके 100% क्रेडिट स्वतः वापस हो जाते हैं।'
    ],
    stepsEn: [
      'Upload a clear, well-lit portrait photo facing the camera (avoid sunglasses, masks, or heavy blur).',
      'For Couple or multi-person templates, match each slot with the intended clear portrait.',
      'Optionally add short styling notes in Custom Instructions and tap "Create Photo Now".',
      'If generation fails for any technical reason, 100% of credits are automatically refunded.'
    ]
  },
  video_generation: {
    titleEn: 'AI Video Generation Guide',
    titleHi: 'AI वीडियो जनरेशन गाइड',
    subtitleEn: 'How to prepare inputs & trim clips for smooth AI videos',
    subtitleHi: 'बेहतर AI वीडियो के लिए फोटो/वीडियो और ट्रिम चुनने का तरीका',
    stepsHi: [
      'टेम्पलेट के सभी जरूरी फोटो या सोर्स वीडियो स्लॉट भरें (MP4/MOV अधिकतम 25MB)।',
      'जहाँ Start/End Trimmer उपलब्ध हो, वहाँ डिफ़ॉल्ट 7 सेकंड का हिस्सा चुनें या मनचाहा रेंज और 480p/720p क्वालिटी चुनें।',
      'जनरेशन शुरू होने पर वीडियो "My Creations" में सेव हो जाएगा और असफल होने पर 100% क्रेडिट वापस मिलेंगे।'
    ],
    stepsEn: [
      'Fill every required photo or source video slot for the template (MP4/MOV up to 25MB).',
      'When Start/End trim controls are available, use the economical 7-second default or customize your range and 480p/720p resolution.',
      'Finished videos save automatically to My Creations, with 100% automatic credit refund on failure.'
    ]
  },
  faceswap_studio: {
    titleEn: 'Face & Character Video Studio Guide',
    titleHi: 'Face & Character Video स्टूडियो गाइड',
    subtitleEn: '3 simple steps for cleaner, natural face swap video results',
    subtitleHi: 'बेहतर वीडियो रिजल्ट के लिए 3 आसान कदम',
    stepsHi: [
      'स्टेप 1: अपना MP4/MOV वीडियो (अधिकतम 25MB) अपलोड करें या Preset Scene चुनें। डिफ़ॉल्ट 7 सेकंड का क्लिप सस्ता और तेज़ होता है।',
      'स्टेप 2: केवल अपनी या स्पष्ट अनुमति प्राप्त एक ही व्यक्ति की 4–5 अलग एंगल (Front, Left, Right, 3/4) की साफ फोटो अपलोड करें। Unauthorized Impersonation प्रतिबंधित है।',
      'स्टेप 3: Consent चेकबॉक्स पर टिक करें और "Generate Face Video" दबाएं।'
    ],
    stepsEn: [
      'Step 1: Upload your own MP4/MOV clip (max 25MB) or pick a Preset Scene. The 7-second default selection keeps credits low.',
      'Step 2: Upload 4–5 clear photos of yourself or a person who gave clear permission (Front, Left, Right, 3/4). Unauthorized impersonation is prohibited.',
      'Step 3: Confirm likeness consent and tap "Generate Face Video".'
    ]
  },
  template_detail_help: {
    titleEn: 'Template Guide & Usage Help',
    titleHi: 'टेम्पलेट इस्तेमाल करने का तरीका',
    subtitleEn: 'Preview Before/After, upload photos & customize safely',
    subtitleHi: 'Before/After देखें, सही फोटो जोड़ें और सुरक्षित जनरेट करें',
    stepsHi: [
      'ऊपर BEFORE / AFTER टैब से टेम्पलेट का असली बदलाव देखें (Face Sample केवल दिखाने के लिए होता है — असली आउटपुट में आपकी फोटो इस्तेमाल होगी)।',
      'सभी जरूरी स्लॉट में साफ रोशनी वाली तस्वीरें जोड़ें और 480p/720p या Start/End ट्रिम ज़रूरत अनुसार चुनें।',
      'बटन दबाने से पहले आवश्यक क्रेडिट और बैलेंस नीचे स्पष्ट दिखता है।'
    ],
    stepsEn: [
      'Compare BEFORE / AFTER tabs above to see what the template creates (Face Sample is display-only — your uploaded photo is used).',
      'Add clear photos to all required slots and adjust quality (480p/720p) or Start/End trim if available.',
      'Check live credit cost on the button below before generating.'
    ]
  },
  faceswap_create_own: {
    titleEn: 'Create Own Video FaceSwap Tutorial',
    titleHi: 'अपना वीडियो FaceSwap ट्यूटोरियल',
    subtitleEn: 'Upload your reel, pick Start/End trim & swap your face',
    subtitleHi: 'अपनी रील अपलोड करें, 7s रेंज चुनें और चेहरा बदलें',
    stepsHi: [
      '"Upload Video" से अपनी खुद की MP4 या MOV रील (अधिकतम 25MB) चुनें।',
      'Advanced Settings में Start/End ट्रिम बदलें (डिफ़ॉल्ट 7 सेकंड) और 480p या 720p क्वालिटी चुनें। 15 सेकंड से बड़े रेंज पर स्मार्ट Multi-Part या Continuous मोड दिखता है।',
      'एक ही व्यक्ति की 4–5 साफ तस्वीरें जोड़कर जनरेट करें।'
    ],
    stepsEn: [
      'Choose your own MP4 or MOV reel (max 25MB) under "Upload Video".',
      'Use Advanced Settings to customize Start/End trim (7s default) and 480p/720p output. Clips over 15s offer smart Multi-Part or Continuous routing.',
      'Add 4–5 clear multi-angle photos of the same person and generate.'
    ]
  },
  faceswap_reference_photos: {
    titleEn: 'Reference Photos Guide (4–5 Angles)',
    titleHi: 'चेहरे की 4–5 फोटो लेने का तरीका',
    subtitleEn: 'Why multiple angles produce natural expressions & likeness',
    subtitleHi: 'अलग-अलग एंगल की साफ फोटो क्यों जरूरी हैं',
    stepsHi: [
      'एक ही व्यक्ति की 4–5 अलग एंगल (सामने, बायां, दायां और 3/4 एंगल) की फोटो चुनें।',
      'हर फोटो में अच्छी रोशनी हो और चश्मा, मास्क, हाथ या बाल चेहरे को न ढकें।',
      'ग्रुप फोटो या अलग-अलग लोगों की फोटो कभी एक साथ न मिलाएं।'
    ],
    stepsEn: [
      'Provide 4–5 clear photos of the SAME person: Front, Left, Right, and 3/4 angle.',
      'Ensure even lighting with no sunglasses, masks, hands, or hair covering the face.',
      'Never mix photos of multiple people or group shots in the reference slots.'
    ]
  },
  profile_support: {
    titleEn: 'Studio Tutorials & Support Guide',
    titleHi: 'स्टूडियो ट्यूटोरियल और सहायता गाइड',
    subtitleEn: 'Quick guides for Photo, Video, FaceSwap & Credit Safety',
    subtitleHi: 'फोटो, वीडियो, FaceSwap और क्रेडिट सुरक्षा की पूरी जानकारी',
    stepsHi: [
      'सभी तैयार फोटो और वीडियो आपकी "Creations" टैब में सुरक्षित रहते हैं जहाँ से आप उन्हें देख और डाउनलोड कर सकते हैं।',
      'यदि कोई जनरेशन फेल होती है, तो सिस्टम 100% क्रेडिट स्वतः वापस करता है। आप Profile → Transaction History में पूरा हिसाब देख सकते हैं।',
      'किसी भी समस्या में Profile → Support & Help Desk से ईमेल या फीडबैक भेजें।'
    ],
    stepsEn: [
      'All generated photos and videos are saved in your "Creations" tab for viewing and downloading.',
      'If any AI generation fails, 100% of credits are automatically refunded. Track every entry in Profile → Transaction History.',
      'For any billing or technical issue, reach out via Profile → Support & Help Desk.'
    ]
  },
  ai_avatar_studio: {
    titleEn: 'How AI Avatar Studio Works',
    titleHi: 'AI Avatar Studio कैसे काम करता है',
    subtitleEn: 'Portrait Avatar setup, modes, privacy rules & credit protection',
    subtitleHi: 'अवतार बनाने, सही मोड चुनने और सुरक्षित परिणाम पाने की गाइड',
    stepsHi: [
      'स्टेप 1: "Create My Avatar" में अपनी 1 साफ फ्रंट पोर्ट्रेट फोटो अपलोड करें। चाहें तो वैकल्पिक रूप से अपनी आवाज़ का सैंपल या वीडियो क्लिप जोड़ें।',
      'स्टेप 2: गाने या अपनी ऑडियो के लिए "Sing / Lip-Sync with My Audio" चुनें, या टेक्स्ट बोलने के लिए "Speak My Script" चुनें।',
      'महत्वपूर्ण: फोटो प्रोफ़ाइल केवल ऐप में सेव होती है और वीडियो क्लिप केवल उस जॉब के लिए उपयोग होती है — कोई स्थायी Digital Twin नहीं बनता।',
      'स्टेप 3: तैयार वीडियो पर "AI-generated" लेबल दिखेगा और आप उसे डाउनलोड, WhatsApp शेयर या Report/Flag कर सकते हैं।'
    ],
    stepsEn: [
      'Step 1: Open "Create My Avatar" and upload 1 clear front-facing portrait photo (voice reference and video clip are optional).',
      'Step 2: Pick "Sing / Lip-Sync with My Audio" for songs/audio tracks or "Speak My Script" for narrated text.',
      'Disclosure: Photo profiles are app-saved profiles and video clips are job-only sources — not permanent Digital Twin training.',
      'Step 3: Completed outputs carry an AI-generated label with private preview, download, WhatsApp share, and Report/Flag controls.'
    ]
  },
  ai_avatar_lipsync: {
    titleEn: 'How Sing / Lip-Sync with My Audio Works',
    titleHi: 'Sing / Lip-Sync with My Audio गाइड',
    subtitleEn: 'Photo + your audio/music track directly to lip-sync',
    subtitleHi: 'फोटो और आपके गाने/ऑडियो से सीधा लिप-सिंक वीडियो बनाएँ',
    stepsHi: [
      'अपने अवतार की साफ पोर्ट्रेट फोटो चुनें (अच्छी रोशनी और सीधा चेहरा)।',
      'अपना गाना, डायलॉग या रिकॉर्ड किया हुआ ऑडियो ट्रैक अपलोड करें — इसमें अलग से TTS या Voice Clone की जरूरत नहीं होती।',
      'लाइव मोड में लागत आपके ऑडियो की अवधि के लाइव Quote के आधार पर तय होती है और किसी भी विफलता पर क्रेडिट स्वतः रिफंड होते हैं।'
    ],
    stepsEn: [
      'Select a clear portrait photo facing the camera with even lighting.',
      'Upload your song, dialogue, or recorded audio track — no extra TTS or voice cloning call is required.',
      'Live generation pricing uses your audio track quote, with automatic wallet refunds on provider failure.'
    ]
  },
  ai_avatar_speak_script: {
    titleEn: 'How Speak My Script Works',
    titleHi: 'Speak My Script गाइड',
    subtitleEn: 'Hindi/English script with AI Preset Voice or My Voice',
    subtitleHi: 'हिंदी या English स्क्रिप्ट, प्रीसेट आवाज़ या अपनी आवाज़ के साथ बोलने वाला वीडियो',
    stepsHi: [
      'अवतार चुनें और Spoken Script में वह टेक्स्ट लिखें जो आप बुलवाना चाहते हैं (हिंदी डिफ़ॉल्ट या English)।',
      'AI Preset Voice (Gemini प्रीसेट आवाज़ें) या My Voice चुनें। My Voice के लिए केवल अपनी या स्पष्ट अनुमति प्राप्त आवाज़ का सैंपल अपलोड करें — Unauthorized Voice Impersonation प्रतिबंधित है। कोई स्थायी प्रदाता Voice ID नहीं बनता।',
      'Visual Direction केवल कैमरे/हाव-भाव के लिए है — यह कभी भी बोलने वाले TTS ऑडियो में शामिल नहीं होता।'
    ],
    stepsEn: [
      'Choose your Avatar and enter your Spoken Script in Hindi or English.',
      'Select an AI Preset Voice or your own My Voice sample (only use your own voice or one with clear permission; unauthorized voice impersonation is prohibited). No persistent provider Voice ID is created.',
      'Optional Visual Direction guides facial mood and framing only and is never spoken into TTS audio.'
    ]
  }
};

function resolvePlacementVideos(
  placement: TutorialPlacementId,
  tutorialsByPlacement: Record<string, TutorialVideoItem[]> | undefined,
  legacyCreateOwn: { videoUrl?: string; title?: string; isPublished?: boolean; storageProvider?: any; updatedAt?: string } | null | undefined
): TutorialVideoItem[] {
  const raw = Array.isArray(tutorialsByPlacement?.[placement]) ? tutorialsByPlacement[placement] : [];
  const published = raw
    .filter((v) => v && v.isPublished && Boolean(v.videoUrl))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  if (
    published.length === 0 &&
    placement === 'faceswap_create_own' &&
    legacyCreateOwn?.isPublished &&
    legacyCreateOwn?.videoUrl
  ) {
    return [
      {
        id: 'legacy_create_own_tutorial',
        placement: 'faceswap_create_own',
        title: legacyCreateOwn.title || 'Create Own FaceSwap Tutorial',
        videoUrl: legacyCreateOwn.videoUrl,
        isPublished: true,
        order: 0,
        storageProvider: legacyCreateOwn.storageProvider || 'cloudflare_r2',
        updatedAt: legacyCreateOwn.updatedAt || ''
      }
    ];
  }
  return published;
}

export interface TutorialPlayerModalProps {
  isOpen: boolean;
  onClose: () => void;
  placement: TutorialPlacementId;
  heading?: string;
  subtitle?: string;
}

export const TutorialPlayerModal: React.FC<TutorialPlayerModalProps> = ({
  isOpen,
  onClose,
  placement,
  heading,
  subtitle
}) => {
  const { tutorialsByPlacement, tutorialGuidesByPlacement, faceSwapTutorialVideo } = useApp();
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [lang, setLang] = useState<'hi' | 'en'>('hi');

  const placementVideos = resolvePlacementVideos(
    placement,
    tutorialsByPlacement,
    faceSwapTutorialVideo
  );

  useEffect(() => {
    if (!isOpen) return;
    setSelectedVideoId(placementVideos[0]?.id || null);
  }, [isOpen, placement, placementVideos.length]);

  if (!isOpen) return null;

  const isHi = lang === 'hi';
  const activeVideo =
    placementVideos.find((v) => v.id === selectedVideoId) || placementVideos[0] || null;
  const defaults = PLACEMENT_GUIDE_COPY[placement] || PLACEMENT_GUIDE_COPY.faceswap_studio;
  const adminGuide = tutorialGuidesByPlacement?.[placement];
  const resolvedTitle = isHi
    ? (adminGuide?.titleHi?.trim() || defaults.titleHi)
    : (heading || adminGuide?.titleEn?.trim() || defaults.titleEn);
  const resolvedSubtitle = isHi
    ? defaults.subtitleHi
    : (subtitle || defaults.subtitleEn);
  const customGuideText = isHi
    ? adminGuide?.guideTextHi?.trim()
    : adminGuide?.guideTextEn?.trim();
  const defaultSteps = isHi ? defaults.stepsHi : defaults.stepsEn;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-5 bg-black/90 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={resolvedTitle}
    >
      <div className="relative w-full max-w-3xl bg-[#0e0d13] border border-[#d4af37]/45 rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col max-h-[92vh] sm:max-h-[90vh] overflow-hidden">
        {/* Mobile bottom-sheet drag indicator */}
        <div className="sm:hidden pt-2 pb-0.5 bg-[#14121b] flex justify-center shrink-0">
          <div className="w-10 h-1.5 rounded-full bg-white/20" aria-hidden="true" />
        </div>

        <div className="px-4 py-3 sm:px-6 border-b border-white/10 bg-[#14121b] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
              {resolvedTitle}
            </h2>
            <p className="text-[11px] text-[#f5d77f]/90 truncate">
              {resolvedSubtitle}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center p-1 rounded-xl bg-black/60 border border-white/15">
              <button
                type="button"
                onClick={() => setLang('hi')}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  isHi ? 'bg-[#d4af37] text-stone-950' : 'text-stone-300 hover:text-white'
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  !isHi ? 'bg-[#d4af37] text-stone-950' : 'text-stone-300 hover:text-white'
                }`}
              >
                English
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close tutorial video"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-stone-200 hover:text-white border border-white/10 cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Upper 40–50% Video Area (plays only after tap, fullscreen enabled via native controls) */}
        {activeVideo && (
          <div className="px-4 pt-3 pb-2 sm:px-5 bg-[#0a090e] border-b border-white/10 shrink-0 space-y-2">
            <div className="relative rounded-2xl overflow-hidden bg-black border border-[#d4af37]/35 w-full h-[38vh] sm:h-[44vh] max-h-[380px] flex items-center justify-center">
              <AdaptiveTutorialVideoPlayer video={activeVideo} isHi={isHi} />
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap px-1">
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-bold text-white truncate">{activeVideo.title}</h3>
                {activeVideo.description && (
                  <p className="text-[11px] text-stone-300 truncate">{activeVideo.description}</p>
                )}
              </div>
              <span className="text-[10px] font-mono text-stone-400 shrink-0">
                {isHi ? 'चलाने के लिए Play दबाएँ · फ़ुलस्क्रीन समर्थित' : 'Tap Play to watch · Fullscreen supported'}
              </span>
            </div>
          </div>
        )}

        {/* Scrollable Instruction Area Below Video */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {activeVideo ? (
            <>
              {placementVideos.length > 1 && (
                <div className="space-y-2 pb-2 border-b border-white/10">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 block">
                    {isHi ? `ट्यूटोरियल क्लिप्स (${placementVideos.length})` : `Tutorial Clips (${placementVideos.length})`}
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {placementVideos.map((vid, idx) => {
                      const isActive = vid.id === activeVideo.id;
                      return (
                        <button
                          key={vid.id}
                          type="button"
                          onClick={() => setSelectedVideoId(vid.id)}
                          className={`min-h-[44px] p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                            isActive
                              ? 'luxury-irid-thin-selected text-white'
                              : 'luxury-surface-card text-stone-300 hover:text-white'
                          }`}
                        >
                          <span
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 text-xs font-black ${
                              isActive ? 'bg-[#d4af37] text-black' : 'bg-white/10 text-amber-300'
                            }`}
                          >
                            {idx + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <span className="text-xs font-bold block truncate">{vid.title}</span>
                            {vid.durationLabel && (
                              <span className="text-[10px] text-stone-400 font-mono">{vid.durationLabel}</span>
                            )}
                          </div>
                          <Play className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-[#f5d77f]' : 'text-stone-400'}`} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Case B (0 videos): Strictly NO blank video player box — crisp bilingual guide banner */
            <div className="p-4 rounded-2xl luxury-surface-card space-y-2 text-left">
              <div className="flex items-center gap-2.5">
                <span className="w-9 h-9 rounded-xl bg-[#d4af37]/15 border border-[#d4af37]/40 text-[#f5d77f] flex items-center justify-center shrink-0">
                  <BookOpen className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {isHi ? 'स्टेप-बाय-स्टेप गाइड (वीडियो जल्द आ रहा है)' : 'Step-by-Step Guide (Video Coming Soon)'}
                  </h3>
                  <p className="text-[11px] text-stone-400">
                    {isHi
                      ? 'इस सेक्शन का वीडियो अभी Admin द्वारा प्रकाशित नहीं किया गया है — नीचे दिए आसान चरण पढ़ें।'
                      : 'No tutorial video is published for this section yet — follow the clear step guide below.'}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Bilingual Guide Content */}
          <div className="p-4 rounded-2xl luxury-surface-card space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-[#f5d77f]">
              <Wand2 className="w-3.5 h-3.5" />
              <span>{isHi ? 'जरूरी निर्देश' : 'Quick Instructions'}</span>
            </div>
            {customGuideText ? (
              <p className="text-xs sm:text-[13px] text-stone-200 whitespace-pre-line leading-relaxed">
                {customGuideText}
              </p>
            ) : (
              <ol className="space-y-2">
                {defaultSteps.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 text-xs sm:text-[13px] text-stone-200 leading-relaxed">
                    <span className="w-5 h-5 rounded-full bg-[#d4af37]/20 border border-[#d4af37]/50 text-[#f5d77f] font-black text-[10px] flex items-center justify-center shrink-0 mt-0.5">
                      {idx + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>

        <div className="px-4 py-3 sm:px-6 border-t border-white/10 bg-[#14121b] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-gradient-to-r from-[#f5d77f] to-[#d4af37] text-stone-950 font-black text-xs cursor-pointer hover:brightness-105 transition-all"
          >
            {isHi ? 'बंद करें' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};

export interface WatchVideoButtonProps {
  placement: TutorialPlacementId;
  label?: string;
  compact?: boolean;
  onOpen?: (placement: TutorialPlacementId) => void;
  className?: string;
}

export const WatchVideoButton: React.FC<WatchVideoButtonProps> = ({
  placement,
  label = 'Play',
  compact = false,
  onOpen,
  className = ''
}) => {
  const { tutorialsByPlacement, faceSwapTutorialVideo } = useApp();
  const [localModalOpen, setLocalModalOpen] = useState(false);

  const count = resolvePlacementVideos(placement, tutorialsByPlacement, faceSwapTutorialVideo).length;

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onOpen) {
      onOpen(placement);
    } else {
      setLocalModalOpen(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`${
          compact ? 'min-h-[36px] px-2.5 py-1 text-[10.5px]' : 'min-h-[44px] px-3.5 py-1.5 text-xs'
        } luxury-irid-thin rounded-xl text-[#f5d77f] font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${className}`}
      >
        <Play className="w-3 h-3 fill-[#d4af37] text-[#d4af37] shrink-0" />
        <span>{label}</span>
        {count > 0 && (
          <span className="px-1.5 py-0.2 rounded-full bg-[#d4af37] text-stone-950 text-[9px] font-black leading-tight">
            {count}
          </span>
        )}
      </button>

      {!onOpen && (
        <TutorialPlayerModal
          isOpen={localModalOpen}
          onClose={() => setLocalModalOpen(false)}
          placement={placement}
        />
      )}
    </>
  );
};

export interface HowItWorksControlsProps {
  placement: TutorialPlacementId;
  compact?: boolean;
  nowrap?: boolean;
  hidePlayButton?: boolean;
  /** 'gold' = warm golden pill for the "How It Works?" button (opt-in; default unchanged) */
  tone?: 'default' | 'gold';
  helpLabel?: string;
  playLabel?: string;
  onOpenHelp?: (placement: TutorialPlacementId) => void;
  onOpenVideo?: (placement: TutorialPlacementId) => void;
  className?: string;
}

/**
 * Dual Level-2 Luxury Controls ("How It Works?" + separate "▶ Play")
 * Fits cleanly without overflow on 360px-430px mobile viewports.
 */
export const HowItWorksControls: React.FC<HowItWorksControlsProps> = ({
  placement,
  compact = false,
  nowrap = false,
  hidePlayButton = false,
  tone = 'default',
  helpLabel = 'How It Works?',
  playLabel = 'Play',
  onOpenHelp,
  onOpenVideo,
  className = ''
}) => {
  const { openFaceSwapHelp, tutorialsByPlacement, faceSwapTutorialVideo } = useApp();
  const [localPlayerOpen, setLocalPlayerOpen] = useState(false);

  const count = resolvePlacementVideos(
    placement,
    tutorialsByPlacement,
    faceSwapTutorialVideo
  ).length;

  const btnSizing = compact
    ? 'min-h-[42px] sm:min-h-[44px] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs'
    : 'min-h-[44px] px-3 py-1.5 text-[11px] sm:text-xs';

  return (
    <>
      <div className={`inline-flex ${nowrap ? 'flex-nowrap whitespace-nowrap' : 'flex-wrap'} items-center gap-1.5 ${className}`}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            if (onOpenHelp) {
              onOpenHelp(placement);
            } else {
              openFaceSwapHelp(placement);
            }
          }}
          aria-label={`How it works: ${placement}`}
          className={`${btnSizing} ${
            tone === 'gold'
              ? 'rounded-xl font-bold text-[#fbe7a1] bg-gradient-to-b from-[#d4af37]/30 to-[#8a6a1c]/25 border border-[#f5d77f]/60 shadow-[0_4px_14px_-4px_rgba(212,175,55,0.45),inset_0_1px_0_rgba(255,241,184,0.25)] hover:from-[#d4af37]/40 hover:to-[#8a6a1c]/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f5d77f] transition-colors duration-200'
              : 'luxury-irid-thin rounded-xl font-bold text-[#f5d77f]'
          } inline-flex items-center gap-1.5 cursor-pointer shrink-0`}
        >
          <HelpCircle className="w-3.5 h-3.5 text-[#f5d77f] shrink-0" aria-hidden="true" />
          <span>{helpLabel}</span>
        </button>

        {!hidePlayButton && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (onOpenVideo) {
                onOpenVideo(placement);
              } else {
                setLocalPlayerOpen(true);
              }
            }}
            aria-label={`Play tutorial video: ${placement}`}
            className={`${btnSizing} luxury-irid-thin rounded-xl font-bold text-[#f5d77f] inline-flex items-center gap-1.5 cursor-pointer shrink-0`}
          >
            <Play className="w-3 h-3 fill-[#d4af37] text-[#d4af37] shrink-0" />
            <span>{playLabel}</span>
            {count > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#d4af37] text-stone-950 text-[9px] font-black leading-tight">
                {count}
              </span>
            )}
          </button>
        )}
      </div>

      {!onOpenVideo && (
        <TutorialPlayerModal
          isOpen={localPlayerOpen}
          onClose={() => setLocalPlayerOpen(false)}
          placement={placement}
        />
      )}
    </>
  );
};

interface FaceSwapHelpModalProps {
  isOpen: boolean;
  onClose: () => void;
  placement?: TutorialPlacementId;
}

export const FaceSwapHelpModal: React.FC<FaceSwapHelpModalProps> = ({
  isOpen,
  onClose,
  placement
}) => {
  const {
    faceSwapTutorialVideo,
    tutorialsByPlacement,
    tutorialGuidesByPlacement,
    faceSwapHelpPlacement
  } = useApp();
  const [lang, setLang] = useState<'hi' | 'en'>('hi');
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);

  const effectivePlacement: TutorialPlacementId =
    placement || faceSwapHelpPlacement || 'faceswap_studio';

  const placementVideos = resolvePlacementVideos(
    effectivePlacement,
    tutorialsByPlacement,
    faceSwapTutorialVideo
  );

  useEffect(() => {
    if (!isOpen) return;
    setSelectedVideoId(placementVideos[0]?.id || null);
  }, [isOpen, effectivePlacement, placementVideos.length]);

  if (!isOpen) return null;

  const isHi = lang === 'hi';
  const activeVideo =
    placementVideos.find((v) => v.id === selectedVideoId) || placementVideos[0] || null;
  const hasPublishedTutorial = placementVideos.length > 0 && Boolean(activeVideo?.videoUrl);

  const defaults =
    PLACEMENT_GUIDE_COPY[effectivePlacement] || PLACEMENT_GUIDE_COPY.faceswap_studio;
  const adminGuide = tutorialGuidesByPlacement?.[effectivePlacement];

  const resolvedTitle = isHi
    ? (adminGuide?.titleHi?.trim() || defaults.titleHi)
    : (adminGuide?.titleEn?.trim() || defaults.titleEn);
  const resolvedSubtitle = isHi ? defaults.subtitleHi : defaults.subtitleEn;
  const customGuideText = isHi
    ? adminGuide?.guideTextHi?.trim()
    : adminGuide?.guideTextEn?.trim();
  const defaultSteps = isHi ? defaults.stepsHi : defaults.stepsEn;

  const isFaceSwapContext =
    effectivePlacement === 'faceswap_studio' ||
    effectivePlacement === 'faceswap_create_own' ||
    effectivePlacement === 'faceswap_reference_photos';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-black/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label={resolvedTitle}
    >
      <div
        className={`relative w-full ${
          hasPublishedTutorial ? 'max-w-5xl' : 'max-w-3xl'
        } bg-[#0e0d13] border border-[#d4af37]/40 rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden`}
      >
        {/* Header */}
        <div className="px-4 py-3.5 sm:px-6 border-b border-white/10 bg-[#14121b] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
              {resolvedTitle}
            </h2>
            <p className="text-[11px] sm:text-xs text-[#f5d77f]/85 truncate">
              {resolvedSubtitle}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Hindi / English Toggle */}
            <div className="flex items-center p-1 rounded-xl bg-black/60 border border-white/15">
              <button
                type="button"
                onClick={() => setLang('hi')}
                className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  isHi ? 'bg-[#d4af37] text-stone-950' : 'text-stone-300 hover:text-white'
                }`}
              >
                हिंदी
              </button>
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  !isHi ? 'bg-[#d4af37] text-stone-950' : 'text-stone-300 hover:text-white'
                }`}
              >
                English
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close help"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/10 hover:bg-white/20 text-stone-200 hover:text-white border border-white/10 cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Independent Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div className={hasPublishedTutorial ? 'grid grid-cols-1 lg:grid-cols-12 gap-5 items-start' : ''}>
            {/* Case A (1 video) & Case C (>1 videos): Video Player Card. Case B (0 videos): Strictly omitted! */}
            {hasPublishedTutorial && activeVideo?.videoUrl && (
              <section className="lg:col-span-5 p-4 rounded-2xl luxury-surface-card space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-[#d4af37]/20 border border-[#d4af37]/40 text-[#f5d77f] flex items-center justify-center shrink-0">
                      <Video className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-xs sm:text-sm font-extrabold text-white truncate">
                        {activeVideo.title || (isHi ? 'ट्यूटोरियल वीडियो' : 'Tutorial Video')}
                      </h3>
                      <span className="text-[10px] text-amber-300/90 font-semibold block">
                        {isHi ? 'देखकर सीखें · Play दबाएँ' : 'Tap Play to Watch'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="relative rounded-xl overflow-hidden bg-black border border-[#d4af37]/30 aspect-[9/14] max-h-[400px] w-full flex items-center justify-center">
                  <AdaptiveTutorialVideoPlayer video={activeVideo} isHi={isHi} />
                </div>

                {activeVideo.description && (
                  <p className="text-[11px] text-stone-300 leading-relaxed">
                    {activeVideo.description}
                  </p>
                )}

                {/* Case C: Selectable Clip List when > 1 video */}
                {placementVideos.length > 1 && (
                  <div className="space-y-1.5 pt-2 border-t border-white/10">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400 block">
                      {isHi ? `सभी क्लिप्स (${placementVideos.length})` : `All Clips (${placementVideos.length})`}
                    </span>
                    <div className="space-y-1.5">
                      {placementVideos.map((vid, idx) => {
                        const isSelected = vid.id === activeVideo.id;
                        return (
                          <button
                            key={vid.id}
                            type="button"
                            onClick={() => setSelectedVideoId(vid.id)}
                            className={`w-full min-h-[44px] p-2 rounded-xl text-left flex items-center gap-2 transition-all cursor-pointer ${
                              isSelected ? 'luxury-irid-thin-selected text-white' : 'luxury-surface-card text-stone-300 hover:text-white'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-lg text-[11px] font-black flex items-center justify-center shrink-0 ${
                                isSelected ? 'bg-[#d4af37] text-black' : 'bg-white/10 text-amber-300'
                              }`}
                            >
                              {idx + 1}
                            </span>
                            <span className="text-xs font-bold flex-1 truncate">{vid.title}</span>
                            <Play className="w-3 h-3 text-[#f5d77f] shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>
            )}

            <div className={`${hasPublishedTutorial ? 'lg:col-span-7' : ''} space-y-5`}>
              {/* Custom Admin Bilingual Guide Card (if edited by Admin) OR Context-Aware Steps for non-FaceSwap placements */}
              {(customGuideText || !isFaceSwapContext) && (
                <section className="p-4 rounded-2xl luxury-surface-card space-y-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#f5d77f] shrink-0" />
                    <h3 className="text-sm sm:text-base font-bold text-white">
                      {isHi ? 'स्टेप-बाय-स्टेप गाइड' : 'Step-by-Step Guide'}
                    </h3>
                  </div>

                  {customGuideText ? (
                    <p className="text-xs sm:text-[13px] text-stone-200 whitespace-pre-line leading-relaxed">
                      {customGuideText}
                    </p>
                  ) : (
                    <ol className="space-y-2.5">
                      {defaultSteps.map((step, idx) => (
                        <li key={idx} className="flex items-start gap-2.5 text-xs sm:text-[13px] text-stone-200 leading-relaxed">
                          <span className="w-6 h-6 rounded-full bg-[#d4af37] text-stone-950 font-black text-xs flex items-center justify-center shrink-0 mt-0.5">
                            {idx + 1}
                          </span>
                          <span>{step}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              )}

              {/* Rich Visual Step Cards + Diagrams for FaceSwap Placements */}
              {isFaceSwapContext && (
                <>
                  {/* STEP 1: Choose or Upload Video */}
                  <section className="p-4 rounded-2xl luxury-surface-card space-y-3">
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-full bg-[#d4af37] text-stone-950 font-black text-xs flex items-center justify-center shrink-0">
                        1
                      </span>
                      <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                        <Video className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>{isHi ? 'वीडियो चुनें — अपना अपलोड करें या Preset लें' : 'Step 1: Upload Your Video or Pick a Preset Scene'}</span>
                      </h3>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                      <p className="text-xs sm:text-[13px] text-stone-300 leading-relaxed">
                        {isHi
                          ? 'आप "Upload Video" से अपनी खुद की MP4/MOV रील (अधिकतम 25MB) डाल सकते हैं, या "Preset Scene" से तैयार ट्रेंडिंग सीन चुन सकते हैं। डिफ़ॉल्ट रूप से 7 सेकंड का हिस्सा इस्तेमाल होता है और Advanced Settings से Start/End ट्रिम बदला जा सकता है।'
                          : 'Upload your own MP4/MOV clip (up to 25MB) using "Upload Video", or select a Preset Scene. A 7-second range is selected by default, and you can customize Start/End trim in Advanced Settings.'}
                      </p>

                      {/* Local Inline SVG Diagram: Upload vs Preset */}
                      <div className="p-3 rounded-xl bg-black/50 border border-white/10">
                        <svg viewBox="0 0 280 96" className="w-full h-auto" aria-hidden="true">
                          <rect x="6" y="10" width="110" height="76" rx="10" fill="#1c1926" stroke="#d4af37" strokeWidth="1.5" />
                          <polygon points="52,36 74,48 52,60" fill="#d4af37" />
                          <text x="61" y="76" textAnchor="middle" fill="#e7e5e4" fontSize="10" fontWeight="700">
                            {isHi ? 'अपना वीडियो' : 'Your Video'}
                          </text>

                          <text x="140" y="52" textAnchor="middle" fill="#a8a29e" fontSize="11" fontWeight="700">
                            {isHi ? 'या' : 'OR'}
                          </text>

                          <rect x="164" y="10" width="110" height="76" rx="10" fill="#1c1926" stroke="#fbbf24" strokeOpacity="0.6" strokeWidth="1.5" />
                          <rect x="180" y="22" width="32" height="38" rx="5" fill="#292536" stroke="#fbbf24" strokeWidth="1" />
                          <rect x="224" y="22" width="32" height="38" rx="5" fill="#292536" stroke="#a8a29e" strokeWidth="1" />
                          <text x="219" y="76" textAnchor="middle" fill="#fde68a" fontSize="10" fontWeight="700">
                            {isHi ? 'Preset सीन' : 'Preset Scene'}
                          </text>
                        </svg>
                      </div>
                    </div>
                  </section>

                  {/* STEP 2: 4-5 Multi-Angle Photos of Same Person */}
                  <section className="p-4 rounded-2xl luxury-surface-card space-y-3">
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-full bg-[#d4af37] text-stone-950 font-black text-xs flex items-center justify-center shrink-0">
                        2
                      </span>
                      <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                        <Camera className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>{isHi ? 'एक ही व्यक्ति की 4–5 साफ फोटो (अलग-अलग एंगल)' : 'Step 2: Upload 4–5 Clear Multi-Angle Photos of the Same Person'}</span>
                      </h3>
                    </div>

                    <p className="text-xs sm:text-[13px] text-amber-200/95 leading-relaxed">
                      {isHi
                        ? 'एक ही व्यक्ति की 4–5 साफ तस्वीरें दें — सामने से (Front), बाईं ओर से (Left), दाईं ओर से (Right) और 3/4 Angle से। अलग-अलग चेहरे की फोटो न मिलाएं।'
                        : 'Upload 4–5 clear photos of the SAME person: Front, Left, Right and 3/4 Angle. Do not mix photos of different people.'}
                    </p>

                    {/* Local Inline SVG Multi-Angle Diagram */}
                    <div className="p-3 rounded-xl bg-black/50 border border-white/10">
                      <svg viewBox="0 0 360 100" className="w-full h-auto" aria-hidden="true">
                        {[
                          { x: 12, label: isHi ? 'सामने (Front)' : 'Front', eyeOffset: 0 },
                          { x: 98, label: isHi ? 'बायाँ (Left)' : 'Left Side', eyeOffset: -5 },
                          { x: 184, label: isHi ? 'दायाँ (Right)' : 'Right Side', eyeOffset: 5 },
                          { x: 270, label: '3/4 Angle', eyeOffset: 3 }
                        ].map((item, idx) => (
                          <g key={idx} transform={`translate(${item.x}, 8)`}>
                            <rect width="74" height="82" rx="10" fill="#181622" stroke="#d4af37" strokeOpacity="0.65" strokeWidth="1.2" />
                            <circle cx="37" cy="30" r="14" fill="#2e293d" stroke="#f5d77f" strokeWidth="1.2" />
                            <circle cx={32 + item.eyeOffset} cy="28" r="1.8" fill="#fde68a" />
                            <circle cx={42 + item.eyeOffset} cy="28" r="1.8" fill="#fde68a" />
                            <path d={`M ${32 + item.eyeOffset} 36 Q ${37 + item.eyeOffset} 39 ${42 + item.eyeOffset} 36`} stroke="#fde68a" strokeWidth="1.2" fill="none" />
                            <path d="M21 56 C21 47, 53 47, 53 56" fill="#2e293d" />
                            <text x="37" y="73" textAnchor="middle" fill="#e7e5e4" fontSize="9" fontWeight="700">
                              {item.label}
                            </text>
                          </g>
                        ))}
                      </svg>
                    </div>

                    {/* Good vs Avoid Checklist */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-500/30 space-y-1.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>{isHi ? 'अच्छी फोटो (क्या करें)' : 'Best Photos (Do)'}</span>
                        </div>
                        <ul className="text-[11px] text-stone-300 space-y-1 list-disc list-inside">
                          <li>{isHi ? 'साफ रोशनी और सीधा दिखता चेहरा' : 'Bright, even lighting with clear facial features'}</li>
                          <li>{isHi ? 'हर फोटो में केवल वही एक व्यक्ति' : 'Only the same single person in every photo'}</li>
                          <li>{isHi ? 'बिना फिल्टर के सामान्य हाव-भाव' : 'Natural expressions without heavy filters'}</li>
                        </ul>
                      </div>

                      <div className="p-3 rounded-xl bg-rose-950/25 border border-rose-500/30 space-y-1.5">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-rose-300">
                          <AlertTriangle className="w-4 h-4 shrink-0" />
                          <span>{isHi ? 'इनसे बचें (न करें)' : 'Avoid These (Don’t)'}</span>
                        </div>
                        <ul className="text-[11px] text-stone-300 space-y-1 list-disc list-inside">
                          <li>{isHi ? 'काला चश्मा, मास्क या ढका हुआ चेहरा' : 'Sunglasses, masks, hands or hair covering face'}</li>
                          <li>{isHi ? 'धुंधली, बहुत अंधेरी या ग्रुप फोटो' : 'Blurry, dark, or group photos with multiple faces'}</li>
                          <li>{isHi ? 'अलग-अलग लोगों की मिक्स फोटो' : 'Mixing photos of different people together'}</li>
                        </ul>
                      </div>
                    </div>
                  </section>

                  {/* STEP 3: Generate & Credit Protection */}
                  <section className="p-4 rounded-2xl luxury-surface-card space-y-2">
                    <div className="flex items-center gap-2.5">
                      <span className="w-7 h-7 rounded-full bg-[#d4af37] text-stone-950 font-black text-xs flex items-center justify-center shrink-0">
                        3
                      </span>
                      <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>{isHi ? 'वीडियो बनाएं और सुरक्षित डाउनलोड करें' : 'Step 3: Generate & Save Your Video'}</span>
                      </h3>
                    </div>
                    <p className="text-xs sm:text-[13px] text-stone-300 leading-relaxed">
                      {isHi
                        ? 'चाहें तो अतिरिक्त निर्देश लिखें और "Generate Face Video" दबाएं। तैयार वीडियो सीधे "My Creations" में सेव होगा।'
                        : 'Optionally add styling notes and tap "Generate Face Video". Your finished video saves straight to My Creations.'}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-emerald-300 pt-1">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>
                        {isHi
                          ? 'यदि किसी तकनीकी कारण से वीडियो नहीं बनता है, तो आपके 100% क्रेडिट ऑटोमेटिक वापस हो जाते हैं।'
                          : 'If generation fails for any reason, 100% of credits are automatically refunded.'}
                      </span>
                    </div>
                  </section>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 sm:px-6 border-t border-white/10 bg-[#14121b] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#f5d77f] to-[#d4af37] text-stone-950 font-black text-xs sm:text-sm cursor-pointer hover:brightness-105 active:scale-95 transition-all"
          >
            {isHi ? 'समझ गया / शुरू करें' : 'Got It'}
          </button>
        </div>
      </div>
    </div>
  );
};
