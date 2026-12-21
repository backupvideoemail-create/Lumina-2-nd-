import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err: any) {
    failed += 1;
    console.error(`FAIL: ${name} -> ${err?.message || err}`);
  }
}

function createMockStorage(mode: 'ok' | 'throw' | 'drop') {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      if (mode === 'throw') throw new Error('storage blocked');
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, val: string) {
      if (mode === 'throw') throw new Error('storage blocked');
      if (mode === 'drop') return; // silently drops write to test read-back check
      map.set(key, String(val));
    },
    removeItem(key: string) {
      if (mode === 'throw') throw new Error('storage blocked');
      map.delete(key);
    },
    clear() {
      map.clear();
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    get length() {
      return map.size;
    }
  } as Storage;
}

async function run() {
  // 1. Firebase initializeAuth (browserPopupRedirectResolver + IndexedDB-first) & no-downgrade persistence chain
  await test('firebaseClient initializes single Auth with browserPopupRedirectResolver, IndexedDB-first chain, and never downgrades active IndexedDB', async () => {
    const src = read('src/services/firebase/firebaseClient.ts');
    assert.match(src, /import\s*\{[\s\S]*initializeAuth[\s\S]*\}\s*from\s*'firebase\/auth'/);
    assert.match(src, /import\s*\{[\s\S]*browserPopupRedirectResolver[\s\S]*\}\s*from\s*'firebase\/auth'/);
    assert.match(src, /import\s*\{[\s\S]*indexedDBLocalPersistence[\s\S]*\}\s*from\s*'firebase\/auth'/);
    assert.match(src, /export\s*\{[\s\S]*indexedDBLocalPersistence[\s\S]*\}/);
    assert.match(src, /popupRedirectResolver:\s*browserPopupRedirectResolver/);
    assert.match(src, /persistence:\s*\[\s*indexedDBLocalPersistence,\s*browserLocalPersistence,\s*browserSessionPersistence\s*\]/);
    assert.ok(
      !/export const authPersistencePromise[\s\S]{0,200}setPersistence\(auth,\s*browserLocalPersistence\)/.test(src),
      'Module load must never call setPersistence(auth, browserLocalPersistence)'
    );
    assert.ok(
      !/export async function ensureAuthLocalPersistence[\s\S]{0,300}setPersistence\(auth,\s*browserLocalPersistence\)/.test(src),
      'ensureAuthLocalPersistence must never downgrade active IndexedDB to browserLocalPersistence'
    );
    assert.match(src, /getFirebaseAuthDiagnosticSnapshot/);

    const mod = await import('../src/services/firebase/firebaseClient');

    // Already-active IndexedDB persistence must be preserved without calling setPersistence hooks
    const rActive = await mod.ensureAuthBestPersistence({
      initialStatus: { persisted: true, durable: true, mode: 'local', storageKind: 'indexedDBLocal' },
      applyIndexedDb: async () => { throw new Error('must not re-apply when IDB already active'); },
      applyLocal: async () => { throw new Error('must not downgrade IDB to browserLocal'); },
      applySession: async () => { throw new Error('must not downgrade to session'); }
    });
    assert.equal(rActive.mode, 'local');
    assert.equal(rActive.storageKind, 'indexedDBLocal');
    assert.equal(rActive.durable, true);

    // IndexedDB-first fallback chain when no durable persistence is active yet
    const r1 = await mod.ensureAuthBestPersistence({
      applyIndexedDb: async () => {},
      applyLocal: async () => { throw new Error('should not downgrade to browserLocal when IDB succeeds'); },
      applySession: async () => { throw new Error('should not hit session'); }
    });
    assert.equal(r1.mode, 'local');
    assert.equal(r1.storageKind, 'indexedDBLocal');
    assert.equal(r1.durable, true);

    const r2 = await mod.ensureAuthBestPersistence({
      applyIndexedDb: async () => { throw new Error('idb blocked'); },
      applyLocal: async () => {},
      applySession: async () => { throw new Error('should not hit session'); }
    });
    assert.equal(r2.mode, 'local');
    assert.equal(r2.storageKind, 'browserLocal');
    assert.equal(r2.durable, true);

    const r3 = await mod.ensureAuthBestPersistence({
      applyIndexedDb: async () => { throw new Error('idb blocked'); },
      applyLocal: async () => { throw new Error('local blocked'); },
      applySession: async () => {}
    });
    assert.equal(r3.mode, 'session');
    assert.equal(r3.storageKind, 'browserSession');
    assert.equal(r3.durable, false);
    assert.ok(r3.warning && r3.warning.length > 10);

    const r4 = await mod.ensureAuthBestPersistence({
      applyIndexedDb: async () => { throw new Error('idb blocked'); },
      applyLocal: async () => { throw new Error('local blocked'); },
      applySession: async () => { throw new Error('session blocked'); }
    });
    assert.equal(r4.mode, 'none');
    assert.equal(r4.persisted, false);

    // detectActiveAuthPersistenceStatus correctly distinguishes IndexedDBLocal vs BrowserLocal
    const dIdb = mod.detectActiveAuthPersistenceStatus({
      persistenceManager: { persistence: { type: 'LOCAL', dbPromise: Promise.resolve(null), constructor: { name: 'IndexedDBLocalPersistence' } } }
    });
    assert.equal(dIdb.storageKind, 'indexedDBLocal');
    assert.equal(dIdb.durable, true);

    const dLocal = mod.detectActiveAuthPersistenceStatus({
      persistenceManager: { persistence: { type: 'LOCAL', constructor: { name: 'BrowserLocalPersistence' } } }
    });
    assert.equal(dLocal.storageKind, 'browserLocal');
    assert.equal(dLocal.durable, true);
  });

  // 2. authSession read-back verification + non-PII diagnostics
  await test('authSession verifies setItem read-back and falls back honestly without leaking raw tokens', async () => {
    const authSession = await import('../src/utils/authSession');
    const origWindow = (globalThis as any).window;
    const origLocal = (globalThis as any).localStorage;
    const origSession = (globalThis as any).sessionStorage;

    try {
      // Case A: normal durable localStorage
      (globalThis as any).window = { location: { origin: 'https://test.example' } };
      (globalThis as any).localStorage = createMockStorage('ok');
      (globalThis as any).sessionStorage = createMockStorage('ok');
      const okRes = authSession.setStoredSessionToken('tok_secret_123', 'local');
      assert.equal(okRes.effectiveMode, 'local');
      assert.equal(okRes.readBackVerified, true);
      assert.equal(okRes.persisted, true);
      assert.equal(authSession.getStoredPersistenceMode(), 'local');
      const diagA = authSession.getSessionStorageDiagnostics();
      assert.equal(diagA.persistenceMode, 'LOCAL');
      assert.equal(diagA.backendTokenPresent, true);
      assert.equal(diagA.storageReadBackVerified, true);
      assert.ok(!JSON.stringify(diagA).includes('tok_secret_123'), 'diagnostic must never leak token');

      // Case B: localStorage silently drops write -> read-back catches it and falls back to sessionStorage
      (globalThis as any).localStorage = createMockStorage('drop');
      (globalThis as any).sessionStorage = createMockStorage('ok');
      const dropRes = authSession.setStoredSessionToken('tok_secret_456', 'local');
      assert.equal(dropRes.effectiveMode, 'session');
      assert.equal(dropRes.readBackVerified, true);
      const diagB = authSession.getSessionStorageDiagnostics();
      assert.equal(diagB.persistenceMode, 'SESSION');
      assert.ok(!JSON.stringify(diagB).includes('tok_secret_456'));

      // Case C: both storages throw -> returns none honestly
      (globalThis as any).localStorage = createMockStorage('throw');
      (globalThis as any).sessionStorage = createMockStorage('throw');
      const noneRes = authSession.setStoredSessionToken('tok_secret_789', 'local');
      assert.equal(noneRes.effectiveMode, 'none');
      assert.equal(noneRes.readBackVerified, false);
      assert.equal(noneRes.persisted, false);

      // Clear works cleanly
      (globalThis as any).localStorage = createMockStorage('ok');
      (globalThis as any).sessionStorage = createMockStorage('ok');
      authSession.clearStoredSessionToken();
      assert.equal(authSession.getStoredSessionToken(), null);
    } finally {
      (globalThis as any).window = origWindow;
      (globalThis as any).localStorage = origLocal;
      (globalThis as any).sessionStorage = origSession;
    }
  });

  // 3. AppContext race-condition & transient-error protection
  await test('AppContext waits for initial Firebase auth restoration, uses cached-first recovery without sticky downgrade, and preserves session on transient errors', () => {
    const src = read('src/context/AppContext.tsx');
    assert.match(src, /authInitializedRef/);
    assert.match(src, /waitForInitialFirebaseAuth/);
    assert.match(src, /authPersistencePromise/);
    assert.match(src, /if \(!authInitializedRef\.current\)/);
    assert.match(src, /await waitForInitialFirebaseAuth\(6000\);[\s\S]{0,200}attemptFirebaseSessionRecovery\(stage,\s*\{\s*allowRetryForSameUid:\s*true\s*\}\)/);
    assert.match(src, /fbUser\.getIdToken\(useForcedRefresh\)/);
    assert.match(src, /recovered\.status === 401 && !useForcedRefresh[\s\S]{0,120}fbUser\.getIdToken\(true\)/);
    assert.ok(!src.includes('getStoredPersistenceMode()'), 'Recovery must not reuse stale session/none mode when durable local succeeds');
    assert.match(src, /adminCheckRes\.status === 401 \|\|[\s\S]{0,120}adminCheckRes\.status === 403/);
    assert.match(src, /Preserving current admin state/);
    assert.match(src, /authDiagnostic/);
    assert.match(src, /authPersistenceWarning/);
    // Make sure hooks remain safe and no raw token is logged
    assert.ok(!src.includes('console.log(token)') && !src.includes('console.log(activeToken)'));
    // Startup restoration loading state prevents temporary Guest/Sign-In flash
    assert.match(src, /authRestoring:\s*boolean/);
    assert.match(src, /useState<boolean>\(true\)/);
    assert.match(src, /setAuthRestoring\(false\)/);
    const drawerSrc = read('src/components/Drawer.tsx');
    assert.match(drawerSrc, /authRestoring/);
    assert.match(drawerSrc, /Restoring session/);
    const profileSrc = read('src/views/ProfileView.tsx');
    assert.match(profileSrc, /authRestoring && !user/);
    assert.match(profileSrc, /Restoring your session/);
    assert.match(profileSrc, /\) : authRestoring \?/);
    const bottomNavSrc = read('src/components/BottomNav.tsx');
    assert.match(bottomNavSrc, /!user && !authRestoring/);
  });

  // 4. Backend /api/auth/me separates transient 503 from 401
  await test('server.ts /api/auth/me distinguishes transient 503 from confirmed 401', () => {
    const serverSrc = read('server.ts');
    assert.match(serverSrc, /SESSION_SYNC_RETRYABLE/);
    assert.match(serverSrc, /app\.get\('\/api\/admin\/templates\/quarantined',\s*requireAdmin/);
  });

  // 5. Task 2: Back navigation + scoped popstate + zero logout side effects
  await test('TemplateManagerModal, AdminDashboardModal, and App.tsx implement safe hierarchical Back navigation', () => {
    const tm = read('src/components/TemplateManagerModal.tsx');
    const ad = read('src/components/AdminDashboardModal.tsx');
    const app = read('src/App.tsx');

    assert.match(tm, /onBackToParent\?: \(\) => void/);
    assert.match(tm, /handleStudioBack/);
    assert.match(tm, /__luminaContentStudioGuard/);
    assert.match(tm, /showUnsavedDiscardModal/);
    assert.match(tm, /Discard Unsaved Changes\?/);
    assert.ok(!tm.includes('window.confirm('), 'Must use in-app confirmation modal instead of window.confirm');
    // Hooks MUST appear before `if (!isOpen) return null;`
    const hookIdx = tm.indexOf('const handleStudioBack = useCallback');
    const earlyReturnIdx = tm.indexOf('if (!isOpen) return null;');
    assert.ok(hookIdx > 0 && earlyReturnIdx > 0 && hookIdx < earlyReturnIdx, 'handleStudioBack hook must be before early return');
    // Back handlers must NEVER call logout or clearStoredSessionToken
    const tmBackBlock = tm.slice(tm.indexOf('const handleStudioBack ='), tm.indexOf('const handleCloseButton ='));
    assert.ok(!tmBackBlock.includes('logout') && !tmBackBlock.includes('clearStoredSessionToken'));

    assert.match(ad, /handleDashboardBack/);
    assert.match(ad, /__luminaAdminDashboardGuard/);
    assert.match(ad, /onOpenContentStudio/);
    const adBackBlock = ad.slice(ad.indexOf('const handleDashboardBack ='), ad.indexOf('const handleDashboardBack =') + 250);
    assert.ok(!adBackBlock.includes('logout') && !adBackBlock.includes('clearStoredSessionToken'));

    assert.match(app, /returnToAdminDashboard/);
    assert.match(app, /onBackToParent=/);
    assert.match(app, /onOpenContentStudio=/);
  });

  // 6. Task 3: Quarantine Alert Details reuses existing endpoint read-only
  await test('TemplateManagerModal Quarantine banner opens read-only details modal using GET /api/admin/templates/quarantined', () => {
    const tm = read('src/components/TemplateManagerModal.tsx');
    assert.match(tm, /fetch\('\/api\/admin\/templates\/quarantined'/);
    assert.match(tm, /View Details/);
    assert.match(tm, /Loading quarantined templates\.\.\./);
    assert.match(tm, /Failed to Load Quarantine List/);
    assert.match(tm, /No Quarantined Templates Found/);
    assert.match(tm, /Validation Failure Reason/);
    assert.match(tm, /Quarantined At:/);
    assert.match(tm, /Inspect in Editor/);
    assert.match(tm, /never auto-published, auto-repaired, or deleted here/);
  });

  // 7. Task 4: Admin Workspace Scroll (header pinned, banner + tabs inside vertical scroll flow)
  await test('TemplateManagerModal and AdminDashboardModal place navigation tabs inside unified vertical scroll flow', () => {
    const tm = read('src/components/TemplateManagerModal.tsx');
    assert.match(tm, /ref=\{workspaceScrollRef\} className="flex-1 min-h-0 overflow-y-auto overscroll-contain no-scrollbar"/);
    const tabsSectionIdx = tm.indexOf('Studio Navigation Tabs (Inside Vertical Scroll Flow');
    const scrollWrapIdx = tm.indexOf('ref={workspaceScrollRef}');
    assert.ok(scrollWrapIdx > 0 && tabsSectionIdx > scrollWrapIdx, 'Main tabs must sit inside unified scroll wrapper');
    const tabsClassWindow = tm.slice(tabsSectionIdx, tabsSectionIdx + 240);
    assert.ok(!tabsClassWindow.includes('shrink-0'), 'Navigation tabs wrapper must NOT have shrink-0');

    // All 6 tabs remain intact
    for (const label of ['Templates (', 'Provider Catalog', 'Hero Banners', 'Pricing Banner', 'Face Swap', 'Adapter Audit']) {
      assert.ok(tm.includes(label), `Missing tab label: ${label}`);
    }

    const ad = read('src/components/AdminDashboardModal.tsx');
    const adScrollIdx = ad.indexOf('Unified Scrollable Workspace');
    const adTablistIdx = ad.indexOf('role="tablist"');
    assert.ok(adScrollIdx > 0 && adTablistIdx > adScrollIdx, 'AdminDashboard tablist must sit inside unified scroll wrapper');
    const adTablistSlice = ad.slice(adTablistIdx, adTablistIdx + 260);
    assert.ok(!adTablistSlice.includes('shrink-0'), 'AdminDashboard tablist must NOT have shrink-0');
  });

  console.log(`\nSUMMARY: ${passed} PASSED, ${failed} FAILED`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
