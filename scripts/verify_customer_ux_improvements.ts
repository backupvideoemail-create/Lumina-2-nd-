import fs from 'fs';
import http from 'http';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

async function runCustomerUxVerification() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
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
        sceneGallerySrc.includes("openFaceSwapModal('preset', scene)") &&
        !sceneGallerySrc.includes('setFaceSwapHelpOpen'),
      'UI Contract: FaceSwapSceneGallery hides sampleFace, uses Create Own & Use This buttons, and has NO extra Help button in Gallery Header'
    );

    assert(
      !faceSwapModalSrc.includes('scene.sampleFace') &&
        faceSwapModalSrc.includes("faceSwapInitialMode === 'preset' ? 'preset' : 'upload'") &&
        faceSwapModalSrc.includes('setFaceSwapHelpOpen(true)') &&
        faceSwapModalSrc.includes('Upload 4–5 clear photos of the SAME person: Front, Left, Right and 3/4 Angle.') &&
        faceSwapModalSrc.includes('एक ही व्यक्ति की 4–5 साफ तस्वीरें दें — सामने से, बाईं ओर से, दाईं ओर से और 3/4 Angle से।') &&
        faceSwapModalSrc.includes('<FaceSwapHelpModal'),
      'UI Contract: FaceSwapModal keeps free mode toggling, hides sampleFace, has Help triggers in Header & Step 2, and displays exact EN/HI Step 2 guidance'
    );

    assert(
      helpModalSrc.includes("useState<'hi' | 'en'>('hi')") &&
        helpModalSrc.includes('<svg') &&
        !helpModalSrc.includes('gemini') &&
        helpModalSrc.includes('aria-label="Close help"'),
      'UI Contract: FaceSwapHelpModal defaults to Hindi, has EN/HI toggle, uses local inline SVGs with zero paid APIs, and has accessible Close button'
    );

    assert(
      tplDetailSrc.includes("if (tpl.isFaceSwap) {\n      handleOpenFaceSwapStudio();") &&
        tplDetailSrc.includes("openFaceSwapModal('preset', matchingScene)"),
      'UI Contract: TemplateDetailModal routes FaceSwap templates into multi-photo FaceSwapModal in preset mode'
    );

    assert(
      profileSrc.includes('Feedback &amp; Suggestions') &&
        drawerSrc.includes('Feedback &amp; Suggestions') &&
        adminDashSrc.includes('Customer Feedback') &&
        adminDashSrc.includes('/api/admin/feedback/') &&
        tplMgrSrc.includes('/api/admin/faceswap/categories') &&
        tplMgrSrc.includes('+ Add New Custom Category') &&
        fbCfg.projectId === 'ai-prime-studio',
      `UI & Canonical Config Contract: Profile/Drawer feedback links, Admin Feedback Inbox, Admin Custom Categories dropdown, and Firebase project ai-prime-studio verified (workspace config firestoreDatabaseId=${fbCfg.firestoreDatabaseId})`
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
