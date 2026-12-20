/**
 * Centralized Pricing, Live USD/INR FX & Cost Calculation Service.
 *
 * Strict Business Rule:
 * Actual Provider Cost (USD)
 * -> Fresh Live USD/INR Conversion (with TTL cache; fail-closed if expired!)
 * -> INR Provider Cost
 * -> +40% Business Markup (applied strictly ONCE)
 * -> Final Customer Credit Cost (1 Credit = ₹1 INR)
 *
 * Multi-Unit Tariff Support:
 * - Photo models: `per_image` tariff (e.g., gemini-2.5-flash-image = $0.039/image)
 * - Video / FaceSwap models: `per_second` tariff (duration × resolution tariff)
 * - Smart FFmpeg canvas: local fixed credit / $0 provider cost
 *
 * Strict Safety Separation:
 * - Low-level `calculateEstimatedProviderCostUsd(..., allowPublishedListPriceFallback: false)`
 *   keeps strict PENDING_QUOTE behavior when account-specific quote verification is absent.
 * - Customer-facing `calculateCustomerTemplateQuote` / `calculateCustomerFaceSwapQuote`
 *   computes exact credits from verified account quotes OR published official tariffs when FX is fresh,
 *   while remaining strictly blocked on `isEvaluationOnly` models (like Gemini Omni 1.2) or expired FX.
 */

import type { FxRateStatus, Template } from '../../types';

export interface ProviderCostUsdCatalog {
  photoSmartUsd: number;
  photoAiDiffusionUsd: number;
  photo4kHdrDiffusionUsd: number;
  videoSmartMotionUsd: number;
  videoAiDiffusionUsd: number;
  faceSwapVideoUsd: number;
  audioSyncUsd: number;
}

export interface PricingSettings {
  usdToInrRate: number;
  rateSource: string;
  updatedAt: string;
  expiresAt: string;
  lastVerifiedRate: number;
  markupPercent: number;
  currency: string;
  creditsPerInr: number;
  providerCostsUsd: ProviderCostUsdCatalog;
}

export type SupportStatus = 'SUPPORTED' | 'UNSUPPORTED' | 'UNKNOWN';
export type VerificationStatus = 'VERIFIED' | 'PENDING_QUOTE' | 'NOT_TESTED';
export type BillingUnit = 'per_image' | 'per_second' | 'live_api_quote';

export type IterativeEditKind =
  | 'true_output_edit'
  | 'instruction_rerender'
  | 'caption_rerender'
  | 'none';

export type IterativeEditMode =
  | 'image_edit'
  | 'smart_rerender'
  | 'video_instruction_rerender'
  | 'unsupported';

export type CustomizationCapabilityMode =
  | 'visual_edit'
  | 'video_instruction'
  | 'caption_only'
  | 'none';

export type QuoteVerificationMode =
  | 'per_image_published'
  | 'per_second_pending_account_quote'
  | 'per_second_published_eval'
  | 'live_pricing_api'
  | 'local_fixed';

export type RequiredAssetRoleSpec =
  | 'TEMPLATE_AFTER_REFERENCE'
  | 'TEMPLATE_DRIVING_VIDEO'
  | 'CUSTOMER_SOURCE_PHOTO';

export interface WorkflowCapabilitySpec {
  workflow: string;
  workflowLabel: string;
  templateTypes: Array<'photo' | 'video'>;
  generationSupported: boolean;
  iterativeEditKind: IterativeEditKind;
  iterativeEditMode: IterativeEditMode;
  customizationMode: CustomizationCapabilityMode;
  requiredAssetRoles: RequiredAssetRoleSpec[];
  defaultInputType: 'IMAGE_ONLY' | 'VIDEO_ONLY' | 'IMAGE_OR_VIDEO' | 'NONE';
  supportedInputRoles: string[];
}

export interface ResolutionTariff {
  resolution: '480p' | '720p' | '1080p';
  publishedListPricePerSecondUsd: number;
  openApiDocPricePerSecondUsd?: number;
  accountQuotePerSecondUsd?: number;
  publishedListPricePerImageUsd?: number;
  accountQuotePerImageUsd?: number;
  supportStatus: SupportStatus;
  renderingTestStatus: VerificationStatus;
}

export interface ModelRegistryEntry {
  modelId: string;
  modelLabel?: string;
  engine: 'AI_GENERATION' | 'SMART_TEMPLATE';
  provider: 'higgsfield' | 'gemini' | 'wavespeed' | 'smart_template';
  providerLabel?: string;
  adapterId: 'geminiAdapter' | 'faceSwapAdapter' | 'videoProviderAdapter' | 'waveSpeedAvatarAdapter' | 'smartCanvas';
  adapterLabel?: string;
  workflow:
    | 'VIDEO_FACE_REPLACEMENT'
    | 'OBJECT_SWAP'
    | 'MOTION_TRANSFER'
    | 'VIDEO_EDIT'
    | 'IMAGE_TO_VIDEO'
    | 'PHOTO_EDIT'
    | 'PHOTO_GENERATION'
    | 'PHOTO_FACE_SWAP'
    | 'AVATAR_LIP_SYNC'
    | 'AVATAR_SPEAK_SCRIPT'
    | 'AVATAR_CUSTOM_LOOK';
  templateTypes: Array<'photo' | 'video'>;
  supportedWorkflows: WorkflowCapabilitySpec[];
  allowCustomStyleWorkflows?: boolean;
  defaultCustomWorkflowBehavior?: Omit<WorkflowCapabilitySpec, 'workflow' | 'workflowLabel'>;
  billingUnit: BillingUnit;
  publishedPerImageUsd?: number;
  accountQuotePerImageUsd?: number;
  resolutionTariffs: Record<'480p' | '720p' | '1080p', ResolutionTariff>;
  appDefaultResolution?: '480p' | '720p' | '1080p';
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  appDefaultDurationSeconds?: number;
  billsSourceVideo: boolean | 'source_only' | 'UNKNOWN';
  endpointVerificationStatus: VerificationStatus;
  generationTestStatus: VerificationStatus;
  quoteVerificationMode: QuoteVerificationMode;
  isEvaluationOnly?: boolean;
  isFaceSwapCapable?: boolean;
  isModeBNotReady?: boolean;
}

export interface FaceSwapProviderOption {
  provider: string;
  providerLabel: string;
  adapters: Array<{
    adapter: string;
    adapterLabel: string;
    models: Array<{
      model: string;
      modelLabel: string;
      workflows: Array<{ workflow: string; workflowLabel: string }>;
      supportedResolutions: Array<'480p' | '720p' | '1080p'>;
      isEvaluationOnly?: boolean;
    }>;
  }>;
}

/**
 * Legacy / Alias Model Normalization Map (preserves templates untouched while resolving registry specs cleanly).
 */
export const MODEL_ALIAS_MAP: Record<string, string> = {
  'gemini-omni-1.1-flash': 'gemini-omni-1.2-flash',
  'gemini-2.5-flash-preview-image': 'gemini-2.5-flash-image',
  'editorial-v1': 'gemini-3.1-flash-image',
  'aesthetic-v2': 'gemini-3.1-flash-image',
  'monochrome-pro': 'gemini-3.1-flash-image',
  'higgsfield/genjutsu-light/motion-transfer/v1.0': 'hf_mult_motion_control_flash',
  'higgsfield/genjutsu/motion-transfer/v1.0': 'hf_genjutsu_motion_transfer_standard',
  'higgsfield/genjutsu-light/object-swap/v1.0': 'hf_mult_replace_object_flash',
  'gemini-2.5-flash-preview-tts': 'gemini-3.8-flash-lite-tts'
};

export const LEGACY_SMART_CANVAS_MODEL_IDS = new Set<string>([
  'smart_canvas',
  'smart_canvas_ffmpeg',
  'film-grain-engine',
  'story-grid-v1',
  'academia-v1',
  'travel-v1',
  'collage-v1',
  'synthwave-v2'
]);

export function resolveCanonicalModelId(modelId?: string | null): string {
  const clean = (modelId || '').trim();
  if (!clean) return '';
  return MODEL_ALIAS_MAP[clean] || clean;
}

export function getRegisteredModelEntry(modelId?: string | null): ModelRegistryEntry | undefined {
  const clean = (modelId || '').trim();
  if (!clean) return undefined;
  if (MODEL_REGISTRY[clean]) return MODEL_REGISTRY[clean];
  const canonical = resolveCanonicalModelId(clean);
  return MODEL_REGISTRY[canonical];
}

const SMART_CANVAS_PHOTO_WORKFLOW_SPECS: WorkflowCapabilitySpec[] = [
  {
    workflow: 'retro-polaroid-warm',
    workflowLabel: 'Retro Polaroid Warm (Photo)',
    templateTypes: ['photo'],
    generationSupported: true,
    iterativeEditKind: 'caption_rerender',
    iterativeEditMode: 'smart_rerender',
    customizationMode: 'caption_only',
    requiredAssetRoles: [],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  },
  {
    workflow: 'story-clean-minimal',
    workflowLabel: 'Story Clean Minimal (Photo)',
    templateTypes: ['photo'],
    generationSupported: true,
    iterativeEditKind: 'caption_rerender',
    iterativeEditMode: 'smart_rerender',
    customizationMode: 'caption_only',
    requiredAssetRoles: [],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  },
  {
    workflow: 'dark-academia-mood',
    workflowLabel: 'Dark Academia Mood (Photo)',
    templateTypes: ['photo'],
    generationSupported: true,
    iterativeEditKind: 'caption_rerender',
    iterativeEditMode: 'smart_rerender',
    customizationMode: 'caption_only',
    requiredAssetRoles: [],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  },
  {
    workflow: 'bali-jungle-glow',
    workflowLabel: 'Bali Jungle Glow (Photo)',
    templateTypes: ['photo'],
    generationSupported: true,
    iterativeEditKind: 'caption_rerender',
    iterativeEditMode: 'smart_rerender',
    customizationMode: 'caption_only',
    requiredAssetRoles: [],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  },
  {
    workflow: 'film-strip-carousel',
    workflowLabel: 'Film Strip Carousel (Photo)',
    templateTypes: ['photo'],
    generationSupported: true,
    iterativeEditKind: 'caption_rerender',
    iterativeEditMode: 'smart_rerender',
    customizationMode: 'caption_only',
    requiredAssetRoles: [],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  },
  {
    workflow: 'good-morning-frame',
    workflowLabel: 'Good Morning Frame (Photo)',
    templateTypes: ['photo'],
    generationSupported: true,
    iterativeEditKind: 'caption_rerender',
    iterativeEditMode: 'smart_rerender',
    customizationMode: 'caption_only',
    requiredAssetRoles: [],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  }
];

const SMART_CANVAS_VIDEO_WORKFLOW_SPECS: WorkflowCapabilitySpec[] = [
  {
    workflow: 'synthwave-grid-animation',
    workflowLabel: 'Synthwave Grid Animation (5s Video)',
    templateTypes: ['video'],
    generationSupported: true,
    iterativeEditKind: 'caption_rerender',
    iterativeEditMode: 'smart_rerender',
    customizationMode: 'caption_only',
    requiredAssetRoles: [],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  },
  {
    workflow: 'cyber-synthwave-horizon',
    workflowLabel: 'Cyber Synthwave Horizon (Video)',
    templateTypes: ['video'],
    generationSupported: true,
    iterativeEditKind: 'caption_rerender',
    iterativeEditMode: 'smart_rerender',
    customizationMode: 'caption_only',
    requiredAssetRoles: [],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  }
];

const GEMINI_PHOTO_WORKFLOW_SPECS: WorkflowCapabilitySpec[] = [
  {
    workflow: 'PHOTO_GENERATION',
    workflowLabel: 'AI Photo Generation (Reference Fidelity)',
    templateTypes: ['photo'],
    generationSupported: true,
    iterativeEditKind: 'true_output_edit',
    iterativeEditMode: 'image_edit',
    customizationMode: 'visual_edit',
    requiredAssetRoles: ['TEMPLATE_AFTER_REFERENCE'],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  },
  {
    workflow: 'PHOTO_EDIT',
    workflowLabel: 'AI Photo Edit (Identity-Locked Inpaint)',
    templateTypes: ['photo'],
    generationSupported: true,
    iterativeEditKind: 'true_output_edit',
    iterativeEditMode: 'image_edit',
    customizationMode: 'visual_edit',
    requiredAssetRoles: ['TEMPLATE_AFTER_REFERENCE'],
    defaultInputType: 'IMAGE_ONLY',
    supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
  }
];

/**
 * Authoritative Central Model & Template Capability Registry.
 */
