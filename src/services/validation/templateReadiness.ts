import type { FaceSwapScene, FxRateStatus, Generation, SemanticInputRole, Template, TemplateInputDef } from '../../types';
import {
  FACE_SWAP_COMPATIBLE_COMBINATIONS,
  LEGACY_SMART_CANVAS_MODEL_IDS,
  MODEL_REGISTRY,
  calculateCustomerTemplateQuote,
  getRegisteredModelEntry,
  resolveCanonicalModelId,
  resolveTemplateCapability,
  type CustomizationCapabilityMode,
  type IterativeEditKind,
  type IterativeEditMode
} from '../pricing/pricingService';

export interface ResolvedTemplateSlot {
  id: string;
  slotId: string;
  label: string;
  type: 'image' | 'video';
  role: SemanticInputRole;
  isRequired: boolean;
  description?: string;
}

function stableStringifyForFingerprint(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringifyForFingerprint(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringifyForFingerprint(obj[k])}`).join(',')}}`;
}

/**
 * Pure TypeScript deterministic 128-bit hex fingerprint (safe for both Node.js and Vite browser builds).
 */
function deterministicHexDigest128(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31 + i), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ ((ch << 5) - ch + i), 0x27d4eb2f) >>> 0;
  }
  return [h1, h2, h3, h4].map((n) => n.toString(16).padStart(8, '0')).join('');
}

export function isExplicitCoupleTemplate(tpl: Partial<Template> | null | undefined): boolean {
  if (!tpl) return false;
  return Boolean(tpl.isCouple === true || tpl.category === 'Couple');
}

export function isCoupleVideoTemplate(tpl: Partial<Template> | null | undefined): boolean {
  if (!tpl) return false;
  return Boolean(isExplicitCoupleTemplate(tpl) && tpl.type === 'video');
}

export function isCoupleVideoVisuallyApproved(
  tpl: Partial<Template> | null | undefined,
  currentFingerprint?: string
): boolean {
  if (!tpl || !isCoupleVideoTemplate(tpl)) return false;
  const resolvedFp = currentFingerprint || computeTemplateConfigFingerprint(tpl);
  const fpMatches =
    !tpl.verifiedConfigFingerprint ||
    !resolvedFp ||
    tpl.verifiedConfigFingerprint === resolvedFp;
  return Boolean(
    fpMatches &&
      tpl.lastTestInputMode === 'real_input' &&
      tpl.lastTestResult === 'PASSED' &&
      tpl.visualAcceptanceStatus === 'APPROVED' &&
      Boolean(tpl.lastVerifiedAt)
  );
}

export interface CoupleMediaItem {
  slotId?: string;
  role?: string;
  type?: string;
  media?: string;
  mediaUrl?: string;
  [key: string]: any;
}

export function classifyCoupleSlotRole(item: { slotId?: string; role?: string } | null | undefined): 'person_a' | 'person_b' | 'other' {
  if (!item) return 'other';
  const role = String(item.role || '').trim();
  const roleUpper = role.toUpperCase();
  const slotId = String(item.slotId || '').trim();
  const isPersonA =
    role === 'person_a' ||
    roleUpper === 'CUSTOMER_SOURCE_PHOTO_PERSON_A' ||
    slotId === 'partner_1' ||
    slotId === 'slot_1';
  const isPersonB =
    role === 'person_b' ||
    roleUpper === 'CUSTOMER_SOURCE_PHOTO_PERSON_B' ||
    slotId === 'partner_2' ||
    slotId === 'slot_2';
  // Fail closed if one slot tries to claim both A and B identities
  if (isPersonA && isPersonB) return 'other';
  if (isPersonA) return 'person_a';
  if (isPersonB) return 'person_b';
  return 'other';
}

export function orderAndValidateCoupleMedia<T extends CoupleMediaItem>(
  items: T[]
):
  | { ok: true; ordered: T[]; orderedUrls: string[] }
  | { ok: false; code: 'MISSING_PARTNER_PHOTO' | 'INVALID_COUPLE_SLOTS'; error: string } {
  if (!Array.isArray(items) || items.length < 2) {
    return {
      ok: false,
      code: 'MISSING_PARTNER_PHOTO',
      error: 'Couple templates require 2 distinct photos: Person A (partner_1) and Person B (partner_2).'
    };
  }
  const personAItems: T[] = [];
  const personBItems: T[] = [];
  const otherItems: T[] = [];
  for (const item of items) {
    const cls = classifyCoupleSlotRole(item);
    if (cls === 'person_a') personAItems.push(item);
    else if (cls === 'person_b') personBItems.push(item);
    else otherItems.push(item);
  }
  if (personAItems.length === 0 && personBItems.length === 1 && otherItems.length === 0) {
    return {
      ok: false,
      code: 'INVALID_COUPLE_SLOTS',
      error: 'INVALID_COUPLE_SLOTS: Couple template is missing Person A (partner_1).'
    };
  }
  if (personAItems.length === 1 && personBItems.length === 0 && otherItems.length === 0) {
    return {
      ok: false,
      code: 'MISSING_PARTNER_PHOTO',
      error: 'MISSING_PARTNER_PHOTO: Couple template is missing Person B (partner_2).'
    };
  }
  if (personAItems.length !== 1 || personBItems.length !== 1 || otherItems.length > 0) {
    return {
      ok: false,
      code: 'INVALID_COUPLE_SLOTS',
      error:
        'INVALID_COUPLE_SLOTS: Couple templates require exactly one Person A (partner_1) and one Person B (partner_2) input with no duplicate or unrecognized slots.'
    };
  }
  const ordered = [personAItems[0], personBItems[0]];
  const urlA = String(personAItems[0]?.mediaUrl || personAItems[0]?.media || '').trim();
  const urlB = String(personBItems[0]?.mediaUrl || personBItems[0]?.media || '').trim();
  if (!urlA || !urlB) {
    return {
      ok: false,
      code: 'MISSING_PARTNER_PHOTO',
      error: 'Couple templates require valid non-empty media for both Person A (partner_1) and Person B (partner_2).'
    };
  }
  return {
    ok: true,
    ordered,
    orderedUrls: [urlA, urlB]
  };
}

export function isOptionalPartnerTemplate(tpl: Partial<Template> | null | undefined): boolean {
  if (!isExplicitCoupleTemplate(tpl)) return false;
  return Boolean((tpl as any)?.optionalPartner === true || (tpl as any)?.recipe?.optionalPartner === true);
}

export interface OptionalPartnerSupportResult {
  supported: boolean;
  reason: string;
}

/**
 * Capability gate for Couple Mode Optional Partner (skipping Partner B while preserving
 * the original Partner B from TEMPLATE_AFTER_REFERENCE).
 * Fails closed unless the configured provider, adapter, model, and workflow verify single-person
 * selective replacement while preserving an unreplaced partner in the reference image.
 */
export function supportsOptionalPartner(
  tpl: Partial<Template> | null | undefined
): OptionalPartnerSupportResult {
  if (!tpl || typeof tpl !== 'object') {
    return { supported: false, reason: 'Template configuration is missing.' };
  }
  const cap = resolveTemplateCapability(tpl);
  if (cap.isSmartCanvas || cap.engine === 'SMART_TEMPLATE') {
    return {
      supported: false,
      reason: 'Smart Canvas templates require both Person A and Person B photos.'
    };
  }
  if (tpl.type === 'video') {
    return {
      supported: false,
      reason: `Video workflow '${cap.workflow || 'VIDEO'}' (${cap.provider}) does not support skipping Partner B safely.`
    };
  }
  const providerOk = cap.provider === 'gemini';
  const adapterOk = cap.adapter === 'geminiAdapter';
  const wfUpper = String(cap.workflow || '').trim().toUpperCase();
  const isReservedVideoWf = [
    'MOTION_TRANSFER',
    'VIDEO_FACE_REPLACEMENT',
    'OBJECT_SWAP',
    'VIDEO_EDIT',
    'IMAGE_TO_VIDEO',
    'AVATAR_LIP_SYNC',
    'AVATAR_SPEAK_SCRIPT'
  ].includes(wfUpper);
  const workflowOk =
    wfUpper === 'PHOTO_GENERATION' ||
    wfUpper === 'PHOTO_EDIT' ||
    (Boolean(cap.modelEntry?.allowCustomStyleWorkflows) && !isReservedVideoWf);

  if (!providerOk || !adapterOk || !workflowOk) {
    return {
      supported: false,
      reason: `Provider '${cap.provider}' / workflow '${cap.workflow || 'unset'}' is not verified to preserve original Partner B.`
    };
  }
  return {
    supported: true,
    reason: 'Supported by Gemini Photo reference editing (preserves original Partner B from TEMPLATE_AFTER_REFERENCE).'
  };
}

function normalizeSlotRole(
  rawRole: unknown,
  slotId: string,
  slotType: 'image' | 'video',
  isCouple: boolean,
  index: number
): SemanticInputRole {
  const roleStr = String(rawRole || '').trim();
  const upper = roleStr.toUpperCase();
  if (
    upper === 'CUSTOMER_SOURCE_PHOTO' ||
    upper === 'CUSTOMER_SOURCE_PHOTO_PERSON_A' ||
    upper === 'CUSTOMER_SOURCE_PHOTO_PERSON_B' ||
    upper === 'CUSTOMER_SOURCE_VIDEO' ||
    upper === 'TEMPLATE_AFTER_REFERENCE' ||
    upper === 'TEMPLATE_BEFORE_REFERENCE' ||
    upper === 'TEMPLATE_FACE_THUMBNAIL' ||
    upper === 'TEMPLATE_DRIVING_VIDEO' ||
    upper === 'TEMPLATE_STYLE_REFERENCE'
  ) {
    // Prevent non-Couple template slots from accidentally assuming Couple Person A/B roles unless explicitly Couple
    if (!isCouple && (upper === 'CUSTOMER_SOURCE_PHOTO_PERSON_A' || upper === 'CUSTOMER_SOURCE_PHOTO_PERSON_B')) {
      return 'CUSTOMER_SOURCE_PHOTO';
    }
    return upper as SemanticInputRole;
  }

  const lower = roleStr.toLowerCase();
  if (isCouple) {
    if (lower === 'person_a' || slotId === 'partner_1' || slotId === 'slot_1') {
      return 'CUSTOMER_SOURCE_PHOTO_PERSON_A';
    }
    if (lower === 'person_b' || slotId === 'partner_2' || slotId === 'slot_2') {
      return 'CUSTOMER_SOURCE_PHOTO_PERSON_B';
    }
  }
  if (lower === 'style_reference' || lower === 'reference') {
    return 'TEMPLATE_STYLE_REFERENCE';
  }
  if (lower === 'driving_video') {
    return 'TEMPLATE_DRIVING_VIDEO';
  }
  if (slotType === 'video' || lower === 'user_video') {
    return 'CUSTOMER_SOURCE_VIDEO';
  }
  return 'CUSTOMER_SOURCE_PHOTO';
}

