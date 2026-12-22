/**
 * Cashfree.js v3 browser helper.
 *
 * SECURITY MODEL
 * - The browser only ever receives a short-lived `payment_session_id` / `subscription_session_id` from OUR server.
 *   The Cashfree Client ID / Client Secret never reach the frontend.
 * - Whatever Cashfree.js reports back (success / error / redirect) is treated as a HINT ONLY. The caller must always
 *   ask OUR server to verify (server-to-server against Cashfree) before telling the customer anything about credits.
 */

export type CashfreeMode = 'sandbox' | 'production';

export const CASHFREE_SDK_URL = 'https://sdk.cashfree.com/js/v3/cashfree.js';

interface CashfreeCheckoutResult {
  error?: { message?: string; code?: string } | string;
  redirect?: boolean;
  paymentDetails?: { paymentMessage?: string };
}

interface CashfreeInstance {
  checkout: (options: {
    paymentSessionId: string;
    redirectTarget?: '_self' | '_blank' | '_top' | '_modal' | HTMLElement;
    returnUrl?: string;
  }) => Promise<CashfreeCheckoutResult | undefined>;
  subscriptionsCheckout: (options: {
    subsSessionId: string;
    redirectTarget?: '_self' | '_blank' | '_top' | '_modal';
  }) => Promise<CashfreeCheckoutResult | undefined>;
}

declare global {
  interface Window {
    Cashfree?: (config: { mode: CashfreeMode }) => CashfreeInstance;
  }
}

/** Neutral, non-technical outcome. Never implies that credits were (or were not) granted. */
export interface CashfreeCheckoutOutcome {
  /** The customer was handed to a Cashfree-hosted page (full-page redirect) — verification happens on return. */
  redirected: boolean;
  /** Cashfree.js reported that the checkout was closed/declined/not completed. Hint only. */
  notCompleted: boolean;
  /** Optional customer-safe message from Cashfree.js. */
  message?: string;
}

let sdkLoadPromise: Promise<void> | null = null;

export function loadCashfreeSdk(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Cashfree checkout is only available in the browser.'));
  if (typeof window.Cashfree === 'function') return Promise.resolve();
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${CASHFREE_SDK_URL}"]`);
    const script = existing || document.createElement('script');
    const onLoad = () => {
      if (typeof window.Cashfree === 'function') resolve();
      else {
        sdkLoadPromise = null;
        reject(new Error('Payment checkout could not be loaded. Please check your network and retry.'));
      }
    };
    const onError = () => {
      sdkLoadPromise = null;
      reject(new Error('Payment checkout could not be loaded. Please check your network and retry.'));
    };
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (!existing) {
      script.src = CASHFREE_SDK_URL;
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return sdkLoadPromise;
}

const instances: Partial<Record<CashfreeMode, CashfreeInstance>> = {};

async function getCashfree(mode: CashfreeMode): Promise<CashfreeInstance> {
  await loadCashfreeSdk();
  if (!instances[mode]) {
    if (typeof window.Cashfree !== 'function') {
      throw new Error('Payment checkout is unavailable right now. Please retry.');
    }
    instances[mode] = window.Cashfree({ mode });
  }
  return instances[mode] as CashfreeInstance;
}

function toOutcome(result: CashfreeCheckoutResult | undefined): CashfreeCheckoutOutcome {
  if (!result) return { redirected: false, notCompleted: false };
  if (result.error) {
    const message = typeof result.error === 'string' ? result.error : result.error.message;
    return { redirected: false, notCompleted: true, message };
  }
  if (result.redirect) return { redirected: true, notCompleted: false };
  return { redirected: false, notCompleted: false, message: result.paymentDetails?.paymentMessage };
}

/** One-time order checkout (top-ups). Opens as an in-page modal so the customer never leaves the app. */
export async function openCashfreeOrderCheckout(params: {
  paymentSessionId: string;
  mode: CashfreeMode;
}): Promise<CashfreeCheckoutOutcome> {
  const cashfree = await getCashfree(params.mode);
  const result = await cashfree.checkout({
    paymentSessionId: params.paymentSessionId,
    redirectTarget: '_modal'
  });
  return toOutcome(result);
}

/**
 * UPI AutoPay / subscription mandate authorisation.
 * Uses a full-page redirect (`_self`) so UPI-app deep links and the return_url flow work on mobile browsers and the
 * Android TWA; the app verifies the subscription on return (`?payment_return=cashfree_sub&cf_subscription_id=...`).
 */
export async function openCashfreeSubscriptionCheckout(params: {
  subscriptionSessionId: string;
  mode: CashfreeMode;
}): Promise<CashfreeCheckoutOutcome> {
  const cashfree = await getCashfree(params.mode);
  const result = await cashfree.subscriptionsCheckout({
    subsSessionId: params.subscriptionSessionId,
    redirectTarget: '_self'
  });
  return toOutcome(result);
}

export interface CashfreeReturnParams {
  kind: 'order' | 'subscription';
  orderId?: string;
  subscriptionId?: string;
}

/** Reads (without trusting) the return markers our own return_url adds. Returns null when this is not a Cashfree return. */
export function readCashfreeReturnParams(search: string): CashfreeReturnParams | null {
  try {
    const params = new URLSearchParams(search);
    const marker = params.get('payment_return');
    if (marker === 'cashfree') {
      const orderId = params.get('cf_order_id') || '';
      return /^[A-Za-z0-9_-]{1,64}$/.test(orderId) ? { kind: 'order', orderId } : null;
    }
    if (marker === 'cashfree_sub') {
      const subscriptionId = params.get('cf_subscription_id') || '';
      return /^[A-Za-z0-9_-]{1,64}$/.test(subscriptionId) ? { kind: 'subscription', subscriptionId } : null;
    }
  } catch {
    // ignore malformed query strings
  }
  return null;
}

/** Removes only our own return markers from the address bar (keeps any other query params). */
export function clearCashfreeReturnParams(): void {
  try {
    const url = new URL(window.location.href);
    ['payment_return', 'cf_order_id', 'cf_subscription_id'].forEach((k) => url.searchParams.delete(k));
    window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // non-critical
  }
}
