import type { AspectRatio, FaceSwapScene, Template } from '../types';
import { isVideoMedia } from './mediaUtils';
import { isRealVideoMediaRef } from '../services/validation/templateReadiness';

export const isVideoTemplateItem = (tpl: Partial<Template>): boolean =>
  Boolean(
    tpl.type === 'video' ||
    tpl.mediaType === 'video' ||
    tpl.isFaceSwap ||
    tpl.coverVideo ||
    Boolean(tpl.preview480Url) ||
    Boolean(tpl.playbackMasterUrl) ||
    Boolean(tpl.drivingVideoUrl) ||
    isVideoMedia(tpl.cover) ||
    isVideoMedia(tpl.preview) ||
    isVideoMedia(tpl.sampleResult) ||
    isVideoMedia(tpl.sampleAfter)
  );

/**
 * Projects active FaceSwap scenes (from separate config/faceswap_scenes collection)
 * into gallery-compatible Template cards for unified discovery & search without
 * merging or migrating any Firestore collections.
 */
export function buildDiscoverableCatalog(
  templates: Template[],
  faceSwapScenes: FaceSwapScene[]
): Template[] {
  const activeTemplates = (templates || []).filter((t) => t && t.isActive !== false);
  const seenIds = new Set<string>();
  const linkedSceneIds = new Set<string>();
  const result: Template[] = [];

  for (const tpl of activeTemplates) {
    if (!tpl.id || seenIds.has(tpl.id)) continue;
    seenIds.add(tpl.id);
    if (tpl.faceSwapSceneId) {
      linkedSceneIds.add(tpl.faceSwapSceneId);
    }
    result.push(tpl);
  }

  const activeScenes = (faceSwapScenes || []).filter(
    (s) => s && s.isActive !== false && s.status !== 'draft' && Boolean(s.id)
  );

  for (const scene of activeScenes) {
    if (seenIds.has(scene.id) || linkedSceneIds.has(scene.id)) {
      continue;
    }
    seenIds.add(scene.id);
    linkedSceneIds.add(scene.id);

    const coverMedia =
      scene.coverSource === 'original'
        ? scene.sourceVideoPreview
        : scene.resultVideoPreview || scene.sourceVideoPreview;
    const previewMedia = scene.resultVideoPreview || scene.sourceVideoPreview;
    const videoCoverUrl = [
      scene.resultVideoPreview,
      scene.sourceVideoPreview,
      scene.demoVideoUrl
    ].find((u) => isVideoMedia(u));
    const resultPosterUrl =
      (scene.resultVideoPreview && !isVideoMedia(scene.resultVideoPreview) ? scene.resultVideoPreview : '') ||
      (scene.sourceVideoPreview && !isVideoMedia(scene.sourceVideoPreview) ? scene.sourceVideoPreview : '') ||
      undefined;
    const sceneCats = getFaceSwapSceneCategories(scene);
    const mergedTags = Array.from(
      new Set([
        ...(Array.isArray(scene.tags) ? scene.tags : []),
        ...sceneCats,
        'FaceSwap',
        'Face Swap',
        'Video'
      ])
    );

    const resolvedPosterWebp = scene.posterWebpUrl || scene.posterUrl || resultPosterUrl;
    const resolvedPreview480 = scene.preview480Url || undefined;
    const resolvedMasterVideo = scene.playbackMasterUrl || undefined;
    const resolvedHlsManifest = scene.hlsManifestUrl || undefined;
    const resolvedDrivingSource = scene.drivingSourceVideoUrl || scene.sourceVideoPreview || undefined;

    const projected: Template = {
      id: scene.id,
      title: scene.title,
      type: 'video',
      mediaType: 'video',
      category: (scene.category || 'Dance') as any,
      cover: coverMedia || resolvedPosterWebp || '',
      coverImage: resolvedPosterWebp,
      coverVideo: resolvedMasterVideo || resolvedPreview480 || videoCoverUrl || (isVideoMedia(coverMedia) ? coverMedia : undefined),
      preview: resolvedPreview480 || previewMedia || resolvedPosterWebp || '',
      sampleFaceThumbnail: scene.sampleFace || undefined,
      sampleResult: scene.resultVideoPreview || undefined,
      sampleAfter: scene.resultVideoPreview || undefined,
      sampleBefore: scene.sourceVideoPreview || undefined,
      posterWebpUrl: resolvedPosterWebp,
      posterUrl: scene.posterUrl || resolvedPosterWebp,
      preview480Url: resolvedPreview480,
      playbackMasterUrl: resolvedMasterVideo,
      hlsManifestUrl: resolvedHlsManifest,
      drivingSourceVideoUrl: resolvedDrivingSource,
      drivingVideoUrl: scene.sourceVideoPreview || resolvedDrivingSource,
      description: scene.description || 'AI Face Swap Video Scene',
      aspectRatio: (scene.aspectRatio || '9:16') as AspectRatio,
      requiredInputs: [
        {
          id: 'face_reference',
          label: 'Upload Face Reference Photo',
          type: 'image',
          description: 'Clear front-facing portrait for face swap'
        }
      ],
      creditCost: scene.creditCost || 45,
      durationSeconds: scene.durationSeconds || 8,
      engine: 'AI_GENERATION',
      provider: scene.provider || 'higgsfield',
      adapter: scene.adapter || 'faceSwapAdapter',
      model: scene.model || 'hf_mult_motion_control_flash',
      workflow: scene.workflow || 'MOTION_TRANSFER',
      sortOrder: typeof scene.order === 'number' ? scene.order + 100 : 100,
      isFeatured: Boolean(scene.isFeatured),
      isActive: true,
      tags: mergedTags,
      likesCount: scene.isFeatured ? 8500 : 4200,
      resolutionLabel: scene.resolution || '480p AI',
      isFaceSwap: true,
      faceSwapSceneId: scene.id,
      badge: 'Face Swap'
    };

    result.push(projected);
  }

  return result;
}