export const MODEL_REGISTRY: Record<string, ModelRegistryEntry> = {
  'hf_mult_motion_control_flash': {
    modelId: 'hf_mult_motion_control_flash',
    modelLabel: 'Genjutsu Light Motion Transfer (genjutsu-light/motion-transfer/v1.0 · 4–15s)',
    engine: 'AI_GENERATION',
    provider: 'higgsfield',
    providerLabel: 'Higgsfield AI (Genjutsu Light)',
    adapterId: 'faceSwapAdapter',
    adapterLabel: 'Higgsfield Genjutsu Motion & Swap Adapter',
    workflow: 'MOTION_TRANSFER',
    templateTypes: ['video'],
    supportedWorkflows: [
      {
        workflow: 'MOTION_TRANSFER',
        workflowLabel: 'Motion Transfer & Face Swap (MOTION_TRANSFER)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'instruction_rerender',
        iterativeEditMode: 'video_instruction_rerender',
        customizationMode: 'video_instruction',
        requiredAssetRoles: ['TEMPLATE_DRIVING_VIDEO'],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
      },
      {
        workflow: 'VIDEO_FACE_REPLACEMENT',
        workflowLabel: 'Video Face Replacement (VIDEO_FACE_REPLACEMENT)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'instruction_rerender',
        iterativeEditMode: 'video_instruction_rerender',
        customizationMode: 'video_instruction',
        requiredAssetRoles: ['TEMPLATE_DRIVING_VIDEO'],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
      }
    ],
    billingUnit: 'per_second',
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0.0739, openApiDocPricePerSecondUsd: 0.0739, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0.1471, openApiDocPricePerSecondUsd: 0.1471, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0.2936, openApiDocPricePerSecondUsd: 0.2936, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '480p',
    minDurationSeconds: 4,
    maxDurationSeconds: 15,
    appDefaultDurationSeconds: 7,
    billsSourceVideo: false,
    endpointVerificationStatus: 'PENDING_QUOTE',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_second_pending_account_quote',
    isFaceSwapCapable: true
  },
  'hf_genjutsu_motion_transfer_standard': {
    modelId: 'hf_genjutsu_motion_transfer_standard',
    modelLabel: 'Standard Genjutsu Motion Transfer (genjutsu/motion-transfer/v1.0 · 4–30s)',
    engine: 'AI_GENERATION',
    provider: 'higgsfield',
    providerLabel: 'Higgsfield AI (Standard Genjutsu)',
    adapterId: 'faceSwapAdapter',
    adapterLabel: 'Higgsfield Genjutsu Motion & Swap Adapter',
    workflow: 'MOTION_TRANSFER',
    templateTypes: ['video'],
    supportedWorkflows: [
      {
        workflow: 'MOTION_TRANSFER',
        workflowLabel: 'Motion Transfer Continuous <= 30s (MOTION_TRANSFER)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'instruction_rerender',
        iterativeEditMode: 'video_instruction_rerender',
        customizationMode: 'video_instruction',
        requiredAssetRoles: ['TEMPLATE_DRIVING_VIDEO'],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
      },
      {
        workflow: 'VIDEO_FACE_REPLACEMENT',
        workflowLabel: 'Video Face Replacement Continuous <= 30s (VIDEO_FACE_REPLACEMENT)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'instruction_rerender',
        iterativeEditMode: 'video_instruction_rerender',
        customizationMode: 'video_instruction',
        requiredAssetRoles: ['TEMPLATE_DRIVING_VIDEO'],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
      }
    ],
    billingUnit: 'per_second',
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0.154, openApiDocPricePerSecondUsd: 0.154, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0.3446, openApiDocPricePerSecondUsd: 0.3446, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0.8346, openApiDocPricePerSecondUsd: 0.8346, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '480p',
    minDurationSeconds: 4,
    maxDurationSeconds: 30,
    appDefaultDurationSeconds: 7,
    billsSourceVideo: 'source_only',
    endpointVerificationStatus: 'PENDING_QUOTE',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_second_pending_account_quote',
    isFaceSwapCapable: true
  },
  'hf_mult_replace_object_flash': {
    modelId: 'hf_mult_replace_object_flash',
    modelLabel: 'Object Swap Flash (genjutsu-light/object-swap/v1.0)',
    engine: 'AI_GENERATION',
    provider: 'higgsfield',
    providerLabel: 'Higgsfield AI (Genjutsu Light)',
    adapterId: 'faceSwapAdapter',
    adapterLabel: 'Higgsfield Genjutsu Motion & Swap Adapter',
    workflow: 'OBJECT_SWAP',
    templateTypes: ['video'],
    supportedWorkflows: [
      {
        workflow: 'OBJECT_SWAP',
        workflowLabel: 'Character / Object Swap (OBJECT_SWAP)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'none',
        iterativeEditMode: 'unsupported',
        customizationMode: 'none',
        requiredAssetRoles: ['TEMPLATE_DRIVING_VIDEO'],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO']
      }
    ],
    billingUnit: 'per_second',
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0.0739, openApiDocPricePerSecondUsd: 0.0739, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0.1471, openApiDocPricePerSecondUsd: 0.1471, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0.2936, openApiDocPricePerSecondUsd: 0.2936, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '720p',
    minDurationSeconds: 4,
    maxDurationSeconds: 15,
    appDefaultDurationSeconds: 7,
    billsSourceVideo: false,
    endpointVerificationStatus: 'PENDING_QUOTE',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_second_pending_account_quote',
    isFaceSwapCapable: true
  },
  'gemini-2.5-flash-image': {
    modelId: 'gemini-2.5-flash-image',
    modelLabel: 'Gemini 2.5 Flash Image ($0.039/img)',
    engine: 'AI_GENERATION',
    provider: 'gemini',
    providerLabel: 'Google Gemini (Photo AI)',
    adapterId: 'geminiAdapter',
    adapterLabel: 'Google Gemini Photo & Edit Adapter',
    workflow: 'PHOTO_GENERATION',
    templateTypes: ['photo'],
    supportedWorkflows: GEMINI_PHOTO_WORKFLOW_SPECS,
    allowCustomStyleWorkflows: true,
    defaultCustomWorkflowBehavior: {
      templateTypes: ['photo'],
      generationSupported: true,
      iterativeEditKind: 'true_output_edit',
      iterativeEditMode: 'image_edit',
      customizationMode: 'visual_edit',
      requiredAssetRoles: ['TEMPLATE_AFTER_REFERENCE'],
      defaultInputType: 'IMAGE_ONLY',
      supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
    },
    billingUnit: 'per_image',
    publishedPerImageUsd: 0.039,
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.039, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.039, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.039, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '1080p',
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_image_published'
  },
  'gemini-3.1-flash-lite-image': {
    modelId: 'gemini-3.1-flash-lite-image',
    modelLabel: 'Gemini 3.1 Flash Lite Image ($0.045/img)',
    engine: 'AI_GENERATION',
    provider: 'gemini',
    providerLabel: 'Google Gemini (Photo AI)',
    adapterId: 'geminiAdapter',
    adapterLabel: 'Google Gemini Photo & Edit Adapter',
    workflow: 'PHOTO_GENERATION',
    templateTypes: ['photo'],
    supportedWorkflows: GEMINI_PHOTO_WORKFLOW_SPECS,
    allowCustomStyleWorkflows: true,
    defaultCustomWorkflowBehavior: {
      templateTypes: ['photo'],
      generationSupported: true,
      iterativeEditKind: 'true_output_edit',
      iterativeEditMode: 'image_edit',
      customizationMode: 'visual_edit',
      requiredAssetRoles: ['TEMPLATE_AFTER_REFERENCE'],
      defaultInputType: 'IMAGE_ONLY',
      supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
    },
    billingUnit: 'per_image',
    publishedPerImageUsd: 0.045,
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.045, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.045, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.045, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '1080p',
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_image_published'
  },
  'gemini-3.1-flash-image': {
    modelId: 'gemini-3.1-flash-image',
    modelLabel: 'Gemini 3.1 Flash Image ($0.067/img)',
    engine: 'AI_GENERATION',
    provider: 'gemini',
    providerLabel: 'Google Gemini (Photo AI)',
    adapterId: 'geminiAdapter',
    adapterLabel: 'Google Gemini Photo & Edit Adapter',
    workflow: 'PHOTO_GENERATION',
    templateTypes: ['photo'],
    supportedWorkflows: GEMINI_PHOTO_WORKFLOW_SPECS,
    allowCustomStyleWorkflows: true,
    defaultCustomWorkflowBehavior: {
      templateTypes: ['photo'],
      generationSupported: true,
      iterativeEditKind: 'true_output_edit',
      iterativeEditMode: 'image_edit',
      customizationMode: 'visual_edit',
      requiredAssetRoles: ['TEMPLATE_AFTER_REFERENCE'],
      defaultInputType: 'IMAGE_ONLY',
      supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
    },
    billingUnit: 'per_image',
    publishedPerImageUsd: 0.067,
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.067, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.067, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0.067, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '1080p',
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_image_published'
  },
  'gemini-omni-1.2-flash': {
    modelId: 'gemini-omni-1.2-flash',
    modelLabel: 'Gemini Omni 1.2 Flash (Evaluation-Only Video)',
    engine: 'AI_GENERATION',
    provider: 'gemini',
    providerLabel: 'Google Gemini Video (Omni 1.2 Flash)',
    adapterId: 'videoProviderAdapter',
    adapterLabel: 'Gemini Interactions Omni Video Adapter',
    workflow: 'VIDEO_EDIT',
    templateTypes: ['video'],
    supportedWorkflows: [
      {
        workflow: 'VIDEO_EDIT',
        workflowLabel: 'Omni Video Edit (VIDEO_EDIT)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'instruction_rerender',
        iterativeEditMode: 'video_instruction_rerender',
        customizationMode: 'video_instruction',
        requiredAssetRoles: [],
        defaultInputType: 'IMAGE_OR_VIDEO',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B', 'CUSTOMER_SOURCE_VIDEO']
      },
      {
        workflow: 'IMAGE_TO_VIDEO',
        workflowLabel: 'Image-to-Video (IMAGE_TO_VIDEO)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'instruction_rerender',
        iterativeEditMode: 'video_instruction_rerender',
        customizationMode: 'video_instruction',
        requiredAssetRoles: [],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
      }
    ],
    allowCustomStyleWorkflows: true,
    defaultCustomWorkflowBehavior: {
      templateTypes: ['video'],
      generationSupported: true,
      iterativeEditKind: 'none',
      iterativeEditMode: 'unsupported',
      customizationMode: 'video_instruction',
      requiredAssetRoles: [],
      defaultInputType: 'IMAGE_ONLY',
      supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B', 'CUSTOMER_SOURCE_VIDEO']
    },
    billingUnit: 'per_second',
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0.15, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0.30, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '720p',
    minDurationSeconds: 3,
    maxDurationSeconds: 15,
    appDefaultDurationSeconds: 5,
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_second_published_eval',
    isEvaluationOnly: true,
    isFaceSwapCapable: true
  },
  'smart_canvas': {
    modelId: 'smart_canvas',
    modelLabel: 'Smart Canvas Photo (Local Resvg Frame Engine)',
    engine: 'SMART_TEMPLATE',
    provider: 'smart_template',
    providerLabel: 'Smart Canvas (Local Resvg/FFmpeg)',
    adapterId: 'smartCanvas',
    adapterLabel: 'Smart Canvas Deterministic Renderer',
    workflow: 'PHOTO_GENERATION',
    templateTypes: ['photo'],
    supportedWorkflows: SMART_CANVAS_PHOTO_WORKFLOW_SPECS,
    allowCustomStyleWorkflows: true,
    defaultCustomWorkflowBehavior: {
      templateTypes: ['photo'],
      generationSupported: true,
      iterativeEditKind: 'caption_rerender',
      iterativeEditMode: 'smart_rerender',
      customizationMode: 'caption_only',
      requiredAssetRoles: [],
      defaultInputType: 'IMAGE_ONLY',
      supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
    },
    billingUnit: 'per_image',
    publishedPerImageUsd: 0,
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0, publishedListPricePerImageUsd: 0, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '1080p',
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'local_fixed'
  },
  'smart_canvas_ffmpeg': {
    modelId: 'smart_canvas_ffmpeg',
    modelLabel: 'Smart Canvas Video & Motion (Local Resvg + FFmpeg)',
    engine: 'SMART_TEMPLATE',
    provider: 'smart_template',
    providerLabel: 'Smart Canvas (Local Resvg/FFmpeg)',
    adapterId: 'smartCanvas',
    adapterLabel: 'Smart Canvas Deterministic Renderer',
    workflow: 'VIDEO_EDIT',
    templateTypes: ['photo', 'video'],
    supportedWorkflows: [
      ...SMART_CANVAS_PHOTO_WORKFLOW_SPECS,
      ...SMART_CANVAS_VIDEO_WORKFLOW_SPECS,
      {
        workflow: 'VIDEO_EDIT',
        workflowLabel: 'Smart Canvas Video Frame (VIDEO_EDIT)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'caption_rerender',
        iterativeEditMode: 'smart_rerender',
        customizationMode: 'caption_only',
        requiredAssetRoles: [],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
      }
    ],
    allowCustomStyleWorkflows: true,
    defaultCustomWorkflowBehavior: {
      templateTypes: ['photo', 'video'],
      generationSupported: true,
      iterativeEditKind: 'caption_rerender',
      iterativeEditMode: 'smart_rerender',
      customizationMode: 'caption_only',
      requiredAssetRoles: [],
      defaultInputType: 'IMAGE_ONLY',
      supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'CUSTOMER_SOURCE_PHOTO_PERSON_A', 'CUSTOMER_SOURCE_PHOTO_PERSON_B']
    },
    billingUnit: 'per_second',
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '720p',
    minDurationSeconds: 3,
    maxDurationSeconds: 15,
    appDefaultDurationSeconds: 5,
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'local_fixed'
  },
  'wavespeed-ai/infinitetalk-fast': {
    modelId: 'wavespeed-ai/infinitetalk-fast',
    modelLabel: 'WaveSpeed InfiniteTalk Fast (AI Avatar Lip-Sync & Speak Script)',
    engine: 'AI_GENERATION',
    provider: 'wavespeed',
    providerLabel: 'WaveSpeedAI (AI Avatar Studio)',
    adapterId: 'waveSpeedAvatarAdapter',
    adapterLabel: 'WaveSpeedAI InfiniteTalk / OmniVoice Adapter',
    workflow: 'AVATAR_LIP_SYNC',
    templateTypes: ['video'],
    supportedWorkflows: [
      {
        workflow: 'AVATAR_LIP_SYNC',
        workflowLabel: 'Avatar Sing / Lip-Sync with My Audio (Mode A)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'none',
        iterativeEditMode: 'unsupported',
        customizationMode: 'video_instruction',
        requiredAssetRoles: [],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO']
      },
      {
        workflow: 'AVATAR_SPEAK_SCRIPT',
        workflowLabel: 'Avatar Speak My Script (Mode B Stage 2 Video)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'none',
        iterativeEditMode: 'unsupported',
        customizationMode: 'video_instruction',
        requiredAssetRoles: [],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO']
      }
    ],
    allowCustomStyleWorkflows: false,
    billingUnit: 'live_api_quote',
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '480p',
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'live_pricing_api'
  },
  'wavespeed-ai/omnivoice/voice-clone': {
    modelId: 'wavespeed-ai/omnivoice/voice-clone',
    modelLabel: 'WaveSpeed OmniVoice Clone (Mode B My Voice + Script)',
    engine: 'AI_GENERATION',
    provider: 'wavespeed',
    providerLabel: 'WaveSpeedAI (AI Avatar Studio)',
    adapterId: 'waveSpeedAvatarAdapter',
    adapterLabel: 'WaveSpeedAI InfiniteTalk / OmniVoice Adapter',
    workflow: 'AVATAR_SPEAK_SCRIPT',
    templateTypes: ['video'],
    supportedWorkflows: [
      {
        workflow: 'AVATAR_SPEAK_SCRIPT',
        workflowLabel: 'Avatar Speak My Script — My Voice (Mode B Stage 1)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'none',
        iterativeEditMode: 'unsupported',
        customizationMode: 'none',
        requiredAssetRoles: [],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO']
      }
    ],
    allowCustomStyleWorkflows: false,
    billingUnit: 'live_api_quote',
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'live_pricing_api',
    isEvaluationOnly: false,
    isModeBNotReady: false
  },
  'gemini-3.8-flash-lite-tts': {
    modelId: 'gemini-3.8-flash-lite-tts',
    modelLabel: 'Gemini 3.8 Flash Lite TTS (Mode B Preset Voice)',
    engine: 'AI_GENERATION',
    provider: 'gemini',
    providerLabel: 'Google Gemini (Speech TTS)',
    adapterId: 'geminiAdapter',
    adapterLabel: 'Google Gemini TTS Speech Adapter',
    workflow: 'AVATAR_SPEAK_SCRIPT',
    templateTypes: ['video'],
    supportedWorkflows: [
      {
        workflow: 'AVATAR_SPEAK_SCRIPT',
        workflowLabel: 'Avatar Speak My Script — AI Preset Voice (Mode B Stage 1)',
        templateTypes: ['video'],
        generationSupported: true,
        iterativeEditKind: 'none',
        iterativeEditMode: 'unsupported',
        customizationMode: 'none',
        requiredAssetRoles: [],
        defaultInputType: 'NONE',
        supportedInputRoles: []
      }
    ],
    allowCustomStyleWorkflows: false,
    billingUnit: 'per_second',
    publishedPerImageUsd: 0.005,
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0.0012, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0.0012, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0.0012, supportStatus: 'UNSUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '480p',
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_image_published',
    isEvaluationOnly: false,
    isModeBNotReady: false
  },
  'wavespeed-ai/image-head-swap': {
    modelId: 'wavespeed-ai/image-head-swap',
    modelLabel: 'WaveSpeed Image Head Swap (Custom Avatar Look)',
    engine: 'AI_GENERATION',
    provider: 'wavespeed',
    providerLabel: 'WaveSpeed AI',
    adapterId: 'waveSpeedAvatarAdapter',
    adapterLabel: 'WaveSpeed Head Swap Adapter',
    workflow: 'AVATAR_CUSTOM_LOOK',
    templateTypes: ['photo'],
    supportedWorkflows: [
      {
        workflow: 'AVATAR_CUSTOM_LOOK',
        workflowLabel: 'Two-Photo Custom Look Avatar (Head Swap Stage 1)',
        templateTypes: ['photo'],
        generationSupported: true,
        iterativeEditKind: 'none',
        iterativeEditMode: 'unsupported',
        customizationMode: 'none',
        requiredAssetRoles: ['CUSTOMER_SOURCE_PHOTO', 'TEMPLATE_AFTER_REFERENCE'],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: ['CUSTOMER_SOURCE_PHOTO', 'TEMPLATE_AFTER_REFERENCE']
      }
    ],
    allowCustomStyleWorkflows: false,
    billingUnit: 'per_image',
    publishedPerImageUsd: 0.025,
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0.025, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0.025, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0.025, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_image_published',
    isEvaluationOnly: false,
    isModeBNotReady: false
  },
  'wavespeed-ai/image-face-swap': {
    modelId: 'wavespeed-ai/image-face-swap',
    modelLabel: 'WaveSpeed Image Face Swap (Main Photo — Single & Couple Two-Pass)',
    engine: 'AI_GENERATION',
    provider: 'wavespeed',
    providerLabel: 'WaveSpeed AI',
    adapterId: 'waveSpeedAvatarAdapter',
    adapterLabel: 'WaveSpeed Shared Adapter (Image Face Swap)',
    workflow: 'PHOTO_FACE_SWAP',
    templateTypes: ['photo'],
    supportedWorkflows: [
      {
        workflow: 'PHOTO_FACE_SWAP',
        workflowLabel: 'Main Photo Template Face Swap (Single / Couple Two-Pass)',
        templateTypes: ['photo'],
        generationSupported: true,
        iterativeEditKind: 'none',
        iterativeEditMode: 'unsupported',
        customizationMode: 'none',
        requiredAssetRoles: ['CUSTOMER_SOURCE_PHOTO', 'TEMPLATE_AFTER_REFERENCE'],
        defaultInputType: 'IMAGE_ONLY',
        supportedInputRoles: [
          'CUSTOMER_SOURCE_PHOTO',
          'CUSTOMER_SOURCE_PHOTO_PERSON_A',
          'CUSTOMER_SOURCE_PHOTO_PERSON_B',
          'TEMPLATE_AFTER_REFERENCE'
        ]
      }
    ],
    allowCustomStyleWorkflows: false,
    billingUnit: 'per_image',
    publishedPerImageUsd: 0.01,
    resolutionTariffs: {
      '480p': { resolution: '480p', publishedListPricePerSecondUsd: 0.01, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '720p': { resolution: '720p', publishedListPricePerSecondUsd: 0.01, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' },
      '1080p': { resolution: '1080p', publishedListPricePerSecondUsd: 0.01, supportStatus: 'SUPPORTED', renderingTestStatus: 'NOT_TESTED' }
    },
    appDefaultResolution: '1080p',
    billsSourceVideo: false,
    endpointVerificationStatus: 'VERIFIED',
    generationTestStatus: 'NOT_TESTED',
    quoteVerificationMode: 'per_image_published',
    isEvaluationOnly: false,
    isModeBNotReady: false
  }
};

export const HEAD_SWAP_LAUNCH_PRICING_CONFIG = {
  modelId: 'wavespeed-ai/image-head-swap',
  publishedOwnerCostUsdPerRun: 0.025,
  launchCustomerChargeEnabled: true,
  launchCustomerCredits: 4,
  dormantFutureCustomerCredits: 4,
  dailyFreeCustomerLimit: 3
} as const;

export function resolveHeadSwapLaunchCharge(options?: {
  isAdminFree?: boolean;
  chargeCustomerEnabled?: boolean;
}) {
  if (options?.isAdminFree) {
    return {
      customerCredits: 0,
      ownerEstimatedCostUsd: HEAD_SWAP_LAUNCH_PRICING_CONFIG.publishedOwnerCostUsdPerRun,
      isLaunchFree: true
    };
  }
  const chargeEnabled =
    options?.chargeCustomerEnabled ?? HEAD_SWAP_LAUNCH_PRICING_CONFIG.launchCustomerChargeEnabled;
  return {
    customerCredits: chargeEnabled ? HEAD_SWAP_LAUNCH_PRICING_CONFIG.dormantFutureCustomerCredits : 0,
    ownerEstimatedCostUsd: HEAD_SWAP_LAUNCH_PRICING_CONFIG.publishedOwnerCostUsdPerRun,
    isLaunchFree: !chargeEnabled
  };
}

/**
 * Cascading FaceSwap / Character Video Provider -> Adapter -> Model -> Workflow Compatibility Matrix,
 * dynamically derived from the single authoritative MODEL_REGISTRY.
 */
export function buildFaceSwapCompatibleCombinationsFromRegistry(): FaceSwapProviderOption[] {
  const providerMap = new Map<string, FaceSwapProviderOption>();
  for (const entry of Object.values(MODEL_REGISTRY)) {
    if (!entry.isFaceSwapCapable) continue;
    let provObj = providerMap.get(entry.provider);
    if (!provObj) {
      provObj = {
        provider: entry.provider,
        providerLabel: entry.providerLabel || entry.provider,
        adapters: []
      };
      providerMap.set(entry.provider, provObj);
    }
    let adapterObj = provObj.adapters.find((a) => a.adapter === entry.adapterId);
    if (!adapterObj) {
      adapterObj = {
        adapter: entry.adapterId,
        adapterLabel: entry.adapterLabel || entry.adapterId,
        models: []
      };
      provObj.adapters.push(adapterObj);
    }
    const supportedResolutions = (Object.entries(entry.resolutionTariffs) as Array<
      ['480p' | '720p' | '1080p', ResolutionTariff]
    >)
      .filter(([, tariff]) => tariff.supportStatus !== 'UNSUPPORTED')
      .map(([res]) => res);

    adapterObj.models.push({
      model: entry.modelId,
      modelLabel: entry.modelLabel || entry.modelId,
      workflows: entry.supportedWorkflows.map((w) => ({
        workflow: w.workflow,
        workflowLabel: w.workflowLabel
      })),
      supportedResolutions: supportedResolutions.length > 0 ? supportedResolutions : ['480p', '720p', '1080p'],
      ...(entry.isEvaluationOnly ? { isEvaluationOnly: true } : {})
    });
  }
  return Array.from(providerMap.values());
}

export const FACE_SWAP_COMPATIBLE_COMBINATIONS: FaceSwapProviderOption[] =
  buildFaceSwapCompatibleCombinationsFromRegistry();

export interface ResolvedTemplateCapability {
  isRegistryMatched: boolean;
  isLegacyCustomOverride: boolean;
  isSmartCanvas: boolean;
  engine: 'AI_GENERATION' | 'SMART_TEMPLATE';
  provider: string;
  adapter: string;
  canonicalModel: string;
  workflow: string;
  modelEntry?: ModelRegistryEntry;
  workflowCapability?: WorkflowCapabilitySpec;
  generationSupported: boolean;
  iterativeEditKind: IterativeEditKind;
  iterativeEditMode: IterativeEditMode;
  customizationMode: CustomizationCapabilityMode;
  requiredAssetRoles: RequiredAssetRoleSpec[];
  supportedResolutions: Array<'480p' | '720p' | '1080p'>;
  quoteVerificationMode: QuoteVerificationMode | 'custom_override';
  isEvaluationOnly: boolean;
}

/**
 * Resolves a template or partial recipe configuration against the single authoritative MODEL_REGISTRY,
 * while strictly preserving legacy/unrecognized Custom Override configurations without hiding or breaking them.
 */
export function resolveTemplateCapability(
  tpl: Partial<Template> | {
    type?: 'photo' | 'video';
    engine?: string;
    provider?: string;
    adapter?: string;
    model?: string;
    workflow?: string;
    inputType?: string;
    requiredInputs?: any[];
    recipe?: any;
    isSmartTemplate?: boolean;
    smartMode?: boolean;
    source?: string;
    requiresCustomerIdentity?: boolean;
  } | null | undefined
): ResolvedTemplateCapability {
  const recipe = (tpl as any)?.recipe || {};
  const rawEngine = String(tpl?.engine || recipe.engine || '').trim().toUpperCase();
  const rawProvider = String((tpl as any)?.provider || recipe.provider || '').trim().toLowerCase();
  const rawAdapter = String((tpl as any)?.adapter || recipe.adapter || '').trim();
  const rawModel = String(tpl?.model || recipe.model || '').trim();
  const rawWorkflow = String(tpl?.workflow || recipe.workflow || '').trim();
  const isSmartFlag = Boolean(
    rawEngine === 'SMART_TEMPLATE' ||
      rawProvider === 'smart_template' ||
      rawAdapter === 'smartCanvas' ||
      rawModel === 'smart_canvas' ||
      rawModel === 'smart_canvas_ffmpeg' ||
      (tpl as any)?.isSmartTemplate === true ||
      (tpl as any)?.smartMode === true ||
      (tpl as any)?.source === 'smart'
  );

  // Resolve SmartCanvas legacy model names safely without colliding with AI aliases
  let regEntry = getRegisteredModelEntry(rawModel);
  if (isSmartFlag) {
    if (!regEntry || regEntry.provider !== 'smart_template') {
      if (LEGACY_SMART_CANVAS_MODEL_IDS.has(rawModel) || !rawModel) {
        const smartKey =
          rawModel === 'smart_canvas_ffmpeg' ||
          rawModel === 'synthwave-v2' ||
          tpl?.type === 'video'
            ? 'smart_canvas_ffmpeg'
            : 'smart_canvas';
        regEntry = MODEL_REGISTRY[smartKey];
      }
    }
  }

  const RESERVED_NON_PHOTO_WORKFLOWS = new Set<string>([
    'MOTION_TRANSFER',
    'OBJECT_SWAP',
    'VIDEO_FACE_REPLACEMENT',
    'VIDEO_EDIT',
    'IMAGE_TO_VIDEO',
    'STATIC_UNEDITABLE',
    'NONE'
  ]);

  const resolvedEngine: 'AI_GENERATION' | 'SMART_TEMPLATE' =
    isSmartFlag ? 'SMART_TEMPLATE' : 'AI_GENERATION';
  const resolvedProvider =
    rawProvider ||
    regEntry?.provider ||
    (isSmartFlag
      ? 'smart_template'
      : rawAdapter === 'faceSwapAdapter'
      ? 'higgsfield'
      : rawAdapter === 'waveSpeedAvatarAdapter'
      ? 'wavespeed'
      : rawAdapter === 'geminiAdapter'
      ? 'gemini'
      : '');
  const resolvedAdapter =
    rawAdapter ||
    regEntry?.adapterId ||
    (isSmartFlag
      ? 'smartCanvas'
      : resolvedProvider === 'higgsfield'
      ? 'faceSwapAdapter'
      : resolvedProvider === 'wavespeed'
      ? 'waveSpeedAvatarAdapter'
      : resolvedProvider === 'google_omni' || resolvedProvider === 'google_veo' || rawModel.includes('omni')
      ? 'videoProviderAdapter'
      : resolvedProvider === 'gemini'
      ? 'geminiAdapter'
      : '');

  const canonicalModel = regEntry?.modelId || resolveCanonicalModelId(rawModel) || rawModel;
  const wfUpper = rawWorkflow.toUpperCase();
  const wfLower = rawWorkflow.toLowerCase();
  const matchedWorkflow = regEntry?.supportedWorkflows.find(
    (w) => w.workflow.toUpperCase() === wfUpper || w.workflow.toLowerCase() === wfLower
  );

  const isNonPersonalizedSmart =
    isSmartFlag &&
    ((tpl as any)?.inputType === 'NONE' ||
      recipe.inputType === 'NONE' ||
      (tpl as any)?.requiresCustomerIdentity === false);

  const isReservedDisallowedForPhoto =
    tpl?.type === 'photo' && !isSmartFlag && Boolean(wfUpper) && RESERVED_NON_PHOTO_WORKFLOWS.has(wfUpper);

  const defaultCustomSpec =
    !matchedWorkflow && regEntry?.allowCustomStyleWorkflows && !isReservedDisallowedForPhoto
      ? regEntry.defaultCustomWorkflowBehavior
      : undefined;

  const effectiveSpec = matchedWorkflow || defaultCustomSpec;
  const isRegistryMatched = Boolean(regEntry && (matchedWorkflow || defaultCustomSpec || isSmartFlag));

  const supportedResolutions: Array<'480p' | '720p' | '1080p'> = isSmartFlag
    ? ['720p', '1080p']
    : regEntry
    ? (Object.entries(regEntry.resolutionTariffs) as Array<['480p' | '720p' | '1080p', ResolutionTariff]>)
        .filter(([, t]) => t.supportStatus === 'SUPPORTED')
        .map(([res]) => res)
    : ['720p', '1080p'];

  let iterativeEditKind: IterativeEditKind = effectiveSpec?.iterativeEditKind || 'none';
  let iterativeEditMode: IterativeEditMode = effectiveSpec?.iterativeEditMode || 'unsupported';
  let customizationMode: CustomizationCapabilityMode = effectiveSpec?.customizationMode || 'none';

  // Enforce non-personalized SmartCanvas & provider/adapter/modality parity guards
  if (isNonPersonalizedSmart) {
    iterativeEditKind = 'none';
    iterativeEditMode = 'unsupported';
  }
  if (
    regEntry &&
    rawProvider &&
    rawProvider !== regEntry.provider &&
    !(regEntry.provider === 'gemini' && ['google_omni', 'google_veo', 'gemini'].includes(rawProvider))
  ) {
    iterativeEditKind = 'none';
    iterativeEditMode = 'unsupported';
  }
  if (regEntry && rawAdapter && rawAdapter !== regEntry.adapterId) {
    iterativeEditKind = 'none';
    iterativeEditMode = 'unsupported';
  }
  if (tpl?.type && regEntry && !regEntry.templateTypes.includes(tpl.type)) {
    iterativeEditKind = 'none';
    iterativeEditMode = 'unsupported';
  }
  if (isSmartFlag && !effectiveSpec) {
    iterativeEditKind = isNonPersonalizedSmart ? 'none' : 'caption_rerender';
    iterativeEditMode = isNonPersonalizedSmart ? 'unsupported' : 'smart_rerender';
    customizationMode = 'caption_only';
  }

  // Legacy/unregistered configuration resolution (preserves Custom Override & explicit adapter workflows)
  const isLegacyCustomOverride = Boolean(!regEntry && !isSmartFlag && rawModel);
  if (!regEntry && !isSmartFlag) {
    if (resolvedAdapter === 'geminiAdapter' && resolvedProvider === 'gemini' && tpl?.type !== 'video') {
      if (!isReservedDisallowedForPhoto) {
        iterativeEditKind = 'true_output_edit';
        iterativeEditMode = 'image_edit';
        customizationMode = 'visual_edit';
      }
    } else if (resolvedAdapter === 'faceSwapAdapter' && resolvedProvider === 'higgsfield') {
      const effectiveWf = wfUpper || (rawProvider === 'higgsfield' && rawAdapter === 'faceSwapAdapter' ? 'MOTION_TRANSFER' : '');
      if (effectiveWf === 'MOTION_TRANSFER' || effectiveWf === 'VIDEO_FACE_REPLACEMENT') {
        iterativeEditKind = 'instruction_rerender';
        iterativeEditMode = 'video_instruction_rerender';
        customizationMode = 'video_instruction';
      }
    } else if (
      resolvedAdapter === 'videoProviderAdapter' &&
      ['google_omni', 'google_veo', 'gemini'].includes(resolvedProvider)
    ) {
      const effectiveWf =
        wfUpper || ((rawProvider === 'google_omni' || rawProvider === 'google_veo') && rawAdapter === 'videoProviderAdapter' ? 'IMAGE_TO_VIDEO' : '');
      if (effectiveWf === 'VIDEO_EDIT' || effectiveWf === 'IMAGE_TO_VIDEO') {
        iterativeEditKind = 'instruction_rerender';
        iterativeEditMode = 'video_instruction_rerender';
        customizationMode = 'video_instruction';
      }
    }
  }

  return {
    isRegistryMatched,
    isLegacyCustomOverride,
    isSmartCanvas: isSmartFlag,
    engine: resolvedEngine,
    provider: resolvedProvider || (tpl?.type === 'video' ? 'higgsfield' : 'gemini'),
    adapter: resolvedAdapter || (tpl?.type === 'video' ? 'faceSwapAdapter' : 'geminiAdapter'),
    canonicalModel,
    workflow: rawWorkflow || regEntry?.workflow || '',
    modelEntry: regEntry,
    workflowCapability: matchedWorkflow,
    generationSupported: effectiveSpec ? effectiveSpec.generationSupported : true,
    iterativeEditKind,
    iterativeEditMode,
    customizationMode,
    requiredAssetRoles: effectiveSpec?.requiredAssetRoles || [],
    supportedResolutions: supportedResolutions.length > 0 ? supportedResolutions : ['480p', '720p', '1080p'],
    quoteVerificationMode: regEntry?.quoteVerificationMode || (isSmartFlag ? 'local_fixed' : 'custom_override'),
    isEvaluationOnly: Boolean(regEntry?.isEvaluationOnly)
  };
}

export interface RegistryProviderOption {
  provider: string;
  providerLabel: string;
  engine: 'AI_GENERATION' | 'SMART_TEMPLATE';
  hasCustomerEligibleModels: boolean;
}

export function getRegistryProviderOptions(options: { includeEvaluationOnly?: boolean } = {}): RegistryProviderOption[] {
  const map = new Map<string, RegistryProviderOption>();
  for (const entry of Object.values(MODEL_REGISTRY)) {
    if (!options.includeEvaluationOnly && entry.isEvaluationOnly) continue;
    const key = entry.provider === 'gemini' && entry.adapterId === 'videoProviderAdapter'
      ? 'google_omni'
      : entry.provider;
    if (!map.has(key)) {
      map.set(key, {
        provider: key,
        providerLabel: entry.providerLabel || key,
        engine: entry.engine,
        hasCustomerEligibleModels: !entry.isEvaluationOnly
      });
    } else if (!entry.isEvaluationOnly) {
      map.get(key)!.hasCustomerEligibleModels = true;
    }
  }
  return Array.from(map.values());
}

export function getRegistryModelsForProvider(
  provider: string,
  options: { includeEvaluationOnly?: boolean } = {}
): ModelRegistryEntry[] {
  const clean = (provider || '').trim().toLowerCase();
  return Object.values(MODEL_REGISTRY).filter((entry) => {
    if (!options.includeEvaluationOnly && entry.isEvaluationOnly) return false;
    if (clean === 'google_omni' || clean === 'google_veo') {
      return entry.provider === 'gemini' && entry.adapterId === 'videoProviderAdapter';
    }
    if (clean === 'gemini') {
      return entry.provider === 'gemini' && entry.adapterId === 'geminiAdapter';
    }
    return entry.provider === clean;
  });
}

export function getRegistryWorkflowsForModel(modelId: string): WorkflowCapabilitySpec[] {
  const entry = getRegisteredModelEntry(modelId);
  return entry ? [...entry.supportedWorkflows] : [];
}

// =========================================================================
// LIVE USD/INR FX ENGINE WITH FRESHNESS TTL (NEVER HARDCODES 94.26 OR 96.3)
// =========================================================================

export const FX_DEFAULT_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours cache freshness window

interface InternalFxState {
  rate: number | null;
  source: string;
  fetchedAtMs: number | null;
  expiresAtMs: number | null;
  lastError: string | null;
  ttlMs: number;
}

const fxState: InternalFxState = {
  rate: null,
  source: 'UNINITIALIZED',
  fetchedAtMs: null,
  expiresAtMs: null,
  lastError: null,
  ttlMs: FX_DEFAULT_TTL_MS
};

let fxOnPersistCallback: ((record: {
  rate: number;
  source: string;
  fetchedAt: string;
  expiresAt: string;
}) => void) | null = null;

let fxOnExpiredAlertCallback: ((status: FxRateStatus) => void) | null = null;

export function configureFxHooks(hooks: {
  onPersist?: (record: { rate: number; source: string; fetchedAt: string; expiresAt: string }) => void;
  onExpiredAlert?: (status: FxRateStatus) => void;
}): void {
  fxOnPersistCallback = hooks.onPersist || null;
  fxOnExpiredAlertCallback = hooks.onExpiredAlert || null;
}

export function hydrateFxCache(record: {
  rate: number;
  source: string;
  fetchedAt: string;
  expiresAt: string;
}): void {
  if (!record || !Number.isFinite(record.rate) || record.rate <= 0) return;
  const fetchedMs = new Date(record.fetchedAt).getTime();
  const expiresMs = new Date(record.expiresAt).getTime();
  if (!Number.isFinite(fetchedMs) || !Number.isFinite(expiresMs)) return;
  fxState.rate = Number(record.rate.toFixed(4));
  fxState.source = record.source || 'PERSISTED_CACHE';
  fxState.fetchedAtMs = fetchedMs;
  fxState.expiresAtMs = expiresMs;
  fxState.lastError = null;
  if (Date.now() < expiresMs) {
    CENTRAL_PRICING_CONFIG.usdToInrRate = fxState.rate;
    CENTRAL_PRICING_CONFIG.lastVerifiedRate = fxState.rate;
    CENTRAL_PRICING_CONFIG.rateSource = fxState.source;
    CENTRAL_PRICING_CONFIG.updatedAt = new Date(fetchedMs).toISOString();
    CENTRAL_PRICING_CONFIG.expiresAt = new Date(expiresMs).toISOString();
  }
}

export function resetFxCacheForTest(): void {
  fxState.rate = null;
  fxState.source = 'UNINITIALIZED';
  fxState.fetchedAtMs = null;
  fxState.expiresAtMs = null;
  fxState.lastError = null;
  fxState.ttlMs = FX_DEFAULT_TTL_MS;
}

export function setFxTestState(params: {
  rate: number | null;
  source?: string;
  fetchedAtMs?: number | null;
  expiresAtMs?: number | null;
  lastError?: string | null;
  ttlMs?: number;
}): FxRateStatus {
  fxState.rate = params.rate;
  fxState.source = params.source || 'TEST_FX_FIXTURE';
  fxState.fetchedAtMs = params.fetchedAtMs ?? (params.rate ? Date.now() : null);
  fxState.expiresAtMs = params.expiresAtMs ?? (params.rate ? Date.now() + (params.ttlMs || FX_DEFAULT_TTL_MS) : null);
  fxState.lastError = params.lastError ?? null;
  if (params.ttlMs) fxState.ttlMs = params.ttlMs;
  const st = getLiveFxStatus();
  if (st.isFresh && fxState.rate) {
    CENTRAL_PRICING_CONFIG.usdToInrRate = fxState.rate;
    CENTRAL_PRICING_CONFIG.lastVerifiedRate = fxState.rate;
    CENTRAL_PRICING_CONFIG.rateSource = fxState.source;
    if (st.fetchedAt) CENTRAL_PRICING_CONFIG.updatedAt = st.fetchedAt;
    if (st.expiresAt) CENTRAL_PRICING_CONFIG.expiresAt = st.expiresAt;
  }
  return st;
}

export function getLiveFxStatus(): FxRateStatus {
  const now = Date.now();
  const ttlMinutes = Math.round(fxState.ttlMs / 60000);
  if (fxState.rate && fxState.rate > 0 && fxState.expiresAtMs && fxState.fetchedAtMs) {
    const expired = now >= fxState.expiresAtMs;
    const isFetchedVeryRecently = now - fxState.fetchedAtMs < 5 * 60 * 1000 && !fxState.source.startsWith('PERSISTED');
    return {
      rate: fxState.rate,
      source: fxState.source,
      fetchedAt: new Date(fxState.fetchedAtMs).toISOString(),
      expiresAt: new Date(fxState.expiresAtMs).toISOString(),
      status: expired ? 'EXPIRED_UNAVAILABLE' : isFetchedVeryRecently ? 'FRESH' : 'CACHED_VALID',
      isFresh: !expired,
      ttlMinutes,
      lastError: fxState.lastError
    };
  }
  return {
    rate: null,
    source: fxState.source || 'UNINITIALIZED',
    fetchedAt: fxState.fetchedAtMs ? new Date(fxState.fetchedAtMs).toISOString() : null,
    expiresAt: fxState.expiresAtMs ? new Date(fxState.expiresAtMs).toISOString() : null,
    status: fxState.fetchedAtMs ? 'EXPIRED_UNAVAILABLE' : 'UNFETCHED_UNAVAILABLE',
    isFresh: false,
    ttlMinutes,
    lastError: fxState.lastError
  };
}

/**
 * Auto-fetches live USD/INR FX rate with TTL cache.
 * - Never returns hardcoded permanent 94.26 or stale 96.3 if expired!
 * - If live fetch fails and cached rate is still within TTL -> returns CACHED_VALID.
 * - If live fetch fails AND cached rate is expired or missing -> returns EXPIRED_UNAVAILABLE / UNFETCHED_UNAVAILABLE and fires Admin alert hook!
 */
export async function refreshLiveUsdInrRate(options: {
  force?: boolean;
  fetcher?: typeof fetch;
  ttlMs?: number;
} = {}): Promise<FxRateStatus> {
  const current = getLiveFxStatus();
  if (!options.force && current.isFresh && current.status === 'FRESH') {
    return current;
  }

  const doFetch = options.fetcher || (typeof fetch === 'function' ? fetch : undefined);
  const effectiveTtlMs = options.ttlMs || fxState.ttlMs || FX_DEFAULT_TTL_MS;
  if (options.ttlMs) fxState.ttlMs = options.ttlMs;

  if (!doFetch) {
    fxState.lastError = 'HTTP fetch unavailable in runtime';
    const afterErr = getLiveFxStatus();
    if (!afterErr.isFresh && fxOnExpiredAlertCallback) {
      fxOnExpiredAlertCallback(afterErr);
    }
    return afterErr;
  }

  const endpoints: Array<{ url: string; source: string; extract: (d: any) => number | undefined }> = [
    {
      url: 'https://open.er-api.com/v6/latest/USD',
      source: 'LIVE_FX_OPEN_ER_API',
      extract: (d: any) => Number(d?.rates?.INR)
    },
    {
      url: 'https://api.frankfurter.app/latest?from=USD&to=INR',
      source: 'LIVE_FX_FRANKFURTER',
      extract: (d: any) => Number(d?.rates?.INR)
    }
  ];

  const errors: string[] = [];
  for (const ep of endpoints) {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
      const timer = controller ? setTimeout(() => controller.abort(), 6000) : undefined;
      const res = await doFetch(ep.url, controller ? { signal: controller.signal } : undefined);
      if (timer) clearTimeout(timer);
      if (!res.ok) {
        errors.push(`${ep.source}: HTTP ${res.status}`);
        continue;
      }
      const data = await res.json();
      const parsedRate = ep.extract(data);
      if (!parsedRate || !Number.isFinite(parsedRate) || parsedRate <= 20 || parsedRate >= 500) {
        errors.push(`${ep.source}: Invalid INR rate payload`);
        continue;
      }
      const nowMs = Date.now();
      const expiresMs = nowMs + effectiveTtlMs;
      const cleanRate = Number(parsedRate.toFixed(4));
      fxState.rate = cleanRate;
      fxState.source = ep.source;
      fxState.fetchedAtMs = nowMs;
      fxState.expiresAtMs = expiresMs;
      fxState.lastError = null;

      CENTRAL_PRICING_CONFIG.usdToInrRate = cleanRate;
      CENTRAL_PRICING_CONFIG.lastVerifiedRate = cleanRate;
      CENTRAL_PRICING_CONFIG.rateSource = ep.source;
      CENTRAL_PRICING_CONFIG.updatedAt = new Date(nowMs).toISOString();
      CENTRAL_PRICING_CONFIG.expiresAt = new Date(expiresMs).toISOString();

      if (fxOnPersistCallback) {
        fxOnPersistCallback({
          rate: cleanRate,
          source: ep.source,
          fetchedAt: CENTRAL_PRICING_CONFIG.updatedAt,
          expiresAt: CENTRAL_PRICING_CONFIG.expiresAt
        });
      }

      return getLiveFxStatus();
    } catch (err: any) {
      errors.push(`${ep.source}: ${err?.message || 'fetch failed'}`);
    }
  }

  fxState.lastError = errors.join(' | ');
  const postFailStatus = getLiveFxStatus();
  if (!postFailStatus.isFresh && fxOnExpiredAlertCallback) {
    fxOnExpiredAlertCallback(postFailStatus);
  }
  return postFailStatus;
}

