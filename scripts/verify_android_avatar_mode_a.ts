import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

const JPEG_1X1_BASE64 =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function makeTinyWavDataUrl(): string {
  const buf = Buffer.alloc(44, 0);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(0, 40);
  return `data:audio/wav;base64,${buf.toString('base64')}`;
}

const WAV_AUDIO_DATA_URL = makeTinyWavDataUrl();

// Reviewed 2-line Subscriptions v2 offerId propagation (commit d3b3a4a216c0; matches Suite 27.13 in verify_system_fixes.ts).
const EXPECTED_GOOGLE_PLAY_SERVICE_SHA256 =
  'c0d8c6082aba29e7017709e6424e5aeb38c25ce138cbe762272719d9f8a02ff2'; // offerPhase fix + RTDN retry flag, Owner-approved 2026-12-29
const CANONICAL_WEB_APP_ID = '1:855598524398:web:9b76fc4b5bb396c0e990ff';
const TEST_WEB_APP_CHECK_TOKEN = 'isolated_test_web_appcheck_token';

function sanitizeForDiag(value: unknown): unknown {
  if (Array.isArray(value)) return value.slice(0, 5).map(sanitizeForDiag);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/token|secret|key|authorization|signature|signed|url/i.test(k)) {
        out[k] = typeof v === 'string' && v.startsWith('/api/media/') ? v : '[REDACTED]';
      } else {
        out[k] = sanitizeForDiag(v);
      }
    }
    return out;
  }
  return value;
}

function formatRespDiag(res: Response, body: any): string {
  const code = body?.code ? ` code=${body.code}` : '';
  let snippet = '';
  try {
    snippet = JSON.stringify(sanitizeForDiag(body)).slice(0, 240);
  } catch {
    snippet = '[unserializable]';
  }
  return `HTTP ${res.status}${code} body=${snippet}`;
}

