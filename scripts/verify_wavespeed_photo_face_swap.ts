/**
 * Isolated unit & mock verification suite for:
 *   - WaveSpeed Main Photo Face Swap (Single & Couple Two-Pass Sequential)
 *   - Dedicated PHOTO_FACE_SWAP operation & MODEL_REGISTRY / AUTO resolver
 *   - No Gemini fallback & no unsupported prompt parameters
 *   - Shared Template ID dual-context routing (main_photo_gallery vs avatar_look_gallery)
 *   - Partial Couple failure & SUBMISSION_UNKNOWN reconciliation safety
 *   - Magic-byte output validation & exact SHA-256 unchanged output rejection
 *   - Existing provider regressions (Avatar Head Swap, InfiniteTalk Fast, Higgsfield, Gemini Generative)
 *   - Bulk Photo Upload & Horizontal Avatar Gallery source checks
 *
 * ZERO paid WaveSpeed API calls. ZERO Firestore writes. ZERO R2 mutations.
 */

import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import {
  IMAGE_FACE_SWAP_ENDPOINT,
  IMAGE_FACE_SWAP_MODEL_ID,
  IMAGE_FACE_SWAP_PUBLISHED_USD_PER_RUN,
  WaveSpeedFaceSwapError,
  buildImageFaceSwapRequest,
  executeImageFaceSwap,
  quoteCoupleImageFaceSwapTwoPass,
  quoteImageFaceSwap,
  validateCoupleFaceTargetMapping,
  validateSingleFaceTargetMapping
} from '../src/services/ai/waveSpeedImageFaceSwap.ts';
import { aiRouter } from '../src/services/ai/aiRouter.ts';
import { geminiAdapter } from '../src/services/ai/geminiAdapter.ts';
import {
  MODEL_REGISTRY,
  getCompatibleModelsForOperation,
  recommendModelForOperation,
  resolveTemplateCapability
} from '../src/services/pricing/pricingService.ts';
import {
  HEAD_SWAP_MODEL_ID,
  INFINITETALK_FAST_MODEL_ID
} from '../src/services/ai/waveSpeedAvatarAdapter.ts';
import type { WaveSpeedDeps } from '../src/services/ai/waveSpeedCommon.ts';
import type { WaveSpeedUploadInput, WaveSpeedUploadResult } from '../src/services/ai/waveSpeedMediaUpload.ts';

function mockUploadOk(downloadUrl: string, size = 540, contentType = 'image/png'): WaveSpeedUploadResult {
  return {
    ok: true,
    downloadUrl,
    mediaKind: 'image',
    contentType,
    size,
    sanitized: { mediaKind: 'image', contentType, size }
  };
}

// Helper to synthesize valid PNG/JPEG buffers (> 256 bytes so unchanged-hash check runs)
function makeFakePng(seed: string): Buffer {
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrLen = Buffer.from([0x00, 0x00, 0x00, 0x0d]);
  const ihdr = Buffer.from('IHDR', 'ascii');
  const payload = crypto.createHash('sha256').update(seed).digest();
  const filler = Buffer.alloc(512, payload[0]);
  return Buffer.concat([pngSig, ihdrLen, ihdr, payload, filler]);
}

function makeMockJsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

let passed = 0;
let failed = 0;

async function test(id: string, name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    passed++;
    console.log(`PASS [${id}] ${name}`);
  } catch (err: any) {
    failed++;
    console.error(`FAIL [${id}] ${name}: ${err?.message || err}`);
  }
}

