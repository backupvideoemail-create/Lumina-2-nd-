import fs from 'fs';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import { Readable } from 'stream';
import {
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand
} from '@aws-sdk/client-s3';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';
const prevWaveSpeedKey = process.env.WAVESPEED_API_KEY;
process.env.WAVESPEED_API_KEY = 'ws_test_dummy_key_for_isolated_mock';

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

class SimulatedR2Client {
  public objects = new Map<string, { body: Buffer; contentType?: string }>();
  public deleteCalls: string[] = [];
  public headCalls: string[] = [];
  public failDeleteForKeyPrefix: string | null = null;
  public phantomHeadForKeyPrefix: string | null = null;

  public async send(command: any): Promise<any> {
    if (command instanceof PutObjectCommand) {
      const key = String(command.input.Key || '');
      const body = Buffer.isBuffer(command.input.Body)
        ? command.input.Body
        : command.input.Body instanceof Uint8Array
          ? Buffer.from(command.input.Body)
          : Buffer.from(String(command.input.Body || ''));
      this.objects.set(key, { body, contentType: command.input.ContentType });
      return { ETag: `"${crypto.createHash('md5').update(body).digest('hex')}"` };
    }

    if (command instanceof HeadObjectCommand) {
      const key = String(command.input.Key || '');
      this.headCalls.push(key);
      if (this.phantomHeadForKeyPrefix && key.includes(this.phantomHeadForKeyPrefix)) {
        return { ContentLength: 128, ContentType: 'image/png' };
      }
      const entry = this.objects.get(key);
      if (!entry) {
        const err: any = new Error('NotFound');
        err.name = 'NotFound';
        err.$metadata = { httpStatusCode: 404 };
        throw err;
      }
      return { ContentLength: entry.body.length, ContentType: entry.contentType || 'application/octet-stream' };
    }

    if (command instanceof GetObjectCommand) {
      const key = String(command.input.Key || '');
      const entry = this.objects.get(key);
      if (!entry) {
        const err: any = new Error('NoSuchKey');
        err.name = 'NoSuchKey';
        err.$metadata = { httpStatusCode: 404 };
        throw err;
      }
      return {
        ContentLength: entry.body.length,
        ContentType: entry.contentType || 'application/octet-stream',
        Body: Readable.from([entry.body])
      };
    }

    if (command instanceof DeleteObjectCommand) {
      const key = String(command.input.Key || '');
      this.deleteCalls.push(key);
      if (this.failDeleteForKeyPrefix && key.includes(this.failDeleteForKeyPrefix)) {
        const err: any = new Error('Simulated R2 503 ServiceUnavailable during DeleteObject');
        err.$metadata = { httpStatusCode: 503 };
        throw err;
      }
      this.objects.delete(key);
      return {};
    }

    return {};
  }
}

// Valid minimal 1x1 PNG buffer (passes magic-byte detection)
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const SAMPLE_PNG_BUF = Buffer.from(SAMPLE_PNG_BASE64, 'base64');

