import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

async function runWalletChannelIsolationTests() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { googlePlayService } = await import('../src/services/billing/googlePlayService.ts');
  const { CENTRAL_SUBSCRIPTION_PLANS, CENTRAL_TOP_UP_PACKS } = await import('../src/config/subscriptionConfig.ts');
  const {
    __setPlatformAttestationVerifierForTest,
    __setAppCheckTokenVerifierForTest,
    resolveAuthorizedSpendChannel
  } = await import('../src/services/security/platformAttestation.ts');
  const { setFxTestState, resetFxCacheForTest } = await import('../src/services/pricing/pricingService.ts');
  const { ensureCanonicalFirebaseConfig } = await import('./ensure_canonical_firebase_config.mjs');
  const { app: prodServerApp, __setServerTestDeps } = await import('../server.ts');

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

  console.log('=== Strict PLAY/WEB Wallet Channel Isolation, Attestation, OfferId & Schema Suite ===');

  // ---------------------------------------------------------------------------
  // 1. Firestore Transaction Path (InMemoryFirestoreMock) — strict fail-closed
  // ---------------------------------------------------------------------------
  const mockFs = new InMemoryFirestoreMock();
  const db = new ProductionDatabase(undefined, { firestoreOverride: mockFs as any, persistToDisk: false });
  const userId = 'usr_channel_iso_1';

  const futureIso = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  await mockFs.collection('credit_grants').doc('grant_legacy_1').set({
    id: 'grant_legacy_1',
    userId,
    source: 'topup',
    creditsGranted: 50,
    creditsRemaining: 50,
    grantedAt: new Date().toISOString(),
    expiresAt: null,
    referenceId: 'legacy_ord_1'
  });
  await mockFs.collection('credit_grants').doc('grant_admin_1').set({
    id: 'grant_admin_1',
    userId,
    source: 'admin',
    creditsGranted: 30,
    creditsRemaining: 30,
    grantedAt: new Date().toISOString(),
    expiresAt: futureIso,
    referenceId: 'admin_grant_1'
  });

  const playGrant = await db.creditWallet(userId, 40, 'Double Bonanza Intro (Play)', 'GPA.1111-2222-3333-00001', 'purchase', 'plan_intro_daily', { channel: 'PLAY' });
  const webGrant = await db.creditWallet(userId, 200, 'Top-Up 199 (Web)', 'cf_ord_web_001', 'topup', 'topup_199', { channel: 'WEB' });
  const spoofGrant = await db.creditWallet(userId, 15, 'Untagged spoof attempt', 'ord_spoof_001', 'purchase', 'plan_intro_daily', { channel: 'HACKED_CHANNEL' as any });

  assert(playGrant.channel === 'PLAY', 'PLAY creditWallet tags grant channel as PLAY');
  assert(webGrant.channel === 'WEB', 'WEB creditWallet tags grant channel as WEB');
  assert(spoofGrant.channel === 'LEGACY_UNASSIGNED', 'Invalid/spoofed channel ignored and falls back to LEGACY_UNASSIGNED');

  const dupPlay = await db.creditWallet(userId, 40, 'Duplicate Play Intro', 'GPA.1111-2222-3333-00001', 'purchase', 'plan_intro_daily', { channel: 'PLAY' });
  assert(dupPlay.id === 'duplicate_prevented' && dupPlay.creditsGranted === 0, 'Duplicate PLAY orderId grants zero extra credits');

  const w1 = await db.getWalletAuthoritative(userId);
  assert(w1.playBalance === 40 && w1.webBalance === 200 && w1.legacyBalance === 65 && w1.adminBalance === 30 && w1.balance === 335, 'All 4 wallet buckets classified accurately (play=40, web=200, legacy=65, admin=30)');

  const rawWallet1 = (await mockFs.collection('wallets').doc(userId).get()).data();
  assert(rawWallet1.playBalance === 40 && rawWallet1.webBalance === 200, 'Materialized Firestore wallet doc reflects PLAY/WEB channel balances');

  // Strict rejection of missing, invalid, LEGACY_UNASSIGNED, and ADMIN_GRANT channels
  const missingCh = await db.reserveCredits(userId, 5, 'Missing channel attempt', 'gen_missing_ch');
  const invalidCh = await db.reserveCredits(userId, 5, 'Invalid channel attempt', 'gen_invalid_ch', { channel: 'SPOOF' as any });
  const legacyCh = await db.reserveCredits(userId, 5, 'Legacy channel spend attempt', 'gen_legacy_ch', { channel: 'LEGACY_UNASSIGNED' });
  const adminCh = await db.reserveCredits(userId, 5, 'Admin grant spend attempt', 'gen_admin_ch', { channel: 'ADMIN_GRANT' });
  assert(missingCh === false && invalidCh === false && legacyCh === false && adminCh === false, 'reserveCredits fails closed for missing, invalid, LEGACY_UNASSIGNED, and ADMIN_GRANT channels');
  const wAfterInvalid = await db.getWalletAuthoritative(userId);
  assert(wAfterInvalid.playBalance === 40 && wAfterInvalid.webBalance === 200 && wAfterInvalid.legacyBalance === 65 && wAfterInvalid.adminBalance === 30 && wAfterInvalid.balance === 335, 'Rejected unscoped/invalid/legacy/admin reservations cause zero mutation');

  // Strict PLAY-to-WEB and WEB-to-PLAY cross-channel overdraft rejection
  const playOverdraft = await db.reserveCredits(userId, 41, 'Play job exceeding PLAY balance', 'gen_play_over_1', { channel: 'PLAY' });
  const webOverdraft = await db.reserveCredits(userId, 201, 'Web job exceeding WEB balance', 'gen_web_over_1', { channel: 'WEB' });
  assert(playOverdraft === false, 'PLAY-to-WEB spend attempt rejected (41 > 40 PLAY)');
  assert(webOverdraft === false, 'WEB-to-PLAY spend attempt rejected (201 > 200 WEB)');

  // Valid PLAY spend & caller-override-proof refund
  const playSpendOk = await db.reserveCredits(userId, 25, 'Valid Play generation', 'gen_play_ok_1', { channel: 'PLAY' });
  assert(playSpendOk === true, 'PLAY reserveCredits succeeds within PLAY balance');
  const wAfterPlaySpend = await db.getWalletAuthoritative(userId);
  assert(wAfterPlaySpend.playBalance === 15 && wAfterPlaySpend.webBalance === 200 && wAfterPlaySpend.legacyBalance === 65 && wAfterPlaySpend.adminBalance === 30, 'PLAY spend deducted strictly from PLAY bucket');

  // Even if someone tries to pass a spoofed channel property via `as any`, refund restores strictly PLAY
  await db.refundCredits(userId, 25, 'Failed Play generation refund', 'gen_play_ok_1', { channel: 'WEB' } as any);
  await db.refundCredits(userId, 25, 'Duplicate refund attempt', 'gen_play_ok_1');
  const wAfterPlayRefund = await db.getWalletAuthoritative(userId);
  assert(wAfterPlayRefund.playBalance === 40 && wAfterPlayRefund.webBalance === 200 && wAfterPlayRefund.legacyBalance === 65, 'Refund ignores spoofed channel override and restores exact PLAY bucket once');

  // Valid WEB spend & refund
  const webSpendOk = await db.reserveCredits(userId, 60, 'Valid Web generation', 'gen_web_ok_1', { channel: 'WEB' });
  assert(webSpendOk === true, 'WEB reserveCredits succeeds within WEB balance');
  const wAfterWebSpend = await db.getWalletAuthoritative(userId);
  assert(wAfterWebSpend.webBalance === 140 && wAfterWebSpend.playBalance === 40, 'WEB spend deducted strictly from WEB bucket');
  await db.refundCredits(userId, 60, 'Failed Web generation refund', 'gen_web_ok_1', { channel: 'PLAY' } as any);
  const wAfterWebRefund = await db.getWalletAuthoritative(userId);
  assert(wAfterWebRefund.webBalance === 200 && wAfterWebRefund.playBalance === 40, 'WEB refund ignores spoofed override and restores exact WEB bucket');

  // Unscoped reservation REJECTED (replaced old mixed-spend test!)
  const mixedUserId = 'usr_channel_mixed';
  await db.creditWallet(mixedUserId, 20, 'Play intro', 'GPA.MIXED.001', 'purchase', 'plan_intro_daily', { channel: 'PLAY' });
  await db.creditWallet(mixedUserId, 50, 'Web topup', 'cf_mixed_001', 'topup', 'topup_49', { channel: 'WEB' });
  const unscopedRejected = await db.reserveCredits(mixedUserId, 35, 'Unscoped cross-channel attempt', 'gen_mixed_reject');
  assert(unscopedRejected === false, 'Unscoped cross-channel reserveCredits(35) is strictly REJECTED');
  const wMixedUnchanged = await db.getWalletAuthoritative(mixedUserId);
  assert(wMixedUnchanged.playBalance === 20 && wMixedUnchanged.webBalance === 50, 'Rejected unscoped reservation leaves 20 PLAY and 50 WEB completely untouched');

  // Historical pre-isolation multi-entry channelBreakdown refund restoration still works accurately
  await mockFs.collection('transactions').doc('tx_hist_mixed_1').set({
    id: 'tx_hist_mixed_1',
    userId: mixedUserId,
    amount: -35,
    type: 'generation',
    channel: 'LEGACY_UNASSIGNED',
    channelBreakdown: [
      { grantId: 'g_old_play', channel: 'PLAY', amount: 20 },
      { grantId: 'g_old_web', channel: 'WEB', amount: 15 }
    ],
    description: 'Historical pre-isolation job',
    referenceId: 'gen_hist_mixed_1',
    createdAt: new Date().toISOString()
  });
  await db.refundCredits(mixedUserId, 35, 'Historical job refund', 'gen_hist_mixed_1');
  const wHistRestored = await db.getWalletAuthoritative(mixedUserId);
  assert(wHistRestored.playBalance === 40 && wHistRestored.webBalance === 65, `Historical channelBreakdown refund restores exact 20 PLAY + 15 WEB (got play=${wHistRestored.playBalance}, web=${wHistRestored.webBalance})`);

  // ---------------------------------------------------------------------------
  // 2. Fail-closed Firestore-unavailable & Local Fallback Parity
  // ---------------------------------------------------------------------------
  const localDb = new ProductionDatabase(undefined, { firestoreOverride: null, persistToDisk: false });
  const localUser = 'usr_local_iso';
  let failClosedThrew = false;
  try {
    await localDb.creditWallet(localUser, 40, 'Should fail closed', 'GPA.LOCAL.FAIL', 'purchase', 'plan_intro_daily', { channel: 'PLAY' });
  } catch (err: any) {
    failClosedThrew = err?.code === 'AUTHORITATIVE_DB_UNAVAILABLE';
  }
  assert(failClosedThrew === true, 'creditWallet fails closed when authoritative Firestore is unavailable');

  (localDb as any).db.creditGrants = [
    { id: 'local_g_play', userId: localUser, source: 'intro', channel: 'PLAY', creditsGranted: 40, creditsRemaining: 40, grantedAt: new Date().toISOString(), expiresAt: futureIso, referenceId: 'GPA.LOCAL.001' },
    { id: 'local_g_web', userId: localUser, source: 'topup', channel: 'WEB', creditsGranted: 95, creditsRemaining: 95, grantedAt: new Date().toISOString(), expiresAt: null, referenceId: 'cf_local_001' }
  ];
  assert(await localDb.reserveCredits(localUser, 10, 'Local missing ch', 'gen_local_missing') === false, 'Local fallback rejects missing channel');
  assert(await localDb.reserveCredits(localUser, 10, 'Local legacy ch', 'gen_local_legacy', { channel: 'LEGACY_UNASSIGNED' }) === false, 'Local fallback rejects LEGACY_UNASSIGNED');
  assert(await localDb.reserveCredits(localUser, 41, 'Local PLAY overdraft', 'gen_local_over', { channel: 'PLAY' }) === false, 'Local fallback PLAY reserveCredits blocks crossing into WEB balance');
  assert(await localDb.reserveCredits(localUser, 15, 'Local PLAY spend', 'gen_local_ok', { channel: 'PLAY' }) === true && localDb.getWallet(localUser).playBalance === 25 && localDb.getWallet(localUser).webBalance === 95, 'Local fallback PLAY spend stays isolated');
  await localDb.refundCredits(localUser, 15, 'Local PLAY refund', 'gen_local_ok', { channel: 'WEB' } as any);
  assert(localDb.getWallet(localUser).playBalance === 40 && localDb.getWallet(localUser).webBalance === 95, 'Local fallback refund ignores spoofed override and restores exact PLAY channel');

  // ---------------------------------------------------------------------------
  // 3. Real Server HTTP Endpoint Attestation & Spoofing Protection Tests
  // ---------------------------------------------------------------------------
  const srvFs = new InMemoryFirestoreMock();
  const srvDb = new ProductionDatabase(undefined, { firestoreOverride: srvFs as any, persistToDisk: false });
  const srvUserRes = await srvDb.getOrCreateUserAsync({
    firebaseUid: 'fb_attest_test_1',
    email: 'attest.customer@test.local',
    name: 'Attestation Tester'
  });
  const srvUser = srvUserRes.user;
  const sessionToken = srvUserRes.token;
  await srvDb.creditWallet(srvUser.id, 30, 'Web seed', 'cf_srv_seed_1', 'topup', 'topup_49', { channel: 'WEB' });
  await srvDb.creditWallet(srvUser.id, 50, 'Play seed', 'GPA.SRV.SEED.1', 'purchase', 'plan_intro_daily', { channel: 'PLAY' });
  const tinyPngDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await srvDb.addTemplate({
    id: 'tpl_attest_photo',
    title: 'Attestation Test Photo',
    description: 'Studio portrait test template for platform attestation verification',
    type: 'photo',
    category: 'Trending',
    cover: tinyPngDataUrl,
    preview: tinyPngDataUrl,
    sampleResult: tinyPngDataUrl,
    sampleAfter: tinyPngDataUrl,
    referenceImageUrl: tinyPngDataUrl,
    aspectRatio: '9:16',
    creditCost: 10,
    engine: 'AI_GENERATION',
    isActive: true,
    isPublic: true,
    status: 'ready',
    readinessStatus: 'READY',
    lastTestResult: 'PASSED',
    requiredInputs: [{ id: 'user_photo', label: 'Your Photo', type: 'image' }],
    recipe: {
      version: '1.0',
      inputType: 'IMAGE_ONLY',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-3.1-flash-image',
      prompt: 'Studio portrait test',
      workflow: 'IMAGE_GENERATION',
      referenceAssets: [tinyPngDataUrl]
    }
  } as any);

  const server = http.createServer(prodServerApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const prevPlaySpendFlag = process.env.ALLOW_PLAY_CHANNEL_SPEND;
  setFxTestState({ rate: 94.26, source: 'TEST_WALLET_ISO' });
  __setServerTestDeps({ db: srvDb });

  try {
    // 3a. Missing App Check + spoofed X-Platform/Origin/body.channel => 403 fail-closed, ZERO credit mutation
    const spoofRes = await fetch(`${baseUrl}/api/generations/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
        'X-Platform': 'web',
        Origin: 'https://aiprimestudio.in'
      },
      body: JSON.stringify({
        templateId: 'tpl_attest_photo',
        inputMediaUrl: tinyPngDataUrl,
        likenessConsentAccepted: true,
        channel: 'WEB',
        platform: 'WEB'
      })
    });
    const spoofBody = await spoofRes.json();
    assert(spoofRes.status === 403 && spoofBody.code === 'PLATFORM_ATTESTATION_REQUIRED', `HTTP /api/generations/create rejects missing attestation & spoofed headers (status=${spoofRes.status}, code=${spoofBody.code}${spoofBody.error ? ', error=' + spoofBody.error : ''})`);
    const srvWalletAfterSpoof = await srvDb.getWalletAuthoritative(srvUser.id);
    assert(srvWalletAfterSpoof.webBalance === 30 && srvWalletAfterSpoof.playBalance === 50, 'Rejected unattested request causes zero reservation / zero wallet mutation');

    // 3b. Verified PLAY attestation with ALLOW_PLAY_CHANNEL_SPEND unset => 403 PLAY_SPEND_DISABLED
    delete process.env.ALLOW_PLAY_CHANNEL_SPEND;
    __setPlatformAttestationVerifierForTest(() => ({
      verified: true,
      channel: 'PLAY',
      source: 'test_override',
      reason: 'Mock verified Play Integrity token'
    }));
    const playBlockedRes = await fetch(`${baseUrl}/api/generations/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionToken}` },
      body: JSON.stringify({ templateId: 'tpl_attest_photo', inputMediaUrl: tinyPngDataUrl, likenessConsentAccepted: true })
    });
    const playBlockedBody = await playBlockedRes.json();
    assert(playBlockedRes.status === 403 && playBlockedBody.code === 'PLAY_SPEND_DISABLED', `Verified PLAY request blocked while ALLOW_PLAY_CHANNEL_SPEND is OFF (status=${playBlockedRes.status}, code=${playBlockedBody.code}${playBlockedBody.error ? ', error=' + playBlockedBody.error : ''})`);

    // 3c. /api/auth/me returns channel-scoped spendableBalance=0 when unattested
    __setPlatformAttestationVerifierForTest(null);
    const meUnattested = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${sessionToken}` }
    });
    const meBody = await meUnattested.json();
    assert(meBody?.wallet?.activeChannel === null && meBody?.wallet?.spendableBalance === 0, '/api/auth/me exposes activeChannel=null and spendableBalance=0 when unattested');

    // 3d. Real resolveAuthorizedSpendChannel path (using test verifier ONLY for remote verifyToken call)
    const prevAndroidIds = process.env.FIREBASE_ANDROID_APP_IDS;
    const prevWebIds = process.env.FIREBASE_WEB_APP_IDS;
    process.env.FIREBASE_ANDROID_APP_IDS = '1:855598524398:android:testplayappid';
    process.env.FIREBASE_WEB_APP_IDS = '1:855598524398:web:9b76fc4b5bb396c0e990ff';

    try {
      // (i) Firebase Admin unavailable => fail closed 403 PLATFORM_ATTESTATION_INVALID
      __setAppCheckTokenVerifierForTest(null);
      const unavail = await resolveAuthorizedSpendChannel({ headers: { 'x-firebase-appcheck': 'tok_some_value' } } as any);
      assert(unavail.verified === false && unavail.code === 'PLATFORM_ATTESTATION_INVALID', 'Firebase Admin App Check unavailable fails closed (PLATFORM_ATTESTATION_INVALID)');

      // (ii) Invalid / expired token => 403 PLATFORM_ATTESTATION_INVALID via HTTP
      __setAppCheckTokenVerifierForTest(async () => {
        throw new Error('app-check-token-expired');
      });
      const invalidRes = await fetch(`${baseUrl}/api/generations/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Firebase-AppCheck': 'expired_or_invalid_tok',
          'X-Platform': 'web'
        },
        body: JSON.stringify({ templateId: 'tpl_attest_photo', inputMediaUrl: tinyPngDataUrl, likenessConsentAccepted: true, channel: 'WEB' })
      });
      const invalidBody = await invalidRes.json();
      assert(invalidRes.status === 403 && invalidBody.code === 'PLATFORM_ATTESTATION_INVALID', `Invalid/expired App Check token rejected HTTP 403 (status=${invalidRes.status}, code=${invalidBody.code})`);

      // (iii) Unregistered appId => PLATFORM_APP_ID_UNRECOGNIZED
      __setAppCheckTokenVerifierForTest(async () => ({ appId: '1:999999999999:android:rogueapp' }));
      const rogueRes = await fetch(`${baseUrl}/api/generations/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
          'X-Firebase-AppCheck': 'rogue_tok'
        },
        body: JSON.stringify({ templateId: 'tpl_attest_photo', inputMediaUrl: tinyPngDataUrl, likenessConsentAccepted: true })
      });
      const rogueBody = await rogueRes.json();
      assert(rogueRes.status === 403 && rogueBody.code === 'PLATFORM_APP_ID_UNRECOGNIZED', `Unregistered appId rejected HTTP 403 (status=${rogueRes.status}, code=${rogueBody.code})`);

      // (iv) Valid Web App Check token => derived strictly as WEB (ignores spoofed headers)
      __setAppCheckTokenVerifierForTest(async () => ({ appId: '1:855598524398:web:9b76fc4b5bb396c0e990ff' }));
      const webDerived = await resolveAuthorizedSpendChannel({
        headers: { 'x-firebase-appcheck': 'valid_web_tok', 'x-platform': 'android', 'user-agent': 'okhttp/4.12.0' }
      } as any);
      assert(webDerived.verified === true && webDerived.channel === 'WEB' && webDerived.source === 'firebase_app_check_web', 'Valid Web App Check token derives strictly WEB (ignores spoofed Android header/UA)');

      // (v) Valid Android Play Integrity token with ALLOW_PLAY_CHANNEL_SPEND OFF => PLAY_SPEND_DISABLED
      delete process.env.ALLOW_PLAY_CHANNEL_SPEND;
      __setAppCheckTokenVerifierForTest(async () => ({ appId: '1:855598524398:android:testplayappid' }));
      const playLocked = await resolveAuthorizedSpendChannel({
        headers: { 'x-firebase-appcheck': 'valid_play_tok', 'x-platform': 'web', origin: 'https://aiprimestudio.in' }
      } as any);
      assert(playLocked.verified === false && playLocked.code === 'PLAY_SPEND_DISABLED', 'Valid Android Play Integrity token blocked while ALLOW_PLAY_CHANNEL_SPEND is OFF');

      // (vi) Valid Android Play Integrity token with ALLOW_PLAY_CHANNEL_SPEND=true => derived strictly as PLAY
      process.env.ALLOW_PLAY_CHANNEL_SPEND = 'true';
      const playUnlocked = await resolveAuthorizedSpendChannel({
        headers: { 'x-firebase-appcheck': 'valid_play_tok', 'x-platform': 'web', origin: 'https://aiprimestudio.in' }
      } as any);
      assert(playUnlocked.verified === true && playUnlocked.channel === 'PLAY' && playUnlocked.source === 'firebase_app_check_play_integrity', 'Valid Android Play Integrity token derives strictly PLAY when gate enabled (ignores spoofed Web origin)');
      delete process.env.ALLOW_PLAY_CHANNEL_SPEND;

      // Wallet remains completely untouched after all rejected HTTP tests
      const srvWalletFinal = await srvDb.getWalletAuthoritative(srvUser.id);
      assert(srvWalletFinal.webBalance === 30 && srvWalletFinal.playBalance === 50, 'All rejected App Check HTTP calls leave wallet untouched (web=30, play=50)');
    } finally {
      __setAppCheckTokenVerifierForTest(null);
      if (prevAndroidIds !== undefined) process.env.FIREBASE_ANDROID_APP_IDS = prevAndroidIds;
      else delete process.env.FIREBASE_ANDROID_APP_IDS;
      if (prevWebIds !== undefined) process.env.FIREBASE_WEB_APP_IDS = prevWebIds;
      else delete process.env.FIREBASE_WEB_APP_IDS;
    }
  } finally {
    __setPlatformAttestationVerifierForTest(null);
    __setAppCheckTokenVerifierForTest(null);
    resetFxCacheForTest();
    __setServerTestDeps();
    if (prevPlaySpendFlag !== undefined) process.env.ALLOW_PLAY_CHANNEL_SPEND = prevPlaySpendFlag;
    else delete process.env.ALLOW_PLAY_CHANNEL_SPEND;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // ---------------------------------------------------------------------------
  // 4. Google Play Subscriptions v2 offerId propagation & fail-closed checks
  // ---------------------------------------------------------------------------
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const testPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const prevSa = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  const origFetch = globalThis.fetch;

  process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: 'play-offer-test@ai-prime-studio.iam.gserviceaccount.com',
    private_key: testPem
  });

  try {
    const startMs = Date.now();
    const endIntroMs = startMs + 24 * 3600 * 1000;
    globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'mock_tok', expires_in: 3600 }), { status: 200 });
      }
      if (url.includes('/subscriptionsv2/tokens/tok_intro_active')) {
        return new Response(JSON.stringify({
          subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
          acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
          startTime: new Date(startMs).toISOString(),
          expiryTime: new Date(endIntroMs).toISOString(),
          lineItems: [{
            productId: 'sub_double_bonanza_weekly',
            latestSuccessfulOrderId: 'GPA.INTRO.0001',
            expiryTime: new Date(endIntroMs).toISOString(),
            offerDetails: { basePlanId: 'weekly-499', offerId: 'intro-1rs-24h', offerTags: ['intro'] },
            offerPhase: { introductoryPrice: {} }
          }]
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    }) as any;

    const vIntro = await googlePlayService.verifyPurchase('com.aiprimestudio.app', 'sub_double_bonanza_weekly', 'tok_intro_active', true);
    assert(vIntro.verified === true && vIntro.offerId === 'intro-1rs-24h' && vIntro.basePlanId === 'weekly-499' && vIntro.isIntroOffer === true, 'Play v2 returns authoritative offerId="intro-1rs-24h", basePlanId="weekly-499", isIntroOffer=true');
  } finally {
    globalThis.fetch = origFetch;
    if (prevSa !== undefined) process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = prevSa;
    else delete process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  }

  // ---------------------------------------------------------------------------
  // 5. Official firebase.json Array Schema + Strict --check Drift Guard + Locked Pricing
  // ---------------------------------------------------------------------------
  const firebaseJsonPath = path.resolve(process.cwd(), 'firebase.json');
  const firebaseJsonRaw = fs.readFileSync(firebaseJsonPath, 'utf-8');
  const firebaseJson = JSON.parse(firebaseJsonRaw);
  assert(Array.isArray(firebaseJson?.firestore), 'firebase.json uses official Firebase CLI array schema');
  assert(
    firebaseJson.firestore.length === 1 &&
      firebaseJson.firestore[0]?.database === '(default)' &&
      firebaseJson.firestore[0]?.rules === 'firestore.rules' &&
      !firebaseJsonRaw.includes('app/applet/firestore.rules'),
    'firebase.json array locks exclusively (default) -> root firestore.rules (no weaker file reference)'
  );

  // Strict --check refuses drifted file without auto-healing
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-drift-check-'));
  const tmpCfg = path.join(tmpDir, 'firebase-applet-config.json');
  try {
    fs.writeFileSync(tmpCfg, JSON.stringify({
      projectId: 'ai-prime-studio',
      messagingSenderId: '855598524398',
      firestoreDatabaseId: 'ai-studio-lumina2nd-drift-test'
    }));
    let checkFailed = false;
    try {
      ensureCanonicalFirebaseConfig({ configPath: tmpCfg, checkOnly: true });
    } catch {
      checkFailed = true;
    }
    const stillDrifted = JSON.parse(fs.readFileSync(tmpCfg, 'utf-8')).firestoreDatabaseId;
    assert(checkFailed === true && stillDrifted === 'ai-studio-lumina2nd-drift-test', 'ensure_canonical_firebase_config --check fails loudly without auto-healing drifted config');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const introPlan = CENTRAL_SUBSCRIPTION_PLANS.find((p: any) => p.id === 'plan_intro_daily');
  const weeklyPlan = CENTRAL_SUBSCRIPTION_PLANS.find((p: any) => p.id === 'plan_weekly_pass');
  const monthlyPlan = CENTRAL_SUBSCRIPTION_PLANS.find((p: any) => p.id === 'plan_monthly_pass');
  assert(introPlan?.price === 1 && introPlan?.includedCredits === 40 && introPlan?.renewalPrice === 499 && introPlan?.renewalCredits === 400, 'Double Bonanza locked pricing intact (Rs 1 / 40 -> Rs 499 / 400)');
  assert(weeklyPlan?.price === 199 && weeklyPlan?.includedCredits === 230 && monthlyPlan?.price === 998 && monthlyPlan?.includedCredits === 1200, 'Creator Weekly (199/230) & Monthly (998/1200) intact');

  const topupMap = Object.fromEntries(CENTRAL_TOP_UP_PACKS.map((t: any) => [t.id, `${t.price}:${t.credits}`]));
  assert(topupMap['topup_49'] === '49:45' && topupMap['topup_99'] === '99:95' && topupMap['topup_199'] === '199:200' && topupMap['topup_399'] === '399:420', 'All 4 locked top-up packs intact (49:45, 99:95, 199:200, 399:420)');

  // ---------------------------------------------------------------------------
  // 6. Android & Web Real App Check Client Wiring + Firebase CLI 15.39.0 Selector Check
  // ---------------------------------------------------------------------------
  const gradleSrc = fs.readFileSync(path.resolve(process.cwd(), 'android/app/build.gradle.kts'), 'utf-8');
  const manifestSrc = fs.readFileSync(path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'), 'utf-8');
  const appClassSrc = fs.readFileSync(path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/AIPrimeApplication.kt'), 'utf-8');
  const appCheckMgrSrc = fs.readFileSync(path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/data/security/AppCheckManager.kt'), 'utf-8');
  const mainActSrc = fs.readFileSync(path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/MainActivity.kt'), 'utf-8');
  const apiSvcSrc = fs.readFileSync(path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/data/api/ApiService.kt'), 'utf-8');

  const gradleNoComments = gradleSrc.replace(/\/\/.*$/gm, '');
  assert(
    gradleNoComments.includes('firebase-appcheck-playintegrity') &&
      gradleNoComments.includes('firebase-appcheck-ktx') &&
      !gradleNoComments.includes('firebase-appcheck-debug'),
    'Android Gradle includes Play Integrity App Check SDK with NO debug provider'
  );
  assert(
    manifestSrc.includes('android:name=".AIPrimeApplication"') &&
      appClassSrc.includes('AppCheckManager.initialize(this)') &&
      appCheckMgrSrc.includes('PlayIntegrityAppCheckProviderFactory.getInstance()') &&
      mainActSrc.indexOf('AppCheckManager.initialize') < mainActSrc.indexOf('AuthManager('),
    'Android initializes Play Integrity App Check before AuthManager/API usage'
  );
  assert(
    apiSvcSrc.includes('appCheckInterceptor') &&
      apiSvcSrc.includes('AppCheckManager.HEADER_NAME') &&
      apiSvcSrc.includes('PLATFORM_ATTESTATION_INVALID') &&
      !appCheckMgrSrc.includes('DebugAppCheckProviderFactory'),
    'Android ApiService attaches X-Firebase-AppCheck via central OkHttp interceptor (zero debug tokens)'
  );

  const webFbSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/firebase/firebaseClient.ts'), 'utf-8');
  const webApiSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/apiClient.ts'), 'utf-8');
  const webCtxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/context/AppContext.tsx'), 'utf-8');
  const webAuthSessSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/authSession.ts'), 'utf-8');

  const fbAppletCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8'));
  const envExampleSrc = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf-8');
  assert(
    webFbSrc.includes('initializeAppCheck') &&
      webFbSrc.includes('ReCaptchaEnterpriseProvider') &&
      !webFbSrc.includes('ReCaptchaV3Provider') &&
      webFbSrc.includes("provider !== 'enterprise'") &&
      webFbSrc.includes('isTokenAutoRefreshEnabled: true') &&
      !webFbSrc.includes('FIREBASE_APPCHECK_DEBUG_TOKEN'),
    'Web firebaseClient strictly enforces reCAPTCHA Enterprise App Check (no v3 fallback, auto-refresh on, zero debug tokens)'
  );
  assert(
    fbAppletCfg.recaptchaSiteKey === '6LdxT1EuAAAAACfag6w-gs0ShTKT_CA3vcxOBj4D' &&
      fbAppletCfg.firestoreDatabaseId === '(default)' &&
      envExampleSrc.includes('VITE_FIREBASE_APP_CHECK_PROVIDER=enterprise') &&
      envExampleSrc.includes('VITE_FIREBASE_APP_CHECK_SITE_KEY=6LdxT1EuAAAAACfag6w-gs0ShTKT_CA3vcxOBj4D') &&
      envExampleSrc.includes('FIREBASE_WEB_APP_IDS=1:855598524398:web:9b76fc4b5bb396c0e990ff') &&
      envExampleSrc.includes('FIREBASE_ANDROID_APP_IDS=1:855598524398:android:73892f2ceb25bface990ff') &&
      envExampleSrc.includes('ALLOW_PLAY_CHANNEL_SPEND=false'),
    'Exact 5 approved App Check Enterprise & Android Release App ID values verified (PLAY spending OFF, no Debug App ID)'
  );
  assert(
    webApiSrc.includes('protectedApiFetch') &&
      webApiSrc.includes('APP_CHECK_HEADER_NAME') &&
      webAuthSessSrc.includes("protectedApiFetch('/api/auth/firebase-session'") &&
      webCtxSrc.includes("protectedApiFetch('/api/generations/create'") &&
      webCtxSrc.includes("protectedApiFetch('/api/faceswap/generate'") &&
      webCtxSrc.includes("protectedApiFetch('/api/ai-avatar/generate'") &&
      webCtxSrc.includes("protectedApiFetch('/api/ai-avatar/custom-look/generate'") &&
      webCtxSrc.includes("protectedApiFetch('/api/ai-avatar/custom-look/retry-video'"),
    'Web routes protected auth & all generation calls through central protectedApiFetch'
  );

  // Verify exact installed firebase-tools fsConfig selector parser if globally installed
  const fsConfigPath = '/usr/local/lib/node_modules/firebase-tools/lib/firestore/fsConfig.js';
  if (fs.existsSync(fsConfigPath)) {
    const { createRequire } = await import('module');
    const req = createRequire(import.meta.url);
    const { getFirestoreConfig } = req(fsConfigPath);
    const parsedDeploy = getFirestoreConfig('ai-prime-studio', {
      only: 'firestore:(default):rules',
      config: { src: firebaseJson },
      rc: {}
    });
    assert(
      Array.isArray(parsedDeploy) &&
        parsedDeploy.length === 1 &&
        parsedDeploy[0].database === '(default)' &&
        parsedDeploy[0].rules === 'firestore.rules' &&
        parsedDeploy[0].indexes === undefined,
      'firebase-tools parser confirms --only firestore:(default):rules targets exclusively (default) -> root firestore.rules'
    );
  } else {
    console.log('[SKIP] firebase-tools global path not present for selector unit check');
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runWalletChannelIsolationTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
