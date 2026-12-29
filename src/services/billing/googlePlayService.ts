import crypto from 'crypto';

interface ServiceAccountConfig {
  client_email: string;
  private_key: string;
}

const DOUBLE_BONANZA_IDS = ['sub_double_bonanza_weekly', 'plan_intro_daily', 'sub_intro_daily'];

// Play/OAuth statuses worth asking again about: throttling and server-side failures.
const isRetryableStatus = (status: unknown) => status === 429 || (typeof status === 'number' && status >= 500);

export interface GooglePlayVerificationResult {
  verified: boolean;
  /** The check could not be completed (429, 5xx or network). It says nothing about the purchase. */
  retryable?: boolean;
  orderId?: string;
  purchaseState?: number;
  subscriptionState?: string | number;
  acknowledgementState?: number | string;
  consumptionState?: number;
  rawDetails?: any;
  error?: string;
  serverAcknowledged?: boolean;
  serverConsumed?: boolean;
  acknowledgementPending?: boolean;
  consumptionPending?: boolean;
  isIntroOffer?: boolean;
  basePlanId?: string;
  offerId?: string;
  expiryTime?: string;
  lineItems?: any[];
}

class GooglePlayService {
  private cachedToken: { token: string; expiresAt: number } | null = null;

  private getCredentials(): ServiceAccountConfig | null {
    const jsonStr = process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON;
    if (!jsonStr) return null;
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed.client_email && parsed.private_key) {
        return {
          client_email: parsed.client_email,
          private_key: parsed.private_key
        };
      }
    } catch {
      // JSON parse error
    }
    return null;
  }

  private async getAccessToken(creds: ServiceAccountConfig): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    if (this.cachedToken && this.cachedToken.expiresAt > now + 60) {
      return this.cachedToken.token;
    }

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now
    })).toString('base64url');

    const signature = crypto.createSign('RSA-SHA256')
      .update(`${header}.${claim}`)
      .sign(creds.private_key, 'base64url');

    const assertion = `${header}.${claim}.${signature}`;

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion
      })
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      throw Object.assign(new Error(`Failed to obtain Google Play OAuth token: ${tokenRes.status} ${errText}`), {
        status: tokenRes.status
      });
    }

    const data = await tokenRes.json();
    this.cachedToken = {
      token: data.access_token,
      expiresAt: now + (data.expires_in || 3600)
    };
    return data.access_token;
  }

  /**
   * Server-side acknowledgement of a subscription purchase.
   * Google Play will cancel and auto-refund unacknowledged subscriptions after 3 days.
   */
  async acknowledgeSubscription(packageName: string, subscriptionId: string, purchaseToken: string, accessToken: string): Promise<boolean> {
    try {
      const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/subscriptions/${subscriptionId}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ developerPayload: `ack_sub_${Date.now()}` })
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Server-side consumption of a one-time product (e.g. top-ups, intro pass).
   * Consuming allows the user to purchase the one-time item again and marks it consumed.
   */
  async consumeProduct(packageName: string, productId: string, purchaseToken: string, accessToken: string): Promise<boolean> {
    try {
      const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/products/${productId}/tokens/${encodeURIComponent(purchaseToken)}:consume`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`
        }
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Authoritatively verifies an in-app product or subscription purchase token
   * directly against the official Google Play Developer API (androidpublisher.googleapis.com).
   * Strictly enforces:
   * 1. Exact package name match (com.aiprimestudio.app)
   * 2. Active/Grace-Period status (rejects canceled, pending, on-hold, paused, or expired tokens)
   * 3. Fail-closed server-side acknowledgement of subscriptions and consumption of one-time items
   * 4. Safe failure on verification errors
   */
  async verifyPurchase(
    packageName: string,
    productId: string,
    purchaseToken: string,
    isSubscription: boolean
  ): Promise<GooglePlayVerificationResult> {
    if (packageName !== 'com.aiprimestudio.app') {
      return {
        verified: false,
        error: `Package name mismatch: expected com.aiprimestudio.app, received ${packageName || 'empty'}`
      };
    }

    const creds = this.getCredentials();
    if (!creds) {
      if (process.env.NODE_ENV === 'development' && process.env.BYPASS_PLAY_VERIFY === 'true') {
        return {
          verified: true,
          orderId: `dev_${Date.now()}`,
          purchaseState: 0,
          serverAcknowledged: isSubscription,
          serverConsumed: !isSubscription,
          error: 'DEVELOPMENT_MODE_BYPASS'
        };
      }
      return {
        verified: false,
        error: 'Backend missing GOOGLE_PLAY_SERVICE_ACCOUNT_JSON. Official Google Play API verification requires service account credentials with androidpublisher permission.'
      };
    }

    try {
      const accessToken = await this.getAccessToken(creds);

      if (isSubscription) {
        // 1. Try Subscriptions v2 API
        const urlV2 = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
        const resV2 = await fetch(urlV2, {
          headers: { Authorization: `Bearer ${accessToken}` }
        });

        if (resV2.ok) {
          const subData = await resV2.json();
          // subscriptionState: SUBSCRIPTION_STATE_ACTIVE (1) or SUBSCRIPTION_STATE_IN_GRACE_PERIOD (2)
          const state = subData.subscriptionState;
          const isActiveOrGrace =
            state === 'SUBSCRIPTION_STATE_ACTIVE' ||
            state === 1 ||
            state === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' ||
            state === 2;
          if (!isActiveOrGrace) {
            return {
              verified: false,
              orderId: subData.lineItems?.[0]?.latestSuccessfulOrderId || subData.latestOrderId,
              subscriptionState: state,
              rawDetails: subData,
              error: `Subscription is not active. State: ${state}`
            };
          }

          // The pricing phase comes only from Play's lineItems[].offerPhase (exactly one field is set).
          // Offer IDs, tags and durations persist across renewals and are never evidence of the phase.
          const phaseItem = subData.lineItems?.[0];
          const phases = Object.keys(phaseItem?.offerPhase || {});
          const phase = phases.length === 1 ? phases[0] : undefined;
          const cycleOrderId = String(phaseItem?.latestSuccessfulOrderId || subData.latestOrderId || '');
          // Order IDs: the first order has no suffix; renewals end in ..0, ..1, ..2
          const isRenewalCycle = /\.\.\d+$/.test(cycleOrderId);
          const isIntroOffer = phase === 'introductoryPrice' && !isRenewalCycle && cycleOrderId !== '';
          if (DOUBLE_BONANZA_IDS.includes(productId) && !isIntroOffer && phase !== 'basePrice') {
            // Fail closed before acknowledging: no credits, and Play refunds unacknowledged purchases.
            return {
              verified: false,
              orderId: cycleOrderId || undefined,
              subscriptionState: state,
              rawDetails: subData,
              error: 'Google Play pricing phase is missing or conflicting; no entitlement until it can be verified.'
            };
          }

          // Acknowledge subscription server-side if not already acknowledged
          const alreadyAcknowledged =
            subData.acknowledgementState === 1 ||
            subData.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
          let serverAck = alreadyAcknowledged;
          if (!alreadyAcknowledged) {
            serverAck = await this.acknowledgeSubscription(packageName, productId, purchaseToken, accessToken);
            if (!serverAck) {
              return {
                verified: false,
                orderId: subData.lineItems?.[0]?.latestSuccessfulOrderId || subData.latestOrderId,
                subscriptionState: state,
                acknowledgementState: subData.acknowledgementState,
                rawDetails: subData,
                serverAcknowledged: false,
                acknowledgementPending: true,
                error: 'Google Play subscription acknowledgement failed server-side. Retrying verification is required before granting entitlement.'
              };
            }
          }

          const lineItem = subData.lineItems?.[0];
          const offerDetails = lineItem?.offerDetails;
          const basePlanId = offerDetails?.basePlanId;
          const offerId = offerDetails?.offerId;
          const expiryTime = subData.expiryTime || lineItem?.expiryTime;

          return {
            verified: true,
            orderId: lineItem?.latestSuccessfulOrderId || subData.latestOrderId,
            subscriptionState: state,
            acknowledgementState: subData.acknowledgementState,
            rawDetails: subData,
            serverAcknowledged: serverAck,
            acknowledgementPending: false,
            isIntroOffer,
            basePlanId,
            offerId,
            expiryTime,
            lineItems: subData.lineItems
          };
        }

        // 2. Fallback to Subscriptions v1 API
        const v2Retryable = isRetryableStatus(resV2.status);
        const urlV1 = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/subscriptions/${productId}/tokens/${encodeURIComponent(purchaseToken)}`;
        const resV1 = await fetch(urlV1, {
          headers: { Authorization: `Bearer ${accessToken}` }
        });

        if (!resV1.ok) {
          const errText = await resV1.text();
          return {
            verified: false,
            retryable: v2Retryable || isRetryableStatus(resV1.status),
            error: `Google Play API subscription verification failed: HTTP ${resV1.status} - ${errText}`
          };
        }

        const dataV1 = await resV1.json();
        if (DOUBLE_BONANZA_IDS.includes(productId)) {
          return {
            verified: false,
            retryable: v2Retryable,
            rawDetails: dataV1,
            error: 'Google Play pricing phase is unavailable; no entitlement until it can be verified.'
          };
        }
        // paymentState: 0 = Payment pending, 1 = Payment received, 2 = Free trial
        const isValid = dataV1.paymentState === 1 || dataV1.paymentState === 2;
        if (!isValid) {
          return {
            verified: false,
            retryable: v2Retryable,
            rawDetails: dataV1,
            error: `Subscription paymentState is invalid: ${dataV1.paymentState}`
          };
        }

        let serverAck = dataV1.acknowledgementState === 1;
        if (!serverAck) {
          serverAck = await this.acknowledgeSubscription(packageName, productId, purchaseToken, accessToken);
          if (!serverAck) {
            return {
              verified: false,
              orderId: dataV1.orderId,
              acknowledgementState: dataV1.acknowledgementState,
              rawDetails: dataV1,
              serverAcknowledged: false,
              acknowledgementPending: true,
              error: 'Google Play subscription v1 acknowledgement failed server-side. Retrying verification is required before granting entitlement.'
            };
          }
        }

        return {
          verified: true,
          orderId: dataV1.orderId,
          acknowledgementState: dataV1.acknowledgementState,
          rawDetails: dataV1,
          serverAcknowledged: serverAck,
          acknowledgementPending: false
        };
      } else {
        // Standard In-App One-Time Product (e.g. topup_*)
        const urlProduct = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${packageName}/purchases/products/${productId}/tokens/${encodeURIComponent(purchaseToken)}`;
        const resProd = await fetch(urlProduct, {
          headers: { Authorization: `Bearer ${accessToken}` }
        });

        if (!resProd.ok) {
          const errText = await resProd.text();
          return {
            verified: false,
            error: `Google Play API product verification failed: HTTP ${resProd.status} - ${errText}`
          };
        }

        const prodData = await resProd.json();
        // purchaseState: 0 = Purchased, 1 = Canceled, 2 = Pending
        if (prodData.purchaseState !== 0) {
          return {
            verified: false,
            purchaseState: prodData.purchaseState,
            rawDetails: prodData,
            error: `Purchase state is not Purchased (state: ${prodData.purchaseState})`
          };
        }

        // Server-side consumption for consumable one-time products (top-ups)
        let serverConsumed = prodData.consumptionState === 1;
        if (prodData.consumptionState === 0) {
          serverConsumed = await this.consumeProduct(packageName, productId, purchaseToken, accessToken);
          if (!serverConsumed) {
            return {
              verified: false,
              orderId: prodData.orderId,
              purchaseState: prodData.purchaseState,
              acknowledgementState: prodData.acknowledgementState,
              consumptionState: prodData.consumptionState,
              rawDetails: prodData,
              serverConsumed: false,
              consumptionPending: true,
              error: 'Google Play consumable product consumption failed server-side. Retrying verification is required before granting credits.'
            };
          }
        }

        return {
          verified: true,
          orderId: prodData.orderId,
          purchaseState: prodData.purchaseState,
          acknowledgementState: prodData.acknowledgementState,
          consumptionState: prodData.consumptionState,
          rawDetails: prodData,
          serverConsumed,
          consumptionPending: false
        };
      }
    } catch (err: any) {
      // fetch throws TypeError/AbortError/TimeoutError on network failure; a truncated body throws SyntaxError.
      return {
        verified: false,
        retryable:
          isRetryableStatus(err?.status) || ['TypeError', 'AbortError', 'TimeoutError', 'SyntaxError'].includes(err?.name),
        error: `Network or crypto error verifying Google Play purchase: ${err.message}`
      };
    }
  }
}

export const googlePlayService = new GooglePlayService();
