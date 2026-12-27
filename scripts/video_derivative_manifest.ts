/**
 * Video derivative DRY-RUN manifest (read-only by default).
 *
 *   npx tsx scripts/video_derivative_manifest.ts --templates-json <export.json> [--uploads-dir .data/uploads] [--out manifest.json]
 *
 * - Reads a templates/banners/scenes JSON export (read-only), finds every public `/api/media/<file>.(mp4|mov|webm|m4v)` reference.
 * - Skips private/customer media (private prefixes) and never touches originals.
 * - For files available locally it runs FFprobe and plans the derivative objects under `derived/<fileId>/`.
 * - `--apply` performs R2 writes (derived/ namespace only, no overwrite, no delete) and is REFUSED unless BOTH
 *   VIDEO_DERIVATIVES_APPLY_APPROVED=OWNER_APPROVED is set and R2 is configured. Without them it stays a dry run.
 */
import fs from 'fs';
import path from 'path';
import { isPrivateMediaFilename, mediaStorage } from '../src/services/storage/mediaStorage.ts';
import * as D from '../src/services/video/videoDerivatives.ts';

function arg(name: string, fallback = ''): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? String(process.argv[i + 1] || fallback) : fallback;
}

function collectRefs(node: any, owner: string, out: Map<string, Set<string>>) {
  if (typeof node === 'string') {
    const m = /\/api\/media\/([A-Za-z0-9._-]+\.(?:mp4|mov|webm|m4v))(?:[?#]|$)/i.exec(node);
    if (m) {
      if (!out.has(m[1])) out.set(m[1], new Set());
      out.get(m[1])!.add(owner);
    }
  } else if (Array.isArray(node)) node.forEach((n) => collectRefs(n, owner, out));
  else if (node && typeof node === 'object') {
    for (const v of Object.values(node)) collectRefs(v, owner, out);
  }
}

async function main() {
  const tplPath = arg('templates-json');
  if (!tplPath) throw new Error('--templates-json <export.json> is required (read-only export of templates/banners/scenes)');
  const uploads = path.resolve(arg('uploads-dir', '.data/uploads'));
  const raw = JSON.parse(fs.readFileSync(tplPath, 'utf8'));
  const refs = new Map<string, Set<string>>();
  const list: any[] = Array.isArray(raw) ? raw : Object.values(raw.templates || raw);
  list.forEach((t: any, i: number) => collectRefs(t, String(t?.id || `item_${i}`), refs));

  const apply = process.argv.includes('--apply');
  const approved = process.env.VIDEO_DERIVATIVES_APPLY_APPROVED === 'OWNER_APPROVED';
  const canWrite = apply && approved && mediaStorage.isR2DerivedStoreAvailable();
  if (apply && !canWrite) console.warn('[manifest] --apply refused (needs VIDEO_DERIVATIVES_APPLY_APPROVED=OWNER_APPROVED and configured R2). Staying DRY-RUN.');

  const items: any[] = [];
  let skippedPrivate = 0;
  for (const [fileId, owners] of refs) {
    if (isPrivateMediaFilename(fileId)) {
      skippedPrivate++;
      continue;
    }
    const local = path.join(uploads, fileId);
    const item: any = { fileId, referencedBy: [...owners].slice(0, 5), referencedByCount: owners.size, sourceAvailableLocally: fs.existsSync(local) };
    item.plannedKeys = Object.values(D.DERIVATIVE_NAMES).map((n) => D.derivedKey(fileId, n));
    if (item.sourceAvailableLocally) {
      const probe = await D.probeSource(local, fileId);
      item.probe = probe;
      item.needsDrivingCopy = !probe.browserSafe;
      if (canWrite) {
        const files = await D.generateDerivativesLocal(fileId);
        item.persist = await D.persistDerivatives(fileId, files, {
          apply: true,
          store: { put: (k, b, ct) => mediaStorage.putDerivedObject(k, b, ct) }
        });
      }
    } else {
      item.note = 'Source is in R2 only; probed and generated at apply time from private storage.';
    }
    items.push(item);
  }
  const manifest = {
    generatedAt: new Date().toISOString(),
    mode: canWrite ? 'applied' : 'dry-run',
    totals: { uniquePublicVideos: items.length, skippedPrivate, probedLocally: items.filter((i) => i.probe).length, r2Writes: items.reduce((s, i) => s + (i.persist?.created || 0), 0) },
    items
  };
  const out = arg('out');
  if (out) fs.writeFileSync(out, JSON.stringify(manifest, null, 2));
  console.log(JSON.stringify(manifest.totals), out ? `-> ${out}` : '');
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
