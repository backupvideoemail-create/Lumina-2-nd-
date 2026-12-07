import { AiAvatarVoiceLanguage } from '../types';

/**
 * Curated Hindi-first Gemini TTS Preset Voice Catalog
 * Official Reference: https://ai.google.dev/gemini-api/docs/speech-generation
 *
 * Notes:
 * - Gemini TTS documents 30 prebuilt character voices (e.g., Kore, Aoede, Puck, Charon, Zephyr, Fenrir, Leda, Orus).
 * - Hindi (hi-IN / Devanagari) is officially supported directly by Gemini TTS prebuilt voices.
 * - Zero-per-preview-cost strategy:
 *   Each voice has an optional `staticSampleAudioUrl` slot intended for a one-time pre-generated or Admin-uploaded
 *   static sample stored in private media / R2 so previews cost ₹0 per tap (no live TTS API call on preview).
 * - Exact candidate model IDs (e.g. 'gemini-3.8-flash-lite-tts' / 'gemini-2.5-flash-preview-tts') remain subject to
 *   Batch 2 entitlement, Hindi output verification, privacy terms approval, and live pricing quote before enabling.
 */
export interface GeminiPresetVoiceItem {
  /** Exact official Gemini TTS PrebuiltVoiceConfig voiceName (must match backend SpeechConfig verbatim) */
  voiceId: 'Kore' | 'Aoede' | 'Puck' | 'Charon';
  customerLabel: string;
  customerLabelHi: string;
  toneTag: string;
  genderHint: 'female' | 'male';
  descriptionEn: string;
  descriptionHi: string;
  supportedLanguages: AiAvatarVoiceLanguage[];
  sampleScriptHi: string;
  sampleScriptEn: string;
  /**
   * Optional pre-saved R2 static audio clip URL for ₹0-cost playback across all customers.
   * Remains null until one-time approved static samples are uploaded in R2 (Batch 2).
   */
  staticSampleAudioUrl: string | null;
}

export const GEMINI_TTS_CANDIDATE_CONFIG = {
  docsUrl: 'https://ai.google.dev/gemini-api/docs/speech-generation',
  candidateModels: ['gemini-3.8-flash-lite-tts', 'gemini-2.5-flash-preview-tts'] as const,
  prebuiltCatalogSize: 30,
  curatedSelectionCount: 4,
  verificationStatus: 'PENDING_BATCH_2_ENTITLEMENT_AND_HINDI_QA' as const,
  freeTierPrivacyRule:
    'Do NOT send private customer scripts to Free Tier endpoints without explicit privacy & data-use approval.'
};

export const CURATED_HINDI_FIRST_PRESET_VOICES: GeminiPresetVoiceItem[] = [
  {
    voiceId: 'Kore',
    customerLabel: 'Priya · Clear Studio Host',
    customerLabelHi: 'प्रिया · स्पष्ट और आत्मविश्वासी आवाज़',
    toneTag: 'Firm & Clear',
    genderHint: 'female',
    descriptionEn: 'Balanced, crisp delivery ideal for explainers, reels, and greeting messages.',
    descriptionHi: 'रील्स, परिचय और स्पष्ट हिंदी संवाद के लिए संतुलित व दमदार आवाज़।',
    supportedLanguages: ['hi-IN', 'en-IN'],
    sampleScriptHi: 'नमस्ते, AI Prime Studio में आपका स्वागत है। यह मेरी हिंदी आवाज़ का उदाहरण है।',
    sampleScriptEn: 'Namaste, welcome to AI Prime Studio. This is a sample of the Kore studio voice.',
    staticSampleAudioUrl: null
  },
  {
    voiceId: 'Aoede',
    customerLabel: 'Kavya · Warm Storyteller',
    customerLabelHi: 'काव्या · मधुर और सहज आवाज़',
    toneTag: 'Breezy & Warm',
    genderHint: 'female',
    descriptionEn: 'Friendly, expressive tone great for festive wishes, storytelling, and lifestyle clips.',
    descriptionHi: 'त्योहार शुभकामनाओं, कहानी और दोस्ताना वीडियो संदेशों के लिए मधुर आवाज़।',
    supportedLanguages: ['hi-IN', 'en-IN'],
    sampleScriptHi: 'नमस्कार दोस्तों, आज हम अपनी कहानी को एक नए अंदाज़ में पेश कर रहे हैं।',
    sampleScriptEn: 'Hello friends, today we are sharing our story with a warm, natural voice.',
    staticSampleAudioUrl: null
  },
  {
    voiceId: 'Puck',
    customerLabel: 'Aarav · Upbeat Creator',
    customerLabelHi: 'आरव · ऊर्जावान और तेज़-तर्रार आवाज़',
    toneTag: 'Upbeat & Energetic',
    genderHint: 'male',
    descriptionEn: 'Lively creator cadence suited for promos, short reels, and punchy hooks.',
    descriptionHi: 'प्रोमो, शॉर्ट वीडियो हुक और तेज़ गति वाली रील्स के लिए उत्साही आवाज़।',
    supportedLanguages: ['hi-IN', 'en-IN'],
    sampleScriptHi: 'नमस्ते! आइए कुछ ही सेकंड में अपना शानदार AI Avatar वीडियो बनाते हैं।',
    sampleScriptEn: 'Hey there! Let us bring your avatar script to life in just a few moments.',
    staticSampleAudioUrl: null
  },
  {
    voiceId: 'Charon',
    customerLabel: 'Vikram · Calm Narrator',
    customerLabelHi: 'विक्रम · शांत और गंभीर आवाज़',
    toneTag: 'Informative & Steady',
    genderHint: 'male',
    descriptionEn: 'Steady, authoritative baritone for business updates, devotional lines, and narration.',
    descriptionHi: 'बिज़नेस अपडेट, जानकारी और गंभीर कथन के लिए शांत व भरोसेमंद आवाज़।',
    supportedLanguages: ['hi-IN', 'en-IN'],
    sampleScriptHi: 'नमस्कार, यह AI Prime Studio की शांत और स्पष्ट कथात्मक आवाज़ का उदाहरण है।',
    sampleScriptEn: 'Hello, this is a calm and steady narration preview using the Charon voice.',
    staticSampleAudioUrl: null
  }
];
