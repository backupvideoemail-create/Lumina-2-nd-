/**
 * Cashfree Payments Adapter (PG Orders + Subscriptions / UPI AutoPay).
 *
 * Rules (see Cashfree Agent Skills: pg/apis, pg/webhooks, subscriptions, security-review):
 * - Real HTTPS calls to Cashfree only. NO fabricated order IDs, subscription IDs, payment IDs or statuses.
 * - Credentials come ONLY from server environment variables (CASHFREE_APP_ID / CASHFREE_SECRET_KEY).
 *   They are never logged, never returned to the browser, never included in error messages.
 * - This adapter only talks to Cashfree and verifies facts. It NEVER grants credits and never touches the
 *   wallet; crediting is done exactly-once by cashfreePaymentService.ts using the existing wallet/ledger.
 * - Sandbox is the default environment. Production requires an explicit CASHFREE_ENVIRONMENT=production.
 * - Webhook signature = Base64(HMAC-SHA256(timestamp + rawBody, clientSecret)), compared in constant time.
 */

import crypto from 'crypto';
import type {
  CreateOrderParams,
  OrderResult,
  VerifyPaymentParams,
  PaymentVerificationResult
} from '../types.ts';

export type CashfreeEnvironment = 'sandbox' | 'production';

export const CASHFREE_DEFAULT_API_VERSION = '2026-01-01';

export interface CashfreeConfig {
  appId: string;
  secretKey: string;
  environment: CashfreeEnvironment;
  apiVersion: string;
  baseUrl: string;
  publicAppUrl: string;
  subscriptionPaymentMethods: string[];
  /** True only when both credentials exist and match the selected environment. */
  configured: boolean;
  /** Human-safe reason when configured === false (never contains secrets). */
  configProblem?: string;
}

type EnvLike = Record<string, string | undefined>;

export function readCashfreeConfig(env: EnvLike = process.env): CashfreeConfig {
  const appId = (env.CASHFREE_APP_ID || '').trim();
  const secretKey = (env.CASHFREE_SECRET_KEY || '').trim();
  // Sandbox is the default; production must be explicitly requested.
  const environment: CashfreeEnvironment =
    (env.CASHFREE_ENVIRONMENT || '').trim().toLowerCase() === 'production' ? 'production' : 'sandbox';
  const apiVersion = (env.CASHFREE_API_VERSION || '').trim() || CASHFREE_DEFAULT_API_VERSION;
  const baseUrl =
    environment === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  const publicAppUrl = ((env.PUBLIC_APP_URL || '').trim() || 'https://ai-prime-studio.ai.studio').replace(/\/+$/, '');
  const methods = (env.CASHFREE_SUBSCRIPTION_PAYMENT_METHODS || 'upi')
    .split(',')
    .map((m) => m.trim().toLowerCase())
    .filter(Boolean);

  let configProblem: string | undefined;
  if (!appId || !secretKey) {
    configProblem = 'Cashfree credentials are not configured on the server.';
  } else if (environment === 'sandbox' && /^PROD/i.test(appId)) {
    configProblem = 'Cashfree production credentials were supplied while CASHFREE_ENVIRONMENT is sandbox.';
  } else if (environment === 'production' && /^TEST/i.test(appId)) {
    configProblem = 'Cashfree sandbox credentials were supplied while CASHFREE_ENVIRONMENT is production.';
  }

  return {
    appId,
    secretKey,
    environment,
    apiVersion,
    baseUrl,
    publicAppUrl,
    subscriptionPaymentMethods: methods.length ? methods : ['upi'],
    configured: !configProblem,
    configProblem
  };
}

export class CashfreeApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly type?: string;
  readonly retryable: boolean;

  constructor(message: string, opts: { status: number; code?: string; type?: string }) {
    super(message);
    this.name = 'CashfreeApiError';
    this.status = opts.status;
    this.code = opts.code;
    this.type = opts.type;
    // Network/timeout (0), rate limit (429) and 5xx are worth retrying; 4xx validation errors are not.
    this.retryable = opts.status === 0 || opts.status === 429 || opts.status >= 500;
  }
}

export interface FetchLikeResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}
export type FetchLike = (url: string, init: any) => Promise<FetchLikeResponse>;

export interface CashfreeCustomer {
  id: string;
  name?: string;
  email?: string;
  phone: string;
}

export interface CashfreePgOrder {
  orderId: string;
  cfOrderId?: string;
  paymentSessionId: string;
  orderStatus: string;
  amount: number;
  currency: string;
}

