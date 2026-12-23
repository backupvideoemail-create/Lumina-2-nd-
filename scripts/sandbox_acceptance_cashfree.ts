/**
 * Focused REAL Cashfree SANDBOX acceptance run (no mocks, no database, no wallet).
 *
 *   CASHFREE_ENVIRONMENT=sandbox CASHFREE_APP_ID=<sandbox id> CASHFREE_SECRET_KEY=<sandbox secret> \
 *     npm run test:cashfree-sandbox
 *
 * Safety:
 *  - Refuses to run unless CASHFREE_ENVIRONMENT is explicitly "sandbox" (never touches api.cashfree.com).
 *  - Exits 2 (BLOCKED) when credentials are missing. Credential values are never printed or logged.
 *  - Part 1 (S1-S6) calls only the adapter (orders, plans, subscriptions, cancel).
 *  - Part 2 (SV1-SV10) drives the real service layer (checkout, settle, signed webhooks, reconcile, cancel) against the
 *    real Sandbox API but with a THROWAWAY in-memory/temp-file database. It refuses to run unless the isolated test
 *    environment is active (npm run test:cashfree-sandbox sets it), so it can never write to Firestore, a real wallet,
 *    real credits or the Razorpay path. Nothing is authorised or charged here, so no money moves.
 *
 * What this CANNOT prove (needs a human/UPI simulator or a public webhook URL) is listed as MANUAL at the end.
 * Mock PASS != Sandbox PASS != Production PASS.
 */
import crypto from 'crypto';
import os from 'os';
import path from 'path';
import fs from 'fs';
import {
  CashfreeAdapter,
  CashfreeApiError,
  isCashfreeCancelledState,
  readCashfreeConfig
} from '../src/services/payments/cashfreeAdapter.ts';
import { CENTRAL_SUBSCRIPTION_PLANS } from '../src/config/subscriptionConfig.ts';
import {
  cancelCashfreeSubscriptionForUser,
  computeFirstChargeMs,
  createCashfreeCheckout,
  getCashfreePlanDefinition,
  processCashfreeWebhook,
  reconcileCashfreeForUser,
  settleCashfreeOrder,
  settleCashfreeSubscription
} from '../src/services/payments/cashfreePaymentService.ts';

type Status = 'PASS' | 'FAIL' | 'INFO' | 'MANUAL';
export interface SandboxResult {
  id: string;
  status: Status;
  detail: string;
}

const CUSTOMER_PHONE = '9999999999';
const CUSTOMER_EMAIL = 'sandbox.tester@example.com';
const EXPIRY_YEARS = 5;

const mask = (value: string | undefined) => (value ? `${value.slice(0, 4)}...(${value.length} chars)` : '(empty)');
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
const describeError = (err: any) =>
  err instanceof CashfreeApiError ? `HTTP ${err.status} ${err.code || ''} ${err.message}`.trim() : String(err?.message || err);


