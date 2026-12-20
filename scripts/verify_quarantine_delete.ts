/**
 * Focused isolated regression test for Permanent Delete Quarantined Templates.
 * Zero paid API calls. Zero production Firestore writes. Zero R2 calls.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';

import { prodDb, adminFirestoreDb } from '../src/services/db/database.ts';
import type { Template } from '../src/types/index.ts';

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`PASS ${passed}: ${name}`);
}

const TARGET_QUARANTINED_ID = 'tpl_1796797592691_a5c343';
const OTHER_QUARANTINED_ID = 'tpl_other_quarantined_keep';
const VALID_NORMAL_ID = 'tpl_valid_normal_keep';
const SHARED_R2_URL = 'https://cdn.example.com/shared/action-couple-asset.jpg';

const TARGET_QUARANTINED_DOC = {
  id: TARGET_QUARANTINED_ID,
  title: 'Action Couple – Hero & Partner',
  type: 'photo',
  category: 'Couple',
  isCouple: true,
  isActive: true,
  cover: '',
  preview: SHARED_R2_URL
};

const OTHER_QUARANTINED_DOC = {
  id: OTHER_QUARANTINED_ID,
  title: 'Broken Other Template',
  type: 'photo',
  category: 'Portrait',
  isActive: true,
  cover: ''
};

const VALID_NORMAL_TEMPLATE: Template = {
  id: VALID_NORMAL_ID,
  title: 'Valid Normal Template',
  type: 'photo',
  mediaType: 'image',
  category: 'Portrait',
  isActive: true,
  engine: 'AI_GENERATION',
  provider: 'gemini',
  adapter: 'geminiAdapter',
  model: 'gemini-3.1-flash-image',
  workflow: 'PHOTO_GENERATION',
  aspectRatio: '9:16',
  creditCost: 20,
  description: 'Valid template that must remain completely untouched',
  cover: SHARED_R2_URL,
  preview: SHARED_R2_URL,
  sampleResult: SHARED_R2_URL,
  referenceImageUrl: SHARED_R2_URL,
  requiredInputs: [
    { id: 'source_photo', slotId: 'source_photo', role: 'source_photo', label: 'Your Photo', type: 'image', isRequired: true }
  ],
  sortOrder: 1,
  isFeatured: false,
  likesCount: 0,
  tags: ['Portrait']
};

async function main() {
  assert.ok(adminFirestoreDb, 'Isolated mock Firestore must be available');

  // Seed isolated Firestore docs
  await adminFirestoreDb.collection('templates').doc(TARGET_QUARANTINED_ID).set(TARGET_QUARANTINED_DOC);
  await adminFirestoreDb.collection('templates').doc(OTHER_QUARANTINED_ID).set(OTHER_QUARANTINED_DOC);
  await adminFirestoreDb.collection('templates').doc(VALID_NORMAL_ID).set(VALID_NORMAL_TEMPLATE);
  await adminFirestoreDb.collection('config').doc('deleted_template_ids').set({
    ids: [],
    updatedAt: new Date().toISOString()
  });

  // Seed in-memory catalog + quarantined list to mimic server runtime state
  (prodDb as any).db.templates = [VALID_NORMAL_TEMPLATE];
  (prodDb as any).db.deletedTemplateIds = [];
  (prodDb as any).quarantinedTemplates = [
    {
      template: TARGET_QUARANTINED_DOC,
      reason: 'Missing valid cover image URL.',
      quarantinedAt: '2026-12-20T04:00:00.000Z'
    },
    {
      template: OTHER_QUARANTINED_DOC,
      reason: 'Missing valid cover image URL.',
      quarantinedAt: '2026-12-20T04:01:00.000Z'
    }
  ];

  // Track that no unexpected fetch/R2 delete call happens during deleteTemplate
  const originalFetch = globalThis.fetch;
  const externalCalls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    externalCalls.push(`${init?.method || 'GET'} ${url}`);
    throw new Error(`Unexpected external call during deleteTemplate: ${url}`);
  }) as typeof fetch;

  try {
    await test('deleteTemplate removes only selected quarantined template from Firestore and memory', async () => {
      assert.equal(prodDb.getQuarantinedTemplatesCount(), 2);

      const deleted = await prodDb.deleteTemplate(TARGET_QUARANTINED_ID);
      assert.equal(deleted, true);

      // Firestore doc deleted
      const targetSnap = await adminFirestoreDb.collection('templates').doc(TARGET_QUARANTINED_ID).get();
      assert.equal(targetSnap.exists, false);

      // Tombstone persisted and verified
      const tombSnap = await adminFirestoreDb.collection('config').doc('deleted_template_ids').get();
      assert.equal(tombSnap.exists, true);
      const ids: string[] = tombSnap.data()?.ids || [];
      assert.ok(ids.includes(TARGET_QUARANTINED_ID), 'Deleted ID must be recorded in config/deleted_template_ids');
      assert.ok(!ids.includes(OTHER_QUARANTINED_ID), 'Other quarantined template must not be tombstoned');
      assert.ok(!ids.includes(VALID_NORMAL_ID), 'Valid normal template must not be tombstoned');

      // In-memory quarantined list & count updated
      const remainingQuarantined = prodDb.getQuarantinedTemplates();
      assert.equal(remainingQuarantined.length, 1);
      assert.equal(prodDb.getQuarantinedTemplatesCount(), 1);
      assert.equal(remainingQuarantined[0]?.template?.id, OTHER_QUARANTINED_ID);
    });

    await test('normal template and other quarantined record remain untouched; zero R2/external calls made', async () => {
      const otherSnap = await adminFirestoreDb.collection('templates').doc(OTHER_QUARANTINED_ID).get();
      assert.equal(otherSnap.exists, true);

      const validSnap = await adminFirestoreDb.collection('templates').doc(VALID_NORMAL_ID).get();
      assert.equal(validSnap.exists, true);
      assert.equal(validSnap.data()?.preview, SHARED_R2_URL);

      assert.ok(
        prodDb.getAllTemplatesAdmin().some((t) => t.id === VALID_NORMAL_ID),
        'Normal template must remain in admin catalog'
      );
      assert.equal(externalCalls.length, 0, 'deleteTemplate must not call R2 or external services');
    });

    await test('tombstoned ID is filtered by quarantine getters and does not reappear after catalog refresh', async () => {
      // Simulate stale in-memory entry with tombstoned ID
      (prodDb as any).quarantinedTemplates.push({
        template: TARGET_QUARANTINED_DOC,
        reason: 'Stale duplicate entry',
        quarantinedAt: '2026-12-20T04:05:00.000Z'
      });
      assert.equal(
        prodDb.getQuarantinedTemplates().some((q) => q.template?.id === TARGET_QUARANTINED_ID),
        false,
        'Tombstoned ID must be hidden by getQuarantinedTemplates()'
      );
      assert.equal(prodDb.getQuarantinedTemplatesCount(), 1);

      // Even if a stale Firestore doc somehow reappeared alongside the tombstone, refresh skips it
      await adminFirestoreDb.collection('templates').doc(TARGET_QUARANTINED_ID).set(TARGET_QUARANTINED_DOC);
      await prodDb.refreshCatalogFromFirestore();
      assert.equal(
        prodDb.getQuarantinedTemplates().some((q) => q.template?.id === TARGET_QUARANTINED_ID),
        false,
        'Tombstoned quarantined template must not reappear after refreshCatalogFromFirestore()'
      );
      assert.equal(
        prodDb.getAllTemplatesAdmin().some((t) => t.id === TARGET_QUARANTINED_ID),
        false,
        'Tombstoned template must not reappear in active catalog after refresh'
      );
    });

    await test('server.ts and TemplateManagerModal.tsx wire Delete Permanently through existing endpoint and confirm dialog', () => {
      const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
      assert.ok(
        serverSrc.includes('Quarantined template ID "${targetId}" deleted permanently (tombstoned; R2 media preserved).'),
        'server.ts must log quarantined template deletion clearly in Admin activity log'
      );
      assert.ok(
        serverSrc.includes('quarantinedCount: prodDb.getQuarantinedTemplatesCount()'),
        'DELETE /api/admin/templates/:id must return updated quarantinedCount'
      );

      const modalSrc = fs.readFileSync(path.resolve('src/components/TemplateManagerModal.tsx'), 'utf8');
      assert.ok(modalSrc.includes('Delete Permanently'), 'Quarantine card must render Delete Permanently button');
      assert.ok(modalSrc.includes('isQuarantined: true'), 'Button must open existing delete confirmation with isQuarantined: true');
      assert.ok(
        modalSrc.includes('Shared R2 media files will NOT be deleted.'),
        'Confirmation modal must inform admin that shared R2 media is preserved'
      );
      assert.ok(
        modalSrc.includes('refreshes.push(fetchQuarantinedTemplates());'),
        'Confirmed deletion must refresh quarantined list and counts'
      );
    });

    console.log(`\nALL ${passed}/${passed} QUARANTINE DELETE REGRESSION TESTS PASSED.`);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

main().catch((err) => {
  console.error('QUARANTINE DELETE TEST FAILED:', err);
  process.exit(1);
});
