import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

async function runWalletChannelIsolationTests() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { googlePlayService } = await import('../src/services/billing/googlePlayService.ts');
  const { CENTRAL_SUBSCRIPTION_PLANS, CENTRAL_TOP_UP_PACKS } = await import('../src/config/subscriptionConfig.ts');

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

  console.log('=== Isolated Wallet Channel Isolation, OfferId & Config Lock Suite ===');

  // ---------------------------------------------------------------------------
  // 1. Firestore Transaction Path (InMemoryFirestoreMock) — strict isolation
  // ---------------------------------------------------------------------------
  const mockFs = new InMemoryFirestoreMock();
  const db = new ProductionDatabase(undefined, { firestoreOverride: mockFs as any, persistToDisk: false });
  const userId = 'usr_channel_iso_1';

  // Seed legacy untagged grant and admin grant directly into mock Firestore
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

  // Grant PLAY and WEB credits via creditWallet
  const playGrant = await db.creditWallet(userId, 40, 'Double Bonanza Intro (Play)', 'GPA.1111-2222-3333-00001', 'purchase', 'plan_intro_daily', { channel: 'PLAY' });
  const webGrant = await db.creditWallet(userId, 200, 'Top-Up 199 (Web)', 'cf_ord_web_001', 'topup', 'topup_199', { channel: 'WEB' });
  const spoofGrant = await db.creditWallet(userId, 15, 'Untagged spoof attempt', 'ord_spoof_001', 'purchase', 'plan_intro_daily', { channel: 'HACKED_CHANNEL' as any });

  assert(playGrant.channel === 'PLAY', 'PLAY creditWallet tags grant channel as PLAY');
  assert(webGrant.channel === 'WEB', 'WEB creditWallet tags grant channel as WEB');
  assert(spoofGrant.channel === 'LEGACY_UNASSIGNED', 'Invalid/spoofed channel ignored and falls back to LEGACY_UNASSIGNED');

  // Duplicate orderId idempotency on creditWallet
  const dupPlay = await db.creditWallet(userId, 40, 'Duplicate Play Intro', 'GPA.1111-2222-3333-00001', 'purchase', 'plan_intro_daily', { channel: 'PLAY' });
  assert(dupPlay.id === 'duplicate_prevented' && dupPlay.creditsGranted === 0, 'Duplicate PLAY orderId grants zero extra credits');

  // Authoritative wallet balance breakdown
  const w1 = await db.getWalletAuthoritative(userId);
  assert(w1.playBalance === 40, `playBalance is 40 (got ${w1.playBalance})`);
  assert(w1.webBalance === 200, `webBalance is 200 (got ${w1.webBalance})`);
  assert(w1.legacyBalance === 65, `legacyBalance is 50+15=65 (got ${w1.legacyBalance})`);
  assert(w1.adminBalance === 30, `adminBalance is 30 (got ${w1.adminBalance})`);
  assert(w1.balance === 335, `total balance is 40+200+65+30=335 (got ${w1.balance})`);

  // Verify materialized Firestore wallets doc stayed in sync too
  const rawWalletSnap1 = await mockFs.collection('wallets').doc(userId).get();
  const rawWallet1 = rawWalletSnap1.data();
  assert(rawWallet1.playBalance === 40 && rawWallet1.webBalance === 200, 'Materialized Firestore wallet doc reflects PLAY/WEB channel balances');

  // Strict PLAY spend cannot cross into WEB / LEGACY / ADMIN credits
  const playOverdraft = await db.reserveCredits(userId, 41, 'Play job exceeding PLAY balance', 'gen_play_over_1', { channel: 'PLAY' });
  assert(playOverdraft === false, 'PLAY reserveCredits refuses to spend WEB/LEGACY/ADMIN credits when PLAY balance insufficient');
  const wAfterOver = await db.getWalletAuthoritative(userId);
  assert(wAfterOver.playBalance === 40 && wAfterOver.webBalance === 200 && wAfterOver.balance === 335, 'Refused PLAY spend mutates zero credits');

  // Strict WEB spend cannot cross into PLAY / LEGACY / ADMIN credits
  const webOverdraft = await db.reserveCredits(userId, 201, 'Web job exceeding WEB balance', 'gen_web_over_1', { channel: 'WEB' });
  assert(webOverdraft === false, 'WEB reserveCredits refuses to spend PLAY/LEGACY/ADMIN credits when WEB balance insufficient');

  // Valid PLAY spend deducts ONLY from PLAY bucket
  const playSpendOk = await db.reserveCredits(userId, 25, 'Valid Play generation', 'gen_play_ok_1', { channel: 'PLAY' });
  assert(playSpendOk === true, 'PLAY reserveCredits succeeds within PLAY balance');
  const wAfterPlaySpend = await db.getWalletAuthoritative(userId);
  assert(wAfterPlaySpend.playBalance === 15 && wAfterPlaySpend.webBalance === 200 && wAfterPlaySpend.legacyBalance === 65 && wAfterPlaySpend.adminBalance === 30, 'PLAY spend deducted strictly from PLAY bucket');

  // Refund failed PLAY job restores exact PLAY channel
  const playRefundOk = await db.refundCredits(userId, 25, 'Failed Play generation refund', 'gen_play_ok_1');
  assert(playRefundOk === true, 'PLAY refundCredits succeeds');
  const dupPlayRefund = await db.refundCredits(userId, 25, 'Duplicate refund attempt', 'gen_play_ok_1');
  assert(dupPlayRefund === true, 'Duplicate refund returns idempotent true');
  const wAfterPlayRefund = await db.getWalletAuthoritative(userId);
  assert(wAfterPlayRefund.playBalance === 40 && wAfterPlayRefund.webBalance === 200 && wAfterPlayRefund.legacyBalance === 65, 'PLAY refund restores strictly to PLAY bucket exactly once');

  // Valid WEB spend + refund restores exact WEB channel
  const webSpendOk = await db.reserveCredits(userId, 60, 'Valid Web generation', 'gen_web_ok_1', { channel: 'WEB' });
  assert(webSpendOk === true, 'WEB reserveCredits succeeds within WEB balance');
  const wAfterWebSpend = await db.getWalletAuthoritative(userId);
  assert(wAfterWebSpend.webBalance === 140 && wAfterWebSpend.playBalance === 40, 'WEB spend deducted strictly from WEB bucket');
  await db.refundCredits(userId, 60, 'Failed Web generation refund', 'gen_web_ok_1');
  const wAfterWebRefund = await db.getWalletAuthoritative(userId);
  assert(wAfterWebRefund.webBalance === 200 && wAfterWebRefund.playBalance === 40, 'WEB refund restores strictly to WEB bucket');

  // Mixed/unscoped legacy reservation splits across channels and refund restores exact channelBreakdown
  const mixedUserId = 'usr_channel_mixed';
  await db.creditWallet(mixedUserId, 20, 'Play intro', 'GPA.MIXED.001', 'purchase', 'plan_intro_daily', { channel: 'PLAY' });
  await db.creditWallet(mixedUserId, 50, 'Web topup', 'cf_mixed_001', 'topup', 'topup_49', { channel: 'WEB' });
  const mixedSpendOk = await db.reserveCredits(mixedUserId, 35, 'Unscoped legacy job spanning Play+Web', 'gen_mixed_1');
  assert(mixedSpendOk === true, 'Unscoped legacy reserveCredits succeeds across available grants');
  const wMixedMid = await db.getWalletAuthoritative(mixedUserId);
  assert(wMixedMid.playBalance === 0 && wMixedMid.webBalance === 35, `Mixed FIFO spent 20 PLAY + 15 WEB (got play=${wMixedMid.playBalance}, web=${wMixedMid.webBalance})`);
  await db.refundCredits(mixedUserId, 35, 'Failed mixed job refund', 'gen_mixed_1');
  const wMixedRestored = await db.getWalletAuthoritative(mixedUserId);
  assert(wMixedRestored.playBalance === 20 && wMixedRestored.webBalance === 50, `Mixed refund restores exact 20 PLAY + 15 WEB (got play=${wMixedRestored.playBalance}, web=${wMixedRestored.webBalance})`);

  // Check Firestore transaction docs recorded channel + channelBreakdown
  const txListSnap = await mockFs.collection('transactions').where('referenceId', '==', 'gen_mixed_1').get();
  const resDoc = txListSnap.docs.map((d: any) => d.data()).find((t: any) => t.type === 'generation');
  const refDoc = txListSnap.docs.map((d: any) => d.data()).find((t: any) => t.type === 'refund');
  assert(Array.isArray(resDoc?.channelBreakdown) && resDoc.channelBreakdown.length === 2, 'Reservation transaction records exact 2-entry channelBreakdown');
  assert(Array.isArray(refDoc?.channelBreakdown) && refDoc.channelBreakdown.length === 2, 'Refund transaction records exact 2-entry channelBreakdown');

  // ---------------------------------------------------------------------------
  // 2. Fail-closed Firestore-unavailable check + Local Fallback reserve/refund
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

  // Seed local-only grants to verify non-Firestore reserveCredits / refundCredits parity
  (localDb as any).db.creditGrants = [
    {
      id: 'local_g_play',
      userId: localUser,
      source: 'intro',
      channel: 'PLAY',
      creditsGranted: 40,
      creditsRemaining: 40,
      grantedAt: new Date().toISOString(),
      expiresAt: futureIso,
      referenceId: 'GPA.LOCAL.001'
    },
    {
      id: 'local_g_web',
      userId: localUser,
      source: 'topup',
      channel: 'WEB',
      creditsGranted: 95,
      creditsRemaining: 95,
      grantedAt: new Date().toISOString(),
      expiresAt: null,
      referenceId: 'cf_local_001'
    }
  ];
  const localOver = await localDb.reserveCredits(localUser, 41, 'Local PLAY overdraft', 'gen_local_over', { channel: 'PLAY' });
  assert(localOver === false, 'Local fallback PLAY reserveCredits blocks crossing into WEB balance');
  const localSpend = await localDb.reserveCredits(localUser, 15, 'Local PLAY spend', 'gen_local_ok', { channel: 'PLAY' });
  assert(localSpend === true && localDb.getWallet(localUser).playBalance === 25 && localDb.getWallet(localUser).webBalance === 95, 'Local fallback PLAY spend stays isolated');
  await localDb.refundCredits(localUser, 15, 'Local PLAY refund', 'gen_local_ok');
  assert(localDb.getWallet(localUser).playBalance === 40 && localDb.getWallet(localUser).webBalance === 95, 'Local fallback refund restores exact PLAY channel');

  // ---------------------------------------------------------------------------
  // 3. Google Play Subscriptions v2 offerId propagation & fail-closed checks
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
            offerDetails: {
              basePlanId: 'weekly-499',
              offerId: 'intro-1rs-24h',
              offerTags: ['intro']
            }
          }]
        }), { status: 200 });
      }
      if (url.includes('/subscriptionsv2/tokens/tok_pending')) {
        return new Response(JSON.stringify({
          subscriptionState: 'SUBSCRIPTION_STATE_PENDING',
          acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING'
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 404 });
    }) as any;

    const vIntro = await googlePlayService.verifyPurchase('com.aiprimestudio.app', 'sub_double_bonanza_weekly', 'tok_intro_active', true);
    assert(vIntro.verified === true, 'Active Play v2 intro subscription verifies cleanly');
    assert(vIntro.offerId === 'intro-1rs-24h', `Play v2 result explicitly exposes offerId="intro-1rs-24h" (got ${vIntro.offerId})`);
    assert(vIntro.basePlanId === 'weekly-499', `Play v2 result exposes basePlanId="weekly-499" (got ${vIntro.basePlanId})`);
    assert(vIntro.isIntroOffer === true, 'Play v2 24h intro offer sets isIntroOffer=true');

    const vPending = await googlePlayService.verifyPurchase('com.aiprimestudio.app', 'sub_double_bonanza_weekly', 'tok_pending', true);
    assert(vPending.verified === false, 'Pending Play v2 subscription returns verified=false');

    delete process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    const vNoCreds = await googlePlayService.verifyPurchase('com.aiprimestudio.app', 'sub_double_bonanza_weekly', 'tok_intro_active', true);
    assert(vNoCreds.verified === false, 'Missing Play service account credentials fails closed (verified=false)');
  } finally {
    globalThis.fetch = origFetch;
    if (prevSa !== undefined) process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = prevSa;
    else delete process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  }

  // ---------------------------------------------------------------------------
  // 4. Locked Pricing & firebase.json Canonical Config Checks
  // ---------------------------------------------------------------------------
  const firebaseJsonPath = path.resolve(process.cwd(), 'firebase.json');
  const firebaseJson = JSON.parse(fs.readFileSync(firebaseJsonPath, 'utf-8'));
  assert(firebaseJson?.firestore?.database === '(default)', 'firebase.json locks firestore.database to (default)');
  assert(firebaseJson?.firestore?.rules === 'firestore.rules', 'firebase.json locks firestore.rules to root firestore.rules');

  const introPlan = CENTRAL_SUBSCRIPTION_PLANS.find((p: any) => p.id === 'plan_intro_daily');
  const weeklyPlan = CENTRAL_SUBSCRIPTION_PLANS.find((p: any) => p.id === 'plan_weekly_pass');
  const monthlyPlan = CENTRAL_SUBSCRIPTION_PLANS.find((p: any) => p.id === 'plan_monthly_pass');
  assert(introPlan?.price === 1 && introPlan?.includedCredits === 40 && introPlan?.renewalPrice === 499 && introPlan?.renewalCredits === 400, 'Double Bonanza locked pricing intact (Rs 1 / 40 -> Rs 499 / 400)');
  assert(weeklyPlan?.price === 199 && weeklyPlan?.includedCredits === 230, 'Creator Weekly locked pricing intact (Rs 199 / 230)');
  assert(monthlyPlan?.price === 998 && monthlyPlan?.includedCredits === 1200, 'Creator Monthly locked pricing intact (Rs 998 / 1200)');

  const topupMap = Object.fromEntries(CENTRAL_TOP_UP_PACKS.map((t: any) => [t.id, `${t.price}:${t.credits}`]));
  assert(
    topupMap['topup_49'] === '49:45' &&
    topupMap['topup_99'] === '99:95' &&
    topupMap['topup_199'] === '199:200' &&
    topupMap['topup_399'] === '399:420',
    'All 4 locked top-up packs intact (49:45, 99:95, 199:200, 399:420)'
  );

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runWalletChannelIsolationTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
