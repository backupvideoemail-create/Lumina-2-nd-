/**
 * Focused Cashfree migration verification (MOCK GATEWAY — NOT a Cashfree Sandbox/Production test).
 *
 * Every Cashfree HTTP call is served by an in-memory mock gateway injected through `CashfreeAdapter({ fetchImpl })`, and
 * webhooks are signed locally with a TEST-ONLY secret using Cashfree's documented scheme
 * (HMAC-SHA256, base64, over `x-webhook-timestamp + exactRawBody`). A mock PASS proves OUR logic fails closed and grants
 * credits exactly once; it does NOT prove Cashfree's real behaviour (Sandbox) or Production readiness.
 *
 * No network access, no real credentials, no live money.
 */
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.IS_ISOLATED_TEST = 'true';
process.env.DISABLE_AUTO_START_SERVER = 'true';

const TEST_APP_ID = 'TEST_focused_app_id_not_real';
const TEST_SECRET = 'cf_test_secret_only_for_mock_tests_0001';

type MockResponse = { status: number; body: any };

class MockCashfree {
  orders = new Map<string, any>();
  orderPayments = new Map<string, any[]>();
  plans = new Map<string, any>();
  subs = new Map<string, any>();
  subPayments = new Map<string, any[]>();
  calls: { method: string; path: string; body: any; headers: Record<string, string> }[] = [];
  cancelMode: 'confirm' | 'pending' | 'fail' = 'confirm';
  private seq = 1000;

  callsTo(method: string, pathPrefix: string) {
    return this.calls.filter((c) => c.method === method && c.path.startsWith(pathPrefix));
  }

