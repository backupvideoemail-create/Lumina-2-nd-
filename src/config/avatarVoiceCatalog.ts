import { AiAvatarVoiceLanguage } from '../types';

/**
 * Curated Hindi-first Gemini TTS Preset Voice Catalog
 * Official Reference: https://ai.google.dev/gemini-api/docs/speech-generation
 *
 * Notes:
 * - Gemini TTS documents 30 prebuilt character voices. This catalogue offers 20 of them: 12 male + 8 female
 *   (most customers are male, so male voices come first and are the default in the app).
 * - Gender is NOT stated on the Gemini TTS page. It is taken from Google Cloud's "Chirp 3: HD voices" table, which lists the
 *   same 30 voice names with a gender (https://docs.cloud.google.com/text-to-speech/docs/chirp3-hd).
 *   Owner should still listen to each sample once before launch (see scripts/verify_avatar_voice_samples.ts notes).
 * - Hindi (hi-IN / Devanagari) is officially supported directly by Gemini TTS prebuilt voices.
 * - Zero-per-preview-cost strategy:
 *   Each voice has an optional `staticSampleAudioUrl` slot intended for a one-time pre-generated or Admin-uploaded
 *   static sample stored in private media / R2 so previews cost ₹0 per tap (no live TTS API call on preview).
 *   The server also serves pre-made files from public/avatar-voices/<voiceId>-<lang>.wav|mp3 before any paid call.
 * - Exact candidate model IDs (e.g. 'gemini-3.8-flash-lite-tts' / 'gemini-2.5-flash-preview-tts') remain subject to
 *   Batch 2 entitlement, Hindi output verification, privacy terms approval, and live pricing quote before enabling.
 */

/** Exact official Gemini TTS PrebuiltVoiceConfig voiceName values offered to customers. */
export const GEMINI_PRESET_VOICE_IDS = [
  // Male
  'Puck',
  'Charon',
  'Fenrir',
  'Orus',
  'Iapetus',
  'Algieba',
  'Algenib',
  'Alnilam',
  'Achird',
  'Sadaltager',
  'Sadachbia',
  'Umbriel',
  // Female
  'Kore',
  'Aoede',
  'Zephyr',
  'Leda',
  'Sulafat',
  'Callirrhoe',
  'Vindemiatrix',
  'Gacrux'
] as const;

export type GeminiPresetVoiceId = (typeof GEMINI_PRESET_VOICE_IDS)[number];

export interface GeminiPresetVoiceItem {
  /** Exact official Gemini TTS PrebuiltVoiceConfig voiceName (must match backend SpeechConfig verbatim) */
  voiceId: GeminiPresetVoiceId;
  customerLabel: string;
  customerLabelHi: string;
  /** Style hint sent to Gemini TTS together with the script (affects how the voice is delivered). */
  toneTag: string;
  /** Optional shorter text shown to the customer on the voice card. Falls back to toneTag. Never sent to the provider. */
  displayTone?: string;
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
  curatedSelectionCount: GEMINI_PRESET_VOICE_IDS.length,
  verificationStatus: 'PENDING_BATCH_2_ENTITLEMENT_AND_HINDI_QA' as const,
  freeTierPrivacyRule:
    'Do NOT send private customer scripts to Free Tier endpoints without explicit privacy & data-use approval.'
};

/** Short, same-shaped entry for the newer voices. The sample sentence is fixed (customer text is never used for samples). */
function presetVoice(
  voiceId: GeminiPresetVoiceId,
  genderHint: 'female' | 'male',
  nameEn: string,
  nameHi: string,
  roleEn: string,
  roleHi: string,
  toneTag: string,
  descriptionEn: string,
  descriptionHi: string
): GeminiPresetVoiceItem {
  return {
    voiceId,
    customerLabel: `${nameEn} · ${roleEn}`,
    customerLabelHi: `${nameHi} · ${roleHi}`,
    toneTag,
    genderHint,
    descriptionEn,
    descriptionHi,
    supportedLanguages: ['hi-IN', 'en-IN'],
    sampleScriptHi: `नमस्ते, मैं ${nameHi} हूँ। यह मेरी आवाज़ का एक छोटा सा नमूना है।`,
    sampleScriptEn: `Hello, I am ${nameEn}. This is a short sample of my voice.`,
    staticSampleAudioUrl: null
  };
}