/**
 * Universal declarative slot resolver for all current and future templates.
 * Reads template requiredInputs + workflow capabilities without hardcoding specific templates.
 */
export function resolveTemplateInputSlots(tpl: Partial<Template> | null | undefined): ResolvedTemplateSlot[] {
  if (!tpl || typeof tpl !== 'object') return [];
  const isCouple = isExplicitCoupleTemplate(tpl);
  const rawList: TemplateInputDef[] = Array.isArray(tpl.requiredInputs)
    ? tpl.requiredInputs
    : Array.isArray(tpl.recipe?.requiredInputs)
    ? tpl.recipe!.requiredInputs!
    : [];

  const optionalPartnerOn = isOptionalPartnerTemplate(tpl);
  if (rawList.length > 0) {
    return rawList
      .filter((s) => s && (s.type === 'image' || s.type === 'video'))
      .map((slot, idx) => {
        const slotId = String(slot.slotId || slot.id || `slot_${idx + 1}`).trim();
        const type: 'image' | 'video' = slot.type === 'video' ? 'video' : 'image';
        const role = normalizeSlotRole(slot.role, slotId, type, isCouple, idx);
        const isPersonBSlot =
          isCouple &&
          (role === 'CUSTOMER_SOURCE_PHOTO_PERSON_B' ||
            slotId === 'partner_2' ||
            slotId === 'slot_2');
        const isRequired = isPersonBSlot ? !optionalPartnerOn : slot.isRequired !== false;
        const description =
          isPersonBSlot && optionalPartnerOn
            ? 'Upload Partner Photo (Optional). Skip to keep the original partner.'
            : slot.description;
        const label =
          isPersonBSlot && optionalPartnerOn
            ? 'Partner Photo (Optional)'
            : String(slot.label || (isCouple ? (idx === 0 ? 'Person A Photo' : 'Person B Photo') : 'Customer Input')).trim();
        return {
          id: String(slot.id || slotId).trim(),
          slotId,
          label,
          type,
          role,
          isRequired,
          description
        };
      });
  }

  const cap = resolveTemplateCapability(tpl);
  const configuredType = tpl.inputType || tpl.recipe?.inputType;

  // Fallback synthesis only when a template lacks explicit requiredInputs
  if (cap.isSmartCanvas && (configuredType === 'NONE' || (tpl as any).requiresCustomerIdentity === false)) {
    return [];
  }
  if (isCouple) {
    return [
      {
        id: 'partner_1',
        slotId: 'partner_1',
        label: 'Upload Your Photo',
        type: 'image',
        role: 'CUSTOMER_SOURCE_PHOTO_PERSON_A',
        isRequired: true,
        description: 'आपकी Photo (Person A / Boy)'
      },
      {
        id: 'partner_2',
        slotId: 'partner_2',
        label: optionalPartnerOn ? 'Partner Photo (Optional)' : 'Upload Partner Photo',
        type: 'image',
        role: 'CUSTOMER_SOURCE_PHOTO_PERSON_B',
        isRequired: !optionalPartnerOn,
        description: optionalPartnerOn
          ? 'Upload Partner Photo (Optional). Skip to keep the original partner.'
          : 'Partner की Photo (Person B / Girl)'
      }
    ];
  }

  const effectiveInputType = configuredType || cap.workflowCapability?.defaultInputType;
  if (effectiveInputType === 'NONE') {
    return [];
  }
  if (effectiveInputType === 'VIDEO_ONLY') {
    return [
      {
        id: 'slot_1',
        slotId: 'slot_1',
        label: 'Upload Driving Video',
        type: 'video',
        role: 'CUSTOMER_SOURCE_VIDEO',
        isRequired: true,
        description: 'Clear portrait driving video'
      }
    ];
  }
  if (effectiveInputType === 'IMAGE_OR_VIDEO') {
    return [
      {
        id: 'slot_1',
        slotId: 'slot_1',
        label: 'Upload Face Photo or Video',
        type: 'image',
        role: 'CUSTOMER_SOURCE_PHOTO',
        isRequired: true,
        description: 'Clear front-facing portrait photo'
      }
    ];
  }
  if (
    effectiveInputType === 'IMAGE_ONLY' ||
    tpl.isFaceSwap ||
    tpl.drivingVideoUrl ||
    tpl.recipe?.drivingVideoUrl ||
    tpl.type === 'photo'
  ) {
    return [
      {
        id: 'user_photo',
        slotId: 'user_photo',
        label: 'Upload User Face Photo',
        type: 'image',
        role: 'CUSTOMER_SOURCE_PHOTO',
        isRequired: true,
        description: 'Clear front-facing User Face photo'
      }
    ];
  }
  return [
    {
      id: 'slot_1',
      slotId: 'slot_1',
      label: 'Upload Video',
      type: 'video',
      role: 'CUSTOMER_SOURCE_VIDEO',
      isRequired: true,
      description: 'Clear walking or portrait video'
    }
  ];
}

/**
 * Clarification #1:
 * SmartCanvas templates may become READY after synthetic testing ONLY when they do not require
 * customer identity/photo personalization. Customer-personalized SmartCanvas templates & all AI templates
 * require real-input verification and visual acceptance.
 */
export function requiresCustomerPhotoPersonalization(tpl: Partial<Template> | null | undefined): boolean {
  if (!tpl) return true;
  if (tpl.engine !== 'SMART_TEMPLATE') return true;
  if ((tpl as any).requiresCustomerIdentity === false || tpl.inputType === 'NONE') {
    return false;
  }
  const slots = resolveTemplateInputSlots(tpl);
  if (slots.length === 0) return false;
  return slots.some(
    (s) =>
      s.role === 'CUSTOMER_SOURCE_PHOTO' ||
      s.role === 'CUSTOMER_SOURCE_PHOTO_PERSON_A' ||
      s.role === 'CUSTOMER_SOURCE_PHOTO_PERSON_B' ||
      s.role === 'CUSTOMER_SOURCE_VIDEO'
  );
}

/**
 * Deterministic fingerprint of a template's execution-relevant configuration.
 * Changing prompt, provider, model, workflow, adapter, Couple setting, slots, or references
 * automatically invalidates prior readiness verification for that template alone.
 */
export function computeTemplateConfigFingerprint(tpl: Partial<Template> | null | undefined): string {
  if (!tpl || typeof tpl !== 'object') return '';
  const slots = resolveTemplateInputSlots(tpl).map((s) => ({
    id: s.id,
    slotId: s.slotId,
    role: s.role,
    type: s.type,
    isRequired: s.isRequired
  }));
  const recipe = (tpl.recipe || {}) as Record<string, any>;
  const payload = {
    type: tpl.type || '',
    engine: tpl.engine || '',
    provider: tpl.provider || recipe.provider || '',
    adapter: tpl.adapter || recipe.adapter || '',
    model: tpl.model || recipe.model || '',
    workflow: tpl.workflow || recipe.workflow || '',
    category: tpl.category || '',
    isCouple: isExplicitCoupleTemplate(tpl),
    optionalPartner: isOptionalPartnerTemplate(tpl),
    aspectRatio: tpl.aspectRatio || '',
    resolutionLabel: tpl.resolutionLabel || '',
    durationSeconds: tpl.durationSeconds ?? null,
    inputType: tpl.inputType || recipe.inputType || '',
    requiredInputs: slots,
    referenceImageUrl: tpl.referenceImageUrl || recipe.referenceImageUrl || '',
    sampleResult: tpl.sampleResult || recipe.sampleResult || '',
    sampleAfter: tpl.sampleAfter || recipe.sampleAfter || '',
    sampleBefore: tpl.sampleBefore || recipe.sampleBefore || '',
    drivingVideoUrl: tpl.drivingVideoUrl || recipe.drivingVideoUrl || '',
    recipePrompt: recipe.prompt || '',
    recipeReferenceAssets: Array.isArray(recipe.referenceAssets) ? recipe.referenceAssets : []
  };
  return `fp_${deterministicHexDigest128(stableStringifyForFingerprint(payload))}`;
}

export interface TemplateReadinessResult {
  ready: boolean;
  status: 'READY' | 'DRAFT_INCOMPLETE' | 'INVALID_CONFIG';
  missingFields: string[];
  errors: string[];
  warnings: string[];
  checkedChecks: {
    idAndTitle: boolean;
    typeAndCategory: boolean;
    engineAndProvider: boolean;
    model: boolean;
    promptAndWorkflow: boolean;
    requiredInputs: boolean;
    coverAndPreviewMedia: boolean;
    requiredGenerationAssets: boolean;
  };
}

function isRegistryVideoOnlyWorkflow(workflow: string): boolean {
  const wfUpper = workflow.trim().toUpperCase();
  if (!wfUpper) return false;
  for (const entry of Object.values(MODEL_REGISTRY)) {
    for (const wf of entry.supportedWorkflows) {
      if (wf.workflow.toUpperCase() === wfUpper && !wf.templateTypes.includes('photo')) {
        return true;
      }
    }
  }
  return false;
}

function isRegistryKnownExclusiveWorkflow(workflow: string): boolean {
  const wfUpper = workflow.trim().toUpperCase();
  if (!wfUpper) return false;
  return Object.values(MODEL_REGISTRY).some((entry) =>
    entry.supportedWorkflows.some((wf) => wf.workflow.toUpperCase() === wfUpper)
  );
}

function isNonEmptyMediaRef(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (trimmed.length < 5) return false;
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/api/media/') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:')
  );
}

