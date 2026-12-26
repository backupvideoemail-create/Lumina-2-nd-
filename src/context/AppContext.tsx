import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import {
  Template,
  UserProfile,
  CreditWallet,
  CreditTransaction,
  Generation,
  UserSubscription,
  PricingPlan,
  TopUpOption,
  FaceSwapScene,
  FaceSwapEntryMode,
  FaceSwapGenerateRequest,
  FaceSwapTutorialVideoConfig,
  GenerationResult,
  IntroOfferStatus,
  PendingIntroPaymentSummary,
  TutorialPlacementId,
  TutorialsByPlacement,
  TutorialGuidesByPlacement,
  AiAvatarGateState,
  AiAvatarProfile,
  AiAvatarQuoteResponse,
  AiAvatarJobStage,
  AiAvatarDemoResult,
  AvatarLookCategory,
  AvatarLookTemplateItem,
  AvatarPerformanceStyle,
  AiAvatarCustomLookQuoteResponse
} from '../types';

export type AvatarScreenId = 'home' | 'create_avatar' | 'speak_script' | 'lip_sync' | 'custom_look' | 'result';

export interface BackgroundJobToast {
  id: string;
  title: string;
  status: 'completed' | 'failed';
  creditCost?: number;
  updatedAt: number;
}

const ALL_TUTORIAL_PLACEMENTS: TutorialPlacementId[] = [
  'faceswap_create_own',
  'faceswap_reference_photos',
  'template_detail_help',
  'profile_support',
  'photo_generation',
  'video_generation',
  'faceswap_studio',
  'ai_avatar_studio',
  'ai_avatar_lipsync',
  'ai_avatar_speak_script'
];

// Minimum gap between two "has my Cashfree renewal been charged?" server checks for the same subscription.
const CASHFREE_RENEWAL_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
// A recovery marker (lumina_pending_payment) newer than this means another purchase is still being recovered.
const CASHFREE_PENDING_MARKER_FRESH_MS = 24 * 60 * 60 * 1000;

// Last REAL public Face Swap catalogue received on this device (used instead of any built-in demo scenes).
const FACESWAP_SCENES_CACHE_KEY = 'lumina_public_faceswap_scenes_cache';
const FACESWAP_CATEGORIES_CACHE_KEY = 'lumina_public_faceswap_categories_cache';

const EMPTY_TUTORIALS_BY_PLACEMENT: TutorialsByPlacement = {
  faceswap_create_own: [],
  faceswap_reference_photos: [],
  template_detail_help: [],
  profile_support: [],
  photo_generation: [],
  video_generation: [],
  faceswap_studio: [],
  ai_avatar_studio: [],
  ai_avatar_lipsync: [],
  ai_avatar_speak_script: []
};

const DEFAULT_GUIDES_BY_PLACEMENT: TutorialGuidesByPlacement = {
  faceswap_create_own: {
    placement: 'faceswap_create_own',
    titleHi: 'अपना वीडियो FaceSwap कैसे बनाएँ',
    titleEn: 'How to Create Your Own Video FaceSwap',
    guideTextHi: '1) साफ चेहरा और अच्छी रोशनी वाला MP4/MOV वीडियो (अधिकतम 25MB) अपलोड करें।\n2) 1–5 स्पष्ट चेहरे की फोटो जोड़ें।\n3) Advanced Settings में Start/End ट्रिम व 480p/720p चुनें।\n4) सहमति चुनकर Generate दबाएँ।',
    guideTextEn: '1) Upload a clean MP4/MOV clip (max 25MB).\n2) Add 1–5 clear face reference photos.\n3) Use Advanced Settings to trim Start/End and pick 480p/720p.\n4) Confirm likeness consent and tap Generate.'
  },
  faceswap_reference_photos: {
    placement: 'faceswap_reference_photos',
    titleHi: 'चेहरे की 4–5 फोटो लेने का तरीका',
    titleEn: 'Reference Face Photos Guide',
    guideTextHi: '1) बिना चश्मे/मास्क के सीधी रोशनी में फ्रंट फोटो लें।\n2) थोड़ा बाएँ, थोड़ा दाएँ और हल्की मुस्कान की 3–4 अतिरिक्त फोटो जोड़ें।\n3) धुंधली या भारी फ़िल्टर फोटो से बचें।',
    guideTextEn: '1) Capture 1 sharp front photo in even light.\n2) Add 3–4 slight left/right/smile angles.\n3) Avoid blur, sunglasses, or heavy filters.'
  },
  template_detail_help: {
    placement: 'template_detail_help',
    titleHi: 'टेम्पलेट इस्तेमाल करने का तरीका',
    titleEn: 'How This AI Template Works',
    guideTextHi: '1) Before/After उदाहरण देखें।\n2) आवश्यक फोटो/वीडियो स्लॉट भरें।\n3) चाहें तो हल्का कस्टम निर्देश जोड़कर Generate दबाएँ।',
    guideTextEn: '1) Check the Before & After preview.\n2) Upload clear required photos or video.\n3) Add optional styling notes and tap Generate.'
  },
  profile_support: {
    placement: 'profile_support',
    titleHi: 'स्टूडियो सहायता और ट्यूटोरियल केंद्र',
    titleEn: 'Studio Help & Support Desk Guide',
    guideTextHi: '• असफल जनरेशन के क्रेडिट 100% स्वचालित रूप से वापस होते हैं।\n• भुगतान समस्या के लिए Plans → Verify Pending Payment या Support का उपयोग करें।',
    guideTextEn: '• Failed generation credits are 100% auto-refunded.\n• For pending payments, use Verify Pending Payment in Plans or contact Support.'
  },
  photo_generation: {
    placement: 'photo_generation',
    titleHi: 'AI फोटो जनरेशन व एडिटिंग गाइड',
    titleEn: 'Photo Generation & Editing Guide',
    guideTextHi: '1) साफ पोर्ट्रेट फोटो अपलोड करें।\n2) कस्टम स्टाइल नोट्स जोड़ें और Generate दबाएँ।',
    guideTextEn: '1) Upload a sharp subject photo.\n2) Add optional custom style notes and tap Generate.'
  },
  video_generation: {
    placement: 'video_generation',
    titleHi: 'AI वीडियो जनरेशन गाइड',
    titleEn: 'AI Video Generation Guide',
    guideTextHi: '1) साफ फोटो या MP4/MOV वीडियो अपलोड करें।\n2) डिफ़ॉल्ट 7s अवधि कम क्रेडिट में तेज़ आउटपुट देती है।',
    guideTextEn: '1) Upload a clear photo or MP4/MOV clip.\n2) The default 7s duration optimizes speed and credits.'
  },
  faceswap_studio: {
    placement: 'faceswap_studio',
    titleHi: 'Face & Character Video स्टूडियो गाइड',
    titleEn: 'Face & Character Video Studio Guide',
    guideTextHi: '1) तैयार Preset चुनें या Create Own में वीडियो अपलोड करें।\n2) चेहरे की फोटो जोड़कर Start/End ट्रिम करें और Generate दबाएँ।',
    guideTextEn: '1) Pick a Preset or upload your own video in Create Own.\n2) Add face photos, trim Start/End if desired, and tap Generate.'
  },
  ai_avatar_studio: {
    placement: 'ai_avatar_studio',
    titleHi: 'AI Avatar Studio कैसे काम करता है',
    titleEn: 'How AI Avatar Studio Works',
    guideTextHi: '1) सबसे पहले "Create My Avatar" में अपनी 1 साफ फ्रंट पोर्ट्रेट फोटो अपलोड करें (आवाज़ का सैंपल वैकल्पिक है — अधिकतम 5 प्रोफ़ाइल सेव कर सकते हैं)।\n2) "Sing / Lip-Sync with My Audio" चुनें और अपना गाना या ऑडियो जोड़कर Preview Price देखें।\n3) फोटो प्रोफ़ाइल केवल ऐप में निजी रूप से सेव होती है — यह कोई स्थायी Digital Twin ट्रेनिंग नहीं है।',
    guideTextEn: '1) Upload 1 clear front portrait photo in "Create My Avatar" (voice sample optional — save up to 5 private profiles).\n2) Open "Sing / Lip-Sync with My Audio", upload your song/audio, and tap Preview Price.\n3) Photo profiles are app-saved only — not permanent Digital Twin training.'
  },
  ai_avatar_lipsync: {
    placement: 'ai_avatar_lipsync',
    titleHi: 'Sing / Lip-Sync with My Audio कैसे उपयोग करें',
    titleEn: 'How Sing / Lip-Sync with My Audio Works',
    guideTextHi: '1) अपनी साफ पोर्ट्रेट फोटो चुनें।\n2) अपना गाना या रिकॉर्ड ऑडियो अपलोड करें — अलग TTS या Voice Clone की जरूरत नहीं।\n3) फोटो + ऑडियो सीधे लिप-सिंक के लिए उपयोग किए जाते हैं।',
    guideTextEn: '1) Choose your clear portrait photo.\n2) Upload your song or audio clip — no extra TTS or voice clone needed.\n3) Photo + audio go directly to lip-sync generation.'
  },
  ai_avatar_speak_script: {
    placement: 'ai_avatar_speak_script',
    titleHi: 'Speak My Script कैसे उपयोग करें',
    titleEn: 'How Speak My Script Works',
    guideTextHi: '1) अपना Avatar चुनें और हिंदी या English में Spoken Script लिखें।\n2) AI Preset Voice या अपनी खुद की My Voice चुनें (My Voice में हर अनुरोध पर रेफ़रेंस ऑडियो + टेक्स्ट जाता है)।\n3) Visual Direction केवल कैमरे व हाव-भाव के लिए है — यह कभी बोला नहीं जाता।',
    guideTextEn: '1) Select an Avatar and type your Spoken Script in Hindi or English.\n2) Pick AI Preset Voice or your own My Voice reference (attached per request).\n3) Visual Direction controls motion only and is never spoken in TTS audio.'
  }
};
import {
  polishFaceSwapCategories,
  polishFaceSwapScenes,
  polishTemplates
} from '../utils/catalogDisplayPolish';
import { SEED_TEMPLATES, INITIAL_PLANS, INITIAL_TOP_UPS } from '../data/templatesData';
import { isAuthorizedAdminEmail } from '../config/adminConfig';
import { AUTH_POLICY } from '../config/authConfig';
import type { GeminiPresetVoiceId } from '../config/avatarVoiceCatalog';
import { mediaPlaybackCoordinator } from '../services/media/mediaPlaybackManager';
import {
  auth,
  authPersistencePromise,
  getRedirectResult,
  onAuthStateChanged,
  signOut,
  ensureAuthLocalPersistence,
  ensureAuthBestPersistence,
  getFirebaseAuthDiagnosticSnapshot,
  type AuthStorageKind
} from '../services/firebase/firebaseClient';
import {
  clearStoredSessionToken,
  exchangeFirebaseSessionWithRetry,
  getSessionStorageDiagnostics,
  getStoredSessionToken,
  PENDING_AUTH_ACTION_STORAGE_KEY,
  REDIRECT_AUTH_IN_PROGRESS_KEY,
  readAndClearPendingAuthActionFromStorage,
  savePendingAuthActionToStorage,
  setStoredSessionToken
} from '../utils/authSession';
import { isSubscriptionEntitled } from '../utils/subscriptionEntitlement';
import { readCashfreeReturnParams, clearCashfreeReturnParams } from '../utils/cashfreeCheckout';
import { protectedApiFetch } from '../utils/apiClient';

export type PendingAction =
  | {
      type: 'generate';
      templateId: string;
      inputMediaUrl: string;
      customPrompt?: string;
      mediaDetails?: {
        inputMediaUrls?: string[];
        inputMedia?: Array<{ slotId: string; role?: string; type: string; media: string }>;
      };
      options?: {
        resolution?: string;
        durationSeconds?: number;
        startSeconds?: number;
        endSeconds?: number;
        longVideoPreference?: 'auto_multipart' | 'single_continuous';
        confirmedCreditCost?: number;
        likenessConsentAccepted?: boolean;
        model?: string;
        wardrobeSource?: string;
        wardrobeSourceA?: string;
        wardrobeSourceB?: string;
        previousGenerationId?: string;
        editMode?: 'iterative_edit';
        idempotencyKey?: string;
      };
    }
  | { type: 'buy_plan'; planId?: string }
  | {
      type: 'faceswap';
      payloadOrSceneId: string | FaceSwapGenerateRequest;
      legacyFacePhotoUrl?: string;
    }
  | { type: 'navigate_creations' }
  | { type: 'navigate_profile' };

interface AppContextType {
  // Navigation & Screens
  activeTab: 'home' | 'templates' | 'studio' | 'creations' | 'profile';
  setActiveTab: (tab: 'home' | 'templates' | 'studio' | 'creations' | 'profile') => void;
  studioSubView: 'hub' | 'avatar';
  setStudioSubView: (view: 'hub' | 'avatar') => void;
  avatarScreen: AvatarScreenId;
  setAvatarScreen: (screen: AvatarScreenId) => void;
  activeAvatarResult: AiAvatarDemoResult | null;
  setActiveAvatarResult: React.Dispatch<React.SetStateAction<AiAvatarDemoResult | null>>;
  avatarPreviewDemoMode: boolean;
  setAvatarPreviewDemoMode: (demo: boolean) => void;
  openAvatarStudio: (previewDemo?: boolean) => void;
  minimizeActiveGeneration: () => void;
  minimizeAvatarResult: () => void;
  openBackgroundJob: (gen: Generation) => void;
  backgroundJobToast: BackgroundJobToast | null;
  dismissBackgroundToast: () => void;
  notifyWhenReadyEnabled: boolean;
  notifyPermissionState: 'default' | 'granted' | 'denied' | 'unsupported';
  enableNotifyWhenReady: () => Promise<boolean>;

  // Face Swap Video
  faceSwapScenes: FaceSwapScene[];
  faceSwapCategories: string[];
  setFaceSwapScenes: React.Dispatch<React.SetStateAction<FaceSwapScene[]>>;
  refreshFaceSwapScenes: () => Promise<void>;
  selectedFaceSwapScene: FaceSwapScene | null;
  setSelectedFaceSwapScene: (scene: FaceSwapScene | null) => void;
  faceSwapModalOpen: boolean;
  setFaceSwapModalOpen: (open: boolean) => void;
  faceSwapInitialMode: FaceSwapEntryMode;
  openFaceSwapModal: (mode: FaceSwapEntryMode, scene?: FaceSwapScene | null) => void;
  faceSwapHelpOpen: boolean;
  setFaceSwapHelpOpen: (open: boolean) => void;
  faceSwapHelpPlacement: TutorialPlacementId;
  setFaceSwapHelpPlacement: (placement: TutorialPlacementId) => void;
  openFaceSwapHelp: (placement?: TutorialPlacementId) => void;
  faceSwapTutorialVideo: FaceSwapTutorialVideoConfig | null;
  tutorialsByPlacement: TutorialsByPlacement;
  tutorialGuidesByPlacement: TutorialGuidesByPlacement;
  refreshTutorials: () => Promise<void>;
  refreshFaceSwapConfig: () => Promise<void>;
  generateFaceSwapVideo: (
    payloadOrSceneId: string | FaceSwapGenerateRequest,
    legacyFacePhotoUrl?: string
  ) => Promise<GenerationResult>;

  // Templates
  templates: Template[];
  loadingTemplates: boolean;
  selectedTemplate: Template | null;
  setSelectedTemplate: (tpl: Template | null) => void;
  selectedCategory: string;
  setSelectedCategory: (cat: string) => void;
  selectedCategories: string[];
  setSelectedCategories: (cats: string[]) => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  filterType: 'all' | 'photo' | 'video';
  setFilterType: (type: 'all' | 'photo' | 'video') => void;
  likedTemplates: string[];
  toggleLikeTemplate: (templateId: string) => Promise<void>;
  refreshTemplates: () => Promise<void>;
  catalogueStatus: 'loading' | 'ready' | 'empty' | 'offline_error';

  // User & Wallet & Admin
  user: UserProfile | null;
  isAdmin: boolean;
  serverAdminVerified: boolean;
  wallet: CreditWallet | null;
  activeSubscription: UserSubscription | null;
  transactions: CreditTransaction[];
  refreshUserData: () => Promise<void>;
  updateProfile: (name: string, avatar: string) => Promise<boolean>;
  deleteAccount: () => Promise<boolean>;
  logout: () => Promise<void>;

  // Generations
  generations: Generation[];
  loadingGenerations: boolean;
  activeGeneration: Generation | null;
  setActiveGeneration: (gen: Generation | null) => void;
  createGeneration: (
    templateId: string,
    inputMediaUrl: string,
    customPrompt?: string,
    mediaDetails?: {
      inputMediaUrls?: string[];
      inputMedia?: Array<{ slotId: string; role?: string; type: string; media: string }>;
    },
    options?: {
      resolution?: string;
      durationSeconds?: number;
      startSeconds?: number;
      endSeconds?: number;
      longVideoPreference?: 'auto_multipart' | 'single_continuous';
      confirmedCreditCost?: number;
      likenessConsentAccepted?: boolean;
      model?: string;
      wardrobeSource?: string;
      wardrobeSourceA?: string;
      wardrobeSourceB?: string;
      previousGenerationId?: string;
      editMode?: 'iterative_edit';
      idempotencyKey?: string;
      selectedCustomOptionIds?: string[];
    }
  ) => Promise<GenerationResult>;
  deleteGeneration: (id: string) => Promise<void>;
  refreshGenerations: () => Promise<void>;

