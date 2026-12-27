/**
 * Tutorial Video DRY-RUN Inventory & Derivative Manifest (read-only by default).
 *
 *   npx tsx scripts/tutorial_video_manifest.ts --tutorials-json <export.json> [--uploads-dir .data/uploads] [--out manifest.json]
 *
 * - Reads a tutorials JSON export (read-only) covering all 10 `TutorialPlacementId` placements.
 * - Accepts either `{ tutorials: { [placement]: TutorialVideoItem[] } }`, `{ [placement]: TutorialVideoItem[] }`,
 *   or a flat `TutorialVideoItem[]` array.
 * - Classifies every tutorial (`ready` | `legacy_fallback` | `pending` | `failed` | `skipped_private` | `missing_source`).
 * - Skips private/customer media (fail-closed) and never touches originals.
 * - For files present locally it runs FFprobe via `videoDerivatives.probeSource()` and plans `derived/<fileId>/` keys.
 * - `--apply` performs R2 writes (`derived/` namespace only, no overwrite, no delete) and is REFUSED unless BOTH
 *   `TUTORIAL_DERIVATIVES_APPLY_APPROVED=OWNER_APPROVED` is set AND R2 is configured. Without them it stays a dry run.
 */
import fs from 'fs';
import path from 'path';
import { isPrivateMediaFilename, mediaStorage } from '../src/services/storage/mediaStorage.ts';
import { extractPublicMediaFileId } from '../src/services/media/mediaPlaybackManager.ts';
import * as D from '../src/services/video/videoDerivatives.ts';
import type { TutorialPlacementId, TutorialVideoItem } from '../src/types/index.ts';

export const ALL_TUTORIAL_PLACEMENTS: TutorialPlacementId[] = [
  'faceswap_create_own',
  'faceswap_reference_photos',
  'template_detail_help',
  'profile_support',
  'photo_generation',
  'video_generation',
  'faceswap_studio',
  'ai_avatar_studio',
  'ai_avatar_lipsync',
  'ai_avatar_speak_script'
];

function arg(name: string, fallback = ''): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? String(process.argv[i + 1] || fallback) : fallback;
}

function extractTutorialItems(raw: any): Array<{ placement: string; item: Partial<TutorialVideoItem> }> {
  const out: Array<{ placement: string; item: Partial<TutorialVideoItem> }> = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && typeof item === 'object') {
        out.push({ placement: String(item.placement || 'unknown'), item });
      }
    }
    return out;
  }
  const source = raw?.tutorials && typeof raw.tutorials === 'object' ? raw.tutorials : raw;
  if (source && typeof source === 'object') {
    for (const [placement, list] of Object.entries(source)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (item && typeof item === 'object') {
          out.push({ placement: String((item as any).placement || placement), item: item as Partial<TutorialVideoItem> });
        }
      }
    }
  }
  return out;
}