export function isRealVideoMediaRef(val: unknown): val is string {
  if (!isNonEmptyMediaRef(val)) return false;
  const trimmed = val.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/')) return false;
  if (lower.startsWith('data:video/')) return true;
  if (/\.(jpe?g|png|webp|gif|bmp|svg|avif)(\?|$)/i.test(lower)) return false;
  if (
    (lower.includes('images.unsplash.com/') ||
      lower.includes('images.pexels.com/photos/') ||
      lower.includes('picsum.photos/')) &&
    !/\.(mp4|mov|webm|m3u8)(\?|$)/i.test(lower)
  ) {
    return false;
  }
  return true;
}

/**
 * Deterministic, zero-cost validation of Template Recipe Readiness & Compatibility.
 * Never calls paid AI provider APIs and never mutates input templates.
 */
export function validateTemplateReadiness(
  tpl: Partial<Template> | null | undefined,
  options: { strictPublish?: boolean } = {}
): TemplateReadinessResult {
  const strictPublish = options.strictPublish !== false;
  const missingFields: string[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!tpl || typeof tpl !== 'object') {
    return {
      ready: false,
      status: 'INVALID_CONFIG',
      missingFields: ['template'],
      errors: ['Template payload is missing or invalid.'],
      warnings: [],
      checkedChecks: {
        idAndTitle: false,
        typeAndCategory: false,
        engineAndProvider: false,
        model: false,
        promptAndWorkflow: false,
        requiredInputs: false,
        coverAndPreviewMedia: false,
        requiredGenerationAssets: false
      }
    };
  }

  // 1. Template ID & Title
  const hasId = typeof tpl.id === 'string' && tpl.id.trim().length >= 2;
  const hasTitle = typeof tpl.title === 'string' && tpl.title.trim().length >= 2;
  const idAndTitle = hasId && hasTitle;
  if (!hasId) {
    missingFields.push('id');
    errors.push('Template ID is required.');
  }
  if (!hasTitle) {
    missingFields.push('title');
    errors.push('Template Title is required (minimum 2 characters).');
  }

  // 2. Type & Category
  const hasValidType = tpl.type === 'photo' || tpl.type === 'video';
  const hasCategory = typeof tpl.category === 'string' && tpl.category.trim().length >= 2;
  const typeAndCategory = hasValidType && hasCategory;
  if (!hasValidType) {
    missingFields.push('type');
    errors.push("Template Type must be 'photo' or 'video'.");
  }
  if (!hasCategory) {
    missingFields.push('category');
    errors.push('Template Category is required.');
  }

  // 3. Engine & Provider Compatibility
  const engine = tpl.engine;
  const hasValidEngine = engine === 'AI_GENERATION' || engine === 'SMART_TEMPLATE';
  const rawModelForProv = (tpl.recipe?.model || tpl.model || '').toString().trim();
  const modelEntryForProv = rawModelForProv ? getRegisteredModelEntry(rawModelForProv) : undefined;
  const resolvedProvider = (
    tpl.recipe?.provider ||
    (tpl as any).provider ||
    (engine === 'SMART_TEMPLATE'
      ? 'smart_template'
      : modelEntryForProv?.provider || (tpl.type === 'video' ? 'higgsfield' : 'gemini'))
  )
    .toString()
    .trim()
    .toLowerCase();

  let providerCompatible = true;
  if (!hasValidEngine) {
    missingFields.push('engine');
    errors.push("Engine must be 'AI_GENERATION' or 'SMART_TEMPLATE'.");
    providerCompatible = false;
  } else if (!resolvedProvider) {
    missingFields.push('provider');
    errors.push('Recipe provider is required.');
    providerCompatible = false;
  } else if (engine === 'SMART_TEMPLATE') {
    if (!['smart_template', 'smart_canvas', 'ffmpeg'].includes(resolvedProvider)) {
      errors.push(`SMART_TEMPLATE engine is incompatible with provider '${resolvedProvider}'.`);
      providerCompatible = false;
    }
  } else {
    if (tpl.type === 'photo' && ['google_veo', 'higgsfield', 'smart_template', 'smart_canvas'].includes(resolvedProvider)) {
      errors.push(`Photo template cannot use video/smart provider '${resolvedProvider}'.`);
      providerCompatible = false;
    }
    if (tpl.type === 'video' && resolvedProvider === 'gemini_image') {
      errors.push(`Video template cannot use image-only provider '${resolvedProvider}'.`);
      providerCompatible = false;
    }
  }
  const engineAndProvider = hasValidEngine && Boolean(resolvedProvider) && providerCompatible;

  // 4. Model & Registry Capability Compatibility
  const resolvedModel = (tpl.recipe?.model || tpl.model || '').toString().trim();
  const resolvedWorkflow = (tpl.recipe?.workflow || tpl.workflow || '').toString().trim();
  const explicitAdapter = (tpl.adapter || tpl.recipe?.adapter || '').toString().trim();
  const resolvedCap = resolveTemplateCapability(tpl);
  let modelValid = Boolean(resolvedModel);

  if (!resolvedModel) {
    missingFields.push('model');
    errors.push('Execution model is required.');
  } else {
    const registryEntry = getRegisteredModelEntry(resolvedModel);
    if (engine === 'SMART_TEMPLATE') {
      if (registryEntry && registryEntry.provider !== 'smart_template') {
        errors.push(`SMART_TEMPLATE engine cannot use AI model '${resolvedModel}'.`);
        modelValid = false;
      } else if (!MODEL_REGISTRY[resolvedModel] && !LEGACY_SMART_CANVAS_MODEL_IDS.has(resolvedModel)) {
        warnings.push(`SMART_TEMPLATE uses legacy canvas model '${resolvedModel}'.`);
      }
    } else if (registryEntry) {
      if (tpl.type && !registryEntry.templateTypes.includes(tpl.type)) {
        errors.push(`Model '${resolvedModel}' (${registryEntry.workflow}) is incompatible with ${tpl.type} templates.`);
        modelValid = false;
      }
      const wfUpper = resolvedWorkflow.toUpperCase();
      const matchedWf = registryEntry.supportedWorkflows.find(
        (w) => w.workflow.toUpperCase() === wfUpper || w.workflow.toLowerCase() === resolvedWorkflow.toLowerCase()
      );
      if (resolvedWorkflow) {
        if (matchedWf) {
          if (tpl.type && !matchedWf.templateTypes.includes(tpl.type)) {
            errors.push(`Workflow '${resolvedWorkflow}' on model '${resolvedModel}' is incompatible with ${tpl.type} templates.`);
            modelValid = false;
          }
        } else if (
          !registryEntry.allowCustomStyleWorkflows ||
          isRegistryKnownExclusiveWorkflow(resolvedWorkflow)
        ) {
          errors.push(`Model '${resolvedModel}' (${registryEntry.workflow}) is incompatible with workflow '${resolvedWorkflow}'.`);
          modelValid = false;
        }
      }
      if (explicitAdapter && registryEntry.adapterId && explicitAdapter !== registryEntry.adapterId) {
        errors.push(`Adapter '${explicitAdapter}' is incompatible with model '${resolvedModel}' (expected '${registryEntry.adapterId}').`);
        modelValid = false;
      }
      const providerMismatch =
        resolvedProvider !== registryEntry.provider &&
        !(registryEntry.provider === 'gemini' && ['gemini', 'google_omni', 'google_veo'].includes(resolvedProvider));
      if (providerMismatch) {
        errors.push(`Model '${resolvedModel}' (${registryEntry.provider}) is incompatible with provider '${resolvedProvider}'.`);
        modelValid = false;
      }
      if (registryEntry.isEvaluationOnly) {
        warnings.push(`Model '${resolvedModel}' is marked evaluation-only in MODEL_REGISTRY.`);
      }
      if (registryEntry.endpointVerificationStatus === 'PENDING_QUOTE') {
        warnings.push(`Model '${resolvedModel}' pricing quote status is PENDING_QUOTE.`);
      }
    } else if (
      !strictPublish &&
      resolvedProvider &&
      (tpl.type === 'video' || !['higgsfield', 'google_omni', 'google_veo'].includes(resolvedProvider))
    ) {
      // Preserve legacy/unrecognized Custom Override templates in production without hiding/breaking them
      warnings.push(`Legacy Custom Override model '${resolvedModel}' is not registered in MODEL_REGISTRY; preserving existing execution route.`);
    } else {
      missingFields.push('model');
      errors.push(`Model '${resolvedModel}' is unrecognized or incompatible with template type '${tpl.type}'.`);
      modelValid = false;
    }
  }

  // 5. Recipe Prompt & Workflow
  const resolvedPrompt = (tpl.recipe?.prompt || '').toString().trim();
  const fallbackDescriptionPrompt = (tpl.description || '').toString().trim();
  let promptAndWorkflow = true;
  if (!resolvedWorkflow) {
    missingFields.push('workflow');
    errors.push('Execution workflow identifier is required.');
    promptAndWorkflow = false;
  } else if (tpl.type === 'photo' && isRegistryVideoOnlyWorkflow(resolvedWorkflow)) {
    errors.push(`Photo template cannot use video workflow '${resolvedWorkflow}'.`);
    promptAndWorkflow = false;
  }

  const declaredOp = String(tpl.operation || tpl.recipe?.operation || '').trim().toUpperCase();
  if (declaredOp && declaredOp !== 'SMART_CANVAS') {
    if (tpl.type === 'photo' && ['MOTION_TRANSFER', 'OBJECT_SWAP', 'VIDEO_FACE_REPLACEMENT'].includes(declaredOp)) {
      errors.push(`Photo template cannot declare video operation '${declaredOp}'.`);
      promptAndWorkflow = false;
    } else if (tpl.type === 'video' && ['PHOTO_GENERATION', 'PHOTO_EDIT'].includes(declaredOp)) {
      errors.push(`Video template cannot declare photo operation '${declaredOp}'.`);
      promptAndWorkflow = false;
    }
    if (resolvedModel && engine !== 'SMART_TEMPLATE') {
      const regForOp = getRegisteredModelEntry(resolvedModel);
      if (regForOp) {
        const wfSet = new Set(regForOp.supportedWorkflows.map((w) => w.workflow.toUpperCase()));
        wfSet.add(regForOp.workflow.toUpperCase());
        if (!wfSet.has(declaredOp)) {
          errors.push(`Selected model '${resolvedModel}' is incompatible with operation '${declaredOp}'.`);
          modelValid = false;
        }
      }
    }
  }

  if (engine !== 'SMART_TEMPLATE') {
    if (resolvedPrompt.length < 10) {
      if (strictPublish || fallbackDescriptionPrompt.length < 10 || !hasCategory) {
        missingFields.push('recipe.prompt');
        errors.push('Recipe Prompt is required (minimum 10 characters) for AI generation templates.');
        promptAndWorkflow = false;
      } else {
        warnings.push('No explicit recipe.prompt stored; runtime uses category prompt + template description.');
      }
    }
  }

  // 6. Required Inputs
  const reqInputs = Array.isArray(tpl.requiredInputs)
    ? tpl.requiredInputs
    : Array.isArray(tpl.recipe?.requiredInputs)
    ? tpl.recipe!.requiredInputs!
    : [];
  const allowNoCustomerSlots =
    engine === 'SMART_TEMPLATE' && (tpl.inputType === 'NONE' || (tpl as any).requiresCustomerIdentity === false);
  let requiredInputsValid =
    (allowNoCustomerSlots && reqInputs.length === 0) ||
    (reqInputs.length > 0 &&
      reqInputs.every(
        (slot) =>
          slot &&
          typeof slot.id === 'string' &&
          slot.id.trim().length > 0 &&
          typeof slot.label === 'string' &&
          slot.label.trim().length > 0 &&
          (slot.type === 'image' || slot.type === 'video')
      ));
  const optionalPartnerRequested = Boolean(
    (tpl as any).optionalPartner === true || (tpl.recipe as any)?.optionalPartner === true
  );
  const optionalPartnerSupport = supportsOptionalPartner(tpl);
  if (optionalPartnerRequested) {
    if (!isExplicitCoupleTemplate(tpl)) {
      errors.push('OPTIONAL_PARTNER_UNSUPPORTED: Optional Partner toggle is only valid on Couple templates.');
      requiredInputsValid = false;
    } else if (!optionalPartnerSupport.supported) {
      errors.push(`OPTIONAL_PARTNER_UNSUPPORTED: ${optionalPartnerSupport.reason}`);
      requiredInputsValid = false;
    }
  }

  if (!requiredInputsValid) {
    if (!missingFields.includes('requiredInputs') && !optionalPartnerRequested) {
      missingFields.push('requiredInputs');
    }
    if (errors.length === 0) {
      errors.push('At least one valid required input slot (id, label, image/video type) is required.');
    }
  } else if (isExplicitCoupleTemplate(tpl)) {
    const personASlots = reqInputs.filter(
      (s) =>
        s.id === 'partner_1' ||
        s.id === 'slot_1' ||
        s.role === 'person_a' ||
        s.role === 'CUSTOMER_SOURCE_PHOTO_PERSON_A'
    );
    const personBSlots = reqInputs.filter(
      (s) =>
        s.id === 'partner_2' ||
        s.id === 'slot_2' ||
        s.role === 'person_b' ||
        s.role === 'CUSTOMER_SOURCE_PHOTO_PERSON_B'
    );
    if (personASlots.length !== 1 || personBSlots.length !== 1) {
      missingFields.push('requiredInputs(couple_slots)');
      errors.push('Couple templates require exactly one Person A slot and one Person B slot.');
      requiredInputsValid = false;
    } else if (personASlots[0]?.isRequired === false) {
      missingFields.push('requiredInputs(person_a)');
      errors.push('Couple templates always require Person A photo slot.');
      requiredInputsValid = false;
    } else if (!optionalPartnerRequested && personBSlots[0]?.isRequired === false) {
      missingFields.push('requiredInputs(person_b)');
      errors.push('Mandatory Couple template requires Person B slot to be required when Optional Partner is OFF.');
      requiredInputsValid = false;
    }
  }

  // 7 & 8. Essential Generation Assets + Display Cover/Preview Auto-Reuse (Stage E)
  let requiredGenerationAssets = true;
  let coverAndPreviewMedia = true;

  if (
    (tpl.type === 'photo' && engine !== 'SMART_TEMPLATE') ||
    resolvedCap.requiredAssetRoles.includes('TEMPLATE_AFTER_REFERENCE')
  ) {
    const explicitAfterRef =
      tpl.sampleResult ||
      tpl.sampleAfter ||
      tpl.referenceImageUrl ||
      tpl.recipe?.sampleResult ||
      tpl.recipe?.sampleAfter ||
      tpl.recipe?.referenceImageUrl ||
      tpl.recipe?.referenceAssets?.[0];
    const safeCoverFallback =
      tpl.cover &&
      !isRealVideoMediaRef(tpl.cover) &&
      tpl.cover !== tpl.sampleFaceThumbnail &&
      tpl.cover !== tpl.sampleBefore
        ? tpl.cover
        : undefined;
    const resolvedPhotoRef = explicitAfterRef || safeCoverFallback;
    if (!isNonEmptyMediaRef(resolvedPhotoRef) || isRealVideoMediaRef(resolvedPhotoRef)) {
      missingFields.push('sampleResult/referenceImageUrl');
      errors.push(
        'Photo template requires a dedicated AFTER sample result / reference image (TEMPLATE_AFTER_REFERENCE); Face Thumbnail or BEFORE sample cannot substitute.'
      );
      requiredGenerationAssets = false;
      coverAndPreviewMedia = false;
    }
  } else if (tpl.type === 'video' || resolvedCap.requiredAssetRoles.includes('TEMPLATE_DRIVING_VIDEO')) {
    const needsDrivingVideo =
      resolvedCap.requiredAssetRoles.includes('TEMPLATE_DRIVING_VIDEO') ||
      resolvedWorkflow === 'MOTION_TRANSFER' ||
      resolvedWorkflow === 'VIDEO_FACE_REPLACEMENT' ||
      resolvedWorkflow === 'OBJECT_SWAP' ||
      Boolean(tpl.isFaceSwap) ||
      resolvedProvider === 'higgsfield';
    const rawDriving = tpl.drivingVideoUrl || tpl.recipe?.drivingVideoUrl;

    if (needsDrivingVideo) {
      const hasDriving = isRealVideoMediaRef(rawDriving) || Boolean(tpl.faceSwapSceneId);
      if (!hasDriving) {
        if (isNonEmptyMediaRef(rawDriving)) {
          missingFields.push('drivingVideoUrl(real_video)');
          errors.push('Driving video asset (TEMPLATE_DRIVING_VIDEO) must be a valid MP4/MOV/WEBM video, not a static image.');
        } else {
          missingFields.push('drivingVideoUrl');
          errors.push(`Video workflow '${resolvedWorkflow}' requires a driving/reference video asset (TEMPLATE_DRIVING_VIDEO).`);
        }
        requiredGenerationAssets = false;
      }
      const hasStillPoster =
        (isNonEmptyMediaRef(tpl.coverImage) && !isRealVideoMediaRef(tpl.coverImage)) ||
        (isNonEmptyMediaRef(tpl.posterWebpUrl) && !isRealVideoMediaRef(tpl.posterWebpUrl)) ||
        (isNonEmptyMediaRef(tpl.posterUrl) && !isRealVideoMediaRef(tpl.posterUrl));
      if (!hasStillPoster) {
        warnings.push('No still cover/poster image uploaded; runtime uses auto-generated first-frame poster.');
      }
    } else {
      const hasCover = isNonEmptyMediaRef(tpl.cover) || isNonEmptyMediaRef(tpl.coverImage) || isNonEmptyMediaRef(tpl.coverVideo);
      const hasPreview =
        isNonEmptyMediaRef(tpl.preview) ||
        isNonEmptyMediaRef(tpl.coverVideo) ||
        isNonEmptyMediaRef(tpl.sampleResult) ||
        isNonEmptyMediaRef(tpl.cover);
      if (!hasCover && !hasPreview) {
        missingFields.push('cover/preview');
        errors.push('At least one cover or preview media URL is required for this video workflow.');
        coverAndPreviewMedia = false;
      }
    }
  } else {
    // SMART_TEMPLATE Photo
    const hasDisplayRef =
      isNonEmptyMediaRef(tpl.cover) ||
      isNonEmptyMediaRef(tpl.coverImage) ||
      isNonEmptyMediaRef(tpl.preview) ||
      isNonEmptyMediaRef(tpl.sampleResult) ||
      isNonEmptyMediaRef(tpl.sampleAfter);
    if (!hasDisplayRef) {
      missingFields.push('cover');
      errors.push('Cover/sample image URL is required.');
      coverAndPreviewMedia = false;
    }
  }

  const ready =
    idAndTitle &&
    typeAndCategory &&
    engineAndProvider &&
    modelValid &&
    promptAndWorkflow &&
    requiredInputsValid &&
    coverAndPreviewMedia &&
    requiredGenerationAssets &&
    errors.length === 0;

  const status: TemplateReadinessResult['status'] = ready
    ? 'READY'
    : missingFields.length > 0
    ? 'DRAFT_INCOMPLETE'
    : 'INVALID_CONFIG';

  return {
    ready,
    status,
    missingFields: Array.from(new Set(missingFields)),
    errors,
    warnings,
    checkedChecks: {
      idAndTitle,
      typeAndCategory,
      engineAndProvider,
      model: modelValid,
      promptAndWorkflow,
      requiredInputs: requiredInputsValid,
      coverAndPreviewMedia,
      requiredGenerationAssets
    }
  };
}

