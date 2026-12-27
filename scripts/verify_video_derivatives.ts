/**
 * Verifies the additive video derivative pipeline with REAL FFmpeg/FFprobe on locally generated sample videos and the
 * REAL Express app (isolated test mode). Evidence class: LOCAL (no R2, no network, no production data).
 */
import fs from 'fs';
import path from 'path';
import http from 'http';
import { execFileSync } from 'child_process';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

let passed = 0;
let failed = 0;
function assert(c: boolean, m: string, d?: string) {
  if (c) {
    console.log(`[PASS] ${m}`);
    passed++;
  } else {
    console.error(`[FAIL] ${m}${d ? ' :: ' + d : ''}`);
    failed++;
  }
}
function get(port: number, p: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method: 'GET', path: p, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

const UPLOADS = path.resolve(process.cwd(), '.data', 'uploads');
const SAMPLES = [
  { id: 'vdtest_landscape_1080p60.mp4', args: ['-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=60:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-b:v', '8M', '-c:a', 'aac', '-shortest'] },
  { id: 'vdtest_vertical_720p30.mp4', args: ['-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30:duration=6', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-b:v', '2500k', '-c:a', 'aac', '-shortest'] },
  { id: 'vdtest_yuv444_noaudio.mp4', args: ['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=5', '-c:v', 'libx264', '-pix_fmt', 'yuv444p', '-b:v', '3M', '-an'] }
];

async function main() {
  fs.mkdirSync(UPLOADS, { recursive: true });
  const { getFfmpegPath } = await import('../src/services/video/ffmpegBinary.ts');
  for (const s of SAMPLES) {
    const out = path.join(UPLOADS, s.id);
    if (!fs.existsSync(out)) execFileSync(getFfmpegPath(), ['-y', ...s.args, '-movflags', '+faststart', out], { stdio: 'ignore' });
  }

  const D = await import('../src/services/video/videoDerivatives.ts');
  const { videoTrimmer } = await import('../src/services/video/videoTrimmer.ts');
  const { mediaStorage } = await import('../src/services/storage/mediaStorage.ts');
  const M = await import('../src/services/media/mediaPlaybackManager.ts');
  const inventory: any[] = [];

  /* 1. Inventory + FFprobe */
  const probes: Record<string, any> = {};
  for (const s of SAMPLES) {
    probes[s.id] = await D.probeSource(path.join(UPLOADS, s.id), s.id);
    const p = probes[s.id];
    assert(p.width > 0 && p.height > 0 && p.durationSec > 3, `1. FFprobe ${s.id}: ${p.codec} ${p.pixFmt} ${p.width}x${p.height}@${p.fps} ${p.durationSec.toFixed(1)}s ${p.sizeBytes}B audio=${p.hasAudio}`);
  }
  assert(probes['vdtest_landscape_1080p60.mp4'].browserSafe === false && probes['vdtest_yuv444_noaudio.mp4'].browserSafe === false && probes['vdtest_vertical_720p30.mp4'].browserSafe === true, '1.4 browser-safety classification (60fps / yuv444 need a driving copy, 30fps yuv420p reuses the original)');

  /* 2. Generation with the production renditioner + 3. size comparison */
  for (const s of SAMPLES) {
    const files = await D.generateDerivativesLocal(s.id);
    const names = files.map((f: any) => f.name);
    const sizes = D.derivativeSizeSummary(probes[s.id].sizeBytes, files);
    const p480 = await D.probeSource(files.find((f: any) => f.name === D.DERIVATIVE_NAMES.preview480)!.localPath, 'p480');
    const p720 = await D.probeSource(files.find((f: any) => f.name === D.DERIVATIVE_NAMES.playback720)!.localPath, 'p720');
    assert(names.includes('poster.webp') && names.includes('preview_480p.mp4') && names.includes('playback_720p.mp4') && names.includes('master.m3u8') && names.includes('480p.m3u8') && names.includes('720p.m3u8') && names.some((n: string) => n.endsWith('.ts')), `2. ${s.id}: poster, 480p, 720p MP4 and HLS (master + variants + segments) generated`);
    assert(Math.max(p480.width, p480.height) <= 854 && p480.codec === 'h264' && p480.pixFmt === 'yuv420p' && p480.fps <= 30.5, `2.1 ${s.id}: preview is H.264/yuv420p, long edge ${Math.max(p480.width, p480.height)} <= 854, ${p480.fps}fps`);
    assert(Math.max(p720.width, p720.height) <= 1280 && p720.codec === 'h264' && p720.pixFmt === 'yuv420p', `2.2 ${s.id}: playback MP4 fallback is H.264/yuv420p long edge ${Math.max(p720.width, p720.height)} <= 1280`);
    assert(Math.abs(p480.durationSec - probes[s.id].durationSec) < 0.6, `2.3 ${s.id}: duration preserved (${p480.durationSec.toFixed(2)}s vs ${probes[s.id].durationSec.toFixed(2)}s)`);
    assert(fs.existsSync(path.join(UPLOADS, s.id)) && fs.statSync(path.join(UPLOADS, s.id)).size === probes[s.id].sizeBytes, `2.4 ${s.id}: original untouched (non-destructive)`);
    const master = fs.readFileSync(files.find((f: any) => f.name === 'master.m3u8')!.localPath, 'utf8');
    assert(/480p\.m3u8/.test(master) && /720p\.m3u8/.test(master), `2.5 ${s.id}: HLS master advertises both 480p and 720p variants`);
    const drivingOut = path.join(path.dirname(files[0].localPath), D.DERIVATIVE_NAMES.driving);
    const driving = await D.ensureDrivingSource(path.join(UPLOADS, s.id), probes[s.id], drivingOut);
    assert(driving.reusedOriginal === probes[s.id].browserSafe, `2.6 ${s.id}: driving source ${driving.reusedOriginal ? 'reuses the original' : 'private H.264 copy created'}`);
    if (!driving.reusedOriginal) {
      const dp = await D.probeSource(driving.path, 'drv');
      assert(dp.browserSafe && dp.hasAudio === probes[s.id].hasAudio, `2.7 ${s.id}: driving copy is browser-safe H.264/yuv420p ${dp.fps}fps and keeps audio=${dp.hasAudio}`);
    }
    inventory.push({ fileId: s.id, source: { codec: probes[s.id].codec, res: `${probes[s.id].width}x${probes[s.id].height}`, fps: probes[s.id].fps, bytes: probes[s.id].sizeBytes }, ...sizes, drivingCopy: !driving.reusedOriginal });

    /* 4. Persistence: dry-run, apply with in-memory private store, no overwrite */
    const dry = await D.persistDerivatives(s.id, files, { apply: false });
    assert(dry.mode === 'dry-run' && dry.created === 0 && dry.planned.length === files.length && dry.planned.every((x: any) => /^derived\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(x.key)), `4.1 ${s.id}: dry-run plans ${dry.planned.length} objects under derived/ and writes nothing`);
    const mem = new Map<string, number>();
    const store = {
      async put(key: string, body: Buffer) {
        if (!mediaStorage.isDerivedKey(key)) throw new Error('outside derived/');
        if (mem.has(key)) return { status: 'exists' as const, bytes: 0 };
        mem.set(key, body.length);
        return { status: 'created' as const, bytes: body.length };
      }
    };
    const a1 = await D.persistDerivatives(s.id, files, { apply: true, store });
    const a2 = await D.persistDerivatives(s.id, files, { apply: true, store });
    assert(a1.created === files.length && a2.created === 0 && a2.existing === files.length, `4.2 ${s.id}: apply creates ${a1.created}, re-run is idempotent (existing=${a2.existing}, no overwrite)`);
  }
  assert(mediaStorage.isDerivedKey('derived/a.mp4/preview_480p.mp4') && !mediaStorage.isDerivedKey('derived/../x/y') && !mediaStorage.isDerivedKey('media/orig.mp4') && !mediaStorage.isDerivedKey('derived/a/b/c'), '4.3 R2 helper refuses any key outside derived/<id>/<name> (originals can never be touched)');
  assert((await mediaStorage.putDerivedObject('derived/x.mp4/preview_480p.mp4', Buffer.from('x'), 'video/mp4')).status === 'skipped', '4.4 without R2 configured, writes are skipped (no local side effects)');
  assert(!/deleteObject|DeleteObjectCommand/i.test(fs.readFileSync('src/services/video/videoDerivatives.ts', 'utf8')), '4.5 derivative pipeline contains no delete operation');

  /* 5. HTTP: MP4 fallback, Range, HLS, poster through the REAL app */
  const serverMod: any = await import('../server.ts');
  const server = http.createServer(serverMod.app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as any).port;
  try {
    const id = 'vdtest_landscape_1080p60.mp4';
    const full = await get(port, `/api/media/stream/480p/${id}`);
    assert(full.status === 200 && /video\/mp4/.test(String(full.headers['content-type'])) && full.body.length > 10_000, `5.1 480p MP4 fallback served (200, ${full.body.length}B)`);
    assert(/bytes/.test(String(full.headers['accept-ranges'])), '5.2 Accept-Ranges: bytes advertised');
    const r1 = await get(port, `/api/media/stream/480p/${id}`, { Range: 'bytes=0-1023' });
    assert(r1.status === 206 && r1.body.length === 1024 && /^bytes 0-1023\/\d+$/.test(String(r1.headers['content-range'])), `5.3 Range bytes=0-1023 -> 206 with Content-Range (${r1.headers['content-range']})`);
    const r2 = await get(port, `/api/media/stream/480p/${id}`, { Range: `bytes=${full.body.length - 500}-` });
    assert(r2.status === 206 && r2.body.length === 500, `5.4 open-ended tail Range -> 206 (${r2.body.length}B)`);
    const r3 = await get(port, `/api/media/stream/720p/${id}`, { Range: 'bytes=100-199' });
    assert(r3.status === 206 && r3.body.length === 100, '5.5 720p MP4 supports Range');
    const hls = await get(port, `/api/media/hls/${id}/master.m3u8`);
    assert(hls.status === 200 && /mpegurl/i.test(String(hls.headers['content-type'])) && /#EXTM3U/.test(hls.body.toString()), '5.6 HLS master.m3u8 served with mpegurl MIME');
    const v720 = await get(port, `/api/media/hls/${id}/720p.m3u8`);
    const seg = /(v720_\d+\.ts)/.exec(v720.body.toString());
    assert(v720.status === 200 && !!seg, '5.7 720p variant playlist lists segments');
    const segRes = seg ? await get(port, `/api/media/hls/${id}/${seg[1]}`) : null;
    assert(!!segRes && segRes.status === 200 && segRes.body.length > 1000, '5.8 first 720p MPEG-TS segment served');
    const poster = await get(port, `/api/media/stream/poster/${id}`);
    assert(poster.status === 200 && /webp/.test(String(poster.headers['content-type'])), '5.9 poster.webp served');
    const priv = await get(port, `/api/media/hls/user_trimmed_video_1.mp4/master.m3u8`);
    assert(priv.status === 403 || priv.status === 404, `5.10 private/customer media is never exposed through HLS (got ${priv.status})`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }

  /* 6. Slow-network 480p vs stable-network 720p, preserved autoplay policy */
  const slow = M.getNetworkPlaybackProfile({ effectiveType: '2g', downlink: 0.3, saveData: false, deviceMemory: 8, hardwareConcurrency: 8 } as any);
  const stable = M.getNetworkPlaybackProfile({ effectiveType: '4g', downlink: 20, saveData: false, deviceMemory: 8, hardwareConcurrency: 8 } as any);
  const decSlow = M.evaluateAdaptiveQualityDecision({ mode: 'auto', currentTier: '720p', bufferedAheadSeconds: 8, stallCountInWindow: 0, currentStallMs: 0, cleanPlaySeconds: 10, network: slow, lastSwitchAtMs: 1, nowMs: 100000 });
  const decStable = M.evaluateAdaptiveQualityDecision({ mode: 'auto', currentTier: '480p', bufferedAheadSeconds: 8, stallCountInWindow: 0, currentStallMs: 0, cleanPlaySeconds: 10, network: stable, lastSwitchAtMs: 1, nowMs: 100000 });
  assert(decSlow.nextTier === '480p' && decSlow.switched, `6.1 slow network (2g) downgrades to 480p (${decSlow.reason})`);
  assert(decStable.nextTier === '720p' && decStable.switched, `6.2 stable network upgrades to 720p (${decStable.reason})`);
  const selSlow = M.selectMediaRendition({ previewUrl: '/p480', hdUrl: '/p720', network: slow, preferHd: true });
  const selStable = M.selectMediaRendition({ previewUrl: '/p480', hdUrl: '/p720', network: stable, preferHd: true });
  assert(selSlow.selectedUrl === '/p480' && selStable.selectedUrl === '/p720', '6.3 rendition selector: slow -> 480p preview, stable + HD request -> 720p');
  const resolved = M.resolveAdaptiveVideoSources({ sourceUrl: '/api/media/tpl_demo.mp4' });
  assert(resolved.stream480Url.includes('/stream/480p/') && resolved.hlsManifestUrl.endsWith('master.m3u8') && resolved.originalUrl === '/api/media/tpl_demo.mp4', '6.4 resolver keeps the original URL and adds additive 480p/720p/HLS URLs');

  /* 7. Hard-lock + safety statics */
  const home = fs.readFileSync('src/views/HomeView.tsx', 'utf8');
  assert(/autoPlay|autoplay/i.test(home) && /muted/.test(home) && /loop/.test(home) && !/singleActive|onlyOneActive/i.test(home), '7.1 Home multi-video autoplay/muted/loop code present and no single-active-preview logic');
  const trimmer = fs.readFileSync('src/services/video/videoTrimmer.ts', 'utf8');
  assert(/VIDEO_DERIVATIVES_R2_READ === 'true'/.test(trimmer) && /VIDEO_DERIVATIVES_R2_WRITE === 'true'/.test(trimmer), '7.2 R2 read/write-through are OFF by default (explicit Owner flags)');

  fs.mkdirSync('/tmp/vd', { recursive: true });
  fs.writeFileSync('/tmp/vd/inventory.json', JSON.stringify(inventory, null, 2));
  console.log('\nINVENTORY', JSON.stringify(inventory));
  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
