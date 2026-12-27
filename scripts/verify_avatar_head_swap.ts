import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

process.env.IS_ISOLATED_TEST = 'true';
process.env.ISOLATED_TEST_MODE = 'true';
process.env.NODE_ENV = 'test';
process.env.AI_AVATAR_ENABLED = 'true';
process.env.AI_AVATAR_MODE_B_ENABLED = 'true';
process.env.WAVESPEED_API_KEY = 'ws_test_mock_key_head_swap_000';
process.env.GEMINI_API_KEY = 'gem_test_mock_key_head_swap_000';

import {
  HEAD_SWAP_MODEL_ID,
  HEAD_SWAP_PUBLISHED_USD_PER_RUN,
  buildHeadSwapRequest,
  submitHeadSwap
} from '../src/services/ai/waveSpeedAvatarAdapter.ts';
import {
  HEAD_SWAP_LAUNCH_PRICING_CONFIG,
  MODEL_REGISTRY,
  resolveHeadSwapLaunchCharge
} from '../src/services/pricing/pricingService.ts';
import {
  AVATAR_LOOK_CATEGORIES,
  AVATAR_PERFORMANCE_PRESETS
} from '../src/types/index.ts';
import { PRIVATE_MEDIA_PREFIXES } from '../src/services/storage/mediaStorage.ts';

function pass(label: string) {
  console.log(`[PASS] ${label}`);
}

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