/**
 * Validates preset FaceSwap Scene readiness and cascading provider/adapter/model/workflow/resolution compatibility.
 * Rejects static image URLs (such as Unsplash photos) placed inside driving-video slots.
 */
export function validateFaceSwapSceneReadiness(scene: Partial<FaceSwapScene> | null | undefined): {
  ready: boolean;
  missingFields: string[];
  errors: string[];
  recommendedFix?: string;
} {
  const missingFields: string[] = [];
  const errors: string[] = [];

  if (!scene || typeof scene !== 'object') {
    return {
      ready: false,
      missingFields: ['scene'],
      errors: ['Face Swap scene record is missing.'],
      recommendedFix: 'Create or restore the Face Swap scene record.'
    };
  }
  if (!scene.id || !scene.title) {
    missingFields.push('id/title');
    errors.push('Face Swap scene is missing ID or title.');
  }
  if (scene.isActive === false || scene.status === 'draft') {
    errors.push('Selected Face Swap scene is currently in Draft/Inactive state.');
  }
  if (!isNonEmptyMediaRef(scene.sourceVideoPreview)) {
    missingFields.push('sourceVideoPreview');
    errors.push('Face Swap scene is missing its authoritative driving video asset.');
  } else if (!isRealVideoMediaRef(scene.sourceVideoPreview)) {
    missingFields.push('sourceVideoPreview(real_video)');
    errors.push(
      'Face Swap driving video (sourceVideoPreview) is a static image URL instead of a real MP4/MOV/WEBM driving video.'
    );
  }
  if (!scene.creditCost || Number(scene.creditCost) <= 0) {
    missingFields.push('creditCost');
    errors.push('Face Swap scene credit cost must be greater than zero.');
  }

  // Validate cascading Provider -> Adapter -> Model -> Workflow -> Resolution compatibility if configured
  const hasAnyProviderConfig = Boolean(scene.provider || scene.adapter || scene.model || scene.workflow || scene.resolution);
  if (hasAnyProviderConfig) {
    const providerKey = (scene.provider || 'higgsfield').trim().toLowerCase();
    const providerEntry = FACE_SWAP_COMPATIBLE_COMBINATIONS.find((p) => p.provider === providerKey);
    if (!providerEntry) {
      errors.push(`Unsupported FaceSwap provider '${scene.provider}'.`);
    } else {
      const adapterKey = (scene.adapter || providerEntry.adapters[0]?.adapter || '').trim();
      const adapterEntry = providerEntry.adapters.find((a) => a.adapter === adapterKey);
      if (!adapterEntry) {
        errors.push(`Adapter '${adapterKey}' is incompatible with FaceSwap provider '${providerKey}'.`);
      } else {
        const modelKey = resolveCanonicalModelId(scene.model || adapterEntry.models[0]?.model || '');
        const modelEntry = adapterEntry.models.find((m) => m.model === modelKey);
        if (!modelEntry) {
          errors.push(`Model '${scene.model || modelKey}' is incompatible with adapter '${adapterKey}'.`);
        } else {
          if (modelEntry.isEvaluationOnly && scene.isActive !== false) {
            errors.push(`Model '${modelEntry.model}' is evaluation-only and cannot be published as an active customer FaceSwap scene.`);
          }
          if (scene.workflow) {
            const wfOk = modelEntry.workflows.some((w) => w.workflow === scene.workflow);
            if (!wfOk) {
              errors.push(`Workflow '${scene.workflow}' is incompatible with model '${modelEntry.model}'.`);
            }
          }
          if (scene.resolution && !modelEntry.supportedResolutions.includes(scene.resolution)) {
            errors.push(`Resolution '${scene.resolution}' is unsupported by model '${modelEntry.model}'.`);
          }
        }
      }
    }
  }

  let recommendedFix: string | undefined;
  if (errors.length > 0) {
    if (missingFields.includes('sourceVideoPreview(real_video)') || missingFields.includes('sourceVideoPreview')) {
      recommendedFix = 'Edit Scene and upload a real MP4/MOV/WEBM driving video (never a static image URL).';
    } else if (scene.isActive === false || scene.status === 'draft') {
      recommendedFix = 'Publish and activate the scene in Face Swap Scenes tab when assets are ready.';
    } else {
      recommendedFix = 'Edit Scene and fix provider, adapter, model, workflow, resolution, or creditCost.';
    }
  }

  return {
    ready: errors.length === 0,
    missingFields,
    errors,
    recommendedFix
  };
}

