import fs from 'fs';
import http from 'http';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

async function runPhotoFaceSwapConsentTests() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { app: prodServerApp, __setServerTestDeps } = await import('../server.ts');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, message: string, debug?: unknown) {
    if (condition) {
      console.log(`[PASS] ${message}`);
      passed++;
    } else {
      console.error(`[FAIL] ${message}`, debug !== undefined ? JSON.stringify(debug, null, 2) : '');
      failed++;
    }
  }

  // Block any outbound non-loopback network requests so ZERO paid API calls can ever happen
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('http://127.0.0.1:') || urlStr.startsWith('http://localhost:')) {
      return originalFetch(input as any, init);
    }
    throw new Error(`Blocked external network call in isolated consent test: ${urlStr}`);
  }) as typeof fetch;

  const fsMock = new InMemoryFirestoreMock();
  const baseDb = new ProductionDatabase(undefined, { firestoreOverride: fsMock as any, persistToDisk: false });

  const userNoPermUid = `pfs_noperm_${Date.now()}`;
  const userWithPermUid = `pfs_withperm_${Date.now()}`;
  const tokNoPerm = 'mock_fb_pfs_no_perm';
  const tokWithPerm = 'mock_fb_pfs_with_perm';

  __setServerTestDeps({
    db: baseDb,
    verifyFirebaseToken: async (idToken: string) => {
      if (idToken === tokNoPerm) {
        return {
          uid: userNoPermUid,
          email: 'pfs.noperm@example.com',
          emailVerified: true,
          name: 'PFS No Perm',
          signInProvider: 'google.com'
        };
      }
      if (idToken === tokWithPerm) {
        return {
          uid: userWithPermUid,
          email: 'pfs.withperm@example.com',
          emailVerified: true,
          name: 'PFS With Perm',
          signInProvider: 'google.com'
        };
      }
      return null;
    },
    resetRateLimits: true
  });

  const server = http.createServer(prodServerApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function signIn(idToken: string) {
    const r = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken })
    });
    return r.json() as Promise<{ token: string; user: { id: string } }>;
  }

  async function postCreate(token: string, body: Record<string, any>) {
    const r = await fetch(`${baseUrl}/api/generations/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(body)
    });
    return { status: r.status, body: await r.json() };
  }

  try {
    const sessionA = await signIn(tokNoPerm);
    const sessionB = await signIn(tokWithPerm);
    const userAId = sessionA.user.id;
    const userBId = sessionB.user.id;

    // Seed sufficient test wallet credits on both users so credit checks never mask consent checks
    await baseDb.creditWallet(userAId, 500, 'Isolated consent test seed', `seed_a_${Date.now()}`);
    await baseDb.creditWallet(userBId, 500, 'Isolated consent test seed', `seed_b_${Date.now()}`);

    // Seed 1: Bulk-imported PHOTO_FACE_SWAP template with isFaceSwap: false
    await baseDb.addTemplate({
      id: 'tpl_pfs_bulk_false_flag',
      title: 'Test Bulk Photo Face Swap',
      category: 'Trending',
      type: 'photo',
      engine: 'AI_GENERATION',
      provider: 'wavespeed',
      adapter: 'waveSpeedAvatarAdapter',
      model: 'wavespeed-ai/image-face-swap',
      workflow: 'PHOTO_FACE_SWAP',
      operation: 'PHOTO_FACE_SWAP',
      isFaceSwap: false,
      isCouple: false,
      readinessStatus: 'READY',
      creditCost: 5,
      isActive: true,
      cover: '/uploads/sample_after.png',
      preview: '/uploads/sample_after.png',
      sampleAfter: '/uploads/sample_after.png',
      referenceImageUrl: '/uploads/sample_after.png',
      faceSwapTarget: {
        single: { targetIndex: 0, targetGender: 'all' }
      },
      requiredInputs: [{ id: 'user_photo', label: 'Upload User Face Photo', type: 'image', description: 'Face photo' }],
      prompt: 'Studio portrait face swap test prompt',
      promptTemplate: 'Studio portrait face swap test prompt',
      recipe: {
        provider: 'wavespeed',
        adapter: 'waveSpeedAvatarAdapter',
        model: 'wavespeed-ai/image-face-swap',
        workflow: 'PHOTO_FACE_SWAP',
        operation: 'PHOTO_FACE_SWAP',
        prompt: 'Studio portrait face swap test prompt',
        promptTemplate: 'Studio portrait face swap test prompt',
        requiredInputs: [{ id: 'user_photo', label: 'Upload User Face Photo', type: 'image', description: 'Face photo' }]
      }
    } as any);

    // Seed 2: Photo template with isFaceSwap: true (even if non-wavespeed provider)
    await baseDb.addTemplate({
      id: 'tpl_pfs_flag_true',
      title: 'Test Photo Face Swap Flagged',
      category: 'Trending',
      type: 'photo',
      engine: 'AI_GENERATION',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-2.5-flash-image',
      workflow: 'PHOTO_GENERATION',
      isFaceSwap: true,
      readinessStatus: 'READY',
      creditCost: 5,
      isActive: true,
      cover: '/uploads/sample_after.png',
      preview: '/uploads/sample_after.png',
      sampleAfter: '/uploads/sample_after.png',
      requiredInputs: [{ id: 'user_photo', label: 'Upload User Face Photo', type: 'image', description: 'Face photo' }],
      recipe: {
        provider: 'gemini',
        adapter: 'geminiAdapter',
        model: 'gemini-2.5-flash-image',
        workflow: 'PHOTO_GENERATION',
        prompt: 'Portrait in studio lighting'
      }
    } as any);

    // Seed 3: WaveSpeed image-head-swap photo template (AVATAR_CUSTOM_LOOK, isFaceSwap: false)
    await baseDb.addTemplate({
      id: 'tpl_pfs_head_swap',
      title: 'Test Head Swap Photo',
      category: 'Trending',
      type: 'photo',
      engine: 'AI_GENERATION',
      provider: 'wavespeed',
      adapter: 'waveSpeedAvatarAdapter',
      model: 'wavespeed-ai/image-head-swap',
      workflow: 'AVATAR_CUSTOM_LOOK',
      isFaceSwap: false,
      readinessStatus: 'READY',
      creditCost: 5,
      isActive: true,
      cover: '/uploads/sample_after.png',
      preview: '/uploads/sample_after.png',
      sampleAfter: '/uploads/sample_after.png',
      requiredInputs: [{ id: 'user_photo', label: 'Upload Face', type: 'image', description: 'Face photo' }],
      prompt: 'Custom avatar look head swap test prompt',
      promptTemplate: 'Custom avatar look head swap test prompt',
      recipe: {
        provider: 'wavespeed',
        adapter: 'waveSpeedAvatarAdapter',
        model: 'wavespeed-ai/image-head-swap',
        workflow: 'AVATAR_CUSTOM_LOOK',
        prompt: 'Custom avatar look head swap test prompt',
        promptTemplate: 'Custom avatar look head swap test prompt'
      }
    } as any);

    // Seed 4: Normal Gemini photo template (non-face-swap)
    await baseDb.addTemplate({
      id: 'tpl_normal_gemini_photo',
      title: 'Test Normal Gemini Photo',
      category: 'Portraits',
      type: 'photo',
      engine: 'AI_GENERATION',
      provider: 'gemini',
      adapter: 'geminiAdapter',
      model: 'gemini-2.5-flash-image',
      workflow: 'PHOTO_GENERATION',
      isFaceSwap: false,
      readinessStatus: 'READY',
      creditCost: 5,
      isActive: true,
      cover: '/uploads/sample_after.png',
      preview: '/uploads/sample_after.png',
      sampleAfter: '/uploads/sample_after.png',
      requiredInputs: [{ id: 'user_photo', label: 'Upload Photo', type: 'image', description: 'Photo' }],
      recipe: {
        provider: 'gemini',
        adapter: 'geminiAdapter',
        model: 'gemini-2.5-flash-image',
        workflow: 'PHOTO_GENERATION',
        prompt: 'Soft editorial studio portrait'
      }
    } as any);

    const balABefore = (await baseDb.getWalletAuthoritative(userAId))?.balance ?? 0;
    const gensABefore = (await baseDb.getUserGenerationsAuthoritative(userAId)).length;

    // 1. Direct API bypass — NO stored permission
    console.log('\n--- SUITE 1: Direct API bypass (no stored permission) ---');
    const missingBulk = await postCreate(sessionA.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png'
    });
    assert(
      missingBulk.status === 400 && missingBulk.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'Bulk PHOTO_FACE_SWAP (isFaceSwap=false) rejects missing consent with HTTP 400 LIKENESS_CONSENT_REQUIRED',
      missingBulk
    );

    const falseBulk = await postCreate(sessionA.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png',
      likenessConsentAccepted: false
    });
    assert(
      falseBulk.status === 400 && falseBulk.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'Bulk PHOTO_FACE_SWAP rejects explicit likenessConsentAccepted=false with HTTP 400 LIKENESS_CONSENT_REQUIRED',
      falseBulk
    );

    const strTrueBulk = await postCreate(sessionA.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png',
      likenessConsentAccepted: 'true'
    });
    assert(
      strTrueBulk.status === 400 && strTrueBulk.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'Bulk PHOTO_FACE_SWAP rejects malformed string "true" with HTTP 400 LIKENESS_CONSENT_REQUIRED',
      strTrueBulk
    );

    const missingFlagged = await postCreate(sessionA.token, {
      templateId: 'tpl_pfs_flag_true',
      inputMediaUrl: '/api/media/nonexistent_test.png'
    });
    assert(
      missingFlagged.status === 400 && missingFlagged.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'Photo template with isFaceSwap=true rejects missing consent with HTTP 400 LIKENESS_CONSENT_REQUIRED',
      missingFlagged
    );

    const missingHeadSwap = await postCreate(sessionA.token, {
      templateId: 'tpl_pfs_head_swap',
      inputMediaUrl: '/api/media/nonexistent_test.png'
    });
    assert(
      missingHeadSwap.status === 400 && missingHeadSwap.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'WaveSpeed image-head-swap photo template rejects missing consent with HTTP 400 LIKENESS_CONSENT_REQUIRED',
      missingHeadSwap
    );

    const balAAfterRejects = (await baseDb.getWalletAuthoritative(userAId))?.balance ?? 0;
    const gensAAfterRejects = (await baseDb.getUserGenerationsAuthoritative(userAId)).length;
    assert(
      balAAfterRejects === balABefore && gensAAfterRejects === gensABefore,
      'Zero credits deducted and zero generation records created on rejected consent requests',
      { balABefore, balAAfterRejects, gensABefore, gensAAfterRejects }
    );

    // 2. Valid per-request consent (no stored permission)
    console.log('\n--- SUITE 2: Valid per_request consent ---');
    const validPerReq = await postCreate(sessionA.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png',
      likenessConsentAccepted: true
    });
    assert(
      validPerReq.body.code !== 'LIKENESS_CONSENT_REQUIRED',
      'Bulk PHOTO_FACE_SWAP with likenessConsentAccepted=true passes consent validation gate',
      validPerReq
    );

    // 3. Stored permission & strict rejection of explicit false / malformed values even WITH stored permission
    console.log('\n--- SUITE 3: Stored permission + strict explicit/malformed rejection ---');
    const grantRes = await fetch(`${baseUrl}/api/auth/likeness-permission`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionB.token}`
      },
      body: JSON.stringify({ accepted: true })
    });
    const grantBody = await grantRes.json();
    assert(
      grantRes.status === 200 && grantBody.accepted === true && grantBody.version === 'v1',
      'POST /api/auth/likeness-permission records v1 stored permission for user B',
      grantBody
    );

    const balBBefore = (await baseDb.getWalletAuthoritative(userBId))?.balance ?? 0;

    const storedAllowed = await postCreate(sessionB.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png'
    });
    assert(
      storedAllowed.body.code !== 'LIKENESS_CONSENT_REQUIRED',
      'Bulk PHOTO_FACE_SWAP with stored permission and omitted param passes consent gate',
      storedAllowed
    );

    const storedFalseBlocked = await postCreate(sessionB.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png',
      likenessConsentAccepted: false
    });
    assert(
      storedFalseBlocked.status === 400 && storedFalseBlocked.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'Explicit false is rejected even WITH stored permission',
      storedFalseBlocked
    );

    const storedStringBlocked = await postCreate(sessionB.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png',
      likenessConsentAccepted: 'true'
    });
    assert(
      storedStringBlocked.status === 400 && storedStringBlocked.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'Malformed string "true" is rejected even WITH stored permission',
      storedStringBlocked
    );

    const storedNumBlocked = await postCreate(sessionB.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png',
      likenessConsentAccepted: 1
    });
    assert(
      storedNumBlocked.status === 400 && storedNumBlocked.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'Malformed number 1 is rejected even WITH stored permission',
      storedNumBlocked
    );

    const storedObjBlocked = await postCreate(sessionB.token, {
      templateId: 'tpl_pfs_bulk_false_flag',
      inputMediaUrl: '/api/media/nonexistent_test.png',
      likenessConsentAccepted: {}
    });
    assert(
      storedObjBlocked.status === 400 && storedObjBlocked.body.code === 'LIKENESS_CONSENT_REQUIRED',
      'Malformed object {} is rejected even WITH stored permission',
      storedObjBlocked
    );

    const balBAfterRejects = (await baseDb.getWalletAuthoritative(userBId))?.balance ?? 0;
    assert(
      balBAfterRejects === balBBefore,
      'Zero credits deducted on user B for rejected explicit/malformed consent calls',
      { balBBefore, balBAfterRejects }
    );

    // 4. Normal Gemini photo template unaffected
    console.log('\n--- SUITE 4: Normal Gemini photo template unaffected ---');
    const normalOmitted = await postCreate(sessionA.token, {
      templateId: 'tpl_normal_gemini_photo',
      inputMediaUrl: '/api/media/nonexistent_test.png'
    });
    assert(
      normalOmitted.body.code !== 'LIKENESS_CONSENT_REQUIRED',
      'Normal Gemini photo template with omitted consent is NOT blocked by LIKENESS_CONSENT_REQUIRED',
      normalOmitted
    );

    const normalFalse = await postCreate(sessionA.token, {
      templateId: 'tpl_normal_gemini_photo',
      inputMediaUrl: '/api/media/nonexistent_test.png',
      likenessConsentAccepted: false
    });
    assert(
      normalFalse.body.code !== 'LIKENESS_CONSENT_REQUIRED',
      'Normal Gemini photo template with explicit false is NOT blocked by LIKENESS_CONSENT_REQUIRED',
      normalFalse
    );

    // 5. Audit persistence + client contract checks
    console.log('\n--- SUITE 5: Audit metadata & TemplateDetailModal contract ---');
    const serverSrc = fs.readFileSync(path.resolve('server.ts'), 'utf8');
    assert(
      serverSrc.includes('...(requiresLikenessConsent ? {') &&
        serverSrc.includes('version: LIKENESS_PERMISSION_VERSION') &&
        serverSrc.includes('...(isHiggsfieldVideoRequest ? {\n      submissionState: \'DISPATCHING\' as const'),
      'server.ts writes likenessConsent audit object for requiresLikenessConsent while keeping submissionState DISPATCHING video-only'
    );
    const modalSrc = fs.readFileSync(path.resolve('src/components/TemplateDetailModal.tsx'), 'utf8');
    assert(
      modalSrc.includes('isPhotoFaceSwapTemplate') &&
        modalSrc.includes('const requiresLikenessConsent = Boolean(tpl.isFaceSwap || isHiggsfieldMotionTemplate || isPhotoFaceSwapTemplate);'),
      'TemplateDetailModal.tsx aligns requiresLikenessConsent with PHOTO_FACE_SWAP server rules'
    );
  } finally {
    globalThis.fetch = originalFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

runPhotoFaceSwapConsentTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
