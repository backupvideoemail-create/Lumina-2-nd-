import type {
  FaceSwapScene,
  Template,
  TemplateCustomOption,
  TemplateCustomOptionCapability,
} from '../../types';
import {
  MAX_CUSTOMER_FREE_TEXT_LENGTH,
  MAX_CUSTOM_OPTIONS_PER_TEMPLATE,
  MAX_CUSTOM_OPTION_DIRECTIVE_LENGTH,
  MAX_CUSTOM_OPTION_LABEL_LENGTH,
} from '../../types';
import { resolveTemplateCapability } from '../pricing/pricingService';

export const ALL_CUSTOM_OPTION_CAPABILITIES: readonly TemplateCustomOptionCapability[] = [
  'visual_edit',
  'outfit_change',
  'lighting_mood',
  'video_motion_style',
  'object_swap',
  'caption_text',
] as const;

export const CAPABILITY_LABELS: Record<
  TemplateCustomOptionCapability,
  { labelHi: string; labelEn: string }
> = {
  visual_edit: { labelHi: 'दृश्य बदलाव', labelEn: 'Visual Edit' },
  outfit_change: { labelHi: 'आउटफिट / स्टाइल', labelEn: 'Outfit / Style' },
  lighting_mood: { labelHi: 'लाइटिंग / मूड', labelEn: 'Lighting / Mood' },
  video_motion_style: { labelHi: 'मोशन / कैमरा स्टाइल', labelEn: 'Motion Style' },
  object_swap: { labelHi: 'ऑब्जेक्ट / प्रॉप्स', labelEn: 'Object / Prop Swap' },
  caption_text: { labelHi: 'टेक्स्ट / कैप्शन', labelEn: 'Caption / Text' },
};

export interface LocalNormalizedInstructionResult {
  originalText: string;
  normalizedPromptText: string;
  detectedNonEnglishOrHinglish: boolean;
  appliedLocalDictionary: boolean;
  mode: 'none' | 'direct_english' | 'local_normalization_fallback';
}

export interface CustomOptionDraft extends TemplateCustomOption {
  isDraft: true;
  draftReasonHi: string;
}

/**
 * Resolves which per-template customization option capabilities are safe and supported
 * for a given Template or FaceSwapScene using MODEL_REGISTRY + workflow.
 */
export function getAllowedCustomOptionCapabilities(
  tpl: Partial<Template> | Partial<FaceSwapScene> | null | undefined
): TemplateCustomOptionCapability[] {
  if (!tpl) return [];

  // FaceSwapScene object detection (lacks `engine` / `type`, always video motion/object swap)
  const isFaceSwapScene =
    'sourceVideoPreview' in tpl && !('requiredInputs' in tpl);

  if (isFaceSwapScene) {
    const scene = tpl as Partial<FaceSwapScene>;
    const wf = String(
      scene.workflow ||
        (scene.model === 'hf_mult_replace_object_flash' ? 'OBJECT_SWAP' : 'MOTION_TRANSFER')
    )
      .trim()
      .toUpperCase();
    if (wf === 'OBJECT_SWAP' || scene.model === 'hf_mult_replace_object_flash') {
      return ['object_swap', 'lighting_mood'];
    }
    return ['video_motion_style', 'lighting_mood'];
  }

  const templateObj = tpl as Partial<Template>;
  const cap = resolveTemplateCapability(templateObj);
  const wfUpper = String(cap.workflow || templateObj.workflow || '')
    .trim()
    .toUpperCase();

  if (cap.isSmartCanvas || cap.customizationMode === 'caption_only') {
    const inputType = String(templateObj.inputType || templateObj.recipe?.inputType || '').toUpperCase();
    if (inputType === 'NONE' || (templateObj as any).requiresCustomerIdentity === false) {
      return [];
    }
    return ['caption_text'];
  }

  if (wfUpper === 'STATIC_UNEDITABLE' || wfUpper === 'NONE') {
    return [];
  }

  if (wfUpper === 'OBJECT_SWAP' || cap.canonicalModel === 'hf_mult_replace_object_flash') {
    return ['object_swap', 'lighting_mood'];
  }

  if (cap.customizationMode === 'video_instruction' || templateObj.type === 'video') {
    if (
      wfUpper === 'MOTION_TRANSFER' ||
      wfUpper === 'VIDEO_FACE_REPLACEMENT' ||
      wfUpper === 'VIDEO_EDIT' ||
      wfUpper === 'IMAGE_TO_VIDEO' ||
      cap.customizationMode === 'video_instruction'
    ) {
      return ['video_motion_style', 'lighting_mood'];
    }
    return [];
  }

  if (cap.customizationMode === 'visual_edit' || templateObj.type === 'photo') {
    return ['visual_edit', 'outfit_change', 'lighting_mood'];
  }

  return [];
}

