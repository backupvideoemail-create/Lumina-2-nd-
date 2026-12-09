/**
 * Focused Verification for Primary Stages B, E, F (+ C/D pure helper contracts)
 * Zero live paid API calls, zero DB mutations, zero wallet mutations.
 */

import assert from 'node:assert/strict';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { AIRouter } from '../src/services/ai/aiRouter.ts';
import { geminiAdapter } from '../src/services/ai/geminiAdapter.ts';
import {
  COUPLE_OPTIONAL_PARTNER_PHOTO_MAPPING,
  buildUnifiedGenerationPrompt
} from '../src/config/globalMasterPrompt.ts';
import {
  resolveTemplateInputSlots,
  supportsOptionalPartner,
  validateFaceSwapSceneReadiness,
  validateTemplateReadiness
} from '../src/services/validation/templateReadiness.ts';
import {
  evaluateAdaptiveQualityDecision,
  resolveAdaptiveVideoSources
} from '../src/services/media/mediaPlaybackManager.ts';
import { videoTrimmer } from '../src/services/video/videoTrimmer.ts';

const execAsync = promisify(exec);

// Valid 1x1 PNG pixel (sniffable magic bytes for geminiAdapter.buildMultimodalRequestParts)
const TINY_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function run() {
  // =========================================================================
  // STAGE B — Adaptive Video Sources, Quality Hysteresis & FFprobe Metadata
  // =========================================================================
  const adaptive = resolveAdaptiveVideoSources({
    sourceUrl: '/api/media/public_template_demo.mp4'
  });
  assert.equal(adaptive.stream480Url, '/api/media/stream/480p/public_template_demo.mp4');
  assert.equal(adaptive.stream720Url, '/api/media/stream/720p/public_template_demo.mp4');
  assert.equal(adaptive.hlsManifestUrl, '/api/media/hls/public_template_demo.mp4/master.m3u8');
  assert.equal(adaptive.posterWebpUrl, '/api/media/stream/poster/public_template_demo.mp4');
  assert.equal(adaptive.isAdaptiveAvailable, true);
  assert.equal(adaptive.isPublicStreamingEligible, true);

  const downgradeOnSlow = evaluateAdaptiveQualityDecision({
    mode: 'auto',
    currentTier: '720p',
    bufferedAheadSeconds: 3,
    stallCountInWindow: 0,
    currentStallMs: 0,
    cleanPlaySeconds: 4,
    network: { saveData: true, isSlowNetwork: true, isLowEndDevice: false, effectiveType: '2g' } as any,
    lastSwitchAtMs: 0,
    nowMs: 5000
  });
  assert.equal(downgradeOnSlow.nextTier, '480p');
  assert.equal(downgradeOnSlow.switched, true);

  const holdDuringCooldown = evaluateAdaptiveQualityDecision({
    mode: 'auto',
    currentTier: '480p',
    bufferedAheadSeconds: 10,
    stallCountInWindow: 0,
    currentStallMs: 0,
    cleanPlaySeconds: 10,
    network: { saveData: false, isSlowNetwork: false, isLowEndDevice: false, effectiveType: '4g' } as any,
    lastSwitchAtMs: 10000,
    nowMs: 15000 // < 15s hysteresis cooldown
  });
  assert.equal(holdDuringCooldown.nextTier, '480p');
  assert.equal(holdDuringCooldown.switched, false);

  const upgradeAfterCooldown = evaluateAdaptiveQualityDecision({
    mode: 'auto',
    currentTier: '480p',
    bufferedAheadSeconds: 7,
    stallCountInWindow: 0,
    currentStallMs: 0,
    cleanPlaySeconds: 8,
    network: { saveData: false, isSlowNetwork: false, isLowEndDevice: false, effectiveType: '4g' } as any,
    lastSwitchAtMs: 1000,
    nowMs: 20000
  });
  assert.equal(upgradeAfterCooldown.nextTier, '720p');
  assert.equal(upgradeAfterCooldown.switched, true);

  let ffmpegAvailable = false;
  try {
    await execAsync('ffmpeg -version');
    await execAsync('ffprobe -version');
    ffmpegAvailable = true;
  } catch {
    ffmpegAvailable = false;
  }

  if (ffmpegAvailable) {
    const tmpClip = path.join(os.tmpdir(), `lumina_stageb_test_${Date.now()}.mp4`);
    try {
      await execAsync(
        `ffmpeg -y -f lavfi -i color=c=black:s=320x568:d=1:r=24 -c:v libx264 -pix_fmt yuv420p "${tmpClip}"`
      );
      const meta = await videoTrimmer.inspectVideoMetadata(tmpClip);
      assert.ok(meta.durationSeconds >= 0.8 && meta.durationSeconds <= 1.5);
      assert.equal(meta.width, 320);
      assert.equal(meta.height, 568);
      assert.equal(meta.codec, 'h264');
      assert.ok(meta.fps >= 23 && meta.fps <= 25);
      assert.ok(Array.isArray(meta.shotCutCandidates) && meta.shotCutCandidates.length >= 1);
      console.log('PASS Stage B: Adaptive video sources + quality hysteresis + live FFprobe metadata check');
    } finally {
      if (fs.existsSync(tmpClip)) fs.unlinkSync(tmpClip);
    }
  } else {
    assert.equal(typeof videoTrimmer.inspectVideoMetadata, 'function');
    console.log('PASS Stage B: Adaptive video sources + quality hysteresis (ffmpeg binary absent in container; helper verified)');
  }

  // =========================================================================
  // STAGE E — Essential Source Asset Validation (Photo & Video & FaceSwap)
  // =========================================================================
  // E1: Photo passes with ONLY TEMPLATE_AFTER_REFERENCE (no Before, no face thumb, no separate preview)
  const photoEssentialOnly = validateTemplateReadiness(
    {
      id: 'tpl_e_photo_min',
      title: 'Minimal Photo Template',
      category: 'Portrait',
      type: 'photo',
      engine: 'AI_GENERATION',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-3.1-flash-image',
      workflow: 'PHOTO_GENERATION',
      aspectRatio: '9:16',
      creditCost: 2,
      sampleAfterUrl: '/api/media/public_after_only.jpg',
      coverImage: '/api/media/public_after_only.jpg',
      recipe: {
        prompt: 'Preserve golden sunset mood and luxury outfit.',
        referenceAssets: ['/api/media/public_after_only.jpg']
      },
      requiredInputs: [{ id: 'slot_1', label: 'Your Photo', type: 'image', role: 'person_a' }]
    } as any,
    { strictPublish: true }
  );
  assert.equal(photoEssentialOnly.ready, true, `Expected minimal photo ready, got errors: ${photoEssentialOnly.errors.join('; ')}`);

  // E2: Photo with ONLY Before + Face Thumbnail (no After reference) MUST FAIL
  const photoMissingAfter = validateTemplateReadiness(
    {
      id: 'tpl_e_photo_no_after',
      title: 'Missing After Photo',
      category: 'Portrait',
      type: 'photo',
      engine: 'AI_GENERATION',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-3.1-flash-image',
      workflow: 'PHOTO_GENERATION',
      aspectRatio: '9:16',
      creditCost: 2,
      sampleBefore: '/api/media/public_before.jpg',
      sampleFaceThumbnail: '/api/media/public_face.jpg',
      recipe: { prompt: 'Studio look.' },
      requiredInputs: [{ id: 'slot_1', label: 'Your Photo', type: 'image', role: 'person_a' }]
    } as any,
    { strictPublish: true }
  );
  assert.equal(photoMissingAfter.ready, false);
  assert.ok(photoMissingAfter.missingFields.some((m) => m.includes('sampleResult/referenceImageUrl')));

  // E3: Motion Transfer Video passes with ONLY valid driving video + customer photo slot (no Before/After/face thumb/poster)
  const videoEssentialOnly = validateTemplateReadiness(
    {
      id: 'tpl_e_video_min',
      title: 'Minimal Dance Reel',
      category: 'Dance',
      type: 'video',
      engine: 'AI_GENERATION',
      provider: 'higgsfield',
      adapter: 'faceSwapAdapter',
      model: 'hf_mult_motion_control_flash',
      workflow: 'MOTION_TRANSFER',
      aspectRatio: '9:16',
      creditCost: 8,
      drivingVideoUrl: '/api/media/public_dance_driving.mp4',
      recipe: { prompt: 'Keep stage spotlight and choreography.' },
      requiredInputs: [{ id: 'slot_1', label: 'Your Photo', type: 'image', role: 'user_face' }]
    } as any,
    { strictPublish: true }
  );
  assert.equal(videoEssentialOnly.ready, true, `Expected minimal video ready, got errors: ${videoEssentialOnly.errors.join('; ')}`);
  assert.ok(videoEssentialOnly.warnings.length >= 1, 'Missing still poster should emit non-blocking warning only');

  // E4: Static image passed as drivingVideoUrl MUST FAIL video readiness
  const videoFakeImageDriving = validateTemplateReadiness(
    {
      id: 'tpl_e_video_fake_img',
      title: 'Invalid Driving Image',
      category: 'Dance',
      type: 'video',
      engine: 'AI_GENERATION',
      provider: 'higgsfield',
      adapter: 'faceSwapAdapter',
      model: 'hf_mult_motion_control_flash',
      workflow: 'MOTION_TRANSFER',
      aspectRatio: '9:16',
      creditCost: 8,
      drivingVideoUrl: '/api/media/not_a_video.jpg',
      recipe: { prompt: 'Dance.' },
      requiredInputs: [{ id: 'slot_1', label: 'Your Photo', type: 'image', role: 'user_face' }]
    } as any,
    { strictPublish: true }
  );
  assert.equal(videoFakeImageDriving.ready, false);

  // E5: FaceSwap scene readiness passes with valid driving video + creditCost > 0
  const sceneCheck = validateFaceSwapSceneReadiness({
    id: 'scene_1',
    title: 'Walkout Scene',
    sourceVideoPreview: '/api/media/public_scene_walk.mp4',
    creditCost: 6,
    category: 'Cinema'
  });
  assert.equal(sceneCheck.ready, true);
  console.log('PASS Stage E: Essential source asset rules verified (Photo, Video, FaceSwap scene)');

  // =========================================================================
  // STAGE F — Couple Mode: Optional Partner (Capability-Gated)
  // =========================================================================
  // F1: Capability gate allows ONLY Gemini Photo workflows
  assert.equal(
    supportsOptionalPartner({
      type: 'photo',
      engine: 'AI_GENERATION',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-3.1-flash-image',
      workflow: 'PHOTO_GENERATION'
    }).supported,
    true
  );
  assert.equal(
    supportsOptionalPartner({
      type: 'video',
      engine: 'AI_GENERATION',
      provider: 'higgsfield',
      adapter: 'faceSwapAdapter',
      model: 'hf_mult_motion_control_flash',
      workflow: 'MOTION_TRANSFER'
    }).supported,
    false
  );
  assert.equal(
    supportsOptionalPartner({
      type: 'video',
      engine: 'AI_GENERATION',
      provider: 'google_omni',
      adapter: 'videoProviderAdapter',
      model: 'gemini-omni-1.2-flash',
      workflow: 'IMAGE_TO_VIDEO'
    }).supported,
    false
  );
  assert.equal(
    supportsOptionalPartner({
      type: 'photo',
      engine: 'SMART_TEMPLATE',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-3.1-flash-image',
      workflow: 'PHOTO_GENERATION'
    }).supported,
    false
  );

  // F2: Unsupported optionalPartner fails readiness check
  const unsupportedOptionalCouple = validateTemplateReadiness(
    {
      id: 'tpl_f_video_optional',
      title: 'Unsupported Optional Video',
      category: 'Couple',
      type: 'video',
      engine: 'AI_GENERATION',
      provider: 'higgsfield',
      adapter: 'faceSwapAdapter',
      model: 'hf_mult_motion_control_flash',
      workflow: 'MOTION_TRANSFER',
      isCouple: true,
      optionalPartner: true,
      aspectRatio: '9:16',
      creditCost: 8,
      drivingVideoUrl: '/api/media/public_couple_dance.mp4',
      recipe: { prompt: 'Couple dance.' },
      requiredInputs: [
        { id: 'partner_1', label: 'Person A', type: 'image', role: 'person_a', isRequired: true },
        { id: 'partner_2', label: 'Partner (Optional)', type: 'image', role: 'person_b', isRequired: false }
      ]
    } as any,
    { strictPublish: true }
  );
  assert.equal(unsupportedOptionalCouple.ready, false);
  assert.ok(unsupportedOptionalCouple.errors.some((e) => e.includes('OPTIONAL_PARTNER_UNSUPPORTED')));

  // F3: Mandatory Couple (optionalPartner: false) enforces Person B isRequired === true and rejects 1 image
  const mandatoryCoupleTpl = {
    id: 'tpl_f_mandatory',
    title: 'Mandatory Couple Photo',
    category: 'Couple',
    type: 'photo',
    engine: 'AI_GENERATION',
    provider: 'gemini',
    adapter: 'geminiAdapter',
    model: 'gemini-3.1-flash-image',
    workflow: 'PHOTO_GENERATION',
    isCouple: true,
    optionalPartner: false,
    aspectRatio: '9:16',
    creditCost: 3,
    sampleAfter: '/api/media/public_couple_after.jpg',
    recipe: { prompt: 'Royal couple portrait.' }
  } as any;
  const mandatorySlots = resolveTemplateInputSlots(mandatoryCoupleTpl);
  assert.equal(mandatorySlots.length, 2);
  assert.equal(mandatorySlots[0].isRequired, true);
  assert.equal(mandatorySlots[1].isRequired, true);

  await assert.rejects(
    () =>
      geminiAdapter.buildMultimodalRequestParts({
        prompt: 'test',
        userImageUrls: [TINY_PNG_DATA_URI],
        referenceImageUrl: TINY_PNG_DATA_URI,
        isCouple: true,
        optionalPartner: false,
        inputMedia: [{ slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: TINY_PNG_DATA_URI }]
      } as any),
    /INVALID_COUPLE_SLOTS/
  );

  // F4: Optional Partner ON on supported Gemini Photo sets partner_2 isRequired: false + clear hint
  const optionalCoupleTpl = {
    ...mandatoryCoupleTpl,
    id: 'tpl_f_optional_ok',
    optionalPartner: true
  };
  const optionalSlots = resolveTemplateInputSlots(optionalCoupleTpl);
  assert.equal(optionalSlots[0].isRequired, true);
  assert.equal(optionalSlots[1].isRequired, false);
  assert.ok(optionalSlots[1].description?.includes('Skip to keep the original partner'));
  const optCheck = validateTemplateReadiness(
    { ...optionalCoupleTpl, requiredInputs: optionalSlots },
    { strictPublish: true }
  );
  assert.equal(optCheck.ready, true, `Expected optional couple ready, got: ${optCheck.errors.join('; ')}`);

  // F5: Mocked AIRouter.processTemplate allows Person A only when optionalPartner === true + capability supported
  const router = new AIRouter();
  const origGemini = geminiAdapter.generateImage.bind(geminiAdapter);
  let capturedGeminiParams: any = null;
  geminiAdapter.generateImage = async (params: any) => {
    capturedGeminiParams = params;
    return {
      success: true,
      resultUrl: '/api/media/mock_couple_opt.jpg',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: params.model || 'gemini-3.1-flash-image',
      processingTimeMs: 5
    };
  };

  try {
    await router.processTemplate({
      templateId: 'tpl_f_optional_ok',
      templateTitle: 'Couple Sunset',
      templateType: 'photo',
      engine: 'AI_GENERATION',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-3.1-flash-image',
      workflow: 'PHOTO_GENERATION',
      aspectRatio: '9:16',
      isCouple: true,
      optionalPartner: true,
      inputMediaUrl: TINY_PNG_DATA_URI,
      inputMediaUrls: [TINY_PNG_DATA_URI],
      inputMedia: [{ slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: TINY_PNG_DATA_URI }],
      referenceImageUrl: TINY_PNG_DATA_URI,
      recipe: { prompt: 'Sunset beach walk.' }
    } as any);

    assert.ok(capturedGeminiParams);
    assert.equal(capturedGeminiParams.optionalPartner, true);
    assert.equal(capturedGeminiParams.userImageUrls.length, 1);
    assert.ok(capturedGeminiParams.prompt.includes(COUPLE_OPTIONAL_PARTNER_PHOTO_MAPPING));
    assert.ok(capturedGeminiParams.prompt.includes('PRESERVE the original Partner / Person B'));

    // Also test geminiAdapter.buildMultimodalRequestParts produces 1 customer image + 1 reference image (never duplicating Person A)
    const builtParts = await geminiAdapter.buildMultimodalRequestParts({
      prompt: capturedGeminiParams.prompt,
      userImageUrls: [TINY_PNG_DATA_URI],
      referenceImageUrl: TINY_PNG_DATA_URI,
      isCouple: true,
      optionalPartner: true,
      inputMedia: [{ slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: TINY_PNG_DATA_URI }]
    } as any);
    assert.equal(builtParts.attachedUserCount, 1);
    assert.equal(builtParts.hasReferenceImage, true);
    const finalPromptPart = builtParts.parts[builtParts.parts.length - 1]?.text || '';
    assert.ok(finalPromptPart.includes('OPTIONAL PARTNER MODE (PERSON A ONLY — KEEP ORIGINAL PARTNER B)'));
    assert.ok(!finalPromptPart.includes('IMAGE 2: CUSTOMER_SOURCE_PHOTO (Person B Partner)'));

    // F6: Video workflow with optionalPartner: true must be rejected fail-closed by AIRouter.processTemplate
    await assert.rejects(
      () =>
        router.processTemplate({
          templateId: 'tpl_f_video_reject',
          templateTitle: 'Video Couple',
          templateType: 'video',
          engine: 'AI_GENERATION',
          provider: 'higgsfield',
          adapter: 'faceSwapAdapter',
          model: 'hf_mult_motion_control_flash',
          workflow: 'MOTION_TRANSFER',
          aspectRatio: '9:16',
          isCouple: true,
          optionalPartner: true,
          inputMediaUrl: TINY_PNG_DATA_URI,
          inputMedia: [{ slotId: 'partner_1', role: 'person_a', type: 'image', mediaUrl: TINY_PNG_DATA_URI }],
          drivingVideoUrl: '/api/media/public_dance.mp4',
          recipe: { prompt: 'Couple dance.' }
        } as any),
      /OPTIONAL_PARTNER_UNSUPPORTED/
    );

    // Also check buildUnifiedGenerationPrompt directly for optionalPartner + hasPersonB: false
    const unifiedOpt = buildUnifiedGenerationPrompt({
      outputType: 'photo',
      isCouple: true,
      optionalPartner: true,
      hasPersonB: false,
      templateRecipePrompt: 'Golden hour balcony.',
    });
    assert.ok(unifiedOpt.includes('OPTIONAL PARTNER — PRESERVE ORIGINAL PARTNER'));
    assert.ok(!unifiedOpt.includes('IMAGE 2: CUSTOMER_SOURCE_PHOTO (Person B Partner)'));

    console.log('PASS Stage F: Capability-gated Couple Optional Partner verified end-to-end (mocked adapter + real multimodal parts builder)');
  } finally {
    geminiAdapter.generateImage = origGemini;
  }

  console.log('\nALL STAGE B/E/F VERIFICATION CHECKS PASSED.');
}

run().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