export const CURATED_HINDI_FIRST_PRESET_VOICES: GeminiPresetVoiceItem[] = [
  // ---------------------------------------------------------------- MALE (12)
  {
    voiceId: 'Puck',
    customerLabel: 'Aarav · Youthful Creator',
    customerLabelHi: 'आरव · ऊर्जावान और तेज़-तर्रार आवाज़',
    toneTag: 'Upbeat & Energetic',
    displayTone: 'Crisp & Friendly',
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
    customerLabel: 'Vikram · Authoritative Host',
    customerLabelHi: 'विक्रम · शांत और गंभीर आवाज़',
    toneTag: 'Informative & Steady',
    displayTone: 'Deep & Clear',
    genderHint: 'male',
    descriptionEn: 'Steady, authoritative baritone for business updates, devotional lines, and narration.',
    descriptionHi: 'बिज़नेस अपडेट, जानकारी और गंभीर कथन के लिए शांत व भरोसेमंद आवाज़।',
    supportedLanguages: ['hi-IN', 'en-IN'],
    sampleScriptHi: 'नमस्कार, यह AI Prime Studio की शांत और स्पष्ट कथात्मक आवाज़ का उदाहरण है।',
    sampleScriptEn: 'Hello, this is a calm and steady narration preview using the Charon voice.',
    staticSampleAudioUrl: null
  },
  presetVoice('Fenrir', 'male', 'Rohan', 'रोहन', 'Energetic Promoter', 'जोशीला प्रमोटर', 'Excited & Punchy',
    'High-energy delivery for ads, offers and festival promos.', 'विज्ञापन, ऑफर और त्योहार के प्रोमो के लिए जोशीली आवाज़।'),
  presetVoice('Orus', 'male', 'Arjun', 'अर्जुन', 'Confident Anchor', 'आत्मविश्वासी एंकर', 'Firm & Confident',
    'Firm, confident news-anchor style for announcements and business messages.', 'घोषणाओं और बिज़नेस संदेशों के लिए दमदार एंकर जैसी आवाज़।'),
  presetVoice('Iapetus', 'male', 'Kabir', 'कबीर', 'Clear Explainer', 'स्पष्ट समझाने वाली आवाज़', 'Clear & Neutral',
    'Clean, easy-to-follow voice for tutorials and explainers.', 'ट्यूटोरियल और जानकारी वाले वीडियो के लिए साफ़ और सरल आवाज़।'),
  presetVoice('Algieba', 'male', 'Aditya', 'आदित्य', 'Smooth Presenter', 'सहज प्रेज़ेंटर', 'Smooth & Polished',
    'Smooth, polished presenter voice for product intros and brand videos.', 'प्रोडक्ट परिचय और ब्रांड वीडियो के लिए सहज और निखरी आवाज़।'),
  presetVoice('Algenib', 'male', 'Raghav', 'राघव', 'Deep & Gravelly', 'गहरी भारी आवाज़', 'Gravelly & Strong',
    'Deep, textured voice for dramatic lines, motivation and storytelling.', 'ड्रामाई संवाद, मोटिवेशन और कहानी के लिए गहरी भारी आवाज़।'),
  presetVoice('Alnilam', 'male', 'Karan', 'करण', 'Bold Speaker', 'बेबाक वक्ता', 'Bold & Firm',
    'Bold, firm delivery for strong statements and speeches.', 'मज़बूत बात और भाषण के लिए बेबाक और दमदार आवाज़।'),
  presetVoice('Achird', 'male', 'Rahul', 'राहुल', 'Friendly Buddy', 'दोस्ताना आवाज़', 'Friendly & Casual',
    'Warm, friendly everyday voice for vlogs, greetings and wishes.', 'व्लॉग, शुभकामना और रोज़मर्रा के संदेशों के लिए दोस्ताना आवाज़।'),
  presetVoice('Sadaltager', 'male', 'Siddharth', 'सिद्धार्थ', 'Expert Guide', 'जानकार मार्गदर्शक', 'Knowledgeable & Calm',
    'Calm, knowledgeable teacher voice for lessons and how-to videos.', 'पाठ और जानकारी वाले वीडियो के लिए शांत और जानकार आवाज़।'),
  presetVoice('Sadachbia', 'male', 'Ishaan', 'ईशान', 'Lively Vlogger', 'मज़ेदार व्लॉगर', 'Lively & Fun',
    'Lively, fun voice for reels, vlogs and entertainment clips.', 'रील्स, व्लॉग और मनोरंजन क्लिप के लिए जीवंत और मज़ेदार आवाज़।'),
  presetVoice('Umbriel', 'male', 'Neel', 'नील', 'Easy-going Talker', 'सहज बातचीत वाली आवाज़', 'Easy-going & Relaxed',
    'Relaxed, conversational voice for chatty, casual videos.', 'बातचीत वाले आरामदायक वीडियो के लिए सहज आवाज़।'),

  // -------------------------------------------------------------- FEMALE (8)
  {
    voiceId: 'Kore',
    customerLabel: 'Priya · Clear Studio Host',
    customerLabelHi: 'प्रिया · स्पष्ट और आत्मविश्वासी आवाज़',
    toneTag: 'Firm & Clear',
    displayTone: 'Warm & Natural',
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
    customerLabel: 'Kavya · Storyteller',
    customerLabelHi: 'काव्या · मधुर और सहज आवाज़',
    toneTag: 'Breezy & Warm',
    displayTone: 'Expressive & Soft',
    genderHint: 'female',
    descriptionEn: 'Friendly, expressive tone great for festive wishes, storytelling, and lifestyle clips.',
    descriptionHi: 'त्योहार शुभकामनाओं, कहानी और दोस्ताना वीडियो संदेशों के लिए मधुर आवाज़।',
    supportedLanguages: ['hi-IN', 'en-IN'],
    sampleScriptHi: 'नमस्कार दोस्तों, आज हम अपनी कहानी को एक नए अंदाज़ में पेश कर रहे हैं।',
    sampleScriptEn: 'Hello friends, today we are sharing our story with a warm, natural voice.',
    staticSampleAudioUrl: null
  },
  presetVoice('Zephyr', 'female', 'Ananya', 'अनन्या', 'Cheerful Voice', 'चहकती आवाज़', 'Bright & Cheerful',
    'Bright, cheerful voice for greetings, ads and happy announcements.', 'शुभकामना, विज्ञापन और खुशखबरी के लिए खिली हुई आवाज़।'),
  presetVoice('Leda', 'female', 'Diya', 'दिया', 'Youthful Voice', 'युवा आवाज़', 'Youthful & Fresh',
    'Fresh, youthful voice for reels, fashion and lifestyle videos.', 'रील्स, फ़ैशन और लाइफ़स्टाइल वीडियो के लिए ताज़ा युवा आवाज़।'),
  presetVoice('Sulafat', 'female', 'Meera', 'मीरा', 'Warm Voice', 'मधुर आवाज़', 'Warm & Caring',
    'Warm, caring voice for wishes, devotional lines and personal messages.', 'शुभकामना, भक्ति और निजी संदेशों के लिए मधुर और अपनापन भरी आवाज़।'),
  presetVoice('Callirrhoe', 'female', 'Riya', 'रिया', 'Easy-going Voice', 'सहज आवाज़', 'Easy-going & Natural',
    'Natural, easy-going voice for chatty vlogs and everyday videos.', 'बातचीत वाले व्लॉग और रोज़ के वीडियो के लिए सहज आवाज़।'),
  presetVoice('Vindemiatrix', 'female', 'Ishita', 'इशिता', 'Gentle Voice', 'कोमल आवाज़', 'Gentle & Soft',
    'Soft, gentle voice for calm messages and relaxing content.', 'शांत संदेश और सुकून भरे वीडियो के लिए कोमल आवाज़।'),
  presetVoice('Gacrux', 'female', 'Anita', 'अनीता', 'Mature Narrator', 'परिपक्व वाचिका', 'Mature & Steady',
    'Mature, steady voice for narration, business and informative videos.', 'कथन, बिज़नेस और जानकारी वाले वीडियो के लिए परिपक्व और स्थिर आवाज़।')
];

/** Voice shown first in the app (most customers are male). */
export const DEFAULT_PRESET_VOICE_ID: GeminiPresetVoiceId = 'Puck';
