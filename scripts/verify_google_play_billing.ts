import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

async function runGooglePlayBillingTests() {
  const { ProductionDatabase, InMemoryFirestoreMock } = await import('../src/services/db/database.ts');
  const { app: prodServerApp, __setServerTestDeps } = await import('../server.ts');
  const { googlePlayService } = await import('../src/services/billing/googlePlayService.ts');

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

  // Generate an ephemeral RSA keypair in memory for Google Play OAuth JWT signing (never persisted, zero real secrets)
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const testPrivateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const prevServiceAccountJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
  const prevBypassPlay = process.env.BYPASS_PLAY_VERIFY;
  process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = JSON.stringify({
    client_email: 'play-verify-test@ai-prime-studio.iam.gserviceaccount.com',
    private_key: testPrivateKeyPem
  });
  process.env.BYPASS_PUBSUB_AUTH = 'true';

  const originalFetch = globalThis.fetch;

  interface MockPlayRouteBehavior {
    subV2Handler?: (token: string, url: string) => { status: number; body: any };
    subV1Handler?: (subId: string, token: string, url: string) => { status: number; body: any };
    ackHandler?: (subId: string, token: string) => { status: number; body?: any };
    productHandler?: (productId: string, token: string) => { status: number; body: any };
    consumeHandler?: (productId: string, token: string) => { status: number; body?: any };
  }

  const playCallsLog: string[] = [];
  let mockBehavior: MockPlayRouteBehavior = {};

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (urlStr === 'https://oauth2.googleapis.com/token') {
      playCallsLog.push('oauth_token');
      return new Response(JSON.stringify({ access_token: 'mock_play_access_token', expires_in: 3600 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    if (urlStr.startsWith('https://androidpublisher.googleapis.com/')) {
      const subV2Match = urlStr.match(/\/purchases\/subscriptionsv2\/tokens\/([^/?]+)$/);
      if (subV2Match && (!init?.method || init.method.toUpperCase() === 'GET')) {
        const token = decodeURIComponent(subV2Match[1]);
        playCallsLog.push(`sub_v2_get:${token}`);
        const res = mockBehavior.subV2Handler
          ? mockBehavior.subV2Handler(token, urlStr)
          : { status: 404, body: { error: { code: 404, message: 'Not mocked' } } };
        return new Response(JSON.stringify(res.body), {
          status: res.status,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const subAckMatch = urlStr.match(/\/purchases\/subscriptions\/([^/]+)\/tokens\/([^:]+):acknowledge$/);
      if (subAckMatch) {
        const subId = decodeURIComponent(subAckMatch[1]);
        const token = decodeURIComponent(subAckMatch[2]);
        playCallsLog.push(`sub_ack:${subId}:${token}`);
        const res = mockBehavior.ackHandler ? mockBehavior.ackHandler(subId, token) : { status: 204 };
        return res.status === 204
          ? new Response(null, { status: 204 })
          : new Response(JSON.stringify(res.body || {}), { status: res.status, headers: { 'Content-Type': 'application/json' } });
      }

      const subV1Match = urlStr.match(/\/purchases\/subscriptions\/([^/]+)\/tokens\/([^/?]+)$/);
      if (subV1Match && (!init?.method || init.method.toUpperCase() === 'GET')) {
        const subId = decodeURIComponent(subV1Match[1]);
        const token = decodeURIComponent(subV1Match[2]);
        playCallsLog.push(`sub_v1_get:${subId}:${token}`);
        const res = mockBehavior.subV1Handler
          ? mockBehavior.subV1Handler(subId, token, urlStr)
          : { status: 404, body: { error: 'Not mocked' } };
        return new Response(JSON.stringify(res.body), {
          status: res.status,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const prodConsumeMatch = urlStr.match(/\/purchases\/products\/([^/]+)\/tokens\/([^:]+):consume$/);
      if (prodConsumeMatch) {
        const prodId = decodeURIComponent(prodConsumeMatch[1]);
        const token = decodeURIComponent(prodConsumeMatch[2]);
        playCallsLog.push(`prod_consume:${prodId}:${token}`);
        const res = mockBehavior.consumeHandler ? mockBehavior.consumeHandler(prodId, token) : { status: 204 };
        return res.status === 204
          ? new Response(null, { status: 204 })
          : new Response(JSON.stringify(res.body || {}), { status: res.status, headers: { 'Content-Type': 'application/json' } });
      }

      const prodGetMatch = urlStr.match(/\/purchases\/products\/([^/]+)\/tokens\/([^/?]+)$/);
      if (prodGetMatch && (!init?.method || init.method.toUpperCase() === 'GET')) {
        const prodId = decodeURIComponent(prodGetMatch[1]);
        const token = decodeURIComponent(prodGetMatch[2]);
        playCallsLog.push(`prod_get:${prodId}:${token}`);
        const res = mockBehavior.productHandler
          ? mockBehavior.productHandler(prodId, token)
          : { status: 404, body: { error: 'Not mocked' } };
        return new Response(JSON.stringify(res.body), {
          status: res.status,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    }

    return originalFetch(input as any, init);
  }) as typeof fetch;

  const fsMock = new InMemoryFirestoreMock();
  const baseDb = new ProductionDatabase(undefined, { firestoreOverride: fsMock as any, persistToDisk: false });

  let injectCreditWalletFailure: ((userId: string, orderId: string) => Error | null) | null = null;
  const dbProxy = new Proxy(baseDb, {
    get(target, prop) {
      if (prop === 'creditWallet') {
        return async (...args: any[]) => {
          const [userId, _amount, _desc, orderId] = args;
          if (injectCreditWalletFailure) {
            const err = injectCreditWalletFailure(String(userId), String(orderId || ''));
            if (err) throw err;
          }
          return (target as any).creditWallet(...args);
        };
      }
      const val = (target as any)[prop];
      return typeof val === 'function' ? val.bind(target) : val;
    }
  });

  const userAUid = `gplay_user_a_${Date.now()}`;
  const userBUid = `gplay_user_b_${Date.now()}`;
  const userCUid = `gplay_user_c_${Date.now()}`;
  const tokenUserA = 'mock_fb_token_play_user_a';
  const tokenUserB = 'mock_fb_token_play_user_b';
  const tokenUserC = 'mock_fb_token_play_user_c';

  __setServerTestDeps({
    db: dbProxy,
    verifyFirebaseToken: async (idToken: string) => {
      if (idToken === tokenUserA) {
        return {
          uid: userAUid,
          email: 'playuser.a@gmail.com',
          emailVerified: true,
          name: 'Play User A',
          signInProvider: 'google.com'
        };
      }
      if (idToken === tokenUserB) {
        return {
          uid: userBUid,
          email: 'playuser.b@gmail.com',
          emailVerified: true,
          name: 'Play User B',
          signInProvider: 'google.com'
        };
      }
      if (idToken === tokenUserC) {
        return {
          uid: userCUid,
          email: 'playuser.c@gmail.com',
          emailVerified: true,
          name: 'Play User C',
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

  async function verifyPurchaseHttp(authToken: string, body: Record<string, any>) {
    const r = await fetch(`${baseUrl}/api/billing/googleplay/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`
      },
      body: JSON.stringify(body)
    });
    return { status: r.status, body: await r.json() };
  }

  async function postRtdn(payload: Record<string, any>, messageId: string) {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
    const r = await fetch(`${baseUrl}/api/billing/googleplay/rtdn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          messageId,
          data: encoded
        }
      })
    });
    return { status: r.status, body: await r.json() };
  }

  try {
    const sessionA = await signIn(tokenUserA);
    const sessionB = await signIn(tokenUserB);
    const bearerA = sessionA.token;
    const bearerB = sessionB.token;
    const userAId = sessionA.user.id;

    console.log('\n--- SUITE 1: Fresh Verified Subscription & Top-Up API Contracts ---');
    const futureExpiryIso = new Date(Date.now() + 7 * 86400_000).toISOString();
    const introExpiryIso = new Date(Date.now() + 24 * 3600_000).toISOString();
    const introStartIso = new Date().toISOString();

    mockBehavior = {
      subV2Handler: (token) => {
        if (token === 'tok_double_intro') {
          return {
            status: 200,
            body: {
              subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
              acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
              startTime: introStartIso,
              expiryTime: introExpiryIso,
              latestOrderId: 'GPA.1111-0001-0001',
              lineItems: [
                {
                  productId: 'sub_double_bonanza_weekly',
                  latestSuccessfulOrderId: 'GPA.1111-0001-0001',
                  expiryTime: introExpiryIso,
                  offerPhase: { introductoryPrice: {} },
                  offerDetails: {
                    basePlanId: 'weekly-base-499',
                    offerId: 'intro-1rs-24h',
                    offerTags: ['intro']
                  }
                }
              ]
            }
          };
        }
        if (token === 'tok_weekly_creator') {
          return {
            status: 200,
            body: {
              subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
              acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
              startTime: introStartIso,
              expiryTime: futureExpiryIso,
              lineItems: [
                {
                  productId: 'sub_weekly_creator',
                  latestSuccessfulOrderId: 'GPA.2222-0001',
                  expiryTime: futureExpiryIso,
                  offerDetails: { basePlanId: 'weekly-199' }
                }
              ]
            }
          };
        }
        if (token === 'tok_monthly_creator') {
          return {
            status: 200,
            body: {
              subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
              acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
              startTime: introStartIso,
              expiryTime: new Date(Date.now() + 30 * 86400_000).toISOString(),
              lineItems: [
                {
                  productId: 'sub_monthly_creator',
                  latestSuccessfulOrderId: 'GPA.3333-0001',
                  offerDetails: { basePlanId: 'monthly-998' }
                }
              ]
            }
          };
        }
        return { status: 404, body: { error: 'unknown' } };
      },
      ackHandler: () => ({ status: 204 }),
      productHandler: (prodId, token) => ({
        status: 200,
        body: {
          orderId: `GPA.TOPUP.${prodId}.${token}`,
          purchaseState: 0,
          consumptionState: 0,
          acknowledgementState: 0
        }
      }),
      consumeHandler: () => ({ status: 204 })
    };

    const resIntro = await verifyPurchaseHttp(bearerA, {
      productId: 'sub_double_bonanza_weekly',
      purchaseToken: 'tok_double_intro',
      orderId: 'GPA.1111-0001-0001',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      resIntro.status === 200 &&
        resIntro.body.success === true &&
        resIntro.body.verified === true &&
        resIntro.body.developerApiVerified === true &&
        resIntro.body.duplicate === false &&
        resIntro.body.serverAcknowledged === true &&
        resIntro.body.creditsAdded === 40 &&
        resIntro.body.basePlanId === 'weekly-base-499' &&
        resIntro.body.offerId === 'intro-1rs-24h' &&
        resIntro.body.wallet?.balance === 40,
      'Double Bonanza ₹1 intro verified returns explicit verified=true, developerApiVerified=true, serverAcknowledged=true, 40 credits, basePlanId & offerId'
    );

    const resWeekly = await verifyPurchaseHttp(bearerA, {
      productId: 'sub_weekly_creator',
      purchaseToken: 'tok_weekly_creator',
      orderId: 'GPA.2222-0001',
      packageName: 'com.aiprimestudio.app'
    });
    const resMonthly = await verifyPurchaseHttp(bearerA, {
      productId: 'sub_monthly_creator',
      purchaseToken: 'tok_monthly_creator',
      orderId: 'GPA.3333-0001',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      resWeekly.status === 200 && resWeekly.body.verified === true && resWeekly.body.creditsAdded === 230 &&
        resMonthly.status === 200 && resMonthly.body.verified === true && resMonthly.body.creditsAdded === 1200,
      'sub_weekly_creator (230 credits) and sub_monthly_creator (1200 credits) both verified & credited'
    );

    // All 4 configured Top-Ups: 45, 95, 200, 420
    const expectedTopUps: Array<[string, number]> = [
      ['topup_49', 45],
      ['topup_99', 95],
      ['topup_199', 200],
      ['topup_399', 420]
    ];
    let topUpTotalAdded = 0;
    for (const [packId, expectedCredits] of expectedTopUps) {
      const r = await verifyPurchaseHttp(bearerA, {
        productId: packId,
        purchaseToken: `tok_${packId}_1`,
        packageName: 'com.aiprimestudio.app'
      });
      topUpTotalAdded += r.body.creditsAdded || 0;
      assert(
        r.status === 200 &&
          r.body.success === true &&
          r.body.verified === true &&
          r.body.developerApiVerified === true &&
          r.body.serverConsumed === true &&
          r.body.consumptionPending === false &&
          r.body.creditsAdded === expectedCredits,
        `Top-up ${packId} returns verified=true, serverConsumed=true, creditsAdded=${expectedCredits}`
      );
    }
    const walletAfterAllPacks = await baseDb.getWalletAuthoritative(userAId);
    assert(
      walletAfterAllPacks.balance === 40 + 230 + 1200 + 45 + 95 + 200 + 420,
      `Wallet balance equals exact sum 2230 (got ${walletAfterAllPacks.balance})`
    );

    console.log('\n--- SUITE 2: Idempotent Duplicate Retries & Concurrent Locking ---');
    const dupSub = await verifyPurchaseHttp(bearerA, {
      productId: 'sub_double_bonanza_weekly',
      purchaseToken: 'tok_double_intro',
      orderId: 'GPA.1111-0001-0001',
      packageName: 'com.aiprimestudio.app'
    });
    const dupTopUp = await verifyPurchaseHttp(bearerA, {
      productId: 'topup_49',
      purchaseToken: 'tok_topup_49_1',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      dupSub.status === 200 &&
        dupSub.body.success === true &&
        dupSub.body.verified === true &&
        dupSub.body.developerApiVerified === true &&
        dupSub.body.duplicate === true &&
        dupSub.body.serverAcknowledged === true &&
        dupTopUp.status === 200 &&
        dupTopUp.body.verified === true &&
        dupTopUp.body.duplicate === true &&
        dupTopUp.body.serverConsumed === true &&
        (await baseDb.getWalletAuthoritative(userAId)).balance === 2230,
      'Duplicate subscription & top-up retries return consistent verified=true, duplicate=true, serverAcknowledged/serverConsumed flags with ZERO double credits'
    );

    // Concurrent calls for the same fresh token serialized by inFlightGooglePlayVerifications
    const beforeConcurrentBalance = (await baseDb.getWalletAuthoritative(userAId)).balance;
    const [conc1, conc2] = await Promise.all([
      verifyPurchaseHttp(bearerA, {
        productId: 'topup_49',
        purchaseToken: 'tok_topup_49_concurrent',
        packageName: 'com.aiprimestudio.app'
      }),
      verifyPurchaseHttp(bearerA, {
        productId: 'topup_49',
        purchaseToken: 'tok_topup_49_concurrent',
        packageName: 'com.aiprimestudio.app'
      })
    ]);
    const afterConcurrentBalance = (await baseDb.getWalletAuthoritative(userAId)).balance;
    assert(
      conc1.status === 200 &&
        conc2.status === 200 &&
        conc1.body.verified === true &&
        conc2.body.verified === true &&
        afterConcurrentBalance - beforeConcurrentBalance === 45,
      `Concurrent verify calls for same purchaseToken granted 45 credits ONCE (delta=${afterConcurrentBalance - beforeConcurrentBalance})`
    );

    console.log('\n--- SUITE 3: Strict Verification Rejections (Pending/Canceled/Mismatch/CrossUser/AckRetry) ---');
    const guestAttempt = await fetch(`${baseUrl}/api/billing/googleplay/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: 'topup_49', purchaseToken: 't', packageName: 'com.aiprimestudio.app' })
    });
    assert(guestAttempt.status === 401, 'Unauthenticated guest cannot call /api/billing/googleplay/verify (HTTP 401)');

    const badPkg = await verifyPurchaseHttp(bearerA, {
      productId: 'topup_49',
      purchaseToken: 'tok_bad_pkg',
      packageName: 'com.evil.clone'
    });
    const badProd = await verifyPurchaseHttp(bearerA, {
      productId: 'topup_99999',
      purchaseToken: 'tok_bad_prod',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      badPkg.status === 400 && badPkg.body.verified === false && badPkg.body.success === false &&
        badProd.status === 400 && badProd.body.verified === false && badProd.body.success === false,
      'Package mismatch and unknown productId strictly fail with HTTP 400 verified=false'
    );

    // Cross-user claim attempt
    const crossUserOrder = await verifyPurchaseHttp(bearerB, {
      productId: 'sub_weekly_creator',
      purchaseToken: 'tok_weekly_creator',
      orderId: 'GPA.2222-0001',
      packageName: 'com.aiprimestudio.app'
    });
    const crossUserTopUp = await verifyPurchaseHttp(bearerB, {
      productId: 'topup_49',
      purchaseToken: 'tok_topup_49_1',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      crossUserOrder.status === 403 && crossUserOrder.body.verified === false &&
        crossUserTopUp.status === 403 && crossUserTopUp.body.verified === false &&
        (await baseDb.getWalletAuthoritative(sessionB.user.id)).balance === 0,
      'Cross-user token/order claim blocked with HTTP 403 verified=false and 0 credits for User B'
    );

    // Pending (state 2) & Canceled (state 1) top-ups must NOT be consumed or credited
    playCallsLog.length = 0;
    mockBehavior.productHandler = (_pid, token) => ({
      status: 200,
      body: {
        orderId: `GPA.${token}`,
        purchaseState: token === 'tok_pending_p' ? 2 : 1,
        consumptionState: 0
      }
    });
    const pendingRes = await verifyPurchaseHttp(bearerB, {
      productId: 'topup_99',
      purchaseToken: 'tok_pending_p',
      packageName: 'com.aiprimestudio.app'
    });
    const canceledRes = await verifyPurchaseHttp(bearerB, {
      productId: 'topup_99',
      purchaseToken: 'tok_canceled_p',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      pendingRes.status === 400 && pendingRes.body.verified === false &&
        canceledRes.status === 400 && canceledRes.body.verified === false &&
        !playCallsLog.some((c) => c.startsWith('prod_consume:')) &&
        (await baseDb.getWalletAuthoritative(sessionB.user.id)).balance === 0,
      'Pending (state=2) and Canceled (state=1) purchases rejected (400 verified=false), NOT consumed, 0 credits'
    );

    // Subscription lineItems productId mismatch rejected
    mockBehavior.subV2Handler = () => ({
      status: 200,
      body: {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        lineItems: [{ productId: 'sub_double_bonanza_weekly', latestSuccessfulOrderId: 'GPA.MISMATCH.1' }]
      }
    });
    const mismatchProdRes = await verifyPurchaseHttp(bearerB, {
      productId: 'sub_monthly_creator',
      purchaseToken: 'tok_mismatch_prod',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      mismatchProdRes.status === 400 && mismatchProdRes.body.verified === false,
      'Subscriptions v2 lineItems[0].productId mismatch rejected cleanly (400 verified=false)'
    );

    // Transient server-side ack/consume failure -> 502 retryable=true, 0 credits -> recovery retry -> 200 verified=true
    let ackShouldFail = true;
    mockBehavior.subV2Handler = () => ({
      status: 200,
      body: {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
        expiryTime: futureExpiryIso,
        lineItems: [{ productId: 'sub_weekly_creator', latestSuccessfulOrderId: 'GPA.ACK.RETRY.1' }]
      }
    });
    mockBehavior.ackHandler = () => (ackShouldFail ? { status: 500 } : { status: 204 });
    const ackFailRes = await verifyPurchaseHttp(bearerB, {
      productId: 'sub_weekly_creator',
      purchaseToken: 'tok_ack_retry_b',
      packageName: 'com.aiprimestudio.app'
    });
    ackShouldFail = false;
    const ackRecoverRes = await verifyPurchaseHttp(bearerB, {
      productId: 'sub_weekly_creator',
      purchaseToken: 'tok_ack_retry_b',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      ackFailRes.status === 502 &&
        ackFailRes.body.verified === false &&
        ackFailRes.body.retryable === true &&
        ackFailRes.body.acknowledgementPending === true &&
        ackRecoverRes.status === 200 &&
        ackRecoverRes.body.verified === true &&
        ackRecoverRes.body.serverAcknowledged === true &&
        (await baseDb.getWalletAuthoritative(sessionB.user.id)).balance === 230,
      'Transient server ack failure returns 502 retryable+acknowledgementPending with 0 credits; retry succeeds once with 230 credits'
    );

    // Missing GOOGLE_PLAY_SERVICE_ACCOUNT_JSON fails closed
    const savedJson = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    delete process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    delete process.env.BYPASS_PLAY_VERIFY;
    const noCredsRes = await googlePlayService.verifyPurchase('com.aiprimestudio.app', 'topup_49', 'tok_x', false);
    process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = savedJson;
    assert(noCredsRes.verified === false && Boolean(noCredsRes.error?.includes('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON')), 'Missing service account JSON fails closed');

    console.log('\n--- SUITE 4: Subscriptions v1 Fallback & Field Audit ---');
    mockBehavior.subV2Handler = () => ({ status: 404, body: { error: 'v2 unavailable' } });
    mockBehavior.subV1Handler = () => ({
      status: 200,
      body: {
        paymentState: 1,
        acknowledgementState: 1,
        startTimeMillis: String(Date.now() - 1000),
        expiryTimeMillis: String(Date.now() + 7 * 86400_000),
        orderId: 'GPA.V1.FALLBACK.1'
      }
    });
    const v1FallbackRes = await verifyPurchaseHttp(bearerB, {
      productId: 'sub_weekly_creator',
      purchaseToken: 'tok_v1_fallback',
      orderId: 'GPA.V1.FALLBACK.1',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      v1FallbackRes.status === 200 &&
        v1FallbackRes.body.verified === true &&
        Boolean(v1FallbackRes.body.expiryTime) &&
        v1FallbackRes.body.basePlanId === null &&
        v1FallbackRes.body.offerId === null,
      'Subscriptions v1 fallback verifies paymentState=1 + expiryTimeMillis and exposes null basePlanId/offerId limitation'
    );

    console.log('\n--- SUITE 5: RTDN Lifecycle, Unknown Event Alerting & Voided Rejection ---');
    // Dedicated User C activates Double Bonanza intro so mandateId = 'tok_double_rtdn' stays active on User C
    const sessionC = await signIn(tokenUserC);
    const bearerC = sessionC.token;
    const userCId = sessionC.user.id;
    mockBehavior.subV2Handler = (tok) => ({
      status: 200,
      body: {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: introStartIso,
        expiryTime: introExpiryIso,
        lineItems: [
          {
            productId: 'sub_double_bonanza_weekly',
            latestSuccessfulOrderId: tok === 'tok_double_rtdn' ? 'GPA.9999-0001' : 'GPA.OTHER',
            offerPhase: { introductoryPrice: {} },
            offerDetails: { basePlanId: 'weekly-base-499', offerId: 'intro-1rs-24h', offerTags: ['intro'] }
          }
        ]
      }
    });
    await verifyPurchaseHttp(bearerC, {
      productId: 'sub_double_bonanza_weekly',
      purchaseToken: 'tok_double_rtdn',
      orderId: 'GPA.9999-0001',
      packageName: 'com.aiprimestudio.app'
    });

    // Renewal type=2 idempotency on double bonanza (User C)
    mockBehavior.subV2Handler = () => ({
      status: 200,
      body: {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: introStartIso,
        expiryTime: futureExpiryIso,
        lineItems: [
          {
            productId: 'sub_double_bonanza_weekly',
            latestSuccessfulOrderId: 'GPA.9999-0001..1',
            offerPhase: { basePrice: {} },
            offerDetails: { basePlanId: 'weekly-base-499' }
          }
        ]
      }
    });
    const beforeRenewBal = (await baseDb.getWalletAuthoritative(userCId)).balance;
    const rtdnRenew1 = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now()),
        subscriptionNotification: {
          notificationType: 2,
          purchaseToken: 'tok_double_rtdn',
          subscriptionId: 'sub_double_bonanza_weekly'
        }
      },
      'rtdn_msg_renew_1'
    );
    const rtdnRenewDup = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now()),
        subscriptionNotification: {
          notificationType: 2,
          purchaseToken: 'tok_double_rtdn',
          subscriptionId: 'sub_double_bonanza_weekly'
        }
      },
      'rtdn_msg_renew_1'
    );
    const afterRenewBal = (await baseDb.getWalletAuthoritative(userCId)).balance;
    assert(
      rtdnRenew1.status === 200 &&
        rtdnRenewDup.status === 200 &&
        rtdnRenewDup.body.status === 'already_processed' &&
        afterRenewBal - beforeRenewBal === 400,
      `RTDN renewal (type 2) granted 400 credits once and duplicate messageId ignored cleanly (delta=${afterRenewBal - beforeRenewBal})`
    );

    // Price change / pause schedule / pending purchase canceled (types 8, 11, 19, 20)
    const rtdnType8 = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 100),
        subscriptionNotification: { notificationType: 8, purchaseToken: 'tok_double_rtdn', subscriptionId: 'sub_double_bonanza_weekly' }
      },
      'rtdn_msg_type_8'
    );
    assert(rtdnType8.status === 200 && rtdnType8.body.status === 'success', 'RTDN notificationType=8 (price change confirmed) handled cleanly');

    // Unknown RTDN notificationType=99 -> MUST emit alert & return 202 WITHOUT marking processed
    const rtdnUnknown = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 200),
        subscriptionNotification: { notificationType: 99, purchaseToken: 'tok_double_rtdn', subscriptionId: 'sub_double_bonanza_weekly' }
      },
      'rtdn_msg_unknown_99'
    );
    const unknownNotMarkedProcessed = !(await baseDb.isWebhookProcessed('rtdn_rtdn_msg_unknown_99'));
    assert(
      rtdnUnknown.status === 202 &&
        rtdnUnknown.body.status === 'reconciliation_required' &&
        rtdnUnknown.body.alertEmitted === true &&
        unknownNotMarkedProcessed,
      'Unknown RTDN type 99 emits alert, returns 202 reconciliation_required, and does NOT silently markWebhookProcessed'
    );

    // Unmapped subscription RTDN -> 202 reconciliation_required + alertEmitted
    const rtdnUnmapped = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 250),
        subscriptionNotification: { notificationType: 2, purchaseToken: 'tok_never_seen_before', subscriptionId: 'sub_weekly_creator' }
      },
      'rtdn_msg_unmapped_1'
    );
    assert(
      rtdnUnmapped.status === 202 &&
        rtdnUnmapped.body.status === 'reconciliation_required' &&
        rtdnUnmapped.body.reason === 'subscription_not_mapped' &&
        rtdnUnmapped.body.alertEmitted === true,
      'Unmapped subscription RTDN returns 202 reconciliation_required + alertEmitted instead of silent 200 drop'
    );

    // Voided purchase RTDN -> marks refunded/voided -> retry on /verify MUST reject!
    const rtdnVoided = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 300),
        voidedPurchaseNotification: { purchaseToken: 'tok_topup_49_1', orderId: 'GPA.TOPUP.topup_49.tok_topup_49_1' }
      },
      'rtdn_msg_voided_topup'
    );
    const verifyAfterVoid = await verifyPurchaseHttp(bearerA, {
      productId: 'topup_49',
      purchaseToken: 'tok_topup_49_1',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      rtdnVoided.status === 200 && verifyAfterVoid.status === 400 && verifyAfterVoid.body.verified === false,
      'Voided purchase RTDN marks payment voided/refunded and blocks future /verify attempts (400 verified=false)'
    );

    // RTDN renewal missing authoritative orderId MUST NOT synthesize an order or grant credits
    mockBehavior.subV2Handler = () => ({
      status: 200,
      body: {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        startTime: introStartIso,
        expiryTime: futureExpiryIso,
        lineItems: [{ productId: 'sub_double_bonanza_weekly', offerPhase: { basePrice: {} }, offerDetails: { basePlanId: 'weekly-base-499' } }]
      }
    });
    const balBeforeNoOrderRenew = (await baseDb.getWalletAuthoritative(userCId)).balance;
    const rtdnRenewNoOrder = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 350),
        subscriptionNotification: { notificationType: 2, purchaseToken: 'tok_double_rtdn', subscriptionId: 'sub_double_bonanza_weekly' }
      },
      'rtdn_msg_renew_no_order'
    );
    const balAfterNoOrderRenew = (await baseDb.getWalletAuthoritative(userCId)).balance;
    assert(
      rtdnRenewNoOrder.status === 202 &&
        rtdnRenewNoOrder.body.reason === 'missing_authoritative_order_id' &&
        balAfterNoOrderRenew === balBeforeNoOrderRenew,
      'RTDN renewal without authoritative orderId returns 202 reconciliation_required and grants zero credits'
    );

    // Unverified RTDN revoke conflicting with ACTIVE Play API MUST NOT blindly revoke
    const rtdnRevokeConflict = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 380),
        subscriptionNotification: { notificationType: 12, purchaseToken: 'tok_double_rtdn', subscriptionId: 'sub_double_bonanza_weekly' }
      },
      'rtdn_msg_revoke_conflict'
    );
    const subAfterConflict = await baseDb.getSubscriptionAuthoritative(userCId);
    assert(
      rtdnRevokeConflict.status === 202 &&
        rtdnRevokeConflict.body.reason === 'play_api_still_active' &&
        subAfterConflict?.status !== ('revoked' as any),
      'RTDN revoke conflicting with ACTIVE Play Developer API state returns 202 without blindly revoking'
    );

    // Unverified RTDN recovered (type 1) when Play API says PENDING/ON_HOLD MUST fail closed (no active entitlement)
    mockBehavior.subV2Handler = () => ({
      status: 200,
      body: {
        subscriptionState: 'SUBSCRIPTION_STATE_ON_HOLD',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        lineItems: [{ productId: 'sub_double_bonanza_weekly' }]
      }
    });
    const rtdnRecoveredUnverified = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 410),
        subscriptionNotification: { notificationType: 1, purchaseToken: 'tok_double_rtdn', subscriptionId: 'sub_double_bonanza_weekly' }
      },
      'rtdn_msg_recovered_unverified'
    );
    assert(
      rtdnRecoveredUnverified.status === 202 &&
        rtdnRecoveredUnverified.body.reason === 'activation_not_verified_by_play_api',
      'RTDN recovered (type 1) fails closed with 202 when Play API reports non-active state'
    );

    // --- ONE_TIME_PRODUCT_PURCHASED (otpType=1) authoritative read-only API re-query tests ---
    const otpPurchasedTok = 'tok_otp_rtdn_purchased_1';
    const otpPendingTok = 'tok_otp_rtdn_pending_1';
    const otpRevokedTok = 'tok_otp_rtdn_revoked_1';
    const otpUnavailTok = 'tok_otp_rtdn_unavail_1';

    // 1. Purchased (purchaseState=0, not yet captured locally): re-queries Play API GET only (NO consume), grants 0 credits, awaits /verify (202)
    playCallsLog.length = 0;
    mockBehavior.productHandler = (_prodId, tok) => {
      if (tok === otpPurchasedTok) {
        return { status: 200, body: { orderId: 'GPA.OTP.PUR.1', purchaseState: 0, consumptionState: 0 } };
      }
      if (tok === otpPendingTok) {
        return { status: 200, body: { orderId: 'GPA.OTP.PEN.1', purchaseState: 2, consumptionState: 0 } };
      }
      if (tok === otpRevokedTok) {
        return { status: 200, body: { orderId: 'GPA.OTP.REV.1', purchaseState: 1, consumptionState: 0 } };
      }
      return { status: 503, body: { error: { code: 503, message: 'Play API unavailable' } } };
    };
    const balBeforeOtpPurchased = (await baseDb.getWalletAuthoritative(sessionA.user.id)).balance;
    const otpPurchasedRes = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 450),
        oneTimeProductNotification: { version: '1.0', notificationType: 1, purchaseToken: otpPurchasedTok, sku: 'topup_49' }
      },
      'rtdn_msg_otp_purchased_1'
    );
    const balAfterOtpPurchased = (await baseDb.getWalletAuthoritative(sessionA.user.id)).balance;
    const consumedInRtdn = playCallsLog.some((c) => c.startsWith(`prod_consume:topup_49:${otpPurchasedTok}`));
    const queriedInRtdn = playCallsLog.includes(`prod_get:topup_49:${otpPurchasedTok}`);
    assert(
      otpPurchasedRes.status === 202 &&
        otpPurchasedRes.body.reason === 'awaiting_client_verify_reconciliation' &&
        otpPurchasedRes.body.purchaseState === 0 &&
        queriedInRtdn &&
        !consumedInRtdn &&
        balAfterOtpPurchased === balBeforeOtpPurchased,
      'ONE_TIME_PRODUCT_PURCHASED re-queries Play API read-only (no premature consume), returns 202, and grants zero credits before client /verify'
    );

    // 2. Pending (purchaseState=2): fail-closed 202, zero credits, NOT marked processed, client /verify blocked
    const otpPendingRes = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 460),
        oneTimeProductNotification: { version: '1.0', notificationType: 1, purchaseToken: otpPendingTok, sku: 'topup_49' }
      },
      'rtdn_msg_otp_pending_1'
    );
    const pendingNotMarked = !(await baseDb.isWebhookProcessed('rtdn_rtdn_msg_otp_pending_1'));
    const verifyPendingRes = await verifyPurchaseHttp(bearerA, {
      productId: 'topup_49',
      purchaseToken: otpPendingTok,
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      otpPendingRes.status === 202 &&
        otpPendingRes.body.reason === 'play_api_purchase_pending' &&
        pendingNotMarked &&
        verifyPendingRes.status === 400 &&
        verifyPendingRes.body.verified === false,
      'ONE_TIME_PRODUCT_PURCHASED pending (state=2) returns 202, does not mark processed, grants 0 credits, and client /verify rejects'
    );

    // 3. Revoked/Canceled (purchaseState=1): marks existing payment revoked_rtdn, blocks client /verify, duplicate messageId acknowledged exact-once
    await baseDb.recordPayment({
      id: 'GPA.OTP.REV.1',
      orderId: 'GPA.OTP.REV.1',
      userId: sessionA.user.id,
      amount: 49,
      currency: 'INR',
      type: 'topup',
      planId: 'topup_49',
      provider: 'google_play',
      providerPaymentId: otpRevokedTok,
      paymentId: otpRevokedTok,
      status: 'captured',
      verificationStatus: 'verified',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    } as any);
    const otpRevokedRes = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 470),
        oneTimeProductNotification: { version: '1.0', notificationType: 1, purchaseToken: otpRevokedTok, sku: 'topup_49' }
      },
      'rtdn_msg_otp_revoked_1'
    );
    const revokedRecord = await baseDb.getPaymentAuthoritative(otpRevokedTok);
    const verifyRevokedRes = await verifyPurchaseHttp(bearerA, {
      productId: 'topup_49',
      purchaseToken: otpRevokedTok,
      packageName: 'com.aiprimestudio.app'
    });
    const otpRevokedDupRes = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 470),
        oneTimeProductNotification: { version: '1.0', notificationType: 1, purchaseToken: otpRevokedTok, sku: 'topup_49' }
      },
      'rtdn_msg_otp_revoked_1'
    );
    assert(
      otpRevokedRes.status === 200 &&
        otpRevokedRes.body.action === 'revoked_no_credits' &&
        revokedRecord?.status === 'refunded' &&
        revokedRecord?.verificationStatus === 'revoked_rtdn' &&
        verifyRevokedRes.status === 400 &&
        verifyRevokedRes.body.verified === false &&
        otpRevokedDupRes.status === 200 &&
        otpRevokedDupRes.body.status === 'already_processed',
      'ONE_TIME_PRODUCT_PURCHASED revoked (state=1) marks payment refunded/revoked_rtdn, blocks client /verify, and deduplicates replay'
    );

    // 4. Duplicate & already-captured purchased event (purchaseState=0, existing captured+verified): 200 alreadyCaptured, exact-once, zero extra credits
    const otpCapturedTok = 'tok_otp_rtdn_captured_1';
    mockBehavior.productHandler = (_prodId, tok) =>
      tok === otpCapturedTok
        ? { status: 200, body: { orderId: 'GPA.OTP.CAP.1', purchaseState: 0, consumptionState: 1 } }
        : { status: 503, body: { error: { code: 503, message: 'Play API unavailable' } } };
    await baseDb.recordPayment({
      id: 'GPA.OTP.CAP.1',
      orderId: 'GPA.OTP.CAP.1',
      userId: sessionA.user.id,
      amount: 49,
      currency: 'INR',
      type: 'topup',
      planId: 'topup_49',
      provider: 'google_play',
      providerPaymentId: otpCapturedTok,
      paymentId: otpCapturedTok,
      status: 'captured',
      verificationStatus: 'verified',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    } as any);
    const balBeforeOtpDup = (await baseDb.getWalletAuthoritative(sessionA.user.id)).balance;
    const otpCap1 = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 480),
        oneTimeProductNotification: { version: '1.0', notificationType: 1, purchaseToken: otpCapturedTok, sku: 'topup_49' }
      },
      'rtdn_msg_otp_captured_dup_1'
    );
    const otpCapDup = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 480),
        oneTimeProductNotification: { version: '1.0', notificationType: 1, purchaseToken: otpCapturedTok, sku: 'topup_49' }
      },
      'rtdn_msg_otp_captured_dup_1'
    );
    const balAfterOtpDup = (await baseDb.getWalletAuthoritative(sessionA.user.id)).balance;
    assert(
      otpCap1.status === 200 &&
        otpCap1.body.alreadyCaptured === true &&
        otpCapDup.status === 200 &&
        otpCapDup.body.status === 'already_processed' &&
        balAfterOtpDup === balBeforeOtpDup,
      'ONE_TIME_PRODUCT_PURCHASED already-captured & duplicate messageId return 200 exact-once with zero extra credits'
    );

    // 5. API unavailable (503): fail-closed 202, zero credits, NOT marked processed
    const otpUnavailRes = await postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 490),
        oneTimeProductNotification: { version: '1.0', notificationType: 1, purchaseToken: otpUnavailTok, sku: 'topup_49' }
      },
      'rtdn_msg_otp_unavail_1'
    );
    const unavailNotMarked = !(await baseDb.isWebhookProcessed('rtdn_rtdn_msg_otp_unavail_1'));
    assert(
      otpUnavailRes.status === 202 &&
        otpUnavailRes.body.reason === 'play_api_reverification_unavailable' &&
        unavailNotMarked,
      'ONE_TIME_PRODUCT_PURCHASED API-unavailable (503) fails closed with 202 and does not mark processed'
    );

    // Restore mock product handler expectation for Suite 6
    mockBehavior.subV2Handler = () => ({
      status: 200,
      body: {
        subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
        lineItems: [{ productId: 'sub_double_bonanza_weekly', offerPhase: { basePrice: {} }, latestSuccessfulOrderId: 'GPA.9999-0001..1' }]
      }
    });

    console.log('\n--- SUITE 5B: Double Bonanza pricing phase and renewal cycles ---');
    const phaseCase = async (offerPhase: any, orderId: string, extra: Record<string, any> = {}) => {
      mockBehavior.subV2Handler = () => ({
        status: 200,
        body: {
          subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
          acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
          startTime: introStartIso,
          expiryTime: introExpiryIso,
          lineItems: [{
            productId: 'sub_double_bonanza_weekly',
            latestSuccessfulOrderId: orderId,
            offerPhase,
            offerDetails: { basePlanId: 'weekly-499', offerId: 'intro-1rs-24h', offerTags: ['intro'] }
          }],
          ...extra
        }
      });
      return googlePlayService.verifyPurchase('com.aiprimestudio.app', 'sub_double_bonanza_weekly', 'tok_phase_case', true);
    };
    const intro = await phaseCase({ introductoryPrice: {} }, 'GPA.5555-0001');
    assert(intro.verified && intro.isIntroOffer === true, 'Paid introductory phase on the initial order is the intro');
    for (const id of ['GPA.5555-0001..0', 'GPA.5555-0001..1', 'GPA.5555-0001..7']) {
      const renewal = await phaseCase({ basePrice: {} }, id);
      assert(renewal.verified && renewal.isIntroOffer === false,
        `Base-price renewal ${id} is not intro, even with a persisted intro offer ID and tag`);
    }
    const ambiguous: Array<[string, any, string]> = [
      ['free trial', { freeTrial: {} }, 'GPA.5555-0002'],
      ['proration period', { prorationPeriod: {} }, 'GPA.5555-0002'],
      ['missing phase', undefined, 'GPA.5555-0002'],
      ['empty phase', {}, 'GPA.5555-0002'],
      ['two phases', { introductoryPrice: {}, basePrice: {} }, 'GPA.5555-0002'],
      ['intro phase on a renewal order', { introductoryPrice: {} }, 'GPA.5555-0002..0'],
      ['intro phase without an order ID', { introductoryPrice: {} }, '']
    ];
    for (const [name, offerPhase, id] of ambiguous) {
      const result = await phaseCase(offerPhase, id);
      assert(result.verified === false, `Fail closed: ${name}`);
    }
    const acksBefore = playCallsLog.length;
    await phaseCase(undefined, 'GPA.5555-0003', { acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' });
    assert(!playCallsLog.slice(acksBefore).some((c) => c.toLowerCase().includes('ack')),
      'Ambiguous purchase is not acknowledged');

    const verifyBody = { productId: 'sub_double_bonanza_weekly', purchaseToken: 'tok_phase_trial', packageName: 'com.aiprimestudio.app' };
    const balanceA = async () => (await baseDb.getWalletAuthoritative(sessionA.user.id)).balance;
    const beforeTrial = await balanceA();
    await phaseCase({ freeTrial: {} }, 'GPA.6666-0001');
    const trial = await verifyPurchaseHttp(bearerA, { ...verifyBody, orderId: 'GPA.6666-0001' });
    assert(trial.status === 400 && (await balanceA()) === beforeTrial, 'Free-trial phase grants zero credits');

    // Renewals arrive by RTDN and are keyed on the order ID Play reports, never on the token alone.
    const balanceC = async () => (await baseDb.getWalletAuthoritative(userCId)).balance;
    const renew = (messageId: string) => postRtdn(
      {
        packageName: 'com.aiprimestudio.app',
        eventTimeMillis: String(Date.now() + 1000),
        subscriptionNotification: { notificationType: 2, purchaseToken: 'tok_double_rtdn', subscriptionId: 'sub_double_bonanza_weekly' }
      },
      messageId
    );
    const before = await balanceC();
    await phaseCase({ basePrice: {} }, 'GPA.9999-0001..0');
    const first = await renew('rtdn_msg_cycle_0');
    assert((await balanceC()) === before + 400, `First renewal ..0 grants exactly 400 credits (status ${first.status})`);
    await renew('rtdn_msg_cycle_0_again');
    assert((await balanceC()) === before + 400, 'Duplicate ..0 order grants nothing more');
    await phaseCase({ basePrice: {} }, 'GPA.9999-0001..2');
    await renew('rtdn_msg_cycle_2');
    assert((await balanceC()) === before + 800, 'A later cycle on the same token grants another 400 credits');

    console.log('\n--- SUITE 5C: RTDN retry, reconciliation records and recovery ---');
    let eventClock = Date.now() + 10_000;
    const rtdn = (notificationType: number, messageId: string, purchaseToken = 'tok_double_rtdn', eventTime = (eventClock += 10)) =>
      postRtdn(
        {
          packageName: 'com.aiprimestudio.app',
          eventTimeMillis: String(eventTime),
          subscriptionNotification: { notificationType, purchaseToken, subscriptionId: 'sub_double_bonanza_weekly' }
        },
        messageId
      );
    const walletC = async () => {
      const w: any = await baseDb.getWalletAuthoritative(userCId);
      return { total: w.balance as number, play: (w.playBalance || 0) as number, web: (w.webBalance || 0) as number };
    };
    const records = async () =>
      (await fsMock.collection('play_reconciliations').where('status', '==', 'open').get()).docs.map((d: any) => d.data());
    const processed = (messageId: string) => baseDb.isWebhookProcessed(`rtdn_${messageId}`);
    const setPlay = (offerPhase: any, orderId: string, state = 'SUBSCRIPTION_STATE_ACTIVE') => {
      mockBehavior.subV2Handler = () => ({
        status: 200,
        body: {
          subscriptionState: state,
          acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
          lineItems: [{ productId: 'sub_double_bonanza_weekly', latestSuccessfulOrderId: orderId, offerPhase }]
        }
      });
    };
    const failPlay = (status: number | 'network') => {
      mockBehavior.subV2Handler = () => {
        if (status === 'network') throw new TypeError('fetch failed');
        return { status, body: { error: 'mock' } };
      };
      mockBehavior.subV1Handler = undefined;
    };

    const start = await walletC();
    const recordsAtStart = (await records()).length;
    for (const failure of [429, 500, 503, 'network'] as const) {
      failPlay(failure);
      const res = await rtdn(2, 'rtdn_retry_msg');
      assert(res.status === 503 && !(await processed('rtdn_retry_msg')),
        `Transient Play failure (${failure}) returns 503 and leaves the message unprocessed`);
    }
    failPlay(500);
    mockBehavior.subV1Handler = () => ({ status: 200, body: { paymentState: 1, acknowledgementState: 1, orderId: 'GPA.9999-0001..3' } });
    assert((await rtdn(2, 'rtdn_retry_msg')).status === 503, 'v2 5xx with a v1 answer (no pricing phase) is still retried');
    assert((await walletC()).total === start.total && (await records()).length === recordsAtStart,
      'Transient failures grant nothing and create no reconciliation record');

    setPlay({ basePrice: {} }, 'GPA.9999-0001..3');
    const redelivered = await rtdn(2, 'rtdn_retry_msg');
    const afterRetry = await walletC();
    assert(redelivered.status === 200 && afterRetry.total === start.total + 400 && (await processed('rtdn_retry_msg')),
      'Redelivery after recovery of the Play API grants exactly 400 credits');
    assert(afterRetry.play === start.play + 400 && afterRetry.web === start.web, 'Renewal credits stay in the PLAY wallet only');
    const grant = (await fsMock.collection('credit_grants').where('referenceId', '==', 'GPA.9999-0001..3').get()).docs[0].data();
    assert(Date.parse(grant.expiresAt) - Date.parse(grant.grantedAt) === 7 * 86400_000, 'Renewal credits are valid for seven days');
    await rtdn(2, 'rtdn_retry_msg');
    await rtdn(2, 'rtdn_retry_msg_other_id');
    assert((await walletC()).total === afterRetry.total, 'Duplicate delivery adds nothing');

    mockBehavior.subV1Handler = undefined;
    failPlay(404);
    const invalid = await rtdn(2, 'rtdn_invalid');
    const afterInvalid = await records();
    assert(invalid.status === 202 && (await walletC()).total === afterRetry.total && afterInvalid.length === recordsAtStart + 1,
      'Permanently invalid purchase: 202, zero credits, one durable reconciliation record');
    assert(!JSON.stringify(afterInvalid).includes('tok_double_rtdn') && afterInvalid.some((r: any) => r.userId === userCId),
      'Reconciliation record identifies the user and stores no raw purchase token');
    await rtdn(2, 'rtdn_invalid');
    assert((await records()).length === recordsAtStart + 1, 'Redelivery does not duplicate the reconciliation record');
    failPlay(404);
    mockBehavior.subV1Handler = () => ({ status: 200, body: { paymentState: 1, acknowledgementState: 1, orderId: 'GPA.9999-0001..4' } });
    assert((await rtdn(2, 'rtdn_v1_only')).status === 202 && (await walletC()).total === afterRetry.total,
      'v1-only answer for a permanent v2 error grants nothing');
    mockBehavior.subV1Handler = undefined;

    for (const [name, phase, orderId] of [
      ['missing', undefined, 'GPA.7777-0001..0'],
      ['ambiguous', { introductoryPrice: {}, basePrice: {} }, 'GPA.7777-0001..1'],
      ['introductory', { introductoryPrice: {} }, 'GPA.7777-0001']
    ] as const) {
      setPlay(phase, orderId);
      const count = (await records()).length;
      const res = await rtdn(2, `rtdn_phase_${name}`);
      assert(res.status === 202 && (await walletC()).total === afterRetry.total && (await records()).length === count + 1,
        `${name} phase on a renewal event: zero credits and a reconciliation record`);
    }

    failPlay(503);
    assert((await rtdn(1, 'rtdn_rec_retry')).status === 503 && !(await processed('rtdn_rec_retry')),
      'Recovery with a transient failure returns 503 and stays unprocessed');
    setPlay({ basePrice: {} }, 'GPA.9999-0001..3');
    await rtdn(1, 'rtdn_rec_old');
    setPlay({ basePrice: {} }, 'GPA.9999-0001..4', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD');
    await rtdn(1, 'rtdn_rec_grace');
    setPlay({ basePrice: {} }, 'GPA.9999-0001..4', 'SUBSCRIPTION_STATE_ON_HOLD');
    await rtdn(1, 'rtdn_rec_hold');
    setPlay({ basePrice: {} }, 'GPA.8888-0001');
    await rtdn(1, 'rtdn_rec_initial');
    setPlay(undefined, 'GPA.9999-0001..4');
    await rtdn(1, 'rtdn_rec_nophase');
    assert((await walletC()).total === afterRetry.total,
      'Recovery without a new paid renewal order (old, grace, on hold, initial or unknown phase) grants nothing');

    setPlay({ basePrice: {} }, 'GPA.9999-0001..4');
    const recovered = await rtdn(1, 'rtdn_rec_paid');
    assert(recovered.status === 200 && (await walletC()).total === afterRetry.total + 400,
      'Recovery with a new paid base-price order grants exactly 400 credits');
    await rtdn(1, 'rtdn_rec_paid');
    await rtdn(1, 'rtdn_rec_paid_again');
    await rtdn(2, 'rtdn_rec_then_renewed');
    assert((await walletC()).total === afterRetry.total + 400, 'The recovered order is credited once across event types');
    setPlay({ basePrice: {} }, 'GPA.9999-0001..5');
    await rtdn(1, 'rtdn_rec_out_of_order', 'tok_double_rtdn', 1);
    assert((await walletC()).total === afterRetry.total + 800, 'An out-of-order recovery still credits its new paid order');

    const beforeUnmapped = (await records()).length;
    const unmapped = await rtdn(2, 'rtdn_unmapped_record', 'tok_never_seen');
    assert(unmapped.status === 202 && (await records()).length === beforeUnmapped + 1,
      'Renewal for an unmapped subscription keeps a reconciliation record');

    console.log('\n--- SUITE 6: Financial Safety Partial-Failure Fault Injection (No Financial Logic Modified) ---');
    mockBehavior.productHandler = () => ({
      status: 200,
      body: { orderId: 'GPA.FAULT.999', purchaseState: 0, consumptionState: 0 }
    });
    mockBehavior.consumeHandler = () => ({ status: 204 });

    const balBeforeFault = (await baseDb.getWalletAuthoritative(sessionB.user.id)).balance;
    // Inject failure ONLY into creditWallet for GPA.FAULT.999 AFTER recordPayment runs
    injectCreditWalletFailure = (_uid, oid) =>
      oid === 'GPA.FAULT.999' ? new Error('Simulated Firestore creditWallet failure after recordPayment') : null;

    const faultFirstAttempt = await verifyPurchaseHttp(bearerB, {
      productId: 'topup_199',
      purchaseToken: 'tok_fault_999',
      packageName: 'com.aiprimestudio.app'
    });
    injectCreditWalletFailure = null;

    const faultRecordedPayment = await baseDb.getPaymentAuthoritative('GPA.FAULT.999');
    const faultHasTx = await baseDb.hasTransactionForReference('GPA.FAULT.999');
    const balAfterFault = (await baseDb.getWalletAuthoritative(sessionB.user.id)).balance;

    // Now retry idempotent /verify with DB healthy -> MUST NOT falsely return verified=true!
    const faultRetryAttempt = await verifyPurchaseHttp(bearerB, {
      productId: 'topup_199',
      purchaseToken: 'tok_fault_999',
      packageName: 'com.aiprimestudio.app'
    });
    assert(
      faultFirstAttempt.status === 409 &&
        faultFirstAttempt.body.verified === false &&
        faultFirstAttempt.body.reconciliationRequired === true &&
        faultFirstAttempt.body.code === 'PAYMENT_CREDIT_RECONCILIATION_REQUIRED' &&
        faultRecordedPayment?.status === 'captured' &&
        faultHasTx === false &&
        balAfterFault === balBeforeFault &&
        faultRetryAttempt.status === 409 &&
        faultRetryAttempt.body.verified === false &&
        faultRetryAttempt.body.paymentRecorded === true &&
        faultRetryAttempt.body.creditGrantProven === false &&
        faultRetryAttempt.body.code === 'PAYMENT_CREDIT_RECONCILIATION_REQUIRED',
      'Fault injection confirms partial-failure orphan payment (paymentRecorded=true, creditGrantProven=false) blocks false verified=true on both initial and retry calls (HTTP 409)'
    );

    console.log('\n--- SUITE 7: FaceSwap Likeness Consent (Backend + Android Contract Verification) ---');
    // Seed a video FaceSwap template directly into baseDb for /api/generations/create verification
    const faceSwapTpl = {
      id: 'tpl_android_faceswap_test',
      title: 'Test FaceSwap Video',
      category: 'Trending',
      type: 'video' as const,
      engine: 'AI_GENERATION' as const,
      provider: 'higgsfield' as const,
      model: 'hf_mult_motion_control_flash',
      adapter: 'faceSwapAdapter',
      isFaceSwap: true,
      workflow: 'MOTION_TRANSFER' as const,
      readinessStatus: 'READY' as const,
      creditCost: 10,
      isActive: true,
      cover: '/uploads/sample.jpg',
      preview: '/uploads/sample.mp4',
      sampleAfter: '/uploads/sample.jpg',
      drivingVideoUrl: '/uploads/sample.mp4',
      requiredInputs: [{ key: 'customer_photo', label: 'Face Photo', type: 'photo', required: true }],
      prompt: 'test cinematic face swap motion',
      promptTemplate: 'test cinematic face swap motion',
      recipe: {
        provider: 'higgsfield',
        model: 'hf_mult_motion_control_flash',
        adapter: 'faceSwapAdapter',
        workflow: 'MOTION_TRANSFER',
        prompt: 'Cinematic viral face swap reel with dynamic studio lighting',
        promptTemplate: 'Cinematic viral face swap reel with dynamic studio lighting',
        drivingVideoUrl: '/uploads/sample.mp4',
        requiredInputs: [{ key: 'customer_photo', label: 'Face Photo', type: 'photo', required: true }]
      }
    };
    await baseDb.addTemplate(faceSwapTpl as any);

    const prevHfKey = process.env.HIGGSFIELD_API_KEY;
    const prevHfBilling = process.env.HIGGSFIELD_BILLING_VERIFIED;
    const prevHfGate = process.env.ENABLE_GENJUTSU_CUSTOMER_GENERATION;
    process.env.HIGGSFIELD_API_KEY = 'test_hf_key_for_consent_unit_check';
    process.env.HIGGSFIELD_BILLING_VERIFIED = 'true';
    process.env.ENABLE_GENJUTSU_CUSTOMER_GENERATION = 'true';

    const consentMissingRes = await fetch(`${baseUrl}/api/generations/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearerA}` },
      body: JSON.stringify({
        templateId: 'tpl_android_faceswap_test',
        inputMediaUrl: '/api/media/nonexistent_test.jpg',
        customPrompt: 'test'
      })
    });
    const consentMissingBody = await consentMissingRes.json();

    const consentFalseRes = await fetch(`${baseUrl}/api/generations/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearerA}` },
      body: JSON.stringify({
        templateId: 'tpl_android_faceswap_test',
        inputMediaUrl: '/api/media/nonexistent_test.jpg',
        likenessConsentAccepted: false
      })
    });
    const consentFalseBody = await consentFalseRes.json();

    const consentTrueRes = await fetch(`${baseUrl}/api/generations/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearerA}` },
      body: JSON.stringify({
        templateId: 'tpl_android_faceswap_test',
        inputMediaUrl: '/api/media/nonexistent_test.jpg',
        likenessConsentAccepted: true
      })
    });
    const consentTrueBody = await consentTrueRes.json();
    if (prevHfKey === undefined) delete process.env.HIGGSFIELD_API_KEY;
    else process.env.HIGGSFIELD_API_KEY = prevHfKey;
    if (prevHfBilling === undefined) delete process.env.HIGGSFIELD_BILLING_VERIFIED;
    else process.env.HIGGSFIELD_BILLING_VERIFIED = prevHfBilling;
    if (prevHfGate === undefined) delete process.env.ENABLE_GENJUTSU_CUSTOMER_GENERATION;
    else process.env.ENABLE_GENJUTSU_CUSTOMER_GENERATION = prevHfGate;

    const consentOk =
      consentMissingRes.status === 400 &&
      consentMissingBody.code === 'LIKENESS_CONSENT_REQUIRED' &&
      consentFalseRes.status === 400 &&
      consentFalseBody.code === 'LIKENESS_CONSENT_REQUIRED' &&
      consentTrueBody.code !== 'LIKENESS_CONSENT_REQUIRED';
    if (!consentOk) {
      console.error('Suite 7 debug:', {
        missing: { status: consentMissingRes.status, body: consentMissingBody },
        falseCase: { status: consentFalseRes.status, body: consentFalseBody },
        trueCase: { status: consentTrueRes.status, body: consentTrueBody }
      });
    }
    assert(
      consentOk,
      'Backend /api/generations/create blocks FaceSwap video without explicit likenessConsentAccepted=true and clears consent check when true'
    );

    console.log('\n--- SUITE 8: Android Kotlin Source Contract Audits ---');
    const modelsSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/data/model/Models.kt'),
      'utf-8'
    );
    const repoSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/data/repository/AppRepository.kt'),
      'utf-8'
    );
    const billingSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/billing/BillingManager.kt'),
      'utf-8'
    );
    const subScreenSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/ui/screens/SubscriptionScreen.kt'),
      'utf-8'
    );
    const studioScreenSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/ui/screens/StudioScreen.kt'),
      'utf-8'
    );
    const mainActSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/aiprimestudio/app/MainActivity.kt'),
      'utf-8'
    );

    assert(
      modelsSrc.includes('@SerializedName("verified") val verified: Boolean? = null') &&
        modelsSrc.includes('@SerializedName("likenessConsentAccepted") val likenessConsentAccepted: Boolean? = null') &&
        modelsSrc.includes('val requiresLikenessConsent: Boolean'),
      'Models.kt defines non-implicit Boolean? verified & likenessConsentAccepted + TemplateItem.requiresLikenessConsent'
    );
    assert(
      repoSrc.includes('result.success == true && result.verified == true') &&
        repoSrc.includes('PlayVerificationException') &&
        repoSrc.includes('likenessConsentAccepted = if (likenessConsentAccepted == true) true else null'),
      'AppRepository.kt enforces strict result.success == true && result.verified == true and forwards likenessConsentAccepted only when true'
    );
    assert(
      billingSrc.includes('setObfuscatedAccountId') &&
        billingSrc.includes('serverConsumed == true') &&
        billingSrc.includes('serverAcknowledged == true') &&
        billingSrc.includes('Sign in with Google first') &&
        billingSrc.includes('Purchase.PurchaseState.PENDING'),
      'BillingManager.kt enforces guest guard, obfuscatedAccountId, serverConsumed/serverAcknowledged awareness, and PENDING isolation'
    );
    assert(
      subScreenSrc.includes('"Buy Credits / Top-Up"') &&
        subScreenSrc.includes('"topup_49"') &&
        subScreenSrc.includes('"topup_99"') &&
        subScreenSrc.includes('"topup_199"') &&
        subScreenSrc.includes('"topup_399"') &&
        subScreenSrc.includes('oneTimePurchaseOfferDetails?.formattedPrice') &&
        subScreenSrc.includes('rememberSaveable') &&
        subScreenSrc.includes('"Sign in with Google first"') &&
        subScreenSrc.includes('"sub_double_bonanza_weekly"') &&
        subScreenSrc.includes('"sub_weekly_creator"') &&
        subScreenSrc.includes('"sub_monthly_creator"'),
      'SubscriptionScreen.kt renders guest guard, rememberSaveable, all 3 subs + separated 4 top-ups with localized Play prices'
    );
    assert(
      studioScreenSrc.includes('var likenessConsentAccepted by rememberSaveable(targetTemplateId) { mutableStateOf(false) }') &&
        studioScreenSrc.includes('requiresLikenessConsent && !likenessConsentAccepted') &&
        studioScreenSrc.includes('likenessConsentAccepted = if (resolvedRequiresConsent && likenessConsentAccepted) true else null'),
      'StudioScreen.kt defaults FaceSwap consent unchecked, blocks before upload/API, and sends likenessConsentAccepted only when checked'
    );
    assert(
      mainActSrc.includes('LaunchedEffect(currentUser?.id, authToken, isBillingReady)') &&
        mainActSrc.includes('billingManager.restorePurchases(userTriggered = false)') &&
        mainActSrc.includes('onNavigateToProfile ='),
      'MainActivity.kt auto-reconciles Play purchases after login/restart and wires Profile navigation from SubscriptionScreen'
    );
  } finally {
    globalThis.fetch = originalFetch;
    if (prevServiceAccountJson === undefined) delete process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    else process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON = prevServiceAccountJson;
    if (prevBypassPlay === undefined) delete process.env.BYPASS_PLAY_VERIFY;
    else process.env.BYPASS_PLAY_VERIFY = prevBypassPlay;
    delete process.env.BYPASS_PUBSUB_AUTH;
    __setServerTestDeps();
    server.close();
  }

  console.log(`\nGoogle Play Billing & Android Readiness Test Summary: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runGooglePlayBillingTests().catch((err) => {
  console.error('Fatal error in verify_google_play_billing:', err);
  process.exit(1);
});