  // Plans & Payments
  plans: PricingPlan[];
  topUps: TopUpOption[];
  hasActivePlan: boolean;
  billingUnavailable: boolean;
  isIntroEligible: boolean;
  introOfferState: IntroOfferStatus;
  pendingIntroPayment: PendingIntroPaymentSummary | null;
  isPaying: boolean;
  /** Server-selected gateway for NEW checkouts (read-only; the server decides, never the client). */
  paymentProvider: 'cashfree' | 'unavailable';
  cashfreeMode: 'sandbox' | 'production';
  /** Read-only flag reflecting server env CASHFREE_SUBSCRIPTIONS_ENABLED && CASHFREE_DOUBLE_BONANZA_ENABLED. */
  doubleBonanzaAvailable: boolean;
  initiateCheckout: (type: 'plan' | 'topup', itemId: string, provider?: 'cashfree', phone?: string) => Promise<{ success: boolean; orderId?: string; subscriptionId?: string; customerId?: string; shortUrl?: string; isAutoPay?: boolean; alreadyReconciled?: boolean; code?: string; pendingPayment?: PendingIntroPaymentSummary; error?: string; provider?: 'cashfree'; paymentSessionId?: string; subscriptionSessionId?: string; cashfreeMode?: 'sandbox' | 'production' }>;
  verifyPayment: (orderId: string, type: 'plan' | 'topup', itemId: string, provider?: string, paymentId?: string, signature?: string, subscriptionId?: string) => Promise<{ success: boolean; error?: string }>;
  reconcilePayment: (paymentId?: string, subscriptionId?: string, orderId?: string) => Promise<{ success: boolean; message?: string; error?: string }>;
  cancelSubscription: () => Promise<boolean>;

  // High-Intent Auth Modal & Pending Action Execution
  authRestoring: boolean;
  authModalOpen: boolean;
  setAuthModalOpen: (open: boolean) => void;
  pendingAction: PendingAction | null;
  setPendingAction: (action: PendingAction | null) => void;
  triggerHighIntentAction: (action: PendingAction) => boolean;
  onAuthSuccess: (authenticatedUser: UserProfile, token: string, persistenceMode?: 'local' | 'session' | 'none') => Promise<void>;
  authPersistenceWarning: string | null;
  authDiagnostic: {
    persistenceMode: 'LOCAL' | 'SESSION' | 'NONE';
    firebaseStorageKind: AuthStorageKind | null;
    firebaseAuthUserRestored: 'YES' | 'NO';
    backendTokenPresent: 'YES' | 'NO';
    meHttpStatus: number | null;
    meErrorCode: string | null;
    storageReadBackVerified: boolean;
    origin: string;
    host: string;
    updatedAt: string;
  };