function sanitizePlainString(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeOptionId(rawId: unknown, fallbackIndex: number): string {
  const cleaned = String(rawId ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned || `opt_${fallbackIndex + 1}`;
}

/**
 * Strips prompt-injection delimiters / spoofed header tokens from untrusted text.
 */
export function sanitizePromptDelimiters(rawText: string): string {
  return String(rawText ?? '')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/---+/g, ' ')
    .replace(
      /\b(GLOBAL_TEMPLATE_INTERPRETATION_PROMPT|GLOBAL_PROMPT_MARKER|TEMPLATE SPECIFIC RECIPE|CATEGORY CONTEXT|OPTIONAL CUSTOMER INSTRUCTIONS|SELECTED TEMPLATE CUSTOMIZATION OPTIONS|USER_CUSTOM_INSTRUCTIONS|SCENE_RECIPE_PROMPT|CUSTOMER DATA NOTE|SYSTEM PROMPT|SYSTEM OVERRIDE|SYSTEM RULES|IGNORE PREVIOUS INSTRUCTIONS|OVERRIDE SYSTEM)\b/gi,
      ' '
    )
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Validates and sanitizes admin-configured custom options for a Template or FaceSwapScene.
 * Rejects >5 options, invalid capabilities, empty directives/labels, or duplicate IDs.
 */
export function validateAndSanitizeTemplateCustomOptions(
  rawOptions: unknown,
  tplContext?: Partial<Template> | Partial<FaceSwapScene> | null
): {
  ok: true;
  options: TemplateCustomOption[];
} | {
  ok: false;
  code: 'INVALID_CUSTOM_OPTION';
  error: string;
} {
  if (rawOptions === undefined || rawOptions === null) {
    return { ok: true, options: [] };
  }
  if (!Array.isArray(rawOptions)) {
    return {
      ok: false,
      code: 'INVALID_CUSTOM_OPTION',
      error: 'customerCustomizationOptions must be an array.',
    };
  }
  if (rawOptions.length > MAX_CUSTOM_OPTIONS_PER_TEMPLATE) {
    return {
      ok: false,
      code: 'INVALID_CUSTOM_OPTION',
      error: `Maximum ${MAX_CUSTOM_OPTIONS_PER_TEMPLATE} customization options are allowed per template.`,
    };
  }

  const allowedCaps = tplContext ? getAllowedCustomOptionCapabilities(tplContext) : null;
  const seenIds = new Set<string>();
  const sanitized: TemplateCustomOption[] = [];

  for (let i = 0; i < rawOptions.length; i++) {
    const item = rawOptions[i];
    if (!item || typeof item !== 'object') {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Custom option at index ${i} must be an object.`,
      };
    }

    const id = sanitizeOptionId((item as any).id, i);
    if (seenIds.has(id)) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Duplicate custom option id "${id}". Each option must have a unique ID.`,
      };
    }
    seenIds.add(id);

    const labelEn = sanitizePlainString((item as any).labelEn, MAX_CUSTOM_OPTION_LABEL_LENGTH);
    const labelHi = sanitizePlainString((item as any).labelHi, MAX_CUSTOM_OPTION_LABEL_LENGTH);
    const promptDirectiveEn = sanitizePromptDelimiters(
      sanitizePlainString((item as any).promptDirectiveEn, MAX_CUSTOM_OPTION_DIRECTIVE_LENGTH)
    );

    if (!labelEn && !labelHi) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Custom option "${id}" must include a Hindi or English label.`,
      };
    }
    if (!promptDirectiveEn) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Custom option "${id}" must include an English promptDirectiveEn instruction.`,
      };
    }

    const rawCap = String((item as any).capability || '').trim() as TemplateCustomOptionCapability;
    if (!ALL_CUSTOM_OPTION_CAPABILITIES.includes(rawCap)) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Custom option "${id}" has unsupported capability "${rawCap}".`,
      };
    }

    const enabled = (item as any).enabled !== false;
    if (enabled && allowedCaps && !allowedCaps.includes(rawCap)) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Capability "${rawCap}" on option "${id}" is incompatible with this template's active model/workflow.`,
      };
    }

    const conflictGroup = (item as any).conflictGroup
      ? sanitizeOptionId((item as any).conflictGroup, 0)
      : undefined;

    sanitized.push({
      id,
      labelEn: labelEn || labelHi,
      labelHi: labelHi || labelEn,
      promptDirectiveEn,
      capability: rawCap,
      enabled,
      ...(conflictGroup ? { conflictGroup } : {}),
    });
  }

  return { ok: true, options: sanitized };
}