export function getAuthoritativeFxForCustomerPricing(): {
  available: boolean;
  rate?: number;
  fxStatus: FxRateStatus;
  errorCode?: string;
  reason?: string;
} {
  const fxStatus = getLiveFxStatus();
  if (fxStatus.isFresh && fxStatus.rate && fxStatus.rate > 0) {
    return { available: true, rate: fxStatus.rate, fxStatus };
  }
  if (fxOnExpiredAlertCallback) {
    fxOnExpiredAlertCallback(fxStatus);
  }
  return {
    available: false,
    fxStatus,
    errorCode: 'FX_RATE_EXPIRED',
    reason:
      fxStatus.status === 'EXPIRED_UNAVAILABLE'
        ? `Live USD/INR FX cache expired at ${fxStatus.expiresAt} and live FX fetch failed (${fxStatus.lastError || 'offline'}).`
        : `Live USD/INR FX rate has not been fetched yet (${fxStatus.lastError || 'awaiting live FX fetch'}).`
  };
}

/**
 * Stage 1: Strict Pre-Generation Estimated Provider Cost (USD)
 * Fails closed with PENDING_QUOTE if resolution support or billing rules are UNKNOWN
 * (when allowPublishedListPriceFallback is false).
 */
export function getConfiguredHiggsfieldAccountRateOverride(
  res: '480p' | '720p' | '1080p',
  modelId?: string
): number | undefined {
  if (
    typeof process === 'undefined' ||
    String(process.env?.HIGGSFIELD_BILLING_VERIFIED || '').trim().toLowerCase() !== 'true'
  ) {
    return undefined;
  }
  const canonical = modelId ? resolveCanonicalModelId(modelId) : '';
  if (canonical === 'hf_genjutsu_motion_transfer_standard') {
    const stdRaw =
      res === '480p'
        ? process.env?.HIGGSFIELD_STANDARD_VERIFIED_RATE_480P_USD
        : res === '720p'
        ? process.env?.HIGGSFIELD_STANDARD_VERIFIED_RATE_720P_USD
        : process.env?.HIGGSFIELD_STANDARD_VERIFIED_RATE_1080P_USD;
    const stdParsed = Number(stdRaw);
    return Number.isFinite(stdParsed) && stdParsed > 0 ? stdParsed : undefined;
  }
  const raw =
    res === '480p'
      ? process.env?.HIGGSFIELD_VERIFIED_RATE_480P_USD
      : res === '720p'
      ? process.env?.HIGGSFIELD_VERIFIED_RATE_720P_USD
      : process.env?.HIGGSFIELD_VERIFIED_RATE_1080P_USD;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function resolveAuthoritativeTemplatePricing(params: {
  modelId?: string | null;
  type: 'photo' | 'video';
  engine?: string;
  resolution?: '480p' | '720p' | '1080p';
  durationSeconds?: number;
  sourceVideoDurationSeconds?: number;
  fallbackProviderCostUsd?: number;
  fallbackCreditCost?: number;
}): {
  providerCostUsd: number;
  creditCost: number;
  source: 'MODEL_REGISTRY' | 'SMART_TEMPLATE' | 'FALLBACK';
} {
  if (params.engine === 'SMART_TEMPLATE' || params.modelId === 'smart_canvas_ffmpeg') {
    const costUsd = Number(params.fallbackProviderCostUsd) > 0 ? Number(params.fallbackProviderCostUsd) : 0;
    const credits =
      costUsd > 0
        ? calculateCreditsFromUsd(costUsd) || Math.max(1, Number(params.fallbackCreditCost) || 10)
        : Math.max(1, Number(params.fallbackCreditCost) || 10);
    return { providerCostUsd: costUsd, creditCost: credits, source: 'SMART_TEMPLATE' };
  }

  const entry = getRegisteredModelEntry(params.modelId);
  if (!entry) {
    const costUsd = Number(params.fallbackProviderCostUsd) > 0 ? Number(params.fallbackProviderCostUsd) : 0.08;
    return {
      providerCostUsd: costUsd,
      creditCost: calculateCreditsFromUsd(costUsd) || Math.max(1, Number(params.fallbackCreditCost) || 12),
      source: 'FALLBACK'
    };
  }

  const effectiveRes = params.resolution || entry.appDefaultResolution || (entry.billingUnit === 'per_image' ? '1080p' : '480p');
  const effectiveDur = entry.billingUnit === 'per_image' ? 1 : Math.ceil(Number(params.durationSeconds) || entry.appDefaultDurationSeconds || 4);
  const est = calculateEstimatedProviderCostUsd({
    modelId: entry.modelId,
    resolution: effectiveRes,
    sourceVideoDurationSeconds:
      entry.billsSourceVideo === true
        ? Math.min(15, Number(params.sourceVideoDurationSeconds) > 0 ? Number(params.sourceVideoDurationSeconds) : 15)
        : entry.billsSourceVideo === 'source_only'
        ? Math.min(
            entry.maxDurationSeconds ?? 30,
            Number(params.sourceVideoDurationSeconds) > 0 ? Number(params.sourceVideoDurationSeconds) : effectiveDur
          )
        : undefined,
    requestedOutputDurationSeconds: effectiveDur,
    allowPublishedListPriceFallback: true
  });

  if (est.status === 'QUOTED' && est.estimatedProviderCostUsd !== undefined) {
    return {
      providerCostUsd: est.estimatedProviderCostUsd,
      creditCost: calculateEstimatedCustomerCredits(est.estimatedProviderCostUsd) || Math.max(1, Number(params.fallbackCreditCost) || 10),
      source: 'MODEL_REGISTRY'
    };
  }

  const costUsd = Number(params.fallbackProviderCostUsd) > 0 ? Number(params.fallbackProviderCostUsd) : 0.25;
  return {
    providerCostUsd: costUsd,
    creditCost: calculateCreditsFromUsd(costUsd) || Math.max(1, Number(params.fallbackCreditCost) || 10),
    source: 'FALLBACK'
  };
}

export function calculateEstimatedProviderCostUsd(params: {
  modelId: string;
  resolution: '480p' | '720p' | '1080p';
  sourceVideoDurationSeconds?: number;
  requestedOutputDurationSeconds: number;
  allowPublishedListPriceFallback?: boolean;
}): {
  status: 'QUOTED' | 'PENDING_QUOTE' | 'UNSUPPORTED';
  estimatedProviderCostUsd?: number;
  quoteBasis?: 'ACCOUNT_QUOTE' | 'PUBLISHED_LIST_PRICE';
  billingUnit?: BillingUnit;
  reason?: string;
} {
  const entry = getRegisteredModelEntry(params.modelId);
  if (!entry) return { status: 'UNSUPPORTED', reason: `Model ${params.modelId} is not registered.` };

  const tariff = entry.resolutionTariffs[params.resolution];
  if (!tariff || tariff.supportStatus === 'UNSUPPORTED') {
    return { status: 'UNSUPPORTED', reason: `Resolution ${params.resolution} is unsupported by ${params.modelId}.` };
  }

  // Handle per_image billing models cleanly (Gemini Photo models)
  if (entry.billingUnit === 'per_image') {
    const hasAccountQuote = Boolean(
      (tariff.accountQuotePerImageUsd && tariff.accountQuotePerImageUsd > 0) ||
      (entry.accountQuotePerImageUsd && entry.accountQuotePerImageUsd > 0)
    );
    const quoteBasis: 'ACCOUNT_QUOTE' | 'PUBLISHED_LIST_PRICE' = hasAccountQuote
      ? 'ACCOUNT_QUOTE'
      : 'PUBLISHED_LIST_PRICE';
    const perImageRate =
      tariff.accountQuotePerImageUsd ||
      entry.accountQuotePerImageUsd ||
      tariff.publishedListPricePerImageUsd ||
      entry.publishedPerImageUsd;

    if (!hasAccountQuote && !params.allowPublishedListPriceFallback) {
      return {
        status: 'PENDING_QUOTE',
        quoteBasis: 'PUBLISHED_LIST_PRICE',
        billingUnit: 'per_image',
        reason: `Account-specific quote is required for photo model ${entry.modelId}. Published list price ($${perImageRate}/image) requires explicit list-price authorization.`
      };
    }

    if (!perImageRate || perImageRate <= 0) {
      return { status: 'PENDING_QUOTE', billingUnit: 'per_image', reason: `Per-image tariff missing for ${entry.modelId}.` };
    }

    return {
      status: 'QUOTED',
      estimatedProviderCostUsd: Number(perImageRate.toFixed(4)),
      quoteBasis,
      billingUnit: 'per_image'
    };
  }

  if (entry.billingUnit === 'live_api_quote') {
    return {
      status: 'PENDING_QUOTE',
      billingUnit: 'live_api_quote',
      reason: `Model ${entry.modelId} uses WaveSpeed live /api/v3/model/price with complete request inputs rather than a static tariff table.`
    };
  }

  // UNKNOWN resolution capability must NOT return QUOTED; fail closed with PENDING_QUOTE
  if (tariff.supportStatus === 'UNKNOWN' && !params.allowPublishedListPriceFallback) {
    return {
      status: 'PENDING_QUOTE',
      billingUnit: 'per_second',
      reason: `Resolution ${params.resolution} capability is unverified (UNKNOWN) for model ${params.modelId}.`
    };
  }

  // UNKNOWN billing rule must NOT assume output-only when strict
  if (entry.billsSourceVideo === 'UNKNOWN' && !params.allowPublishedListPriceFallback) {
    return {
      status: 'PENDING_QUOTE',
      billingUnit: 'per_second',
      reason: `Source video billing policy is unverified (UNKNOWN) for model ${params.modelId}. Dual-duration tariff cannot be quoted.`
    };
  }

  // Account rate lookup uses module-level getConfiguredHiggsfieldAccountRateOverride helper

  const configuredAccountRate =
    entry.provider === 'higgsfield' ? getConfiguredHiggsfieldAccountRateOverride(params.resolution, entry.modelId) : undefined;
  const effectiveAccountRate =
    configuredAccountRate !== undefined
      ? configuredAccountRate
      : tariff.accountQuotePerSecondUsd;

  const hasAccountQuote = Boolean(effectiveAccountRate && effectiveAccountRate > 0);
  const quoteBasis: 'ACCOUNT_QUOTE' | 'PUBLISHED_LIST_PRICE' = hasAccountQuote
    ? 'ACCOUNT_QUOTE'
    : 'PUBLISHED_LIST_PRICE';

  // Smart template local ffmpeg is free
  if (entry.provider === 'smart_template') {
    return { status: 'QUOTED', estimatedProviderCostUsd: 0, quoteBasis: 'ACCOUNT_QUOTE', billingUnit: 'per_second' };
  }

  if (!hasAccountQuote && !params.allowPublishedListPriceFallback) {
    return {
      status: 'PENDING_QUOTE',
      quoteBasis: 'PUBLISHED_LIST_PRICE',
      billingUnit: 'per_second',
      reason: `Account-specific quote is required for model ${params.modelId} at ${params.resolution}. Published list price cannot be used without explicit quote authorization.`
    };
  }

  const rate = hasAccountQuote
    ? effectiveAccountRate!
    : tariff.publishedListPricePerSecondUsd;

  if (rate === undefined || rate <= 0) {
    return { status: 'PENDING_QUOTE', billingUnit: 'per_second', reason: 'Provider rate quote is unverified.' };
  }

  if (entry.billsSourceVideo === 'source_only') {
    if ((!params.sourceVideoDurationSeconds || params.sourceVideoDurationSeconds <= 0) && !params.allowPublishedListPriceFallback) {
      return { status: 'PENDING_QUOTE', billingUnit: 'per_second', reason: 'Source video duration is required for Standard Genjutsu quote.' };
    }
    const rawSource =
      params.sourceVideoDurationSeconds && params.sourceVideoDurationSeconds > 0
        ? params.sourceVideoDurationSeconds
        : params.requestedOutputDurationSeconds;
    const minDur = entry.minDurationSeconds ?? 4;
    const maxDur = entry.maxDurationSeconds ?? 30;
    const clampedSourceSeconds = Math.max(minDur, Math.min(maxDur, Math.ceil(rawSource)));
    return {
      status: 'QUOTED',
      estimatedProviderCostUsd: Number((clampedSourceSeconds * rate).toFixed(4)),
      quoteBasis,
      billingUnit: 'per_second'
    };
  }

  if (entry.billsSourceVideo === true) {
    if (!params.sourceVideoDurationSeconds || params.sourceVideoDurationSeconds <= 0) {
      return { status: 'PENDING_QUOTE', billingUnit: 'per_second', reason: 'Source video duration (first 15s max) is required for dual-duration quote.' };
    }
    const clampedSourceSeconds = Math.min(15, Math.max(0, params.sourceVideoDurationSeconds));
    const roundedOutputSeconds = Math.ceil(Math.max(1, params.requestedOutputDurationSeconds));
    const totalEstimatedSeconds = clampedSourceSeconds + roundedOutputSeconds;
    return {
      status: 'QUOTED',
      estimatedProviderCostUsd: Number((totalEstimatedSeconds * rate).toFixed(4)),
      quoteBasis,
      billingUnit: 'per_second'
    };
  }

  const roundedOutputOnly = Math.ceil(Math.max(1, params.requestedOutputDurationSeconds));
  return {
    status: 'QUOTED',
    estimatedProviderCostUsd: Number((roundedOutputOnly * rate).toFixed(4)),
    quoteBasis,
    billingUnit: 'per_second'
  };
}

/**
 * Customer-facing authoritative quote calculator:
 * Uses Live Fresh USD/INR FX + +40% single markup + verified/published tariff.
 * Fails closed ONLY if:
 *  - model is `isEvaluationOnly: true` (e.g. Omni 1.2) unless `isEvaluationMode: true`
 *  - live USD/INR FX is expired/unavailable (or requires fresh fetch)
 *  - model is unregistered / incompatible resolution or unsupported duration
 */
export function calculateCustomerTemplateQuote(params: {
  modelId: string;
  type: 'photo' | 'video';
  resolution?: '480p' | '720p' | '1080p';
  durationSeconds?: number;
  sourceVideoDurationSeconds?: number;
  engine?: string;
  creditCost?: number;
  providerCostUsd?: number;
  isEvaluationMode?: boolean;
  fxRateOverride?: number;
}): {
  status: 'QUOTED' | 'EVALUATION_ONLY' | 'FX_EXPIRED' | 'UNSUPPORTED' | 'UNCONFIGURED';
  credits: number;
  estimatedProviderCostUsd: number | null;
  usdToInrRate: number | null;
  quoteBasis?: 'ACCOUNT_QUOTE' | 'PUBLISHED_LIST_PRICE' | 'SMART_TEMPLATE';
  billingUnit?: BillingUnit;
  reason?: string;
} {
  if (params.engine === 'SMART_TEMPLATE' || params.modelId === 'smart_canvas_ffmpeg') {
    const fxCheck = params.fxRateOverride
      ? { available: true, rate: params.fxRateOverride }
      : getAuthoritativeFxForCustomerPricing();
    const rate = fxCheck.rate || CENTRAL_PRICING_CONFIG.usdToInrRate;
    const credits = params.providerCostUsd && params.providerCostUsd > 0
      ? calculateEstimatedCustomerCredits(params.providerCostUsd, rate)
      : (params.creditCost || 10);
    return {
      status: 'QUOTED',
      credits,
      estimatedProviderCostUsd: params.providerCostUsd || 0,
      usdToInrRate: rate,
      quoteBasis: 'SMART_TEMPLATE',
      billingUnit: params.type === 'photo' ? 'per_image' : 'per_second'
    };
  }

  const entry = getRegisteredModelEntry(params.modelId);
  if (!entry) {
    return {
      status: 'UNCONFIGURED',
      credits: 0,
      estimatedProviderCostUsd: null,
      usdToInrRate: null,
      reason: `Model '${params.modelId}' is not registered in server MODEL_REGISTRY.`
    };
  }

  if (entry.isEvaluationOnly && !params.isEvaluationMode) {
    return {
      status: 'EVALUATION_ONLY',
      credits: 0,
      estimatedProviderCostUsd: null,
      usdToInrRate: null,
      billingUnit: entry.billingUnit,
      reason: `Model '${entry.modelId}' is guarded for Owner evaluation until real generation verification completes.`
    };
  }

  const effectiveRes = params.resolution || entry.appDefaultResolution || (entry.billingUnit === 'per_image' ? '1080p' : '480p');
  const effectiveDuration = entry.billingUnit === 'per_image'
    ? 1
    : Math.ceil(Math.max(1, Number(params.durationSeconds) || entry.appDefaultDurationSeconds || 4));

  if (
    entry.billingUnit === 'per_second' &&
    entry.minDurationSeconds !== undefined &&
    entry.maxDurationSeconds !== undefined &&
    (effectiveDuration < entry.minDurationSeconds || effectiveDuration > entry.maxDurationSeconds)
  ) {
    return {
      status: 'UNSUPPORTED',
      credits: 0,
      estimatedProviderCostUsd: null,
      usdToInrRate: null,
      billingUnit: entry.billingUnit,
      reason: `Output duration ${effectiveDuration}s is outside verified bounds [${entry.minDurationSeconds}s - ${entry.maxDurationSeconds}s] for ${entry.modelId}.`
    };
  }

  const fxRes = params.fxRateOverride
    ? { available: true, rate: params.fxRateOverride }
    : getAuthoritativeFxForCustomerPricing();

  if (!fxRes.available || !fxRes.rate) {
    return {
      status: 'FX_EXPIRED',
      credits: 0,
      estimatedProviderCostUsd: null,
      usdToInrRate: null,
      billingUnit: entry.billingUnit,
      reason: (fxRes as any).reason || 'Live USD/INR FX rate expired or unavailable.'
    };
  }

  const usdEst = calculateEstimatedProviderCostUsd({
    modelId: entry.modelId,
    resolution: effectiveRes,
    sourceVideoDurationSeconds: params.sourceVideoDurationSeconds,
    requestedOutputDurationSeconds: effectiveDuration,
    allowPublishedListPriceFallback: true
  });

  if (usdEst.status !== 'QUOTED' || usdEst.estimatedProviderCostUsd === undefined) {
    return {
      status: 'UNSUPPORTED',
      credits: 0,
      estimatedProviderCostUsd: null,
      usdToInrRate: fxRes.rate,
      billingUnit: entry.billingUnit,
      reason: usdEst.reason || 'Unsupported configuration.'
    };
  }

  const credits = calculateEstimatedCustomerCredits(usdEst.estimatedProviderCostUsd, fxRes.rate);
  return {
    status: 'QUOTED',
    credits,
    estimatedProviderCostUsd: usdEst.estimatedProviderCostUsd,
    usdToInrRate: fxRes.rate,
    quoteBasis: usdEst.quoteBasis,
    billingUnit: entry.billingUnit
  };
}

/**
 * Authoritative FaceSwap quote calculator:
 * - Genjutsu Light (Motion Transfer & Object Swap): Output duration only (Math.ceil(outputDuration), 4-15s, default 7s).
 * - Standard Genjutsu (Motion Transfer): Source video duration (Math.ceil(sourceDuration), 4-30s).
 */
export function calculateAuthoritativeFaceSwapQuote(params: {
  modelId?: string;
  resolution?: '480p' | '720p' | '1080p';
  durationSeconds?: number;
  sourceVideoDurationSeconds?: number;
  fxRateOverride?: number;
}): {
  status: 'QUOTED' | 'EVALUATION_ONLY' | 'FX_EXPIRED' | 'UNSUPPORTED' | 'UNCONFIGURED';
  durationSeconds: number;
  sourceDurationSeconds: number | null;
  billableDurationSeconds: number | null;
  modelId: string;
  resolution: '480p' | '720p' | '1080p';
  providerRatePerSecondUsd: number | null;
  costUsd: number | null;
  usdToInrRate: number | null;
  credits: number;
  quoteBasis?: string;
  reason?: string;
} {
  const resolvedModel = resolveCanonicalModelId(params.modelId || 'hf_mult_motion_control_flash');
  const entry = getRegisteredModelEntry(resolvedModel);
  const minDur = entry?.minDurationSeconds ?? 4;
  const maxDur = entry?.maxDurationSeconds ?? 15;
  const defaultDur = entry?.appDefaultDurationSeconds ?? 7;
  const roundedRequested = Math.ceil(Number(params.durationSeconds) || defaultDur);
  const clampedDuration = Math.max(minDur, Math.min(maxDur, roundedRequested));
  const resolvedRes = params.resolution || entry?.appDefaultResolution || '480p';
  const clampedSourceDuration =
    entry?.billsSourceVideo === true
      ? (params.sourceVideoDurationSeconds && params.sourceVideoDurationSeconds > 0
          ? Math.min(15, params.sourceVideoDurationSeconds)
          : Math.min(15, clampedDuration))
      : entry?.billsSourceVideo === 'source_only'
      ? (params.sourceVideoDurationSeconds && params.sourceVideoDurationSeconds > 0
          ? Math.max(minDur, Math.min(maxDur, Math.ceil(params.sourceVideoDurationSeconds)))
          : clampedDuration)
      : (params.sourceVideoDurationSeconds && params.sourceVideoDurationSeconds > 0
          ? params.sourceVideoDurationSeconds
          : clampedDuration);

  const quote = calculateCustomerTemplateQuote({
    modelId: resolvedModel,
    type: 'video',
    resolution: resolvedRes,
    durationSeconds: clampedDuration,
    sourceVideoDurationSeconds:
      entry?.billsSourceVideo === true || entry?.billsSourceVideo === 'source_only'
        ? clampedSourceDuration
        : undefined,
    fxRateOverride: params.fxRateOverride
  });

  const tariff = entry?.resolutionTariffs[resolvedRes];
  const verifiedOverride =
    entry?.provider === 'higgsfield'
      ? getConfiguredHiggsfieldAccountRateOverride(resolvedRes, resolvedModel)
      : undefined;
  const perSec = verifiedOverride ?? (tariff ? (tariff.accountQuotePerSecondUsd || tariff.publishedListPricePerSecondUsd) : null);

  return {
    status: quote.status,
    durationSeconds: clampedDuration,
    sourceDurationSeconds: clampedSourceDuration ?? null,
    billableDurationSeconds:
      entry?.billsSourceVideo === true
        ? Number((clampedSourceDuration + clampedDuration).toFixed(3))
        : entry?.billsSourceVideo === 'source_only'
        ? clampedSourceDuration
        : clampedDuration,
    modelId: resolvedModel,
    resolution: resolvedRes,
    providerRatePerSecondUsd: perSec,
    costUsd: quote.estimatedProviderCostUsd,
    usdToInrRate: quote.usdToInrRate,
    credits: quote.credits,
    quoteBasis: quote.quoteBasis,
    reason: quote.reason
  };
}

export interface MultiPartSegment {
  partIndex: number;
  startSeconds: number;
  endSeconds: number;
  durationSeconds: number;
}

/**
 * Single deterministic Multi-Part segment splitter (when selected range L = E - S > 15s):
 * Greedy 15s chunks with tail rebalancing so final chunk is always >= 4s:
 * 17s -> 13+4, 20s -> 15+5, 30s -> 15+15, 32s -> 15+13+4.
 */
export function computeMultiPartSegments(startSeconds: number, endSeconds: number): MultiPartSegment[] {
  const cleanStart = Math.max(0, Number(startSeconds) || 0);
  const cleanEnd = Math.max(cleanStart, Number(endSeconds) || 0);
  const total = Number((cleanEnd - cleanStart).toFixed(3));
  if (total <= 0) return [];
  if (total <= 15) {
    return [
      {
        partIndex: 1,
        startSeconds: cleanStart,
        endSeconds: cleanEnd,
        durationSeconds: total
      }
    ];
  }
  const segments: MultiPartSegment[] = [];
  let cursor = cleanStart;
  let idx = 1;
  while (Number((cleanEnd - cursor).toFixed(3)) > 15) {
    const remaining = Number((cleanEnd - cursor).toFixed(3));
    if (remaining >= 19) {
      const segEnd = Number((cursor + 15).toFixed(3));
      segments.push({
        partIndex: idx++,
        startSeconds: cursor,
        endSeconds: segEnd,
        durationSeconds: 15
      });
      cursor = segEnd;
    } else {
      const splitPoint = Number((cleanEnd - 4).toFixed(3));
      segments.push({
        partIndex: idx++,
        startSeconds: cursor,
        endSeconds: splitPoint,
        durationSeconds: Number((splitPoint - cursor).toFixed(3))
      });
      cursor = splitPoint;
    }
  }
  const finalRemaining = Number((cleanEnd - cursor).toFixed(3));
  if (finalRemaining > 0.01) {
    segments.push({
      partIndex: idx++,
      startSeconds: cursor,
      endSeconds: cleanEnd,
      durationSeconds: finalRemaining
    });
  }
  return segments;
}

export interface MultiPartFaceSwapSegmentQuote {
  partIndex: number;
  startSeconds: number;
  endSeconds: number;
  sourceDurationSeconds: number;
  requestedOutputDurationSeconds: number;
  billableDurationSeconds: number;
  estimatedProviderCostUsd: number;
  estimatedCreditsWeight: number;
}

export interface MultiPartFaceSwapQuote {
  status: 'QUOTED' | 'EVALUATION_ONLY' | 'FX_EXPIRED' | 'UNSUPPORTED' | 'UNCONFIGURED';
  modelId: string;
  resolution: '480p' | '720p';
  routingMode: 'auto' | 'manual';
  longVideoPreference: 'auto_multipart' | 'single_continuous';
  isMultiPart: boolean;
  partCount: number;
  startSeconds: number;
  endSeconds: number;
  sourceVideoDurationSeconds: number;
  requestedOutputDurationSeconds: number;
  billableDurationSeconds: number;
  segments: MultiPartFaceSwapSegmentQuote[];
  providerRatePerSecondUsd: number | null;
  costUsd: number | null;
  usdToInrRate: number | null;
  credits: number;
  quoteBasis?: 'ACCOUNT_QUOTE' | 'PUBLISHED_LIST_PRICE';
  billingBasisStatus: 'VERIFIED_ACCOUNT_BILLING' | 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE';
  reason?: string;
}

/**
 * Computes authoritative single-part or multi-part FaceSwap quote:
 * - Default selection = 7s (or full clip when 4s <= source < 7s)
 * - Auto-selects Genjutsu Light (4-15s) or Multi-Part (>15s), OR Standard Genjutsu (4-30s) when continuous long mode selected on AUTO/Create Own
 * - Sums part USD costs BEFORE applying +40% markup strictly once
 */
export function calculateMultiPartFaceSwapQuote(params: {
  routingMode?: 'auto' | 'manual';
  pinnedModelId?: string;
  workflow?: string;
  resolution?: '480p' | '720p' | '1080p';
  startSeconds?: number;
  endSeconds?: number;
  totalSourceDurationSeconds?: number;
  longVideoPreference?: 'auto_multipart' | 'single_continuous';
  fxRateOverride?: number;
}): MultiPartFaceSwapQuote {
  const routingMode: 'auto' | 'manual' = params.routingMode === 'manual' ? 'manual' : 'auto';
  const longPref: 'auto_multipart' | 'single_continuous' =
    params.longVideoPreference === 'single_continuous' ? 'single_continuous' : 'auto_multipart';

  if (params.resolution === '1080p') {
    return {
      status: 'UNSUPPORTED',
      modelId: resolveCanonicalModelId(params.pinnedModelId || 'hf_mult_motion_control_flash') || 'hf_mult_motion_control_flash',
      resolution: '720p',
      routingMode,
      longVideoPreference: longPref,
      isMultiPart: false,
      partCount: 0,
      startSeconds: 0,
      endSeconds: 0,
      sourceVideoDurationSeconds: 0,
      requestedOutputDurationSeconds: 0,
      billableDurationSeconds: 0,
      segments: [],
      providerRatePerSecondUsd: null,
      costUsd: null,
      usdToInrRate: null,
      credits: 0,
      billingBasisStatus: 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE',
      reason: '1080p FaceSwap is out of scope; choose 480p or 720p.'
    };
  }

  const workflowUpper = (params.workflow || 'MOTION_TRANSFER').trim().toUpperCase();
  const isObjectSwap = workflowUpper === 'OBJECT_SWAP' || params.pinnedModelId === 'hf_mult_replace_object_flash';
  const totalSrc =
    params.totalSourceDurationSeconds && Number.isFinite(params.totalSourceDurationSeconds) && params.totalSourceDurationSeconds > 0
      ? Number(params.totalSourceDurationSeconds)
      : undefined;

  let startSec = Math.max(0, Number(params.startSeconds) || 0);
  if (totalSrc !== undefined && startSec > Math.max(0, totalSrc - 4)) {
    startSec = Math.max(0, Number((totalSrc - 4).toFixed(3)));
  }

  // Default 7s selection (never silently expand to entire uploaded clip; clamp to clip length if clip < 7s)
  const rawEnd =
    params.endSeconds !== undefined && Number.isFinite(Number(params.endSeconds))
      ? Number(params.endSeconds)
      : totalSrc !== undefined
      ? Math.min(totalSrc, startSec + 7)
      : startSec + 7;
  const maxEnd = totalSrc !== undefined ? totalSrc : rawEnd;
  let endSec = Math.min(maxEnd, rawEnd);
  if (endSec - startSec < 4 && totalSrc !== undefined && totalSrc >= 4) {
    endSec = Math.min(totalSrc, startSec + 4);
  }
  const selectedSeconds = Number(Math.max(0, endSec - startSec).toFixed(3));

  if (selectedSeconds < 3.8) {
    return {
      status: 'UNSUPPORTED',
      modelId: resolveCanonicalModelId(params.pinnedModelId || 'hf_mult_motion_control_flash') || 'hf_mult_motion_control_flash',
      resolution: params.resolution === '720p' ? '720p' : '480p',
      routingMode,
      longVideoPreference: longPref,
      isMultiPart: false,
      partCount: 0,
      startSeconds: startSec,
      endSeconds: endSec,
      sourceVideoDurationSeconds: selectedSeconds,
      requestedOutputDurationSeconds: Math.ceil(selectedSeconds),
      billableDurationSeconds: 0,
      segments: [],
      providerRatePerSecondUsd: null,
      costUsd: null,
      usdToInrRate: null,
      credits: 0,
      billingBasisStatus: 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE',
      reason: `Selected clip range (${selectedSeconds.toFixed(1)}s) must be at least 4.0 seconds.`
    };
  }

  // Model selection respecting AUTO vs MANUAL pinned boundary
  let chosenModelId = resolveCanonicalModelId(params.pinnedModelId || '') || 'hf_mult_motion_control_flash';
  if (routingMode === 'auto') {
    if (isObjectSwap) {
      chosenModelId = 'hf_mult_replace_object_flash';
    } else if (selectedSeconds > 15 && longPref === 'single_continuous') {
      chosenModelId = 'hf_genjutsu_motion_transfer_standard';
    } else {
      chosenModelId = 'hf_mult_motion_control_flash';
    }
  }

  const entry = getRegisteredModelEntry(chosenModelId);
  if (!entry) {
    return {
      status: 'UNCONFIGURED',
      modelId: chosenModelId,
      resolution: '480p',
      routingMode,
      longVideoPreference: longPref,
      isMultiPart: false,
      partCount: 0,
      startSeconds: startSec,
      endSeconds: endSec,
      sourceVideoDurationSeconds: selectedSeconds,
      requestedOutputDurationSeconds: Math.ceil(selectedSeconds),
      billableDurationSeconds: 0,
      segments: [],
      providerRatePerSecondUsd: null,
      costUsd: null,
      usdToInrRate: null,
      credits: 0,
      billingBasisStatus: 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE',
      reason: `Model '${chosenModelId}' is not registered in MODEL_REGISTRY.`
    };
  }

  const resolution: '480p' | '720p' =
    params.resolution === '720p' || chosenModelId === 'hf_mult_replace_object_flash' ? '720p' : '480p';
  const tariff = entry.resolutionTariffs[resolution];
  if (!tariff || tariff.supportStatus === 'UNSUPPORTED') {
    return {
      status: 'UNSUPPORTED',
      modelId: chosenModelId,
      resolution,
      routingMode,
      longVideoPreference: longPref,
      isMultiPart: false,
      partCount: 0,
      startSeconds: startSec,
      endSeconds: endSec,
      sourceVideoDurationSeconds: selectedSeconds,
      requestedOutputDurationSeconds: Math.ceil(selectedSeconds),
      billableDurationSeconds: 0,
      segments: [],
      providerRatePerSecondUsd: null,
      costUsd: null,
      usdToInrRate: null,
      credits: 0,
      billingBasisStatus: 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE',
      reason: `Resolution '${resolution}' is unsupported for model '${chosenModelId}'.`
    };
  }

  const isContinuousStandard = chosenModelId === 'hf_genjutsu_motion_transfer_standard';
  if (isContinuousStandard && selectedSeconds > (entry.maxDurationSeconds ?? 30)) {
    return {
      status: 'UNSUPPORTED',
      modelId: chosenModelId,
      resolution,
      routingMode,
      longVideoPreference: longPref,
      isMultiPart: false,
      partCount: 0,
      startSeconds: startSec,
      endSeconds: endSec,
      sourceVideoDurationSeconds: selectedSeconds,
      requestedOutputDurationSeconds: Math.ceil(selectedSeconds),
      billableDurationSeconds: 0,
      segments: [],
      providerRatePerSecondUsd: null,
      costUsd: null,
      usdToInrRate: null,
      credits: 0,
      billingBasisStatus: 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE',
      reason: `Single continuous Standard Genjutsu supports up to ${entry.maxDurationSeconds ?? 30}s. Switch to Auto Multi-Part for >30s ranges.`
    };
  }
  if (routingMode === 'manual' && !isContinuousStandard && selectedSeconds > (entry.maxDurationSeconds ?? 15)) {
    return {
      status: 'UNSUPPORTED',
      modelId: chosenModelId,
      resolution,
      routingMode,
      longVideoPreference: longPref,
      isMultiPart: false,
      partCount: 0,
      startSeconds: startSec,
      endSeconds: endSec,
      sourceVideoDurationSeconds: selectedSeconds,
      requestedOutputDurationSeconds: Math.ceil(selectedSeconds),
      billableDurationSeconds: 0,
      segments: [],
      providerRatePerSecondUsd: null,
      costUsd: null,
      usdToInrRate: null,
      credits: 0,
      billingBasisStatus: 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE',
      reason: `Manual pinned model '${chosenModelId}' supports max ${entry.maxDurationSeconds ?? 15}s per run.`
    };
  }

  const fxRes = params.fxRateOverride
    ? { available: true, rate: params.fxRateOverride }
    : getAuthoritativeFxForCustomerPricing();
  if (!fxRes.available || !fxRes.rate) {
    return {
      status: 'FX_EXPIRED',
      modelId: chosenModelId,
      resolution,
      routingMode,
      longVideoPreference: longPref,
      isMultiPart: !isContinuousStandard && selectedSeconds > 15,
      partCount: !isContinuousStandard && selectedSeconds > 15 ? computeMultiPartSegments(startSec, endSec).length : 1,
      startSeconds: startSec,
      endSeconds: endSec,
      sourceVideoDurationSeconds: selectedSeconds,
      requestedOutputDurationSeconds: Math.ceil(selectedSeconds),
      billableDurationSeconds: 0,
      segments: [],
      providerRatePerSecondUsd: null,
      costUsd: null,
      usdToInrRate: null,
      credits: 0,
      billingBasisStatus: 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE',
      reason: (fxRes as any).reason || 'Live USD/INR FX rate expired or unavailable.'
    };
  }

  const verifiedOverride = getConfiguredHiggsfieldAccountRateOverride(resolution, chosenModelId);
  const hasAccountQuote = Boolean((verifiedOverride && verifiedOverride > 0) || (tariff.accountQuotePerSecondUsd && tariff.accountQuotePerSecondUsd > 0));
  const rate =
    verifiedOverride ??
    tariff.accountQuotePerSecondUsd ??
    tariff.openApiDocPricePerSecondUsd ??
    tariff.publishedListPricePerSecondUsd;

  if (!rate || rate <= 0) {
    return {
      status: 'UNCONFIGURED',
      modelId: chosenModelId,
      resolution,
      routingMode,
      longVideoPreference: longPref,
      isMultiPart: false,
      partCount: 0,
      startSeconds: startSec,
      endSeconds: endSec,
      sourceVideoDurationSeconds: selectedSeconds,
      requestedOutputDurationSeconds: Math.ceil(selectedSeconds),
      billableDurationSeconds: 0,
      segments: [],
      providerRatePerSecondUsd: null,
      costUsd: null,
      usdToInrRate: fxRes.rate,
      credits: 0,
      billingBasisStatus: 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE',
      reason: `Conservative USD/sec rate missing for ${chosenModelId} @ ${resolution}.`
    };
  }

  const rawSegments: MultiPartSegment[] = isContinuousStandard
    ? [{ partIndex: 1, startSeconds: startSec, endSeconds: endSec, durationSeconds: selectedSeconds }]
    : computeMultiPartSegments(startSec, endSec);

  let aggregateUsd = 0;
  let totalBillableSec = 0;
  let totalRequestedOutSec = 0;

  const partQuotes: MultiPartFaceSwapSegmentQuote[] = rawSegments.map((seg) => {
    const reqOut = Math.max(4, Math.ceil(seg.durationSeconds));
    const billSec =
      entry.billsSourceVideo === true
        ? Number((Math.min(15, seg.durationSeconds) + reqOut).toFixed(3))
        : entry.billsSourceVideo === 'source_only'
        ? Math.max(entry.minDurationSeconds ?? 4, Math.min(entry.maxDurationSeconds ?? 30, Math.ceil(seg.durationSeconds)))
        : reqOut;
    const partUsd = Number((billSec * rate).toFixed(4));
    aggregateUsd += partUsd;
    totalBillableSec += billSec;
    totalRequestedOutSec += reqOut;
    return {
      partIndex: seg.partIndex,
      startSeconds: seg.startSeconds,
      endSeconds: seg.endSeconds,
      sourceDurationSeconds: seg.durationSeconds,
      requestedOutputDurationSeconds: reqOut,
      billableDurationSeconds: billSec,
      estimatedProviderCostUsd: partUsd,
      estimatedCreditsWeight: 0
    };
  });

  const cleanAggregateUsd = Number(aggregateUsd.toFixed(4));
  // Single +40% markup applied strictly ONCE on Aggregate USD across all parts
  const totalCredits = calculateEstimatedCustomerCredits(cleanAggregateUsd, fxRes.rate);

  // Proportional per-part reservation credit weights summing strictly to totalCredits
  let assignedSum = 0;
  for (let i = 0; i < partQuotes.length; i++) {
    if (i === partQuotes.length - 1) {
      partQuotes[i].estimatedCreditsWeight = Math.max(1, totalCredits - assignedSum);
    } else {
      const share = cleanAggregateUsd > 0 ? partQuotes[i].estimatedProviderCostUsd / cleanAggregateUsd : 1 / partQuotes.length;
      const w = Math.max(1, Math.round(totalCredits * share));
      partQuotes[i].estimatedCreditsWeight = w;
      assignedSum += w;
    }
  }

  return {
    status: 'QUOTED',
    modelId: chosenModelId,
    resolution,
    routingMode,
    longVideoPreference: longPref,
    isMultiPart: rawSegments.length > 1,
    partCount: rawSegments.length,
    startSeconds: startSec,
    endSeconds: endSec,
    sourceVideoDurationSeconds: selectedSeconds,
    requestedOutputDurationSeconds: totalRequestedOutSec,
    billableDurationSeconds: Number(totalBillableSec.toFixed(3)),
    segments: partQuotes,
    providerRatePerSecondUsd: rate,
    costUsd: cleanAggregateUsd,
    usdToInrRate: fxRes.rate,
    credits: totalCredits,
    quoteBasis: hasAccountQuote ? 'ACCOUNT_QUOTE' : 'PUBLISHED_LIST_PRICE',
    billingBasisStatus: hasAccountQuote ? 'VERIFIED_ACCOUNT_BILLING' : 'UNVERIFIED_CONSERVATIVE_LIST_ESTIMATE'
  };
}

export type AdminTemplateOperation =
  | 'MOTION_TRANSFER'
  | 'VIDEO_FACE_REPLACEMENT'
  | 'OBJECT_SWAP'
  | 'PHOTO_FACE_SWAP'
  | 'PHOTO_GENERATION'
  | 'PHOTO_EDIT'
  | 'SMART_CANVAS';

export interface CompatibleOperationModelOption {
  modelId: string;
  modelLabel: string;
  provider: string;
  adapterId: string;
  engine: 'AI_GENERATION' | 'SMART_TEMPLATE';
  supportedResolutions: Array<'480p' | '720p' | '1080p'>;
  defaultResolution: '480p' | '720p' | '1080p';
  defaultDurationSeconds: number;
  maxDurationSeconds?: number;
  indicativeUsd: number | null;
  indicativeCredits: number | null;
  quoteStatus: string;
  isRecommended: boolean;
}

export interface AdminOperationRecommendation {
  operation: AdminTemplateOperation;
  templateType: 'photo' | 'video';
  engine: 'AI_GENERATION' | 'SMART_TEMPLATE';
  provider: string;
  adapterId: string;
  recommendedModelId: string;
  modelLabel: string;
  workflow: string;
  defaultResolution: '480p' | '720p' | '1080p';
  defaultDurationSeconds: number;
  reason: string;
  indicativeCredits: number | null;
  indicativeUsd: number | null;
  usdToInrRate: number | null;
  indicativeQuoteStatus: string;
  compatibleModels: CompatibleOperationModelOption[];
}

export function getCompatibleModelsForOperation(params: {
  operation: string;
  templateType?: 'photo' | 'video';
  durationSeconds?: number;
  resolution?: '480p' | '720p' | '1080p';
  fxRateOverride?: number;
}): CompatibleOperationModelOption[] {
  const op = (params.operation || 'PHOTO_GENERATION').trim().toUpperCase();
  const isSmartOp = op === 'SMART_CANVAS';
  const inferredType: 'photo' | 'video' =
    params.templateType ||
    (op === 'MOTION_TRANSFER' || op === 'VIDEO_FACE_REPLACEMENT' || op === 'OBJECT_SWAP' ? 'video' : 'photo');

  const matches: Array<{ entry: ModelRegistryEntry; scoreUsd: number }> = [];
  for (const entry of Object.values(MODEL_REGISTRY)) {
    if (entry.isEvaluationOnly) continue; // Never auto-recommend eval models
    if (isSmartOp) {
      if (entry.engine !== 'SMART_TEMPLATE') continue;
      if (!entry.templateTypes.includes(inferredType)) continue;
      matches.push({ entry, scoreUsd: 0 });
      continue;
    }
    if (entry.engine !== 'AI_GENERATION') continue;
    if (!entry.templateTypes.includes(inferredType)) continue;

    const wfSet = new Set(entry.supportedWorkflows.map((w) => w.workflow.toUpperCase()));
    wfSet.add(entry.workflow.toUpperCase());
    if (!wfSet.has(op)) continue;

    const capRes = resolveTemplateCapability({
      type: inferredType,
      engine: entry.engine,
      provider: entry.provider,
      adapter: entry.adapterId,
      model: entry.modelId,
      workflow: op
    });
    if (!capRes.generationSupported) continue;

    const defRes = entry.appDefaultResolution || (inferredType === 'photo' ? '1080p' : '480p');
    const dur = inferredType === 'photo' ? 1 : Math.ceil(Number(params.durationSeconds) || entry.appDefaultDurationSeconds || 7);
    const est = calculateEstimatedProviderCostUsd({
      modelId: entry.modelId,
      resolution: defRes,
      sourceVideoDurationSeconds:
        entry.billsSourceVideo === true
          ? Math.min(15, dur)
          : entry.billsSourceVideo === 'source_only'
          ? Math.min(entry.maxDurationSeconds ?? 30, dur)
          : undefined,
      requestedOutputDurationSeconds: dur,
      allowPublishedListPriceFallback: true
    });
    const score = est.estimatedProviderCostUsd ?? 999999;
    matches.push({ entry, scoreUsd: score });
  }

  matches.sort((a, b) => a.scoreUsd - b.scoreUsd);

  return matches.map(({ entry }, idx) => {
    const supportedRes = (Object.entries(entry.resolutionTariffs) as Array<['480p' | '720p' | '1080p', ResolutionTariff]>)
      .filter(([, t]) => t.supportStatus === 'SUPPORTED')
      .map(([r]) => r);
    const defRes =
      (params.resolution && supportedRes.includes(params.resolution) ? params.resolution : undefined) ||
      entry.appDefaultResolution ||
      supportedRes[0] ||
      '480p';
    const defDur = entry.billingUnit === 'per_image' ? 1 : Math.min(entry.maxDurationSeconds ?? 15, Math.max(entry.minDurationSeconds ?? 4, Number(params.durationSeconds) || entry.appDefaultDurationSeconds || 7));
    let qStatus = 'QUOTED';
    let qUsd: number | null = 0;
    let qCredits: number | null = 10;

    if (entry.engine === 'SMART_TEMPLATE') {
      qUsd = 0;
      qCredits = inferredType === 'video' ? 12 : 6;
    } else if (entry.provider === 'higgsfield' && defRes !== '1080p') {
      const mpQ = calculateMultiPartFaceSwapQuote({
        routingMode: 'manual',
        pinnedModelId: entry.modelId,
        workflow: op,
        resolution: defRes,
        startSeconds: 0,
        endSeconds: defDur,
        fxRateOverride: params.fxRateOverride
      });
      qStatus = mpQ.status;
      qUsd = mpQ.costUsd;
      qCredits = mpQ.status === 'QUOTED' ? mpQ.credits : null;
    } else {
      const q = calculateCustomerTemplateQuote({
        modelId: entry.modelId,
        type: inferredType,
        resolution: defRes,
        durationSeconds: defDur,
        sourceVideoDurationSeconds:
          entry.billsSourceVideo === true
            ? Math.min(15, defDur)
            : entry.billsSourceVideo === 'source_only'
            ? Math.min(entry.maxDurationSeconds ?? 30, defDur)
            : undefined,
        fxRateOverride: params.fxRateOverride
      });
      qStatus = q.status;
      qUsd = q.estimatedProviderCostUsd;
      qCredits = q.status === 'QUOTED' ? q.credits : null;
    }

    return {
      modelId: entry.modelId,
      modelLabel: entry.modelLabel || entry.modelId,
      provider: entry.provider,
      adapterId: entry.adapterId,
      engine: entry.engine,
      supportedResolutions: supportedRes,
      defaultResolution: defRes,
      defaultDurationSeconds: defDur,
      maxDurationSeconds: entry.maxDurationSeconds,
      indicativeUsd: qUsd,
      indicativeCredits: qCredits,
      quoteStatus: qStatus,
      isRecommended: idx === 0
    };
  });
}

/**
 * Recommends the cheapest verified compatible non-evaluation Model & Adapter for Admin Template Creation.
 */
export function recommendModelForOperation(params: {
  operation: AdminTemplateOperation | string;
  templateType?: 'photo' | 'video';
  durationSeconds?: number;
  resolution?: '480p' | '720p' | '1080p';
  preferContinuousLongVideo?: boolean;
  fxRateOverride?: number;
}): AdminOperationRecommendation {
  const op = ((params.operation || 'PHOTO_GENERATION').trim().toUpperCase()) as AdminTemplateOperation;
  const inferredType: 'photo' | 'video' =
    params.templateType ||
    (op === 'MOTION_TRANSFER' || op === 'VIDEO_FACE_REPLACEMENT' || op === 'OBJECT_SWAP' ? 'video' : 'photo');
  const compatible = getCompatibleModelsForOperation({
    operation: op,
    templateType: inferredType,
    durationSeconds: params.durationSeconds,
    resolution: params.resolution,
    fxRateOverride: params.fxRateOverride
  });

  let picked = compatible[0];
  if (
    (op === 'MOTION_TRANSFER' || op === 'VIDEO_FACE_REPLACEMENT') &&
    params.preferContinuousLongVideo &&
    Number(params.durationSeconds || 0) > 15
  ) {
    const std = compatible.find((m) => m.modelId === 'hf_genjutsu_motion_transfer_standard');
    if (std) picked = std;
  }

  if (!picked) {
    // STRICT FAIL-CLOSED: Never fall back to Gemini for PHOTO_FACE_SWAP.
    if (op === 'PHOTO_FACE_SWAP') {
      throw new Error(
        'NO_COMPATIBLE_MODEL: No verified WaveSpeed Image Face Swap model is available for PHOTO_FACE_SWAP. Gemini fallback is strictly disabled.'
      );
    }
    const fallbackModel = inferredType === 'video' ? 'hf_mult_motion_control_flash' : 'gemini-2.5-flash-image';
    const entry = MODEL_REGISTRY[fallbackModel];
    return {
      operation: op,
      templateType: inferredType,
      engine: entry.engine,
      provider: entry.provider,
      adapterId: entry.adapterId,
      recommendedModelId: entry.modelId,
      modelLabel: entry.modelLabel || entry.modelId,
      workflow: op === 'SMART_CANVAS' ? (inferredType === 'video' ? 'synthwave-grid-animation' : 'retro-polaroid-warm') : op,
      defaultResolution: entry.appDefaultResolution || '480p',
      defaultDurationSeconds: entry.appDefaultDurationSeconds || (inferredType === 'photo' ? 1 : 7),
      reason: 'Default compatible model selected from MODEL_REGISTRY.',
      indicativeCredits: null,
      indicativeUsd: null,
      usdToInrRate: getLiveFxStatus().rate,
      indicativeQuoteStatus: 'FX_EXPIRED',
      compatibleModels: compatible
    };
  }

  const fx = params.fxRateOverride ?? getLiveFxStatus().rate;
  let reason = `Cheapest verified compatible model in MODEL_REGISTRY for ${op}`;
  if (picked.modelId === 'wavespeed-ai/image-face-swap') {
    reason = 'WaveSpeed Image Face Swap recommended ($0.01/run published floor; ~$0.02 two-pass Couple). Live quote checked before dispatch; no prompt parameter sent.';
  } else if (picked.modelId === 'hf_mult_motion_control_flash') {
    reason = 'Genjutsu Light recommended: lowest conservative tariff ($0.0739/s @ 480p, output duration only), 4–15s native & Auto Multi-Part >15s.';
  } else if (picked.modelId === 'hf_genjutsu_motion_transfer_standard') {
    reason = 'Standard Genjutsu selected for single continuous long-video output (4–30s @ $0.1540/s 480p, billed on source duration).';
  } else if (picked.modelId === 'hf_mult_replace_object_flash') {
    reason = 'Object Swap Flash recommended for character/object replacement at 720p ($0.1471/s, output duration only).';
  } else if (picked.modelId === 'gemini-2.5-flash-image') {
    reason = 'Gemini 2.5 Flash Image recommended: lowest per-image cost ($0.039/image) for reference-faithful photo workflows.';
  } else if (picked.engine === 'SMART_TEMPLATE') {
    reason = 'Local Resvg/FFmpeg Smart Canvas engine recommended ($0 AI provider cost).';
  }

  const resolvedWorkflow =
    op === 'SMART_CANVAS'
      ? inferredType === 'video'
        ? 'synthwave-grid-animation'
        : 'retro-polaroid-warm'
      : op;

  return {
    operation: op,
    templateType: inferredType,
    engine: picked.engine,
    provider: picked.provider,
    adapterId: picked.adapterId,
    recommendedModelId: picked.modelId,
    modelLabel: picked.modelLabel,
    workflow: resolvedWorkflow,
    defaultResolution: picked.defaultResolution,
    defaultDurationSeconds: picked.defaultDurationSeconds,
    reason,
    indicativeCredits: picked.indicativeCredits,
    indicativeUsd: picked.indicativeUsd,
    usdToInrRate: fx,
    indicativeQuoteStatus: picked.quoteStatus,
    compatibleModels: compatible.map((m) => ({ ...m, isRecommended: m.modelId === picked.modelId }))
  };
}

export const HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION = {
  genjutsuLight: {
    family: 'Genjutsu Light',
    motionTransferEndpoint: 'https://api.higgsfield.ai/higgsfield/genjutsu-light/motion-transfer/v1.0',
    objectSwapEndpoint: 'https://api.higgsfield.ai/higgsfield/genjutsu-light/object-swap/v1.0',
    maxOutputDurationSeconds: 15,
    appDefaultDurationSeconds: 7,
    billingFormula: 'Math.ceil(outputDurationSeconds)',
    playgroundRatesUsd: { '480p': 0.05, '720p': 0.1, '1080p': 0.2 },
    openApiDocRatesUsd: { '480p': 0.0739, '720p': 0.1471, '1080p': 0.2936 }
  },
  standardGenjutsu: {
    family: 'Standard Genjutsu (Continuous 4–30s)',
    endpoint: 'https://api.higgsfield.ai/higgsfield/genjutsu/motion-transfer/v1.0',
    customerEnabled: true,
    maxDurationSeconds: 30,
    ratesUsd: { '480p': 0.154, '720p': 0.3446, '1080p': 0.8346 },
    billingFormula: 'Math.ceil(sourceVideoDurationSeconds)',
    note: '480p ($0.1540/s), 720p ($0.3446/s), and published 1080p ($0.8346/s); billed on source video duration. 1080p remains unsupported in FaceSwap until verified.'
  }
} as const;

export interface HiggsfieldTestPreflightResult {
  allowed: boolean;
  code: 'OK' | 'UNPROBED_SOURCE_DURATION' | 'UNSUPPORTED_DURATION' | 'UNSUPPORTED_RESOLUTION' | 'UNVERIFIED_RATE';
  modelId: string;
  endpoint: string;
  modelFamily: 'Genjutsu Light' | 'Standard Genjutsu';
  resolution: '480p' | '720p' | '1080p';
  probedSourceSeconds: number | null;
  clampedSourceSeconds: number | null;
  outputSeconds: number;
  billableSeconds: number | null;
  rateUsd: number | null;
  rateBasis: 'VERIFIED_ENV_OVERRIDE' | 'CONSERVATIVE_OPENAPI_DOC' | 'UNKNOWN';
  playgroundRateUsd: number | null;
  openApiDocRateUsd: number | null;
  estimatedCostUsd: number | null;
  maxCapUsd: null;
  maxSourceSecondsWithinCap: null;
  reason?: string;
}

/**
 * Informational preflight & input-bounds validator for Admin Higgsfield tests.
 * Zero arbitrary USD cost cap is enforced — Admin may run any valid 480p/720p test
 * while recording exact provider estimates, request IDs, and actual costs.
 * Still enforces valid resolution, model duration bounds, rate availability, and FFprobe duration.
 */
export function evaluateHiggsfieldTestCostPreflight(params: {
  modelId?: string;
  resolution?: '480p' | '720p' | '1080p';
  probedSourceSeconds?: number | null;
  outputSeconds?: number;
}): HiggsfieldTestPreflightResult {
  const resolvedModel = resolveCanonicalModelId(params.modelId || 'hf_mult_motion_control_flash') || 'hf_mult_motion_control_flash';
  const entry = getRegisteredModelEntry(resolvedModel);
  const res = params.resolution || entry?.appDefaultResolution || '480p';
  const isObjectSwap = resolvedModel === 'hf_mult_replace_object_flash';
  const isStandardGenjutsu = resolvedModel === 'hf_genjutsu_motion_transfer_standard';
  const modelFamily: HiggsfieldTestPreflightResult['modelFamily'] = isStandardGenjutsu
    ? 'Standard Genjutsu'
    : 'Genjutsu Light';
  const endpoint = isObjectSwap
    ? HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION.genjutsuLight.objectSwapEndpoint
    : isStandardGenjutsu
    ? HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION.standardGenjutsu.endpoint
    : HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION.genjutsuLight.motionTransferEndpoint;

  const tariff = entry?.resolutionTariffs?.[res];
  if (!entry || !tariff || tariff.supportStatus === 'UNSUPPORTED') {
    return {
      allowed: false,
      code: 'UNSUPPORTED_RESOLUTION',
      modelId: resolvedModel,
      endpoint,
      modelFamily,
      resolution: res,
      probedSourceSeconds: params.probedSourceSeconds ?? null,
      clampedSourceSeconds: null,
      outputSeconds: Math.ceil(Number(params.outputSeconds) || 4),
      billableSeconds: null,
      rateUsd: null,
      rateBasis: 'UNKNOWN',
      playgroundRateUsd: tariff?.publishedListPricePerSecondUsd ?? null,
      openApiDocRateUsd: tariff?.openApiDocPricePerSecondUsd ?? null,
      estimatedCostUsd: null,
      maxCapUsd: null,
      maxSourceSecondsWithinCap: null,
      reason: `Resolution '${res}' is unsupported or unconfigured for model '${resolvedModel}'.`
    };
  }

  const outputSeconds = Math.ceil(Math.max(1, Number(params.outputSeconds) || entry.appDefaultDurationSeconds || 4));
  const minDur = entry.minDurationSeconds ?? 4;
  const maxDur = entry.maxDurationSeconds ?? (isStandardGenjutsu ? 30 : 15);
  if (outputSeconds < minDur || outputSeconds > maxDur) {
    return {
      allowed: false,
      code: 'UNSUPPORTED_DURATION',
      modelId: resolvedModel,
      endpoint,
      modelFamily,
      resolution: res,
      probedSourceSeconds: params.probedSourceSeconds ?? null,
      clampedSourceSeconds: null,
      outputSeconds,
      billableSeconds: null,
      rateUsd: null,
      rateBasis: 'UNKNOWN',
      playgroundRateUsd: tariff.publishedListPricePerSecondUsd ?? null,
      openApiDocRateUsd: tariff.openApiDocPricePerSecondUsd ?? null,
      estimatedCostUsd: null,
      maxCapUsd: null,
      maxSourceSecondsWithinCap: null,
      reason: `Output duration ${outputSeconds}s is outside verified ${modelFamily} bounds [${minDur}s - ${maxDur}s].`
    };
  }

  const verifiedOverride = getConfiguredHiggsfieldAccountRateOverride(res, resolvedModel);
  const openApiRate = tariff.openApiDocPricePerSecondUsd ?? null;
  const playgroundRate = tariff.publishedListPricePerSecondUsd ?? null;
  const effectiveRate =
    verifiedOverride !== undefined
      ? verifiedOverride
      : Math.max(openApiRate || 0, playgroundRate || 0);

  if (!effectiveRate || effectiveRate <= 0) {
    return {
      allowed: false,
      code: 'UNVERIFIED_RATE',
      modelId: resolvedModel,
      endpoint,
      modelFamily,
      resolution: res,
      probedSourceSeconds: params.probedSourceSeconds ?? null,
      clampedSourceSeconds: null,
      outputSeconds,
      billableSeconds: null,
      rateUsd: null,
      rateBasis: 'UNKNOWN',
      playgroundRateUsd: playgroundRate,
      openApiDocRateUsd: openApiRate,
      estimatedCostUsd: null,
      maxCapUsd: null,
      maxSourceSecondsWithinCap: null,
      reason: `Applicable USD/sec rate for '${resolvedModel}' @ ${res} could not be verified.`
    };
  }

  const rateBasis: HiggsfieldTestPreflightResult['rateBasis'] =
    verifiedOverride !== undefined ? 'VERIFIED_ENV_OVERRIDE' : 'CONSERVATIVE_OPENAPI_DOC';

  const probedRaw = Number(params.probedSourceSeconds);
  if (!Number.isFinite(probedRaw) || probedRaw <= 0) {
    return {
      allowed: false,
      code: 'UNPROBED_SOURCE_DURATION',
      modelId: resolvedModel,
      endpoint,
      modelFamily,
      resolution: res,
      probedSourceSeconds: null,
      clampedSourceSeconds: null,
      outputSeconds,
      billableSeconds: null,
      rateUsd: effectiveRate,
      rateBasis,
      playgroundRateUsd: playgroundRate,
      openApiDocRateUsd: openApiRate,
      estimatedCostUsd: null,
      maxCapUsd: null,
      maxSourceSecondsWithinCap: null,
      reason: 'Could not probe reference driving video duration via FFprobe; blocking invalid input before dispatch.'
    };
  }

  const clampedSourceSeconds = Number(Math.min(maxDur, Math.max(0.1, probedRaw)).toFixed(2));
  const billableSeconds =
    entry.billsSourceVideo === 'source_only'
      ? Math.max(minDur, Math.min(maxDur, Math.ceil(clampedSourceSeconds)))
      : entry.billsSourceVideo === true
      ? Number((Math.min(15, clampedSourceSeconds) + outputSeconds).toFixed(2))
      : outputSeconds;
  const estimatedCostUsd = Number((billableSeconds * effectiveRate).toFixed(4));

  return {
    allowed: true,
    code: 'OK',
    modelId: resolvedModel,
    endpoint,
    modelFamily,
    resolution: res,
    probedSourceSeconds: probedRaw,
    clampedSourceSeconds,
    outputSeconds,
    billableSeconds,
    rateUsd: effectiveRate,
    rateBasis,
    playgroundRateUsd: playgroundRate,
    openApiDocRateUsd: openApiRate,
    estimatedCostUsd,
    maxCapUsd: null,
    maxSourceSecondsWithinCap: null
  };
}

/**
 * Stage 2: Pre-Generation Estimated Customer Credits
 * Strictly applies +40% business markup once. Customer UI shows Credits only, zero INR.
 */
export function calculateEstimatedCustomerCredits(
  estimatedProviderCostUsd: number,
  rate = CENTRAL_PRICING_CONFIG.usdToInrRate,
  markupPercent = CENTRAL_PRICING_CONFIG.markupPercent,
  creditsPerInr = CENTRAL_PRICING_CONFIG.creditsPerInr
): number {
  const activeRate = rate && rate > 0 ? rate : (getLiveFxStatus().rate || CENTRAL_PRICING_CONFIG.usdToInrRate);
  const inrProviderCost = estimatedProviderCostUsd * activeRate;
  const customerBasePrice = inrProviderCost * (1 + markupPercent / 100);
  return Math.max(1, Math.ceil(customerBasePrice * creditsPerInr));
}

export interface ActualProviderCostMeasurement {
  costUsd: number;
  actualProviderCostUsd: number;
  isExactTransactionCost: boolean;
  basis: 'provider_receipt' | 'estimated_tariff' | 'unmeasured';
}

/**
 * Stage 3: Post-Generation Actual Provider Cost (USD)
 * Distinctly separates actual provider transaction receipts from tariff estimates.
 */
export function measureActualProviderCostUsd(params: {
  modelId: string;
  resolution: '480p' | '720p' | '1080p';
  actualBillableDurationSeconds?: number;
  providerTransactionCostUsd?: number;
}): ActualProviderCostMeasurement {
  if (params.providerTransactionCostUsd !== undefined && params.providerTransactionCostUsd >= 0) {
    return {
      costUsd: params.providerTransactionCostUsd,
      actualProviderCostUsd: params.providerTransactionCostUsd,
      isExactTransactionCost: true,
      basis: 'provider_receipt'
    };
  }
  const entry = getRegisteredModelEntry(params.modelId);
  if (entry?.billingUnit === 'per_image') {
    const tariff = entry.resolutionTariffs[params.resolution];
    const perImg =
      tariff?.accountQuotePerImageUsd ||
      entry.accountQuotePerImageUsd ||
      tariff?.publishedListPricePerImageUsd ||
      entry.publishedPerImageUsd ||
      0;
    return {
      costUsd: perImg,
      actualProviderCostUsd: perImg,
      isExactTransactionCost: false,
      basis: perImg > 0 ? 'estimated_tariff' : 'unmeasured'
    };
  }
  const tariff = entry?.resolutionTariffs[params.resolution];
  const verifiedOverride = entry?.provider === 'higgsfield' ? getConfiguredHiggsfieldAccountRateOverride(params.resolution, entry.modelId) : undefined;
  const rate = verifiedOverride ?? (tariff?.accountQuotePerSecondUsd || tariff?.publishedListPricePerSecondUsd || 0);
  const billableSec = params.actualBillableDurationSeconds || 0;
  const calculatedCost = billableSec * rate;
  return {
    costUsd: calculatedCost,
    actualProviderCostUsd: calculatedCost,
    isExactTransactionCost: false,
    basis: billableSec > 0 && rate > 0 ? 'estimated_tariff' : 'unmeasured'
  };
}

/**
 * Stage 4: Actual Cost Reconciliation
 * Bounded refund policy: refunds differences when verified actual usage is lower than reserved,
 * refunds 100% on failure, and strictly never post-debits customer wallet.
 */
export function reconcileCostOnCompletion(params: {
  reservedCredits: number;
  actualProviderCostUsd?: number;
  rate?: number;
  markupPercent?: number;
  isFailed: boolean;
  hasExactTransactionReceipt?: boolean;
}): { finalChargeCredits: number; refundCredits: number; isSettled: boolean } {
  if (params.isFailed) {
    return { finalChargeCredits: 0, refundCredits: params.reservedCredits, isSettled: true };
  }
  if (params.actualProviderCostUsd !== undefined && params.actualProviderCostUsd >= 0) {
    const actualCredits = calculateEstimatedCustomerCredits(
      params.actualProviderCostUsd,
      params.rate || getLiveFxStatus().rate || CENTRAL_PRICING_CONFIG.usdToInrRate,
      params.markupPercent || CENTRAL_PRICING_CONFIG.markupPercent
    );
    if (actualCredits < params.reservedCredits) {
      const refund = params.reservedCredits - actualCredits;
      return { finalChargeCredits: actualCredits, refundCredits: refund, isSettled: true };
    }
  }
  return { finalChargeCredits: params.reservedCredits, refundCredits: 0, isSettled: true };
}

export const CENTRAL_PRICING_CONFIG: PricingSettings = {
  usdToInrRate: 0, // Populated dynamically from live FX engine (never statically trusted in customer billing without fresh TTL)
  rateSource: 'LIVE_FX_PENDING_INIT',
  updatedAt: '',
  expiresAt: '',
  lastVerifiedRate: 0,
  markupPercent: 40, // +40% Business Markup Rule (cost * 1.40) applied strictly ONCE
  currency: 'INR',
  creditsPerInr: 1, // 1 Credit = ₹1 INR
  providerCostsUsd: {
    photoSmartUsd: 0.039,
    photoAiDiffusionUsd: 0.045,
    photo4kHdrDiffusionUsd: 0.067,
    videoSmartMotionUsd: 0.26,
    videoAiDiffusionUsd: 0.75,
    faceSwapVideoUsd: 0.25,
    audioSyncUsd: 0.02
  }
};

export const BUSINESS_PRICING_CONFIG = {
  markupPercent: CENTRAL_PRICING_CONFIG.markupPercent,
  currency: CENTRAL_PRICING_CONFIG.currency,
  creditsPerInr: CENTRAL_PRICING_CONFIG.creditsPerInr,
  providerCostCatalog: {
    photoSmart: 4,
    photoAi: 5,
    photo4kHdr: 7,
    videoSmart: 25,
    videoAi: 72,
    faceSwapReel: 25,
    audioSync: 2
  }
};

export function calculateCreditsFromUsd(
  costUsd: number,
  rate?: number,
  markupPercent = CENTRAL_PRICING_CONFIG.markupPercent
): number {
  const activeRate = rate || getLiveFxStatus().rate || CENTRAL_PRICING_CONFIG.usdToInrRate;
  if (!activeRate || activeRate <= 0) return 0;
  const inrProviderCost = costUsd * activeRate;
  const customerBasePrice = inrProviderCost * (1 + markupPercent / 100);
  return Math.max(1, Math.round(customerBasePrice));
}

export function calculateCustomerPrice(
  providerCostInr: number,
  markupPercent: number = CENTRAL_PRICING_CONFIG.markupPercent
): number {
  return Math.round(providerCostInr * (1 + markupPercent / 100));
}

/**
 * Low-level strict quote check (preserves strict allowPublishedListPriceFallback=false fail-closed behavior).
 */
export function calculateAuthoritativeTemplateCost(
  template: Partial<Template> & {
    type?: string;
    isFaceSwap?: boolean;
    engine?: string;
    model?: string;
    resolutionLabel?: string;
    durationSeconds?: number;
    creditCost?: number;
    providerCostUsd?: number;
  }
): number {
  if (template.engine === 'SMART_TEMPLATE' || template.model === 'smart_canvas_ffmpeg') {
    if (template.providerCostUsd && template.providerCostUsd > 0) {
      return calculateCreditsFromUsd(template.providerCostUsd);
    }
    return template.creditCost || 10;
  }

  const isVideo = template.type === 'video';
  const modelId = template.model || (isVideo ? 'hf_mult_motion_control_flash' : 'gemini-3.1-flash-lite-image');
  const resolution =
    template.resolutionLabel === '480p' || template.resolutionLabel === '720p' || template.resolutionLabel === '1080p'
      ? template.resolutionLabel
      : undefined;
  const duration = isVideo ? template.durationSeconds : 1;

  if (!resolution || (isVideo && (!duration || duration <= 0))) {
    return 0;
  }

  const estimate = calculateEstimatedProviderCostUsd({
    modelId,
    resolution: resolution as any,
    requestedOutputDurationSeconds: duration || 1,
    allowPublishedListPriceFallback: false
  });

  if (estimate.status === 'QUOTED' && estimate.estimatedProviderCostUsd !== undefined) {
    return calculateEstimatedCustomerCredits(estimate.estimatedProviderCostUsd);
  }

  return 0;
}

/**
 * DEPRECATED COMPATIBILITY SHIM:
 * Uses authoritative quote + live FX when available instead of static $0.05 * 96.3.
 */
export function calculateFaceSwapCredits(durationSeconds: number = 4): {
  durationSeconds: number;
  providerRatePerSecondUsd: number;
  costUsd: number;
  credits: number;
  status?: string;
} {
  const quote = calculateAuthoritativeFaceSwapQuote({
    modelId: 'hf_mult_motion_control_flash',
    resolution: '480p',
    durationSeconds
  });
  return {
    durationSeconds: quote.durationSeconds,
    providerRatePerSecondUsd: quote.providerRatePerSecondUsd || 0.05,
    costUsd: quote.costUsd ?? Number((quote.durationSeconds * 0.05).toFixed(3)),
    credits: quote.credits,
    status: quote.status
  };
}

export function updatePricingSettings(updates: Partial<PricingSettings>) {
  if (updates.usdToInrRate && Number.isFinite(updates.usdToInrRate) && updates.usdToInrRate > 0) {
    setFxTestState({
      rate: updates.usdToInrRate,
      source: updates.rateSource || 'ADMIN_MANUAL_RATE'
    });
  }
  if (updates.markupPercent) CENTRAL_PRICING_CONFIG.markupPercent = updates.markupPercent;
  if (updates.providerCostsUsd) {
    CENTRAL_PRICING_CONFIG.providerCostsUsd = {
      ...CENTRAL_PRICING_CONFIG.providerCostsUsd,
      ...updates.providerCostsUsd
    };
  }
}

export interface WaveSpeedAvatarCustomerQuoteResult {
  status: 'QUOTED' | 'FX_EXPIRED' | 'INVALID_QUOTE';
  modelId: string;
  discountedPriceUsd: number | null;
  listPriceUsd: number | null;
  currency: string;
  usdToInrRate: number | null;
  fxSource: string | null;
  fxFetchedAt: string | null;
  markupPercent: number;
  estimatedInrCost: number;
  creditsRequired: number;
  reason?: string;
  errorCode?: string;
}

/**
 * Authoritative Central Pricing helper for official WaveSpeed /api/v3/model/price quotes:
 * - Requires currency === 'USD' and finite discountedPriceUsd >= 0
 * - Enforces fresh live USD/INR FX via getAuthoritativeFxForCustomerPricing() (fail-closed if expired/missing)
 * - Applies CENTRAL_PRICING_CONFIG.markupPercent (40%) strictly ONCE (1 Credit = ₹1 INR)
 * - Does NOT clamp to any hardcoded FaceSwap minimum duration
 */
export function calculateWaveSpeedAvatarCustomerQuote(params: {
  modelId?: string;
  discountedPriceUsd: number;
  listPriceUsd?: number | null;
  currency?: string | null;
  fxRateOverride?: number;
}): WaveSpeedAvatarCustomerQuoteResult {
  const modelId = resolveCanonicalModelId(params.modelId || 'wavespeed-ai/infinitetalk-fast') || 'wavespeed-ai/infinitetalk-fast';
  const currency = String(params.currency || '').trim().toUpperCase();
  const discountedPriceUsd = Number(params.discountedPriceUsd);
  const listPriceUsd =
    params.listPriceUsd !== undefined && params.listPriceUsd !== null && Number.isFinite(Number(params.listPriceUsd))
      ? Number(params.listPriceUsd)
      : discountedPriceUsd;

  if (currency !== 'USD') {
    return {
      status: 'INVALID_QUOTE',
      modelId,
      discountedPriceUsd: null,
      listPriceUsd: null,
      currency: currency || 'UNKNOWN',
      usdToInrRate: null,
      fxSource: null,
      fxFetchedAt: null,
      markupPercent: CENTRAL_PRICING_CONFIG.markupPercent,
      estimatedInrCost: 0,
      creditsRequired: 0,
      errorCode: 'WAVESPEED_UNSUPPORTED_CURRENCY',
      reason: `WaveSpeed pricing quote returned unsupported currency '${params.currency || 'MISSING'}'; expected USD.`
    };
  }

  if (!Number.isFinite(discountedPriceUsd) || discountedPriceUsd < 0) {
    return {
      status: 'INVALID_QUOTE',
      modelId,
      discountedPriceUsd: null,
      listPriceUsd: null,
      currency,
      usdToInrRate: null,
      fxSource: null,
      fxFetchedAt: null,
      markupPercent: CENTRAL_PRICING_CONFIG.markupPercent,
      estimatedInrCost: 0,
      creditsRequired: 0,
      errorCode: 'WAVESPEED_INVALID_PRICE',
      reason: `WaveSpeed pricing quote returned invalid discounted_price '${String(params.discountedPriceUsd)}'.`
    };
  }

  const fxCheck =
    params.fxRateOverride !== undefined && Number.isFinite(params.fxRateOverride) && params.fxRateOverride > 0
      ? {
          available: true as const,
          rate: params.fxRateOverride,
          fxStatus: {
            ...getLiveFxStatus(),
            source: getLiveFxStatus().source || 'OVERRIDE',
            fetchedAt: getLiveFxStatus().fetchedAt || new Date().toISOString()
          }
        }
      : getAuthoritativeFxForCustomerPricing();

  if (!fxCheck.available || !fxCheck.rate || fxCheck.rate <= 0) {
    return {
      status: 'FX_EXPIRED',
      modelId,
      discountedPriceUsd,
      listPriceUsd,
      currency,
      usdToInrRate: null,
      fxSource: fxCheck.fxStatus?.source || null,
      fxFetchedAt: fxCheck.fxStatus?.fetchedAt || null,
      markupPercent: CENTRAL_PRICING_CONFIG.markupPercent,
      estimatedInrCost: 0,
      creditsRequired: 0,
      errorCode: (fxCheck as any).errorCode || 'FX_RATE_EXPIRED',
      reason: (fxCheck as any).reason || 'Live USD/INR FX rate is expired or unavailable.'
    };
  }

  const rate = fxCheck.rate;
  const markupPercent = CENTRAL_PRICING_CONFIG.markupPercent;
  const inrProviderCost = discountedPriceUsd * rate;
  const estimatedInrCost = Number((inrProviderCost * (1 + markupPercent / 100)).toFixed(2));
  const creditsRequired =
    discountedPriceUsd === 0
      ? 0
      : calculateEstimatedCustomerCredits(discountedPriceUsd, rate, markupPercent, CENTRAL_PRICING_CONFIG.creditsPerInr);

  return {
    status: 'QUOTED',
    modelId,
    discountedPriceUsd,
    listPriceUsd,
    currency: 'USD',
    usdToInrRate: rate,
    fxSource: fxCheck.fxStatus?.source || 'LIVE_FX',
    fxFetchedAt: fxCheck.fxStatus?.fetchedAt || new Date().toISOString(),
    markupPercent,
    estimatedInrCost,
    creditsRequired
  };
}

export interface ModeBDurationEstimate {
  estimatedSeconds: number;
  maxEstimatedSeconds: number;
  scriptChars: number;
  speedFactor: number;
}

/**
 * Estimates realistic speech duration AND a conservative upper-bound video duration
 * for Mode B upfront credit reservation (excess unused reserve is refunded upon completion).
 */
export function estimateModeBSpeechAndMaxVideoSeconds(params: {
  spokenScript: string;
  speed?: number;
}): ModeBDurationEstimate {
  const trimmed = String(params.spokenScript || '').trim();
  const scriptChars = Math.max(1, trimmed.length);
  const speedFactor = Math.max(0.5, Math.min(2.0, Number.isFinite(Number(params.speed)) && Number(params.speed) > 0 ? Number(params.speed) : 1.0));
  const estimatedSeconds = Math.max(3, Math.min(600, Math.ceil(scriptChars / 10 / speedFactor) + 1));
  const maxEstimatedSeconds = Math.max(estimatedSeconds + 2, Math.min(600, Math.ceil(scriptChars / 4 / speedFactor) + 6));
  return {
    estimatedSeconds,
    maxEstimatedSeconds,
    scriptChars,
    speedFactor
  };
}

/**
 * Conservative USD tariff estimate for Gemini TTS speech generation (`gemini-3.8-flash-lite-tts`).
 * Never double-marks-up; returns raw USD cost for aggregation into Central Pricing.
 */
export function estimateGeminiTtsCostUsd(params: {
  spokenScript: string;
  modelId?: string;
  estimatedSeconds?: number;
}): number {
  const modelId = resolveCanonicalModelId(params.modelId || 'gemini-3.8-flash-lite-tts') || 'gemini-3.8-flash-lite-tts';
  const entry = getRegisteredModelEntry(modelId);
  const perSecondUsd = entry?.resolutionTariffs?.['480p']?.publishedListPricePerSecondUsd ?? 0.0012;
  const minRequestUsd = entry?.publishedPerImageUsd ?? 0.005;
  const chars = Math.max(1, String(params.spokenScript || '').trim().length);
  const seconds = Math.max(1, params.estimatedSeconds ?? estimateModeBSpeechAndMaxVideoSeconds({ spokenScript: params.spokenScript }).estimatedSeconds);
  const computed = chars * 0.00004 + seconds * perSecondUsd;
  return Number(Math.max(minRequestUsd, computed).toFixed(6));
}

export interface ModeBAggregateCustomerQuoteResult {
  status: 'QUOTED' | 'FX_EXPIRED' | 'INVALID_QUOTE';
  modelId: string;
  speechCostUsd: number;
  estimatedVideoCostUsd: number;
  maxVideoCostUsd: number;
  totalEstimatedUsd: number;
  totalMaxUsd: number;
  usdToInrRate: number | null;
  fxSource: string | null;
  fxFetchedAt: string | null;
  markupPercent: number;
  speechCredits: number;
  estimatedVideoCredits: number;
  maxVideoCredits: number;
  estimatedCredits: number;
  creditsRequired: number;
  estimatedInrCost: number;
  reason?: string;
  errorCode?: string;
}

/**
 * Authoritative Mode B Central Pricing quote combiner:
 * Aggregates Stage 1 speech USD + Stage 2 video USD BEFORE applying +40% markup strictly ONCE.
 * Produces both realistic `estimatedCredits` and conservative upfront `creditsRequired` ceiling.
 */
export function calculateModeBAggregateCustomerQuote(params: {
  modelId?: string;
  speechCostUsd: number;
  estimatedVideoCostUsd: number;
  maxVideoCostUsd: number;
  fxRateOverride?: number;
}): ModeBAggregateCustomerQuoteResult {
  const modelId = resolveCanonicalModelId(params.modelId || 'wavespeed-ai/infinitetalk-fast') || 'wavespeed-ai/infinitetalk-fast';
  const speechCostUsd = Number(params.speechCostUsd);
  const estimatedVideoCostUsd = Number(params.estimatedVideoCostUsd);
  const maxVideoCostUsd = Number(params.maxVideoCostUsd);

  if (
    !Number.isFinite(speechCostUsd) ||
    speechCostUsd < 0 ||
    !Number.isFinite(estimatedVideoCostUsd) ||
    estimatedVideoCostUsd < 0 ||
    !Number.isFinite(maxVideoCostUsd) ||
    maxVideoCostUsd < estimatedVideoCostUsd
  ) {
    return {
      status: 'INVALID_QUOTE',
      modelId,
      speechCostUsd: 0,
      estimatedVideoCostUsd: 0,
      maxVideoCostUsd: 0,
      totalEstimatedUsd: 0,
      totalMaxUsd: 0,
      usdToInrRate: null,
      fxSource: null,
      fxFetchedAt: null,
      markupPercent: CENTRAL_PRICING_CONFIG.markupPercent,
      speechCredits: 0,
      estimatedVideoCredits: 0,
      maxVideoCredits: 0,
      estimatedCredits: 0,
      creditsRequired: 0,
      estimatedInrCost: 0,
      errorCode: 'MODE_B_INVALID_QUOTE_INPUT',
      reason: 'Mode B pricing calculation received invalid non-finite or inverted provider costs.'
    };
  }

  const fxCheck =
    params.fxRateOverride !== undefined && Number.isFinite(params.fxRateOverride) && params.fxRateOverride > 0
      ? {
          available: true as const,
          rate: params.fxRateOverride,
          fxStatus: {
            ...getLiveFxStatus(),
            source: getLiveFxStatus().source || 'OVERRIDE',
            fetchedAt: getLiveFxStatus().fetchedAt || new Date().toISOString()
          }
        }
      : getAuthoritativeFxForCustomerPricing();

  if (!fxCheck.available || !fxCheck.rate || fxCheck.rate <= 0) {
    return {
      status: 'FX_EXPIRED',
      modelId,
      speechCostUsd,
      estimatedVideoCostUsd,
      maxVideoCostUsd,
      totalEstimatedUsd: Number((speechCostUsd + estimatedVideoCostUsd).toFixed(6)),
      totalMaxUsd: Number((speechCostUsd + maxVideoCostUsd).toFixed(6)),
      usdToInrRate: null,
      fxSource: fxCheck.fxStatus?.source || null,
      fxFetchedAt: fxCheck.fxStatus?.fetchedAt || null,
      markupPercent: CENTRAL_PRICING_CONFIG.markupPercent,
      speechCredits: 0,
      estimatedVideoCredits: 0,
      maxVideoCredits: 0,
      estimatedCredits: 0,
      creditsRequired: 0,
      estimatedInrCost: 0,
      errorCode: (fxCheck as any).errorCode || 'FX_RATE_EXPIRED',
      reason: (fxCheck as any).reason || 'Live USD/INR FX rate is expired or unavailable.'
    };
  }

  const rate = fxCheck.rate;
  const markupPercent = CENTRAL_PRICING_CONFIG.markupPercent;
  const creditsPerInr = CENTRAL_PRICING_CONFIG.creditsPerInr;
  const totalEstimatedUsd = Number((speechCostUsd + estimatedVideoCostUsd).toFixed(6));
  const totalMaxUsd = Number((speechCostUsd + maxVideoCostUsd).toFixed(6));

  const speechCredits =
    speechCostUsd === 0 ? 0 : calculateEstimatedCustomerCredits(speechCostUsd, rate, markupPercent, creditsPerInr);
  const estimatedCredits =
    totalEstimatedUsd === 0 ? 0 : calculateEstimatedCustomerCredits(totalEstimatedUsd, rate, markupPercent, creditsPerInr);
  const creditsRequired =
    totalMaxUsd === 0 ? 0 : calculateEstimatedCustomerCredits(totalMaxUsd, rate, markupPercent, creditsPerInr);

  const estimatedVideoCredits = Math.max(0, estimatedCredits - speechCredits);
  const maxVideoCredits = Math.max(0, creditsRequired - speechCredits);
  const estimatedInrCost = Number((totalMaxUsd * rate * (1 + markupPercent / 100)).toFixed(2));

  return {
    status: 'QUOTED',
    modelId,
    speechCostUsd,
    estimatedVideoCostUsd,
    maxVideoCostUsd,
    totalEstimatedUsd,
    totalMaxUsd,
    usdToInrRate: rate,
    fxSource: fxCheck.fxStatus?.source || 'LIVE_FX',
    fxFetchedAt: fxCheck.fxStatus?.fetchedAt || new Date().toISOString(),
    markupPercent,
    speechCredits,
    estimatedVideoCredits,
    maxVideoCredits,
    estimatedCredits,
    creditsRequired,
    estimatedInrCost
  };
}

export function calculateExactModeBTotalCredits(params: {
  speechCostUsd: number;
  videoCostUsd: number;
  fxRateOverride?: number;
}): {
  status: 'QUOTED' | 'FX_EXPIRED';
  totalUsd: number;
  usdToInrRate: number | null;
  fxSource: string | null;
  credits: number;
} {
  const quote = calculateModeBAggregateCustomerQuote({
    speechCostUsd: params.speechCostUsd,
    estimatedVideoCostUsd: params.videoCostUsd,
    maxVideoCostUsd: params.videoCostUsd,
    fxRateOverride: params.fxRateOverride
  });
  return {
    status: quote.status === 'FX_EXPIRED' ? 'FX_EXPIRED' : 'QUOTED',
    totalUsd: quote.totalEstimatedUsd,
    usdToInrRate: quote.usdToInrRate,
    fxSource: quote.fxSource,
    credits: quote.creditsRequired
  };
}

export function getPricingSummary() {
  const fx = getLiveFxStatus();
  return {
    usdToInrRate: fx.rate,
    fxStatus: fx,
    markupPercent: CENTRAL_PRICING_CONFIG.markupPercent,
    formula: 'Actual Provider Cost (USD) × Fresh Live USD/INR Rate × 1.40 Markup = Customer Credits (1 Credit = ₹1 INR)',
    usdCatalog: CENTRAL_PRICING_CONFIG.providerCostsUsd
  };
}