  fetchImpl = async (url: string, init: any) => {
    const u = new URL(url);
    const p = u.pathname.replace(/^\/pg/, '');
    const method = String(init?.method || 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(init.body) : undefined;
    this.calls.push({ method, path: p, body, headers: init?.headers || {} });
    const r = this.route(method, p, body);
    return {
      ok: r.status >= 200 && r.status < 300,
      status: r.status,
      text: async () => JSON.stringify(r.body)
    };
  };

  private route(method: string, p: string, body: any): MockResponse {
    let m: RegExpMatchArray | null;
    if (method === 'POST' && p === '/orders') {
      const id = body.order_id;
      const order = {
        order_id: id,
        cf_order_id: String(this.seq++),
        order_amount: body.order_amount,
        order_currency: body.order_currency,
        order_status: 'ACTIVE',
        payment_session_id: `session_mock_${this.seq++}`,
        customer_details: body.customer_details
      };
      this.orders.set(id, order);
      return { status: 200, body: order };
    }
    if (method === 'GET' && (m = p.match(/^\/orders\/([^/]+)\/payments$/))) {
      return { status: 200, body: this.orderPayments.get(decodeURIComponent(m[1])) || [] };
    }
    if (method === 'GET' && (m = p.match(/^\/orders\/([^/]+)$/))) {
      const o = this.orders.get(decodeURIComponent(m[1]));
      return o ? { status: 200, body: o } : { status: 404, body: { message: 'order not found', code: 'order_not_found' } };
    }
    if (method === 'GET' && (m = p.match(/^\/plans\/([^/]+)$/))) {
      const pl = this.plans.get(decodeURIComponent(m[1]));
      return pl ? { status: 200, body: pl } : { status: 404, body: { message: 'plan not found', code: 'plan_not_found' } };
    }
    if (method === 'POST' && p === '/plans') {
      this.plans.set(body.plan_id, { ...body });
      return { status: 200, body: { ...body } };
    }
    if (method === 'POST' && p === '/subscriptions') {
      const sub = {
        subscription_id: body.subscription_id,
        cf_subscription_id: String(this.seq++),
        subscription_status: 'INITIALIZED',
        subscription_session_id: `subs_session_mock_${this.seq++}`,
        plan_details: body.plan_details,
        customer_details: body.customer_details
      };
      this.subs.set(body.subscription_id, sub);
      this.subPayments.set(body.subscription_id, []);
      return { status: 200, body: sub };
    }
    if (method === 'POST' && (m = p.match(/^\/subscriptions\/([^/]+)\/manage$/))) {
      const id = decodeURIComponent(m[1]);
      if (this.cancelMode === 'fail') return { status: 500, body: { message: 'upstream error' } };
      if (this.cancelMode === 'confirm' && this.subs.get(id)) this.subs.get(id).subscription_status = 'CANCELLED';
      return { status: 200, body: { subscription_id: id } };
    }
    if (method === 'GET' && (m = p.match(/^\/subscriptions\/([^/]+)\/payments$/))) {
      return { status: 200, body: this.subPayments.get(decodeURIComponent(m[1])) || [] };
    }
    if (method === 'GET' && (m = p.match(/^\/subscriptions\/([^/]+)$/))) {
      const s = this.subs.get(decodeURIComponent(m[1]));
      return s ? { status: 200, body: s } : { status: 404, body: { message: 'subscription not found', code: 'subscription_not_found' } };
    }
    return { status: 404, body: { message: `mock: no route for ${method} ${p}` } };
  }

  // ---- test helpers to drive the "remote" state ----
  payOrder(orderId: string, opts: { amount?: number; currency?: string; payStatus?: string; orderStatus?: string; cfPaymentId?: string } = {}) {
    const o = this.orders.get(orderId);
    o.order_status = opts.orderStatus ?? 'PAID';
    if (opts.amount != null) o.order_amount = opts.amount;
    if (opts.currency) o.order_currency = opts.currency;
    this.orderPayments.set(orderId, [
      {
        cf_payment_id: opts.cfPaymentId || `cfpay_${orderId}`,
        payment_status: opts.payStatus ?? 'SUCCESS',
        payment_amount: o.order_amount,
        payment_currency: o.order_currency
      }
    ]);
  }
  setSubStatus(subId: string, status: string) {
    this.subs.get(subId).subscription_status = status;
  }
  addSubPayment(
    subId: string,
    p: { cf: string; type: 'AUTH' | 'CHARGE' | string; status: string; amount: number; currency?: string; at?: Date; failure?: string }
  ) {
    const at = (p.at || new Date()).toISOString();
    this.subPayments.get(subId)!.push({
      payment_id: `pid_${p.cf}`,
      cf_payment_id: p.cf,
      subscription_id: subId,
      payment_type: p.type,
      payment_status: p.status,
      payment_amount: p.amount,
      payment_currency: p.currency || 'INR',
      payment_initiated_date: at,
      payment_schedule_date: at,
      ...(p.failure ? { failure_details: { failure_reason: p.failure } } : {})
    });
  }
}

async function run() {
  const { ProductionDatabase } = await import('../src/services/db/database.ts');
  const { CashfreeAdapter, readCashfreeConfig, cashfreeAdapter } = await import('../src/services/payments/cashfreeAdapter.ts');
  const svc = await import('../src/services/payments/cashfreePaymentService.ts');
  const { PaymentRouter } = await import('../src/services/payments/paymentRouter.ts');
  const { CENTRAL_SUBSCRIPTION_PLANS, CENTRAL_TOP_UP_PACKS } = await import('../src/config/subscriptionConfig.ts');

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

  const dbPath = path.resolve(process.cwd(), '.data', `focused_cashfree_test_${Date.now()}.json`);
  const db = new ProductionDatabase(dbPath);

  const gw = new MockCashfree();
  const baseEnv = {
    CASHFREE_APP_ID: TEST_APP_ID,
    CASHFREE_SECRET_KEY: TEST_SECRET,
    CASHFREE_ENVIRONMENT: 'sandbox',
    PUBLIC_APP_URL: 'https://ai-prime-studio.ai.studio'
  };
  const adapter = new CashfreeAdapter({ fetchImpl: gw.fetchImpl as any, env: baseEnv });
  const adapterIntro = new CashfreeAdapter({
    fetchImpl: gw.fetchImpl as any,
    env: { ...baseEnv, CASHFREE_DOUBLE_BONANZA_ENABLED: 'true' }
  });
  const deps = { db, adapter, subscriptionsEnabled: true } as any;
  const depsDefaultLocked = { db, adapter } as any;
  const depsIntro = { db, adapter: adapterIntro, subscriptionsEnabled: true } as any;

  let userSeq = 0;
  async function mkUser(label: string, opts: { phone?: boolean; email?: boolean } = {}) {
    const created = await db.getOrCreateUserAsync({
      firebaseUid: `uid_cf_${label}_${Date.now()}_${userSeq++}`,
      email: opts.email === false ? undefined : `${label}_${userSeq}@example.com`,
      name: `CF ${label}`
    });
    const user = created.user;
    if (opts.phone !== false) user.phone = '9876543210';
    if (opts.email === false) user.email = '';
    await db.saveUser(user);
    return user;
  }
  async function balance(userId: string) {
    return (await db.getWalletAuthoritative(userId)).balance;
  }
  async function giveEntitlement(userId: string) {
    const now = new Date();
    await db.setSubscription({
      id: `sub_legacy_${userId}`,
      userId,
      planId: 'plan_weekly_pass',
      planName: 'Creator Weekly',
      provider: 'razorpay',
      mandateId: `sub_legacy_${userId}`,
      status: 'active',
      startAt: now.toISOString(),
      nextChargeAt: new Date(now.getTime() + 7 * 864e5).toISOString(),
      renewalAmount: 199,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      paidThroughAt: new Date(now.getTime() + 7 * 864e5).toISOString()
    } as any);
  }
  const sign = (raw: string, ts: string, secret = TEST_SECRET) =>
    crypto.createHmac('sha256', secret).update(ts + raw).digest('base64');

  try {
    // =========================================================================================
    console.log('\n--- A. Approved business rules unchanged (central config) ---');
    const planById = (id: string) => CENTRAL_SUBSCRIPTION_PLANS.find((p) => p.id === id)!;
    const intro = planById('plan_intro_daily');
    const weekly = planById('plan_weekly_pass');
    const monthly = planById('plan_monthly_pass');
    assert(
      intro.price === 1 && intro.includedCredits === 40 && intro.validityHours === 24 && intro.renewalPrice === 499 && intro.renewalCredits === 400 && intro.renewalInterval === 'weekly',
      'A1: Double Bonanza config intact (₹1 → 40 credits/24h; ₹499 every 7 days → 400 credits)'
    );
    assert(weekly.price === 199 && weekly.renewalPrice === 199 && weekly.includedCredits === 230 && weekly.renewalCredits === 230 && weekly.validityDays === 7, 'A2: Creator Weekly config intact (₹199 → 230 credits, 7 days)');
    assert(monthly.price === 998 && monthly.renewalPrice === 998 && monthly.includedCredits === 1200 && monthly.renewalCredits === 1200 && monthly.validityDays === 30 && monthly.renewalInterval === 'monthly', 'A3: Creator Monthly config intact (₹998 → 1200 credits, 30 days)');
    const tp = Object.fromEntries(CENTRAL_TOP_UP_PACKS.map((t) => [t.id, `${t.price}:${t.credits}`]));
    assert(tp.topup_49 === '49:45' && tp.topup_99 === '99:95' && tp.topup_199 === '199:200' && tp.topup_399 === '399:420', 'A4: Top-up packs intact (49/45, 99/95, 199/200, 399/420)');

    // =========================================================================================
    console.log('\n--- B. Adapter configuration & secret hygiene ---');
    const unconfigured = new CashfreeAdapter({ fetchImpl: gw.fetchImpl as any, env: {} });
    assert(unconfigured.isConfigured() === false, 'B1: Adapter with no credentials is NOT configured (no fake success path)');
    const v0 = await unconfigured.verifyPayment({ orderId: 'x', paymentId: 'y' } as any, 100 as any);
    assert(v0.success === false && v0.creditsAdded === 0, 'B2: Unconfigured adapter.verifyPayment → success=false, creditsAdded=0');
    const c0 = await unconfigured.cancelSubscription({ subscriptionId: 'sub_x' } as any);
    assert(c0.success === false, 'B3: Unconfigured adapter.cancelSubscription → success=false (never a false success)');
    assert(readCashfreeConfig({ CASHFREE_APP_ID: 'TEST1', CASHFREE_SECRET_KEY: 's', CASHFREE_ENVIRONMENT: 'production' }).configured === false, 'B4: TEST* App ID refused in production');
    assert(readCashfreeConfig({ CASHFREE_APP_ID: 'PROD1', CASHFREE_SECRET_KEY: 's', CASHFREE_ENVIRONMENT: 'sandbox' }).configured === false, 'B5: PROD* App ID refused in sandbox');
    assert(readCashfreeConfig({ CASHFREE_APP_ID: 'TEST1', CASHFREE_SECRET_KEY: 's' }).environment === 'sandbox', 'B6: Environment defaults to sandbox');
    const pub = JSON.stringify(adapter.getPublicConfig());
    assert(!pub.includes(TEST_SECRET) && !pub.includes(TEST_APP_ID), 'B7: getPublicConfig() never contains App ID or secret');
    assert(adapter.isDoubleBonanzaEnabled() === false && adapterIntro.isDoubleBonanzaEnabled() === true, 'B8: Double Bonanza is OFF by default and only enabled by explicit env flag');

    // Router provider selector
    const router = new PaymentRouter();
    const savedEnv = { id: process.env.CASHFREE_APP_ID, secret: process.env.CASHFREE_SECRET_KEY, prov: process.env.PAYMENT_PROVIDER };
    delete process.env.CASHFREE_APP_ID;
    delete process.env.CASHFREE_SECRET_KEY;
    assert(router.getActiveProviderName({ PAYMENT_PROVIDER: 'cashfree' }) === 'unavailable', 'B9: PAYMENT_PROVIDER=cashfree WITHOUT credentials → unavailable (never Razorpay)');
    process.env.CASHFREE_APP_ID = TEST_APP_ID;
    process.env.CASHFREE_SECRET_KEY = TEST_SECRET;
    assert(router.getActiveProviderName({ PAYMENT_PROVIDER: 'cashfree' }) === 'cashfree', 'B10: PAYMENT_PROVIDER=cashfree WITH credentials → Cashfree');
    assert(router.getActiveProviderName({}) === 'unavailable', 'B11: Provider unset → unavailable (fail-closed, never Razorpay)');
    assert(router.getActiveProviderName({ PAYMENT_PROVIDER: 'razorpay' }) === 'unavailable', 'B11b: PAYMENT_PROVIDER=razorpay → unavailable (Razorpay permanently shut down for new payments)');
    let rzpBlocked = false;
    try {
      await router.createOrder({ userId: 'u_x', type: 'topup', itemId: 'topup_99', amount: 99, credits: 95, itemTitle: 'Test', isMandate: false }, 'razorpay');
    } catch {
      rzpBlocked = true;
    }
    assert(rzpBlocked, 'B11c: PaymentRouter.createOrder refuses razorpay (no new Razorpay orders)');
    if (savedEnv.id === undefined) delete process.env.CASHFREE_APP_ID; else process.env.CASHFREE_APP_ID = savedEnv.id;
    if (savedEnv.secret === undefined) delete process.env.CASHFREE_SECRET_KEY; else process.env.CASHFREE_SECRET_KEY = savedEnv.secret;
    const rc = await router.cancelSubscription({ mandateId: 'sub_x' } as any);
    assert(rc.success === false, 'B12: PaymentRouter.cancelSubscription without a stored provider → success=false (old false-success removed)');

    // =========================================================================================
    console.log('\n--- C. Webhook signature primitive ---');
    const rawW = JSON.stringify({ type: 'TEST', data: {} });
    const tsW = String(Date.now());
    assert(adapter.verifyWebhookSignature(rawW, sign(rawW, tsW), tsW) === true, 'C1: Valid signature over timestamp+rawBody verifies');
    assert(adapter.verifyWebhookSignature(rawW + ' ', sign(rawW, tsW), tsW) === false, 'C2: Modified raw body fails');
    assert(adapter.verifyWebhookSignature(rawW, sign(rawW, tsW, 'another_secret'), tsW) === false, 'C3: Wrong secret fails');
    assert(adapter.verifyWebhookSignature(rawW, sign(rawW, tsW), String(Number(tsW) + 1)) === false, 'C4: Modified timestamp fails');
    assert(adapter.verifyWebhookSignature(rawW, undefined, tsW) === false && adapter.verifyWebhookSignature(rawW, sign(rawW, tsW), undefined) === false, 'C5: Missing signature/timestamp header fails');
    assert(adapter.verifyWebhookSignature(undefined, sign(rawW, tsW), tsW) === false, 'C6: Missing raw body fails');

    // =========================================================================================
    console.log('\n--- D. One-time top-up (PG order) ---');
    const uNoPlan = await mkUser('noplan');
    gw.calls.length = 0;
    const d1 = await svc.createCashfreeCheckout(deps, { user: uNoPlan, type: 'topup', targetId: 'topup_99' });
    assert(d1.httpStatus === 403 && d1.body.requiresPlan === true && gw.callsTo('POST', '/orders').length === 0, 'D1: Top-up without active plan → 403, NO Cashfree order created');

    const uTop = await mkUser('topup');
    await giveEntitlement(uTop.id);
    const d2 = await svc.createCashfreeCheckout(deps, { user: uTop, type: 'topup', targetId: 'topup_99' });
    const orderCall = gw.callsTo('POST', '/orders')[0];
    assert(
      d2.httpStatus === 200 && d2.body.provider === 'cashfree' && typeof d2.body.paymentSessionId === 'string' && d2.body.paymentSessionId.startsWith('session_mock_') && d2.body.amount === 99 && d2.body.credits === 95,
      'D2: Eligible customer gets a REAL (mock-gateway) payment_session_id for exact pack ₹99/95 credits'
    );
    assert(
      orderCall?.body?.order_amount === 99 && orderCall?.body?.order_currency === 'INR' && orderCall?.body?.customer_details?.customer_phone === '9876543210' && gw.callsTo('POST', '/subscriptions').length === 0 && gw.callsTo('POST', '/plans').length === 0,
      'D3: Order amount/currency come from server config; no subscription/plan/mandate created for a top-up'
    );
    assert(orderCall?.headers?.['x-client-secret'] === TEST_SECRET && !JSON.stringify(d2.body).includes(TEST_SECRET), 'D4: Secret is used only server→Cashfree and never appears in the browser response');
    const topOrderId = d2.body.orderId as string;
    const recTop = await db.getPaymentAuthoritative(topOrderId);
    assert(recTop?.provider === 'cashfree' && recTop.type === 'one_time' && recTop.status === 'pending' && recTop.userId === uTop.id && recTop.amount === 99 && recTop.isAutoPay === false, 'D5: Pending PaymentRecord persisted (provider=cashfree, one_time, owner UID, ₹99)');
    const dBad = await svc.createCashfreeCheckout(deps, { user: uTop, type: 'topup', targetId: 'topup_7' });
    assert(dBad.httpStatus === 400, 'D6: Unknown top-up pack → 400');

    const bal0 = await balance(uTop.id);
    let r = await svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uTop.id });
    assert(r.httpStatus === 202 && r.body.pending === true && (await balance(uTop.id)) === bal0, 'D7: ACTIVE (unpaid) order → pending, ZERO credits');