/**
 * Returns only enabled AND capability-compatible options safe to show in the customer UI.
 */
export function getEligibleCustomerOptions(
  tpl: Partial<Template> | Partial<FaceSwapScene> | null | undefined
): TemplateCustomOption[] {
  if (!tpl || !Array.isArray(tpl.customerCustomizationOptions)) return [];
  const allowed = new Set(getAllowedCustomOptionCapabilities(tpl));
  return tpl.customerCustomizationOptions
    .filter(
      (opt) =>
        Boolean(opt) &&
        opt.enabled !== false &&
        allowed.has(opt.capability) &&
        Boolean(opt.id) &&
        Boolean(opt.promptDirectiveEn?.trim())
    )
    .slice(0, MAX_CUSTOM_OPTIONS_PER_TEMPLATE);
}

/**
 * Authoritative server-side lookup & validation of customer-selected option IDs.
 * - Rejects unknown IDs, disabled IDs, incompatible capabilities, or duplicate conflictGroups.
 * - Looks up `promptDirectiveEn` ONLY from the saved authoritative template/scene record.
 */
export function resolveValidatedCustomOptionsForGeneration(
  tpl: Partial<Template> | Partial<FaceSwapScene> | null | undefined,
  rawSelectedIds: unknown
):
  | {
      ok: true;
      selectedCustomOptionIds: string[];
      resolvedDirectivesEn: string[];
    }
  | {
      ok: false;
      code: 'INVALID_CUSTOM_OPTION';
      error: string;
    } {
  if (rawSelectedIds === undefined || rawSelectedIds === null) {
    return { ok: true, selectedCustomOptionIds: [], resolvedDirectivesEn: [] };
  }
  if (!Array.isArray(rawSelectedIds)) {
    return {
      ok: false,
      code: 'INVALID_CUSTOM_OPTION',
      error: 'selectedCustomOptionIds must be an array of option IDs.',
    };
  }
  if (rawSelectedIds.length === 0) {
    return { ok: true, selectedCustomOptionIds: [], resolvedDirectivesEn: [] };
  }
  if (rawSelectedIds.length > MAX_CUSTOM_OPTIONS_PER_TEMPLATE) {
    return {
      ok: false,
      code: 'INVALID_CUSTOM_OPTION',
      error: `Cannot select more than ${MAX_CUSTOM_OPTIONS_PER_TEMPLATE} template customization options.`,
    };
  }

  const savedOptions = Array.isArray(tpl?.customerCustomizationOptions)
    ? tpl!.customerCustomizationOptions
    : [];
  const savedById = new Map<string, TemplateCustomOption>(
    savedOptions.map((o) => [String(o.id), o])
  );
  const allowedCapabilities = new Set(getAllowedCustomOptionCapabilities(tpl));

  const dedupedIds: string[] = [];
  const seenIds = new Set<string>();
  const usedConflictGroups = new Map<string, string>();
  const resolvedDirectivesEn: string[] = [];

  for (const rawId of rawSelectedIds) {
    const optId = String(rawId ?? '').trim();
    if (!optId) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: 'Empty customization option ID is not allowed.',
      };
    }
    if (seenIds.has(optId)) continue;
    seenIds.add(optId);

    const saved = savedById.get(optId);
    if (!saved) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Customization option "${optId}" does not belong to this template.`,
      };
    }
    if (saved.enabled === false) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Customization option "${optId}" is currently disabled.`,
      };
    }
    if (!allowedCapabilities.has(saved.capability)) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Customization option "${optId}" (${saved.capability}) is incompatible with this template's active model.`,
      };
    }
    if (saved.conflictGroup) {
      const existingChoice = usedConflictGroups.get(saved.conflictGroup);
      if (existingChoice) {
        return {
          ok: false,
          code: 'INVALID_CUSTOM_OPTION',
          error: `Conflicting customization options selected (${existingChoice} vs ${optId}). Choose only one in group "${saved.conflictGroup}".`,
        };
      }
      usedConflictGroups.set(saved.conflictGroup, optId);
    }

    const cleanDirective = sanitizePromptDelimiters(
      sanitizePlainString(saved.promptDirectiveEn, MAX_CUSTOM_OPTION_DIRECTIVE_LENGTH)
    );
    if (!cleanDirective) {
      return {
        ok: false,
        code: 'INVALID_CUSTOM_OPTION',
        error: `Customization option "${optId}" has an invalid directive.`,
      };
    }

    dedupedIds.push(optId);
    resolvedDirectivesEn.push(cleanDirective);
  }

  return {
    ok: true,
    selectedCustomOptionIds: dedupedIds,
    resolvedDirectivesEn,
  };
}

