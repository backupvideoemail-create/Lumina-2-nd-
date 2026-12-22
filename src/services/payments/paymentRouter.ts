import type {
  CreateOrderParams,
  OrderResult,
  VerifyPaymentParams,
  PaymentVerificationResult,
  CancelSubscriptionParams
} from '../types.ts';
import { cashfreeAdapter } from './cashfreeAdapter.ts';
import { razorpayAdapter } from './razorpayAdapter.ts';

export type PaymentProviderName = 'cashfree' | 'razorpay';
export type ActiveNewPaymentProvider = 'cashfree' | 'unavailable';

export class PaymentRouter {
  // Razorpay is permanently disabled for ALL new payments (Owner decision).
  private defaultProvider: 'cashfree' = 'cashfree';

  /**
   * Server-side, fail-closed provider selector for NEW checkouts.
   * Returns 'cashfree' ONLY when PAYMENT_PROVIDER=cashfree AND Cashfree credentials are configured on the server;
   * otherwise returns 'unavailable' (HTTP 503 at checkout). NEVER falls back to Razorpay.
   * Stored legacy records are ALWAYS handled by their own stored provider via verify/reconcile/cancel.
   */
  getActiveProviderName(env: Record<string, string | undefined> = process.env): ActiveNewPaymentProvider {
    const requested = (env.PAYMENT_PROVIDER || '').trim().toLowerCase();
    if (requested === 'cashfree' && cashfreeAdapter.isConfigured()) return 'cashfree';
    return 'unavailable';
  }

  getAdapter(providerName?: string) {
    if (providerName === 'cashfree') {
      return cashfreeAdapter;
    }
    return razorpayAdapter;
  }

  async createOrder(params: CreateOrderParams, preferredProvider?: 'cashfree' | 'razorpay'): Promise<OrderResult> {
    if (preferredProvider === 'razorpay') {
      throw new Error('Razorpay is permanently disabled for new payments. Use Cashfree.');
    }
    if (!cashfreeAdapter.isConfigured()) {
      throw new Error('Online payments are temporarily unavailable. Cashfree is not configured on the server.');
    }
    return await cashfreeAdapter.createOrder(params);
  }

  async verifyPayment(
    params: VerifyPaymentParams,
    expectedCredits: number,
    provider?: string
  ): Promise<PaymentVerificationResult> {
    if (provider === 'cashfree') {
      return await cashfreeAdapter.verifyPayment(params, expectedCredits);
    }
    return await razorpayAdapter.verifyPayment(params);
  }

  /**
   * Real provider-side cancellation, dispatched by the provider STORED on the subscription record.
   * Never reports success unless the provider confirmed it (no false-success path, no cross-provider routing).
   */
  async cancelSubscription(params: CancelSubscriptionParams): Promise<{ success: boolean; message: string; pending?: boolean }> {
    const provider = params.provider;
    const id = params.subscriptionId || params.mandateId || '';
    if (provider === 'cashfree') {
      return await cashfreeAdapter.cancelSubscription({ subscriptionId: id });
    }
    if (provider === 'razorpay') {
      const ok = await razorpayAdapter.cancelSubscription(id);
      return {
        success: ok,
        message: ok
          ? 'Razorpay subscription cancellation requested.'
          : 'Razorpay subscription cancellation could not be confirmed.'
      };
    }
    return {
      success: false,
      message: 'Unknown or missing payment provider; subscription was not cancelled.'
    };
  }
}

export const paymentRouter = new PaymentRouter();

export const paymentService = {
  createOrder: (params: CreateOrderParams, provider?: 'cashfree' | 'razorpay') =>
    paymentRouter.createOrder(params, provider),
  verifyPayment: (params: VerifyPaymentParams, expectedCredits: number, provider?: string) =>
    paymentRouter.verifyPayment(params, expectedCredits, provider)
};

export const subscriptionService = {
  cancelSubscription: (params: CancelSubscriptionParams) =>
    paymentRouter.cancelSubscription(params)
};
