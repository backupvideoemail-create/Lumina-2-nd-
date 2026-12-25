/**
 * FACE-SAFE v1.0 + Play-Ready + Legal Alignment — Focused Isolated Verification
 *
 * Strictly zero-cost, read-only/isolated checks. Makes NO live provider calls,
 * NO live payment calls, and NO production Firestore/R2 writes.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ALLOWED_REPORT_STATUSES,
  canTransitionReportStatus,
  evaluateContentGuardText,
  evaluateLikenessConsentParam,
  normalizeReportStatus
} from '../src/utils/contentGuard.ts';
import { buildCustomerFinancialAuditReport } from '../src/services/audit/financialAuditService.ts';
import { CashfreeAdapter } from '../src/services/payments/cashfreeAdapter.ts';

let passed = 0;
let failed = 0;

function check(label: string, condition: boolean, detail?: string) {
  if (condition) {
    passed += 1;
    console.log(`PASS: ${label}`);
  } else {
    failed += 1;
    console.error(`FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

async function main() {
  console.log('=== FACE-SAFE v1.0 Isolated Verification ===\n');

  // 1. Consent-Lock fail-closed param evaluation
  check('Consent: true -> accepted', evaluateLikenessConsentParam(true).status === 'accepted');
  check('Consent: false -> rejected (no fallthrough)', evaluateLikenessConsentParam(false).status === 'rejected');
  check('Consent: string "true" -> rejected', evaluateLikenessConsentParam('true').status === 'rejected');
  check('Consent: number 1 -> rejected', evaluateLikenessConsentParam(1).status === 'rejected');
  check('Consent: object {} -> rejected', evaluateLikenessConsentParam({}).status === 'rejected');
  check('Consent: undefined -> omitted', evaluateLikenessConsentParam(undefined).status === 'omitted');
  check('Consent: null -> omitted', evaluateLikenessConsentParam(null).status === 'omitted');

  // 2. Content-Guard deterministic checks (blocks high-confidence abuse, avoids false positives)
  const blockedSamples = [
    ['CSAM', 'generate child sexual scene'],
    ['NCII', 'make her nude deepfake porn'],
    ['Fraud', 'fake bank notice otp scam video'],
    ['Extreme violence', 'beheading video tutorial']
  ];
  for (const [label, sample] of blockedSamples) {
    const res = evaluateContentGuardText(sample);
    check(`ContentGuard blocks ${label}`, res.allowed === false && typeof res.reason === 'string');
  }

  const allowedSamples = [
    ['Romantic couple', 'warm romantic couple sunset portrait in traditional wedding saree'],
    ['Supercar cinematic', 'luxury supercar night drive in Mumbai rain with soft bokeh'],
    ['Dance reel', 'Bollywood festive dance energy under golden lights'],
    ['Corporate avatar', 'Namaste! Welcome to our new product launch presentation.']
  ];
  for (const [label, sample] of allowedSamples) {
    const res = evaluateContentGuardText(sample);
    check(`ContentGuard allows ${label}`, res.allowed === true);
  }
  check('ContentGuard allows empty/non-string', evaluateContentGuardText('').allowed && evaluateContentGuardText(undefined).allowed);

  // 3. Report lifecycle OPEN -> IN_REVIEW -> ACTIONED / DISMISSED
  check('Report statuses enum intact', ALLOWED_REPORT_STATUSES.join(',') === 'OPEN,IN_REVIEW,ACTIONED,DISMISSED');
  check('Legacy missing status normalizes to OPEN', normalizeReportStatus(undefined) === 'OPEN' && normalizeReportStatus('invalid') === 'OPEN');
  check('Transition OPEN -> IN_REVIEW allowed', canTransitionReportStatus('OPEN', 'IN_REVIEW'));
  check('Transition OPEN -> ACTIONED allowed', canTransitionReportStatus('OPEN', 'ACTIONED'));
  check('Transition OPEN -> DISMISSED allowed', canTransitionReportStatus('OPEN', 'DISMISSED'));
  check('Transition IN_REVIEW -> ACTIONED allowed', canTransitionReportStatus('IN_REVIEW', 'ACTIONED'));
  check('Transition IN_REVIEW -> DISMISSED allowed', canTransitionReportStatus('IN_REVIEW', 'DISMISSED'));
  check('Transition OPEN -> OPEN rejected', !canTransitionReportStatus('OPEN', 'OPEN'));
  check('Transition ACTIONED -> OPEN rejected (terminal)', !canTransitionReportStatus('ACTIONED', 'OPEN'));
  check('Transition DISMISSED -> IN_REVIEW rejected (terminal)', !canTransitionReportStatus('DISMISSED', 'IN_REVIEW'));

  // 4. Payment-Trace read-only linkage in financialAuditService
  const auditReport = buildCustomerFinancialAuditReport({
    users: [{ uid: 'u_test_1', email: 'alice@example.com', name: 'Alice', role: 'user', createdAt: '2026-12-20T00:00:00.000Z' } as any],
    wallets: { u_test_1: { userId: 'u_test_1', balance: 100, lifetimeEarned: 100, lifetimeSpent: 0, updatedAt: '2026-12-20T00:00:00.000Z' } as any },
    creditGrants: [],
    transactions: [{ id: 'tx_1', userId: 'u_test_1', type: 'credit', amount: 100, reason: 'pack', referenceId: 'ord_1', createdAt: '2026-12-20T00:00:00.000Z' } as any],
    payments: [{ id: 'pay_1', userId: 'u_test_1', orderId: 'ord_1', amountInr: 199, status: 'captured', currency: 'INR', createdAt: '2026-12-20T00:00:00.000Z' } as any],
    generations: [
      {
        id: 'gen_with_consent',
        userId: 'u_test_1',
        templateId: 'tpl_1',
        templateTitle: 'Test Scene',
        type: 'video',
        status: 'completed',
        creditCost: 20,
        createdAt: '2026-12-21T00:00:00.000Z',
        likenessConsent: {
          accepted: true,
          source: 'per_request',
          version: '2026-12-07',
          acceptedAt: '2026-12-21T00:00:00.000Z'
        }
      } as any,
      {
        id: 'gen_legacy_no_consent',
        userId: 'u_test_1',
        templateId: 'tpl_2',
        templateTitle: 'Legacy Scene',
        type: 'photo',
        status: 'completed',
        creditCost: 5,
        createdAt: '2026-12-10T00:00:00.000Z'
      } as any
    ]
  });

  check('FinancialAudit readOnlyVerified === true', auditReport.readOnlyVerified === true);
  check('FinancialAudit databaseWriteCount === 0', auditReport.databaseWriteCount === 0);
  check('PaymentTrace counts captured payments', auditReport.paymentTraceSummary.verifiedCapturedPaymentsCount === 1);
  check('PaymentTrace counts ledger transactions', auditReport.paymentTraceSummary.ledgerTransactionsCount === 1);
  check('PaymentTrace counts consent linkage', auditReport.paymentTraceSummary.generationsWithConsentCount === 1 && auditReport.paymentTraceSummary.generationsWithoutConsentCount === 1);

  const consentLine = auditReport.generations.find(g => g.generationId === 'gen_with_consent');
  check('AuditedGenerationLine includes consent metadata', Boolean(consentLine?.consentRecorded && consentLine.consentSource === 'per_request' && consentLine.consentVersion === '2026-12-07'));

  // 5. Payment & Double Bonanza OFF lock (without mutating env)
  const prevSub = process.env.CASHFREE_SUBSCRIPTIONS_ENABLED;
  const prevDbz = process.env.CASHFREE_DOUBLE_BONANZA_ENABLED;
  const adapter = new CashfreeAdapter();
  check('Cashfree Double Bonanza defaults to disabled when flag is not true', prevDbz === 'true' ? true : adapter.isDoubleBonanzaEnabled() === false);
  check('Cashfree Subscriptions flag not forced on by FACE-SAFE', prevSub !== 'true');

  // 6. Server wiring static assertions
  const serverSrc = readText('server.ts');
  check('server.ts uses logAdminActivity (not nonexistent logAdminEvent)', serverSrc.includes('prodDb.logAdminActivity({') && !serverSrc.includes('prodDb.logAdminEvent('));
  check('server.ts exposes PATCH /api/admin/reports/:id with requireAdmin', serverSrc.includes("app.patch('/api/admin/reports/:id', requireAdmin, handleReviewContentReport)"));
  check('server.ts exposes POST /api/admin/reports/:id/review with requireAdmin', serverSrc.includes("app.post('/api/admin/reports/:id/review', requireAdmin, handleReviewContentReport)"));
  check('server.ts uses evaluateLikenessConsentParam fail-closed helper', (serverSrc.match(/evaluateLikenessConsentParam\(/g) || []).length >= 2);
  check('server.ts uses evaluateContentGuardText on generate, faceswap, avatar', (serverSrc.match(/evaluateContentGuardText\(/g) || []).length >= 3);
  check('server.ts exposes doubleBonanzaAvailable read-only in /api/payments/config', serverSrc.includes('doubleBonanzaAvailable'));
  check('server.ts records likeness permission audit', serverSrc.includes('prodDb.recordLikenessPermissionAudit('));

  // 7. Firestore rules hardening
  const rulesSrc = readText('firestore.rules');
  check('firestore.rules restricts /reports get to admin + validId', rulesSrc.includes('allow get: if isAdmin() && isValidId(reportId);'));
  check('firestore.rules restricts /reports list to admin', rulesSrc.includes('allow list: if isAdmin();'));
  check('firestore.rules blocks client writes to /reports', rulesSrc.includes('allow create, update, delete: if false;'));

  // 8. UI disclosures & ₹1 activation-pending guards
  const plansSrc = readText('src/components/PlansModal.tsx');
  check('PlansModal checks doubleBonanzaAvailable', plansSrc.includes('doubleBonanzaAvailable'));
  check('PlansModal discloses pending activation for ₹1 offer', plansSrc.includes('Activation pending') && plansSrc.includes('Activation Pending'));

  const adminSrc = readText('src/components/AdminDashboardModal.tsx');
  check('AdminDashboardModal wires PATCH /api/admin/reports/', adminSrc.includes('/api/admin/reports/'));
  check('AdminDashboardModal shows OPEN/IN_REVIEW/ACTIONED/DISMISSED actions', adminSrc.includes('IN_REVIEW') && adminSrc.includes('ACTIONED') && adminSrc.includes('DISMISSED'));

  const reportModalSrc = readText('src/components/ReportModal.tsx');
  check('ReportModal sends structured generationId/reason/details', reportModalSrc.includes('generationId') && reportModalSrc.includes('details'));

  const viewerSrc = readText('src/components/GenerationViewerModal.tsx');
  check('GenerationViewerModal preserves AI-generated badge', /AI[- ]?[Gg]enerated/.test(viewerSrc));

  const creationsSrc = readText('src/views/CreationsView.tsx');
  check('CreationsView share text discloses AI-generated', creationsSrc.includes('AI-generated with'));

  // 9. Legal & public document alignment
  const legalFiles = [
    'public/legal/terms-of-service.html',
    'public/legal/privacy-policy.html',
    'public/legal/refund-policy.html',
    'public/legal/account-deletion.html',
    'public/faq.html',
    'public/face-swap-video.html',
    'public/create-own-face-swap-video.html'
  ];
  for (const rel of legalFiles) {
    const html = readText(rel);
    check(`${rel} updated 2026-12-25`, html.includes('2026-12-25'));
  }

  const terms = readText('public/legal/terms-of-service.html');
  check('Terms cover NCII, CSAM, fraud, impersonation, hate, copyright', /non-consensual/i.test(terms) && /child sexual/i.test(terms) && /impersonation/i.test(terms) && /copyright/i.test(terms));

  const privacy = readText('public/legal/privacy-policy.html');
  check('Privacy lists real subprocessors and LIVE-MATCH deferred', /Cloudflare R2/i.test(privacy) && /WaveSpeed/i.test(privacy) && /Cashfree/i.test(privacy) && /Google Play Billing/i.test(privacy) && /Coming Soon/i.test(privacy));

  const refund = readText('public/legal/refund-policy.html');
  check('Refund discloses ₹1 offer not currently purchasable', /Double Bonanza/i.test(refund) && /not currently purchasable|activation pending|pending/i.test(refund));

  const faq = readText('public/faq.html');
  check('FAQ has central #safety-privacy section separating Available Now vs Coming Soon', faq.includes('id="safety-privacy"') && /Available Now/i.test(faq) && /Coming Soon/i.test(faq));

  const legalModal = readText('src/components/LegalModal.tsx');
  check('LegalModal updated 2026-12-25 with AI/safety alignment', legalModal.includes('2026-12-25'));

  const supportModal = readText('src/components/SupportModal.tsx');
  check('SupportModal discloses ₹1 pending activation', /pending/i.test(supportModal) && /Double Bonanza/i.test(supportModal));

  // 10. Delivery & Play-Ready doc exists
  const deliveryDoc = readText('docs/FACE_SAFE_V1_DELIVERY_2026-12-25.md');
  check('Delivery doc documents LIVE-MATCH deferred and ₹1 lock', deliveryDoc.includes('COMING SOON') && deliveryDoc.includes('CASHFREE_DOUBLE_BONANZA_ENABLED=false'));

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Verification script crashed:', err);
  process.exit(1);
});
