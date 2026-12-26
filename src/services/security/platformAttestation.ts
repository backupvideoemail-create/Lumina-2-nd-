import type { Request } from 'express';
import { getApps } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';
import firebaseConfig from '../../../firebase-applet-config.json';
import type { CreditWallet, SpendableWalletChannel } from '../../types/index.ts';

export type PlatformAttestationSource =
  | 'firebase_app_check_play_integrity'
  | 'firebase_app_check_web'
  | 'test_override'
  | 'none';

export interface PlatformAttestationResult {
  verified: boolean;
  channel: SpendableWalletChannel | null;
  source: PlatformAttestationSource;
  appId?: string;
  code?: 'PLATFORM_ATTESTATION_REQUIRED' | 'PLATFORM_ATTESTATION_INVALID' | 'PLATFORM_APP_ID_UNRECOGNIZED' | 'PLAY_SPEND_DISABLED';
  reason: string;
}

type TestAttestationVerifier = (
  req: Request,
  userId?: string
) => Promise<PlatformAttestationResult> | PlatformAttestationResult;

let testAttestationVerifier: TestAttestationVerifier | null = null;
type TestAppCheckTokenVerifier = (token: string) => Promise<{ appId: string }>;
let testAppCheckTokenVerifier: TestAppCheckTokenVerifier | null = null;

/**
 * Isolated test hook only. Refuses to install when NODE_ENV === 'production'.
 */
export function __setPlatformAttestationVerifierForTest(verifier: TestAttestationVerifier | null): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SECURITY: Test attestation verifier cannot be installed in production.');
  }
  testAttestationVerifier = verifier;
}

/**
 * Isolated test hook replacing only the remote Firebase Admin verifyToken() call
 * so tests execute the REAL header extraction, appId allowlist lookup, PLAY/WEB derivation,
 * ALLOW_PLAY_CHANNEL_SPEND gate, and fail-closed error paths.
 */
export function __setAppCheckTokenVerifierForTest(verifier: TestAppCheckTokenVerifier | null): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SECURITY: Test App Check token verifier cannot be installed in production.');
  }
  testAppCheckTokenVerifier = verifier;
}

