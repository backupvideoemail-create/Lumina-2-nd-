export type TemplateType = 'photo' | 'video';

export type TemplateCategory =
  | 'Trending'
  | 'Dance'
  | 'Portrait'
  | 'Cinematic'
  | 'Luxury'
  | 'Fashion'
  | 'Travel'
  | 'Festival'
  | 'Reels'
  | 'Stories'
  | 'Social'
  | 'Creative'
  | 'Professional'
  | 'Retro 80s'
  | 'Royal Swag'
  | 'Devotional'
  | 'Daily Status'
  | 'Birthday'
  | 'Family Moments'
  | 'Kids'
  | 'Creative & Artistic'
  | 'Sports'
  | 'Photography'
  | 'Greetings & Wishes'
  | 'Couple'
  | (string & {});

export type AspectRatio = '9:16' | '4:5' | '1:1' | '16:9';

export type TemplateEngine = 'SMART_TEMPLATE' | 'AI_GENERATION';

export type TemplateInputType = 'IMAGE_ONLY' | 'VIDEO_ONLY' | 'IMAGE_OR_VIDEO' | 'NONE';

export interface TemplateWorkflowConfig {
  provider?: 'gemini' | 'google_veo' | 'higgsfield' | 'smart_canvas' | string;
  adapter?: string;
  model?: string;
  engine?: TemplateEngine;
  prompt?: string;
  workflow?: string;
  presetId?: string;
  settings?: Record<string, any>;
  drivingVideoUrl?: string;
  referenceAssetUrls?: string[];
  referenceImageUrl?: string;
  sampleFaceThumbnail?: string;
  sampleBefore?: string;
  sampleResult?: string;
  sampleAfter?: string;
  posterWebpUrl?: string;
  posterUrl?: string;
  preview480Url?: string;
  playbackMasterUrl?: string;
  hlsManifestUrl?: string;
  drivingSourceVideoUrl?: string;
}

export interface TemplateExecutionRecipe {
  version: string;
  inputType: TemplateInputType;
  provider: string;
  adapter?: string;
  model: string;
  engine: TemplateEngine;
  prompt: string;
  workflow: string;
  presetId?: string;
  settings?: Record<string, any>;
  aspectRatio?: AspectRatio;
  duration?: number;
  requiredInputs?: TemplateInputDef[];
  referenceAssets?: string[];
  referenceImageUrl?: string;
  sampleFaceThumbnail?: string;
  sampleBefore?: string;
  sampleResult?: string;
  sampleAfter?: string;
  drivingVideoUrl?: string;
  posterWebpUrl?: string;
  posterUrl?: string;
  preview480Url?: string;
  playbackMasterUrl?: string;
  hlsManifestUrl?: string;
  drivingSourceVideoUrl?: string;
  inputRules?: {
    minDurationSeconds?: number;
    maxDurationSeconds?: number;
    maxFileSizeMb?: number;
  };
  routingMode?: TemplateRoutingMode;
  operation?: string;
  recommendedModel?: string;
  recommendationReason?: string;
  imageWorkflow?: TemplateWorkflowConfig;
  videoWorkflow?: TemplateWorkflowConfig;
  faceSwapTarget?: PhotoFaceSwapTargetConfig;
}

export type FaceSwapTargetGender = 'all' | 'male' | 'female';

export interface SingleFaceTargetMapping {
  targetIndex: number;
  targetGender: FaceSwapTargetGender;
}

export interface CoupleFaceTargetMapping {
  personA: SingleFaceTargetMapping;
  personB: SingleFaceTargetMapping;
  targetFaceCount?: number;
}

export interface PhotoFaceSwapTargetConfig {
  /** Admin-verified target for single-person Main Photo Face Swap (never blindly assumed 0 when ambiguous). */
  single?: SingleFaceTargetMapping;
  /** Admin-verified sequential two-pass target mapping for Couple Person A / Person B. */
  couple?: CoupleFaceTargetMapping;
}

export type TemplateRoutingMode = 'auto' | 'manual';

export type TemplateCustomOptionCapability =
  | 'visual_edit'
  | 'outfit_change'
  | 'lighting_mood'
  | 'video_motion_style'
  | 'object_swap'
  | 'caption_text';

export interface TemplateCustomOption {
  id: string;
  labelHi: string;
  labelEn: string;
  promptDirectiveEn: string;
  capability: TemplateCustomOptionCapability;
  enabled: boolean;
  conflictGroup?: string;
}

export const MAX_CUSTOM_OPTIONS_PER_TEMPLATE = 5;
export const MAX_CUSTOM_OPTION_LABEL_LENGTH = 48;
export const MAX_CUSTOM_OPTION_DIRECTIVE_LENGTH = 160;
export const MAX_CUSTOMER_FREE_TEXT_LENGTH = 300;

export type SemanticInputRole =
  | 'CUSTOMER_SOURCE_PHOTO'
  | 'CUSTOMER_SOURCE_PHOTO_PERSON_A'
  | 'CUSTOMER_SOURCE_PHOTO_PERSON_B'
  | 'CUSTOMER_SOURCE_VIDEO'
  | 'TEMPLATE_AFTER_REFERENCE'
  | 'TEMPLATE_BEFORE_REFERENCE'
  | 'TEMPLATE_FACE_THUMBNAIL'
  | 'TEMPLATE_DRIVING_VIDEO'
  | 'TEMPLATE_STYLE_REFERENCE';