export interface CashfreePlanDefinition {
  planId: string;
  planName: string;
  amountRupees: number;
  intervalType: 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';
  intervals: number;
}

export interface CashfreeSubscriptionCreateInput {
  subscriptionId: string;
  planId: string;
  customer: { name?: string; email: string; phone: string };
  authorizationAmountRupees: number;
  authorizationAmountRefund: boolean;
  firstChargeTimeIso?: string;
  expiryTimeIso?: string;
  returnUrl: string;
  sessionExpiryIso?: string;
}

export interface CashfreeSubscriptionCreated {
  subscriptionId: string;
  cfSubscriptionId?: string;
  subscriptionSessionId: string;
  subscriptionStatus: string;
}

export interface CashfreeSubscriptionPayment {
  paymentId: string;
  cfPaymentId: string;
  subscriptionId: string;
  paymentType: string; // 'AUTH' | 'CHARGE' (kept as string: unknown values must fail closed, never be guessed)
  paymentStatus: string;
  amount: number;
  currency: string;
  scheduleDate?: string;
  initiatedDate?: string;
  failureReason?: string;
}

export interface CashfreeCancelOutcome {
  /** true ONLY when Cashfree itself reports a terminal cancelled state. */
  confirmed: boolean;
  /** Authoritative state read back from Cashfree, if it could be read. */
  state?: string;
  /** True when the cancel call was accepted but the final state is not yet cancelled. */
  pending: boolean;
  error?: string;
}

const CANCELLED_STATES = new Set(['CANCELLED', 'CUSTOMER_CANCELLED']);

export function isCashfreeCancelledState(state: string | undefined): boolean {
  return Boolean(state && CANCELLED_STATES.has(state.toUpperCase()));
}

function toNumber(value: unknown): number {
  const n = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : NaN;
}

function sanitizeId(value: string, maxLen: number): string {
  return String(value || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, maxLen);
}

export function normalizeIndianPhone(raw: unknown): string | null {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '');
  if (digits.length < 10) return null;
  return digits.slice(-10);
}

export class CashfreeAdapter {
  readonly providerName = 'cashfree';

  private readonly fetchImpl: FetchLike;
  private readonly envSource: EnvLike;
  private readonly timeoutMs: number;

  constructor(opts: { fetchImpl?: FetchLike; env?: EnvLike; timeoutMs?: number } = {}) {
    this.fetchImpl = opts.fetchImpl || ((url, init) => fetch(url, init) as unknown as Promise<FetchLikeResponse>);
    this.envSource = opts.env || process.env;
    this.timeoutMs = opts.timeoutMs ?? 20000;
  }

  getConfig(): CashfreeConfig {
    return readCashfreeConfig(this.envSource);
  }

  isConfigured(): boolean {
    return this.getConfig().configured;
  }

  /**
   * Public (browser-safe) configuration: NEVER includes the App ID, secret or webhook details.
   */
  getPublicConfig() {
    const cfg = this.getConfig();
    return {
      provider: this.providerName,
      mode: cfg.environment,
      configured: cfg.configured,
      currency: 'INR'
    };
  }

  /**
   * Double Bonanza (₹1 then ₹499 after 24h) cannot be proven on Cashfree without Sandbox evidence for
   * (a) a REAL ₹1 debit, (b) first ₹499 exactly after 24h, (c) 7-day cadence. Disabled by default.
   */
  isDoubleBonanzaEnabled(): boolean {
    return (this.envSource.CASHFREE_DOUBLE_BONANZA_ENABLED || '').trim().toLowerCase() === 'true';
  }

  // ---------------------------------------------------------------------------------------------
  // Low-level HTTP helper (no secrets in errors or logs)
  // ---------------------------------------------------------------------------------------------
  private async request<T = any>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const cfg = this.getConfig();
    if (!cfg.configured) {
      throw new CashfreeApiError(cfg.configProblem || 'Cashfree is not configured on the server.', {
        status: 0,
        code: 'cashfree_not_configured'
      });
    }