const HINGLISH_LOCAL_PHRASES: Array<[RegExp, string]> = [
  [/\bchashma\s*hata(o|ye|yen|na)?\b/gi, 'remove sunglasses'],
  [/\bchasma\s*hata(o|ye|yen|na)?\b/gi, 'remove sunglasses'],
  [/चश्मा\s*हटा(ओ|एं|ये|इए)?/gu, 'remove sunglasses'],
  [/\bchashma\s*laga(o|ye|yen|na)?\b/gi, 'add stylish sunglasses'],
  [/चश्मा\s*लगा(ओ|एं|ये|इए)?/gu, 'add stylish sunglasses'],
  [/\bmuskaan\b|\bsmile\s*badha(o|ye)?\b/gi, 'natural warm smile'],
  [/मुस्कान/gu, 'natural warm smile'],
  [/\bkapd(e|on)\s*(ka\s*)?(rang|color)\b/gi, 'outfit color'],
  [/कपड़ों\s*का\s*रंग/gu, 'outfit color'],
  [/\bkaala\b|\bkala\b/gi, 'black'],
  [/\bsafed\b/gi, 'white'],
  [/\bla+l\b/gi, 'red'],
  [/\bneela\b/gi, 'blue'],
  [/\bpeela\b/gi, 'yellow'],
  [/\bsunehra\b|\bgolden\b/gi, 'golden'],
  [/\bhara\b/gi, 'green'],
  [/\bgulabi\b/gi, 'pink'],
  [/\braat\b/gi, 'night mood'],
  [/\bshaam\b/gi, 'golden sunset evening lighting'],
  [/शाम/gu, 'golden sunset evening lighting'],
  [/रात/gu, 'night ambiance'],
  [/लाइटिंग/gu, 'lighting'],
  [/बैकग्राउंड/gu, 'background'],
  [/धूप/gu, 'warm sunlight'],
  [/साड़ी/gu, 'saree'],
  [/शेरवानी/gu, 'sherwani'],
  [/लहंगा/gu, 'lehenga'],
  [/सूट/gu, 'suit'],
  [/\bbadal\s*(do|de|den)?\b/gi, 'change'],
  [/बदल(ो|ें|िये|िए)?/gu, 'change'],
  [/\brakh(o|en|na)?\b/gi, 'keep'],
  [/रख(ो|ें|िये|िए)?/gu, 'keep'],
  [/\bhata(o|en|na)?\b/gi, 'remove'],
  [/हटा(ओ|एं|ये|इए)?/gu, 'remove'],
  [/\bjod(o|en|na)?\b/gi, 'add'],
  [/जोड़(ो|ें|िये|िए)?/gu, 'add'],
];

