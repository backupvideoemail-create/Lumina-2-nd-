/**
 * Focused REAL Cashfree SANDBOX acceptance run (no mocks, no database, no wallet).
 *
 *   CASHFREE_ENVIRONMENT=sandbox CASHFREE_APP_ID=<sandbox id> CASHFREE_SECRET_KEY=<sandbox secret> \
 *     npm run test:cashfree-sandbox
 *
 * Safety:
 *  - Refuses to run unless CASHFREE_ENVIRONMENT is explicitly "sandbox" (never touches api.cashfree.com).
 *  - Exits 2 (BLOCKED) when credentials are missing. Credential values are never printed or logged.
 *  - Calls only the adapter (orders, plans, subscriptions, cancel). It never touches Firestore, wallets,
 *    credits or the Razorpay path, and moves no real money (nothing is authorised or charged here).
 *
 * What this CANNOT prove (needs a human/UPI simulator or a public webhook URL) is listed as MANUAL at the end.
 * Mock PASS != Sandbox PASS != Production PASS.
 */
import crypto from 'crypto';
import {
  CashfreeAdapter,
  CashfreeApiError,
  isCashfreeCancelledState,
  readCashfreeConfig
} from '../src/services/payments/cashfreeAdapter.ts';
import { CENTRAL_SUBSCRIPTION_PLANS } from '../src/config/subscriptionConfig.ts';
import { computeFirstChargeMs, getCashfreePlanDefinition } from '../src/services/payments/cashfreePaymentService.ts';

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
    'M5 Merchant-level Subscriptions / UPI AutoPay Production activation and mandate import: Cashfree written confirmation (Support ticket).'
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