/**
 * Matches search query against Template Name, Partial Name, Template/Scene ID,
 * Category, Description, Tags, and Format type label.
 */
export function matchesTemplateSearchQuery(tpl: Template, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const tplCategory = (tpl.category || 'Trending').toLowerCase();
  const matchTitle = (tpl.title || '').toLowerCase().includes(q);
  const matchId = (tpl.id || '').toLowerCase().includes(q);
  const matchSceneId = (tpl.faceSwapSceneId || '').toLowerCase().includes(q);
  const matchCategory = tplCategory.includes(q);
  const matchDesc = (tpl.description || '').toLowerCase().includes(q);
  const matchTag = Array.isArray(tpl.tags) && tpl.tags.some((t) => (t || '').toLowerCase().includes(q));
  const typeLabel = tpl.isFaceSwap
    ? 'faceswap face swap video'
    : isVideoTemplateItem(tpl)
    ? 'video'
    : 'photo';
  const matchType = typeLabel.includes(q);

  return Boolean(matchTitle || matchId || matchSceneId || matchCategory || matchDesc || matchTag || matchType);
}

export type TemplateCatalogSortBy = 'trending' | 'cost_asc' | 'cost_desc';

export function compareTemplatesWithinMediaGroup(
  a: Template,
  b: Template,
  sortBy: TemplateCatalogSortBy
): number {
  if (sortBy === 'cost_asc') {
    return (
      (a.creditCost || 0) - (b.creditCost || 0) ||
      (b.likesCount || 0) - (a.likesCount || 0) ||
      (a.sortOrder ?? 999) - (b.sortOrder ?? 999)
    );
  }
  if (sortBy === 'cost_desc') {
    return (
      (b.creditCost || 0) - (a.creditCost || 0) ||
      (b.likesCount || 0) - (a.likesCount || 0) ||
      (a.sortOrder ?? 999) - (b.sortOrder ?? 999)
    );
  }
  return (
    (b.likesCount || 0) - (a.likesCount || 0) ||
    (a.sortOrder ?? 999) - (b.sortOrder ?? 999)
  );
}