export interface TemplateInputDef {
  id: string;
  label: string;
  type: 'image' | 'video';
  role?: SemanticInputRole | 'person_a' | 'person_b' | 'user_photo' | 'user_video' | string;
  description?: string;
  isRequired?: boolean;
  slotId?: string;
}

export interface Template {
  id: string;
  title: string;
  type: TemplateType;
  category: TemplateCategory;
  preview: string;
  cover: string;
  referenceImageUrl?: string;
  sampleFaceThumbnail?: string;
  sampleBefore?: string;
  sampleResult?: string;
  sampleAfter?: string;
  mediaType?: 'image' | 'video';
  description: string;
  aspectRatio: AspectRatio;
  inputType?: TemplateInputType;
  isCouple?: boolean;
  recipe?: TemplateExecutionRecipe;
  drivingVideoUrl?: string;
  posterWebpUrl?: string;
  posterUrl?: string;
  preview480Url?: string;
  playbackMasterUrl?: string;
  hlsManifestUrl?: string;
  drivingSourceVideoUrl?: string;
  requiredInputs: TemplateInputDef[];
  creditCost: number;
  engine: TemplateEngine;
  provider?: string;
  adapter?: string;
  model: string;
  workflow: string;
  sortOrder: number;
  isFeatured: boolean;
  isTrending?: boolean;
  isActive: boolean;
  tags: string[];
  musicTrack?: {
    name: string;
    author: string;
  };
  likesCount?: number;
  resolutionLabel?: string;
  durationSeconds?: number;
  isFaceSwap?: boolean;
  faceSwapSceneId?: string;
  badge?: string;
  providerCostUsd?: number;
  coverImage?: string;
  coverVideo?: string;
  allowWardrobeChoice?: boolean;
  defaultWardrobeSource?: 'auto' | 'my_photo' | 'template';
  crop?: { aspectRatio: '1:1'; positionX: number; positionY: number; zoom: number };
  readinessStatus?:
    | 'READY'
    | 'TEST_REQUIRED'
    | 'NEEDS_SETUP'
    | 'FAILED'
    | 'PAUSED'
    | 'DRAFT_INCOMPLETE'
    | 'INVALID_CONFIG';
  lastVerifiedAt?: string;
  lastTestResult?: 'PASSED' | 'FAILED' | 'UNTESTED' | 'SMOKE_PASSED' | 'AWAITING_VISUAL_ACCEPTANCE';
  lastTestInputMode?: 'real_input' | 'synthetic_smoke';
  lastTestError?: string;
  verifiedConfigFingerprint?: string;
  visualAcceptanceStatus?: 'NOT_REQUIRED' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  visualAcceptanceAt?: string;
  visualAcceptanceBy?: string;
  visualAcceptanceNote?: string;
  readinessReason?: string;
  missingFields?: string[];
  readinessErrors?: string[];
  draftOfTemplateId?: string;
  requiresVerificationBeforeCustomerUse?: boolean;
  legacyOperational?: boolean;
  routingMode?: TemplateRoutingMode;
  operation?: string;
  recommendedModel?: string;
  recommendationReason?: string;
  customerCustomizationOptions?: TemplateCustomOption[];
  avatarLook?: AvatarLookMetadata;
  /** Optional Admin-verified WaveSpeed Image Face Swap target mapping (Single & Couple Person A/B). */
  faceSwapTarget?: PhotoFaceSwapTargetConfig;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  phone?: string;
  avatar: string;
  onboarded: boolean;
  role: 'user' | 'creator' | 'vip' | 'admin';
  createdAt: string;
  generationCount: number;
  /** One-time, server-recorded likeness permission acknowledgement (used by Template/preset FaceSwap). */
  likenessPermission?: { version: string; acceptedAt: string };
  /** True while account deletion cascade / job reconciliation is active (blocks sessions and media delivery). */
  deletionPending?: boolean;
}

export type WalletChannel = 'PLAY' | 'WEB' | 'LEGACY_UNASSIGNED' | 'ADMIN_GRANT';
export type SpendableWalletChannel = 'PLAY' | 'WEB';

export interface ChannelCreditAllocation {
  grantId: string;
  channel: WalletChannel;
  amount: number;
}

export interface CreditGrant {
  id: string;
  userId: string;
  source: 'intro' | 'renewal' | 'weekly' | 'monthly' | 'topup' | 'admin' | 'refund';
  channel?: WalletChannel;
  creditsGranted: number;
  creditsRemaining: number;
  grantedAt: string;
  expiresAt: string | null; // null for non-expiring like topup
  planId?: string;
  referenceId?: string;
}

export interface CreditWallet {
  userId: string;
  balance: number;
  expiringBalance?: number;
  topupBalance?: number;
  playBalance?: number;
  webBalance?: number;
  legacyBalance?: number;
  adminBalance?: number;
  activeChannel?: SpendableWalletChannel | null;
  spendableBalance?: number;
  lifetimeCredits: number;
  spentCredits: number;
  grants?: CreditGrant[];
  updatedAt: string;
}

export type TransactionType =
  | 'purchase'
  | 'topup'
  | 'subscription'
  | 'generation'
  | 'refund'
  | 'promo'
  | 'adjustment';

export interface CreditTransaction {
  id: string;
  userId: string;
  amount: number;
  type: TransactionType;
  channel?: WalletChannel;
  channelBreakdown?: ChannelCreditAllocation[];
  description: string;
  referenceId?: string;
  createdAt: string;
}

export type GenerationState =
  | 'preparing'
  | 'uploading'
  | 'processing'
  | 'submission_unknown'
  | 'finalizing'
  | 'completed'
  | 'failed';