export interface NormalizedFaceSwapSceneAdminInfo {
  adminDisplayStatus: 'READY' | 'NOT READY';
  ready: boolean;
  isCustomerAvailable: boolean;
  subReason: string;
  recommendedFix?: string;
  checks: {
    configuration: boolean;
    adapterAndModel: boolean;
    workflowAndModalities: boolean;
    drivingVideoAsset: boolean;
    pricingAndCredits: boolean;
  };
  missingFields: string[];
  errors: string[];
}

/**
 * Normalizes any FaceSwap scene into the clean two-state Admin Display model:
 * READY vs NOT READY.
 * Never marks a valid active scene NOT READY merely because an individual paid test was not run.
 */
export function normalizeFaceSwapSceneAdminStatus(
  scene: Partial<FaceSwapScene> | null | undefined
): NormalizedFaceSwapSceneAdminInfo {
  const check = validateFaceSwapSceneReadiness(scene);
  const drivingVideoAsset = Boolean(scene && isRealVideoMediaRef(scene.sourceVideoPreview));
  const pricingAndCredits = Boolean(scene && scene.creditCost && Number(scene.creditCost) > 0);
  const hasRoutingError = check.errors.some(
    (e) =>
      e.includes('provider') ||
      e.includes('Adapter') ||
      e.includes('Model') ||
      e.includes('Workflow') ||
      e.includes('Resolution')
  );
  const isDraftOrPaused = Boolean(!scene || scene.isActive === false || scene.status === 'draft');
  const isFailedTest = Boolean(scene?.lastTestResult === 'FAILED' && scene?.lastTestError);

  if (!check.ready || isDraftOrPaused) {
    return {
      adminDisplayStatus: 'NOT READY',
      ready: false,
      isCustomerAvailable: false,
      subReason: check.errors[0] || 'Scene is in Draft/Inactive state or missing valid video assets.',
      recommendedFix: check.recommendedFix || 'Edit Scene and resolve missing assets or configuration.',
      checks: {
        configuration: Boolean(scene?.id && scene?.title && !isDraftOrPaused),
        adapterAndModel: !hasRoutingError,
        workflowAndModalities: !hasRoutingError,
        drivingVideoAsset,
        pricingAndCredits
      },
      missingFields: check.missingFields,
      errors: check.errors
    };
  }

  if (isFailedTest) {
    return {
      adminDisplayStatus: 'NOT READY',
      ready: false,
      isCustomerAvailable: false,
      subReason: scene?.lastTestError || 'Last Admin verification test failed.',
      recommendedFix: 'Inspect failure details and re-run 0-credit 480p 4s Admin test.',
      checks: {
        configuration: true,
        adapterAndModel: true,
        workflowAndModalities: true,
        drivingVideoAsset,
        pricingAndCredits
      },
      missingFields: [],
      errors: [scene?.lastTestError || 'Last Admin test failed']
    };
  }

  return {
    adminDisplayStatus: 'READY',
    ready: true,
    isCustomerAvailable: true,
    subReason:
      scene?.lastTestResult === 'PASSED'
        ? `Verified live 480p 4s Admin test${scene.lastVerifiedAt ? ` (${new Date(scene.lastVerifiedAt).toLocaleDateString()})` : ''}`
        : 'Technically Valid · Live Active (Provider-level representative test mode)',
    checks: {
      configuration: true,
      adapterAndModel: true,
      workflowAndModalities: true,
      drivingVideoAsset: true,
      pricingAndCredits: true
    },
    missingFields: [],
    errors: []
  };
}

export type CanonicalTemplateReadinessStatus =
  | 'READY'
  | 'TEST_REQUIRED'
  | 'NEEDS_SETUP'
  | 'FAILED'
  | 'PAUSED';

export interface NormalizedTemplateReadinessInfo {
  status: CanonicalTemplateReadinessStatus;
  label: string;
  adminDisplayStatus: 'READY' | 'NOT READY';
  adminDisplayLabel: 'READY' | 'NOT READY';
  adminSubNote: string;
  reason: string;
  lastVerifiedAt?: string;
  lastTestResult: 'PASSED' | 'FAILED' | 'UNTESTED' | 'SMOKE_PASSED' | 'AWAITING_VISUAL_ACCEPTANCE';
  lastTestError?: string;
  lastTestInputMode?: 'real_input' | 'synthetic_smoke';
  visualAcceptanceStatus?: 'NOT_REQUIRED' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  configFingerprint?: string;
  isCustomerGeneratable: boolean;
  legacyOperational?: boolean;
  recommendedFix?: string;
}

/**
 * Normalizes any template (legacy, newly created, paused, edited, failed, or verified)
 * into clean customer availability & two-state Admin Display ('READY' | 'NOT READY'):
 * - Published & active templates whose technical config/adapter/model/workflow/slots/assets/pricing pass
 *   are ALWAYS available to customers (never blocked merely because no individual paid test ran)
 *   and ALWAYS display `READY` in Admin Gallery.
 * - Only real technical faults, explicit test failures, or Admin-paused templates show `NOT READY`
 *   with exact root cause and fix.
 */