// ------------------------------------------------------------------------------------------------
// Part 2 — service layer against the REAL Sandbox API with a throwaway database
// ------------------------------------------------------------------------------------------------
async function runServiceLevelSandbox(
  adapter: CashfreeAdapter,
  webhookSecret: string,
  rec: (id: string, status: Status, detail: string) => void,
  step: (id: string, fn: () => Promise<void>) => Promise<void>,
  stamp: number
): Promise<void> {
  if (process.env.IS_ISOLATED_TEST !== 'true' && process.env.NODE_ENV !== 'test') {
    rec('SV0 isolated database guard', 'FAIL', 'Refusing to run service-level checks: isolated test environment is not active (use npm run test:cashfree-sandbox). No database was touched.');
    return;
  }
  const { ProductionDatabase } = await import('../src/services/db/database.ts');
  const dbPath = path.join(os.tmpdir(), `cashfree_sandbox_acceptance_${stamp}.json`);
  const db = new ProductionDatabase(dbPath);
  const cfg = adapter.getConfig();
  const deps = { db, adapter, subscriptionsEnabled: cfg.environment === 'sandbox' } as any;
  const sign = (raw: string, ts: string) => crypto.createHmac('sha256', webhookSecret).update(ts + raw).digest('base64');
  const webhook = (type: string, data: any, idem: string) => {
    const raw = JSON.stringify({ type, event_time: new Date().toISOString(), data });
    const ts = String(Date.now());
    return { rawBody: Buffer.from(raw), headers: { 'x-webhook-signature': sign(raw, ts), 'x-webhook-timestamp': ts, 'x-idempotency-key': idem } };
  };
  const balanceOf = async (userId: string) => (await db.getWalletAuthoritative(userId)).balance;
  const mkUser = async (label: string) => {
    const created = await db.getOrCreateUserAsync({ firebaseUid: `uid_sbx_${label}_${stamp}`, email: CUSTOMER_EMAIL, name: `Sandbox ${label}` });
    const user = created.user;
    user.phone = CUSTOMER_PHONE;
    await db.saveUser(user);
    return user;
  };

  try {
    // SV1-SV5: weekly subscription through checkout + settle + signed webhooks (nothing is authorised, so nothing may be credited)
    const subUser = await mkUser('weekly');
    let subscriptionId = '';
    await step('SV1 weekly checkout', async () => {
      const checkout = await createCashfreeCheckout(deps, { user: subUser, type: 'plan', targetId: 'plan_weekly_pass' });
      subscriptionId = String(checkout.body.subscriptionId || '');
      rec('SV1.1 checkout returns a real subscription session', checkout.httpStatus === 200 && Boolean(checkout.body.subscriptionSessionId) && Boolean(subscriptionId) ? 'PASS' : 'FAIL', `http=${checkout.httpStatus} sub=${subscriptionId || '-'} session=${mask(checkout.body.subscriptionSessionId)}`);
      const stored = subscriptionId ? await db.getPaymentAuthoritative(subscriptionId) : null;
      rec('SV1.2 pending record stored for the user (provider=cashfree)', stored?.provider === 'cashfree' && stored.status === 'pending' && stored.userId === subUser.id ? 'PASS' : 'FAIL', `provider=${stored?.provider} status=${stored?.status}`);
    });

    if (subscriptionId) {
      await step('SV2 settle unauthorised subscription', async () => {
        const first = await settleCashfreeSubscription(deps, { subscriptionId, expectedUserId: subUser.id });
        const second = await settleCashfreeSubscription(deps, { subscriptionId, expectedUserId: subUser.id });
        rec('SV2.1 un-authorised subscription grants ZERO credits (pending)', first.httpStatus === 202 && second.httpStatus === 202 && (await balanceOf(subUser.id)) === 0 ? 'PASS' : 'FAIL', `first=${first.httpStatus}/${first.body.status} second=${second.httpStatus}/${second.body.status} balance=${await balanceOf(subUser.id)}`);
      });

      await step('SV3 signed webhooks', async () => {
        const bad = webhook('SUBSCRIPTION_PAYMENT_SUCCESS', { subscription_id: subscriptionId }, `sbx-bad-${stamp}`);
        bad.headers['x-webhook-signature'] = `${bad.headers['x-webhook-signature'].slice(0, -2)}AA`;
        const rejected = await processCashfreeWebhook(deps, bad);
        rec('SV3.1 tampered signature rejected (401), nothing processed', rejected.httpStatus === 401 ? 'PASS' : 'FAIL', `http=${rejected.httpStatus}`);

        const claim = await processCashfreeWebhook(deps, webhook('SUBSCRIPTION_PAYMENT_SUCCESS', { subscription_id: subscriptionId, payment_status: 'SUCCESS' }, `sbx-claim-${stamp}`));
        rec('SV3.2 signed event CLAIMING success while Cashfree shows nothing paid → ZERO credits', claim.httpStatus === 200 && claim.body.status === 'pending' && (await balanceOf(subUser.id)) === 0 ? 'PASS' : 'FAIL', `http=${claim.httpStatus} status=${claim.body.status} balance=${await balanceOf(subUser.id)}`);

        const duplicate = await processCashfreeWebhook(deps, webhook('SUBSCRIPTION_PAYMENT_SUCCESS', { subscription_id: subscriptionId, payment_status: 'SUCCESS' }, `sbx-claim-${stamp}`));
        rec('SV3.3 duplicate delivery is harmless (still ZERO credits)', duplicate.httpStatus === 200 && (await balanceOf(subUser.id)) === 0 ? 'PASS' : 'FAIL', `http=${duplicate.httpStatus} status=${duplicate.body.status}`);

        const exec = await processCashfreeWebhook(deps, webhook('SUBSCRIPTION_PAYMENT_EXECUTION_STATUS', { subscription_id: subscriptionId, execution_status: 'SUCCESS' }, `sbx-exec-${stamp}`));
        rec('SV3.4 SUBSCRIPTION_PAYMENT_EXECUTION_STATUS is only a trigger (ZERO credits without a real debit)', exec.httpStatus === 200 && (await balanceOf(subUser.id)) === 0 ? 'PASS' : 'FAIL', `http=${exec.httpStatus} status=${exec.body.status}`);

        const notify = await processCashfreeWebhook(deps, webhook('SUBSCRIPTION_PAYMENT_NOTIFICATION_STATUS', { subscription_id: subscriptionId, notification_status: 'SUCCESS' }, `sbx-notify-${stamp}`));
        rec('SV3.5 SUBSCRIPTION_PAYMENT_NOTIFICATION_STATUS acknowledged only', notify.httpStatus === 200 && notify.body.status === 'acknowledged' ? 'PASS' : 'FAIL', `http=${notify.httpStatus} status=${notify.body.status}`);

        const controlled = await processCashfreeWebhook(deps, webhook('SUBSCRIPTION_CONTROLLED_EXECUTION_STATUS', { subscription_id: subscriptionId }, `sbx-ctrl-${stamp}`));
        rec('SV3.6 SUBSCRIPTION_CONTROLLED_* not handled (controlled flow unused), zero effect', controlled.httpStatus === 200 && controlled.body.status === 'ignored_unsupported_event' ? 'PASS' : 'FAIL', `http=${controlled.httpStatus} status=${controlled.body.status}`);

        const unknown = await processCashfreeWebhook(deps, webhook('SUBSCRIPTION_STATUS_CHANGED', { subscription_id: `aps_sbx_unknown_${stamp}` }, `sbx-unknown-${stamp}`));
        rec('SV3.7 event for an unknown subscription acknowledged, no retry storm', unknown.httpStatus === 200 && unknown.body.status === 'ignored_unknown_reference' ? 'PASS' : 'FAIL', `http=${unknown.httpStatus} status=${unknown.body.status}`);
      });

      await step('SV4 cross-user isolation', async () => {
        const other = await mkUser('other');
        const wrongUser = await reconcileCashfreeForUser(deps, { userId: other.id, subscriptionId });
        rec('SV4.1 another user cannot reconcile/settle my subscription', wrongUser.httpStatus === 404 ? 'PASS' : 'FAIL', `http=${wrongUser.httpStatus}`);
      });

      // SV5: service-level cancel. A local ACTIVE record points at the real Sandbox subscription; the app may only report
      // success (and mark it cancelled) when Cashfree itself confirms a cancelled state.
      await step('SV5 cancel through the service', async () => {
        const nowIso = new Date().toISOString();
        await db.setSubscription({
          id: `sbx_local_${subscriptionId}`,
          userId: subUser.id,
          planId: 'plan_weekly_pass',
          planName: 'Creator Weekly',
          provider: 'cashfree',
          mandateId: subscriptionId,
          subscriptionId,
          status: 'active',
          startAt: nowIso,
          nextChargeAt: new Date(Date.now() + 7 * 864e5).toISOString(),
          renewalAmount: 199,
          createdAt: nowIso,
          updatedAt: nowIso,
          paidThroughAt: new Date(Date.now() + 7 * 864e5).toISOString()
        } as any);
        const sub = (await db.getSubscriptionAuthoritative(subUser.id))!;
        const result = await cancelCashfreeSubscriptionForUser(deps, { sub: { ...sub } });
        const after = await db.getSubscriptionAuthoritative(subUser.id);
        const consistent = result.body.success === true ? after?.status === 'cancelled' && result.body.providerConfirmed === true : after?.status !== 'cancelled';
        rec('SV5.1 success reported ONLY with Cashfree confirmation; otherwise local state unchanged', consistent ? 'PASS' : 'FAIL', `http=${result.httpStatus} success=${result.body.success} pending=${result.body.pending ?? false} localStatus=${after?.status}`);
      });
    }

    // SV6-SV8: one-time top-up order through the service (entitled customer only)
    await step('SV6 top-up order', async () => {
      const topUser = await mkUser('topup');
      const noPlan = await createCashfreeCheckout(deps, { user: topUser, type: 'topup', targetId: 'topup_49' });
      rec('SV6.1 top-up without an active plan is refused (no Cashfree order created)', noPlan.httpStatus === 403 ? 'PASS' : 'FAIL', `http=${noPlan.httpStatus}`);

      const nowIso = new Date().toISOString();
      await db.setSubscription({
        id: `sbx_entitled_${topUser.id}`,
        userId: topUser.id,
        planId: 'plan_weekly_pass',
        planName: 'Creator Weekly',
        provider: 'razorpay', // local fixture only; proves a legacy plan still entitles top-ups
        mandateId: `sbx_entitled_${topUser.id}`,
        status: 'active',
        startAt: nowIso,
        nextChargeAt: new Date(Date.now() + 7 * 864e5).toISOString(),
        renewalAmount: 199,
        createdAt: nowIso,
        updatedAt: nowIso,
        paidThroughAt: new Date(Date.now() + 7 * 864e5).toISOString()
      } as any);
      const checkout = await createCashfreeCheckout(deps, { user: topUser, type: 'topup', targetId: 'topup_49' });
      const orderId = String(checkout.body.orderId || '');
      rec('SV6.2 entitled top-up returns a real payment_session_id for exactly Rs 49 / 45 credits', checkout.httpStatus === 200 && Boolean(checkout.body.paymentSessionId) && checkout.body.amount === 49 && checkout.body.credits === 45 ? 'PASS' : 'FAIL', `http=${checkout.httpStatus} order=${orderId || '-'} session=${mask(checkout.body.paymentSessionId)} amount=${checkout.body.amount} credits=${checkout.body.credits}`);
      if (!orderId) return;

      const before = await balanceOf(topUser.id);
      const settled = await settleCashfreeOrder(deps, { orderId, expectedUserId: topUser.id });
      rec('SV7.1 unpaid order → pending, ZERO credits', settled.httpStatus === 202 && (await balanceOf(topUser.id)) === before ? 'PASS' : 'FAIL', `http=${settled.httpStatus} status=${settled.body.status} balance=${await balanceOf(topUser.id)}`);

      const claim = await processCashfreeWebhook(deps, webhook('PAYMENT_SUCCESS_WEBHOOK', { order: { order_id: orderId } }, `sbx-order-${stamp}`));
      rec('SV7.2 signed PAYMENT_SUCCESS_WEBHOOK for an unpaid order → ZERO credits', claim.httpStatus === 200 && (await balanceOf(topUser.id)) === before ? 'PASS' : 'FAIL', `http=${claim.httpStatus} status=${claim.body.status}`);

      rec('SV8 exactly-once credit with a real payment', 'MANUAL', 'Needs a Sandbox card/UPI payment on this order (checkout page). After paying, run settleCashfreeOrder repeatedly and confirm the wallet gains exactly 45 credits once.');
    });

    // SV9: legacy Razorpay records are never handled by Cashfree
    await step('SV9 legacy Razorpay record', async () => {
      const legacyUser = await mkUser('legacy');
      const legacyOrder = `order_legacy_sbx_${stamp}`;
      await db.recordPayment({
        id: `pay_rec_${legacyOrder}`,
        orderId: legacyOrder,
        paymentId: legacyOrder,
        userId: legacyUser.id,
        planId: 'topup_49',
        provider: 'razorpay',
        amount: 49,
        currency: 'INR',
        type: 'one_time',
        status: 'pending',
        isAutoPay: false,
        verificationStatus: 'unverified',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      } as any);
      const reconciled = await reconcileCashfreeForUser(deps, { userId: legacyUser.id, orderId: legacyOrder });
      const settled = await settleCashfreeOrder(deps, { orderId: legacyOrder, expectedUserId: legacyUser.id });
      const record = await db.getPaymentAuthoritative(legacyOrder);
      rec('SV9.1 provider=razorpay record is NOT touched by the Cashfree path', reconciled.httpStatus === 404 && settled.httpStatus === 404 && record?.status === 'pending' && (await balanceOf(legacyUser.id)) === 0 ? 'PASS' : 'FAIL', `reconcile=${reconciled.httpStatus} settle=${settled.httpStatus} recordStatus=${record?.status}`);
    });

    // SV10: duplicate-mandate protection
    await step('SV10 active mandate guard', async () => {
      const guardUser = await mkUser('guard');
      const nowIso = new Date().toISOString();
      await db.setSubscription({
        id: `sbx_guard_${guardUser.id}`,
        userId: guardUser.id,
        planId: 'plan_weekly_pass',
        planName: 'Creator Weekly',
        provider: 'razorpay',
        mandateId: `sbx_guard_${guardUser.id}`,
        status: 'active',
        startAt: nowIso,
        nextChargeAt: new Date(Date.now() + 7 * 864e5).toISOString(),
        renewalAmount: 199,
        createdAt: nowIso,
        updatedAt: nowIso,
        paidThroughAt: new Date(Date.now() + 7 * 864e5).toISOString()
      } as any);
      const second = await createCashfreeCheckout(deps, { user: guardUser, type: 'plan', targetId: 'plan_monthly_pass' });
      rec('SV10.1 an existing live (legacy Razorpay) mandate blocks a second Cashfree subscription (409)', second.httpStatus === 409 && second.body.code === 'EXISTING_SUBSCRIPTION_ACTIVE' ? 'PASS' : 'FAIL', `http=${second.httpStatus} code=${second.body.code}`);
    });
  } finally {
    try {
      if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath);
    } catch {}
    rec('SV-env', 'INFO', `service-level checks used ${cfg.environment} (${cfg.baseUrl}) with a throwaway database; no Firestore, wallet or Razorpay data was read or written.`);
  }
}