export interface GenerationDiagnosticInputItem {
  slotId: string;
  role: string;
  mediaType: 'image' | 'video';
  mimeType: string;
  sizeBytes: number;
  sha256Prefix?: string;
}

export interface GenerationPipelineDiagnostics {
  correlationId: string;
  templateId: string;
  generationId: string;
  provider: string;
  adapter: string;
  model: string;
  workflow: string;
  isCouple?: boolean;
  verificationInputMode?: 'real_input' | 'synthetic_smoke';
  customerInputCount: number;
  customerInputs: GenerationDiagnosticInputItem[];
  referenceInput?: {
    role: string;
    mimeType: string;
    sizeBytes: number;
    sha256Prefix?: string;
  };
  providerStatus: 'submitted' | 'completed' | 'failed';
  processingTimeMs?: number;
  output?: {
    mimeType: string;
    sizeBytes: number;
    sha256Prefix?: string;
  };
  storageVerification?: {
    verified: boolean;
    fileId?: string;
    sizeBytes?: number;
    mimeType?: string;
  };
  finalStatus: GenerationState;
  errorCode?: string;
  recordedAt: string;
}

export interface Generation {
  id: string;
  userId: string;
  templateId: string;
  templateTitle: string;
  templateType: TemplateType;
  aspectRatio: AspectRatio;
  status: GenerationState;
  inputMediaUrl: string;
  inputMediaFileIds?: string[];
  resultMediaUrl?: string;
  creditCost: number;
  engine: TemplateEngine;
  model: string;
  workflow: string;
  createdAt: string;
  completedAt?: string;
  error?: string;
  isAiGenerated: boolean;
  watermarkRemoved?: boolean;
  resolution?: string;
  durationSeconds?: number;
  wardrobeSource?: string;
  sourceVideoDurationSeconds?: number;
  requestedOutputDurationSeconds?: number;
  actualOutputDurationSeconds?: number;
  actualBillableDurationSeconds?: number;
  reconciledCostCredits?: number;
  actualCostStatus?: 'UNMEASURED' | 'MEASURED_RECEIPT' | 'ESTIMATED_TARIFF' | 'QUOTED_PRE_EXECUTION';
  reconciliationStatus?: 'PENDING' | 'PENDING_PROVIDER_RECEIPT' | 'RECONCILED' | 'UNMEASURED_NO_POST_DEBIT';
  actualProviderCostUsd?: number;
  providerRequestId?: string;
  providerStatusUrl?: string;
  /** C3 follow-up (all optional, backward-compatible; null = cleared). Active HTTP 404/410 "unreachable prediction" episode. */
  providerUnreachableSince?: string | null;
  providerUnreachableLastAt?: string | null;
  providerUnreachableCount?: number | null;
  providerUnreachableLastHttp?: number | null;
  /** Set once when the same episode reaches the review threshold. Review flag only: no refund, no status change. */
  providerUnreachableReviewAt?: string | null;
  providerCancelUrl?: string;
  providerEndpoint?: string;
  providerSubmittedAt?: string;
  providerLastPolledAt?: string;
  providerStatus?: string;
  idempotencyKey?: string;
  submissionState?:
    | 'NONE'
    | 'RESERVED_NOT_DISPATCHED'
    | 'DISPATCHING'
    | 'SUBMITTED'
    | 'SUBMISSION_UNKNOWN'
    | 'RECONCILED_FAILED';
  /** AI Avatar attempt number (Window 1). Absent on legacy generations. */
  idempotencyAttempt?: number;
  /** Set after an Admin risk-accepted refund: any later provider result for this job is quarantined. */
  lateDispatchGuard?: boolean;
  adminRiskRefund?: AiAvatarAdminRiskRefundAudit;
  /** Set when a provider task was detected for an already-refunded/terminal attempt (never delivered). */
  orphanProviderJob?: { detectedAt: string; providerRequestId?: string; source: string };
  pollLeaseUntil?: string;
  pollLeaseOwner?: string;
  refundStatus?: 'none' | 'refund_pending' | 'refunded';
  refundError?: string;
  chargeStatus?: 'reserved' | 'finalized' | 'refunded' | 'admin_free';
  parentGenerationId?: string;
  partGroupId?: string;
  partIndex?: number;
  partCount?: number;
  startSeconds?: number;
  endSeconds?: number;
  startFrame?: number;
  endFrame?: number;
  tempInputMediaFileIds?: string[];
  likenessConsent?: {
    accepted: boolean;
    acceptedAt: string;
    version: string;
    userId?: string;
    source?: 'per_request' | 'stored_permission';
    purpose?: string;
    workflow?: string;
  };
  isIterativeEdit?: boolean;
  customPrompt?: string;
  selectedCustomOptionIds?: string[];
  originalCustomInstruction?: string;
  pipelineDiagnostics?: GenerationPipelineDiagnostics;
  pricingSnapshot?: {
    capturedAt: string;
    provider: string;
    model: string;
    resolution?: string;
    usdToInrRate: number;
    fxSource?: string;
    markupPercent: number;
    creditsPerInr: number;
    estimatedProviderCostUsd: number;
    estimatedCredits: number;
    actualCostBasis?: 'provider_receipt' | 'provider_pre_quote' | 'estimated_tariff' | 'unmeasured';
  };
  avatarMode?: 'lip_sync' | 'speak_script' | 'custom_look';
  avatarProfileId?: string;
  avatarName?: string;
  audioFileId?: string;
  voiceMode?: AiAvatarVoiceMode;
  voiceLanguage?: AiAvatarVoiceLanguage;
  presetVoiceId?: string;
  presetVoiceLabel?: string;
  spokenScript?: string;
  visualDirection?: string;
  voiceSpeed?: number;
  speechModelId?: string;
  speechStatus?:
    | 'not_needed'
    | 'pending_after_headswap'
    | 'pending_preset_tts_after_headswap'
    | 'submitted'
    | 'completed'
    | 'failed';
  speechProviderRequestId?: string;
  speechProviderStatusUrl?: string;
  speechProviderCostUsd?: number;
  faceFileId?: string;
  bodyGuideFileId?: string;
  lookTemplateId?: string;
  lookTemplateTitle?: string;
  lookTemplateCategory?: AvatarLookCategory;
  lookTemplatePose?: AvatarLookPose;
  headSwapStatus?: 'not_needed' | 'pending' | 'submitted' | 'completed' | 'failed';
  headSwapProviderRequestId?: string;
  headSwapProviderStatusUrl?: string;
  headSwapFileId?: string;
  headSwapPreviewUrl?: string;
  headSwapCostUsd?: number;
  headSwapCustomerCredits?: number;
  performanceStyle?: AvatarPerformanceStyle;
  customerInstruction?: string;
  videoRetryEligible?: boolean;
  videoRetryOfGenerationId?: string;
  reservedCredits?: number;
  excessRefundCredits?: number;
  excessRefunded?: boolean;
  profileConsentSnapshot?: {
    profileId: string;
    photoMediaVersion: number;
    photoConsentAuditRef: string;
    photoPolicyVersion: string;
    photoAcceptedAt: string;
    voiceMediaVersion?: number;
    voiceConsentAuditRef?: string;
  };
  audioRightsConsent?: AiAvatarAudioRightsConsent;
}

