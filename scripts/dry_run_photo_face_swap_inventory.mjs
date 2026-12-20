/**
 * Read-Only Dry-Run Migration Inventory for Main Photo Face Swap -> WaveSpeed.
 *
 * Strictly READ-ONLY:
 *   - Reads local snapshot `.data/db.json` (never writes to disk, Firestore, or R2).
 *   - Never prints signed URLs, private URLs, API keys, tokens, or customer photos.
 *   - Classifies every template as:
 *       ELIGIBLE_SINGLE_FACE_SWAP
 *       ELIGIBLE_COUPLE_FACE_SWAP
 *       ALREADY_WAVESPEED_FACE_SWAP
 *       UNTOUCHED_REVIEW (non-swap / smart / film-grain / academia / missing base ref)
 *       VIDEO_UNTOUCHED
 */

import fs from 'fs';
import path from 'path';

const dbPath = path.resolve('.data/db.json');
if (!fs.existsSync(dbPath)) {
  console.log(JSON.stringify({ ok: false, reason: 'Local .data/db.json snapshot not found.' }, null, 2));
  process.exit(0);
}

const raw = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
const templates = Array.isArray(raw?.templates) ? raw.templates : [];

const NON_SWAP_MODELS = new Set([
  'academia-v1',
  'film-grain-engine',
  'neural-portrait-studio',
  'smart_canvas',
  'smart_canvas_ffmpeg'
]);

const NON_SWAP_WORKFLOWS = new Set([
  'NEURAL-PORTRAIT-STUDIO',
  'DARK-ACADEMIA-MOOD',
  'RETRO-POLAROID-WARM'
]);

const sanitizeRef = (val) => {
  if (!val || typeof val !== 'string') return null;
  if (val.startsWith('/api/media/signed/')) return '/api/media/signed/[REDACTED]';
  if (val.startsWith('data:')) return 'data:[REDACTED]';
  try {
    if (val.startsWith('http://') || val.startsWith('https://')) {
      const u = new URL(val);
      return `${u.origin}${u.pathname}`;
    }
  } catch {}
  return val;
};

const classify = (t) => {
  if (t.type === 'video') {
    return { status: 'VIDEO_UNTOUCHED', reason: 'Video workflow (Higgsfield / InfiniteTalk / SmartCanvas)' };
  }
  const op = String(t.operation || t.recipe?.operation || '').toUpperCase();
  const wf = String(t.workflow || t.recipe?.workflow || '').toUpperCase();
  const provider = String(t.provider || t.recipe?.provider || '').toLowerCase();
  const model = String(t.model || t.recipe?.model || '').trim();
  const engine = String(t.engine || '').toUpperCase();

  if (engine === 'SMART_TEMPLATE' || wf === 'SMART_TEMPLATE' || op === 'PHOTO_EDIT' || wf === 'PHOTO_EDIT') {
    return { status: 'UNTOUCHED_REVIEW', reason: `Engine/Workflow '${engine || op || wf}' is non-face-swap` };
  }
  if (NON_SWAP_MODELS.has(model) || NON_SWAP_WORKFLOWS.has(wf)) {
    return { status: 'UNTOUCHED_REVIEW', reason: `Non-swap or legacy style model/workflow '${model || wf}'` };
  }
  if (provider === 'wavespeed' && model === 'wavespeed-ai/image-face-swap') {
    return { status: 'ALREADY_WAVESPEED_FACE_SWAP', reason: 'Already configured for WaveSpeed image-face-swap' };
  }
  if (
    op === 'PHOTO_FACE_SWAP' ||
    wf === 'PHOTO_FACE_SWAP' ||
    (provider === 'gemini' && (op === 'PHOTO_GENERATION' || wf === 'PHOTO_GENERATION'))
  ) {
    const baseRef = t.referenceImageUrl || t.recipe?.referenceImageUrl || t.sampleResult || t.sampleAfter || null;
    const isExternalUnsplash = typeof baseRef === 'string' && baseRef.includes('unsplash.com');
    const isCouple = Boolean(t.isCouple || (Array.isArray(t.inputSlots) && t.inputSlots.length >= 2));
    return {
      status: isCouple ? 'ELIGIBLE_COUPLE_FACE_SWAP' : 'ELIGIBLE_SINGLE_FACE_SWAP',
      reason: isExternalUnsplash
        ? 'Eligible photo template (WARNING: base sampleAfter uses external Unsplash URL; verify before cutover)'
        : !baseRef
        ? 'Eligible photo template (WARNING: missing base reference image)'
        : 'Eligible Gemini Main Photo Face Swap template',
      baseRefSanitized: sanitizeRef(baseRef),
      warning: isExternalUnsplash ? 'EXTERNAL_BASE_URL' : !baseRef ? 'MISSING_BASE_REF' : null
    };
  }
  return { status: 'UNTOUCHED_REVIEW', reason: `Ambiguous provider/model (${provider || 'null'} / ${model || 'null'})` };
};

const rows = templates.map((t) => {
  const c = classify(t);
  return {
    id: t.id,
    title: t.title,
    type: t.type,
    isActive: Boolean(t.isActive),
    isCouple: Boolean(t.isCouple),
    currentProvider: t.provider || null,
    currentAdapter: t.adapter || null,
    currentModel: t.model || null,
    currentWorkflow: t.workflow || null,
    creditCost: t.creditCost ?? null,
    avatarLookEnabled: Boolean(t.avatarLook?.enabled),
    avatarLookVerified: Boolean(t.avatarLook?.singlePersonVerified),
    classification: c.status,
    warning: c.warning || null,
    reason: c.reason,
    baseRefSanitized: c.baseRefSanitized ?? sanitizeRef(t.referenceImageUrl || t.sampleResult || t.sampleAfter || null)
  };
});

const counts = rows.reduce((acc, r) => {
  acc[r.classification] = (acc[r.classification] || 0) + 1;
  return acc;
}, {});

console.log(
  JSON.stringify(
    {
      mode: 'READ_ONLY_DRY_RUN',
      source: '.data/db.json',
      mutationsPerformed: 0,
      liveApiCallsPerformed: 0,
      totalTemplates: rows.length,
      counts,
      templates: rows
    },
    null,
    2
  )
);