  // Modals & Sheets
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  plansModalOpen: boolean;
  setPlansModalOpen: (open: boolean) => void;
  topUpModalOpen: boolean;
  setTopUpModalOpen: (open: boolean) => void;
  insufficientCreditsModal: { open: boolean; requiredCredits: number; availableCredits: number } | null;
  setInsufficientCreditsModal: (val: { open: boolean; requiredCredits: number; availableCredits: number } | null) => void;
  supportModalOpen: boolean;
  setSupportModalOpen: (open: boolean) => void;
  feedbackModalOpen: boolean;
  setFeedbackModalOpen: (open: boolean) => void;
  legalModal: 'privacy' | 'terms' | 'refund' | 'delete' | null;
  setLegalModal: (modal: 'privacy' | 'terms' | 'refund' | 'delete' | null) => void;
  reportModalGenId: string | null;
  setReportModalGenId: (id: string | null) => void;
  transactionsModalOpen: boolean;
  setTransactionsModalOpen: (open: boolean) => void;
  templateManagerOpen: boolean;
  setTemplateManagerOpen: (open: boolean) => void;
  diagnosticsModalOpen: boolean;
  setDiagnosticsModalOpen: (open: boolean) => void;
  adminDashboardOpen: boolean;
  setAdminDashboardOpen: (open: boolean) => void;
  generationGate: { customerGenerationPaused: boolean; reason: string; updatedAt?: string };
  refreshGenerationGate: () => Promise<void>;
  aiAvatarGate: AiAvatarGateState;
  refreshAiAvatarGate: () => Promise<void>;
  aiAvatarProfiles: AiAvatarProfile[];
  loadingAiAvatarProfiles: boolean;
  refreshAiAvatarProfiles: () => Promise<void>;
  createAiAvatarProfile: (payload: {
    name: string;
    photoBase64: string;
    photoConsentAccepted: boolean;
    voiceSampleBase64?: string;
    voiceSampleName?: string;
    voiceConsentAccepted?: boolean;
  }) => Promise<{ ok: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>;
  updateAiAvatarProfile: (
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
  uploadAvatarReadyLook: (
    profileId: string,
    payload: { photoBase64: string; readyLookConsentAccepted: boolean }
  ) => Promise<{ ok: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>;
  saveAvatarPendingLook: (
    profileId: string,
    payload: { lookTemplateId: string; pendingLookConsentAccepted: boolean }
  ) => Promise<{ ok: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>;
  getAvatarPreviewLookQuote: (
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
  checkAvatarPreviewLookStatus: (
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
  prepareAvatarProfileCustomLook: (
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
  deleteAiAvatarProfile: (profileId: string) => Promise<{ ok: boolean; error?: string }>;
  getAiAvatarQuote: (payload: {
    profileId: string;
    jobSessionId: string;
    audioBase64?: string;
    audioFileName?: string;
    audioFileId?: string;
    audioRightsAcknowledged: boolean;
    visualDirection?: string;
  }) => Promise<{
    ok: boolean;
    quote?: AiAvatarQuoteResponse;
    code?: string;
    error?: string;
    status?: number;
  }>;
  startAiAvatarLipSync: (payload: {
    profileId: string;
    jobSessionId: string;
    quoteId?: string;
    audioBase64?: string;
    audioFileName?: string;
    audioFileId?: string;
    audioRightsAcknowledged: boolean;
    visualDirection?: string;
    confirmedCreditCost?: number;
    idempotencyKey?: string;
  }) => Promise<{
    ok: boolean;
    generation?: Generation;
    stage?: AiAvatarJobStage;
    quote?: AiAvatarQuoteResponse;
    remainingCredits?: number;
    submissionUnknown?: boolean;
    message?: string;
    code?: string;
    error?: string;
    status?: number;
    priceIncrease?: {
      previousCredits: number;
      newRequiredCredits: number;
      deltaCredits?: number;
      quote?: AiAvatarQuoteResponse;
    };
    requiredCredits?: number;
    currentBalance?: number;
    refunded?: boolean;
    refundStatus?: Generation['refundStatus'];
  }>;
  pollAiAvatarJob: (generationId: string) => Promise<{
    ok: boolean;
    generation?: Generation;
    stage?: AiAvatarJobStage;
    resultDeliveryUrl?: string;
    status?: number;
    error?: string;
  }>;
  reportAiAvatarGeneration: (payload: {
    generationId?: string;
    reason: string;
    details?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  getAiAvatarSpeakScriptQuote: (payload: {
    profileId: string;
    jobSessionId: string;
    voiceMode: 'preset_ai' | 'my_voice';
    voiceLanguage: 'hi-IN' | 'en-IN';
    presetVoiceId?: GeminiPresetVoiceId;
    spokenScript: string;
    voiceSpeed?: number;
    visualDirection?: string;
    audioRightsAcknowledged: boolean;
  }) => Promise<{
    ok: boolean;
    quote?: AiAvatarQuoteResponse;
    code?: string;
    error?: string;
    status?: number;
  }>;
  startAiAvatarSpeakScript: (payload: {
    profileId: string;
    jobSessionId: string;
    quoteId?: string;
    voiceMode: 'preset_ai' | 'my_voice';
    voiceLanguage: 'hi-IN' | 'en-IN';
    presetVoiceId?: GeminiPresetVoiceId;
    spokenScript: string;
    voiceSpeed?: number;
    visualDirection?: string;
    audioRightsAcknowledged: boolean;
    confirmedCreditCost?: number;
    idempotencyKey?: string;
  }) => Promise<{
    ok: boolean;
    generation?: Generation;
    stage?: AiAvatarJobStage;
    quote?: AiAvatarQuoteResponse;
    remainingCredits?: number;
    submissionUnknown?: boolean;
    message?: string;
    code?: string;
    error?: string;
    status?: number;
    priceIncrease?: {
      previousCredits: number;
      newRequiredCredits: number;
      deltaCredits?: number;
      quote?: AiAvatarQuoteResponse;
    };
    requiredCredits?: number;
    currentBalance?: number;
    refunded?: boolean;
    refundStatus?: Generation['refundStatus'];
  }>;
  fetchCustomLookTemplates: (category?: AvatarLookCategory) => Promise<{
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
  getCustomLookAvatarQuote: (payload: {
    lookTemplateId: string;
    facePhotoBase64?: string;
    faceFileId?: string;
    bodyGuidePhotoBase64?: string;
    bodyGuideFileId?: string;
    speechSource: 'upload_audio' | 'write_script';
    audioBase64?: string;
    audioFileName?: string;
    audioFileId?: string;
    voiceMode?: 'preset_ai' | 'my_voice';
    voiceLanguage?: 'hi-IN' | 'en-IN';
    presetVoiceId?: GeminiPresetVoiceId;
    voiceProfileId?: string;
    voiceSampleFileId?: string;
    spokenScript?: string;
    voiceSpeed?: number;
    performanceStyle: AvatarPerformanceStyle;
    customerInstruction?: string;
    rightsAcknowledged: boolean;
    jobSessionId?: string;
  }) => Promise<{
    ok: boolean;
    quote?: AiAvatarCustomLookQuoteResponse;
    isAdminFree?: boolean;
    code?: string;
    error?: string;
    status?: number;
  }>;
  startCustomLookAvatarGeneration: (payload: {
    quoteId?: string;
    lookTemplateId: string;
    facePhotoBase64?: string;
    faceFileId?: string;
    bodyGuidePhotoBase64?: string;
    bodyGuideFileId?: string;
    speechSource: 'upload_audio' | 'write_script';
    audioBase64?: string;
    audioFileName?: string;
    audioFileId?: string;
    voiceMode?: 'preset_ai' | 'my_voice';
    voiceLanguage?: 'hi-IN' | 'en-IN';
    presetVoiceId?: GeminiPresetVoiceId;
    voiceProfileId?: string;
    voiceSampleFileId?: string;
    spokenScript?: string;
    voiceSpeed?: number;
    performanceStyle: AvatarPerformanceStyle;
    customerInstruction?: string;
    rightsAcknowledged: boolean;
    confirmedCreditCost?: number;
    idempotencyKey: string;
  }) => Promise<{
    ok: boolean;
    generation?: Generation;
    stage?: AiAvatarJobStage;
    remainingCredits?: number;
    submissionUnknown?: boolean;
    message?: string;
    code?: string;
    error?: string;
    status?: number;
    priceIncrease?: {
      previousCredits: number;
      newRequiredCredits: number;
      deltaCredits?: number;
    };
    requiredCredits?: number;
    currentBalance?: number;
    refunded?: boolean;
    refundStatus?: Generation['refundStatus'];
  }>;
  retryCustomLookVideoOnly: (payload: {
    generationId: string;
    confirmedCreditCost?: number;
    idempotencyKey?: string;
  }) => Promise<{
    ok: boolean;
    generation?: Generation;
    stage?: AiAvatarJobStage;
    remainingCredits?: number;
    code?: string;
    error?: string;
    status?: number;
    requiredCredits?: number;
  }>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

// Resilient Response Helper for Cloud Run 502/503/504 / AI Studio Preview Proxy HTML interception
export async function safeParseJsonResponse<T = any>(
  res: Response
): Promise<{
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
  isHtml?: boolean;
  isStartupHtml?: boolean;
  isAuthHtml?: boolean;
  isRetryable?: boolean;
  contentType?: string;
  finalUrl?: string;
  redirected?: boolean;
  correlationId?: string;
  htmlTitle?: string;
}> {
  const contentType = res.headers.get('content-type') || '';
  const finalUrl = res.url || undefined;
  const redirected = Boolean(res.redirected);
  const correlationId = res.headers.get('x-correlation-id') || undefined;
  const isJson = contentType.toLowerCase().includes('application/json');

  const buildHtmlResult = (rawText: string) => {
    const titleMatch = rawText.match(/<title[^>]*>([^<]+)<\/title>/i);
    const htmlTitle = titleMatch?.[1]?.trim();
    const isServerStartupHtml =
      /starting\s*server|warming\s*up|server\s*is\s*starting|starting\s*dev\s*server/i.test(htmlTitle || '') ||
      /starting\s+server\.\.\./i.test(rawText);
    const isAuthOrSsoHtml =
      !isServerStartupHtml &&
      (redirected ||
        /accounts\.google\.com|sign\s*in|oauth|sso|session/i.test(rawText) ||
        /accounts\.google\.com/i.test(finalUrl || ''));
    return {
      ok: false,
      status: res.status,
      data: null,
      isHtml: true,
      isStartupHtml: isServerStartupHtml,
      isAuthHtml: isAuthOrSsoHtml,
      isRetryable: Boolean(isServerStartupHtml || res.status === 502 || res.status === 503 || res.status === 504),
      contentType: contentType || 'text/html',
      finalUrl,
      redirected,
      correlationId,
      htmlTitle,
      error: isServerStartupHtml
        ? `Preview server is finishing startup (${htmlTitle || 'Starting Server...'}, HTTP ${res.status || 0}). Retrying automatically — 0 credits were deducted.`
        : isAuthOrSsoHtml
        ? `Preview/gateway proxy intercepted the API request with an HTML login/auth page (${htmlTitle || 'HTML Proxy'}, HTTP ${res.status || 0}). Reload preview and retry — 0 credits were deducted.`
        : htmlTitle
        ? `Server/proxy returned HTML (${htmlTitle}, HTTP ${res.status || 0}) instead of JSON. Please retry — 0 credits were deducted.`
        : `Server/proxy returned HTML response instead of JSON (HTTP ${res.status || 0}). Please retry — 0 credits were deducted.`
    };
  };

  if (!isJson) {
    const rawText = await res.text().catch(() => '');
    const trimmed = rawText.trimStart();
    const isHtml =
      contentType.toLowerCase().includes('text/html') ||
      /^<!doctype\s+html|^<html\b|<head\b|<body\b/i.test(trimmed);

    if (res.status === 503) {
      return {
        ok: false,
        status: 503,
        data: null,
        isHtml,
        isRetryable: true,
        contentType,
        finalUrl,
        redirected,
        correlationId,
        error: 'Cloud Run service warming up (503 Service Unavailable). Please retry in a moment.'
      };
    }
    if (res.status === 502 || res.status === 504) {
      return {
        ok: false,
        status: res.status,
        data: null,
        isHtml,
        isRetryable: true,
        contentType,
        finalUrl,
        redirected,
        correlationId,
        error: `Server is restarting or warming up (HTTP ${res.status}). Please retry in a moment.`
      };
    }
    if (res.status === 429) {
      return {
        ok: false,
        status: 429,
        data: null,
        isHtml,
        isRetryable: false,
        contentType,
        finalUrl,
        redirected,
        correlationId,
        error: 'Rate limit reached temporarily (HTTP 429). Please wait a moment and reload.'
      };
    }
    if (res.status === 401) {
      return {
        ok: false,
        status: 401,
        data: null,
        isHtml,
        contentType,
        finalUrl,
        redirected,
        correlationId,
        error: 'Authentication session expired or required (401 Unauthorized).'
      };
    }
    if (isHtml) {
      return buildHtmlResult(rawText);
    }
    return {
      ok: false,
      status: res.status,
      data: null,
      isHtml: false,
      contentType,
      finalUrl,
      redirected,
      correlationId,
      error: trimmed.slice(0, 160) || `Server returned HTTP ${res.status}`
    };
  }

  const cloned = typeof res.clone === 'function' ? res.clone() : null;
  try {
    const data = await res.json();
    return {
      ok: res.ok,
      status: res.status,
      data,
      contentType,
      finalUrl,
      redirected,
      correlationId: (data as any)?.correlationId || correlationId,
      error: res.ok ? undefined : ((data as any)?.error || `HTTP ${res.status}`)
    };
  } catch {
    const fallbackText = cloned ? await cloned.text().catch(() => '') : '';
    const trimmed = fallbackText.trimStart();
    if (/^<!doctype\s+html|^<html\b|<head\b|<body\b/i.test(trimmed)) {
      return buildHtmlResult(fallbackText);
    }
    return {
      ok: false,
      status: res.status,
      data: null,
      contentType,
      finalUrl,
      redirected,
      correlationId,
      error: 'Invalid JSON response from server'
    };
  }
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeTab, setActiveTab] = useState<'home' | 'templates' | 'studio' | 'creations' | 'profile'>('home');
  const [studioSubView, setStudioSubView] = useState<'hub' | 'avatar'>('hub');
  const [avatarScreen, setAvatarScreen] = useState<AvatarScreenId>('home');
  const [activeAvatarResult, setActiveAvatarResult] = useState<AiAvatarDemoResult | null>(null);
  const [avatarPreviewDemoMode, setAvatarPreviewDemoMode] = useState<boolean>(false);
  const [backgroundJobToast, setBackgroundJobToast] = useState<BackgroundJobToast | null>(null);
  const [notifyPermissionState, setNotifyPermissionState] = useState<'default' | 'granted' | 'denied' | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });
  const [notifyWhenReadyEnabled, setNotifyWhenReadyEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return false;
    try {
      return Notification.permission === 'granted' && localStorage.getItem('ai_prime_notify_ready') !== '0';
    } catch {
      return Notification.permission === 'granted';
    }
  });
  const openAvatarStudio = useCallback((previewDemo: boolean = false) => {
    setAvatarPreviewDemoMode(previewDemo);
    setStudioSubView('avatar');
    setActiveTab('studio');
  }, []);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [catalogueStatus, setCatalogueStatus] = useState<'loading' | 'ready' | 'empty' | 'offline_error'>('loading');
  const [isAdmin, setIsAdmin] = useState<boolean>(false);
  const [serverAdminVerified, setServerAdminVerified] = useState<boolean>(false);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [selectedTemplate, setSelectedTemplate] = useState<Template | null>(null);
  const [selectedCategoryState, setSelectedCategoryState] = useState<string>('All');
  const [selectedCategoriesState, setSelectedCategoriesState] = useState<string[]>([]);

  const selectedCategory = selectedCategoryState;
  const selectedCategories = selectedCategoriesState;

  const setSelectedCategory = useCallback((cat: string) => {
    setSelectedCategoryState(cat);
    if (cat === 'All') {
      setSelectedCategoriesState([]);
    } else {
      setSelectedCategoriesState([cat]);
    }
  }, []);

  const setSelectedCategories = useCallback((cats: string[]) => {
    setSelectedCategoriesState(cats);
    if (cats.length === 1) {
      setSelectedCategoryState(cats[0]);
    } else if (cats.length === 0) {
      setSelectedCategoryState('All');
    } else {
      setSelectedCategoryState(cats[0]);
    }
  }, []);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterType, setFilterType] = useState<'all' | 'photo' | 'video'>('all');
  const [likedTemplates, setLikedTemplates] = useState<string[]>([]);

  // Face Swap Video state
  // Customers must only ever see the REAL live catalogue. We start from the last real catalogue this device
  // received (cached below) and never from built-in demo scenes. First launch + API down => empty list
  // (Home shows a neutral "Scenes loading…" card) instead of fake demo scenes.
  const [faceSwapScenes, setFaceSwapScenes] = useState<FaceSwapScene[]>(() => {
    try {
      const raw = localStorage.getItem(FACESWAP_SCENES_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) && parsed.length > 0 ? polishFaceSwapScenes<FaceSwapScene>(parsed) : [];
    } catch {
      return [];
    }
  });
  const [faceSwapCategories, setFaceSwapCategories] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FACESWAP_CATEGORIES_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return Array.isArray(parsed) ? polishFaceSwapCategories(parsed) : [];
    } catch {
      return [];
    }
  });
  const [selectedFaceSwapScene, setSelectedFaceSwapScene] = useState<FaceSwapScene | null>(null);
  const [faceSwapModalOpen, setFaceSwapModalOpen] = useState(false);
  const [faceSwapInitialMode, setFaceSwapInitialMode] = useState<FaceSwapEntryMode>('upload');
  const [faceSwapHelpOpen, setFaceSwapHelpOpen] = useState(false);
  const [faceSwapHelpPlacement, setFaceSwapHelpPlacement] = useState<TutorialPlacementId>('faceswap_studio');
  const [faceSwapTutorialVideo, setFaceSwapTutorialVideo] = useState<FaceSwapTutorialVideoConfig | null>(null);
  const [tutorialsByPlacement, setTutorialsByPlacement] = useState<TutorialsByPlacement>(
    EMPTY_TUTORIALS_BY_PLACEMENT
  );
  const [tutorialGuidesByPlacement, setTutorialGuidesByPlacement] = useState<TutorialGuidesByPlacement>(
    DEFAULT_GUIDES_BY_PLACEMENT
  );

  const openFaceSwapHelp = useCallback((placement: TutorialPlacementId = 'faceswap_studio') => {
    setFaceSwapHelpPlacement(placement);
    setFaceSwapHelpOpen(true);
  }, []);

  const openFaceSwapModal = useCallback((mode: FaceSwapEntryMode, scene: FaceSwapScene | null = null) => {
    setFaceSwapInitialMode(mode);
    setSelectedFaceSwapScene(scene);
    setFaceSwapModalOpen(true);
  }, []);

  // Clean initial user state: starts at NULL for unauthenticated visitors
  const [user, setUser] = useState<UserProfile | null>(null);
  const [wallet, setWallet] = useState<CreditWallet | null>({
    userId: '',
    balance: 0,
    lifetimeCredits: 0,
    spentCredits: 0,
    updatedAt: new Date().toISOString()
  });
  const [activeSubscription, setActiveSubscription] = useState<UserSubscription | null>(null);
  const [transactions, setTransactions] = useState<CreditTransaction[]>([]);

  // Clean initial generations: zero fake generations
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [loadingGenerations, setLoadingGenerations] = useState(false);
  const [activeGeneration, setActiveGeneration] = useState<Generation | null>(null);

  const [plans, setPlans] = useState<PricingPlan[]>(INITIAL_PLANS);
  const [topUps, setTopUps] = useState<TopUpOption[]>(INITIAL_TOP_UPS);
  const [isPaying, setIsPaying] = useState(false);
  const [paymentProvider, setPaymentProvider] = useState<'cashfree' | 'unavailable'>('unavailable');
  const [cashfreeMode, setCashfreeMode] = useState<'sandbox' | 'production'>('sandbox');
  const [doubleBonanzaAvailable, setDoubleBonanzaAvailable] = useState<boolean>(false);

  // High-Intent Action & Auth Modal
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingAction, setPendingActionState] = useState<PendingAction | null>(() => {
    try {
      const saved = typeof window !== 'undefined' ? sessionStorage.getItem(PENDING_AUTH_ACTION_STORAGE_KEY) : null;
      return saved ? (JSON.parse(saved) as PendingAction) : null;
    } catch {
      return null;
    }
  });
  const setPendingAction = useCallback((action: PendingAction | null) => {
    setPendingActionState(action);
    if (action) {
      savePendingAuthActionToStorage(action);
    } else {
      try {
        sessionStorage.removeItem(PENDING_AUTH_ACTION_STORAGE_KEY);
      } catch {}
    }
  }, []);
  const explicitLogoutRef = useRef(false);
  const sessionRecoveryInFlightRef = useRef(false);
  const sessionRecoveryAttemptedForUidRef = useRef<string | null>(null);
  const authInitializedRef = useRef(false);
  const authReadyResolveRef = useRef<(() => void) | null>(null);
  const authReadyPromiseRef = useRef<Promise<void> | null>(null);
  if (!authReadyPromiseRef.current) {
    authReadyPromiseRef.current = new Promise<void>((resolve) => {
      authReadyResolveRef.current = resolve;
    });
  }
  const [authRestoring, setAuthRestoring] = useState<boolean>(true);
  const [authPersistenceWarning, setAuthPersistenceWarning] = useState<string | null>(null);
  const [authDiagnostic, setAuthDiagnostic] = useState<{
    persistenceMode: 'LOCAL' | 'SESSION' | 'NONE';
    firebaseStorageKind: AuthStorageKind | null;
    firebaseAuthUserRestored: 'YES' | 'NO';
    backendTokenPresent: 'YES' | 'NO';
    meHttpStatus: number | null;
    meErrorCode: string | null;
    storageReadBackVerified: boolean;
    origin: string;
    host: string;
    updatedAt: string;
  }>(() => {
    const stor = getSessionStorageDiagnostics();
    const fb = getFirebaseAuthDiagnosticSnapshot();
    return {
      persistenceMode: stor.persistenceMode,
      firebaseStorageKind: null,
      firebaseAuthUserRestored: fb.firebaseAuthUserRestored,
      backendTokenPresent: stor.backendTokenPresent ? 'YES' : 'NO',
      meHttpStatus: null,
      meErrorCode: null,
      storageReadBackVerified: stor.storageReadBackVerified,
      origin: stor.origin,
      host: fb.host,
      updatedAt: new Date().toISOString()
    };
  });

  const updateAuthDiagnostic = useCallback(
    (patch: Partial<{
      persistenceMode: 'LOCAL' | 'SESSION' | 'NONE';
      firebaseStorageKind: AuthStorageKind | null;
      firebaseAuthUserRestored: 'YES' | 'NO';
      backendTokenPresent: 'YES' | 'NO';
      meHttpStatus: number | null;
      meErrorCode: string | null;
      storageReadBackVerified: boolean;
    }>) => {
      const stor = getSessionStorageDiagnostics();
      const fb = getFirebaseAuthDiagnosticSnapshot();
      setAuthDiagnostic((prev) => ({
        persistenceMode: patch.persistenceMode ?? stor.persistenceMode ?? prev.persistenceMode,
        firebaseStorageKind: patch.firebaseStorageKind ?? prev.firebaseStorageKind,
        firebaseAuthUserRestored: patch.firebaseAuthUserRestored ?? fb.firebaseAuthUserRestored,
        backendTokenPresent: patch.backendTokenPresent ?? (stor.backendTokenPresent ? 'YES' : 'NO'),
        meHttpStatus: patch.meHttpStatus !== undefined ? patch.meHttpStatus : prev.meHttpStatus,
        meErrorCode: patch.meErrorCode !== undefined ? patch.meErrorCode : prev.meErrorCode,
        storageReadBackVerified:
          patch.storageReadBackVerified !== undefined ? patch.storageReadBackVerified : stor.storageReadBackVerified,
        origin: stor.origin,
        host: fb.host,
        updatedAt: new Date().toISOString()
      }));
    },
    []
  );

  const waitForInitialFirebaseAuth = useCallback(async (timeoutMs: number = 6000): Promise<void> => {
    if (authInitializedRef.current) return;
    const readyPromise = authReadyPromiseRef.current;
    const combinedReady = Promise.allSettled([
      authPersistencePromise,
      readyPromise ?? Promise.resolve()
    ]);
    await Promise.race([
      combinedReady,
      new Promise<void>((resolve) => setTimeout(resolve, timeoutMs))
    ]);
  }, []);

  // Other Modals
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [plansModalOpen, setPlansModalOpen] = useState(false);
  const [topUpModalOpen, setTopUpModalOpen] = useState(false);
  const [insufficientCreditsModal, setInsufficientCreditsModal] = useState<{ open: boolean; requiredCredits: number; availableCredits: number } | null>(null);
  const [supportModalOpen, setSupportModalOpen] = useState(false);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | 'refund' | 'delete' | null>(null);
  const [reportModalGenId, setReportModalGenId] = useState<string | null>(null);
  const [transactionsModalOpen, setTransactionsModalOpen] = useState(false);
  const [templateManagerOpen, setTemplateManagerOpen] = useState(false);
  const [diagnosticsModalOpen, setDiagnosticsModalOpen] = useState(false);
  const [adminDashboardOpen, setAdminDashboardOpen] = useState(false);
  const [isIntroEligible, setIsIntroEligible] = useState<boolean>(true);
  const [introOfferState, setIntroOfferState] = useState<IntroOfferStatus>('eligible');
  const [pendingIntroPayment, setPendingIntroPayment] = useState<PendingIntroPaymentSummary | null>(null);
  const [billingUnavailable, setBillingUnavailable] = useState<boolean>(false);
  const [generationGate, setGenerationGate] = useState<{
    customerGenerationPaused: boolean;
    reason: string;
    updatedAt?: string;
  }>({ customerGenerationPaused: false, reason: '' });
  const [aiAvatarGate, setAiAvatarGate] = useState<AiAvatarGateState>({
    enabled: false,
    providerReady: false,
    modeAReady: false,
    modeBReady: false,
    modeBPresetReady: false,
    modeBMyVoiceReady: false,
    source: 'env_default_off',
    reason: 'AI Avatar Studio is currently unavailable (AI_AVATAR_ENABLED=false).'
  });
  const [aiAvatarProfiles, setAiAvatarProfiles] = useState<AiAvatarProfile[]>([]);
  const [loadingAiAvatarProfiles, setLoadingAiAvatarProfiles] = useState(false);

  const refreshGenerationGate = useCallback(async () => {
    try {
      const res = await fetch('/api/generation-gate');
      const parsed = await safeParseJsonResponse<any>(res);
      if (parsed.ok && parsed.data?.gate) {
        setGenerationGate({
          customerGenerationPaused: Boolean(parsed.data.gate.customerGenerationPaused),
          reason: parsed.data.gate.reason || '',
          updatedAt: parsed.data.gate.updatedAt
        });
      }
    } catch {
      // Keep current gate state if temporarily offline
    }
  }, []);

  const refreshAiAvatarGate = useCallback(async () => {
    try {
      const res = await fetch('/api/features/ai-avatar');
      const parsed = await safeParseJsonResponse<AiAvatarGateState>(res);
      if (parsed.ok && parsed.data) {
        setAiAvatarGate({
          enabled: Boolean(parsed.data.enabled),
          providerReady: Boolean(parsed.data.providerReady),
          modeAReady: Boolean(parsed.data.modeAReady),
          modeBReady: Boolean(parsed.data.modeBReady),
          modeBPresetReady: Boolean(parsed.data.modeBPresetReady),
          modeBMyVoiceReady: Boolean(parsed.data.modeBMyVoiceReady),
          headSwapEnabled: parsed.data.headSwapEnabled !== false,
          headSwapReady: parsed.data.headSwapReady !== false,
          headSwapDailyLimit: parsed.data.headSwapDailyLimit ?? 3,
          headSwapDailyRemaining: parsed.data.headSwapDailyRemaining,
          headSwapKillSwitchEnabled: Boolean(parsed.data.headSwapKillSwitchEnabled),
          headSwapKillSwitchReason: parsed.data.headSwapKillSwitchReason || '',
          headSwapSpendLimitReached: Boolean(parsed.data.headSwapSpendLimitReached),
          source: parsed.data.source || 'env_default_off',
          reason: parsed.data.reason || ''
        });
      }
    } catch {
      // Fail closed: keep AI Avatar OFF if check fails
    }
  }, []);

  useEffect(() => {
    mediaPlaybackCoordinator.setActiveScreen(activeTab);
  }, [activeTab]);

  useEffect(() => {
    const anyBlockingOverlayOpen = Boolean(
      selectedTemplate ||
      faceSwapModalOpen ||
      authModalOpen ||
      activeGeneration ||
      adminDashboardOpen ||
      diagnosticsModalOpen ||
      templateManagerOpen
    );
    mediaPlaybackCoordinator.setModalLock('app_overlay', anyBlockingOverlayOpen);
  }, [
    selectedTemplate,
    faceSwapModalOpen,
    authModalOpen,
    activeGeneration,
    adminDashboardOpen,
    diagnosticsModalOpen,
    templateManagerOpen
  ]);

  // Active Plan Check: exact parity with server isSubscriptionEntitled (enforces paidThroughAt expiry & fails closed when billingUnavailable)
  const hasActivePlan = Boolean(!billingUnavailable && isSubscriptionEntitled(activeSubscription));

  // Sync Plans and Top-Up packs from Central Server Configuration
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let res = await fetch('/api/payments/config');
        let parsed = await safeParseJsonResponse<any>(res);
        for (let retryIdx = 0; retryIdx < 3 && parsed.isRetryable && !cancelled; retryIdx++) {
          await new Promise((r) => setTimeout(r, parsed.isStartupHtml ? 1400 * (retryIdx + 1) : 900));
          res = await fetch('/api/payments/config');
          parsed = await safeParseJsonResponse<any>(res);
        }
        if (!cancelled && parsed.ok && parsed.data) {
          if (parsed.data.plans) setPlans(parsed.data.plans);
          if (parsed.data.topUps) setTopUps(parsed.data.topUps);
          setPaymentProvider(parsed.data.provider === 'cashfree' ? 'cashfree' : 'unavailable');
          setDoubleBonanzaAvailable(parsed.data.doubleBonanzaAvailable === true);
          if (parsed.data.cashfreeMode === 'production' || parsed.data.cashfreeMode === 'sandbox') {
            setCashfreeMode(parsed.data.cashfreeMode);
          }
        }
      } catch (err) {
        console.warn('[AppContext] Payment config sync note:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Auth Header Helper
  const getAuthHeaders = (): Record<string, string> => {
    const token = getStoredSessionToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  // Hydrate last verified public templates from localStorage on mount for instant offline/slow-network preview
  useEffect(() => {
    try {
      const cached = localStorage.getItem('lumina_public_templates_cache');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setTemplates((prev) => (prev.length === 0 ? polishTemplates<Template>(parsed) : prev));
          setCatalogueStatus('ready');
        }
      }
    } catch {}
  }, []);

  // Fetch Full Active Template Catalog (Publicly accessible to any visitor; protects cached catalog on proxy/offline anomalies)
  const fetchTemplates = useCallback(async () => {
    try {
      setLoadingTemplates(true);
      let res = await fetch('/api/templates');
      let parsed = await safeParseJsonResponse<any>(res);
      for (let retryIdx = 0; retryIdx < 3 && parsed.isRetryable; retryIdx++) {
        await new Promise((r) => setTimeout(r, parsed.isStartupHtml ? 1500 * (retryIdx + 1) : 900));
        res = await fetch('/api/templates');
        parsed = await safeParseJsonResponse<any>(res);
      }

      if (parsed.ok && parsed.data) {
        const incoming = Array.isArray(parsed.data?.templates) ? parsed.data.templates : [];
        const isServerOffline =
          Boolean(parsed.data?.databaseGuardBlocked) ||
          parsed.data?.catalogueStatus === 'OFFLINE';

        if (isServerOffline && incoming.length === 0) {
          setCatalogueStatus((prev) => (prev === 'ready' ? 'ready' : 'offline_error'));
          return;
        }

        const polishedIncoming = polishTemplates<Template>(incoming);
        setTemplates(polishedIncoming);
        setCatalogueStatus(incoming.length > 0 ? 'ready' : 'empty');
        if (incoming.length > 0) {
          try {
            localStorage.setItem('lumina_public_templates_cache', JSON.stringify(incoming));
          } catch {}
        }
      } else {
        setCatalogueStatus((prev) => (prev === 'ready' ? 'ready' : 'offline_error'));
      }
    } catch {
      setCatalogueStatus((prev) => (prev === 'ready' ? 'ready' : 'offline_error'));
    } finally {
      setLoadingTemplates(false);
    }
  }, []);

  useEffect(() => {
    fetchTemplates();
    refreshGenerationGate();
    refreshAiAvatarGate();
  }, [fetchTemplates, refreshGenerationGate, refreshAiAvatarGate]);

  // Auto-refresh public catalogue on window focus (throttled) and every 60s to reflect new admin publishes immediately
  const lastCatalogFocusRef = useRef<number>(0);
  useEffect(() => {
    const refreshCatalogue = () => {
      fetchTemplates();
      refreshGenerationGate();
      refreshAiAvatarGate();
    };
    const onFocus = () => {
      const now = Date.now();
      if (now - lastCatalogFocusRef.current < 15000) return;
      lastCatalogFocusRef.current = now;
      refreshCatalogue();
    };
    window.addEventListener('focus', onFocus);
    const interval = setInterval(refreshCatalogue, 60000);
    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(interval);
    };
  }, [fetchTemplates, refreshGenerationGate, refreshAiAvatarGate]);

  // Fetch Face Swap Scenes (Dynamic from server)
  const fetchFaceSwapScenes = useCallback(async () => {
    try {
      let res = await fetch('/api/faceswap/scenes');
      let parsed = await safeParseJsonResponse<any>(res);
      for (let retryIdx = 0; retryIdx < 4 && parsed.isRetryable; retryIdx++) {
        await new Promise((r) => setTimeout(r, parsed.isStartupHtml ? 1500 * (retryIdx + 1) : 1000));
        res = await fetch('/api/faceswap/scenes');
        parsed = await safeParseJsonResponse<any>(res);
      }
      if (parsed.ok && parsed.data) {
        if (Array.isArray(parsed.data.categories)) {
          const liveCategories = parsed.data.categories.filter(
            (c: any) => typeof c === 'string' && c.trim().length > 0
          );
          setFaceSwapCategories(polishFaceSwapCategories(liveCategories));
          try {
            localStorage.setItem(FACESWAP_CATEGORIES_CACHE_KEY, JSON.stringify(liveCategories));
          } catch {}
        }
        if (parsed.data.scenes && Array.isArray(parsed.data.scenes) && parsed.data.scenes.length > 0) {
          setFaceSwapScenes(polishFaceSwapScenes<FaceSwapScene>(parsed.data.scenes));
          // Remember the last REAL catalogue so a slow/offline start still shows real scenes (never demo ones).
          try {
            localStorage.setItem(FACESWAP_SCENES_CACHE_KEY, JSON.stringify(parsed.data.scenes));
          } catch {}
        }
      }
    } catch (err) {
      console.warn('[AppContext] Could not fetch face swap scenes:', err);
    }
  }, []);

  const applyTutorialsPayload = useCallback((rawTutorials: any, rawGuides?: any) => {
    if (rawTutorials && typeof rawTutorials === 'object') {
      const next = { ...EMPTY_TUTORIALS_BY_PLACEMENT };
      for (const p of ALL_TUTORIAL_PLACEMENTS) {
        next[p] = Array.isArray(rawTutorials[p]) ? rawTutorials[p] : [];
      }
      setTutorialsByPlacement(next);
    }
    if (rawGuides && typeof rawGuides === 'object') {
      const nextGuides = { ...DEFAULT_GUIDES_BY_PLACEMENT };
      for (const p of ALL_TUTORIAL_PLACEMENTS) {
        if (rawGuides[p] && typeof rawGuides[p] === 'object') {
          nextGuides[p] = { ...DEFAULT_GUIDES_BY_PLACEMENT[p], ...rawGuides[p], placement: p };
        }
      }
      setTutorialGuidesByPlacement(nextGuides);
    }
  }, []);

  const fetchTutorials = useCallback(async () => {
    try {
      let res = await fetch('/api/tutorials');
      let parsed = await safeParseJsonResponse<any>(res);
      for (let retryIdx = 0; retryIdx < 3 && parsed.isRetryable; retryIdx++) {
        await new Promise((r) => setTimeout(r, parsed.isStartupHtml ? 1400 * (retryIdx + 1) : 900));
        res = await fetch('/api/tutorials');
        parsed = await safeParseJsonResponse<any>(res);
      }
      if (parsed.ok && parsed.data) {
        applyTutorialsPayload(
          parsed.data.tutorialsByPlacement || parsed.data.tutorials,
          parsed.data.guides || parsed.data.tutorialGuidesByPlacement
        );
      }
    } catch {
      // Optional tutorial catalog
    }
  }, [applyTutorialsPayload]);

  const fetchFaceSwapConfig = useCallback(async () => {
    try {
      let res = await fetch('/api/faceswap/config');
      let parsed = await safeParseJsonResponse<any>(res);
      for (let retryIdx = 0; retryIdx < 4 && parsed.isRetryable; retryIdx++) {
        await new Promise((r) => setTimeout(r, parsed.isStartupHtml ? 1500 * (retryIdx + 1) : 1000));
        res = await fetch('/api/faceswap/config');
        parsed = await safeParseJsonResponse<any>(res);
      }
      if (parsed.ok && parsed.data?.createOwnTutorial) {
        const tut = parsed.data.createOwnTutorial as FaceSwapTutorialVideoConfig;
        if (tut.isPublished && tut.videoUrl) {
          setFaceSwapTutorialVideo(tut);
        } else {
          setFaceSwapTutorialVideo(null);
        }
      }
      if (parsed.ok && parsed.data) {
        applyTutorialsPayload(
          parsed.data.tutorialsByPlacement || parsed.data.tutorials,
          parsed.data.tutorialGuidesByPlacement || parsed.data.guides
        );
      }
    } catch {
      // Optional tutorial config
    }
  }, [applyTutorialsPayload]);

  useEffect(() => {
    fetchFaceSwapScenes();
    fetchFaceSwapConfig();
    fetchTutorials();
  }, [fetchFaceSwapScenes, fetchFaceSwapConfig, fetchTutorials]);

  const lastConfigFocusRef = useRef<number>(0);
  useEffect(() => {
    const onFocusConfig = () => {
      const now = Date.now();
      if (now - lastConfigFocusRef.current < 15000) return;
      lastConfigFocusRef.current = now;
      fetchFaceSwapScenes();
      fetchFaceSwapConfig();
      fetchTutorials();
    };
    window.addEventListener('focus', onFocusConfig);
    return () => window.removeEventListener('focus', onFocusConfig);
  }, [fetchFaceSwapScenes, fetchFaceSwapConfig, fetchTutorials]);

  // Privacy-Safe Per-Session Activity Counter (Asia/Kolkata IST · Zero PII/IP/Fingerprints)
  useEffect(() => {
    try {
      const sentKey = 'lumina_visit_pinged_session';
      if (sessionStorage.getItem(sentKey)) return;
      let visitNonce = sessionStorage.getItem('lumina_visit_nonce');
      if (!visitNonce) {
        visitNonce =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID().replace(/-/g, '')
            : `sess_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
        sessionStorage.setItem('lumina_visit_nonce', visitNonce);
      }
      sessionStorage.setItem(sentKey, '1');
      const token = getStoredSessionToken();
      fetch('/api/activity/visit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ visitNonce })
      }).catch(() => {});
    } catch {
      // Never block UI if sessionStorage/fetch unavailable
    }
  }, []);

  // Safe Client Runtime Error Reporter (Scrubbed, Rate-Limited, Ignores HMR/ResizeObserver Noise)
  useEffect(() => {
    let reportedCount = 0;
    const sendSafeReport = (rawMessage: string, errorStage: string) => {
      if (reportedCount >= 3) return;
      const msg = String(rawMessage || '').trim();
      if (!msg || /ResizeObserver loop|WebSocket|vite-hmr|Loading chunk/i.test(msg)) return;
      reportedCount += 1;
      fetch('/api/errors/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: msg.slice(0, 220),
          errorStage,
          endpoint: typeof window !== 'undefined' ? window.location.pathname : '/'
        })
      }).catch(() => {});
    };

    const onWindowError = (event: ErrorEvent) => {
      sendSafeReport(event?.message || 'Uncaught runtime error', 'window_onerror');
    };
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reasonMsg =
        event?.reason instanceof Error
          ? event.reason.message
          : typeof event?.reason === 'string'
          ? event.reason
          : 'Unhandled promise rejection';
      sendSafeReport(reasonMsg, 'unhandled_rejection');
    };

    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);
    return () => {
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, []);

  // Shared Firebase silent session recovery helper (resets UID lock on transient network/5xx failures)
  const attemptFirebaseSessionRecovery = useCallback(
    async (
      triggerSource: string,
      options?: { allowRetryForSameUid?: boolean; forceRefreshIdToken?: boolean }
    ): Promise<string | null> => {
      const fbUser = auth.currentUser;
      const allowRetryForSameUid = Boolean(options?.allowRetryForSameUid);
      if (
        !fbUser ||
        explicitLogoutRef.current ||
        sessionRecoveryInFlightRef.current ||
        (!allowRetryForSameUid && sessionRecoveryAttemptedForUidRef.current === fbUser.uid)
      ) {
        return null;
      }

      const isPasswordProvider = fbUser.providerData?.some((p) => p.providerId === 'password');
      if (isPasswordProvider && !fbUser.emailVerified) {
        setAuthRestoring(false);
        setUser(null);
        clearStoredSessionToken();
        return null;
      }

      sessionRecoveryInFlightRef.current = true;
      sessionRecoveryAttemptedForUidRef.current = fbUser.uid;
      let transientFailure = false;
      try {
        // Prefer cached valid ID token on cold PWA launch to avoid failing on slow/initializing mobile networks;
        // force a network refresh only when requested or after an explicit 401 from /api/auth/firebase-session.
        const useForcedRefresh = Boolean(options?.forceRefreshIdToken);
        let freshIdToken = await fbUser.getIdToken(useForcedRefresh);
        let recovered = await exchangeFirebaseSessionWithRetry({
          idToken: freshIdToken,
          firebaseUid: fbUser.uid,
          email: fbUser.email,
          name: fbUser.displayName,
          avatar: fbUser.photoURL,
          authPolicy: AUTH_POLICY.googleOnly ? 'google_only' : 'multi'
        });
        if (!recovered.ok && recovered.status === 401 && !useForcedRefresh) {
          freshIdToken = await fbUser.getIdToken(true);
          recovered = await exchangeFirebaseSessionWithRetry({
            idToken: freshIdToken,
            firebaseUid: fbUser.uid,
            email: fbUser.email,
            name: fbUser.displayName,
            avatar: fbUser.photoURL,
            authPolicy: AUTH_POLICY.googleOnly ? 'google_only' : 'multi'
          });
        }
        if (recovered.ok && recovered.data?.success && recovered.data?.cloudPersisted === true) {
          const persistStatus = await ensureAuthBestPersistence();
          // Always honor current durable persistence mode ('local') so a past transient 'session'/'none' flag
          // cannot permanently trap recovered tokens in volatile sessionStorage.
          const activeMode: 'local' | 'session' | 'none' =
            persistStatus.mode === 'none'
              ? 'none'
              : persistStatus.mode === 'session'
                ? 'session'
                : 'local';
          const writeRes = setStoredSessionToken(recovered.data.token, activeMode);
          if (writeRes.effectiveMode === 'session') {
            setAuthPersistenceWarning(
              persistStatus.warning ||
                'Session-only login: persistent browser storage is unavailable. Sign-in stays active only until this tab/browser closes.'
            );
          } else if (writeRes.effectiveMode === 'none') {
            setAuthPersistenceWarning(
              'Browser storage rejected the session token. Durable login is unavailable on this browser/webview.'
            );
          } else {
            setAuthPersistenceWarning(null);
          }
          updateAuthDiagnostic({
            persistenceMode: writeRes.effectiveMode === 'local' ? 'LOCAL' : writeRes.effectiveMode === 'session' ? 'SESSION' : 'NONE',
            firebaseStorageKind: persistStatus.storageKind ?? null,
            firebaseAuthUserRestored: 'YES',
            backendTokenPresent: 'YES',
            storageReadBackVerified: writeRes.readBackVerified
          });
          setUser(recovered.data.user);
          return recovered.data.token;
        }
        if (recovered.status === 0 || recovered.status >= 500) {
          transientFailure = true;
        }
        return null;
      } catch (recoverErr: any) {
        const errCode = String(recoverErr?.code || '');
        if (errCode !== 'auth/user-token-expired' && errCode !== 'auth/user-disabled' && errCode !== 'auth/invalid-user-token') {
          transientFailure = true;
        }
        console.warn(`[AppContext] Firebase silent session recovery (${triggerSource}) failed:`, recoverErr);
        return null;
      } finally {
        sessionRecoveryInFlightRef.current = false;
        if (transientFailure) {
          // Allow automatic retry on future focus, online reconnect, or refreshUserData calls
          sessionRecoveryAttemptedForUidRef.current = null;
        }
      }
    },
    [updateAuthDiagnostic]
  );

  // Fetch User & Wallet (Only if session token exists; wait for Firebase Auth restoration before declaring Guest)
  const refreshUserData = useCallback(async () => {
    const token = getStoredSessionToken();
    if (!token) {
      // Never wipe to Guest before Firebase's initial onAuthStateChanged callback runs
      if (!authInitializedRef.current) {
        updateAuthDiagnostic({ backendTokenPresent: 'NO', meHttpStatus: null, meErrorCode: null });
        return;
      }
      if (auth.currentUser && !explicitLogoutRef.current) {
        const recovered = await attemptFirebaseSessionRecovery('refresh_without_token');
        if (recovered) {
          return await refreshUserData();
        }
      }
      setUser(null);
      setWallet({ userId: '', balance: 0, lifetimeCredits: 0, spentCredits: 0, updatedAt: new Date().toISOString() });
      setActiveSubscription(null);
      setTransactions([]);
      setGenerations([]);
      setIsIntroEligible(true);
      setBillingUnavailable(false);
      setIsAdmin(false);
      setServerAdminVerified(false);
      setAuthRestoring(false);
      updateAuthDiagnostic({ backendTokenPresent: 'NO', meHttpStatus: null, meErrorCode: null });
      return;
    }

    try {
      let activeToken = token;
      let res = await protectedApiFetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${activeToken}` }
      });

      const handleConfirmedUnauthorizedMe = async (stage: string, status: number): Promise<Response | null> => {
        console.warn(`[AppContext] Server confirmed backend token invalid/expired (HTTP ${status} at ${stage}). Waiting for Firebase auth restoration before clearing.`);
        updateAuthDiagnostic({ meHttpStatus: status, meErrorCode: 'AUTH_SESSION_INVALID' });
        await waitForInitialFirebaseAuth(6000);
        const recoveredToken = await attemptFirebaseSessionRecovery(stage, { allowRetryForSameUid: true });
        if (recoveredToken) {
          activeToken = recoveredToken;
          return await protectedApiFetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${recoveredToken}` }
          });
        }
        // Only clear the backend token when Firebase recovery did not produce a valid replacement
        clearStoredSessionToken();
        updateAuthDiagnostic({ backendTokenPresent: 'NO', meHttpStatus: status, meErrorCode: 'AUTH_SESSION_INVALID' });
        setUser(null);
        setIsAdmin(false);
        setServerAdminVerified(false);
        setAuthRestoring(false);
        return null;
      };

      // Clear the token ONLY when the server explicitly confirms an invalid/expired session with HTTP 401
      if (res.status === 401) {
        const retriedRes = await handleConfirmedUnauthorizedMe('initial_me', res.status);
        if (!retriedRes) return;
        res = retriedRes;
        if (res.status === 401) {
          clearStoredSessionToken();
          updateAuthDiagnostic({ backendTokenPresent: 'NO', meHttpStatus: 401, meErrorCode: 'AUTH_SESSION_INVALID' });
          setUser(null);
          setIsAdmin(false);
          setServerAdminVerified(false);
          setAuthRestoring(false);
          return;
        }
      }

      let parsedMe = await safeParseJsonResponse<any>(res);
      for (let retryIdx = 0; retryIdx < 4 && parsedMe.isRetryable; retryIdx++) {
        await new Promise((r) => setTimeout(r, parsedMe.isStartupHtml ? 1400 * (retryIdx + 1) : 900));
        res = await protectedApiFetch('/api/auth/me', {
          headers: { Authorization: `Bearer ${activeToken}` }
        });
        if (res.status === 401) {
          const retriedResAfterTransient = await handleConfirmedUnauthorizedMe('retry_me', res.status);
          if (!retriedResAfterTransient) return;
          res = retriedResAfterTransient;
          if (res.status === 401) {
            clearStoredSessionToken();
            updateAuthDiagnostic({ backendTokenPresent: 'NO', meHttpStatus: 401, meErrorCode: 'AUTH_SESSION_INVALID' });
            setUser(null);
            setIsAdmin(false);
            setServerAdminVerified(false);
            setAuthRestoring(false);
            return;
          }
        }
        parsedMe = await safeParseJsonResponse<any>(res);
      }

      // Preserve session during temporary outages (Firestore OFFLINE, 5xx, proxy HTML, timeouts)
      if (!parsedMe.ok || !parsedMe.data) {
        updateAuthDiagnostic({
          backendTokenPresent: 'YES',
          meHttpStatus: res.status || 0,
          meErrorCode: parsedMe.data?.code || (parsedMe.isStartupHtml ? 'STARTUP_HTML' : 'TRANSIENT_ERROR')
        });
        console.warn(`[AppContext] /api/auth/me returned HTTP ${res.status} (${parsedMe.error || 'transient'}). Preserving session token for outage recovery.`);
        setAuthRestoring(false);
        return;
      }

      updateAuthDiagnostic({
        backendTokenPresent: 'YES',
        meHttpStatus: res.status,
        meErrorCode: null
      });

      const data = parsedMe.data;
      if (data?.user) {
        setUser(data.user);
        setBillingUnavailable(Boolean(data.billingUnavailable));
        if (data.wallet) setWallet(data.wallet);
        setActiveSubscription(data.activeSubscription || null);
        if (data.likedTemplates) setLikedTemplates(data.likedTemplates);
        if (typeof data.isIntroEligible === 'boolean') {
          setIsIntroEligible(data.isIntroEligible);
        }
        if (data.introOfferState === 'eligible' || data.introOfferState === 'pending_reconciliation' || data.introOfferState === 'claimed') {
          setIntroOfferState(data.introOfferState);
        }
        setPendingIntroPayment(data.pendingIntroPayment || null);

        // Server-side cryptographic admin verification:
        // Keep "/api/admin/verify" as the SOLE source of "serverAdminVerified = true".
        const isCandidateAdmin = Boolean(
          (data.isAdmin === true || data.user.role === 'admin') ||
          isAuthorizedAdminEmail(data.user.email)
        );

        if (isCandidateAdmin) {
          try {
            const adminCheckRes = await fetch('/api/admin/verify', {
              headers: { Authorization: `Bearer ${activeToken}` }
            });
            const adminParsed = await safeParseJsonResponse<any>(adminCheckRes);
            if (adminParsed.ok && adminParsed.data?.authorized === true) {
              setIsAdmin(true);
              setServerAdminVerified(true);
            } else if (
              adminCheckRes.status === 401 ||
              adminCheckRes.status === 403 ||
              (adminParsed.ok && adminParsed.data?.authorized === false)
            ) {
              setIsAdmin(false);
              setServerAdminVerified(false);
            } else {
              // Transient 5xx / proxy HTML outage during admin verify: keep current session & admin state
              console.warn(`[AppContext] /api/admin/verify transient HTTP ${adminCheckRes.status}. Preserving current admin state.`);
            }
          } catch {
            // Network outage during admin verify: preserve current session & admin state
            console.warn('[AppContext] /api/admin/verify network error. Preserving current admin state.');
          }
        } else {
          setIsAdmin(false);
          setServerAdminVerified(false);
        }
        setAuthRestoring(false);
      } else {
        console.warn('[AppContext] User record not returned in /api/auth/me. Preserving session token for recovery.');
        setAuthRestoring(false);
      }
    } catch (err) {
      updateAuthDiagnostic({ backendTokenPresent: 'YES', meHttpStatus: 0, meErrorCode: 'NETWORK_ERROR' });
      console.warn('[AppContext] Network or timeout error during session refresh. Preserving session token:', err);
      setAuthRestoring(false);
    }
  }, [attemptFirebaseSessionRecovery, updateAuthDiagnostic, waitForInitialFirebaseAuth]);

  const refreshGenerationsInFlightRef = useRef<boolean>(false);

  // Fetch Generations for Authenticated User
  const refreshGenerations = useCallback(async () => {
    const token = getStoredSessionToken();
    if (!token) {
      setGenerations([]);
      return;
    }
    if (refreshGenerationsInFlightRef.current) return;
    refreshGenerationsInFlightRef.current = true;

    try {
      setLoadingGenerations(true);
      const res = await fetch('/api/generations', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const parsed = await safeParseJsonResponse<any>(res);
      if (parsed.ok && parsed.data?.generations) {
        const nextList: Generation[] = parsed.data.generations;
        setGenerations(nextList);
        setActiveGeneration((prev) => {
          if (!prev) return prev;
          const updated = nextList.find((g) => g.id === prev.id);
          return updated || prev;
        });
      }
    } catch {
      // Keep existing
    } finally {
      refreshGenerationsInFlightRef.current = false;
      setLoadingGenerations(false);
    }
  }, []);

  useEffect(() => {
    refreshUserData();
  }, [refreshUserData]);

  // Complete mobile/PWA Google redirect sign-in and auto-recover persistent Firebase Auth sessions
  useEffect(() => {
    let isMounted = true;

    const completeRedirectAndMonitorAuth = async () => {
      try {
        const persistStatus = await ensureAuthBestPersistence();
        if (isMounted) {
          if (persistStatus.mode === 'session') {
            setAuthPersistenceWarning(
              persistStatus.warning ||
                'Session-only login: persistent browser storage is unavailable. Sign-in stays active only until this tab/browser closes.'
            );
          } else if (persistStatus.mode === 'none') {
            setAuthPersistenceWarning(
              'Persistent and session storage are blocked in this browser. Login will not survive refresh or app restart.'
            );
          }
          updateAuthDiagnostic({
            persistenceMode: persistStatus.mode === 'local' ? 'LOCAL' : persistStatus.mode === 'session' ? 'SESSION' : 'NONE',
            firebaseStorageKind: persistStatus.storageKind ?? null
          });
        }
        if (!persistStatus.persisted || persistStatus.mode !== 'local') {
          console.warn('[AppContext] Auth persistence mode:', persistStatus.mode, persistStatus.error);
        }
        const redirectResult = await getRedirectResult(auth);
        try {
          sessionStorage.removeItem(REDIRECT_AUTH_IN_PROGRESS_KEY);
        } catch {}

        if (isMounted && redirectResult?.user) {
          const isPasswordProvider = redirectResult.user.providerData?.some((p) => p.providerId === 'password');
          if (isPasswordProvider && !redirectResult.user.emailVerified) {
            clearStoredSessionToken();
            setAuthRestoring(false);
            return;
          }
          if (persistStatus.mode === 'none') {
            clearStoredSessionToken();
            setAuthRestoring(false);
            return;
          }
          explicitLogoutRef.current = false;
          sessionRecoveryInFlightRef.current = true;
          try {
            const idToken = await redirectResult.user.getIdToken();
            const sessionRes = await exchangeFirebaseSessionWithRetry({
              idToken,
              firebaseUid: redirectResult.user.uid,
              email: redirectResult.user.email,
              name: redirectResult.user.displayName,
              avatar: redirectResult.user.photoURL,
              authPolicy: AUTH_POLICY.googleOnly ? 'google_only' : 'multi'
            });
            if (isMounted && sessionRes.ok && sessionRes.data?.success && sessionRes.data?.cloudPersisted === true) {
              const resolvedMode: 'local' | 'session' = persistStatus.mode === 'session' ? 'session' : 'local';
              const writeRes = setStoredSessionToken(sessionRes.data.token, resolvedMode);
              updateAuthDiagnostic({
                persistenceMode: writeRes.effectiveMode === 'local' ? 'LOCAL' : writeRes.effectiveMode === 'session' ? 'SESSION' : 'NONE',
                firebaseStorageKind: persistStatus.storageKind ?? null,
                firebaseAuthUserRestored: 'YES',
                backendTokenPresent: 'YES',
                storageReadBackVerified: writeRes.readBackVerified
              });
              setUser(sessionRes.data.user);
              setAuthRestoring(false);
              setAuthModalOpen(false);
              await refreshUserData();
              await refreshGenerations();
            } else if (isMounted) {
              setAuthRestoring(false);
            }
          } finally {
            sessionRecoveryInFlightRef.current = false;
          }
        } else if (isMounted && authInitializedRef.current && !getStoredSessionToken() && !auth.currentUser) {
          setAuthRestoring(false);
        }
      } catch (err: any) {
        try {
          sessionStorage.removeItem(REDIRECT_AUTH_IN_PROGRESS_KEY);
        } catch {}
        if (isMounted && authInitializedRef.current && !getStoredSessionToken() && !auth.currentUser) {
          setAuthRestoring(false);
        }
        console.warn('[AppContext] getRedirectResult notice:', err?.code || err?.message);
      }
    };

    completeRedirectAndMonitorAuth();

    const triggerRecoveryIfSignedInWithoutToken = async (source: string) => {
      if (!isMounted || explicitLogoutRef.current) return;
      if (getStoredSessionToken()) return;
      if (!auth.currentUser) return;
      const recovered = await attemptFirebaseSessionRecovery(source);
      if (isMounted && recovered) {
        await refreshUserData();
      } else if (isMounted && !sessionRecoveryInFlightRef.current) {
        setAuthRestoring(false);
      }
    };

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!isMounted) return;
      authInitializedRef.current = true;
      if (authReadyResolveRef.current) {
        authReadyResolveRef.current();
        authReadyResolveRef.current = null;
      }
      updateAuthDiagnostic({ firebaseAuthUserRestored: firebaseUser ? 'YES' : 'NO' });

      if (!firebaseUser) {
        // If no Firebase user AND no backend token after initial restoration completes, ensure Guest state
        if (!getStoredSessionToken()) {
          let redirectPending = false;
          try {
            redirectPending = sessionStorage.getItem(REDIRECT_AUTH_IN_PROGRESS_KEY) === '1';
          } catch {}
          setUser(null);
          setIsAdmin(false);
          setServerAdminVerified(false);
          updateAuthDiagnostic({ backendTokenPresent: 'NO' });
          if (!redirectPending) {
            setAuthRestoring(false);
          }
        }
        return;
      }
      explicitLogoutRef.current = false;
      await triggerRecoveryIfSignedInWithoutToken('onAuthStateChanged');
    });

    const onFocusOrOnline = () => {
      triggerRecoveryIfSignedInWithoutToken('window_focus_or_online');
    };
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);

    return () => {
      isMounted = false;
      unsubscribe();
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
    };
  }, [refreshUserData, refreshGenerations, attemptFirebaseSessionRecovery, updateAuthDiagnostic]);

  const refreshAiAvatarProfiles = useCallback(async () => {
    const token = getStoredSessionToken();
    if (!token) {
      setAiAvatarProfiles([]);
      return;
    }
    try {
      setLoadingAiAvatarProfiles(true);
      const res = await fetch('/api/ai-avatar/profiles', {
        headers: { Authorization: `Bearer ${token}` }
      });
      const parsed = await safeParseJsonResponse<{ success?: boolean; profiles?: AiAvatarProfile[] }>(res);
      if (parsed.ok && Array.isArray(parsed.data?.profiles)) {
        setAiAvatarProfiles(parsed.data.profiles);
      }
    } catch {
      // Keep current list on transient error
    } finally {
      setLoadingAiAvatarProfiles(false);
    }
  }, []);

  useEffect(() => {
    if (user) {
      refreshGenerations();
      refreshAiAvatarProfiles();
    } else {
      setAiAvatarProfiles([]);
    }
  }, [user, refreshGenerations, refreshAiAvatarProfiles]);

  // Background recovery polling & cross-app foreground catch-up for processing jobs (FaceSwap, Templates, AI Avatar)
  const isGenerationInFlight = useCallback(
    (g: Generation) =>
      g.status === 'preparing' ||
      g.status === 'uploading' ||
      g.status === 'processing' ||
      g.status === 'finalizing',
    []
  );
  const hasProcessingGenerations = generations.some(isGenerationInFlight);

  const prevGenerationsStatusRef = useRef<Map<string, Generation['status']>>(new Map());
  const activeGenerationRef = useRef<Generation | null>(null);
  const activeTabRef = useRef(activeTab);
  const studioSubViewRef = useRef(studioSubView);
  const avatarScreenRef = useRef(avatarScreen);
  const activeAvatarResultRef = useRef(activeAvatarResult);
  const notifyWhenReadyEnabledRef = useRef(notifyWhenReadyEnabled);
  const lastForegroundSyncRef = useRef<number>(0);

  activeGenerationRef.current = activeGeneration;
  activeTabRef.current = activeTab;
  studioSubViewRef.current = studioSubView;
  avatarScreenRef.current = avatarScreen;
  activeAvatarResultRef.current = activeAvatarResult;
  notifyWhenReadyEnabledRef.current = notifyWhenReadyEnabled;

  const dismissBackgroundToast = useCallback(() => {
    setBackgroundJobToast(null);
  }, []);

  const minimizeActiveGeneration = useCallback(() => {
    setActiveGeneration(null);
  }, []);

  const minimizeAvatarResult = useCallback(() => {
    setAvatarScreen('home');
  }, []);

  const enableNotifyWhenReady = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifyPermissionState('unsupported');
      return false;
    }
    try {
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      setNotifyPermissionState(perm);
      const granted = perm === 'granted';
      setNotifyWhenReadyEnabled(granted);
      if (granted) {
        try {
          localStorage.setItem('ai_prime_notify_ready', '1');
        } catch {}
        // Also register for Web Push so alerts arrive when the app is closed (silent if unavailable).
        try {
          const sessionToken = getStoredSessionToken();
          if (sessionToken) {
            import('../services/notifications/pushClient')
              .then((m) => m.enablePushNotifications(sessionToken))
              .catch(() => {});
          }
        } catch {}
      }
      return granted;
    } catch {
      return false;
    }
  }, []);

  const openBackgroundJob = useCallback((gen: Generation) => {
    setBackgroundJobToast((prev) => (prev?.id === gen.id ? null : prev));
    const currentAvatarRes = activeAvatarResultRef.current;
    if (currentAvatarRes && currentAvatarRes.generationId === gen.id) {
      setActiveAvatarResult((prev) =>
        prev
          ? {
              ...prev,
              status: gen.status,
              providerStatus: gen.providerStatus,
              resultVideoUrl: gen.resultMediaUrl || prev.resultVideoUrl,
              errorMessage: gen.error || prev.errorMessage,
              refundStatus: gen.refundStatus || prev.refundStatus,
              creditCost: gen.creditCost,
              completedAt: gen.completedAt || prev.completedAt,
              headSwapFileId: gen.headSwapFileId || prev.headSwapFileId,
              headSwapPreviewUrl: gen.headSwapPreviewUrl || prev.headSwapPreviewUrl,
              videoRetryEligible: gen.videoRetryEligible ?? prev.videoRetryEligible,
              stage:
                gen.status === 'completed'
                  ? 'completed'
                  : gen.status === 'failed'
                  ? 'failed'
                  : gen.status === 'finalizing'
                  ? 'saving_result'
                  : gen.headSwapStatus === 'submitted' && !gen.providerRequestId
                  ? 'creating_look'
                  : gen.speechStatus === 'submitted' && !gen.providerRequestId
                  ? 'preparing_audio'
                  : gen.status === 'preparing'
                  ? 'preparing_audio'
                  : 'creating_video'
            }
          : prev
      );
      setStudioSubView('avatar');
      setActiveTab('studio');
      setAvatarScreen('result');
      return;
    }
    setActiveGeneration(gen);
  }, []);

  // Detect background completions/failures & keep activeAvatarResult synced from My Creations polling
  useEffect(() => {
    const prevMap = prevGenerationsStatusRef.current;
    const nextMap = new Map<string, Generation['status']>();

    for (const g of generations) {
      nextMap.set(g.id, g.status);
      const prevStatus = prevMap.get(g.id);
      if (prevStatus && (prevStatus === 'preparing' || prevStatus === 'uploading' || prevStatus === 'processing' || prevStatus === 'finalizing') && (g.status === 'completed' || g.status === 'failed')) {
        const viewingModal = activeGenerationRef.current?.id === g.id;
        const viewingAvatarResult =
          activeTabRef.current === 'studio' &&
          studioSubViewRef.current === 'avatar' &&
          avatarScreenRef.current === 'result' &&
          activeAvatarResultRef.current?.generationId === g.id;

        if (!viewingModal && !viewingAvatarResult) {
          setBackgroundJobToast({
            id: g.id,
            title: g.templateTitle,
            status: g.status,
            creditCost: g.creditCost,
            updatedAt: Date.now()
          });
          if (
            notifyWhenReadyEnabledRef.current &&
            typeof window !== 'undefined' &&
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            const notifyTitle =
              g.status === 'completed' ? 'AI Prime Studio · Creation Ready!' : 'AI Prime Studio · Generation Update';
            const notifyOptions = {
              body:
                g.status === 'completed'
                  ? `${g.templateTitle} is ready in My Creations.`
                  : `${g.templateTitle} could not finish. Any used credits were handled automatically.`,
              tag: g.id,
              icon: '/icons/icon-192.png'
            };
            try {
              // Android Chrome / PWAs only allow notifications through the service worker.
              if ('serviceWorker' in navigator && navigator.serviceWorker.ready) {
                navigator.serviceWorker.ready
                  .then((reg) => reg.showNotification(notifyTitle, notifyOptions))
                  .catch(() => {
                    try {
                      new Notification(notifyTitle, notifyOptions);
                    } catch {}
                  });
              } else {
                new Notification(notifyTitle, notifyOptions);
              }
            } catch {
              // Ignore restricted WebView Notification constructors
            }
          }
        }
      }

      const curAv = activeAvatarResultRef.current;
      if (curAv && curAv.generationId === g.id) {
        const mappedStage: AiAvatarJobStage =
          g.status === 'completed'
            ? 'completed'
            : g.status === 'failed'
            ? 'failed'
            : g.status === 'finalizing'
            ? 'saving_result'
            : g.speechStatus === 'submitted' || g.status === 'preparing'
            ? 'preparing_audio'
            : 'creating_video';
        if (
          curAv.status !== g.status ||
          curAv.stage !== mappedStage ||
          (g.resultMediaUrl && curAv.resultVideoUrl !== g.resultMediaUrl)
        ) {
          setActiveAvatarResult((prev) =>
            prev && prev.generationId === g.id
              ? {
                  ...prev,
                  status: g.status,
                  stage: mappedStage,
                  providerStatus: g.providerStatus,
                  resultVideoUrl: g.resultMediaUrl || prev.resultVideoUrl,
                  errorMessage: g.error || prev.errorMessage,
                  refundStatus: g.refundStatus || prev.refundStatus,
                  creditCost: g.creditCost,
                  chargeStatus: g.chargeStatus || prev.chargeStatus,
                  providerCostUsd:
                    g.actualProviderCostUsd ??
                    g.pricingSnapshot?.estimatedProviderCostUsd ??
                    prev.providerCostUsd,
                  usdToInrRate: g.pricingSnapshot?.usdToInrRate ?? prev.usdToInrRate,
                  completedAt: g.completedAt || prev.completedAt
                }
              : prev
          );
        }
      }
    }

    prevGenerationsStatusRef.current = nextMap;
  }, [generations]);

  useEffect(() => {
    if (!user || !hasProcessingGenerations) return;
    const interval = setInterval(() => {
      refreshGenerations();
    }, 4500);
    return () => clearInterval(interval);
  }, [user, hasProcessingGenerations, refreshGenerations]);

  // Immediate catch-up when returning from another app / unlocking phone / regaining network
  useEffect(() => {
    if (!user) return;
    const syncOnForeground = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastForegroundSyncRef.current < 2000) return;
      lastForegroundSyncRef.current = now;
      refreshGenerations();
      refreshUserData();
    };
    document.addEventListener('visibilitychange', syncOnForeground);
    window.addEventListener('focus', syncOnForeground);
    window.addEventListener('online', syncOnForeground);
    return () => {
      document.removeEventListener('visibilitychange', syncOnForeground);
      window.removeEventListener('focus', syncOnForeground);
      window.removeEventListener('online', syncOnForeground);
    };
  }, [user, refreshGenerations, refreshUserData]);

  // Real Interactive Like Toggle on Templates
  const toggleLikeTemplate = async (templateId: string) => {
    if (!user) {
      setPendingAction(null);
      setAuthModalOpen(true);
      return;
    }

    // Optimistic UI update
    const isCurrentlyLiked = likedTemplates.includes(templateId);
    setLikedTemplates((prev) =>
      isCurrentlyLiked ? prev.filter((id) => id !== templateId) : [...prev, templateId]
    );

    setTemplates((prev) =>
      prev.map((t) => {
        if (t.id === templateId) {
          return {
            ...t,
            likesCount: Math.max(0, (t.likesCount || 0) + (isCurrentlyLiked ? -1 : 1))
          };
        }
        return t;
      })
    );

    try {
      await fetch(`/api/templates/${templateId}/like`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        }
      });
    } catch (err) {
      console.warn('Like toggle sync error:', err);
    }
  };

  // High-Intent Action Trigger Helper:
  // If user is already authenticated, returns true to proceed immediately.
  // If visitor is unauthenticated, stores the pending action, opens auth modal, and returns false.
  const triggerHighIntentAction = (action: PendingAction): boolean => {
    if (user) {
      return true;
    }
    setPendingAction(action);
    setAuthModalOpen(true);
    return false;
  };

  // Called after successful Firebase authentication
  const onAuthSuccess = async (
    authenticatedUser: UserProfile,
    token: string,
    persistenceMode: 'local' | 'session' | 'none' = 'local'
  ) => {
    explicitLogoutRef.current = false;
    sessionRecoveryAttemptedForUidRef.current = null;
    const writeRes = setStoredSessionToken(token, persistenceMode);
    if (writeRes.effectiveMode === 'session') {
      setAuthPersistenceWarning(
        'Session-only login: persistent browser storage is unavailable. You may be asked to sign in again after closing the app.'
      );
    } else if (writeRes.effectiveMode === 'none') {
      setAuthPersistenceWarning(
        'Browser storage rejected the session token. Login will not survive refresh or app restart.'
      );
    } else {
      setAuthPersistenceWarning(null);
    }
    updateAuthDiagnostic({
      persistenceMode: writeRes.effectiveMode === 'local' ? 'LOCAL' : writeRes.effectiveMode === 'session' ? 'SESSION' : 'NONE',
      firebaseAuthUserRestored: auth.currentUser ? 'YES' : 'NO',
      backendTokenPresent: 'YES',
      storageReadBackVerified: writeRes.readBackVerified
    });
    setUser(authenticatedUser);
    setAuthRestoring(false);
    setAuthModalOpen(false);

    // If authenticated user is an authorized admin candidate, proactively enable pending verification
    if (authenticatedUser.role === 'admin' || isAuthorizedAdminEmail(authenticatedUser.email)) {
      setIsAdmin(true);
      try {
        const verifyRes = await fetch('/api/admin/verify', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (verifyRes.ok) {
          const vData = await verifyRes.json();
          if (vData.authorized === true) {
            setServerAdminVerified(true);
          }
        }
      } catch {}
    }

    // Authoritative server-side verification: refreshUserData() calls /api/admin/verify
    // which is the sole authoritative source of truth for isAdmin and serverAdminVerified
    await refreshUserData();
    await refreshGenerations();

    // Automatically resume the high-intent action (including across full-page mobile redirect reloads)
    const activePendingAction = pendingAction || readAndClearPendingAuthActionFromStorage();
    if (activePendingAction) {
      setPendingAction(null);

      if (activePendingAction.type === 'generate') {
        const tpl = templates.find((t) => t.id === activePendingAction.templateId);
        if (tpl) {
          setSelectedTemplate(tpl);
          if (activePendingAction.inputMediaUrl) {
            createGeneration(
              activePendingAction.templateId,
              activePendingAction.inputMediaUrl,
              activePendingAction.customPrompt,
              activePendingAction.mediaDetails,
              activePendingAction.options
            );
          }
        }
      } else if (activePendingAction.type === 'buy_plan') {
        setPlansModalOpen(true);
      } else if (activePendingAction.type === 'faceswap') {
        setFaceSwapModalOpen(true);
        generateFaceSwapVideo(activePendingAction.payloadOrSceneId, activePendingAction.legacyFacePhotoUrl);
      } else if (activePendingAction.type === 'navigate_creations') {
        setActiveTab('creations');
      } else if (activePendingAction.type === 'navigate_profile') {
        setActiveTab('profile');
      }
    }
  };

  // Profile Update
  const updateProfile = async (name: string, avatar: string): Promise<boolean> => {
    if (!user) return false;
    try {
      const res = await fetch('/api/auth/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ name, avatar })
      });
      const parsed = await safeParseJsonResponse<{ user?: UserProfile }>(res);
      if (parsed.ok && parsed.data?.user) {
        setUser(parsed.data.user);
        return true;
      }
    } catch {
      // Error
    }
    return false;
  };

  // Real Account Deletion
  const deleteAccount = async (): Promise<boolean> => {
    if (!user) return false;
    try {
      const res = await fetch('/api/auth/account', {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        explicitLogoutRef.current = true;
        setPendingAction(null);
        clearStoredSessionToken();
        try {
          await signOut(auth);
        } catch {}
        setUser(null);
        setAuthRestoring(false);
        setBillingUnavailable(false);
        setIsAdmin(false);
        setServerAdminVerified(false);
        setWallet({ userId: '', balance: 0, lifetimeCredits: 0, spentCredits: 0, updatedAt: '' });
        setGenerations([]);
        setAiAvatarProfiles([]);
        setTransactions([]);
        setActiveTab('home');
        return true;
      }
    } catch {
      // Error
    }
    return false;
  };

  // Logout
  const logout = async () => {
    explicitLogoutRef.current = true;
    setPendingAction(null);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: getAuthHeaders()
      });
    } catch {}
    clearStoredSessionToken();
    try {
      await signOut(auth);
    } catch {}
    setUser(null);
    setAuthRestoring(false);
    setBillingUnavailable(false);
    setIsAdmin(false);
    setServerAdminVerified(false);
    setWallet({ userId: '', balance: 0, lifetimeCredits: 0, spentCredits: 0, updatedAt: '' });
    setGenerations([]);
    setAiAvatarProfiles([]);
    setTransactions([]);
    setActiveTab('home');
  };

  // Create Generation (Atomic Credit Reserve)
  const createGeneration = async (
    templateId: string,
    inputMediaUrl: string,
    customPrompt?: string,
    mediaDetails?: {
      inputMediaUrls?: string[];
      inputMedia?: Array<{ slotId: string; role?: string; type: string; media: string }>;
    },
    options?: {
      resolution?: string;
      durationSeconds?: number;
      startSeconds?: number;
      endSeconds?: number;
      longVideoPreference?: 'auto_multipart' | 'single_continuous';
      confirmedCreditCost?: number;
      likenessConsentAccepted?: boolean;
      model?: string;
      wardrobeSource?: string;
      wardrobeSourceA?: string;
      wardrobeSourceB?: string;
      previousGenerationId?: string;
      editMode?: 'iterative_edit';
      idempotencyKey?: string;
      selectedCustomOptionIds?: string[];
    }
  ): Promise<GenerationResult> => {
    if (!user) {
      setPendingAction({
        type: 'generate',
        templateId,
        inputMediaUrl,
        customPrompt,
        mediaDetails,
        options
      });
      setAuthModalOpen(true);
      return { success: false, error: 'Authentication required' };
    }

    try {
      const res = await protectedApiFetch('/api/generations/create', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({
          templateId,
          inputMediaUrl,
          customPrompt,
          inputMediaUrls: mediaDetails?.inputMediaUrls,
          inputMedia: mediaDetails?.inputMedia,
          resolution: options?.resolution,
          durationSeconds: options?.durationSeconds,
          startSeconds: options?.startSeconds,
          endSeconds: options?.endSeconds,
          longVideoPreference: options?.longVideoPreference,
          confirmedCreditCost: options?.confirmedCreditCost,
          likenessConsentAccepted: options?.likenessConsentAccepted,
          model: options?.model,
          wardrobeSource: options?.wardrobeSource,
          wardrobeSourceA: options?.wardrobeSourceA,
          wardrobeSourceB: options?.wardrobeSourceB,
          previousGenerationId: options?.previousGenerationId,
          editMode: options?.editMode,
          idempotencyKey: options?.idempotencyKey,
          selectedCustomOptionIds: options?.selectedCustomOptionIds
        })
      });

      const parsed = await safeParseJsonResponse<any>(res);
      const data = parsed.data || {};
      if (parsed.ok && (data.generation || (Array.isArray(data.generations) && data.generations.length > 0))) {
        const createdList: Generation[] = Array.isArray(data.generations) && data.generations.length > 0
          ? data.generations
          : [data.generation];
        const primaryGen = data.generation || createdList[0];
        setActiveGeneration(primaryGen);
        setGenerations((prev) => {
          const createdIds = new Set(createdList.map((g) => g.id));
          return [...createdList, ...prev.filter((g) => !createdIds.has(g.id))];
        });
        if (data.remainingCredits !== undefined && wallet) {
          setWallet({ ...wallet, balance: data.remainingCredits });
        }
        await refreshUserData();
        return {
          success: true,
          generations: createdList,
          correlationId: primaryGen.id,
          timestamp: primaryGen.createdAt
        };
      } else {
        if (parsed.isHtml || !parsed.data) {
          return {
            success: false,
            error: parsed.error || `Server returned non-JSON response (HTTP ${parsed.status})`,
            errorCode: parsed.isHtml
              ? (parsed.status === 401 || parsed.redirected ? 'PREVIEW_PROXY_AUTH_HTML' : 'NON_JSON_HTML_RESPONSE')
              : `HTTP_${parsed.status || 0}`,
            httpStatus: parsed.status,
            stage: 'proxy_or_gateway',
            isHtmlResponse: Boolean(parsed.isHtml),
            contentType: parsed.contentType,
            finalUrl: parsed.finalUrl,
            redirected: parsed.redirected,
            correlationId: parsed.correlationId || `req_${Date.now()}`,
            timestamp: new Date().toISOString(),
            refunded: false
          };
        }
        if (res.status === 409 && data.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED') {
          return {
            success: false,
            error: data.error || 'Credit total updated. Please confirm to proceed.',
            errorCode: 'PRICE_INCREASE_CONFIRMATION_REQUIRED',
            httpStatus: 409,
            stage: 'pricing_confirmation',
            priceIncrease: {
              previousCredits: Number(data.previousCredits || 0),
              newRequiredCredits: Number(data.newRequiredCredits || 0),
              quote: data.quote
            },
            correlationId: data.correlationId || `req_${Date.now()}`,
            timestamp: data.timestamp || new Date().toISOString(),
            refunded: false
          };
        }
        if (data.generation) {
          setGenerations((prev) => [data.generation, ...prev.filter((g) => g.id !== data.generation.id)]);
        }
        if (data.remainingCredits !== undefined && wallet) {
          setWallet({ ...wallet, balance: data.remainingCredits });
        }
        if (data.refunded || data.generation) {
          await refreshUserData();
        }
        if (res.status === 402) {
          setInsufficientCreditsModal({
            open: true,
            requiredCredits: data.requiredCredits || 30,
            availableCredits: data.currentBalance ?? data.remainingCredits ?? wallet?.balance ?? 0
          });
        }
        return {
          success: false,
          error: data.error || parsed.error || 'Generation request failed',
          errorCode: data.code || `HTTP_${res.status}`,
          httpStatus: res.status,
          stage: data.stage || 'generation_request',
          contentType: parsed.contentType,
          finalUrl: parsed.finalUrl,
          redirected: parsed.redirected,
          correlationId: data.correlationId || data.requestId || data.generationId || parsed.correlationId || `req_${Date.now()}`,
          timestamp: data.timestamp || new Date().toISOString(),
          refunded: Boolean(data.refunded)
        };
      }
    } catch (err: any) {
      return {
        success: false,
        error: err.message || 'Network error',
        errorCode: 'NETWORK_ERROR',
        httpStatus: 0,
        stage: 'network',
        correlationId: `req_${Date.now()}`,
        timestamp: new Date().toISOString()
      };
    }
  };

  // Face Swap Generation
  const generateFaceSwapVideo = async (
    payloadOrSceneId: string | FaceSwapGenerateRequest,
    legacyFacePhotoUrl?: string
  ): Promise<GenerationResult> => {
    if (!user) {
      setPendingAction({ type: 'faceswap', payloadOrSceneId, legacyFacePhotoUrl });
      setAuthModalOpen(true);
      return { success: false, error: 'Authentication required' };
    }

    try {
      let requestBody: any;
      if (typeof payloadOrSceneId === 'string') {
        requestBody = {
          sourceVideoUrl: payloadOrSceneId,
          faceReferenceUrls: legacyFacePhotoUrl ? [legacyFacePhotoUrl] : [],
          durationSeconds: 7
        };
      } else {
        requestBody = payloadOrSceneId;
      }

      const res = await protectedApiFetch('/api/faceswap/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify(requestBody)
      });

      const parsed = await safeParseJsonResponse<any>(res);
      const data = parsed.data || {};
      if (parsed.ok && (data.generation || (Array.isArray(data.generations) && data.generations.length > 0))) {
        const createdList: Generation[] = Array.isArray(data.generations) && data.generations.length > 0
          ? data.generations
          : [data.generation];
        const primaryGen = data.generation || createdList[0];
        setActiveGeneration(primaryGen);
        setGenerations((prev) => {
          const createdIds = new Set(createdList.map((g) => g.id));
          return [...createdList, ...prev.filter((g) => !createdIds.has(g.id))];
        });
        if (data.remainingCredits !== undefined && wallet) {
          setWallet({ ...wallet, balance: data.remainingCredits });
        }
        await refreshUserData();
        return {
          success: true,
          generations: createdList,
          correlationId: primaryGen.id,
          timestamp: primaryGen.createdAt
        };
      } else {
        if (parsed.isHtml || !parsed.data) {
          return {
            success: false,
            error: parsed.error || `Server returned non-JSON response (HTTP ${parsed.status})`,
            errorCode: parsed.isHtml
              ? (parsed.status === 401 || parsed.redirected ? 'PREVIEW_PROXY_AUTH_HTML' : 'NON_JSON_HTML_RESPONSE')
              : `HTTP_${parsed.status || 0}`,
            httpStatus: parsed.status,
            stage: 'proxy_or_gateway',
            isHtmlResponse: Boolean(parsed.isHtml),
            contentType: parsed.contentType,
            finalUrl: parsed.finalUrl,
            redirected: parsed.redirected,
            correlationId: parsed.correlationId || `fsv_${Date.now()}`,
            timestamp: new Date().toISOString(),
            refunded: false
          };
        }
        if (res.status === 409 && data.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED') {
          return {
            success: false,
            error: data.error || 'Credit total updated. Please confirm to proceed.',
            errorCode: 'PRICE_INCREASE_CONFIRMATION_REQUIRED',
            httpStatus: 409,
            stage: 'pricing_confirmation',
            priceIncrease: {
              previousCredits: Number(data.previousCredits || 0),
              newRequiredCredits: Number(data.newRequiredCredits || 0),
              quote: data.quote
            },
            correlationId: data.correlationId || `fsv_${Date.now()}`,
            timestamp: data.timestamp || new Date().toISOString(),
            refunded: false
          };
        }
        if (data.generation) {
          setGenerations((prev) => [data.generation, ...prev.filter((g) => g.id !== data.generation.id)]);
        }
        if (data.remainingCredits !== undefined && wallet) {
          setWallet({ ...wallet, balance: data.remainingCredits });
        }
        if (data.refunded || data.generation) {
          await refreshUserData();
        }
        if (res.status === 402) {
          setInsufficientCreditsModal({
            open: true,
            requiredCredits: data.requiredCredits || 214,
            availableCredits: data.currentBalance ?? data.remainingCredits ?? wallet?.balance ?? 0
          });
        }
        return {
          success: false,
          error: data.error || parsed.error || 'Face swap request failed',
          errorCode: data.code || `HTTP_${res.status}`,
          httpStatus: res.status,
          stage: data.stage || 'validation',
          contentType: parsed.contentType,
          finalUrl: parsed.finalUrl,
          redirected: parsed.redirected,
          correlationId: data.correlationId || data.requestId || parsed.correlationId || `fsv_${Date.now()}`,
          timestamp: data.timestamp || new Date().toISOString(),
          refunded: Boolean(data.refunded)
        };
      }
    } catch (err: any) {
      return {
        success: false,
        error: err.message || 'Network error',
        errorCode: 'NETWORK_ERROR',
        httpStatus: 0,
        stage: 'network',
        correlationId: `fsv_${Date.now()}`,
        timestamp: new Date().toISOString()
      };
    }
  };

  // Delete Generation
  const deleteGeneration = async (id: string): Promise<void> => {
    try {
      await fetch(`/api/generations/${id}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      setGenerations((prev) => prev.filter((g) => g.id !== id));
      if (activeGeneration?.id === id) {
        setActiveGeneration(null);
      }
    } catch (err) {
      console.error('Delete generation error:', err);
    }
  };

  // Auto-Reconciliation of Pending Payments on App Mount or Network Online Event
  useEffect(() => {
    const attemptPendingReconciliation = async () => {
      try {
        const rawPending = localStorage.getItem('lumina_pending_payment');
        if (!rawPending) return;
        const pending = JSON.parse(rawPending);
        if (pending && (pending.paymentId || pending.subscriptionId || pending.orderId)) {
          console.log('[Payment Resilience] Auto-reconciling pending payment from storage:', pending);
          const recon = await reconcilePayment(pending.paymentId, pending.subscriptionId, pending.orderId);
          if (recon.success) {
            console.log('[Payment Resilience] Auto-reconciliation succeeded:', recon.message);
            localStorage.removeItem('lumina_pending_payment');
          }
        }
      } catch (e) {
        console.warn('[Payment Resilience] Auto-reconciliation check error:', e);
      }
    };

    attemptPendingReconciliation();
    window.addEventListener('online', attemptPendingReconciliation);
    return () => window.removeEventListener('online', attemptPendingReconciliation);
  }, []);

  // Cashfree return handling: the customer comes back from Cashfree's hosted page (UPI AutoPay mandate / checkout) with
  // `?payment_return=cashfree[_sub]&cf_...=<id>`. These markers are only a hint — the SERVER re-reads Cashfree to decide
  // whether anything was paid. Pending bank approvals are polled for a short while; the rest is finished by the webhook.
  useEffect(() => {
    if (!user?.id) return;
    const ret = readCashfreeReturnParams(window.location.search);
    let pendingCashfree: { orderId?: string; subscriptionId?: string } | null = null;
    if (!ret) {
      try {
        const raw = localStorage.getItem('lumina_pending_payment');
        const stored = raw ? JSON.parse(raw) : null;
        if (stored && stored.provider === 'cashfree' && (stored.orderId || stored.subscriptionId)) {
          pendingCashfree = { orderId: stored.orderId, subscriptionId: stored.subscriptionId };
        }
      } catch {}
    }
    const target = ret
      ? { orderId: ret.orderId, subscriptionId: ret.subscriptionId }
      : pendingCashfree;
    if (!target) return;

    let cancelled = false;
    (async () => {
      const maxAttempts = ret ? 8 : 1;
      for (let attempt = 0; attempt < maxAttempts && !cancelled; attempt++) {
        const result = await reconcilePayment(undefined, target.subscriptionId, target.orderId);
        if (result.success) {
          try { localStorage.removeItem('lumina_pending_payment'); } catch {}
          break;
        }
        if (ret && attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 5000));
        } else if (ret) {
          // Not confirmed yet: keep a recovery marker so the app retries later; never assume success.
          try {
            localStorage.setItem('lumina_pending_payment', JSON.stringify({
              orderId: target.orderId || target.subscriptionId,
              subscriptionId: target.subscriptionId,
              provider: 'cashfree',
              timestamp: Date.now()
            }));
          } catch {}
        }
      }
      if (ret && !cancelled) clearCashfreeReturnParams();
    })();
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  // Cashfree renewal safety net. Cashfree does not replay missed subscription webhooks and the server has no scheduler,
  // so a weekly/monthly renewal whose webhook never arrived would otherwise stay unpaid in our records until the user
  // acted. When a Cashfree subscription's next charge date has passed, ask the SERVER to re-read Cashfree (the same
  // /api/payments/reconcile path: server-to-server check, keyed lock, exactly-once ledger). This never decides anything
  // on the client, is throttled per subscription (about 6 hours) and does nothing for Razorpay or finished subscriptions.
  useEffect(() => {
    if (!user?.id || !activeSubscription) return;
    if (activeSubscription.provider !== 'cashfree') return;
    if (activeSubscription.cancelledAt) return;
    if (!['active', 'past_due', 'grace_period', 'on_hold', 'payment_failed'].includes(String(activeSubscription.status))) return;
    const subscriptionId = activeSubscription.subscriptionId || activeSubscription.mandateId;
    const nextChargeMs = Date.parse(String(activeSubscription.nextChargeAt || ''));
    if (!subscriptionId || !Number.isFinite(nextChargeMs) || Date.now() < nextChargeMs) return;

    const throttleKey = `lumina_cf_renewal_check_${subscriptionId}`;
    try {
      // Another purchase is being recovered; let that flow finish first so its marker is not cleared by this check.
      // A stale marker (older than 24h, or without a timestamp) must not disable the renewal check forever.
      const rawPending = localStorage.getItem('lumina_pending_payment');
      if (rawPending) {
        let markerTs = 0;
        try { markerTs = Number(JSON.parse(rawPending)?.timestamp) || 0; } catch {}
        if (markerTs && Date.now() - markerTs < CASHFREE_PENDING_MARKER_FRESH_MS) return;
      }
      const last = Number(localStorage.getItem(throttleKey) || 0);
      if (Number.isFinite(last) && Date.now() - last < CASHFREE_RENEWAL_CHECK_INTERVAL_MS) return;
      localStorage.setItem(throttleKey, String(Date.now()));
    } catch {
      // Storage unavailable: skip rather than risk a request on every render.
      return;
    }

    reconcilePayment(undefined, subscriptionId).catch((e) => {
      console.warn('[Cashfree renewal check] failed:', e);
    });
  }, [user?.id, activeSubscription?.provider, activeSubscription?.subscriptionId, activeSubscription?.mandateId, activeSubscription?.nextChargeAt, activeSubscription?.status, activeSubscription?.cancelledAt]);

  // Initiate Cashfree Checkout Order / Subscription (server selects provider; Razorpay is disabled for new payments)
  const initiateCheckout = async (
    type: 'plan' | 'topup',
    itemId: string,
    provider: 'cashfree' = 'cashfree',
    phone?: string
  ): Promise<{ success: boolean; orderId?: string; subscriptionId?: string; customerId?: string; shortUrl?: string; isAutoPay?: boolean; alreadyReconciled?: boolean; code?: string; pendingPayment?: PendingIntroPaymentSummary; error?: string; provider?: 'cashfree'; paymentSessionId?: string; subscriptionSessionId?: string; cashfreeMode?: 'sandbox' | 'production' }> => {
    if (!user) {
      setPendingAction({ type: 'buy_plan', planId: itemId });
      setAuthModalOpen(true);
      return { success: false, error: 'Authentication required' };
    }

    try {
      setIsPaying(true);
      const res = await fetch('/api/payments/checkout/order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ type, planId: itemId, topUpId: itemId, itemId, provider, phone })
      });
      const parsed = await safeParseJsonResponse<{
        orderId?: string;
        subscriptionId?: string;
        customerId?: string;
        shortUrl?: string;
        isAutoPay?: boolean;
        alreadyReconciled?: boolean;
        code?: string;
        pendingPayment?: PendingIntroPaymentSummary;
        error?: string;
        provider?: string;
        paymentSessionId?: string;
        subscriptionSessionId?: string;
        cashfreeMode?: string;
      }>(res);
      setIsPaying(false);

      if (parsed.ok && parsed.data?.alreadyReconciled) {
        await refreshUserData();
        return {
          success: true,
          alreadyReconciled: true
        };
      }

      if (parsed.ok && parsed.data && parsed.data.provider === 'cashfree' && (parsed.data.orderId || parsed.data.subscriptionId)) {
        return {
          success: true,
          orderId: parsed.data.orderId,
          subscriptionId: parsed.data.subscriptionId,
          customerId: parsed.data.customerId,
          shortUrl: parsed.data.shortUrl,
          isAutoPay: Boolean(parsed.data.isAutoPay || parsed.data.subscriptionId),
          provider: 'cashfree',
          paymentSessionId: parsed.data.paymentSessionId,
          subscriptionSessionId: parsed.data.subscriptionSessionId,
          cashfreeMode: parsed.data.cashfreeMode === 'production' ? 'production' : parsed.data.cashfreeMode === 'sandbox' ? 'sandbox' : undefined
        };
      } else {
        if (parsed.data?.code === 'INTRO_PAYMENT_PENDING_RECONCILIATION' || parsed.data?.code === 'INTRO_OFFER_ALREADY_USED') {
          await refreshUserData();
        }
        return {
          success: false,
          code: parsed.data?.code,
          pendingPayment: parsed.data?.pendingPayment,
          error: parsed.error || 'Failed to create payment order or mandate'
        };
      }
    } catch (err: any) {
      setIsPaying(false);
      return { success: false, error: err.message || 'Payment initiation error' };
    }
  };

  // Verify Real Razorpay Payment Signature & Subscription Mandate
  const verifyPayment = async (
    orderId: string,
    type: 'plan' | 'topup',
    itemId: string,
    provider: string = 'razorpay',
    paymentId?: string,
    signature?: string,
    subscriptionId?: string
  ): Promise<{ success: boolean; error?: string }> => {
    // Record pending payment in localStorage to survive transient 503 or network drop
    try {
      localStorage.setItem(
        'lumina_pending_payment',
        JSON.stringify({
          orderId,
          type,
          itemId,
          provider,
          paymentId,
          signature,
          subscriptionId,
          timestamp: Date.now()
        })
      );
    } catch {}

    try {
      const res = await fetch('/api/payments/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({
          orderId,
          type,
          itemId,
          provider,
          paymentId,
          signature,
          subscriptionId
        })
      });
      const parsed = await safeParseJsonResponse<{
        success: boolean;
        error?: string;
        wallet?: CreditWallet;
        subscription?: UserSubscription;
      }>(res);
      setIsPaying(false);

