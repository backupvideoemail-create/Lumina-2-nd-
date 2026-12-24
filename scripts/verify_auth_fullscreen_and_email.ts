import fs from 'fs';
import http from 'http';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

async function runAuthFullscreenAndEmailTests() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { PHONE_AUTH_ENABLED, EMAIL_PASSWORD_AUTH_ENABLED, AUTH_POLICY } = await import('../src/config/authConfig.ts');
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

  // Block outbound external network calls so zero live API / billing calls happen
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (urlStr.startsWith('http://127.0.0.1:') || urlStr.startsWith('http://localhost:')) {
      return originalFetch(input as any, init);
    }
    throw new Error(`Blocked external network call in isolated auth test: ${urlStr}`);
  }) as typeof fetch;

  const root = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  // 1. Canonical Firebase Lock intact
  const fbConfig = JSON.parse(read('firebase-applet-config.json'));
  assert(fbConfig.projectId === 'ai-prime-studio', 'Canonical Firebase projectId locked to ai-prime-studio');
  assert(String(fbConfig.messagingSenderId) === '855598524398', 'Canonical Firebase project number locked to 855598524398');
  assert((fbConfig.firestoreDatabaseId || '(default)') === '(default)', 'Canonical Firestore DB locked to (default)');

  // 2. Default-OFF feature flags preserve Google-only mode until Owner verifies Console
  assert(PHONE_AUTH_ENABLED === false, 'PHONE_AUTH_ENABLED defaults to false');
  assert(EMAIL_PASSWORD_AUTH_ENABLED === false, 'EMAIL_PASSWORD_AUTH_ENABLED defaults to false');
  assert(AUTH_POLICY.googleOnly === true, 'AUTH_POLICY.googleOnly remains true while both optional flags are OFF');
  assert(AUTH_POLICY.emailPasswordEnabled === false, 'AUTH_POLICY.emailPasswordEnabled defaults to false');

  // 3. Workstream A — Fullscreen Cinematic Ribbon CSS & JSX Contracts
  const heroCss = read('src/components/AuthAnimatedHero.css');
  const heroTsx = read('src/components/AuthAnimatedHero.tsx');
  const modalTsx = read('src/components/AuthModal.tsx');

  assert(heroCss.includes('.authfx-viewport') && heroCss.includes('min-height: 100dvh;'), 'AuthAnimatedHero.css defines full-viewport 100dvh container');
  assert(heroCss.includes('#07080c') && heroCss.includes('touch-action: pan-y;'), 'AuthAnimatedHero.css enforces #07080C black base and touch-action: pan-y');
  assert(heroCss.includes('.authfx-ribbon-stage') && heroCss.includes('.authfx-login-overlay') && heroCss.includes('.authfx-login-card'), 'AuthAnimatedHero.css defines ribbon stage, overlay, and floating card classes');
  assert(heroCss.includes('pointer-events: none;'), 'AuthAnimatedHero.css keeps .authfx-ribbon-stage non-interactive (pointer-events: none)');
  assert(
    heroCss.includes('authfx-idle-flow-a 28s ease-in-out infinite alternate') &&
      heroCss.includes('authfx-idle-flow-b 32s ease-in-out infinite alternate') &&
      heroCss.includes('@media (max-width: 600px)'),
    'AuthAnimatedHero.css uses only two slow idle animations and reduces further on mobile (max-width: 600px)'
  );
  assert(
    heroCss.includes('backdrop-filter: blur(8px) saturate(120%);') &&
      heroCss.includes('-webkit-backdrop-filter: blur(8px) saturate(120%);'),
    'AuthAnimatedHero.css uses lighter login card backdrop-filter (blur(8px) saturate(120%))'
  );
  assert(
    !heroCss.includes('--authfx-far-x') &&
      !heroCss.includes('--authfx-mid-x') &&
      !heroCss.includes('--authfx-near-x') &&
      !heroCss.includes('authfx-is-pulsing') &&
      !heroCss.includes('authfx-tap-pulse') &&
      !heroCss.includes('blur(68px)') &&
      !heroCss.includes('authfx-aura') &&
      !heroCss.includes('authfx-plane-pulse'),
    'AuthAnimatedHero.css removed pointer parallax vars, blurred auras, and tap-pulse animations'
  );
  assert(heroCss.includes('max-height: 92dvh'), 'AuthAnimatedHero.css caps floating card height to 92dvh');
  assert(heroCss.includes('@media (max-height: 640px)') && heroCss.includes('align-items: flex-start'), 'AuthAnimatedHero.css handles short viewports (max-height: 640px)');
  assert(heroCss.includes('@media (prefers-reduced-motion: reduce)'), 'AuthAnimatedHero.css honors prefers-reduced-motion');

  const layerCount = (heroTsx.match(/authfx-layer--[1-6]/g) || []).length;
  assert(layerCount >= 6, `AuthAnimatedHero.tsx renders 6 layered SVG ribbon bands (found ${layerCount})`);
  assert(
    !heroTsx.includes('feGaussianBlur') &&
      !heroTsx.includes('authfx-aura') &&
      !heroTsx.includes('authfx-plane-pulse') &&
      !heroTsx.includes('authfx-depth-'),
    'AuthAnimatedHero.tsx removed SVG feGaussianBlur filters, aura divs, and pulse/parallax wrappers'
  );
  assert(heroTsx.includes('export const AuthCardHeader') && heroTsx.includes('<Logo'), 'AuthAnimatedHero.tsx exports AuthCardHeader reusing existing Logo');

  assert(
    modalTsx.includes('className="authfx-viewport"') &&
      !modalTsx.includes('onPointerMove') &&
      !modalTsx.includes('onPointerDown') &&
      !modalTsx.includes('onPointerUp') &&
      !modalTsx.includes('onPointerCancel') &&
      !modalTsx.includes('onPointerLeave'),
    'AuthModal.tsx removed all background pointer handlers from .authfx-viewport'
  );
  assert(
    !modalTsx.includes('gestureHostRef') &&
      !modalTsx.includes('ribbonStageRef') &&
      !modalTsx.includes('setParallaxVars') &&
      !modalTsx.includes('resetPointerMotion') &&
      !modalTsx.includes('handlePointerMove') &&
      !modalTsx.includes('handlePointerDown') &&
      !modalTsx.includes('handleRibbonAnimationEnd') &&
      !modalTsx.includes('authfx-is-pulsing'),
    'AuthModal.tsx removed all gesture refs, parallax helpers, and tap-pulse class toggles'
  );
  assert(
    !modalTsx.includes('stopPropagation') &&
      !modalTsx.includes('document.addEventListener') &&
      !modalTsx.includes('window.addEventListener'),
    'AuthModal.tsx has zero stopPropagation and zero global document/window listeners'
  );

  // 4. Existing Auth & No-Phone/reCAPTCHA Safeguards
  assert(
    modalTsx.includes('exchangeFirebaseSessionWithRetry') &&
      modalTsx.includes('AUTH_LOGIN_FAILURE') &&
      modalTsx.includes('SESSION_PERSISTENCE_FAILURE'),
    'AuthModal.tsx preserves session exchange retry and monitoring hooks'
  );
  assert(
    !/RecaptchaVerifier|signInWithPhoneNumber|ConfirmationResult|recaptcha-anchor|handleSendPhoneOtp/.test(modalTsx),
    'AuthModal.tsx contains zero Phone OTP / reCAPTCHA references'
  );

  // 5. Workstream B — Gated Email/Password & Same-UID Linking Source Contracts
  const profileTsx = read('src/views/ProfileView.tsx');
  const appCtxTsx = read('src/context/AppContext.tsx');
  const envExample = read('.env.example');

  assert(modalTsx.includes('AUTH_POLICY.emailPasswordEnabled && authView === \'email\''), 'AuthModal.tsx gates Email/Password view behind AUTH_POLICY.emailPasswordEnabled');
  assert(modalTsx.includes('AUTH_POLICY.emailPasswordEnabled && ('), 'AuthModal.tsx gates Continue with Email button behind AUTH_POLICY.emailPasswordEnabled');
  assert(modalTsx.includes('sendEmailVerification(credential.user)') && modalTsx.includes('await signOut(auth);'), 'AuthModal.tsx Sign-Up sends verification email and signs out without creating backend session');
  assert(modalTsx.includes('await reload(credential.user)') && modalTsx.includes('!credential.user.emailVerified'), 'AuthModal.tsx Sign-In reloads user and blocks unverified email accounts');
  assert(modalTsx.includes('If an AI Prime Studio password account exists for that email'), 'AuthModal.tsx password reset uses neutral anti-enumeration copy');
  assert(profileTsx.includes('AUTH_POLICY.emailPasswordEnabled && user && firebaseUser'), 'ProfileView.tsx gates Account Security card behind AUTH_POLICY.emailPasswordEnabled');
  assert(profileTsx.includes('linkWithCredential') && profileTsx.includes('linkWithPopup'), 'ProfileView.tsx uses same-UID linkWithCredential and linkWithPopup');
  assert(appCtxTsx.includes('isPasswordProvider && !fbUser.emailVerified'), 'AppContext.tsx guards silent session recovery against unverified password accounts');
  assert(envExample.includes('EMAIL_PASSWORD_AUTH_ENABLED=false') && envExample.includes('VITE_EMAIL_PASSWORD_AUTH_ENABLED=false'), '.env.example documents default-OFF Email/Password flags');

  // 6. Live Server Route Policy Tests on REAL POST /api/auth/firebase-session
  const fsMock = new InMemoryFirestoreMock();
  const baseDb = new ProductionDatabase(undefined, { firestoreOverride: fsMock as any, persistToDisk: false });

  const mockUsers: Record<string, any> = {
    tok_google: {
      uid: 'uid_google_ok_1',
      email: 'google.user@gmail.com',
      emailVerified: true,
      name: 'Google User',
      signInProvider: 'google.com'
    },
    tok_phone: {
      uid: 'uid_phone_1',
      phone: '+919876543210',
      signInProvider: 'phone'
    },
    tok_pw_verified: {
      uid: 'uid_pw_verified_1',
      email: 'pw.verified@example.com',
      emailVerified: true,
      name: 'PW Verified',
      signInProvider: 'password'
    },
    tok_pw_unverified: {
      uid: 'uid_pw_unverified_1',
      email: 'pw.unverified@example.com',
      emailVerified: false,
      name: 'PW Unverified',
      signInProvider: 'password'
    },
    tok_unsupported: {
      uid: 'uid_anon_1',
      email: 'anon@example.com',
      emailVerified: true,
      signInProvider: 'anonymous'
    }
  };

  __setServerTestDeps({
    db: baseDb,
    verifyFirebaseToken: async (idToken: string) => mockUsers[idToken] || null,
    resetRateLimits: true
  });

  const server = http.createServer(prodServerApp);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as any).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  async function postSession(idToken: string, extra: Record<string, any> = {}) {
    const res = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken, ...extra })
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  try {
    // 6a. Flag OFF (default)
    delete process.env.EMAIL_PASSWORD_AUTH_ENABLED;

    const rGoogle = await postSession('tok_google', { email: 'spoofed@evil.com', authPolicy: 'multi' });
    assert(rGoogle.status === 200 && rGoogle.body?.success === true, 'google.com token succeeds (200)');
    assert(rGoogle.body?.user?.email === 'google.user@gmail.com', 'Server ignores spoofed req.body.email and uses verified token email');

    const rPhone = await postSession('tok_phone');
    assert(rPhone.status === 403 && rPhone.body?.code === 'PHONE_AUTH_DISABLED', 'phone token rejected with 403 PHONE_AUTH_DISABLED');

    const rPwFlagOff = await postSession('tok_pw_verified');
    assert(
      rPwFlagOff.status === 403 && rPwFlagOff.body?.code === 'EMAIL_PASSWORD_AUTH_DISABLED',
      'Verified password token rejected with 403 EMAIL_PASSWORD_AUTH_DISABLED when server flag is OFF'
    );

    const rUnsupported = await postSession('tok_unsupported');
    assert(
      rUnsupported.status === 403 && rUnsupported.body?.code === 'AUTH_PROVIDER_NOT_ALLOWED',
      'Unsupported provider (anonymous) rejected with 403 AUTH_PROVIDER_NOT_ALLOWED'
    );

    // 6b. Flag ON (simulates post-Owner Console verification)
    process.env.EMAIL_PASSWORD_AUTH_ENABLED = 'true';

    const rPwUnverified = await postSession('tok_pw_unverified');
    assert(
      rPwUnverified.status === 403 && rPwUnverified.body?.code === 'EMAIL_NOT_VERIFIED',
      'Unverified password token rejected with 403 EMAIL_NOT_VERIFIED when server flag is ON'
    );

    const rPwVerified = await postSession('tok_pw_verified');
    assert(
      rPwVerified.status === 200 && rPwVerified.body?.success === true && rPwVerified.body?.user?.email === 'pw.verified@example.com',
      'Verified password token succeeds (200) when server flag is ON'
    );
  } finally {
    delete process.env.EMAIL_PASSWORD_AUTH_ENABLED;
    server.close();
  }

  console.log(`\nAuth Fullscreen & Email Test Summary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

runAuthFullscreenAndEmailTests().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
