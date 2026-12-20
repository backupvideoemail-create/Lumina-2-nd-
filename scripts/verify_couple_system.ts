/**
 * Focused isolated regression test suite for Phase 2 Couple System + Template Save Lookup fixes.
 * Zero paid API calls. Uses isolated in-memory Firestore and mocked fetch/adapters only.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.HIGGSFIELD_API_KEY = 'mock_isolated_key:mock_secret';

import {
  orderAndValidateCoupleMedia,
  isCoupleVideoTemplate,
  isCoupleVideoVisuallyApproved,
  normalizeTemplateReadinessStatus,
  computeTemplateConfigFingerprint
} from '../src/services/validation/templateReadiness.ts';
import { faceSwapAdapter } from '../src/services/ai/faceSwapAdapter.ts';
import { geminiAdapter } from '../src/services/ai/geminiAdapter.ts';
import { aiRouter } from '../src/services/ai/aiRouter.ts';
import { prodDb, adminFirestoreDb } from '../src/services/db/database.ts';
import { GLOBAL_PROMPT_MARKER } from '../src/config/globalMasterPrompt.ts';
import type { Template } from '../src/types/index.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS ${passed}: ${name}`);
}

const URL_PERSON_A = 'https://cdn.example.com/customer/person-a.jpg';
const URL_PERSON_B = 'https://cdn.example.com/customer/person-b.jpg';
const URL_DRIVING = 'https://cdn.example.com/template/couple-driving.mp4';
const URL_AFTER_REF = 'https://cdn.example.com/template/couple-after.jpg';

const BASE_COUPLE_PHOTO_TEMPLATE: Template = {
  id: 'tpl_test_couple_photo',
  title: 'Couple Photo Test',
  type: 'photo',
  mediaType: 'image',
  category: 'Couple',
  isCouple: true,
  isActive: true,
  engine: 'AI_GENERATION',
  provider: 'gemini',
  adapter: 'geminiAdapter',
  model: 'gemini-3.1-flash-image',
  workflow: 'PHOTO_GENERATION',
  aspectRatio: '9:16',
  creditCost: 20,
  description: 'Test couple photo template for isolated regression checks',
  cover: URL_AFTER_REF,
  preview: URL_AFTER_REF,
  sampleResult: URL_AFTER_REF,
  referenceImageUrl: URL_AFTER_REF,
  requiredInputs: [
    { id: 'partner_1', slotId: 'partner_1', role: 'person_a', label: 'Person A', type: 'image', isRequired: true },
    { id: 'partner_2', slotId: 'partner_2', role: 'person_b', label: 'Person B', type: 'image', isRequired: true }
  ],
  recipe: {
    version: '1.0',
    inputType: 'IMAGE_ONLY',
    provider: 'gemini',
    adapter: 'geminiAdapter',
    model: 'gemini-3.1-flash-image',
    engine: 'AI_GENERATION',
    workflow: 'PHOTO_GENERATION',
    prompt: 'Romantic couple sunset portrait keeping Person A and Person B identities strictly separate.',
    referenceImageUrl: URL_AFTER_REF,
    sampleResult: URL_AFTER_REF
  },
  sortOrder: 1,
  isFeatured: false,
  likesCount: 0,
  tags: ['Couple']
};

const BASE_COUPLE_VIDEO_TEMPLATE: Template = {
  id: 'tpl_test_couple_video',
  title: 'Couple Video Test',
  type: 'video',
  mediaType: 'video',
  category: 'Couple',
  isCouple: true,
  isActive: true,
  engine: 'AI_GENERATION',
  provider: 'higgsfield',
  adapter: 'faceSwapAdapter',
  model: 'hf_mult_motion_control_flash',
  workflow: 'MOTION_TRANSFER',
  aspectRatio: '9:16',
  resolutionLabel: '480p',
  durationSeconds: 4,
  creditCost: 40,
  description: 'Test couple video template for isolated regression checks',
  cover: URL_AFTER_REF,
  coverImage: URL_AFTER_REF,
  preview: URL_DRIVING,
  drivingVideoUrl: URL_DRIVING,
  requiredInputs: [
    { id: 'partner_1', slotId: 'partner_1', role: 'person_a', label: 'Person A', type: 'image', isRequired: true },
    { id: 'partner_2', slotId: 'partner_2', role: 'person_b', label: 'Person B', type: 'image', isRequired: true }
  ],
  recipe: {
    version: '1.0',
    inputType: 'IMAGE_ONLY',
    provider: 'higgsfield',
    adapter: 'faceSwapAdapter',
    model: 'hf_mult_motion_control_flash',
    engine: 'AI_GENERATION',
    workflow: 'MOTION_TRANSFER',
    prompt: 'Two-person couple motion transfer mapping Person A and Person B separately.',
    drivingVideoUrl: URL_DRIVING
  },
  sortOrder: 2,
  isFeatured: false,
  likesCount: 0,
  tags: ['Couple', 'Video']
};

const SINGLE_PHOTO_TEMPLATE: Template = {
  id: 'tpl_test_single_photo',
  title: 'Single Photo Test',
  type: 'photo',
  mediaType: 'image',
  category: 'Portrait',
  isCouple: false,
  isActive: true,
  engine: 'AI_GENERATION',
  provider: 'gemini',
  adapter: 'geminiAdapter',
  model: 'gemini-3.1-flash-image',
  workflow: 'PHOTO_GENERATION',
  aspectRatio: '9:16',
  creditCost: 15,
  description: 'Standard single-person photo template',
  cover: URL_AFTER_REF,
  preview: URL_AFTER_REF,
  sampleResult: URL_AFTER_REF,
  referenceImageUrl: URL_AFTER_REF,
  requiredInputs: [
    { id: 'user_photo', slotId: 'user_photo', role: 'CUSTOMER_SOURCE_PHOTO', label: 'Your Photo', type: 'image', isRequired: true }
  ],
  recipe: {
    version: '1.0',
    inputType: 'IMAGE_ONLY',
    provider: 'gemini',
    adapter: 'geminiAdapter',
    model: 'gemini-3.1-flash-image',
    engine: 'AI_GENERATION',
    workflow: 'PHOTO_GENERATION',
    prompt: 'Create a realistic studio portrait preserving the customer identity.',
    referenceImageUrl: URL_AFTER_REF,
    sampleResult: URL_AFTER_REF
  },
  sortOrder: 3,
  isFeatured: false,
  likesCount: 0,
  tags: ['Portrait']
};

async function run() {
  // 1. Person A/B ordering even when client sends B before A
  await test('orderAndValidateCoupleMedia forces Person A index 0 and Person B index 1 when sent reversed', () => {
    const res = orderAndValidateCoupleMedia([
      { slotId: 'partner_2', role: 'person_b', type: 'image', mediaUrl: URL_PERSON_B },
      { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A }
    ]);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.orderedUrls[0], URL_PERSON_A);
      assert.equal(res.orderedUrls[1], URL_PERSON_B);
      assert.equal(res.ordered[0].slotId, 'partner_1');
      assert.equal(res.ordered[1].slotId, 'partner_2');
    }
  });

  // 2. faceSwapAdapter enforces image_urls[0]=A, image_urls[1]=B even when caller sends B first
  await test('faceSwapAdapter.submitFaceSwapJob sends image_urls[0]=Person A and image_urls[1]=Person B when caller passes B first', async () => {
    let capturedPayload: any = null;
    const mockFetch: typeof fetch = (async (_url: any, init: any) => {
      capturedPayload = JSON.parse(String(init?.body || '{}'));
      return new Response(
        JSON.stringify({ request_id: 'req_couple_order', status: 'queued' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as typeof fetch;

    await faceSwapAdapter.submitFaceSwapJob(
      {
        videoUrl: URL_DRIVING,
        imageUrls: [URL_PERSON_B, URL_PERSON_A],
        inputMedia: [
          { slotId: 'partner_2', role: 'person_b', type: 'image', mediaUrl: URL_PERSON_B },
          { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A }
        ],
        masterRecipePrompt: `${GLOBAL_PROMPT_MARKER}\n\nCouple scene prompt without explicit mapping section.`,
        provider: 'higgsfield',
        adapter: 'faceSwapAdapter',
        model: 'hf_mult_motion_control_flash',
        workflow: 'MOTION_TRANSFER',
        resolution: '480p',
        isCouple: true
      },
      mockFetch
    );

    assert.ok(capturedPayload);
    assert.equal(capturedPayload.image_urls[0], URL_PERSON_A);
    assert.equal(capturedPayload.image_urls[1], URL_PERSON_B);
    assert.ok(
      capturedPayload.prompt.includes('COUPLE DUAL IDENTITY TRANSFORMATION'),
      'Expected Couple dual-identity instructions even when GLOBAL_PROMPT_MARKER is present without couple section'
    );
  });

  // 3. Missing Person B rejected before provider call
  await test('Missing Person B is rejected with zero provider call', async () => {
    let called = false;
    const mockFetch: typeof fetch = (async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const orderRes = orderAndValidateCoupleMedia([
      { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A }
    ]);
    assert.equal(orderRes.ok, false);
    if (!orderRes.ok) {
      assert.equal(orderRes.code, 'MISSING_PARTNER_PHOTO');
    }

    await assert.rejects(
      () =>
        faceSwapAdapter.submitFaceSwapJob(
          {
            videoUrl: URL_DRIVING,
            imageUrls: [URL_PERSON_A],
            inputMedia: [{ slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A }],
            provider: 'higgsfield',
            adapter: 'faceSwapAdapter',
            model: 'hf_mult_motion_control_flash',
            workflow: 'MOTION_TRANSFER',
            isCouple: true
          },
          mockFetch
        ),
      /MISSING_PARTNER_PHOTO/
    );
    assert.equal(called, false);
  });

  // 4. Duplicate / invalid / missing structured inputMedia rejected before provider call
  await test('Duplicate, unrecognized, and missing structured Couple inputMedia slots are rejected with zero provider call', async () => {
    let called = false;
    const mockFetch: typeof fetch = (async () => {
      called = true;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const dup = orderAndValidateCoupleMedia([
      { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A },
      { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_B }
    ]);
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.equal(dup.code, 'INVALID_COUPLE_SLOTS');

    const bad = orderAndValidateCoupleMedia([
      { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A },
      { slotId: 'random_slot', type: 'image', mediaUrl: URL_PERSON_B }
    ]);
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.code, 'INVALID_COUPLE_SLOTS');

    await assert.rejects(
      () =>
        faceSwapAdapter.submitFaceSwapJob(
          {
            videoUrl: URL_DRIVING,
            imageUrls: [URL_PERSON_A, URL_PERSON_B],
            provider: 'higgsfield',
            adapter: 'faceSwapAdapter',
            model: 'hf_mult_motion_control_flash',
            workflow: 'MOTION_TRANSFER',
            isCouple: true
          },
          mockFetch
        ),
      /INVALID_COUPLE_SLOTS/
    );
    assert.equal(called, false);
  });

  // 5. Couple Photo Gemini routing preserves structured A/B metadata and ordering
  await test('aiRouter.processTemplate routes Couple Photo to Gemini with Person A before Person B', async () => {
    const origGemini = geminiAdapter.generateImage.bind(geminiAdapter);
    let captured: any = null;
    geminiAdapter.generateImage = async (params: any) => {
      captured = params;
      return {
        success: true,
        resultUrl: '/api/media/mock_couple_photo.jpg',
        provider: 'gemini',
        adapter: 'geminiAdapter',
        model: 'gemini-3.1-flash-image',
        processingTimeMs: 1
      };
    };
    try {
      const res = await aiRouter.processTemplate({
        templateId: BASE_COUPLE_PHOTO_TEMPLATE.id,
        templateTitle: BASE_COUPLE_PHOTO_TEMPLATE.title,
        templateType: 'photo',
        engine: 'AI_GENERATION',
        provider: 'gemini',
        adapter: 'geminiAdapter',
        model: 'gemini-3.1-flash-image',
        workflow: 'PHOTO_GENERATION',
        aspectRatio: '9:16',
        inputMediaUrl: `${URL_PERSON_B}|||${URL_PERSON_A}`,
        inputMediaUrls: [URL_PERSON_B, URL_PERSON_A],
        inputMedia: [
          { slotId: 'partner_2', role: 'person_b', type: 'image', mediaUrl: URL_PERSON_B },
          { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A }
        ],
        referenceImageUrl: URL_AFTER_REF,
        sampleResultUrl: URL_AFTER_REF,
        isCouple: true,
        recipe: BASE_COUPLE_PHOTO_TEMPLATE.recipe
      });
      assert.equal(res.provider, 'gemini');
      assert.equal(res.adapter, 'geminiAdapter');
      assert.equal(captured.userImageUrls[0], URL_PERSON_A);
      assert.equal(captured.userImageUrls[1], URL_PERSON_B);
      assert.equal(captured.inputMedia[0].slotId, 'partner_1');
      assert.equal(captured.inputMedia[1].slotId, 'partner_2');
      assert.ok(captured.prompt.includes('COUPLE INPUT MAPPING'));
    } finally {
      geminiAdapter.generateImage = origGemini;
    }
  });

  // 6. Couple Video Higgsfield routing preserves structured inputMedia and refuses silent cross-provider fallback
  await test('aiRouter.processTemplate routes Couple Video to Higgsfield faceSwapAdapter with inputMedia and rejects provider mismatch', async () => {
    const origFaceSwap = faceSwapAdapter.generateFaceSwapVideo.bind(faceSwapAdapter);
    let captured: any = null;
    faceSwapAdapter.generateFaceSwapVideo = async (params: any) => {
      captured = params;
      return {
        success: true,
        resultUrl: '/api/media/mock_couple_video.mp4',
        provider: 'higgsfield',
        adapter: 'faceSwapAdapter',
        model: 'hf_mult_motion_control_flash',
        processingTimeMs: 1
      };
    };
    try {
      const res = await aiRouter.processTemplate({
        templateId: BASE_COUPLE_VIDEO_TEMPLATE.id,
        templateTitle: BASE_COUPLE_VIDEO_TEMPLATE.title,
        templateType: 'video',
        engine: 'AI_GENERATION',
        provider: 'higgsfield',
        adapter: 'faceSwapAdapter',
        model: 'hf_mult_motion_control_flash',
        workflow: 'MOTION_TRANSFER',
        aspectRatio: '9:16',
        inputMediaUrl: `${URL_PERSON_B}|||${URL_PERSON_A}`,
        inputMediaUrls: [URL_PERSON_B, URL_PERSON_A],
        inputMedia: [
          { slotId: 'partner_2', role: 'person_b', type: 'image', mediaUrl: URL_PERSON_B },
          { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A }
        ],
        drivingVideoUrl: URL_DRIVING,
        isCouple: true,
        recipe: BASE_COUPLE_VIDEO_TEMPLATE.recipe
      });
      assert.equal(res.provider, 'higgsfield');
      assert.equal(res.adapter, 'faceSwapAdapter');
      assert.equal(captured.imageUrls[0], URL_PERSON_A);
      assert.equal(captured.imageUrls[1], URL_PERSON_B);
      assert.ok(Array.isArray(captured.inputMedia) && captured.inputMedia.length === 2);
      assert.equal(captured.inputMedia[0].role, 'person_a');
      assert.equal(captured.inputMedia[1].role, 'person_b');
      assert.ok(captured.masterRecipePrompt.includes('COUPLE VIDEO IDENTITY MAPPING'));

      // Verify zero silent fallback when mismatched provider/model is given
      await assert.rejects(
        () =>
          aiRouter.processTemplate({
            templateId: 'tpl_bad_mismatch',
            templateTitle: 'Bad Mismatch',
            templateType: 'video',
            engine: 'AI_GENERATION',
            provider: 'gemini',
            adapter: 'faceSwapAdapter',
            model: 'hf_mult_motion_control_flash',
            workflow: 'MOTION_TRANSFER',
            aspectRatio: '9:16',
            inputMediaUrl: `${URL_PERSON_A}|||${URL_PERSON_B}`,
            inputMedia: [
              { slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: URL_PERSON_A },
              { slotId: 'partner_2', role: 'person_b', type: 'image', mediaUrl: URL_PERSON_B }
            ],
            drivingVideoUrl: URL_DRIVING,
            isCouple: true
          }),
        /PROVIDER_ROUTING_MISMATCH/
      );
    } finally {
      faceSwapAdapter.generateFaceSwapVideo = origFaceSwap;
    }
  });

  // 7. Single-person templates remain unchanged (readiness + Higgsfield single-person path)
  await test('Single-person Photo and FaceSwap Video remain unaffected', async () => {
    assert.equal(isCoupleVideoTemplate(SINGLE_PHOTO_TEMPLATE), false);
    const singleStatus = normalizeTemplateReadinessStatus(SINGLE_PHOTO_TEMPLATE);
    assert.equal(singleStatus.adminDisplayStatus, 'READY');
    assert.equal(singleStatus.isCustomerGeneratable, true);

    let capturedPayload: any = null;
    const mockFetch: typeof fetch = (async (_url: any, init: any) => {
      capturedPayload = JSON.parse(String(init?.body || '{}'));
      return new Response(JSON.stringify({ request_id: 'req_single_ok', status: 'queued' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }) as typeof fetch;
    await faceSwapAdapter.submitFaceSwapJob(
      {
        videoUrl: URL_DRIVING,
        imageUrls: [URL_PERSON_A],
        provider: 'higgsfield',
        adapter: 'faceSwapAdapter',
        model: 'hf_mult_motion_control_flash',
        workflow: 'MOTION_TRANSFER'
      },
      mockFetch
    );
    assert.deepEqual(capturedPayload.image_urls, [URL_PERSON_A]);
  });

  // 8. Couple Video readiness gate: MUST stay NOT READY until real_input + PASSED + APPROVED
  await test('Couple Video stays NOT READY until real_input + PASSED + APPROVED; Couple Photo is unaffected', () => {
    const couplePhotoStatus = normalizeTemplateReadinessStatus(BASE_COUPLE_PHOTO_TEMPLATE);
    assert.equal(couplePhotoStatus.adminDisplayStatus, 'READY');
    assert.equal(couplePhotoStatus.isCustomerGeneratable, true);

    const untestedVideo = normalizeTemplateReadinessStatus(BASE_COUPLE_VIDEO_TEMPLATE);
    assert.equal(untestedVideo.adminDisplayStatus, 'NOT READY');
    assert.equal(untestedVideo.isCustomerGeneratable, false);

    const smokePassedVideo = normalizeTemplateReadinessStatus({
      ...BASE_COUPLE_VIDEO_TEMPLATE,
      lastTestInputMode: 'synthetic_smoke',
      lastTestResult: 'PASSED',
      visualAcceptanceStatus: 'APPROVED',
      lastVerifiedAt: '2026-12-20T00:00:00.000Z'
    });
    assert.equal(smokePassedVideo.adminDisplayStatus, 'NOT READY');
    assert.equal(smokePassedVideo.isCustomerGeneratable, false);

    const pendingVisualVideo = normalizeTemplateReadinessStatus({
      ...BASE_COUPLE_VIDEO_TEMPLATE,
      lastTestInputMode: 'real_input',
      lastTestResult: 'AWAITING_VISUAL_ACCEPTANCE',
      visualAcceptanceStatus: 'PENDING_REVIEW',
      lastVerifiedAt: '2026-12-20T00:00:00.000Z'
    });
    assert.equal(pendingVisualVideo.adminDisplayStatus, 'NOT READY');
    assert.equal(pendingVisualVideo.isCustomerGeneratable, false);

    const approvedFp = computeTemplateConfigFingerprint(BASE_COUPLE_VIDEO_TEMPLATE);
    const approvedTemplate: Template = {
      ...BASE_COUPLE_VIDEO_TEMPLATE,
      readinessStatus: 'READY',
      lastTestInputMode: 'real_input',
      lastTestResult: 'PASSED',
      visualAcceptanceStatus: 'APPROVED',
      lastVerifiedAt: '2026-12-20T00:00:00.000Z',
      verifiedConfigFingerprint: approvedFp
    };
    assert.equal(isCoupleVideoVisuallyApproved(approvedTemplate), true);
    const approvedStatus = normalizeTemplateReadinessStatus(approvedTemplate);
    assert.equal(approvedStatus.adminDisplayStatus, 'READY');
    assert.equal(approvedStatus.isCustomerGeneratable, true);

    // Changing recipe invalidates approval
    const mutatedStatus = normalizeTemplateReadinessStatus({
      ...approvedTemplate,
      recipe: { ...approvedTemplate.recipe!, prompt: 'Changed couple video prompt after approval!' }
    });
    assert.equal(mutatedStatus.adminDisplayStatus, 'NOT READY');
    assert.equal(mutatedStatus.isCustomerGeneratable, false);
  });

  // 9. Template lookup diagnosis: stale local cache recovery vs tombstone vs absent
  await test('resolveTemplateForAdminUpdate distinguishes stale cache recovery, tombstone, and absent Firestore doc', async () => {
    const staleId = 'tpl_stale_firestore_recovery';
    const tombId = 'tpl_deleted_tombstone_test';
    const absentId = 'tpl_genuinely_absent_test';

    await adminFirestoreDb.collection('templates').doc(staleId).set({
      ...BASE_COUPLE_PHOTO_TEMPLATE,
      id: staleId,
      title: 'Recovered From Firestore'
    });
    await adminFirestoreDb.collection('config').doc('deleted_template_ids').set({
      ids: [tombId],
      updatedAt: new Date().toISOString()
    });

    // Ensure staleId is not in local memory before lookup
    const beforeCount = prodDb.getAllTemplatesAdmin().filter((t) => t.id === staleId).length;
    assert.equal(beforeCount, 0);

    const recovered = await prodDb.resolveTemplateForAdminUpdate(staleId);
    assert.equal(recovered.status, 'RECOVERED_FROM_FIRESTORE');
    assert.equal(recovered.template?.id, staleId);

    // Calling again hits local cache without duplicating
    const second = await prodDb.resolveTemplateForAdminUpdate(staleId);
    assert.equal(second.status, 'FOUND_LOCAL');
    assert.equal(prodDb.getAllTemplatesAdmin().filter((t) => t.id === staleId).length, 1);

    const tomb = await prodDb.resolveTemplateForAdminUpdate(tombId);
    assert.equal(tomb.status, 'TOMBSTONED');
    assert.equal(tomb.template, null);

    const absent = await prodDb.resolveTemplateForAdminUpdate(absentId);
    assert.equal(absent.status, 'ABSENT_IN_FIRESTORE');
    assert.equal(absent.template, null);
  });

  // 10. UI static guard: TemplateManagerModal uses encodeURIComponent & drops stale fallback
  await test('TemplateManagerModal uses encodeURIComponent on PUT/DELETE and avoids stale templates fallback', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TemplateManagerModal.tsx'), 'utf-8');
    assert.ok(src.includes('`/api/admin/templates/${encodeURIComponent(editingTemplate.id)}`'));
    assert.ok(src.includes('`/api/admin/templates/${encodeURIComponent(itemToDelete.id)}`'));
    assert.ok(src.includes('const displayTemplates = adminTemplatesLoaded ? adminTemplates : [];'));
    assert.ok(!src.includes('const displayTemplates = adminTemplates.length > 0 ? adminTemplates : templates;'));
  });

  console.log(`\nALL ${passed} COUPLE SYSTEM REGRESSION TESTS PASSED.`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