async function main() {
  console.log('=== ACCOUNT DELETION CASCADE & RETENTION REGRESSION SUITE ===');

  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { mediaStorage } = await import('../src/services/storage/mediaStorage.ts');
  const { app, __setServerTestDeps } = await import('../server.ts');

  const fsMock = new InMemoryFirestoreMock();
  const mockR2 = new SimulatedR2Client();
  const createdTempFiles = new Set<string>();
  const dbPath = path.resolve(process.cwd(), '.data', `verify_deletion_${Date.now()}.json`);

  const testDb = new ProductionDatabase(dbPath, { firestoreOverride: fsMock, persistToDisk: false });
  await testDb.readyPromise;

  mediaStorage.setFirestoreOverrideForTest(fsMock);
  mediaStorage.setS3ClientForTest(mockR2 as any, 'test-lumina-bucket');

  let mockWaveSpeedResponse: Record<string, any> | null = null;
  const MINIMAL_MP4_BUF = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex');
  __setServerTestDeps({
    db: testDb,
    resetRateLimits: true,
    waveSpeedDnsLookup: async () => [{ address: '93.184.216.34' }],
    waveSpeedFetchImpl: async (url: string) => {
      if (url.endsWith('.mp4')) {
        return new Response(MINIMAL_MP4_BUF, {
          status: 200,
          headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(MINIMAL_MP4_BUF.length) }
        });
      }
      if (mockWaveSpeedResponse) {
        return new Response(JSON.stringify(mockWaveSpeedResponse), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify({ code: 200, data: { status: 'processing', outputs: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const savePrivateTestMedia = async (ownerUserId: string, prefix: string) => {
    const meta = await mediaStorage.saveMedia(SAMPLE_PNG_BUF, prefix, `${prefix}.png`, ownerUserId, false);
    createdTempFiles.add(meta.fileId);
    return meta;
  };

  try {
    // ------------------------------------------------------------------
    // TEST 1: Cold-start paginated media discovery + R2 HeadObject 404 verify + complete wipe
    // ------------------------------------------------------------------
    console.log('\n--- TEST 1: Cold-start Firestore Media Discovery + R2 HeadObject Verify ---');
    const sess1 = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_del_test_1',
      email: 'del1@example.com',
      name: 'Deletion User One'
    });
    const uid1 = sess1.user.id;
    const savedFiles1 = [];
    for (let i = 0; i < 4; i++) {
      savedFiles1.push(await savePrivateTestMedia(uid1, `del1_item_${i}`));
    }
    await testDb.addGenerationAsync({
      id: `gen_del1_${Date.now()}`,
      userId: uid1,
      templateId: 'tpl_1',
      templateTitle: 'Settled Photo',
      templateType: 'photo',
      aspectRatio: '9:16',
      status: 'completed',
      inputMediaUrl: `/api/media/${savedFiles1[0].fileId}`,
      resultMediaUrl: `/api/media/${savedFiles1[1].fileId}`,
      creditCost: 10,
      engine: 'AI_GENERATION',
      model: 'gemini',
      workflow: 'txt2img',
      createdAt: new Date().toISOString(),
      isAiGenerated: true
    });
    const profDel1Ts = Date.now();
    const profDel1Id = `prof_del1_${profDel1Ts}`;
    const profDel1MismatchDocId = `prof_del1_legacy_doc_${profDel1Ts}`;
    await fsMock.collection('avatar_profiles').doc(profDel1Id).set({
      id: profDel1Id,
      userId: uid1,
      name: 'Test Avatar 1',
      photoFileId: savedFiles1[2].fileId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      consentStatus: 'accepted',
      consentVersion: 'v1'
    });
    // Also seed a document whose Firestore doc.id differs from data.id (reproduces the CI 1ms Date.now() skew root cause)
    await fsMock.collection('avatar_profiles').doc(profDel1MismatchDocId).set({
      id: `prof_del1_legacy_field_${profDel1Ts + 1}`,
      userId: uid1,
      name: 'Test Avatar Legacy Skew',
      photoFileId: savedFiles1[3].fileId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      consentStatus: 'accepted',
      consentVersion: 'v1'
    });
    await fsMock.collection('user_likes').doc(uid1).set({ templateIds: ['tpl_1'] });

    // Simulate cold start where RAM metadataIndex is completely empty
    mediaStorage.clearMetadataIndexForTest();
    mockR2.deleteCalls = [];
    mockR2.headCalls = [];

    const res1 = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sess1.token}` }
    });
    const json1: any = await res1.json();

    const allR2Deleted1 = savedFiles1.every((m) => Boolean(m.r2Key) && !mockR2.objects.has(String(m.r2Key)));
    const headChecked1 = savedFiles1.every((m) => mockR2.headCalls.includes(String(m.r2Key || '')));
    const mmSnap1 = await fsMock.collection('media_metadata').where('ownerUserId', '==', uid1).get();
    const uDoc1 = await fsMock.collection('users').doc(uid1).get();
    const aDoc1 = await fsMock.collection('auth_identities').doc(uid1).get();
    const wDoc1 = await fsMock.collection('wallets').doc(uid1).get();
    const lDoc1 = await fsMock.collection('user_likes').doc(uid1).get();
    const gSnap1 = await fsMock.collection('generations').where('userId', '==', uid1).get();
    const apSnap1 = await fsMock.collection('avatar_profiles').where('userId', '==', uid1).get();
    const apMismatchDoc1 = await fsMock.collection('avatar_profiles').doc(profDel1MismatchDocId).get();
    const delDoc1 = await fsMock.collection('account_deletions').doc(uid1).get();

    assert(
      res1.status === 200 && json1.complete === true && json1.status === 'completed',
      '1.1 DELETE /api/auth/account returns HTTP 200 complete after authoritative wipe'
    );
    assert(
      allR2Deleted1 && headChecked1 && mmSnap1.empty,
      '1.2 Cold-start media discovery wiped all R2 objects, verified HeadObject 404, and cleared media_metadata'
    );
    assert(
      !uDoc1.exists &&
        !aDoc1.exists &&
        !wDoc1.exists &&
        !lDoc1.exists &&
        gSnap1.empty &&
        apSnap1.empty &&
        !apMismatchDoc1.exists &&
        delDoc1.exists &&
        delDoc1.data()?.status === 'completed' &&
        delDoc1.data()?.stepProgress?.readBackVerified === true,
      '1.3 All user/identity/wallet/likes/generations/avatar_profiles docs verified absent on Firestore read-back'
    );

    // ------------------------------------------------------------------
    // TEST 2: R2 Delete/Head failure fails closed -> HTTP 500 -> keeps media_metadata -> retry HTTP 200
    // ------------------------------------------------------------------
    console.log('\n--- TEST 2: Fail-Closed R2 Errors & Idempotent Cold-Start Retry ---');
    const sess2 = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_del_test_2',
      email: 'del2@example.com',
      name: 'Deletion User Two'
    });
    const uid2 = sess2.user.id;
    const media2 = await savePrivateTestMedia(uid2, 'r2fail_target');

    mockR2.failDeleteForKeyPrefix = 'r2fail_target';
    const res2Fail = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sess2.token}` }
    });
    const json2Fail: any = await res2Fail.json();
    const mmDoc2AfterDeleteFail = await fsMock.collection('media_metadata').doc(media2.fileId).get();
    const delDoc2AfterFail = await fsMock.collection('account_deletions').doc(uid2).get();

    // Verify user is immediately locked out despite R2 failure
    const me2Res = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${sess2.token}` }
    });
    const me2Json: any = await me2Res.json();

    __setServerTestDeps({
      verifyFirebaseToken: async () => ({
        uid: 'fb_del_test_2',
        email: 'del2@example.com',
        emailVerified: true,
        name: 'Deletion User Two'
      })
    });
    const relogin2Res = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'mock_fb_tok_2' })
    });
    const relogin2Json: any = await relogin2Res.json();

    assert(
      res2Fail.status === 500 &&
        json2Fail.complete === false &&
        json2Fail.status === 'failed' &&
        mmDoc2AfterDeleteFail.exists &&
        delDoc2AfterFail.data()?.status === 'failed',
      '2.1 R2 DeleteObject 503 fails closed with HTTP 500 and preserves media_metadata until verified deleted'
    );
    assert(
      me2Res.status === 401 &&
        !me2Json.user &&
        relogin2Res.status === 403 &&
        relogin2Json.code === 'ACCOUNT_DELETION_PENDING',
      '2.2 Session tokens wiped (401) & Firebase re-login blocked (403 ACCOUNT_DELETION_PENDING) even on partial failure'
    );

    // Now test phantom HeadObject (DeleteObject succeeded locally/no-op, but HeadObject says object still exists)
    mockR2.failDeleteForKeyPrefix = null;
    mockR2.phantomHeadForKeyPrefix = 'r2fail_target';
    const phantomRes = await testDb.resumeAccountDeletion(uid2, { mediaStorage });
    const mmDoc2AfterPhantom = await fsMock.collection('media_metadata').doc(media2.fileId).get();
    assert(
      phantomRes?.success === false &&
        phantomRes?.complete === false &&
        phantomRes?.status === 'failed' &&
        mmDoc2AfterPhantom.exists,
      '2.3 Non-404 HeadObject verification prevents metadata removal and fails closed'
    );

    // Clear R2 fault & simulate fresh cold-start ProductionDatabase retry
    mockR2.phantomHeadForKeyPrefix = null;
    mediaStorage.clearMetadataIndexForTest();
    const coldDb2 = new ProductionDatabase(path.resolve(process.cwd(), '.data', `cold2_${Date.now()}.json`), {
      firestoreOverride: fsMock,
      persistToDisk: false
    });
    await coldDb2.readyPromise;
    const retryRes2 = await coldDb2.resumeAccountDeletion(uid2, { mediaStorage });
    const mmDoc2Final = await fsMock.collection('media_metadata').doc(media2.fileId).get();
    const uDoc2Final = await fsMock.collection('users').doc(uid2).get();

    assert(
      retryRes2?.success === true &&
        retryRes2?.complete === true &&
        retryRes2?.status === 'completed' &&
        retryRes2?.record.stepProgress?.readBackVerified === true &&
        !mmDoc2Final.exists &&
        !uDoc2Final.exists &&
        !mockR2.objects.has(String(media2.r2Key || '')),
      '2.4 Cold-start idempotent retry succeeds completely once R2 recovers'
    );

    // ------------------------------------------------------------------
    // TEST 3: Mid-cascade crash checkpoint & cold-start resume
    // ------------------------------------------------------------------
    console.log('\n--- TEST 3: Mid-Cascade Fault Checkpoint & Cold-Start Resume ---');
    const sess3 = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_del_test_3',
      email: 'del3@example.com',
      name: 'Crash Recovery User'
    });
    const uid3 = sess3.user.id;
    const media3 = await savePrivateTestMedia(uid3, 'crash_resume_media');
    await testDb.addGenerationAsync({
      id: `gen_del3_${Date.now()}`,
      userId: uid3,
      templateId: 'tpl_1',
      templateTitle: 'Crash Resume Gen',
      templateType: 'photo',
      aspectRatio: '9:16',
      status: 'completed',
      inputMediaUrl: `/api/media/${media3.fileId}`,
      resultMediaUrl: '',
      creditCost: 5,
      engine: 'AI_GENERATION',
      model: 'gemini',
      workflow: 'txt2img',
      createdAt: new Date().toISOString(),
      isAiGenerated: true
    });
    await testDb.addReport({
      userId: uid3,
      generationId: 'gen_1',
      reason: 'Bug',
      details: 'Contact Crash Recovery User at del3@example.com'
    });

    let faultCaught3 = false;
    try {
      await testDb.deleteAccountCascade(uid3, { mediaStorage, faultAfterStep: 'reportsAnonymized' });
    } catch (err: any) {
      faultCaught3 = String(err?.message || '').includes('INJECTED_DELETION_FAULT_AFTER:reportsAnonymized');
    }

    const cpDoc3 = await fsMock.collection('account_deletions').doc(uid3).get();
    const coldDb3 = new ProductionDatabase(path.resolve(process.cwd(), '.data', `cold3_${Date.now()}.json`), {
      firestoreOverride: fsMock,
      persistToDisk: false
    });
    await coldDb3.readyPromise;
    mediaStorage.clearMetadataIndexForTest();
    const resumed3 = await coldDb3.resumeAccountDeletion(uid3, { mediaStorage });
    const uDoc3Final = await fsMock.collection('users').doc(uid3).get();
    const mmDoc3Final = await fsMock.collection('media_metadata').doc(media3.fileId).get();

    assert(
      faultCaught3 &&
        cpDoc3.exists &&
        cpDoc3.data()?.status === 'failed' &&
        cpDoc3.data()?.stepProgress?.reportsAnonymized === true &&
        cpDoc3.data()?.stepProgress?.mediaCleaned === false,
      '3.1 Mid-cascade fault records durable checkpoint in account_deletions/{userId}'
    );
    assert(
      resumed3?.complete === true &&
        resumed3?.status === 'completed' &&
        !uDoc3Final.exists &&
        !mmDoc3Final.exists,
      '3.2 Cold-start resume finishes from checkpoint cleanly with readBackVerified=true'
    );

    // ------------------------------------------------------------------
    // TEST 4: In-flight + submission_unknown jobs -> HTTP 202 -> revoke media/auth -> auto-complete on reconcile
    // ------------------------------------------------------------------
    console.log('\n--- TEST 4: In-Flight & submission_unknown Reconciliation Hold + Auto-Complete ---');
    const sess4 = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_del_test_4',
      email: 'del4@example.com',
      name: 'Inflight Hold User'
    });
    const uid4 = sess4.user.id;
    const sessAdmin = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_del_admin',
      email: 'backupvideoemail@gmail.com',
      name: 'Admin Reconciler'
    });

    const settledMedia4 = await savePrivateTestMedia(uid4, 'settled4');
    const pinnedPhoto4 = await savePrivateTestMedia(uid4, 'pinned_photo4');
    const pinnedUnknown4 = await savePrivateTestMedia(uid4, 'pinned_unknown4');

    const bundlePinned = await mediaStorage.getAuthorizedDeliveryBundle(pinnedPhoto4.fileId, uid4, 600);
    const signedFallbackPath = bundlePinned.fallbackUrl; // /api/media/signed/<tok>

    const profPinnedId = `prof_pinned_${Date.now()}`;
    await fsMock.collection('avatar_profiles').doc(profPinnedId).set({
      id: profPinnedId,
      userId: uid4,
      name: 'Pinned Avatar',
      photoFileId: pinnedPhoto4.fileId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      consentStatus: 'accepted',
      consentVersion: 'v1'
    });

    const genSettledId = `gen_settled4_${Date.now()}`;
    const genInflightId = `avgen_inflight_${Date.now()}`;
    const genUnknownId = `gen_unknown4_${Date.now()}`;

    await testDb.addGenerationAsync({
      id: genSettledId,
      userId: uid4,
      templateId: 'tpl_1',
      templateTitle: 'Settled Job',
      templateType: 'photo',
      aspectRatio: '9:16',
      status: 'completed',
      inputMediaUrl: `/api/media/${settledMedia4.fileId}`,
      resultMediaUrl: '',
      creditCost: 5,
      engine: 'AI_GENERATION',
      model: 'gemini',
      workflow: 'txt2img',
      createdAt: new Date().toISOString(),
      isAiGenerated: true
    });

    await testDb.addGenerationAsync({
      id: genInflightId,
      userId: uid4,
      templateId: 'avatar_studio',
      templateTitle: 'Inflight Avatar',
      templateType: 'video',
      aspectRatio: '9:16',
      status: 'processing',
      submissionState: 'SUBMITTED',
      providerRequestId: 'ws_req_inflight_4',
      providerStatusUrl: 'https://api.wavespeed.ai/api/v3/predictions/ws_req_inflight_4/result',
      avatarProfileId: profPinnedId,
      inputMediaUrl: `/api/media/${pinnedPhoto4.fileId}`,
      resultMediaUrl: '',
      creditCost: 25,
      chargeStatus: 'reserved',
      engine: 'AI_GENERATION',
      model: 'wavespeed-avatar',
      workflow: 'AVATAR_LIP_SYNC',
      createdAt: new Date().toISOString(),
      isAiGenerated: true
    });

    await testDb.addGenerationAsync({
      id: genUnknownId,
      userId: uid4,
      templateId: 'tpl_faceswap',
      templateTitle: 'Uncertain FaceSwap',
      templateType: 'video',
      aspectRatio: '9:16',
      status: 'submission_unknown',
      submissionState: 'SUBMISSION_UNKNOWN',
      inputMediaUrl: `/api/media/${pinnedUnknown4.fileId}`,
      resultMediaUrl: '',
      creditCost: 15,
      chargeStatus: 'reserved',
      engine: 'AI_GENERATION',
      model: 'faceswap',
      workflow: 'FACE_SWAP',
      createdAt: new Date().toISOString(),
      isAiGenerated: true
    });

    // Ensure transactions exist to verify ZERO auto-refund created
    const txCountBefore4 = (await fsMock.collection('transactions').where('userId', '==', uid4).get()).size;

    const res4 = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sess4.token}` }
    });
    const json4: any = await res4.json();

    const settledGenAfter4 = await fsMock.collection('generations').doc(genSettledId).get();
    const inflightGenAfter4 = await fsMock.collection('generations').doc(genInflightId).get();
    const unknownGenAfter4 = await fsMock.collection('generations').doc(genUnknownId).get();
    const profPinnedAfter4 = await fsMock.collection('avatar_profiles').doc(profPinnedId).get();
    const settledMediaMeta4 = await fsMock.collection('media_metadata').doc(settledMedia4.fileId).get();
    const pinnedMediaMeta4 = await fsMock.collection('media_metadata').doc(pinnedPhoto4.fileId).get();

    // Signed URL must fail with 403 MEDIA_ACCESS_REVOKED while pending reconciliation
    const signedRes4 = await fetch(`${baseUrl}${signedFallbackPath}`);
    const signedJson4: any = await signedRes4.json();
    const directMediaRes4 = await fetch(`${baseUrl}/api/media/${pinnedPhoto4.fileId}`, {
      headers: { Authorization: `Bearer ${sess4.token}` }
    });

    assert(
      res4.status === 202 &&
        json4.complete === false &&
        json4.status === 'pending_reconciliation' &&
        json4.pendingReconciliationCount === 2,
      '4.1 In-flight & submission_unknown jobs cause DELETE /api/auth/account to return HTTP 202 pending_reconciliation'
    );
    const noAutoRefundOnDelete =
      (await fsMock.collection('transactions').where('userId', '==', uid4).get()).size === txCountBefore4;

    assert(
      !settledGenAfter4.exists &&
        !settledMediaMeta4.exists &&
        noAutoRefundOnDelete &&
        inflightGenAfter4.exists &&
        inflightGenAfter4.data()?.status === 'processing' &&
        unknownGenAfter4.exists &&
        unknownGenAfter4.data()?.status === 'submission_unknown' &&
        profPinnedAfter4.exists &&
        pinnedMediaMeta4.exists,
      '4.2 Settled job & media deleted while unresolved jobs, pinned avatar profile, and pinned media stay protected without auto-refund'
    );
    assert(
      signedRes4.status === 403 &&
        signedJson4.code === 'MEDIA_ACCESS_REVOKED' &&
        directMediaRes4.status === 403,
      '4.3 Pending-deletion user media access via signed token & direct proxy blocked (403 MEDIA_ACCESS_REVOKED)'
    );

    // Reconcile genUnknownId first (1 unresolved remains -> deletion stays pending_reconciliation)
    const recUnknownRes = await fetch(`${baseUrl}/api/admin/generations/${genUnknownId}/reconcile-unknown`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessAdmin.token}` },
      body: JSON.stringify({ action: 'failed_uncharged', note: 'Verified uncharged on provider dashboard during deletion hold' })
    });
    const delDocMid4 = await fsMock.collection('account_deletions').doc(uid4).get();
    assert(
      recUnknownRes.status === 200 && delDocMid4.data()?.status === 'pending_reconciliation',
      '4.4 Reconciling first job keeps deletion in pending_reconciliation while second job remains in-flight'
    );

    // Now advance genInflightId to terminal completed via WaveSpeed poll + admin status endpoint
    mockWaveSpeedResponse = {
      code: 200,
      data: {
        id: 'ws_req_inflight_4',
        status: 'completed',
        outputs: ['https://d2p7p8v4b8a6k1.cloudfront.net/outputs/mock_avatar_result.mp4']
      }
    };
    const advRes4 = await fetch(`${baseUrl}/api/generations/${genInflightId}/status`, {
      headers: { Authorization: `Bearer ${sessAdmin.token}` }
    });
    const delDocDone4 = await fsMock.collection('account_deletions').doc(uid4).get();
    const uDocDone4 = await fsMock.collection('users').doc(uid4).get();
    const profDone4 = await fsMock.collection('avatar_profiles').doc(profPinnedId).get();
    const pinnedMetaDone4 = await fsMock.collection('media_metadata').doc(pinnedPhoto4.fileId).get();

    assert(
      advRes4.status === 200 &&
        delDocDone4.data()?.status === 'completed' &&
        delDocDone4.data()?.stepProgress?.readBackVerified === true &&
        !uDocDone4.exists &&
        !profDone4.exists &&
        !pinnedMetaDone4.exists &&
        !mockR2.objects.has(String(pinnedPhoto4.r2Key || '')) &&
        !mockR2.objects.has(String(pinnedUnknown4.r2Key || '')),
      '4.5 Settling final in-flight job auto-completes account deletion & wipes remaining user/profile/media records'
    );

    // ------------------------------------------------------------------
    // TEST 5: Retention policy — AutoPay, Credit Grants Revocation, Financial/Safety/Consent Pseudonymization
    // ------------------------------------------------------------------
    console.log('\n--- TEST 5: Restricted AutoPay Preservation, Grant Revocation & PII Scrubbing ---');
    mockWaveSpeedResponse = null;
    const sess5 = await testDb.getOrCreateUserAsync({
      firebaseUid: 'fb_del_test_5',
      email: 'retention.owner@example.com',
      name: 'Retention Owner'
    });
    const uid5 = sess5.user.id;
    const expectedPseudonym = ProductionDatabase.computeAccountDeletionPseudonym(uid5);

    await fsMock.collection('subscriptions').doc(uid5).set({
      id: 'sub_rzp_12345',
      userId: uid5,
      planId: 'pro_monthly',
      mandateId: 'mandate_autopay_xyz',
      status: 'active',
      billingCycle: 'monthly',
      nextBillingDate: '2026-01-01T00:00:00.000Z'
    });

    await fsMock.collection('credit_grants').doc('grant_5_1').set({
      id: 'grant_5_1',
      userId: uid5,
      source: 'subscription_cycle',
      creditsTotal: 100,
      creditsRemaining: 50,
      status: 'active',
      createdAt: new Date().toISOString()
    });

    await fsMock.collection('transactions').doc('tx_5_1').set({
      id: 'tx_5_1',
      userId: uid5,
      amount: 499,
      type: 'purchase',
      description: 'Pro Pack purchase by Retention Owner (retention.owner@example.com)',
      referenceId: 'pay_rzp_ref_555',
      createdAt: new Date().toISOString()
    });

    await fsMock.collection('payments').doc('pay_5_1').set({
      id: 'pay_5_1',
      userId: uid5,
      orderId: 'order_rzp_555',
      paymentId: 'pay_rzp_ref_555',
      amountInr: 499,
      status: 'captured',
      email: 'retention.owner@example.com',
      phone: '+919876543210',
      customerName: 'Retention Owner',
      createdAt: new Date().toISOString()
    });

    await fsMock.collection('reports').doc('rep_5_1').set({
      id: 'rep_5_1',
      userId: uid5,
      generationId: 'gen_any_5',
      reason: 'Safety concern',
      details: 'Reported by Retention Owner retention.owner@example.com',
      status: 'open',
      createdAt: new Date().toISOString()
    });

    await fsMock.collection('avatar_consent_audits').doc('audit_5_1').set({
      id: 'audit_5_1',
      profileId: 'prof_5',
      userId: uid5,
      consentType: 'self_avatar_photo',
      mediaFileId: 'priv_avatar_5.png',
      mediaVersion: 2,
      policyVersion: 'v1',
      accepted: true,
      acceptedAt: new Date().toISOString(),
      auditRef: 'aud_ref_555',
      previewUrl: 'https://private.example.com/secret_face.png',
      signedUrl: 'https://r2.example.com/signed_secret',
      userEmail: 'retention.owner@example.com',
      status: 'accepted'
    });

    await fsMock.collection('avatar_audio_rights').doc('right_5_1').set({
      id: 'right_5_1',
      userId: uid5,
      jobSessionId: 'job_sess_5',
      audioFileId: 'priv_audio_5.mp3',
      audioSha256: 'abc123sha256',
      policyVersion: 'v1',
      accepted: true,
      acceptedAt: new Date().toISOString(),
      auditRef: 'aud_audio_555',
      disclosureText: 'Owner confirmed audio rights'
    });

    const res5 = await fetch(`${baseUrl}/api/auth/account`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${sess5.token}` }
    });
    const json5: any = await res5.json();

    const subDoc5 = await fsMock.collection('subscriptions').doc(uid5).get();
    const restSubDoc5 = await fsMock.collection('restricted_subscriptions').doc(uid5).get();
    const grantDoc5 = await fsMock.collection('credit_grants').doc('grant_5_1').get();
    const txDoc5 = await fsMock.collection('transactions').doc('tx_5_1').get();
    const payDoc5 = await fsMock.collection('payments').doc('pay_5_1').get();
    const repDoc5 = await fsMock.collection('reports').doc('rep_5_1').get();
    const auditDoc5 = await fsMock.collection('avatar_consent_audits').doc('audit_5_1').get();
    const rightDoc5 = await fsMock.collection('avatar_audio_rights').doc('right_5_1').get();

    assert(res5.status === 200 && json5.complete === true, '5.1 Account deletion completes with retention records intact');
    assert(
      subDoc5.exists &&
        subDoc5.data()?.accountDeleted === true &&
        subDoc5.data()?.mandateId === 'mandate_autopay_xyz' &&
        subDoc5.data()?.status === 'active' &&
        restSubDoc5.exists &&
        restSubDoc5.data()?.accountDeleted === true,
      '5.2 Restricted AutoPay subscription preserved without silently cancelling Razorpay mandate'
    );
    assert(
      grantDoc5.exists &&
        grantDoc5.data()?.creditsRemaining === 0 &&
        grantDoc5.data()?.status === 'revoked' &&
        grantDoc5.data()?.userId === expectedPseudonym,
      '5.3 Unspent credit_grants revoked (creditsRemaining=0, status=revoked) & pseudonymized'
    );
    assert(
      txDoc5.exists &&
        txDoc5.data()?.userId === expectedPseudonym &&
        txDoc5.data()?.referenceId === 'pay_rzp_ref_555' &&
        txDoc5.data()?.amount === 499 &&
        !String(txDoc5.data()?.description).includes('retention.owner@example.com') &&
        !String(txDoc5.data()?.description).includes('Retention Owner'),
      '5.4 Transactions ledger retained with accounting IDs intact and customer PII scrubbed'
    );
    assert(
      payDoc5.exists &&
        payDoc5.data()?.userId === expectedPseudonym &&
        payDoc5.data()?.orderId === 'order_rzp_555' &&
        payDoc5.data()?.paymentId === 'pay_rzp_ref_555' &&
        payDoc5.data()?.email === undefined &&
        payDoc5.data()?.phone === undefined &&
        payDoc5.data()?.customerName === undefined,
      '5.5 Payments ledger retained for idempotency/reconciliation with email/phone/name stripped'
    );
    assert(
      repDoc5.exists &&
        repDoc5.data()?.userId === expectedPseudonym &&
        repDoc5.data()?.generationId === 'gen_any_5' &&
        !String(repDoc5.data()?.details).includes('retention.owner@example.com'),
      '5.6 Safety reports retained for moderation audit with userId pseudonymized & PII scrubbed'
    );
    assert(
      auditDoc5.exists &&
        auditDoc5.data()?.userId === expectedPseudonym &&
        auditDoc5.data()?.status === 'anonymized_account_deleted' &&
        auditDoc5.data()?.mediaFileId === 'redacted_deleted' &&
        auditDoc5.data()?.auditRef === 'aud_ref_555' &&
        auditDoc5.data()?.policyVersion === 'v1' &&
        auditDoc5.data()?.mediaVersion === 2 &&
        auditDoc5.data()?.previewUrl === undefined &&
        auditDoc5.data()?.signedUrl === undefined &&
        rightDoc5.exists &&
        rightDoc5.data()?.userId === expectedPseudonym &&
        rightDoc5.data()?.audioFileId === 'redacted_deleted' &&
        rightDoc5.data()?.audioSha256 === 'abc123sha256' &&
        rightDoc5.data()?.auditRef === 'aud_audio_555',
      '5.7 Avatar consent audits & audio rights anonymized (URLs/filenames stripped; legal proof fields preserved)'
    );
  } finally {
    if (prevWaveSpeedKey === undefined) delete process.env.WAVESPEED_API_KEY;
    else process.env.WAVESPEED_API_KEY = prevWaveSpeedKey;
    mediaStorage.setS3ClientForTest(null, '');
    __setServerTestDeps();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const uploadsDir = path.resolve(process.cwd(), '.data', 'uploads');
    for (const fid of createdTempFiles) {
      try {
        const p = path.join(uploadsDir, path.basename(fid));
        if (fs.existsSync(p)) fs.unlinkSync(p);
      } catch {}
    }
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {}
  }

  console.log(`\nAccount Deletion Cascade Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('[FATAL] verify_account_deletion_cascade failed:', err);
  process.exit(1);
});