    gw.payOrder(topOrderId, { amount: 49 });
    r = await svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uTop.id });
    assert(r.httpStatus === 400 && (await balance(uTop.id)) === bal0, 'D8: Wrong amount (₹49 paid for ₹99 pack) → rejected, ZERO credits');

    gw.payOrder(topOrderId, { amount: 99, currency: 'USD' });
    r = await svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uTop.id });
    assert(r.httpStatus === 400 && (await balance(uTop.id)) === bal0, 'D9: Wrong currency → rejected, ZERO credits');

    gw.payOrder(topOrderId, { amount: 99, currency: 'INR', payStatus: 'FAILED' });
    r = await svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uTop.id });
    assert(r.httpStatus === 202 && (await balance(uTop.id)) === bal0, 'D10: PAID order but payment FAILED → ZERO credits');
    for (const st of ['PENDING', 'NOT_ATTEMPTED', 'USER_DROPPED', 'WEIRD_UNKNOWN']) {
      gw.payOrder(topOrderId, { amount: 99, payStatus: st });
      r = await svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uTop.id });
      assert(r.httpStatus === 202 && (await balance(uTop.id)) === bal0, `D11: payment_status=${st} → ZERO credits`);
    }

    const uOther = await mkUser('other');
    gw.payOrder(topOrderId, { amount: 99, payStatus: 'SUCCESS' });
    r = await svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uOther.id });
    assert(r.httpStatus === 404 && (await balance(uTop.id)) === bal0 && (await balance(uOther.id)) === 0, 'D12: Wrong Firebase user cannot settle another user’s order → 404, ZERO credits to anyone');
    r = await svc.reconcileCashfreeForUser(deps, { userId: uOther.id, orderId: topOrderId });
    assert(r.httpStatus === 404 && (await balance(uTop.id)) === bal0, 'D13: reconcileCashfreeForUser by another user → 404 (no IDOR)');
    r = await svc.settleCashfreeOrder(deps, { orderId: 'aps_ord_unknown', expectedUserId: uTop.id });
    assert(r.httpStatus === 404, 'D14: Unknown order → 404, fail closed');

    gw.orders.get(topOrderId).customer_details.customer_id = 'someone_else';
    r = await svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uTop.id });
    assert(r.httpStatus === 403 && (await balance(uTop.id)) === bal0, 'D15: Order customer_id mismatch → rejected, ZERO credits');
    gw.orders.get(topOrderId).customer_details.customer_id = String(uTop.id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 50);

    // Success + concurrency + replay: exactly once
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uTop.id })));
    const balAfter = await balance(uTop.id);
    assert(results.every((x) => x.httpStatus === 200) && balAfter === bal0 + 95, 'D16: Final SUCCESS grants exactly 95 credits once (5 concurrent verifications)');
    await svc.settleCashfreeOrder(deps, { orderId: topOrderId, expectedUserId: uTop.id });
    assert((await balance(uTop.id)) === bal0 + 95, 'D17: Replay verification does not double-grant');
    const grants = (await db.getWalletAuthoritative(uTop.id)).grants || [];
    const topGrant = grants.find((g) => g.referenceId === `cf_pay_cfpay_${topOrderId}`);
    assert(Boolean(topGrant) && topGrant!.expiresAt === null && topGrant!.source === 'topup', 'D18: Top-up credits never expire (expiresAt=null)');
    const recTopDone = await db.getPaymentAuthoritative(topOrderId);
    assert(recTopDone?.status === 'captured' && recTopDone.verificationStatus === 'verified', 'D19: PaymentRecord captured/verified after settlement');

    // =========================================================================================
    console.log('\n--- E. Weekly subscription (UPI AutoPay) ---');
    const uW = await mkUser('weekly');
    gw.calls.length = 0;
    const tBefore = Date.now();
    const e1 = await svc.createCashfreeCheckout(deps, { user: uW, type: 'plan', targetId: 'plan_weekly_pass' });
    const subCall = gw.callsTo('POST', '/subscriptions')[0];
    const planCall = gw.callsTo('POST', '/plans')[0];
    assert(
      e1.httpStatus === 200 && e1.body.provider === 'cashfree' && e1.body.isAutoPay === true && String(e1.body.subscriptionSessionId).startsWith('subs_session_mock_') && String(e1.body.subscriptionId).startsWith('aps_sub_'),
      'E1: Weekly checkout creates a REAL (mock-gateway) subscription and returns its session id'
    );
    assert(
      planCall?.body?.plan_id === 'aps_weekly_pass_199_w1' && planCall.body.plan_type === 'PERIODIC' && planCall.body.plan_recurring_amount === 199 && planCall.body.plan_interval_type === 'WEEK' && planCall.body.plan_intervals === 1,
      'E2: Cashfree plan = PERIODIC ₹199 every 1 WEEK (deterministic ID includes amount)'
    );
    const firstCharge = Date.parse(subCall?.body?.subscription_first_charge_time);
    assert(
      subCall?.body?.authorization_details?.authorization_amount === 199 && subCall.body.authorization_details.authorization_amount_refund === false && JSON.stringify(subCall.body.authorization_details.payment_methods) === '["upi"]' && Math.abs(firstCharge - (tBefore + 7 * 864e5)) < 60_000,
      'E3: Auth debit ₹199 (not refunded, UPI only); first recurring charge ≈ +7 days'
    );
    assert(subCall?.body?.customer_details?.customer_email === uW.email && subCall.body.customer_details.customer_phone === '9876543210', 'E4: Customer email/phone sent to Cashfree (required fields)');
    const subIdW = e1.body.subscriptionId as string;
    const recW = await db.getPaymentAuthoritative(subIdW);
    assert(recW?.provider === 'cashfree' && recW.subscriptionId === subIdW && recW.userId === uW.id && recW.status === 'pending' && recW.type === 'subscription', 'E5: Genuine subscription ID persisted against the authenticated user (pending)');

    // Non-paid states grant zero
    const wBal0 = await balance(uW.id);
    for (const st of ['INITIALIZED', 'BANK_APPROVAL_PENDING', 'ACTIVE']) {
      gw.setSubStatus(subIdW, st);
      const x = await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uW.id });
      assert(x.httpStatus === 202 && (await balance(uW.id)) === wBal0, `E6: subscription_status=${st} with no successful debit → ZERO credits`);
    }
    for (const st of ['PENDING', 'INITIALIZED', 'FAILED', 'CANCELLED', 'WEIRD_UNKNOWN']) {
      gw.subPayments.set(subIdW, []);
      gw.addSubPayment(subIdW, { cf: `cf_auth_state_${st}`, type: 'AUTH', status: st, amount: 199 });
      await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uW.id });
      assert((await balance(uW.id)) === wBal0, `E7: AUTH payment_status=${st} → ZERO credits`);
    }
    // restore pending record (FAILED/CANCELLED may have marked it failed; a later real SUCCESS must still repair it)
    gw.subPayments.set(subIdW, []);
    // Tampered amounts / unknown type / currency
    gw.addSubPayment(subIdW, { cf: 'cf_tamper_1', type: 'AUTH', status: 'SUCCESS', amount: 1 });
    gw.addSubPayment(subIdW, { cf: 'cf_tamper_2', type: 'CHARGE', status: 'SUCCESS', amount: 499 });
    gw.addSubPayment(subIdW, { cf: 'cf_tamper_3', type: 'FOO', status: 'SUCCESS', amount: 199 });
    gw.addSubPayment(subIdW, { cf: 'cf_tamper_4', type: 'AUTH', status: 'SUCCESS', amount: 199, currency: 'USD' });
    await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uW.id });
    assert((await balance(uW.id)) === wBal0, 'E8: Wrong amount (₹1 / ₹499), unknown payment_type, wrong currency → ZERO credits');

    // Real AUTH success
    gw.subPayments.set(subIdW, []);
    gw.setSubStatus(subIdW, 'ACTIVE');
    gw.addSubPayment(subIdW, { cf: 'cf_w_auth', type: 'AUTH', status: 'SUCCESS', amount: 199 });
    const wr = await Promise.all([1, 2, 3].map(() => svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uW.id })));
    assert(wr.every((x) => x.httpStatus === 200) && (await balance(uW.id)) === wBal0 + 230, 'E9: Verified ₹199 AUTH debit grants exactly 230 credits once (3 concurrent verifications)');
    const wGrant = ((await db.getWalletAuthoritative(uW.id)).grants || []).find((g) => g.referenceId === 'cf_pay_cf_w_auth');
    const wSpan = wGrant?.expiresAt ? Date.parse(wGrant.expiresAt) - Date.parse(wGrant.grantedAt) : 0;
    assert(Boolean(wGrant) && Math.abs(wSpan - 7 * 864e5) < 2000, 'E10: Weekly credits expire exactly 7 days after grant');
    const wSub = await db.getSubscriptionAuthoritative(uW.id);
    assert(wSub?.provider === 'cashfree' && wSub.mandateId === subIdW && wSub.planId === 'plan_weekly_pass' && wSub.status === 'active' && wSub.renewalAmount === 199, 'E11: UserSubscription stored with provider=cashfree, real mandateId, active');
    const wTx = (await db.getUserTransactions(uW.id)).find((t: any) => t.referenceId === 'cf_pay_cf_w_auth') as any;
    assert(Boolean(wTx) && !/renewal|top-up|intro/i.test(wTx.description || ''), 'E12: Weekly credit description avoids expiry-keyword collisions ("renewal"/"top-up"/"intro")');
    const wRecDone = await db.getPaymentAuthoritative(subIdW);
    assert(wRecDone?.status === 'captured' && wRecDone.verificationStatus === 'verified', 'E13: Subscription PaymentRecord captured/verified');

    // Renewal
    const paidThrough1 = Date.parse((await db.getSubscriptionAuthoritative(uW.id))!.paidThroughAt!);
    gw.addSubPayment(subIdW, { cf: 'cf_w_chg1', type: 'CHARGE', status: 'SUCCESS', amount: 199 });
    await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uW.id });
    await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uW.id });
    assert((await balance(uW.id)) === wBal0 + 460, 'E14: Each verified ₹199 recurring debit grants exactly 230 once (AUTH + 1 CHARGE = 460)');
    const renRec = await db.getPaymentAuthoritative('cf_sub_pay_cf_w_chg1');
    assert(renRec?.type === 'recurring_renewal' && renRec.provider === 'cashfree' && renRec.status === 'captured', 'E15: Recurring debit recorded as recurring_renewal PaymentRecord');
    const paidThrough2 = Date.parse((await db.getSubscriptionAuthoritative(uW.id))!.paidThroughAt!);
    assert(paidThrough2 >= paidThrough1, 'E16: paidThroughAt never moves backwards');

    // Failed renewal → past_due, zero credits, no regress of credits
    gw.addSubPayment(subIdW, { cf: 'cf_w_chg2', type: 'CHARGE', status: 'FAILED', amount: 199, at: new Date(Date.now() + 1000), failure: 'insufficient funds' });
    await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uW.id });
    const wSub2 = await db.getSubscriptionAuthoritative(uW.id);
    assert((await balance(uW.id)) === wBal0 + 460 && wSub2?.status === 'past_due', 'E17: FAILED renewal → ZERO credits, status past_due');
    gw.addSubPayment(subIdW, { cf: 'cf_w_chg2', type: 'CHARGE', status: 'FAILED', amount: 199 }); // duplicate row of same payment
    await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uW.id });
    assert((await balance(uW.id)) === wBal0 + 460, 'E18: Duplicate/failed rows never add credits');

    // Cross-user / unknown
    const xr = await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdW, expectedUserId: uOther.id });
    assert(xr.httpStatus === 404, 'E19: Another user cannot settle my subscription (404)');
    const xu = await svc.settleCashfreeSubscription(deps, { subscriptionId: 'aps_sub_unknown', expectedUserId: uW.id });
    assert(xu.httpStatus === 404, 'E20: Unknown subscription → 404');

    // Guard: no second live mandate
    gw.calls.length = 0;
    const e21 = await svc.createCashfreeCheckout(deps, { user: uW, type: 'plan', targetId: 'plan_monthly_pass' });
    assert(e21.httpStatus === 409 && e21.body.code === 'EXISTING_SUBSCRIPTION_ACTIVE' && gw.callsTo('POST', '/subscriptions').length === 0, 'E21: Active mandate blocks a second subscription (no orphaned/double mandate), nothing created at Cashfree');

    // Top-up after Cashfree subscription is allowed (entitled)
    const e22 = await svc.createCashfreeCheckout(deps, { user: uW, type: 'topup', targetId: 'topup_49' });
    assert(e22.httpStatus === 200 && e22.body.type === 'topup', 'E22: Top-up eligibility works with a Cashfree-activated plan');

    // =========================================================================================
    console.log('\n--- F. Monthly subscription ---');
    const uM = await mkUser('monthly');
    const f1 = await svc.createCashfreeCheckout(deps, { user: uM, type: 'plan', targetId: 'plan_monthly_pass' });
    const mPlan = gw.plans.get('aps_monthly_pass_998_m1');
    assert(f1.httpStatus === 200 && mPlan?.plan_interval_type === 'MONTH' && mPlan.plan_recurring_amount === 998, 'F1: Monthly = PERIODIC ₹998 every 1 MONTH');
    const subIdM = f1.body.subscriptionId as string;
    gw.setSubStatus(subIdM, 'ACTIVE');
    gw.addSubPayment(subIdM, { cf: 'cf_m_auth', type: 'AUTH', status: 'SUCCESS', amount: 998 });
    await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdM, expectedUserId: uM.id });
    const mGrant = ((await db.getWalletAuthoritative(uM.id)).grants || []).find((g) => g.referenceId === 'cf_pay_cf_m_auth');
    const mSpan = mGrant?.expiresAt ? Date.parse(mGrant.expiresAt) - Date.parse(mGrant.grantedAt) : 0;
    assert((await balance(uM.id)) === 1200 && Boolean(mGrant) && Math.abs(mSpan - 30 * 864e5) < 2000, 'F2: Verified ₹998 → exactly 1200 credits, expiring 30 days after grant');
    gw.addSubPayment(subIdM, { cf: 'cf_m_chg1', type: 'CHARGE', status: 'SUCCESS', amount: 998 });
    await svc.settleCashfreeSubscription(deps, { subscriptionId: subIdM, expectedUserId: uM.id });
    const mGrant2 = ((await db.getWalletAuthoritative(uM.id)).grants || []).find((g) => g.referenceId === 'cf_pay_cf_m_chg1');
    const mSpan2 = mGrant2?.expiresAt ? Date.parse(mGrant2.expiresAt) - Date.parse(mGrant2.grantedAt) : 0;
    assert((await balance(uM.id)) === 2400 && Math.abs(mSpan2 - 30 * 864e5) < 2000, 'F3: Monthly renewal ₹998 → +1200 once, 30-day expiry (not shortened to 7 days)');

    // =========================================================================================
    console.log('\n--- G. Double Bonanza (₹1 intro) — gated, NOT proven on Cashfree ---');
    const uI = await mkUser('intro');
    gw.calls.length = 0;
    const g1 = await svc.createCashfreeCheckout(deps, { user: uI, type: 'plan', targetId: 'plan_intro_daily' });
    assert(g1.httpStatus === 503 && g1.body.code === 'INTRO_PLAN_TEMPORARILY_UNAVAILABLE' && gw.callsTo('POST', '/subscriptions').length === 0, 'G1: Intro plan is blocked by default (503) and nothing is created at Cashfree');
    const tI = Date.now();
    const g2 = await svc.createCashfreeCheckout(depsIntro, { user: uI, type: 'plan', targetId: 'plan_intro_daily' });
    const introSub = gw.callsTo('POST', '/subscriptions').slice(-1)[0];
    const introFirst = Date.parse(introSub?.body?.subscription_first_charge_time);
    assert(
      g2.httpStatus === 200 && introSub.body.authorization_details.authorization_amount === 1 && introSub.body.authorization_details.authorization_amount_refund === false && Math.abs(introFirst - (tI + 24 * 36e5)) < 60_000 && gw.plans.get('aps_intro_daily_499_w1')?.plan_recurring_amount === 499,
      'G2: With the flag ON: auth ₹1 real debit (not refunded), first ₹499 ≈ +24h, plan ₹499 every WEEK'
    );
    const subIdI = g2.body.subscriptionId as string;
    gw.setSubStatus(subIdI, 'ACTIVE');
    gw.addSubPayment(subIdI, { cf: 'cf_i_auth_wrong', type: 'AUTH', status: 'SUCCESS', amount: 499 });
    await svc.settleCashfreeSubscription(depsIntro, { subscriptionId: subIdI, expectedUserId: uI.id });
    assert((await balance(uI.id)) === 0, 'G3: A ₹499 AUTH on the intro plan grants nothing');
    gw.subPayments.set(subIdI, []);
    gw.addSubPayment(subIdI, { cf: 'cf_i_auth', type: 'AUTH', status: 'SUCCESS', amount: 1 });
    await svc.settleCashfreeSubscription(depsIntro, { subscriptionId: subIdI, expectedUserId: uI.id });
    const iGrant = ((await db.getWalletAuthoritative(uI.id)).grants || []).find((g) => g.referenceId === 'cf_pay_cf_i_auth');
    const iSpan = iGrant?.expiresAt ? Date.parse(iGrant.expiresAt) - Date.parse(iGrant.grantedAt) : 0;
    const iSub = await db.getSubscriptionAuthoritative(uI.id);
    assert((await balance(uI.id)) === 40 && Math.abs(iSpan - 24 * 36e5) < 2000 && iSub?.status === 'trial', 'G4: Verified ₹1 → exactly 40 credits (NOT 400), 24h expiry, status trial');
    gw.addSubPayment(subIdI, { cf: 'cf_i_chg1', type: 'CHARGE', status: 'SUCCESS', amount: 499 });
    await svc.settleCashfreeSubscription(depsIntro, { subscriptionId: subIdI, expectedUserId: uI.id });
    await svc.settleCashfreeSubscription(depsIntro, { subscriptionId: subIdI, expectedUserId: uI.id });
    const iGrant2 = ((await db.getWalletAuthoritative(uI.id)).grants || []).find((g) => g.referenceId === 'cf_pay_cf_i_chg1');
    const iSpan2 = iGrant2?.expiresAt ? Date.parse(iGrant2.expiresAt) - Date.parse(iGrant2.grantedAt) : 0;
    assert((await balance(uI.id)) === 440 && Math.abs(iSpan2 - 7 * 864e5) < 2000, 'G5: Verified ₹499 → exactly +400 once, 7-day expiry');
    const g6 = await svc.createCashfreeCheckout(depsIntro, { user: uI, type: 'plan', targetId: 'plan_intro_daily' });
    assert(g6.httpStatus === 409 || g6.httpStatus === 403, 'G6: A second intro purchase is refused (active mandate / claimed offer)');

    // G7: a stale PENDING Razorpay ₹1 intro record must keep blocking a Cashfree intro purchase (no second ₹1, no duplicate mandate).
    const uG7 = await mkUser('intro_legacy_pending');
    const legacyIntroId = `sub_rzp_legacy_intro_${Date.now()}`;
    await db.recordPayment({
      id: `pay_rec_${legacyIntroId}`,
      orderId: legacyIntroId,
      paymentId: legacyIntroId,
      subscriptionId: legacyIntroId,
      userId: uG7.id,
      planId: 'plan_intro_daily',
      provider: 'razorpay',
      amount: 1,
      currency: 'INR',
      type: 'intro_mandate',
      status: 'pending',
      isAutoPay: true,
      verificationStatus: 'unverified',
      createdAt: new Date(Date.now() - 3 * 864e5).toISOString(),
      updatedAt: new Date(Date.now() - 3 * 864e5).toISOString()
    } as any);
    gw.calls.length = 0;
    const g7 = await svc.createCashfreeCheckout(depsIntro, { user: uG7, type: 'plan', targetId: 'plan_intro_daily' });
    const g7Rec = await db.getPaymentAuthoritative(legacyIntroId);
    assert(
      g7.httpStatus === 409 && g7.body.code === 'INTRO_PAYMENT_PENDING_RECONCILIATION' && gw.calls.length === 0,
      'G7: Stale pending Razorpay ₹1 intro record → Cashfree intro purchase refused (409), Cashfree is never called'
    );
    assert(
      g7Rec?.provider === 'razorpay' && g7Rec.status === 'pending' && g7Rec.verificationStatus === 'unverified' && (await balance(uG7.id)) === 0,
      'G8: The historical Razorpay record is left untouched (not mutated, not routed to Cashfree) and the wallet is unchanged'
    );

    // =========================================================================================
    console.log('\n--- H. Webhooks (raw body + signature + idempotency) ---');
    const uH = await mkUser('webhook');
    const hCheckout = await svc.createCashfreeCheckout(deps, { user: uH, type: 'plan', targetId: 'plan_weekly_pass' });
    const subIdH = hCheckout.body.subscriptionId as string;
    const mkWebhook = (type: string, data: any, tsMs = Date.now(), idemKey?: string, overrideSig?: string, tamper = false) => {
      const raw = JSON.stringify({ type, event_time: new Date(tsMs).toISOString(), data });
      const ts = String(tsMs);
      return {
        rawBody: Buffer.from(tamper ? raw.replace('"data"', '"data" ') : raw),
        headers: {
          'x-webhook-signature': overrideSig ?? sign(raw, ts),
          'x-webhook-timestamp': ts,
          ...(idemKey ? { 'x-idempotency-key': idemKey } : {})
        }
      };
    };
    const hBal0 = await balance(uH.id);
    gw.setSubStatus(subIdH, 'ACTIVE');
    gw.addSubPayment(subIdH, { cf: 'cf_h_auth', type: 'AUTH', status: 'SUCCESS', amount: 199 });
    const payload = { subscription_id: subIdH, cf_payment_id: 'cf_h_auth', payment_amount: 199, payment_status: 'SUCCESS' };

    let w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_SUCCESS', payload, Date.now(), 'idem-1', 'bad_signature_value'));
    assert(w.httpStatus === 401 && (await balance(uH.id)) === hBal0, 'H1: Invalid signature → 401, ZERO credits');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_SUCCESS', payload, Date.now(), 'idem-1', undefined, true));
    assert(w.httpStatus === 401 && (await balance(uH.id)) === hBal0, 'H2: Modified raw body (valid signature of the original) → 401, ZERO credits');
    w = await svc.processCashfreeWebhook(deps, { rawBody: Buffer.from('{}'), headers: {} });
    assert(w.httpStatus === 401, 'H3: Missing signature headers → 401');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_SUCCESS', payload, Date.now() - 3 * 864e5, 'idem-old'));
    assert(w.httpStatus === 400 && (await balance(uH.id)) === hBal0, 'H4: Correctly signed but stale timestamp (replay) → 400, ZERO credits');
    w = await svc.processCashfreeWebhook({ db, adapter: unconfigured } as any, mkWebhook('SUBSCRIPTION_PAYMENT_SUCCESS', payload));
    assert(w.httpStatus === 503, 'H5: Unconfigured server → 503 (so Cashfree retries), nothing processed');

    // Pending state webhook: valid signature but Cashfree says nothing paid → 200 pending, zero credits
    const uHp = await mkUser('webhook_pending');
    const hp = await svc.createCashfreeCheckout(deps, { user: uHp, type: 'plan', targetId: 'plan_weekly_pass' });
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_AUTH_STATUS', { subscription_id: hp.body.subscriptionId, payment_status: 'SUCCESS' }, Date.now(), 'idem-pending'));
    assert(w.httpStatus === 200 && w.body.status === 'pending' && (await balance(uHp.id)) === 0, 'H6: Signed event claiming success while Cashfree shows nothing paid → ZERO credits (webhook is only a trigger)');

    // Valid → credits once; duplicate and out-of-order do not double
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_SUCCESS', payload, Date.now(), 'idem-1'));
    assert(w.httpStatus === 200 && w.body.status === 'processed' && (await balance(uH.id)) === hBal0 + 230, 'H7: Valid signed SUBSCRIPTION_PAYMENT_SUCCESS → 230 credits once');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_SUCCESS', payload, Date.now(), 'idem-1'));
    assert(w.httpStatus === 200 && w.body.status === 'already_processed' && (await balance(uH.id)) === hBal0 + 230, 'H8: Duplicate delivery (same x-idempotency-key) → no double grant');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_SUCCESS', payload, Date.now(), 'idem-2-different-key'));
    assert((await balance(uH.id)) === hBal0 + 230, 'H9: Same payment redelivered with a NEW idempotency key → still no double grant (ledger reference dedupe)');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_STATUS_CHANGED', { subscription_id: subIdH, subscription_status: 'INITIALIZED' }, Date.now(), 'idem-ooo'));
    const hSub = await db.getSubscriptionAuthoritative(uH.id);
    assert((await balance(uH.id)) === hBal0 + 230 && hSub?.status === 'active' && (await db.getPaymentAuthoritative(subIdH))?.status === 'captured', 'H10: Out-of-order stale/earlier-state event cannot regress an already-captured payment or active subscription');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_STATUS_CHANGED', { subscription_id: 'aps_sub_not_ours' }, Date.now(), 'idem-unknown'));
    assert(w.httpStatus === 200 && w.body.status === 'ignored_unknown_reference', 'H11: Event for an unknown subscription is acknowledged and ignored (no retry storm, no state change)');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SOMETHING_NEW', { x: 1 }, Date.now(), 'idem-new'));
    assert(w.httpStatus === 200 && w.body.status === 'ignored_unsupported_event', 'H12: Unsupported event types are ignored safely');

    // PG order webhook
    const hOrder = await svc.createCashfreeCheckout(deps, { user: uTop, type: 'topup', targetId: 'topup_199' });
    const hOrderId = hOrder.body.orderId as string;
    const tBal0 = await balance(uTop.id);
    gw.payOrder(hOrderId, { amount: 199, cfPaymentId: 'cfpay_wh_order' });
    w = await svc.processCashfreeWebhook(deps, mkWebhook('PAYMENT_SUCCESS_WEBHOOK', { order: { order_id: hOrderId, order_amount: 199 }, payment: { cf_payment_id: 'cfpay_wh_order' } }, Date.now(), 'idem-order'));
    assert(w.httpStatus === 200 && (await balance(uTop.id)) === tBal0 + 200, 'H13: PAYMENT_SUCCESS_WEBHOOK → exactly 200 credits (₹199 pack) once');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('PAYMENT_SUCCESS_WEBHOOK', { order: { order_id: hOrderId } }, Date.now(), 'idem-order'));
    assert((await balance(uTop.id)) === tBal0 + 200, 'H14: Duplicate PG webhook → no double grant');

    // Real HTTP + express.json({verify}) raw body capture (same pattern as server.ts)
    const testApp = express();
    testApp.use(express.json({ verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
    testApp.post('/api/payments/cashfree/webhook', async (req: any, res) => {
      const out = await svc.processCashfreeWebhook(deps, { rawBody: req.rawBody, headers: req.headers });
      res.status(out.httpStatus).json(out.body);
    });
    const server = http.createServer(testApp);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as any).port;
    try {
      const uHttp = await mkUser('webhook_http');
      const ch = await svc.createCashfreeCheckout(deps, { user: uHttp, type: 'plan', targetId: 'plan_weekly_pass' });
      const sid = ch.body.subscriptionId as string;
      gw.setSubStatus(sid, 'ACTIVE');
      gw.addSubPayment(sid, { cf: 'cf_http_auth', type: 'AUTH', status: 'SUCCESS', amount: 199 });
      // Deliberately unusual whitespace/key order: only a byte-exact raw body validates.
      const raw = `{ "data" :{"subscription_id":"${sid}"},   "type":"SUBSCRIPTION_PAYMENT_SUCCESS","event_time":"${new Date().toISOString()}" }`;
      const ts = String(Date.now());
      const send = async (body: string, signature: string) => {
        const resp = await fetch(`http://127.0.0.1:${port}/api/payments/cashfree/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-webhook-signature': signature, 'x-webhook-timestamp': ts, 'x-idempotency-key': 'http-idem-1' },
          body
        });
        return { status: resp.status, body: await resp.json() };
      };
      const bad = await send(JSON.stringify(JSON.parse(raw)), sign(raw, ts));
      assert(bad.status === 401 && (await balance(uHttp.id)) === 0, 'H15: Re-serialised JSON (different bytes) fails verification over real HTTP — raw body is what is signed');
      const good = await send(raw, sign(raw, ts));
      assert(good.status === 200 && good.body.status === 'processed' && (await balance(uHttp.id)) === 230, 'H16: Byte-exact raw body over real HTTP verifies and grants 230 once');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // H17–H21: remaining subscription events. Every settle event is only a TRIGGER; credits come from Cashfree's own records.
    const uEx = await mkUser('webhook_exec');
    const exCheckout = await svc.createCashfreeCheckout(deps, { user: uEx, type: 'plan', targetId: 'plan_weekly_pass' });
    const subIdEx = exCheckout.body.subscriptionId as string;
    const exClaim = { subscription_id: subIdEx, cf_payment_id: 'cf_ex_auth', execution_status: 'SUCCESS', payment_status: 'SUCCESS' };
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_EXECUTION_STATUS', exClaim, Date.now(), 'idem-ex-1'));
    assert(w.httpStatus === 200 && w.body.status === 'pending' && (await balance(uEx.id)) === 0, 'H17: SUBSCRIPTION_PAYMENT_EXECUTION_STATUS claiming SUCCESS while Cashfree shows nothing paid → ZERO credits');
    gw.setSubStatus(subIdEx, 'ACTIVE');
    gw.addSubPayment(subIdEx, { cf: 'cf_ex_auth', type: 'AUTH', status: 'SUCCESS', amount: 199 });
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_EXECUTION_STATUS', exClaim, Date.now(), 'idem-ex-2'));
    assert(w.httpStatus === 200 && w.body.status === 'processed' && (await balance(uEx.id)) === 230, 'H18: SUBSCRIPTION_PAYMENT_EXECUTION_STATUS + a real ₹199 debit at Cashfree → 230 credits once');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_EXECUTION_STATUS', exClaim, Date.now(), 'idem-ex-3'));
    assert((await balance(uEx.id)) === 230, 'H19: Redelivered EXECUTION_STATUS with a new idempotency key → no double grant');
    gw.calls.length = 0;
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_NOTIFICATION_STATUS', { subscription_id: subIdEx, notification_status: 'SUCCESS' }, Date.now(), 'idem-nt-1'));
    assert(w.httpStatus === 200 && w.body.status === 'acknowledged' && gw.calls.length === 0 && (await balance(uEx.id)) === 230, 'H20: SUBSCRIPTION_PAYMENT_NOTIFICATION_STATUS is acknowledged only (no Cashfree call, no credits, no state change)');
    for (const ev of ['SUBSCRIPTION_CONTROLLED_EXECUTION_STATUS', 'SUBSCRIPTION_CONTROLLED_NOTIFICATION_STATUS']) {
      w = await svc.processCashfreeWebhook(deps, mkWebhook(ev, { subscription_id: subIdEx, execution_status: 'SUCCESS' }, Date.now(), `idem-${ev}`));
      assert(w.httpStatus === 200 && w.body.status === 'ignored_unsupported_event' && (await balance(uEx.id)) === 230, `H21: ${ev} (merchant-controlled flow, not used by PERIODIC plans) → acknowledged as unsupported, zero effect`);
    }

    // H22–H24: a renewal whose webhook NEVER arrives is still credited exactly once by the user-triggered reconcile path
    // (this is what the app's renewal safety net calls — Cashfree does not replay missed subscription webhooks).
    gw.addSubPayment(subIdEx, { cf: 'cf_ex_renewal1', type: 'CHARGE', status: 'SUCCESS', amount: 199, at: new Date(Date.now() + 7 * 864e5) });
    const missed1 = await svc.reconcileCashfreeForUser(deps, { userId: uEx.id, subscriptionId: subIdEx });
    assert(missed1.httpStatus === 200 && (await balance(uEx.id)) === 460, 'H22: Renewal debit with NO webhook is credited (+230) by reconcile, using only Cashfree server-to-server data');
    const missed2 = await svc.reconcileCashfreeForUser(deps, { userId: uEx.id, subscriptionId: subIdEx });
    const missed3 = await svc.reconcileCashfreeForUser(deps, { userId: uEx.id, subscriptionId: subIdEx });
    assert(missed2.httpStatus === 200 && missed3.httpStatus === 200 && (await balance(uEx.id)) === 460, 'H23: Repeating the reconcile (throttled client re-check / late webhook) never grants the same renewal twice');
    w = await svc.processCashfreeWebhook(deps, mkWebhook('SUBSCRIPTION_PAYMENT_SUCCESS', { subscription_id: subIdEx, cf_payment_id: 'cf_ex_renewal1' }, Date.now(), 'idem-late-1'));
    assert((await balance(uEx.id)) === 460, 'H24: The late webhook for an already-reconciled renewal adds nothing');
    const otherUserRecon = await svc.reconcileCashfreeForUser(deps, { userId: uOther.id, subscriptionId: subIdEx });
    assert(otherUserRecon.httpStatus === 404 && (await balance(uEx.id)) === 460, 'H25: Another user cannot trigger reconcile for my subscription');

    // =========================================================================================
    console.log('\n--- I. Cancellation (confirmed state only) ---');
    const wSubForCancel = (await db.getSubscriptionAuthoritative(uM.id))!;
    gw.cancelMode = 'fail';
    let cr = await svc.cancelCashfreeSubscriptionForUser(deps, { sub: { ...wSubForCancel } });
    assert(cr.httpStatus === 502 && cr.body.success === false && (await db.getSubscriptionAuthoritative(uM.id))?.status !== 'cancelled', 'I1: Cashfree cancel fails → 502, local subscription NOT marked cancelled');
    gw.cancelMode = 'pending';
    cr = await svc.cancelCashfreeSubscriptionForUser(deps, { sub: { ...wSubForCancel } });
    assert(cr.httpStatus === 202 && cr.body.success === false && cr.body.pending === true && (await db.getSubscriptionAuthoritative(uM.id))?.status !== 'cancelled', 'I2: Cashfree accepts but state not CANCELLED → pending (202), NOT reported as success, local unchanged');
    gw.cancelMode = 'confirm';
    cr = await svc.cancelCashfreeSubscriptionForUser(deps, { sub: { ...wSubForCancel } });
    const mAfter = await db.getSubscriptionAuthoritative(uM.id);
    assert(cr.httpStatus === 200 && cr.body.success === true && cr.body.providerConfirmed === true && mAfter?.status === 'cancelled' && Boolean(mAfter.cancelledAt) && gw.subs.get(subIdM).subscription_status === 'CANCELLED', 'I3: Success reported ONLY after Cashfree state is CANCELLED; local status updated');
    assert(gw.callsTo('POST', `/subscriptions/${subIdM}/manage`).some((c) => c.body?.action === 'CANCEL'), 'I4: A real POST /subscriptions/{id}/manage {action: CANCEL} was sent');
    const noId = await svc.cancelCashfreeSubscriptionForUser(deps, { sub: { ...wSubForCancel, mandateId: '', subscriptionId: '' } as any });
    assert(noId.httpStatus === 400 && noId.body.success === false, 'I5: Subscription without a Cashfree ID cannot be "cancelled" (no fake success)');
    const rr = await new PaymentRouter().cancelSubscription({ subscriptionId: 'x', provider: 'cashfree' } as any);
    assert(rr.success === false, 'I6: PaymentRouter dispatches cancel by the stored provider; unconfigured Cashfree → success=false (no false success)');

    // =========================================================================================
    console.log('\n--- J. Legacy Razorpay records are never routed to Cashfree ---');
    const uL = await mkUser('legacy');
    const legacyOrder = `order_legacy_${Date.now()}`;
    await db.recordPayment({
      id: `pay_rec_legacy_${Date.now()}`,
      orderId: legacyOrder,
      paymentId: legacyOrder,
      userId: uL.id,
      planId: 'topup_99',
      provider: 'razorpay',
      amount: 99,
      currency: 'INR',
      type: 'one_time',
      status: 'pending',
      isAutoPay: false,
      verificationStatus: 'unverified',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    } as any);
    gw.calls.length = 0;
    const lr = await svc.reconcileCashfreeForUser(deps, { userId: uL.id, orderId: legacyOrder });
    const ls = await svc.settleCashfreeOrder(deps, { orderId: legacyOrder, expectedUserId: uL.id });
    assert(lr.httpStatus === 404 && ls.httpStatus === 404 && gw.calls.length === 0 && (await balance(uL.id)) === 0, 'J1: A provider=razorpay record is NOT settled/reconciled by Cashfree and Cashfree is never even called');

    // =========================================================================================
    console.log('\n--- K. Static wiring & security checks (source) ---');
    const read = (p: string) => fs.readFileSync(path.resolve(process.cwd(), p), 'utf-8');
    const serverSrc = read('server.ts');
    assert(serverSrc.includes("app.post('/api/payments/cashfree/webhook'") && serverSrc.includes("app.post('/api/razorpay/webhook', handleRazorpayWebhook)") && serverSrc.includes("app.post('/api/payments/webhook', handleRazorpayWebhook)"), 'K1: Cashfree webhook route added; Razorpay webhook routes preserved');
    assert(serverSrc.includes("stored.provider === 'cashfree'") && serverSrc.includes('reconcileCustomerRazorpayPayment({') && serverSrc.includes("sub.provider === 'cashfree'") && serverSrc.includes('razorpayAdapter.cancelSubscription(sub.mandateId)'), 'K2: verify/reconcile/cancel dispatch on the STORED provider; Razorpay path preserved');
    assert(serverSrc.includes('paymentRouter.getActiveProviderName()') && !/body\??\.provider/.test(serverSrc.slice(serverSrc.indexOf("app.post('/api/payments/checkout/order'"), serverSrc.indexOf("app.post('/api/payments/checkout/order'") + 1500)), 'K3: New-checkout provider is chosen server-side only (client "provider" ignored)');
    const frontendFiles = ['src/components/PlansModal.tsx', 'src/components/TopUpModal.tsx', 'src/context/AppContext.tsx', 'src/utils/cashfreeCheckout.ts'];
    assert(frontendFiles.every((f) => !/CASHFREE_SECRET_KEY|CASHFREE_APP_ID|x-client-secret|x-client-id/i.test(read(f))), 'K4: No Cashfree credentials/headers referenced in frontend files');
    const newFiles = ['src/services/payments/cashfreeAdapter.ts', 'src/services/payments/cashfreePaymentService.ts', '.env.example'];
    assert(newFiles.every((f) => !/(CASHFREE_SECRET_KEY|CASHFREE_APP_ID)[ \t]*=[ \t]*['"]?[A-Za-z0-9_]{6,}/.test(read(f))), 'K5: No hard-coded Cashfree credential values in source/.env.example');
    assert(!/console\.(log|error|warn)\([^)]*(secretKey|x-client-secret|CASHFREE_SECRET_KEY)/.test(read('src/services/payments/cashfreeAdapter.ts') + read('src/services/payments/cashfreePaymentService.ts')), 'K6: Credentials are never logged');
    const adapterSrc = read('src/services/payments/cashfreeAdapter.ts');
    assert(!/cf_\$\{|Date\.now\(\)\.toString\(36\)\}\s*`?\s*,\s*paymentSessionId/.test(adapterSrc) && adapterSrc.includes('missing_payment_session') && adapterSrc.includes('missing_subscription_session'), 'K7: No fabricated order/session/subscription IDs — fails closed if Cashfree returns none');
    assert(adapterSrc.includes('timingSafeEqual'), 'K8: Webhook signature compared in constant time');
    assert(!JSON.stringify(cashfreeAdapter.getPublicConfig()).includes('secret'), 'K9: Singleton adapter public config exposes no secret fields');
    const ctxSrc = read('src/context/AppContext.tsx');
    const safetyIdx = ctxSrc.indexOf('Cashfree renewal safety net');
    const safetyEnd = ctxSrc.indexOf('// Initiate Cashfree Checkout Order / Subscription', safetyIdx);
    const safetySrc = safetyIdx >= 0 && safetyEnd > safetyIdx ? ctxSrc.slice(safetyIdx, safetyEnd) : '';
    assert(
      safetyIdx >= 0 &&
        safetySrc.includes("activeSubscription.provider !== 'cashfree'") &&
        safetySrc.includes('CASHFREE_RENEWAL_CHECK_INTERVAL_MS') &&
        safetySrc.includes('lumina_cf_renewal_check_') &&
        safetySrc.includes('reconcilePayment(undefined, subscriptionId)') &&
        !/creditWallet|setWallet|addCredits/.test(safetySrc),
      'K10: Renewal safety net is Cashfree-only, throttled per subscription, only asks the SERVER to reconcile and never touches credits on the client'
    );
    const svcSrc = read('src/services/payments/cashfreePaymentService.ts');
    const settleSet = (/const SUBSCRIPTION_SETTLE_EVENTS = new Set\(\[([\s\S]*?)\]\);/.exec(svcSrc)?.[1] || '');
    const ackSet = (/const SUBSCRIPTION_ACK_ONLY_EVENTS = new Set\(\[([\s\S]*?)\]\);/.exec(svcSrc)?.[1] || '');
    assert(
      settleSet.includes('SUBSCRIPTION_PAYMENT_EXECUTION_STATUS') && ackSet.includes('SUBSCRIPTION_PAYMENT_NOTIFICATION_STATUS') && !/CONTROLLED/.test(settleSet + ackSet),
      'K11: Webhook event sets are exactly as documented (settle incl. EXECUTION_STATUS, ack-only incl. NOTIFICATION_STATUS, CONTROLLED_* deliberately unhandled)'
    );
    const checkoutBlock = serverSrc.slice(serverSrc.indexOf("app.post('/api/payments/checkout/order'"), serverSrc.indexOf("app.post('/api/payments/verify'"));
    assert(
      checkoutBlock.includes("paymentRouter.getActiveProviderName() !== 'cashfree'") &&
        checkoutBlock.includes('res.status(503)') &&
        !checkoutBlock.includes('razorpayAdapter.createOrder') &&
        !checkoutBlock.includes('razorpayAdapter.createSubscription'),
      'K12: /api/payments/checkout/order returns 503 when Cashfree is unavailable and has ZERO Razorpay creation paths'
    );
    const configBlock = serverSrc.slice(serverSrc.indexOf("app.get('/api/payments/config'"), serverSrc.indexOf("app.get('/api/payments/razorpay/capabilities'"));
    assert(
      !configBlock.includes('RAZORPAY_KEY_ID') && configBlock.includes('newPaymentsAvailable'),
      'K13: /api/payments/config no longer exposes RAZORPAY_KEY_ID or Razorpay live flag'
    );
    assert(!read('index.html').includes('checkout.razorpay.com'), 'K14: index.html removed obsolete Razorpay checkout script');
    assert(
      !/window\.Razorpay|\(window as any\)\.Razorpay/.test(read('src/components/PlansModal.tsx') + read('src/components/TopUpModal.tsx')),
      'K15: PlansModal and TopUpModal have ZERO window.Razorpay checkout paths'
    );
    const cronBlock = serverSrc.slice(serverSrc.indexOf("app.post('/api/internal/advance-jobs'"), serverSrc.indexOf("app.get('/api/notifications/config'"));
    assert(
      cronBlock.includes('INTERNAL_CRON_SECRET') && cronBlock.includes('timingSafeEqual') && cronBlock.includes('sweepDueCashfreeSubscriptions'),
      'K16: /api/internal/advance-jobs keeps INTERNAL_CRON_SECRET constant-time auth and triggers Cashfree renewal sweep'
    );
    const capBlock = serverSrc.slice(serverSrc.indexOf("app.get('/api/payments/razorpay/capabilities'"), serverSrc.indexOf("app.post('/api/payments/checkout/order'"));
    assert(capBlock.includes('res.status(410)'), 'K17: /api/payments/razorpay/capabilities returns 410 Gone (disabled)');
    assert(configBlock.includes('subscriptionsAvailable'), 'K18: /api/payments/config exposes subscriptionsAvailable gate flag');
    assert(
      svc.isCashfreeSubscriptionsEnabled({}) === false &&
        svc.isCashfreeSubscriptionsEnabled({ CASHFREE_SUBSCRIPTIONS_ENABLED: 'false' }) === false &&
        svc.isCashfreeSubscriptionsEnabled({ CASHFREE_SUBSCRIPTIONS_ENABLED: 'true' }) === true,
      'K19: isCashfreeSubscriptionsEnabled is strictly false unless explicitly set to true'
    );
    const uSubLock = await mkUser('sub_locked');
    const callsBeforeLock = gw.calls.length;
    const wkLock = await svc.createCashfreeCheckout(depsDefaultLocked, { user: uSubLock, type: 'plan', targetId: 'plan_weekly_pass' });
    const moLock = await svc.createCashfreeCheckout(depsDefaultLocked, { user: uSubLock, type: 'plan', targetId: 'plan_monthly_pass' });
    assert(
      wkLock.httpStatus === 503 &&
        wkLock.body.code === 'SUBSCRIPTIONS_TEMPORARILY_UNAVAILABLE' &&
        moLock.httpStatus === 503 &&
        moLock.body.code === 'SUBSCRIPTIONS_TEMPORARILY_UNAVAILABLE' &&
        gw.calls.length === callsBeforeLock,
      'K20: Weekly & monthly recurring subscriptions fail closed (503) when CASHFREE_SUBSCRIPTIONS_ENABLED is unset/false with ZERO Cashfree calls'
    );
    await giveEntitlement(uSubLock.id);
    const topLock = await svc.createCashfreeCheckout(depsDefaultLocked, { user: uSubLock, type: 'topup', targetId: 'topup_49' });
    assert(topLock.httpStatus === 200 && topLock.body.provider === 'cashfree', 'K21: One-time top-up checkout remains allowed even when recurring subscriptions are gated OFF');

    // =========================================================================================
    console.log('\n--- L. Server-side Cashfree renewal sweep ---');
    const uncfgAdapter = new CashfreeAdapter({ fetchImpl: gw.fetchImpl as any, env: { CASHFREE_ENVIRONMENT: 'sandbox' } });
    const lSkip = await svc.sweepDueCashfreeSubscriptions({ db, adapter: uncfgAdapter } as any);
    assert(lSkip.skipped === true && lSkip.reason === 'cashfree_not_configured' && lSkip.checked === 0, 'L1: Renewal sweep skips cleanly when Cashfree is unconfigured');

    // Create an active due Cashfree weekly subscription whose renewal webhook was missed
    const uSw = await mkUser('sweep_due');
    const swCheckout = await svc.createCashfreeCheckout(deps, { user: uSw, type: 'plan', targetId: 'plan_weekly_pass' });
    const swSubId = swCheckout.body.subscriptionId;
    gw.subs.get(swSubId).subscription_status = 'ACTIVE';
    gw.subPayments.set(swSubId, [
      { payment_id: 'pa_sw1', cf_payment_id: 'cf_sw_auth_1', subscription_id: swSubId, payment_type: 'AUTH', payment_status: 'SUCCESS', payment_amount: 199, payment_currency: 'INR', payment_initiated_date: new Date(Date.now() - 8 * 86400_000).toISOString() }
    ]);
    await svc.settleCashfreeSubscription(deps, { subscriptionId: swSubId, expectedUserId: uSw.id });
    const swSubDoc = await db.getSubscriptionAuthoritative(uSw.id);
    if (swSubDoc) {
      swSubDoc.nextChargeAt = new Date(Date.now() - 60_000).toISOString(); // due now
      await db.setSubscription(swSubDoc);
    }
    // Add a legacy Razorpay subscription & a cancelled Cashfree subscription (both must be ignored by sweep)
    const uSwRzp = await mkUser('sweep_rzp');
    await db.setSubscription({
      id: 'sub_rzp_due_1',
      userId: uSwRzp.id,
      planId: 'plan_weekly_pass',
      planName: 'Creator Weekly',
      provider: 'razorpay',
      mandateId: 'sub_rzp_due_1',
      status: 'active',
      startAt: new Date(Date.now() - 8 * 86400_000).toISOString(),
      nextChargeAt: new Date(Date.now() - 60_000).toISOString(),
      renewalAmount: 199
    });
    const uSwCan = await mkUser('sweep_cancelled');
    await db.setSubscription({
      id: 'aps_sub_cancelled_1',
      userId: uSwCan.id,
      planId: 'plan_weekly_pass',
      planName: 'Creator Weekly',
      provider: 'cashfree',
      mandateId: 'aps_sub_cancelled_1',
      subscriptionId: 'aps_sub_cancelled_1',
      status: 'cancelled',
      cancelledAt: new Date().toISOString(),
      startAt: new Date(Date.now() - 8 * 86400_000).toISOString(),
      nextChargeAt: new Date(Date.now() - 60_000).toISOString(),
      renewalAmount: 199
    });
    // Record missed renewal debit at Cashfree
    gw.subPayments.get(swSubId)!.push({
      payment_id: 'pc_sw1',
      cf_payment_id: 'cf_sw_ren_1',
      subscription_id: swSubId,
      payment_type: 'CHARGE',
      payment_status: 'SUCCESS',
      payment_amount: 199,
      payment_currency: 'INR',
      payment_initiated_date: new Date(Date.now() - 30_000).toISOString()
    });
    const dueList = await db.listDueCashfreeSubscriptions(Date.now(), 25);
    assert(
      dueList.some((s) => s.subscriptionId === swSubId) &&
        !dueList.some((s) => s.provider === 'razorpay') &&
        !dueList.some((s) => s.subscriptionId === 'aps_sub_cancelled_1'),
      'L2: listDueCashfreeSubscriptions includes due active Cashfree sub and excludes Razorpay and cancelled subs'
    );
    const lSweep1 = await svc.sweepDueCashfreeSubscriptions(deps, { maxPerTick: 25 });
    assert(
      lSweep1.skipped === false && lSweep1.settled >= 1 && lSweep1.creditsAdded === 230 && (await balance(uSw.id)) === 460,
      'L3: Renewal sweep recovers missed Cashfree renewal debit (+230 exactly once)'
    );
    const lSweep2 = await svc.sweepDueCashfreeSubscriptions(deps, { maxPerTick: 25 });
    assert(lSweep2.creditsAdded === 0 && (await balance(uSw.id)) === 460 && (await balance(uSwRzp.id)) === 0, 'L4: Repeat renewal sweep grants ZERO duplicate credits and never touches Razorpay');
  } finally {
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {}
  }

  console.log(`\n=== FOCUSED CASHFREE (MOCK GATEWAY) VERIFICATION SUMMARY: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('[FATAL TEST ERROR]', err);
  process.exit(1);
});