export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'past_due'
  | 'on_hold'
  | 'grace_period'
  | 'paused'
  | 'cancelled'
  | 'revoked'
  | 'expired'
  | 'payment_failed';

export interface UserSubscription {
  id: string;
  userId: string;
  planId: string;
  planName: string;
  provider: 'cashfree' | 'razorpay' | 'mandate_gateway' | 'google_play';
  mandateId: string;
  subscriptionId?: string;
  status: SubscriptionStatus;
  introPaymentId?: string;
  startAt: string;
  nextChargeAt: string;
  renewalAmount: number;
  dailyCredits?: number;
  cancelledAt?: string;
  createdAt?: string;
  updatedAt?: string;
  paidThroughAt?: string;
  lastCapturedPaymentId?: string;
  lastCapturedAt?: string;
  lastWebhookEventAt?: number;
  renewalFailedAt?: string;
  renewalFailureReason?: string;
}

export interface PaymentRecord {
  id: string;
  orderId: string;
  paymentId: string;
  subscriptionId?: string;
  mandateId?: string;
  planId?: string;
  userId: string;
  provider: 'razorpay' | 'cashfree' | 'google_play';
  channel?: WalletChannel;
  amount: number; // in INR
  currency: string;
  type: 'intro_mandate' | 'recurring_renewal' | 'one_time' | 'subscription';
  status: 'pending' | 'authorized' | 'captured' | 'failed' | 'refunded';
  isAutoPay: boolean;
  verificationStatus: 'verified' | 'unverified' | 'failed' | 'voided' | 'canceled_rtdn' | 'revoked_rtdn';
  failureReason?: string;
  signature?: string;
  createdAt: string;
  updatedAt: string;
}

export type IntroOfferStatus = 'eligible' | 'pending_reconciliation' | 'claimed';

export interface PendingIntroPaymentSummary {
  orderId: string;
  paymentId?: string;
  subscriptionId?: string;
  status: PaymentRecord['status'];
  verificationStatus: PaymentRecord['verificationStatus'];
  amount: number;
  createdAt: string;
  updatedAt: string;
}

export interface IntroOfferState {
  eligible: boolean;
  status: IntroOfferStatus;
  pendingPayment: PendingIntroPaymentSummary | null;
}

export interface PricingPlan {
  id: string;
  name: string;
  badge?: string;
  price: number;
  durationHours: number;
  includedCredits: number;
  renewalInterval: 'daily' | 'weekly' | 'monthly' | 'one_time';
  renewalPrice: number;
  features: string[];
  isIntro?: boolean;
  isPopular?: boolean;
  disclosureText: string;
}

export interface TopUpOption {
  id: string;
  name?: string;
  price: number;
  credits: number;
  bonusCredits?: number;
  popular?: boolean;
  tagline?: string;
  badge?: string;
}

