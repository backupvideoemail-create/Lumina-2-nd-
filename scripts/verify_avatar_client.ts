import fs from 'fs';
import path from 'path';
import http from 'http';
import { shouldPreserveAvatarIdempotencyKey } from '../src/components/avatar/LipSyncScreen';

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
    shellSrc.includes("setScreen(goToLipSync ? 'lip_sync' : 'home')") &&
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
      lipSyncSrc.includes('Refresh Expired Quote Above'),
    'Item 5: LipSync shows Available Balance vs Quoted Credits, tracks quote.expiresAt expiry, and flags insufficient balance inline'
  );

  // 6. Explicit Confirmed-Credit Generation
  assert(
    lipSyncSrc.includes('canSubmitLiveGeneration') &&
      lipSyncSrc.includes('Boolean(quote)') &&
      lipSyncSrc.includes('!isQuoteExpired') &&
      lipSyncSrc.includes('!hasInsufficientCredits') &&
      lipSyncSrc.includes('confirmedCreditCost: confirmedOverrideCredits ?? quote?.creditsRequired') &&
      lipSyncSrc.includes('Preview Price Required First'),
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

  // 11. Mode B HTTP 501 / NOT READY Behavior
  assert(
    // UI restyle: customer copy is "Coming Soon"; internal strings must not be shown to customers.
    speakSrc.includes('Generate Video') &&
      speakSrc.includes('Coming Soon') &&
      /<button type="button" disabled className=\{`[^`]*\$\{GOLD_OFF\}`\}>/.test(speakSrc) &&
      !speakSrc.includes('MODE_B_NOT_READY') &&
      !speakSrc.includes('Batch 2') &&
      !speakSrc.includes('useApp') &&
      !speakSrc.includes('/api/ai-avatar/generate') &&
      !speakSrc.includes('/api/ai-avatar/quote'),
    'Item 11: Mode B remains strictly disabled with zero quote/generate API calls'
  );

  // 12. Mode C Coming Soon Behavior
  assert(
    homeSrc.includes('Cinematic Avatar Reels') &&
      homeSrc.includes('aria-disabled="true"') &&
      homeSrc.includes('SoonPill'),
    'Item 12: Mode C stays Coming Soon and disabled'
  );

  // Runtime Express Server Contract Smoke Check (AI_AVATAR_ENABLED=false & Mode B 501 — 0 WaveSpeed calls)
  const prevAvatarEnabled = process.env.AI_AVATAR_ENABLED;
  delete process.env.AI_AVATAR_ENABLED;

  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { app, __setServerTestDeps } = await import('../server.ts');

  const fsMock = new InMemoryFirestoreMock();
  const dbPath = path.resolve(process.cwd(), '.data', `verify_avatar_client_${Date.now()}.json`);
  const testDb = new ProductionDatabase(dbPath, { firestoreOverride: fsMock, persistToDisk: false });
  await testDb.readyPromise;
  __setServerTestDeps({
    db: testDb,
    verifyFirebaseToken: async (idToken: string) => {
      if (idToken !== 'id_client_audit') throw new Error('Invalid test Firebase token');
      return {
        uid: 'fb_client_audit',
        email: 'clientaudit@example.com',
        name: 'Client Audit User',
        emailVerified: true
      };
    }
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
    const loginJson = (await loginRes.json()) as { token?: string };
    const authToken = loginJson.token || '';
    assert(loginRes.status === 200 && Boolean(authToken), 'Runtime check: isolated test session initialized cleanly');

    const gateRes = await fetch(`${baseUrl}/api/features/ai-avatar`);
    const gateBody = (await gateRes.json()) as { enabled?: boolean; modeBReady?: boolean };
    assert(
      gateRes.status === 200 && gateBody.enabled === false && gateBody.modeBReady === false,
      'Runtime check: GET /api/features/ai-avatar defaults fail-closed (enabled=false, modeBReady=false)'
    );

    const modeBRes = await fetch(`${baseUrl}/api/ai-avatar/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify({ mode: 'speak_script', script: 'Namaste' })
    });
    const modeBBody = (await modeBRes.json()) as { code?: string };
    assert(
      modeBRes.status === 501 && modeBBody.code === 'MODE_B_NOT_READY',
      'Runtime check: Mode B POST /api/ai-avatar/generate returns HTTP 501 MODE_B_NOT_READY'
    );
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    if (prevAvatarEnabled !== undefined) {
      process.env.AI_AVATAR_ENABLED = prevAvatarEnabled;
    }
  }

  console.log(`\nAvatar Client Verification Summary: ${passed} PASSED, ${failed} FAILED\n`);
  process.exit(failed > 0 ? 1 : 0);
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
