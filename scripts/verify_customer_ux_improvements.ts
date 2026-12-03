import fs from 'fs';
import http from 'http';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

async function runCustomerUxVerification() {
  const { ProductionDatabase, InMemoryFirestoreMock, evaluateDatabaseLock } = await import('../src/services/db/database.ts');
  const { app: prodServerApp, __setServerTestDeps } = await import('../server.ts');

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, message: string) {
    if (condition) {
      console.log(`[PASS] ${message}`);
      passed++;
    } else {
      console.error(`[FAIL] ${message}`);
      failed++;
    }
  }

  // 1. Setup In-Memory Firestore Mock + Isolated ProductionDatabase
  const mockFirestore = new InMemoryFirestoreMock();
  const db = new ProductionDatabase(undefined, {
    firestoreOverride: mockFirestore,
    persistToDisk: false
  });

  // Seed 1 normal customer + 1 allowlisted admin + sessions
  const customerUser = {
    id: 'usr_customer_ux_1',
    name: 'Aarav Test',
    email: 'aarav.customer@gmail.com',
    role: 'user' as const,
    avatar: '',
    onboarded: true,
    generationCount: 0,
    createdAt: new Date().toISOString()
  };
  const adminUser = {
    id: 'usr_admin_ux_1',
    name: 'Studio Admin',
    email: 'ai.prime.studio.pro@gmail.com',
    role: 'admin' as const,
    avatar: '',
    onboarded: true,
    generationCount: 0,
    createdAt: new Date().toISOString()
  };
  const customerToken = 'tok_customer_ux_1';
  const adminToken = 'tok_admin_ux_1';

  await db.saveUser(customerUser);
  await db.saveUser(adminUser);

  // Use auth_identities / session lookup override via proxy so requireAuth and requireAdmin run identically to production
  const dbProxy = new Proxy(db as any, {
    get(target, prop) {
      if (prop === 'getUserByTokenAsyncWithStatus') {
        return async (tok: string) => {
          if (tok === customerToken) return { status: 'found', user: customerUser };
          if (tok === adminToken) return { status: 'found', user: adminUser };
          return { status: 'not_found', user: null };
        };
      }
      if (prop === 'getUserByToken') {
        return (tok: string) => {
          if (tok === customerToken) return customerUser;
          if (tok === adminToken) return adminUser;
          return null;
        };
      }
      const val = target[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });

  __setServerTestDeps({ db: dbProxy });

  const server = http.createServer(prodServerApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as any;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // TEST 1: Unauthenticated feedback submission rejected with 401
    const unauthFbRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'feedback', message: 'Great app!' })
    });
    assert(unauthFbRes.status === 401, 'Feedback API: rejects unauthenticated POST /api/feedback with HTTP 401');

    // TEST 2: Validation errors (invalid type / too short message)
    const badTypeRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerToken}`
      },
      body: JSON.stringify({ type: 'spam_type', message: 'Valid length message' })
    });
    const shortMsgRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerToken}`
      },
      body: JSON.stringify({ type: 'problem', message: 'hi' })
    });
    assert(
      badTypeRes.status === 400 && shortMsgRes.status === 400,
      'Feedback API: enforces valid type and 5-2000 character length validation (HTTP 400)'
    );

    // TEST 3: Authenticated multilingual feedback submission persists to Firestore
    const hindiMsg = 'Face Swap वीडियो बहुत अच्छा बन रहा है, बस दिवाली की नई कैटेगरी भी जोड़ें!';
    const submitRes = await fetch(`${baseUrl}/api/feedback`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerToken}`
      },
      body: JSON.stringify({ type: 'feature', message: hindiMsg })
    });
    const submitJson = await submitRes.json();
    assert(
      submitRes.status === 201 &&
        submitJson.success === true &&
        submitJson.feedback?.type === 'feature' &&
        submitJson.feedback?.status === 'new' &&
        submitJson.feedback?.message === hindiMsg &&
        submitJson.feedback?.userId === customerUser.id,
      'Feedback API: authenticated POST /api/feedback persists multilingual message in Firestore customer_feedback'
    );

    // TEST 4: Non-admin blocked from admin feedback inbox & review endpoint
    const nonAdminListRes = await fetch(`${baseUrl}/api/admin/feedback`, {
      headers: { Authorization: `Bearer ${customerToken}` }
    });
    const nonAdminReviewRes = await fetch(
      `${baseUrl}/api/admin/feedback/${submitJson.feedback.id}/review`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${customerToken}` }
      }
    );
    assert(
      (nonAdminListRes.status === 401 || nonAdminListRes.status === 403) &&
        (nonAdminReviewRes.status === 401 || nonAdminReviewRes.status === 403),
      'Feedback RBAC: non-admin customer blocked from GET /api/admin/feedback and PATCH review'
    );

    // TEST 5: Admin can read feedback and mark as Reviewed, and cold-start hydration preserves it
    const adminListRes = await fetch(`${baseUrl}/api/admin/feedback`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const adminListJson = await adminListRes.json();
    assert(
      adminListRes.status === 200 &&
        adminListJson.success === true &&
        Array.isArray(adminListJson.feedback) &&
        adminListJson.feedback.some((f: any) => f.id === submitJson.feedback.id),
      'Feedback Admin Inbox: admin retrieves submitted customer feedback from Firestore'
    );

    const reviewRes = await fetch(
      `${baseUrl}/api/admin/feedback/${submitJson.feedback.id}/review`,
      {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` }
      }
    );
    const reviewJson = await reviewRes.json();
    assert(
      reviewRes.status === 200 &&
        reviewJson.success === true &&
        reviewJson.feedback?.status === 'reviewed' &&
        Boolean(reviewJson.feedback?.reviewedBy),
      'Feedback Admin Inbox: admin marks feedback as Reviewed and persists status update'
    );

    // Simulate cold start on fresh ProductionDatabase instance backed by same mockFirestore
    const coldDb = new ProductionDatabase(undefined, {
      firestoreOverride: mockFirestore,
      persistToDisk: false
    });
    await coldDb.loadAuthoritativeFromFirestore();
    const coldFeedback = await coldDb.getCustomerFeedbackAuthoritative();
    assert(
      coldFeedback.some((f) => f.id === submitJson.feedback.id && f.status === 'reviewed'),
      'Feedback Persistence: survives cold-start reload from Firestore customer_feedback'
    );

    // TEST 6: Admin Custom FaceSwap Categories (RBAC + Create + Duplicate Check + Cold Start Persistence)
    const nonAdminCatRes = await fetch(`${baseUrl}/api/admin/faceswap/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerToken}`
      },
      body: JSON.stringify({ name: 'Unauthorized Cat' })
    });
    assert(
      nonAdminCatRes.status === 401 || nonAdminCatRes.status === 403,
      'Custom Categories RBAC: non-admin rejected from POST /api/admin/faceswap/categories'
    );

    const createCatRes = await fetch(`${baseUrl}/api/admin/faceswap/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({ name: 'Festive Diwali Specials' })
    });
    const createCatJson = await createCatRes.json();
    assert(
      createCatRes.status === 201 &&
        createCatJson.success === true &&
        createCatJson.category === 'Festive Diwali Specials' &&
        createCatJson.categories.includes('Festive Diwali Specials'),
      'Custom Categories API: admin creates new FaceSwap custom category persisted in Firestore config/faceswap_categories'
    );

    const dupCatRes = await fetch(`${baseUrl}/api/admin/faceswap/categories`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({ name: 'festive diwali specials' })
    });
    const dupCatJson = await dupCatRes.json();
    assert(
      dupCatRes.status === 200 && dupCatJson.alreadyExisted === true,
      'Custom Categories API: case-insensitive deduplication prevents duplicate category entries'
    );

    const coldCats = await coldDb.getFaceSwapCategoriesAuthoritative();
    assert(
      coldCats.customCategories.includes('Festive Diwali Specials') &&
        coldCats.categories.includes('Viral & Trending'),
      'Custom Categories Persistence: survives cold-start reload alongside built-in categories'
    );

    // TEST 7: Rate Limit check on POST /api/feedback (max 5 per 60s)
    let rateLimitedSeen = false;
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${baseUrl}/api/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`
        },
        body: JSON.stringify({ type: 'feedback', message: `Burst check item #${i + 1}` })
      });
      if (r.status === 429) {
        rateLimitedSeen = true;
        break;
      }
    }
    assert(rateLimitedSeen, 'Feedback Anti-Spam: rate limiter returns HTTP 429 on excessive bursts');

    // TEST 8: Source Code & UI Contract Verification
    const featuredCardSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapFeaturedCard.tsx'), 'utf-8');
    const sceneGallerySrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapSceneGallery.tsx'), 'utf-8');
    const faceSwapModalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapModal.tsx'), 'utf-8');
    const helpModalSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/FaceSwapHelpModal.tsx'), 'utf-8');
    const tplDetailSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TemplateDetailModal.tsx'), 'utf-8');
    const profileSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/views/ProfileView.tsx'), 'utf-8');
    const drawerSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/Drawer.tsx'), 'utf-8');
    const tplMgrSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/TemplateManagerModal.tsx'), 'utf-8');
    const indexCssSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf-8');
    const adminDashSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/AdminDashboardModal.tsx'), 'utf-8');
    const fbCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf-8'));

    assert(
      featuredCardSrc.includes("openFaceSwapModal('upload', null)") &&
        featuredCardSrc.includes('Try Face Swap'),
      'UI Contract: FaceSwapFeaturedCard keeps "Try Face Swap" and opens Upload Video mode with no stale scene'
    );

    assert(
      !sceneGallerySrc.includes('src={scene.sampleFace}') &&
        !sceneGallerySrc.includes('alt="Sample Face"') &&
        sceneGallerySrc.includes('Create Own') &&
        sceneGallerySrc.includes('Use This') &&
        sceneGallerySrc.includes("openFaceSwapModal('upload', null)") &&
        sceneGallerySrc.includes('const handleUseScene = (scene: FaceSwapScene) => {\n    handlePreviewScene(scene);') &&
        sceneGallerySrc.includes('aspect-[9/12.7]') &&
        sceneGallerySrc.includes('faceswap-card-selected-glow') &&
        !sceneGallerySrc.includes('setFaceSwapHelpOpen'),
      'UI Contract: FaceSwapSceneGallery hides sampleFace, routes Use This -> handlePreviewScene (TemplateDetailModal), uses aspect-[9/12.7] + selected glow, and has NO extra Help button in Gallery Header'
    );

    assert(
      !faceSwapModalSrc.includes('src={scene.sampleFace}') &&
        !faceSwapModalSrc.includes('alt="Sample Face"') &&
        faceSwapModalSrc.includes("faceSwapInitialMode === 'preset' ? 'preset' : 'upload'") &&
        faceSwapModalSrc.includes('setFaceSwapHelpOpen(true)') &&
        !faceSwapModalSrc.includes('Upload 4–5 clear photos of the SAME person: Front, Left, Right and 3/4 Angle.') &&
        faceSwapModalSrc.includes('4–5 Photos Recommended') &&
        faceSwapModalSrc.includes('handleOpenPresetDetail(scene)') &&
        faceSwapModalSrc.includes('Verified Output:') &&
        faceSwapModalSrc.includes('pb-40') &&
        faceSwapModalSrc.includes('<FaceSwapHelpModal'),
      'UI Contract: FaceSwapModal removes yellow Step 2 box, keeps Header & Step 2 Help triggers + 4–5 Photos Recommended, routes Preset Scene clicks to TemplateDetailModal, keeps honest 4s label, and adds pb-40 clearance'
    );

    assert(
      helpModalSrc.includes("useState<'hi' | 'en'>('hi')") &&
        helpModalSrc.includes('<svg') &&
        !helpModalSrc.includes('gemini') &&
        helpModalSrc.includes('faceSwapTutorialVideo') &&
        helpModalSrc.includes('<video') &&
        helpModalSrc.includes('controls') &&
        !helpModalSrc.includes('autoPlay') &&
        helpModalSrc.includes('aria-label="Close help"'),
      'UI Contract: FaceSwapHelpModal defaults to Hindi, has EN/HI toggle, uses local inline SVGs, renders Tutorial Video with controls & NO autoPlay when published'
    );

    assert(
      !tplDetailSrc.includes('Open Multi-Photo Face Swap Studio (4–5 Photos Recommended)') &&
        tplDetailSrc.includes('isSinglePersonFaceSwap') &&
        tplDetailSrc.includes('faceRefPhotos') &&
        tplDetailSrc.includes('4–5 Photos Recommended') &&
        tplDetailSrc.includes('Create Own (Upload Your Video)') &&
        tplDetailSrc.includes('generateFaceSwapVideo') &&
        tplDetailSrc.includes('pb-40') &&
        tplDetailSrc.includes("isCoupleTemplate\n                ? (s.id === 'partner_1'"),
      'UI Contract: TemplateDetailModal removes purple shortcut redirect, provides direct 1-8 photo upload & generation for Single-Person FaceSwap, keeps bottom Create Own CTA, and preserves Couple Person A/B + Photo slots'
    );

    assert(
      indexCssSrc.includes('.faceswap-card-selected-glow') &&
        indexCssSrc.includes('@media (prefers-reduced-motion: reduce)'),
      'UI Contract: src/index.css defines .faceswap-card-selected-glow and respects prefers-reduced-motion'
    );

    assert(
      profileSrc.includes('Feedback &amp; Suggestions') &&
        drawerSrc.includes('Feedback &amp; Suggestions') &&
        adminDashSrc.includes('Customer Feedback') &&
        adminDashSrc.includes('/api/admin/feedback/') &&
        tplMgrSrc.includes('/api/admin/faceswap/categories') &&
        tplMgrSrc.includes('+ Add New Custom Category') &&
        tplMgrSrc.includes('/api/admin/faceswap/tutorial-video') &&
        tplMgrSrc.includes('Help Tutorial Video') &&
        tplMgrSrc.includes('requireR2=true') &&
        fbCfg.projectId === 'ai-prime-studio',
      `UI & Admin Contract: Feedback links, Custom Categories, Admin Tutorial Video strict-R2 manager, and Firebase project ai-prime-studio verified`
    );

    // TEST 9: Admin Tutorial Video ("Create Own -> How It Works") — RBAC, Strict Cloudflare R2, Publish/Unpublish, Cold Start
    const unauthTutGet = await fetch(`${baseUrl}/api/admin/faceswap/tutorial-video`);
    const custTutPut = await fetch(`${baseUrl}/api/admin/faceswap/tutorial-video`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerToken}`
      },
      body: JSON.stringify({
        videoUrl: 'https://example.com/tut.mp4',
        isPublished: true
      })
    });
    assert(
      (unauthTutGet.status === 401 || unauthTutGet.status === 403) &&
        (custTutPut.status === 401 || custTutPut.status === 403),
      'Tutorial Video RBAC: rejects unauthenticated GET and non-admin customer PUT'
    );

    // Strict R2 required test when R2 env vars are absent (must return 503 CLOUDFLARE_R2_REQUIRED and NOT fall back to local disk)
    const uploadDirBefore = fs.existsSync('/tmp/ai_prime_media')
      ? fs.readdirSync('/tmp/ai_prime_media').filter((f) => f.includes('tutorial_faceswap')).length
      : 0;
    const strictUploadRes = await fetch(`${baseUrl}/api/admin/upload-media?requireR2=true&filename=tutorial_faceswap&mimeType=video/mp4`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/octet-stream',
        'X-Require-R2': 'true'
      },
      body: Buffer.from('00000018667479706d703432', 'hex')
    });
    const strictUploadJson = await strictUploadRes.json();
    const uploadDirAfter = fs.existsSync('/tmp/ai_prime_media')
      ? fs.readdirSync('/tmp/ai_prime_media').filter((f) => f.includes('tutorial_faceswap')).length
      : 0;

    const dataUriTutRes = await fetch(`${baseUrl}/api/admin/faceswap/tutorial-video`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({
        videoUrl: 'data:video/mp4;base64,AAAA',
        isPublished: true
      })
    });
    const noR2SaveRes = await fetch(`${baseUrl}/api/admin/faceswap/tutorial-video`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`
      },
      body: JSON.stringify({
        videoUrl: 'https://cdn.example.com/tutorial.mp4',
        isPublished: true
      })
    });
    const noR2SaveJson = await noR2SaveRes.json();
    assert(
      strictUploadRes.status === 503 &&
        strictUploadJson?.code === 'CLOUDFLARE_R2_REQUIRED' &&
        uploadDirAfter === uploadDirBefore &&
        dataUriTutRes.status === 400 &&
        noR2SaveRes.status === 503 &&
        noR2SaveJson?.code === 'CLOUDFLARE_R2_REQUIRED',
      'Tutorial Video Strict R2: blocks local disk fallback with HTTP 503 CLOUDFLARE_R2_REQUIRED and rejects inline data URI'
    );

    // Verify Publish / Unpublish / Cold Start / Delete persistence when R2 public base URL is configured
    const prevR2Pub = process.env.R2_PUBLIC_BASE_URL;
    process.env.R2_PUBLIC_BASE_URL = 'https://pub-test.r2.dev';
    try {
      const r2TutUrl = 'https://pub-test.r2.dev/tutorials/create_own_walkthrough.mp4';
      const draftSaveRes = await fetch(`${baseUrl}/api/admin/faceswap/tutorial-video`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`
        },
        body: JSON.stringify({
          videoUrl: r2TutUrl,
          title: 'Create Own Hindi Guide',
          isPublished: false
        })
      });
      const cfgWhenDraft = await (await fetch(`${baseUrl}/api/faceswap/config`)).json();

      const pubSaveRes = await fetch(`${baseUrl}/api/admin/faceswap/tutorial-video`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`
        },
        body: JSON.stringify({
          videoUrl: r2TutUrl,
          title: 'Create Own Hindi Guide',
          isPublished: true
        })
      });
      const cfgWhenPub = await (await fetch(`${baseUrl}/api/faceswap/config`)).json();

      const coldTutDb = new ProductionDatabase(undefined, {
        firestoreOverride: mockFirestore,
        persistToDisk: false
      });
      await coldTutDb.loadAuthoritativeFromFirestore();
      const hydratedTut = coldTutDb.getFaceSwapTutorialConfig(true);

      const delTutRes = await fetch(`${baseUrl}/api/admin/faceswap/tutorial-video`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      const cfgAfterDel = await (await fetch(`${baseUrl}/api/faceswap/config`)).json();

      assert(
        draftSaveRes.status === 200 &&
          !cfgWhenDraft.createOwnTutorial?.isPublished &&
          !cfgWhenDraft.createOwnTutorial?.videoUrl &&
          pubSaveRes.status === 200 &&
          cfgWhenPub.createOwnTutorial?.videoUrl === r2TutUrl &&
          cfgWhenPub.createOwnTutorial?.isPublished === true &&
          cfgWhenPub.createOwnTutorial?.storageProvider === 'cloudflare_r2' &&
          hydratedTut?.videoUrl === r2TutUrl &&
          delTutRes.status === 200 &&
          !cfgAfterDel.createOwnTutorial?.isPublished &&
          !cfgAfterDel.createOwnTutorial?.videoUrl,
        'Tutorial Video Lifecycle: Admin publish/unpublish visibility, R2 provider metadata, Firestore cold-start hydration, and delete cleanup verified'
      );
    } finally {
      if (prevR2Pub === undefined) delete process.env.R2_PUBLIC_BASE_URL;
      else process.env.R2_PUBLIC_BASE_URL = prevR2Pub;
    }

    // TEST 10: Multi-Photo FaceSwap (1, 4, 8 Reference Photos) + > 8 Rejection + Couple Person A/B Mapping
    const { HiggsfieldGenjutsuAdapter } = await import('../src/services/ai/faceSwapAdapter.ts');
    const prevHfKey = process.env.HIGGSFIELD_API_KEY;
    const prevHfSec = process.env.HIGGSFIELD_API_SECRET;
    const prevHfBilling = process.env.HIGGSFIELD_BILLING_VERIFIED;
    const prevHfEnabled = process.env.ENABLE_GENJUTSU_CUSTOMER_GENERATION;
    process.env.HIGGSFIELD_API_KEY = 'test_hf_key';
    process.env.HIGGSFIELD_API_SECRET = 'test_hf_secret';
    process.env.HIGGSFIELD_BILLING_VERIFIED = 'true';
    process.env.ENABLE_GENJUTSU_CUSTOMER_GENERATION = 'true';

    try {
      const adapter = new HiggsfieldGenjutsuAdapter();
      const capturedBodies: any[] = [];
      const fakeFetch: typeof fetch = (async (_url: any, init: any) => {
        capturedBodies.push(JSON.parse(String(init?.body || '{}')));
        return {
          ok: true,
          status: 200,
          json: async () => ({ request_id: `req_test_${capturedBodies.length}` })
        } as any;
      }) as any;

      for (const count of [1, 4, 8]) {
        const imgs = Array.from({ length: count }, (_, i) => `https://cdn.example.com/face_${count}_${i + 1}.jpg`);
        await adapter.submitFaceSwapJob(
          {
            videoUrl: 'https://cdn.example.com/driving.mp4',
            imageUrls: imgs,
            model: 'hf_mult_motion_control_flash',
            workflow: 'MOTION_TRANSFER',
            resolution: '480p',
            isCouple: false
          },
          fakeFetch
        );
      }

      // Couple dual identity Person A / Person B test
      await adapter.submitFaceSwapJob(
        {
          videoUrl: 'https://cdn.example.com/couple_driving.mp4',
          imageUrls: [
            'https://cdn.example.com/person_a.jpg',
            'https://cdn.example.com/person_b.jpg'
          ],
          inputMedia: [
            { slotId: 'partner_1', role: 'person_a', type: 'image', media: 'https://cdn.example.com/person_a.jpg' },
            { slotId: 'partner_2', role: 'person_b', type: 'image', media: 'https://cdn.example.com/person_b.jpg' }
          ],
          model: 'hf_mult_motion_control_flash',
          workflow: 'MOTION_TRANSFER',
          resolution: '480p',
          isCouple: true
        },
        fakeFetch
      );

      let missingPartnerBlocked = false;
      try {
        await adapter.submitFaceSwapJob(
          {
            videoUrl: 'https://cdn.example.com/couple_driving.mp4',
            imageUrls: ['https://cdn.example.com/person_a.jpg'],
            model: 'hf_mult_motion_control_flash',
            workflow: 'MOTION_TRANSFER',
            resolution: '480p',
            isCouple: true
          },
          fakeFetch
        );
      } catch (e: any) {
        missingPartnerBlocked = /MISSING_PARTNER_PHOTO|INVALID_COUPLE_SLOTS/i.test(String(e?.message || ''));
      }

      assert(
        capturedBodies[0]?.image_urls?.length === 1 &&
          capturedBodies[1]?.image_urls?.length === 4 &&
          capturedBodies[2]?.image_urls?.length === 8 &&
          capturedBodies[3]?.image_urls?.length === 2 &&
          String(capturedBodies[3]?.prompt || '').includes('COUPLE DUAL IDENTITY TRANSFORMATION') &&
          missingPartnerBlocked,
        'FaceSwap Provider Payload Mapping: preserves exact 1, 4, and 8 face reference photos plus strict Couple Person A/B dual identity mapping'
      );

      // Verify /api/faceswap/generate fails fast with HTTP 400 TOO_MANY_FACE_REFERENCES when > 8 photos are submitted
      const nineFacesRes = await fetch(`${baseUrl}/api/faceswap/generate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`
        },
        body: JSON.stringify({
          sourceVideoUrl: 'https://cdn.example.com/driving.mp4',
          durationSeconds: 4,
          faceReferenceUrls: Array.from({ length: 9 }, (_, i) => `https://cdn.example.com/f_${i + 1}.jpg`)
        })
      });
      const nineFacesJson = await nineFacesRes.json();

      // Verify /api/generations/create rejects > 8 photos on Single-Person FaceSwap template
      await db.addTemplate({
        id: 'tpl_faceswap_single_test',
        title: 'Test Single FaceSwap',
        type: 'video',
        category: 'Trending',
        cover: 'https://cdn.example.com/after.mp4',
        preview: 'https://cdn.example.com/after.mp4',
        drivingVideoUrl: 'https://cdn.example.com/driving.mp4',
        description: 'Test',
        aspectRatio: '9:16',
        inputType: 'IMAGE_AND_TEXT',
        requiredInputs: [{ id: 'user_face', label: 'Face', type: 'image', isRequired: true }],
        creditCost: 45,
        durationSeconds: 4,
        resolutionLabel: '480p',
        engine: 'AI_GENERATION',
        provider: 'higgsfield',
        adapter: 'faceSwapAdapter',
        model: 'hf_mult_motion_control_flash',
        workflow: 'MOTION_TRANSFER',
        isFaceSwap: true,
        readinessStatus: 'VERIFIED',
        isActive: true,
        sortOrder: 1,
        tags: ['Face Swap'],
        sampleResult: 'https://cdn.example.com/after.mp4',
        recipe: {
          provider: 'higgsfield',
          adapter: 'faceSwapAdapter',
          model: 'hf_mult_motion_control_flash',
          workflow: 'MOTION_TRANSFER',
          prompt: 'Seamless identity transfer preserving motion, framing, and lighting.',
          drivingVideoUrl: 'https://cdn.example.com/driving.mp4'
        } as any,
        executionRecipe: {
          provider: 'higgsfield',
          adapter: 'faceSwapAdapter',
          model: 'hf_mult_motion_control_flash',
          workflow: 'MOTION_TRANSFER',
          masterPrompt: 'Seamless identity transfer preserving motion, framing, and lighting.',
          drivingVideoUrl: 'https://cdn.example.com/driving.mp4'
        } as any
      } as any);

      const nineTplGenRes = await fetch(`${baseUrl}/api/generations/create`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${customerToken}`
        },
        body: JSON.stringify({
          templateId: 'tpl_faceswap_single_test',
          inputMediaUrls: Array.from({ length: 9 }, () => 'data:image/jpeg;base64,ZmFjZQ=='),
          options: { resolution: '480p', durationSeconds: 4, model: 'hf_mult_motion_control_flash' }
        })
      });
      const nineTplGenJson = await nineTplGenRes.json();

      assert(
        nineFacesRes.status === 400 &&
          nineFacesJson?.code === 'TOO_MANY_FACE_REFERENCES' &&
          nineTplGenRes.status === 400 &&
          nineTplGenJson?.code === 'TOO_MANY_FACE_REFERENCES',
        'FaceSwap 8-Photo Guard: rejects > 8 photos with HTTP 400 TOO_MANY_FACE_REFERENCES on both /api/faceswap/generate and /api/generations/create'
      );

      // Verify regular Photo template and Couple template slot resolution remain untouched
      const { resolveTemplateInputSlots } = await import('../src/services/validation/templateReadiness.ts');
      const photoSlots = resolveTemplateInputSlots({
        id: 'tpl_photo_test',
        title: 'Photo Portrait',
        type: 'photo',
        category: 'Portrait',
        cover: 'https://cdn.example.com/cover.jpg',
        preview: 'https://cdn.example.com/cover.jpg',
        description: 'Portrait',
        aspectRatio: '9:16',
        inputType: 'IMAGE_ONLY',
        requiredInputs: [{ id: 'user_photo', label: 'Upload Your Photo', type: 'image', isRequired: true }],
        creditCost: 10,
        engine: 'AI_GENERATION',
        sortOrder: 1,
        isActive: true,
        tags: []
      } as any);
      const coupleSlots = resolveTemplateInputSlots({
        id: 'tpl_couple_test',
        title: 'Couple Dance',
        type: 'video',
        category: 'Couple',
        isCouple: true,
        isFaceSwap: true,
        cover: 'https://cdn.example.com/c.mp4',
        preview: 'https://cdn.example.com/c.mp4',
        description: 'Couple',
        aspectRatio: '9:16',
        inputType: 'IMAGE_ONLY',
        requiredInputs: [
          { id: 'partner_1', slotId: 'partner_1', role: 'person_a', label: 'Your Photo', type: 'image', isRequired: true },
          { id: 'partner_2', slotId: 'partner_2', role: 'person_b', label: 'Partner Photo', type: 'image', isRequired: true }
        ],
        creditCost: 45,
        engine: 'AI_GENERATION',
        sortOrder: 1,
        isActive: true,
        tags: []
      } as any);
      assert(
        photoSlots.length === 1 &&
          photoSlots[0].type === 'image' &&
          coupleSlots.length === 2 &&
          coupleSlots[0].id === 'partner_1' &&
          coupleSlots[1].id === 'partner_2',
        'Slot Preservation: regular Photo template slots and Couple Person A/B slots remain completely untouched'
      );
    } finally {
      if (prevHfKey === undefined) delete process.env.HIGGSFIELD_API_KEY;
      else process.env.HIGGSFIELD_API_KEY = prevHfKey;
      if (prevHfSec === undefined) delete process.env.HIGGSFIELD_API_SECRET;
      else process.env.HIGGSFIELD_API_SECRET = prevHfSec;
      if (prevHfBilling === undefined) delete process.env.HIGGSFIELD_BILLING_VERIFIED;
      else process.env.HIGGSFIELD_BILLING_VERIFIED = prevHfBilling;
      if (prevHfEnabled === undefined) delete process.env.ENABLE_GENJUTSU_CUSTOMER_GENERATION;
      else process.env.ENABLE_GENJUTSU_CUSTOMER_GENERATION = prevHfEnabled;
    }

    // TEST 11: Canonical Firebase Project Lock Verification (Report exact config state without altering lock)
    const lockCheck = evaluateDatabaseLock({
      configuredProjectId: fbCfg.projectId,
      configuredDatabaseId: fbCfg.firestoreDatabaseId
    });
    assert(
      fbCfg.projectId === 'ai-prime-studio' && String(fbCfg.messagingSenderId) === '855598524398',
      `Firebase Identity Check: projectId=${fbCfg.projectId}, messagingSenderId=${fbCfg.messagingSenderId}, workspace firestoreDatabaseId=${fbCfg.firestoreDatabaseId} (configStatus=${lockCheck.configStatus}, blocked=${lockCheck.blocked})`
    );
    if (lockCheck.blocked) {
      console.warn(`[WORKSPACE CONFIG CONFLICT REPORTED]: ${lockCheck.reason}`);
    }

    // TEST 12: Preview Server Warmup ("Starting Server...") vs SSO HTML Interception & Session Retry Recovery
    const { safeParseJsonResponse } = await import('../src/context/AppContext.tsx');
    const { exchangeFirebaseSessionWithRetry } = await import('../src/utils/authSession.ts');
    const { getLiveAlerts } = await import('../src/services/monitoring/cloudMonitoring.ts');

    const startingServerRes = new Response(
      '<!doctype html><html><head><title>Starting Server...</title></head><body><div>Starting your dev session, please wait...</div></body></html>',
      { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
    );
    const parsedStartup = await safeParseJsonResponse(startingServerRes);
    const realSsoRes = new Response(
      '<!doctype html><html><head><title>Sign in - Google Accounts</title></head><body>accounts.google.com</body></html>',
      { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
    );
    const parsedSso = await safeParseJsonResponse(realSsoRes);

    assert(
      parsedStartup.ok === false &&
        parsedStartup.isHtml === true &&
        parsedStartup.isStartupHtml === true &&
        parsedStartup.isRetryable === true &&
        !String(parsedStartup.error || '').includes('HTML login/auth page') &&
        parsedSso.isHtml === true &&
        parsedSso.isStartupHtml === false &&
        String(parsedSso.error || '').includes('HTML login/auth page'),
      'Warmup HTML Detection: distinguishes "Starting Server..." warmup from real SSO login interception'
    );

    const origFetch = globalThis.fetch;
    let sessionCallCount = 0;
    try {
      globalThis.fetch = (async () => {
        sessionCallCount += 1;
        if (sessionCallCount <= 2) {
          return new Response(
            '<!doctype html><html><head><title>Starting Server...</title></head><body>Starting session...</body></html>',
            { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            cloudPersisted: true,
            token: 'recovered_tok_1',
            user: { id: 'usr_rec_1', email: 'rec@example.com' }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }) as typeof fetch;

      const retryRecovered = await exchangeFirebaseSessionWithRetry({ idToken: 'fake_jwt' }, 4);
      assert(
        retryRecovered.ok === true &&
          retryRecovered.data?.token === 'recovered_tok_1' &&
          sessionCallCount === 3,
        'Session Exchange Recovery: retries transparently through transient "Starting Server..." HTTP 200 HTML warmup responses'
      );
    } finally {
      globalThis.fetch = origFetch;
    }

    const reportWarmupRes = await fetch(`${baseUrl}/api/errors/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vector: 'AUTH_LOGIN_FAILURE',
        severity: 'ERROR',
        message: 'Preview/gateway proxy intercepted the API request with an HTML login/auth page (Starting Server..., HTTP 200).',
        errorStage: 'google_signin_session_exchange',
        endpoint: '/api/auth/firebase-session'
      })
    });
    const reportWarmupJson = await reportWarmupRes.json();
    const warmupAlerts = getLiveAlerts().active.filter((a) => a.correlationId === reportWarmupJson.correlationId);
    assert(
      reportWarmupRes.status === 200 &&
        warmupAlerts.length === 1 &&
        warmupAlerts[0].severity === 'WARNING' &&
        warmupAlerts[0].errorStage === 'preview_server_warmup',
      'Stale-Client Warmup Guard: /api/errors/report downgrades cached "Starting Server..." AUTH_LOGIN_FAILURE reports to WARNING'
    );
  } finally {
    __setServerTestDeps();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\n=== CUSTOMER UX IMPROVEMENTS VERIFICATION: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

runCustomerUxVerification().catch((err) => {
  console.error('[FATAL TEST ERROR]', err);
  process.exit(1);
});