export interface FaceSwapScene {
  id: string;
  title: string;
  description: string;
  sourceVideoPreview: string; // Original / Before Video (Required Driving Video)
  resultVideoPreview?: string; // Optional Swapped Face / After Video Demo
  sampleFace?: string; // Optional Sample Face Photo / Poster Thumbnail
  creditCost: number;
  durationSeconds: number;
  aspectRatio: AspectRatio;
  category: string;
  categories?: string[];
  tags: string[];
  demoVideoUrl?: string;
  posterWebpUrl?: string;
  posterUrl?: string;
  preview480Url?: string;
  playbackMasterUrl?: string;
  hlsManifestUrl?: string;
  drivingSourceVideoUrl?: string;
  masterRecipePrompt?: string; // Optional Scene Recipe Prompt (Motion Transfer Recipe)
  coverSource?: 'auto' | 'original' | 'after'; // Gallery Cover Source: auto (after if present, else original), original, or after
  provider?: string; // Strict per-scene Provider selection (e.g. 'higgsfield' | 'gemini')
  adapter?: string; // Strict per-scene Adapter selection (e.g. 'faceSwapAdapter' | 'videoProviderAdapter')
  model?: string; // Strict per-scene Model ID (e.g. 'hf_mult_motion_control_flash' | 'hf_mult_replace_object_flash')
  workflow?: string; // Strict per-scene Workflow (e.g. 'MOTION_TRANSFER' | 'OBJECT_SWAP')
  resolution?: '480p' | '720p' | '1080p';
  isActive?: boolean;
  status?: 'published' | 'draft';
  isFeatured?: boolean;
  order?: number;
  createdAt?: string;
  updatedAt?: string;
  lastVerifiedAt?: string;
  lastTestResult?: 'PASSED' | 'FAILED' | 'UNTESTED';
  lastTestError?: string;
  lastTestResolution?: string;
  lastTestDurationSeconds?: number;
  lastTestCostUsd?: number;
  lastTestGenerationId?: string;
  routingMode?: TemplateRoutingMode;
  operation?: string;
  recommendedModel?: string;
  recommendationReason?: string;
  customerCustomizationOptions?: TemplateCustomOption[];
}

export interface FxRateStatus {
  rate: number | null;
  source: string;
  fetchedAt: string | null;
  expiresAt: string | null;
  status: 'FRESH' | 'CACHED_VALID' | 'EXPIRED_UNAVAILABLE' | 'UNFETCHED_UNAVAILABLE';
  isFresh: boolean;
  ttlMinutes: number;
  lastError?: string | null;
}

export interface PerTemplateReadinessItem {
  id: string;
  title: string;
  itemKind: 'TEMPLATE' | 'FACESWAP_SCENE';
  type: 'photo' | 'video';
  provider: string;
  adapter: string;
  model: string;
  workflow: string;
  apiKeyStatus: 'LOCAL_NO_KEY' | 'CONFIGURED_UNVERIFIED_BALANCE' | 'MISSING_SECRET';
  billingStatus: 'FREE_LOCAL' | 'EVALUATION_GUARDED' | 'VERIFIED' | 'PUBLISHED_LIST_ACTIVE' | 'MISSING';
  quotaOrBalanceStatus: 'LOCAL_FREE' | 'UNKNOWN_MISSING_KEY' | 'UNVERIFIED_EXTERNAL_QUOTA';
  resDurVerification: 'VERIFIED' | 'SUPPORTED' | 'MISSING_CONFIG';
  quoteStatus: 'QUOTED' | 'EVALUATION_ONLY' | 'FX_EXPIRED' | 'BLOCKED';
  creditsQuoted: number;
  realTestStatus: 'PASSED_LOCAL' | 'PASSED_OWNER_LIVE' | 'NOT_YET_TESTED_LIVE';
  adminDisplayStatus?: 'READY' | 'NOT READY';
  finalStatus: 'READY_CONFIG' | 'GUARDED_EVALUATION_ONLY' | 'BLOCKED_MISSING_SECRET' | 'BLOCKED_FX_EXPIRED' | 'BLOCKED_CONFIG';
  rootCause?: string;
  recommendedSolution?: string;
}

export interface OwnerOmniTestRecord {
  id: string;
  adminEmail: string;
  model: string;
  prompt: string;
  durationSeconds: number;
  resolution: '480p' | '720p' | '1080p';
  estimatedUsd: number;
  status: 'completed' | 'failed';
  resultVideoUrl?: string;
  error?: string;
  processingTimeMs?: number;
  rawSanitizedResponse?: Record<string, any>;
  createdAt: string;
}

export type FaceSwapEntryMode = 'upload' | 'preset';

export type CustomerFeedbackType = 'feedback' | 'problem' | 'feature';
export type CustomerFeedbackStatus = 'new' | 'reviewed';