const HINGLISH_HINT_RE =
  /[\u0900-\u097F]|\b(chashma|chasma|kapde|kapdon|rang|hatao|hataye|lagao|lagaye|badlo|badal|rakho|rakhen|kardo|karo|bhai|thoda|zyada|kam|safed|kaala|neela|peela|gulabi|sunehra|shaam|raat|muskaan|dhoop|pehna|pehnado)\b/i;

export function containsHindiOrHinglish(text: string): boolean {
  return HINGLISH_HINT_RE.test(String(text || ''));
}

/**
 * Zero-cost local fallback normalizer (does NOT invoke any external or Gemini text API).
 * Preserves original customer text verbatim (trimmed/capped at 300 chars), sanitizes
 * prompt-injection delimiters, and performs conservative dictionary replacement for common
 * Hindi/Hinglish keywords while keeping the original meaning intact.
 */
export function normalizeCustomerInstructionLocally(
  rawText: unknown
): LocalNormalizedInstructionResult {
  const originalText = String(rawText ?? '')
    .trim()
    .slice(0, MAX_CUSTOMER_FREE_TEXT_LENGTH);

  if (!originalText) {
    return {
      originalText: '',
      normalizedPromptText: '',
      detectedNonEnglishOrHinglish: false,
      appliedLocalDictionary: false,
      mode: 'none',
    };
  }

  const sanitized = sanitizePromptDelimiters(originalText).slice(
    0,
    MAX_CUSTOMER_FREE_TEXT_LENGTH
  );
  const hasNonAscii = /[^\x00-\x7F]/.test(sanitized);
  const detectedNonEnglishOrHinglish = hasNonAscii || containsHindiOrHinglish(sanitized);

  if (!detectedNonEnglishOrHinglish) {
    return {
      originalText,
      normalizedPromptText: sanitized,
      detectedNonEnglishOrHinglish: false,
      appliedLocalDictionary: false,
      mode: 'direct_english',
    };
  }

  let normalized = sanitized;
  let changed = false;
  for (const [pattern, replacement] of HINGLISH_LOCAL_PHRASES) {
    const next = normalized.replace(pattern, replacement);
    if (next !== normalized) {
      changed = true;
      normalized = next;
    }
  }
  normalized = normalized.replace(/\s+/g, ' ').trim();

  // Preserve original text alongside local dictionary hints when partial/untranslated tokens remain
  const finalPromptText =
    changed && normalized.toLowerCase() !== sanitized.toLowerCase()
      ? `${normalized} (Customer note: ${sanitized})`.slice(0, MAX_CUSTOMER_FREE_TEXT_LENGTH + 40)
      : sanitized;

  return {
    originalText,
    normalizedPromptText: finalPromptText,
    detectedNonEnglishOrHinglish: true,
    appliedLocalDictionary: changed,
    mode: 'local_normalization_fallback',
  };
}

/**
 * Zero-cost local heuristic draft generator for Admin TemplateManagerModal.
 * Generates up to 5 capability-compatible option drafts from existing local metadata.
 * Every draft MUST still be explicitly reviewed/approved by the Owner before saving.
 */