export function normalizeTemplateReadinessStatus(
  tpl: Partial<Template> | null | undefined
): NormalizedTemplateReadinessInfo {
  const staticCheck = validateTemplateReadiness(tpl, { strictPublish: false });
  const currentFingerprint = tpl ? computeTemplateConfigFingerprint(tpl) : undefined;
  if (!tpl || !staticCheck.ready || tpl.readinessStatus === 'DRAFT_INCOMPLETE' || tpl.readinessStatus === 'INVALID_CONFIG' || tpl.readinessStatus === 'NEEDS_SETUP') {
    const reason =
      tpl?.readinessReason ||
      staticCheck.errors[0] ||
      (staticCheck.missingFields.length > 0
        ? `Missing: ${staticCheck.missingFields.join(', ')}`
        : 'Incomplete or invalid template configuration.');
    return {
      status: 'NEEDS_SETUP',
      label: 'NEEDS SETUP',
      adminDisplayStatus: 'NOT READY',
      adminDisplayLabel: 'NOT READY',
      adminSubNote: 'Incomplete or invalid technical configuration',
      reason,
      lastVerifiedAt: tpl?.lastVerifiedAt,
      lastTestResult: tpl?.lastTestResult || 'UNTESTED',
      lastTestError: tpl?.lastTestError,
      lastTestInputMode: tpl?.lastTestInputMode,
      visualAcceptanceStatus: tpl?.visualAcceptanceStatus,
      configFingerprint: currentFingerprint,
      isCustomerGeneratable: false,
      legacyOperational: false,
      recommendedFix: staticCheck.missingFields.length > 0
        ? `Edit template and fill missing items: ${staticCheck.missingFields.join(', ')}.`
        : 'Open Edit Template and fix invalid provider, model, slot, or media configuration.'
    };
  }

  if (tpl.isActive === false || tpl.readinessStatus === 'PAUSED') {
    return {
      status: 'PAUSED',
      label: 'PAUSED',
      adminDisplayStatus: 'NOT READY',
      adminDisplayLabel: 'NOT READY',
      adminSubNote: 'Paused by Admin (unpublished)',
      reason: tpl.readinessReason || 'Paused by Admin (hidden from customer generation).',
      lastVerifiedAt: tpl.lastVerifiedAt,
      lastTestResult: tpl.lastTestResult || 'UNTESTED',
      lastTestError: tpl.lastTestError,
      lastTestInputMode: tpl.lastTestInputMode,
      visualAcceptanceStatus: tpl.visualAcceptanceStatus,
      configFingerprint: currentFingerprint,
      isCustomerGeneratable: false,
      legacyOperational: false,
      recommendedFix: 'Click the Eye icon to activate this template when ready for customers.'
    };
  }

  if (tpl.readinessStatus === 'FAILED' || tpl.lastTestResult === 'FAILED') {
    const errText = tpl.lastTestError || tpl.readinessReason || 'Last Admin verification test failed.';
    return {
      status: 'FAILED',
      label: 'FAILED',
      adminDisplayStatus: 'NOT READY',
      adminDisplayLabel: 'NOT READY',
      adminSubNote: 'Verification test failed — fix required',
      reason: errText,
      lastVerifiedAt: tpl.lastVerifiedAt,
      lastTestResult: 'FAILED',
      lastTestError: errText,
      lastTestInputMode: tpl.lastTestInputMode,
      visualAcceptanceStatus: tpl.visualAcceptanceStatus,
      configFingerprint: currentFingerprint,
      isCustomerGeneratable: false,
      legacyOperational: false,
      recommendedFix: errText.toLowerCase().includes('api_key') || errText.toLowerCase().includes('gemini_api_key') || errText.toLowerCase().includes('higgsfield')
        ? 'Check provider API key/billing secret on Cloud Run, then re-run Test.'
        : errText.toLowerCase().includes('rejected') || errText.toLowerCase().includes('visual')
        ? 'Review template prompt/AFTER reference, edit if needed, and re-run Real Test.'
        : 'Review failure reason, verify reference/slots in Edit, and re-run Smoke or Real Test.'
    };
  }

  const fingerprintMismatch = Boolean(
    tpl.verifiedConfigFingerprint &&
      currentFingerprint &&
      tpl.verifiedConfigFingerprint !== currentFingerprint
  );

  const awaitingVisual =
    tpl.lastTestResult === 'AWAITING_VISUAL_ACCEPTANCE' ||
    tpl.visualAcceptanceStatus === 'PENDING_REVIEW';
  const smokeOnlyPassed = tpl.lastTestResult === 'SMOKE_PASSED';
  const requiresRealAndVisual = requiresCustomerPhotoPersonalization(tpl);
  const blockedBySmokeOnPersonalized =
    requiresRealAndVisual && tpl.lastTestInputMode === 'synthetic_smoke';
  const blockedByPendingVisual =
    requiresRealAndVisual &&
    (awaitingVisual || tpl.visualAcceptanceStatus === 'REJECTED');

  const isVerifiedPassed =
    !fingerprintMismatch &&
    !smokeOnlyPassed &&
    !blockedBySmokeOnPersonalized &&
    !blockedByPendingVisual &&
    tpl.readinessStatus === 'READY' &&
    tpl.lastTestResult === 'PASSED' &&
    Boolean(tpl.lastVerifiedAt);

  if (isVerifiedPassed) {
    return {
      status: 'READY',
      label: 'READY',
      adminDisplayStatus: 'READY',
      adminDisplayLabel: 'READY',
      adminSubNote:
        tpl.visualAcceptanceStatus === 'APPROVED'
          ? 'Verified end-to-end with visual quality approval'
          : 'Verified end-to-end',
      reason:
        tpl.visualAcceptanceStatus === 'APPROVED'
          ? 'Verified end-to-end with real inputs and Admin visual quality acceptance.'
          : 'Verified via Admin end-to-end test.',
      lastVerifiedAt: tpl.lastVerifiedAt,
      lastTestResult: 'PASSED',
      lastTestError: tpl.lastTestError,
      lastTestInputMode: tpl.lastTestInputMode,
      visualAcceptanceStatus: tpl.visualAcceptanceStatus,
      configFingerprint: currentFingerprint,
      isCustomerGeneratable: true,
      legacyOperational: false
    };
  }

  // Couple Video strict readiness gate: Higgsfield Genjutsu Light has no structured per-subject binding,
  // so Couple Video MUST stay NOT READY & blocked for customers until real-input Admin visual approval passes.
  if (isCoupleVideoTemplate(tpl) && !isCoupleVideoVisuallyApproved(tpl, currentFingerprint)) {
    const coupleReason = fingerprintMismatch
      ? 'Couple Video config changed after approval — real-input visual acceptance across scene cuts is required again before customers can use it.'
      : awaitingVisual
      ? 'Couple Video real-input test completed — awaiting Admin visual acceptance (verify Person A/B identity separation across cuts).'
      : tpl.visualAcceptanceStatus === 'REJECTED'
      ? 'Couple Video visual acceptance was rejected — keep disabled until a real two-person test passes.'
      : 'Couple Video requires a real-input two-person Admin test and visual acceptance (APPROVED) before going live for customers.';
    return {
      status: 'TEST_REQUIRED',
      label: 'NOT READY',
      adminDisplayStatus: 'NOT READY',
      adminDisplayLabel: 'NOT READY',
      adminSubNote: 'Couple Video requires approved real-input visual acceptance',
      reason: coupleReason,
      lastVerifiedAt: tpl.lastVerifiedAt,
      lastTestResult: fingerprintMismatch ? 'UNTESTED' : (tpl.lastTestResult || 'UNTESTED'),
      lastTestError: tpl.lastTestError,
      lastTestInputMode: tpl.lastTestInputMode,
      visualAcceptanceStatus: tpl.visualAcceptanceStatus || 'PENDING_REVIEW',
      configFingerprint: currentFingerprint,
      isCustomerGeneratable: false,
      legacyOperational: false,
      recommendedFix:
        'Run a real 2-person test (lastTestInputMode=real_input), confirm Person A/B stay separate across scene cuts, then Approve Visual Quality.'
    };
  }

  const resolvedReason = fingerprintMismatch
    ? 'Technically valid and live for customers (config updated since last optional representative test).'
    : awaitingVisual
    ? 'Technical test passed — optionally review output & click Approve Visual Quality.'
    : smokeOnlyPassed || blockedBySmokeOnPersonalized
    ? 'Technically valid & live for customers (smoke check passed; optional real test available).'
    : 'Published active template (all technical checks passed; live for customers without per-template paid test).';

  const recommendedFix = fingerprintMismatch
    ? requiresRealAndVisual
      ? 'Optional: Open Real Test to verify updated recipe visually.'
      : 'Optional: Click Smoke Test to refresh SmartCanvas verification stamp.'
    : awaitingVisual
    ? 'Optional: Inspect generated preview and click Approve Visual Quality.'
    : smokeOnlyPassed || blockedBySmokeOnPersonalized
    ? 'Optional: Run Real Test with customer-style sample photo(s) if you want visual sign-off.'
    : requiresRealAndVisual
    ? 'Optional: Run Real Test (0 cr) anytime to spot-check visual output.'
    : 'Optional: Click Smoke Test (0 cr) anytime.';

  return {
    status: 'TEST_REQUIRED',
    label: 'READY',
    adminDisplayStatus: 'READY',
    adminDisplayLabel: 'READY',
    adminSubNote: 'Technically Valid · Live Active (Representative Verification Mode)',
    reason: resolvedReason,
    lastVerifiedAt: tpl.lastVerifiedAt,
    lastTestResult: fingerprintMismatch ? 'UNTESTED' : (tpl.lastTestResult || 'UNTESTED'),
    lastTestError: tpl.lastTestError,
    lastTestInputMode: tpl.lastTestInputMode,
    visualAcceptanceStatus: tpl.visualAcceptanceStatus,
    configFingerprint: currentFingerprint,
    // CRITICAL BUSINESS RULE: Never block published, active, technically valid templates from customers!
    isCustomerGeneratable: true,
    legacyOperational: true,
    recommendedFix
  };
}

/**
 * Checks whether an Admin template edit changed execution recipe/provider/model/slots/Couple/assets
 * requiring re-verification (resetting readinessStatus to TEST_REQUIRED for that template alone).
 */
export function didTemplateExecutionRecipeChange(
  existing: Partial<Template>,
  updates: Partial<Template>
): boolean {
  const scalarKeys: string[] = [
    'type',
    'engine',
    'provider',
    'adapter',
    'model',
    'workflow',
    'category',
    'isCouple',
    'optionalPartner',
    'aspectRatio',
    'resolutionLabel',
    'durationSeconds',
    'cover',
    'coverImage',
    'coverVideo',
    'preview',
    'sampleResult',
    'sampleAfter',
    'sampleBefore',
    'referenceImageUrl',
    'drivingVideoUrl',
    'inputType',
    'routingMode',
    'operation'
  ];

  for (const key of scalarKeys) {
    if ((updates as any)[key] !== undefined && (updates as any)[key] !== (existing as any)[key]) {
      return true;
    }
  }

  if (updates.requiredInputs !== undefined) {
    if (JSON.stringify(updates.requiredInputs) !== JSON.stringify(existing.requiredInputs || [])) {
      return true;
    }
  }

  if (updates.recipe !== undefined) {
    const prevRecipe: Record<string, any> = (existing.recipe || {}) as Record<string, any>;
    const nextRecipe: Record<string, any> = (updates.recipe || {}) as Record<string, any>;
    const recipeKeys = [
      'provider',
      'adapter',
      'model',
      'engine',
      'prompt',
      'workflow',
      'drivingVideoUrl',
      'referenceImageUrl',
      'sampleResult',
      'sampleBefore'
    ];
    for (const rk of recipeKeys) {
      if (nextRecipe[rk] !== undefined && nextRecipe[rk] !== prevRecipe[rk]) {
        return true;
      }
    }
    if (
      nextRecipe.referenceAssets !== undefined &&
      JSON.stringify(nextRecipe.referenceAssets) !== JSON.stringify(prevRecipe.referenceAssets || [])
    ) {
      return true;
    }
    if (
      nextRecipe.requiredInputs !== undefined &&
      JSON.stringify(nextRecipe.requiredInputs) !== JSON.stringify(prevRecipe.requiredInputs || [])
    ) {
      return true;
    }
  }

  const mergedCandidate: Partial<Template> = {
    ...existing,
    ...updates,
    recipe: updates.recipe !== undefined ? { ...(existing.recipe || {}), ...(updates.recipe || {}) } : existing.recipe
  };
  return computeTemplateConfigFingerprint(existing) !== computeTemplateConfigFingerprint(mergedCandidate);
}