export interface CustomerFeedback {
  id: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  type: CustomerFeedbackType;
  message: string;
  status: CustomerFeedbackStatus;
  createdAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface FaceSwapGenerateRequest {
  sceneId?: string;
  sourceVideoUrl?: string;
  sourceVideoBase64?: string;
  durationSeconds?: number;
  startSeconds?: number;
  endSeconds?: number;
  resolution?: '480p' | '720p';
  longVideoPreference?: 'auto_multipart' | 'single_continuous';
  confirmedCreditCost?: number;
  likenessConsentAccepted?: boolean;
  idempotencyKey?: string;
  faceReferenceUrls?: string[];
  faceReferenceBase64List?: string[];
  customInstructions?: string;
  selectedCustomOptionIds?: string[];
}

export type TutorialPlacementId =
  | 'faceswap_create_own'
  | 'faceswap_reference_photos'
  | 'template_detail_help'
  | 'profile_support'
  | 'photo_generation'
  | 'video_generation'
  | 'faceswap_studio'
  | 'ai_avatar_studio'
  | 'ai_avatar_lipsync'
  | 'ai_avatar_speak_script';

export interface TutorialVideoDerivativesMeta {
  sourceBytes?: number;
  sourceCodec?: string;
  sourceWidth?: number;
  sourceHeight?: number;
  sourceFps?: number;
  posterBytes?: number;
  preview480Bytes?: number;
  playback720Bytes?: number;
  hlsBytes?: number;
  previewVsSourcePct?: number;
  hasHls?: boolean;
  has720p?: boolean;
  r2Persisted?: boolean;
}

export type TutorialOptimizationStatus = 'ready' | 'pending' | 'failed' | 'legacy_fallback';

export interface TutorialVideoItem {
  id: string;
  placement: TutorialPlacementId;
  title: string;
  description?: string;
  videoUrl: string;
  originalUrl?: string;
  posterWebpUrl?: string;
  preview480Url?: string;
  playback720Url?: string;
  playbackMasterUrl?: string;
  hlsManifestUrl?: string;
  optimizationStatus?: TutorialOptimizationStatus;
  optimizationError?: string;
  optimizedAt?: string;
  derivatives?: TutorialVideoDerivativesMeta;
  isPublished: boolean;
  order: number;
  durationLabel?: string;
  durationSeconds?: number;
  sizeBytes?: number;
  storageProvider?: 'cloudflare_r2';
  r2Key?: string;
  fileId?: string;
  idempotencyKey?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type TutorialsByPlacement = Record<TutorialPlacementId, TutorialVideoItem[]>;

export interface TutorialPlacementGuide {
  placement: TutorialPlacementId;
  titleHi: string;
  titleEn: string;
  guideTextHi: string;
  guideTextEn: string;
  updatedAt?: string;
  updatedBy?: string;
}

export type TutorialGuidesByPlacement = Record<TutorialPlacementId, TutorialPlacementGuide>;

export interface FaceSwapTutorialVideoConfig {
  videoUrl: string;
  isPublished: boolean;
  title?: string;
  storageProvider?: 'cloudflare_r2';
  r2Key?: string;
  fileId?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface GenerationResult {
  success: boolean;
  error?: string;
  errorCode?: string;
  httpStatus?: number;
  stage?: string;
  correlationId?: string;
  timestamp?: string;
  refunded?: boolean;
  isHtmlResponse?: boolean;
  contentType?: string;
  finalUrl?: string;
  redirected?: boolean;
  generations?: Generation[];
  priceIncrease?: {
    previousCredits: number;
    newRequiredCredits: number;
    deltaCredits?: number;
    reason?: string;
    quote?: any;
  };
}

/* ============================================================================
   AI AVATAR STUDIO — BATCH 2 TYPES (MODE A LIVE + PROFILE CONSENT + AUDIO AUDIT)
   ============================================================================ */

export const AVATAR_LOOK_CATEGORIES = [
  'Business / Professional',
  'Podcast / Creator',
  'Traditional',
  'Presenter / Education',
  'Lifestyle / Casual'
] as const;

export type AvatarLookCategory = (typeof AVATAR_LOOK_CATEGORIES)[number];
export type AvatarLookPose = 'sitting' | 'standing';
export const AVATAR_LOOK_BODY_BUILDS = [
  'slim',
  'average',
  'athletic_broad',
  'fuller'
] as const;
export type AvatarLookBodyBuild = (typeof AVATAR_LOOK_BODY_BUILDS)[number];

export interface AvatarLookMetadata {
  enabled: boolean;
  category: AvatarLookCategory;
  pose: AvatarLookPose;
  singlePersonVerified: boolean;
  bodyBuild?: AvatarLookBodyBuild;
  headAngle?: string;
  backgroundSummary?: string;
  outfitSummary?: string;
  framingNote?: string;
}

export type AvatarPerformanceStyle =
  | 'natural'
  | 'friendly'
  | 'professional'
  | 'energetic'
  | 'calm';

export const AVATAR_PERFORMANCE_PRESETS: Array<{
  id: AvatarPerformanceStyle;
  label: string;
  hint: string;
}> = [
  { id: 'natural', label: 'Natural', hint: 'Balanced everyday expressions and head movement' },
  { id: 'friendly', label: 'Friendly & Warm', hint: 'Welcoming smile, relaxed eye contact' },
  { id: 'professional', label: 'News / Professional', hint: 'Poised posture, steady presenter cadence' },
  { id: 'energetic', label: 'Energetic Reel', hint: 'Lively facial expression for short reels' },
  { id: 'calm', label: 'Calm Storyteller', hint: 'Gentle nods and calm storytelling rhythm' }
];

export interface AvatarHeadSwapGateConfig {
  headSwapEnabled: boolean;
  reason: string;
  dailyLimitPerUser: number;
  ownerSpendLimitUsd?: number;
  updatedAt: string;
  updatedBy?: string;
}

export interface AiAvatarGateState {
  enabled: boolean;
  providerReady: boolean;
  modeAReady?: boolean;
  modeBReady?: boolean;
  modeBPresetReady?: boolean;
  modeBMyVoiceReady?: boolean;
  headSwapEnabled?: boolean;
  headSwapReady?: boolean;
  headSwapDailyLimit?: number;
  headSwapDailyRemaining?: number;
  headSwapKillSwitchEnabled?: boolean;
  headSwapKillSwitchReason?: string;
  headSwapSpendLimitReached?: boolean;
  source: 'env_default_off' | 'runtime_config';
  reason: string;
}

export type AiAvatarMode = 'lip_sync' | 'speak_script' | 'custom_look' | 'cinematic_reels';
export type AiAvatarVoiceMode = 'preset_ai' | 'my_voice';
export type AiAvatarVoiceLanguage = 'hi-IN' | 'en-IN';
export type AiAvatarJobStage =
  | 'creating_look'
  | 'preparing_audio'
  | 'creating_video'
  | 'saving_result'
  | 'completed'
  | 'failed';

export type AiAvatarConsentType = 'photo_likeness' | 'voice_cloning';
export type AiAvatarConsentStatus = 'active' | 'superseded' | 'revoked' | 'anonymized_account_deleted';

export interface AiAvatarConsentRecord {
  id: string;
  profileId: string;
  userId: string;
  consentType: AiAvatarConsentType;
  mediaFileId: string;
  mediaVersion: number;
  policyVersion: string;
  accepted: boolean;
  acceptedAt: string;
  auditRef: string;
  status: AiAvatarConsentStatus;
  supersededAt?: string;
  supersededReason?: string;
}

export interface AiAvatarAudioRightsConsent {
  id: string;
  userId: string;
  jobSessionId: string;
  audioFileId: string;
  audioSha256: string;
  policyVersion: string;
  accepted: boolean;
  acceptedAt: string;
  auditRef: string;
  disclosureText: string;
}

export interface AiAvatarProfile {
  id: string;
  userId?: string;
  name: string;
  photoFileId?: string;
  photoMediaVersion?: number;
  photoPreviewUrl: string;
  voiceSampleFileId?: string;
  voiceMediaVersion?: number;
  voiceSampleName?: string;
  voiceSamplePreviewUrl?: string;
  photoConsentAccepted: boolean;
  voiceConsentAccepted: boolean;
  photoConsent?: AiAvatarConsentRecord;
  voiceConsent?: AiAvatarConsentRecord;
  preparedAvatarPhotoFileId?: string;
  preparedAvatarPreviewUrl?: string;
  preparedAvatarLookTemplateId?: string;
  preparedAvatarLookTitle?: string;
  preparedAvatarLookCategory?: AvatarLookCategory;
  preparedAvatarLookPose?: AvatarLookPose;
  preparedAvatarSourcePhotoFileId?: string;
  preparedAvatarSourcePhotoVersion?: number;
  preparedAvatarCreatedAt?: string;
  preparedAvatarConsentAuditRef?: string;
  preparedAvatarSourceType?: 'ready_look_upload' | 'ai_head_swap';
  pendingLookTemplateId?: string;
  pendingLookTitle?: string;
  pendingLookCategory?: AvatarLookCategory;
  pendingLookPose?: AvatarLookPose;
  pendingLookSourcePhotoFileId?: string;
  pendingLookSourcePhotoVersion?: number;
  pendingLookConsentAccepted?: boolean;
  pendingLookConsentAuditRef?: string;
  pendingLookCreatedAt?: string;
  status?: 'active' | 'deleted';
  createdAt: string;
  updatedAt?: string;
  deletedAt?: string;
  isLocalDemo?: boolean;
}

export interface AiAvatarQuoteResponse {
  quoteId: string;
  mode: 'lip_sync' | 'speak_script';
  modelId: string;
  profileId: string;
  jobSessionId: string;
  audioFileId?: string;
  audioSha256?: string;
  audioRightsAuditRef?: string;
  voiceMode?: AiAvatarVoiceMode;
  voiceLanguage?: AiAvatarVoiceLanguage;
  presetVoiceId?: string;
  presetVoiceLabel?: string;
  speechModelId?: string;
  estimatedSeconds?: number;
  maxEstimatedSeconds?: number;
  speechCredits?: number;
  estimatedVideoCredits?: number;
  maxVideoCredits?: number;
  estimatedCredits?: number;
  voiceConsentAuditRef?: string;
  includesPendingLookSetup?: boolean;
  lookSetupCredits?: number;
  lookMarkupApplied?: boolean;
  pendingLookTemplateId?: string;
  pendingLookTemplateTitle?: string;
  videoCreditsOnly?: number;
  videoMarkupPercent?: number;
  combinedTotalCredits?: number;
  providerDiscountedPriceUsd: number;
  providerListPriceUsd: number;
  providerDiscountRate: number;
  currency: 'USD';
  usdToInrRate: number;
  fxSource: string;
  fxFetchedAt: string;
  markupPercent: number;
  estimatedInrCost: number;
  creditsRequired: number;
  quotedAt: string;
  expiresAt: string;
}

export interface AvatarLookTemplateItem {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  coverUrl: string;
  aspectRatio: AspectRatio;
  avatarLook: AvatarLookMetadata;
  tags: string[];
  badge?: string;
}

export interface AiAvatarCustomLookQuoteResponse {
  quoteId: string;
  mode: 'custom_look';
  lookTemplateId: string;
  lookTemplateTitle: string;
  lookTemplateCategory: AvatarLookCategory;
  lookTemplatePose: AvatarLookPose;
  audioInputType: 'upload_audio' | 'write_script';
  estimatedSeconds: number;
  maxEstimatedSeconds: number;
  headSwapCustomerCredits: number;
  headSwapEstimatedCostUsd: number;
  speechCredits: number;
  videoCredits: number;
  creditsRequired: number;
  isAdminFree?: boolean;
  dailyLimit: number;
  dailyUsed: number;
  dailyRemaining: number;
  audioRightsAuditRef?: string;
  currency: 'USD';
  usdToInrRate: number;
  markupPercent: number;
  quotedAt: string;
  expiresAt: string;
}

export interface AiAvatarDemoResult {
  id: string;
  generationId?: string;
  mode: 'lip_sync' | 'speak_script' | 'custom_look';
  avatarProfileId?: string;
  avatarName: string;
  avatarPhotoUrl: string;
  lookTemplateId?: string;
  lookTemplateTitle?: string;
  headSwapFileId?: string;
  headSwapPreviewUrl?: string;
  videoRetryEligible?: boolean;
  spokenScript?: string;
  visualDirection?: string;
  voiceMode?: AiAvatarVoiceMode;
  voiceLanguage?: AiAvatarVoiceLanguage;
  presetVoiceId?: string;
  presetVoiceLabel?: string;
  audioName?: string;
  resultVideoUrl?: string;
  creditCost?: number;
  chargeStatus?: Generation['chargeStatus'];
  providerCostUsd?: number;
  usdToInrRate?: number;
  stage: AiAvatarJobStage;
  status?: GenerationState;
  providerStatus?: string;
  submissionState?: Generation['submissionState'];
  refundStatus?: Generation['refundStatus'];
  createdAt: string;
  completedAt?: string;
  isDemoPreview: boolean;
  errorMessage?: string;
}

/**
 * Per-attempt phase of an AI Avatar generation (Window 1 design v2).
 * DISPATCH_AUTHORIZED and SUBMISSION_UNKNOWN are AMBIGUOUS: they must NEVER be refunded automatically.
 */
export type AiAvatarAttemptPhase =
  | 'CLAIMED'
  | 'RESERVED'
  | 'GENERATION_BOUND'
  | 'DISPATCH_AUTHORIZED'
  | 'SUBMITTED'
  | 'SUBMISSION_UNKNOWN'
  | 'REFUND_INTENT'
  | 'FAILED_REFUNDED';

export type AiAvatarRefundIntentKind = 'PRE_DISPATCH_AUTO' | 'ADMIN_RISK_ACCEPTED' | 'PROVIDER_DEFINITIVE_FAILURE';

export interface AiAvatarIdempotencyLock {
  id: string;
  userId: string;
  idempotencyKey: string;
  state: 'IN_PROGRESS' | 'BOUND' | 'FAILED_RELEASED';
  lockToken: string;
  /** Durable O5 audit + late-result guard, written atomically with an ADMIN_RISK_ACCEPTED REFUND_INTENT. */
  adminRiskAudit?: AiAvatarAdminRiskRefundAudit;
  lateDispatchGuard?: boolean;
  generationId?: string;
  leaseExpiresAt: string;
  createdAt: string;
  updatedAt: string;
  lastError?: string;
  failureHttpStatus?: number;
  failureCode?: string;
  /** Charge identity. Increments only after FAILED_REFUNDED. Absent on legacy locks (= attempt 1, random ids). */
  attempt?: number;
  /** Deterministic per-attempt Generation id; also the reservation and refund reference. */
  plannedGenerationId?: string;
  /** Fencing counter: +1 on every claim/takeover. */
  leaderEpoch?: number;
  phase?: AiAvatarAttemptPhase;
  leaseStartedAt?: string;
  generationBoundAt?: string;
  reservedCredits?: number;
  dispatchEpoch?: number;
  dispatchAuthorizedAt?: string;
  dispatchDeadlineAt?: string;
  dispatchInstanceId?: string;
  refundIntentAt?: string;
  refundIntentKind?: AiAvatarRefundIntentKind;
  refundedAt?: string;
}

export interface AiAvatarAdminRiskRefundAudit {
  adminId: string;
  reason: string;
  riskAcceptedLateProviderTask: true;
  acceptedAt: string;
  evidence: Record<string, unknown>;
  dispatchQuietUntil: string;
  holdMs: number;
}

export type AccountDeletionStatus = 'in_progress' | 'pending_reconciliation' | 'failed' | 'completed';

export interface AccountDeletionRecord {
  userId: string;
  subjectPseudonym: string;
  status: AccountDeletionStatus;
  requestedAt: string;
  updatedAt: string;
  completedAt?: string;
  preservedGenerationIds?: string[];
  preservedProfileIds?: string[];
  preservedMediaFileIds?: string[];
  pendingMediaFileIds?: string[];
  failedMediaFiles?: Array<{ fileId: string; reason: string }>;
  stepProgress?: {
    lockedOut: boolean;
    billingPreserved: boolean;
    grantsRevoked: boolean;
    transactionsPseudonymized: boolean;
    paymentsPseudonymized: boolean;
    reportsAnonymized: boolean;
    consentAuditsAnonymized: boolean;
    mediaCleaned: boolean;
    generationsDeleted: boolean;
    avatarProfilesDeleted: boolean;
    likesDeleted: boolean;
    identityDeleted: boolean;
    readBackVerified: boolean;
  };
  lastError?: string;
  summary?: {
    generationsDeleted: number;
    generationsPreserved: number;
    mediaDeleted: number;
    mediaFailed: number;
    avatarProfilesDeleted: number;
    avatarProfilesPreserved: number;
    grantsRevoked: number;
    transactionsRetained: number;
    paymentsRetained: number;
    reportsAnonymized: number;
    consentAuditsAnonymized: number;
    subscriptionPreserved: boolean;
  };
}

export interface AccountDeletionCascadeResult {
  success: boolean;
  complete: boolean;
  status: AccountDeletionStatus;
  record: AccountDeletionRecord;
  pendingReconciliationCount: number;
  failedMediaFiles: Array<{ fileId: string; reason: string }>;
  error?: string;
}

export type ContentReportStatus = 'OPEN' | 'IN_REVIEW' | 'ACTIONED' | 'DISMISSED';

export interface ContentReport {
  id: string;
  generationId: string;
  userId?: string;
  templateId?: string;
  workflow?: string;
  consentSource?: string;
  consentVersion?: string;
  reason: string;
  details?: string;
  status: ContentReportStatus;
  timestamp: string;
  createdAt?: string;
  updatedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  adminNote?: string;
  reviewHistory?: Array<{
    status: ContentReportStatus;
    reviewedBy: string;
    reviewedAt: string;
    note?: string;
  }>;
}