async function run() {
  console.log('=== WaveSpeed Main Photo Face Swap Verification Suite (Mock/Isolated) ===');

  // -------------------------------------------------------------------------
  // T03: Operation type, MODEL_REGISTRY, Capability Resolver, AUTO recommendation
  // -------------------------------------------------------------------------
  await test('T03-1', 'MODEL_REGISTRY registers wavespeed-ai/image-face-swap under PHOTO_FACE_SWAP', () => {
    const entry = MODEL_REGISTRY[IMAGE_FACE_SWAP_MODEL_ID];
    assert(entry, 'MODEL_REGISTRY entry missing');
    assert.strictEqual(entry.provider, 'wavespeed');
    assert.strictEqual(entry.adapterId, 'waveSpeedAvatarAdapter');
    assert.strictEqual(entry.workflow, 'PHOTO_FACE_SWAP');
    assert.strictEqual(entry.publishedPerImageUsd, 0.01);
    assert.strictEqual(entry.billingUnit, 'per_image');
    assert.strictEqual(IMAGE_FACE_SWAP_PUBLISHED_USD_PER_RUN, 0.01);
    assert.strictEqual(
      IMAGE_FACE_SWAP_ENDPOINT,
      'https://api.wavespeed.ai/api/v3/wavespeed-ai/image-face-swap'
    );
  });

  await test('T03-2', 'resolveTemplateCapability maps PHOTO_FACE_SWAP to wavespeed / waveSpeedAvatarAdapter', () => {
    const cap = resolveTemplateCapability({
      type: 'photo',
      provider: 'wavespeed',
      adapter: 'waveSpeedAvatarAdapter',
      model: IMAGE_FACE_SWAP_MODEL_ID,
      workflow: 'PHOTO_FACE_SWAP'
    });
    assert.strictEqual(cap.provider, 'wavespeed');
    assert.strictEqual(cap.adapter, 'waveSpeedAvatarAdapter');
    assert.strictEqual(cap.canonicalModel, IMAGE_FACE_SWAP_MODEL_ID);
  });

  await test('T03-3', 'getCompatibleModelsForOperation & recommendModelForOperation pick WaveSpeed (no Gemini)', () => {
    const compat = getCompatibleModelsForOperation({ operation: 'PHOTO_FACE_SWAP', templateType: 'photo' });
    assert(compat.some((m) => m.modelId === IMAGE_FACE_SWAP_MODEL_ID), 'Expected image-face-swap in compatible list');
    assert(!compat.some((m) => m.provider === 'gemini'), 'Gemini must NOT be compatible for PHOTO_FACE_SWAP');
    const rec = recommendModelForOperation({ operation: 'PHOTO_FACE_SWAP', templateType: 'photo' });
    assert.strictEqual(rec.recommendedModelId, IMAGE_FACE_SWAP_MODEL_ID);
    assert.strictEqual(rec.provider, 'wavespeed');
    assert.strictEqual(rec.adapterId, 'waveSpeedAvatarAdapter');
  });

  // -------------------------------------------------------------------------
  // T04 / T05 / T06: Strict request schema, target mapping, NO prompt sent
  // -------------------------------------------------------------------------
  await test('T04-1', 'buildImageFaceSwapRequest outputs only documented fields (never prompt/extra_prompt)', () => {
    const built = buildImageFaceSwapRequest({
      templateImageUrl: 'https://cdn.example.com/template.png',
      faceImageUrl: 'https://cdn.example.com/face.png',
      targetIndex: 1,
      targetGender: 'female',
      outputFormat: 'png'
    });
    assert.strictEqual(built.ok, true);
    if (built.ok) {
      assert.deepStrictEqual(Object.keys(built.body).sort(), [
        'face_image',
        'image',
        'output_format',
        'target_gender',
        'target_index'
      ]);
      assert.strictEqual(built.body.prompt, undefined);
      assert.strictEqual(built.body.extra_prompt, undefined);
      assert.strictEqual(built.body.target_index, 1);
      assert.strictEqual(built.body.target_gender, 'female');
    }
  });

  await test('T04-2', 'buildImageFaceSwapRequest rejects non-https URLs and invalid target_index/target_gender', () => {
    assert.strictEqual(
      buildImageFaceSwapRequest({
        templateImageUrl: 'http://insecure.example.com/a.png',
        faceImageUrl: 'https://cdn.example.com/face.png'
      }).ok,
      false
    );
    assert.strictEqual(
      buildImageFaceSwapRequest({
        templateImageUrl: 'https://cdn.example.com/a.png',
        faceImageUrl: 'https://cdn.example.com/face.png',
        targetIndex: -1
      }).ok,
      false
    );
    assert.strictEqual(
      buildImageFaceSwapRequest({
        templateImageUrl: 'https://cdn.example.com/a.png',
        faceImageUrl: 'https://cdn.example.com/face.png',
        targetGender: 'other' as any
      }).ok,
      false
    );
  });

  await test('T05-1', 'validateSingleFaceTargetMapping enforces non-negative integer & valid gender', () => {
    assert.strictEqual(validateSingleFaceTargetMapping(undefined, { requireExplicit: true }).ok, false);
    assert.strictEqual(validateSingleFaceTargetMapping({ targetIndex: 0, targetGender: 'male' }).ok, true);
    assert.strictEqual(validateSingleFaceTargetMapping({ targetIndex: 1.5, targetGender: 'all' }).ok, false);
    assert.strictEqual(validateSingleFaceTargetMapping({ targetIndex: 0, targetGender: 'unknown' as any }).ok, false);
  });

  await test('T05-2', 'validateCoupleFaceTargetMapping catches missing, >2 faces, and identical target collision', () => {
    assert.strictEqual(validateCoupleFaceTargetMapping(undefined).ok, false);
    assert.strictEqual(
      validateCoupleFaceTargetMapping({
        personA: { targetIndex: 0, targetGender: 'male' },
        personB: undefined as any
      }).ok,
      false
    );
    assert.strictEqual(
      validateCoupleFaceTargetMapping({
        personA: { targetIndex: 0, targetGender: 'male' },
        personB: { targetIndex: 0, targetGender: 'female' },
        targetFaceCount: 3
      }).ok,
      false
    );
    assert.strictEqual(
      validateCoupleFaceTargetMapping({
        personA: { targetIndex: 0, targetGender: 'all' },
        personB: { targetIndex: 0, targetGender: 'all' }
      }).ok,
      false
    );
    // Same index with distinct gender filters is valid on WaveSpeed
    assert.strictEqual(
      validateCoupleFaceTargetMapping({
        personA: { targetIndex: 0, targetGender: 'male' },
        personB: { targetIndex: 0, targetGender: 'female' },
        targetFaceCount: 2
      }).ok,
      true
    );
    assert.strictEqual(
      validateCoupleFaceTargetMapping({
        personA: { targetIndex: 0, targetGender: 'all' },
        personB: { targetIndex: 1, targetGender: 'all' },
        targetFaceCount: 2
      }).ok,
      true
    );
  });

  await test('T06-1', 'sampleFaceThumbnail is rejected when passed as base template image', async () => {
    await assert.rejects(
      () =>
        executeImageFaceSwap(
          {
            templateImageUrl: 'https://cdn.example.com/face_thumb.png',
            sampleFaceThumbnailUrl: 'https://cdn.example.com/face_thumb.png',
            userImageUrl: 'https://cdn.example.com/cust.png',
            provider: 'wavespeed',
            model: IMAGE_FACE_SWAP_MODEL_ID
          },
          { apiKey: 'test-key' }
        ),
      /INVALID_BASE_TEMPLATE_ROLE/
    );
  });

  // -------------------------------------------------------------------------
  // T08: Single-person execution, no prompt sent, NO silent Gemini fallback
  // -------------------------------------------------------------------------
  await test('T08-1', 'Single executeImageFaceSwap posts exact payload without prompt & saves privately', async () => {
    const baseBytes = makeFakePng('base_tpl');
    const custBytes = makeFakePng('cust_face');
    const outBytes = makeFakePng('swapped_output');
    const capturedBodies: Array<Record<string, unknown>> = [];
    let savedIsPublic: boolean | undefined;

    const deps = {
      apiKey: 'ws_test_key',
      fetchImpl: (async (url: string, init?: RequestInit) => {
        if (url === IMAGE_FACE_SWAP_ENDPOINT && init?.method === 'POST') {
          capturedBodies.push(JSON.parse(String(init.body)));
          return makeMockJsonResponse(200, {
            data: { id: 'pred_single_1', urls: { get: 'https://api.wavespeed.ai/api/v3/predictions/pred_single_1/result' } }
          });
        }
        if (url.includes('/predictions/pred_single_1/result')) {
          return makeMockJsonResponse(200, {
            data: { id: 'pred_single_1', status: 'completed', outputs: ['https://cdn.wavespeed.ai/out1.png'] }
          });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }) as typeof fetch,
      readLocalMediaFn: async (ref: string) => {
        if (ref.includes('base')) return { bytes: baseBytes, mimeType: 'image/png' };
        if (ref.includes('cust')) return { bytes: custBytes, mimeType: 'image/png' };
        return null;
      },
      uploadMediaFn: async (input: WaveSpeedUploadInput) => {
        const tag = Buffer.from(input.bytes).equals(baseBytes) ? 'base' : 'cust';
        return mockUploadOk(`https://upload.wavespeed.ai/${tag}.png`, input.bytes.byteLength);
      },
      downloadImageFn: async () => outBytes,
      saveMediaFn: async (_bytes: Buffer, _folder: string, filename: string, _owner?: string, isPublic?: boolean) => {
        savedIsPublic = isPublic;
        return { publicUrl: `/api/media/${filename}`, mimeType: 'image/png', sizeBytes: outBytes.length };
      },
      pollOptions: { pollIntervalMs: 1, maxWaitMs: 500 }
    };

    const res = await executeImageFaceSwap(
      {
        templateImageUrl: '/api/media/base.png',
        userImageUrl: '/api/media/cust.png',
        provider: 'wavespeed',
        model: IMAGE_FACE_SWAP_MODEL_ID,
        faceSwapTarget: { single: { targetIndex: 0, targetGender: 'male' } },
        ownerUserId: 'usr_123'
      },
      deps
    );

    assert.strictEqual(res.success, true);
    assert.strictEqual(res.provider, 'wavespeed');
    assert.strictEqual(res.model, IMAGE_FACE_SWAP_MODEL_ID);
    assert.strictEqual(res.adapter, 'waveSpeedAvatarAdapter');
    assert.strictEqual(savedIsPublic, false, 'Generated output must be saved privately (isPublic=false)');
    assert.strictEqual(capturedBodies.length, 1);
    assert.strictEqual(capturedBodies[0].image, 'https://upload.wavespeed.ai/base.png');
    assert.strictEqual(capturedBodies[0].face_image, 'https://upload.wavespeed.ai/cust.png');
    assert.strictEqual(capturedBodies[0].target_index, 0);
    assert.strictEqual(capturedBodies[0].target_gender, 'male');
    assert.strictEqual('prompt' in capturedBodies[0], false, 'Must NEVER send prompt');
    assert.strictEqual('extra_prompt' in capturedBodies[0], false, 'Must NEVER send extra_prompt');
  });

  await test('T08-2', 'processTemplate routes legacy Gemini photo template to WaveSpeed when entryContext=main_photo_gallery (NO Gemini call)', async () => {
    const origGemini = geminiAdapter.generateImage;
    const origFaceSwap = aiRouter.generateImageFaceSwap;
    let geminiCalled = false;
    let wsCalled = false;

    geminiAdapter.generateImage = (async () => {
      geminiCalled = true;
      throw new Error('Gemini must NOT be called');
    }) as any;
    aiRouter.generateImageFaceSwap = (async (p: any) => {
      wsCalled = true;
      assert.strictEqual(p.provider, 'wavespeed');
      assert.strictEqual(p.model, IMAGE_FACE_SWAP_MODEL_ID);
      assert.strictEqual('prompt' in p, false, 'Prompt must not be forwarded to generateImageFaceSwap');
      return {
        success: true,
        resultUrl: '/api/media/ws_mock.png',
        provider: 'wavespeed',
        adapter: 'waveSpeedAvatarAdapter',
        model: IMAGE_FACE_SWAP_MODEL_ID,
        processingTimeMs: 5
      };
    }) as any;

    try {
      const res = await aiRouter.processTemplate({
        templateId: 'tpl_1797770658056_5f9fe6',
        templateTitle: 'Studio In Man',
        templateType: 'photo',
        engine: 'AI_GENERATION',
        entryContext: 'main_photo_gallery',
        // Legacy Gemini fields intentionally present:
        provider: 'gemini',
        adapter: 'geminiAdapter',
        model: 'gemini-2.5-flash-image',
        workflow: 'PHOTO_GENERATION',
        inputMediaUrl: '/api/media/cust.png',
        referenceImageUrl: '/api/media/studio_in_man.png',
        customPrompt: 'LEGACY PROMPT MUST NOT BE SENT',
        aspectRatio: '9:16',
        ownerUserId: 'usr_123'
      });
      assert.strictEqual(res.provider, 'wavespeed');
      assert.strictEqual(res.model, IMAGE_FACE_SWAP_MODEL_ID);
      assert.strictEqual(wsCalled, true);
      assert.strictEqual(geminiCalled, false);
    } finally {
      geminiAdapter.generateImage = origGemini;
      aiRouter.generateImageFaceSwap = origFaceSwap;
    }
  });

  await test('T08-3', 'WaveSpeed failure in processTemplate NEVER falls back to Gemini', async () => {
    const origGemini = geminiAdapter.generateImage;
    const origFaceSwap = aiRouter.generateImageFaceSwap;
    let geminiCalled = false;

    geminiAdapter.generateImage = (async () => {
      geminiCalled = true;
      return { success: true, resultUrl: '/api/media/bad_fallback.png', provider: 'gemini', adapter: 'geminiAdapter', model: 'gemini-2.5-flash-image', processingTimeMs: 1 };
    }) as any;
    aiRouter.generateImageFaceSwap = (async () => {
      throw new WaveSpeedFaceSwapError({
        code: 'SUBMISSION_UNKNOWN',
        message: 'Timeout waiting for WaveSpeed submit.',
        requiresReconciliation: true,
        doNotAutoRetry: true
      });
    }) as any;

    try {
      await assert.rejects(
        () =>
          aiRouter.processTemplate({
            templateId: 'tpl_1797770658056_5f9fe6',
            templateTitle: 'Studio In Man',
            templateType: 'photo',
            engine: 'AI_GENERATION',
            entryContext: 'main_photo_gallery',
            provider: 'gemini',
            adapter: 'geminiAdapter',
            model: 'gemini-2.5-flash-image',
            workflow: 'PHOTO_GENERATION',
            inputMediaUrl: '/api/media/cust.png',
            referenceImageUrl: '/api/media/studio_in_man.png',
            customPrompt: 'Test prompt',
            aspectRatio: '9:16'
          }),
        /SUBMISSION_UNKNOWN/
      );
      assert.strictEqual(geminiCalled, false, 'Gemini fallback MUST NEVER execute');
    } finally {
      geminiAdapter.generateImage = origGemini;
      aiRouter.generateImageFaceSwap = origFaceSwap;
    }
  });

  // -------------------------------------------------------------------------
  // T09 / T10 / T11: Couple Two-Pass Sequential, Partial Failure, Reconciliation, Quote
  // -------------------------------------------------------------------------
  await test('T09-1', 'Couple two-pass executes Pass 1 (base + Person A) then Pass 2 (Pass 1 output + Person B)', async () => {
    const baseBytes = makeFakePng('couple_base');
    const personABytes = makeFakePng('person_a');
    const personBBytes = makeFakePng('person_b');
    const pass1OutBytes = makeFakePng('pass1_out');
    const pass2OutBytes = makeFakePng('pass2_out');
    const submitted: Array<Record<string, unknown>> = [];
    let submitCount = 0;

    const deps = {
      apiKey: 'ws_test_key',
      fetchImpl: (async (url: string, init?: RequestInit) => {
        if (url === IMAGE_FACE_SWAP_ENDPOINT && init?.method === 'POST') {
          submitCount++;
          submitted.push(JSON.parse(String(init.body)));
          const id = `pred_couple_${submitCount}`;
          return makeMockJsonResponse(200, {
            data: { id, urls: { get: `https://api.wavespeed.ai/api/v3/predictions/${id}/result` } }
          });
        }
        if (url.includes('/pred_couple_1/result')) {
          return makeMockJsonResponse(200, {
            data: { id: 'pred_couple_1', status: 'completed', outputs: ['https://cdn.wavespeed.ai/p1.png'] }
          });
        }
        if (url.includes('/pred_couple_2/result')) {
          return makeMockJsonResponse(200, {
            data: { id: 'pred_couple_2', status: 'completed', outputs: ['https://cdn.wavespeed.ai/p2.png'] }
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch,
      readLocalMediaFn: async (ref: string) => {
        if (ref.includes('base')) return { bytes: baseBytes, mimeType: 'image/png' };
        if (ref.includes('personA')) return { bytes: personABytes, mimeType: 'image/png' };
        if (ref.includes('personB')) return { bytes: personBBytes, mimeType: 'image/png' };
        return null;
      },
      uploadMediaFn: async (input: WaveSpeedUploadInput) => {
        const buf = Buffer.from(input.bytes);
        if (buf.equals(baseBytes)) return mockUploadOk('https://upload.wavespeed.ai/base.png', buf.length);
        if (buf.equals(personABytes)) return mockUploadOk('https://upload.wavespeed.ai/personA.png', buf.length);
        if (buf.equals(personBBytes)) return mockUploadOk('https://upload.wavespeed.ai/personB.png', buf.length);
        if (buf.equals(pass1OutBytes)) return mockUploadOk('https://upload.wavespeed.ai/pass1_uploaded.png', buf.length);
        return { ok: false as const, code: 'PROVIDER_ERROR' as const, message: 'unknown buffer', retryable: false };
      },
      downloadImageFn: async (url: string) => (url.includes('p1.png') ? pass1OutBytes : pass2OutBytes),
      saveMediaFn: async (_bytes: Buffer, _folder: string, filename: string, _owner?: string, isPublic?: boolean) => {
        assert.strictEqual(isPublic, false);
        return { publicUrl: `/api/media/${filename}`, mimeType: 'image/png', sizeBytes: pass2OutBytes.length };
      },
      pollOptions: { pollIntervalMs: 1, maxWaitMs: 500 }
    };

    const res = await executeImageFaceSwap(
      {
        templateImageUrl: '/api/media/couple_base.png',
        inputMedia: [
          { slotId: 'partner_1', role: 'person_a', media: '/api/media/personA.png', type: 'image' },
          { slotId: 'partner_2', role: 'person_b', media: '/api/media/personB.png', type: 'image' }
        ],
        isCouple: true,
        provider: 'wavespeed',
        model: IMAGE_FACE_SWAP_MODEL_ID,
        faceSwapTarget: {
          couple: {
            targetFaceCount: 2,
            personA: { targetIndex: 0, targetGender: 'male' },
            personB: { targetIndex: 0, targetGender: 'female' }
          }
        },
        ownerUserId: 'usr_couple'
      },
      deps
    );

    assert.strictEqual(res.success, true);
    assert.strictEqual(submitted.length, 2);
    // Pass 1 uses original base + Person A
    assert.strictEqual(submitted[0].image, 'https://upload.wavespeed.ai/base.png');
    assert.strictEqual(submitted[0].face_image, 'https://upload.wavespeed.ai/personA.png');
    assert.strictEqual(submitted[0].target_gender, 'male');
    // Pass 2 uses Pass 1 output + Person B
    assert.strictEqual(submitted[1].image, 'https://upload.wavespeed.ai/pass1_uploaded.png');
    assert.strictEqual(submitted[1].face_image, 'https://upload.wavespeed.ai/personB.png');
    assert.strictEqual(submitted[1].target_gender, 'female');
  });

  await test('T10-1', 'Couple partial failure (Pass 1 OK, Pass 2 fails) throws PARTIAL_COUPLE_FAILURE and never returns Pass 1 image', async () => {
    const baseBytes = makeFakePng('cb2');
    const personABytes = makeFakePng('pa2');
    const personBBytes = makeFakePng('pb2');
    const pass1OutBytes = makeFakePng('p1_out2');
    let submitCount = 0;

    let caught: unknown;
    try {
      await executeImageFaceSwap(
        {
          templateImageUrl: '/api/media/base.png',
          inputMedia: [
            { slotId: 'partner_1', role: 'person_a', media: '/api/media/a.png', type: 'image' },
            { slotId: 'partner_2', role: 'person_b', media: '/api/media/b.png', type: 'image' }
          ],
          isCouple: true,
          provider: 'wavespeed',
          model: IMAGE_FACE_SWAP_MODEL_ID,
          faceSwapTarget: {
            couple: {
              targetFaceCount: 2,
              personA: { targetIndex: 0, targetGender: 'male' },
              personB: { targetIndex: 1, targetGender: 'female' }
            }
          }
        },
        {
          apiKey: 'ws_test_key',
          fetchImpl: (async (url: string, init?: RequestInit) => {
            if (url === IMAGE_FACE_SWAP_ENDPOINT && init?.method === 'POST') {
              submitCount++;
              if (submitCount === 2) {
                return makeMockJsonResponse(422, { error: 'No face detected for target' });
              }
              return makeMockJsonResponse(200, {
                data: { id: 'pred_p1', urls: { get: 'https://api.wavespeed.ai/api/v3/predictions/pred_p1/result' } }
              });
            }
            if (url.includes('/pred_p1/result')) {
              return makeMockJsonResponse(200, {
                data: { id: 'pred_p1', status: 'completed', outputs: ['https://cdn.wavespeed.ai/p1.png'] }
              });
            }
            throw new Error(`Unexpected URL: ${url}`);
          }) as typeof fetch,
          readLocalMediaFn: async (ref: string) => {
            if (ref.includes('base')) return { bytes: baseBytes, mimeType: 'image/png' };
            if (ref.includes('a.png')) return { bytes: personABytes, mimeType: 'image/png' };
            if (ref.includes('b.png')) return { bytes: personBBytes, mimeType: 'image/png' };
            return null;
          },
          uploadMediaFn: async () => mockUploadOk('https://upload.wavespeed.ai/x.png'),
          downloadImageFn: async () => pass1OutBytes,
          saveMediaFn: async () => {
            throw new Error('Must NOT save Pass 1 partial image');
          },
          pollOptions: { pollIntervalMs: 1, maxWaitMs: 500 }
        }
      );
    } catch (e) {
      caught = e;
    }

    assert(caught instanceof WaveSpeedFaceSwapError, 'Expected WaveSpeedFaceSwapError');
    assert.strictEqual(caught.code, 'PARTIAL_COUPLE_FAILURE');
    assert.strictEqual(caught.partialFailure, true);
    assert.strictEqual(caught.steps.length, 2);
    assert.strictEqual(caught.steps[0].status, 'completed');
    assert.strictEqual(caught.steps[1].status, 'failed');
  });

  await test('T10-2', 'Couple Pass 2 network timeout throws SUBMISSION_UNKNOWN with doNotAutoRetry & requiresReconciliation', async () => {
    const baseBytes = makeFakePng('cb3');
    const personABytes = makeFakePng('pa3');
    const personBBytes = makeFakePng('pb3');
    const pass1OutBytes = makeFakePng('p1_out3');
    let submitCount = 0;

    let caught: unknown;
    try {
      await executeImageFaceSwap(
        {
          templateImageUrl: '/api/media/base.png',
          inputMedia: [
            { slotId: 'partner_1', role: 'person_a', media: '/api/media/a.png', type: 'image' },
            { slotId: 'partner_2', role: 'person_b', media: '/api/media/b.png', type: 'image' }
          ],
          isCouple: true,
          provider: 'wavespeed',
          model: IMAGE_FACE_SWAP_MODEL_ID,
          faceSwapTarget: {
            couple: {
              targetFaceCount: 2,
              personA: { targetIndex: 0, targetGender: 'male' },
              personB: { targetIndex: 1, targetGender: 'female' }
            }
          }
        },
        {
          apiKey: 'ws_test_key',
          fetchImpl: (async (url: string, init?: RequestInit) => {
            if (url === IMAGE_FACE_SWAP_ENDPOINT && init?.method === 'POST') {
              submitCount++;
              if (submitCount === 2) {
                throw new Error('socket hang up');
              }
              return makeMockJsonResponse(200, {
                data: { id: 'pred_p1', urls: { get: 'https://api.wavespeed.ai/api/v3/predictions/pred_p1/result' } }
              });
            }
            if (url.includes('/pred_p1/result')) {
              return makeMockJsonResponse(200, {
                data: { id: 'pred_p1', status: 'completed', outputs: ['https://cdn.wavespeed.ai/p1.png'] }
              });
            }
            throw new Error(`Unexpected URL: ${url}`);
          }) as typeof fetch,
          readLocalMediaFn: async (ref: string) => {
            if (ref.includes('base')) return { bytes: baseBytes, mimeType: 'image/png' };
            if (ref.includes('a.png')) return { bytes: personABytes, mimeType: 'image/png' };
            if (ref.includes('b.png')) return { bytes: personBBytes, mimeType: 'image/png' };
            return null;
          },
          uploadMediaFn: async () => mockUploadOk('https://upload.wavespeed.ai/x.png'),
          downloadImageFn: async () => pass1OutBytes,
          pollOptions: { pollIntervalMs: 1, maxWaitMs: 500 }
        }
      );
    } catch (e) {
      caught = e;
    }

    assert(caught instanceof WaveSpeedFaceSwapError, 'Expected WaveSpeedFaceSwapError');
    assert.strictEqual(caught.code, 'SUBMISSION_UNKNOWN');
    assert.strictEqual(caught.requiresReconciliation, true);
    assert.strictEqual(caught.doNotAutoRetry, true);
    assert.strictEqual(caught.partialFailure, true);
    assert.strictEqual(submitCount, 2, 'Must NOT auto-retry Pass 2 on SUBMISSION_UNKNOWN');
  });

  await test('T11-1', 'quoteImageFaceSwap & quoteCoupleImageFaceSwapTwoPass sum live WaveSpeed quotes', async () => {
    const mockDeps: WaveSpeedDeps = {
      apiKey: 'ws_test_key',
      fetchImpl: (async (url: string) => {
        if (url.includes('/api/v3/model/price')) {
          return makeMockJsonResponse(200, {
            code: 200,
            message: 'success',
            data: {
              model_id: IMAGE_FACE_SWAP_MODEL_ID,
              price: 0.01,
              discounted_price: 0.01,
              discount_rate: 0,
              currency: 'USD'
            }
          });
        }
        throw new Error(`Unexpected quote URL: ${url}`);
      }) as typeof fetch
    };

    const singleQ = await quoteImageFaceSwap(
      { templateImageUrl: 'https://cdn.example.com/t.png', faceImageUrl: 'https://cdn.example.com/f.png' },
      mockDeps
    );
    assert.strictEqual(singleQ.ok, true);
    if (singleQ.ok) assert.strictEqual(singleQ.price, 0.01);

    const coupleQ = await quoteCoupleImageFaceSwapTwoPass(
      {
        templateImageUrl: 'https://cdn.example.com/t.png',
        personAFaceUrl: 'https://cdn.example.com/a.png',
        personBFaceUrl: 'https://cdn.example.com/b.png',
        targetMapping: {
          targetFaceCount: 2,
          personA: { targetIndex: 0, targetGender: 'male' },
          personB: { targetIndex: 1, targetGender: 'female' }
        }
      },
      mockDeps
    );
    assert.strictEqual(coupleQ.ok, true);
    if (coupleQ.ok) {
      assert.strictEqual(coupleQ.totalListUsd, 0.02);
      assert.strictEqual(coupleQ.totalDiscountedUsd, 0.02);
    }
  });

  // -------------------------------------------------------------------------
  // T15: Dual-Context Same Template ID
  // -------------------------------------------------------------------------
  await test('T15-1', 'Same Template ID blocks avatar_look_gallery from processTemplate() (must use image-head-swap)', async () => {
    await assert.rejects(
      () =>
        aiRouter.processTemplate({
          templateId: 'tpl_1797770658056_5f9fe6',
          templateTitle: 'Studio In Man',
          templateType: 'photo',
          engine: 'AI_GENERATION',
          workflow: 'PHOTO_GENERATION',
          entryContext: 'avatar_look_gallery',
          inputMediaUrl: '/api/media/cust.png',
          referenceImageUrl: '/api/media/studio_in_man.png',
          aspectRatio: '9:16'
        }),
      /PROVIDER_ROUTING_MISMATCH/
    );
  });

  // -------------------------------------------------------------------------
  // T23: Output magic-byte validation & unchanged SHA-256 rejection
  // -------------------------------------------------------------------------
  await test('T23-1', 'Rejects non-image output bytes (magic-byte check)', async () => {
    const baseBytes = makeFakePng('mb_base');
    const custBytes = makeFakePng('mb_cust');
    await assert.rejects(
      () =>
        executeImageFaceSwap(
          {
            templateImageUrl: '/api/media/base.png',
            userImageUrl: '/api/media/cust.png',
            provider: 'wavespeed',
            model: IMAGE_FACE_SWAP_MODEL_ID
          },
          {
            apiKey: 'ws_test_key',
            fetchImpl: (async (url: string, init?: RequestInit) => {
              if (url === IMAGE_FACE_SWAP_ENDPOINT && init?.method === 'POST') {
                return makeMockJsonResponse(200, {
                  data: { id: 'pred_bad_bytes', urls: { get: 'https://api.wavespeed.ai/api/v3/predictions/pred_bad_bytes/result' } }
                });
              }
              return makeMockJsonResponse(200, {
                data: { id: 'pred_bad_bytes', status: 'completed', outputs: ['https://cdn.wavespeed.ai/bad.bin'] }
              });
            }) as typeof fetch,
            readLocalMediaFn: async (ref: string) => ({
              bytes: ref.includes('base') ? baseBytes : custBytes,
              mimeType: 'image/png'
            }),
            uploadMediaFn: async () => mockUploadOk('https://upload.wavespeed.ai/x.png'),
            downloadImageFn: async () => Buffer.from('<html>not an image</html>'),
            pollOptions: { pollIntervalMs: 1, maxWaitMs: 500 }
          }
        ),
      /INVALID_OUTPUT_FORMAT/
    );
  });

  await test('T23-2', 'Rejects output byte-identical to template reference (UNCHANGED_REFERENCE_OUTPUT)', async () => {
    const baseBytes = makeFakePng('same_ref_bytes');
    const custBytes = makeFakePng('diff_cust_bytes');
    await assert.rejects(
      () =>
        executeImageFaceSwap(
          {
            templateImageUrl: '/api/media/base.png',
            userImageUrl: '/api/media/cust.png',
            provider: 'wavespeed',
            model: IMAGE_FACE_SWAP_MODEL_ID
          },
          {
            apiKey: 'ws_test_key',
            fetchImpl: (async (url: string, init?: RequestInit) => {
              if (url === IMAGE_FACE_SWAP_ENDPOINT && init?.method === 'POST') {
                return makeMockJsonResponse(200, {
                  data: { id: 'pred_same', urls: { get: 'https://api.wavespeed.ai/api/v3/predictions/pred_same/result' } }
                });
              }
              return makeMockJsonResponse(200, {
                data: { id: 'pred_same', status: 'completed', outputs: ['https://cdn.wavespeed.ai/same.png'] }
              });
            }) as typeof fetch,
            readLocalMediaFn: async (ref: string) => ({
              bytes: ref.includes('base') ? baseBytes : custBytes,
              mimeType: 'image/png'
            }),
            uploadMediaFn: async () => mockUploadOk('https://upload.wavespeed.ai/x.png'),
            downloadImageFn: async () => baseBytes,
            pollOptions: { pollIntervalMs: 1, maxWaitMs: 500 }
          }
        ),
      /UNCHANGED_REFERENCE_OUTPUT/
    );
  });

  // -------------------------------------------------------------------------
  // T12 / T13 / T14 / T25: Regression checks (Avatar, InfiniteTalk, Higgsfield, Gemini)
  // -------------------------------------------------------------------------
  await test('T12-T14', 'Existing Avatar Head Swap, InfiniteTalk Fast, Higgsfield, and Gemini remain intact in MODEL_REGISTRY', () => {
    assert.strictEqual(MODEL_REGISTRY[HEAD_SWAP_MODEL_ID]?.provider, 'wavespeed');
    assert.strictEqual(MODEL_REGISTRY[INFINITETALK_FAST_MODEL_ID]?.provider, 'wavespeed');
    const hf = Object.values(MODEL_REGISTRY).find((m) => m.provider === 'higgsfield' && m.adapterId === 'faceSwapAdapter');
    assert(hf, 'Higgsfield faceSwapAdapter model must remain registered');
    const gemGen = MODEL_REGISTRY['gemini-2.5-flash-image'];
    assert.strictEqual(gemGen?.provider, 'gemini');
    assert.strictEqual(gemGen?.adapterId, 'geminiAdapter');
  });

  // -------------------------------------------------------------------------
  // T16–T22: Static verification of Bulk Photo Upload, Avatar Gallery Horizontal Rail, Server Guards
  // -------------------------------------------------------------------------
  await test('T16-T20', 'server.ts bulk endpoint enforces photo-only, default OFF avatar toggle, singlePersonVerified=false, idempotencyKey', () => {
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert(serverSrc.includes("app.post('/api/admin/templates/bulk'"), 'Bulk endpoint missing');
    assert(serverSrc.includes('singlePersonVerified: false'), 'singlePersonVerified must default to false on bulk');
    assert(serverSrc.includes('isEligibleMainPhotoFaceSwapTemplate'), 'Shared routing helper missing');
    assert(serverSrc.includes('isWaveSpeedUncertain'), 'WaveSpeed SUBMISSION_UNKNOWN guard missing');
    assert(serverSrc.includes('/api/admin/templates/:id/face-swap-quote'), 'Admin quote route missing');
  });

  await test('T21', 'CreateAvatarScreen renders horizontal snap-scrolling two-card rail', () => {
    const avatarSrc = fs.readFileSync(path.resolve('src/components/avatar/CreateAvatarScreen.tsx'), 'utf8');
    assert(avatarSrc.includes('data-testid="avatar-look-horizontal-rail"'), 'Horizontal rail testid missing');
    assert(avatarSrc.includes('overflow-x-auto snap-x snap-mandatory'), 'Horizontal snap classes missing');
    assert(avatarSrc.includes('w-[calc((100%-0.625rem)/2)] shrink-0 snap-start'), 'Two-card width calc missing');
  });

  await test('T22', 'TemplateManagerModal has PHOTO_FACE_SWAP option, Couple mapping editor, Bulk Draft/Live wording', () => {
    const modalSrc = fs.readFileSync(path.resolve('src/components/TemplateManagerModal.tsx'), 'utf8');
    assert(modalSrc.includes('PHOTO_FACE_SWAP'), 'PHOTO_FACE_SWAP option missing');
    assert(modalSrc.includes('bulkShowInAvatarGallery'), 'Avatar gallery bulk toggle missing');
    assert(modalSrc.includes('idempotencyKey'), 'Bulk idempotency key missing');
    assert(modalSrc.includes('tplCouplePersonAIndex'), 'Couple Person A mapping editor missing');
    assert(modalSrc.includes('tplCouplePersonBIndex'), 'Couple Person B mapping editor missing');
    assert(!modalSrc.includes('coupleTwoPassVerified'), 'Must NOT reintroduce blanket coupleTwoPassVerified lock');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error('Fatal suite error:', err);
  process.exit(1);
});