async function run() {
  console.log('=== AI Avatar Custom Look (Two-Photo Head Swap) Verification ===');

  // 1. Model registry & active 4-credit setup pricing lock (0% markup on setup)
  const regEntry = MODEL_REGISTRY[HEAD_SWAP_MODEL_ID];
  assert.ok(regEntry, 'wavespeed-ai/image-head-swap must be registered in MODEL_REGISTRY');
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.launchCustomerChargeEnabled, true);
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.launchCustomerCredits, 4);
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.dormantFutureCustomerCredits, 4);
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.dailyFreeCustomerLimit, 3);
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.publishedOwnerCostUsdPerRun, 0.025);
  assert.equal(HEAD_SWAP_PUBLISHED_USD_PER_RUN, 0.025);
  pass('Check 1: Model registered + active 4-credit setup pricing locked (3/day cap, $0.025/run owner cost)');

  // 2. Pricing resolver behavior (active 4 credits, free override, admin free)
  const activeCustomer = resolveHeadSwapLaunchCharge({ isAdminFree: false });
  assert.equal(activeCustomer.customerCredits, 4);
  assert.equal(activeCustomer.isLaunchFree, false);
  assert.equal(activeCustomer.ownerEstimatedCostUsd, 0.025);

  const launchFreeOverride = resolveHeadSwapLaunchCharge({ isAdminFree: false, chargeCustomerEnabled: false });
  assert.equal(launchFreeOverride.customerCredits, 0);
  assert.equal(launchFreeOverride.isLaunchFree, true);

  const adminFree = resolveHeadSwapLaunchCharge({ isAdminFree: true, chargeCustomerEnabled: true });
  assert.equal(adminFree.customerCredits, 0);
  assert.equal(adminFree.isLaunchFree, true);
  pass('Check 2: resolveHeadSwapLaunchCharge handles active 4-credit setup, free override, and Admin 0-credit bypass');

  // 3. WaveSpeed head swap adapter payload contract (no body_image!)
  const reqPayload = buildHeadSwapRequest({
    templateImageUrl: 'https://cdn.example.com/look_template.jpg',
    faceImageUrl: 'https://cdn.example.com/face.jpg',
    outputFormat: 'jpeg'
  });
  assert.equal(reqPayload.ok, true);
  if (reqPayload.ok) {
    assert.equal(reqPayload.body.image, 'https://cdn.example.com/look_template.jpg');
    assert.equal(reqPayload.body.face_image, 'https://cdn.example.com/face.jpg');
    assert.equal(reqPayload.body.output_format, 'jpeg');
    assert.equal('body_image' in reqPayload.body, false, 'body_image MUST NOT be sent to wavespeed-ai/image-head-swap');
  }
  pass('Check 3: buildHeadSwapRequest maps template->image, face->face_image, output_format=jpeg with zero body_image');

  // 4. Mocked submitHeadSwap success (zero live paid calls)
  let capturedBody: any = null;
  let capturedUrl = '';
  const mockSubmit = await submitHeadSwap(
    {
      templateImageUrl: 'https://cdn.example.com/tpl.jpg',
      faceImageUrl: 'https://cdn.example.com/face.jpg',
      outputFormat: 'jpeg'
    },
    {
      apiKey: 'mock_key_never_live',
      fetchImpl: (async (url: string, init?: any) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(String(init?.body || '{}'));
        return new Response(
          JSON.stringify({
            code: 200,
            data: {
              id: 'pred_hs_mock_001',
              status: 'created',
              urls: { get: 'https://api.wavespeed.ai/api/v3/predictions/pred_hs_mock_001/result' }
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch
    }
  );
  assert.equal(mockSubmit.status, 'SUBMITTED');
  assert.equal((mockSubmit as any).predictionId, 'pred_hs_mock_001');
  assert.ok(capturedUrl.endsWith('/wavespeed-ai/image-head-swap'));
  assert.equal(capturedBody.image, 'https://cdn.example.com/tpl.jpg');
  assert.equal(capturedBody.face_image, 'https://cdn.example.com/face.jpg');
  assert.equal('body_image' in capturedBody, false);
  pass('Check 4: submitHeadSwap mocked HTTP round-trip posts to exact WaveSpeed endpoint & returns SUBMITTED');

  // 5. Private media prefixes protect face, body guide, and head swap result
  assert.ok(PRIVATE_MEDIA_PREFIXES.includes('avatar_face_'));
  assert.ok(PRIVATE_MEDIA_PREFIXES.includes('avatar_body_'));
  assert.ok(PRIVATE_MEDIA_PREFIXES.includes('avatar_headswap_'));
  pass('Check 5: PRIVATE_MEDIA_PREFIXES protects avatar_face_, avatar_body_, and avatar_headswap_');

  // 6. Categories & performance styles catalogs intact
  assert.equal(AVATAR_LOOK_CATEGORIES.length, 5);
  assert.equal(AVATAR_PERFORMANCE_PRESETS.length, 5);
  pass('Check 6: All 5 Avatar Look categories and 5 Performance Style presets defined');

  // 7. Customer-facing UI privacy check (zero provider names leaked in rendered copy)
  const customLookUi = readText('src/components/avatar/CustomLookAvatarScreen.tsx');
  const guideUi = readText('src/components/avatar/AvatarPhotoGuideVisual.tsx');
  const forbidden = ['wavespeed', 'image-head-swap', 'infinitetalk', 'omnivoice', 'higgsfield'];
  for (const term of forbidden) {
    assert.equal(
      customLookUi.toLowerCase().includes(term),
      false,
      `CustomLookAvatarScreen.tsx leaked provider term: ${term}`
    );
    assert.equal(
      guideUi.toLowerCase().includes(term),
      false,
      `AvatarPhotoGuideVisual.tsx leaked provider term: ${term}`
    );
  }
  // Gemini may ONLY appear in the TypeScript type identifier (GeminiPresetVoiceId)
  const uiWithoutTypeImport = customLookUi.replace(/GeminiPresetVoiceId/g, '');
  assert.equal(
    uiWithoutTypeImport.toLowerCase().includes('gemini'),
    false,
    'CustomLookAvatarScreen.tsx leaked Gemini in customer-visible code/copy'
  );
  pass('Check 7: Zero provider/model names leaked in CustomLookAvatarScreen.tsx or AvatarPhotoGuideVisual.tsx');

  // 8. Required body-guide disclosure & single CTA check
  assert.ok(
    customLookUi.includes('template-matching guide only'),
    'CustomLookAvatarScreen must disclose that Full Body Photo is a template-matching guide only'
  );
  assert.ok(
    customLookUi.includes('GENERATE MY AI AVATAR'),
    'CustomLookAvatarScreen must present the single primary CTA'
  );
  pass('Check 8: Mandatory Full Body guide-only disclosure and single primary CTA present');

  // 9. AvatarHomeScreen removes standalone Custom Look card & keeps Mode A / Mode B / Reels Coming Soon untouched
  const homeUi = readText('src/components/avatar/AvatarHomeScreen.tsx');
  assert.ok(homeUi.includes('Sing / Lip-Sync with My Audio'));
  assert.ok(homeUi.includes('Speak My Script'));
  assert.ok(homeUi.includes('Cinematic Avatar Reels, coming soon'));
  assert.equal(
    homeUi.includes('Custom Look Avatar'),
    false,
    'AvatarHomeScreen MUST NOT show standalone Custom Look Avatar card'
  );
  assert.equal(
    homeUi.includes('onSelectCustomLook'),
    false,
    'AvatarHomeScreen MUST NOT expose onSelectCustomLook'
  );
  pass('Check 9: AvatarHomeScreen removes standalone Custom Look card & preserves Mode A, Mode B, and Reels Coming Soon');

  // 10. AvatarResultScreen 5-step progress & Video-Only Retry button (for historical custom_look jobs)
  const resultUi = readText('src/components/avatar/AvatarResultScreen.tsx');
  assert.ok(resultUi.includes("id: 'creating_look'"));
  assert.ok(resultUi.includes('Retry Video Only (Same Avatar Look)'));
  assert.ok(resultUi.includes('headSwapPreviewUrl'));
  pass('Check 10: AvatarResultScreen supports 5-step Custom Look progress, look preview, and Video-Only Retry');

  // 11. Admin TemplateManagerModal controls, Spend Limit, and Couple exclusion
  const adminUi = readText('src/components/TemplateManagerModal.tsx');
  assert.ok(adminUi.includes('/api/admin/ai-avatar/head-swap-gate'));
  assert.ok(adminUi.includes('Avatar Look (Two-Photo Head Swap)'));
  assert.ok(adminUi.includes('Couple templates cannot be used as single-person Avatar Looks'));
  assert.ok(adminUi.includes('Pause Head Swap'));
  assert.ok(adminUi.includes('ownerSpendLimitUsd'));
  assert.ok(adminUi.includes('SPEND LIMIT REACHED'));
  pass('Check 11: TemplateManagerModal exposes Head Swap emergency OFF switch, Owner Spend Limit, usage monitor, and single-person Avatar Look controls');

  // 12. Server route hygiene & zero stale contract mismatches
  const serverCode = readText('server.ts');
  for (const stale of [
    'getTemplateAuthoritative',
    'getTemplatesAuthoritative',
    'ProductionDatabase.toUtcDateKey',
    'estimatedInternalHeadSwapCostUsd',
    'headSwapFreeLaunch',
    'reserveHeadSwapDailyQuotaAtomic',
    'releaseHeadSwapDailyQuotaIfUnused'
  ]) {
    assert.equal(serverCode.includes(stale), false, `server.ts contains stale reference: ${stale}`);
  }
  assert.ok(serverCode.includes("app.get('/api/ai-avatar/custom-look/templates'"));
  assert.ok(serverCode.includes("app.post('/api/ai-avatar/custom-look/quote'"));
  assert.ok(serverCode.includes("app.post('/api/ai-avatar/custom-look/generate'"));
  assert.ok(serverCode.includes("app.post('/api/ai-avatar/custom-look/retry-video'"));
  assert.ok(serverCode.includes("app.post('/api/ai-avatar/profiles/:profileId/prepare-custom-look'"));
  assert.ok(serverCode.includes("app.get('/api/admin/ai-avatar/head-swap-gate'"));
  assert.ok(serverCode.includes("app.put('/api/admin/ai-avatar/head-swap-gate'"));
  assert.ok(serverCode.includes('function resolveEffectiveAvatarPhoto('));
  assert.ok(serverCode.includes('UNSUPPORTED_BODY_IMAGE_PARAM'));
  assert.ok(serverCode.includes('HEAD_SWAP_SPEND_LIMIT_REACHED'));
  assert.ok(serverCode.includes('void bodyGuidePhotoBase64;'));
  pass('Check 12: All Custom Look / Head Swap & Profile Prepare server endpoints present with resolver, spend limit, and body_image rejection');

  // 13. CreateAvatarScreen HeyGen-style two-option UI, Hindi help, Pending/Ready screens & zero provider leaks
  const createUi = readText('src/components/avatar/CreateAvatarScreen.tsx');
  assert.ok(createUi.includes('Customize Your Avatar Look (Optional)'));
  assert.ok(createUi.includes('Skip this step to use your uploaded photo as-is.'));
  assert.ok(createUi.includes('Upload a Ready Look'));
  assert.ok(createUi.includes('Design with AI'));
  assert.ok(createUi.includes('avatar_ready_look_card_1797753757279.webp'));
  assert.ok(createUi.includes('avatar_design_ai_card_1797753754978.webp'));
  assert.ok(createUi.includes('Preview My Look'));
  assert.ok(createUi.includes('Save Without Preview'));
  assert.ok(createUi.includes('How does it work?'));
  assert.ok(createUi.includes('यह कैसे काम करता है?'));
  assert.ok(createUi.includes('How to Upload Photos'));
  assert.ok(createUi.includes('Custom Looks are temporarily unavailable. You can still save your original Avatar.'));
  assert.ok(createUi.includes('Your Custom Avatar is Ready!'));
  assert.ok(createUi.includes('Your Avatar Profile is Saved'));
  assert.ok(createUi.includes('same person as my original Avatar photo'));
  assert.ok(createUi.includes('Check Status'));
  assert.ok(createUi.includes('grid-cols-2'), 'Two-option cards must be side-by-side equal 2-column');
  assert.ok(createUi.includes('On-Device Only'), 'Full Body guide must disclose on-device-only handling');
  assert.equal(createUi.includes('3/3 Free Today'), false, 'Must not show noisy 3/3 Free Today counter');
  assert.equal(createUi.includes('spokenScript'), false, 'CreateAvatarScreen must not duplicate Mode B spokenScript');
  assert.equal(createUi.includes('performanceStyle'), false, 'CreateAvatarScreen must not duplicate performanceStyle');
  // Zero provider/model leaks in CreateAvatarScreen
  const createNoType = createUi.replace(/GeminiPresetVoiceId/g, '');
  for (const term of [...forbidden, 'gemini']) {
    assert.equal(
      createNoType.toLowerCase().includes(term),
      false,
      `CreateAvatarScreen.tsx leaked provider term: ${term}`
    );
  }
  pass('Check 13: CreateAvatarScreen implements HeyGen-style cards, bespoke art, Hindi help, Ready/Pending screens, and zero provider leaks');

  // 14. Behavioral DB checks: auto-invalidation on face replacement, revert to original, and Owner Spend Limit
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const fsMock = new InMemoryFirestoreMock();
  const dbPath = path.resolve(process.cwd(), '.data', `verify_hs_profile_${Date.now()}.json`);
  const testDb = new ProductionDatabase(dbPath, { firestoreOverride: fsMock, persistToDisk: false });
  await testDb.readyPromise;

  const createdProfile = await testDb.createAvatarProfileAtomic({
    userId: 'user_hs_test_1',
    name: 'Test Avatar',
    photoFileId: 'avatar_face_orig_1',
    photoPreviewUrl: '/api/media/avatar_face_orig_1',
    photoConsentAccepted: true,
    photoPolicyVersion: 'avatar_photo_v1'
  });
  assert.equal(createdProfile.photoFileId, 'avatar_face_orig_1');

  const withPrepared = await testDb.updateAvatarProfileAtomic({
    userId: 'user_hs_test_1',
    profileId: createdProfile.id,
    preparedLook: {
      fileId: 'avatar_headswap_1',
      previewUrl: '/api/media/avatar_headswap_1',
      lookTemplateId: 'tpl_real_1',
      lookTitle: 'Studio Look',
      lookCategory: 'Business / Professional',
      lookPose: 'standing',
      sourcePhotoFileId: 'avatar_face_orig_1',
      sourcePhotoVersion: 1,
      consentPolicyVersion: 'avatar_head_swap_profile_v1'
    }
  });
  assert.equal(withPrepared.profile.preparedAvatarPhotoFileId, 'avatar_headswap_1');
  assert.equal(withPrepared.profile.preparedAvatarSourcePhotoFileId, 'avatar_face_orig_1');

  // Replacing original Face Photo MUST auto-invalidate prepared custom look
  const afterFaceReplace = await testDb.updateAvatarProfileAtomic({
    userId: 'user_hs_test_1',
    profileId: createdProfile.id,
    newPhotoFileId: 'avatar_face_orig_2',
    newPhotoPreviewUrl: '/api/media/avatar_face_orig_2',
    photoConsentAccepted: true,
    photoPolicyVersion: 'avatar_photo_v1'
  });
  assert.equal(afterFaceReplace.profile.photoFileId, 'avatar_face_orig_2');
  assert.equal(afterFaceReplace.profile.preparedAvatarPhotoFileId, undefined, 'Prepared look must be cleared when original face changes');
  assert.ok(afterFaceReplace.replacedFileIds.includes('avatar_headswap_1'), 'Old prepared fileId must be tracked for safe cleanup');
  assert.ok(afterFaceReplace.replacedFileIds.includes('avatar_face_orig_1'), 'Old face fileId must be tracked for safe cleanup');

  // Re-attach prepared look and test explicit revert to original
  await testDb.updateAvatarProfileAtomic({
    userId: 'user_hs_test_1',
    profileId: createdProfile.id,
    preparedLook: {
      fileId: 'avatar_headswap_2',
      previewUrl: '/api/media/avatar_headswap_2',
      lookTemplateId: 'tpl_real_2',
      lookTitle: 'Classic Look',
      lookCategory: 'Traditional',
      lookPose: 'sitting',
      sourcePhotoFileId: 'avatar_face_orig_2',
      sourcePhotoVersion: 2,
      consentPolicyVersion: 'avatar_head_swap_profile_v1'
    }
  });
  const afterRevert = await testDb.updateAvatarProfileAtomic({
    userId: 'user_hs_test_1',
    profileId: createdProfile.id,
    removePreparedLook: true
  });
  assert.equal(afterRevert.profile.preparedAvatarPhotoFileId, undefined, 'Revert must clear prepared look');
  assert.equal(afterRevert.profile.photoFileId, 'avatar_face_orig_2', 'Revert must preserve original face photo');
  assert.ok(afterRevert.replacedFileIds.includes('avatar_headswap_2'));
  pass('Check 14: DB atomic updates auto-invalidate prepared look on face change and support explicit revert');

  // 15. Owner Spend Limit gate behavior (blocks Head Swap while normal profile save remains unaffected)
  await testDb.setHeadSwapGate({
    headSwapEnabled: true,
    ownerSpendLimitUsd: 0.05,
    updatedBy: 'owner_test'
  });
  assert.equal(testDb.isHeadSwapOwnerSpendLimitReached(0.025).reached, false);
  await testDb.recordHeadSwapUsageLog({
    userId: 'user_hs_test_1',
    isAdminFree: false,
    generationId: 'hs_spend_1',
    lookTemplateId: 'tpl_real_1',
    status: 'completed',
    ownerCostUsd: 0.025,
    customerCredits: 0
  });
  assert.equal(testDb.isHeadSwapOwnerSpendLimitReached(0.025).reached, false);
  await testDb.recordHeadSwapUsageLog({
    userId: 'user_hs_test_1',
    isAdminFree: false,
    generationId: 'hs_spend_2',
    lookTemplateId: 'tpl_real_1',
    status: 'completed',
    ownerCostUsd: 0.025,
    customerCredits: 0
  });
  const limitState = testDb.isHeadSwapOwnerSpendLimitReached(0.025);
  assert.equal(limitState.reached, true, 'Owner spend limit must trigger once used + next >= limit');
  const summary = testDb.getHeadSwapUsageSummary();
  assert.equal(summary.ownerSpendLimitUsd, 0.05);
  assert.equal(summary.spendLimitReached, true);

  // Normal original-photo Avatar Profile save MUST continue working when spend limit is reached
  const normalProfileAfterLimit = await testDb.createAvatarProfileAtomic({
    userId: 'user_hs_test_1',
    name: 'Normal Original Avatar',
    photoFileId: 'avatar_face_normal_3',
    photoPreviewUrl: '/api/media/avatar_face_normal_3',
    photoConsentAccepted: true,
    photoPolicyVersion: 'avatar_photo_v1'
  });
  assert.equal(normalProfileAfterLimit.photoFileId, 'avatar_face_normal_3');
  pass('Check 15: Owner Spend Limit triggers accurately and blocks Head Swap without breaking normal Avatar Profile saves');

  // 16. Isolated HTTP route verification (zero live paid provider calls)
  const http = await import('node:http');
  process.env.DISABLE_AUTO_START_SERVER = 'true';
  const { app, __setServerTestDeps } = await import('../server.ts');
  const { mediaStorage } = await import('../src/services/storage/mediaStorage.ts');
  const createdMediaIds: string[] = [];
  const origSaveMedia = mediaStorage.saveMedia.bind(mediaStorage);
  (mediaStorage as any).saveMedia = async (...args: any[]) => {
    const res = await (origSaveMedia as any)(...args);
    if (res?.fileId) createdMediaIds.push(res.fileId);
    return res;
  };
  const JPEG_1X1_BASE64 =
    'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

  __setServerTestDeps({
    db: testDb,
    verifyFirebaseToken: async (idToken: string) => {
      if (idToken === 'id_hs_user') {
        return { uid: 'fb_hs_user', email: 'hsuser@example.com', name: 'HS User', emailVerified: true };
      }
      if (idToken === 'id_hs_admin') {
        return { uid: 'fb_hs_admin', email: 'backupvideoemail@gmail.com', name: 'HS Admin', emailVerified: true };
      }
      throw new Error('Invalid test token');
    },
    avatarRequireR2Override: false,
    resetRateLimits: true
  });

  const srv = http.createServer(app);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as any;
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const userSession = await (
      await fetch(`${baseUrl}/api/auth/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'id_hs_user' })
      })
    ).json();
    const adminSession = await (
      await fetch(`${baseUrl}/api/auth/firebase-session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken: 'id_hs_admin' })
      })
    ).json();
    const userToken = userSession.token as string;
    const adminToken = adminSession.token as string;

    // 16a. Empty catalog guard (no pre-seeded templates)
    const tplRes = await fetch(`${baseUrl}/api/ai-avatar/custom-look/templates`, {
      headers: { Authorization: `Bearer ${userToken}` }
    });
    const tplBody = (await tplRes.json()) as { templates?: any[]; headSwapGate?: { spendLimitReached?: boolean } };
    assert.equal(tplRes.status, 200);
    assert.equal(Array.isArray(tplBody.templates) ? tplBody.templates.length : -1, 0, 'Catalog must have 0 fake/pre-seeded templates');
    assert.equal(tplBody.headSwapGate?.spendLimitReached, true, 'Spend limit status must be exposed as boolean only');

    // 16b. Admin can update ownerSpendLimitUsd
    const putGateRes = await fetch(`${baseUrl}/api/admin/ai-avatar/head-swap-gate`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ headSwapEnabled: true, ownerSpendLimitUsd: 0.05 })
    });
    const putGateBody = (await putGateRes.json()) as { success?: boolean; gate?: { ownerSpendLimitUsd?: number }; usageSummary?: { spendLimitReached?: boolean } };
    assert.equal(putGateRes.status, 200);
    assert.equal(putGateBody.success, true);
    assert.equal(putGateBody.gate?.ownerSpendLimitUsd, 0.05);
    assert.equal(putGateBody.usageSummary?.spendLimitReached, true);

    // 16c. Normal original-photo Avatar Profile save STILL WORKS when spend limit is reached
    const createRes = await fetch(`${baseUrl}/api/ai-avatar/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        name: 'Normal While Paused',
        photoBase64: JPEG_1X1_BASE64,
        photoConsentAccepted: true
      })
    });
    const createBody = (await createRes.json()) as { success?: boolean; profile?: { id: string } };
    assert.equal(createRes.status, 201);
    assert.equal(createBody.success, true);
    const pid = createBody.profile!.id;

    // 16d. body_image is hard rejected with HTTP 400
    const bodyImgRes = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/prepare-custom-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        lookTemplateId: 'tpl_any',
        headSwapConsentAccepted: true,
        body_image: 'data:image/jpeg;base64,abc'
      })
    });
    const bodyImgJson = (await bodyImgRes.json()) as { code?: string };
    assert.equal(bodyImgRes.status, 400);
    assert.equal(bodyImgJson.code, 'UNSUPPORTED_BODY_IMAGE_PARAM');

    // 16e. Spend limit blocks new Head Swap API calls with HTTP 503 HEAD_SWAP_SPEND_LIMIT_REACHED
    const limitBlockRes = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/prepare-custom-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        lookTemplateId: 'tpl_any',
        headSwapConsentAccepted: true
      })
    });
    const limitBlockJson = (await limitBlockRes.json()) as { code?: string };
    assert.equal(limitBlockRes.status, 503);
    assert.equal(limitBlockJson.code, 'HEAD_SWAP_SPEND_LIMIT_REACHED');

    // 16f. Verify Mode A, Mode B, and sanitize all reference central resolveEffectiveAvatarPhoto
    assert.equal((serverCode.match(/resolveEffectiveAvatarPhoto\(/g) || []).length >= 3, true);
    pass('Check 16: Isolated HTTP checks pass (empty catalog, admin spend limit, normal save while paused, body_image 400, spend-limit 503)');

    // 17. Route B: Ready Look Upload (0 credits, 0 AI calls, separate likeness consent audit)
    const rlNoConsent = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/ready-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ photoBase64: JPEG_1X1_BASE64, readyLookConsentAccepted: false })
    });
    assert.equal(rlNoConsent.status, 400);
    assert.equal(((await rlNoConsent.json()) as any).code, 'READY_LOOK_CONSENT_REQUIRED');

    const rlOk = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/ready-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ photoBase64: JPEG_1X1_BASE64, readyLookConsentAccepted: true })
    });
    const rlOkJson = (await rlOk.json()) as any;
    assert.equal(rlOk.status, 200);
    assert.equal(rlOkJson.creditsCharged, 0);
    assert.equal(rlOkJson.aiCallsMade, 0);
    assert.equal(rlOkJson.profile?.preparedAvatarSourceType, 'ready_look_upload');
    assert.ok(rlOkJson.profile?.preparedAvatarPhotoFileId);
    pass('Check 17: Ready Look Upload enforces separate likeness consent, saves with 0 credits & 0 AI calls, sets sourceType=ready_look_upload');

    // 18. Route C: Pending Look (Save Without Preview, 0 credits now, 0 AI calls) + auto-invalidate on face change
    const tplFile = await origSaveMedia(
      Buffer.from(JPEG_1X1_BASE64.split(',')[1], 'base64'),
      'template',
      'tpl_verify_look.jpg',
      'admin_test',
      true,
      { requireR2: false }
    );
    if (tplFile?.fileId) createdMediaIds.push(tplFile.fileId);
    await testDb.addTemplate({
      id: 'tpl_verify_single_look',
      title: 'Verified Studio Blazer',
      category: 'Business',
      type: 'photo',
      isActive: true,
      isCouple: false,
      cover: tplFile.publicUrl,
      imageUrl: tplFile.publicUrl,
      avatarLook: {
        enabled: true,
        category: 'Business / Professional',
        pose: 'standing',
        singlePersonVerified: true,
        bodyBuild: 'average',
        outfitSummary: 'Navy blazer',
        headAngle: 'Front-facing',
        backgroundSummary: 'Warm office',
        framingNote: 'Waist-up'
      }
    } as any);

    const pendRes = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/pending-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ lookTemplateId: 'tpl_verify_single_look', pendingLookConsentAccepted: true })
    });
    const pendJson = (await pendRes.json()) as any;
    assert.equal(pendRes.status, 200);
    assert.equal(pendJson.creditsCharged, 0);
    assert.equal(pendJson.aiCallsMade, 0);
    assert.equal(pendJson.profile?.pendingLookTemplateId, 'tpl_verify_single_look');
    assert.equal(pendJson.profile?.preparedAvatarPhotoFileId, undefined, 'Pending look must clear stale prepared look');

    // Auto-invalidate pending look on face photo replacement
    const faceChangeDb = await testDb.updateAvatarProfileAtomic({
      userId: userSession.user.id,
      profileId: pid,
      newPhotoFileId: 'avatar_face_replaced_18',
      newPhotoPreviewUrl: '/api/media/avatar_face_replaced_18',
      photoConsentAccepted: true,
      photoPolicyVersion: 'avatar_photo_v1'
    });
    assert.equal(faceChangeDb.profile.pendingLookTemplateId, undefined, 'Pending look must clear when original face photo changes');
    // Re-attach pending look via API for Check 19
    const pend2Res = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/pending-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ lookTemplateId: 'tpl_verify_single_look', pendingLookConsentAccepted: true })
    });
    assert.equal(pend2Res.status, 200);
    pass('Check 18: Pending Look saves with 0 credits & 0 AI calls, clears stale prepared look, and auto-invalidates on face replacement');

    // 19. Preview My Look quote, confirmation gate (409), SUBMISSION_UNKNOWN (202 no blind retry), and exact-once refund safety
    await testDb.setHeadSwapGate({ headSwapEnabled: true, ownerSpendLimitUsd: 50, updatedBy: 'owner_test' });
    await testDb.creditWallet(userSession.user.id, 20, 'Test top-up', 'tx_hs_topup_19', 'topup');
    const balBefore = (await testDb.getWalletAuthoritative(userSession.user.id)).balance;
    assert.ok(balBefore >= 20);

    const quoteRes = await fetch(
      `${baseUrl}/api/ai-avatar/profiles/${pid}/prepare-custom-look/quote?lookTemplateId=tpl_verify_single_look`,
      { headers: { Authorization: `Bearer ${userToken}` } }
    );
    const quoteJson = (await quoteRes.json()) as any;
    assert.equal(quoteRes.status, 200);
    assert.equal(quoteJson.quote?.creditsRequired, 4);
    assert.equal(quoteJson.quote?.markupApplied, false);
    assert.equal(quoteJson.quote?.markupPercent, 0);

    const noConfirmRes = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/prepare-custom-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({ lookTemplateId: 'tpl_verify_single_look', headSwapConsentAccepted: true })
    });
    assert.equal(noConfirmRes.status, 409);
    assert.equal(((await noConfirmRes.json()) as any).code, 'PRICE_INCREASE_CONFIRMATION_REQUIRED');
    assert.equal((await testDb.getWalletAuthoritative(userSession.user.id)).balance, balBefore, 'Zero credits deducted when quote unconfirmed');

    // Check 19b: Mocked WaveSpeed failure triggers exact-once refund
    // Restore readable face image bytes on profile for upload step
    const readableFace = await origSaveMedia(
      Buffer.from(JPEG_1X1_BASE64.split(',')[1], 'base64'),
      'avatar_photo',
      'avatar_face_check19.jpg',
      userSession.user.id,
      false,
      { requireR2: false }
    );
    if (readableFace?.fileId) createdMediaIds.push(readableFace.fileId);
    await testDb.updateAvatarProfileAtomic({
      userId: userSession.user.id,
      profileId: pid,
      newPhotoFileId: readableFace.fileId,
      newPhotoPreviewUrl: readableFace.publicUrl,
      photoConsentAccepted: true
    });
    __setServerTestDeps({
      waveSpeedFetchImpl: async (url: string, init?: RequestInit) => {
        if (url.includes('/api/v3/media/uploads')) {
          return new Response(
            JSON.stringify({
              code: 200,
              data: {
                upload: {
                  method: 'PUT',
                  url: 'https://storage.wavespeed.mock/put-object',
                  headers: { 'Content-Type': 'image/jpeg' }
                },
                download_url: 'https://cdn.wavespeed.ai/mock_upload.jpg'
              }
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === 'https://storage.wavespeed.mock/put-object' && init?.method === 'PUT') {
          return new Response('', { status: 200 });
        }
        if (url.includes('/image-head-swap')) {
          return new Response(JSON.stringify({ code: 422, message: 'Invalid image rejected by provider' }), {
            status: 422,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return new Response(JSON.stringify({ code: 404 }), { status: 404 });
      }
    });
    const failPrevRes = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/prepare-custom-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        lookTemplateId: 'tpl_verify_single_look',
        headSwapConsentAccepted: true,
        confirmedCreditCost: 4,
        idempotencyKey: 'idem_fail_check19'
      })
    });
    const failPrevJson = (await failPrevRes.json()) as any;
    assert.equal(failPrevRes.status, 502);
    assert.equal(failPrevJson.code, 'HEAD_SWAP_REJECTED');
    assert.equal(failPrevJson.refunded, true);
    assert.equal((await testDb.getWalletAuthoritative(userSession.user.id)).balance, balBefore, 'Confirmed failure must refund exact 4 credits once');

    // Check 19c: SUBMISSION_UNKNOWN returns 202 without blind retry or premature refund
    __setServerTestDeps({
      waveSpeedFetchImpl: async (url: string, init?: RequestInit) => {
        if (url.includes('/api/v3/media/uploads')) {
          return new Response(
            JSON.stringify({
              code: 200,
              data: {
                upload: {
                  method: 'PUT',
                  url: 'https://storage.wavespeed.mock/put-object',
                  headers: { 'Content-Type': 'image/jpeg' }
                },
                download_url: 'https://cdn.wavespeed.ai/mock_upload.jpg'
              }
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url === 'https://storage.wavespeed.mock/put-object' && init?.method === 'PUT') {
          return new Response('', { status: 200 });
        }
        if (url.includes('/image-head-swap')) {
          throw new Error('simulated socket timeout');
        }
        return new Response(JSON.stringify({ code: 404 }), { status: 404 });
      }
    });
    const unkPrevRes = await fetch(`${baseUrl}/api/ai-avatar/profiles/${pid}/prepare-custom-look`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
      body: JSON.stringify({
        lookTemplateId: 'tpl_verify_single_look',
        headSwapConsentAccepted: true,
        confirmedCreditCost: 4,
        idempotencyKey: 'idem_unk_check19'
      })
    });
    const unkPrevJson = (await unkPrevRes.json()) as any;
    assert.equal(unkPrevRes.status, 202);
    assert.equal(unkPrevJson.code, 'HEAD_SWAP_SUBMISSION_UNKNOWN');
    assert.equal(unkPrevJson.submissionUnknown, true);
    assert.ok(unkPrevJson.previewJobId);
    assert.equal((await testDb.getWalletAuthoritative(userSession.user.id)).balance, balBefore - 4, 'Ambiguous submission keeps reservation pending status verification');
    pass('Check 19: Preview My Look enforces flat 4cr no-markup quote, 409 confirmation gate, exact-once failure refund, and 202 SUBMISSION_UNKNOWN safety');

    // 20. Mode A/B combined quote UI, Home Look Pending label, Admin optional metadata fields
    const lipSyncUi = readText('src/components/avatar/LipSyncScreen.tsx');
    const speakUi = readText('src/components/avatar/SpeakScriptScreen.tsx');
    assert.ok(homeUi.includes('Look Pending'));
    assert.ok(homeUi.includes('Ready Look'));
    assert.ok(lipSyncUi.includes('Combined First-Video Quote'));
    assert.ok(lipSyncUi.includes('One-time Look Setup (no markup)'));
    assert.ok(lipSyncUi.includes('Look Pending'));
    assert.ok(speakUi.includes('Combined First-Video Quote'));
    assert.ok(speakUi.includes('One-time Look Setup (no markup)'));
    assert.ok(speakUi.includes('Voice / TTS'));
    assert.ok(speakUi.includes('Look Pending'));
    assert.ok(adminUi.includes('Body Build (Optional)'));
    assert.ok(adminUi.includes('Head Angle (Optional)'));
    assert.ok(adminUi.includes('Outfit Summary (Optional)'));
    assert.ok(adminUi.includes('Camera Framing (Optional)'));
    assert.ok(adminUi.includes('Background Summary (Optional)'));
    assert.ok(serverCode.includes('includesPendingLookSetup'));
    assert.ok(serverCode.includes('lookMarkupApplied: false'));
    assert.ok(serverCode.includes('postLookRefundCredits'));
    pass('Check 20: Home Look Pending label, Mode A/B itemized combined quotes, Admin optional metadata fields, and partial-refund safety verified');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
    for (const fid of createdMediaIds) {
      await mediaStorage.deleteMedia(fid).catch(() => {});
    }
  }

  console.log('Custom Look Head Swap Verification Summary: 20 PASSED, 0 FAILED');
}

run().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
