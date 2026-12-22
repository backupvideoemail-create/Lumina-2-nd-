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

export class PaymentRouter {
  private defaultProvider: 'cashfree' | 'razorpay' = 'razorpay';

  /**
   * Server-side, feature-gated provider selector for NEW checkouts.
   * Cashfree is active only when PAYMENT_PROVIDER=cashfree AND Cashfree credentials are configured on the server;
   * otherwise Razorpay stays active. The client can never choose the provider.
   * Stored records are ALWAYS handled by their own provider (never by this selector).
   */
  getActiveProviderName(env: Record<string, string | undefined> = process.env): PaymentProviderName {
    const requested = (env.PAYMENT_PROVIDER || '').trim().toLowerCase();
    if (requested === 'cashfree' && cashfreeAdapter.isConfigured()) return 'cashfree';
    return 'razorpay';
  }

  getAdapter(providerName?: string) {
    if (providerName === 'cashfree') {
      return cashfreeAdapter;
    }
    return razorpayAdapter;
  }

  async createOrder(params: CreateOrderParams, preferredProvider?: 'cashfree' | 'razorpay'): Promise<OrderResult> {
    const adapter = this.getAdapter(preferredProvider || this.defaultProvider);
    return await adapter.createOrder(params);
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
