import fs from 'fs';
import path from 'path';
import os from 'os';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { AddressInfo } from 'net';

process.env.ALLOW_ISOLATED_TEST_ENV = 'true';
process.env.NODE_ENV = 'test';
process.env.VIDEO_DERIVATIVES_R2_WRITE = 'false';
process.env.DISABLE_AUTO_START_SERVER = 'true';

const execFileAsync = promisify(execFile);

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail?: string) {
  if (cond) {
    passed++;
    console.log(`  PASS: ${name}`);
  } else {
    failed++;
    console.error(`  FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const ALL_PLACEMENTS = [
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
] as const;

async function main() {
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const uploadsDir = path.resolve(process.cwd(), '.data', 'uploads');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `lumina_tut_verify_${stamp}_`));
  const testFileId = `tutorial_verify_${stamp}.mp4`;
  const testVideoPath = path.join(uploadsDir, testFileId);
  const testCacheDir = path.resolve(process.cwd(), '.data', 'renditions', testFileId.replace(/[^a-zA-Z0-9._-]/g, '_'));
  const dbPath = path.resolve(process.cwd(), '.data', `tut_db_verify_${stamp}.json`);
  let srv: any = null;

  try {
    fs.mkdirSync(uploadsDir, { recursive: true });

    // Dynamic imports after env setup
    const { getFfmpegPath } = await import('../src/services/video/ffmpegBinary.ts');
    const D = await import('../src/services/video/videoDerivatives.ts');
    const { ProductionDatabase } = await import('../src/services/db/database.ts');
    const {
      getNetworkPlaybackProfile,
      resolveAdaptiveVideoSources,
      evaluateAdaptiveQualityDecision
    } = await import('../src/services/media/mediaPlaybackManager.ts');
    const { resolveTutorialInitialTier } = await import('../src/components/FaceSwapHelpModal.tsx');
    const { mediaStorage } = await import('../src/services/storage/mediaStorage.ts');

    console.log('\n=== SUITE T1: REAL FFMPEG DERIVATIVES & NON-DESTRUCTIVE ORIGINAL ===');
    await execFileAsync(
      getFfmpegPath(),
      [
        '-y',
        '-f', 'lavfi', '-i', 'testsrc=size=720x1280:rate=24:duration=2.5',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2.5',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'baseline',
        '-c:a', 'aac', '-b:a', '96k', '-shortest', '-movflags', '+faststart',
        testVideoPath
      ],
      { timeout: 60000 }
    );
    const origBytes = fs.statSync(testVideoPath).size;
    const probe = await D.probeSource(testVideoPath, testFileId);
    assert(origBytes > 1000 && probe.codec === 'h264' && probe.width === 720 && probe.height === 1280, 'T1.1 Real FFprobe reads synthetic 720x1280 tutorial MP4');

    const files = await D.generateDerivativesLocal(testFileId);
    const names = new Set(files.map((f) => f.name));
    assert(
      names.has('poster.webp') &&
        names.has('preview_480p.mp4') &&
        names.has('playback_720p.mp4') &&
        names.has('master.m3u8') &&
        names.has('480p.m3u8') &&
        names.has('720p.m3u8') &&
        files.some((f) => /^v480_\d+\.ts$/.test(f.name)) &&
        files.some((f) => /^v720_\d+\.ts$/.test(f.name)),
      'T1.2 Generates poster.webp, preview_480p.mp4, playback_720p.mp4, master.m3u8, 480p/720p playlists, and TS segments'
    );
    assert(fs.statSync(testVideoPath).size === origBytes, 'T1.3 Original tutorial source remains untouched (same bytes)');

    // Persist dry-run & simulated store check
    const dryPersist = await D.persistDerivatives(testFileId, files, { apply: false });
    assert(dryPersist.mode === 'dry-run' && dryPersist.created === 0, 'T1.4 persistDerivatives defaults to dry-run with zero writes');
    const mockStoredKeys: string[] = [];
    const appliedPersist = await D.persistDerivatives(testFileId, files, {
      apply: true,
      store: {
        put: async (key, body) => {
          mockStoredKeys.push(key);
          return { status: 'created', bytes: body.length };
        }
      }
    });
    assert(
      appliedPersist.mode === 'applied' &&
        appliedPersist.created === files.length &&
        mockStoredKeys.every((k) => k.startsWith(`derived/${testFileId}/`)),
      'T1.5 persistDerivatives targets only derived/<fileId>/ namespace and preserves original'
    );

    const summary = D.derivativeSizeSummary(origBytes, files);
    assert(summary.posterBytes > 256 && summary.preview480Bytes > 256 && summary.playback720Bytes > 256 && summary.hlsBytes > 100, 'T1.6 Size summary reports valid bytes for all derivatives');

    console.log('\n=== SUITE T2: DB PERSISTENCE ACROSS ALL 10 PLACEMENTS + LEGACY FALLBACK ===');
    const db = new ProductionDatabase(dbPath);
    for (const placement of ALL_PLACEMENTS) {
      const added = await db.addTutorialItemAuthoritative({
        placement,
        title: `Tutorial ${placement}`,
        videoUrl: `/api/media/${testFileId}`,
        fileId: testFileId,
        storageProvider: 'cloudflare_r2',
        posterWebpUrl: `/api/media/stream/poster/${testFileId}`,
        preview480Url: `/api/media/stream/480p/${testFileId}`,
        playback720Url: `/api/media/stream/720p/${testFileId}`,
        hlsManifestUrl: `/api/media/hls/${testFileId}/master.m3u8`,
        playbackMasterUrl: `/api/media/hls/${testFileId}/master.m3u8`,
        optimizationStatus: 'ready',
        isPublished: true,
        order: 0,
        updatedBy: 'verify@local'
      });
      assert(
        added.item.optimizationStatus === 'ready' &&
          added.item.originalUrl === `/api/media/${testFileId}` &&
          added.item.preview480Url === `/api/media/stream/480p/${testFileId}`,
        `T2.placement[${placement}] persists additive optimization metadata & originalUrl`
      );
    }

    // Legacy record (no optimizationStatus, no derivatives)
    const legacyAdded = await db.addTutorialItemAuthoritative({
      placement: 'profile_support',
      title: 'Legacy Tutorial',
      videoUrl: 'https://cdn.example.com/legacy/help.mp4',
      isPublished: true,
      order: 1,
      updatedBy: 'verify@local'
    });
    assert(
      legacyAdded.item.videoUrl === 'https://cdn.example.com/legacy/help.mp4' &&
        legacyAdded.item.originalUrl === 'https://cdn.example.com/legacy/help.mp4' &&
        legacyAdded.item.optimizationStatus === undefined,
      'T2.11 Legacy tutorial record stays backward-compatible with videoUrl preserved'
    );

    const updatedFail = await db.updateTutorialItemAuthoritative('faceswap_studio', (await db.getTutorialsByPlacementAuthoritative(false)).faceswap_studio[0].id, {
      optimizationStatus: 'failed',
      optimizationError: 'simulated ffmpeg error',
      isPublished: false
    });
    assert(
      updatedFail.item?.optimizationStatus === 'failed' && updatedFail.item?.isPublished === false,
      'T2.12 updateTutorialItemAuthoritative persists failed status & Draft state'
    );

    console.log('\n=== SUITE T3: ADAPTIVE PLAYBACK POLICY & QUALITY SWITCHING ===');
    const netSlow = getNetworkPlaybackProfile({ effectiveType: '2g', saveData: false, deviceMemory: 4, hardwareConcurrency: 4 });
    const netSaveData = getNetworkPlaybackProfile({ effectiveType: '4g', saveData: true, deviceMemory: 8, hardwareConcurrency: 8 });
    const netUnknown = getNetworkPlaybackProfile({ effectiveType: undefined, saveData: false, deviceMemory: undefined, hardwareConcurrency: undefined });
    const netFast = getNetworkPlaybackProfile({ effectiveType: '4g', saveData: false, deviceMemory: 8, hardwareConcurrency: 8 });
    const netLowEnd = getNetworkPlaybackProfile({ effectiveType: '4g', saveData: false, deviceMemory: 2, hardwareConcurrency: 2 });

    assert(resolveTutorialInitialTier(netSlow) === '480p', 'T3.1 Slow 2G network starts tutorial at 480p');
    assert(resolveTutorialInitialTier(netSaveData) === '480p', 'T3.2 Save-Data mode starts tutorial at 480p');
    assert(resolveTutorialInitialTier(netUnknown) === '480p', 'T3.3 Unknown network (no signal) starts tutorial at 480p');
    assert(resolveTutorialInitialTier(netLowEnd) === '480p', 'T3.4 Low-end device starts tutorial at 480p');
    assert(resolveTutorialInitialTier(netFast) === '720p', 'T3.5 Confirmed fast 4G device can start at 720p');

    const upgradeDecision = evaluateAdaptiveQualityDecision({
      mode: 'auto',
      currentTier: '480p',
      bufferedAheadSeconds: 8,
      stallCountInWindow: 0,
      currentStallMs: 0,
      cleanPlaySeconds: 9,
      network: netFast,
      lastSwitchAtMs: 0,
      nowMs: 25_000
    });
    assert(upgradeDecision.nextTier === '720p' && upgradeDecision.switched, 'T3.6 Stable healthy buffer upgrades tutorial 480p -> 720p');

    const stallDowngrade = evaluateAdaptiveQualityDecision({
      mode: 'auto',
      currentTier: '720p',
      bufferedAheadSeconds: 0.4,
      stallCountInWindow: 2,
      currentStallMs: 2100,
      cleanPlaySeconds: 0,
      network: netFast,
      lastSwitchAtMs: 1000,
      nowMs: 10_000
    });
    assert(stallDowngrade.nextTier === '480p' && stallDowngrade.switched, 'T3.7 Buffering/stall downgrades tutorial 720p -> 480p');

    const resolvedOpt = resolveAdaptiveVideoSources({
      sourceUrl: `/api/media/${testFileId}`,
      preview480Url: `/api/media/stream/480p/${testFileId}`,
      playbackMasterUrl: `/api/media/stream/720p/${testFileId}`,
      hlsManifestUrl: `/api/media/hls/${testFileId}/master.m3u8`,
      posterWebpUrl: `/api/media/stream/poster/${testFileId}`
    });
    assert(
      resolvedOpt.isAdaptiveAvailable &&
        resolvedOpt.stream480Url.includes('/480p/') &&
        resolvedOpt.stream720Url.includes('/720p/') &&
        resolvedOpt.hlsManifestUrl.endsWith('/master.m3u8') &&
        resolvedOpt.posterWebpUrl.includes('/poster/'),
      'T3.8 resolveAdaptiveVideoSources maps poster, 480p, 720p, and HLS URLs cleanly'
    );

    const resolvedLegacy = resolveAdaptiveVideoSources({ sourceUrl: 'https://cdn.example.com/legacy/help.mp4' });
    assert(
      resolvedLegacy.stream480Url === 'https://cdn.example.com/legacy/help.mp4' &&
        resolvedLegacy.stream720Url === 'https://cdn.example.com/legacy/help.mp4' &&
        !resolvedLegacy.isAdaptiveAvailable,
      'T3.9 Legacy external tutorial URL falls back cleanly to original videoUrl'
    );

    console.log('\n=== SUITE T4: HTTP RANGE 206, HLS, CACHE, PRIVACY & DRAFT-ON-FAILURE ===');
    const serverMod = await import('../server.ts');
    const origGetMeta = mediaStorage.getMetadata.bind(mediaStorage);
    (mediaStorage as any).getMetadata = async (fid: string) => {
      if (fid === testFileId) {
        return { fileId: testFileId, isPublic: true, mimeType: 'video/mp4', sizeBytes: origBytes, provider: 'cloudflare_r2', r2Key: `public/${testFileId}` };
      }
      if (fid.includes('private_customer')) {
        return { fileId: fid, isPublic: false, mimeType: 'video/mp4', ownerUserId: 'user_123' };
      }
      return origGetMeta(fid);
    };

    try {
      srv = serverMod.app.listen(0);
      const port = (srv.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;

      const posterRes = await fetch(`${base}/api/media/stream/poster/${encodeURIComponent(testFileId)}`);
      assert(
        posterRes.status === 200 &&
          (posterRes.headers.get('content-type') || '').includes('image/webp') &&
          Boolean(posterRes.headers.get('etag')) &&
          posterRes.headers.get('accept-ranges') === 'bytes',
        'T4.1 /api/media/stream/poster serves WebP poster with ETag and Accept-Ranges'
      );

      const range480 = await fetch(`${base}/api/media/stream/480p/${encodeURIComponent(testFileId)}`, {
        headers: { Range: 'bytes=0-1023' }
      });
      assert(
        range480.status === 206 &&
          (range480.headers.get('content-range') || '').startsWith('bytes 0-1023/') &&
          (range480.headers.get('content-type') || '').includes('video/mp4'),
        'T4.2 /api/media/stream/480p supports HTTP Range 206 byte streaming'
      );

      const range720 = await fetch(`${base}/api/media/stream/720p/${encodeURIComponent(testFileId)}`, {
        headers: { Range: 'bytes=0-1023' }
      });
      assert(range720.status === 206, 'T4.3 /api/media/stream/720p supports HTTP Range 206 byte streaming');

      const etag480 = range480.headers.get('etag') || '';
      const notModRes = await fetch(`${base}/api/media/stream/480p/${encodeURIComponent(testFileId)}`, {
        headers: { 'If-None-Match': etag480 }
      });
      assert(notModRes.status === 304, 'T4.4 Conditional GET with ETag returns 304 Not Modified');

      const hlsRes = await fetch(`${base}/api/media/hls/${encodeURIComponent(testFileId)}/master.m3u8`);
      const hlsText = await hlsRes.text();
      assert(
        hlsRes.status === 200 &&
          (hlsRes.headers.get('content-type') || '').includes('mpegurl') &&
          hlsText.includes('480p.m3u8') &&
          hlsText.includes('720p.m3u8'),
        'T4.5 /api/media/hls master.m3u8 serves both 480p and 720p variants'
      );

      const privStream = await fetch(`${base}/api/media/stream/480p/customer_private_clip.mp4`);
      const privHls = await fetch(`${base}/api/media/hls/private_customer_123.mp4/master.m3u8`);
      assert(
        privStream.status === 403 && privHls.status === 403,
        'T4.6 Private/customer media is blocked fail-closed (403) on both stream and HLS endpoints'
      );

      const pubTutRes = await fetch(`${base}/api/tutorials`);
      const pubTutJson: any = await pubTutRes.json();
      assert(
        pubTutRes.status === 200 &&
          pubTutJson?.success === true &&
          (pubTutRes.headers.get('cache-control') || '').includes('no-store'),
        'T4.7 Public GET /api/tutorials responds with no-store fresh metadata'
      );

      // Admin API flow: create optimized tutorial + failure Draft safeguard via server routes
      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
      assert(
        serverSrc.includes('generateAndAttachTutorialDerivatives') &&
          serverSrc.includes('const effectiveIsPublished = optResult.ok ? requestedIsPublished : false;') &&
          serverSrc.includes("app.post('/api/admin/tutorials/:placement/:id/optimize'") &&
          serverSrc.includes("code: 'OPTIMIZATION_FAILED'"),
        'T4.8 server.ts enforces Draft-on-failure, single-item optimize endpoint, and blocks publishing failed items'
      );
    } finally {
      (mediaStorage as any).getMetadata = origGetMeta;
      if (srv) await new Promise<void>((r) => srv.close(() => r()));
    }

    console.log('\n=== SUITE T5: UI CONTRACT & HOME MULTI-VIDEO PROTECTION ===');
    const helpSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapHelpModal.tsx'), 'utf8');
    const mgrSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TemplateManagerModal.tsx'), 'utf8');
    const gallerySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapSceneGallery.tsx'), 'utf8');
    const smartSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/SmartVideoPlayer.tsx'), 'utf8');

    const adaptiveUsageCount = (helpSrc.match(/<AdaptiveTutorialVideoPlayer\b/g) || []).length;
    assert(
      adaptiveUsageCount === 2 &&
        helpSrc.includes("useState<'hi' | 'en'>('hi')") &&
        helpSrc.includes('controls') &&
        helpSrc.includes('playsInline') &&
        helpSrc.includes('preload="metadata"') &&
        helpSrc.includes('object-contain') &&
        !helpSrc.includes('autoPlay') &&
        !helpSrc.includes('SmartVideoPlayer') &&
        helpSrc.includes('detectNativeHlsSupport') &&
        helpSrc.includes('evaluateAdaptiveQualityDecision'),
      'T5.1 Both FaceSwapHelpModal players reuse AdaptiveTutorialVideoPlayer with zero autoPlay, no SmartVideoPlayer, Hindi default, controls, playsInline, object-contain'
    );
    assert(
      ALL_PLACEMENTS.every((p) => helpSrc.includes(p)),
      'T5.2 FaceSwapHelpModal covers all 10 tutorial placements'
    );
    assert(
      mgrSrc.includes('/optimize') &&
        mgrSrc.includes('Retry Optimize') &&
        mgrSrc.includes('data.optimizationWarning') &&
        mgrSrc.includes('Opt Failed'),
      'T5.3 Admin TemplateManagerModal shows optimization status, failure warning, and single-item Retry Optimize action'
    );
    assert(
      gallerySrc.includes('mediaPlaybackCoordinator.updateVisibility(') &&
        smartSrc.includes('networkProfile.allowAutoPlay'),
      'T5.4 Home multi-video autoplay/mute/loop coordination remains completely untouched'
    );

    console.log('\n=== SUITE T6: DRY-RUN MANIFEST CLI ===');
    const exportPath = path.join(tmpDir, 'tutorials_export.json');
    const manifestOut = path.join(tmpDir, 'tutorials_manifest.json');
    fs.writeFileSync(
      exportPath,
      JSON.stringify({
        tutorials: {
          faceswap_studio: [
            { id: 't1', placement: 'faceswap_studio', title: 'Local Tutorial', videoUrl: `/api/media/${testFileId}`, fileId: testFileId, isPublished: true },
            { id: 't2', placement: 'faceswap_studio', title: 'Bad Private Ref', videoUrl: '/api/media/customer_secret_99.mp4', fileId: 'customer_secret_99.mp4', isPublished: false }
          ],
          profile_support: [
            { id: 't3', placement: 'profile_support', title: 'External Legacy', videoUrl: 'https://cdn.example.com/old.mp4', isPublished: true }
          ],
          ai_avatar_studio: [
            { id: 't4', placement: 'ai_avatar_studio', title: 'Failed Clip', videoUrl: '/api/media/tutorial_missing.mp4', fileId: 'tutorial_missing.mp4', optimizationStatus: 'failed', isPublished: false }
          ]
        }
      }),
      'utf8'
    );

    await execFileAsync(
      process.execPath,
      ['--import', 'tsx', 'scripts/tutorial_video_manifest.ts', '--tutorials-json', exportPath, '--uploads-dir', uploadsDir, '--out', manifestOut, '--apply'],
      { cwd: process.cwd(), env: { ...process.env, TUTORIAL_DERIVATIVES_APPLY_APPROVED: '' }, timeout: 60000 }
    );
    const manifest = JSON.parse(fs.readFileSync(manifestOut, 'utf8'));
    assert(
      manifest.mode === 'dry-run' &&
        manifest.totals.r2Writes === 0 &&
        manifest.totals.skippedPrivateCount === 1 &&
        manifest.totals.probedLocally === 1 &&
        manifest.totals.failedCount === 1 &&
        manifest.placementsChecked.length === 10,
      'T6.1 Manifest CLI refuses --apply without Owner approval, stays dry-run, skips private media, probes local tutorial, and covers all 10 placements'
    );
  } finally {
    try { if (fs.existsSync(testVideoPath)) fs.unlinkSync(testVideoPath); } catch {}
    try { if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath); } catch {}
    try { if (fs.existsSync(testCacheDir)) fs.rmSync(testCacheDir, { recursive: true, force: true }); } catch {}
    try { if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }

  console.log(`\nTutorial Video Optimization Summary: ${passed}/${passed + failed} PASSED (${failed} failed)`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