/**
 * Sorts templates for TemplatesView:
 * - When filterType === 'all': Video templates FIRST (sorted within Videos),
 *   then Photo templates BELOW (sorted within Photos). Cost sorting never mixes groups.
 * - When 'photo' or 'video': sorts within the single selected media format.
 */
export function sortTemplatesForCatalogDisplay(
  items: Template[],
  filterType: 'all' | 'photo' | 'video',
  sortBy: TemplateCatalogSortBy
): Template[] {
  if (filterType !== 'all') {
    return [...items].sort((a, b) => compareTemplatesWithinMediaGroup(a, b, sortBy));
  }
  const videos = items
    .filter((t) => isVideoTemplateItem(t))
    .sort((a, b) => compareTemplatesWithinMediaGroup(a, b, sortBy));
  const photos = items
    .filter((t) => !isVideoTemplateItem(t))
    .sort((a, b) => compareTemplatesWithinMediaGroup(a, b, sortBy));
  return [...videos, ...photos];
}

/**
 * Selects up to `maxCount` related active/published templates for TemplateDetailModal.
 * Recognizes media type via `isVideoTemplateItem`, prioritizes same-category templates,
 * ensures both Photo and Video templates are represented when available, and prevents duplicate IDs.
 */
export function selectRelatedTemplates(
  currentTemplate: Template | null | undefined,
  allTemplates: Template[],
  maxCount = 8
): Template[] {
  if (!currentTemplate || !Array.isArray(allTemplates) || maxCount <= 0) return [];

  const currentCat = (currentTemplate.category || '').trim().toLowerCase();
  const excludedIds = new Set<string>([currentTemplate.id]);
  if (currentTemplate.faceSwapSceneId) {
    excludedIds.add(currentTemplate.faceSwapSceneId);
  }
  const seenIds = new Set<string>();
  const eligible: Template[] = [];

  for (const t of allTemplates) {
    if (!t || !t.id || excludedIds.has(t.id)) continue;
    if (t.faceSwapSceneId && excludedIds.has(t.faceSwapSceneId)) continue;
    if (t.isActive === false || (t as any).status === 'draft') continue;
    if (seenIds.has(t.id)) continue;
    seenIds.add(t.id);
    eligible.push(t);
  }

  const rankWithinModality = (a: Template, b: Template): number => {
    const aSameCat = (a.category || '').trim().toLowerCase() === currentCat ? 1 : 0;
    const bSameCat = (b.category || '').trim().toLowerCase() === currentCat ? 1 : 0;
    if (aSameCat !== bSameCat) return bSameCat - aSameCat;
    return (
      (b.likesCount || 0) - (a.likesCount || 0) ||
      (a.sortOrder ?? 999) - (b.sortOrder ?? 999)
    );
  };

  const videos = eligible.filter((t) => isVideoTemplateItem(t)).sort(rankWithinModality);
  const photos = eligible.filter((t) => !isVideoTemplateItem(t)).sort(rankWithinModality);

  // Interleave video & photo candidates so neither format monopolizes all slots,
  // while starting with the modality that has the higher-priority (same-category) top item
  const currentIsVideo = isVideoTemplateItem(currentTemplate);
  const topVideoSameCat = videos[0] ? (videos[0].category || '').trim().toLowerCase() === currentCat : false;
  const topPhotoSameCat = photos[0] ? (photos[0].category || '').trim().toLowerCase() === currentCat : false;
  const preferVideoFirst =
    topVideoSameCat !== topPhotoSameCat ? topVideoSameCat : currentIsVideo;

  const firstList = preferVideoFirst ? videos : photos;
  const secondList = preferVideoFirst ? photos : videos;

  const result: Template[] = [];
  let i = 0;
  let j = 0;
  while (result.length < maxCount && (i < firstList.length || j < secondList.length)) {
    if (i < firstList.length && result.length < maxCount) {
      result.push(firstList[i++]);
    }
    if (j < secondList.length && result.length < maxCount) {
      result.push(secondList[j++]);
    }
  }

  return result;
}

/**
 * Normalizes and deduplicates a category list (case-insensitively while preserving order).
 * Falls back to `fallbackCategory` (or 'Viral & Trending') if empty.
 */
