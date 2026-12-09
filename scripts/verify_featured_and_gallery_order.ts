/**
 * Focused Verification — Part 1 (Featured FaceSwap Card), Part 2 (Lower Gallery Preservation),
 * and Part 3 (Template Gallery All-Default Video-First Ordering).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  isValidPublishedFeaturedVideoScene,
  resolveFeaturedCardClickAction,
  resolveLinkedTemplateForFeaturedScene,
  resolveNextFeaturedSceneId,
  resolveSwipeFeaturedSceneId
} from '../src/components/FaceSwapFeaturedCard.tsx';
import {
  buildDiscoverableCatalog,
  isVideoTemplateItem,
  selectRelatedTemplates,
  sortTemplatesForCatalogDisplay
} from '../src/utils/templateCatalogFilter.ts';
import type { FaceSwapScene, Template } from '../src/types/index.ts';

function run() {
  // =========================================================================
  // PART 1 — Featured FaceSwap Card Helpers & Interaction Rules
  // =========================================================================
  const draftScene: FaceSwapScene = {
    id: 'scene_draft',
    title: 'Draft Scene',
    description: 'Draft test scene',
    sourceVideoPreview: '/api/media/public_draft.mp4',
    resultVideoPreview: '/api/media/public_draft.mp4',
    sampleFace: '',
    creditCost: 20,
    durationSeconds: 7,
    aspectRatio: '9:16',
    category: 'Dance',
    tags: [],
    status: 'draft',
    isActive: true
  };

  const photoOnlyScene: FaceSwapScene = {
    id: 'scene_img_only',
    title: 'Image Only Preview',
    description: 'Photo only test scene',
    sourceVideoPreview: '/api/media/public_img.jpg',
    resultVideoPreview: '/api/media/public_img.jpg',
    sampleFace: '',
    creditCost: 0,
    durationSeconds: 7,
    aspectRatio: '9:16',
    category: 'Dance',
    tags: [],
    isActive: true
  };

  const validScene1: FaceSwapScene = {
    id: 'scene_valid_1',
    title: 'Neon Stage Dance',
    sourceVideoPreview: '/api/media/public_stage_1.mp4',
    resultVideoPreview: '/api/media/public_stage_1_out.mp4',
    sampleFace: '',
    creditCost: 15,
    durationSeconds: 8,
    aspectRatio: '9:16',
    category: 'Dance',
    tags: [],
    isActive: true,
    linkedTemplateId: 'tpl_stage_1'
  } as any;

  const validScene2: FaceSwapScene = {
    id: 'scene_valid_2',
    title: 'Supercar Entry',
    description: 'Supercar video scene',
    sourceVideoPreview: '/api/media/public_car_2.mp4',
    resultVideoPreview: '/api/media/public_car_2_out.mp4',
    sampleFace: '',
    creditCost: 20,
    durationSeconds: 7,
    aspectRatio: '9:16',
    category: 'Luxury',
    tags: [],
    isActive: true
  };

  const templates: Template[] = [
    {
      id: 'tpl_stage_1',
      title: 'Neon Stage Template',
      type: 'video',
      category: 'Dance',
      cover: '/api/media/public_stage_1_out.mp4',
      preview: '/api/media/public_stage_1_out.mp4',
      description: 'Stage dance',
      aspectRatio: '9:16',
      requiredInputs: [],
      creditCost: 15,
      engine: 'AI_GENERATION',
      isActive: true
    } as any,
    {
      id: 'tpl_unrelated',
      title: 'Unrelated Template',
      type: 'photo',
      category: 'Portrait',
      cover: '/api/media/public_portrait.jpg',
      preview: '/api/media/public_portrait.jpg',
      description: 'Portrait',
      aspectRatio: '9:16',
      requiredInputs: [],
      creditCost: 2,
      engine: 'AI_GENERATION',
      isActive: true
    } as any
  ];

  assert.equal(isValidPublishedFeaturedVideoScene(draftScene, templates), false);
  assert.equal(isValidPublishedFeaturedVideoScene(photoOnlyScene, templates), false);
  assert.equal(isValidPublishedFeaturedVideoScene(validScene1, templates), true);
  assert.equal(isValidPublishedFeaturedVideoScene(validScene2, templates), true);

  const orderedValid = [validScene1, validScene2];
  // Ended sequence: 1 -> 2 -> wraps back to 1
  assert.equal(resolveNextFeaturedSceneId(orderedValid, validScene1.id), 'scene_valid_2');
  assert.equal(resolveNextFeaturedSceneId(orderedValid, validScene2.id), 'scene_valid_1');

  // Swipe left (1) and swipe right (-1) wrap cleanly
  assert.equal(resolveSwipeFeaturedSceneId(orderedValid, 'scene_valid_1', 1), 'scene_valid_2');
  assert.equal(resolveSwipeFeaturedSceneId(orderedValid, 'scene_valid_1', -1), 'scene_valid_2');
  assert.equal(resolveSwipeFeaturedSceneId(orderedValid, 'scene_valid_2', 1), 'scene_valid_1');

  // Main click routing: exact linked template vs valid preset scene vs preview-only
  const linked = resolveLinkedTemplateForFeaturedScene(validScene1, templates);
  assert.equal(linked?.id, 'tpl_stage_1');
  const action1 = resolveFeaturedCardClickAction(validScene1, templates);
  assert.equal(action1.type, 'template');
  if (action1.type === 'template') assert.equal(action1.template.id, 'tpl_stage_1');

  const action2 = resolveFeaturedCardClickAction(validScene2, templates);
  assert.equal(action2.type, 'preset');
  if (action2.type === 'preset') assert.equal(action2.scene.id, 'scene_valid_2');

  const actionDemoOnly = resolveFeaturedCardClickAction(photoOnlyScene, templates);
  assert.equal(actionDemoOnly.type, 'preview_only');

  // Source assertions for Featured Card & Gallery separation
  const featuredSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/FaceSwapFeaturedCard.tsx'),
    'utf8'
  );
  assert.ok(featuredSrc.includes('onEnded={handleVideoEnded}'), 'Featured card uses real video onEnded event');
  assert.ok(featuredSrc.includes('loop={validVideoScenes.length <= 1}'), 'Featured card disables loop when >1 valid scene');
  assert.ok(featuredSrc.includes('onClick={handleMainPreviewClick}'), 'Main preview click opens active scene flow');
  assert.ok(featuredSrc.includes('onClick={handleTryFaceSwap}'), 'Try Face Swap handler wired');
  assert.ok(
    /const handleTryFaceSwap[\s\S]{0,160}openFaceSwapModal\('upload', null\)/.test(featuredSrc),
    'Try Face Swap directly opens upload flow without preset dependency'
  );
  const chipFnStart = featuredSrc.indexOf('const handleSelectSceneChip');
  const chipFnEnd = featuredSrc.indexOf('const handleTryFaceSwap');
  const chipFnBody = chipFnStart >= 0 && chipFnEnd > chipFnStart ? featuredSrc.slice(chipFnStart, chipFnEnd) : '';
  assert.ok(
    chipFnBody.includes('setSelectedSceneId(scene.id)') &&
      !chipFnBody.includes('setSelectedTemplate') &&
      !chipFnBody.includes('openFaceSwapModal'),
    'Scene chip tap updates active scene inside Featured Card without navigating away'
  );

  // =========================================================================
  // PART 2 — Lower Scene Gallery Unchanged Autoplay / Loop Preservation
  // =========================================================================
  const gallerySrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/FaceSwapSceneGallery.tsx'),
    'utf8'
  );
  assert.ok(gallerySrc.includes('loop') && gallerySrc.includes('mediaPlaybackCoordinator.updateVisibility('));
  assert.ok(!gallerySrc.includes('resolveNextFeaturedSceneId'));

  // =========================================================================
  // PART 3 — TemplatesView All Default = Videos First, Photos Below + Group Sort
  // =========================================================================
  const mixCatalog: Template[] = [
    { id: 'p_pop', title: 'Photo Top Likes', type: 'photo', likesCount: 999, creditCost: 2 } as any,
    { id: 'p_cheap', title: 'Photo Cheap', type: 'photo', likesCount: 100, creditCost: 1 } as any,
    { id: 'p_exp', title: 'Photo Expensive', type: 'photo', likesCount: 50, creditCost: 25 } as any,
    { id: 'v_low', title: 'Video Cheap', type: 'video', likesCount: 300, creditCost: 5 } as any,
    { id: 'v_top', title: 'Video Top Likes', type: 'video', likesCount: 800, creditCost: 12 } as any
  ];

  // Trending in 'all': Videos sorted by likes first, then Photos sorted by likes
  const allTrending = sortTemplatesForCatalogDisplay(mixCatalog, 'all', 'trending');
  assert.deepEqual(
    allTrending.map((t) => t.id),
    ['v_top', 'v_low', 'p_pop', 'p_cheap', 'p_exp']
  );

  // Cost ascending in 'all': Videos STILL strictly precede Photos; sorted by cost within each group
  const allCostAsc = sortTemplatesForCatalogDisplay(mixCatalog, 'all', 'cost_asc');
  assert.deepEqual(
    allCostAsc.map((t) => t.id),
    ['v_low', 'v_top', 'p_cheap', 'p_pop', 'p_exp']
  );

  // Cost descending in 'all': Videos STILL strictly precede Photos
  const allCostDesc = sortTemplatesForCatalogDisplay(mixCatalog, 'all', 'cost_desc');
  assert.deepEqual(
    allCostDesc.map((t) => t.id),
    ['v_top', 'v_low', 'p_exp', 'p_pop', 'p_cheap']
  );

  // Photos-only and Videos-only modes preserve clean separation
  const onlyVideos = sortTemplatesForCatalogDisplay(
    mixCatalog.filter((t) => isVideoTemplateItem(t)),
    'video',
    'trending'
  );
  assert.deepEqual(onlyVideos.map((t) => t.id), ['v_top', 'v_low']);

  const onlyPhotos = sortTemplatesForCatalogDisplay(
    mixCatalog.filter((t) => !isVideoTemplateItem(t)),
    'photo',
    'trending'
  );
  assert.deepEqual(onlyPhotos.map((t) => t.id), ['p_pop', 'p_cheap', 'p_exp']);

  // =========================================================================
  // PART 4 — TemplateDetailModal: Related Photo+Video, Compact Unmute, Neon Violet Surfaces
  // =========================================================================
  const relCurrentVideo: Template = {
    id: 'cur_vid',
    title: 'Current Dance Video',
    type: 'video',
    category: 'Dance',
    cover: '/api/media/cur.mp4',
    preview: '/api/media/cur.mp4',
    likesCount: 500,
    isActive: true
  } as any;

  const relCatalog: Template[] = [
    relCurrentVideo,
    { id: 'v_same_1', title: 'Dance Video 1', type: 'video', category: 'Dance', cover: '/v1.mp4', likesCount: 400, isActive: true } as any,
    { id: 'v_same_1', title: 'Duplicate Dance Video', type: 'video', category: 'Dance', cover: '/v1.mp4', likesCount: 999, isActive: true } as any,
    { id: 'p_same_1', title: 'Dance Photo 1', type: 'photo', category: 'Dance', cover: '/p1.jpg', likesCount: 350, isActive: true } as any,
    { id: 'v_other_1', title: 'Luxury Video', type: 'photo', coverVideo: '/v2.mp4', category: 'Luxury', cover: '/v2.mp4', likesCount: 600, isActive: true } as any,
    { id: 'p_other_1', title: 'Portrait Photo 1', type: 'photo', category: 'Portrait', cover: '/p2.jpg', likesCount: 700, isActive: true } as any,
    { id: 'v_other_2', title: 'FaceSwap Reel', type: 'photo', isFaceSwap: true, category: 'Trending', cover: '/v3.jpg', likesCount: 250, isActive: true } as any,
    { id: 'p_other_2', title: 'Portrait Photo 2', type: 'photo', category: 'Portrait', cover: '/p3.jpg', likesCount: 240, isActive: true } as any,
    { id: 'v_other_3', title: 'Cinematix Video', type: 'video', category: 'Cinema', cover: '/v4.mp4', likesCount: 230, isActive: true } as any,
    { id: 'p_other_3', title: 'Cinema Photo', type: 'photo', category: 'Cinema', cover: '/p4.jpg', likesCount: 220, isActive: true } as any,
    { id: 'v_extra', title: 'Extra Video', type: 'video', category: 'Retro', cover: '/v5.mp4', likesCount: 10, isActive: true } as any,
    { id: 'v_inactive', title: 'Inactive Video', type: 'video', category: 'Dance', cover: '/vin.mp4', likesCount: 9999, isActive: false } as any,
    { id: 'p_draft', title: 'Draft Photo', type: 'photo', category: 'Dance', cover: '/pd.jpg', likesCount: 9999, isActive: true, status: 'draft' } as any
  ];

  const relatedMixed = selectRelatedTemplates(relCurrentVideo, relCatalog, 8);
  assert.equal(relatedMixed.length, 8, 'Related templates capped at max 8 cards');
  assert.equal(new Set(relatedMixed.map((r) => r.id)).size, relatedMixed.length, 'No duplicate IDs in related templates');
  assert.ok(!relatedMixed.some((r) => r.id === 'cur_vid' || r.id === 'v_inactive' || r.id === 'p_draft'), 'Excludes current, inactive, and draft templates');
  assert.ok(relatedMixed.some((r) => isVideoTemplateItem(r)), 'Related templates include Video templates');
  assert.ok(relatedMixed.some((r) => !isVideoTemplateItem(r)), 'Related templates include Photo templates');
  assert.equal(relatedMixed[0].id, 'v_same_1', 'Same-category video prioritized first');
  assert.equal(relatedMixed[1].id, 'p_same_1', 'Same-category photo prioritized first in photo slot');

  // Production-realistic scenario: `templates` has ONLY Photo templates, while video scenes live in `faceSwapScenes`
  const onlyPhotoTemplates: Template[] = [
    { id: 'photo_1', title: 'Royal Portrait', type: 'photo', category: 'Portrait', cover: '/p1.jpg', likesCount: 500, isActive: true } as any,
    { id: 'photo_2', title: 'Dance Poster', type: 'photo', category: 'Dance', cover: '/p2.jpg', likesCount: 450, isActive: true } as any,
    { id: 'photo_3', title: 'Retro Look', type: 'photo', category: 'Retro', cover: '/p3.jpg', likesCount: 300, isActive: true } as any
  ];
  const mergedCatalog = buildDiscoverableCatalog(onlyPhotoTemplates, [validScene1, validScene2]);
  const currentProjectedScene = mergedCatalog.find((t) => t.id === validScene1.id);
  assert.ok(currentProjectedScene, 'Projected video scene present in discoverable catalog');
  const relatedFromMerged = selectRelatedTemplates(currentProjectedScene, mergedCatalog, 8);
  assert.ok(
    relatedFromMerged.some((r) => isVideoTemplateItem(r)),
    'Related templates include Video templates even when templates collection only has Photos'
  );
  assert.ok(
    relatedFromMerged.some((r) => !isVideoTemplateItem(r)),
    'Related templates include Photo templates alongside Video templates'
  );
  assert.ok(
    !relatedFromMerged.some((r) => r.id === validScene1.id || r.faceSwapSceneId === validScene1.id),
    'Active FaceSwap scene never duplicates itself in Related Templates'
  );

  const tplDetailSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/TemplateDetailModal.tsx'),
    'utf8'
  );
  assert.ok(
    tplDetailSrc.includes('buildDiscoverableCatalog(templates, faceSwapScenes)'),
    'TemplateDetailModal merges templates and faceSwapScenes via buildDiscoverableCatalog'
  );
  assert.ok(
    tplDetailSrc.includes('selectRelatedTemplates(tpl, discoverableCatalog, 8)'),
    'TemplateDetailModal passes discoverableCatalog into selectRelatedTemplates'
  );
  assert.ok(tplDetailSrc.includes('<span>Video</span>'), 'Related Video cards display crisp Video badge');
  assert.ok(tplDetailSrc.includes('<span>Unmute</span>'), 'Compact Unmute label rendered');
  assert.ok(!tplDetailSrc.includes('Tap to Play with Sound') && !tplDetailSrc.includes('🔊'), 'Duplicate speaker emoji / old prompt removed');
  assert.ok(tplDetailSrc.includes('handleEnableSound'), 'handleEnableSound preserved');
  assert.ok(tplDetailSrc.includes('setNeedsUserSoundInteraction(true)'), 'Muting restores Unmute option');
  assert.ok(
    tplDetailSrc.includes('NEON_VIOLET_CARD_SURFACE') &&
      tplDetailSrc.includes('NEON_VIOLET_PANEL_SURFACE') &&
      tplDetailSrc.includes('NEON_VIOLET_OPTION_SURFACE') &&
      tplDetailSrc.includes('NEON_VIOLET_DROPZONE_SURFACE'),
    'Neon Violet + Pink surfaces applied inside TemplateDetailModal'
  );
  assert.ok(tplDetailSrc.includes('luxury-cta-primary'), 'Primary gold CTA preserved');

  // =========================================================================
  // PART 5 — Targeted Neon Violet Surface Extension + Protected Zones
  // =========================================================================
  const neonFilesMustHaveCardOrPanel = [
    'src/components/FaceSwapModal.tsx',
    'src/components/TopUpModal.tsx',
    'src/components/InsufficientCreditsModal.tsx',
    'src/components/TransactionLedgerModal.tsx',
    'src/components/PlansModal.tsx',
    'src/views/ProfileView.tsx',
    'src/views/HomeView.tsx',
    'src/views/TemplatesView.tsx',
    'src/components/FaceSwapSceneGallery.tsx',
    'src/views/CreationsView.tsx'
  ];
  for (const relPath of neonFilesMustHaveCardOrPanel) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.ok(content.includes('NEON_VIOLET_'), `${relPath} uses shared NEON_VIOLET_* surface tokens`);
  }

  // Verify protected gold CTAs & Suite 51 tokens remain untouched
  const tplCardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TemplateCard.tsx'), 'utf8');
  assert.ok(
    tplCardSrc.includes('luxury-surface-card') && tplCardSrc.includes('luxury-irid-thin') && !tplCardSrc.includes('NEON_VIOLET_'),
    'TemplateCard.tsx preserved untouched'
  );
  const faceSwapModalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapModal.tsx'), 'utf8');
  assert.ok(
    faceSwapModalSrc.includes('luxury-cta-primary') && faceSwapModalSrc.includes('luxury-irid-thin'),
    'FaceSwapModal preserves luxury-cta-primary and luxury-irid-thin'
  );
  const topUpSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TopUpModal.tsx'), 'utf8');
  assert.ok(topUpSrc.includes('gold-button'), 'TopUpModal preserves gold-button CTA');

  console.log('ALL PART 1, 2, 3, 4, AND 5 VERIFICATION CHECKS PASSED.');
}

run();