function parseAppIdList(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export function getAllowedWebAppIds(): Set<string> {
  const configured = parseAppIdList(process.env.FIREBASE_WEB_APP_IDS);
  const canonicalWebAppId = String((firebaseConfig as any)?.appId || '').trim();
  if (canonicalWebAppId) configured.add(canonicalWebAppId);
  return configured;
}

export function getAllowedAndroidAppIds(): Set<string> {
  return parseAppIdList(process.env.FIREBASE_ANDROID_APP_IDS);
}

export function isPlayChannelSpendEnabled(): boolean {
  return String(process.env.ALLOW_PLAY_CHANNEL_SPEND || '').trim().toLowerCase() === 'true';
}

/**
 * Server-authoritative platform attestation check.
 *
 * Security invariants:
 * - Reads ONLY the cryptographic `X-Firebase-AppCheck` token header.
 * - NEVER trusts `X-Platform`, `Origin`, `Referer`, `User-Agent`, or request body `channel`/`platform`.
 * - Derives `'PLAY'` vs `'WEB'` strictly from the verified Firebase App ID registered on the server.
 * - Fails closed when token is missing, invalid, expired, unrecognized, or App Check is unconfigured.
 * - Additionally blocks `'PLAY'` spending while `ALLOW_PLAY_CHANNEL_SPEND !== 'true'`
 *   (until Play Integrity App Check is enabled & verified live in Firebase Console).
 */
export async function resolveAuthorizedSpendChannel(
  req: Request,
  userId?: string
): Promise<PlatformAttestationResult> {
  let result: PlatformAttestationResult;

  if (testAttestationVerifier && process.env.NODE_ENV !== 'production') {
    result = await testAttestationVerifier(req, userId);
  } else {
    const rawHeader = req.headers['x-firebase-appcheck'];
    const token = Array.isArray(rawHeader) ? rawHeader[0]?.trim() : String(rawHeader || '').trim();

    if (!token) {
      return {
        verified: false,
        channel: null,
        source: 'none',
        code: 'PLATFORM_ATTESTATION_REQUIRED',
        reason:
          'Verified platform attestation (Firebase App Check) is required before reserving credits. Client-supplied platform headers are never trusted.'
      };
    }

    const useTestTokenVerifier = Boolean(testAppCheckTokenVerifier && process.env.NODE_ENV !== 'production');
    if (!useTestTokenVerifier && getApps().length === 0) {
      return {
        verified: false,
        channel: null,
        source: 'none',
        code: 'PLATFORM_ATTESTATION_INVALID',
        reason: 'Firebase Admin App Check verifier is unavailable on this server. Failing closed.'
      };
    }

    try {
      const verifiedToken = useTestTokenVerifier
        ? await testAppCheckTokenVerifier!(token)
        : await getAppCheck().verifyToken(token);
      const appId = String(verifiedToken?.appId || '').trim();
      const androidAppIds = getAllowedAndroidAppIds();
      const webAppIds = getAllowedWebAppIds();

      if (appId && androidAppIds.has(appId)) {
        result = {
          verified: true,
          channel: 'PLAY',
          source: 'firebase_app_check_play_integrity',
          appId,
          reason: 'Verified Android Play Integrity App Check token.'
        };
      } else if (appId && webAppIds.has(appId)) {
        result = {
          verified: true,
          channel: 'WEB',
          source: 'firebase_app_check_web',
          appId,
          reason: 'Verified Web Firebase App Check token.'
        };
      } else {
        return {
          verified: false,
          channel: null,
          source: 'none',
          appId: appId || undefined,
          code: 'PLATFORM_APP_ID_UNRECOGNIZED',
          reason: 'App Check token appId is not mapped to an authorized PLAY or WEB client.'
        };
      }
    } catch {
      return {
        verified: false,
        channel: null,
        source: 'none',
        code: 'PLATFORM_ATTESTATION_INVALID',
        reason: 'Platform attestation token verification failed. Failing closed.'
      };
    }
  }

  if (!result.verified || (result.channel !== 'PLAY' && result.channel !== 'WEB')) {
    return {
      verified: false,
      channel: null,
      source: result.source || 'none',
      code: result.code || 'PLATFORM_ATTESTATION_REQUIRED',
      reason: result.reason || 'Platform attestation could not establish a valid PLAY or WEB channel.'
    };
  }

  // Gate automatic PLAY spending until Owner completes live Play Integrity App Check verification
  if (result.channel === 'PLAY' && !isPlayChannelSpendEnabled()) {
    return {
      verified: false,
      channel: null,
      source: result.source,
      appId: result.appId,
      code: 'PLAY_SPEND_DISABLED',
      reason:
        'Google Play channel spending is currently locked until live Play Integrity App Check verification is enabled by the account owner.'
    };
  }

  return result;
}

/**
 * Returns the strictly channel-scoped spendable balance.
 * Never aggregates PLAY + WEB + LEGACY_UNASSIGNED + ADMIN_GRANT.
 */
export function getSpendableWalletBalance(
  wallet: Partial<CreditWallet> | null | undefined,
  channel: SpendableWalletChannel | null | undefined
): number {
  if (!wallet || (channel !== 'PLAY' && channel !== 'WEB')) return 0;
  if (channel === 'PLAY') return Math.max(0, Number(wallet.playBalance ?? 0));
  return Math.max(0, Number(wallet.webBalance ?? 0));
}

/**
 * Enriches an API wallet payload with explicit channel-scoped spendable balance metadata.
 */
export function attachChannelWalletView<T extends Partial<CreditWallet>>(
  wallet: T,
  activeChannel: SpendableWalletChannel | null
): T & { activeChannel: SpendableWalletChannel | null; spendableBalance: number } {
  return {
    ...wallet,
    activeChannel,
    spendableBalance: getSpendableWalletBalance(wallet, activeChannel)
  };
}