export interface IterativeChangeCapability {
  supported: boolean;
  mode: IterativeEditMode;
  editKind: IterativeEditKind;
  reason?: string;
}

/**
 * Determines universally across SmartCanvas, Photo AI, Google Omni/Veo, and Higgsfield Motion Transfer
 * via the central MODEL_REGISTRY capability resolver whether iterative "Make More Changes" is supported.
 * Never returns supported solely from `tpl.type === 'video'`.
 */
export function supportsIterativeChanges(
  tpl: Partial<Template> | null | undefined
): IterativeChangeCapability {
  if (!tpl) {
    return {
      supported: false,
      mode: 'unsupported',
      editKind: 'none',
      reason: 'Template metadata unavailable.'
    };
  }

  const cap = resolveTemplateCapability(tpl);
  const inputType = tpl.inputType || tpl.recipe?.inputType;
  const isNonPersonalized =
    inputType === 'NONE' || (tpl as any).requiresCustomerIdentity === false;
  const hasExplicitEmptySmartInputs =
    cap.isSmartCanvas &&
    Array.isArray(tpl.requiredInputs) &&
    tpl.requiredInputs.length === 0 &&
    !inputType;

  if (cap.isSmartCanvas && (isNonPersonalized || hasExplicitEmptySmartInputs)) {
    return {
      supported: false,
      mode: 'unsupported',
      editKind: 'none',
      reason: 'Non-personalized static SmartCanvas frames do not support custom iterative edits.'
    };
  }

  if (cap.iterativeEditMode === 'unsupported' || cap.iterativeEditKind === 'none') {
    return {
      supported: false,
      mode: 'unsupported',
      editKind: 'none',
      reason: cap.isSmartCanvas
        ? `SmartCanvas provider '${cap.provider}' / adapter '${cap.adapter}' does not support iterative edits.`
        : tpl.type === 'video'
        ? `Video workflow '${cap.workflow || 'UNSET'}' under provider '${cap.provider}' / adapter '${cap.adapter}' does not support Make More Changes.`
        : `Configured adapter '${cap.adapter}' and workflow '${cap.workflow || 'UNSET'}' do not support iterative post-result changes.`
    };
  }

  return {
    supported: true,
    mode: cap.iterativeEditMode,
    editKind: cap.iterativeEditKind
  };
}

export interface IterativeEditQuoteResult {
  valid: boolean;
  credits: number | null;
  source: 'authoritative_template_quote' | 'template_credit_cost' | 'previous_generation_cost' | 'unavailable';
  reason?: string;
}

/**
 * Resolves the authoritative credit cost for Make More Changes without inventing an arbitrary fallback.
 * Checks authoritative template quote first, then valid configured template creditCost or previous generation creditCost.
 */
export function resolveIterativeEditQuote(params: {
  template?: Partial<Template> | null;
  previousGeneration?: Partial<Generation> | null;
  liveFxStatus?: FxRateStatus | null;
}): IterativeEditQuoteResult {
  const tpl = params.template;
  const prev = params.previousGeneration;

  if (tpl) {
    const isSmart = Boolean(
      (tpl as any).isSmartTemplate ||
        (tpl as any).smartMode ||
        (tpl as any).source === 'smart' ||
        tpl.engine === 'SMART_TEMPLATE'
    );
    const modelId = resolveCanonicalModelId(tpl.model || prev?.model) || tpl.model || prev?.model || '';
    const modelEntry = modelId ? getRegisteredModelEntry(modelId) : undefined;
    const rawRes = (prev?.resolution || tpl.resolutionLabel || '').toLowerCase();
    const validRes =
      rawRes === '480p' || rawRes === '720p' || rawRes === '1080p'
        ? (rawRes as '480p' | '720p' | '1080p')
        : modelEntry?.appDefaultResolution;
    const durationSec = prev?.durationSeconds || tpl.durationSeconds || modelEntry?.appDefaultDurationSeconds;

    const quote = calculateCustomerTemplateQuote({
      modelId,
      type: tpl.type || prev?.templateType || 'photo',
      resolution: validRes,
      durationSeconds: durationSec,
      sourceVideoDurationSeconds:
        modelEntry?.provider === 'higgsfield' || modelId.startsWith('hf_')
          ? Math.min(15, durationSec || 4)
          : undefined,
      engine: tpl.engine,
      creditCost: tpl.creditCost,
      providerCostUsd: tpl.providerCostUsd,
      fxRateOverride: params.liveFxStatus?.isFresh && params.liveFxStatus.rate ? params.liveFxStatus.rate : undefined
    });

    if (quote.status === 'EVALUATION_ONLY' || quote.status === 'UNSUPPORTED') {
      return {
        valid: false,
        credits: null,
        source: 'unavailable',
        reason: quote.reason || 'This template configuration does not have an active customer edit quote.'
      };
    }

    if (quote.status === 'QUOTED' && Number.isFinite(quote.credits) && quote.credits > 0) {
      return {
        valid: true,
        credits: quote.credits,
        source: 'authoritative_template_quote'
      };
    }

    if (!isSmart && params.liveFxStatus !== undefined && params.liveFxStatus !== null && !params.liveFxStatus.isFresh) {
      return {
        valid: false,
        credits: null,
        source: 'unavailable',
        reason: 'Live pricing quote is refreshing. Please wait a moment before submitting.'
      };
    }

    if (typeof tpl.creditCost === 'number' && Number.isFinite(tpl.creditCost) && tpl.creditCost > 0) {
      return {
        valid: true,
        credits: tpl.creditCost,
        source: 'template_credit_cost'
      };
    }
  }

  if (typeof prev?.creditCost === 'number' && Number.isFinite(prev.creditCost) && prev.creditCost > 0) {
    return {
      valid: true,
      credits: prev.creditCost,
      source: 'previous_generation_cost'
    };
  }

  return {
    valid: false,
    credits: null,
    source: 'unavailable',
    reason: 'Authoritative credit quote is unavailable for this generation. Edit cannot proceed until pricing loads.'
  };
}

export interface BilingualCustomizationChip {
  id: string;
  labelEn: string;
  labelHi: string;
  promptDirective: string;
}

/**
 * Identifies via central capability resolution whether a template routes through SmartCanvas
 * SVG/FFmpeg frame rendering (where customPrompt is rendered as frame caption/text).
 */
export function isSmartCanvasCustomization(tpl: Partial<Template> | null | undefined): boolean {
  if (!tpl) return false;
  return resolveTemplateCapability(tpl).isSmartCanvas;
}