async function main() {
  const jsonPath = arg('tutorials-json');
  if (!jsonPath) {
    throw new Error('--tutorials-json <export.json> is required (read-only export of tutorial videos)');
  }
  const uploadsDir = path.resolve(arg('uploads-dir', '.data/uploads'));
  const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  const entries = extractTutorialItems(raw);

  const apply = process.argv.includes('--apply');
  const approved = process.env.TUTORIAL_DERIVATIVES_APPLY_APPROVED === 'OWNER_APPROVED';
  const canWrite = apply && approved && mediaStorage.isR2DerivedStoreAvailable();
  if (apply && !canWrite) {
    console.warn(
      '[tutorial-manifest] --apply refused (requires TUTORIAL_DERIVATIVES_APPLY_APPROVED=OWNER_APPROVED and configured R2). Staying DRY-RUN.'
    );
  }

  const byPlacement: Record<string, number> = {};
  for (const p of ALL_TUTORIAL_PLACEMENTS) byPlacement[p] = 0;

  const items: any[] = [];
  let readyCount = 0;
  let legacyCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let skippedPrivateCount = 0;
  let missingSourceCount = 0;

  for (const { placement, item } of entries) {
    byPlacement[placement] = (byPlacement[placement] || 0) + 1;
    const rawUrl = String(item.originalUrl || item.videoUrl || '').trim();
    const fileId = String(item.fileId || extractPublicMediaFileId(rawUrl) || '').trim();

    if (!fileId) {
      missingSourceCount++;
      items.push({
        id: item.id || null,
        placement,
        title: item.title || '',
        isPublished: Boolean(item.isPublished),
        status: rawUrl ? 'legacy_fallback' : 'missing_source',
        videoUrl: rawUrl || null,
        note: rawUrl
          ? 'External or non-standard URL; keep legacy videoUrl fallback and review manually.'
          : 'No tutorial videoUrl or fileId found.'
      });
      if (rawUrl) legacyCount++;
      continue;
    }

    const safeFileId = path.basename(fileId);
    if (isPrivateMediaFilename(safeFileId) || safeFileId.includes('customer_')) {
      skippedPrivateCount++;
      items.push({
        id: item.id || null,
        placement,
        title: item.title || '',
        fileId: safeFileId,
        status: 'skipped_private',
        note: 'Skipped fail-closed: private/customer filename pattern must never be processed as a public tutorial.'
      });
      continue;
    }

    const hasExplicitDerivatives = Boolean(
      item.posterWebpUrl && item.preview480Url && (item.hlsManifestUrl || item.playback720Url)
    );
    let status: 'ready' | 'legacy_fallback' | 'pending' | 'failed';
    if (item.optimizationStatus === 'failed') {
      status = 'failed';
      failedCount++;
    } else if (item.optimizationStatus === 'pending') {
      status = 'pending';
      pendingCount++;
    } else if (item.optimizationStatus === 'ready' || hasExplicitDerivatives) {
      status = 'ready';
      readyCount++;
    } else {
      status = 'legacy_fallback';
      legacyCount++;
    }

    const localPath = path.join(uploadsDir, safeFileId);
    const localAvailable = fs.existsSync(localPath);
    const entry: any = {
      id: item.id || null,
      placement,
      title: item.title || '',
      isPublished: Boolean(item.isPublished),
      fileId: safeFileId,
      status,
      sourceAvailableLocally: localAvailable,
      plannedKeys: [
        D.DERIVATIVE_NAMES.poster,
        D.DERIVATIVE_NAMES.preview480,
        D.DERIVATIVE_NAMES.playback720,
        D.DERIVATIVE_NAMES.hlsMaster,
        D.DERIVATIVE_NAMES.hls480,
        D.DERIVATIVE_NAMES.hls720
      ].map((name) => D.derivedKey(safeFileId, name))
    };

    if (localAvailable) {
      const probe = await D.probeSource(localPath, safeFileId);
      entry.probe = probe;
      entry.needsNormalization = !probe.browserSafe;
      if (canWrite && status !== 'ready') {
        const files = await D.generateDerivativesLocal(safeFileId);
        entry.persist = await D.persistDerivatives(safeFileId, files, {
          apply: true,
          store: { put: (k, b, ct) => mediaStorage.putDerivedObject(k, b, ct) }
        });
        entry.sizeSummary = D.derivativeSizeSummary(probe.sizeBytes, files);
      }
    } else {
      entry.note = 'Source is in R2 only; probe and generate only after separate Owner approval.';
    }

    items.push(entry);
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    mode: canWrite ? 'applied' : 'dry-run',
    placementsChecked: ALL_TUTORIAL_PLACEMENTS,
    byPlacement,
    totals: {
      totalEntries: entries.length,
      readyCount,
      legacyCount,
      pendingCount,
      failedCount,
      skippedPrivateCount,
      missingSourceCount,
      probedLocally: items.filter((i) => i.probe).length,
      r2Writes: items.reduce((s, i) => s + (i.persist?.created || 0), 0)
    },
    items
  };

  const outPath = arg('out');
  if (outPath) {
    fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2));
  }
  console.log(JSON.stringify({ mode: manifest.mode, totals: manifest.totals }), outPath ? `-> ${outPath}` : '');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
