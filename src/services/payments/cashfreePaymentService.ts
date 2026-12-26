/**
 * Cashfree payment service: checkout creation, server-side verification, signed-webhook processing,
 * reconciliation and cancellation on top of the EXISTING wallet / credit ledger / PaymentRecord /
 * UserSubscription architecture (ProductionDatabase).
 *
 * Design rules (locked by the Owner / handoff v1.0):
 *  - A browser callback or a webhook body is only a TRIGGER. Every credit decision is re-confirmed by
 *    reading Cashfree server-to-server (order / subscription / subscription payments).
 *  - Credits are granted ONLY for a payment Cashfree reports as SUCCESS with the exact expected amount and
 *    INR currency, for a record owned by the authenticated/known user. PENDING / INITIALIZED / AUTHORIZED /
 *    ACTIVE-without-matching-debit / FAILED / CANCELLED / unknown states grant ZERO credits.
 *  - Exactly-once: db.creditWallet() dedupes on referenceId inside a Firestore transaction; on top of that
 *    this service pre-checks hasTransactionForReference() and serialises per-reference in-process (the local
 *    in-memory fallback of creditWallet has no dedupe of its own).
 *  - Prices, credits, cycles, expiry come ONLY from src/config/subscriptionConfig.ts. Nothing is taken from
 *    the client.
 *  - Records with provider='razorpay' are never handled here; this service only touches provider='cashfree'.
 *  - No cross-provider failover. Unknown/uncertain states are reported as pending, never retried elsewhere.
 */

import crypto from 'crypto';
import { AuthoritativeDatabaseError, type ProductionDatabase } from '../db/database.ts';
import type { PaymentRecord, UserProfile, UserSubscription } from '../../types/index.ts';
import {
  CENTRAL_SUBSCRIPTION_PLANS,
  getTopUpPackById,
  type CentralSubscriptionPlan
} from '../../config/subscriptionConfig.ts';
import { isSubscriptionEntitled } from '../../utils/subscriptionEntitlement.ts';
import {
  CashfreeApiError,
  normalizeIndianPhone,
  type CashfreeAdapter,
  type CashfreePlanDefinition,
  type CashfreeSubscriptionPayment
} from './cashfreeAdapter.ts';

export interface CashfreeServiceDeps {
  db: ProductionDatabase;
  adapter: CashfreeAdapter;
  now?: () => number;
  /** Optional override (used by isolated tests/sandbox). Defaults to CASHFREE_SUBSCRIPTIONS_ENABLED === 'true'. */
  subscriptionsEnabled?: boolean;
}

/**
 * Merchant-level Cashfree Subscriptions + UPI AutoPay activation gate (Ticket 94258621).
 * Strictly OFF by default so recurring subscriptions fail closed (HTTP 503) even when one-time Cashfree top-ups are enabled.
 */
export function isCashfreeSubscriptionsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.CASHFREE_SUBSCRIPTIONS_ENABLED || '').trim().toLowerCase() === 'true';
}

export interface ServiceResult {
  httpStatus: number;
  body: Record<string, any>;
}

const MS_HOUR = 3600 * 1000;
const MS_DAY = 24 * MS_HOUR;
/** Webhook replay window. Cashfree retries (2/10/30 min) reuse the original timestamp, so keep it generous. */
export const CASHFREE_WEBHOOK_MAX_AGE_MS = 24 * MS_HOUR;
export const CASHFREE_WEBHOOK_MAX_FUTURE_SKEW_MS = 10 * 60 * 1000;
/** Subscription mandate horizon ("until cancellation"); must be confirmed against Sandbox/Cashfree. */
export const CASHFREE_SUBSCRIPTION_EXPIRY_YEARS = 5;

const LIVE_SUBSCRIPTION_STATUSES = new Set(['trial', 'active', 'past_due', 'grace_period', 'on_hold', 'payment_failed']);

// ------------------------------------------------------------------------------------------------
// Small utilities
// ------------------------------------------------------------------------------------------------
const keyedLocks = new Map<string, Promise<void>>();

/** Serialises async work per key inside this process (Firestore dedupe covers cross-instance races). */
export async function withKeyedLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = keyedLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => gate);
  keyedLocks.set(key, chained);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (keyedLocks.get(key) === chained) keyedLocks.delete(key);
  }
}

function shortHash(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 8);
}

/** Hex-only suffixes so generated IDs can never accidentally contain the word "intro" (db intro heuristics). */
function newId(prefix: string, userId: string, nowMs: number): string {
  return `${prefix}_${shortHash(userId)}_${nowMs.toString(16)}_${crypto.randomBytes(3).toString('hex')}`;
}

