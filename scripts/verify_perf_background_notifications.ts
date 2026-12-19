import fs from 'fs';
import path from 'path';
import { PreviewLoadScheduler } from '../src/services/media/previewLoadScheduler';
import { getNetworkPlaybackProfile, resolveAdaptiveVideoSources } from '../src/services/media/mediaPlaybackManager';
import { createBackgroundJobAdvancer } from '../src/services/jobs/backgroundJobAdvancer';
import { buildGenerationNotificationCopy } from '../src/services/notifications/notificationService';

let passed = 0;
let failed = 0;
function assert(condition: boolean, message: string, detail?: string) {
  if (condition) {
    console.log(`[PASS] ${message}`);
    passed++;
  } else {
    console.error(`[FAIL] ${message}${detail ? ` — ${detail}` : ''}`);
    failed++;
  }
}
const read = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf8');

async function main() {
  console.log('\n=== Performance / background jobs / notifications verification ===\n');

  // ---- 1. Preview load scheduler: caps simultaneous downloads, never starves, newest first ----
  const sched = new PreviewLoadScheduler(3, 50);
  const granted: string[] = [];
  ['a', 'b', 'c', 'd', 'e'].forEach((id) => sched.request(id, () => granted.push(id)));
  assert(granted.join('') === 'abc', 'Scheduler grants only 3 simultaneous loads', granted.join(','));
  assert(sched.getStats().waiting === 2, 'Two cards wait for a free slot');
  sched.release('a');
  assert(granted[3] === 'e', 'Most recently visible card loads next (LIFO)', granted.join(','));
  sched.release('b');
  sched.release('c');
  sched.release('e');
  assert(granted.includes('d') && sched.getStats().waiting === 0, 'Every waiting card is eventually served');
  const cancel = sched.request('z', () => granted.push('z'));
  cancel();
  assert(sched.getStats().active <= 1, 'Cancel releases a held slot');
  const timeoutSched = new PreviewLoadScheduler(1, 30);
  const tGranted: string[] = [];
  timeoutSched.request('x', () => tGranted.push('x'));
  timeoutSched.request('y', () => tGranted.push('y'));
  await new Promise((r) => setTimeout(r, 90));
  assert(tGranted.join('') === 'xy', 'A stalled card cannot starve the others (slot timeout)', tGranted.join(','));
  timeoutSched.release('x');
  timeoutSched.release('y');

  // ---- 2. iPhone / no Network Information API must not be treated as a fast 4g link ----
  const noApi = getNetworkPlaybackProfile({ hardwareConcurrency: 8, deviceMemory: 8 });
  assert(noApi.tier !== 'high', 'No network signal (iPhone Safari) never selects the high tier', noApi.tier);
  assert(noApi.maxPreload === 'metadata', 'No network signal keeps preload=metadata');
  const realFast = getNetworkPlaybackProfile({ saveData: false, effectiveType: '4g', downlink: 12, deviceMemory: 8, hardwareConcurrency: 8 });
  assert(realFast.tier === 'high', 'A measured fast 4g link still selects the high tier');
  const slow = getNetworkPlaybackProfile({ saveData: true, effectiveType: '3g', downlink: 0.9 });
  assert(slow.tier === 'conserve' && slow.allowAutoPlay === true, 'Slow network conserves data but keeps autoplay allowed');

  // ---- 3. Cards can derive the small 480p rendition for public catalog videos only ----
  const pub = resolveAdaptiveVideoSources({ sourceUrl: '/api/media/fsv_template_demo.mp4' });
  assert(pub.isPublicStreamingEligible && pub.stream480Url === '/api/media/stream/480p/fsv_template_demo.mp4', '480p URL derived for public catalog video');
  const priv = resolveAdaptiveVideoSources({ sourceUrl: '/api/media/private_customer_abc.mp4' });
  assert(!priv.isPublicStreamingEligible, 'Private customer media is never routed to public renditions');

  // ---- 4. Background advancer: advances candidates, bounded concurrency, no overlap, isolates errors ----
  let inFlight = 0;
  let maxInFlight = 0;
  const advancedIds: string[] = [];
  const adv = createBackgroundJobAdvancer({
    listCandidateIds: async () => ['g1', 'g2', 'g3', 'g4', 'g5', 'g6'],
    advance: async (id) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      if (id === 'g3') throw new Error('provider hiccup');
      advancedIds.push(id);
    },
    concurrency: 2
  });
  const first = adv.tickOnce();
  const overlapping = await adv.tickOnce();
  const result = await first;
  assert(overlapping.skipped === true, 'Overlapping ticks are skipped (no double polling)');
  assert(result.scanned === 6 && result.advanced === 5 && result.errors === 1, 'One failing job does not stop the others', JSON.stringify(result));
  assert(maxInFlight <= 2, 'Concurrency limit respected', String(maxInFlight));
  adv.start(2000);
  assert(adv.isRunning(), 'Advancer can start');
  adv.stop();
  assert(!adv.isRunning(), 'Advancer can stop');

  // ---- 5. Notification copy is customer-safe and only for terminal states ----
  const ok = buildGenerationNotificationCopy({ status: 'completed', templateTitle: 'Trending Dance Stage', creditCost: 45 });
  assert(!!ok && ok.kind === 'generation_completed' && /ready in My Creations/.test(ok.body), 'Completed copy is correct');
  const bad = buildGenerationNotificationCopy({ status: 'failed', templateTitle: 'X', creditCost: 45 });
  assert(!!bad && bad.kind === 'generation_failed' && !/wavespeed|higgsfield|gemini|model|provider/i.test(bad.body), 'Failed copy hides provider/model internals');
  assert(!!bad && !/refunded/i.test(bad.body), 'Failed copy never claims a refund that may not have completed yet');
  assert(buildGenerationNotificationCopy({ status: 'processing' }) === null, 'No notification for non-terminal states');
  const long = buildGenerationNotificationCopy({ status: 'completed', templateTitle: 'A'.repeat(300) });
  assert(!!long && long.body.length < 120, 'Very long titles are truncated');

  // ---- 6. Source-level safety locks (regression) ----
  const card = read('src/components/TemplateCard.tsx');
  assert(/autoPlay\s*\n\s*loop\s*\n\s*muted\s*\n\s*playsInline/.test(card), 'Template card videos still autoPlay + loop + muted + playsInline');
  const sw = read('public/sw.js');
  assert(/addEventListener\('push'/.test(sw) && /addEventListener\('notificationclick'/.test(sw), 'Service worker handles push and notification clicks');
  assert(/ABSOLUTE NETWORK-ONLY: All \/api\/ routes/.test(sw), 'Service worker still never caches /api/ routes');
  const server = read('server.ts');
  assert(/timingSafeEqual/.test(server) && /x-cron-secret/.test(server), 'Internal advance-jobs endpoint is secret-protected');
  assert(/app\.post\('\/api\/admin\/notifications\/broadcast', requireAdmin/.test(server), 'Broadcast endpoint is admin-only');
  assert(/isTestRuntime/.test(server), 'Background timers are disabled in test runs');
  const home = read('src/views/HomeView.tsx');
  assert(/<NotificationBell \/>/.test(home), 'Bell is placed in the Home header');
  assert(/heroVideoRef/.test(home) && /autoPlay=\{networkProfile\.allowAutoPlay\}/.test(home), 'Home hero autoplay logic untouched');

  console.log(`\nPassed: ${passed}  Failed: ${failed}`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