const SMART_CANVAS_CAPTION_CHIPS_BY_WORKFLOW: Record<string, BilingualCustomizationChip[]> = {
  'retro-polaroid-warm': [
    {
      id: 'smart_polaroid_analog',
      labelEn: 'Analog Memories',
      labelHi: 'एनालॉग यादें',
      promptDirective: 'ANALOG MEMORIES · 35MM'
    },
    {
      id: 'smart_polaroid_golden',
      labelEn: 'Golden Days',
      labelHi: 'सुनहरे पल',
      promptDirective: 'GOLDEN DAYS · KODAK FRAME'
    },
    {
      id: 'smart_polaroid_weekend',
      labelEn: 'Weekend Escape',
      labelHi: 'वीकेंड सफर',
      promptDirective: 'WEEKEND ESCAPE · FOREVER'
    },
    {
      id: 'smart_polaroid_love',
      labelEn: 'With Love & Light',
      labelHi: 'प्यार और रोशनी के साथ',
      promptDirective: 'MADE WITH LOVE · 2026'
    }
  ],
  'story-clean-minimal': [
    {
      id: 'smart_story_quiet',
      labelEn: 'Quiet Mornings',
      labelHi: 'शांत सुबह',
      promptDirective: 'Quiet mornings, timeless frame.'
    },
    {
      id: 'smart_story_elegance',
      labelEn: 'Pure Elegance',
      labelHi: 'सादा सौंदर्य',
      promptDirective: 'Pure elegance in every moment.'
    },
    {
      id: 'smart_story_gratitude',
      labelEn: 'Grateful Heart',
      labelHi: 'आभारी मन',
      promptDirective: 'Grateful heart, peaceful mind.'
    },
    {
      id: 'smart_story_less_more',
      labelEn: 'Less is More',
      labelHi: 'कम में भी खास',
      promptDirective: 'Less noise, more beauty.'
    }
  ],
  'dark-academia-mood': [
    {
      id: 'smart_academia_chronicle',
      labelEn: 'Timeless Chronicle',
      labelHi: 'अमर कहानी',
      promptDirective: 'EX LIBRIS · TIMELESS CHRONICLE'
    },
    {
      id: 'smart_academia_wisdom',
      labelEn: 'Chapter of Wisdom',
      labelHi: 'ज्ञान का अध्याय',
      promptDirective: 'CHAPTER IV · QUIET WISDOM'
    },
    {
      id: 'smart_academia_archive',
      labelEn: 'Classic Archive',
      labelHi: 'क्लासिक संग्रह',
      promptDirective: 'ARCHIVE OF GOLDEN THOUGHTS'
    },
    {
      id: 'smart_academia_autumn',
      labelEn: 'Autumn Reflections',
      labelHi: 'शरद यादें',
      promptDirective: 'AUTUMN INK · TIMELESS SOUL'
    }
  ],
  'bali-jungle-glow': [
    {
      id: 'smart_bali_golden',
      labelEn: 'Tropical Golden Hour',
      labelHi: 'सुनहरा उष्णकटिबंधीय पल',
      promptDirective: 'UBUD GOLDEN HOUR · SANCTUARY'
    },
    {
      id: 'smart_bali_calm',
      labelEn: 'Island Serenity',
      labelHi: 'द्वीप की शांति',
      promptDirective: 'ISLAND CALM · SUNLIT BREEZE'
    },
    {
      id: 'smart_bali_escape',
      labelEn: 'Nature Escape',
      labelHi: 'प्रकृति का सुकून',
      promptDirective: 'TROPICAL ESCAPE · PURE JOY'
    },
    {
      id: 'smart_bali_palm',
      labelEn: 'Palm Sunset Glow',
      labelHi: 'ताड़ और सूर्यास्त की चमक',
      promptDirective: 'PALM HORIZON · GOLDEN GLOW'
    }
  ],
  'film-strip-carousel': [
    {
      id: 'smart_film_contact',
      labelEn: '35mm Contact Roll',
      labelHi: '35mm कॉन्टैक्ट रोल',
      promptDirective: '35MM CONTACT ROLL · STUDIO'
    },
    {
      id: 'smart_film_cinema',
      labelEn: 'Cinema Frames',
      labelHi: 'सिनेमा फ्रेम्स',
      promptDirective: 'CINEMA FRAMES · ARCHIVE'
    },
    {
      id: 'smart_film_reel',
      labelEn: 'Moments on Reel',
      labelHi: 'रील की यादें',
      promptDirective: 'MOMENTS CAPTURED ON REEL'
    },
    {
      id: 'smart_film_director',
      labelEn: 'Director Cut',
      labelHi: 'डायरेक्टर कट',
      promptDirective: 'DIRECTOR CUT · CLASSIC FILM'
    }
  ],
  'good-morning-frame': [
    {
      id: 'smart_gm_radiant',
      labelEn: 'Radiant Morning',
      labelHi: 'शुभ प्रभात संदेश',
      promptDirective: 'Good Morning · Have a Radiant Day'
    },
    {
      id: 'smart_gm_blessed',
      labelEn: 'Blessed & Fresh',
      labelHi: 'ताज़गी और आशीर्वाद',
      promptDirective: 'Suprabhat · Peace & Joy Always'
    },
    {
      id: 'smart_gm_sunshine',
      labelEn: 'New Day Sunshine',
      labelHi: 'नए दिन की धूप',
      promptDirective: 'Fresh Morning · Bright Beginnings'
    },
    {
      id: 'smart_gm_wishes',
      labelEn: 'Warm Wishes',
      labelHi: 'हार्दिक शुभकामनाएं',
      promptDirective: 'Sending Warm Wishes Today'
    }
  ],
  'synthwave-grid-animation': [
    {
      id: 'smart_synth_horizon',
      labelEn: 'Neon Horizon',
      labelHi: 'नियॉन क्षितिज',
      promptDirective: 'NEON HORIZON · NIGHT DRIVE'
    },
    {
      id: 'smart_synth_retro',
      labelEn: 'Retro 1984 Vibe',
      labelHi: 'रेट्रो 1984 वाइब',
      promptDirective: 'SYNTHWAVE 1984 · ELECTRIC'
    },
    {
      id: 'smart_synth_dreams',
      labelEn: 'Cyber Dreams',
      labelHi: 'साइबर ड्रीम्स',
      promptDirective: 'CYBER DREAMS · FUTURE GLOW'
    },
    {
      id: 'smart_synth_pulse',
      labelEn: 'Midnight Pulse',
      labelHi: 'मिडनाइट पल्स',
      promptDirective: 'MIDNIGHT PULSE · V2 EDITION'
    }
  ]
};

SMART_CANVAS_CAPTION_CHIPS_BY_WORKFLOW['cyber-synthwave-horizon'] =
  SMART_CANVAS_CAPTION_CHIPS_BY_WORKFLOW['synthwave-grid-animation'];

const SMART_CANVAS_CAPTION_FALLBACK_CHIPS: BilingualCustomizationChip[] = [
  {
    id: 'smart_caption_studio',
    labelEn: 'Timeless Studio Note',
    labelHi: 'स्टूडियो कैप्शन',
    promptDirective: 'TIMELESS STUDIO MEMORIES'
  },
  {
    id: 'smart_caption_moments',
    labelEn: 'Special Moments',
    labelHi: 'खास पल',
    promptDirective: 'SPECIAL MOMENTS · 2026'
  },
  {
    id: 'smart_caption_joy',
    labelEn: 'Warm Wishes',
    labelHi: 'शुभकामनाएं',
    promptDirective: 'MADE WITH JOY & STYLE'
  },
  {
    id: 'smart_caption_celebrate',
    labelEn: 'Golden Celebration',
    labelHi: 'सुनहरा जश्न',
    promptDirective: 'GOLDEN MOMENTS FOREVER'
  }
];

/**
 * Generates universal, engine/adapter-aware bilingual (English + Hindi) customization chips
 * for both pre-generation ("Customize Your Result") and post-result ("Make More Changes").
 * - SmartCanvas returns ONLY workflow-matched literal caption/text chips (with a safe caption-only
 *   fallback for unknown/future SmartCanvas workflows) and never exposes unsupported visual-edit chips.
 * - Gemini Photo & supported Video adapters preserve their existing visual/instruction customization chips.
 * Zero chips are auto-selected by default so pure template fidelity holds unless chosen.
 */
export function getBilingualCustomizationChips(
  tpl: Partial<Template> | null | undefined,
  context: 'pre_gen' | 'post_edit' = 'pre_gen'
): BilingualCustomizationChip[] {
  const cap = resolveTemplateCapability(tpl);
  const custMode: CustomizationCapabilityMode = cap.customizationMode;

  if (cap.isSmartCanvas || custMode === 'caption_only') {
    const smartWf = String(tpl?.workflow || tpl?.recipe?.workflow || '').trim().toLowerCase();
    const matched = SMART_CANVAS_CAPTION_CHIPS_BY_WORKFLOW[smartWf];
    return matched ? [...matched] : [...SMART_CANVAS_CAPTION_FALLBACK_CHIPS];
  }

  if (custMode === 'none' && cap.workflowCapability?.customizationMode === 'none') {
    return [];
  }

  const category = String(tpl?.category || '').toLowerCase();
  const desc = `${tpl?.title || ''} ${tpl?.description || ''} ${tpl?.workflow || ''}`.toLowerCase();
  const isCouple = isExplicitCoupleTemplate(tpl);
  const isVideo = tpl?.type === 'video';
  const chips: BilingualCustomizationChip[] = [];

  const mentionsEyewear =
    desc.includes('sunglass') ||
    desc.includes('eyewear') ||
    desc.includes('glasses') ||
    desc.includes('swag') ||
    category.includes('swag') ||
    category.includes('luxury') ||
    category.includes('fashion') ||
    category.includes('retro') ||
    category.includes('trending');

  if (context === 'post_edit') {
    chips.push({
      id: 'keep_unchanged',
      labelEn: 'Keep everything else unchanged',
      labelHi: 'बाकी सब वैसा ही रखें',
      promptDirective: 'Keep everything else unchanged (pose, face, lighting, and background)'
    });
  }

  if (mentionsEyewear || !isVideo) {
    chips.push({
      id: 'remove_sunglasses',
      labelEn: 'Remove sunglasses',
      labelHi: 'चश्मा हटाएं',
      promptDirective: 'Remove sunglasses and show customer natural eyes clearly'
    });
  }

  if (!desc.includes('sunglass') && !isVideo) {
    chips.push({
      id: 'add_sunglasses',
      labelEn: 'Add stylish sunglasses',
      labelHi: 'स्टाइलिश चश्मा लगाएं',
      promptDirective: 'Add stylish dark sunglasses matching the scene'
    });
  }

  if (!isVideo && cap.workflow !== 'MOTION_TRANSFER' && cap.workflow !== 'VIDEO_FACE_REPLACEMENT') {
    chips.push({
      id: 'outfit_color',
      labelEn: 'Change outfit colour',
      labelHi: 'कपड़ों का रंग बदलें',
      promptDirective: 'Change outfit colour to royal black and gold'
    });
  }

  if (category.includes('royal') || category.includes('festival') || category.includes('devotional') || category.includes('fashion') || category.includes('luxury') || isCouple) {
    chips.push({
      id: 'jewelry_watch',
      labelEn: 'Adjust watch or jewelry',
      labelHi: 'घड़ी या ज्वेलरी बदलें',
      promptDirective: 'Update watch and jewelry details while keeping pose intact'
    });
  }

  if (!isVideo && !isCouple) {
    chips.push({
      id: 'add_person',
      labelEn: 'Add companion / friend',
      labelHi: 'एक और व्यक्ति जोड़ें',
      promptDirective: 'Add another person beside the subject naturally'
    });
  }

  chips.push({
    id: 'lighting_bg',
    labelEn: isVideo ? 'Richer cinematic lighting' : 'Change background / lighting',
    labelHi: isVideo ? 'बेहतर सिनेमैटिक लाइटिंग' : 'बैकग्राउंड / लाइटिंग बदलें',
    promptDirective: isVideo
      ? 'Enhance cinematic lighting and atmospheric glow'
      : 'Enhance background ambiance with warm golden studio lighting'
  });

  if (!isVideo) {
    chips.push({
      id: 'soft_smile',
      labelEn: 'Natural soft smile',
      labelHi: 'हल्की मुस्कान जोड़ें',
      promptDirective: 'Give a natural confident soft smile'
    });
  } else {
    chips.push({
      id: 'smooth_motion',
      labelEn: 'Smoother slow-motion feel',
      labelHi: 'स्मूथ स्लो-मोशन इफेक्ट',
      promptDirective: 'Keep motion smooth and natural with crisp facial clarity'
    });
  }

  return chips.slice(0, 6);
}

