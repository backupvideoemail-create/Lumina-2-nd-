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
  getFaceSwapSceneCategories,
  groupPublishedFaceSwapScenesByCategory,
  isVideoTemplateItem,
  mergeFaceSwapCategoryOrder,
  normalizeFaceSwapCategoriesList,
  selectRelatedTemplates,
  sortTemplatesForCatalogDisplay
} from '../src/utils/templateCatalogFilter.ts';
import type { FaceSwapScene, Template } from '../src/types/index.ts';

async function run() {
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
    'src/views/CreationsView.tsx'
  ];
  for (const relPath of neonFilesMustHaveCardOrPanel) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
    assert.ok(content.includes('NEON_VIOLET_'), `${relPath} uses shared NEON_VIOLET_* surface tokens`);
  }

  // Verify protected gold CTAs, Gold Outer Template Card rings & Suite 51 tokens remain intact
  const tplCardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TemplateCard.tsx'), 'utf8');
  assert.ok(
    tplCardSrc.includes('luxury-surface-card') && tplCardSrc.includes('luxury-irid-thin') && !tplCardSrc.includes('NEON_VIOLET_'),
    'TemplateCard.tsx preserved untouched with gold outer ring'
  );
  assert.ok(
    gallerySrc.includes('luxury-irid-thin') &&
      gallerySrc.includes('luxury-surface-card') &&
      gallerySrc.includes('luxury-irid-thin-selected') &&
      gallerySrc.includes('faceswap-card-selected-glow') &&
      !gallerySrc.includes('NEON_VIOLET_'),
    'FaceSwapSceneGallery.tsx restored Gold Outer Ring & 3D look with zero NEON_VIOLET_* outer borders'
  );
  assert.ok(
    tplDetailSrc.includes('luxury-irid-thin luxury-surface-card') &&
      tplDetailSrc.includes('p-[1.5px] luxury-irid-thin luxury-surface-card') &&
      tplDetailSrc.includes('rounded-[14.5px] overflow-hidden bg-[#12151D]'),
    'TemplateDetailModal.tsx related template mini-cards restore Gold Outer Ring with 1.5px chassis'
  );
  const indexCssSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
  const surfaceIdx = indexCssSrc.indexOf('.luxury-surface-card {');
  const iridIdx = indexCssSrc.indexOf('.luxury-irid-thin {');
  assert.ok(
    surfaceIdx > 0 && iridIdx > surfaceIdx,
    'src/index.css declares .luxury-surface-card BEFORE .luxury-irid-thin so combined cards keep 1.5px golden outline and spin'
  );
  assert.ok(
    indexCssSrc.includes('.luxury-irid-thin:hover,\n.luxury-irid-thin:active,\n.luxury-irid-thin:focus-within') &&
      indexCssSrc.includes('.luxury-irid-thin-selected.faceswap-card-selected-glow'),
    'src/index.css preserves active/focus-within light spin & selected card spin'
  );
  assert.ok(
    gallerySrc.includes('p-[1.5px]') &&
      gallerySrc.includes('rounded-[22.5px] overflow-hidden bg-[#12151D]') &&
      gallerySrc.includes('tabIndex={0}'),
    'FaceSwapSceneGallery.tsx matches Photo TemplateCard two-layer 1.5px golden outline & press/hold spin'
  );
  const featuredCardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapFeaturedCard.tsx'), 'utf8');
  assert.ok(
    featuredCardSrc.includes('p-[1.5px] luxury-irid-thin') &&
      featuredCardSrc.includes('rounded-[18.5px] overflow-hidden bg-[#12151D]') &&
      featuredCardSrc.includes('tabIndex={0}'),
    'FaceSwapFeaturedCard.tsx uses two-layer 1.5px golden outline & press/hold spin chassis'
  );
  const faceSwapModalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapModal.tsx'), 'utf8');
  assert.ok(
    faceSwapModalSrc.includes('luxury-cta-primary') && faceSwapModalSrc.includes('luxury-irid-thin'),
    'FaceSwapModal preserves luxury-cta-primary and luxury-irid-thin'
  );
  const topUpSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TopUpModal.tsx'), 'utf8');
  assert.ok(topUpSrc.includes('gold-button'), 'TopUpModal preserves gold-button CTA');

  // =========================================================================
  // PART 6 — FaceSwap Multi-Category Rows, Admin Row Ordering & Legacy Compat
  // =========================================================================
  const legacySingleCatScene: FaceSwapScene = {
    id: 'fsv_legacy_single',
    title: 'Legacy Dance Video',
    description: 'Legacy scene without categories[]',
    sourceVideoPreview: '/api/media/legacy_dance.mp4',
    resultVideoPreview: '/api/media/legacy_dance_out.mp4',
    creditCost: 45,
    durationSeconds: 7,
    aspectRatio: '9:16',
    category: 'Dance & Viral',
    tags: ['Dance'],
    isActive: true,
    status: 'published',
    order: 2
  };

  const multiCatScene: FaceSwapScene = {
    id: 'fsv_multi_cat',
    title: 'Dual Category Scene',
    description: 'Belongs to Trending and Cinematic',
    sourceVideoPreview: '/api/media/dual_cat.mp4',
    resultVideoPreview: '/api/media/dual_cat_out.mp4',
    creditCost: 50,
    durationSeconds: 8,
    aspectRatio: '9:16',
    category: 'Trending',
    categories: ['Trending', 'Cinematic', 'trending'], // includes case-variant duplicate intentionally
    tags: ['Trending', 'Cinematic'],
    isActive: true,
    status: 'published',
    order: 0
  };

  const cinematicSecondScene: FaceSwapScene = {
    id: 'fsv_cinema_second',
    title: 'Cinematic Order 1',
    description: 'Higher order number than fsv_multi_cat',
    sourceVideoPreview: '/api/media/cinema_1.mp4',
    creditCost: 45,
    durationSeconds: 7,
    aspectRatio: '9:16',
    category: 'Cinematic',
    categories: ['Cinematic'],
    tags: ['Cinematic'],
    isActive: true,
    status: 'published',
    order: 1
  };

  const draftExcludedScene: FaceSwapScene = {
    id: 'fsv_draft_only',
    title: 'Draft Luxury Scene',
    description: 'Must stay hidden on Home',
    sourceVideoPreview: '/api/media/draft_luxury.mp4',
    creditCost: 45,
    durationSeconds: 7,
    aspectRatio: '9:16',
    category: 'Luxury',
    categories: ['Luxury'],
    tags: [],
    isActive: true,
    status: 'draft',
    order: 0
  };

  const inactiveExcludedScene: FaceSwapScene = {
    id: 'fsv_inactive_only',
    title: 'Inactive Couple Scene',
    description: 'Must stay hidden on Home',
    sourceVideoPreview: '/api/media/inactive_couple.mp4',
    creditCost: 45,
    durationSeconds: 7,
    aspectRatio: '9:16',
    category: 'Couple',
    tags: [],
    isActive: false,
    status: 'published',
    order: 0
  };

  // Backward-compatible helper resolution & deduplication
  assert.deepEqual(getFaceSwapSceneCategories(legacySingleCatScene), ['Dance & Viral']);
  assert.deepEqual(getFaceSwapSceneCategories(multiCatScene), ['Trending', 'Cinematic']);
  assert.deepEqual(normalizeFaceSwapCategoriesList([' ', 'Couple', 'couple'], 'Trending'), ['Couple']);
  assert.deepEqual(normalizeFaceSwapCategoriesList([' ', ''], 'Trending'), ['Trending']);

  // Empty categories ('Luxury', 'Couple', 'Sci-Fi') produce ZERO rows; admin order dictates row order
  const adminCategoryOrder1 = ['Luxury', 'Cinematic', 'Dance & Viral', 'Couple', 'Trending'];
  const grouped1 = groupPublishedFaceSwapScenesByCategory(
    [legacySingleCatScene, cinematicSecondScene, multiCatScene, draftExcludedScene, inactiveExcludedScene],
    adminCategoryOrder1
  );
  assert.deepEqual(
    grouped1.map((r) => r.category),
    ['Cinematic', 'Dance & Viral', 'Trending'],
    'Only non-empty categories render, strictly in Admin Category Order'
  );
  assert.deepEqual(
    grouped1[0].scenes.map((s) => s.id),
    ['fsv_multi_cat', 'fsv_cinema_second'],
    'Per-row scene.order preserved (order 0 before order 1) with zero duplicates'
  );
  assert.deepEqual(
    grouped1[1].scenes.map((s) => s.id),
    ['fsv_legacy_single'],
    'Legacy single-category scene renders cleanly in its category row'
  );
  assert.deepEqual(
    grouped1[2].scenes.map((s) => s.id),
    ['fsv_multi_cat'],
    'Multi-category scene appears in all assigned non-empty rows'
  );

  // Changing Admin Category Row Order reorders rows WITHOUT altering scene.order inside rows
  const adminCategoryOrder2 = ['Trending', 'Dance & Viral', 'Cinematic'];
  const grouped2 = groupPublishedFaceSwapScenesByCategory(
    [legacySingleCatScene, cinematicSecondScene, multiCatScene],
    adminCategoryOrder2
  );
  assert.deepEqual(
    grouped2.map((r) => r.category),
    ['Trending', 'Dance & Viral', 'Cinematic']
  );
  assert.deepEqual(
    grouped2[2].scenes.map((s) => s.id),
    ['fsv_multi_cat', 'fsv_cinema_second'],
    'Reordering category rows preserves independent per-row scene.order'
  );

  // Merge helper preserves configured order and appends new/unlisted categories
  const mergedOrder = mergeFaceSwapCategoryOrder(['Cinematic', 'Trending'], [legacySingleCatScene]);
  assert.deepEqual(mergedOrder, ['Cinematic', 'Trending', 'Dance & Viral']);

  // Database & Firestore mock persistence check (reusing config/faceswap_categories, no new collection)
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const mockFs = new InMemoryFirestoreMock();
  const testDb = new ProductionDatabase(undefined, { firestoreOverride: mockFs, persistToDisk: false });
  await testDb.addCustomFaceSwapCategory('Festive Specials', 'ai.prime.studio.pro@gmail.com');
  const beforeReorder = testDb.getFaceSwapCategories().categories;
  assert.ok(beforeReorder.length > 2, 'Default FaceSwap categories loaded');

  const reorderedResult = await testDb.reorderFaceSwapCategories(
    ['High Fashion', 'Festive Specials', ...beforeReorder],
    'ai.prime.studio.pro@gmail.com'
  );
  assert.equal(reorderedResult.categories[0], 'High Fashion');
  assert.equal(reorderedResult.categories[1], 'Festive Specials');
  assert.ok(reorderedResult.customCategories.includes('Festive Specials'), 'Custom categories preserved during reorder');

  // Verify cold-start reload reads exact categoryOrder from config/faceswap_categories
  const coldDb = new ProductionDatabase(undefined, { firestoreOverride: mockFs, persistToDisk: false });
  const coldCats = await coldDb.getFaceSwapCategoriesAuthoritative();
  assert.equal(coldCats.categories[0], 'High Fashion');
  assert.equal(coldCats.categories[1], 'Festive Specials');

  const createdMulti = await testDb.createFaceSwapScene({
    id: 'fsv_test_db_multi',
    title: 'DB Multi Cat Test',
    description: 'DB persistence check',
    sourceVideoPreview: '/api/media/db_multi.mp4',
    creditCost: 45,
    durationSeconds: 7,
    aspectRatio: '9:16',
    category: 'High Fashion',
    categories: ['High Fashion', 'Viral & Trending'],
    tags: ['Face Swap'],
    isActive: true,
    status: 'published',
    order: 0
  });
  assert.equal(createdMulti.category, 'High Fashion');
  assert.deepEqual(createdMulti.categories, ['High Fashion', 'Viral & Trending']);

  // Gallery source contracts for multi-row autoplay & distinct coordinator keys
  assert.ok(
    gallerySrc.includes('groupPublishedFaceSwapScenesByCategory(faceSwapScenes, faceSwapCategories)') &&
      gallerySrc.includes('`${row.category}::${scene.id}`') &&
      gallerySrc.includes('data-faceswap-category={row.category}'),
    'FaceSwapSceneGallery groups by category with unique per-row instance keys for video autoplay'
  );

  const tplMgrSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TemplateManagerModal.tsx'), 'utf8');
  assert.ok(
    tplMgrSrc.includes('handleToggleSceneCategory') &&
      tplMgrSrc.includes('handleMoveFaceSwapCategory') &&
      tplMgrSrc.includes('/api/admin/faceswap/categories'),
    'TemplateManagerModal implements multi-select scene categories and Up/Down category ordering'
  );

  // HTTP Integration Check: PUT /api/admin/faceswap/categories + POST /api/admin/faceswap/scenes + GET /api/faceswap/scenes
  process.env.DISABLE_AUTO_START_SERVER = 'true';
  const httpMod = await import('node:http');
  const { app: serverApp, __setServerTestDeps } = await import('../server.ts');
  const adminUserHttp = {
    id: 'usr_admin_cat_test',
    name: 'Admin',
    email: 'ai.prime.studio.pro@gmail.com',
    role: 'admin' as const,
    avatar: '',
    onboarded: true,
    generationCount: 0,
    createdAt: new Date().toISOString()
  };
  const customerUserHttp = {
    id: 'usr_cust_cat_test',
    name: 'Customer',
    email: 'customer.test@gmail.com',
    role: 'user' as const,
    avatar: '',
    onboarded: true,
    generationCount: 0,
    createdAt: new Date().toISOString()
  };
  await testDb.saveUser(adminUserHttp);
  await testDb.saveUser(customerUserHttp);
  const httpDbProxy = new Proxy(testDb as any, {
    get(target, prop) {
      if (prop === 'getUserByTokenAsyncWithStatus') {
        return async (tok: string) => {
          if (tok === 'tok_admin_cat') return { status: 'found', user: adminUserHttp };
          if (tok === 'tok_cust_cat') return { status: 'found', user: customerUserHttp };
          return { status: 'not_found', user: null };
        };
      }
      if (prop === 'getUserByToken') {
        return (tok: string) => {
          if (tok === 'tok_admin_cat') return adminUserHttp;
          if (tok === 'tok_cust_cat') return customerUserHttp;
          return null;
        };
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });
  __setServerTestDeps({ db: httpDbProxy });
  const srv = httpMod.createServer(serverApp);
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  try {
    const addr = srv.address() as any;
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Non-admin blocked from reordering categories
    const custReorderRes = await fetch(`${baseUrl}/api/admin/faceswap/categories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_cust_cat' },
      body: JSON.stringify({ orderedCategories: ['Couples & Romance', 'High Fashion'] })
    });
    assert.equal(custReorderRes.status, 403, 'Non-admin blocked from PUT /api/admin/faceswap/categories');

    // Admin reorders categories
    const adminReorderRes = await fetch(`${baseUrl}/api/admin/faceswap/categories`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_admin_cat' },
      body: JSON.stringify({ orderedCategories: ['Couples & Romance', 'High Fashion', 'Viral & Trending'] })
    });
    assert.equal(adminReorderRes.status, 200, 'Admin PUT /api/admin/faceswap/categories succeeds');
    const adminReorderJson = await adminReorderRes.json();
    assert.equal(adminReorderJson.categories[0], 'Couples & Romance');
    assert.equal(adminReorderJson.categories[1], 'High Fashion');

    // Admin creates multi-category scene via POST /api/admin/faceswap/scenes
    const createSceneRes = await fetch(`${baseUrl}/api/admin/faceswap/scenes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_admin_cat' },
      body: JSON.stringify({
        title: 'HTTP Multi Category Scene',
        description: 'Testing multi-category HTTP save',
        sourceVideoPreview: 'https://cdn.example.com/public_scene.mp4',
        categories: ['High Fashion', 'Couples & Romance'],
        isActive: true,
        status: 'published'
      })
    });
    assert.equal(createSceneRes.status, 200, 'POST /api/admin/faceswap/scenes creates multi-category scene');
    const createSceneJson = await createSceneRes.json();
    assert.equal(createSceneJson.scene.category, 'High Fashion');
    assert.deepEqual(createSceneJson.scene.categories, ['High Fashion', 'Couples & Romance']);

    // Public GET /api/faceswap/scenes returns ordered categories alongside scenes
    const publicRes = await fetch(`${baseUrl}/api/faceswap/scenes`);
    assert.equal(publicRes.status, 200);
    const publicJson = await publicRes.json();
    assert.equal(publicJson.categories[0], 'Couples & Romance');
    assert.equal(publicJson.categories[1], 'High Fashion');
    const createdInPublic = publicJson.scenes.find((s: any) => s.id === createSceneJson.scene.id);
    assert.ok(createdInPublic, 'Published multi-category scene returned by GET /api/faceswap/scenes');
    assert.deepEqual(createdInPublic.categories, ['High Fashion', 'Couples & Romance']);
  } finally {
    __setServerTestDeps({});
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }

  console.log('ALL PART 1, 2, 3, 4, 5, AND 6 VERIFICATION CHECKS PASSED.');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