    const headers: Record<string, string> = {
      'x-client-id': cfg.appId,
      'x-client-secret': cfg.secretKey,
      'x-api-version': cfg.apiVersion,
      'x-request-id': crypto.randomUUID(),
      Accept: 'application/json'
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: FetchLikeResponse;
    try {
      res = await this.fetchImpl(`${cfg.baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
    } catch (err: any) {
      const aborted = err?.name === 'AbortError';
      throw new CashfreeApiError(aborted ? 'Cashfree request timed out.' : 'Could not reach Cashfree.', {
        status: 0,
        code: aborted ? 'timeout' : 'network_error'
      });
    } finally {
      clearTimeout(timer);
    }

    const text = await res.text();
    let json: any = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }

    if (!res.ok) {
      const message = (json && (json.message || json.error_description)) || `Cashfree request failed (HTTP ${res.status}).`;
      throw new CashfreeApiError(String(message).slice(0, 300), {
        status: res.status,
        code: json?.code,
        type: json?.type
      });
    }
    return (json ?? {}) as T;
  }

  // ---------------------------------------------------------------------------------------------
  // One-time Payment Gateway orders
  // ---------------------------------------------------------------------------------------------
  async createPgOrder(input: {
    orderId: string;
    amountRupees: number;
    customer: CashfreeCustomer;
    returnUrl: string;
    note?: string;
  }): Promise<CashfreePgOrder> {
    const body = {
      order_id: input.orderId,
      order_amount: Number(input.amountRupees.toFixed(2)),
      order_currency: 'INR',
      customer_details: {
        customer_id: sanitizeId(input.customer.id, 50),
        customer_phone: input.customer.phone,
        ...(input.customer.email ? { customer_email: input.customer.email } : {}),
        ...(input.customer.name ? { customer_name: input.customer.name.slice(0, 100) } : {})
      },
      order_meta: { return_url: input.returnUrl },
      ...(input.note ? { order_note: input.note.slice(0, 200) } : {})
    };
    const res = await this.request<any>('POST', '/orders', body);
    if (!res?.payment_session_id || !res?.order_id) {
      // Never fabricate a session: fail closed if Cashfree did not return a real one.
      throw new CashfreeApiError('Cashfree did not return a payment session for the order.', {
        status: 502,
        code: 'missing_payment_session'
      });
    }
    return {
      orderId: String(res.order_id),
      cfOrderId: res.cf_order_id != null ? String(res.cf_order_id) : undefined,
      paymentSessionId: String(res.payment_session_id),
      orderStatus: String(res.order_status || ''),
      amount: toNumber(res.order_amount),
      currency: String(res.order_currency || '')
    };
  }

  async fetchOrder(orderId: string): Promise<any> {
    return this.request<any>('GET', `/orders/${encodeURIComponent(orderId)}`);
  }

  async fetchOrderPayments(orderId: string): Promise<any[]> {
    const res = await this.request<any>('GET', `/orders/${encodeURIComponent(orderId)}/payments`);
    return Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : [];
  }

  // ---------------------------------------------------------------------------------------------
  // Subscriptions (UPI AutoPay)
  // ---------------------------------------------------------------------------------------------
  /**
   * Returns the plan if it already exists on Cashfree, otherwise creates it. Plan IDs are deterministic and
   * include the amount, so a changed price creates a NEW plan and never silently mutates an old one.
   */
  async ensurePlan(def: CashfreePlanDefinition): Promise<{ planId: string; created: boolean }> {
    try {
      const existing = await this.request<any>('GET', `/plans/${encodeURIComponent(def.planId)}`);
      if (existing?.plan_id === def.planId) {
        const sameAmount = toNumber(existing.plan_recurring_amount) === def.amountRupees;
        if (!sameAmount) {
          throw new CashfreeApiError('Existing Cashfree plan has a different amount than the approved price.', {
            status: 409,
            code: 'plan_amount_mismatch'
          });
        }
        return { planId: def.planId, created: false };
      }
    } catch (err: any) {
      // 404 / plan-not-found => create it. Anything else must surface.
      if (!(err instanceof CashfreeApiError) || ![404, 400].includes(err.status) || err.code === 'plan_amount_mismatch') {
        throw err;
      }
    }

    await this.request<any>('POST', '/plans', {
      plan_id: def.planId,
      plan_name: def.planName,
      plan_type: 'PERIODIC',
      plan_currency: 'INR',
      plan_max_amount: def.amountRupees,
      plan_recurring_amount: def.amountRupees,
      plan_intervals: def.intervals,
      plan_interval_type: def.intervalType
    });
    return { planId: def.planId, created: true };
  }

  async createSubscription(input: CashfreeSubscriptionCreateInput): Promise<CashfreeSubscriptionCreated> {
    const cfg = this.getConfig();
    const body = {
      subscription_id: input.subscriptionId,
      customer_details: {
        ...(input.customer.name ? { customer_name: input.customer.name.slice(0, 100) } : {}),
        customer_email: input.customer.email,
        customer_phone: input.customer.phone
      },
      plan_details: { plan_id: input.planId },
      authorization_details: {
        authorization_amount: Number(input.authorizationAmountRupees.toFixed(2)),
        authorization_amount_refund: input.authorizationAmountRefund,
        // Restrict to UPI by default: eNACH authorization amount is always 0 and would break the
        // approved ₹1 / first-cycle payment semantics.
        payment_methods: cfg.subscriptionPaymentMethods
      },
      subscription_meta: {
        return_url: input.returnUrl,
        notification_channel: ['EMAIL', 'SMS'],
        ...(input.sessionExpiryIso ? { session_id_expiry: input.sessionExpiryIso } : {})
      },
      ...(input.expiryTimeIso ? { subscription_expiry_time: input.expiryTimeIso } : {}),
      ...(input.firstChargeTimeIso ? { subscription_first_charge_time: input.firstChargeTimeIso } : {})
    };

    const res = await this.request<any>('POST', '/subscriptions', body);
    if (!res?.subscription_id || !res?.subscription_session_id) {
      throw new CashfreeApiError('Cashfree did not return a subscription session.', {
        status: 502,
        code: 'missing_subscription_session'
      });
    }
    return {
      subscriptionId: String(res.subscription_id),
      cfSubscriptionId: res.cf_subscription_id != null ? String(res.cf_subscription_id) : undefined,
      subscriptionSessionId: String(res.subscription_session_id),
      subscriptionStatus: String(res.subscription_status || '')
    };
  }

  async fetchSubscription(subscriptionId: string): Promise<any> {
    return this.request<any>('GET', `/subscriptions/${encodeURIComponent(subscriptionId)}`);
  }

  async fetchSubscriptionPayments(subscriptionId: string): Promise<CashfreeSubscriptionPayment[]> {
    const res = await this.request<any>('GET', `/subscriptions/${encodeURIComponent(subscriptionId)}/payments`);
    const list: any[] = Array.isArray(res) ? res : Array.isArray(res?.data) ? res.data : Array.isArray(res?.payments) ? res.payments : [];
    return list.map((p) => ({
      paymentId: String(p?.payment_id ?? ''),
      cfPaymentId: String(p?.cf_payment_id ?? ''),
      subscriptionId: String(p?.subscription_id ?? subscriptionId),
      paymentType: String(p?.payment_type ?? '').toUpperCase(),
      paymentStatus: String(p?.payment_status ?? '').toUpperCase(),
      amount: toNumber(p?.payment_amount),
      currency: String(p?.payment_currency ?? 'INR').toUpperCase(),
      scheduleDate: p?.payment_schedule_date,
      initiatedDate: p?.payment_initiated_date,
      failureReason: p?.failure_details?.failure_reason
    }));
  }

  /**
   * Real provider-side cancellation. Success is reported ONLY after the authoritative subscription state is
   * read back from Cashfree and is a cancelled state. Anything else is "pending" or an error — never success.
   */
  async cancelSubscriptionAtCashfree(subscriptionId: string): Promise<CashfreeCancelOutcome> {
    if (!this.isConfigured()) {
      return { confirmed: false, pending: false, error: 'Cashfree is not configured on the server.' };
    }
    if (!subscriptionId) {
      return { confirmed: false, pending: false, error: 'Missing Cashfree subscription ID.' };
    }

    let manageError: string | undefined;
    try {
      await this.request<any>('POST', `/subscriptions/${encodeURIComponent(subscriptionId)}/manage`, { action: 'CANCEL' });
    } catch (err: any) {
      manageError = err?.message || 'Cashfree cancel request failed.';
    }

    // Always read the authoritative state back, even when the manage call errored: it may already be cancelled.
    try {
      const sub = await this.fetchSubscription(subscriptionId);
      const state = String(sub?.subscription_status || '').toUpperCase();
      if (isCashfreeCancelledState(state)) {
        return { confirmed: true, pending: false, state };
      }
      return {
        confirmed: false,
        pending: !manageError,
        state,
        error: manageError
      };
    } catch (err: any) {
      return {
        confirmed: false,
        pending: false,
        error: manageError || err?.message || 'Could not confirm the Cashfree subscription state.'
      };
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Webhook signature (raw body only; constant-time compare)
  // ---------------------------------------------------------------------------------------------
  verifyWebhookSignature(rawBody: string | Buffer | undefined | null, signature: unknown, timestamp: unknown): boolean {
    const cfg = this.getConfig();
    if (!cfg.configured || !cfg.secretKey) return false;
    if (rawBody == null || typeof signature !== 'string' || typeof timestamp !== 'string') return false;
    if (!signature || !timestamp) return false;
    const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
    const expected = crypto.createHmac('sha256', cfg.secretKey).update(timestamp + payload).digest('base64');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  // ---------------------------------------------------------------------------------------------
  // PaymentRouter-compatible surface
  // ---------------------------------------------------------------------------------------------
  async createOrder(params: CreateOrderParams): Promise<OrderResult> {
    const cfg = this.getConfig();
    if (!params.customer?.phone) {
      throw new CashfreeApiError('A valid customer phone number is required for Cashfree checkout.', {
        status: 400,
        code: 'phone_required'
      });
    }
    const orderId = params.orderId || `aps_ord_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const returnUrl = `${cfg.publicAppUrl}/?payment_return=cashfree&cf_order_id=${encodeURIComponent(orderId)}`;
    const order = await this.createPgOrder({
      orderId,
      amountRupees: params.amount,
      customer: params.customer,
      returnUrl,
      note: params.itemTitle
    });
    return {
      orderId: order.orderId,
      amount: order.amount,
      currency: order.currency || 'INR',
      provider: this.providerName,
      paymentToken: order.paymentSessionId,
      paymentSessionId: order.paymentSessionId,
      providerOrderId: order.cfOrderId,
      isMandate: false,
      mandateDetails: null,
      checkoutUrl: null
    };
  }

  /**
   * Verifies a one-time order against Cashfree server-to-server. Does NOT grant credits (creditsAdded is
   * always 0 here; the payment service grants credits exactly once after this succeeds).
   */
  async verifyPayment(
    params: VerifyPaymentParams & { expectedAmountRupees?: number },
    _expectedCredits?: number
  ): Promise<PaymentVerificationResult> {
    const fail = (error: string): PaymentVerificationResult => ({
      success: false,
      verified: false,
      creditsAdded: 0,
      orderId: params.orderId,
      provider: this.providerName,
      error
    });

    if (!this.isConfigured()) return fail('Cashfree is not configured on the server.');
    if (!params.orderId) return fail('Missing Cashfree order ID.');

    try {
      const order = await this.fetchOrder(params.orderId);
      if (String(order?.order_id) !== params.orderId) return fail('Cashfree order ID mismatch.');
      if (String(order?.order_status || '').toUpperCase() !== 'PAID') {
        return fail(`Cashfree order is not paid (status: ${order?.order_status || 'unknown'}).`);
      }
      if (String(order?.order_currency || '').toUpperCase() !== 'INR') return fail('Cashfree order currency is not INR.');
      const orderAmount = toNumber(order?.order_amount);
      if (typeof params.expectedAmountRupees === 'number' && orderAmount !== params.expectedAmountRupees) {
        return fail('Cashfree order amount does not match the expected amount.');
      }

      const payments = await this.fetchOrderPayments(params.orderId);
      const success = payments.find(
        (p) =>
          String(p?.payment_status || '').toUpperCase() === 'SUCCESS' &&
          String(p?.payment_currency || 'INR').toUpperCase() === 'INR' &&
          toNumber(p?.payment_amount) === orderAmount
      );
      if (!success) return fail('No successful Cashfree payment matches this order.');

      return {
        success: true,
        verified: true,
        creditsAdded: 0,
        orderId: params.orderId,
        provider: this.providerName,
        paymentId: String(success.cf_payment_id ?? ''),
        status: 'PAID',
        amount: orderAmount
      };
    } catch (err: any) {
      return fail(err?.message || 'Cashfree verification failed.');
    }
  }

  async cancelSubscription(params: { mandateId?: string; subscriptionId?: string } | any): Promise<{
    success: boolean;
    message: string;
    pending?: boolean;
    state?: string;
  }> {
    const id: string = params?.subscriptionId || params?.mandateId || '';
    const outcome = await this.cancelSubscriptionAtCashfree(id);
    if (outcome.confirmed) {
      return { success: true, message: 'Cashfree subscription cancellation confirmed.', state: outcome.state };
    }
    return {
      success: false,
      pending: outcome.pending,
      state: outcome.state,
      message: outcome.pending
        ? 'Cashfree accepted the cancel request but the subscription is not cancelled yet.'
        : outcome.error || 'Cashfree subscription cancellation could not be confirmed.'
    };
  }
}

export const cashfreeAdapter = new CashfreeAdapter();
