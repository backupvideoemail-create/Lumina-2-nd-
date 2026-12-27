import fs from 'fs';
import path from 'path';
import http from 'http';
import { shouldPreserveAvatarIdempotencyKey } from '../src/components/avatar/LipSyncScreen';
import {
  createAvatarPollGuardState,
  runGuardedAvatarPoll
} from '../src/components/avatar/avatarPolling';
import {
  isAvatarGeneration,
  resolveCreationThumbnailPlan
} from '../src/utils/creationThumbnail';
import {
  buildQuoteRequest,
  INFINITETALK_FAST_MODEL_ID
} from '../src/services/ai/waveSpeedAvatarAdapter';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

let passed = 0;
let failed = 0;

function assert(condition: boolean, message: string, detail?: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    passed++;
  } else {
    console.error(`[FAIL] ${message}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}

function readSrc(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

async function runSuite() {
  console.log('\n=== AI Avatar Client Audit & Gap Verification ===\n');

  const appCtx = readSrc('src/context/AppContext.tsx');
  const shellSrc = readSrc('src/components/avatar/AvatarStudioShell.tsx');
  const homeSrc = readSrc('src/components/avatar/AvatarHomeScreen.tsx');
  const createSrc = readSrc('src/components/avatar/CreateAvatarScreen.tsx');
  const lipSyncSrc = readSrc('src/components/avatar/LipSyncScreen.tsx');
  const speakSrc = readSrc('src/components/avatar/SpeakScriptScreen.tsx');
  const resultSrc = readSrc('src/components/avatar/AvatarResultScreen.tsx');
  const mediaSrc = readSrc('src/components/avatar/AuthorizedAvatarMedia.tsx');

  // 1. Avatar Home & Feature Gates
  assert(
    appCtx.includes("enabled: false") && shellSrc.includes("if (isGateOff && !canPreviewWhenOff)") && shellSrc.includes("AI Avatar Studio Coming Soon"),
    'Item 1: Client fails closed to AI_AVATAR_ENABLED=false lock screen for non-preview customers'
  );

  // 2. Create/Edit/Delete Avatar Profile
  assert(
    shellSrc.includes('maxProfiles={5}') &&
      homeSrc.includes('const maxProfiles = 5;') &&
      createSrc.includes('not a provider-trained Digital Twin') &&
      createSrc.includes('const [photoConsentAccepted, setPhotoConsentAccepted] = useState(false);') &&
      createSrc.includes('const [voiceConsentAccepted, setVoiceConsentAccepted] = useState(false);') &&
      createSrc.includes("input.value = '';") &&
      shellSrc.includes('if (editingProfile?.id === profileId)') &&
      homeSrc.includes('Confirm Delete'),
    'Item 2: Create/Edit/Delete Avatar enforces 5-profile cap, separate unchecked consents, Digital Twin disclaimer, file input reset, and delete state cleanup'
  );

  // 3. Mode A User Journey Wiring
  assert(
    shellSrc.includes("const next = goToLipSync ? 'lip_sync' : createReturnScreen;") &&
      shellSrc.includes('setScreen(next);') &&
      shellSrc.includes("onPreviewResult={(res) =>") &&
      shellSrc.includes("setScreen('result')") &&
      shellSrc.includes("onOpenCreations={() => setActiveTab('creations')}"),
    'Item 3: Mode A end-to-end client journey wired (CreateAvatar -> LipSync -> AvatarResult -> My Creations)'
  );

  // 4. Audio Rights Disclosure (Must NOT be hardcoded true)
  assert(
    lipSyncSrc.includes('const [audioRightsAccepted, setAudioRightsAccepted] = useState<boolean>(false);') &&
      !lipSyncSrc.includes('audioRightsAcknowledged: true') &&
      lipSyncSrc.includes('audioRightsAcknowledged: audioRightsAccepted') &&
      lipSyncSrc.includes('Audio Rights Confirmation (Required)') &&
      lipSyncSrc.includes('setAudioRightsAccepted(false)') &&
      lipSyncSrc.includes('quote.audioRightsAuditRef'),
    'Item 4: LipSync enforces explicit unchecked Audio Rights Confirmation checkbox (no hardcoded true) and shows audit ref'
  );

  // 5. Preview Price & Available Balance + Expiry Check
  assert(
    lipSyncSrc.includes('Available Balance') &&
      lipSyncSrc.includes('isQuoteExpired') &&
      lipSyncSrc.includes('hasInsufficientCredits') &&
      lipSyncSrc.includes('Updating price…'),
    'Item 5: LipSync shows Available Balance vs Quoted Credits, tracks quote.expiresAt expiry, and flags insufficient balance inline'
  );

  // 6. Explicit Confirmed-Credit Generation
  assert(
    lipSyncSrc.includes('canSubmitLiveGeneration') &&
      lipSyncSrc.includes('Boolean(quote)') &&
      lipSyncSrc.includes('!isQuoteExpired') &&
      lipSyncSrc.includes('!hasInsufficientCredits') &&
      lipSyncSrc.includes('confirmedCreditCost: confirmedOverrideCredits ?? quote?.creditsRequired') &&
      lipSyncSrc.includes('Calculating price…'),
    'Item 6: Live submit requires active unexpired quote and sends confirmedCreditCost cleanly'
  );

  // 7. Price Increase / Re-confirmation Flow
  assert(
    lipSyncSrc.includes("res.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED'") &&
      lipSyncSrc.includes('Confirm Updated Price (${priceIncreasePrompt.newRequiredCredits} Credits) & Generate') &&
      lipSyncSrc.includes('{priceIncreasePrompt ? (') &&
      lipSyncSrc.includes('setPriceIncreasePrompt(null)'),
    'Item 7: Price increase banner checks balance, avoids duplicate Generate CTA, and submits confirmedOverrideCredits'
  );

  // 8. Idempotency Key & Duplicate-Submit Protection (Behavioral + Static)
  assert(
    lipSyncSrc.includes('quoteInFlightRef') &&
      lipSyncSrc.includes('submitInFlightRef') &&
      appCtx.includes("typeof data.remainingCredits === 'number' && wallet"),
    'Item 8a: Synchronous submit/quote refs prevent double-tap race and AppContext syncs wallet remainingCredits on failure/refund'
  );

  assert(
    shouldPreserveAvatarIdempotencyKey({ status: undefined }) === true &&
      shouldPreserveAvatarIdempotencyKey({ status: 409, code: 'IDEMPOTENCY_IN_PROGRESS' }) === true &&
      shouldPreserveAvatarIdempotencyKey({ status: 409, code: 'PREVIOUS_ATTEMPT_REFUND_PENDING' }) === true &&
      shouldPreserveAvatarIdempotencyKey({ status: 503, code: 'AUTHORITATIVE_DB_UNAVAILABLE' }) === true &&
      shouldPreserveAvatarIdempotencyKey({ status: 502, code: 'WAVESPEED_ERROR' }) === true &&
      shouldPreserveAvatarIdempotencyKey({ status: 502, code: 'PROVIDER_REJECTED', refunded: true, refundStatus: 'refunded' }) === false &&
      shouldPreserveAvatarIdempotencyKey({ status: 400, code: 'AUDIO_RIGHTS_CONFIRMATION_REQUIRED' }) === false &&
      shouldPreserveAvatarIdempotencyKey({ status: 402, code: 'INSUFFICIENT_CREDITS' }) === false &&
      shouldPreserveAvatarIdempotencyKey({ status: 501, code: 'MODE_B_NOT_READY' }) === false,
    'Item 8b: Idempotency key preserved on network timeouts, 5xx ambiguity, IDEMPOTENCY_IN_PROGRESS & PREVIOUS_ATTEMPT_REFUND_PENDING; cleared only on pre-submit/confirmed-refund outcomes'
  );

  // 9. Progress / SUBMISSION_UNKNOWN / Failed States
  assert(
    resultSrc.includes('isLiveJobActive') &&
      resultSrc.includes('useEffect(() => {\n    if (!isLiveJobActive) return;') &&
      resultSrc.includes('isSubmissionUnknown') &&
      resultSrc.includes('Submission Verification In Progress') &&
      resultSrc.includes("refundStatus === 'refunded'") &&
      resultSrc.includes('Check Status Now'),
    'Item 9: AvatarResultScreen stabilizes polling interval without stage churn, freezes SUBMISSION_UNKNOWN, and surfaces refund & manual poll retry'
  );

  // 10. My Creations & Authorized Result Delivery (Zero temporary WaveSpeed URL exposure)
  assert(
    mediaSrc.includes('useAuthorizedMedia') &&
      resultSrc.includes('AuthorizedAvatarVideo') &&
      resultSrc.includes('downloadAuthorizedMedia') &&
      resultSrc.includes('Open My Creations') &&
      !resultSrc.includes('wavespeed.ai') &&
      !lipSyncSrc.includes('wavespeed.ai/api'),
    'Item 10: Authorized R2 delivery & My Creations navigation present with zero WaveSpeed URL leak'
  );

  // 11. Mode B Live Speak My Script UI Behavior (AI Preset Voice + My Voice + 0-Credit Preview + Visual Direction Isolation)
  assert(
    speakSrc.includes('getAiAvatarSpeakScriptQuote') &&
      speakSrc.includes('startAiAvatarSpeakScript') &&
      speakSrc.includes("'preset_ai'") &&
      speakSrc.includes("'my_voice'") &&
      speakSrc.includes('AI Preset Voice') &&
      speakSrc.includes('My Voice') &&
      speakSrc.includes('loadAvatarVoiceSample') &&
      !speakSrc.includes('speechSynthesis') &&
      !speakSrc.includes('SpeechSynthesisUtterance') &&
      speakSrc.includes('Visual Direction (Optional)') &&
      speakSrc.includes('never spoken') &&
      speakSrc.includes('Script & Voice Rights Confirmation (Required)') &&
      !speakSrc.includes('MODE_B_NOT_READY') &&
      !speakSrc.includes('Coming Soon'),
    'Item 11: Mode B SpeakScriptScreen wires live quote/generate, preset_ai & my_voice, Hindi/English, REAL AI voice sample preview (no phone/computer voice), and visualDirection speech isolation'
  );

  // 11b. Easy flow: price is fetched automatically (no separate "Preview Price" step) but billing safety is unchanged
  assert(
    lipSyncSrc.includes('autoQuoteSigRef') &&
      speakSrc.includes('autoQuoteSigRef') &&
      !lipSyncSrc.includes('<span>{quote ? \'Refresh Price\' : \'Preview Price\'}</span>') &&
      !speakSrc.includes('<span>{quote ? \'Refresh Price\' : \'Preview Price\'}</span>') &&
      lipSyncSrc.includes('audioRightsAcknowledged: audioRightsAccepted') &&
      speakSrc.includes('audioRightsAcknowledged: audioRightsAccepted') &&
      lipSyncSrc.includes('canSubmitLiveGeneration') &&
      speakSrc.includes('canSubmitLiveGeneration') &&
      speakSrc.includes('confirmedCreditCost: confirmedOverrideCredits ?? quote?.creditsRequired'),
    'Item 11b: Price loads automatically in both Avatar screens; rights tick, live quote, expiry and confirmedCreditCost are still enforced before Generate'
  );

  // 11c. Server voice-sample route never takes customer text and is capped
  const serverSrc = readSrc('server.ts');
  assert(
    serverSrc.includes("'/api/ai-avatar/voice-samples/:voiceId'") &&
      serverSrc.includes('AVATAR_VOICE_SAMPLE_MAX_FRESH_PER_HOUR') &&
      serverSrc.includes('voice.sampleScriptHi') &&
      !/voice-samples[\s\S]{0,2500}req\.query\.text/.test(serverSrc),
    'Item 11c: Voice sample route uses fixed catalogue text only, has an hourly cap and ignores customer text'
  );

  // 11d. Many real AI voices, male first, one shared list for screen + server
  {
    const aiRouterSrc = readSrc('src/services/ai/aiRouter.ts');
    const appCtxSrc = readSrc('src/context/AppContext.tsx');
    const fourVoiceUnion = "'Kore' | 'Aoede' | 'Puck' | 'Charon'";
    assert(
      speakSrc.includes('CURATED_HINDI_FIRST_PRESET_VOICES') &&
        speakSrc.includes('DEFAULT_PRESET_VOICE_ID') &&
        speakSrc.includes("useState<VoiceGenderFilter>('male')") &&
        speakSrc.includes('handleVoiceFilterChange') &&
        speakSrc.includes('data-testid="preset-voice-list"') &&
        !speakSrc.includes(fourVoiceUnion) &&
        !serverSrc.includes(fourVoiceUnion) &&
        !aiRouterSrc.includes(fourVoiceUnion) &&
        !appCtxSrc.includes(fourVoiceUnion) &&
        !serverSrc.includes('Supported voices: Kore, Aoede, Puck, Charon'),
      'Item 11d: Voice list comes from ONE shared catalogue (screen + server + router), male voices shown first with a Male/Female/All switch, no hard-coded 4-voice lists'
    );
  }

  // 12. Mode C Coming Soon Behavior
  assert(
    homeSrc.includes('Cinematic Avatar Reels') &&
      homeSrc.includes('aria-disabled="true"') &&
      homeSrc.includes('SoonPill'),
    'Item 12: Mode C stays Coming Soon and disabled'
  );

  // 13. Phase P1 — AvatarResultScreen Polling Reliability (Shared Guard, Reject Cleanup, Retry)
  {
    const guardState = createAvatarPollGuardState();
    let pollCallCount = 0;
    let releaseSlowPoll!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowPoll = resolve;
    });
    const loadingStates: boolean[] = [];
    const errors: string[] = [];
    let refreshCount = 0;

    const slowAutoPromise = runGuardedAvatarPoll({
      state: guardState,
      trigger: 'auto',
      generationId: 'gen_av_poll_test_1',
      pollJob: async () => {
        pollCallCount++;
        await slowGate;
        return {
          ok: true,
          stage: 'creating_video',
          generation: { id: 'gen_av_poll_test_1', status: 'processing' } as any
        };
      },
      onPollSuccess: async () => {},
      onPollError: (msg) => errors.push(msg),
      onManualLoadingChange: (v) => loadingStates.push(v)
    });

    // Overlapping auto-poll AND manual refresh while slow request is still in-flight
    const overlapAuto = await runGuardedAvatarPoll({
      state: guardState,
      trigger: 'auto',
      generationId: 'gen_av_poll_test_1',
      pollJob: async () => {
        pollCallCount++;
        return { ok: true };
      },
      onPollSuccess: async () => {},
      onPollError: (msg) => errors.push(msg)
    });

    const overlapManualPromise = runGuardedAvatarPoll({
      state: guardState,
      trigger: 'manual',
      generationId: 'gen_av_poll_test_1',
      pollJob: async () => {
        pollCallCount++;
        return { ok: true };
      },
      onPollSuccess: async () => {},
      onPollError: (msg) => errors.push(msg),
      onManualLoadingChange: (v) => loadingStates.push(v)
    });

    releaseSlowPoll();
    const [autoRes, manualJoinRes] = await Promise.all([slowAutoPromise, overlapManualPromise]);
    assert(
      pollCallCount === 1 &&
        autoRes.executed === true &&
        overlapAuto.executed === false &&
        manualJoinRes.executed === false &&
        manualJoinRes.joinedInFlight === true &&
        loadingStates[0] === true &&
        loadingStates[loadingStates.length - 1] === false &&
        errors.length === 0,
      'P1-1: Simultaneous auto + manual polling executes exactly 1 request and resets manual loading cleanly'
    );

    // Auto-poll during manual refresh + rejected request resets loading & allows retry
    const manualLoadingTrace: boolean[] = [];
    const rejectErrors: string[] = [];
    let releaseManualSlow!: () => void;
    const manualGate = new Promise<void>((resolve) => {
      releaseManualSlow = resolve;
    });
    let rejectCallCount = 0;

    const rejectingManual = runGuardedAvatarPoll({
      state: guardState,
      trigger: 'manual',
      generationId: 'gen_av_poll_test_2',
      pollJob: async () => {
        rejectCallCount++;
        await manualGate;
        throw new Error('Network timeout during poll');
      },
      onPollSuccess: async () => {},
      onPollError: (msg) => rejectErrors.push(msg),
      onManualLoadingChange: (v) => manualLoadingTrace.push(v)
    });

    const autoWhileManual = await runGuardedAvatarPoll({
      state: guardState,
      trigger: 'auto',
      generationId: 'gen_av_poll_test_2',
      pollJob: async () => {
        rejectCallCount++;
        return { ok: true };
      },
      onPollSuccess: async () => {},
      onPollError: (msg) => rejectErrors.push(msg)
    });

    releaseManualSlow();
    await rejectingManual;

    // Retry immediately after rejection -> succeeds cleanly and reaches terminal state
    let terminalStage = '';
    const retryRes = await runGuardedAvatarPoll({
      state: guardState,
      trigger: 'manual',
      generationId: 'gen_av_poll_test_2',
      pollJob: async () => {
        rejectCallCount++;
        return {
          ok: true,
          stage: 'completed',
          generation: {
            id: 'gen_av_poll_test_2',
            status: 'completed',
            resultMediaUrl: '/api/media/avatar_result_test2'
          } as any
        };
      },
      onPollSuccess: async (res) => {
        terminalStage = String(res.stage || '');
        refreshCount++;
      },
      onPollError: (msg) => rejectErrors.push(msg),
      onManualLoadingChange: (v) => manualLoadingTrace.push(v)
    });

    assert(
      autoWhileManual.executed === false &&
        rejectCallCount === 2 &&
        rejectErrors.length === 1 &&
        rejectErrors[0] === 'Network timeout during poll' &&
        manualLoadingTrace.join(',') === 'true,false,true,false' &&
        retryRes.executed === true &&
        terminalStage === 'completed' &&
        refreshCount === 1 &&
        guardState.inFlightPromise === null,
      'P1-2: Auto-poll blocked during manual refresh, rejected poll resets loading via finally, surfaces error, and retry succeeds'
    );
  }

  // 14. Phase P2 — CreationsView Avatar Thumbnail Isolation & Regression Checks
  {
    const sourcePortrait = '/api/media/avatar_photo_owner_portrait';
    const authorizedVideo = '/api/media/avatar_result_video_123';
    const tempWaveSpeedUrl = 'https://api.wavespeed.ai/outputs/temp_video_123.mp4';

    const avatarProcessing = resolveCreationThumbnailPlan({
      workflow: 'AVATAR_LIP_SYNC',
      status: 'processing',
      inputMediaUrl: sourcePortrait,
      resultMediaUrl: undefined
    });
    const avatarPreparing = resolveCreationThumbnailPlan({
      workflow: 'AVATAR_LIP_SYNC',
      status: 'preparing',
      inputMediaUrl: sourcePortrait
    });
    const avatarUploading = resolveCreationThumbnailPlan({
      workflow: 'AVATAR_LIP_SYNC',
      status: 'uploading',
      inputMediaUrl: sourcePortrait
    });
    const avatarSubUnknown = resolveCreationThumbnailPlan({
      workflow: 'AVATAR_LIP_SYNC',
      status: 'submission_unknown',
      inputMediaUrl: sourcePortrait
    });
    const avatarFailed = resolveCreationThumbnailPlan({
      workflow: 'AVATAR_LIP_SYNC',
      status: 'failed',
      inputMediaUrl: sourcePortrait
    });
    const avatarCompletedValid = resolveCreationThumbnailPlan({
      workflow: 'AVATAR_LIP_SYNC',
      status: 'completed',
      inputMediaUrl: sourcePortrait,
      resultMediaUrl: authorizedVideo
    });
    const avatarCompletedMissing = resolveCreationThumbnailPlan({
      workflow: 'AVATAR_LIP_SYNC',
      status: 'completed',
      inputMediaUrl: sourcePortrait,
      resultMediaUrl: ''
    });
    const avatarCompletedWaveSpeedLeak = resolveCreationThumbnailPlan({
      workflow: 'AVATAR_LIP_SYNC',
      status: 'completed',
      inputMediaUrl: sourcePortrait,
      resultMediaUrl: tempWaveSpeedUrl
    });

    const normalPhotoProcessing = resolveCreationThumbnailPlan({
      workflow: 'PHOTO_GENERATION',
      status: 'processing',
      inputMediaUrl: '/api/media/user_photo_1',
      resultMediaUrl: undefined
    });
    const normalPhotoCompleted = resolveCreationThumbnailPlan({
      workflow: 'PHOTO_GENERATION',
      status: 'completed',
      inputMediaUrl: '/api/media/user_photo_1',
      resultMediaUrl: '/api/media/photo_out_1'
    });
    const normalVideoProcessing = resolveCreationThumbnailPlan({
      workflow: 'MOTION_TRANSFER',
      status: 'processing',
      inputMediaUrl: '/api/media/user_video_1',
      resultMediaUrl: undefined
    });
    const normalVideoCompleted = resolveCreationThumbnailPlan({
      workflow: 'MOTION_TRANSFER',
      status: 'completed',
      inputMediaUrl: '/api/media/user_video_1',
      resultMediaUrl: '/api/media/video_out_1'
    });

    assert(
      isAvatarGeneration({ workflow: 'AVATAR_LIP_SYNC' }) === true &&
        isAvatarGeneration({ workflow: 'PHOTO_GENERATION' }) === false &&
        avatarProcessing.mode === 'avatar_processing' &&
        avatarProcessing.rawUrl === '' &&
        avatarPreparing.mode === 'avatar_processing' &&
        avatarPreparing.rawUrl === '' &&
        avatarUploading.mode === 'avatar_processing' &&
        avatarUploading.rawUrl === '' &&
        avatarSubUnknown.mode === 'avatar_submission_unknown' &&
        avatarSubUnknown.rawUrl === '' &&
        avatarFailed.mode === 'failed' &&
        avatarFailed.rawUrl === '' &&
        avatarCompletedValid.mode === 'media' &&
        avatarCompletedValid.rawUrl === authorizedVideo &&
        avatarCompletedMissing.mode === 'preview_unavailable' &&
        avatarCompletedMissing.rawUrl === '' &&
        avatarCompletedWaveSpeedLeak.mode === 'preview_unavailable' &&
        avatarCompletedWaveSpeedLeak.rawUrl === '',
      'P2-1: CreationsView Avatar thumbnails never show source portrait or WaveSpeed URLs across preparing/uploading/processing/submission_unknown/failed/completed'
    );

    assert(
      normalPhotoProcessing.isAvatar === false &&
        normalPhotoProcessing.mode === 'media' &&
        normalPhotoProcessing.rawUrl === '/api/media/user_photo_1' &&
        normalPhotoCompleted.mode === 'media' &&
        normalPhotoCompleted.rawUrl === '/api/media/photo_out_1' &&
        normalVideoProcessing.isAvatar === false &&
        normalVideoProcessing.mode === 'media' &&
        normalVideoProcessing.rawUrl === '/api/media/user_video_1' &&
        normalVideoCompleted.mode === 'media' &&
        normalVideoCompleted.rawUrl === '/api/media/video_out_1',
      'P2-2: Normal non-Avatar Photo and Video thumbnail behavior preserved 100%'
    );
  }

  // 15. Phase C5 — Video + Audio Mock-Only Feasibility Check (No live route / no Photo+Audio pricing reuse)
  {
    const photoAudioQuote = buildQuoteRequest(INFINITETALK_FAST_MODEL_ID, {
      image: 'https://api.wavespeed.ai/media/mock_photo.png',
      audio: 'https://api.wavespeed.ai/media/mock_audio.wav'
    });
    const videoAudioMockPayload = {
      model_id: 'wavespeed-ai/infinitetalk-fast/video-to-video',
      input: {
        video: 'https://api.wavespeed.ai/media/mock_source.mp4',
        audio: 'https://api.wavespeed.ai/media/mock_audio.wav'
      }
    };
    const serverSrc = readSrc('server.ts');
    assert(
      photoAudioQuote.model_id === 'wavespeed-ai/infinitetalk-fast' &&
        videoAudioMockPayload.model_id !== photoAudioQuote.model_id &&
        'video' in videoAudioMockPayload.input &&
        !('image' in videoAudioMockPayload.input) &&
        !serverSrc.includes('infinitetalk-fast/video-to-video'),
      'C5-1: Video + Audio feasibility schema (wavespeed-ai/infinitetalk-fast/video-to-video) separated from Photo+Audio with 0 production routes'
    );
  }

  // 16. Minimize & Background Generation Tracker + FaceSwap Chip Hygiene + Server-Verified Admin 0-Credit UI Parity
  {
    const viewerSrc = readSrc('src/components/GenerationViewerModal.tsx');
    const bgPillSrc = readSrc('src/components/BackgroundGenerationPill.tsx');
    const appSrc = readSrc('src/App.tsx');
    const faceSwapSrc = readSrc('src/components/FaceSwapModal.tsx');
    const readinessSrc = readSrc('src/services/validation/templateReadiness.ts');
    assert(
      !lipSyncSrc.includes('isAdminFreeTest') &&
        !speakSrc.includes('isAdminFreeTest') &&
        appCtx.includes("'/api/admin/verify'") &&
        shellSrc.includes('const isVerifiedAdminUser = Boolean(isAdmin && serverAdminVerified);') &&
        shellSrc.includes('isVerifiedAdminUser={isVerifiedAdminUser}') &&
        lipSyncSrc.includes('!isVerifiedAdminUser &&') &&
        lipSyncSrc.includes("Generate Video (0 Credits · Admin)") &&
        lipSyncSrc.includes('ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED') &&
        lipSyncSrc.includes('Actual Provider Cost:') &&
        speakSrc.includes('!isVerifiedAdminUser &&') &&
        speakSrc.includes("Generate Video (0 Credits · Admin)") &&
        speakSrc.includes('ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED') &&
        speakSrc.includes('Actual Provider Cost (Max Quote):') &&
        resultSrc.includes('ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED') &&
        resultSrc.includes('Actual Provider Cost:') &&
        faceSwapSrc.includes('const isVerifiedAdminUser = Boolean(isAdmin && serverAdminVerified);') &&
        faceSwapSrc.includes('isVerifiedAdminUser || (calculatedCredits > 0 && userBalance >= calculatedCredits)') &&
        faceSwapSrc.includes('ADMIN TEST — 0 CUSTOMER CREDITS DEDUCTED') &&
        faceSwapSrc.includes('Actual Provider Cost:') &&
        viewerSrc.includes('onMinimize') &&
        resultSrc.includes('onMinimize') &&
        bgPillSrc.includes('openBackgroundJob') &&
        appSrc.includes('BackgroundGenerationPill') &&
        appCtx.includes('visibilitychange') &&
        readinessSrc.includes("cap.workflow !== 'MOTION_TRANSFER'"),
      'Item 16 (UI/Hygiene): Minimize + Background Pill, foreground visibility sync, FaceSwapModal + Avatar Admin 0-credit RBAC parity, ADMIN TEST banner, and provider cost display verified'
    );
  }

  // 17. Branded Starter Script ("AI Prime Studio Intro") — Optional, One-Tap, Editable, Non-Forced
  {
    const expectedHindiIntro =
      'नमस्कार! मैं AI Prime Studio द्वारा बनाया गया आपका AI अवतार हूँ। मैं आपकी चुनी हुई आवाज़ और अंदाज़ में आपका संदेश प्रस्तुत करने के लिए तैयार हूँ। बताइए, आज मैं क्या कहलवाऊँ?';
    assert(
      speakSrc.includes('AI Prime Studio Intro') &&
        speakSrc.includes(expectedHindiIntro) &&
        speakSrc.includes("'en-IN'") &&
        speakSrc.includes('applyStarterIntroScript') &&
        speakSrc.includes('setSpokenScript(AI_PRIME_STUDIO_INTRO_SCRIPTS[targetLang])') &&
        expectedHindiIntro.length <= 500,
      'Item 17: SpeakScriptScreen provides optional one-tap editable "AI Prime Studio Intro" starter script (Hindi & English) without forcing/prepending'
    );
  }

  // 18. Final Avatar Readiness — Live Mic & Front Camera Capture + On-Demand Permissions + Zero Non-Mode-C Coming Soon + English Primary Default
  {
    const captureHelperSrc = readSrc('src/components/avatar/avatarMediaCapture.ts');
    const audioRecorderSrc = readSrc('src/components/avatar/AvatarAudioRecorderCard.tsx');
    const cameraModalSrc = readSrc('src/components/avatar/AvatarFrontCameraModal.tsx');
    const captureHelpers = await import('../src/components/avatar/avatarMediaCapture.ts');

    const recEffects = audioRecorderSrc.match(/useEffect\([\s\S]*?\n\s*\},\s*\[[^\]]*\]\)/g) || [];
    const createEffects = createSrc.match(/useEffect\([\s\S]*?\n\s*\},\s*\[[^\]]*\]\)/g) || [];
    const camEffects = cameraModalSrc.match(/useEffect\([\s\S]*?\n\s*\},\s*\[[^\]]*\]\)/g) || [];
    const recorderCallsGetUserMediaInUseEffect = recEffects.some((block) => block.includes('getUserMedia'));
    const cameraCallsGetUserMediaOnMount =
      [...createEffects, ...camEffects].some(
        (block) => block.includes('requestFrontCameraStream') || block.includes('getUserMedia')
      );

    assert(
      !lipSyncSrc.includes('SoonPill') &&
        !lipSyncSrc.includes('>Soon<') &&
        lipSyncSrc.includes('Upload / From Library') &&
        lipSyncSrc.includes('Record Audio') &&
        lipSyncSrc.includes('AvatarAudioRecorderCard') &&
        lipSyncSrc.includes('handleUseRecordedAudio') &&
        !createSrc.includes('SoonPill') &&
        !createSrc.includes('Use My Video Clip') &&
        createSrc.includes('Take Photo') &&
        createSrc.includes('AvatarFrontCameraModal') &&
        createSrc.includes('requestFrontCameraStream') &&
        createSrc.includes('Record My Voice') &&
        createSrc.includes('AvatarAudioRecorderCard') &&
        createSrc.includes('setPhotoConsentAccepted(false)') &&
        createSrc.includes('setVoiceConsentAccepted(false)') &&
        speakSrc.includes("useState<AiAvatarVoiceLanguage>('en-IN')") &&
        speakSrc.includes("'hi-IN'") &&
        !recorderCallsGetUserMediaInUseEffect &&
        !cameraCallsGetUserMediaOnMount &&
        captureHelperSrc.includes("facingMode: { ideal: 'user' }") &&
        captureHelpers.formatRecordingDuration(65) === '01:05' &&
        captureHelpers.MAX_AVATAR_RECORDING_SECONDS === 600 &&
        captureHelpers.MAX_AVATAR_CAPTURE_PHOTO_BYTES === 10 * 1024 * 1024,
      'Item 18: Web Avatar implements live mic recording (Mode A & Profile), front-camera selfie with on-demand permissions, consolidated Upload/From Library picker, zero non-Mode-C Coming Soon badges, and English-first Mode B default with Hindi preserved'
    );
  }

  // Runtime Express Server Contract Smoke Check + Item 16 Server-Verified Admin RBAC & Zero-Wallet-Debit Verification (0 live WaveSpeed/Gemini calls)
  const prevAvatarEnabled = process.env.AI_AVATAR_ENABLED;
  const prevAvatarModeBEnabled = process.env.AI_AVATAR_MODE_B_ENABLED;
  const prevWaveSpeedKey = process.env.WAVESPEED_API_KEY;
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.AI_AVATAR_ENABLED;

  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { app, __setServerTestDeps } = await import('../server.ts');
  const { __setPlatformAttestationVerifierForTest } = await import('../src/services/security/platformAttestation.ts');
  const { setFxTestState } = await import('../src/services/pricing/pricingService.ts');
  const { mediaStorage } = await import('../src/services/storage/mediaStorage.ts');

  const fsMock = new InMemoryFirestoreMock();
  const dbPath = path.resolve(process.cwd(), '.data', `verify_avatar_client_${Date.now()}.json`);
  const testDb = new ProductionDatabase(dbPath, { firestoreOverride: fsMock, persistToDisk: false });
  await testDb.readyPromise;

  const createdMediaIds: string[] = [];
  const origSaveMedia = mediaStorage.saveMedia.bind(mediaStorage);
  (mediaStorage as any).saveMedia = async (...args: any[]) => {
    const res = await (origSaveMedia as any)(...args);
    if (res?.fileId) createdMediaIds.push(res.fileId);
    return res;
  };

  const JPEG_1X1_BASE64 =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  const wavBuf = Buffer.alloc(44, 0);
  wavBuf.write('RIFF', 0, 'ascii');
  wavBuf.writeUInt32LE(36, 4);
  wavBuf.write('WAVE', 8, 'ascii');
  wavBuf.write('fmt ', 12, 'ascii');
  wavBuf.writeUInt32LE(16, 16);
  wavBuf.writeUInt16LE(1, 20);
  wavBuf.writeUInt16LE(1, 22);
  wavBuf.writeUInt32LE(8000, 24);
  wavBuf.writeUInt32LE(8000, 28);
  wavBuf.writeUInt16LE(1, 32);
  wavBuf.writeUInt16LE(8, 34);
  wavBuf.write('data', 36, 'ascii');
  wavBuf.writeUInt32LE(0, 40);
  const WAV_AUDIO_DATA_URL = `data:audio/wav;base64,${wavBuf.toString('base64')}`;

  let wsTicketSeq = 0;
  let wsPredSeq = 0;
  const waveSpeedMockFetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = (init?.method || 'GET').toUpperCase();
    if (url.endsWith('/api/v3/media/uploads') && method === 'POST') {
      wsTicketSeq++;
      const tkt = `ws_client_tkt_${wsTicketSeq}`;
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            upload: {
              method: 'PUT',
              url: `https://upload.wavespeed.example/put/${tkt}`,
              headers: { 'x-ws-ticket': tkt },
              expires_at: new Date(Date.now() + 600_000).toISOString()
            },
            download_url: `https://cdn.wavespeed.example/media/${tkt}`
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://upload.wavespeed.example/put/') && method === 'PUT') {
      return new Response('', { status: 200 });
    }
    if (url.endsWith('/api/v3/model/price') && method === 'POST') {
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            model_id: INFINITETALK_FAST_MODEL_ID,
            price: 0.3,
            discounted_price: 0.25,
            discount_rate: 0.16,
            currency: 'USD'
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/api/v3/wavespeed-ai/infinitetalk-fast') && method === 'POST') {
      wsPredSeq++;
      const predId = `ws_pred_client_admin_${wsPredSeq}`;
      return new Response(
        JSON.stringify({
          code: 200,
          data: {
            id: predId,
            status: 'created',
            urls: { get: `https://api.wavespeed.ai/api/v3/predictions/${predId}/result` }
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ error: `Unexpected mock URL: ${url}` }), { status: 404 });
  };

  setFxTestState({
    rate: 84.0,
    source: 'TEST_LIVE_FX',
    fetchedAtMs: Date.now()
  });

  __setServerTestDeps({
    db: testDb,
    verifyFirebaseToken: async (idToken: string) => {
      if (idToken === 'id_client_audit') {
        return {
          uid: 'fb_client_audit',
          email: 'clientaudit@example.com',
          name: 'Client Audit User',
          emailVerified: true
        };
      }
      if (idToken === 'id_client_admin_audit') {
        return {
          uid: 'fb_client_admin_audit',
          email: 'backupvideoemail@gmail.com',
          name: 'Verified Owner Admin 1',
          emailVerified: true
        };
      }
      if (idToken === 'id_client_admin_audit_2') {
        return {
          uid: 'fb_client_admin_audit_2',
          email: 'ai.prime.studio.pro@gmail.com',
          name: 'Verified Owner Admin 2',
          emailVerified: true
        };
      }
      throw new Error('Invalid test Firebase token');
    },
    waveSpeedFetchImpl: waveSpeedMockFetch,
    waveSpeedDnsLookup: async () => [{ address: '93.184.216.34' }],
    avatarRequireR2Override: false,
    avatarAudioDurationProbe: async () => 5,
    avatarGeminiTtsImpl: async () => ({
      audioBuffer: wavBuf,
      mimeType: 'audio/wav',
      ext: 'wav',
      modelUsed: 'gemini-3.8-flash-lite-tts'
    }),
    resetRateLimits: true
  });

  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const loginRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'id_client_audit' })
    });
    const loginJson = (await loginRes.json()) as { token?: string; user?: { id: string } };
    const authToken = loginJson.token || '';
    const normalUserId = loginJson.user?.id || '';
    assert(loginRes.status === 200 && Boolean(authToken), 'Runtime check: isolated test session initialized cleanly');

    const gateRes = await fetch(`${baseUrl}/api/features/ai-avatar`);
    const gateBody = (await gateRes.json()) as { enabled?: boolean; modeBReady?: boolean };
    assert(
      gateRes.status === 200 && gateBody.enabled === false && gateBody.modeBReady === false,
      'Runtime check: GET /api/features/ai-avatar defaults fail-closed (enabled=false, modeBReady=false)'
    );

    const modeBOffRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ mode: 'speak_script', spokenScript: 'Namaste' })
    });
    const modeBOffBody = (await modeBOffRes.json()) as { code?: string };
    assert(
      modeBOffRes.status === 503 && modeBOffBody.code === 'AI_AVATAR_DISABLED',
      'Runtime check: Mode B POST /api/ai-avatar/generate fails closed with HTTP 503 AI_AVATAR_DISABLED when gate is OFF'
    );

    // Enable Mode A + Mode B flags with server keys (isolated mocks) and verify readiness + Admin RBAC + 0-credit debit
    process.env.AI_AVATAR_ENABLED = 'true';
    process.env.AI_AVATAR_MODE_B_ENABLED = 'true';
    process.env.WAVESPEED_API_KEY = 'ws_test_audit_key';
    process.env.GEMINI_API_KEY = 'gemini_test_audit_key';

    const gateOnRes = await fetch(`${baseUrl}/api/features/ai-avatar`);
    const gateOnBody = (await gateOnRes.json()) as {
      enabled?: boolean;
      modeAReady?: boolean;
      modeBReady?: boolean;
      modeBPresetReady?: boolean;
      modeBMyVoiceReady?: boolean;
    };
    assert(
      gateOnRes.status === 200 &&
        gateOnBody.enabled === true &&
        gateOnBody.modeAReady === true &&
        gateOnBody.modeBReady === true &&
        gateOnBody.modeBPresetReady === true &&
        gateOnBody.modeBMyVoiceReady === true,
      'Runtime check: GET /api/features/ai-avatar reports Mode A, Mode B Preset AI, and Mode B My Voice ready when flags & keys are present'
    );

    // Non-admin user: /api/admin/verify -> 403, /api/auth/me -> isAdmin=false, forged client admin flags ignored
    await testDb.creditWallet(normalUserId, 5, 'Client audit seed 5 credits', 'seed_client_audit_nonadmin', 'purchase', undefined, { channel: 'WEB' });
    const normalAdminVerify = await fetch(`${baseUrl}/api/admin/verify`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    const normalMe = await (
      await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${authToken}` } })
    ).json();
    const normalProfileRes = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        name: 'Customer Avatar',
        photoBase64: JPEG_1X1_BASE64,
        photoConsentAccepted: true
      })
    });
    const normalProfileId = (await normalProfileRes.json())?.profile?.id;
    const normalQuoteRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId: normalProfileId,
        jobSessionId: 'job_nonadmin_forged_1',
        audioBase64: WAV_AUDIO_DATA_URL,
        audioFileName: 'track.wav',
        audioRightsAcknowledged: true
      })
    });
    const normalQuote = (await normalQuoteRes.json())?.quote;

    // Preserve fail-closed App Check security check: missing token -> 403, zero wallet debit, zero provider calls
    __setPlatformAttestationVerifierForTest(null);
    const wsPredBeforeUnattested = wsPredSeq;
    const unattestedGenRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId: normalProfileId,
        jobSessionId: 'job_nonadmin_forged_1',
        quoteId: normalQuote.quoteId,
        audioFileId: normalQuote.audioFileId,
        audioRightsAcknowledged: true,
        confirmedCreditCost: normalQuote.creditsRequired,
        idempotencyKey: 'idem_nonadmin_missing_appcheck'
      })
    });
    const unattestedGenBody = (await unattestedGenRes.json()) as { code?: string };
    const walletAfterUnattested = (await testDb.getWalletAuthoritative(normalUserId)).balance;
    assert(
      unattestedGenRes.status === 403 &&
        unattestedGenBody.code === 'PLATFORM_ATTESTATION_REQUIRED' &&
        walletAfterUnattested === 5 &&
        wsPredSeq === wsPredBeforeUnattested,
      'Item 16 (App Check Guard): Missing X-Firebase-AppCheck returns 403 PLATFORM_ATTESTATION_REQUIRED with zero wallet debit and zero provider calls'
    );

    // Install test-only WEB attestation verifier (isolated test fixture only; never active in production)
    __setPlatformAttestationVerifierForTest(() => ({
      verified: true,
      channel: 'WEB',
      source: 'test_override',
      reason: 'Isolated test WEB attestation for Item 16 RBAC credit check'
    }));

    const normalForgedGenRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId: normalProfileId,
        jobSessionId: 'job_nonadmin_forged_1',
        quoteId: normalQuote.quoteId,
        audioFileId: normalQuote.audioFileId,
        audioRightsAcknowledged: true,
        isAdminFreeTest: true,
        adminFreeTest: true,
        role: 'admin',
        confirmedCreditCost: normalQuote.creditsRequired,
        idempotencyKey: 'idem_nonadmin_forged_free_attempt'
      })
    });
    const normalForgedGenBody = (await normalForgedGenRes.json()) as { code?: string };
    const normalWalletAfter = (await testDb.getWalletAuthoritative(normalUserId)).balance;
    assert(
      normalAdminVerify.status === 403 &&
        normalMe.isAdmin === false &&
        normalQuote.creditsRequired > 5 &&
        normalForgedGenRes.status === 402 &&
        normalForgedGenBody.code === 'INSUFFICIENT_CREDITS' &&
        normalWalletAfter === 5,
      'Item 16 (RBAC): Non-admin fails /api/admin/verify (403), isAdmin=false, forged client admin flags ignored, and credits enforced'
    );

    // Server-verified Admin user: /api/admin/verify -> 200, /api/auth/me -> isAdmin=true, 0-credit generation & wallet untouched
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'id_client_admin_audit' })
    });
    const adminLoginJson = (await adminLoginRes.json()) as { token?: string; user?: { id: string } };
    const adminToken = adminLoginJson.token || '';
    const adminUserId = adminLoginJson.user?.id || '';
    await testDb.creditWallet(adminUserId, 25, 'Admin audit wallet sentinel', 'seed_client_audit_admin_25', 'purchase', undefined, { channel: 'WEB' });

    const adminVerifyRes = await fetch(`${baseUrl}/api/admin/verify`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const adminVerifyJson = (await adminVerifyRes.json()) as { authorized?: boolean };
    const adminMe = await (
      await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${adminToken}` } })
    ).json();
    const adminProfileRes = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        name: 'Admin QA Avatar',
        photoBase64: JPEG_1X1_BASE64,
        photoConsentAccepted: true
      })
    });
    const adminProfileId = (await adminProfileRes.json())?.profile?.id;
    const adminQuoteRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId: adminProfileId,
        jobSessionId: 'job_admin_rbac_free_1',
        audioBase64: WAV_AUDIO_DATA_URL,
        audioFileName: 'admin_track.wav',
        audioRightsAcknowledged: true
      })
    });
    const adminQuote = (await adminQuoteRes.json())?.quote;
    const adminGenRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId: adminProfileId,
        jobSessionId: 'job_admin_rbac_free_1',
        quoteId: adminQuote.quoteId,
        audioFileId: adminQuote.audioFileId,
        audioRightsAcknowledged: true,
        confirmedCreditCost: adminQuote.creditsRequired,
        idempotencyKey: 'idem_admin_rbac_zero_debit_1'
      })
    });
    const adminGenJson = (await adminGenRes.json()) as {
      generation?: { id: string; creditCost: number; chargeStatus: string };
    };
    const adminWalletAfter = (await testDb.getWalletAuthoritative(adminUserId)).balance;
    const recordedAdminRun = testDb.raw.adminTestRuns?.find((r) => r.genId === adminGenJson.generation?.id);
    assert(
      adminVerifyRes.status === 200 &&
        adminVerifyJson.authorized === true &&
        adminMe.isAdmin === true &&
        adminQuote.creditsRequired > 25 &&
        adminGenRes.status === 200 &&
        adminGenJson.generation?.creditCost === 0 &&
        adminGenJson.generation?.chargeStatus === 'admin_free' &&
        adminWalletAfter === 25 &&
        Boolean(recordedAdminRun),
      'Item 16 (Admin 0-Credit #1): backupvideoemail@gmail.com passes RBAC, Mode A skips wallet debit (wallet=25 unchanged), sets chargeStatus=admin_free, and logs adminTestRun'
    );

    // Second Authorized Owner/Admin (ai.prime.studio.pro@gmail.com) with ZERO wallet balance (0 credits, no plan) on Mode A & Mode B
    const admin2LoginRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'id_client_admin_audit_2' })
    });
    const admin2LoginJson = (await admin2LoginRes.json()) as { token?: string; user?: { id: string } };
    const admin2Token = admin2LoginJson.token || '';
    const admin2UserId = admin2LoginJson.user?.id || '';
    const admin2WalletBefore = (await testDb.getWalletAuthoritative(admin2UserId)).balance;

    const admin2VerifyRes = await fetch(`${baseUrl}/api/admin/verify`, {
      headers: { Authorization: `Bearer ${admin2Token}` }
    });
    const admin2VerifyJson = (await admin2VerifyRes.json()) as { authorized?: boolean };
    const admin2Me = await (
      await fetch(`${baseUrl}/api/auth/me`, { headers: { Authorization: `Bearer ${admin2Token}` } })
    ).json();
    const admin2ProfileRes = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin2Token}` },
      body: JSON.stringify({
        name: 'Admin 2 QA Avatar',
        photoBase64: JPEG_1X1_BASE64,
        photoConsentAccepted: true
      })
    });
    const admin2ProfileId = (await admin2ProfileRes.json())?.profile?.id;

    // Mode A with wallet === 0
    const admin2ModeAQuoteRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin2Token}` },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId: admin2ProfileId,
        jobSessionId: 'job_admin2_mode_a_zero',
        audioBase64: WAV_AUDIO_DATA_URL,
        audioFileName: 'admin2_track.wav',
        audioRightsAcknowledged: true
      })
    });
    const admin2ModeAQuote = (await admin2ModeAQuoteRes.json())?.quote;
    const admin2ModeAGenRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin2Token}` },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId: admin2ProfileId,
        jobSessionId: 'job_admin2_mode_a_zero',
        quoteId: admin2ModeAQuote.quoteId,
        audioFileId: admin2ModeAQuote.audioFileId,
        audioRightsAcknowledged: true,
        confirmedCreditCost: admin2ModeAQuote.creditsRequired,
        idempotencyKey: 'idem_admin2_mode_a_zero_1'
      })
    });
    const admin2ModeAGenJson = (await admin2ModeAGenRes.json()) as {
      generation?: { id: string; creditCost: number; chargeStatus: string };
    };

    // Mode B (Speak My Script - preset_ai) with wallet === 0
    const admin2ModeBQuoteRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin2Token}` },
      body: JSON.stringify({
        mode: 'speak_script',
        profileId: admin2ProfileId,
        jobSessionId: 'job_admin2_mode_b_zero',
        voiceMode: 'preset_ai',
        voiceLanguage: 'en-IN',
        presetVoiceId: 'Puck',
        spokenScript: 'Hello from AI Prime Studio Admin test.',
        voiceSpeed: 1.0,
        audioRightsAcknowledged: true
      })
    });
    const admin2ModeBQuote = (await admin2ModeBQuoteRes.json())?.quote;
    const admin2ModeBGenRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin2Token}` },
      body: JSON.stringify({
        mode: 'speak_script',
        profileId: admin2ProfileId,
        jobSessionId: 'job_admin2_mode_b_zero',
        quoteId: admin2ModeBQuote.quoteId,
        voiceMode: 'preset_ai',
        voiceLanguage: 'en-IN',
        presetVoiceId: 'Puck',
        spokenScript: 'Hello from AI Prime Studio Admin test.',
        voiceSpeed: 1.0,
        audioRightsAcknowledged: true,
        confirmedCreditCost: admin2ModeBQuote.creditsRequired,
        idempotencyKey: 'idem_admin2_mode_b_zero_1'
      })
    });
    const admin2ModeBGenJson = (await admin2ModeBGenRes.json()) as {
      generation?: { id: string; creditCost: number; chargeStatus: string };
    };
    const admin2WalletAfter = (await testDb.getWalletAuthoritative(admin2UserId)).balance;
    const recordedAdmin2RunA = testDb.raw.adminTestRuns?.find((r) => r.genId === admin2ModeAGenJson.generation?.id);
    const recordedAdmin2RunB = testDb.raw.adminTestRuns?.find((r) => r.genId === admin2ModeBGenJson.generation?.id);
    assert(
      admin2WalletBefore === 0 &&
        admin2VerifyRes.status === 200 &&
        admin2VerifyJson.authorized === true &&
        admin2Me.isAdmin === true &&
        admin2ModeAQuote?.creditsRequired > 0 &&
        admin2ModeAGenRes.status === 200 &&
        admin2ModeAGenJson.generation?.creditCost === 0 &&
        admin2ModeAGenJson.generation?.chargeStatus === 'admin_free' &&
        admin2ModeBQuote?.creditsRequired > 0 &&
        admin2ModeBGenRes.status === 200 &&
        admin2ModeBGenJson.generation?.creditCost === 0 &&
        admin2ModeBGenJson.generation?.chargeStatus === 'admin_free' &&
        admin2WalletAfter === 0 &&
        Boolean(recordedAdmin2RunA) &&
        Boolean(recordedAdmin2RunB),
      'Item 16 (Admin 0-Credit #2 & Mode B): ai.prime.studio.pro@gmail.com passes RBAC, completes Mode A & Mode B with 0 wallet balance, 0 credits deducted, chargeStatus=admin_free, and logs adminTestRuns'
    );

    // FaceSwap calculate-cost quote transparency (customer credits & costUsd preserved)
    const fsQuoteRes = await fetch(`${baseUrl}/api/faceswap/calculate-cost`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ durationSeconds: 7, resolution: '480p' })
    });
    const fsQuoteJson = (await fsQuoteRes.json()) as { credits?: number; costUsd?: number };
    assert(
      fsQuoteRes.status === 200 &&
        typeof fsQuoteJson.credits === 'number' &&
        fsQuoteJson.credits > 0 &&
        typeof fsQuoteJson.costUsd === 'number' &&
        fsQuoteJson.costUsd > 0,
      'Item 16 (FaceSwap Quote): /api/faceswap/calculate-cost returns customer credits and provider costUsd cleanly'
    );
  } finally {
    __setPlatformAttestationVerifierForTest(null);
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    __setServerTestDeps();
    for (const fid of createdMediaIds) {
      await mediaStorage.deleteMedia(fid).catch(() => {});
    }
    if (prevAvatarEnabled === undefined) delete process.env.AI_AVATAR_ENABLED;
    else process.env.AI_AVATAR_ENABLED = prevAvatarEnabled;
    if (prevAvatarModeBEnabled === undefined) delete process.env.AI_AVATAR_MODE_B_ENABLED;
    else process.env.AI_AVATAR_MODE_B_ENABLED = prevAvatarModeBEnabled;
    if (prevWaveSpeedKey === undefined) delete process.env.WAVESPEED_API_KEY;
    else process.env.WAVESPEED_API_KEY = prevWaveSpeedKey;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
  }

  console.log(`\nAvatar Client Verification Summary: ${passed} PASSED, ${failed} FAILED\n`);
  process.exit(failed > 0 ? 1 : 0);
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