      if (parsed.ok && parsed.data?.success) {
        localStorage.removeItem('lumina_pending_payment');
        if (parsed.data.wallet) setWallet(parsed.data.wallet);
        if (parsed.data.subscription) setActiveSubscription(parsed.data.subscription);
        await refreshUserData();
        return { success: true };
      }

      return {
        success: false,
        error: parsed.error || 'Payment verification pending. If money was debited, your credits will activate automatically.'
      };
    } catch (err: any) {
      console.error('Payment verify error:', err);
      setIsPaying(false);
      return {
        success: false,
        error: err.message || 'Network error during verification. Your payment is saved and will auto-reconcile.'
      };
    }
  };

  // Idempotent Customer Payment Reconciliation
  const reconcilePayment = async (
    paymentId?: string,
    subscriptionId?: string,
    orderId?: string
  ): Promise<{ success: boolean; message?: string; error?: string }> => {
    try {
      const res = await fetch('/api/payments/reconcile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ paymentId, subscriptionId, orderId })
      });
      const parsed = await safeParseJsonResponse<{
        success: boolean;
        message?: string;
        error?: string;
        wallet?: CreditWallet;
        subscription?: UserSubscription;
      }>(res);

      if (parsed.ok && parsed.data?.success) {
        localStorage.removeItem('lumina_pending_payment');
        if (parsed.data.wallet) setWallet(parsed.data.wallet);
        if (parsed.data.subscription) setActiveSubscription(parsed.data.subscription);
        await refreshUserData();
        return { success: true, message: parsed.data.message };
      }
      return { success: false, error: parsed.error || 'Reconciliation failed' };
    } catch (err: any) {
      return { success: false, error: err.message || 'Network error during reconciliation' };
    }
  };

  // Cancel Subscription
  const cancelSubscription = async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/subscription/cancel', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        }
      });
      const parsed = await safeParseJsonResponse<{ success?: boolean }>(res);
      // A 202 "cancellation pending" reply (Cashfree accepted but not yet confirmed) is NOT a success.
      if (parsed.ok && parsed.data?.success !== false && parsed.status !== 202) {
        await refreshUserData();
        return true;
      }
      if (parsed.ok) {
        await refreshUserData();
      }
    } catch (err) {
      console.error('Subscription cancellation error:', err);
    }
    return false;
  };

  const createAiAvatarProfile: AppContextType['createAiAvatarProfile'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to save an Avatar Profile.' };
    }
    try {
      const res = await fetch('/api/ai-avatar/profiles', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify(payload)
      });
      const parsed = await safeParseJsonResponse<{ success?: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>(res);
      if (parsed.ok && parsed.data?.profile) {
        const saved = parsed.data.profile;
        setAiAvatarProfiles((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
        return { ok: true, profile: saved };
      }
      return {
        ok: false,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Could not save Avatar Profile.'
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error saving Avatar Profile.' };
    }
  };

  const updateAiAvatarProfile: AppContextType['updateAiAvatarProfile'] = async (profileId, payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to update this Avatar Profile.' };
    }
    try {
      const res = await fetch(`/api/ai-avatar/profiles/${encodeURIComponent(profileId)}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify(payload)
      });
      const parsed = await safeParseJsonResponse<{ success?: boolean; profile?: AiAvatarProfile; code?: string; error?: string }>(res);
      if (parsed.ok && parsed.data?.profile) {
        const updated = parsed.data.profile;
        setAiAvatarProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        return { ok: true, profile: updated };
      }
      return {
        ok: false,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Could not update Avatar Profile.'
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error updating Avatar Profile.' };
    }
  };

  const uploadAvatarReadyLook: AppContextType['uploadAvatarReadyLook'] = async (profileId, payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to upload a Ready Look photo.' };
    }
    try {
      const res = await fetch(`/api/ai-avatar/profiles/${encodeURIComponent(profileId)}/ready-look`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({
          photoBase64: payload.photoBase64,
          readyLookConsentAccepted: payload.readyLookConsentAccepted
        })
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        profile?: AiAvatarProfile;
        code?: string;
        error?: string;
      }>(res);
      if (parsed.ok && parsed.data?.profile) {
        const updated = parsed.data.profile;
        setAiAvatarProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        return { ok: true, profile: updated };
      }
      return {
        ok: false,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Could not save your Ready Look photo.'
      };
    } catch (err: any) {
      return { ok: false, code: 'NETWORK_ERROR', error: err?.message || 'Network error uploading Ready Look.' };
    }
  };

  const saveAvatarPendingLook: AppContextType['saveAvatarPendingLook'] = async (profileId, payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to save your look selection.' };
    }
    try {
      const res = await fetch(`/api/ai-avatar/profiles/${encodeURIComponent(profileId)}/pending-look`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({
          lookTemplateId: payload.lookTemplateId,
          pendingLookConsentAccepted: payload.pendingLookConsentAccepted
        })
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        profile?: AiAvatarProfile;
        code?: string;
        error?: string;
      }>(res);
      if (parsed.ok && parsed.data?.profile) {
        const updated = parsed.data.profile;
        setAiAvatarProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        return { ok: true, profile: updated };
      }
      return {
        ok: false,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Could not save your look selection.'
      };
    } catch (err: any) {
      return { ok: false, code: 'NETWORK_ERROR', error: err?.message || 'Network error saving look selection.' };
    }
  };

  const getAvatarPreviewLookQuote: AppContextType['getAvatarPreviewLookQuote'] = async (profileId, lookTemplateId) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to preview look pricing.' };
    }
    try {
      const res = await fetch(
        `/api/ai-avatar/profiles/${encodeURIComponent(profileId)}/prepare-custom-look/quote?lookTemplateId=${encodeURIComponent(lookTemplateId)}`,
        {
          method: 'GET',
          headers: { ...getAuthHeaders() }
        }
      );
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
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
      }>(res);
      if (parsed.ok && parsed.data?.quote) {
        return { ok: true, quote: parsed.data.quote };
      }
      return {
        ok: false,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Could not load setup pricing.'
      };
    } catch (err: any) {
      return { ok: false, code: 'NETWORK_ERROR', error: err?.message || 'Network error loading setup pricing.' };
    }
  };

  const checkAvatarPreviewLookStatus: AppContextType['checkAvatarPreviewLookStatus'] = async (profileId, jobId) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to check status.' };
    }
    try {
      const res = await fetch(
        `/api/ai-avatar/profiles/${encodeURIComponent(profileId)}/prepare-custom-look/status?jobId=${encodeURIComponent(jobId)}`,
        {
          method: 'GET',
          headers: { ...getAuthHeaders() }
        }
      );
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        status?: string;
        profile?: AiAvatarProfile;
        refunded?: boolean;
        remainingCredits?: number;
        code?: string;
        error?: string;
      }>(res);
      if (typeof parsed.data?.remainingCredits === 'number') {
        const bal = parsed.data.remainingCredits;
        setUser((prev) => (prev ? { ...prev, credits: bal } : prev));
      }
      if (parsed.data?.profile) {
        const updated = parsed.data.profile;
        setAiAvatarProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      }
      if (parsed.ok) {
        return {
          ok: true,
          status: parsed.data?.status,
          profile: parsed.data?.profile,
          refunded: parsed.data?.refunded,
          remainingCredits: parsed.data?.remainingCredits
        };
      }
      return {
        ok: false,
        status: parsed.data?.status,
        refunded: parsed.data?.refunded,
        remainingCredits: parsed.data?.remainingCredits,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Could not check look status.'
      };
    } catch (err: any) {
      return { ok: false, code: 'NETWORK_ERROR', error: err?.message || 'Network error checking look status.' };
    }
  };

  const prepareAvatarProfileCustomLook: AppContextType['prepareAvatarProfileCustomLook'] = async (
    profileId,
    payload
  ) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to create a Custom Look Avatar.' };
    }
    try {
      const res = await protectedApiFetch(`/api/ai-avatar/profiles/${encodeURIComponent(profileId)}/prepare-custom-look`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({
          lookTemplateId: payload.lookTemplateId,
          headSwapConsentAccepted: payload.headSwapConsentAccepted,
          ...(typeof payload.confirmedCreditCost === 'number' ? { confirmedCreditCost: payload.confirmedCreditCost } : {}),
          ...(payload.idempotencyKey ? { idempotencyKey: payload.idempotencyKey } : {})
        })
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        status?: string;
        submissionUnknown?: boolean;
        previewJobId?: string;
        refunded?: boolean;
        remainingCredits?: number;
        profile?: AiAvatarProfile;
        headSwapCustomerCredits?: number;
        code?: string;
        error?: string;
      }>(res);
      if (typeof parsed.data?.remainingCredits === 'number') {
        const bal = parsed.data.remainingCredits;
        setUser((prev) => (prev ? { ...prev, credits: bal } : prev));
      }
      if (parsed.ok && parsed.data?.profile) {
        const updated = parsed.data.profile;
        setAiAvatarProfiles((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        return {
          ok: true,
          status: parsed.data.status || 'completed',
          profile: updated,
          headSwapCustomerCredits: parsed.data.headSwapCustomerCredits ?? 0,
          remainingCredits: parsed.data.remainingCredits
        };
      }
      if (res.status === 202 || parsed.data?.submissionUnknown) {
        return {
          ok: false,
          status: parsed.data?.status || 'submission_unknown',
          submissionUnknown: true,
          previewJobId: parsed.data?.previewJobId,
          remainingCredits: parsed.data?.remainingCredits,
          code: parsed.data?.code || 'SUBMISSION_UNKNOWN',
          error: parsed.data?.error || 'Your look is taking longer than expected. Tap Check Status to verify.'
        };
      }
      return {
        ok: false,
        status: parsed.data?.status,
        previewJobId: parsed.data?.previewJobId,
        refunded: parsed.data?.refunded,
        remainingCredits: parsed.data?.remainingCredits,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Could not create your Custom Look right now.'
      };
    } catch (err: any) {
      return {
        ok: false,
        code: 'NETWORK_ERROR',
        error: err?.message || 'Network error preparing Custom Look.'
      };
    }
  };

  const deleteAiAvatarProfile: AppContextType['deleteAiAvatarProfile'] = async (profileId) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to delete this Avatar Profile.' };
    }
    try {
      const res = await fetch(`/api/ai-avatar/profiles/${encodeURIComponent(profileId)}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      const parsed = await safeParseJsonResponse<{ success?: boolean; error?: string }>(res);
      if (parsed.ok) {
        setAiAvatarProfiles((prev) => prev.filter((p) => p.id !== profileId));
        return { ok: true };
      }
      return { ok: false, error: parsed.data?.error || parsed.error || 'Could not delete Avatar Profile.' };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error deleting Avatar Profile.' };
    }
  };

  const getAiAvatarQuote: AppContextType['getAiAvatarQuote'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to preview live pricing.' };
    }
    try {
      const res = await fetch('/api/ai-avatar/quote', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ mode: 'lip_sync', ...payload })
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        quote?: AiAvatarQuoteResponse;
        code?: string;
        error?: string;
      }>(res);
      if (parsed.ok && parsed.data?.quote) {
        return { ok: true, quote: parsed.data.quote, status: res.status };
      }
      return {
        ok: false,
        status: res.status,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Unable to compute price quote.'
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error calculating quote.' };
    }
  };

  const startAiAvatarLipSync: AppContextType['startAiAvatarLipSync'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to generate AI Avatar video.' };
    }
    try {
      const res = await protectedApiFetch('/api/ai-avatar/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ mode: 'lip_sync', ...payload })
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        generation?: Generation;
        stage?: AiAvatarJobStage;
        quote?: AiAvatarQuoteResponse;
        remainingCredits?: number;
        refunded?: boolean;
        refundStatus?: Generation['refundStatus'];
        submissionUnknown?: boolean;
        message?: string;
        code?: string;
        error?: string;
        priceIncrease?: {
          previousCredits: number;
          newRequiredCredits: number;
          deltaCredits?: number;
          quote?: AiAvatarQuoteResponse;
        };
        requiredCredits?: number;
        currentBalance?: number;
      }>(res);
      const data = parsed.data || {};
      if (parsed.ok && data.generation) {
        const gen = data.generation;
        setGenerations((prev) => [gen, ...prev.filter((g) => g.id !== gen.id)]);
        if (typeof data.remainingCredits === 'number' && wallet) {
          setWallet({ ...wallet, balance: data.remainingCredits });
        }
        await refreshUserData();
        await refreshGenerations();
        return {
          ok: true,
          generation: gen,
          stage: data.stage,
          quote: data.quote,
          remainingCredits: data.remainingCredits,
          submissionUnknown: Boolean(data.submissionUnknown),
          message: data.message,
          status: res.status
        };
      }
      if (res.status === 402 && data.code === 'INSUFFICIENT_CREDITS') {
        setInsufficientCreditsModal({
          open: true,
          requiredCredits: Number(data.requiredCredits || 0),
          availableCredits: Number(data.currentBalance ?? wallet?.balance ?? 0)
        });
      }
      if (typeof data.remainingCredits === 'number' && wallet) {
        setWallet({ ...wallet, balance: data.remainingCredits });
      }
      if (data.generation) {
        setGenerations((prev) => [data.generation!, ...prev.filter((g) => g.id !== data.generation!.id)]);
        await refreshUserData();
      }
      return {
        ok: false,
        status: res.status,
        code: data.code,
        error: data.error || parsed.error || 'Could not start Lip-Sync generation.',
        priceIncrease: data.priceIncrease,
        requiredCredits: data.requiredCredits,
        currentBalance: data.currentBalance,
        generation: data.generation,
        remainingCredits: data.remainingCredits,
        refunded: Boolean(data.refunded),
        refundStatus: data.refundStatus ?? data.generation?.refundStatus,
        submissionUnknown: Boolean(data.submissionUnknown)
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error starting Lip-Sync generation.' };
    }
  };

  const getAiAvatarSpeakScriptQuote: AppContextType['getAiAvatarSpeakScriptQuote'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to preview live pricing.' };
    }
    try {
      const res = await fetch('/api/ai-avatar/quote', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ mode: 'speak_script', ...payload })
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        quote?: AiAvatarQuoteResponse;
        code?: string;
        error?: string;
      }>(res);
      if (parsed.ok && parsed.data?.quote) {
        return { ok: true, quote: parsed.data.quote, status: res.status };
      }
      return {
        ok: false,
        status: res.status,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Unable to compute Speak My Script price quote.'
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error calculating quote.' };
    }
  };

  const startAiAvatarSpeakScript: AppContextType['startAiAvatarSpeakScript'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to generate AI Avatar video.' };
    }
    try {
      const res = await protectedApiFetch('/api/ai-avatar/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({ mode: 'speak_script', ...payload })
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        generation?: Generation;
        stage?: AiAvatarJobStage;
        quote?: AiAvatarQuoteResponse;
        remainingCredits?: number;
        refunded?: boolean;
        refundStatus?: Generation['refundStatus'];
        submissionUnknown?: boolean;
        message?: string;
        code?: string;
        error?: string;
        priceIncrease?: {
          previousCredits: number;
          newRequiredCredits: number;
          deltaCredits?: number;
          quote?: AiAvatarQuoteResponse;
        };
        requiredCredits?: number;
        currentBalance?: number;
      }>(res);
      const data = parsed.data || {};
      if (parsed.ok && data.generation) {
        const gen = data.generation;
        setGenerations((prev) => [gen, ...prev.filter((g) => g.id !== gen.id)]);
        if (typeof data.remainingCredits === 'number' && wallet) {
          setWallet({ ...wallet, balance: data.remainingCredits });
        }
        await refreshUserData();
        await refreshGenerations();
        return {
          ok: true,
          generation: gen,
          stage: data.stage,
          quote: data.quote,
          remainingCredits: data.remainingCredits,
          submissionUnknown: Boolean(data.submissionUnknown),
          message: data.message,
          status: res.status
        };
      }
      if (res.status === 402 && data.code === 'INSUFFICIENT_CREDITS') {
        setInsufficientCreditsModal({
          open: true,
          requiredCredits: Number(data.requiredCredits || 0),
          availableCredits: Number(data.currentBalance ?? wallet?.balance ?? 0)
        });
      }
      if (typeof data.remainingCredits === 'number' && wallet) {
        setWallet({ ...wallet, balance: data.remainingCredits });
      }
      if (data.generation) {
        setGenerations((prev) => [data.generation!, ...prev.filter((g) => g.id !== data.generation!.id)]);
        await refreshUserData();
      }
      return {
        ok: false,
        status: res.status,
        code: data.code,
        error: data.error || parsed.error || 'Could not start Speak My Script generation.',
        priceIncrease: data.priceIncrease,
        requiredCredits: data.requiredCredits,
        currentBalance: data.currentBalance,
        generation: data.generation,
        remainingCredits: data.remainingCredits,
        refunded: Boolean(data.refunded),
        refundStatus: data.refundStatus ?? data.generation?.refundStatus,
        submissionUnknown: Boolean(data.submissionUnknown)
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error starting Speak My Script generation.' };
    }
  };

  const pollAiAvatarJob: AppContextType['pollAiAvatarJob'] = async (generationId) => {
    try {
      const res = await fetch(`/api/ai-avatar/jobs/${encodeURIComponent(generationId)}`, {
        headers: getAuthHeaders()
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        generation?: Generation;
        stage?: AiAvatarJobStage;
        resultDeliveryUrl?: string;
        error?: string;
      }>(res);
      if (parsed.ok && parsed.data?.generation) {
        const updated = parsed.data.generation;
        setGenerations((prev) => [updated, ...prev.filter((g) => g.id !== updated.id)]);
        return {
          ok: true,
          generation: updated,
          stage: parsed.data.stage,
          resultDeliveryUrl: parsed.data.resultDeliveryUrl,
          status: res.status,
          error: parsed.data.error
        };
      }
      return {
        ok: false,
        status: res.status,
        error: parsed.data?.error || parsed.error || 'Failed to poll Avatar job.'
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error polling Avatar job.' };
    }
  };

  const reportAiAvatarGeneration: AppContextType['reportAiAvatarGeneration'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to submit a report.' };
    }
    const cleanGenerationId = typeof payload.generationId === 'string' ? payload.generationId.trim() : '';
    if (!cleanGenerationId || cleanGenerationId.toLowerCase() === 'unspecified') {
      return { ok: false, error: 'Missing creation ID. Please reopen this creation and try again.' };
    }
    try {
      const res = await fetch('/api/reports', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify({
          generationId: cleanGenerationId,
          reason: payload.reason,
          details: payload.details || ''
        })
      });
      const parsed = await safeParseJsonResponse<{ success?: boolean; error?: string }>(res);
      if (parsed.ok) {
        return { ok: true };
      }
      return { ok: false, error: parsed.data?.error || parsed.error || 'Could not submit report.' };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error submitting report.' };
    }
  };

  const fetchCustomLookTemplates: AppContextType['fetchCustomLookTemplates'] = useCallback(async (category) => {
    try {
      const qs = category ? `?category=${encodeURIComponent(category)}` : '';
      const res = await fetch(`/api/ai-avatar/custom-look/templates${qs}`, {
        headers: getAuthHeaders()
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        templates?: AvatarLookTemplateItem[];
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
      }>(res);
      if (parsed.ok && parsed.data) {
        return {
          ok: true,
          templates: Array.isArray(parsed.data.templates) ? parsed.data.templates : [],
          headSwapGate: parsed.data.headSwapGate
        };
      }
      return { ok: false, templates: [], error: parsed.data?.error || parsed.error || 'Could not load Avatar Looks.' };
    } catch (err: any) {
      return { ok: false, templates: [], error: err?.message || 'Network error loading Avatar Looks.' };
    }
  }, [getAuthHeaders]);

  const getCustomLookAvatarQuote: AppContextType['getCustomLookAvatarQuote'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to preview live pricing.' };
    }
    try {
      const res = await fetch('/api/ai-avatar/custom-look/quote', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify(payload)
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        quote?: AiAvatarCustomLookQuoteResponse;
        isAdminFree?: boolean;
        code?: string;
        error?: string;
      }>(res);
      if (parsed.ok && parsed.data?.quote) {
        return {
          ok: true,
          quote: parsed.data.quote,
          isAdminFree: Boolean(parsed.data.isAdminFree),
          status: res.status
        };
      }
      return {
        ok: false,
        status: res.status,
        code: parsed.data?.code,
        error: parsed.data?.error || parsed.error || 'Unable to preview quote right now.'
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error computing quote.' };
    }
  };

  const startCustomLookAvatarGeneration: AppContextType['startCustomLookAvatarGeneration'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to create your AI Avatar.' };
    }
    try {
      const res = await protectedApiFetch('/api/ai-avatar/custom-look/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify(payload)
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        generation?: Generation;
        stage?: AiAvatarJobStage;
        remainingCredits?: number;
        refunded?: boolean;
        refundStatus?: Generation['refundStatus'];
        submissionUnknown?: boolean;
        message?: string;
        code?: string;
        error?: string;
        priceIncrease?: {
          previousCredits: number;
          newRequiredCredits: number;
          deltaCredits?: number;
        };
        requiredCredits?: number;
        currentBalance?: number;
      }>(res);
      const data = parsed.data || {};
      if (parsed.ok && data.generation) {
        const gen = data.generation;
        setGenerations((prev) => [gen, ...prev.filter((g) => g.id !== gen.id)]);
        if (typeof data.remainingCredits === 'number' && wallet) {
          setWallet({ ...wallet, balance: data.remainingCredits });
        }
        await refreshUserData();
        await refreshGenerations();
        return {
          ok: true,
          generation: gen,
          stage: data.stage,
          remainingCredits: data.remainingCredits,
          submissionUnknown: Boolean(data.submissionUnknown),
          message: data.message,
          status: res.status
        };
      }
      if (res.status === 402 && data.code === 'INSUFFICIENT_CREDITS') {
        setInsufficientCreditsModal({
          open: true,
          requiredCredits: Number(data.requiredCredits || 0),
          availableCredits: Number(data.currentBalance ?? wallet?.balance ?? 0)
        });
      }
      if (typeof data.remainingCredits === 'number' && wallet) {
        setWallet({ ...wallet, balance: data.remainingCredits });
      }
      if (data.generation) {
        setGenerations((prev) => [data.generation!, ...prev.filter((g) => g.id !== data.generation!.id)]);
        await refreshUserData();
      }
      return {
        ok: false,
        status: res.status,
        code: data.code,
        error: data.error || parsed.error || 'Could not start AI Avatar generation.',
        priceIncrease: data.priceIncrease,
        requiredCredits: data.requiredCredits,
        currentBalance: data.currentBalance,
        generation: data.generation,
        remainingCredits: data.remainingCredits,
        refunded: Boolean(data.refunded),
        refundStatus: data.refundStatus ?? data.generation?.refundStatus,
        submissionUnknown: Boolean(data.submissionUnknown)
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error starting generation.' };
    }
  };

  const retryCustomLookVideoOnly: AppContextType['retryCustomLookVideoOnly'] = async (payload) => {
    if (!user) {
      setAuthModalOpen(true);
      return { ok: false, error: 'Please sign in to retry video.' };
    }
    try {
      const res = await protectedApiFetch('/api/ai-avatar/custom-look/retry-video', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getAuthHeaders()
        },
        body: JSON.stringify(payload)
      });
      const parsed = await safeParseJsonResponse<{
        success?: boolean;
        generation?: Generation;
        stage?: AiAvatarJobStage;
        remainingCredits?: number;
        code?: string;
        error?: string;
        requiredCredits?: number;
      }>(res);
      const data = parsed.data || {};
      if (parsed.ok && data.generation) {
        const gen = data.generation;
        setGenerations((prev) => [gen, ...prev.filter((g) => g.id !== gen.id)]);
        if (typeof data.remainingCredits === 'number' && wallet) {
          setWallet({ ...wallet, balance: data.remainingCredits });
        }
        await refreshUserData();
        await refreshGenerations();
        return {
          ok: true,
          generation: gen,
          stage: data.stage,
          remainingCredits: data.remainingCredits,
          status: res.status
        };
      }
      if (res.status === 402 && data.code === 'INSUFFICIENT_CREDITS') {
        setInsufficientCreditsModal({
          open: true,
          requiredCredits: Number(data.requiredCredits || 0),
          availableCredits: Number(wallet?.balance ?? 0)
        });
      }
      return {
        ok: false,
        status: res.status,
        code: data.code,
        error: data.error || parsed.error || 'Could not retry video right now.',
        requiredCredits: data.requiredCredits
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Network error retrying video.' };
    }
  };

  return (
    <AppContext.Provider
      value={{
        activeTab,
        setActiveTab,
        studioSubView,
        setStudioSubView,
        avatarScreen,
        setAvatarScreen,
        activeAvatarResult,
        setActiveAvatarResult,
        avatarPreviewDemoMode,
        setAvatarPreviewDemoMode,
        openAvatarStudio,
        minimizeActiveGeneration,
        minimizeAvatarResult,
        openBackgroundJob,
        backgroundJobToast,
        dismissBackgroundToast,
        notifyWhenReadyEnabled,
        notifyPermissionState,
        enableNotifyWhenReady,
        faceSwapScenes,
        faceSwapCategories,
        setFaceSwapScenes,
        refreshFaceSwapScenes: fetchFaceSwapScenes,
        selectedFaceSwapScene,
        setSelectedFaceSwapScene,
        faceSwapModalOpen,
        setFaceSwapModalOpen,
        faceSwapInitialMode,
        openFaceSwapModal,
        faceSwapHelpOpen,
        setFaceSwapHelpOpen,
        faceSwapHelpPlacement,
        setFaceSwapHelpPlacement,
        openFaceSwapHelp,
        faceSwapTutorialVideo,
        tutorialsByPlacement,
        tutorialGuidesByPlacement,
        refreshTutorials: fetchTutorials,
        refreshFaceSwapConfig: fetchFaceSwapConfig,
        generateFaceSwapVideo,
        templates,
        loadingTemplates,
        selectedTemplate,
        setSelectedTemplate,
        selectedCategory,
        setSelectedCategory,
        selectedCategories,
        setSelectedCategories,
        searchQuery,
        setSearchQuery,
        filterType,
        setFilterType,
        likedTemplates,
        toggleLikeTemplate,
        refreshTemplates: fetchTemplates,
        catalogueStatus,
        user,
        isAdmin,
        serverAdminVerified,
        wallet,
        activeSubscription,
        transactions,
        refreshUserData,
        updateProfile,
        deleteAccount,
        logout,
        generations,
        loadingGenerations,
        activeGeneration,
        setActiveGeneration,
        createGeneration,
        deleteGeneration,
        refreshGenerations,
        plans,
        topUps,
        hasActivePlan,
        billingUnavailable,
        isIntroEligible,
        introOfferState,
        pendingIntroPayment,
        isPaying,
        paymentProvider,
        cashfreeMode,
        doubleBonanzaAvailable,
        initiateCheckout,
        verifyPayment,
        reconcilePayment,
        cancelSubscription,
        authRestoring,
        authModalOpen,
        setAuthModalOpen,
        pendingAction,
        setPendingAction,
        triggerHighIntentAction,
        onAuthSuccess,
        authPersistenceWarning,
        authDiagnostic,
        drawerOpen,
        setDrawerOpen,
        plansModalOpen,
        setPlansModalOpen,
        topUpModalOpen,
        setTopUpModalOpen,
        insufficientCreditsModal,
        setInsufficientCreditsModal,
        supportModalOpen,
        setSupportModalOpen,
        feedbackModalOpen,
        setFeedbackModalOpen,
        legalModal,
        setLegalModal,
        reportModalGenId,
        setReportModalGenId,
        transactionsModalOpen,
        setTransactionsModalOpen,
        templateManagerOpen,
        setTemplateManagerOpen,
        diagnosticsModalOpen,
        setDiagnosticsModalOpen,
        adminDashboardOpen,
        setAdminDashboardOpen,
        generationGate,
        refreshGenerationGate,
        aiAvatarGate,
        refreshAiAvatarGate,
        aiAvatarProfiles,
        loadingAiAvatarProfiles,
        refreshAiAvatarProfiles,
        createAiAvatarProfile,
        updateAiAvatarProfile,
        uploadAvatarReadyLook,
        saveAvatarPendingLook,
        getAvatarPreviewLookQuote,
        checkAvatarPreviewLookStatus,
        prepareAvatarProfileCustomLook,
        deleteAiAvatarProfile,
        getAiAvatarQuote,
        startAiAvatarLipSync,
        getAiAvatarSpeakScriptQuote,
        startAiAvatarSpeakScript,
        pollAiAvatarJob,
        reportAiAvatarGeneration,
        fetchCustomLookTemplates,
        getCustomLookAvatarQuote,
        startCustomLookAvatarGeneration,
        retryCustomLookVideoOnly
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