export async function runSandboxAcceptance(
  adapter: CashfreeAdapter,
  webhookSecret: string,
  log: (line: string) => void = console.log
): Promise<SandboxResult[]> {
  const results: SandboxResult[] = [];
  const rec = (id: string, status: Status, detail: string) => {
    results.push({ id, status, detail });
    log(`[${status}] ${id}: ${detail}`);
  };
  const step = async (id: string, fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      rec(id, 'FAIL', describeError(err));
    }
  };
  const stamp = Date.now();
  const createdSubscriptions: Array<{ tag: string; subscriptionId: string }> = [];

  // S1 — environment
  const cfg = adapter.getConfig();
  rec(
    'S1 environment',
    cfg.environment === 'sandbox' && cfg.baseUrl.startsWith('https://sandbox.cashfree.com') ? 'PASS' : 'FAIL',
    `env=${cfg.environment} base=${cfg.baseUrl} apiVersion=${cfg.apiVersion} subscriptionMethods=${cfg.subscriptionPaymentMethods.join(',')}`
  );

  // S2 — one-time PG order (top-up sized, Rs 49) -> real payment_session_id; unpaid order must not look paid
  await step('S2 PG order', async () => {
    const orderId = `aps_sbx_ord_${stamp}`;
    const order = await adapter.createPgOrder({
      orderId,
      amountRupees: 49,
      customer: { id: `sbx_user_${stamp}`, name: 'Sandbox Tester', email: CUSTOMER_EMAIL, phone: CUSTOMER_PHONE },
      returnUrl: `${cfg.publicAppUrl}/?payment_return=cashfree&cf_order_id=${orderId}`,
      note: 'AI Prime Studio sandbox acceptance (topup_49 size)'
    });
    rec('S2.1 order created with real session', order.paymentSessionId ? 'PASS' : 'FAIL', `order=${order.orderId} session=${mask(order.paymentSessionId)} status=${order.orderStatus}`);

    const fetched = await adapter.fetchOrder(orderId);
    const okShape =
      String(fetched?.order_status).toUpperCase() === 'ACTIVE' &&
      Number(fetched?.order_amount) === 49 &&
      String(fetched?.order_currency).toUpperCase() === 'INR';
    rec('S2.2 server read-back (ACTIVE, 49, INR)', okShape ? 'PASS' : 'FAIL', `status=${fetched?.order_status} amount=${fetched?.order_amount} currency=${fetched?.order_currency}`);

    const payments = await adapter.fetchOrderPayments(orderId);
    const anySuccess = payments.some((p: any) => String(p?.payment_status).toUpperCase() === 'SUCCESS');
    rec('S2.3 unpaid order has no SUCCESS payment (zero credits)', anySuccess ? 'FAIL' : 'PASS', `payments=${payments.length}`);
  });

  await step('S2.4 unknown order fails closed', async () => {
    try {
      await adapter.fetchOrder(`aps_sbx_does_not_exist_${stamp}`);
      rec('S2.4 unknown order fails closed', 'FAIL', 'Cashfree returned an order for an unknown ID');
    } catch (err) {
      const status = err instanceof CashfreeApiError ? err.status : 0;
      rec('S2.4 unknown order fails closed', [400, 404].includes(status) ? 'PASS' : 'FAIL', describeError(err));
    }
  });

  // S3/S4 — plans + subscriptions for the exact central plans
  const wanted = ['plan_weekly_pass', 'plan_monthly_pass', 'plan_intro_daily'];
  for (const planKey of wanted) {
    const plan = CENTRAL_SUBSCRIPTION_PLANS.find((p) => p.id === planKey);
    if (!plan) {
      rec(`S3 ${planKey}`, 'FAIL', 'plan missing from central config');
      continue;
    }
    const isIntro = planKey === 'plan_intro_daily';

    await step(`S3 ${planKey} plan`, async () => {
      const def = getCashfreePlanDefinition(plan);
      const first = await adapter.ensurePlan(def);
      const second = await adapter.ensurePlan(def);
      rec(`S3 ${planKey} plan ${def.planId}`, second.created === false ? 'PASS' : 'FAIL', `${def.amountRupees} INR / ${def.intervals} ${def.intervalType} (firstCall created=${first.created}, secondCall created=${second.created})`);
    });

    await step(`S4 ${planKey} subscription`, async () => {
      const def = getCashfreePlanDefinition(plan);
      const subscriptionId = `aps_sbx_sub_${planKey.replace('plan_', '').slice(0, 10)}_${stamp}`;
      const firstChargeMs = computeFirstChargeMs(plan, stamp);
      const created = await adapter.createSubscription({
        subscriptionId,
        planId: def.planId,
        customer: { name: 'Sandbox Tester', email: CUSTOMER_EMAIL, phone: CUSTOMER_PHONE },
        authorizationAmountRupees: plan.price,
        authorizationAmountRefund: false,
        firstChargeTimeIso: iso(firstChargeMs),
        expiryTimeIso: iso(stamp + EXPIRY_YEARS * 365 * 24 * 3600 * 1000),
        returnUrl: `${cfg.publicAppUrl}/?payment_return=cashfree_sub&cf_subscription_id=${subscriptionId}`,
        sessionExpiryIso: iso(stamp + 30 * 60 * 1000)
      });
      createdSubscriptions.push({ tag: planKey, subscriptionId: created.subscriptionId });
      rec(`S4.1 ${planKey} created with real session`, created.subscriptionSessionId ? 'PASS' : 'FAIL', `sub=${created.subscriptionId} session=${mask(created.subscriptionSessionId)} status=${created.subscriptionStatus} authAmount=${plan.price} firstCharge=${iso(firstChargeMs)}`);
      rec(`S4.2 ${planKey} starts INITIALIZED (no credits yet)`, created.subscriptionStatus.toUpperCase() === 'INITIALIZED' ? 'PASS' : 'FAIL', `status=${created.subscriptionStatus}`);

      const sub = await adapter.fetchSubscription(subscriptionId);
      const planOk = String(sub?.plan_details?.plan_id || sub?.plan_id || '') === def.planId;
      rec(`S4.3 ${planKey} server read-back`, planOk ? 'PASS' : 'FAIL', `status=${sub?.subscription_status} plan=${sub?.plan_details?.plan_id ?? sub?.plan_id} authAmount=${sub?.authorization_details?.authorization_amount} firstCharge=${sub?.subscription_first_charge_time} expiry=${sub?.subscription_expiry_time}`);

      const pays = await adapter.fetchSubscriptionPayments(subscriptionId);
      const anySuccess = pays.some((p) => p.paymentStatus === 'SUCCESS');
      rec(`S4.4 ${planKey} no SUCCESS payment before authorisation (zero credits)`, anySuccess ? 'FAIL' : 'PASS', `payments=${pays.length}`);

      if (isIntro) {
        rec(
          'S4.5 Double Bonanza field evidence',
          'INFO',
          `Cashfree accepted the create: recurring plan amount=${def.amountRupees}, authorization amount=${plan.price}, refund=false, first charge at ${iso(firstChargeMs)} (+24h). This only proves the API accepted this request shape; it does NOT prove a real Rs 1 debit or the 24h/7d timing (see MANUAL items).`
        );
      }
    });
  }

  // S5 — real cancellation: report exactly what Cashfree says; success only if a cancelled state is read back
  for (const item of createdSubscriptions) {
    await step(`S5 cancel ${item.tag}`, async () => {
      const outcome = await adapter.cancelSubscriptionAtCashfree(item.subscriptionId);
      const consistent = outcome.confirmed === isCashfreeCancelledState(outcome.state);
      rec(`S5.1 ${item.tag} outcome reported honestly`, consistent ? 'PASS' : 'FAIL', `confirmed=${outcome.confirmed} pending=${outcome.pending} state=${outcome.state} error=${outcome.error ?? '-'}`);
      rec(`S5.2 ${item.tag} cancel result (observed)`, 'INFO', outcome.confirmed ? 'Cashfree confirmed a cancelled state.' : 'Cashfree did NOT confirm cancellation for an INITIALIZED subscription; the app must keep showing it as not cancelled.');
    });
  }

  // Part 2 — service layer (checkout / settle / webhooks / reconcile / cancel / legacy / duplicate-mandate guard)
  await runServiceLevelSandbox(adapter, webhookSecret, rec, step, stamp);

  // S6 — webhook signature with the REAL secret (signed locally; no network)
  await step('S6 webhook signature', async () => {
    const body = JSON.stringify({ type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: `aps_sbx_ord_${stamp}` } } });
    const ts = String(Date.now());
    const good = crypto.createHmac('sha256', webhookSecret).update(ts + body).digest('base64');
    rec('S6.1 valid signature accepted', adapter.verifyWebhookSignature(body, good, ts) ? 'PASS' : 'FAIL', 'HMAC-SHA256(base64) of timestamp+rawBody');
    rec('S6.2 modified raw body rejected', adapter.verifyWebhookSignature(body + ' ', good, ts) ? 'FAIL' : 'PASS', 'one extra byte');
    rec('S6.3 wrong signature rejected', adapter.verifyWebhookSignature(body, `${good.slice(0, -2)}AA`, ts) ? 'FAIL' : 'PASS', 'tampered signature');
    rec('S6.4 missing headers rejected', adapter.verifyWebhookSignature(body, undefined, undefined) ? 'FAIL' : 'PASS', 'no signature/timestamp');
  });

  // MANUAL — cannot be proven without a human UPI simulator or a public webhook URL
  const manual = [
    'M1 UPI AutoPay authorisation: open the subscription_session_id in Cashfree Sandbox checkout and authorise with the Sandbox UPI simulator; confirm INITIALIZED -> BANK_APPROVAL_PENDING -> ACTIVE.',
    'M2 Real Rs 1 initial debit (Double Bonanza): after M1 on the intro subscription, read /subscriptions/{id}/payments and confirm an AUTH payment of exactly 1.00 with status SUCCESS (not refunded/held).',
    'M3 First Rs 499 charge exactly 24h after authorisation and every 7 days after: read payment_schedule_date values; needs Cashfree written confirmation for this merchant (NPCI UPI Autopay scheduling is date-granular).',
    'M4 Real webhook delivery: register https://<deployed host>/api/payments/cashfree/webhook in the Cashfree dashboard (needs a deployed or tunnelled HTTPS endpoint) and confirm signature check + exactly-once credit.',
    'M5 Merchant-level Subscriptions / UPI AutoPay Production activation and mandate import: Cashfree written confirmation (Support ticket).',
    'M6 Renewal and failed renewal: after M1, wait for (or have Cashfree Sandbox trigger) the next debit; confirm a CHARGE row appears under /subscriptions/{id}/payments, that settle credits exactly once, and that a FAILED charge leaves credits unchanged and marks the plan past_due.',
    'M7 Webhook signature formula on REAL Sandbox deliveries: confirm both dashboard tabs (Payment Gateway and Subscriptions) send JSON with x-webhook-signature + x-webhook-timestamp verified as HMAC-SHA256(base64) of timestamp+rawBody (the official skill and SDK) — one docs page also shows a timestamp+"."+body variant, so a real delivery must confirm which one applies before Production.'
  ];
  manual.forEach((line) => rec(line.slice(0, 2) + ' (not run)', 'MANUAL', line.slice(3)));

  const count = (s: Status) => results.filter((r) => r.status === s).length;
  log(`\nSANDBOX ACCEPTANCE SUMMARY: PASS=${count('PASS')} FAIL=${count('FAIL')} INFO=${count('INFO')} MANUAL=${count('MANUAL')}`);
  return results;
}

async function main() {
  const cfg = readCashfreeConfig();
  if (!cfg.configured) {
    console.log(`[BLOCKED] ${cfg.configProblem} Set CASHFREE_ENVIRONMENT=sandbox, CASHFREE_APP_ID and CASHFREE_SECRET_KEY (Sandbox values) in the server environment.`);
    process.exit(2);
  }
  if ((process.env.CASHFREE_ENVIRONMENT || '').trim().toLowerCase() !== 'sandbox') {
    console.log('[REFUSED] CASHFREE_ENVIRONMENT must be explicitly "sandbox" for this acceptance run. Nothing was called.');
    process.exit(3);
  }
  const results = await runSandboxAcceptance(new CashfreeAdapter(), cfg.secretKey);
  process.exit(results.some((r) => r.status === 'FAIL') ? 1 : 0);
}

// Run only when executed directly (not when imported by a dry-run harness).
if (process.argv[1] && /sandbox_acceptance_cashfree\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.log(`[FAIL] unexpected error: ${describeError(err)}`);
    process.exit(1);
  });
}
