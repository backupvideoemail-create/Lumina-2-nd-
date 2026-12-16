import http from 'http';
import fs from 'fs';
import path from 'path';
import type { Generation, PaymentRecord, CreditGrant, CreditTransaction, UserSubscription } from '../src/types/index.ts';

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

const TINY_PNG_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

const TINY_MP4_BUFFER = Buffer.from(
  '00000018667479706d703432000000006d70343269736f6d000000086d646174' +
    '41495052494d455f564944454f5f5041594c4f41445f42595445535f30313233',
  'hex'
);

async function runAcceptanceSuite() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { mediaStorage } = await import('../src/services/storage/mediaStorage.ts');
  const {
    validateFaceSwapSceneReadiness,
    normalizeFaceSwapSceneAdminStatus,
    normalizeTemplateReadinessStatus,
    isRealVideoMediaRef
  } = await import('../src/services/validation/templateReadiness.ts');
  const {
    HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION,
    evaluateHiggsfieldTestCostPreflight,
    hydrateFxCache,
    resetFxCacheForTest
  } = await import('../src/services/pricing/pricingService.ts');
  const { buildCustomerFinancialAuditReport } = await import('../src/services/audit/financialAuditService.ts');
  const { SEED_FACE_SWAP_SCENES } = await import('../src/data/faceSwapData.ts');
  const { app, __setServerTestDeps } = await import('../server.ts');

  const fsMock = new InMemoryFirestoreMock();
  const dbPath = path.resolve(process.cwd(), '.data', `verify_finalization_${Date.now()}.json`);
  const testDb = new ProductionDatabase(dbPath, { firestoreOverride: fsMock, persistToDisk: false });
  await testDb.readyPromise;

  const savedFilesToCleanup: string[] = [];

  const mockFirebaseUsers: Record<string, { uid: string; email: string; name: string }> = {
    'tok_acc_cust': {
      uid: 'uid_acc_customer_1',
      email: 'priya.sharma@example.com',
      name: 'Priya Sharma'
    },
    'tok_acc_admin': {
      uid: 'uid_acc_admin_1',
      email: 'ai.prime.studio.pro@gmail.com',
      name: 'Owner Admin'
    }
  };

  __setServerTestDeps({
    db: testDb,
    verifyFirebaseToken: async (idToken: string) => {
      const u = mockFirebaseUsers[idToken];
      if (!u) throw new Error('Invalid test Firebase token');
      return {
        uid: u.uid,
        email: u.email,
        name: u.name,
        email_verified: true
      };
    }
  });

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const loginUser = async (idToken: string) => {
    const r = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken })
    });
    const j = await r.json();
    return { status: r.status, token: j.token as string, user: j.user };
  };

  try {
    console.log('\n=== ACCEPTANCE SUITE 1: FACESWAP SCENE VIDEO ASSET DETECTION & 2-STATE ADMIN DISPLAY ===');

    const imgInVideoUrl = isRealVideoMediaRef('https://images.unsplash.com/photo-1509198397868-475647b2a1e5?auto=format&fit=crop&w=900&q=80');
    const mp4UrlOk = isRealVideoMediaRef('/api/media/fsv_test_clip.mp4');
    assert(!imgInVideoUrl && mp4UrlOk, 'F1.1 isRealVideoMediaRef rejects Unsplash static photo URLs and accepts .mp4 media refs');

    const cyberScene = SEED_FACE_SWAP_SCENES.find((s) => s.id === 'fsv_cyber_blade')!;
    const cyberCheck = validateFaceSwapSceneReadiness(cyberScene);
    const cyberAdminInfo = normalizeFaceSwapSceneAdminStatus(cyberScene);
    const validSceneAdminInfo = normalizeFaceSwapSceneAdminStatus({
      ...cyberScene,
      id: 'fsv_valid_mp4_scene',
      sourceVideoPreview: '/api/media/valid_driving_scene.mp4',
      provider: 'higgsfield',
      adapter: 'faceSwapAdapter',
      model: 'hf_mult_motion_control_flash',
      workflow: 'MOTION_TRANSFER',
      resolution: '480p'
    });
    assert(
      !cyberCheck.ready &&
        cyberAdminInfo.adminDisplayStatus === 'NOT READY' &&
        Boolean(cyberAdminInfo.recommendedFix?.includes('MP4')) &&
        validSceneAdminInfo.adminDisplayStatus === 'READY' &&
        validSceneAdminInfo.isCustomerAvailable === true,
      `F1.2 Unsplash FaceSwap scene (${cyberScene.id}) marked NOT READY with video fix; valid .mp4 scene marked READY`
    );

    console.log('\n=== ACCEPTANCE SUITE 2: TWO-STATE TEMPLATE ADMIN DISPLAY VS CUSTOMER AVAILABILITY ===');

    const freshActiveTplNorm = normalizeTemplateReadinessStatus({
      id: 'tpl_new_active_photo',
      title: 'Royal Diwali Portrait',
      type: 'photo',
      category: 'Festival',
      engine: 'AI_GENERATION',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-2.5-flash-image',
      workflow: 'PHOTO_GENERATION',
      cover: TINY_PNG_BASE64,
      preview: TINY_PNG_BASE64,
      sampleResult: TINY_PNG_BASE64,
      isActive: true,
      readinessStatus: 'TEST_REQUIRED',
      requiredInputs: [{ id: 'slot_1', label: 'Face Photo', type: 'image', role: 'CUSTOMER_SOURCE_PHOTO', isRequired: true }],
      recipe: {
        version: '1.0',
        prompt: 'Royal Diwali portrait lighting',
        inputType: 'IMAGE_ONLY',
        provider: 'gemini',
        model: 'gemini-2.5-flash-image',
        engine: 'AI_GENERATION',
        workflow: 'PHOTO_GENERATION'
      }
    });
    const pausedTplNorm = normalizeTemplateReadinessStatus({
      id: 'tpl_paused_check',
      title: 'Paused Portrait',
      type: 'photo',
      category: 'Trending',
      engine: 'AI_GENERATION',
      provider: 'gemini',
      model: 'gemini-2.5-flash-image',
      workflow: 'PHOTO_GENERATION',
      cover: TINY_PNG_BASE64,
      sampleResult: TINY_PNG_BASE64,
      isActive: false,
      recipe: {
        version: '1.0',
        prompt: 'Test prompt',
        inputType: 'IMAGE_ONLY',
        provider: 'gemini',
        model: 'gemini-2.5-flash-image',
        engine: 'AI_GENERATION',
        workflow: 'PHOTO_GENERATION'
      }
    });
    assert(
      freshActiveTplNorm.adminDisplayStatus === 'READY' &&
        freshActiveTplNorm.isCustomerGeneratable === true &&
        pausedTplNorm.adminDisplayStatus === 'NOT READY' &&
        pausedTplNorm.isCustomerGeneratable === false,
      'F2.1 Published valid active template shows Admin READY & isCustomerGeneratable=true; paused/faulty shows NOT READY'
    );

    console.log('\n=== ACCEPTANCE SUITE 3: HIGGSFIELD PRICING RECONCILIATION & UNRESTRICTED ADMIN PREFLIGHT ===');

    const prevBillingVerified = process.env.HIGGSFIELD_BILLING_VERIFIED;
    delete process.env.HIGGSFIELD_BILLING_VERIFIED;

    const pfLight480 = evaluateHiggsfieldTestCostPreflight({
      modelId: 'hf_mult_motion_control_flash',
      resolution: '480p',
      probedSourceSeconds: 2.5,
      outputSeconds: 4
    });
    const pfLightOverOldCap = evaluateHiggsfieldTestCostPreflight({
      modelId: 'hf_mult_motion_control_flash',
      resolution: '720p',
      probedSourceSeconds: 10,
      outputSeconds: 10
    });
    const pfStandardOverOldCap = evaluateHiggsfieldTestCostPreflight({
      modelId: 'hf_genjutsu_motion_transfer_standard',
      resolution: '720p',
      probedSourceSeconds: 12,
      outputSeconds: 12
    });
    const pfUnprobed = evaluateHiggsfieldTestCostPreflight({
      modelId: 'hf_mult_motion_control_flash',
      resolution: '480p',
      probedSourceSeconds: null,
      outputSeconds: 4
    });
    const pf1080p = evaluateHiggsfieldTestCostPreflight({
      modelId: 'hf_mult_motion_control_flash',
      resolution: '1080p',
      probedSourceSeconds: 6,
      outputSeconds: 4
    });

    if (prevBillingVerified !== undefined) {
      process.env.HIGGSFIELD_BILLING_VERIFIED = prevBillingVerified;
    }

    // Verify AdminTestRun persists estimate + providerRequestId + providerStatus + actual cost for >$0.50 run
    const unrestrictedRunId = `adm_unres_${Date.now()}`;
    testDb.recordAdminTestRun({
      genId: unrestrictedRunId,
      adminEmail: 'owner@example.com',
      templateId: 'fsv_test_unrestricted',
      templateTitle: 'Unrestricted 720p Test',
      model: 'hf_mult_motion_control_flash',
      estimatedCostUsd: pfLightOverOldCap.estimatedCostUsd ?? 1.471,
      providerCostUsd: 0,
      providerRequestId: 'hf_req_unrestricted_720p',
      providerStatus: 'submitted',
      status: 'submitted'
    });
    const updatedUnrestrictedRun = testDb.updateAdminTestRun(unrestrictedRunId, {
      status: 'completed',
      providerStatus: 'completed',
      actualProviderCostUsd: pfLightOverOldCap.estimatedCostUsd ?? 1.471,
      providerCostUsd: pfLightOverOldCap.estimatedCostUsd ?? 1.471
    });

    assert(
      HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION.genjutsuLight.openApiDocRatesUsd['480p'] === 0.0739 &&
        HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION.genjutsuLight.playgroundRatesUsd['480p'] === 0.05 &&
        HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION.standardGenjutsu.ratesUsd['480p'] === 0.154 &&
        HIGGSFIELD_ENDPOINT_TARIFF_RECONCILIATION.standardGenjutsu.ratesUsd['720p'] === 0.3446 &&
        pfLight480.allowed === true &&
        pfLight480.maxCapUsd === null &&
        pfLight480.estimatedCostUsd === Number((4 * 0.0739).toFixed(4)) &&
        pfLightOverOldCap.allowed === true &&
        (pfLightOverOldCap.estimatedCostUsd || 0) > 0.5 &&
        pfLightOverOldCap.estimatedCostUsd === Number((10 * 0.1471).toFixed(4)) &&
        pfStandardOverOldCap.allowed === true &&
        pfStandardOverOldCap.estimatedCostUsd === Number((12 * 0.3446).toFixed(4)) &&
        pfUnprobed.allowed === false &&
        pfUnprobed.code === 'UNPROBED_SOURCE_DURATION' &&
        pf1080p.allowed === false &&
        pf1080p.code === 'UNSUPPORTED_RESOLUTION' &&
        updatedUnrestrictedRun?.providerRequestId === 'hf_req_unrestricted_720p' &&
        updatedUnrestrictedRun?.estimatedCostUsd === Number((10 * 0.1471).toFixed(4)) &&
        updatedUnrestrictedRun?.actualProviderCostUsd === Number((10 * 0.1471).toFixed(4)),
      `F3.1 Unrestricted Admin preflight removes $0.50 cap (720p 10s Light=$${pfLightOverOldCap.estimatedCostUsd}, Standard 12s=$${pfStandardOverOldCap.estimatedCostUsd} allowed), blocks UNPROBED/1080p, & persists AdminTestRun provider tracking`
    );

    const sessCust = await loginUser('tok_acc_cust');
    const sessAdmin = await loginUser('tok_acc_admin');
    assert(sessCust.status === 200 && sessAdmin.status === 200, 'F3.2 Authenticated test customer & owner admin sessions');

    // Seed cyberScene (Unsplash static URL in sourceVideoPreview) in isolated testDb
    await testDb.createFaceSwapScene(cyberScene);

    // Admin FaceSwap scene verify-test must block Unsplash scene BEFORE calling Higgsfield ($0 spent)
    const fsvUnsplashRes = await fetch(`${baseUrl}/api/admin/faceswap/scenes/fsv_cyber_blade/verify-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
      body: JSON.stringify({})
    });
    const fsvUnsplashJson = await fsvUnsplashRes.json();

    // Create a scene with a real saved MP4 buffer (probed duration unavailable -> must block cleanly UNPROBED_SOURCE_DURATION with $0 spent)
    const savedValidClip = await mediaStorage.saveMedia(TINY_MP4_BUFFER, 'user_gen', `valid_clip_${Date.now()}.mp4`, sessAdmin.user.id, true);
    if (savedValidClip.filePath) savedFilesToCleanup.push(savedValidClip.filePath);
    const createdSceneRes = await fetch(`${baseUrl}/api/admin/faceswap/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
      body: JSON.stringify({
        title: 'Valid MP4 Preflight Test Scene',
        description: 'Testing preflight duration probe gate',
        category: 'Dance & Viral',
        sourceVideoPreview: savedValidClip.publicUrl,
        creditCost: 35,
        durationSeconds: 4,
        aspectRatio: '9:16',
        provider: 'higgsfield',
        adapter: 'faceSwapAdapter',
        model: 'hf_mult_motion_control_flash',
        workflow: 'MOTION_TRANSFER',
        resolution: '480p',
        isActive: true
      })
    });
    const createdSceneJson = await createdSceneRes.json();
    const fsvUnprobedRes = await fetch(`${baseUrl}/api/admin/faceswap/scenes/${createdSceneJson.scene.id}/verify-test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
      body: JSON.stringify({})
    });
    const fsvUnprobedJson = await fsvUnprobedRes.json();

    assert(
      fsvUnsplashRes.status === 400 &&
        fsvUnsplashJson.code === 'SCENE_NOT_READY' &&
        createdSceneRes.status === 200 &&
        fsvUnprobedRes.status === 400 &&
        fsvUnprobedJson.code === 'UNPROBED_SOURCE_DURATION',
      `F3.3 POST /api/admin/faceswap/scenes/:id/verify-test blocks Unsplash scene (${fsvUnsplashJson.code}) & unprobed video (${fsvUnprobedJson.code}) at $0`
    );

    console.log('\n=== ACCEPTANCE SUITE 4: READ-ONLY FINANCIAL & 40% MARKUP AUDIT ===');

    const nowIso = new Date().toISOString();
    const u1: any = {
      id: sessCust.user.id,
      email: 'priya.sharma@example.com',
      name: 'Priya Sharma',
      onboarded: true,
      generationCount: 2,
      role: 'user',
      createdAt: nowIso
    };
    const w1: Record<string, any> = {
      [sessCust.user.id]: { userId: sessCust.user.id, balance: 15, lifetimePurchased: 100, lifetimeUsed: 85, updatedAt: nowIso }
    };
    const g1: CreditGrant[] = [
      {
        id: 'gr_1',
        userId: sessCust.user.id,
        source: 'topup',
        creditsGranted: 100,
        creditsRemaining: 25,
        grantedAt: nowIso,
        expiresAt: new Date(Date.now() + 86400000).toISOString()
      }
    ]; // Intentional parity delta (wallet=15 vs grant=25) to verify mismatch detection!
    const t1: CreditTransaction[] = [
      { id: 'tx_1', userId: sessCust.user.id, type: 'purchase', amount: 100, description: 'Pack', referenceId: 'pay_dup_ref', createdAt: nowIso },
      { id: 'tx_2', userId: sessCust.user.id, type: 'purchase', amount: 100, description: 'Pack Dup', referenceId: 'pay_dup_ref', createdAt: nowIso }
    ];
    const p1: PaymentRecord[] = [
      {
        id: 'pay_rec_1',
        userId: sessCust.user.id,
        orderId: 'ord_1',
        paymentId: 'pay_1',
        provider: 'razorpay',
        amount: 199,
        currency: 'INR',
        type: 'one_time',
        isAutoPay: false,
        verificationStatus: 'verified',
        status: 'captured',
        createdAt: nowIso,
        updatedAt: nowIso
      },
      {
        id: 'pay_rec_2',
        userId: sessCust.user.id,
        orderId: 'ord_2',
        paymentId: 'pay_2',
        provider: 'razorpay',
        amount: 49,
        currency: 'INR',
        type: 'one_time',
        isAutoPay: false,
        verificationStatus: 'verified',
        status: 'refunded',
        createdAt: nowIso,
        updatedAt: nowIso
      }
    ];
    const s1: UserSubscription[] = [];
    const gens: Generation[] = [
      {
        id: 'gen_legacy_unmeasured',
        userId: sessCust.user.id,
        templateId: 'tpl_photo_1',
        templateTitle: 'Legacy Gemini Photo',
        templateType: 'photo',
        aspectRatio: '9:16',
        status: 'completed',
        chargeStatus: 'finalized',
        creditCost: 5,
        inputMediaUrl: TINY_PNG_BASE64,
        engine: 'AI_GENERATION',
        model: 'gemini-2.5-flash-image',
        workflow: 'PHOTO_GENERATION',
        createdAt: nowIso,
        isAiGenerated: true
      },
      {
        id: 'gen_measured_ok',
        userId: sessCust.user.id,
        templateId: 'tpl_photo_1',
        templateTitle: 'Measured Gemini Photo',
        templateType: 'photo',
        aspectRatio: '9:16',
        status: 'completed',
        chargeStatus: 'finalized',
        creditCost: 5,
        actualCostStatus: 'MEASURED_RECEIPT',
        actualProviderCostUsd: 0.039,
        pricingSnapshot: {
          capturedAt: nowIso,
          provider: 'gemini',
          model: 'gemini-2.5-flash-image',
          usdToInrRate: 86,
          fxSource: 'live',
          markupPercent: 40,
          creditsPerInr: 1,
          estimatedProviderCostUsd: 0.039,
          estimatedCredits: 5,
          actualCostBasis: 'provider_receipt'
        },
        inputMediaUrl: TINY_PNG_BASE64,
        engine: 'AI_GENERATION',
        model: 'gemini-2.5-flash-image',
        workflow: 'PHOTO_GENERATION',
        createdAt: nowIso,
        isAiGenerated: true
      }
    ];

    const auditReport = buildCustomerFinancialAuditReport({
      users: [u1],
      wallets: w1,
      creditGrants: g1,
      transactions: t1,
      generations: gens,
      payments: p1,
      subscriptions: s1,
      fxStatus: { status: 'LIVE_FRESH', rate: 86, source: 'test', isFresh: true, fetchedAt: nowIso, expiresAt: nowIso } as any,
      dataSourceLabel: 'test_snapshot_readonly'
    });

    const unmeasuredGenAudit = auditReport.generations.find((g) => g.generationId === 'gen_legacy_unmeasured');
    const measuredGenAudit = auditReport.generations.find((g) => g.generationId === 'gen_measured_ok');

    // Also invoke live endpoint GET /api/admin/audit/customer-financials as Admin (and verify 403 for customer)
    const auditHttpCust = await fetch(`${baseUrl}/api/admin/audit/customer-financials`, {
      headers: { Authorization: `Bearer ${sessCust.token}` }
    });
    const auditHttpAdmin = await fetch(`${baseUrl}/api/admin/audit/customer-financials`, {
      headers: { Authorization: `Bearer ${sessAdmin.token}` }
    });
    const auditHttpJson = await auditHttpAdmin.json();

    assert(
      auditReport.readOnlyVerified === true &&
        auditReport.databaseWriteCount === 0 &&
        auditReport.razorpaySummary.grossCollectedInr === 248 &&
        auditReport.razorpaySummary.refundsInr === 49 &&
        auditReport.razorpaySummary.netCollectedInr === 199 &&
        auditReport.ledgerSummary.walletGrantMismatchesCount === 1 &&
        auditReport.ledgerSummary.duplicateTransactionRefsCount === 1 &&
        unmeasuredGenAudit?.costRecordStatus === 'ACTUAL COST NOT RECORDED' &&
        measuredGenAudit?.costRecordStatus === 'MEASURED_RECEIPT' &&
        measuredGenAudit?.markupCheckStatus === 'VERIFIED_40_MARKUP' &&
        auditReport.customers[0].maskedEmail !== 'priya.sharma@example.com' &&
        auditHttpCust.status === 403 &&
        auditHttpAdmin.status === 200 &&
        auditHttpJson.report?.databaseWriteCount === 0,
      'F4.1 Read-only audit verifies 0 DB writes, masks PII, separates Razorpay gross/refunds/net, catches wallet/grant & duplicate tx mismatches, checks single 40% markup, and labels unmeasured runs ACTUAL COST NOT RECORDED'
    );

    console.log('\n=== ACCEPTANCE SUITE 5: IMMUTABLE PRICING SNAPSHOT ON GENERATION ===');

    hydrateFxCache({
      rate: 86,
      source: 'acceptance_fixture',
      fetchedAt: nowIso,
      expiresAt: new Date(Date.now() + 3600_000).toISOString()
    });
    try {
      await testDb.creditWallet(sessCust.user.id, 100, 'Acceptance Seed Credits', `acc_seed_${Date.now()}`, 'purchase');
      const tplRes = await fetch(`${baseUrl}/api/admin/templates`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
        body: JSON.stringify({
          title: 'Snapshot SmartCanvas Check',
          type: 'photo',
          category: 'Retro 80s',
          engine: 'SMART_TEMPLATE',
          provider: 'smart_template',
          model: 'smart_canvas_ffmpeg',
          workflow: 'retro-polaroid-warm',
          mediaBase64: TINY_PNG_BASE64,
          coverBase64: TINY_PNG_BASE64,
          sampleResultBase64: TINY_PNG_BASE64,
          isActive: true,
          recipe: { version: '1.0', inputType: 'IMAGE_ONLY', prompt: 'Polaroid glow' }
        })
      });
      const tplJson = await tplRes.json();
      const genRes = await fetch(`${baseUrl}/api/generations/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessCust.token}` },
        body: JSON.stringify({ templateId: tplJson.template.id, inputMediaUrl: TINY_PNG_BASE64 })
      });
      const genJson = await genRes.json();
      const snap = genJson.generation?.pricingSnapshot;
      assert(
        genRes.status === 200 &&
          Boolean(snap?.capturedAt) &&
          snap?.markupPercent === 0 &&
          snap?.usdToInrRate === 86,
        `F5.1 Immutable pricingSnapshot captured on generation start (rate=${snap?.usdToInrRate}, smartLocalMarkup=${snap?.markupPercent}%)`
      );
    } finally {
      resetFxCacheForTest();
    }

    console.log('\n=== ACCEPTANCE SUITE 6: MONITORING ALERT CLASSIFICATION & 15M WINDOW ===');

    const alertsRes = await fetch(`${baseUrl}/api/admin/monitoring/alerts`, {
      headers: { Authorization: `Bearer ${sessAdmin.token}` }
    });
    const alertsJson = await alertsRes.json();
    assert(
      alertsRes.status === 200 &&
        alertsJson.telemetryWindow?.windowMinutes === 15 &&
        Boolean(alertsJson.telemetryWindow?.coverageStatus) &&
        alertsJson.classifiedAlerts?.counts &&
        typeof alertsJson.classifiedAlerts.counts.CURRENTLY_ACTIVE === 'number' &&
        typeof alertsJson.classifiedAlerts.counts.OBSOLETE_HISTORICAL === 'number',
      `F6.1 Monitoring endpoint reports 15m telemetryWindow (${alertsJson.telemetryWindow?.coverageStatus}) & 4-bucket classifiedAlerts`
    );

    console.log('\n=== ACCEPTANCE SUITE 7: CORS HEADER HYGIENE & ACCOUNT DELETION RETENTION ===');

    const corsRes = await fetch(`${baseUrl}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://ai-prime-studio-photo-video.asia-southeast1.run.app' }
    });
    const allowHeaders = (corsRes.headers.get('access-control-allow-headers') || '').toLowerCase();

    // Add customer media + payment + subscription before account deletion
    const custPrivateFile = await mediaStorage.saveMedia(TINY_PNG_BASE64, 'user_gen', `del_test_${Date.now()}.png`, sessCust.user.id, false);
    await testDb.recordPayment({
      id: `pay_del_${Date.now()}`,
      userId: sessCust.user.id,
      orderId: `ord_del_${Date.now()}`,
      paymentId: `rzp_del_${Date.now()}`,
      provider: 'razorpay',
      amount: 499,
      currency: 'INR',
      type: 'subscription',
      isAutoPay: true,
      verificationStatus: 'verified',
      status: 'captured',
      createdAt: nowIso,
      updatedAt: nowIso
    });
    await testDb.setSubscription({
      id: `sub_del_${Date.now()}`,
      userId: sessCust.user.id,
      planId: 'plan_weekly_pro',
      planName: 'Weekly Pro',
      provider: 'razorpay',
      mandateId: 'sub_rzp_mandate_kept',
      subscriptionId: 'sub_rzp_mandate_kept',
      status: 'active',
      startAt: nowIso,
      nextChargeAt: nowIso,
      renewalAmount: 499,
      createdAt: nowIso,
      updatedAt: nowIso
    });

    const delRes = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sessCust.token}` }
    });
    const delJson = await delRes.json();
    const userAfterDel = await testDb.getUser(sessCust.user.id);
    const custMediaExistsAfter = custPrivateFile.filePath ? fs.existsSync(custPrivateFile.filePath) : false;
    const restrictedSubs = (testDb.raw as any).restrictedSubscriptions
      ? Object.values((testDb.raw as any).restrictedSubscriptions).filter((s: any) => s.userId === sessCust.user.id)
      : [];

    assert(
      !allowHeaders.includes('x-user-id') &&
        !allowHeaders.includes('x-admin-key') &&
        allowHeaders.includes('authorization') &&
        delRes.status === 200 &&
        delJson.success === true &&
        !userAfterDel &&
        !custMediaExistsAfter &&
        restrictedSubs.length > 0,
      'F7.1 CORS drops x-user-id/x-admin-key; DELETE /api/auth/account removes user & private media while retaining payment/mandate audit trail'
    );

    console.log('\n=== ACCEPTANCE SUITE 8: BINARY ADMIN UPLOAD, SYNTHWAVE MATRIX, PUBLIC FACESWAP FILTER & ZERO PENDING UI ===');

    // F8.1 Raw binary /api/admin/upload-media + deduplicated /api/admin/templates + early 404 PUT
    const tinyPngRawBuf = Buffer.from(TINY_PNG_BASE64.split(',')[1], 'base64');
    const binUploadRes = await fetch(
      `${baseUrl}/api/admin/upload-media?filename=test_after.png&mimeType=image%2Fpng`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Filename': 'test_after.png',
          'X-Mime-Type': 'image/png',
          Authorization: `Bearer ${sessAdmin.token}`
        },
        body: tinyPngRawBuf
      }
    );
    const binUploadJson = await binUploadRes.json();
    if (binUploadJson?.fileId) {
      const fMeta = await mediaStorage.getMetadata(binUploadJson.fileId);
      if (fMeta?.filePath) savedFilesToCleanup.push(fMeta.filePath);
    }
    const dedupTplRes = await fetch(`${baseUrl}/api/admin/templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
      body: JSON.stringify({
        title: 'Dedup Binary Upload Template',
        type: 'photo',
        category: 'Trending',
        engine: 'AI_GENERATION',
        provider: 'gemini',
        model: 'gemini-3.1-flash-lite-image',
        workflow: 'PHOTO_GENERATION',
        mediaBase64: TINY_PNG_BASE64,
        coverBase64: TINY_PNG_BASE64,
        coverImageBase64: TINY_PNG_BASE64,
        sampleResultBase64: TINY_PNG_BASE64,
        isActive: true,
        recipe: {
          version: '1.0',
          inputType: 'IMAGE_ONLY',
          prompt: 'Editorial golden portrait studio style',
          sampleResult: TINY_PNG_BASE64
        }
      })
    });
    const dedupTplJson = await dedupTplRes.json();
    const put404Res = await fetch(`${baseUrl}/api/admin/templates/non_existent_tpl_id_404`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
      body: JSON.stringify({ title: 'Should Fail 404 First', sampleResultBase64: TINY_PNG_BASE64 })
    });
    assert(
      binUploadRes.status === 200 &&
        binUploadJson.success === true &&
        Boolean(binUploadJson.url) &&
        dedupTplRes.status === 200 &&
        dedupTplJson.success === true &&
        dedupTplJson.template?.cover === dedupTplJson.template?.sampleResult &&
        !String(dedupTplJson.template?.recipe?.sampleResult || '').startsWith('data:') &&
        put404Res.status === 404,
      'F8.1 Binary /api/admin/upload-media succeeds, identical data URIs deduplicate across roles, and PUT returns 404 before uploads'
    );

    // F8.2 Synthwave-v2 readiness matrix alignment
    const { SEED_TEMPLATES } = await import('../src/data/templatesData.ts');
    const synthSeedTpl = SEED_TEMPLATES.find((t) => t.id === 'tpl_cyber_synthwave_horizon')!;
    await testDb.addTemplate({ ...synthSeedTpl, isActive: true });
    const matrixRes = await fetch(`${baseUrl}/api/admin/readiness/matrix`, {
      headers: { Authorization: `Bearer ${sessAdmin.token}` }
    });
    const matrixJson = await matrixRes.json();
    const synthItem = Array.isArray(matrixJson?.items)
      ? matrixJson.items.find((i: any) => i.id === 'tpl_cyber_synthwave_horizon')
      : null;
    assert(
      matrixRes.status === 200 &&
        Boolean(synthItem) &&
        synthItem.provider === 'smart_template' &&
        synthItem.adapter === 'smartCanvas' &&
        synthItem.model === 'smart_canvas_ffmpeg' &&
        synthItem.billingStatus === 'FREE_LOCAL' &&
        synthItem.finalStatus === 'READY_CONFIG',
      `F8.2 tpl_cyber_synthwave_horizon aligns cleanly in readiness matrix (provider=${synthItem?.provider}, adapter=${synthItem?.adapter}, status=${synthItem?.finalStatus})`
    );

    // F8.3 Public /api/faceswap/scenes excludes image-only scenes while Admin retains them
    for (const s of SEED_FACE_SWAP_SCENES) {
      await testDb.createFaceSwapScene({ ...s, isActive: true, status: 'published' });
    }
    const pubScenesRes = await fetch(`${baseUrl}/api/faceswap/scenes`);
    const pubScenesJson = await pubScenesRes.json();
    const admScenesRes = await fetch(`${baseUrl}/api/admin/faceswap/scenes`, {
      headers: { Authorization: `Bearer ${sessAdmin.token}` }
    });
    const admScenesJson = await admScenesRes.json();
    const pubIds = new Set((pubScenesJson.scenes || []).map((s: any) => s.id));
    const admIds = new Set((admScenesJson.scenes || []).map((s: any) => s.id));
    assert(
      pubScenesRes.status === 200 &&
        !pubIds.has('fsv_cyber_blade') &&
        !pubIds.has('fsv_royal_maharaja') &&
        !pubIds.has('fsv_sunset_yacht') &&
        admIds.has('fsv_cyber_blade') &&
        admIds.has('fsv_royal_maharaja') &&
        admIds.has('fsv_sunset_yacht'),
      'F8.3 Public /api/faceswap/scenes excludes non-MP4 image-only scenes while Admin keeps them visible for repair'
    );

    // F8.4 Static UI guard: zero customer Pending text in TemplateDetailModal / FaceSwapModal
    const detailSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TemplateDetailModal.tsx'), 'utf-8');
    const faceSwapSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapModal.tsx'), 'utf-8');
    assert(
      !detailSrc.includes('Resolution verification pending (जाँच लंबित)') &&
        !detailSrc.includes('Duration verification pending (जाँच लंबित)') &&
        !detailSrc.includes("'Quote Pending'") &&
        !faceSwapSrc.includes(": 'Pending'") &&
        detailSrc.includes("isVerifiedAdminUser ? 'Verification Pending' : 'Temporarily Unavailable'"),
      'F8.4 Customer UI removes all Resolution/Duration/Quote Pending states while keeping Admin-only guard'
    );

    // =========================================================================
    // SUITE 9: RECIPE FIRESTORE ENTITY HEALING & CANONICAL FIREBASE ALIGNMENT
    // =========================================================================
    const {
      assertValidFirestoreEntity,
      evaluateDatabaseLock,
      normalizeTemplateRecipeForFirestore,
      CANONICAL_PROJECT_ID
    } = await import('../src/services/db/database.ts');

    // F9.1 Money Rich Look photo template save + dirty recipe normalization + PUT healing
    let nestedArrayRejected = false;
    try {
      assertValidFirestoreEntity({ id: 'bad', recipe: { nestedBad: [['a', 'b']] } });
    } catch (e: any) {
      nestedArrayRejected = String(e?.message || '').includes('Property recipe contains an invalid nested entity');
    }

    const directNorm = normalizeTemplateRecipeForFirestore({
      prompt: 'Luxury billionaire golden hour penthouse money rich look',
      settings: {
        badNaN: Number.NaN,
        badInf: Number.POSITIVE_INFINITY,
        badUndef: undefined,
        '': 'emptyKey',
        __reserved__: 'reservedKey',
        okNum: 0.9
      }
    } as any) as any;

    const moneyRichPostRes = await fetch(`${baseUrl}/api/admin/templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
      body: JSON.stringify({
        id: 'tpl_money_rich_look_test',
        title: 'Money Rich Look',
        type: 'photo',
        category: 'Luxury',
        engine: 'AI_GENERATION',
        provider: 'gemini',
        model: 'gemini-3.1-flash-lite-image',
        workflow: 'PHOTO_GENERATION',
        sampleResultBase64: TINY_PNG_BASE64,
        isActive: true,
        recipe: {
          version: '1.0',
          inputType: 'IMAGE_ONLY',
          provider: 'gemini',
          model: 'gemini-3.1-flash-lite-image',
          engine: 'AI_GENERATION',
          prompt: 'Luxury billionaire golden hour penthouse money rich editorial portrait',
          referenceAssets: [TINY_PNG_BASE64, ['nested_bad_array_value'], ''] as any,
          requiredInputs: [
            { id: 'user_face', label: 'Upload Your Face', type: 'image', isRequired: true }
          ],
          settings: {
            styleWeight: 0.9,
            '': 'emptyKeyMustBeStripped',
            __reserved__: 'reservedKeyMustBeStripped'
          }
        }
      })
    });
    const moneyRichPostJson = await moneyRichPostRes.json();

    // Verify editing & healing via PUT also preserves recipe as plain object without nested-entity error
    const moneyRichPutRes = await fetch(`${baseUrl}/api/admin/templates/tpl_money_rich_look_test`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
      body: JSON.stringify({
        title: 'Money Rich Look (Edited)',
        recipe: {
          prompt: 'Updated luxury billionaire penthouse editorial look',
          referenceAssets: [TINY_PNG_BASE64, ['extra_nested']],
          settings: { contrast: 1.1, '': 'badEmpty', __internal__: 'badReserved' }
        }
      })
    });
    const moneyRichPutJson = await moneyRichPutRes.json();

    const storedMoneyDoc = await fsMock.collection('templates').doc('tpl_money_rich_look_test').get();
    const storedMoneyData = storedMoneyDoc.data() as any;

    assert(
      nestedArrayRejected &&
        directNorm?.settings?.okNum === 0.9 &&
        !('badNaN' in (directNorm?.settings || {})) &&
        !('badInf' in (directNorm?.settings || {})) &&
        !('badUndef' in (directNorm?.settings || {})) &&
        !('' in (directNorm?.settings || {})) &&
        !('__reserved__' in (directNorm?.settings || {})) &&
        moneyRichPostRes.status === 200 &&
        moneyRichPostJson.success === true &&
        moneyRichPutRes.status === 200 &&
        moneyRichPutJson.success === true &&
        storedMoneyDoc.exists &&
        typeof storedMoneyData.recipe === 'object' &&
        storedMoneyData.recipe !== null &&
        !Array.isArray(storedMoneyData.recipe) &&
        Array.isArray(storedMoneyData.recipe.referenceAssets) &&
        storedMoneyData.recipe.referenceAssets.every((u: string) => !u.startsWith('data:')) &&
        storedMoneyData.recipe.prompt === 'Updated luxury billionaire penthouse editorial look' &&
        storedMoneyData.recipe.settings?.contrast === 1.1 &&
        !('' in (storedMoneyData.recipe.settings || {})) &&
        !('__internal__' in (storedMoneyData.recipe.settings || {})),
      'F9.1 Money Rich Look photo template saves & edits cleanly in Firestore with plain object recipe (never JSON-stringified) and dirty nested entities healed'
    );

    // F9.2 Simulated cold-reload preserves BOTH Photo ("Money Rich Look") and Video templates
    const coldReloadDbPath = path.resolve(process.cwd(), '.data', `verify_cold_reload_${Date.now()}.json`);
    const reloadedDb = new ProductionDatabase(coldReloadDbPath, { firestoreOverride: fsMock, persistToDisk: false });
    await reloadedDb.readyPromise;
    await reloadedDb.loadAuthoritativeFromFirestore();
    const reloadedTemplates = reloadedDb.getAllTemplatesAdmin();
    const reloadedMoneyRich = reloadedTemplates.find((t) => t.id === 'tpl_money_rich_look_test');
    const reloadedSynth = reloadedTemplates.find((t) => t.id === 'tpl_cyber_synthwave_horizon');
    assert(
      Boolean(reloadedMoneyRich) &&
        reloadedMoneyRich?.type === 'photo' &&
        typeof reloadedMoneyRich?.recipe === 'object' &&
        Boolean(reloadedSynth) &&
        reloadedSynth?.type === 'video',
      'F9.2 Cold-reload from authoritative Firestore preserves both Photo (Money Rich Look) and Video templates cleanly'
    );

    // F9.3 Canonical Firebase/Firestore lock + admin health-check probe + auth project mismatch rejection
    const cfgRaw = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8'));
    const lockNamedDb = evaluateDatabaseLock({
      configuredProjectId: CANONICAL_PROJECT_ID,
      configuredDatabaseId: '(default)',
      envDatabaseOverride: 'ai-prime-studio-db'
    });
    const lockWrongProj = evaluateDatabaseLock({
      configuredProjectId: 'gen-lang-client-0525281130',
      configuredDatabaseId: '(default)',
      envDatabaseOverride: ''
    });

    const healthCheckRes = await fetch(`${baseUrl}/api/admin/health-check`, {
      headers: { Authorization: `Bearer ${sessAdmin.token}` }
    });
    const healthCheckJson = await healthCheckRes.json();

    const adminTplMetaRes = await fetch(`${baseUrl}/api/admin/templates`, {
      headers: { Authorization: `Bearer ${sessAdmin.token}` }
    });
    const adminTplMetaJson = await adminTplMetaRes.json();

    // Temporarily test real project mismatch detection in /api/auth/firebase-session
    const fakeHeader = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const fakePayload = Buffer.from(
      JSON.stringify({
        aud: 'gen-lang-client-0525281130',
        iss: 'https://securetoken.google.com/gen-lang-client-0525281130',
        sub: 'wrong_proj_user'
      })
    ).toString('base64url');
    const mismatchJwt = `${fakeHeader}.${fakePayload}.fakesig`;
    __setServerTestDeps({ verifyFirebaseToken: null });
    const mismatchAuthRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: mismatchJwt })
    });
    const mismatchAuthJson = await mismatchAuthRes.json();

    assert(
      cfgRaw.projectId === 'ai-prime-studio' &&
        cfgRaw.messagingSenderId === '855598524398' &&
        cfgRaw.firestoreDatabaseId === '(default)' &&
        lockNamedDb.blocked === true &&
        lockWrongProj.blocked === true &&
        healthCheckRes.status === 200 &&
        healthCheckJson.clientFirebase?.projectId === 'ai-prime-studio' &&
        healthCheckJson.clientFirebase?.firestoreDatabaseId === '(default)' &&
        typeof healthCheckJson.liveFirestoreProbe?.ok === 'boolean' &&
        typeof healthCheckJson.catalogBreakdown?.photoTemplatesCount === 'number' &&
        typeof healthCheckJson.catalogBreakdown?.videoTemplatesCount === 'number' &&
        adminTplMetaJson.catalogMeta?.firestoreConnected === true &&
        mismatchAuthRes.status === 401 &&
        mismatchAuthJson.code === 'AUTH_PROJECT_MISMATCH' &&
        mismatchAuthJson.expectedProjectId === 'ai-prime-studio',
      'F9.3 Canonical ai-prime-studio/(default) lock, admin health-check live probe & photo/video counts, catalogMeta, and AUTH_PROJECT_MISMATCH verified'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const fp of savedFilesToCleanup) {
      try {
        if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
      } catch {}
    }
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {}
  }

  console.log(`\nFINALIZATION ACCEPTANCE SUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

runAcceptanceSuite().catch((err) => {
  console.error('[FATAL VERIFY ERROR]:', err);
  process.exit(1);
});