export function normalizeFaceSwapCategoriesList(
  rawCategories: unknown,
  fallbackCategory?: string
): string[] {
  const candidates: string[] = [];
  if (Array.isArray(rawCategories)) {
    for (const item of rawCategories) {
      if (typeof item === 'string') {
        const clean = item.replace(/\s+/g, ' ').trim();
        if (clean) candidates.push(clean);
      }
    }
  }
  if (candidates.length === 0 && typeof fallbackCategory === 'string') {
    const cleanFallback = fallbackCategory.replace(/\s+/g, ' ').trim();
    if (cleanFallback) candidates.push(cleanFallback);
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const cat of candidates) {
    const key = cat.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(cat);
    }
  }
  return deduped.length > 0 ? deduped : ['Viral & Trending'];
}

/**
 * Resolves all assigned categories for a FaceSwapScene in a backward-compatible way.
 * - New multi-category scenes return `scene.categories` (+ `scene.category` if missing).
 * - Legacy scenes without `categories` safely resolve to `[scene.category]`.
 */
export function getFaceSwapSceneCategories(
  scene: Pick<FaceSwapScene, 'category' | 'categories'> | null | undefined
): string[] {
  if (!scene) return ['Viral & Trending'];
  const list = Array.isArray(scene.categories) && scene.categories.length > 0
    ? scene.categories
    : [];
  return normalizeFaceSwapCategoriesList(list, scene.category);
}

/**
 * Merges an explicit Admin-ordered category list with any remaining default or scene categories.
 */
export function mergeFaceSwapCategoryOrder(
  configuredOrder: string[] = [],
  scenes: Array<Pick<FaceSwapScene, 'category' | 'categories'>> = [],
  fallbackCategories: string[] = []
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  const pushUnique = (raw: string) => {
    const clean = (raw || '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      ordered.push(clean);
    }
  };

  for (const cat of configuredOrder) {
    pushUnique(cat);
  }
  for (const cat of fallbackCategories) {
    pushUnique(cat);
  }
  for (const scene of scenes) {
    for (const cat of getFaceSwapSceneCategories(scene)) {
      pushUnique(cat);
    }
  }
  return ordered;
}

export interface FaceSwapCategoryRow {
  category: string;
  scenes: FaceSwapScene[];
}

/**
 * Groups active, published FaceSwap real-video scenes into ordered category rows:
 * - Excludes draft/inactive/non-video scenes.
 * - Multi-category scenes appear in each assigned category row.
 * - A scene is never duplicated inside the same category row.
 * - Empty categories are omitted completely.
 * - Category rows follow Admin's `orderedCategories` order; scenes within each row preserve `scene.order`.
 */
export function groupPublishedFaceSwapScenesByCategory(
  scenes: FaceSwapScene[],
  orderedCategories: string[] = []
): FaceSwapCategoryRow[] {
  const eligible = (scenes || [])
    .filter(
      (s) =>
        Boolean(s && s.id) &&
        s.isActive !== false &&
        s.status !== 'draft' &&
        isRealVideoMediaRef(s.sourceVideoPreview)
    )
    .sort((a, b) => (a.order ?? 999999) - (b.order ?? 999999));

  if (eligible.length === 0) return [];

  const allCategories = mergeFaceSwapCategoryOrder(orderedCategories, eligible);
  const rows: FaceSwapCategoryRow[] = [];

  for (const catLabel of allCategories) {
    const catKey = catLabel.toLowerCase();
    const seenIds = new Set<string>();
    const rowScenes: FaceSwapScene[] = [];

    for (const scene of eligible) {
      if (!scene.id || seenIds.has(scene.id)) continue;
      const sceneCatKeys = getFaceSwapSceneCategories(scene).map((c) => c.toLowerCase());
      if (sceneCatKeys.includes(catKey)) {
        seenIds.add(scene.id);
        rowScenes.push(scene);
      }
    }

    if (rowScenes.length > 0) {
      rowScenes.sort((a, b) => (a.order ?? 999999) - (b.order ?? 999999));
      rows.push({ category: catLabel, scenes: rowScenes });
    }
  }

  return rows;
}
