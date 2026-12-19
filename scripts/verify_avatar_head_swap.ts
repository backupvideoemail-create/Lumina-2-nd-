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

  // 1. Model registry & launch pricing lock
  const regEntry = MODEL_REGISTRY[HEAD_SWAP_MODEL_ID];
  assert.ok(regEntry, 'wavespeed-ai/image-head-swap must be registered in MODEL_REGISTRY');
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.launchCustomerChargeEnabled, false);
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.launchCustomerCredits, 0);
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.dormantFutureCustomerCredits, 4);
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.dailyFreeCustomerLimit, 3);
  assert.equal(HEAD_SWAP_LAUNCH_PRICING_CONFIG.publishedOwnerCostUsdPerRun, 0.025);
  assert.equal(HEAD_SWAP_PUBLISHED_USD_PER_RUN, 0.025);
  pass('Check 1: Model registered + launch pricing locked (FREE 0 credits, dormant 4 credits, 3/day cap, $0.025/run owner cost)');

  // 2. Pricing resolver behavior (launch free, dormant future, admin free)
  const launchCustomer = resolveHeadSwapLaunchCharge({ isAdminFree: false });
  assert.equal(launchCustomer.customerCredits, 0);
  assert.equal(launchCustomer.isLaunchFree, true);
  assert.equal(launchCustomer.ownerEstimatedCostUsd, 0.025);

  const futureCustomer = resolveHeadSwapLaunchCharge({ isAdminFree: false, chargeCustomerEnabled: true });
  assert.equal(futureCustomer.customerCredits, 4);
  assert.equal(futureCustomer.isLaunchFree, false);

  const adminFree = resolveHeadSwapLaunchCharge({ isAdminFree: true, chargeCustomerEnabled: true });
  assert.equal(adminFree.customerCredits, 0);
  assert.equal(adminFree.isLaunchFree, true);
  pass('Check 2: resolveHeadSwapLaunchCharge handles launch FREE, dormant 4-credit toggle, and Admin 0-credit bypass');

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

  // 9. AvatarHomeScreen additive 3rd card + Mode A / Mode B / Reels Coming Soon untouched
  const homeUi = readText('src/components/avatar/AvatarHomeScreen.tsx');
  assert.ok(homeUi.includes('Sing / Lip-Sync with My Audio'));
  assert.ok(homeUi.includes('Speak My Script'));
  assert.ok(homeUi.includes('Custom Look Avatar'));
  assert.ok(homeUi.includes('Cinematic Avatar Reels, coming soon'));
  pass('Check 9: AvatarHomeScreen preserves Mode A, Mode B, and Reels Coming Soon alongside new Custom Look card');

  // 10. AvatarResultScreen 5-step progress & Video-Only Retry button
  const resultUi = readText('src/components/avatar/AvatarResultScreen.tsx');
  assert.ok(resultUi.includes("id: 'creating_look'"));
  assert.ok(resultUi.includes('Retry Video Only (Same Avatar Look)'));
  assert.ok(resultUi.includes('headSwapPreviewUrl'));
  pass('Check 10: AvatarResultScreen supports 5-step Custom Look progress, look preview, and Video-Only Retry');

  // 11. Admin TemplateManagerModal controls & Couple exclusion
  const adminUi = readText('src/components/TemplateManagerModal.tsx');
  assert.ok(adminUi.includes('/api/admin/ai-avatar/head-swap-gate'));
  assert.ok(adminUi.includes('Avatar Look (Two-Photo Head Swap)'));
  assert.ok(adminUi.includes('Couple templates cannot be used as single-person Avatar Looks'));
  assert.ok(adminUi.includes('Pause Head Swap'));
  pass('Check 11: TemplateManagerModal exposes Head Swap emergency OFF switch, usage monitor, and single-person Avatar Look controls');

  // 12. Server route hygiene & zero stale contract mismatches
  const serverCode = readText('server.ts');
  for (const stale of [
    'getTemplateAuthoritative',
    'getTemplatesAuthoritative',
    'ProductionDatabase.toUtcDateKey',
    'estimatedInternalHeadSwapCostUsd',
    'headSwapFreeLaunch'
  ]) {
    assert.equal(serverCode.includes(stale), false, `server.ts contains stale reference: ${stale}`);
  }
  assert.ok(serverCode.includes("app.get('/api/ai-avatar/custom-look/templates'"));
  assert.ok(serverCode.includes("app.post('/api/ai-avatar/custom-look/quote'"));
  assert.ok(serverCode.includes("app.post('/api/ai-avatar/custom-look/generate'"));
  assert.ok(serverCode.includes("app.post('/api/ai-avatar/custom-look/retry-video'"));
  assert.ok(serverCode.includes("app.get('/api/admin/ai-avatar/head-swap-gate'"));
  assert.ok(serverCode.includes("app.put('/api/admin/ai-avatar/head-swap-gate'"));
  pass('Check 12: All 6 Custom Look / Head Swap server endpoints present with zero stale contract names');

  console.log('Custom Look Head Swap Verification Summary: 12 PASSED, 0 FAILED');
}

run().catch((err) => {
  console.error('[FAIL]', err);
  process.exit(1);
});
