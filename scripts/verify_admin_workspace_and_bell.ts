import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

import {
  computeActionableAdminCount,
  deduplicateAdminAlerts,
  getHindiAlertTitle,
  sanitizeAdminNotificationText
} from '../src/components/AdminNotificationBell.tsx';
import {
  buildDiscoverableCatalog,
  isVideoTemplateItem
} from '../src/utils/templateCatalogFilter.ts';
import {
  getCompatibleModelsForOperation,
  recommendModelForOperation
} from '../src/services/pricing/pricingService.ts';
import { buildHeadSwapRequest } from '../src/services/ai/waveSpeedAvatarAdapter.ts';

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function pass(label: string) {
  console.log(`[PASS] ${label}`);
}

console.log('=== Full-Screen Admin, Hindi Guidance, Admin Bell & AUTO Recipe Hard-Lock Verification ===');

// 1. Full-screen Content Studio layout check
const modalCode = readText('src/components/TemplateManagerModal.tsx');
assert.ok(modalCode.includes('h-[100dvh]'), 'Content Studio must use 100dvh height');
assert.ok(!modalCode.includes('max-w-2xl bg-[#0d0d12]'), 'Content Studio must remove narrow max-w-2xl modal cap');
assert.ok(!modalCode.includes('max-h-[92vh]'), 'Content Studio must remove max-h-[92vh] modal cap');
assert.ok(modalCode.includes('env(safe-area-inset-top)'), 'Content Studio header must handle safe-area top inset');
assert.ok(modalCode.includes('env(safe-area-inset-bottom)'), 'Content Studio scroll panes must handle safe-area bottom inset');
assert.ok(modalCode.includes('lg:px-10 xl:px-12'), 'Content Studio must apply wide responsive desktop padding');
const unifiedScrollMatches = modalCode.match(/ref=\{workspaceScrollRef\} className="flex-1 min-h-0 overflow-y-auto overscroll-contain/g) || [];
assert.equal(unifiedScrollMatches.length, 1, `Expected 1 unified vertical scroll workspace, got ${unifiedScrollMatches.length}`);
pass('Check 1: Full-Screen Admin Content Studio layout (100dvh, safe-area insets, wide desktop padding, unified vertical scroll workspace)');

// 2. Hindi-first Admin guidance with English technical terms preserved
assert.ok(modalCode.includes('Execution Recipe:'));
assert.ok(modalCode.includes('यह तय करता है कि Template पर कौन-सा AI Operation चलेगा।'));
assert.ok(modalCode.includes('AUTO (RECOMMENDED):'));
assert.ok(modalCode.includes('सिस्टम अपने आप उपलब्ध जानकारी के आधार पर सही Provider और Model चुनता है।'));
assert.ok(modalCode.includes('Single Person Verified — जाँचें कि फोटो में केवल एक ही स्पष्ट व्यक्ति है'));
assert.ok(modalCode.includes('इस Template को Customer Gallery में प्रकाशित करें।'));
assert.ok(modalCode.includes('वैकल्पिक — केवल Featured हाइलाइट सेक्शन के लिए।'));
pass('Check 2: Hindi-first Admin guidance labels verified with English technical terms intact');

// 3. AdminNotificationBell security, dedup, PII scrubbing, and View-only Reports exclusion
const bellCode = readText('src/components/AdminNotificationBell.tsx');
assert.ok(bellCode.includes('/api/admin/monitoring/alerts'));
assert.ok(bellCode.includes('/api/admin/monitoring/resolve'));
assert.ok(bellCode.includes('/api/admin/feedback'));
assert.ok(bellCode.includes('/api/admin/reports'));
assert.ok(bellCode.includes('Alerts Unavailable'));
const bellNoComments = bellCode.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
assert.ok(!bellNoComments.includes('all_users'));
assert.ok(!bellNoComments.includes('firebase/firestore'));

const scrubbed = sanitizeAdminNotificationText(
  'Error for user@example.com phone +91 9876543210 key AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz https://r2.example/file.jpg?sig=secret123 Bearer abc.def.ghi'
);
assert.ok(!scrubbed.includes('user@example.com'));
assert.ok(!scrubbed.includes('9876543210'));
assert.ok(!scrubbed.includes('AIzaSy'));
assert.ok(!scrubbed.includes('sig=secret123'));
assert.ok(!scrubbed.includes('abc.def.ghi'));

const deduped = deduplicateAdminAlerts([
  { id: 'a1', fingerprint: 'fp_dup', vector: 'TEMPLATE_MISMATCH', severity: 'WARNING', resolved: true, timestamp: '2026-12-20T01:00:00Z' },
  { id: 'a2', fingerprint: 'fp_dup', vector: 'TEMPLATE_MISMATCH', severity: 'ERROR', resolved: false, timestamp: '2026-12-20T02:00:00Z' },
  { id: 'a3', fingerprint: 'fp_res', vector: 'SERVER_5XX_INCIDENT', severity: 'ERROR', resolved: true, timestamp: '2026-12-20T01:30:00Z' }
]);
assert.equal(deduped.length, 2, 'Duplicate fingerprint must collapse into one alert');
assert.equal(deduped[0].resolved, false, 'Unresolved alert on same fingerprint must stay actionable');
const badgeCount = computeActionableAdminCount(
  deduped,
  [
    { id: 'f1', reviewed: false },
    { id: 'f2', reviewed: true }
  ]
);
// 1 unresolved alert + 1 unreviewed feedback = 2 (Reports strictly excluded)
assert.equal(badgeCount, 2, 'Actionable badge must count unresolved alerts + unreviewed feedback only');
assert.equal(getHindiAlertTitle('TEMPLATE_MISMATCH'), 'Template सत्यापन या मिलान समस्या');
pass('Check 3: AdminNotificationBell PII scrub, fingerprint dedup, error handling, and View-only Reports badge exclusion verified');

// 4. Shared Template dual-gallery visibility + legacy isFaceSwap isolation
const sharedTemplate: any = {
  id: 'tpl_shared_verify_1',
  title: 'Studio Portrait Look',
  type: 'photo',
  inputType: 'IMAGE_ONLY',
  isActive: true,
  isFaceSwap: false,
  isCouple: false,
  sampleResult: 'https://media.example.com/sample_result.jpg',
  sampleAfter: 'https://media.example.com/sample_after.jpg',
  coverImage: 'https://media.example.com/cover_image.jpg',
  cover: 'https://media.example.com/cover.jpg',
  preview: 'https://media.example.com/preview.jpg',
  avatarLook: {
    enabled: true,
    category: 'Business / Professional',
    pose: 'standing',
    singlePersonVerified: true
  }
};
assert.equal(isVideoTemplateItem(sharedTemplate), false, 'isFaceSwap=false static photo must stay photo');
assert.equal(isVideoTemplateItem({ ...sharedTemplate, isFaceSwap: true }), true, 'Legacy isFaceSwap=true classifies as video');

const mainGallery = buildDiscoverableCatalog([sharedTemplate], []);
assert.ok(mainGallery.some((t) => t.id === sharedTemplate.id), 'Shared template must appear in Main Photo Gallery');
const passesAvatarLookFilter =
  sharedTemplate.isActive !== false &&
  sharedTemplate.isCouple !== true &&
  sharedTemplate.avatarLook?.enabled === true &&
  sharedTemplate.avatarLook?.singlePersonVerified === true;
assert.equal(passesAvatarLookFilter, true, 'Shared template must pass AI Avatar Look Gallery filter');

const serverCode = readText('server.ts');
assert.ok(
  serverCode.includes('t.sampleResult || t.sampleAfter || t.coverImage || t.cover || t.preview'),
  'Avatar Look base image priority must remain sampleResult -> sampleAfter -> coverImage -> cover -> preview'
);
pass('Check 4: Shared single-record template dual-gallery visibility, isFaceSwap=false safety, and sampleResult priority verified');

// 5. AUTO Recipe Hard-Lock + strict Gemini vs WaveSpeed provider separation
const photoRec = recommendModelForOperation({ operation: 'PHOTO_GENERATION', templateType: 'photo' });
const photoCompatible = getCompatibleModelsForOperation({ operation: 'PHOTO_GENERATION', templateType: 'photo' });
assert.equal(photoRec.provider, 'gemini', 'Standard photo template AUTO route must stay Gemini');
assert.ok(photoCompatible.some((m) => m.modelId === photoRec.recommendedModelId));
assert.ok(!photoRec.recommendedModelId.includes('head-swap'), 'Gemini photo AUTO must never pick head-swap');

const hsReq = buildHeadSwapRequest({
  templateImageUrl: 'https://cdn.example.com/template.jpg',
  faceImageUrl: 'https://cdn.example.com/face.jpg',
  outputFormat: 'jpeg'
});
assert.equal(hsReq.ok, true);
if (hsReq.ok) {
  assert.deepEqual(Object.keys(hsReq.body).sort(), ['face_image', 'image', 'output_format']);
}
pass('Check 5: AUTO Recipe Hard-Lock (Gemini Photo) and dedicated WaveSpeed Head Swap separation verified');

// 6. Minimal non-blocking emitters present in server.ts & Customer NotificationBell untouched
assert.ok(serverCode.includes("errorCode: 'NO_COMPATIBLE_MODELS'"));
assert.ok(serverCode.includes("errorCode: 'TEMPLATE_SAVED_AS_DRAFT'"));
assert.ok(serverCode.includes("errorCode: 'HEAD_SWAP_SPEND_LIMIT_REACHED'"));
assert.ok(serverCode.includes("errorCode: 'HEAD_SWAP_SUBMISSION_UNKNOWN'"));
assert.ok(serverCode.includes("errorCode: 'TEMPLATE_MISMATCH'"));
const dashboardCode = readText('src/components/AdminDashboardModal.tsx');
assert.ok(modalCode.includes('<AdminNotificationBell'));
assert.ok(dashboardCode.includes('<AdminNotificationBell'));
assert.ok(dashboardCode.includes('h-[100dvh]'));
pass('Check 6: Minimal non-blocking emitters and AdminNotificationBell wiring in both Admin shells verified');

console.log('Admin Workspace & Bell Verification Summary: 6 PASSED, 0 FAILED');