function rupeesToPaise(value: unknown): number {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

function isoNoMillis(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function addMonthsUtc(ms: number, months: number): number {
  const d = new Date(ms);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.getTime();
}

function parseTimeMs(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const asNumber = typeof value === 'number' ? value : Number(value);
  if (Number.isFinite(asNumber) && String(value).trim() !== '') {
    return asNumber < 1e12 ? asNumber * 1000 : asNumber;
  }
  const t = Date.parse(String(value));
  return Number.isFinite(t) ? t : undefined;
}

function nowOf(deps: CashfreeServiceDeps): number {
  return deps.now ? deps.now() : Date.now();
}

function safeProviderMessage(err: unknown): string {
  if (err instanceof CashfreeApiError) return `${err.code || 'error'} (HTTP ${err.status}): ${err.message}`;
  return (err as any)?.message || 'unknown error';
}

/** Customer-safe error mapping: no provider names / internals are exposed to the browser. */
function providerFailure(err: unknown, context: string): ServiceResult {
  console.error(`[Cashfree ${context}]`, safeProviderMessage(err));
  if (err instanceof CashfreeApiError && err.code === 'phone_required') {
    return {
      httpStatus: 400,
      body: { error: 'A valid mobile number is required to complete payment.', code: 'PHONE_REQUIRED' }
    };
  }
  const retryable = err instanceof CashfreeApiError ? err.retryable : true;
  return {
    httpStatus: retryable ? 503 : 502,
    body: {
      error: 'We could not start or confirm the payment right now. Please try again in a moment.',
      code: retryable ? 'PAYMENT_PROVIDER_UNAVAILABLE' : 'PAYMENT_PROVIDER_REJECTED',
      retryable
    }
  };
}

function dbFailure(err: AuthoritativeDatabaseError): ServiceResult {
  return { httpStatus: 503, body: { error: err.message, code: (err as any).code, retryable: true } };
}

function findPlan(planId: string | undefined): CentralSubscriptionPlan | undefined {
  // getSubscriptionPlanById() falls back to plans[0] for unknown IDs; here an unknown ID must fail closed.
  return CENTRAL_SUBSCRIPTION_PLANS.find((p) => p.id === planId);
}

function isIntroPlan(plan: CentralSubscriptionPlan): boolean {
  return Boolean(plan.isIntro || plan.id === 'plan_intro_daily');
}

/** Cashfree plan definition derived from central config (deterministic ID includes the amount). */
export function getCashfreePlanDefinition(plan: CentralSubscriptionPlan): CashfreePlanDefinition {
  if (plan.renewalInterval === 'daily') {
    throw new Error(`Cashfree periodic plan does not support a daily renewal interval (${plan.id}).`);
  }
  const intervalType = plan.renewalInterval === 'monthly' ? 'MONTH' : 'WEEK';
  const suffix = intervalType === 'MONTH' ? 'm1' : 'w1';
  return {
    planId: `aps_${plan.id.replace(/^plan_/, '')}_${plan.renewalPrice}_${suffix}`,
    planName: `${plan.name} Rs ${plan.renewalPrice} per ${intervalType.toLowerCase()}`,
    amountRupees: plan.renewalPrice,
    intervalType,
    intervals: 1
  };
}

/** First recurring debit: intro = end of the 24h intro window; weekly = +7 days; monthly = +1 month. */
export function computeFirstChargeMs(plan: CentralSubscriptionPlan, nowMs: number): number {
  if (isIntroPlan(plan)) return nowMs + Math.max(24, plan.validityHours || 24) * MS_HOUR;
  if (plan.renewalInterval === 'monthly') return addMonthsUtc(nowMs, 1);
  return nowMs + 7 * MS_DAY;
}

function cycleValidityMs(plan: CentralSubscriptionPlan, kind: 'auth' | 'charge'): number {
  if (kind === 'auth') {
    return isIntroPlan(plan) ? Math.max(24, plan.validityHours || 24) * MS_HOUR : plan.validityDays * MS_DAY;
  }
  return (plan.renewalInterval === 'monthly' ? 30 : 7) * MS_DAY;
}

function newPendingRecord(base: {
  userId: string;
  orderId: string;
  subscriptionId?: string;
  planId: string;
  amount: number;
  type: PaymentRecord['type'];
  isAutoPay: boolean;
  nowMs: number;
}): PaymentRecord {
  const iso = new Date(base.nowMs).toISOString();
  return {
    id: `pay_rec_${base.nowMs}_${crypto.randomBytes(3).toString('hex')}`,
    orderId: base.orderId,
    // Mirrors the Razorpay record shape (paymentId starts as the provider reference until a real payment exists).
    paymentId: base.subscriptionId || base.orderId,
    planId: base.planId,
    userId: base.userId,
    provider: 'cashfree',
    amount: base.amount,
    currency: 'INR',
    type: base.type,
    status: 'pending',
    isAutoPay: base.isAutoPay,
    verificationStatus: 'unverified',
    ...(base.subscriptionId ? { subscriptionId: base.subscriptionId } : {}),
    createdAt: iso,
    updatedAt: iso
  };
}

// ------------------------------------------------------------------------------------------------
// 1. Checkout creation
// ------------------------------------------------------------------------------------------------
export async function createCashfreeCheckout(
  deps: CashfreeServiceDeps,
  params: { user: UserProfile; type: 'plan' | 'topup'; targetId: string }
): Promise<ServiceResult> {
  const { db, adapter } = deps;
  const { user, targetId } = params;
  const nowMs = nowOf(deps);

  if (!adapter.isConfigured()) {
    return {
      httpStatus: 503,
      body: {
        error: 'Online payments are temporarily unavailable. Please try again later.',
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        retryable: true
      }
    };
  }

  const phone = normalizeIndianPhone(user.phone);
  if (!phone) {
    return {
      httpStatus: 400,
      body: { error: 'A valid mobile number is required to complete payment.', code: 'PHONE_REQUIRED' }
    };
  }

  const isTopUp = params.type === 'topup' || targetId.startsWith('topup_');

  try {
    // ---- One-time top-up (never recurring, requires an active plan) -----------------------------
    if (isTopUp) {
      const sub = await db.getSubscriptionAuthoritative(user.id);
      if (!isSubscriptionEntitled(sub)) {
        return {
          httpStatus: 403,
          body: {
            error: 'Top-up is only available after activating an active subscription plan.',
            requiresPlan: true
          }
        };
      }
      const pack = getTopUpPackById(targetId);
      if (!pack) {
        return { httpStatus: 400, body: { error: `Invalid top-up pack specified: ${targetId}` } };
      }

      const orderId = newId('aps_ord', user.id, nowMs);
      let order;
      try {
        order = await adapter.createOrder({
          userId: user.id,
          type: 'topup',
          itemId: pack.id,
          amount: pack.price,
          credits: pack.credits,
          itemTitle: pack.name,
          isMandate: false, // Top-up is a one-time purchase, NEVER AutoPay
          orderId,
          customer: { id: user.id, name: user.name, email: user.email, phone }
        });
      } catch (err) {
        return providerFailure(err, 'create top-up order');
      }

      await db.recordPayment(
        newPendingRecord({
          userId: user.id,
          orderId: order.orderId,
          planId: pack.id,
          amount: pack.price,
          type: 'one_time',
          isAutoPay: false,
          nowMs
        })
      );

      return {
        httpStatus: 200,
        body: {
          success: true,
          provider: 'cashfree',
          cashfreeMode: adapter.getConfig().environment,
          orderId: order.orderId,
          paymentSessionId: order.paymentSessionId,
          amount: pack.price,
          currency: 'INR',
          type: 'topup',
          itemId: pack.id,
          itemTitle: pack.name,
          credits: pack.credits
        }
      };
    }

    // ---- Subscription plan (UPI AutoPay mandate) --------------------------------------------------
    const plan = findPlan(targetId);
    if (!plan) {
      return { httpStatus: 400, body: { error: `Invalid plan specified: ${targetId}` } };
    }
    if (!plan.autoPayEnabled) {
      return { httpStatus: 400, body: { error: 'This plan is not available for online checkout.' } };
    }
    if (!user.email || !/^\S+@\S+\.\S+$/.test(user.email)) {
      return {
        httpStatus: 400,
        body: { error: 'A valid email address is required to set up AutoPay.', code: 'EMAIL_REQUIRED' }
      };
    }

    const subsEnabled = deps.subscriptionsEnabled ?? isCashfreeSubscriptionsEnabled();
    if (!subsEnabled) {
      return {
        httpStatus: 503,
        body: {
          error: 'Subscription plans are temporarily unavailable while recurring payments are being activated. Please try again later.',
          code: 'SUBSCRIPTIONS_TEMPORARILY_UNAVAILABLE',
          retryable: true
        }
      };
    }

    const intro = isIntroPlan(plan);
    if (intro && !adapter.isDoubleBonanzaEnabled()) {
      // The exact ₹1 -> 24h -> ₹499 -> every 7 days sequence is NOT verified on Cashfree yet: do not sell it.
      return {
        httpStatus: 503,
        body: {
          error: 'This introductory offer is temporarily unavailable. Please choose Creator Weekly or Creator Monthly.',
          code: 'INTRO_PLAN_TEMPORARILY_UNAVAILABLE'
        }
      };
    }

    // Never create a second live mandate on top of an existing one (would silently orphan/double-bill).
    const existing = await db.getSubscriptionAuthoritative(user.id);
    if (existing && existing.mandateId && LIVE_SUBSCRIPTION_STATUSES.has(existing.status) && !existing.cancelledAt) {
      return {
        httpStatus: 409,
        body: {
          error: 'You already have an active plan. Please cancel it before choosing a new one.',
          code: 'EXISTING_SUBSCRIPTION_ACTIVE'
        }
      };
    }

    if (intro) {
      const introState = await db.getIntroOfferStateAuthoritative(user.id);
      if (introState.status === 'claimed') {
        return {
          httpStatus: 403,
          body: {
            error:
              'You have already claimed your 1-time ₹1 Introductory Offer. Please select a Creator Weekly or Monthly plan.',
            code: 'INTRO_OFFER_ALREADY_USED'
          }
        };
      }
      if (introState.status === 'pending_reconciliation' && introState.pendingPayment) {
        const pending = introState.pendingPayment;
        const pendingRec = await db.getPaymentAuthoritative(pending.subscriptionId || pending.orderId);
        let stillPending = true;
        if (pendingRec?.provider === 'cashfree') {
          // Reconcile against Cashfree first; only a definitive failed/expired state unblocks a new attempt.
          const rec = await settleCashfreeSubscription(deps, { subscriptionId: pendingRec.subscriptionId || pendingRec.orderId });
          if (rec.body.status === 'verified') {
            return {
              httpStatus: 200,
              body: { success: true, alreadyReconciled: true, planId: plan.id, provider: 'cashfree' }
            };
          }
          stillPending = rec.body.status === 'pending';
        }
        if (stillPending) {
          return {
            httpStatus: 409,
            body: {
              error:
                'Your ₹1 intro payment is pending confirmation. Please verify your existing payment instead of paying again.',
              code: 'INTRO_PAYMENT_PENDING_RECONCILIATION',
              pendingPayment: pending
            }
          };
        }
      }
    }

    const planDef = getCashfreePlanDefinition(plan);
    const subscriptionId = newId('aps_sub', user.id, nowMs);
    const firstChargeMs = computeFirstChargeMs(plan, nowMs);
    const cfg = adapter.getConfig();

    let created;
    try {
      await adapter.ensurePlan(planDef);
      created = await adapter.createSubscription({
        subscriptionId,
        planId: planDef.planId,
        customer: { name: user.name, email: user.email, phone },
        // UPI authorisation amount is a REAL debit (not refunded): intro = ₹1, weekly/monthly = first cycle.
        authorizationAmountRupees: plan.price,
        authorizationAmountRefund: false,
        firstChargeTimeIso: isoNoMillis(firstChargeMs),
        expiryTimeIso: isoNoMillis(addMonthsUtc(nowMs, 12 * CASHFREE_SUBSCRIPTION_EXPIRY_YEARS)),
        sessionExpiryIso: isoNoMillis(nowMs + 30 * 60 * 1000),
        returnUrl: `${cfg.publicAppUrl}/?payment_return=cashfree_sub&cf_subscription_id=${encodeURIComponent(subscriptionId)}`
      });
    } catch (err) {
      return providerFailure(err, 'create subscription');
    }

    // Persist the genuine Cashfree subscription ID against the authenticated user BEFORE handing out the session.
    await db.recordPayment(
      newPendingRecord({
        userId: user.id,
        orderId: created.subscriptionId,
        subscriptionId: created.subscriptionId,
        planId: plan.id,
        amount: plan.price,
        type: intro ? 'intro_mandate' : 'subscription',
        isAutoPay: true,
        nowMs
      })
    );

    return {
      httpStatus: 200,
      body: {
        success: true,
        provider: 'cashfree',
        cashfreeMode: cfg.environment,
        subscriptionId: created.subscriptionId,
        subscriptionSessionId: created.subscriptionSessionId,
        isAutoPay: true,
        planId: plan.id,
        itemTitle: plan.name,
        amount: plan.price,
        currency: 'INR',
        credits: plan.includedCredits
      }
    };
  } catch (err: any) {
    if (err instanceof AuthoritativeDatabaseError) return dbFailure(err);
    console.error('[Cashfree checkout error]:', err?.message || err);
    return { httpStatus: 500, body: { error: 'Failed to start checkout. Please try again.' } };
  }
}

// ------------------------------------------------------------------------------------------------
// 2. One-time order settlement (top-ups)
// ------------------------------------------------------------------------------------------------
export async function settleCashfreeOrder(
  deps: CashfreeServiceDeps,
  params: { orderId: string; expectedUserId?: string }
): Promise<ServiceResult> {
  const { orderId } = params;
  if (!orderId) return { httpStatus: 400, body: { error: 'Missing orderId', code: 'MISSING_ORDER_ID' } };
  return withKeyedLock(`cforder:${orderId}`, () => settleCashfreeOrderUnlocked(deps, params));
}

async function settleCashfreeOrderUnlocked(
  deps: CashfreeServiceDeps,
  params: { orderId: string; expectedUserId?: string }
): Promise<ServiceResult> {
  const { db, adapter } = deps;
  const { orderId } = params;

  try {
    const payRec = await db.getPaymentAuthoritative(orderId);
    if (!payRec || payRec.provider !== 'cashfree' || payRec.orderId !== orderId) {
      return { httpStatus: 404, body: { error: 'Payment not found', code: 'PAYMENT_NOT_FOUND', status: 'unknown' } };
    }
    if (params.expectedUserId && payRec.userId !== params.expectedUserId) {
      // Same response as "not found": do not reveal that another user's order exists.
      return { httpStatus: 404, body: { error: 'Payment not found', code: 'PAYMENT_NOT_FOUND', status: 'unknown' } };
    }
    if (payRec.isAutoPay || payRec.type !== 'one_time') {
      return { httpStatus: 400, body: { error: 'Not a one-time order', code: 'NOT_ONE_TIME_ORDER', status: 'failed' } };
    }

    const pack = getTopUpPackById(payRec.planId || '');
    if (!pack) {
      return { httpStatus: 400, body: { error: 'Unsupported item for this order', code: 'UNSUPPORTED_ITEM', status: 'failed' } };
    }
    const expectedPaise = Math.round(pack.price * 100);
    if (rupeesToPaise(payRec.amount) !== expectedPaise) {
      return { httpStatus: 400, body: { error: 'Stored amount does not match the approved price', code: 'AMOUNT_MISMATCH', status: 'failed' } };
    }

    if (payRec.status === 'captured' && payRec.verificationStatus === 'verified') {
      return {
        httpStatus: 200,
        body: { success: true, status: 'verified', alreadyProcessed: true, creditsAdded: 0, orderId, provider: 'cashfree' }
      };
    }

    const user = await db.getUserAuthoritative(payRec.userId);
    if (!user) {
      return { httpStatus: 404, body: { error: 'User not found for this payment', code: 'USER_NOT_FOUND', status: 'failed' } };
    }

    let order: any;
    let payments: any[];
    try {
      order = await adapter.fetchOrder(orderId);
      payments = await adapter.fetchOrderPayments(orderId);
    } catch (err) {
      const failure = providerFailure(err, 'verify order');
      return { httpStatus: failure.httpStatus, body: { ...failure.body, status: 'unknown' } };
    }

    if (String(order?.order_id) !== orderId) {
      return { httpStatus: 502, body: { error: 'Order identity mismatch', code: 'ORDER_MISMATCH', status: 'failed' } };
    }
    const orderCustomerId = order?.customer_details?.customer_id;
    if (orderCustomerId && String(orderCustomerId) !== String(payRec.userId).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 50)) {
      return { httpStatus: 403, body: { error: 'Order does not belong to this user', code: 'ORDER_OWNER_MISMATCH', status: 'failed' } };
    }

    const orderStatus = String(order?.order_status || '').toUpperCase();
    if (orderStatus !== 'PAID') {
      if (orderStatus === 'EXPIRED' || orderStatus === 'TERMINATED') {
        await markRecordFailed(db, payRec, `order_${orderStatus.toLowerCase()}`);
        return { httpStatus: 200, body: { success: false, status: 'failed', code: 'PAYMENT_FAILED', error: 'Payment was not completed.' } };
      }
      // ACTIVE / unknown: still awaiting payment. ZERO credits.
      return {
        httpStatus: 202,
        body: { success: false, status: 'pending', pending: true, code: 'PAYMENT_PENDING', error: 'Payment is still being confirmed.' }
      };
    }
    if (String(order?.order_currency || '').toUpperCase() !== 'INR' || rupeesToPaise(order?.order_amount) !== expectedPaise) {
      return { httpStatus: 400, body: { error: 'Order amount/currency mismatch', code: 'AMOUNT_MISMATCH', status: 'failed' } };
    }
    const good = payments.find(
      (p) =>
        String(p?.payment_status || '').toUpperCase() === 'SUCCESS' &&
        String(p?.payment_currency || 'INR').toUpperCase() === 'INR' &&
        rupeesToPaise(p?.payment_amount) === expectedPaise
    );
    if (!good) {
      return { httpStatus: 202, body: { success: false, status: 'pending', pending: true, code: 'PAYMENT_PENDING', error: 'No successful payment found yet.' } };
    }

    const cfPaymentId = String(good.cf_payment_id ?? good.payment_id ?? '');
    if (!cfPaymentId) {
      return { httpStatus: 502, body: { error: 'Cashfree payment has no identifier', code: 'PAYMENT_ID_MISSING', status: 'failed' } };
    }
    const refId = `cf_pay_${cfPaymentId}`;

    let creditsAdded = 0;
    if (!(await db.hasTransactionForReference(refId))) {
      const grant = await db.creditWallet(
        payRec.userId,
        pack.credits,
        `Top-up: ${pack.name} (₹${pack.price}) via Cashfree`,
        refId,
        'topup',
        pack.id,
        { channel: 'WEB' }
      );
      creditsAdded = grant && grant.id !== 'duplicate_prevented' ? pack.credits : 0;
    }

    payRec.paymentId = cfPaymentId;
    payRec.status = 'captured';
    payRec.verificationStatus = 'verified';
    payRec.failureReason = undefined;
    payRec.updatedAt = new Date(nowOf(deps)).toISOString();
    await db.recordPayment(payRec);

    return {
      httpStatus: 200,
      body: {
        success: true,
        status: 'verified',
        creditsAdded,
        orderId,
        paymentId: cfPaymentId,
        provider: 'cashfree',
        wallet: await db.getWalletAuthoritative(payRec.userId),
        message: 'Payment verified successfully'
      }
    };
  } catch (err: any) {
    if (err instanceof AuthoritativeDatabaseError) return dbFailure(err);
    console.error('[Cashfree order settle error]:', err?.message || err);
    return { httpStatus: 500, body: { error: 'Payment verification failed', status: 'unknown' } };
  }
}

async function markRecordFailed(db: ProductionDatabase, rec: PaymentRecord, reason: string): Promise<void> {
  // A verified/captured record must never be downgraded.
  if (rec.status === 'captured' && rec.verificationStatus === 'verified') return;
  rec.status = 'failed';
  rec.verificationStatus = 'failed';
  rec.failureReason = reason;
  rec.updatedAt = new Date().toISOString();
  await db.recordPayment(rec);
}

// ------------------------------------------------------------------------------------------------
// 3. Subscription settlement (authorisation payment + each recurring charge)
// ------------------------------------------------------------------------------------------------
interface ClassifiedPayment {
  kind: 'auth' | 'charge';
  credits: number;
  refId: string;
  cfPaymentId: string;
  amount: number;
  timeMs: number;
  payment: CashfreeSubscriptionPayment;
}

/**
 * Maps a SUCCESS payment to its credit entitlement. Unknown type / amount / currency => null (zero credits).
 * AUTH (UPI mandate authorisation debit) must equal plan.price (₹1 / ₹199 / ₹998) -> includedCredits (40/230/1200).
 * CHARGE (recurring debit) must equal plan.renewalPrice (₹499 / ₹199 / ₹998) -> renewalCredits (400/230/1200).
 * Consequently a ₹1 payment can never grant 400 credits and a ₹499 payment can never grant 40.
 */
export function classifySubscriptionPayment(
  plan: CentralSubscriptionPlan,
  p: CashfreeSubscriptionPayment,
  nowMs: number
): ClassifiedPayment | null {
  if (p.paymentStatus !== 'SUCCESS' || p.currency !== 'INR') return null;
  const cfPaymentId = p.cfPaymentId || p.paymentId;
  if (!cfPaymentId) return null;
  const paise = rupeesToPaise(p.amount);
  let kind: 'auth' | 'charge';
  let credits: number;
  if (p.paymentType === 'AUTH' && paise === Math.round(plan.price * 100)) {
    kind = 'auth';
    credits = plan.includedCredits;
  } else if (p.paymentType === 'CHARGE' && paise === Math.round(plan.renewalPrice * 100)) {
    kind = 'charge';
    credits = plan.renewalCredits;
  } else {
    return null;
  }
  const t = parseTimeMs(p.initiatedDate) ?? parseTimeMs(p.scheduleDate) ?? nowMs;
  return {
    kind,
    credits,
    refId: `cf_pay_${cfPaymentId}`,
    cfPaymentId,
    amount: p.amount,
    timeMs: Math.min(t, nowMs), // a debit can never be in the future
    payment: p
  };
}

function mapProviderStatus(status: string): UserSubscription['status'] | null {
  switch (status) {
    case 'ON_HOLD':
      return 'on_hold';
    case 'PAUSED':
    case 'CUSTOMER_PAUSED':
      return 'paused';
    case 'CANCELLED':
    case 'CUSTOMER_CANCELLED':
      return 'cancelled';
    case 'COMPLETED':
    case 'EXPIRED':
    case 'CARD_EXPIRED':
      return 'expired';
    default:
      return null; // INITIALIZED / BANK_APPROVAL_PENDING / ACTIVE / LINK_EXPIRED handled by the caller
  }
}

export async function settleCashfreeSubscription(
  deps: CashfreeServiceDeps,
  params: { subscriptionId: string; expectedUserId?: string; eventTimeMs?: number }
): Promise<ServiceResult> {
  const { subscriptionId } = params;
  if (!subscriptionId) return { httpStatus: 400, body: { error: 'Missing subscriptionId', code: 'MISSING_SUBSCRIPTION_ID' } };
  return withKeyedLock(`cfsub:${subscriptionId}`, () => settleCashfreeSubscriptionUnlocked(deps, params));
}

async function settleCashfreeSubscriptionUnlocked(
  deps: CashfreeServiceDeps,
  params: { subscriptionId: string; expectedUserId?: string; eventTimeMs?: number }
): Promise<ServiceResult> {
  const { db, adapter } = deps;
  const { subscriptionId } = params;
  const nowMs = nowOf(deps);

  try {
    const payRec = await db.getPaymentAuthoritative(subscriptionId);
    if (!payRec || payRec.provider !== 'cashfree' || (payRec.subscriptionId || payRec.orderId) !== subscriptionId) {
      return { httpStatus: 404, body: { error: 'Subscription not found', code: 'UNKNOWN_SUBSCRIPTION', status: 'unknown' } };
    }
    if (params.expectedUserId && payRec.userId !== params.expectedUserId) {
      return { httpStatus: 404, body: { error: 'Subscription not found', code: 'UNKNOWN_SUBSCRIPTION', status: 'unknown' } };
    }
    const plan = findPlan(payRec.planId);
    if (!plan) {
      return { httpStatus: 422, body: { error: 'Unknown plan for this subscription', code: 'UNKNOWN_PLAN', status: 'failed' } };
    }
    const userId = payRec.userId;
    const user = await db.getUserAuthoritative(userId);
    if (!user) {
      return { httpStatus: 404, body: { error: 'User not found for this subscription', code: 'USER_NOT_FOUND', status: 'failed' } };
    }

    // ---- authoritative state from Cashfree (never from the webhook/browser) ----
    let remoteSub: any;
    let remotePayments: CashfreeSubscriptionPayment[];
    try {
      remoteSub = await adapter.fetchSubscription(subscriptionId);
      remotePayments = await adapter.fetchSubscriptionPayments(subscriptionId);
    } catch (err) {
      if (err instanceof CashfreeApiError && err.status === 404) {
        await markRecordFailed(db, payRec, 'subscription_not_found_at_provider');
        return { httpStatus: 200, body: { success: false, status: 'failed', code: 'SUBSCRIPTION_NOT_FOUND_AT_PROVIDER' } };
      }
      const failure = providerFailure(err, 'verify subscription');
      return { httpStatus: failure.httpStatus, body: { ...failure.body, status: 'unknown' } };
    }
    if (String(remoteSub?.subscription_id) !== subscriptionId) {
      return { httpStatus: 502, body: { error: 'Subscription identity mismatch', code: 'SUBSCRIPTION_MISMATCH', status: 'failed' } };
    }
    const remoteStatus = String(remoteSub?.subscription_status || '').toUpperCase();

    // ---- classify successful debits (chronological) ----
    const classified = remotePayments
      .map((p) => classifySubscriptionPayment(plan, p, nowMs))
      .filter((c): c is ClassifiedPayment => c !== null)
      .sort((a, b) => a.timeMs - b.timeMs || a.cfPaymentId.localeCompare(b.cfPaymentId));

    // Defence in depth: every successful payment must belong to this exact subscription.
    if (classified.some((c) => c.payment.subscriptionId && c.payment.subscriptionId !== subscriptionId)) {
      return { httpStatus: 502, body: { error: 'Payment/subscription mismatch', code: 'PAYMENT_SUBSCRIPTION_MISMATCH', status: 'failed' } };
    }

    // ---- exactly-once credit per verified debit ----
    let creditsAdded = 0;
    const nowIso = new Date(nowMs).toISOString();
    for (const c of classified) {
      const alreadyCredited = await db.hasTransactionForReference(c.refId);
      if (!alreadyCredited) {
        const description =
          c.kind === 'auth'
            ? `Subscription: ${plan.name} (₹${plan.price}) via Cashfree`
            : `AutoPay cycle: ${plan.name} (₹${plan.renewalPrice}) via Cashfree`;
        const grant = await db.creditWallet(userId, c.credits, description, c.refId, c.kind === 'auth' ? 'purchase' : 'subscription', plan.id, { channel: 'WEB' });
        if (grant && grant.id !== 'duplicate_prevented') creditsAdded += c.credits;
      }

      // Idempotently make sure the PaymentRecord reflects the verified debit (also repairs a crash after credit).
      if (c.kind === 'auth') {
        if (!(payRec.status === 'captured' && payRec.verificationStatus === 'verified')) {
          payRec.paymentId = c.cfPaymentId;
          payRec.status = 'captured';
          payRec.verificationStatus = 'verified';
          payRec.failureReason = undefined;
          payRec.updatedAt = nowIso;
          await db.recordPayment(payRec);
        }
      } else {
        const renewalOrderId = `cf_sub_pay_${c.cfPaymentId}`;
        const existingRenewal = await db.getPaymentAuthoritative(renewalOrderId);
        if (!existingRenewal) {
          await db.recordPayment({
            id: `pay_ren_${nowMs}_${crypto.randomBytes(3).toString('hex')}`,
            orderId: renewalOrderId,
            paymentId: c.cfPaymentId,
            subscriptionId,
            mandateId: subscriptionId,
            planId: plan.id,
            userId,
            provider: 'cashfree',
            amount: c.amount,
            currency: 'INR',
            type: 'recurring_renewal',
            status: 'captured',
            isAutoPay: true,
            verificationStatus: 'verified',
            createdAt: nowIso,
            updatedAt: nowIso
          });
        }
      }
    }

    // ---- failed authorisation / terminal link states: only when nothing was paid ----
    const authFailed = remotePayments.find((p) => p.paymentType === 'AUTH' && ['FAILED', 'CANCELLED'].includes(p.paymentStatus));
    if (classified.length === 0) {
      if (authFailed || ['LINK_EXPIRED', 'CANCELLED', 'CUSTOMER_CANCELLED', 'EXPIRED'].includes(remoteStatus)) {
        await markRecordFailed(db, payRec, authFailed?.failureReason || `subscription_${remoteStatus.toLowerCase() || 'failed'}`);
        return {
          httpStatus: 200,
          body: { success: false, status: 'failed', code: 'PAYMENT_FAILED', error: 'The AutoPay setup was not completed.', subscriptionStatus: remoteStatus }
        };
      }
      // INITIALIZED / BANK_APPROVAL_PENDING / ACTIVE-without-matching-debit / unknown => ZERO credits.
      return {
        httpStatus: 202,
        body: { success: false, status: 'pending', pending: true, code: 'PAYMENT_PENDING', error: 'Your payment is still being confirmed.', subscriptionStatus: remoteStatus }
      };
    }

    // ---- reflect verified debits + provider lifecycle on the user's subscription document ----
    const latest = classified[classified.length - 1];
    const hasCharge = classified.some((c) => c.kind === 'charge');
    const paidThroughMs = Math.max(...classified.map((c) => c.timeMs + cycleValidityMs(plan, c.kind)));

    const existing = await db.getSubscriptionAuthoritative(userId);
    const sameMandate = Boolean(existing && existing.mandateId === subscriptionId);
    const existingSupersedable =
      !existing ||
      sameMandate ||
      !isSubscriptionEntitled(existing, nowMs) ||
      ['cancelled', 'expired', 'revoked', 'paused'].includes(existing.status);

    let subscription: UserSubscription | null = existing;
    if (existingSupersedable) {
      let status: UserSubscription['status'] = isIntroPlan(plan) && !hasCharge ? 'trial' : 'active';
      const mapped = mapProviderStatus(remoteStatus);
      if (mapped) status = mapped;

      // A later FAILED recurring debit (no newer success) marks the subscription past_due; credits stay zero.
      const lastFailedCharge = remotePayments
        .filter((p) => p.paymentType === 'CHARGE' && p.paymentStatus === 'FAILED')
        .map((p) => ({ p, t: parseTimeMs(p.initiatedDate) ?? parseTimeMs(p.scheduleDate) ?? 0 }))
        .sort((a, b) => b.t - a.t)[0];
      const failureIsNewest = Boolean(lastFailedCharge && lastFailedCharge.t > latest.timeMs);
      if (failureIsNewest && status === 'active') status = 'past_due';

      const nextScheduleMs = parseTimeMs(remoteSub?.next_schedule_date ?? remoteSub?.subscription_details?.next_schedule_date);
      const fallbackNextMs = latest.timeMs + cycleValidityMs(plan, 'charge');
      const nextChargeAt = new Date(nextScheduleMs && nextScheduleMs > latest.timeMs ? nextScheduleMs : fallbackNextMs).toISOString();

      const prevPaidThroughMs = sameMandate ? parseTimeMs(existing?.paidThroughAt) ?? 0 : 0;
      const firstAuth = classified.find((c) => c.kind === 'auth');
      const prevEvent = sameMandate ? existing?.lastWebhookEventAt : undefined;

      subscription = {
        id: subscriptionId,
        userId,
        planId: plan.id,
        planName: plan.name,
        provider: 'cashfree',
        mandateId: subscriptionId,
        subscriptionId,
        status,
        introPaymentId: isIntroPlan(plan) ? firstAuth?.cfPaymentId || (sameMandate ? existing?.introPaymentId : undefined) : undefined,
        startAt: sameMandate && existing?.startAt ? existing.startAt : new Date(classified[0].timeMs).toISOString(),
        nextChargeAt,
        renewalAmount: plan.renewalPrice,
        cancelledAt: status === 'cancelled' ? (sameMandate && existing?.cancelledAt) || nowIso : undefined,
        createdAt: sameMandate && existing?.createdAt ? existing.createdAt : nowIso,
        updatedAt: nowIso,
        paidThroughAt: new Date(Math.max(paidThroughMs, prevPaidThroughMs)).toISOString(),
        lastCapturedPaymentId: latest.cfPaymentId,
        lastCapturedAt: new Date(latest.timeMs).toISOString(),
        lastWebhookEventAt: Math.max(prevEvent || 0, params.eventTimeMs || 0) || undefined,
        renewalFailedAt: failureIsNewest ? new Date(lastFailedCharge!.t || nowMs).toISOString() : undefined,
        renewalFailureReason: failureIsNewest ? lastFailedCharge!.p.failureReason || 'renewal_payment_failed' : undefined
      };
      await db.setSubscription(subscription);
    }

    return {
      httpStatus: 200,
      body: {
        success: true,
        status: 'verified',
        creditsAdded,
        provider: 'cashfree',
        subscriptionId,
        subscriptionStatus: remoteStatus,
        wallet: await db.getWalletAuthoritative(userId),
        subscription,
        message: 'Payment and AutoPay mandate verified successfully'
      }
    };
  } catch (err: any) {
    if (err instanceof AuthoritativeDatabaseError) return dbFailure(err);
    console.error('[Cashfree subscription settle error]:', err?.message || err);
    return { httpStatus: 500, body: { error: 'Subscription verification failed', status: 'unknown' } };
  }
}

// ------------------------------------------------------------------------------------------------
// 4. Customer-initiated verify / reconcile (provider decided by the STORED record, never by the client)
// ------------------------------------------------------------------------------------------------
export async function reconcileCashfreeForUser(
  deps: CashfreeServiceDeps,
  params: { userId: string; orderId?: string; subscriptionId?: string; paymentId?: string }
): Promise<ServiceResult> {
  const { db } = deps;
  try {
    let rec: PaymentRecord | null = null;
    for (const id of [params.subscriptionId, params.orderId, params.paymentId]) {
      if (!id) continue;
      rec = await db.getPaymentAuthoritative(id);
      if (rec) break;
    }
    if (!rec || rec.provider !== 'cashfree' || rec.userId !== params.userId) {
      return { httpStatus: 404, body: { error: 'Payment not found', code: 'PAYMENT_NOT_FOUND', status: 'unknown' } };
    }
    if (rec.isAutoPay || rec.type === 'intro_mandate' || rec.type === 'subscription') {
      return settleCashfreeSubscription(deps, {
        subscriptionId: rec.subscriptionId || rec.orderId,
        expectedUserId: params.userId
      });
    }
    return settleCashfreeOrder(deps, { orderId: rec.orderId, expectedUserId: params.userId });
  } catch (err: any) {
    if (err instanceof AuthoritativeDatabaseError) return dbFailure(err);
    console.error('[Cashfree reconcile error]:', err?.message || err);
    return { httpStatus: 500, body: { error: 'Reconciliation failed', status: 'unknown' } };
  }
}

// ------------------------------------------------------------------------------------------------
// 5. Signed webhook processing
// ------------------------------------------------------------------------------------------------
// Every settle event is only a TRIGGER: settleCashfreeSubscription re-reads the subscription and its
// payments from Cashfree server-to-server and decides credits from that, never from the webhook body.
// SUBSCRIPTION_PAYMENT_EXECUTION_STATUS is included so a debit result is picked up immediately; if its
// payload carries no subscription id it is acknowledged and ignored (see processCashfreeWebhook).
const SUBSCRIPTION_SETTLE_EVENTS = new Set([
  'SUBSCRIPTION_AUTH_STATUS',
  'SUBSCRIPTION_PAYMENT_SUCCESS',
  'SUBSCRIPTION_PAYMENT_FAILED',
  'SUBSCRIPTION_PAYMENT_CANCELLED',
  'SUBSCRIPTION_STATUS_CHANGED',
  'SUBSCRIPTION_PAYMENT_EXECUTION_STATUS'
]);
// Informational events: acknowledged (so Cashfree stops redelivering) but never grant or change anything.
// SUBSCRIPTION_CONTROLLED_* are intentionally NOT handled: they belong to the merchant-controlled
// (ON_DEMAND, account-manager-enabled) flow, which AI Prime Studio does not use (PERIODIC plans only).
const SUBSCRIPTION_ACK_ONLY_EVENTS = new Set([
  'SUBSCRIPTION_PAYMENT_NOTIFICATION_INITIATED',
  'SUBSCRIPTION_PAYMENT_NOTIFICATION_STATUS',
  'SUBSCRIPTION_REFUND_STATUS',
  'SUBSCRIPTION_CARD_EXPIRY_REMINDER'
]);
const ORDER_SETTLE_EVENTS = new Set(['PAYMENT_SUCCESS_WEBHOOK', 'PAYMENT_FAILED_WEBHOOK', 'PAYMENT_USER_DROPPED_WEBHOOK']);

export async function processCashfreeWebhook(
  deps: CashfreeServiceDeps,
  input: { rawBody: string | Buffer | undefined; headers: Record<string, any> }
): Promise<ServiceResult> {
  const { db, adapter } = deps;
  const nowMs = nowOf(deps);

  if (!adapter.isConfigured()) {
    return { httpStatus: 503, body: { error: 'Webhook processing unavailable' } };
  }

  const signature = input.headers['x-webhook-signature'];
  const timestamp = input.headers['x-webhook-timestamp'];

  // 1) Signature FIRST, over the exact raw body. Nothing else is parsed or acted on before this passes.
  if (!input.rawBody || !adapter.verifyWebhookSignature(input.rawBody, signature, timestamp)) {
    return { httpStatus: 401, body: { error: 'Invalid webhook signature' } };
  }

  // 2) Replay window (lenient: only enforced when the timestamp is numeric).
  const ts = parseTimeMs(timestamp);
  if (ts !== undefined) {
    if (nowMs - ts > CASHFREE_WEBHOOK_MAX_AGE_MS || ts - nowMs > CASHFREE_WEBHOOK_MAX_FUTURE_SKEW_MS) {
      return { httpStatus: 400, body: { error: 'Webhook timestamp outside the accepted window' } };
    }
  }

  let event: any;
  try {
    const text = Buffer.isBuffer(input.rawBody) ? input.rawBody.toString('utf8') : input.rawBody;
    event = JSON.parse(text);
  } catch {
    return { httpStatus: 400, body: { error: 'Invalid webhook payload' } };
  }
  const eventType = String(event?.type || '');
  const data = event?.data || {};

  // 3) Idempotency: x-idempotency-key (webhook versions >= 2025-01-01) with a raw-body hash fallback.
  const headerKey = input.headers['x-idempotency-key'];
  const bodyHash = crypto
    .createHash('sha256')
    .update(Buffer.isBuffer(input.rawBody) ? input.rawBody : Buffer.from(input.rawBody))
    .digest('hex')
    .slice(0, 40);
  const eventKey = `cf_wh_${typeof headerKey === 'string' && headerKey ? headerKey : bodyHash}`;

  try {
    if (await db.isWebhookProcessed(eventKey)) {
      return { httpStatus: 200, body: { status: 'already_processed', eventType } };
    }

    let result: ServiceResult;
    if (SUBSCRIPTION_SETTLE_EVENTS.has(eventType)) {
      const subscriptionId = data.subscription_id || data.subscription_details?.subscription_id;
      if (!subscriptionId) {
        return { httpStatus: 200, body: { status: 'ignored_missing_subscription_id', eventType } };
      }
      result = await settleCashfreeSubscription(deps, {
        subscriptionId: String(subscriptionId),
        eventTimeMs: parseTimeMs(event?.event_time)
      });
    } else if (ORDER_SETTLE_EVENTS.has(eventType)) {
      const orderId = data.order?.order_id;
      if (!orderId) {
        return { httpStatus: 200, body: { status: 'ignored_missing_order_id', eventType } };
      }
      result = await settleCashfreeOrder(deps, { orderId: String(orderId) });
    } else if (SUBSCRIPTION_ACK_ONLY_EVENTS.has(eventType)) {
      await db.markWebhookProcessed(eventKey);
      return { httpStatus: 200, body: { status: 'acknowledged', eventType } };
    } else {
      return { httpStatus: 200, body: { status: 'ignored_unsupported_event', eventType } };
    }

    // Transient problems => 5xx so Cashfree retries; definitive outcomes (incl. pending/unknown id) => 200.
    if (result.httpStatus >= 500) {
      return { httpStatus: result.httpStatus, body: { status: 'retry', eventType } };
    }
    if (result.httpStatus === 404) {
      await db.markWebhookProcessed(eventKey);
      return { httpStatus: 200, body: { status: 'ignored_unknown_reference', eventType } };
    }
    if (result.httpStatus === 202) {
      // Not final yet (e.g. payment still pending): do NOT mark processed so a retry/next event can settle it.
      return { httpStatus: 200, body: { status: 'pending', eventType } };
    }
    await db.markWebhookProcessed(eventKey);
    return {
      httpStatus: 200,
      body: { status: 'processed', eventType, creditsAdded: result.body.creditsAdded ?? 0, outcome: result.body.status }
    };
  } catch (err: any) {
    if (err instanceof AuthoritativeDatabaseError) return { httpStatus: 503, body: { status: 'retry', eventType } };
    console.error('[Cashfree webhook error]:', err?.message || err);
    return { httpStatus: 500, body: { status: 'retry', eventType } };
  }
}

// ------------------------------------------------------------------------------------------------
// 6. Cancellation (real provider-side cancel, confirmed before success is reported)
// ------------------------------------------------------------------------------------------------
export async function cancelCashfreeSubscriptionForUser(
  deps: CashfreeServiceDeps,
  params: { sub: UserSubscription }
): Promise<ServiceResult> {
  const { db, adapter } = deps;
  const { sub } = params;
  const subscriptionId = sub.mandateId || sub.subscriptionId || '';
  if (!subscriptionId) {
    return { httpStatus: 400, body: { success: false, error: 'No Cashfree subscription is linked to this plan.' } };
  }

  const outcome = await adapter.cancelSubscriptionAtCashfree(subscriptionId);
  if (outcome.confirmed) {
    try {
      const nowIso = new Date(nowOf(deps)).toISOString();
      sub.status = 'cancelled';
      sub.cancelledAt = sub.cancelledAt || nowIso;
      sub.updatedAt = nowIso;
      await db.setSubscription(sub);
    } catch (err: any) {
      if (err instanceof AuthoritativeDatabaseError) return dbFailure(err);
      throw err;
    }
    return {
      httpStatus: 200,
      body: { success: true, cancelled: true, providerConfirmed: true, message: 'Your plan has been cancelled. No further payments will be taken.', subscription: sub }
    };
  }

  if (outcome.pending) {
    // Cashfree accepted the request but the state is not cancelled yet: NOT success. Local state unchanged;
    // the signed SUBSCRIPTION_STATUS_CHANGED webhook (or a later check) finalises it.
    return {
      httpStatus: 202,
      body: {
        success: false,
        pending: true,
        providerState: outcome.state,
        message: 'Your cancellation request was received and is being confirmed. Please check again shortly.'
      }
    };
  }

  console.error('[Cashfree cancel] not confirmed:', outcome.error || outcome.state || 'unknown');
  return {
    httpStatus: 502,
    body: {
      success: false,
      cancelled: false,
      message: 'We could not confirm the cancellation right now. Your plan has not been cancelled; please try again.'
    }
  };
}

// ------------------------------------------------------------------------------------------------
// 7. Scheduled renewal sweep (server-side safety net for missed Cashfree webhooks)
// ------------------------------------------------------------------------------------------------
export interface CashfreeRenewalSweepResult {
  skipped: boolean;
  reason?: string;
  checked: number;
  settled: number;
  creditsAdded: number;
  pending: number;
  errors: number;
}

let renewalSweepInFlight: Promise<CashfreeRenewalSweepResult> | null = null;

/**
 * Re-reads due Cashfree subscriptions server-to-server via settleCashfreeSubscription().
 * - Never touches Razorpay or Google Play subscriptions.
 * - Single-flight guarded inside the process; cross-instance dedupe is enforced by the wallet ledger.
 * - Logs only aggregate counts and opaque hashes on error (no customer PII, no secrets).
 */
export async function sweepDueCashfreeSubscriptions(
  deps: CashfreeServiceDeps,
  opts: { maxPerTick?: number } = {}
): Promise<CashfreeRenewalSweepResult> {
  if (!deps.adapter.isConfigured()) {
    return { skipped: true, reason: 'cashfree_not_configured', checked: 0, settled: 0, creditsAdded: 0, pending: 0, errors: 0 };
  }
  if (renewalSweepInFlight) {
    return { skipped: true, reason: 'already_running', checked: 0, settled: 0, creditsAdded: 0, pending: 0, errors: 0 };
  }

  const run = async (): Promise<CashfreeRenewalSweepResult> => {
    const nowMs = nowOf(deps);
    const maxPerTick = opts.maxPerTick ?? 25;
    const due = await deps.db.listDueCashfreeSubscriptions(nowMs, maxPerTick);
    const result: CashfreeRenewalSweepResult = {
      skipped: false,
      checked: due.length,
      settled: 0,
      creditsAdded: 0,
      pending: 0,
      errors: 0
    };

    for (const sub of due) {
      const subscriptionId = sub.subscriptionId || sub.mandateId || '';
      if (!subscriptionId) continue;
      try {
        const res = await settleCashfreeSubscription(deps, { subscriptionId });
        if (res.httpStatus === 200 && res.body?.status === 'verified') {
          result.settled += 1;
          result.creditsAdded += Number(res.body?.creditsAdded || 0);
        } else if (res.httpStatus === 202) {
          result.pending += 1;
        } else if (res.httpStatus >= 500) {
          result.errors += 1;
        }
      } catch (err: any) {
        result.errors += 1;
        console.warn('[Cashfree renewal sweep] sub error:', shortHash(subscriptionId), err?.message || 'unknown error');
      }
    }
    return result;
  };

  renewalSweepInFlight = run();
  try {
    return await renewalSweepInFlight;
  } finally {
    renewalSweepInFlight = null;
  }
}