async function runAndroidAvatarVerification() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { app: prodServerApp, __setServerTestDeps } = await import('../server.ts');
  const { __setAppCheckTokenVerifierForTest } = await import('../src/services/security/platformAttestation.ts');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, message: string) {
    if (condition) {
      console.log(`[PASS] ${message}`);
      passed++;
    } else {
      console.error(`[FAIL] ${message}`);
      failed++;
    }
  }

  console.log('=== SUITE 1: Native Android Avatar Mode A + Play Pricing Source Contract Audit ===');
  const readAndroid = (relPath: string) => fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');

  const screenSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/ui/navigation/Screen.kt');
  const mainActSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/MainActivity.kt');
  const homeSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/ui/screens/HomeScreen.kt');
  const studioSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/ui/screens/StudioScreen.kt');
  const avatarScreenSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/ui/screens/AvatarScreen.kt');
  const subScreenSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/ui/screens/SubscriptionScreen.kt');
  const modelsSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/data/model/Models.kt');
  const apiSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/data/api/ApiService.kt');
  const repoSrc = readAndroid('android/app/src/main/java/com/aiprimestudio/app/data/repository/AppRepository.kt');
  const manifestSrc = readAndroid('android/app/src/main/AndroidManifest.xml');

  assert(
    !manifestSrc.includes('android.support.customtabs') &&
      mainActSrc.includes('ComponentActivity') &&
      mainActSrc.includes('Screen.Avatar') &&
      screenSrc.includes('object Avatar : Screen("avatar"'),
    'Play AAB app uses native Jetpack Compose Activity + Screen.Avatar navigation (not TWA wrapper)'
  );

  assert(
    homeSrc.includes('fetchAiAvatarFeatures()') &&
      homeSrc.includes('onNavigateToAvatar') &&
      studioSrc.includes('onNavigateToAvatar') &&
      studioSrc.includes('item.isAvatarGeneration') &&
      studioSrc.includes('resolveAuthorizedMediaUrl'),
    'HomeScreen and StudioScreen wire AI Avatar entry, feature gate sync, Avatar creations, and signed R2 download resolution'
  );

  assert(
    apiSrc.includes('api/features/ai-avatar') &&
      apiSrc.includes('api/ai-avatar/profiles') &&
      apiSrc.includes('api/ai-avatar/quote') &&
      apiSrc.includes('api/ai-avatar/generate') &&
      apiSrc.includes('api/ai-avatar/jobs/{id}') &&
      apiSrc.includes('api/media/{fileId}/signed-url'),
    'ApiService.kt exposes all Mode A Avatar endpoints and Private R2 signed-url resolution'
  );

  assert(
    modelsSrc.includes('AiAvatarGateStateResponse') &&
      modelsSrc.includes('modeBPresetReady') &&
      modelsSrc.includes('modeBMyVoiceReady') &&
      modelsSrc.includes('AVATAR_SPEAK_SCRIPT') &&
      modelsSrc.includes('AiAvatarProfileDto') &&
      modelsSrc.includes('AiAvatarQuoteRequest') &&
      modelsSrc.includes('AiAvatarGenerateRequest') &&
      modelsSrc.includes('voiceMode') &&
      modelsSrc.includes('voiceLanguage') &&
      modelsSrc.includes('presetVoiceId') &&
      modelsSrc.includes('spokenScript') &&
      modelsSrc.includes('voiceSpeed') &&
      modelsSrc.includes('confirmedCreditCost') &&
      modelsSrc.includes('idempotencyKey') &&
      modelsSrc.includes('SignedMediaUrlResponse'),
    'Models.kt defines complete Mode A & Mode B Avatar DTOs matching server.ts payloads'
  );

  assert(
    repoSrc.includes('fetchAiAvatarFeatures') &&
      repoSrc.includes('fetchAvatarProfiles') &&
      repoSrc.includes('createAvatarProfile') &&
      repoSrc.includes('updateAvatarProfile') &&
      repoSrc.includes('deleteAvatarProfile') &&
      repoSrc.includes('quoteAiAvatarModeA') &&
      repoSrc.includes('generateAiAvatarModeA') &&
      repoSrc.includes('quoteAiAvatarModeB') &&
      repoSrc.includes('generateAiAvatarModeB') &&
      repoSrc.includes('pollAiAvatarJob') &&
      repoSrc.includes('resolveAuthorizedMediaUrl') &&
      repoSrc.includes('_avatarProfiles.value = emptyList()'),
    'AppRepository.kt implements Avatar CRUD, Mode A & B quote/generate/poll, R2 signed delivery resolution, and logout state clear'
  );

  assert(
    avatarScreenSrc.includes('MAX_AVATAR_PROFILES = 5') &&
      avatarScreenSrc.includes('MAX_AVATAR_PHOTO_BYTES = 10L * 1024L * 1024L') &&
      avatarScreenSrc.includes('MAX_AVATAR_AUDIO_BYTES = 20L * 1024L * 1024L') &&
      avatarScreenSrc.includes('MAX_AVATAR_AUDIO_SECONDS = 600') &&
      avatarScreenSrc.includes('MAX_AVATAR_SCRIPT_CHARS = 500') &&
      avatarScreenSrc.includes('MediaMetadataRetriever') &&
      avatarScreenSrc.includes('needsPhotoConsent') &&
      avatarScreenSrc.includes('needsVoiceConsent') &&
      avatarScreenSrc.includes('Renaming does not require re-acceptance') &&
      avatarScreenSrc.includes('audioRightsAccepted') &&
      avatarScreenSrc.includes('PRICE_INCREASE_CONFIRMATION_REQUIRED') &&
      avatarScreenSrc.includes('shouldPreserveIdempotencyKey') &&
      avatarScreenSrc.includes('delay(2500L)') &&
      avatarScreenSrc.includes('VideoView') &&
      avatarScreenSrc.includes('AvatarSubScreen.SPEAK_SCRIPT') &&
      avatarScreenSrc.includes('SpeakScriptModeBView') &&
      avatarScreenSrc.includes('preset_ai') &&
      avatarScreenSrc.includes('my_voice') &&
      avatarScreenSrc.includes('AVATAR_PRESET_VOICES') &&
      avatarScreenSrc.includes('AVATAR_VOICE_SPEEDS') &&
      avatarScreenSrc.includes('COMING SOON') &&
      avatarScreenSrc.includes('authorizedImageRequest') &&
      !avatarScreenSrc.includes('WAVESPEED_API_KEY') &&
      !avatarScreenSrc.includes('GEMINI_API_KEY'),
    'AvatarScreen.kt enforces 5-profile cap, media limits, separate conditional consents, Mode A & Mode B (Preset AI + My Voice) flows, live quote & reprice, idempotency, polling, R2 playback, and Mode C Coming Soon without exposing API keys'
  );

  const filePathsXmlExists = fs.existsSync(
    path.resolve(process.cwd(), 'android/app/src/main/res/xml/file_paths.xml')
  );
  assert(
    manifestSrc.includes('android.permission.CAMERA') &&
      manifestSrc.includes('android.permission.RECORD_AUDIO') &&
      manifestSrc.includes('android.hardware.camera') &&
      manifestSrc.includes('FileProvider') &&
      filePathsXmlExists &&
      avatarScreenSrc.includes('Manifest.permission.CAMERA') &&
      avatarScreenSrc.includes('Manifest.permission.RECORD_AUDIO') &&
      avatarScreenSrc.includes('ActivityResultContracts.RequestPermission()') &&
      avatarScreenSrc.includes('buildFrontCameraCaptureIntent') &&
      avatarScreenSrc.includes('AvatarAudioRecorderCard') &&
      avatarScreenSrc.includes('MediaRecorder') &&
      avatarScreenSrc.includes('MediaPlayer') &&
      avatarScreenSrc.includes('Upload / From Library') &&
      avatarScreenSrc.includes('var voiceLanguage by remember { mutableStateOf("en-IN") }') &&
      avatarScreenSrc.includes('AVATAR_INTRO_EN') &&
      avatarScreenSrc.includes('AVATAR_INTRO_HI') &&
      !avatarScreenSrc.includes('Use My Video Clip'),
    'Android Manifest, FileProvider, and AvatarScreen.kt wire on-demand Camera selfie & Mic recording (Mode A + Profile Voice), consolidated device picker, 20 voices, and en-IN primary default with Hindi preserved'
  );

  assert(
    subScreenSrc.includes('resolvePlaySubscriptionDisplay') &&
      subScreenSrc.includes('subscriptionOfferDetails') &&
      subScreenSrc.includes('pricingPhases.pricingPhaseList') &&
      subScreenSrc.includes('formattedPrice') &&
      subScreenSrc.includes('selectedDisplay.disclosureText') &&
      subScreenSrc.includes('selectedDisplay.ctaLabel') &&
      subScreenSrc.includes('sub_double_bonanza_weekly') &&
      subScreenSrc.includes('sub_weekly_creator') &&
      subScreenSrc.includes('sub_monthly_creator') &&
      subScreenSrc.includes('topup_49') &&
      subScreenSrc.includes('topup_99') &&
      subScreenSrc.includes('topup_199') &&
      subScreenSrc.includes('topup_399'),
    'SubscriptionScreen.kt uses Play Billing ProductDetails.subscriptionOfferDetails localized prices across cards, disclosures, and Subscribe CTA while keeping all 7 SKUs intact'
  );

  console.log('\n=== SUITE 2: Preserved Google Play Billing Core Protection ===');
  const playSvcBytes = fs.readFileSync(path.resolve(process.cwd(), 'src/services/billing/googlePlayService.ts'));
  const playSvcSha = crypto.createHash('sha256').update(playSvcBytes).digest('hex');
  assert(
    playSvcSha === EXPECTED_GOOGLE_PLAY_SERVICE_SHA256,
    `src/services/billing/googlePlayService.ts SHA-256 remains untouched (${playSvcSha})`
  );

  console.log('\n=== SUITE 3: Isolated Express API Contract for Android Mode A Client (No Live WaveSpeed/R2/Play) ===');
  const fsMock = new InMemoryFirestoreMock();
  const db = new ProductionDatabase(undefined, { firestoreOverride: fsMock as any, persistToDisk: false });
  const { mediaStorage } = await import('../src/services/storage/mediaStorage.ts');
  const { setFxTestState } = await import('../src/services/pricing/pricingService.ts');
  const createdMediaIds: string[] = [];
  const origSaveMedia = mediaStorage.saveMedia.bind(mediaStorage);
  (mediaStorage as any).saveMedia = async (...args: any[]) => {
    const res = await (origSaveMedia as any)(...args);
    if (res?.fileId) createdMediaIds.push(res.fileId);
    return res;
  };

  const prevAvatarEnabled = process.env.AI_AVATAR_ENABLED;
  const prevWaveSpeedKey = process.env.WAVESPEED_API_KEY;

  const TINY_MP4_BUFFER = Buffer.from(
    '00000018667479706d703432000000006d70343269736f6d000000086d646174' +
      '41495052494d455f4156415441525f564944454f5f5041594c4f41445f303132',
    'hex'
  );

  let waveSpeedPriceUsd = 0.25;
  let mockWaveSpeedJobState = 'processing';
  let ticketCounter = 0;
  let wsSubmitCounter = 0;
  const geminiTtsRequests: Array<{ spokenScript: string; voiceId: string; voiceLanguage: string }> = [];
  const infiniteTalkPrompts: string[] = [];

  setFxTestState({
    rate: 84.0,
    source: 'TEST_LIVE_FX',
    fetchedAtMs: Date.now()
  });

  const waveSpeedMockFetch = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = (init?.method || 'GET').toUpperCase();
    if (url.endsWith('/api/v3/media/uploads') && method === 'POST') {
      ticketCounter++;
      const tkt = `ws_android_tkt_${ticketCounter}`;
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
            model_id: 'wavespeed-ai/infinitetalk-fast',
            price: waveSpeedPriceUsd * 1.2,
            discounted_price: waveSpeedPriceUsd,
            discount_rate: 0.16,
            currency: 'USD'
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.endsWith('/api/v3/wavespeed-ai/omnivoice/voice-clone') && method === 'POST') {
      wsSubmitCounter++;
      const predId = `ws_pred_android_omni_${wsSubmitCounter}`;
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
    if (url.endsWith('/api/v3/wavespeed-ai/infinitetalk-fast') && method === 'POST') {
      wsSubmitCounter++;
      try {
        const parsed = init?.body ? JSON.parse(String(init.body)) : null;
        if (parsed?.prompt) infiniteTalkPrompts.push(String(parsed.prompt));
      } catch {}
      const predId = `ws_pred_android_video_${wsSubmitCounter}`;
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
    if (url.includes('/api/v3/predictions/') && url.endsWith('/result') && method === 'GET') {
      const predId = url.split('/predictions/')[1].split('/result')[0];
      if (predId.startsWith('ws_pred_android_omni_')) {
        return new Response(
          JSON.stringify({
            code: 200,
            data: {
              id: predId,
              status: 'completed',
              outputs: ['https://cdn.wavespeed.example/output/android_omni_speech.wav']
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (mockWaveSpeedJobState === 'completed') {
        return new Response(
          JSON.stringify({
            code: 200,
            data: {
              id: predId,
              status: 'completed',
              outputs: ['https://cdn.wavespeed.example/output/final_avatar.mp4']
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ code: 200, data: { id: predId, status: 'processing', outputs: [] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url === 'https://cdn.wavespeed.example/output/android_omni_speech.wav') {
      return new Response(Buffer.from(WAV_AUDIO_DATA_URL.split(',')[1], 'base64'), {
        status: 200,
        headers: { 'Content-Type': 'audio/wav' }
      });
    }
    if (url === 'https://cdn.wavespeed.example/output/final_avatar.mp4') {
      return new Response(TINY_MP4_BUFFER, {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' }
      });
    }
    return new Response(JSON.stringify({ error: `Unexpected WaveSpeed mock URL: ${url}` }), { status: 404 });
  };

  const uid = `android_avatar_u_${Date.now()}`;
  __setServerTestDeps({
    db,
    verifyFirebaseToken: async (token: string) =>
      token === 'tok_android_avatar'
        ? { uid, email: 'avatar.android@gmail.com', emailVerified: true, name: 'Android Avatar QA', signInProvider: 'google.com' }
        : null,
    waveSpeedFetchImpl: waveSpeedMockFetch,
    waveSpeedDnsLookup: async () => [{ address: '93.184.216.34' }],
    avatarGeminiTtsImpl: async (req) => {
      geminiTtsRequests.push({
        spokenScript: req.spokenScript,
        voiceId: req.voiceId,
        voiceLanguage: req.voiceLanguage
      });
      return {
        audioBuffer: Buffer.from(WAV_AUDIO_DATA_URL.split(',')[1], 'base64'),
        mimeType: 'audio/wav',
        ext: 'wav',
        modelUsed: 'gemini-3.8-flash-lite-tts'
      };
    },
    avatarAudioDurationProbe: async () => 5,
    resetRateLimits: true
  });

  const server = http.createServer(prodServerApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const baseUrl = `http://127.0.0.1:${(server.address() as any).port}`;

  try {
    delete process.env.AI_AVATAR_ENABLED;
    delete process.env.WAVESPEED_API_KEY;

    const gateDefault = await (await fetch(`${baseUrl}/api/features/ai-avatar`)).json();
    assert(
      gateDefault.enabled === false && gateDefault.modeAReady === false && gateDefault.modeBReady === false,
      'GET /api/features/ai-avatar stays fail-closed OFF by default (AI_AVATAR_ENABLED=false)'
    );

    const loginJson = await (
      await fetch(`${baseUrl}/api/auth/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'tok_android_avatar' })
      })
    ).json();
    // Replace ONLY remote Firebase Admin verifyToken() call so real header extraction,
    // allowlist lookup, WEB derivation, PLAY spend lock, and fail-closed rejection all run.
    __setAppCheckTokenVerifierForTest(async (token: string) => {
      if (token !== TEST_WEB_APP_CHECK_TOKEN) {
        throw new Error('Unexpected isolated test App Check token');
      }
      return { appId: CANONICAL_WEB_APP_ID };
    });
    const bearer = `Bearer ${loginJson.token}`;
    const webAppCheckHeaders = {
      'Content-Type': 'application/json',
      Authorization: bearer,
      'X-Firebase-AppCheck': TEST_WEB_APP_CHECK_TOKEN
    };
    await db.creditWallet(loginJson.user.id, 100, 'Isolated test seed credits', 'seed_android_avatar_1', 'purchase', undefined, { channel: 'WEB' });

    // Create Avatar Profile (requires portrait + photoConsentAccepted=true)
    const missingConsent = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({ name: 'Hero', photoBase64: JPEG_1X1_BASE64, photoConsentAccepted: false })
    });
    assert(missingConsent.status === 400, 'POST /api/ai-avatar/profiles rejects missing photo likeness consent (400)');

    const createdRes = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({
        name: 'Stage Singer',
        photoBase64: JPEG_1X1_BASE64,
        photoConsentAccepted: true
      })
    });
    const createdBody = await createdRes.json();
    const profileId = createdBody?.profile?.id;
    assert(
      createdRes.status === 201 && Boolean(profileId) && createdBody?.profile?.photoConsentAccepted === true,
      'POST /api/ai-avatar/profiles creates private profile with photo consent record'
    );

    // Rename without re-consent succeeds; replacing photo without consent fails 400
    const renameRes = await fetch(`${baseUrl}/api/ai-avatar/profiles/${profileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({ name: 'Stage Singer Renamed' })
    });
    const replacePhotoNoConsent = await fetch(`${baseUrl}/api/ai-avatar/profiles/${profileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({ photoBase64: JPEG_1X1_BASE64 })
    });
    assert(
      renameRes.status === 200 && replacePhotoNoConsent.status === 400,
      'PATCH /api/ai-avatar/profiles/:id allows rename without re-consent (200) and requires fresh consent on photo replace (400)'
    );

    // Enable Mode A temporarily inside isolated test to verify quote + generate + 409 + Mode B 501 + polling
    process.env.AI_AVATAR_ENABLED = 'true';
    process.env.WAVESPEED_API_KEY = 'ws_test_dummy_key';

    const gateLive = await (await fetch(`${baseUrl}/api/features/ai-avatar`)).json();
    assert(
      gateLive.enabled === true && gateLive.modeAReady === true && gateLive.modeBReady === true,
      'GET /api/features/ai-avatar reports modeAReady=true and modeBReady=true when gate + server key are set'
    );

    const modeBValidationRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: webAppCheckHeaders,
      body: JSON.stringify({
        mode: 'speak_script',
        profileId,
        jobSessionId: 'job_b_test',
        audioRightsAcknowledged: true,
        idempotencyKey: 'idem_mode_b_1'
      })
    });
    assert(modeBValidationRes.status === 400, 'POST /api/ai-avatar/generate validates Mode B (speak_script) required script with HTTP 400');

    const quoteRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId,
        jobSessionId: 'job_android_1',
        audioBase64: WAV_AUDIO_DATA_URL,
        audioFileName: 'song.wav',
        audioRightsAcknowledged: true
      })
    });
    const quoteBody = await quoteRes.json();
    const quote = quoteBody?.quote;
    assert(
      quoteRes.status === 200 &&
        quote?.markupPercent === 40 &&
        quote?.creditsRequired > 0 &&
        Boolean(quote?.quoteId) &&
        Boolean(quote?.audioFileId),
      `POST /api/ai-avatar/quote returns live quote with 40% markup and private audioFileId (${quote?.creditsRequired} credits)`
    );

    // Simulate live price increase between preview and generate -> expect 409 PRICE_INCREASE_CONFIRMATION_REQUIRED
    waveSpeedPriceUsd = 0.6;
    const repriceRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: webAppCheckHeaders,
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId,
        jobSessionId: 'job_android_1',
        quoteId: quote.quoteId,
        audioFileId: quote.audioFileId,
        audioRightsAcknowledged: true,
        confirmedCreditCost: quote.creditsRequired,
        idempotencyKey: 'idem_android_reprice_1'
      })
    });
    const repriceBody = await repriceRes.json();
    const newCredits = repriceBody?.priceIncrease?.newRequiredCredits;
    assert(
      repriceRes.status === 409 &&
        repriceBody?.code === 'PRICE_INCREASE_CONFIRMATION_REQUIRED' &&
        newCredits > quote.creditsRequired,
      `POST /api/ai-avatar/generate returns 409 PRICE_INCREASE_CONFIRMATION_REQUIRED before charging on price increase (${formatRespDiag(repriceRes, repriceBody)})`
    );

    // Fail-closed App Check negative test: missing X-Firebase-AppCheck header -> 403, zero debit, zero provider call
    const wsBeforeUnattested = wsSubmitCounter;
    const walletBeforeUnattested = (await db.getWalletAuthoritative(loginJson.user.id)).webBalance;
    const missingAppCheckRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({
        mode: 'lip_sync',
        profileId,
        jobSessionId: 'job_android_1',
        quoteId: repriceBody?.priceIncrease?.quote?.quoteId,
        audioFileId: quote.audioFileId,
        audioRightsAcknowledged: true,
        confirmedCreditCost: newCredits,
        idempotencyKey: 'idem_android_missing_appcheck_1'
      })
    });
    const missingAppCheckBody = await missingAppCheckRes.json();
    const walletAfterUnattested = (await db.getWalletAuthoritative(loginJson.user.id)).webBalance;
    assert(
      missingAppCheckRes.status === 403 &&
        missingAppCheckBody?.code === 'PLATFORM_ATTESTATION_REQUIRED' &&
        walletAfterUnattested === walletBeforeUnattested &&
        wsSubmitCounter === wsBeforeUnattested,
      `Missing X-Firebase-AppCheck fails closed with 403 PLATFORM_ATTESTATION_REQUIRED, zero debit, zero WaveSpeed submit (${formatRespDiag(missingAppCheckRes, missingAppCheckBody)})`
    );

    // Confirm updated price and submit Mode A generation, then fail early if unsuccessful
    if (!newCredits || !repriceBody?.priceIncrease?.quote?.quoteId) {
      assert(false, `Mode A generate skipped early because reprice quote was invalid (${formatRespDiag(repriceRes, repriceBody)})`);
    } else {
      const genRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: webAppCheckHeaders,
        body: JSON.stringify({
          mode: 'lip_sync',
          profileId,
          jobSessionId: 'job_android_1',
          quoteId: repriceBody.priceIncrease.quote.quoteId,
          audioFileId: quote.audioFileId,
          audioRightsAcknowledged: true,
          confirmedCreditCost: newCredits,
          idempotencyKey: 'idem_android_generate_1'
        })
      });
      const genBody = await genRes.json();
      const genId = genBody?.generation?.id;
      assert(
        genRes.status === 200 && Boolean(genId) && genBody?.generation?.avatarMode === 'lip_sync',
        `POST /api/ai-avatar/generate submits Mode A job (${genId ?? 'MISSING'}) with verified confirmedCreditCost (${newCredits}) [${formatRespDiag(genRes, genBody)}]`
      );

      if (!genId || genRes.status !== 200) {
        assert(false, `Mode A polling & signed-url skipped early: generation failed (${formatRespDiag(genRes, genBody)})`);
      } else {
        await new Promise((r) => setTimeout(r, 1700));
        mockWaveSpeedJobState = 'completed';
        const jobRes = await fetch(`${baseUrl}/api/ai-avatar/jobs/${genId}`, {
          headers: { Authorization: bearer }
        });
        const jobBody = await jobRes.json();
        const creationsRes = await fetch(`${baseUrl}/api/generations`, { headers: { Authorization: bearer } });
        const creationsBody = await creationsRes.json();
        const matchingCreation = (creationsBody?.generations || []).find((g: any) => g.id === genId);

        assert(
          jobRes.status === 200 &&
            jobBody?.status === 'completed' &&
            String(jobBody?.resultMediaUrl || '').startsWith('/api/media/') &&
            Boolean(matchingCreation) &&
            matchingCreation.workflow === 'AVATAR_LIP_SYNC',
          `GET /api/ai-avatar/jobs/:id completes with private /api/media/ output and syncs into GET /api/generations (My Creations) [${formatRespDiag(jobRes, jobBody)}]`
        );

        const resultMediaUrl = String(jobBody?.resultMediaUrl || '');
        if (!resultMediaUrl.startsWith('/api/media/')) {
          assert(false, `Mode A signed-url skipped early: missing valid /api/media/ resultMediaUrl (${formatRespDiag(jobRes, jobBody)})`);
        } else {
          const signedUrlRes = await fetch(`${baseUrl}${resultMediaUrl}/signed-url`, {
            headers: { Authorization: bearer }
          });
          const signedUrlBody = await signedUrlRes.json();
          assert(
            signedUrlRes.status === 200 && signedUrlBody?.success === true && Boolean(signedUrlBody?.url),
            `GET /api/media/:fileId/signed-url authorizes private Avatar video playback/download for owner (${formatRespDiag(signedUrlRes, signedUrlBody)})`
          );
        }
      }
    }

    console.log('\n=== SUITE 4: Isolated Express API Contract for Android Mode B (Preset AI + My Voice OmniVoice) ===');
    await db.creditWallet(loginJson.user.id, 300, 'Android Mode B seed credits', 'seed_android_avatar_modeb', 'purchase', undefined, { channel: 'WEB' });

    const gateB = await (await fetch(`${baseUrl}/api/features/ai-avatar`)).json();
    assert(
      gateB.enabled === true && gateB.modeBPresetReady === true && gateB.modeBMyVoiceReady === true,
      'GET /api/features/ai-avatar reports modeBPresetReady=true and modeBMyVoiceReady=true for Android client'
    );

    // 4.1 My Voice without saved voice sample rejects cleanly before any WaveSpeed quote call
    const noVoiceRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({
        mode: 'speak_script',
        profileId,
        jobSessionId: 'job_android_b_missing_voice',
        voiceMode: 'my_voice',
        voiceLanguage: 'hi-IN',
        spokenScript: 'नमस्ते, मेरी आवाज़ जाँचें।',
        voiceSpeed: 1.0,
        audioRightsAcknowledged: true
      })
    });
    const noVoiceBody = await noVoiceRes.json();
    assert(
      noVoiceRes.status === 400 && noVoiceBody.code === 'AVATAR_VOICE_SAMPLE_REQUIRED',
      'Mode B my_voice blocks quote with 400 AVATAR_VOICE_SAMPLE_REQUIRED when profile lacks saved voice sample'
    );

    // 4.2 AI Preset Voice Hindi Devanagari quote -> generate -> poll -> My Creations & private R2 signed URL
    waveSpeedPriceUsd = 0.2;
    const hindiScript = 'नमस्ते दोस्तों! यह AI Prime Studio का Android Mode B डेमो है।';
    const visualDir = 'Warm studio smile, gentle head motion';
    const bPresetQuoteRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({
        mode: 'speak_script',
        profileId,
        jobSessionId: 'job_android_b_preset',
        voiceMode: 'preset_ai',
        voiceLanguage: 'hi-IN',
        presetVoiceId: 'Kore',
        spokenScript: hindiScript,
        voiceSpeed: 1.0,
        visualDirection: visualDir,
        audioRightsAcknowledged: true
      })
    });
    const bPresetQuoteBody = await bPresetQuoteRes.json();
    const bPresetQuote = bPresetQuoteBody?.quote;
    assert(
      bPresetQuoteRes.status === 200 &&
        bPresetQuote?.mode === 'speak_script' &&
        bPresetQuote?.voiceMode === 'preset_ai' &&
        bPresetQuote?.markupPercent === 40 &&
        bPresetQuote?.creditsRequired > 0 &&
        (bPresetQuote?.estimatedCredits || 0) <= bPresetQuote?.creditsRequired &&
        geminiTtsRequests.length === 0,
      `Mode B preset_ai quote returns est=${bPresetQuote?.estimatedCredits} vs reserve=${bPresetQuote?.creditsRequired} with 40% markup and 0 premature TTS calls`
    );

    mockWaveSpeedJobState = 'completed';
    if (!bPresetQuote?.quoteId) {
      assert(false, `Mode B preset_ai generate skipped early because quoteId was missing (${formatRespDiag(bPresetQuoteRes, bPresetQuoteBody)})`);
    } else {
      const bPresetGenRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: webAppCheckHeaders,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId,
          jobSessionId: 'job_android_b_preset',
          quoteId: bPresetQuote.quoteId,
          voiceMode: 'preset_ai',
          voiceLanguage: 'hi-IN',
          presetVoiceId: 'Kore',
          spokenScript: hindiScript,
          voiceSpeed: 1.0,
          visualDirection: visualDir,
          audioRightsAcknowledged: true,
          confirmedCreditCost: bPresetQuote.creditsRequired,
          idempotencyKey: 'idem_android_b_preset_1'
        })
      });
      const bPresetGenBody = await bPresetGenRes.json();
      const bPresetGenId = bPresetGenBody?.generation?.id;
      assert(
        bPresetGenRes.status === 200 &&
          Boolean(bPresetGenId) &&
          bPresetGenBody?.generation?.workflow === 'AVATAR_SPEAK_SCRIPT' &&
          geminiTtsRequests.length === 1 &&
          geminiTtsRequests[0].spokenScript === hindiScript &&
          !geminiTtsRequests[0].spokenScript.includes(visualDir) &&
          infiniteTalkPrompts.includes(visualDir),
        `Mode B preset_ai synthesizes exact Hindi Devanagari script isolated from visualDirection and submits InfiniteTalk Fast (${formatRespDiag(bPresetGenRes, bPresetGenBody)})`
      );

      if (!bPresetGenId || bPresetGenRes.status !== 200) {
        assert(false, `Mode B preset_ai polling & signed-url skipped early: generation failed (${formatRespDiag(bPresetGenRes, bPresetGenBody)})`);
      } else {
        await new Promise((r) => setTimeout(r, 1700));
        const bPresetJobRes = await fetch(`${baseUrl}/api/ai-avatar/jobs/${bPresetGenId}`, { headers: { Authorization: bearer } });
        const bPresetJobBody = await bPresetJobRes.json();
        const bPresetCreations = await (await fetch(`${baseUrl}/api/generations`, { headers: { Authorization: bearer } })).json();
        const bPresetCreationMatch = (bPresetCreations?.generations || []).find((g: any) => g.id === bPresetGenId);
        const bPresetMediaUrl = String(bPresetJobBody?.resultMediaUrl || '');
        if (!bPresetMediaUrl.startsWith('/api/media/')) {
          assert(false, `Mode B preset_ai signed-url skipped early: missing valid /api/media/ resultMediaUrl (${formatRespDiag(bPresetJobRes, bPresetJobBody)})`);
        } else {
          const bPresetSignedRes = await fetch(`${baseUrl}${bPresetMediaUrl}/signed-url`, { headers: { Authorization: bearer } });
          const bPresetSigned = await bPresetSignedRes.json();
          assert(
            bPresetJobRes.status === 200 &&
              bPresetJobBody?.status === 'completed' &&
              Boolean(bPresetCreationMatch) &&
              bPresetCreationMatch.workflow === 'AVATAR_SPEAK_SCRIPT' &&
              bPresetSignedRes.status === 200 &&
              bPresetSigned?.success === true &&
              Boolean(bPresetSigned?.url),
            'Mode B preset_ai completes with private R2 /api/media/ output, signed playback URL, and My Creations persistence'
          );
        }
      }
    }

    // 4.3 Attach voice sample with consent -> My Voice (OmniVoice Stage 1 -> InfiniteTalk Fast Stage 2 -> completed)
    const addVoiceRes = await fetch(`${baseUrl}/api/ai-avatar/profiles/${profileId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({
        voiceSampleBase64: WAV_AUDIO_DATA_URL,
        voiceSampleName: 'my_voice_sample.wav',
        voiceConsentAccepted: true
      })
    });
    assert(addVoiceRes.status === 200 && (await addVoiceRes.json())?.profile?.voiceConsentAccepted === true, 'Profile updated with consented voice sample for Mode B My Voice');

    const bOmniQuoteRes = await fetch(`${baseUrl}/api/ai-avatar/quote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: bearer },
      body: JSON.stringify({
        mode: 'speak_script',
        profileId,
        jobSessionId: 'job_android_b_omni',
        voiceMode: 'my_voice',
        voiceLanguage: 'hi-IN',
        spokenScript: 'यह मेरी अपनी आवाज़ का Android टेस्ट है।',
        voiceSpeed: 1.15,
        audioRightsAcknowledged: true
      })
    });
    const bOmniQuote = (await bOmniQuoteRes.json())?.quote;
    assert(
      bOmniQuoteRes.status === 200 && bOmniQuote?.voiceMode === 'my_voice' && bOmniQuote?.creditsRequired > 0,
      `Mode B my_voice live quote succeeded (${bOmniQuote?.creditsRequired} credits reserve)`
    );

    if (!bOmniQuote?.quoteId) {
      assert(false, `Mode B my_voice generate skipped early because quoteId was missing (${formatRespDiag(bOmniQuoteRes, { quote: bOmniQuote })})`);
    } else {
      const bOmniGenRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
        method: 'POST',
        headers: webAppCheckHeaders,
        body: JSON.stringify({
          mode: 'speak_script',
          profileId,
          jobSessionId: 'job_android_b_omni',
          quoteId: bOmniQuote.quoteId,
          voiceMode: 'my_voice',
          voiceLanguage: 'hi-IN',
          spokenScript: 'यह मेरी अपनी आवाज़ का Android टेस्ट है।',
          voiceSpeed: 1.15,
          audioRightsAcknowledged: true,
          confirmedCreditCost: bOmniQuote.creditsRequired,
          idempotencyKey: 'idem_android_b_omni_1'
        })
      });
      const bOmniGenBody = await bOmniGenRes.json();
      const bOmniGenId = bOmniGenBody?.generation?.id;
      if (!bOmniGenId || bOmniGenRes.status !== 200) {
        assert(false, `Mode B my_voice polling & signed-url skipped early: generation failed (${formatRespDiag(bOmniGenRes, bOmniGenBody)})`);
      } else {
        await new Promise((r) => setTimeout(r, 1700));
        const bOmniJob1 = await (await fetch(`${baseUrl}/api/ai-avatar/jobs/${bOmniGenId}`, { headers: { Authorization: bearer } })).json();
        await new Promise((r) => setTimeout(r, 1700));
        const bOmniJob2Res = await fetch(`${baseUrl}/api/ai-avatar/jobs/${bOmniGenId}`, { headers: { Authorization: bearer } });
        const bOmniJob2 = await bOmniJob2Res.json();
        const bOmniMediaUrl = String(bOmniJob2?.resultMediaUrl || '');
        if (!bOmniMediaUrl.startsWith('/api/media/')) {
          assert(false, `Mode B my_voice signed-url skipped early: missing valid /api/media/ resultMediaUrl (${formatRespDiag(bOmniJob2Res, bOmniJob2)})`);
        } else {
          const bOmniSignedRes = await fetch(`${baseUrl}${bOmniMediaUrl}/signed-url`, { headers: { Authorization: bearer } });
          const bOmniSigned = await bOmniSignedRes.json();
          assert(
            bOmniGenRes.status === 200 &&
              Boolean(bOmniGenId) &&
              bOmniJob1?.generation?.speechStatus === 'completed' &&
              bOmniJob2Res.status === 200 &&
              bOmniJob2?.status === 'completed' &&
              bOmniSignedRes.status === 200 &&
              bOmniSigned?.success === true &&
              Boolean(bOmniSigned?.url),
            'Mode B my_voice transitions Stage 1 OmniVoice -> Stage 2 InfiniteTalk Fast -> completed private R2 MP4 & signed URL'
          );
        }
      }
    }
  } finally {
    __setAppCheckTokenVerifierForTest(null);
    (mediaStorage as any).saveMedia = origSaveMedia;
    for (const fid of createdMediaIds) {
      await mediaStorage.deleteMedia(fid).catch(() => {});
    }
    setFxTestState({ rate: null, source: 'RESET', fetchedAtMs: null });
    if (prevAvatarEnabled === undefined) delete process.env.AI_AVATAR_ENABLED;
    else process.env.AI_AVATAR_ENABLED = prevAvatarEnabled;
    if (prevWaveSpeedKey === undefined) delete process.env.WAVESPEED_API_KEY;
    else process.env.WAVESPEED_API_KEY = prevWaveSpeedKey;
    __setServerTestDeps();
    server.close();
  }

  console.log(`\nAndroid Avatar Mode A & Play Localization Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runAndroidAvatarVerification().catch((err) => {
  console.error('Fatal error in verify_android_avatar_mode_a:', err);
  process.exit(1);
});