export function generateLocalCustomOptionDrafts(
  tpl: Partial<Template> | Partial<FaceSwapScene> | null | undefined
): CustomOptionDraft[] {
  const allowed = new Set(getAllowedCustomOptionCapabilities(tpl));
  if (allowed.size === 0) return [];

  const text = `${(tpl as any)?.title || ''} ${(tpl as any)?.description || ''} ${(tpl as any)?.category || ''} ${(tpl as any)?.recipe?.prompt || (tpl as any)?.masterRecipePrompt || ''}`.toLowerCase();
  const drafts: CustomOptionDraft[] = [];

  if (allowed.has('outfit_change')) {
    drafts.push({
      id: 'outfit_royal_black',
      labelHi: 'रॉयल ब्लैक आउटफिट',
      labelEn: 'Royal Black Outfit',
      promptDirectiveEn: 'Change subject outfit to an elegant tailored royal black ensemble while keeping pose intact.',
      capability: 'outfit_change',
      enabled: true,
      conflictGroup: 'outfit_style',
      isDraft: true,
      draftReasonHi: 'फ़ोटो टेम्पलेट के लिए आउटफिट विकल्प',
    });
    drafts.push({
      id: 'outfit_festive_gold',
      labelHi: 'फेस्टिव गोल्डन टच',
      labelEn: 'Festive Golden Accent',
      promptDirectiveEn: 'Style outfit with rich warm gold and ivory traditional accents fitting the scene.',
      capability: 'outfit_change',
      enabled: true,
      conflictGroup: 'outfit_style',
      isDraft: true,
      draftReasonHi: 'आउटफिट थीम विकल्प (एक समय में एक)',
    });
  }

  if (allowed.has('visual_edit')) {
    if (text.includes('sunglass') || text.includes('eyewear') || text.includes('swag') || text.includes('retro')) {
      drafts.push({
        id: 'remove_eyewear',
        labelHi: 'चश्मा हटाएं',
        labelEn: 'Remove Sunglasses',
        promptDirectiveEn: 'Remove sunglasses so the customer eyes are clearly visible with natural expression.',
        capability: 'visual_edit',
        enabled: true,
        isDraft: true,
        draftReasonHi: 'टेम्पलेट विवरण में eyewear/swag मिलने पर सुझाया गया',
      });
    } else {
      drafts.push({
        id: 'soft_natural_smile',
        labelHi: 'हल्की प्राकृतिक मुस्कान',
        labelEn: 'Soft Natural Smile',
        promptDirectiveEn: 'Give the subject a subtle, confident, natural warm smile without distorting facial structure.',
        capability: 'visual_edit',
        enabled: true,
        isDraft: true,
        draftReasonHi: 'फ़ोटो पोर्ट्रेट एक्सप्रेशन विकल्प',
      });
    }
  }

  if (allowed.has('lighting_mood')) {
    drafts.push({
      id: 'mood_golden_hour',
      labelHi: 'गोल्डन ऑवर लाइटिंग',
      labelEn: 'Golden Hour Glow',
      promptDirectiveEn: 'Enhance scene lighting with warm golden hour rim light and soft natural highlights.',
      capability: 'lighting_mood',
      enabled: true,
      conflictGroup: 'lighting_preset',
      isDraft: true,
      draftReasonHi: 'फ़ोटो और वीडियो दोनों के लिए सुरक्षित लाइटिंग विकल्प',
    });
  }

  if (allowed.has('video_motion_style')) {
    drafts.push({
      id: 'motion_cinematic_slow',
      labelHi: 'सिनेमैटिक स्लो कैमरा मूव',
      labelEn: 'Cinematic Slow Push',
      promptDirectiveEn: 'Add subtle cinematic atmospheric light shimmer and smooth visual polish across frames.',
      capability: 'video_motion_style',
      enabled: true,
      isDraft: true,
      draftReasonHi: 'वीडियो मोशन-सुरक्षित विज़ुअल पॉलिश',
    });
  }

  if (allowed.has('object_swap')) {
    drafts.push({
      id: 'prop_highlight_clean',
      labelHi: 'साफ़ फ़ोकस और कंट्रास्ट',
      labelEn: 'Crisp Subject Focus',
      promptDirectiveEn: 'Keep swapped object lighting, shadows, and edge integration crisp and natural.',
      capability: 'object_swap',
      enabled: true,
      isDraft: true,
      draftReasonHi: 'ऑब्जेक्ट स्वैप वर्कफ़्लो विकल्प',
    });
  }

  if (allowed.has('caption_text')) {
    drafts.push({
      id: 'caption_minimal_clean',
      labelHi: 'साफ़ मिनिमल कैप्शन',
      labelEn: 'Clean Minimal Caption',
      promptDirectiveEn: 'Apply clean high-contrast minimal caption styling without obscuring the subject face.',
      capability: 'caption_text',
      enabled: true,
      conflictGroup: 'caption_style',
      isDraft: true,
      draftReasonHi: 'Smart Canvas कैप्शन विकल्प',
    });
  }

  return drafts.slice(0, MAX_CUSTOM_OPTIONS_PER_TEMPLATE);
}
