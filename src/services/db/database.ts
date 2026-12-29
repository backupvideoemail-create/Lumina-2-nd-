/**
 * Production-Grade Database & State Layer with Firestore Integration and Local Write-Through.
 * 
 * Manages:
 * - Real Users & Authentication Identities (with user isolation)
 * - Authoritative Wallets & Immutable Credit Ledger
 * - Real Generation Records & Asynchronous Job Pipeline
 * - Real Payment Records & Subscriptions Lifecycle
 * - Runtime Dynamic Template Catalog
 * - Webhook Idempotency Store
 * 
 * Clean Slate: Zero pre-seeded fake accounts or fake generations.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type {
  Template,
  TemplateCategory,
  TemplateExecutionRecipe,
  UserProfile,
  CreditWallet,
  CreditGrant,
  CreditTransaction,
  TransactionType,
  WalletChannel,
  ChannelCreditAllocation,
  Generation,
  UserSubscription,
  PaymentRecord,
  IntroOfferState,
  PendingIntroPaymentSummary,
  FaceSwapScene,
  OwnerOmniTestRecord,
  CustomerFeedback,
  CustomerFeedbackType,
  FaceSwapTutorialVideoConfig,
  TutorialPlacementId,
  TutorialVideoItem,
  TutorialsByPlacement,
  TutorialPlacementGuide,
  TutorialGuidesByPlacement,
  AiAvatarProfile,
  AiAvatarConsentRecord,
  AiAvatarAudioRightsConsent,
  AiAvatarIdempotencyLock,
  AiAvatarAttemptPhase,
  AiAvatarRefundIntentKind,
  AiAvatarAdminRiskRefundAudit,
  AccountDeletionRecord,
  AccountDeletionCascadeResult,
  AccountDeletionStatus,
  AiAvatarConsentStatus,
  AvatarHeadSwapGateConfig,
  AvatarLookMetadata,
  AvatarLookCategory,
  ContentReport,
  ContentReportStatus
} from '../../types/index.ts';
import { AVATAR_LOOK_CATEGORIES } from '../../types/index.ts';
import { canTransitionReportStatus, normalizeReportStatus } from '../../utils/contentGuard.ts';
import { decodeCursor, encodeCursor, pageDescending, type KeysetCursor } from '../http/cursor.ts';
import { initializeApp as initAdminApp, cert } from 'firebase-admin/app';
import { getFirestore as getAdminFirestore, FieldValue, FieldPath, Timestamp } from 'firebase-admin/firestore';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../../firebase-applet-config.json';
import { SEED_TEMPLATES } from '../../data/templatesData.ts';
import { HOME_HERO_BANNERS, HomeBannerItem } from '../../config/homeBannersConfig.ts';
import { SEED_FACE_SWAP_SCENES } from '../../data/faceSwapData.ts';
import { DEFAULT_CATEGORY_PROMPTS } from '../../config/categoryPromptsConfig.ts';
import { AUTHORIZED_ADMIN_EMAILS, isAuthorizedAdminEmail } from '../../config/adminConfig.ts';
import { isSubscriptionEntitled } from '../../utils/subscriptionEntitlement.ts';
import {
  getFaceSwapSceneCategories,
  mergeFaceSwapCategoryOrder,
  normalizeFaceSwapCategoriesList
} from '../../utils/templateCatalogFilter.ts';

// Authoritative Firebase Admin instances for server persistence & cryptographic auth
let adminFirestoreDb: any = null;
let adminAuthInstance: any = null;
let adminAppInstance: any = null;
export { adminFirestoreDb, adminAuthInstance, isSubscriptionEntitled };
/** Firebase Admin app (null in isolated tests / blocked config). Used for FCM push delivery. */
export function getFirebaseAdminApp(): any {
  return adminAppInstance;
}

export const isIsolatedTestEnv = process.env.IS_ISOLATED_TEST === 'true' || process.env.NODE_ENV === 'test';

/* Window 1 (PR #7) avatar coordinator constants */
export const AVATAR_DISPATCH_DEADLINE_MS = 15_000;
export const AVATAR_PROVIDER_TIMEOUT_MS = 60_000;
export const AVATAR_QUIET_MARGIN_MS = 120_000;
export const AVATAR_MAX_LEASE_TOTAL_MS = 5 * 60_000;
export const AVATAR_AMBIGUOUS_HOLD_MIN_MS = 24 * 60 * 60_000;
let avatarTestClockOffsetMs = 0;
export function __setAvatarTestClockOffsetMs(ms: number) {
  if (isIsolatedTestEnv) avatarTestClockOffsetMs = ms;
}
export function getAvatarLeaseSkewMs(): number {
  const v = Number(process.env.AVATAR_LEASE_SKEW_MS);
  return Number.isFinite(v) && v >= 0 ? v : isIsolatedTestEnv ? 5 : 5_000;
}
export function getAvatarPreDispatchGraceMs(): number {
  const v = Number(process.env.AVATAR_PRE_DISPATCH_GRACE_MS);
  const raw = Number.isFinite(v) && v > 0 ? v : 600_000;
  return Math.max(raw, isIsolatedTestEnv ? 1 : 300_000);
}
export function getAvatarAmbiguousHoldMs(): number {
  const v = Number(process.env.AVATAR_AMBIGUOUS_HOLD_MS);
  const raw = Number.isFinite(v) && v > 0 ? v : AVATAR_AMBIGUOUS_HOLD_MIN_MS;
  return Math.max(raw, AVATAR_AMBIGUOUS_HOLD_MIN_MS);
}
export function computeAvatarDispatchQuietUntilMs(lock: { dispatchAuthorizedAt?: string }): number {
  const t = Date.parse(lock.dispatchAuthorizedAt || '');
  return t + AVATAR_DISPATCH_DEADLINE_MS + AVATAR_PROVIDER_TIMEOUT_MS + AVATAR_QUIET_MARGIN_MS;
}


export const CANONICAL_PROJECT_ID = 'ai-prime-studio';
export const CANONICAL_PROJECT_NUMBER = '855598524398';
export const CANONICAL_PROJECT_NAME = 'AI Prime Studio';
export const CANONICAL_DATABASE_ID = '(default)';

const isSeedRealVideoRef = (url?: string): boolean => {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:video/')) return true;
  const base = trimmed.split('?')[0].split('#')[0].toLowerCase();
  return (
    base.endsWith('.mp4') ||
    base.endsWith('.mov') ||
    base.endsWith('.webm') ||
    base.endsWith('.m4v') ||
    base.startsWith('/api/media/vid_')
  );
};

const applySeedFaceSwapScene = (s: FaceSwapScene): FaceSwapScene => {
  const hasRealVideo = isSeedRealVideoRef(s.sourceVideoPreview);
  return {
    ...s,
    isActive: hasRealVideo,
    status: hasRealVideo ? 'published' : 'draft'
  };
};

export class AuthoritativeDatabaseError extends Error {
  public readonly code = 'AUTHORITATIVE_DB_UNAVAILABLE';
  public readonly statusCode = 503;
  public readonly retryable = true;

  constructor(message = 'Authoritative Firestore database is unavailable for billing and entitlement verification.') {
    super(message);
    this.name = 'AuthoritativeDatabaseError';
  }
}

export interface BackgroundFirestoreFailureEvent {
  operation: string;
  message: string;
  isNoAdcFound: boolean;
  critical: boolean;
}

let backgroundFirestoreFailureHook: ((event: BackgroundFirestoreFailureEvent) => void) | null = null;
const recentBackgroundFailureTimes = new Map<string, number>();

export function configureDatabaseMonitoring(
  hook: ((event: BackgroundFirestoreFailureEvent) => void) | null
): void {
  backgroundFirestoreFailureHook = hook;
}

export function isNoAdcErrorMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    msg.includes('NO_ADC_FOUND') ||
    lower.includes('could not load the default credentials') ||
    lower.includes('application default credentials') ||
    lower.includes('metadata lookup failed') ||
    lower.includes('could not refresh access token')
  );
}

export function sanitizeFirestoreErrorString(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown Firestore error');
  return raw
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED_TOKEN]')
    .replace(/(rzp_(?:live|test)_[A-Za-z0-9]+|AIza[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,})/g, '[REDACTED_SECRET]')
    .slice(0, 240);
}

export interface DatabaseGuardState {
  expectedProjectId: string;
  expectedDatabaseId: string;
  projectName: string;
  projectNumber: string;
  configuredProjectId: string;
  configuredDatabaseId: string;
  envDatabaseOverride: string | null;
  envOverrideStatus: 'NONE' | 'MATCH_DEFAULT' | 'CRITICAL_BLOCKED';
  configStatus: 'LOCKED_DEFAULT' | 'CRITICAL_BLOCKED';
  blocked: boolean;
  blockedReason: string | null;
  effectiveDatabaseId: string;
  connectionSource: 'isolated_test' | 'service_account' | 'adc' | 'blocked' | 'disconnected';
  runtimeServiceAccountEmail: string | null;
  cloudRunRegion: string | null;
  serviceAccountKeyPresent: boolean;
  serviceAccountProjectMatch: 'NOT_SET' | 'MATCH' | 'MISMATCH' | 'UNPARSEABLE';
  adminAuthInitialized: boolean;
  lastFirestoreError: string | null;
}

export function evaluateDatabaseLock(params: {
  configuredProjectId?: string | null;
  configuredDatabaseId?: string | null;
  envDatabaseOverride?: string | null;
  isIsolatedTest?: boolean;
}): {
  blocked: boolean;
  envOverrideStatus: 'NONE' | 'MATCH_DEFAULT' | 'CRITICAL_BLOCKED';
  configStatus: 'LOCKED_DEFAULT' | 'CRITICAL_BLOCKED';
  reason: string | null;
} {
  const cfgProject = (params.configuredProjectId || '').trim();
  const cfgDb = (params.configuredDatabaseId || CANONICAL_DATABASE_ID).trim() || CANONICAL_DATABASE_ID;
  const envDb = (params.envDatabaseOverride || '').trim();

  const envOverrideStatus: 'NONE' | 'MATCH_DEFAULT' | 'CRITICAL_BLOCKED' =
    !envDb
      ? 'NONE'
      : envDb === CANONICAL_DATABASE_ID
      ? 'MATCH_DEFAULT'
      : 'CRITICAL_BLOCKED';

  const configStatus: 'LOCKED_DEFAULT' | 'CRITICAL_BLOCKED' =
    cfgProject === CANONICAL_PROJECT_ID && cfgDb === CANONICAL_DATABASE_ID
      ? 'LOCKED_DEFAULT'
      : 'CRITICAL_BLOCKED';

  if (envOverrideStatus === 'CRITICAL_BLOCKED') {
    return {
      blocked: true,
      envOverrideStatus,
      configStatus,
      reason: `CRITICAL_BLOCKED: FIRESTORE_DATABASE_ID override '${envDb}' is invalid; must be '${CANONICAL_DATABASE_ID}' or unset. Silent fallback to any other database is blocked.`
    };
  }
  if (configStatus === 'CRITICAL_BLOCKED') {
    return {
      blocked: true,
      envOverrideStatus,
      configStatus,
      reason: `CRITICAL_BLOCKED: Firebase target '${cfgProject || 'UNSET'}/${cfgDb}' mismatches canonical '${CANONICAL_PROJECT_ID}/${CANONICAL_DATABASE_ID}'. Silent fallback is blocked.`
    };
  }

  return {
    blocked: false,
    envOverrideStatus,
    configStatus,
    reason: null
  };
}

const initialLockCheck = evaluateDatabaseLock({
  configuredProjectId: (firebaseConfig as any).projectId,
  configuredDatabaseId: (firebaseConfig as any).firestoreDatabaseId,
  envDatabaseOverride: process.env.FIRESTORE_DATABASE_ID,
  isIsolatedTest: isIsolatedTestEnv
});

const runtimeDbGuardState: DatabaseGuardState = {
  expectedProjectId: CANONICAL_PROJECT_ID,
  expectedDatabaseId: CANONICAL_DATABASE_ID,
  projectName: CANONICAL_PROJECT_NAME,
  projectNumber: CANONICAL_PROJECT_NUMBER,
  configuredProjectId: ((firebaseConfig as any).projectId || '').trim() || 'UNSET',
  configuredDatabaseId: ((firebaseConfig as any).firestoreDatabaseId || CANONICAL_DATABASE_ID).trim(),
  envDatabaseOverride: process.env.FIRESTORE_DATABASE_ID?.trim() || null,
  envOverrideStatus: initialLockCheck.envOverrideStatus,
  configStatus: initialLockCheck.configStatus,
  blocked: !isIsolatedTestEnv && initialLockCheck.blocked,
  blockedReason: !isIsolatedTestEnv ? initialLockCheck.reason : null,
  effectiveDatabaseId: isIsolatedTestEnv
    ? 'IN_MEMORY_TEST'
    : initialLockCheck.blocked
    ? 'BLOCKED_INVALID_OVERRIDE'
    : 'DISCONNECTED',
  connectionSource: isIsolatedTestEnv ? 'isolated_test' : initialLockCheck.blocked ? 'blocked' : 'disconnected',
  runtimeServiceAccountEmail: null,
  cloudRunRegion:
    process.env.CLOUD_RUN_REGION?.trim() ||
    process.env.GOOGLE_CLOUD_REGION?.trim() ||
    process.env.FUNCTION_REGION?.trim() ||
    null,
  serviceAccountKeyPresent: Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_KEY?.trim()),
  serviceAccountProjectMatch: 'NOT_SET',
  adminAuthInitialized: false,
  lastFirestoreError: null
};

export function enforceRuntimeDatabaseLock(): DatabaseGuardState {
  const currentCheck = evaluateDatabaseLock({
    configuredProjectId: (firebaseConfig as any).projectId,
    configuredDatabaseId: (firebaseConfig as any).firestoreDatabaseId,
    envDatabaseOverride: process.env.FIRESTORE_DATABASE_ID,
    isIsolatedTest: isIsolatedTestEnv
  });
  runtimeDbGuardState.envDatabaseOverride = process.env.FIRESTORE_DATABASE_ID?.trim() || null;
  runtimeDbGuardState.envOverrideStatus = currentCheck.envOverrideStatus;
  runtimeDbGuardState.configStatus = currentCheck.configStatus;
  if (!isIsolatedTestEnv && currentCheck.blocked) {
    adminFirestoreDb = null;
    runtimeDbGuardState.blocked = true;
    runtimeDbGuardState.blockedReason = currentCheck.reason;
    runtimeDbGuardState.effectiveDatabaseId = 'BLOCKED_INVALID_OVERRIDE';
    runtimeDbGuardState.connectionSource = 'blocked';
    console.error(`[Database CRITICAL BLOCKED] ${currentCheck.reason}`);
  }
  return {
    ...runtimeDbGuardState,
    adminAuthInitialized: Boolean(adminAuthInstance)
  };
}

export function getDatabaseGuardState(): DatabaseGuardState {
  return enforceRuntimeDatabaseLock();
}

const FIRESTORE_MAX_STRING_BYTES = 1_048_487;
const FIRESTORE_SAFE_STRING_BYTES = 900_000;

function isPlainObjectStrict(val: unknown): val is Record<string, any> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

/**
 * Validates that an object strictly satisfies Google Cloud Firestore entity constraints
 * so isolated InMemoryFirestoreMock tests catch real gRPC INVALID_ARGUMENT failures.
 */
export function assertValidFirestoreEntity(doc: Record<string, any>): void {
  if (!isPlainObjectStrict(doc)) {
    throw new Error('INVALID_ARGUMENT: Firestore document root must be a plain object.');
  }

  const walk = (val: unknown, topField: string, pathStr: string, inArray: boolean, depth: number): void => {
    if (depth > 18) {
      throw new Error(`3 INVALID_ARGUMENT: Property ${topField} contains an invalid nested entity (exceeds Firestore depth limit at ${pathStr}).`);
    }
    if (val === undefined) {
      throw new Error(`3 INVALID_ARGUMENT: Property ${topField} contains an invalid nested entity (undefined at ${pathStr}).`);
    }
    if (val === null || typeof val === 'boolean') return;
    if (typeof val === 'number') {
      if (!Number.isFinite(val)) {
        throw new Error(`3 INVALID_ARGUMENT: Property ${topField} contains an invalid nested entity (non-finite number at ${pathStr}).`);
      }
      return;
    }
    if (typeof val === 'string') {
      const byteLen = Buffer.byteLength(val, 'utf8');
      if (byteLen > FIRESTORE_MAX_STRING_BYTES) {
        throw new Error(`3 INVALID_ARGUMENT: Property ${topField} contains an invalid nested entity (string at ${pathStr} is ${byteLen} bytes > ${FIRESTORE_MAX_STRING_BYTES}).`);
      }
      return;
    }
    if (Array.isArray(val)) {
      if (inArray) {
        throw new Error(`3 INVALID_ARGUMENT: Property ${topField} contains an invalid nested entity (nested array at ${pathStr}).`);
      }
      for (let i = 0; i < val.length; i++) {
        walk(val[i], topField, `${pathStr}[${i}]`, true, depth + 1);
      }
      return;
    }
    if (isPlainObjectStrict(val)) {
      for (const k of Object.keys(val)) {
        if (!k || /^__.*__$/.test(k)) {
          throw new Error(`3 INVALID_ARGUMENT: Property ${topField} contains an invalid nested entity (invalid map key "${k}" at ${pathStr}).`);
        }
        walk(val[k], topField, pathStr ? `${pathStr}.${k}` : k, false, depth + 1);
      }
      return;
    }
    throw new Error(`3 INVALID_ARGUMENT: Property ${topField} contains an invalid nested entity (unsupported prototype/type at ${pathStr}).`);
  };

  for (const key of Object.keys(doc)) {
    if (!key || /^__.*__$/.test(key)) {
      throw new Error(`3 INVALID_ARGUMENT: Invalid root document property "${key}".`);
    }
    if (doc[key] !== undefined) {
      walk(doc[key], key, key, false, 1);
    }
  }
}

/**
 * Recursively normalizes arbitrary JS/JSON input into clean plain-object Firestore entities.
 * Never JSON-stringifies nested maps like `recipe`. Strips undefined, NaN/Infinity,
 * non-plain prototypes, empty/reserved map keys, nested arrays, and oversized/data: strings when configured.
 */
export function normalizePlainFirestoreValue(
  val: unknown,
  options: { stripDataUrls?: boolean; maxStringBytes?: number; depth?: number; inArray?: boolean } = {}
): any {
  const depth = options.depth ?? 0;
  const maxBytes = options.maxStringBytes ?? FIRESTORE_SAFE_STRING_BYTES;
  if (depth > 16) return undefined;
  if (val === undefined || typeof val === 'function' || typeof val === 'symbol') return undefined;
  if (val === null || typeof val === 'boolean') return val;
  if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
  if (typeof val === 'bigint') return val.toString();
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? undefined : val.toISOString();

  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (options.stripDataUrls && trimmed.startsWith('data:')) {
      return undefined;
    }
    if (Buffer.byteLength(val, 'utf8') > maxBytes) {
      return undefined;
    }
    return val;
  }

  if (val instanceof Set) {
    val = Array.from(val.values());
  }

  if (Array.isArray(val)) {
    const out: any[] = [];
    for (const item of val) {
      if (Array.isArray(item)) {
        // Firestore forbids nested arrays (Array<Array>); flatten safely
        const flattened = normalizePlainFirestoreValue(item, { ...options, depth: depth + 1, inArray: false });
        if (Array.isArray(flattened)) {
          for (const sub of flattened) {
            if (sub !== undefined && !Array.isArray(sub)) out.push(sub);
          }
        }
      } else {
        const norm = normalizePlainFirestoreValue(item, { ...options, depth: depth + 1, inArray: true });
        if (norm !== undefined) out.push(norm);
      }
    }
    return out;
  }

  if (val instanceof Map) {
    const plain: Record<string, any> = {};
    for (const [k, v] of val.entries()) {
      if (typeof k !== 'string' || !k || /^__.*__$/.test(k)) continue;
      const norm = normalizePlainFirestoreValue(v, { ...options, depth: depth + 1, inArray: false });
      if (norm !== undefined) plain[k] = norm;
    }
    return plain;
  }

  if (typeof val === 'object') {
    // Convert plain objects or shallow-copy non-plain object wrappers safely; skip binary/DOM objects
    if (
      val instanceof Buffer ||
      val instanceof Uint8Array ||
      val instanceof RegExp ||
      val instanceof Error ||
      (typeof (val as any).arrayBuffer === 'function' && typeof (val as any).size === 'number')
    ) {
      return undefined;
    }
    const obj = val as Record<string, any>;
    const out: Record<string, any> = {};
    for (const key of Object.keys(obj)) {
      if (!key || /^__.*__$/.test(key)) continue;
      const norm = normalizePlainFirestoreValue(obj[key], { ...options, depth: depth + 1, inArray: false });
      if (norm !== undefined) {
        out[key] = norm;
      }
    }
    return out;
  }

  return undefined;
}

export function normalizeTemplateRecipeForFirestore(
  rawRecipe: any,
  fallback?: Partial<Template>
): TemplateExecutionRecipe | undefined {
  if (!rawRecipe || typeof rawRecipe !== 'object' || Array.isArray(rawRecipe)) {
    return undefined;
  }

  const normalized = normalizePlainFirestoreValue(rawRecipe, {
    stripDataUrls: true,
    maxStringBytes: FIRESTORE_SAFE_STRING_BYTES
  }) as Record<string, any> | undefined;

  if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
    return undefined;
  }

  // Ensure referenceAssets is always a flat string[] of valid URLs/paths
  if (normalized.referenceAssets !== undefined) {
    if (Array.isArray(normalized.referenceAssets)) {
      const cleanRefs = normalized.referenceAssets
        .map((a: unknown) => (typeof a === 'string' ? a.trim() : ''))
        .filter((a: string) => Boolean(a) && !a.startsWith('data:'));
      if (cleanRefs.length > 0) {
        normalized.referenceAssets = Array.from(new Set(cleanRefs));
      } else {
        delete normalized.referenceAssets;
      }
    } else if (typeof normalized.referenceAssets === 'string' && normalized.referenceAssets.trim()) {
      const single = normalized.referenceAssets.trim();
      if (!single.startsWith('data:')) {
        normalized.referenceAssets = [single];
      } else {
        delete normalized.referenceAssets;
      }
    } else {
      delete normalized.referenceAssets;
    }
  }

  // Ensure requiredInputs inside recipe is a clean flat array of TemplateInputDef plain objects
  if (normalized.requiredInputs !== undefined) {
    if (Array.isArray(normalized.requiredInputs)) {
      const cleanSlots = normalized.requiredInputs
        .filter((slot: any) => slot && typeof slot === 'object' && !Array.isArray(slot))
        .map((slot: any, idx: number) => {
          const cleanSlot: Record<string, any> = {
            id: typeof slot.id === 'string' && slot.id.trim() ? slot.id.trim() : `slot_${idx + 1}`,
            label: typeof slot.label === 'string' && slot.label.trim() ? slot.label.trim() : 'Upload Media',
            type: slot.type === 'video' ? 'video' : 'image'
          };
          if (typeof slot.role === 'string' && slot.role.trim()) cleanSlot.role = slot.role.trim();
          if (typeof slot.description === 'string' && slot.description.trim()) cleanSlot.description = slot.description.trim();
          if (typeof slot.isRequired === 'boolean') cleanSlot.isRequired = slot.isRequired;
          if (typeof slot.slotId === 'string' && slot.slotId.trim()) cleanSlot.slotId = slot.slotId.trim();
          return cleanSlot;
        });
      if (cleanSlots.length > 0) {
        normalized.requiredInputs = cleanSlots;
      } else {
        delete normalized.requiredInputs;
      }
    } else {
      delete normalized.requiredInputs;
    }
  }

  // Re-attach safe non-data URLs from fallback template fields if stripped or missing
  const safeString = (v: unknown): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const t = v.trim();
    if (!t || t.startsWith('data:') || Buffer.byteLength(t, 'utf8') > FIRESTORE_SAFE_STRING_BYTES) return undefined;
    return t;
  };

  if (fallback) {
    if (!normalized.sampleFaceThumbnail) {
      const sf = safeString(fallback.sampleFaceThumbnail);
      if (sf) normalized.sampleFaceThumbnail = sf;
    }
    if (!normalized.sampleBefore) {
      const sb = safeString(fallback.sampleBefore);
      if (sb) normalized.sampleBefore = sb;
    }
    if (!normalized.sampleResult) {
      const sr = safeString(fallback.sampleResult);
      if (sr) normalized.sampleResult = sr;
    }
    if (!normalized.sampleAfter) {
      const sa = safeString(fallback.sampleAfter || fallback.sampleResult);
      if (sa) normalized.sampleAfter = sa;
    }
    if (!normalized.drivingVideoUrl) {
      const dv = safeString(fallback.drivingVideoUrl);
      if (dv) normalized.drivingVideoUrl = dv;
    }
    if (!normalized.referenceImageUrl) {
      const ri = safeString(fallback.referenceImageUrl);
      if (ri) normalized.referenceImageUrl = ri;
    }
  }

  return normalized as TemplateExecutionRecipe;
}

export function normalizeTemplateForFirestore(tpl: Template): Template {
  const { recipe: rawRecipe, ...rest } = tpl as any;
  const cleanTop = normalizePlainFirestoreValue(rest, {
    stripDataUrls: false,
    maxStringBytes: FIRESTORE_SAFE_STRING_BYTES
  }) as Record<string, any>;

  if (Array.isArray(cleanTop.requiredInputs)) {
    cleanTop.requiredInputs = cleanTop.requiredInputs
      .filter((slot: any) => slot && typeof slot === 'object' && !Array.isArray(slot))
      .map((slot: any, idx: number) => {
        const cleanSlot: Record<string, any> = {
          id: typeof slot.id === 'string' && slot.id.trim() ? slot.id.trim() : `slot_${idx + 1}`,
          label: typeof slot.label === 'string' && slot.label.trim() ? slot.label.trim() : 'Upload Media',
          type: slot.type === 'video' ? 'video' : 'image'
        };
        if (typeof slot.role === 'string' && slot.role.trim()) cleanSlot.role = slot.role.trim();
        if (typeof slot.description === 'string' && slot.description.trim()) cleanSlot.description = slot.description.trim();
        if (typeof slot.isRequired === 'boolean') cleanSlot.isRequired = slot.isRequired;
        if (typeof slot.slotId === 'string' && slot.slotId.trim()) cleanSlot.slotId = slot.slotId.trim();
        return cleanSlot;
      });
  }

  if (Array.isArray(cleanTop.customerCustomizationOptions)) {
    cleanTop.customerCustomizationOptions = cleanTop.customerCustomizationOptions
      .filter((opt: any) => opt && typeof opt === 'object' && !Array.isArray(opt))
      .slice(0, 5)
      .map((opt: any, idx: number) => {
        const cleanOpt: Record<string, any> = {
          id: typeof opt.id === 'string' && opt.id.trim() ? opt.id.trim().slice(0, 40) : `opt_${idx + 1}`,
          labelHi: typeof opt.labelHi === 'string' ? opt.labelHi.trim().slice(0, 48) : '',
          labelEn: typeof opt.labelEn === 'string' ? opt.labelEn.trim().slice(0, 48) : '',
          promptDirectiveEn: typeof opt.promptDirectiveEn === 'string' ? opt.promptDirectiveEn.trim().slice(0, 160) : '',
          capability: typeof opt.capability === 'string' && opt.capability.trim() ? opt.capability.trim() : 'visual_edit',
          enabled: opt.enabled !== false
        };
        if (typeof opt.conflictGroup === 'string' && opt.conflictGroup.trim()) {
          cleanOpt.conflictGroup = opt.conflictGroup.trim().slice(0, 40);
        }
        return cleanOpt;
      });
  }

  if (cleanTop.avatarLook && typeof cleanTop.avatarLook === 'object' && !Array.isArray(cleanTop.avatarLook)) {
    const rawLook = cleanTop.avatarLook as Record<string, any>;
    const validCat = AVATAR_LOOK_CATEGORIES.includes(rawLook.category as AvatarLookCategory)
      ? (rawLook.category as AvatarLookCategory)
      : AVATAR_LOOK_CATEGORIES[0];
    const cleanLook: AvatarLookMetadata = {
      enabled: Boolean(rawLook.enabled),
      category: validCat,
      pose: rawLook.pose === 'sitting' ? 'sitting' : 'standing',
      singlePersonVerified: rawLook.singlePersonVerified === true
    };
    if (typeof rawLook.bodyBuild === 'string' && ['slim', 'average', 'athletic_broad', 'fuller'].includes(rawLook.bodyBuild)) {
      cleanLook.bodyBuild = rawLook.bodyBuild as AvatarLookMetadata['bodyBuild'];
    }
    if (typeof rawLook.headAngle === 'string' && rawLook.headAngle.trim()) {
      cleanLook.headAngle = rawLook.headAngle.trim().slice(0, 80);
    }
    if (typeof rawLook.backgroundSummary === 'string' && rawLook.backgroundSummary.trim()) {
      cleanLook.backgroundSummary = rawLook.backgroundSummary.trim().slice(0, 120);
    }
    if (typeof rawLook.outfitSummary === 'string' && rawLook.outfitSummary.trim()) {
      cleanLook.outfitSummary = rawLook.outfitSummary.trim().slice(0, 120);
    }
    if (typeof rawLook.framingNote === 'string' && rawLook.framingNote.trim()) {
      cleanLook.framingNote = rawLook.framingNote.trim().slice(0, 160);
    }
    cleanTop.avatarLook = cleanLook;
  }

  const normalizedRecipe = normalizeTemplateRecipeForFirestore(rawRecipe, cleanTop as Template);
  if (normalizedRecipe) {
    cleanTop.recipe = normalizedRecipe;
  }

  return cleanTop as Template;
}

export async function refreshRuntimeGcpMetadata(): Promise<void> {
  if (isIsolatedTestEnv) return;
  const fetchMeta = async (metaPath: string): Promise<string | null> => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 900);
      const resp = await fetch(`http://metadata.google.internal/computeMetadata/v1/${metaPath}`, {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: controller.signal
      });
      clearTimeout(timer);
      if (resp.ok) {
        const txt = (await resp.text()).trim();
        return txt || null;
      }
    } catch {}
    return null;
  };

  if (!runtimeDbGuardState.runtimeServiceAccountEmail) {
    const saEmail = await fetchMeta('instance/service-accounts/default/email');
    if (saEmail) runtimeDbGuardState.runtimeServiceAccountEmail = saEmail;
  }
  if (!runtimeDbGuardState.cloudRunRegion) {
    const regionRaw = await fetchMeta('instance/region');
    if (regionRaw) {
      const parts = regionRaw.split('/').filter(Boolean);
      runtimeDbGuardState.cloudRunRegion = parts[parts.length - 1] || regionRaw;
    }
  }
}

export class InMemoryFirestoreMock {
  private collections: Map<string, Map<string, any>> = new Map();
  private txQueue: Promise<void> = Promise.resolve();

  public settings(_opts: any) {}

  public collection(name: string) {
    if (!this.collections.has(name)) {
      this.collections.set(name, new Map());
    }
    const col = this.collections.get(name)!;

    const makeDocRef = (id: string) => ({
      _colName: name,
      _docId: id,
      id,
      get: async () => {
        const exists = col.has(id);
        const data = exists ? JSON.parse(JSON.stringify(col.get(id))) : undefined;
        return {
          exists,
          id,
          data: () => data
        };
      },
      set: async (data: any, options?: { merge?: boolean }) => {
        const normalized = JSON.parse(JSON.stringify(data));
        assertValidFirestoreEntity(normalized);
        if (options?.merge && col.has(id)) {
          const existing = col.get(id);
          col.set(id, { ...existing, ...normalized });
        } else {
          col.set(id, normalized);
        }
      },
      delete: async () => {
        col.delete(id);
      }
    });

    // `more` = additional orderBy keys after the first (Firestore allows several); `cursor` = startAfter() values,
    // aligned with [first order key, ...more]. A FieldPath.documentId() key is represented as '__name__' (doc id).
    const buildQuery = (
      filters: Array<{ field: string; op: string; val: any }>,
      sortField?: string,
      sortDir: 'asc' | 'desc' = 'asc',
      limitNum?: number,
      more: Array<{ field: string; dir: 'asc' | 'desc' }> = [],
      cursor?: any[]
    ): any => ({
      where: (f: string, op: string, v: any) => buildQuery([...filters, { field: f, op, val: v }], sortField, sortDir, limitNum, more, cursor),
      orderBy: (f: any, dir: 'asc' | 'desc' = 'asc') =>
        sortField === undefined
          ? buildQuery(filters, String(f), dir, limitNum, more, cursor)
          : buildQuery(filters, sortField, sortDir, limitNum, [...more, { field: String(f), dir }], cursor),
      startAfter: (...vals: any[]) => buildQuery(filters, sortField, sortDir, limitNum, more, vals),
      limit: (n: number) => buildQuery(filters, sortField, sortDir, n, more, cursor),
      offset: (skip: number) => ({
        limit: (n: number) => ({
          get: async () => {
            const res = await buildQuery(filters, sortField, sortDir, undefined).get();
            const sliced = res.docs.slice(skip, skip + n);
            return {
              empty: sliced.length === 0,
              size: sliced.length,
              docs: sliced,
              forEach: (cb: (doc: any) => void) => sliced.forEach(cb)
            };
          }
        })
      }),
      get: async () => {
        let matching = Array.from(col.entries()).map(([id, val]) => ({
          id,
          exists: true,
          data: () => JSON.parse(JSON.stringify(val))
        }));
        for (const filter of filters) {
          matching = matching.filter(doc => {
            const fieldVal = doc.data()[filter.field];
            if (filter.op === 'array-contains') {
              return Array.isArray(fieldVal) && fieldVal.includes(filter.val);
            }
            if (filter.op === '>=') return fieldVal !== undefined && fieldVal >= filter.val;
            if (filter.op === '>') return fieldVal !== undefined && fieldVal > filter.val;
            if (filter.op === '<=') return fieldVal !== undefined && fieldVal <= filter.val;
            if (filter.op === '<') return fieldVal !== undefined && fieldVal < filter.val;
            return fieldVal === filter.val;
          });
        }
        if (more.length > 0 || cursor !== undefined) {
          // Firestore-faithful path: multi-key ordering (code-unit comparison) + startAfter keyset positioning.
          const keys = [{ field: sortField as string, dir: sortDir }, ...more];
          const valOf = (d: any, field: string) => (field === '__name__' ? d.id : d.data()[field] ?? '');
          const cmp = (x: any, y: any) => (x < y ? -1 : x > y ? 1 : 0);
          matching.sort((a, b) => {
            for (const k of keys) {
              const c = cmp(valOf(a, k.field), valOf(b, k.field));
              if (c !== 0) return k.dir === 'desc' ? -c : c;
            }
            return 0;
          });
          if (cursor !== undefined) {
            matching = matching.filter((d) => {
              for (let i = 0; i < keys.length && i < cursor.length; i++) {
                const c = cmp(valOf(d, keys[i].field), cursor[i]);
                if (c !== 0) return keys[i].dir === 'desc' ? c < 0 : c > 0; // strictly after the cursor position
              }
              return false; // equal on every key == the cursor document itself
            });
          }
        } else if (sortField) {
          matching.sort((a, b) => {
            const av = sortField === '__name__' ? a.id : a.data()[sortField] ?? '';
            const bv = sortField === '__name__' ? b.id : b.data()[sortField] ?? '';
            return sortDir === 'desc' ? String(bv).localeCompare(String(av)) : String(av).localeCompare(String(bv));
          });
        }
        if (limitNum !== undefined) {
          matching = matching.slice(0, limitNum);
        }
        return {
          empty: matching.length === 0,
          size: matching.length,
          docs: matching,
          forEach: (cb: (doc: any) => void) => matching.forEach(cb)
        };
      }
    });

    return {
      doc: makeDocRef,
      where: (f: string, op: string, v: any) => buildQuery([{ field: f, op, val: v }]),
      orderBy: (f: string, dir: 'asc' | 'desc' = 'asc') => buildQuery([], f, dir),
      limit: (n: number) => buildQuery([], undefined, 'asc', n),
      count: () => ({
        get: async () => ({
          data: () => ({ count: col.size })
        })
      }),
      get: async () => {
        const docs = Array.from(col.entries()).map(([id, val]) => ({
          id,
          exists: true,
          data: () => JSON.parse(JSON.stringify(val))
        }));
        return {
          empty: docs.length === 0,
          size: docs.length,
          docs,
          forEach: (cb: (doc: any) => void) => docs.forEach(cb)
        };
      }
    };
  }

  public async runTransaction<T = any>(updateFunction: (transaction: any) => Promise<T>): Promise<T> {
    const prev = this.txQueue;
    let releaseQueue!: () => void;
    this.txQueue = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    await prev;
    try {
      return await this.executeTransactionInternal(updateFunction);
    } finally {
      releaseQueue();
    }
  }

  private async executeTransactionInternal<T = any>(updateFunction: (transaction: any) => Promise<T>): Promise<T> {
    interface StagedOp {
      colName: string;
      docId: string;
      op: 'set' | 'update' | 'delete';
      data?: any;
      options?: { merge?: boolean };
    }
    const stagedOps: StagedOp[] = [];

    const t = {
      get: async (refOrQuery: any) => {
        if (typeof refOrQuery.get === 'function') {
          return await refOrQuery.get();
        }
        return { exists: false, data: () => null, empty: true };
      },
      set: (docRef: any, data: any, options?: any) => {
        stagedOps.push({
          colName: docRef._colName || 'unknown',
          docId: docRef._docId || (typeof docRef.id === 'string' ? docRef.id : 'unknown'),
          op: 'set',
          data,
          options
        });
      },
      update: (docRef: any, data: any) => {
        stagedOps.push({
          colName: docRef._colName || 'unknown',
          docId: docRef._docId || (typeof docRef.id === 'string' ? docRef.id : 'unknown'),
          op: 'update',
          data
        });
      },
      delete: (docRef: any) => {
        stagedOps.push({
          colName: docRef._colName || 'unknown',
          docId: docRef._docId || (typeof docRef.id === 'string' ? docRef.id : 'unknown'),
          op: 'delete'
        });
      }
    };

    // Phase 1: User update function
    const result = await updateFunction(t);

    // Phase 2: Capture snapshot of affected documents for rollback guarantees
    const rollbackSnapshots: Array<{ colName: string; docId: string; exists: boolean; data?: any }> = [];
    for (const op of stagedOps) {
      const col = this.collections.get(op.colName);
      const exists = col ? col.has(op.docId) : false;
      const data = exists ? JSON.parse(JSON.stringify(col!.get(op.docId))) : undefined;
      rollbackSnapshots.push({ colName: op.colName, docId: op.docId, exists, data });
    }

    // Phase 3: Atomic commit with rollback on simulated or real commit failure
    try {
      for (const op of stagedOps) {
        if (!this.collections.has(op.colName)) {
          this.collections.set(op.colName, new Map());
        }
        const col = this.collections.get(op.colName)!;

        // Check if explicit simulated failure is requested in test data
        if (op.data?.__simulateWriteFailure) {
          throw new Error('Simulated write commit error in transaction');
        }

        if (op.op === 'set') {
          const normalized = JSON.parse(JSON.stringify(op.data));
          assertValidFirestoreEntity(normalized);
          if (op.options?.merge && col.has(op.docId)) {
            const existing = col.get(op.docId);
            col.set(op.docId, { ...existing, ...normalized });
          } else {
            col.set(op.docId, normalized);
          }
        } else if (op.op === 'update') {
          const normalized = JSON.parse(JSON.stringify(op.data));
          assertValidFirestoreEntity(normalized);
          const existing = col.get(op.docId) || {};
          col.set(op.docId, { ...existing, ...normalized });
        } else if (op.op === 'delete') {
          col.delete(op.docId);
        }
      }
    } catch (commitErr) {
      // Revert completely! Restore exact previous document state
      for (const snap of rollbackSnapshots) {
        const col = this.collections.get(snap.colName);
        if (col) {
          if (snap.exists) {
            col.set(snap.docId, snap.data);
          } else {
            col.delete(snap.docId);
          }
        }
      }
      throw commitErr;
    }

    return result;
  }
}

if (isIsolatedTestEnv) {
  adminFirestoreDb = new InMemoryFirestoreMock();
  console.log('[Database] Operating in ISOLATED TEST mode with In-Memory Firestore (Production data & live Firestore untouched)');
} else if (initialLockCheck.blocked) {
  adminFirestoreDb = null;
  console.error(`[Database CRITICAL BLOCKED] ${initialLockCheck.reason}`);
} else {
  // Attempt Firebase Admin initialization targeting canonical ai-prime-studio/(default) ONLY
  try {
    const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (serviceAccountKey && serviceAccountKey.trim()) {
      runtimeDbGuardState.serviceAccountKeyPresent = true;
      let credentialObj: any = null;
      const trimmedKey = serviceAccountKey.trim();
      try {
        if (trimmedKey.startsWith('{')) {
          credentialObj = JSON.parse(trimmedKey);
        } else if (fs.existsSync(trimmedKey)) {
          credentialObj = JSON.parse(fs.readFileSync(trimmedKey, 'utf-8'));
        } else {
          const decoded = Buffer.from(trimmedKey, 'base64').toString('utf-8');
          if (decoded.trim().startsWith('{')) {
            credentialObj = JSON.parse(decoded);
          }
        }
      } catch {
        credentialObj = null;
      }

      if (!credentialObj) {
        runtimeDbGuardState.serviceAccountProjectMatch = 'UNPARSEABLE';
        runtimeDbGuardState.blocked = true;
        runtimeDbGuardState.connectionSource = 'blocked';
        runtimeDbGuardState.effectiveDatabaseId = 'BLOCKED_INVALID_PROJECT';
        runtimeDbGuardState.blockedReason = `CRITICAL_BLOCKED: FIREBASE_SERVICE_ACCOUNT_KEY could not be parsed as valid JSON. Silent fallback to unverified credentials blocked.`;
        console.error(`[Database CRITICAL BLOCKED] ${runtimeDbGuardState.blockedReason}`);
      } else {
        const projectId = typeof credentialObj.project_id === 'string' ? credentialObj.project_id.trim() : '';
        runtimeDbGuardState.serviceAccountProjectMatch =
          !projectId ? 'UNPARSEABLE' : (projectId === CANONICAL_PROJECT_ID ? 'MATCH' : 'MISMATCH');
        if (credentialObj.client_email) {
          runtimeDbGuardState.runtimeServiceAccountEmail = String(credentialObj.client_email);
        }
        if (projectId !== CANONICAL_PROJECT_ID) {
          runtimeDbGuardState.blocked = true;
          runtimeDbGuardState.connectionSource = 'blocked';
          runtimeDbGuardState.effectiveDatabaseId = 'BLOCKED_INVALID_PROJECT';
          runtimeDbGuardState.blockedReason = !projectId
            ? `CRITICAL_BLOCKED: Service account credential is missing required project_id field (expected '${CANONICAL_PROJECT_ID}').`
            : `CRITICAL_BLOCKED: Service account project_id '${projectId}' mismatches canonical '${CANONICAL_PROJECT_ID}'. Silent cross-project connection blocked.`;
          console.error(`[Database CRITICAL BLOCKED] ${runtimeDbGuardState.blockedReason}`);
        } else {
          const adminApp = initAdminApp({
            credential: cert(credentialObj),
            projectId
          }, 'lumina-admin-app-' + Date.now());
          // Canonical 1-argument default Firestore SDK initialization (never pass "(default)" string)
          adminFirestoreDb = getAdminFirestore(adminApp);
          adminAppInstance = adminApp;
          runtimeDbGuardState.effectiveDatabaseId = CANONICAL_DATABASE_ID;
          runtimeDbGuardState.connectionSource = 'service_account';
          try {
            adminFirestoreDb.settings({ ignoreUndefinedProperties: true });
          } catch {}
          try {
            adminAuthInstance = getAdminAuth(adminApp);
            runtimeDbGuardState.adminAuthInitialized = Boolean(adminAuthInstance);
          } catch (authInitErr: any) {
            console.warn('[Database] Firebase Admin Auth initialization note:', authInitErr.message);
          }
          console.log(`[Database] Firebase Admin SDK connected to Firestore project '${projectId}' (database: '(default)') (Authoritative)`);
        }
      }
    } else if (!isIsolatedTestEnv) {
      try {
        const projectId = CANONICAL_PROJECT_ID;
        const adcApp = initAdminApp({ projectId }, 'lumina-admin-adc-' + Date.now());
        // Canonical 1-argument default Firestore SDK initialization
        adminFirestoreDb = getAdminFirestore(adcApp);
        adminAppInstance = adcApp;
        runtimeDbGuardState.effectiveDatabaseId = CANONICAL_DATABASE_ID;
        runtimeDbGuardState.connectionSource = 'adc';
        try {
          adminFirestoreDb.settings({ ignoreUndefinedProperties: true });
        } catch {}
        try {
          adminAuthInstance = getAdminAuth(adcApp);
          runtimeDbGuardState.adminAuthInitialized = Boolean(adminAuthInstance);
        } catch {}
        console.log(`[Database] Connected via Application Default Credentials (ADC) to project '${projectId}' (database: '(default)')`);
      } catch (adcErr: any) {
        runtimeDbGuardState.lastFirestoreError = adcErr?.message || String(adcErr);
        console.warn('[Database] Application Default Credentials (ADC) init note:', adcErr.message);
      }
    }
  } catch (err: any) {
    console.warn('[Database] Firebase Admin initialization note:', err.message);
  }
}

export interface AuthIdentity {
  userId: string;
  firebaseUid?: string;
  phone?: string;
  email?: string;
  sessionTokens: string[];
  createdAt: string;
  lastLoginAt: string;
  deletionPending?: boolean;
}

export interface GenerationJob {
  id: string;
  userId: string;
  templateId: string;
  type: 'photo' | 'video' | 'faceswap';
  status: 'queued' | 'processing' | 'completed' | 'failed';
  creditsReserved: number;
  inputMediaUrl: string;
  resultMediaUrl?: string;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

export interface AdminTestRun {
  id: string;
  genId: string;
  adminEmail: string;
  templateId: string;
  templateTitle: string;
  model?: string;
  estimatedCostUsd?: number;
  providerCostUsd: number;
  actualProviderCostUsd?: number;
  providerRequestId?: string;
  providerStatus?: string;
  status?: 'submitted' | 'completed' | 'failed';
  error?: string;
  reconciledAt?: string;
  createdAt: string;
}

export interface PlayReconciliation {
  id: string;
  userId?: string;
  subscriptionId: string;
  tokenHash: string;
  orderId?: string;
  messageId?: string;
  notificationType: number;
  reason: string;
  status: 'open' | 'resolved';
  createdAt: string;
}

export interface AdminActivityLog {
  id: string;
  actorEmail: string;
  action:
    | 'TEMPLATE_CREATED'
    | 'TEMPLATE_UPDATED'
    | 'TEMPLATE_DELETED'
    | 'TEMPLATE_SAVED_AS_DRAFT'
    | 'TEMPLATE_SEPARATE_DRAFT_SAVED'
    | 'BANNER_CREATED'
    | 'BANNER_UPDATED'
    | 'BANNER_DELETED'
    | 'ADMIN_AUTH_VERIFIED'
    | 'SYSTEM_CONFIG_UPDATED'
    | 'REPORT_REVIEW_STATUS_CHANGE';
  targetId: string;
  details: string;
  timestamp: string;
}

export interface ProductionDatabaseSchema {
  users: Record<string, UserProfile>;
  authIdentities: Record<string, AuthIdentity>;
  wallets: Record<string, CreditWallet>;
  creditGrants: CreditGrant[];
  transactions: CreditTransaction[];
  generations: Generation[];
  jobs: GenerationJob[];
  payments: Record<string, PaymentRecord>;
  subscriptions: Record<string, UserSubscription>;
  templates: Template[];
  banners: HomeBannerItem[];
  faceSwapDemoVideoUrl: string;
  faceSwapScenes: FaceSwapScene[];
  userLikes: Record<string, string[]>; // userId -> templateId[]
  processedWebhooks: string[];
  playReconciliations?: PlayReconciliation[];
  reports: Array<{ id: string; generationId: string; reason: string; timestamp: string }>;
  adminTestRuns?: AdminTestRun[];
  categoryPrompts?: Record<string, string>;
  pricingBanner?: PricingBannerConfig | null;
  deletedTemplateIds?: string[];
  adminLogs?: AdminActivityLog[];
  dailyActivity?: Record<string, DailyActivityMetric>;
  fxCache?: { rate: number; source: string; fetchedAt: string; expiresAt: string } | null;
  ownerOmniTests?: OwnerOmniTestRecord[];
  generationGate?: CustomerGenerationGateConfig;
  avatarHeadSwapGate?: AvatarHeadSwapGateConfig;
  avatarHeadSwapDailyQuotas?: Record<string, { userId: string; dateKey: string; count: number; totalOwnerCostUsd: number; updatedAt: string }>;
  avatarHeadSwapUsageLogs?: Array<{
    id: string;
    userId: string;
    isAdminFree: boolean;
    generationId: string;
    lookTemplateId: string;
    status: 'submitted' | 'completed' | 'failed';
    ownerCostUsd: number;
    customerCredits: number;
    createdAt: string;
  }>;
  customFaceSwapCategories?: string[];
  faceSwapCategoryOrder?: string[];
  customerFeedback?: CustomerFeedback[];
  faceSwapTutorial?: FaceSwapTutorialVideoConfig;
  tutorialsByPlacement?: TutorialsByPlacement;
  tutorialGuidesByPlacement?: TutorialGuidesByPlacement;
  avatarProfiles?: Record<string, AiAvatarProfile>;
  avatarConsentAudits?: AiAvatarConsentRecord[];
  avatarAudioRights?: Record<string, AiAvatarAudioRightsConsent>;
  avatarIdempotencyLocks?: Record<string, AiAvatarIdempotencyLock>;
  accountDeletions?: Record<string, AccountDeletionRecord>;
  restrictedSubscriptions?: Record<string, any>;
}

export const TUTORIAL_PLACEMENTS: TutorialPlacementId[] = [
  'faceswap_create_own',
  'faceswap_reference_photos',
  'template_detail_help',
  'profile_support',
  'photo_generation',
  'video_generation',
  'faceswap_studio',
  'ai_avatar_studio',
  'ai_avatar_lipsync',
  'ai_avatar_speak_script'
];

export const DEFAULT_TUTORIAL_GUIDES: TutorialGuidesByPlacement = {
  faceswap_create_own: {
    placement: 'faceswap_create_own',
    titleHi: 'अपना वीडियो FaceSwap कैसे बनाएँ',
    titleEn: 'How to Create Your Own Video FaceSwap',
    guideTextHi:
      '1) साफ चेहरा और अच्छी रोशनी वाला 4–30 सेकंड का MP4/MOV वीडियो (अधिकतम 25MB) अपलोड करें।\n2) 1 से 5 स्पष्ट चेहरे की फोटो अलग-अलग एंगल से अपलोड करें।\n3) Advanced Settings में Start/End ट्रिम और 480p/720p चुनें — डिफ़ॉल्ट 7s क्लिप सबसे कम क्रेडिट में बनती है।\n4) सहमति चेकबॉक्स चुनकर Generate दबाएँ।',
    guideTextEn:
      '1) Upload a clean MP4/MOV clip (max 25MB, 4–30s).\n2) Add 1 to 5 clear face photos from front and side angles without sunglasses or heavy filters.\n3) Use Advanced Settings for Start/End trimming or 480p/720p quality (7s default saves credits).\n4) Confirm likeness consent and tap Generate.'
  },
  faceswap_reference_photos: {
    placement: 'faceswap_reference_photos',
    titleHi: 'चेहरे की 4–5 फोटो लेने का सही तरीका',
    titleEn: 'How to Capture 4–5 Reference Face Photos',
    guideTextHi:
      '1) सीधी रोशनी में बिना चश्मे या मास्क के 1 सीधी फ्रंट फोटो लें।\n2) थोड़ा बाएँ (Left 30°), थोड़ा दाएँ (Right 30°), हल्की मुस्कान और ऊपर/नीचे के एंगल की 3–4 अतिरिक्त फोटो जोड़ें।\n3) धुंधली, कम रोशनी या भारी फ़िल्टर वाली फोटो से बचें — साफ फोटो से चेहरे की पहचान बहुत बेहतर आती है।',
    guideTextEn:
      '1) Take 1 sharp front-facing photo in even lighting with no sunglasses or face obstruction.\n2) Add 3–4 photos from slight left (30°), slight right (30°), natural smile, and subtle tilt angles.\n3) Avoid blurry, dark, or heavily filtered selfies for the sharpest likeness.'
  },
  template_detail_help: {
    placement: 'template_detail_help',
    titleHi: 'टेम्पलेट इस्तेमाल करने का तरीका',
    titleEn: 'How This AI Template Works',
    guideTextHi:
      '1) Before और After उदाहरण देखकर समझें कि अंतिम आउटपुट कैसा दिखेगा।\n2) आवश्यक फोटो या वीडियो स्लॉट में अपनी साफ मीडिया अपलोड करें (कपल टेम्पलेट में Person A और Person B अलग-अलग भरें)।\n3) चाहें तो हल्का कस्टम निर्देश लिखें और फिर Generate दबाएँ।',
    guideTextEn:
      '1) Review the Before and After samples to see the target scene and lighting.\n2) Upload your clear photo(s) or video in the required slot(s) (fill Person A & Person B separately for couple templates).\n3) Optionally add light custom styling notes, then tap Generate.'
  },
  profile_support: {
    placement: 'profile_support',
    titleHi: 'स्टूडियो सहायता और ट्यूटोरियल केंद्र',
    titleEn: 'Studio Help & Support Desk Guide',
    guideTextHi:
      '• किसी असफल जनरेशन के क्रेडिट 100% स्वचालित रूप से वॉलेट में वापस (Refund) हो जाते हैं।\n• भुगतान के बाद वॉलेट अपडेट न हो तो Plans पेज से Verify Pending Payment या Support से संपर्क करें।\n• सहायता के लिए AI Prime Support टीम हर रोज़ उपलब्ध है।',
    guideTextEn:
      '• Credits from failed generations are 100% automatically refunded back to your wallet.\n• If a recent payment looks pending, use Verify Pending Payment in Plans or contact Support Desk.\n• You can also watch step-by-step video tutorials directly from this help center.'
  },
  photo_generation: {
    placement: 'photo_generation',
    titleHi: 'AI फोटो जनरेशन व एडिटिंग गाइड',
    titleEn: 'Photo Generation & Editing Guide',
    guideTextHi:
      '1) सीधी रोशनी वाली साफ पोर्ट्रेट या फुल-बॉडी फोटो अपलोड करें।\n2) कपड़ों, बैकग्राउंड या मूड के लिए कस्टम निर्देश चुनें या लिखें।\n3) Generate दबाने पर कुछ ही सेकंड में HD फोटो तैयार होकर My Creations में सेव हो जाएगी।',
    guideTextEn:
      '1) Upload a sharp, well-lit portrait or subject photo.\n2) Choose style options or type brief custom instructions.\n3) Tap Generate to create your high-resolution AI image in seconds inside My Creations.'
  },
  video_generation: {
    placement: 'video_generation',
    titleHi: 'AI वीडियो जनरेशन गाइड',
    titleEn: 'AI Video Generation Guide',
    guideTextHi:
      '1) उच्च गुणवत्ता वाला फोटो या MP4/MOV क्लिप अपलोड करें।\n2) डिफ़ॉल्ट 7s अवधि कम क्रेडिट में तेज़ परिणाम देती है; Advanced Settings में 480p/720p चुनें।\n3) वीडियो बनने में 1–3 मिनट लग सकते हैं — तैयार होने पर तुरंत प्ले और डाउनलोड करें।',
    guideTextEn:
      '1) Upload a clear photo or MP4/MOV video clip.\n2) The default 7s duration balances speed and credit efficiency; choose 480p or 720p in Advanced Settings.\n3) Generation takes 1–3 minutes and saves directly to My Creations.'
  },
  faceswap_studio: {
    placement: 'faceswap_studio',
    titleHi: 'Face & Character Video स्टूडियो गाइड',
    titleEn: 'Face & Character Video Studio Guide',
    guideTextHi:
      '1) तैयार Viral Preset चुनें या Upload Video (Create Own) से अपना वीडियो लगाएँ।\n2) अपनी 1–5 साफ चेहरे की फोटो जोड़ें।\n3) Start/End ट्रिमर से अपना पसंदीदा हिस्सा चुनें और केवल चुने हुए सेकंड के लिए क्रेडिट दें।',
    guideTextEn:
      '1) Pick a Viral Preset scene or switch to Create Own to upload your own MP4/MOV video.\n2) Add 1–5 clear face reference photos.\n3) Trim the exact Start and End range in Advanced Settings so you only pay credits for the selected clip.'
  },
  ai_avatar_studio: {
    placement: 'ai_avatar_studio',
    titleHi: 'AI Avatar Studio कैसे काम करता है',
    titleEn: 'How AI Avatar Studio Works',
    guideTextHi:
      '1) सबसे पहले "Create My Avatar" में जाकर अपनी 1 साफ फ्रंट पोर्ट्रेट फोटो अपलोड करें (चाहें तो अपनी आवाज़ या वीडियो क्लिप भी जोड़ें)।\n2) अपनी जरूरत के अनुसार "Sing / Lip-Sync with My Audio" या "Speak My Script" मोड चुनें।\n3) "Photo Profile" केवल ऐप में सेव प्रोफ़ाइल है और वीडियो क्लिप केवल उस जॉब का सोर्स है — यह कोई स्थायी Digital Twin ट्रेनिंग नहीं है।\n4) तैयार वीडियो पर "AI-generated" लेबल दिखेगा और आप इसे डाउनलोड या WhatsApp पर शेयर कर सकते हैं।',
    guideTextEn:
      '1) Tap "Create My Avatar" to upload 1 clear front-facing portrait photo (plus optional voice reference or video clip).\n2) Pick "Sing / Lip-Sync with My Audio" for music/audio tracks or "Speak My Script" for voice narration.\n3) Photo profiles are app-saved profiles and video clips are job-only sources — not permanent Digital Twin training.\n4) Finished clips include an AI-generated label with private preview, download, WhatsApp share, and Report controls.'
  },
  ai_avatar_lipsync: {
    placement: 'ai_avatar_lipsync',
    titleHi: 'Sing / Lip-Sync with My Audio कैसे उपयोग करें',
    titleEn: 'How Sing / Lip-Sync with My Audio Works',
    guideTextHi:
      '1) अपनी साफ फ्रंट पोर्ट्रेट फोटो चुनें या नया Avatar बनाएँ।\n2) अपना गाना, डायलॉग या रिकॉर्ड किया हुआ ऑडियो ट्रैक चुनें — इसमें अलग से TTS या Voice Clone की जरूरत नहीं होती।\n3) फोटो और आपका ऑडियो सीधे InfiniteTalk Fast पाइपलाइन पर लिप-सिंक के लिए उपयोग किए जाते हैं।\n4) लाइव मोड में लागत आपके इनपुट के Quote के आधार पर दिखती है और विफल होने पर क्रेडिट सुरक्षित रूप से वापस हो जाते हैं।',
    guideTextEn:
      '1) Select your clear portrait photo or create a new Avatar profile.\n2) Upload your song, speech recording, or audio track — no extra TTS or voice-cloning step is needed.\n3) Your portrait and audio are sent directly for lip-sync animation.\n4) Credits are calculated from your live input quote before generation, with safe automatic refunds on confirmed failure.'
  },
  ai_avatar_speak_script: {
    placement: 'ai_avatar_speak_script',
    titleHi: 'Speak My Script कैसे उपयोग करें',
    titleEn: 'How Speak My Script Works',
    guideTextHi:
      '1) अपना Avatar चुनें और Spoken Script में वह संवाद लिखें जिसे आप बुलवाना चाहते हैं (हिंदी या English)।\n2) Voice Source में "AI Preset Voice" (Gemini प्रीसेट आवाज़ें) या "My Voice" (आपकी अपनी आवाज़ का सैंपल) चुनें।\n3) "My Voice" में हर बार टेक्स्ट और आपका वॉइस सैंपल दोनों भेजे जाते हैं — कोई स्थायी प्रदाता Voice ID नहीं बनता।\n4) Visual Direction पूरी तरह वैकल्पिक है और केवल चेहरे के हाव-भाव/कैमरे के लिए है — यह कभी भी आवाज़ में नहीं बोला जाता।',
    guideTextEn:
      '1) Choose your Avatar and type your Spoken Script in Hindi or English.\n2) Select either "AI Preset Voice" or your own uploaded "My Voice" reference.\n3) With My Voice, your reference audio + text are attached on every speech request (no persistent provider Voice ID is created).\n4) Visual Direction is optional motion guidance only and is strictly never spoken in TTS audio.'
  }
};

export function createEmptyTutorialsByPlacement(): TutorialsByPlacement {
  return {
    faceswap_create_own: [],
    faceswap_reference_photos: [],
    template_detail_help: [],
    profile_support: [],
    photo_generation: [],
    video_generation: [],
    faceswap_studio: [],
    ai_avatar_studio: [],
    ai_avatar_lipsync: [],
    ai_avatar_speak_script: []
  };
}

export function createEmptyTutorialGuidesByPlacement(): TutorialGuidesByPlacement {
  return {
    faceswap_create_own: { ...DEFAULT_TUTORIAL_GUIDES.faceswap_create_own },
    faceswap_reference_photos: { ...DEFAULT_TUTORIAL_GUIDES.faceswap_reference_photos },
    template_detail_help: { ...DEFAULT_TUTORIAL_GUIDES.template_detail_help },
    profile_support: { ...DEFAULT_TUTORIAL_GUIDES.profile_support },
    photo_generation: { ...DEFAULT_TUTORIAL_GUIDES.photo_generation },
    video_generation: { ...DEFAULT_TUTORIAL_GUIDES.video_generation },
    faceswap_studio: { ...DEFAULT_TUTORIAL_GUIDES.faceswap_studio },
    ai_avatar_studio: { ...DEFAULT_TUTORIAL_GUIDES.ai_avatar_studio },
    ai_avatar_lipsync: { ...DEFAULT_TUTORIAL_GUIDES.ai_avatar_lipsync },
    ai_avatar_speak_script: { ...DEFAULT_TUTORIAL_GUIDES.ai_avatar_speak_script }
  };
}

function normalizeTutorialGuidesByPlacement(raw: any): TutorialGuidesByPlacement {
  const out = createEmptyTutorialGuidesByPlacement();
  for (const placement of TUTORIAL_PLACEMENTS) {
    const incoming = raw?.[placement];
    const def = DEFAULT_TUTORIAL_GUIDES[placement];
    if (incoming && typeof incoming === 'object') {
      out[placement] = {
        placement,
        titleHi:
          typeof incoming.titleHi === 'string' && incoming.titleHi.trim()
            ? incoming.titleHi.trim().slice(0, 140)
            : def.titleHi,
        titleEn:
          typeof incoming.titleEn === 'string' && incoming.titleEn.trim()
            ? incoming.titleEn.trim().slice(0, 140)
            : def.titleEn,
        guideTextHi:
          typeof incoming.guideTextHi === 'string' && incoming.guideTextHi.trim()
            ? incoming.guideTextHi.trim().slice(0, 2000)
            : def.guideTextHi,
        guideTextEn:
          typeof incoming.guideTextEn === 'string' && incoming.guideTextEn.trim()
            ? incoming.guideTextEn.trim().slice(0, 2000)
            : def.guideTextEn,
        ...(typeof incoming.updatedAt === 'string' && incoming.updatedAt ? { updatedAt: incoming.updatedAt } : {}),
        ...(typeof incoming.updatedBy === 'string' && incoming.updatedBy ? { updatedBy: incoming.updatedBy } : {})
      };
    }
  }
  return out;
}

function normalizeTutorialsByPlacement(
  raw: any,
  legacyTutorial?: FaceSwapTutorialVideoConfig
): TutorialsByPlacement {
  const result = createEmptyTutorialsByPlacement();
  for (const placement of TUTORIAL_PLACEMENTS) {
    const arr = Array.isArray(raw?.[placement]) ? raw[placement] : [];
    const seen = new Set<string>();
    const normalized: TutorialVideoItem[] = [];
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      if (!item || typeof item !== 'object') continue;
      const videoUrl = typeof item.videoUrl === 'string' ? item.videoUrl.trim() : '';
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `tut_${placement}_${i + 1}`;
      if (!videoUrl || seen.has(id)) continue;
      seen.add(id);
      normalized.push({
        id,
        placement,
        title: (typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Tutorial Video').slice(0, 120),
        description: typeof item.description === 'string' ? item.description.trim().slice(0, 300) : undefined,
        videoUrl,
        isPublished: Boolean(item.isPublished),
        order: typeof item.order === 'number' && Number.isFinite(item.order) ? item.order : i,
        ...(typeof item.durationLabel === 'string' && item.durationLabel ? { durationLabel: item.durationLabel } : {}),
        ...(item.storageProvider === 'cloudflare_r2' ? { storageProvider: 'cloudflare_r2' as const } : {}),
        ...(typeof item.r2Key === 'string' && item.r2Key ? { r2Key: item.r2Key } : {}),
        ...(typeof item.fileId === 'string' && item.fileId ? { fileId: item.fileId } : {}),
        ...(typeof item.durationSeconds === 'number' ? { durationSeconds: item.durationSeconds } : {}),
        ...(typeof item.sizeBytes === 'number' ? { sizeBytes: item.sizeBytes } : {}),
        ...(typeof item.idempotencyKey === 'string' && item.idempotencyKey ? { idempotencyKey: item.idempotencyKey } : {}),
        updatedAt: typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : new Date().toISOString(),
        ...(typeof item.updatedBy === 'string' && item.updatedBy ? { updatedBy: item.updatedBy } : {})
      });
    }
    normalized.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    result[placement] = normalized;
  }

  // Backward-compatible backfill of legacy config/faceswap_tutorial into faceswap_create_own if empty
  if (result.faceswap_create_own.length === 0 && legacyTutorial?.videoUrl) {
    result.faceswap_create_own.push({
      id: 'tut_legacy_faceswap_create_own',
      placement: 'faceswap_create_own',
      title: legacyTutorial.title || 'Create Own Tutorial Video',
      videoUrl: legacyTutorial.videoUrl,
      isPublished: Boolean(legacyTutorial.isPublished),
      order: 0,
      ...(legacyTutorial.storageProvider === 'cloudflare_r2' ? { storageProvider: 'cloudflare_r2' as const } : {}),
      ...(legacyTutorial.r2Key ? { r2Key: legacyTutorial.r2Key } : {}),
      ...(legacyTutorial.fileId ? { fileId: legacyTutorial.fileId } : {}),
      updatedAt: legacyTutorial.updatedAt || new Date().toISOString(),
      ...(legacyTutorial.updatedBy ? { updatedBy: legacyTutorial.updatedBy } : {})
    });
  }
  return result;
}

export const DEFAULT_FACESWAP_CATEGORIES: string[] = [
  'Viral & Trending',
  'Dance & Viral',
  'Action & Supercar',
  'Red Carpet & Luxury',
  'Sci-Fi & Cyberpunk',
  'Royal & Festive',
  'Travel & Lifestyle',
  'High Fashion',
  'Devotional & Festive',
  'Comedy & Memes',
  'Couples & Romance'
];

export interface CustomerGenerationGateConfig {
  customerGenerationPaused: boolean;
  reason: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface DailyActivityMetric {
  dateKey: string; // YYYY-MM-DD in Asia/Kolkata
  timezone: 'Asia/Kolkata';
  visitorSessions: number;
  guestSessions: number;
  retentionDays: number;
  updatedAt: string;
  expiresAtIso?: string;
}

export function getKolkataDateKey(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

export interface PricingBannerItem {
  id: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
  posterUrl?: string;
  isEnabled: boolean;
  altText?: string;
  createdAt: string;
}

export interface PricingBannerConfig {
  items?: PricingBannerItem[];
  mediaUrl?: string;
  mediaType?: 'image' | 'video';
  posterUrl?: string;
  isEnabled?: boolean;
  altText?: string;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_FILE = isIsolatedTestEnv ? path.join(DATA_DIR, 'test_db.json') : path.join(DATA_DIR, 'db.json');

export interface TemplateValidationResult {
  isValid: boolean;
  reason?: string;
}

export function validateTemplate(tpl: any): TemplateValidationResult {
  if (!tpl || typeof tpl !== 'object') {
    return { isValid: false, reason: 'Template record is missing or not an object' };
  }
  if (!tpl.id || typeof tpl.id !== 'string' || tpl.id.trim().length < 2) {
    return { isValid: false, reason: 'Template is missing a valid non-empty id' };
  }
  if (!tpl.title || typeof tpl.title !== 'string' || tpl.title.trim().length < 2) {
    return { isValid: false, reason: 'Template is missing a valid title' };
  }
  if (tpl.type !== 'photo' && tpl.type !== 'video') {
    return { isValid: false, reason: `Template type '${tpl.type}' is invalid (must be 'photo' or 'video')` };
  }
  if (!tpl.cover || typeof tpl.cover !== 'string' || tpl.cover.trim().length < 5) {
    return { isValid: false, reason: 'Template is missing a valid cover image URL' };
  }
  if (tpl.type === 'video') {
    const videoUrl = tpl.preview || tpl.sampleResult || tpl.coverVideo;
    if (!videoUrl || typeof videoUrl !== 'string' || videoUrl.trim().length < 5) {
      return { isValid: false, reason: 'Video template is missing a valid preview URL' };
    }
  } else if (tpl.type === 'photo') {
    const photoUrl = tpl.cover || tpl.sampleResult || tpl.sampleAfter || tpl.referenceImageUrl;
    if (!photoUrl || typeof photoUrl !== 'string' || photoUrl.trim().length < 5) {
      return { isValid: false, reason: 'Photo template is missing a valid sample or reference image' };
    }
  }
  return { isValid: true };
}

export function isPersistableDraftTemplate(tpl: any): boolean {
  if (!tpl || typeof tpl !== 'object') return false;
  if (tpl.isActive !== false) return false;
  if (
    tpl.readinessStatus !== 'DRAFT_INCOMPLETE' &&
    tpl.readinessStatus !== 'NEEDS_SETUP' &&
    !tpl.draftOfTemplateId
  ) {
    return false;
  }
  if (!tpl.id || typeof tpl.id !== 'string' || tpl.id.trim().length < 2) return false;
  if (!tpl.title || typeof tpl.title !== 'string' || tpl.title.trim().length < 2) return false;
  if (tpl.type !== 'photo' && tpl.type !== 'video') return false;
  return true;
}

export class ProductionDatabase {
  private db: ProductionDatabaseSchema;
  private dbFilePath: string;
  private firestoreOverride?: any;
  private persistToDisk: boolean = true;
  public quarantinedTemplates: Array<{ template: any; reason: string; quarantinedAt: string }> = [];
  public readyPromise: Promise<void>;
  private catalogueStatus: 'READY' | 'EMPTY' | 'OFFLINE' = 'READY';
  private catalogRevision: number = 0;
  private lastCatalogCheckTime: number = 0;
  private lastCatalogSyncAt: string | null = null;
  private rawFirestoreTemplatesCount: number | null = null;
  private inFlightAuthLocks = new Map<string, Promise<any>>();
  private avatarIdemMutexes = new Map<string, Promise<void>>();

  private get firestoreDb(): any {
    return this.firestoreOverride !== undefined ? this.firestoreOverride : adminFirestoreDb;
  }

  private isReportingBackgroundError = false;

  // Durable-transition hook: fires once when a generation moves into 'completed' or 'failed'.
  // Used by the notification service (bell + push). Listeners must be idempotent and never throw.
  private generationTerminalListeners: Array<(gen: Generation, prevStatus: string | undefined) => void> = [];

  public onGenerationTerminal(listener: (gen: Generation, prevStatus: string | undefined) => void): void {
    this.generationTerminalListeners.push(listener);
  }

  private emitGenerationTerminal(prevStatus: string | undefined, next: Generation | null | undefined): void {
    if (!next || (next.status !== 'completed' && next.status !== 'failed') || prevStatus === next.status) return;
    for (const listener of this.generationTerminalListeners) {
      try {
        listener(next, prevStatus);
      } catch {}
    }
  }

  public reportBackgroundFirestoreError(
    operation: string,
    err: unknown,
    options?: { critical?: boolean; emitMonitoring?: boolean }
  ): void {
    const message = sanitizeFirestoreErrorString(err);
    const isNoAdcFound = isNoAdcErrorMessage(message);
    const critical = Boolean(options?.critical || isNoAdcFound);
    runtimeDbGuardState.lastFirestoreError = message;

    const logPrefix = isNoAdcFound
      ? '[Database Firestore Background NO_ADC_FOUND]'
      : '[Database Firestore Background Error]';
    if (critical) {
      console.error(`${logPrefix} ${operation}: ${message}`);
    } else {
      console.warn(`${logPrefix} ${operation}: ${message}`);
    }

    if (options?.emitMonitoring === false || this.isReportingBackgroundError || !backgroundFirestoreFailureHook) {
      return;
    }
    const throttleKey = `${operation}:${isNoAdcFound ? 'NO_ADC' : 'ERR'}`;
    const now = Date.now();
    const lastSent = recentBackgroundFailureTimes.get(throttleKey) || 0;
    if (now - lastSent < 60_000) {
      return;
    }
    recentBackgroundFailureTimes.set(throttleKey, now);
    this.isReportingBackgroundError = true;
    try {
      backgroundFirestoreFailureHook({ operation, message, isNoAdcFound, critical });
    } catch {
      // Never let a monitoring callback loop or crash
    } finally {
      this.isReportingBackgroundError = false;
    }
  }

  private fireAndForgetSync(
    collectionName: string,
    docId: string,
    data: any,
    critical: boolean = false
  ): void {
    this.syncToFirestore(collectionName, docId, data)
      .then((res) => {
        if (!res.cloudPersisted && res.error && this.firestoreDb) {
          this.reportBackgroundFirestoreError(`sync:${collectionName}/${docId}`, res.error, { critical });
        }
      })
      .catch((err) => {
        this.reportBackgroundFirestoreError(`sync:${collectionName}/${docId}`, err, { critical });
      });
  }

  private isStrictAuthoritativeUnavailable(): boolean {
    return (
      this.firestoreOverride === null ||
      getDatabaseGuardState().blocked ||
      (!this.firestoreDb && (process.env.NODE_ENV === 'production' || isIsolatedTestEnv))
    );
  }

  private storePaymentInMemoryCache(rec: PaymentRecord, docId?: string): void {
    if (!rec) return;
    if (docId) {
      this.db.payments[docId] = rec;
    }
    if (rec.orderId && rec.orderId !== rec.subscriptionId) {
      this.db.payments[rec.orderId] = rec;
    } else if (rec.orderId && !this.db.payments[rec.orderId]) {
      this.db.payments[rec.orderId] = rec;
    }
    if (rec.paymentId && rec.paymentId.startsWith('pay_')) {
      this.db.payments[rec.paymentId] = rec;
    }
    if (rec.subscriptionId && !this.db.payments[rec.subscriptionId]) {
      this.db.payments[rec.subscriptionId] = rec;
    }
  }

  public getCatalogueStatus(): 'READY' | 'EMPTY' | 'OFFLINE' {
    return this.catalogueStatus;
  }

  public getCatalogRevision(): number {
    return this.catalogRevision;
  }

  public getLastCatalogSyncAt(): string | null {
    return this.lastCatalogSyncAt;
  }

  public getRawFirestoreTemplatesCount(): number | null {
    return this.rawFirestoreTemplatesCount;
  }

  public getDeletedTombstonesCount(): number {
    return Array.isArray(this.db.deletedTemplateIds) ? this.db.deletedTemplateIds.length : 0;
  }

  public getQuarantinedTemplatesCount(): number {
    return this.getQuarantinedTemplates().length;
  }

  public getDatabaseGuardState(): DatabaseGuardState {
    return getDatabaseGuardState();
  }

  public async bumpCatalogRevision(): Promise<number> {
    this.catalogRevision += 1;
    this.lastCatalogCheckTime = Date.now();
    if (adminFirestoreDb) {
      try {
        await adminFirestoreDb.collection('config').doc('catalog_metadata').set({
          revision: this.catalogRevision,
          lastUpdatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (err: any) {
        console.warn('[Database] Failed to bump catalog metadata revision:', err.message);
      }
    }
    return this.catalogRevision;
  }

  public async syncCatalogIfStale(force = false): Promise<void> {
    if (!adminFirestoreDb || isIsolatedTestEnv) return;
    const now = Date.now();
    // Throttle checks to once every 2 seconds unless forced
    if (!force && (now - this.lastCatalogCheckTime < 2000)) {
      return;
    }
    this.lastCatalogCheckTime = now;
    try {
      const metaDoc = await adminFirestoreDb.collection('config').doc('catalog_metadata').get();
      if (metaDoc.exists) {
        const data = metaDoc.data();
        const remoteRev = typeof data?.revision === 'number' ? data.revision : 0;
        if (remoteRev > 0 && remoteRev !== this.catalogRevision) {
          console.log(`[Database] Detected remote catalog revision ${remoteRev} != local ${this.catalogRevision}. Reloading templates & banners...`);
          await this.reloadTemplatesFromFirestore();
          this.catalogRevision = remoteRev;
        }
      }
    } catch (err: any) {
      // 5 NOT_FOUND: When 'config/catalog_metadata' has not been created yet in Firestore (initial clean state),
      // or if the Firestore database is currently unseeded/offline, treat local catalog as current without noisy logs.
      const errMsg = String(err?.message || err?.details || err || '');
      if (
        err?.code === 5 ||
        err?.status === 5 ||
        errMsg.includes('5 NOT_FOUND') ||
        errMsg.includes('NOT_FOUND') ||
        errMsg.includes('not found')
      ) {
        return;
      }
      console.warn('[Database] syncCatalogIfStale check failed:', errMsg);
    }
  }

  constructor(customDbFile?: string, options?: { firestoreOverride?: any; persistToDisk?: boolean }) {
    this.firestoreOverride = options?.firestoreOverride;
    this.persistToDisk = options?.persistToDisk ?? true;
    this.dbFilePath = customDbFile || DB_FILE;
    if (this.firestoreOverride !== undefined && !this.persistToDisk) {
      this.db = {
        users: {},
        authIdentities: {},
        wallets: {},
        creditGrants: [],
        transactions: [],
        generations: [],
        jobs: [],
        payments: {},
        subscriptions: {},
        templates: [],
        deletedTemplateIds: [],
        banners: [],
        faceSwapDemoVideoUrl: '',
        faceSwapScenes: [],
        userLikes: {},
        processedWebhooks: [],
        reports: [],
        adminTestRuns: [],
        pricingBanner: null,
        categoryPrompts: { ...DEFAULT_CATEGORY_PROMPTS },
        adminLogs: [],
        fxCache: null,
        ownerOmniTests: [],
        customFaceSwapCategories: [],
        faceSwapCategoryOrder: [],
        customerFeedback: [],
        faceSwapTutorial: undefined,
        tutorialsByPlacement: createEmptyTutorialsByPlacement(),
        tutorialGuidesByPlacement: createEmptyTutorialGuidesByPlacement(),
        avatarProfiles: {},
        avatarConsentAudits: [],
        avatarAudioRights: {},
        avatarIdempotencyLocks: {},
        accountDeletions: {},
        restrictedSubscriptions: {},
        generationGate: {
          customerGenerationPaused: false,
          reason: 'Customer generation is active.',
          updatedAt: new Date().toISOString()
        },
        avatarHeadSwapGate: {
          headSwapEnabled: true,
          reason: 'Custom Look AI Avatar (Two-Photo Head Swap) is active.',
          dailyLimitPerUser: 3,
          ownerSpendLimitUsd: 25,
          updatedAt: new Date().toISOString()
        },
        avatarHeadSwapDailyQuotas: {},
        avatarHeadSwapUsageLogs: []
      };
      this.readyPromise = Promise.resolve();
      return;
    }
    this.db = this.init();
    if (this.firestoreDb && !isIsolatedTestEnv) {
      this.readyPromise = this.loadAuthoritativeFromFirestore().catch((err: any) => {
        this.reportBackgroundFirestoreError('startup_ready_promise', err, { critical: true });
      });
    } else {
      this.readyPromise = Promise.resolve();
    }
  }

  public async loadAuthoritativeFromFirestore(): Promise<void> {
    const fsDb = this.firestoreDb;
    if (!fsDb) return;
    try {
      const tombstonePromise = fsDb
        .collection('config')
        .doc('deleted_template_ids')
        .get()
        .then((doc: any) => ({ ok: true as const, doc }))
        .catch((delErr: any) => {
          this.reportBackgroundFirestoreError('startup_deleted_tombstones', delErr, { critical: true });
          return { ok: false as const, doc: null };
        });

      const optionalGet = <T = any>(promise: Promise<T>): Promise<T | null> =>
        promise.catch((err: any) => {
          this.reportBackgroundFirestoreError('startup_optional_doc_get', err, { critical: false });
          return null;
        });

      const [
        walletsSnap,
        usersSnap,
        authSnap,
        grantsSnap,
        txSnap,
        genSnap,
        subsSnap,
        paySnap,
        webhooksSnap,
        likesSnap,
        tombstoneResult,
        tplSnap,
        bannerDoc,
        demoDoc,
        scenesDoc,
        promptsDoc,
        pricingBannerDoc,
        gateDoc,
        logsSnap,
        metaDoc,
        faceSwapCatsDoc,
        feedbackSnap,
        tutorialDoc,
        tutorialsMapDoc,
        avatarProfilesSnap,
        avatarConsentAuditsSnap,
        avatarAudioRightsSnap,
        accountDeletionsSnap
      ] = await Promise.all([
        fsDb.collection('wallets').get(),
        fsDb.collection('users').get(),
        fsDb.collection('auth_identities').get(),
        fsDb.collection('credit_grants').get(),
        fsDb.collection('transactions').get(),
        fsDb.collection('generations').get(),
        fsDb.collection('subscriptions').get(),
        fsDb.collection('payments').get(),
        fsDb.collection('processed_webhooks').get(),
        fsDb.collection('user_likes').get(),
        tombstonePromise,
        fsDb.collection('templates').get(),
        optionalGet(fsDb.collection('config').doc('banners').get()),
        optionalGet(fsDb.collection('config').doc('faceswap_demo').get()),
        optionalGet(fsDb.collection('config').doc('faceswap_scenes').get()),
        optionalGet(fsDb.collection('config').doc('category_prompts').get()),
        optionalGet(fsDb.collection('config').doc('pricing_banner').get()),
        optionalGet(fsDb.collection('config').doc('generation_gate').get()),
        optionalGet(fsDb.collection('admin_logs').get()),
        optionalGet(fsDb.collection('config').doc('catalog_metadata').get()),
        optionalGet(fsDb.collection('config').doc('faceswap_categories').get()),
        optionalGet(fsDb.collection('customer_feedback').orderBy('createdAt', 'desc').limit(150).get()),
        optionalGet(fsDb.collection('config').doc('faceswap_tutorial').get()),
        optionalGet(fsDb.collection('config').doc('tutorials_by_placement').get()),
        optionalGet(fsDb.collection('avatar_profiles').get()),
        optionalGet(fsDb.collection('avatar_consent_audits').get()),
        optionalGet(fsDb.collection('avatar_audio_rights').get()),
        optionalGet(fsDb.collection('account_deletions').get())
      ]);

      // 1. Wallets
      walletsSnap.forEach((d: any) => {
        this.db.wallets[d.id] = d.data();
      });

      // 2. Users (Server Authoritative Admin Role Assignment for Allowlisted Emails)
      usersSnap.forEach((d: any) => {
        const u = d.data() as UserProfile;
        if (u && isAuthorizedAdminEmail(u.email)) {
          u.role = 'admin';
        }
        this.db.users[d.id] = u;
      });

      // 3. Auth Identities (Server Authoritative)
      authSnap.forEach((d: any) => {
        this.db.authIdentities[d.id] = d.data();
      });

      // 4. Credit Grants (FIFO Expiry Ledger)
      if (!grantsSnap.empty) {
        const grants: CreditGrant[] = [];
        grantsSnap.forEach((d: any) => {
          grants.push(d.data() as CreditGrant);
        });
        this.db.creditGrants = grants;
      }

      // 5. Transactions
      if (!txSnap.empty) {
        const txs: CreditTransaction[] = [];
        txSnap.forEach((d: any) => {
          txs.push(d.data() as CreditTransaction);
        });
        this.db.transactions = txs;
      }

      // 6. Generations & Jobs
      if (!genSnap.empty) {
        const gens: Generation[] = [];
        genSnap.forEach((d: any) => {
          gens.push(d.data() as Generation);
        });
        this.db.generations = gens;
      }

      // 7. Subscriptions
      subsSnap.forEach((d: any) => {
        this.db.subscriptions[d.id] = d.data();
      });

      // 8. Payments
      paySnap.forEach((d: any) => {
        this.db.payments[d.id] = d.data();
      });

      // 9. Processed Webhook Events (Idempotency Ledger)
      const webhookEvents: string[] = [];
      webhooksSnap.forEach((d: any) => {
        webhookEvents.push(d.id);
      });
      if (webhookEvents.length > 0) {
        this.db.processedWebhooks = Array.from(new Set([...this.db.processedWebhooks, ...webhookEvents]));
      }

      // 10. User Likes
      likesSnap.forEach((d: any) => {
        this.db.userLikes[d.id] = d.data()?.templateIds || [];
      });

      // 11. Templates (Authoritative sync with tombstone filtering)
      let tombstoneFetchSuccess = false;
      if (tombstoneResult.ok && tombstoneResult.doc) {
        const deletedDoc = tombstoneResult.doc;
        if (deletedDoc.exists && Array.isArray(deletedDoc.data()?.ids)) {
          this.db.deletedTemplateIds = [...deletedDoc.data()!.ids];
        } else {
          this.db.deletedTemplateIds = [];
        }
        tombstoneFetchSuccess = true;
      }

      if (tombstoneFetchSuccess) {
        const deletedIds = new Set(this.db.deletedTemplateIds || []);
        this.rawFirestoreTemplatesCount = tplSnap.size;
        const firestoreTemplates: Template[] = [];
        if (!tplSnap.empty) {
          tplSnap.forEach((d: any) => {
            firestoreTemplates.push(d.data() as Template);
          });
        }
        // Production Resilience: In live environments (!isIsolatedTestEnv), templates strictly originate from Firestore documents without merging legacy hardcoded seeds.
        const templateMap = new Map<string, Template>();
        if (isIsolatedTestEnv) {
          SEED_TEMPLATES.forEach(t => {
            if (!deletedIds.has(t.id) && validateTemplate(t).isValid) templateMap.set(t.id, t);
          });
        }
        (this.db.templates || []).forEach(t => {
          if (!deletedIds.has(t.id) && (validateTemplate(t).isValid || isPersistableDraftTemplate(t))) templateMap.set(t.id, t);
        });
        firestoreTemplates.forEach(t => {
          if (!deletedIds.has(t.id)) {
            const v = validateTemplate(t);
            if (v.isValid || isPersistableDraftTemplate(t)) {
              templateMap.set(t.id, t);
            } else {
              if (!this.quarantinedTemplates.some(q => q.template?.id === t.id)) {
                this.quarantinedTemplates.push({
                  template: t,
                  reason: v.reason || 'Invalid remote template record',
                  quarantinedAt: new Date().toISOString()
                });
              }
            }
          }
        });
        this.db.templates = Array.from(templateMap.values());
        if (!isIsolatedTestEnv) {
          this.catalogueStatus = this.db.templates.length > 0 ? 'READY' : 'EMPTY';
        }
      } else {
        console.warn('[Database] Preserving existing safe in-memory template catalog without merging seeds to prevent reviving deleted templates.');
      }

      // Note: We intentionally DO NOT auto-run recoverOrphanedTemplatesFromR2() on startup.
      // Orphan recovery is strictly run manually via Admin "Scan & Recover R2" to prevent resurrecting deleted templates.

      // 12. App Config (Banners, Demo Video, Face Swap Scenes)
      if (bannerDoc?.exists && bannerDoc.data()?.banners) {
        this.db.banners = bannerDoc.data().banners;
      }
      if (demoDoc?.exists && demoDoc.data()?.demoVideoUrl) {
        this.db.faceSwapDemoVideoUrl = demoDoc.data().demoVideoUrl;
      }
      if (tutorialDoc?.exists && tutorialDoc.data()) {
        const td = tutorialDoc.data() as Partial<FaceSwapTutorialVideoConfig>;
        this.db.faceSwapTutorial = {
          videoUrl: typeof td.videoUrl === 'string' ? td.videoUrl.trim() : '',
          isPublished: Boolean(td.isPublished && td.videoUrl),
          ...(td.title ? { title: td.title } : {}),
          ...(td.storageProvider === 'cloudflare_r2' ? { storageProvider: 'cloudflare_r2' as const } : {}),
          ...(td.r2Key ? { r2Key: td.r2Key } : {}),
          ...(td.fileId ? { fileId: td.fileId } : {}),
          ...(td.updatedAt ? { updatedAt: td.updatedAt } : {}),
          ...(td.updatedBy ? { updatedBy: td.updatedBy } : {})
        };
      }
      this.db.tutorialsByPlacement = normalizeTutorialsByPlacement(
        tutorialsMapDoc?.exists ? tutorialsMapDoc.data()?.placements || tutorialsMapDoc.data() : undefined,
        this.db.faceSwapTutorial
      );
      this.db.tutorialGuidesByPlacement = normalizeTutorialGuidesByPlacement(
        tutorialsMapDoc?.exists ? tutorialsMapDoc.data()?.guides : undefined
      );
      if (scenesDoc?.exists && scenesDoc.data()?.scenes) {
        const firestoreScenes: FaceSwapScene[] = scenesDoc.data().scenes;
        const sceneMap = new Map<string, FaceSwapScene>();
        SEED_FACE_SWAP_SCENES.forEach(s => sceneMap.set(s.id, applySeedFaceSwapScene(s)));
        (this.db.faceSwapScenes || []).forEach(s => sceneMap.set(s.id, s));
        firestoreScenes.forEach(s => sceneMap.set(s.id, s));
        const syncedScenes = Array.from(sceneMap.values()).map(s => {
          if (s.id === 'fsv_trending_dance_stage' && s.title === 'Viral Instagram Dance Sequence') {
            return { ...s, title: 'Viral Instagram Reels Sequence' };
          }
          return s;
        });
        this.db.faceSwapScenes = syncedScenes;
      }
      if (promptsDoc?.exists && promptsDoc.data()?.prompts) {
        this.db.categoryPrompts = {
          ...DEFAULT_CATEGORY_PROMPTS,
          ...promptsDoc.data().prompts
        };
      }
      if (pricingBannerDoc?.exists && pricingBannerDoc.data()) {
        this.db.pricingBanner = pricingBannerDoc.data() as PricingBannerConfig;
      }
      if (gateDoc?.exists && gateDoc.data()) {
        const gd = gateDoc.data() as Partial<CustomerGenerationGateConfig>;
        this.db.generationGate = {
          customerGenerationPaused: gd.customerGenerationPaused !== undefined ? Boolean(gd.customerGenerationPaused) : false,
          reason: gd.reason || (gd.customerGenerationPaused ? 'Temporary maintenance: Paid customer generations are paused.' : 'Customer generation is active.'),
          updatedAt: gd.updatedAt || new Date().toISOString(),
          updatedBy: gd.updatedBy
        };
      }

      // 13. Admin Activity Logs
      if (logsSnap && !logsSnap.empty) {
        const loadedLogs: AdminActivityLog[] = [];
        logsSnap.forEach((d: any) => {
          loadedLogs.push(d.data() as AdminActivityLog);
        });
        this.db.adminLogs = loadedLogs.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      }

      // 14. Hydrate Catalog Metadata Revision on startup
      if (metaDoc?.exists && typeof metaDoc.data()?.revision === 'number') {
        this.catalogRevision = metaDoc.data()!.revision;
      }

      // 15. Hydrate Custom FaceSwap Categories, Category Order & Customer Feedback
      if (faceSwapCatsDoc?.exists) {
        const fsCatsData = faceSwapCatsDoc.data() || {};
        if (Array.isArray(fsCatsData.categories)) {
          this.db.customFaceSwapCategories = fsCatsData.categories.filter(
            (c: any) => typeof c === 'string' && c.trim().length > 0
          );
        }
        if (Array.isArray(fsCatsData.categoryOrder)) {
          this.db.faceSwapCategoryOrder = fsCatsData.categoryOrder
            .filter((c: any) => typeof c === 'string' && c.trim().length > 0)
            .map((c: string) => c.trim());
        }
      }
      if (feedbackSnap && !feedbackSnap.empty) {
        const loadedFeedback: CustomerFeedback[] = [];
        feedbackSnap.forEach((d: any) => {
          loadedFeedback.push(d.data() as CustomerFeedback);
        });
        this.db.customerFeedback = loadedFeedback.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      }

      // 16. Hydrate AI Avatar Studio Profiles, Consent Audits & Audio Rights Audits
      if (avatarProfilesSnap && !avatarProfilesSnap.empty) {
        const profilesMap: Record<string, AiAvatarProfile> = { ...(this.db.avatarProfiles || {}) };
        avatarProfilesSnap.forEach((d: any) => {
          const p = d.data() as AiAvatarProfile;
          if (p?.id) profilesMap[p.id] = p;
        });
        this.db.avatarProfiles = profilesMap;
      }
      if (avatarConsentAuditsSnap && !avatarConsentAuditsSnap.empty) {
        const audits: AiAvatarConsentRecord[] = [];
        avatarConsentAuditsSnap.forEach((d: any) => {
          audits.push(d.data() as AiAvatarConsentRecord);
        });
        this.db.avatarConsentAudits = audits;
      }
      if (avatarAudioRightsSnap && !avatarAudioRightsSnap.empty) {
        const rightsMap: Record<string, AiAvatarAudioRightsConsent> = { ...(this.db.avatarAudioRights || {}) };
        avatarAudioRightsSnap.forEach((d: any) => {
          const r = d.data() as AiAvatarAudioRightsConsent;
          if (d.id) rightsMap[d.id] = r;
        });
        this.db.avatarAudioRights = rightsMap;
      }
      if (accountDeletionsSnap && !accountDeletionsSnap.empty) {
        const delMap: Record<string, AccountDeletionRecord> = { ...(this.db.accountDeletions || {}) };
        accountDeletionsSnap.forEach((d: any) => {
          const rec = d.data() as AccountDeletionRecord;
          if (d.id && rec) delMap[d.id] = rec;
        });
        this.db.accountDeletions = delMap;
      }

      if (!isIsolatedTestEnv) {
        this.catalogueStatus = this.db.templates.length > 0 ? 'READY' : 'EMPTY';
      }
      runtimeDbGuardState.lastFirestoreError = null;
      this.lastCatalogSyncAt = new Date().toISOString();
      console.log('[Database] Complete authoritative state synchronized from Firestore');
    } catch (err: any) {
      if (!isIsolatedTestEnv) {
        this.catalogueStatus = 'OFFLINE';
      }
      this.reportBackgroundFirestoreError('loadAuthoritativeFromFirestore', err, { critical: true });
    }
  }

  /**
   * Safe targeted catalog refresh from Firestore.
   * Only reloads templates, Face Swap scenes, banners, and prompts without disturbing
   * active user sessions, wallets, transactions, or generation job state.
   */
  public async refreshCatalogFromFirestore(): Promise<{
    templatesCount: number;
    faceSwapScenesCount: number;
    bannersCount: number;
  }> {
    if (!adminFirestoreDb) {
      throw new Error('Firestore connection is not available to refresh catalog.');
    }

    // 1. Templates
    // Fetch deleted_template_ids doc from Firestore first (authoritative reconciliation)
    try {
      const deletedDoc = await adminFirestoreDb.collection('config').doc('deleted_template_ids').get();
      if (deletedDoc.exists && Array.isArray(deletedDoc.data()?.ids)) {
        this.db.deletedTemplateIds = [...deletedDoc.data()!.ids];
      } else {
        this.db.deletedTemplateIds = [];
      }
    } catch (delErr: any) {
      console.error('[Database Critical] Fetch deleted_template_ids error during refresh:', delErr.message);
      throw new Error(`Failed to fetch authoritative deleted template tombstones from Firestore: ${delErr.message}. Catalog refresh halted to prevent reviving deleted templates.`);
    }
    const deletedIds = new Set(this.db.deletedTemplateIds || []);

    const tplSnap = await adminFirestoreDb.collection('templates').get();
    this.rawFirestoreTemplatesCount = tplSnap.size;
    const firestoreTemplates: Template[] = [];
    if (!tplSnap.empty) {
      tplSnap.forEach((d: any) => {
        firestoreTemplates.push(d.data() as Template);
      });
    }
    const templateMap = new Map<string, Template>();
    if (isIsolatedTestEnv) {
      SEED_TEMPLATES.forEach(t => {
        if (!deletedIds.has(t.id) && validateTemplate(t).isValid) templateMap.set(t.id, t);
      });
    }
    (this.db.templates || []).forEach(t => {
      if (!deletedIds.has(t.id) && (validateTemplate(t).isValid || isPersistableDraftTemplate(t))) templateMap.set(t.id, t);
    });
    firestoreTemplates.forEach(t => {
      if (!deletedIds.has(t.id)) {
        const v = validateTemplate(t);
        if (v.isValid || isPersistableDraftTemplate(t)) {
          templateMap.set(t.id, t);
        } else {
          if (!this.quarantinedTemplates.some(q => q.template?.id === t.id)) {
            this.quarantinedTemplates.push({
              template: t,
              reason: v.reason || 'Invalid remote template record',
              quarantinedAt: new Date().toISOString()
            });
          }
        }
      }
    });
    this.db.templates = Array.from(templateMap.values());
    if (!isIsolatedTestEnv) {
      this.catalogueStatus = this.db.templates.length > 0 ? 'READY' : 'EMPTY';
    }

    // 2. Face Swap Scenes & Config
    try {
      const scenesDoc = await adminFirestoreDb.collection('config').doc('faceswap_scenes').get();
      if (scenesDoc.exists && scenesDoc.data()?.scenes) {
        const firestoreScenes: FaceSwapScene[] = scenesDoc.data().scenes;
        const sceneMap = new Map<string, FaceSwapScene>();
        SEED_FACE_SWAP_SCENES.forEach(s => sceneMap.set(s.id, applySeedFaceSwapScene(s)));
        (this.db.faceSwapScenes || []).forEach(s => sceneMap.set(s.id, s));
        firestoreScenes.forEach(s => sceneMap.set(s.id, s));
        this.db.faceSwapScenes = Array.from(sceneMap.values()).map(s => {
          if (s.id === 'fsv_trending_dance_stage' && s.title === 'Viral Instagram Dance Sequence') {
            return { ...s, title: 'Viral Instagram Reels Sequence' };
          }
          return s;
        });
      }

      // 3. Home Banners
      const bannerDoc = await adminFirestoreDb.collection('config').doc('banners').get();
      if (bannerDoc.exists && bannerDoc.data()?.banners) {
        this.db.banners = bannerDoc.data().banners;
      }

      // 4. Face Swap Demo Video & Create Own Tutorial Video
      const demoDoc = await adminFirestoreDb.collection('config').doc('faceswap_demo').get();
      if (demoDoc.exists && demoDoc.data()?.demoVideoUrl) {
        this.db.faceSwapDemoVideoUrl = demoDoc.data().demoVideoUrl;
      }
      try {
        const tutorialDoc = await adminFirestoreDb.collection('config').doc('faceswap_tutorial').get();
        if (tutorialDoc.exists && tutorialDoc.data()) {
          const td = tutorialDoc.data() as Partial<FaceSwapTutorialVideoConfig>;
          this.db.faceSwapTutorial = {
            videoUrl: typeof td.videoUrl === 'string' ? td.videoUrl.trim() : '',
            isPublished: Boolean(td.isPublished && td.videoUrl),
            ...(td.title ? { title: td.title } : {}),
            ...(td.storageProvider === 'cloudflare_r2' ? { storageProvider: 'cloudflare_r2' as const } : {}),
            ...(td.r2Key ? { r2Key: td.r2Key } : {}),
            ...(td.fileId ? { fileId: td.fileId } : {}),
            ...(td.updatedAt ? { updatedAt: td.updatedAt } : {}),
            ...(td.updatedBy ? { updatedBy: td.updatedBy } : {})
          };
        }
      } catch {}
      try {
        const tutorialsMapDoc = await adminFirestoreDb.collection('config').doc('tutorials_by_placement').get();
        this.db.tutorialsByPlacement = normalizeTutorialsByPlacement(
          tutorialsMapDoc?.exists ? tutorialsMapDoc.data()?.placements || tutorialsMapDoc.data() : undefined,
          this.db.faceSwapTutorial
        );
        this.db.tutorialGuidesByPlacement = normalizeTutorialGuidesByPlacement(
          tutorialsMapDoc?.exists ? tutorialsMapDoc.data()?.guides : undefined
        );
      } catch {}

      // 5. Pricing Banner Pool
      const pricingBannerDoc = await adminFirestoreDb.collection('config').doc('pricing_banner').get();
      if (pricingBannerDoc.exists && pricingBannerDoc.data()) {
        this.db.pricingBanner = pricingBannerDoc.data() as PricingBannerConfig;
      }

      // 6. Category Prompts
      const promptsDoc = await adminFirestoreDb.collection('config').doc('category_prompts').get();
      if (promptsDoc.exists && promptsDoc.data()?.prompts) {
        this.db.categoryPrompts = {
          ...DEFAULT_CATEGORY_PROMPTS,
          ...promptsDoc.data().prompts
        };
      }
      // 7. Catalog Metadata Revision & FaceSwap Categories Order
      try {
        const metaDoc = await adminFirestoreDb.collection('config').doc('catalog_metadata').get();
        if (metaDoc.exists && typeof metaDoc.data()?.revision === 'number') {
          this.catalogRevision = metaDoc.data()!.revision;
        }
      } catch {}
      try {
        const faceSwapCatsDoc = await adminFirestoreDb.collection('config').doc('faceswap_categories').get();
        if (faceSwapCatsDoc.exists && faceSwapCatsDoc.data()) {
          const fsCatsData = faceSwapCatsDoc.data()!;
          if (Array.isArray(fsCatsData.categories)) {
            this.db.customFaceSwapCategories = fsCatsData.categories
              .filter((c: any) => typeof c === 'string' && c.trim().length > 0)
              .map((c: string) => c.trim());
          }
          if (Array.isArray(fsCatsData.categoryOrder)) {
            this.db.faceSwapCategoryOrder = fsCatsData.categoryOrder
              .filter((c: any) => typeof c === 'string' && c.trim().length > 0)
              .map((c: string) => c.trim());
          }
        }
      } catch {}
    } catch (cfgErr: any) {
      console.warn('[Database] Catalog config docs note during targeted refresh:', cfgErr.message);
    }

    this.lastCatalogSyncAt = new Date().toISOString();
    this.save();
    console.log('[Database] Targeted catalog & scene sync completed from Firestore');
    return {
      templatesCount: this.db.templates.length,
      faceSwapScenesCount: this.db.faceSwapScenes.length,
      bannersCount: this.db.banners.length
    };
  }

  public async reloadTemplatesFromFirestore(): Promise<any> {
    return this.refreshCatalogFromFirestore();
  }

  private init(): ProductionDatabaseSchema {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(this.dbFilePath)) {
        const raw = fs.readFileSync(this.dbFilePath, 'utf-8');
        const parsed = JSON.parse(raw);
        parsed.users = parsed.users || {};
        parsed.authIdentities = parsed.authIdentities || {};
        parsed.wallets = parsed.wallets || {};
        parsed.creditGrants = parsed.creditGrants || [];
        parsed.transactions = parsed.transactions || [];
        parsed.generations = parsed.generations || [];
        parsed.jobs = parsed.jobs || [];
        parsed.payments = parsed.payments || {};
        parsed.subscriptions = parsed.subscriptions || {};
        const deletedIds = new Set(parsed.deletedTemplateIds || []);
        const tplMap = new Map<string, Template>();
        if (isIsolatedTestEnv) {
          SEED_TEMPLATES.forEach(t => {
            if (!deletedIds.has(t.id) && validateTemplate(t).isValid) tplMap.set(t.id, t);
          });
        }
        (parsed.templates || []).forEach((t: Template) => {
          if (!deletedIds.has(t.id)) {
            const v = validateTemplate(t);
            if (v.isValid || isPersistableDraftTemplate(t)) {
              tplMap.set(t.id, t);
            } else {
              if (!this.quarantinedTemplates.some(q => q.template?.id === t.id)) {
                this.quarantinedTemplates.push({
                  template: t,
                  reason: v.reason || 'Invalid initial template record',
                  quarantinedAt: new Date().toISOString()
                });
              }
            }
          }
        });
        parsed.templates = Array.from(tplMap.values());
        parsed.banners = Array.isArray(parsed.banners) ? parsed.banners : (isIsolatedTestEnv ? [...HOME_HERO_BANNERS] : []);
        parsed.faceSwapDemoVideoUrl = parsed.faceSwapDemoVideoUrl || 'https://assets.mixkit.co/videos/preview/mixkit-girl-dancing-happy-in-a-field-of-yellow-flowers-40277-large.mp4';
        
        const sceneMap = new Map<string, FaceSwapScene>();
        SEED_FACE_SWAP_SCENES.forEach(s => sceneMap.set(s.id, applySeedFaceSwapScene(s)));
        (parsed.faceSwapScenes || []).forEach((s: FaceSwapScene) => {
          if (s.id === 'fsv_trending_dance_stage' && s.title === 'Viral Instagram Dance Sequence') {
            s.title = 'Viral Instagram Reels Sequence';
          }
          sceneMap.set(s.id, s);
        });
        parsed.faceSwapScenes = Array.from(sceneMap.values());

        parsed.userLikes = parsed.userLikes || {};
        parsed.processedWebhooks = parsed.processedWebhooks || [];
        parsed.reports = parsed.reports || [];
        parsed.adminTestRuns = parsed.adminTestRuns || [];
        parsed.pricingBanner = parsed.pricingBanner || null;
        parsed.categoryPrompts = { ...DEFAULT_CATEGORY_PROMPTS, ...(parsed.categoryPrompts || {}) };
        parsed.adminLogs = parsed.adminLogs || [];
        parsed.fxCache = parsed.fxCache || null;
        parsed.ownerOmniTests = parsed.ownerOmniTests || [];
        parsed.customFaceSwapCategories = Array.isArray(parsed.customFaceSwapCategories) ? parsed.customFaceSwapCategories : [];
        parsed.faceSwapCategoryOrder = Array.isArray(parsed.faceSwapCategoryOrder) ? parsed.faceSwapCategoryOrder : [];
        parsed.customerFeedback = Array.isArray(parsed.customerFeedback) ? parsed.customerFeedback : [];
        parsed.faceSwapTutorial = parsed.faceSwapTutorial || undefined;
        parsed.tutorialsByPlacement = normalizeTutorialsByPlacement(parsed.tutorialsByPlacement, parsed.faceSwapTutorial);
        parsed.avatarProfiles = parsed.avatarProfiles || {};
        parsed.avatarConsentAudits = Array.isArray(parsed.avatarConsentAudits) ? parsed.avatarConsentAudits : [];
        parsed.avatarAudioRights = parsed.avatarAudioRights || {};
        parsed.avatarIdempotencyLocks = parsed.avatarIdempotencyLocks || {};
        parsed.generationGate = parsed.generationGate || {
          customerGenerationPaused: false,
          reason: 'Customer generation is active.',
          updatedAt: new Date().toISOString()
        };
        return parsed;
      }
    } catch (err) {
      console.warn('[Database] Initializing fresh store:', err);
    }

    // Clean initial state: zero fake users, zero fake generations
    return {
      users: {},
      authIdentities: {},
      wallets: {},
      creditGrants: [],
      transactions: [],
      generations: [],
      jobs: [],
      payments: {},
      subscriptions: {},
      templates: isIsolatedTestEnv ? [...SEED_TEMPLATES] : [],
      banners: isIsolatedTestEnv ? [...HOME_HERO_BANNERS] : [],
      faceSwapDemoVideoUrl: 'https://assets.mixkit.co/videos/preview/mixkit-girl-dancing-happy-in-a-field-of-yellow-flowers-40277-large.mp4',
      faceSwapScenes: SEED_FACE_SWAP_SCENES.map(applySeedFaceSwapScene),
      userLikes: {},
      processedWebhooks: [],
      reports: [],
      adminTestRuns: [],
      pricingBanner: null,
      categoryPrompts: { ...DEFAULT_CATEGORY_PROMPTS },
      adminLogs: [],
      fxCache: null,
      ownerOmniTests: [],
      customFaceSwapCategories: [],
      faceSwapCategoryOrder: [],
      customerFeedback: [],
      faceSwapTutorial: undefined,
      avatarProfiles: {},
      avatarConsentAudits: [],
      avatarAudioRights: {},
      avatarIdempotencyLocks: {},
      accountDeletions: {},
      restrictedSubscriptions: {},
      generationGate: {
        customerGenerationPaused: false,
        reason: 'Customer generation is active.',
        updatedAt: new Date().toISOString()
      },
      avatarHeadSwapGate: {
        headSwapEnabled: true,
        reason: 'Custom Look AI Avatar (Two-Photo Head Swap) is active.',
        dailyLimitPerUser: 3,
        ownerSpendLimitUsd: 25,
        updatedAt: new Date().toISOString()
      },
      avatarHeadSwapDailyQuotas: {},
      avatarHeadSwapUsageLogs: []
    };
  }

  public save(): void {
    if (!this.persistToDisk) return;
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const tempFile = path.join(DATA_DIR, `db_${Date.now()}_tmp_${crypto.randomBytes(3).toString('hex')}.json`);
      fs.writeFileSync(tempFile, JSON.stringify(this.db, null, 2), 'utf-8');
      fs.renameSync(tempFile, this.dbFilePath);
    } catch (err) {
      console.error('[Database] Failed to save database:', err);
    }
  }

  public get raw(): ProductionDatabaseSchema {
    return this.db;
  }

  /* =========================================================================
     FIRESTORE SYNC HELPERS
  ========================================================================= */
  public async syncToFirestore(
    collectionName: string,
    docId: string,
    data: any
  ): Promise<{ success: boolean; cloudPersisted: boolean; error?: string }> {
    const fsDb = this.firestoreDb;
    if (!fsDb) {
      return { success: false, cloudPersisted: false, error: 'Firestore Admin SDK not connected' };
    }
    let sanitized: any;
    try {
      sanitized =
        collectionName === 'templates' && data && typeof data === 'object'
          ? normalizeTemplateForFirestore(data as Template)
          : normalizePlainFirestoreValue(data, { stripDataUrls: false, maxStringBytes: FIRESTORE_SAFE_STRING_BYTES });
    } catch (prepErr: any) {
      const prepMessage = sanitizeFirestoreErrorString(prepErr);
      this.reportBackgroundFirestoreError(`prepare:${collectionName}/${docId}`, prepMessage, { critical: true });
      return { success: false, cloudPersisted: false, error: prepMessage };
    }
    const isCritical = ['auth_identities', 'users', 'wallets', 'templates'].includes(collectionName);
    const maxAttempts = isCritical ? 3 : 1;
    const isDurableLedger = ['generations', 'payments', 'subscriptions'].includes(collectionName);
    const effectiveMaxAttempts = collectionName === 'media_metadata' ? 2 : (isDurableLedger ? 3 : maxAttempts);

    for (let attempt = 1; attempt <= effectiveMaxAttempts; attempt++) {
      try {
        await fsDb.collection(collectionName).doc(docId).set(sanitized, { merge: true });
        return { success: true, cloudPersisted: true };
      } catch (err: any) {
        if (attempt === effectiveMaxAttempts) {
          this.reportBackgroundFirestoreError(`set:${collectionName}/${docId}`, err, { critical: isCritical || isDurableLedger });
          return { success: false, cloudPersisted: false, error: sanitizeFirestoreErrorString(err) };
        }
        const delay = attempt * 150;
        console.warn(`[Firestore Sync Retry] ${collectionName}/${docId} attempt ${attempt} failed: ${sanitizeFirestoreErrorString(err)}. Retrying in ${delay}ms...`);
        await new Promise((r) => setTimeout(r, delay));
      }
    }
    return { success: false, cloudPersisted: false, error: 'Firestore sync failed' };
  }

  private async deleteFromFirestore(collectionName: string, docId: string): Promise<void> {
    const fsDb = this.firestoreDb;
    if (!fsDb) return;
    try {
      await fsDb.collection(collectionName).doc(docId).delete();
    } catch (err: any) {
      this.reportBackgroundFirestoreError(`delete:${collectionName}/${docId}`, err, { critical: false });
    }
  }

  /* =========================================================================
     USERS & AUTH
  ========================================================================= */
  public getUser(userId: string): UserProfile | null {
    return this.db.users[userId] || null;
  }

  public async getUserAuthoritative(userId: string): Promise<UserProfile | null> {
    if (!userId) return null;
    const local = this.getUser(userId);
    if (local) return local;

    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const docSnap = await fsDb.collection('users').doc(userId).get();
        if (docSnap.exists) {
          const user = docSnap.data() as UserProfile;
          this.db.users[userId] = user;
          return user;
        }
      } catch (err: any) {
        console.warn('[Firestore] getUserAuthoritative lookup note:', err?.message || err);
      }
    }
    return null;
  }

  public getUserByFirebaseUid(firebaseUid: string): UserProfile | null {
    for (const [userId, identity] of Object.entries(this.db.authIdentities)) {
      if (identity.firebaseUid === firebaseUid) {
        return this.db.users[userId] || null;
      }
    }
    return null;
  }

  public async getUserByFirebaseUidAsync(firebaseUid: string): Promise<UserProfile | null> {
    await this.readyPromise;
    const memUser = this.getUserByFirebaseUid(firebaseUid);
    if (memUser) return memUser;

    const fsDb = this.firestoreDb;
    if (!fsDb) return null;

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const snap = await fsDb
          .collection('auth_identities')
          .where('firebaseUid', '==', firebaseUid)
          .limit(1)
          .get();
        if (!snap.empty) {
          const docSnap = snap.docs[0];
          const identity = docSnap.data() as AuthIdentity;
          const userId = docSnap.id;
          this.db.authIdentities[userId] = {
            ...identity,
            sessionTokens: Array.isArray(identity?.sessionTokens) ? [...identity.sessionTokens] : []
          };

          if (!this.db.users[userId]) {
            const userDoc = await fsDb.collection('users').doc(userId).get();
            if (userDoc.exists) {
              const u = userDoc.data() as UserProfile;
              if (u && isAuthorizedAdminEmail(u.email || identity?.email)) {
                u.role = 'admin';
              }
              this.db.users[userId] = u;
            }
          }
          return this.db.users[userId] || null;
        }
        return null;
      } catch (err: any) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 200));
          continue;
        }
        console.warn('[Database] Async getUserByFirebaseUid notice:', err.message);
      }
    }
    return null;
  }

  private touchSessionTokenLru(identity: AuthIdentity, token: string, persistIfShifted: boolean = true): void {
    if (!Array.isArray(identity.sessionTokens)) {
      identity.sessionTokens = [token];
      return;
    }
    const existingIdx = identity.sessionTokens.indexOf(token);
    const tailDistance = existingIdx >= 0 ? identity.sessionTokens.length - 1 - existingIdx : -1;
    const deduped = identity.sessionTokens.filter((t) => t !== token);
    deduped.push(token);
    identity.sessionTokens = deduped;
    if (identity.sessionTokens.length > 15) {
      identity.sessionTokens = identity.sessionTokens.slice(-15);
    }
    if (persistIfShifted && tailDistance > 3) {
      this.save();
      this.fireAndForgetSync('auth_identities', identity.userId, identity, true);
    }
  }

  public getUserByToken(token: string): UserProfile | null {
    if (!token) return null;
    const ensureAdminRole = (u: UserProfile | undefined, identity?: AuthIdentity): UserProfile | null => {
      if (!u) return null;
      const effectiveEmail = u.email || identity?.email;
      if (!u.email && effectiveEmail) {
        u.email = effectiveEmail;
      }
      const isAdminEmail = isAuthorizedAdminEmail(effectiveEmail);
      if (isAdminEmail && u.role !== 'admin') {
        u.role = 'admin';
        this.fireAndForgetSync('users', u.id, u, true);
      }
      return u;
    };

    for (const [userId, identity] of Object.entries(this.db.authIdentities)) {
      if (identity.sessionTokens && identity.sessionTokens.includes(token)) {
        if (this.isAccountDeletionBlockedLocal(userId)) return null;
        this.touchSessionTokenLru(identity, token, true);
        return ensureAdminRole(this.db.users[userId], identity);
      }
    }
    if (this.persistToDisk && fs.existsSync(this.dbFilePath)) {
      try {
        const diskDb = JSON.parse(fs.readFileSync(this.dbFilePath, 'utf-8'));
        for (const [userId, identity] of Object.entries((diskDb.authIdentities || {}) as Record<string, AuthIdentity>)) {
          if (identity.sessionTokens && identity.sessionTokens.includes(token)) {
            if (diskDb.users?.[userId]?.deletionPending || identity.deletionPending) return null;
            this.db.users[userId] = diskDb.users[userId];
            this.db.authIdentities[userId] = identity;
            this.touchSessionTokenLru(identity, token, true);
            return ensureAdminRole(this.db.users[userId], identity);
          }
        }
      } catch {}
    }
    return null;
  }

  public async getUserByTokenAsyncWithStatus(token: string): Promise<{
    user: UserProfile | null;
    transientError: boolean;
    error?: string;
  }> {
    if (!token) return { user: null, transientError: false };
    await this.readyPromise;
    const memUser = this.getUserByToken(token);
    if (memUser) return { user: memUser, transientError: false };

    const fsDb = this.firestoreDb;
    if (!fsDb) return { user: null, transientError: false };

    const ensureAdminRole = (u: UserProfile | undefined, identity?: AuthIdentity): UserProfile | null => {
      if (!u) return null;
      const effectiveEmail = u.email || identity?.email;
      if (!u.email && effectiveEmail) {
        u.email = effectiveEmail;
      }
      const isAdminEmail = isAuthorizedAdminEmail(effectiveEmail);
      if (isAdminEmail && u.role !== 'admin') {
        u.role = 'admin';
        this.fireAndForgetSync('users', u.id, u, true);
      }
      return u;
    };

    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const snap = await fsDb
          .collection('auth_identities')
          .where('sessionTokens', 'array-contains', token)
          .limit(1)
          .get();
        if (!snap.empty) {
          const docSnap = snap.docs[0];
          const identity = docSnap.data() as AuthIdentity;
          const userId = docSnap.id;
          if (!identity.userId) identity.userId = userId;
          if (identity.deletionPending || (await this.isAccountDeletionBlocked(userId))) {
            return { user: null, transientError: false };
          }
          this.touchSessionTokenLru(identity, token, true);
          this.db.authIdentities[userId] = identity;

          if (!this.db.users[userId]) {
            const userDoc = await fsDb.collection('users').doc(userId).get();
            if (userDoc.exists) {
              this.db.users[userId] = userDoc.data() as UserProfile;
            }
          }
          if (this.db.users[userId]?.deletionPending) {
            return { user: null, transientError: false };
          }
          return { user: ensureAdminRole(this.db.users[userId], identity), transientError: false };
        }
        return { user: null, transientError: false };
      } catch (err: any) {
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 200));
          continue;
        }
        console.warn('[Database] Async getUserByToken notice:', err.message);
        return { user: null, transientError: true, error: err?.message || 'Firestore token lookup timed out or unavailable' };
      }
    }
    return { user: null, transientError: false };
  }

  public async getUserByTokenAsync(token: string): Promise<UserProfile | null> {
    const res = await this.getUserByTokenAsyncWithStatus(token);
    return res.user;
  }

  public async getOrCreateUserAsync(params: {
    firebaseUid: string;
    email?: string;
    phone?: string;
    name?: string;
    avatar?: string;
  }): Promise<{ user: UserProfile; token: string; isNewUser: boolean; cloudPersisted: boolean; persistError?: string }> {
    const lockKey = String(params.firebaseUid || '').trim() || 'anonymous_uid';
    const priorLock = this.inFlightAuthLocks.get(lockKey) || Promise.resolve();

    const currentOperation = priorLock
      .catch(() => {})
      .then(async () => {
        await this.readyPromise;
        if (!this.getUserByFirebaseUid(params.firebaseUid)) {
          await this.getUserByFirebaseUidAsync(params.firebaseUid);
        }
        const existingByUid = this.getUserByFirebaseUid(params.firebaseUid);
        if (existingByUid && (await this.isAccountDeletionBlocked(existingByUid.id))) {
          throw new Error('ACCOUNT_DELETION_PENDING: This account is currently queued for permanent deletion.');
        }

        const result = this.getOrCreateUser({ ...params, skipBackgroundSync: true });
        const fsDb = this.firestoreDb;
        let authOk = isIsolatedTestEnv && !fsDb;
        let userOk = isIsolatedTestEnv && !fsDb;
        let walletOk = true;
        let persistError: string | undefined = undefined;

        if (fsDb) {
          const identity = this.db.authIdentities[result.user.id];
          if (identity) {
            const syncRes = await this.syncToFirestore('auth_identities', result.user.id, identity);
            authOk = Boolean(syncRes.cloudPersisted);
            if (!authOk) persistError = syncRes.error || 'Failed to persist auth identity to Firestore';
          } else {
            persistError = 'Missing auth identity record for user session';
          }

          const userRes = await this.syncToFirestore('users', result.user.id, result.user);
          userOk = Boolean(userRes.cloudPersisted);
          if (!userOk && !persistError) persistError = userRes.error || 'Failed to persist user profile to Firestore';

          if (result.isNewUser && this.db.wallets[result.user.id]) {
            const walletRes = await this.syncToFirestore('wallets', result.user.id, this.db.wallets[result.user.id]);
            walletOk = Boolean(walletRes.cloudPersisted);
            if (!walletOk && !persistError) persistError = walletRes.error || 'Failed to initialize user wallet in Firestore';
          }
        } else if (!isIsolatedTestEnv) {
          persistError = 'Authoritative Firestore database is not connected';
        }

        const allPersisted = Boolean(authOk && userOk && walletOk);
        return { ...result, cloudPersisted: allPersisted, persistError };
      });

    this.inFlightAuthLocks.set(lockKey, currentOperation);
    try {
      return await currentOperation;
    } finally {
      if (this.inFlightAuthLocks.get(lockKey) === currentOperation) {
        this.inFlightAuthLocks.delete(lockKey);
      }
    }
  }

  /**
   * Creates or resolves a real authenticated user.
   */
  public getOrCreateUser(params: {
    firebaseUid: string;
    email?: string;
    phone?: string;
    name?: string;
    avatar?: string;
    skipBackgroundSync?: boolean;
  }): { user: UserProfile; token: string; isNewUser: boolean } {
    let existingUser = this.getUserByFirebaseUid(params.firebaseUid);
    if (existingUser && this.isAccountDeletionBlockedLocal(existingUser.id)) {
      throw new Error('ACCOUNT_DELETION_PENDING: This account is currently queued for permanent deletion.');
    }
    const sessionToken = `session_${crypto.randomBytes(24).toString('hex')}`;

    const isAdminEmail = isAuthorizedAdminEmail(params.email) || isAuthorizedAdminEmail(existingUser?.email);

    if (existingUser) {
      if (params.email && (!existingUser.email || existingUser.email !== params.email)) {
        existingUser.email = params.email;
      }
      if (params.name && (!existingUser.name || existingUser.name === 'AI Creator')) {
        existingUser.name = params.name.trim();
      }
      if (isAdminEmail && existingUser.role !== 'admin') {
        existingUser.role = 'admin';
      }
      if (!params.skipBackgroundSync) {
        this.fireAndForgetSync('users', existingUser.id, existingUser, true);
      }
      let identity = this.db.authIdentities[existingUser.id];
      if (!identity) {
        identity = {
          userId: existingUser.id,
          firebaseUid: params.firebaseUid,
          email: params.email || existingUser.email,
          phone: params.phone,
          sessionTokens: [],
          createdAt: existingUser.createdAt || new Date().toISOString(),
          lastLoginAt: new Date().toISOString()
        };
        this.db.authIdentities[existingUser.id] = identity;
      }
      this.touchSessionTokenLru(identity, sessionToken, false);
      identity.lastLoginAt = new Date().toISOString();
      if (params.email && !identity.email) identity.email = params.email;
      if (params.phone && !identity.phone) identity.phone = params.phone;
      if (!params.skipBackgroundSync) {
        this.fireAndForgetSync('auth_identities', existingUser.id, identity, true);
      }
      this.save();
      return { user: existingUser, token: sessionToken, isNewUser: false };
    }

    // Create brand new isolated user profile
    const newUserId = `usr_${params.firebaseUid.substring(0, 16)}_${crypto.randomBytes(3).toString('hex')}`;
    const newUser: UserProfile = {
      id: newUserId,
      name: params.name?.trim() || (params.phone ? `Creator ${params.phone.slice(-4)}` : 'AI Creator'),
      email: params.email || '',
      avatar: params.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80',
      onboarded: true,
      role: isAdminEmail ? 'admin' : 'creator',
      createdAt: new Date().toISOString(),
      generationCount: 0
    };

    const newIdentity: AuthIdentity = {
      userId: newUserId,
      firebaseUid: params.firebaseUid,
      email: params.email,
      phone: params.phone,
      sessionTokens: [sessionToken],
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString()
    };

    this.db.users[newUserId] = newUser;
    this.db.authIdentities[newUserId] = newIdentity;

    // New real user starts with clean state: 0 balance, 0 transactions
    this.db.wallets[newUserId] = {
      userId: newUserId,
      balance: 0,
      lifetimeCredits: 0,
      spentCredits: 0,
      updatedAt: new Date().toISOString()
    };

    this.save();
    if (!params.skipBackgroundSync) {
      this.fireAndForgetSync('users', newUserId, newUser, true);
      this.fireAndForgetSync('auth_identities', newUserId, newIdentity, true);
      this.fireAndForgetSync('wallets', newUserId, this.db.wallets[newUserId], true);
    }

    return { user: newUser, token: sessionToken, isNewUser: true };
  }

  public async saveUser(user: UserProfile): Promise<void> {
    this.db.users[user.id] = user;
    this.save();
    this.fireAndForgetSync('users', user.id, user, true);
  }

  public revokeToken(token: string): boolean {
    for (const [userId, identity] of Object.entries(this.db.authIdentities)) {
      if (identity.sessionTokens && identity.sessionTokens.includes(token)) {
        identity.sessionTokens = identity.sessionTokens.filter(t => t !== token);
        this.save();
        this.fireAndForgetSync('auth_identities', userId, identity, false);
        return true;
      }
    }
    return false;
  }

  /* =========================================================================
     WALLETS & CREDIT LEDGER (WITH SERVER-AUTHORITATIVE EXPIRY & BUCKETS)
  ========================================================================= */
  public getUserGrants(userId: string): CreditGrant[] {
    return (this.db.creditGrants || []).filter(g => g.userId === userId);
  }

  public async getWalletAuthoritative(userId: string): Promise<CreditWallet> {
    if (!userId) return this.getWallet(userId);
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to verify wallet balance.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      let walletDoc: any;
      let grantsSnap: any;
      try {
        walletDoc = await fsDb.collection('wallets').doc(userId).get();
        grantsSnap = await fsDb.collection('credit_grants').where('userId', '==', userId).get();
      } catch (err: any) {
        console.error('[Database] FAIL-CLOSED getWalletAuthoritative error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore wallet read failed: ${err?.message || err}`);
      }
      if (walletDoc.exists) {
        this.db.wallets[userId] = walletDoc.data() as CreditWallet;
      } else {
        delete this.db.wallets[userId];
      }
      const userGrants: CreditGrant[] = [];
      if (grantsSnap && !grantsSnap.empty) {
        grantsSnap.forEach((d: any) => userGrants.push(d.data() as CreditGrant));
      }
      this.db.creditGrants = [
        ...userGrants,
        ...(this.db.creditGrants || []).filter(g => g.userId !== userId)
      ];
    }
    return this.getWallet(userId);
  }

  public static resolveGrantChannel(grant: Partial<CreditGrant>): WalletChannel {
    if (
      grant.channel === 'PLAY' ||
      grant.channel === 'WEB' ||
      grant.channel === 'LEGACY_UNASSIGNED' ||
      grant.channel === 'ADMIN_GRANT'
    ) {
      return grant.channel;
    }
    if (grant.source === 'admin') {
      return 'ADMIN_GRANT';
    }
    return 'LEGACY_UNASSIGNED';
  }

  public static isValidWalletChannel(value: unknown): value is WalletChannel {
    return (
      value === 'PLAY' ||
      value === 'WEB' ||
      value === 'LEGACY_UNASSIGNED' ||
      value === 'ADMIN_GRANT'
    );
  }

  public getWalletChannelBalance(userId: string, channel: WalletChannel): number {
    const now = new Date();
    return this.getUserGrants(userId).reduce((sum, g) => {
      if (g.creditsRemaining <= 0) return sum;
      if (g.expiresAt && new Date(g.expiresAt) <= now) return sum;
      return ProductionDatabase.resolveGrantChannel(g) === channel ? sum + g.creditsRemaining : sum;
    }, 0);
  }

  public getWallet(userId: string): CreditWallet {
    if (!this.db.wallets[userId]) {
      this.db.wallets[userId] = {
        userId,
        balance: 0,
        expiringBalance: 0,
        topupBalance: 0,
        playBalance: 0,
        webBalance: 0,
        legacyBalance: 0,
        adminBalance: 0,
        lifetimeCredits: 0,
        spentCredits: 0,
        grants: [],
        updatedAt: new Date().toISOString()
      };
      this.save();
    }

    const wallet = this.db.wallets[userId];
    const grants = this.getUserGrants(userId);
    const now = new Date();

    // Partition unexpired grants (both expiry buckets and strict channel buckets)
    let activeExpiringBalance = 0;
    let topupBalance = 0;
    let playBalance = 0;
    let webBalance = 0;
    let legacyBalance = 0;
    let adminBalance = 0;

    for (const grant of grants) {
      if (grant.creditsRemaining <= 0) continue;

      const isExpired = grant.expiresAt ? new Date(grant.expiresAt) <= now : false;
      if (!isExpired) {
        if (grant.expiresAt) {
          activeExpiringBalance += grant.creditsRemaining;
        } else {
          topupBalance += grant.creditsRemaining;
        }
        const ch = ProductionDatabase.resolveGrantChannel(grant);
        if (ch === 'PLAY') playBalance += grant.creditsRemaining;
        else if (ch === 'WEB') webBalance += grant.creditsRemaining;
        else if (ch === 'ADMIN_GRANT') adminBalance += grant.creditsRemaining;
        else legacyBalance += grant.creditsRemaining;
      }
    }

    wallet.balance = activeExpiringBalance + topupBalance;
    wallet.expiringBalance = activeExpiringBalance;
    wallet.topupBalance = topupBalance;
    wallet.playBalance = playBalance;
    wallet.webBalance = webBalance;
    wallet.legacyBalance = legacyBalance;
    wallet.adminBalance = adminBalance;
    wallet.grants = grants;

    return wallet;
  }

  /**
   * Deterministic wallet transaction document id (opt-in, AI Avatar attempts only).
   * `kind` 'res' = reservation, 'ref' = refund. Unique per (kind, reference) so a given attempt reference can
   * produce exactly one reservation document and exactly one refund document, enforced by document existence
   * inside the Firestore transaction instead of a referenceId query.
   */
  public static deterministicWalletTxId(kind: 'res' | 'ref', refId: string): string {
    return `${kind}_${crypto.createHash('sha256').update(`${kind}:${refId}`).digest('hex').slice(0, 24)}`;
  }

  private detTxInflight: Map<string, Promise<boolean>> = new Map();

  public static isSpendableWalletChannel(value: unknown): value is 'PLAY' | 'WEB' {
    return value === 'PLAY' || value === 'WEB';
  }

  public getSpendableChannelBalance(userId: string, channel: unknown): number {
    if (!ProductionDatabase.isSpendableWalletChannel(channel)) return 0;
    return this.getWalletChannelBalance(userId, channel);
  }

  public async reserveCredits(
    userId: string,
    amount: number,
    description: string,
    refId: string,
    options?: { deterministicTxId?: boolean; channel?: WalletChannel }
  ): Promise<boolean> {
    const detTxId = options?.deterministicTxId && refId ? ProductionDatabase.deterministicWalletTxId('res', refId) : null;
    // STRICT CROSS-PLATFORM ISOLATION (FAIL-CLOSED):
    // Customer reservations MUST specify a verified spendable channel ('PLAY' | 'WEB').
    // Missing, invalid, 'LEGACY_UNASSIGNED', or 'ADMIN_GRANT' channels fail closed with ZERO mutation.
    if (!ProductionDatabase.isSpendableWalletChannel(options?.channel)) {
      console.error(
        `[Database] FAIL-CLOSED: reserveCredits rejected for refId='${refId}' user='${userId}' — missing or non-spendable channel '${String(options?.channel ?? 'UNSET')}'. Only 'PLAY' or 'WEB' is allowed.`
      );
      return false;
    }
    const requestedChannel: 'PLAY' | 'WEB' = options.channel;
    // If Firestore Admin is available, execute inside a strict ACID Transaction
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const success = await fsDb.runTransaction(async (t: any) => {
          // 1. Idempotency check: if a transaction with refId already exists, it was already reserved
          if (detTxId) {
            const detSnap = await t.get(fsDb.collection('transactions').doc(detTxId));
            if (detSnap.exists) return true; // Exactly-once: this attempt reference was already reserved
          } else if (refId) {
            const existingTxSnap = await t.get(
              fsDb.collection('transactions').where('referenceId', '==', refId).limit(1)
            );
            if (!existingTxSnap.empty) {
              return true; // Idempotently succeed
            }
          }

          // 2. Fetch wallet
          const walletRef = fsDb.collection('wallets').doc(userId);
          const walletDoc = await t.get(walletRef);
          let walletData: CreditWallet = walletDoc.exists
            ? (walletDoc.data() as CreditWallet)
            : {
                userId,
                balance: 0,
                expiringBalance: 0,
                topupBalance: 0,
                playBalance: 0,
                webBalance: 0,
                legacyBalance: 0,
                adminBalance: 0,
                lifetimeCredits: 0,
                spentCredits: 0,
                grants: [],
                updatedAt: new Date().toISOString()
              };

          // 3. Query active grants
          const grantsSnap = await t.get(
            fsDb
              .collection('credit_grants')
              .where('userId', '==', userId)
          );

          const now = new Date();
          const allActiveGrants: CreditGrant[] = [];
          grantsSnap.forEach((d: any) => {
            const g = d.data() as CreditGrant;
            if (g.creditsRemaining > 0 && (!g.expiresAt || new Date(g.expiresAt) > now)) {
              allActiveGrants.push(g);
            }
          });

          // Strict channel isolation: only grants belonging to the verified spendable channel ('PLAY' | 'WEB')
          const activeGrants = allActiveGrants.filter(
            (g) => ProductionDatabase.resolveGrantChannel(g) === requestedChannel
          );

          const totalAllAvailable = allActiveGrants.reduce((sum, g) => sum + g.creditsRemaining, 0);
          const totalAvailable = activeGrants.reduce((sum, g) => sum + g.creditsRemaining, 0);
          if (totalAvailable < amount) {
            return false;
          }

          // Sort FIFO by earliest expiring first; non-expiring last
          activeGrants.sort((a, b) => {
            if (a.expiresAt && b.expiresAt) {
              return new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
            }
            if (a.expiresAt && !b.expiresAt) return -1;
            if (!a.expiresAt && b.expiresAt) return 1;
            return new Date(a.grantedAt).getTime() - new Date(b.grantedAt).getTime();
          });

          let needed = amount;
          const channelBreakdown: ChannelCreditAllocation[] = [];
          for (const grant of activeGrants) {
            if (needed <= 0) break;
            const take = Math.min(grant.creditsRemaining, needed);
            const ch = ProductionDatabase.resolveGrantChannel(grant);
            grant.creditsRemaining -= take;
            needed -= take;
            channelBreakdown.push({ grantId: grant.id, channel: ch, amount: take });
            const gRef = fsDb.collection('credit_grants').doc(grant.id);
            t.update(gRef, { creditsRemaining: grant.creditsRemaining });

            // In-memory update
            const memGrant = (this.db.creditGrants || []).find(cg => cg.id === grant.id);
            if (memGrant) memGrant.creditsRemaining = grant.creditsRemaining;
          }

          const uniqueChannels = Array.from(new Set(channelBreakdown.map((b) => b.channel)));
          const txChannel: WalletChannel =
            requestedChannel || (uniqueChannels.length === 1 ? uniqueChannels[0] : 'LEGACY_UNASSIGNED');

          walletData.spentCredits = (walletData.spentCredits || 0) + amount;
          walletData.balance = Math.max(0, totalAllAvailable - amount);
          let playBal = 0;
          let webBal = 0;
          let legacyBal = 0;
          let adminBal = 0;
          for (const g of allActiveGrants) {
            if (g.creditsRemaining <= 0) continue;
            const gCh = ProductionDatabase.resolveGrantChannel(g);
            if (gCh === 'PLAY') playBal += g.creditsRemaining;
            else if (gCh === 'WEB') webBal += g.creditsRemaining;
            else if (gCh === 'ADMIN_GRANT') adminBal += g.creditsRemaining;
            else legacyBal += g.creditsRemaining;
          }
          walletData.playBalance = playBal;
          walletData.webBalance = webBal;
          walletData.legacyBalance = legacyBal;
          walletData.adminBalance = adminBal;
          walletData.updatedAt = new Date().toISOString();
          t.set(walletRef, walletData, { merge: true });

          const tx: CreditTransaction = {
            id: detTxId || `tx_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            userId,
            amount: -amount,
            type: 'generation',
            channel: txChannel,
            channelBreakdown,
            description,
            referenceId: refId,
            createdAt: new Date().toISOString()
          };
          const txRef = fsDb.collection('transactions').doc(tx.id);
          t.set(txRef, tx);

          // Update memory
          this.db.wallets[userId] = walletData;
          this.db.transactions.unshift(tx);
          this.save();
          return true;
        });

        if (success !== undefined) return success;
        return false;
      } catch (err: any) {
        console.error('[Database] FAIL-CLOSED: Atomic Firestore reserveCredits failed:', err.message);
        // Fail-closed: Never fall back to local/in-memory processing on Firestore transaction failure
        return false;
      }
    }

    // Fail-closed if in production and Firestore is unavailable
    if (process.env.NODE_ENV === 'production') {
      console.error('[Database] FAIL-CLOSED: Authoritative Firestore is unavailable in production for reserveCredits');
      return false;
    }

    // Local / In-Memory Fallback ONLY for non-production development without Firestore
    const runLocalReserve = async (): Promise<boolean> => {
      if (detTxId && (this.db.transactions || []).some((t) => t.id === detTxId)) {
        return true; // Exactly-once: this attempt reference was already reserved
      }
      const wallet = this.getWallet(userId);
      if (wallet.balance < amount) {
        return false;
      }

      const now = new Date();
      const allActiveGrants = (this.db.creditGrants || [])
        .filter(g => g.userId === userId && g.creditsRemaining > 0)
        .filter(g => !g.expiresAt || new Date(g.expiresAt) > now);

      const activeGrants = allActiveGrants.filter(
        (g) => ProductionDatabase.resolveGrantChannel(g) === requestedChannel
      );

      const availableForChannel = activeGrants.reduce((sum, g) => sum + g.creditsRemaining, 0);
      if (availableForChannel < amount) {
        return false;
      }

      activeGrants.sort((a, b) => {
        if (a.expiresAt && b.expiresAt) {
          return new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
        }
        if (a.expiresAt && !b.expiresAt) return -1;
        if (!a.expiresAt && b.expiresAt) return 1;
        return new Date(a.grantedAt).getTime() - new Date(b.grantedAt).getTime();
      });

      let needed = amount;
      const channelBreakdown: ChannelCreditAllocation[] = [];
      for (const grant of activeGrants) {
        if (needed <= 0) break;
        const take = Math.min(grant.creditsRemaining, needed);
        const ch = ProductionDatabase.resolveGrantChannel(grant);
        grant.creditsRemaining -= take;
        needed -= take;
        channelBreakdown.push({ grantId: grant.id, channel: ch, amount: take });
        await this.syncToFirestore('credit_grants', grant.id, grant);
      }

      const uniqueChannels = Array.from(new Set(channelBreakdown.map((b) => b.channel)));
      const txChannel: WalletChannel =
        requestedChannel || (uniqueChannels.length === 1 ? uniqueChannels[0] : 'LEGACY_UNASSIGNED');

      wallet.spentCredits += amount;
      wallet.updatedAt = new Date().toISOString();

      const tx: CreditTransaction = {
        id: detTxId || `tx_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        userId,
        amount: -amount,
        type: 'generation',
        channel: txChannel,
        channelBreakdown,
        description,
        referenceId: refId,
        createdAt: new Date().toISOString()
      };

      this.db.transactions.unshift(tx);
      this.save();
      await this.syncToFirestore('wallets', userId, wallet);
      await this.syncToFirestore('transactions', tx.id, tx);

      this.getWallet(userId);
      return true;
    };

    if (detTxId) {
      // Concurrent first reservations of the same deterministic reference share ONE in-flight execution.
      const inflight = this.detTxInflight.get(detTxId);
      if (inflight) return await inflight;
      const p = runLocalReserve().finally(() => this.detTxInflight.delete(detTxId));
      this.detTxInflight.set(detTxId, p);
      return await p;
    }
    return await runLocalReserve();
  }

  public async refundCredits(
    userId: string,
    amount: number,
    description: string,
    refId: string,
    options?: { deterministicTxId?: boolean }
  ): Promise<boolean> {
    const detTxId = options?.deterministicTxId && refId ? ProductionDatabase.deterministicWalletTxId('ref', refId) : null;
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        await fsDb.runTransaction(async (t: any) => {
          // Idempotency check: don't refund the same refId twice
          if (detTxId) {
            const detSnap = await t.get(fsDb.collection('transactions').doc(detTxId));
            if (detSnap.exists) return; // Exactly-once: this attempt reference was already refunded
          } else if (refId) {
            const existingRefSnap = await t.get(
              fsDb
                .collection('transactions')
                .where('referenceId', '==', refId)
                .where('type', '==', 'refund')
                .limit(1)
            );
            if (!existingRefSnap.empty) {
              return;
            }
          }

          // Look up original generation reservation to restore exact original channel(s)
          let originalTx: CreditTransaction | null = null;
          if (refId) {
            const origSnap = await t.get(
              fsDb
                .collection('transactions')
                .where('referenceId', '==', refId)
                .where('type', '==', 'generation')
                .limit(1)
            );
            if (origSnap && !origSnap.empty) {
              originalTx = origSnap.docs[0].data() as CreditTransaction;
            }
          }

          const walletRef = fsDb.collection('wallets').doc(userId);
          const walletDoc = await t.get(walletRef);
          let walletData: CreditWallet = walletDoc.exists
            ? (walletDoc.data() as CreditWallet)
            : {
                userId,
                balance: 0,
                expiringBalance: 0,
                topupBalance: 0,
                playBalance: 0,
                webBalance: 0,
                legacyBalance: 0,
                adminBalance: 0,
                lifetimeCredits: 0,
                spentCredits: 0,
                grants: [],
                updatedAt: new Date().toISOString()
              };

          walletData.balance = (walletData.balance || 0) + amount;
          walletData.spentCredits = Math.max(0, (walletData.spentCredits || 0) - amount);
          walletData.updatedAt = new Date().toISOString();
          t.set(walletRef, walletData, { merge: true });

          // REFUND SAFETY: NEVER accept caller/client channel overrides.
          // Always restore strictly to the exact original reservation channelBreakdown / channel.
          const breakdownByChannel = new Map<WalletChannel, number>();
          if (Array.isArray(originalTx?.channelBreakdown) && originalTx!.channelBreakdown!.length > 0) {
            let remainingToRestore = amount;
            for (const entry of originalTx!.channelBreakdown!) {
              if (remainingToRestore <= 0) break;
              const restoreAmt = Math.min(entry.amount, remainingToRestore);
              if (restoreAmt > 0 && ProductionDatabase.isValidWalletChannel(entry.channel)) {
                breakdownByChannel.set(entry.channel, (breakdownByChannel.get(entry.channel) || 0) + restoreAmt);
                remainingToRestore -= restoreAmt;
              }
            }
            if (remainingToRestore > 0) {
              const fallbackCh: WalletChannel =
                originalTx?.channel && ProductionDatabase.isValidWalletChannel(originalTx.channel)
                  ? originalTx.channel
                  : 'LEGACY_UNASSIGNED';
              breakdownByChannel.set(fallbackCh, (breakdownByChannel.get(fallbackCh) || 0) + remainingToRestore);
            }
          } else {
            const refundCh: WalletChannel =
              originalTx?.channel && ProductionDatabase.isValidWalletChannel(originalTx.channel)
                ? originalTx.channel
                : 'LEGACY_UNASSIGNED';
            breakdownByChannel.set(refundCh, amount);
          }

          const refundBreakdown: ChannelCreditAllocation[] = [];
          const newRefundGrants: CreditGrant[] = [];
          const nowIso = new Date().toISOString();
          const refundExpIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

          for (const [ch, chAmt] of breakdownByChannel.entries()) {
            const refundGrant: CreditGrant = {
              id: `grant_ref_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
              userId,
              source: 'refund',
              channel: ch,
              creditsGranted: chAmt,
              creditsRemaining: chAmt,
              grantedAt: nowIso,
              expiresAt: refundExpIso,
              referenceId: refId
            };
            t.set(fsDb.collection('credit_grants').doc(refundGrant.id), refundGrant);
            newRefundGrants.push(refundGrant);
            refundBreakdown.push({ grantId: refundGrant.id, channel: ch, amount: chAmt });
          }

          const refundChannels = Array.from(breakdownByChannel.keys());
          const txChannel: WalletChannel = refundChannels.length === 1 ? refundChannels[0] : 'LEGACY_UNASSIGNED';

          // Keep materialized channel balances in sync on the Firestore wallet doc
          for (const [ch, chAmt] of breakdownByChannel.entries()) {
            if (ch === 'PLAY') walletData.playBalance = (walletData.playBalance || 0) + chAmt;
            else if (ch === 'WEB') walletData.webBalance = (walletData.webBalance || 0) + chAmt;
            else if (ch === 'ADMIN_GRANT') walletData.adminBalance = (walletData.adminBalance || 0) + chAmt;
            else walletData.legacyBalance = (walletData.legacyBalance || 0) + chAmt;
          }
          t.set(walletRef, walletData, { merge: true });

          const tx: CreditTransaction = {
            id: detTxId || `tx_ref_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            userId,
            amount,
            type: 'refund',
            channel: txChannel,
            channelBreakdown: refundBreakdown,
            description,
            referenceId: refId,
            createdAt: nowIso
          };
          const txRef = fsDb.collection('transactions').doc(tx.id);
          t.set(txRef, tx);

          // Update in-memory
          if (!this.db.creditGrants) this.db.creditGrants = [];
          for (const g of newRefundGrants) this.db.creditGrants.unshift(g);
          this.db.transactions.unshift(tx);
          this.db.wallets[userId] = walletData;
          this.save();
        });
        return true;
      } catch (err: any) {
        console.error('[Database] FAIL-CLOSED: Atomic Firestore refundCredits failed:', err.message);
        // Fail-closed: Never fall back to local/in-memory processing on Firestore transaction failure
        throw new Error(`Authoritative refund failed in Firestore: ${err.message}`);
      }
    }

    // Fail-closed if in production and Firestore is unavailable
    if (process.env.NODE_ENV === 'production') {
      console.error('[Database] FAIL-CLOSED: Authoritative Firestore is unavailable in production for refundCredits');
      throw new Error('Authoritative Firestore database unavailable for refund');
    }

    // Local fallback ONLY for non-production development without Firestore
    const runLocalRefund = async (): Promise<boolean> => {
      // Idempotency check: don't refund the same refId twice
      if (refId) {
        const existingTx = (this.db.transactions || []).find(
          (t) => (detTxId && t.id === detTxId) || (t.referenceId === refId && t.type === 'refund')
        );
        if (existingTx) {
          console.warn(`[Local Refund Guard] Duplicate refund prevented for referenceId: ${refId}`);
          return true;
        }
      }

      const originalTx = refId
        ? (this.db.transactions || []).find((t) => t.referenceId === refId && t.type === 'generation')
        : undefined;
      // REFUND SAFETY (local fallback parity): NEVER accept caller/client channel overrides.
      const breakdownByChannel = new Map<WalletChannel, number>();
      if (Array.isArray(originalTx?.channelBreakdown) && originalTx!.channelBreakdown!.length > 0) {
        let remainingToRestore = amount;
        for (const entry of originalTx!.channelBreakdown!) {
          if (remainingToRestore <= 0) break;
          const restoreAmt = Math.min(entry.amount, remainingToRestore);
          if (restoreAmt > 0 && ProductionDatabase.isValidWalletChannel(entry.channel)) {
            breakdownByChannel.set(entry.channel, (breakdownByChannel.get(entry.channel) || 0) + restoreAmt);
            remainingToRestore -= restoreAmt;
          }
        }
        if (remainingToRestore > 0) {
          const fallbackCh: WalletChannel =
            originalTx?.channel && ProductionDatabase.isValidWalletChannel(originalTx.channel)
              ? originalTx.channel
              : 'LEGACY_UNASSIGNED';
          breakdownByChannel.set(fallbackCh, (breakdownByChannel.get(fallbackCh) || 0) + remainingToRestore);
        }
      } else {
        const refundCh: WalletChannel =
          originalTx?.channel && ProductionDatabase.isValidWalletChannel(originalTx.channel)
            ? originalTx.channel
            : 'LEGACY_UNASSIGNED';
        breakdownByChannel.set(refundCh, amount);
      }

      const wallet = this.getWallet(userId);
      wallet.spentCredits = Math.max(0, wallet.spentCredits - amount);
      wallet.updatedAt = new Date().toISOString();

      if (!this.db.creditGrants) this.db.creditGrants = [];
      const refundBreakdown: ChannelCreditAllocation[] = [];
      const nowIso = new Date().toISOString();
      const refundExpIso = new Date(Date.now() + 24 * 3600 * 1000).toISOString();

      for (const [ch, chAmt] of breakdownByChannel.entries()) {
        const refundGrant: CreditGrant = {
          id: `grant_ref_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
          userId,
          source: 'refund',
          channel: ch,
          creditsGranted: chAmt,
          creditsRemaining: chAmt,
          grantedAt: nowIso,
          expiresAt: refundExpIso,
          referenceId: refId
        };
        this.db.creditGrants.unshift(refundGrant);
        await this.syncToFirestore('credit_grants', refundGrant.id, refundGrant);
        refundBreakdown.push({ grantId: refundGrant.id, channel: ch, amount: chAmt });
      }

      const refundChannels = Array.from(breakdownByChannel.keys());
      const txChannel: WalletChannel = refundChannels.length === 1 ? refundChannels[0] : 'LEGACY_UNASSIGNED';

      const tx: CreditTransaction = {
        id: detTxId || `tx_ref_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        userId,
        amount,
        type: 'refund',
        channel: txChannel,
        channelBreakdown: refundBreakdown,
        description,
        referenceId: refId,
        createdAt: nowIso
      };

      this.db.transactions.unshift(tx);
      this.save();
      await this.syncToFirestore('wallets', userId, wallet);
      await this.syncToFirestore('transactions', tx.id, tx);

      this.getWallet(userId);
      return true;
    };

    if (detTxId) {
      const inflight = this.detTxInflight.get(detTxId);
      if (inflight) return await inflight;
      const p = runLocalRefund().finally(() => this.detTxInflight.delete(detTxId));
      this.detTxInflight.set(detTxId, p);
      return await p;
    }
    return await runLocalRefund();
  }

  public async creditWallet(
    userId: string,
    amount: number,
    description: string,
    orderId: string,
    type: TransactionType = 'purchase',
    planId?: string,
    options?: { channel?: WalletChannel }
  ): Promise<CreditGrant> {
    const now = new Date();
    let source: CreditGrant['source'] = 'intro';
    let expiresAt: string | null = null;

    if (type === 'topup' || (planId && planId.startsWith('topup_')) || description.toLowerCase().includes('top-up')) {
      source = 'topup';
      expiresAt = null; // Top-Up credits NEVER expire
    } else if (amount === 400 || description.toLowerCase().includes('renewal')) {
      source = 'renewal';
      expiresAt = new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString(); // Exactly 7 days (400 renewal credits)
    } else if (planId === 'plan_weekly_pass' || planId === 'sub_weekly_creator' || amount === 230) {
      source = 'weekly';
      expiresAt = new Date(now.getTime() + 7 * 24 * 3600 * 1000).toISOString(); // Exactly 7 days (Creator Weekly)
    } else if (planId === 'plan_monthly_pass' || planId === 'sub_monthly_creator' || amount === 1200) {
      source = 'monthly';
      expiresAt = new Date(now.getTime() + 30 * 24 * 3600 * 1000).toISOString(); // Exactly 30 days (Creator Monthly)
    } else if (amount === 40 || planId === 'plan_intro_daily' || description.toLowerCase().includes('intro') || description.toLowerCase().includes('trail offer')) {
      source = 'intro';
      expiresAt = new Date(now.getTime() + 24 * 3600 * 1000).toISOString(); // Exactly 24 hours (Double Bonanza intro)
    } else {
      source = 'intro';
      expiresAt = new Date(now.getTime() + 24 * 3600 * 1000).toISOString(); // Default fallback: 24 hours
    }

    const grantChannel: WalletChannel = ProductionDatabase.resolveGrantChannel({
      source,
      channel: options?.channel
    });

    const grant: CreditGrant = {
      id: `grant_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      userId,
      source,
      channel: grantChannel,
      creditsGranted: amount,
      creditsRemaining: amount,
      grantedAt: now.toISOString(),
      expiresAt,
      planId: planId || (source === 'intro' ? 'plan_intro_daily' : undefined),
      referenceId: orderId
    };

    const tx: CreditTransaction = {
      id: `tx_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      userId,
      amount,
      type,
      channel: grantChannel,
      description,
      referenceId: orderId,
      createdAt: now.toISOString()
    };

    if (this.isStrictAuthoritativeUnavailable()) {
      console.error('[Database] FAIL-CLOSED: Authoritative Firestore is unavailable for creditWallet');
      throw new AuthoritativeDatabaseError('Authoritative Firestore database unavailable for credit grant.');
    }

    // If Firestore Admin is available, run inside strict ACID Transaction to ensure zero duplicate credits under concurrency
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const result = await fsDb.runTransaction(async (t: any) => {
          // 1. Strict Idempotency Check in Transaction:
          // Check if transaction with this referenceId already exists
          if (orderId) {
            const existingTxSnap = await t.get(
              fsDb.collection('transactions').where('referenceId', '==', orderId).limit(1)
            );
            if (!existingTxSnap.empty) {
              console.warn(`[Atomic Firestore Transaction] Duplicate credit prevented for referenceId: ${orderId}`);
              return {
                id: 'duplicate_prevented',
                userId,
                source,
                creditsGranted: 0,
                creditsRemaining: 0,
                grantedAt: now.toISOString(),
                expiresAt: null
              } as CreditGrant;
            }
          }

          // 2. Read Wallet inside Transaction
          const walletRef = fsDb.collection('wallets').doc(userId);
          const walletDoc = await t.get(walletRef);
          let walletData: CreditWallet = walletDoc.exists
            ? (walletDoc.data() as CreditWallet)
            : {
                userId,
                balance: 0,
                expiringBalance: 0,
                topupBalance: 0,
                lifetimeCredits: 0,
                spentCredits: 0,
                grants: [],
                updatedAt: now.toISOString()
              };

          // 3. Atomically write Grant, Transaction, and updated Wallet
          const grantRef = fsDb.collection('credit_grants').doc(grant.id);
          const txRef = fsDb.collection('transactions').doc(tx.id);

          walletData.lifetimeCredits = (walletData.lifetimeCredits || 0) + amount;
          walletData.balance = (walletData.balance || 0) + amount;
          if (grantChannel === 'PLAY') walletData.playBalance = (walletData.playBalance || 0) + amount;
          else if (grantChannel === 'WEB') walletData.webBalance = (walletData.webBalance || 0) + amount;
          else if (grantChannel === 'ADMIN_GRANT') walletData.adminBalance = (walletData.adminBalance || 0) + amount;
          else walletData.legacyBalance = (walletData.legacyBalance || 0) + amount;
          walletData.updatedAt = now.toISOString();

          t.set(grantRef, grant);
          t.set(txRef, tx);
          t.set(walletRef, walletData, { merge: true });

          // Also set idempotency token if orderId
          if (orderId) {
            const idempotencyRef = fsDb.collection('processed_webhooks').doc(`credit_${orderId}`);
            t.set(idempotencyRef, { referenceId: orderId, creditedAt: now.toISOString() }, { merge: true });
          }

          return { grant, walletData };
        });

        if (result && (result as any).grant) {
          const res = result as { grant: CreditGrant; walletData: CreditWallet };
          if (!this.db.creditGrants) this.db.creditGrants = [];
          this.db.creditGrants.unshift(res.grant);
          this.db.transactions.unshift(tx);
          this.db.wallets[userId] = res.walletData;
          this.save();
          return res.grant;
        } else if (result) {
          return result as CreditGrant;
        }
        throw new AuthoritativeDatabaseError('Transaction returned empty response');
      } catch (err: any) {
        console.error('[Database] FAIL-CLOSED: Atomic Firestore creditWallet failed:', err.message);
        if (err instanceof AuthoritativeDatabaseError) throw err;
        // Fail-closed: Never fall back to local/in-memory processing on Firestore transaction failure
        throw new AuthoritativeDatabaseError(`Authoritative credit transaction failed in Firestore: ${err.message}`);
      }
    }

    // Fail-closed if in production and Firestore is unavailable
    if (process.env.NODE_ENV === 'production') {
      console.error('[Database] FAIL-CLOSED: Authoritative Firestore is unavailable in production for creditWallet');
      throw new AuthoritativeDatabaseError('Authoritative Firestore database unavailable for credit grant');
    }

    // Local / In-memory fallback ONLY for non-production development without Firestore
    if (orderId) {
      const existingLocalTx = (this.db.transactions || []).find((t) => t.referenceId === orderId);
      if (existingLocalTx) {
        console.warn(`[Local Credit Guard] Duplicate credit prevented for referenceId: ${orderId}`);
        return {
          id: 'duplicate_prevented',
          userId,
          source,
          channel: grantChannel,
          creditsGranted: 0,
          creditsRemaining: 0,
          grantedAt: now.toISOString(),
          expiresAt: null
        } as CreditGrant;
      }
    }
    if (!this.db.creditGrants) this.db.creditGrants = [];
    this.db.creditGrants.unshift(grant);
    await this.syncToFirestore('credit_grants', grant.id, grant);

    const wallet = this.getWallet(userId);
    wallet.balance = (wallet.balance || 0) + amount;
    wallet.lifetimeCredits = (wallet.lifetimeCredits || 0) + amount;
    wallet.updatedAt = now.toISOString();

    this.db.transactions.unshift(tx);
    this.save();
    await this.syncToFirestore('wallets', userId, wallet);
    await this.syncToFirestore('transactions', tx.id, tx);

    this.getWallet(userId);
    return grant;
  }

  public async isPaymentProcessed(paymentId: string): Promise<boolean> {
    if (!paymentId) return false;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to verify payment processing status.');
    }

    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const paySnap = await fsDb.collection('payments').where('paymentId', '==', paymentId).where('status', '==', 'captured').limit(1).get();
        if (!paySnap.empty) return true;
        const txSnap = await fsDb.collection('transactions').where('referenceId', '==', paymentId).limit(1).get();
        if (!txSnap.empty) return true;
        return false;
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED isPaymentProcessed lookup error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore payment idempotency check failed: ${err?.message || err}`);
      }
    }

    const byPayment = Object.values(this.db.payments).some(
      p => p.paymentId === paymentId && p.status === 'captured'
    );
    const byTx = this.db.transactions.some(t => t.referenceId === paymentId);
    return byPayment || byTx;
  }

  public async hasTransactionForReference(refId: string): Promise<boolean> {
    if (!refId) return false;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to check transaction references.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb.collection('transactions').where('referenceId', '==', refId).limit(1).get();
        return !snap.empty;
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED hasTransactionForReference lookup error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore transaction lookup failed: ${err?.message || err}`);
      }
    }
    return this.db.transactions.some(t => t.referenceId === refId);
  }

  public getPaymentByPaymentId(paymentId: string): PaymentRecord | null {
    return Object.values(this.db.payments).find(p => p.paymentId === paymentId) || null;
  }

  public getSubscriptionByMandateOrId(subOrMandateId: string): UserSubscription | null {
    return (
      Object.values(this.db.subscriptions).find(
        s => s.mandateId === subOrMandateId || (s as any).subscriptionId === subOrMandateId
      ) || null
    );
  }

  public async getSubscriptionByMandateOrIdAuthoritative(subOrMandateId: string): Promise<UserSubscription | null> {
    if (!subOrMandateId) return null;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to verify subscription by mandate ID.');
    }

    const fsDb = this.firestoreDb;
    if (fsDb) {
      let foundSub: UserSubscription | null = null;
      try {
        for (const field of ['mandateId', 'subscriptionId']) {
          const snap = await fsDb.collection('subscriptions').where(field, '==', subOrMandateId).limit(1).get();
          if (!snap.empty) {
            foundSub = snap.docs[0].data() as UserSubscription;
            break;
          }
        }
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED getSubscriptionByMandateOrIdAuthoritative lookup error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore subscription lookup failed: ${err?.message || err}`);
      }
      if (foundSub) {
        if (foundSub.userId) {
          this.db.subscriptions[foundSub.userId] = foundSub;
        }
        return foundSub;
      }
      // Firestore succeeded with no matching document -> purge stale local RAM and return null
      for (const [uid, cached] of Object.entries(this.db.subscriptions)) {
        if (cached && (cached.mandateId === subOrMandateId || cached.subscriptionId === subOrMandateId)) {
          delete this.db.subscriptions[uid];
        }
      }
      return null;
    }

    return this.getSubscriptionByMandateOrId(subOrMandateId);
  }

  public getUserTransactions(userId: string): CreditTransaction[] {
    return this.db.transactions.filter(t => t.userId === userId).slice(0, 50);
  }

  private isIntroPaymentRecord(p: PaymentRecord): boolean {
    return (
      p.type === 'intro_mandate' ||
      p.planId === 'plan_intro_daily' ||
      p.planId === 'sub_intro_daily' ||
      p.amount === 1 ||
      Boolean(p.subscriptionId?.includes('intro'))
    );
  }

  private isVerifiedSuccessfulIntroPayment(p: PaymentRecord): boolean {
    return (
      this.isIntroPaymentRecord(p) &&
      p.status === 'captured' &&
      p.verificationStatus === 'verified'
    );
  }

  private isPendingIntroPayment(p: PaymentRecord): boolean {
    if (!this.isIntroPaymentRecord(p)) return false;
    if (p.status === 'failed' || p.status === 'refunded' || p.verificationStatus === 'failed' || p.verificationStatus === 'voided' || p.verificationStatus === 'revoked_rtdn' || p.verificationStatus === 'canceled_rtdn') {
      return false;
    }
    if (p.status === 'captured' && p.verificationStatus === 'verified') {
      return false;
    }
    return p.status === 'pending' || p.status === 'authorized' || p.verificationStatus === 'unverified';
  }

  public getIntroOfferState(userId: string): IntroOfferState {
    if (!userId) {
      return { eligible: true, status: 'eligible', pendingPayment: null };
    }

    // 1. Subscription check: user has a verified/active/trial or captured intro subscription (never count unpaid failed/halted/pending/cancelled)
    const userSub = this.getSubscription(userId);
    const hasClaimedIntroSub = Boolean(
      userSub &&
      (userSub.planId === 'plan_intro_daily' || userSub.planId === 'sub_intro_daily') &&
      (userSub.status === 'trial' ||
        userSub.status === 'active' ||
        Boolean(userSub.introPaymentId || userSub.lastCapturedPaymentId))
    );

    // 2. Payments check: deduplicate records (recordPayment indexes by orderId, subscriptionId, paymentId)
    const uniquePaymentsMap = new Map<string, PaymentRecord>();
    for (const p of Object.values(this.db.payments)) {
      if (p && p.userId === userId) {
        const key = p.id || `${p.orderId}_${p.subscriptionId || ''}`;
        const existing = uniquePaymentsMap.get(key);
        if (!existing || new Date(p.updatedAt || p.createdAt).getTime() >= new Date(existing.updatedAt || existing.createdAt).getTime()) {
          uniquePaymentsMap.set(key, p);
        }
      }
    }
    const userPayments = Array.from(uniquePaymentsMap.values());
    const hasVerifiedIntroPayment = userPayments.some((p) => this.isVerifiedSuccessfulIntroPayment(p));

    // 3. Credit grants check: user was previously granted verified intro credits
    const grants = this.getUserGrants(userId);
    const hasIntroGrant = grants.some(
      (g) => g.source === 'intro' && (g.planId === 'plan_intro_daily' || g.planId === 'sub_intro_daily' || g.creditsGranted === 40) && g.creditsGranted > 0
    );

    if (hasClaimedIntroSub || hasVerifiedIntroPayment || hasIntroGrant) {
      return { eligible: false, status: 'claimed', pendingPayment: null };
    }

    // 4. Pending/unverified intro payment check: surface reconciliation state WITHOUT marking offer as claimed
    const pendingIntroPayments = userPayments
      .filter((p) => this.isPendingIntroPayment(p))
      .sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());

    if (pendingIntroPayments.length > 0) {
      const latestPending = pendingIntroPayments[0];
      const summary: PendingIntroPaymentSummary = {
        orderId: latestPending.orderId,
        paymentId: latestPending.paymentId && latestPending.paymentId !== latestPending.subscriptionId ? latestPending.paymentId : undefined,
        subscriptionId: latestPending.subscriptionId,
        status: latestPending.status,
        verificationStatus: latestPending.verificationStatus,
        amount: latestPending.amount,
        createdAt: latestPending.createdAt,
        updatedAt: latestPending.updatedAt
      };
      return {
        eligible: true,
        status: 'pending_reconciliation',
        pendingPayment: summary
      };
    }

    return { eligible: true, status: 'eligible', pendingPayment: null };
  }

  public async getIntroOfferStateAuthoritative(userId: string): Promise<IntroOfferState> {
    if (!userId) {
      return { eligible: true, status: 'eligible', pendingPayment: null };
    }
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to verify intro offer state.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      await this.getSubscriptionAuthoritative(userId);
      let paySnap: any;
      let grantsSnap: any;
      try {
        paySnap = await fsDb.collection('payments').where('userId', '==', userId).get();
        grantsSnap = await fsDb.collection('credit_grants').where('userId', '==', userId).get();
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED getIntroOfferStateAuthoritative lookup error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore intro offer lookup failed: ${err?.message || err}`);
      }
      // Replace cached payments for this userId strictly with authoritative Firestore records
      for (const [k, p] of Object.entries(this.db.payments)) {
        if (p && p.userId === userId) {
          delete this.db.payments[k];
        }
      }
      if (paySnap && !paySnap.empty) {
        paySnap.forEach((d: any) => {
          const rec = d.data() as PaymentRecord;
          if (rec) this.storePaymentInMemoryCache(rec, d.id);
        });
      }
      const remoteGrants: CreditGrant[] = [];
      if (grantsSnap && !grantsSnap.empty) {
        grantsSnap.forEach((d: any) => remoteGrants.push(d.data() as CreditGrant));
      }
      this.db.creditGrants = [
        ...remoteGrants,
        ...(this.db.creditGrants || []).filter((g) => g.userId !== userId)
      ];
    }
    return this.getIntroOfferState(userId);
  }

  public isIntroEligible(userId: string): boolean {
    return this.getIntroOfferState(userId).eligible;
  }

  /* =========================================================================
     GENERATIONS & JOBS
  ========================================================================= */
  public getGenerations(): Generation[] {
    return this.db.generations;
  }

  public getGeneration(id: string): Generation | null {
    return this.db.generations.find(g => g.id === id) || null;
  }

  public async getGenerationAuthoritative(id: string): Promise<Generation | null> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const docSnap = await fsDb.collection('generations').doc(id).get();
        if (docSnap.exists) {
          const remoteGen = docSnap.data() as Generation;
          const idx = this.db.generations.findIndex(g => g.id === remoteGen.id);
          if (idx === -1) {
            this.db.generations.unshift(remoteGen);
          } else {
            this.db.generations[idx] = remoteGen;
          }
          return remoteGen;
        }
      } catch (err: any) {
        console.warn('[Firestore] getGenerationAuthoritative lookup note:', err.message);
      }
    }

    const local = this.getGeneration(id);
    if (local) return local;

    if (this.persistToDisk && fs.existsSync(this.dbFilePath)) {
      try {
        const diskDb = JSON.parse(fs.readFileSync(this.dbFilePath, 'utf-8'));
        const diskGen = (diskDb.generations || []).find((g: any) => g.id === id);
        if (diskGen) {
          if (!this.db.generations.some(g => g.id === diskGen.id)) {
            this.db.generations.unshift(diskGen);
          }
          return diskGen;
        }
      } catch {}
    }
    return null;
  }

  public getUserGenerations(userId: string): Generation[] {
    return this.db.generations.filter(g => g.userId === userId);
  }

  public async getUserGenerationsAuthoritative(userId: string): Promise<Generation[]> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb
          .collection('generations')
          .where('userId', '==', userId)
          .get();
        if (snap && !snap.empty) {
          const docs = snap.docs || [];
          for (const d of docs) {
            const remoteGen = d.data() as Generation;
            if (!remoteGen?.id) continue;
            const localIdx = this.db.generations.findIndex(g => g.id === remoteGen.id);
            if (localIdx === -1) {
              this.db.generations.push(remoteGen);
            } else {
              const localGen = this.db.generations[localIdx];
              const localTerminal = localGen.status === 'completed' || localGen.status === 'failed';
              const remoteTerminal = remoteGen.status === 'completed' || remoteGen.status === 'failed';
              if (!localTerminal || remoteTerminal) {
                this.db.generations[localIdx] = { ...localGen, ...remoteGen };
              }
            }
          }
          this.db.generations.sort(
            (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
          );
        }
      } catch (err: any) {
        console.warn('[Firestore] getUserGenerationsAuthoritative note:', err?.message || err);
      }
    }
    return this.db.generations
      .filter(g => g.userId === userId)
      .sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  }

  public async getAllGenerationsAuthoritative(): Promise<Generation[]> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb.collection('generations').get();
        if (snap && !snap.empty) {
          const byId = new Map<string, Generation>();
          for (const g of this.db.generations || []) {
            if (g?.id) byId.set(g.id, g);
          }
          snap.forEach((d: any) => {
            const remoteGen = d.data() as Generation;
            if (remoteGen?.id) {
              byId.set(remoteGen.id, { ...(byId.get(remoteGen.id) || {}), ...remoteGen });
            }
          });
          this.db.generations = Array.from(byId.values()).sort(
            (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
          );
        }
      } catch (err: any) {
        console.warn('[Firestore] getAllGenerationsAuthoritative note:', err?.message || err);
      }
    }
    return [...(this.db.generations || [])].sort(
      (a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
    );
  }

  public async getGenerationByIdempotencyKey(
    userId: string,
    idempotencyKey: string
  ): Promise<Generation | null> {
    const cleanKey = (idempotencyKey || '').trim();
    if (!cleanKey || !userId) return null;

    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb
          .collection('generations')
          .where('userId', '==', userId)
          .where('idempotencyKey', '==', cleanKey)
          .limit(1)
          .get();
        if (snap && !snap.empty && snap.docs?.[0]) {
          const remoteGen = snap.docs[0].data() as Generation;
          const idx = this.db.generations.findIndex((g) => g.id === remoteGen.id);
          if (idx === -1) this.db.generations.unshift(remoteGen);
          else this.db.generations[idx] = { ...this.db.generations[idx], ...remoteGen };
          return remoteGen;
        }
      } catch (err: any) {
        console.warn('[Firestore] getGenerationByIdempotencyKey note:', err?.message || err);
      }
    }

    return (
      this.db.generations.find(
        (g) => g.userId === userId && g.idempotencyKey === cleanKey
      ) || null
    );
  }

  public async getGenerationsByPartGroup(
    userIdOrPartGroup: string,
    maybePartGroupId?: string
  ): Promise<Generation[]> {
    const hasExplicitUser = typeof maybePartGroupId === 'string' && maybePartGroupId.trim().length > 0;
    const filterUserId = hasExplicitUser ? (userIdOrPartGroup || '').trim() : '';
    const cleanGroup = (hasExplicitUser ? maybePartGroupId! : userIdOrPartGroup || '').trim();
    if (!cleanGroup) return [];

    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb
          .collection('generations')
          .where('partGroupId', '==', cleanGroup)
          .get();
        if (snap && !snap.empty && snap.docs?.length) {
          for (const d of snap.docs) {
            const remoteGen = d.data() as Generation;
            if (!remoteGen?.id) continue;
            const idx = this.db.generations.findIndex((g) => g.id === remoteGen.id);
            if (idx === -1) this.db.generations.push(remoteGen);
            else this.db.generations[idx] = { ...this.db.generations[idx], ...remoteGen };
          }
        }
      } catch (err: any) {
        console.warn('[Firestore] getGenerationsByPartGroup note:', err?.message || err);
      }
    }

    return this.db.generations
      .filter((g) => g.partGroupId === cleanGroup && (!filterUserId || g.userId === filterUserId))
      .sort((a, b) => (a.partIndex ?? 0) - (b.partIndex ?? 0));
  }

  public async getSubmissionUnknownGenerationsAuthoritative(): Promise<Generation[]> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb
          .collection('generations')
          .where('status', '==', 'submission_unknown')
          .get();
        if (snap && !snap.empty && snap.docs?.length) {
          for (const d of snap.docs) {
            const remoteGen = d.data() as Generation;
            if (!remoteGen?.id) continue;
            const idx = this.db.generations.findIndex((g) => g.id === remoteGen.id);
            if (idx === -1) this.db.generations.push(remoteGen);
            else this.db.generations[idx] = { ...this.db.generations[idx], ...remoteGen };
          }
        }
      } catch (err: any) {
        console.warn('[Firestore] getSubmissionUnknownGenerations note:', err?.message || err);
      }
    }

    return this.db.generations
      .filter((g) => g.status === 'submission_unknown' || g.submissionState === 'SUBMISSION_UNKNOWN')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public async claimGenerationPollLease(
    genId: string,
    leaseOwner: string,
    leaseDurationMs: number = 15000,
    minPollIntervalMs: number = 3500
  ): Promise<{
    acquired: boolean;
    reason?: 'not_found' | 'not_processing' | 'no_provider_job' | 'lease_active' | 'throttled';
    generation: Generation | null;
  }> {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const leaseUntilIso = new Date(nowMs + Math.max(3000, leaseDurationMs)).toISOString();

    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      try {
        const result = await fsDb.runTransaction(async (t: any) => {
          const genRef = fsDb.collection('generations').doc(genId);
          const snap = await t.get(genRef);
          const localFallback = this.db.generations.find(g => g.id === genId) || null;
          const genData = snap.exists ? (snap.data() as Generation) : localFallback;

          if (!genData) {
            return { acquired: false, reason: 'not_found' as const, generation: null };
          }
          if (genData.status !== 'processing' || Boolean(genData.resultMediaUrl)) {
            return { acquired: false, reason: 'not_processing' as const, generation: genData };
          }
          const hasStage1SpeechJob =
            genData.speechStatus === 'submitted' &&
            Boolean(genData.speechProviderRequestId || genData.speechProviderStatusUrl);
          if (!genData.providerRequestId && !genData.providerStatusUrl && !hasStage1SpeechJob) {
            return { acquired: false, reason: 'no_provider_job' as const, generation: genData };
          }

          const existingLeaseUntilMs = genData.pollLeaseUntil ? new Date(genData.pollLeaseUntil).getTime() : 0;
          if (existingLeaseUntilMs > nowMs && genData.pollLeaseOwner && genData.pollLeaseOwner !== leaseOwner) {
            return { acquired: false, reason: 'lease_active' as const, generation: genData };
          }

          const lastPolledMs = genData.providerLastPolledAt ? new Date(genData.providerLastPolledAt).getTime() : 0;
          if (lastPolledMs > 0 && nowMs - lastPolledMs < minPollIntervalMs) {
            return { acquired: false, reason: 'throttled' as const, generation: genData };
          }

          const updated: Generation = {
            ...genData,
            pollLeaseOwner: leaseOwner,
            pollLeaseUntil: leaseUntilIso,
            providerLastPolledAt: nowIso
          };
          t.set(genRef, JSON.parse(JSON.stringify(updated)), { merge: true });

          const idx = this.db.generations.findIndex(g => g.id === genId);
          if (idx >= 0) this.db.generations[idx] = updated;
          else this.db.generations.unshift(updated);
          this.save();

          return { acquired: true, generation: updated };
        });
        return result;
      } catch (err: any) {
        console.warn('[Firestore] claimGenerationPollLease transaction note:', err?.message || err);
        if (process.env.NODE_ENV === 'production' && !isIsolatedTestEnv) {
          const current = await this.getGenerationAuthoritative(genId);
          return { acquired: false, reason: 'lease_active', generation: current };
        }
      }
    }

    // Non-production / local fallback atomic check
    const gen = this.db.generations.find(g => g.id === genId) || null;
    if (!gen) return { acquired: false, reason: 'not_found', generation: null };
    if (gen.status !== 'processing' || Boolean(gen.resultMediaUrl)) {
      return { acquired: false, reason: 'not_processing', generation: gen };
    }
    const hasStage1SpeechJob =
      gen.speechStatus === 'submitted' &&
      Boolean(gen.speechProviderRequestId || gen.speechProviderStatusUrl);
    if (!gen.providerRequestId && !gen.providerStatusUrl && !hasStage1SpeechJob) {
      return { acquired: false, reason: 'no_provider_job', generation: gen };
    }
    const existingLeaseUntilMs = gen.pollLeaseUntil ? new Date(gen.pollLeaseUntil).getTime() : 0;
    if (existingLeaseUntilMs > nowMs && gen.pollLeaseOwner && gen.pollLeaseOwner !== leaseOwner) {
      return { acquired: false, reason: 'lease_active', generation: gen };
    }
    const lastPolledMs = gen.providerLastPolledAt ? new Date(gen.providerLastPolledAt).getTime() : 0;
    if (lastPolledMs > 0 && nowMs - lastPolledMs < minPollIntervalMs) {
      return { acquired: false, reason: 'throttled', generation: gen };
    }
    gen.pollLeaseOwner = leaseOwner;
    gen.pollLeaseUntil = leaseUntilIso;
    gen.providerLastPolledAt = nowIso;
    this.save();
    return { acquired: true, generation: { ...gen } };
  }

  public async releaseGenerationPollLease(
    genId: string,
    leaseOwner: string,
    extraUpdates?: Partial<Generation>
  ): Promise<Generation | null> {
    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      try {
        const prevStatusHolder: { value?: string } = {};
        const txResult = await fsDb.runTransaction(async (t: any) => {
          const genRef = fsDb.collection('generations').doc(genId);
          const snap = await t.get(genRef);
          const localFallback = this.db.generations.find(g => g.id === genId) || null;
          const genData = snap.exists ? (snap.data() as Generation) : localFallback;
          if (!genData) return null;
          prevStatusHolder.value = genData.status;

          // Respect terminal state guards
          if (genData.status === 'failed' && extraUpdates?.status === 'completed') {
            return genData;
          }
          if (genData.status === 'completed' && extraUpdates?.status === 'failed') {
            return genData;
          }
          if (extraUpdates?.status === 'completed' && !extraUpdates.resultMediaUrl && !genData.resultMediaUrl) {
            return genData;
          }

          const shouldClearLease = !genData.pollLeaseOwner || genData.pollLeaseOwner === leaseOwner;
          const merged: Generation = {
            ...genData,
            ...(extraUpdates || {}),
            ...(shouldClearLease ? { pollLeaseOwner: '', pollLeaseUntil: '' } : {})
          };

          t.set(genRef, JSON.parse(JSON.stringify(merged)), { merge: true });
          const idx = this.db.generations.findIndex(g => g.id === genId);
          if (idx >= 0) this.db.generations[idx] = merged;
          else this.db.generations.unshift(merged);
          this.save();
          return merged;
        });
        this.emitGenerationTerminal(prevStatusHolder.value, txResult);
        return txResult;
      } catch (err: any) {
        console.warn('[Firestore] releaseGenerationPollLease note:', err?.message || err);
      }
    }

    const gen = this.db.generations.find(g => g.id === genId) || null;
    if (!gen) return null;
    this.updateGeneration(genId, {
      ...(extraUpdates || {}),
      ...(!gen.pollLeaseOwner || gen.pollLeaseOwner === leaseOwner
        ? { pollLeaseOwner: '', pollLeaseUntil: '' }
        : {})
    });
    return this.getGeneration(genId);
  }

  /**
   * Shared read-modify-write for small Generation patches (C3 follow-up tracking). Transactional on Firestore, in-process
   * fallback otherwise. The mutator sees the authoritative document and returns a patch, or null for "no change".
   * It never touches status, credits, refund fields or the poll lease.
   */
  private async patchGenerationTracking(
    genId: string,
    mutate: (gen: Generation) => Partial<Generation> | null
  ): Promise<{ generation: Generation | null; patch: Partial<Generation> | null }> {
    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      try {
        return await fsDb.runTransaction(async (t: any) => {
          const genRef = fsDb.collection('generations').doc(genId);
          const snap = await t.get(genRef);
          const genData = snap.exists
            ? (snap.data() as Generation)
            : this.db.generations.find((g) => g.id === genId) || null;
          if (!genData) return { generation: null, patch: null };
          const patch = mutate(genData);
          if (!patch) return { generation: genData, patch: null };
          const merged: Generation = { ...genData, ...patch };
          t.set(genRef, JSON.parse(JSON.stringify(patch)), { merge: true });
          const idx = this.db.generations.findIndex((g) => g.id === genId);
          if (idx >= 0) this.db.generations[idx] = merged;
          else this.db.generations.unshift(merged);
          this.save();
          return { generation: merged, patch };
        });
      } catch (err: any) {
        console.warn('[Firestore] patchGenerationTracking note:', err?.message || err);
        if (process.env.NODE_ENV === 'production' && !isIsolatedTestEnv) {
          return { generation: await this.getGenerationAuthoritative(genId), patch: null };
        }
      }
    }
    const gen = this.db.generations.find((g) => g.id === genId) || null;
    if (!gen) return { generation: null, patch: null };
    const patch = mutate(gen);
    if (!patch) return { generation: { ...gen }, patch: null };
    Object.assign(gen, patch);
    this.save();
    return { generation: { ...gen }, patch };
  }

  /**
   * C3 follow-up: record one confirmed provider HTTP 404/410 for a still-processing Generation.
   * The 24 h clock starts at the FIRST confirmed 404/410 of the episode (not at Generation creation). The review flag is set
   * exactly once per episode. Review flag only: no refund, no status change, no provider call.
   */
  public async recordProviderUnreachable(
    genId: string,
    p: { httpStatus: number; thresholdMs: number }
  ): Promise<{ generation: Generation | null; flaggedNow: boolean; recorded: boolean }> {
    const nowMs = ProductionDatabase.nowMs();
    const nowIso = new Date(nowMs).toISOString();
    let flaggedNow = false;
    const res = await this.patchGenerationTracking(genId, (gen) => {
      if (gen.status !== 'processing') return null; // terminal jobs are never tracked
      const since = gen.providerUnreachableSince || nowIso;
      const patch: Partial<Generation> = {
        providerUnreachableSince: since,
        providerUnreachableLastAt: nowIso,
        providerUnreachableCount: (gen.providerUnreachableCount || 0) + 1,
        providerUnreachableLastHttp: p.httpStatus
      };
      const sinceMs = Date.parse(since);
      if (!gen.providerUnreachableReviewAt && Number.isFinite(sinceMs) && nowMs - sinceMs >= p.thresholdMs) {
        patch.providerUnreachableReviewAt = nowIso;
        flaggedNow = true;
      }
      return patch;
    });
    return { generation: res.generation, flaggedNow, recorded: res.patch !== null };
  }

  /**
   * C3 follow-up: a structurally valid 2xx provider response for the MATCHING prediction ends the active unreachable
   * episode and withdraws its pending review flag. No-op (no write) when nothing is tracked.
   */
  public async clearProviderUnreachableEpisode(genId: string): Promise<{ cleared: boolean }> {
    const res = await this.patchGenerationTracking(genId, (gen) => {
      const tracked =
        gen.providerUnreachableSince ||
        gen.providerUnreachableReviewAt ||
        gen.providerUnreachableCount ||
        gen.providerUnreachableLastAt;
      if (!tracked) return null;
      return {
        providerUnreachableSince: null,
        providerUnreachableLastAt: null,
        providerUnreachableCount: null,
        providerUnreachableLastHttp: null,
        providerUnreachableReviewAt: null
      };
    });
    return { cleared: res.patch !== null };
  }

  /**
   * READ-ONLY. Generations carrying an Admin-review flag for an unreachable provider prediction.
   * Genuine Firestore keyset pagination, oldest flag first: `where providerUnreachableReviewAt > ''` (string range, so
   * cleared/null and never-flagged documents are excluded by the database itself, no in-memory filtering),
   * `orderBy providerUnreachableReviewAt`, `orderBy documentId`, `startAfter(reviewAt, docId)`, `limit(limit)`.
   * Returns safe projections only (no media URLs, no provider bodies, no status URLs).
   */
  public async listStalledPredictions(p: {
    limit: number;
    cursor?: string;
  }): Promise<{
    items: Array<{
      generationId: string;
      userId: string;
      status: string;
      predictionId: string;
      firstUnreachableAt: string | null;
      lastUnreachableAt: string | null;
      unreachableCount: number;
      lastHttpStatus: number | null;
      reviewFlaggedAt: string;
      refundStatus?: string;
    }>;
    nextCursor: string | null;
    exhausted: boolean;
  }> {
    const limit = Math.max(1, Math.min(100, p.limit));
    let cur: { c: string; i: string } | null = null;
    if (p.cursor) {
      try {
        const d = JSON.parse(Buffer.from(p.cursor, 'base64url').toString('utf8'));
        if (typeof d?.c === 'string' && typeof d?.i === 'string') cur = { c: d.c, i: d.i };
      } catch {}
    }
    const fsDb = this.firestoreDb;
    let rows: Array<{ gen: Generation; docId: string }> = [];
    if (fsDb) {
      let q = fsDb
        .collection('generations')
        .where('providerUnreachableReviewAt', '>', '')
        .orderBy('providerUnreachableReviewAt', 'asc')
        .orderBy(FieldPath.documentId(), 'asc');
      if (cur) q = q.startAfter(cur.c, cur.i);
      const snap = await q.limit(limit + 1).get();
      snap.forEach((d: any) => rows.push({ gen: d.data() as Generation, docId: String(d.id) }));
    } else {
      const all = (this.db.generations || [])
        .filter((g) => typeof g.providerUnreachableReviewAt === 'string' && g.providerUnreachableReviewAt > '')
        .map((g) => ({ gen: g, docId: String(g.id) }))
        .sort((a, b) => {
          const x = a.gen.providerUnreachableReviewAt as string;
          const y = b.gen.providerUnreachableReviewAt as string;
          return x === y ? (a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0) : x < y ? -1 : 1;
        });
      rows = (cur
        ? all.filter(
            (r) =>
              (r.gen.providerUnreachableReviewAt as string) > cur!.c ||
              ((r.gen.providerUnreachableReviewAt as string) === cur!.c && r.docId > cur!.i)
          )
        : all
      ).slice(0, limit + 1);
    }
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(({ gen }) => ({
        generationId: gen.id,
        userId: gen.userId,
        status: gen.status,
        predictionId: gen.providerRequestId || '',
        firstUnreachableAt: gen.providerUnreachableSince ?? null,
        lastUnreachableAt: gen.providerUnreachableLastAt ?? null,
        unreachableCount: gen.providerUnreachableCount ?? 0,
        lastHttpStatus: gen.providerUnreachableLastHttp ?? null,
        reviewFlaggedAt: gen.providerUnreachableReviewAt as string,
        ...(gen.refundStatus ? { refundStatus: gen.refundStatus } : {})
      })),
      nextCursor:
        hasMore && last
          ? Buffer.from(
              JSON.stringify({ c: last.gen.providerUnreachableReviewAt, i: last.docId }),
              'utf8'
            ).toString('base64url')
          : null,
      exhausted: !hasMore
    };
  }

  public addGeneration(gen: Generation): void {
    const stored = { ...gen };
    this.db.generations.unshift(stored);
    if (this.db.users[stored.userId]) {
      this.db.users[stored.userId].generationCount = (this.db.users[stored.userId].generationCount || 0) + 1;
    }
    this.save();
    this.fireAndForgetSync('generations', stored.id, stored, true);
  }

  public async addGenerationAsync(gen: Generation): Promise<Generation> {
    const stored = { ...gen };
    const existingIdx = this.db.generations.findIndex(g => g.id === stored.id);
    if (existingIdx >= 0) {
      this.db.generations[existingIdx] = stored;
    } else {
      this.db.generations.unshift(stored);
      if (this.db.users[stored.userId]) {
        this.db.users[stored.userId].generationCount = (this.db.users[stored.userId].generationCount || 0) + 1;
      }
    }
    this.save();

    const fsDb = this.firestoreDb;
    if (fsDb) {
      const syncRes = await this.syncToFirestore('generations', stored.id, stored);
      if (!syncRes.cloudPersisted) {
        this.db.generations = this.db.generations.filter(g => g.id !== stored.id);
        this.save();
        throw new Error(`Authoritative Firestore persistence failed for generation '${stored.id}': ${syncRes.error || 'write_failed'}`);
      }
    } else if (process.env.NODE_ENV === 'production' && !isIsolatedTestEnv) {
      this.db.generations = this.db.generations.filter(g => g.id !== stored.id);
      this.save();
      throw new Error(`Authoritative Firestore database is unavailable to persist generation '${stored.id}'.`);
    }
    return stored;
  }

  public updateGeneration(genId: string, updates: Partial<Generation>): void {
    const gen = this.db.generations.find(g => g.id === genId);
    if (gen) {
      // Terminal State Transition Guards:
      // 1. A failed or refunded job must NEVER be overwritten to 'completed'
      if (gen.status === 'failed' && updates.status === 'completed') {
        console.warn(`[Generation Guard] Attempted to mark failed/refunded generation ${genId} as completed. Blocked to prevent inconsistent state.`);
        return;
      }
      // 2. A completed job must NEVER be overwritten to 'failed'
      if (gen.status === 'completed' && updates.status === 'failed') {
        console.warn(`[Generation Guard] Attempted to mark completed generation ${genId} as failed. Blocked to prevent duplicate refund.`);
        return;
      }
      // 3. To mark 'completed', a valid result media URL must be present
      if (updates.status === 'completed' && !updates.resultMediaUrl && !gen.resultMediaUrl) {
        console.error(`[Generation Guard] Cannot mark generation ${genId} completed without verified resultMediaUrl.`);
        return;
      }

      const prevStatusSync = gen.status;
      Object.assign(gen, updates);
      this.save();
      this.fireAndForgetSync('generations', genId, gen, true);
      this.emitGenerationTerminal(prevStatusSync, gen);
    }
  }

  public async updateGenerationAsync(
    genId: string,
    updates: Partial<Generation>,
    options?: { allowReconcileMissingOutput?: boolean }
  ): Promise<Generation | null> {
    let gen = this.db.generations.find(g => g.id === genId) || null;
    if (!gen) {
      gen = await this.getGenerationAuthoritative(genId);
    }
    if (!gen) return null;

    if (gen.status === 'failed' && updates.status === 'completed' && !options?.allowReconcileMissingOutput) {
      console.warn(`[Generation Guard] Attempted to mark failed/refunded generation ${genId} as completed. Blocked to prevent inconsistent state.`);
      return gen;
    }
    if (gen.status === 'completed' && updates.status === 'failed' && !options?.allowReconcileMissingOutput) {
      console.warn(`[Generation Guard] Attempted to mark completed generation ${genId} as failed. Blocked to prevent duplicate refund.`);
      return gen;
    }
    if (updates.status === 'completed' && !updates.resultMediaUrl && !gen.resultMediaUrl) {
      console.error(`[Generation Guard] Cannot mark generation ${genId} completed without verified resultMediaUrl.`);
      return gen;
    }

    const prevStatusAsync = gen.status;
    Object.assign(gen, updates);
    this.save();
    await this.syncToFirestore('generations', genId, gen);
    this.emitGenerationTerminal(prevStatusAsync, gen);
    return gen;
  }

  public async deleteGenerationAuthoritative(genId: string): Promise<{
    deleted: boolean;
    firestoreDeleted: boolean;
    error?: string;
  }> {
    if (!genId) {
      return { deleted: false, firestoreDeleted: false, error: 'Missing generation id' };
    }
    const fsDb = this.firestoreDb;
    let firestoreDeleted = false;
    if (fsDb) {
      try {
        await fsDb.collection('generations').doc(genId).delete();
        const verifySnap = await fsDb.collection('generations').doc(genId).get();
        if (verifySnap.exists) {
          return {
            deleted: false,
            firestoreDeleted: false,
            error: `Firestore generations/${genId} still exists after delete.`
          };
        }
        firestoreDeleted = true;
      } catch (err: any) {
        return {
          deleted: false,
          firestoreDeleted: false,
          error: `Firestore generation delete failed: ${err?.message || err}`
        };
      }
    }
    const beforeCount = this.db.generations.length;
    this.db.generations = this.db.generations.filter((g) => g.id !== genId);
    const removedLocal = this.db.generations.length !== beforeCount;
    this.save();
    return {
      deleted: firestoreDeleted || removedLocal,
      firestoreDeleted
    };
  }

  /* =========================================================================
     TEMPLATES & INTERACTIVE LIKES
  ========================================================================= */
  public getTemplates(): Template[] {
    return this.db.templates
      .filter(t => {
        if (t.isActive === false) return false;
        const v = validateTemplate(t);
        if (!v.isValid) {
          if (!this.quarantinedTemplates.some(q => q.template?.id === t.id)) {
            this.quarantinedTemplates.push({
              template: t,
              reason: v.reason || 'Failed schema validation',
              quarantinedAt: new Date().toISOString()
            });
          }
          return false;
        }
        return true;
      })
      .sort((a, b) => (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999));
  }

  public getQuarantinedTemplates() {
    const deletedSet = new Set(Array.isArray(this.db.deletedTemplateIds) ? this.db.deletedTemplateIds : []);
    return this.quarantinedTemplates.filter((entry) => !entry?.template?.id || !deletedSet.has(entry.template.id));
  }

  public getAllTemplatesAdmin(): Template[] {
    return [...this.db.templates].sort((a, b) => (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999));
  }

  public async reorderTemplates(orderedIds: string[]): Promise<Template[]> {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      return this.getAllTemplatesAdmin();
    }

    // 1. Sanitize and deduplicate incoming IDs
    const sanitizedIds = Array.from(
      new Set(
        orderedIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
      )
    );

    const templateMap = new Map<string, Template>();
    for (const t of this.db.templates) {
      templateMap.set(t.id, t);
    }

    // 2. Filter strictly to valid existing IDs
    const validOrderedIds = sanitizedIds.filter((id) => templateMap.has(id));
    if (validOrderedIds.length === 0) {
      return this.getAllTemplatesAdmin();
    }

    // 3. Assign sequential sortOrder to specified templates
    const reordered: Template[] = [];
    validOrderedIds.forEach((id, index) => {
      const t = templateMap.get(id);
      if (t) {
        t.sortOrder = index;
        reordered.push(t);
        templateMap.delete(id);
      }
    });

    // 4. Preserve relative ordering of remaining/non-visible templates
    const remainingTemplates = Array.from(templateMap.values()).sort(
      (a, b) => (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999)
    );
    let remainingOrder = validOrderedIds.length;
    for (const remaining of remainingTemplates) {
      remaining.sortOrder = remainingOrder++;
      reordered.push(remaining);
    }

    // Sort complete catalog
    this.db.templates = reordered.sort((a, b) => (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999));
    this.save();

    // 5. Authoritative Firestore Persistence
    if (!adminFirestoreDb) {
      if (process.env.NODE_ENV !== 'test' && !process.env.IS_ISOLATED_TEST) {
        throw new Error('Authoritative Firestore database connection is not available. Template reordering cannot be saved permanently to Cloud.');
      }
    } else {
      try {
        if (typeof adminFirestoreDb.batch === 'function') {
          const batch = adminFirestoreDb.batch();
          for (const t of this.db.templates) {
            const docRef = adminFirestoreDb.collection('templates').doc(t.id);
            batch.set(docRef, { sortOrder: t.sortOrder, updatedAt: new Date().toISOString() }, { merge: true });
          }
          await batch.commit();
        } else {
          for (const t of this.db.templates) {
            await adminFirestoreDb.collection('templates').doc(t.id).set(
              { sortOrder: t.sortOrder, updatedAt: new Date().toISOString() },
              { merge: true }
            );
          }
        }

        // Verification read-back of top reordered template
        if (reordered.length > 0) {
          const verifyDoc = await adminFirestoreDb.collection('templates').doc(reordered[0].id).get();
          if (!verifyDoc.exists) {
            throw new Error(`Firestore read-back verification failed for template ${reordered[0].id}`);
          }
        }
      } catch (err: any) {
        console.error('[Database Critical] Firestore template reorder persistence failed:', err.message);
        throw new Error(`Firestore template reorder persistence failed: ${err.message}`);
      }
    }

    return this.getAllTemplatesAdmin();
  }

  public async addTemplate(tpl: Template): Promise<Template> {
    const v = validateTemplate(tpl);
    if (!v.isValid && !isPersistableDraftTemplate(tpl)) {
      throw new Error(`Cannot add invalid template: ${v.reason}`);
    }

    // Default isActive to true
    if (tpl.isActive === undefined) {
      tpl.isActive = true;
    }

    const normalizedTpl = normalizeTemplateForFirestore(tpl);

    // MANDATORY FIRESTORE PERSISTENCE:
    // In production or live mode, Firestore MUST be connected. Never silently return false success on memory-only save.
    const fsDb = this.firestoreDb;
    if (!fsDb) {
      if (process.env.NODE_ENV !== 'test' && !process.env.IS_ISOLATED_TEST) {
        throw new Error('Authoritative Firestore database connection is not available. Template cannot be saved permanently.');
      }
    } else {
      const tplDocRef = fsDb.collection('templates').doc(normalizedTpl.id);
      const tombstoneDocRef = fsDb.collection('config').doc('deleted_template_ids');
      let neededRemoval = false;

      try {
        if (typeof fsDb.runTransaction === 'function') {
          await fsDb.runTransaction(async (transaction: any) => {
            // Transaction Rule: All reads before writes
            const snap = await transaction.get(tombstoneDocRef);
            let currentIds: string[] = [];
            if (snap.exists && Array.isArray(snap.data()?.ids)) {
              currentIds = snap.data().ids;
              if (currentIds.includes(normalizedTpl.id)) {
                neededRemoval = true;
                currentIds = currentIds.filter(id => id !== normalizedTpl.id);
              }
            }

            // Atomic writes in single transaction
            transaction.set(tplDocRef, normalizedTpl);
            if (neededRemoval) {
              transaction.set(tombstoneDocRef, {
                ids: currentIds,
                updatedAt: new Date().toISOString()
              }, { merge: true });
            }
          });
        } else {
          const snap = await tombstoneDocRef.get();
          let currentIds: string[] = [];
          if (snap.exists && Array.isArray(snap.data()?.ids)) {
            currentIds = snap.data().ids;
            if (currentIds.includes(normalizedTpl.id)) {
              neededRemoval = true;
              currentIds = currentIds.filter(id => id !== normalizedTpl.id);
            }
          }
          await tplDocRef.set(normalizedTpl);
          if (neededRemoval) {
            await tombstoneDocRef.set({
              ids: currentIds,
              updatedAt: new Date().toISOString()
            }, { merge: true });
          }
        }

        // Post-transaction Read-back verification of template document
        const verifyDoc = await tplDocRef.get();
        if (!verifyDoc.exists) {
          throw new Error(`Firestore document 'templates/${normalizedTpl.id}' was not found after atomic create transaction.`);
        }
        const verifyData = verifyDoc.data();
        if (!verifyData || !verifyData.title) {
          throw new Error(`Firestore document 'templates/${normalizedTpl.id}' is missing required fields.`);
        }

        // Post-transaction Read-back verification of tombstone removal
        if (neededRemoval) {
          const verifyTombstoneDoc = await tombstoneDocRef.get();
          if (verifyTombstoneDoc.exists && Array.isArray(verifyTombstoneDoc.data()?.ids)) {
            if (verifyTombstoneDoc.data()!.ids.includes(normalizedTpl.id)) {
              throw new Error(`Firestore tombstone removal verification failed: ID '${normalizedTpl.id}' is still present in config/deleted_template_ids.`);
            }
            this.db.deletedTemplateIds = [...verifyTombstoneDoc.data()!.ids];
          }
        }
      } catch (firestoreErr: any) {
        console.error(`[Database Critical] Firestore atomic write failure for template ${normalizedTpl.id}:`, firestoreErr.message);
        throw new Error(`Firestore template atomic write failed: ${firestoreErr.message}`);
      }
    }

    if (this.db.deletedTemplateIds) {
      this.db.deletedTemplateIds = this.db.deletedTemplateIds.filter(id => id !== normalizedTpl.id);
    }

    // Update local in-memory catalog ONLY after verified Firestore persistence and tombstone clearance
    const existingIdx = this.db.templates.findIndex(t => t.id === normalizedTpl.id);
    if (existingIdx !== -1) {
      this.db.templates[existingIdx] = normalizedTpl;
    } else {
      this.db.templates.unshift(normalizedTpl);
    }
    this.save();
    await this.bumpCatalogRevision();
    return normalizedTpl;
  }

  public async resolveTemplateForAdminUpdate(id: string): Promise<{
    status:
      | 'FOUND_LOCAL'
      | 'RECOVERED_FROM_FIRESTORE'
      | 'TOMBSTONED'
      | 'QUARANTINED'
      | 'ABSENT_IN_FIRESTORE'
      | 'FIRESTORE_UNAVAILABLE';
    template: Template | null;
    reason?: string;
  }> {
    const cleanId = String(id || '').trim();
    if (!cleanId) {
      return { status: 'ABSENT_IN_FIRESTORE', template: null, reason: 'Template ID is empty.' };
    }

    const localMatch = this.db.templates.find((t) => t.id === cleanId);
    if (localMatch) {
      return { status: 'FOUND_LOCAL', template: localMatch };
    }

    const quarantinedLocal = this.quarantinedTemplates.find((q) => q.template?.id === cleanId);
    const fsDb = this.firestoreDb;
    if (!fsDb) {
      if (Array.isArray(this.db.deletedTemplateIds) && this.db.deletedTemplateIds.includes(cleanId)) {
        return {
          status: 'TOMBSTONED',
          template: null,
          reason: `Template '${cleanId}' is recorded in local deleted_template_ids tombstone.`
        };
      }
      if (quarantinedLocal) {
        return {
          status: 'QUARANTINED',
          template: null,
          reason: quarantinedLocal.reason || `Template '${cleanId}' is quarantined due to invalid record structure.`
        };
      }
      return {
        status: 'FIRESTORE_UNAVAILABLE',
        template: null,
        reason: 'Authoritative Firestore database connection is unavailable to verify missing template.'
      };
    }

    try {
      const [tombstoneDoc, tplDoc] = await Promise.all([
        fsDb.collection('config').doc('deleted_template_ids').get(),
        fsDb.collection('templates').doc(cleanId).get()
      ]);

      const remoteDeletedIds: string[] =
        tombstoneDoc?.exists && Array.isArray(tombstoneDoc.data()?.ids)
          ? tombstoneDoc.data()!.ids
          : [];
      this.db.deletedTemplateIds = [...remoteDeletedIds];

      if (!tplDoc?.exists) {
        if (remoteDeletedIds.includes(cleanId)) {
          return {
            status: 'TOMBSTONED',
            template: null,
            reason: `Template '${cleanId}' was previously deleted (present in config/deleted_template_ids tombstone and absent in templates/${cleanId}).`
          };
        }
        return {
          status: 'ABSENT_IN_FIRESTORE',
          template: null,
          reason: `Template '${cleanId}' does not exist in local catalog or Firestore templates/${cleanId}.`
        };
      }

      if (remoteDeletedIds.includes(cleanId)) {
        return {
          status: 'TOMBSTONED',
          template: null,
          reason: `Template '${cleanId}' is marked deleted in config/deleted_template_ids tombstone.`
        };
      }

      const remoteTpl = tplDoc.data() as Template;
      const v = validateTemplate(remoteTpl);
      if (!v.isValid && !isPersistableDraftTemplate(remoteTpl)) {
        if (!this.quarantinedTemplates.some((q) => q.template?.id === cleanId)) {
          this.quarantinedTemplates.push({
            template: remoteTpl,
            reason: v.reason || 'Invalid remote template record',
            quarantinedAt: new Date().toISOString()
          });
        }
        return {
          status: 'QUARANTINED',
          template: null,
          reason: v.reason || `Template '${cleanId}' exists in Firestore but failed validation.`
        };
      }

      // Recover into local in-memory cache without duplicating existing entries
      const existingIdx = this.db.templates.findIndex((t) => t.id === cleanId);
      if (existingIdx !== -1) {
        this.db.templates[existingIdx] = remoteTpl;
      } else {
        this.db.templates.push(remoteTpl);
      }
      this.save();
      return {
        status: 'RECOVERED_FROM_FIRESTORE',
        template: remoteTpl,
        reason: `Recovered stale local catalog entry '${cleanId}' from authoritative Firestore templates/${cleanId}.`
      };
    } catch (err: any) {
      return {
        status: 'FIRESTORE_UNAVAILABLE',
        template: null,
        reason: `Firestore lookup failed for templates/${cleanId}: ${sanitizeFirestoreErrorString(err)}`
      };
    }
  }

  public async updateTemplate(id: string, updates: Partial<Template>): Promise<Template | null> {
    const existingIdx = this.db.templates.findIndex(t => t.id === id);
    if (existingIdx === -1) return null;
    const existingTpl = this.db.templates[existingIdx];

    // Do NOT mutate local in-memory object yet. Merge + normalize cleanly into Firestore-safe plain entities first!
    const mergedRaw: Template = {
      ...existingTpl,
      ...updates,
      ...(updates.recipe !== undefined
        ? {
            recipe:
              updates.recipe && typeof updates.recipe === 'object' && !Array.isArray(updates.recipe)
                ? {
                    ...(existingTpl.recipe && typeof existingTpl.recipe === 'object' ? existingTpl.recipe : {}),
                    ...updates.recipe
                  }
                : existingTpl.recipe
          }
        : {})
    };
    const updatedTpl = normalizeTemplateForFirestore(mergedRaw);

    const fsDb = this.firestoreDb;
    if (!fsDb) {
      if (process.env.NODE_ENV !== 'test' && !process.env.IS_ISOLATED_TEST) {
        throw new Error('Authoritative Firestore database connection is not available. Template update cannot be saved permanently.');
      }
    } else {
      try {
        // Full normalized template write heals any corrupted legacy nested subfields inside `recipe`
        // that `{ merge: true }` would otherwise leave behind in Firestore.
        await fsDb.collection('templates').doc(id).set(updatedTpl);

        // Verification read-back
        const verifyDoc = await fsDb.collection('templates').doc(id).get();
        if (!verifyDoc.exists) {
          throw new Error(`Firestore update verification failed for template ${id}`);
        }
      } catch (firestoreErr: any) {
        console.error(`[Database Critical] Firestore update failure for template ${id}:`, firestoreErr.message);
        throw new Error(`Firestore template update failed: ${firestoreErr.message}`);
      }
    }

    // Apply clean normalized template to local in-memory catalog ONLY AFTER Firestore succeeds
    this.db.templates[existingIdx] = updatedTpl;
    this.save();
    await this.bumpCatalogRevision();
    return updatedTpl;
  }

  public async deleteTemplate(id: string): Promise<boolean> {
    const index = this.db.templates.findIndex(t => t.id === id);

    // First delete from authoritative Firestore and verify!
    if (!adminFirestoreDb) {
      if (process.env.NODE_ENV !== 'test' && !process.env.IS_ISOLATED_TEST) {
        throw new Error('Authoritative Firestore database connection is not available. Template delete cannot be performed permanently.');
      }
    } else {
      const tplDocRef = adminFirestoreDb.collection('templates').doc(id);
      const tombstoneDocRef = adminFirestoreDb.collection('config').doc('deleted_template_ids');

      try {
        if (typeof adminFirestoreDb.runTransaction === 'function') {
          await adminFirestoreDb.runTransaction(async (transaction: any) => {
            // Transaction Rule: All reads before writes
            const snap = await transaction.get(tombstoneDocRef);
            let currentIds: string[] = [];
            if (snap.exists && Array.isArray(snap.data()?.ids)) {
              currentIds = snap.data().ids;
            }
            if (!currentIds.includes(id)) {
              currentIds.push(id);
            }

            // Atomic writes in single transaction
            transaction.delete(tplDocRef);
            transaction.set(tombstoneDocRef, {
              ids: currentIds,
              updatedAt: new Date().toISOString()
            }, { merge: true });
          });
        } else {
          const snap = await tombstoneDocRef.get();
          let currentIds: string[] = [];
          if (snap.exists && Array.isArray(snap.data()?.ids)) {
            currentIds = snap.data().ids;
          }
          if (!currentIds.includes(id)) {
            currentIds.push(id);
          }
          await tplDocRef.delete();
          await tombstoneDocRef.set({
            ids: currentIds,
            updatedAt: new Date().toISOString()
          }, { merge: true });
        }

        // Post-transaction Read-back verification of template document deletion
        const verifyDoc = await tplDocRef.get();
        if (verifyDoc.exists) {
          throw new Error(`Firestore document 'templates/${id}' still exists after atomic delete attempt.`);
        }

        // Post-transaction Read-back verification of tombstone persistence
        const verifyTombstoneDoc = await tombstoneDocRef.get();
        if (!verifyTombstoneDoc.exists || !Array.isArray(verifyTombstoneDoc.data()?.ids) || !verifyTombstoneDoc.data()!.ids.includes(id)) {
          throw new Error(`Firestore tombstone verification failed: ID '${id}' is not present in config/deleted_template_ids after atomic delete.`);
        }

        // Update local state with the verified remote IDs
        this.db.deletedTemplateIds = [...verifyTombstoneDoc.data()!.ids];
      } catch (err: any) {
        console.error(`[Database Critical] Failed atomic delete for template ${id} in Firestore:`, err.message);
        throw new Error(`Firestore atomic template delete failed: ${err.message}`);
      }
    }

    // Remove from local catalog and quarantine list only after Firestore confirms deletion and tombstone write.
    // Note: R2 assets are intentionally NOT deleted here so shared media remains protected.
    if (index !== -1) {
      this.db.templates.splice(index, 1);
    }
    if (Array.isArray(this.quarantinedTemplates) && this.quarantinedTemplates.length > 0) {
      this.quarantinedTemplates = this.quarantinedTemplates.filter((entry) => entry?.template?.id !== id);
    }
    if (!this.db.deletedTemplateIds) this.db.deletedTemplateIds = [];
    if (!this.db.deletedTemplateIds.includes(id)) {
      this.db.deletedTemplateIds.push(id);
    }
    this.save();
    await this.bumpCatalogRevision();
    return true;
  }

  public unassignedRecoveryAssets: Array<{
    key: string;
    filename: string;
    size: number;
    lastModified?: Date;
    publicUrl: string;
  }> = [];

  public getUnassignedRecoveryAssets() {
    return this.unassignedRecoveryAssets;
  }

  /**
   * Scans Cloudflare R2 for orphaned assets whose Firestore or database template records
   * are missing or corrupted, and reconstructs full template records.
   * 
   * STRICT SAFETY INVARIANTS:
   * 1. Never merge R2 assets merely because their filenames look similar.
   * 2. Automatically group assets into a single Template record ONLY when a reliable
   *    shared template ID and explicit asset-role mapping confirm the relationship.
   * 3. Ambiguous legacy assets without confirmed template IDs are placed in unassignedRecoveryAssets;
   *    they are NEVER guessed into existing templates and NEVER deleted.
   */
  public async recoverOrphanedTemplatesFromR2(): Promise<{
    scanned: number;
    recoveredCount: number;
    recoveredTemplates: Template[];
    skippedCount: number;
    unassignedCount: number;
  }> {
    // 1. Authoritative Fail-Closed Guard: Firestore connection MUST be available
    if (!adminFirestoreDb) {
      throw new Error('Authoritative Firestore database connection is not available. R2 orphan recovery halted fail-closed to prevent reviving deleted templates.');
    }

    // 2. Fetch authoritative deleted_template_ids tombstone doc before scanning or creating templates
    try {
      const deletedDoc = await adminFirestoreDb.collection('config').doc('deleted_template_ids').get();
      if (deletedDoc.exists && Array.isArray(deletedDoc.data()?.ids)) {
        this.db.deletedTemplateIds = [...deletedDoc.data()!.ids];
      } else {
        this.db.deletedTemplateIds = [];
      }
    } catch (delErr: any) {
      console.error('[Database Critical] Fetch deleted_template_ids error during R2 recovery:', delErr.message);
      throw new Error(`Failed to fetch authoritative deleted template tombstones from Firestore: ${delErr.message}. R2 orphan recovery halted fail-closed to prevent reviving deleted templates.`);
    }

    const deletedIds = new Set(this.db.deletedTemplateIds || []);

    try {
      const { mediaStorage } = await import('../storage/mediaStorage.ts');
      const r2Objects = await mediaStorage.listR2Objects('media/');
      if (!r2Objects || r2Objects.length === 0) {
        return { scanned: 0, recoveredCount: 0, recoveredTemplates: [], skippedCount: 0, unassignedCount: 0 };
      }

      // Collect all known media URLs and filenames currently in catalog
      const knownMediaSet = new Set<string>();
      for (const t of this.db.templates) {
        if (t.cover) {
          knownMediaSet.add(t.cover);
          knownMediaSet.add(path.basename(t.cover.split('?')[0]));
        }
        if (t.preview) {
          knownMediaSet.add(t.preview);
          knownMediaSet.add(path.basename(t.preview.split('?')[0]));
        }
        if (t.referenceImageUrl) {
          knownMediaSet.add(t.referenceImageUrl);
          knownMediaSet.add(path.basename(t.referenceImageUrl.split('?')[0]));
        }
        if (t.sampleFaceThumbnail) {
          knownMediaSet.add(t.sampleFaceThumbnail);
          knownMediaSet.add(path.basename(t.sampleFaceThumbnail.split('?')[0]));
        }
        if (t.sampleBefore) {
          knownMediaSet.add(t.sampleBefore);
          knownMediaSet.add(path.basename(t.sampleBefore.split('?')[0]));
        }
        if (t.sampleResult) {
          knownMediaSet.add(t.sampleResult);
          knownMediaSet.add(path.basename(t.sampleResult.split('?')[0]));
        }
        if (t.sampleAfter) {
          knownMediaSet.add(t.sampleAfter);
          knownMediaSet.add(path.basename(t.sampleAfter.split('?')[0]));
        }
        if (t.recipe?.referenceImageUrl) {
          knownMediaSet.add(t.recipe.referenceImageUrl);
          knownMediaSet.add(path.basename(t.recipe.referenceImageUrl.split('?')[0]));
        }
        if (t.recipe?.referenceAssets) {
          t.recipe.referenceAssets.forEach(a => {
            knownMediaSet.add(a);
            knownMediaSet.add(path.basename(a.split('?')[0]));
          });
        }
      }

      // Group candidate unreferenced assets by verifiable template ID
      interface TemplateAssetGroup {
        templateId: string;
        faceAsset?: { url: string; filename: string };
        beforeAsset?: { url: string; filename: string };
        sampleResultAsset?: { url: string; filename: string };
        coverAsset?: { url: string; filename: string };
        mediaAsset?: { url: string; filename: string };
        allAssets: Array<{ url: string; filename: string }>;
      }

      const templateGroups = new Map<string, TemplateAssetGroup>();
      this.unassignedRecoveryAssets = [];
      let skippedCount = 0;

      for (const asset of r2Objects) {
        const fn = asset.filename.toLowerCase();

        // Skip non-template assets (tests, face swap video results, user generation outputs, admin uploads, banners)
        if (
          fn.startsWith('test_') ||
          fn.startsWith('fsv_') ||
          fn.startsWith('gen_') ||
          fn.startsWith('user_') ||
          fn.startsWith('admin_upload_') ||
          fn.startsWith('pbn_') ||
          fn.startsWith('banner_')
        ) {
          this.unassignedRecoveryAssets.push({
            key: asset.key,
            filename: asset.filename,
            size: asset.size,
            lastModified: asset.lastModified,
            publicUrl: asset.publicUrl
          });
          skippedCount++;
          continue;
        }

        // Skip assets already tracked in active catalog
        if (knownMediaSet.has(asset.publicUrl) || knownMediaSet.has(asset.filename) || knownMediaSet.has(asset.key)) {
          skippedCount++;
          continue;
        }

        // Extract confirmed template ID and role:
        // Pattern 1: tpl_sample_<tplId> or sample_tpl_<tplId> or tpl_<tplId>_sample
        // Pattern 2: tpl_face_<tplId> or face_tpl_<tplId>
        // Pattern 3: tpl_before_<tplId> or before_tpl_<tplId>
        let matchedId: string | null = null;
        let role: 'face' | 'before' | 'sample' | 'cover' | 'preview' | 'general' = 'general';

        const roleRegex = /(face|before|sample|after|cover|preview|ref)/i;
        const roleMatch = fn.match(roleRegex);
        if (roleMatch) {
          const r = roleMatch[1].toLowerCase();
          if (r === 'face') role = 'face';
          else if (r === 'before') role = 'before';
          else if (r === 'sample' || r === 'after' || r === 'ref') role = 'sample';
          else if (r === 'cover') role = 'cover';
          else if (r === 'preview') role = 'preview';
        }

        // Look for explicit tpl_XXXX identifier with a genuine semantic slug (not just timestamp/asset)
        const tplIdMatch = asset.filename.match(/tpl_[a-zA-Z0-9_\-]+/i);
        if (tplIdMatch) {
          // Normalize base ID by stripping role suffix/prefix if attached
          const rawId = tplIdMatch[0]
            .replace(/_(face|before|sample|after|cover|ref|preview)$/i, '')
            .replace(/^(tpl_)?(face|before|sample|after|cover|ref|preview)_/i, 'tpl_');
          
          // Reject generic upload timestamp IDs from becoming fake templates
          if (!/tpl_(asset|cover|before|face|sample|admin)_[0-9]+/i.test(rawId)) {
            matchedId = rawId;
          }
        }

        if (matchedId && matchedId.length > 6) {
          if (!templateGroups.has(matchedId)) {
            templateGroups.set(matchedId, {
              templateId: matchedId,
              allAssets: []
            });
          }
          const group = templateGroups.get(matchedId)!;
          const assetInfo = { url: asset.publicUrl, filename: asset.filename };
          group.allAssets.push(assetInfo);

          if (role === 'face') group.faceAsset = assetInfo;
          else if (role === 'before') group.beforeAsset = assetInfo;
          else if (role === 'sample') group.sampleResultAsset = assetInfo;
          else if (role === 'cover') group.coverAsset = assetInfo;
          else if (role === 'preview') group.mediaAsset = assetInfo;
        } else {
          // Ambiguous or single-asset file: keep in unassigned inventory, DO NOT guess into catalog
          this.unassignedRecoveryAssets.push({
            key: asset.key,
            filename: asset.filename,
            size: asset.size,
            lastModified: asset.lastModified,
            publicUrl: asset.publicUrl
          });
        }
      }

      const recoveredTemplates: Template[] = [];

      for (const [tplId, group] of templateGroups.entries()) {
        const proposedId = tplId.startsWith('tpl_') ? tplId : `tpl_${tplId}`;

        // If template was explicitly deleted/tombstoned, NEVER recover or recreate it!
        if (
          deletedIds.has(proposedId) ||
          deletedIds.has(tplId) ||
          Array.from(deletedIds).some(delId => proposedId.includes(delId) || tplId.includes(delId))
        ) {
          skippedCount += group.allAssets.length;
          continue;
        }

        // If template already exists in catalog, never create a duplicate!
        if (this.db.templates.some(t => t.id === proposedId)) {
          skippedCount += group.allAssets.length;
          continue;
        }

        // Strict template integrity: Group MUST have at least 2 distinct assets (e.g. before/face + sample)
        // or a verified multi-asset structure to qualify as a template record
        if (!group.beforeAsset && !group.faceAsset && group.allAssets.length < 2) {
          group.allAssets.forEach(a => {
            this.unassignedRecoveryAssets.push({
              key: a.filename,
              filename: a.filename,
              size: 0,
              lastModified: new Date(),
              publicUrl: a.url
            });
          });
          continue;
        }

        // Resolve primary result reference
        const sampleResultUrl = group.sampleResultAsset?.url || group.coverAsset?.url || group.mediaAsset?.url || group.allAssets[0]?.url;
        if (!sampleResultUrl) continue;

        const coverUrl = group.coverAsset?.url || sampleResultUrl;
        const previewUrl = group.mediaAsset?.url || sampleResultUrl;
        const beforeUrl = group.beforeAsset?.url || undefined;
        const faceThumbnailUrl = group.faceAsset?.url || undefined;

        const fn = sampleResultUrl.toLowerCase();
        const isVideo = fn.endsWith('.mp4') || fn.endsWith('.mov') || fn.endsWith('.webm');

        // Derive category from title/path safely
        let category: TemplateCategory = 'Devotional';
        if (/devotional|hanuman|mahadev|ram/i.test(tplId)) category = 'Devotional';
        else if (/royal|swag|sherwani|maharaja/i.test(tplId)) category = 'Royal Swag';
        else if (/navratri|durga|garba/i.test(tplId)) category = 'Navratri Special';
        else if (/retro|80s|vintage/i.test(tplId)) category = 'Retro 80s';
        else if (/hair|grooming|male/i.test(tplId)) category = 'Male Hairstyle';
        else if (/fashion|runway/i.test(tplId)) category = 'Fashion';
        else if (/couple|romance/i.test(tplId)) category = 'Couple';
        else if (/festival|diwali|holi/i.test(tplId)) category = 'Festival';
        else if (/luxury|car/i.test(tplId)) category = 'Luxury';
        else category = 'Trending';

        const categoryPrompt = this.getCategoryPrompt(category);
        const cleanTitle = tplId
          .replace(/^tpl_/i, '')
          .replace(/[_-]+/g, ' ')
          .trim();
        const displayTitle = cleanTitle.length > 2
          ? `${category} - ${cleanTitle.substring(0, 30)}`
          : `${category} Look (R2 Recovered)`;

        const restoredTemplate: Template = {
          id: proposedId,
          title: displayTitle,
          type: isVideo ? 'video' : 'photo',
          inputType: isVideo ? 'IMAGE_OR_VIDEO' : 'IMAGE_ONLY',
          category,
          cover: coverUrl,
          preview: previewUrl,
          referenceImageUrl: sampleResultUrl,
          sampleFaceThumbnail: faceThumbnailUrl,
          sampleBefore: beforeUrl,
          sampleResult: sampleResultUrl,
          sampleAfter: sampleResultUrl,
          description: `${category} style template restored from Cloudflare R2 storage.`,
          aspectRatio: '9:16',
          requiredInputs: [
            {
              id: isVideo ? 'user_media' : 'user_photo',
              label: isVideo ? 'Upload Photo or Video' : 'Upload Your Photo',
              type: isVideo ? 'video' : 'image',
              description: 'Clear front-facing portrait photo'
            }
          ],
          creditCost: isVideo ? 25 : 10,
          providerCostUsd: isVideo ? 0.25 : 0.08,
          engine: 'AI_GENERATION',
          provider: isVideo ? 'higgsfield' : 'gemini',
          model: isVideo ? 'hf_mult_motion_control_flash' : 'gemini-3.1-flash-image',
          workflow: isVideo ? 'MOTION_TRANSFER' : 'gemini-photo-style',
          recipe: {
            version: '1.0',
            inputType: isVideo ? 'IMAGE_OR_VIDEO' : 'IMAGE_ONLY',
            provider: isVideo ? 'higgsfield' : 'gemini',
            model: isVideo ? 'hf_mult_motion_control_flash' : 'gemini-3.1-flash-image',
            engine: 'AI_GENERATION',
            prompt: categoryPrompt,
            workflow: isVideo ? 'MOTION_TRANSFER' : 'gemini-photo-style',
            aspectRatio: '9:16',
            referenceAssets: [sampleResultUrl],
            referenceImageUrl: sampleResultUrl,
            sampleBefore: beforeUrl,
            sampleResult: sampleResultUrl,
            sampleFaceThumbnail: faceThumbnailUrl
          },
          sortOrder: 0,
          isFeatured: true,
          isActive: true,
          tags: [category, 'Recovered from R2', isVideo ? 'Video' : 'Photo'],
          likesCount: 0,
          resolutionLabel: isVideo ? '1080p 60FPS' : '4K Ultra HD'
        };

        this.db.templates.unshift(restoredTemplate);
        group.allAssets.forEach(a => {
          knownMediaSet.add(a.url);
          knownMediaSet.add(a.filename);
        });

        this.save();
        await this.syncToFirestore('templates', restoredTemplate.id, restoredTemplate);
        recoveredTemplates.push(restoredTemplate);
      }

      if (recoveredTemplates.length > 0) {
        console.log(`[R2 Safe Recovery] Grouped and restored ${recoveredTemplates.length} templates with verified 3-asset roles into database & Firestore.`);
      }

      return {
        scanned: r2Objects.length,
        recoveredCount: recoveredTemplates.length,
        recoveredTemplates,
        skippedCount,
        unassignedCount: this.unassignedRecoveryAssets.length
      };
    } catch (err: any) {
      console.error('[R2 Safe Recovery Error]:', err.message);
      throw err;
    }
  }

  public getBanners(): HomeBannerItem[] {
    return this.db.banners || [];
  }

  public async setBanners(banners: HomeBannerItem[]): Promise<void> {
    this.db.banners = banners;
    this.save();
    this.fireAndForgetSync('config', 'banners', { banners, updatedAt: new Date().toISOString() }, false);
    await this.bumpCatalogRevision();
  }

  public getPricingBanner(): PricingBannerConfig | null {
    if (!this.db.pricingBanner) return null;
    if (!this.db.pricingBanner.items || !Array.isArray(this.db.pricingBanner.items)) {
      if (this.db.pricingBanner.mediaUrl) {
        this.db.pricingBanner.items = [
          {
            id: 'banner_initial',
            mediaUrl: this.db.pricingBanner.mediaUrl,
            mediaType: this.db.pricingBanner.mediaType || 'image',
            posterUrl: this.db.pricingBanner.posterUrl,
            isEnabled: this.db.pricingBanner.isEnabled !== false,
            altText: this.db.pricingBanner.altText || 'Lumina VIP Creator Pass',
            createdAt: this.db.pricingBanner.updatedAt || new Date().toISOString()
          }
        ];
      } else {
        this.db.pricingBanner.items = [];
      }
    }
    return this.db.pricingBanner;
  }

  public getPricingBannerPool(): PricingBannerItem[] {
    const config = this.getPricingBanner();
    return config?.items || [];
  }

  public getRandomActivePricingBanner(): PricingBannerItem | null {
    const pool = this.getPricingBannerPool();
    const active = pool.filter(item => item.isEnabled !== false && item.mediaUrl && item.mediaUrl.trim().length > 0);
    if (active.length > 0) {
      const idx = Math.floor(Math.random() * active.length);
      return active[idx];
    }
    // Fallback to legacy single banner if items array was empty
    const legacy = this.db.pricingBanner;
    if (legacy && legacy.isEnabled !== false && legacy.mediaUrl) {
      return {
        id: 'banner_legacy',
        mediaUrl: legacy.mediaUrl,
        mediaType: legacy.mediaType || 'image',
        posterUrl: legacy.posterUrl,
        isEnabled: true,
        altText: legacy.altText,
        createdAt: legacy.updatedAt || new Date().toISOString()
      };
    }
    return null;
  }

  public addPricingBannerItem(data: {
    mediaUrl: string;
    mediaType?: 'image' | 'video';
    posterUrl?: string;
    isEnabled?: boolean;
    altText?: string;
  }): PricingBannerItem {
    const newItem: PricingBannerItem = {
      id: `pbn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      mediaUrl: data.mediaUrl,
      mediaType: data.mediaType === 'video' ? 'video' : 'image',
      posterUrl: data.posterUrl,
      isEnabled: data.isEnabled !== false,
      altText: data.altText || 'Lumina VIP Creator Pass',
      createdAt: new Date().toISOString()
    };

    const currentConfig = this.getPricingBanner();
    const items = currentConfig?.items ? [...currentConfig.items, newItem] : [newItem];

    const updated: PricingBannerConfig = {
      items,
      mediaUrl: newItem.mediaUrl,
      mediaType: newItem.mediaType,
      posterUrl: newItem.posterUrl,
      isEnabled: true,
      altText: newItem.altText,
      updatedAt: new Date().toISOString()
    };

    this.db.pricingBanner = updated;
    this.save();
    this.fireAndForgetSync('config', 'pricing_banner', updated, false);
    return newItem;
  }

  public deletePricingBannerItem(id: string): boolean {
    const currentConfig = this.getPricingBanner();
    if (!currentConfig || !currentConfig.items) return false;
    const initialLen = currentConfig.items.length;
    currentConfig.items = currentConfig.items.filter(item => item.id !== id);
    if (currentConfig.items.length !== initialLen) {
      currentConfig.updatedAt = new Date().toISOString();
      if (currentConfig.items.length > 0) {
        currentConfig.mediaUrl = currentConfig.items[0].mediaUrl;
        currentConfig.mediaType = currentConfig.items[0].mediaType;
        currentConfig.posterUrl = currentConfig.items[0].posterUrl;
      } else {
        currentConfig.mediaUrl = '';
      }
      this.db.pricingBanner = currentConfig;
      this.save();
      this.fireAndForgetSync('config', 'pricing_banner', currentConfig, false);
      return true;
    }
    return false;
  }

  public togglePricingBannerItem(id: string, isEnabled: boolean): PricingBannerItem | null {
    const currentConfig = this.getPricingBanner();
    if (!currentConfig || !currentConfig.items) return null;
    const item = currentConfig.items.find(i => i.id === id);
    if (!item) return null;
    item.isEnabled = isEnabled;
    currentConfig.updatedAt = new Date().toISOString();
    this.db.pricingBanner = currentConfig;
    this.save();
    this.fireAndForgetSync('config', 'pricing_banner', currentConfig, false);
    return item;
  }

  public updatePricingBannerItem(id: string, updates: Partial<PricingBannerItem>): PricingBannerItem | null {
    const currentConfig = this.getPricingBanner();
    if (!currentConfig || !currentConfig.items) return null;
    const item = currentConfig.items.find(i => i.id === id);
    if (!item) return null;
    Object.assign(item, updates);
    currentConfig.updatedAt = new Date().toISOString();
    this.db.pricingBanner = currentConfig;
    this.save();
    this.fireAndForgetSync('config', 'pricing_banner', currentConfig, false);
    return item;
  }

  public setPricingBanner(banner: {
    mediaUrl: string;
    mediaType: 'image' | 'video';
    posterUrl?: string;
    isEnabled: boolean;
    altText?: string;
  }): PricingBannerConfig {
    const existing = this.getPricingBanner();
    const existingItems = existing?.items || [];
    
    // Check if item already exists with this mediaUrl
    let items = [...existingItems];
    const existingItemIdx = items.findIndex(i => i.mediaUrl === banner.mediaUrl);
    if (existingItemIdx !== -1) {
      items[existingItemIdx] = {
        ...items[existingItemIdx],
        ...banner
      };
    } else if (banner.mediaUrl) {
      items.unshift({
        id: `pbn_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        mediaUrl: banner.mediaUrl,
        mediaType: banner.mediaType,
        posterUrl: banner.posterUrl,
        isEnabled: banner.isEnabled,
        altText: banner.altText,
        createdAt: new Date().toISOString()
      });
    }

    const updated: PricingBannerConfig = {
      ...banner,
      items,
      updatedAt: new Date().toISOString()
    };
    this.db.pricingBanner = updated;
    this.save();
    this.fireAndForgetSync('config', 'pricing_banner', updated, false);
    return updated;
  }

  public getFaceSwapDemoVideoUrl(): string {
    return (
      this.db.faceSwapDemoVideoUrl ||
      'https://assets.mixkit.co/videos/preview/mixkit-girl-dancing-happy-in-a-field-of-yellow-flowers-40277-large.mp4'
    );
  }

  public setFaceSwapDemoVideoUrl(url: string): void {
    this.db.faceSwapDemoVideoUrl = url;
    this.save();
    this.fireAndForgetSync('config', 'faceswap_demo', { demoVideoUrl: url, updatedAt: new Date().toISOString() }, false);
  }

  public getFaceSwapTutorialConfig(publishedOnly: boolean = true): FaceSwapTutorialVideoConfig {
    const cfg = this.db.faceSwapTutorial;
    if (!cfg || !cfg.videoUrl) {
      return {
        videoUrl: '',
        isPublished: false,
        ...(cfg?.title ? { title: cfg.title } : {}),
        ...(cfg?.updatedAt ? { updatedAt: cfg.updatedAt } : {})
      };
    }
    if (publishedOnly && !cfg.isPublished) {
      return {
        videoUrl: '',
        isPublished: false,
        ...(cfg.updatedAt ? { updatedAt: cfg.updatedAt } : {})
      };
    }
    return { ...cfg };
  }

  public async getFaceSwapTutorialConfigAuthoritative(): Promise<FaceSwapTutorialVideoConfig> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to read tutorial video configuration.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const docSnap = await fsDb.collection('config').doc('faceswap_tutorial').get();
      if (docSnap?.exists && docSnap.data()) {
        const td = docSnap.data() as Partial<FaceSwapTutorialVideoConfig>;
        this.db.faceSwapTutorial = {
          videoUrl: typeof td.videoUrl === 'string' ? td.videoUrl.trim() : '',
          isPublished: Boolean(td.isPublished && td.videoUrl),
          ...(td.title ? { title: td.title } : {}),
          ...(td.storageProvider === 'cloudflare_r2' ? { storageProvider: 'cloudflare_r2' as const } : {}),
          ...(td.r2Key ? { r2Key: td.r2Key } : {}),
          ...(td.fileId ? { fileId: td.fileId } : {}),
          ...(td.updatedAt ? { updatedAt: td.updatedAt } : {}),
          ...(td.updatedBy ? { updatedBy: td.updatedBy } : {})
        };
        this.save();
      }
    }
    return this.getFaceSwapTutorialConfig(false);
  }

  public async setFaceSwapTutorialConfigAuthoritative(
    next: FaceSwapTutorialVideoConfig
  ): Promise<FaceSwapTutorialVideoConfig> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to save tutorial video configuration.');
    }
    const cleanUrl = (next.videoUrl || '').trim();
    const record: FaceSwapTutorialVideoConfig = {
      videoUrl: cleanUrl,
      isPublished: Boolean(next.isPublished && cleanUrl),
      ...(next.title?.trim() ? { title: next.title.trim().slice(0, 120) } : {}),
      ...(next.storageProvider === 'cloudflare_r2' ? { storageProvider: 'cloudflare_r2' as const } : {}),
      ...(next.r2Key ? { r2Key: next.r2Key } : {}),
      ...(next.fileId ? { fileId: next.fileId } : {}),
      updatedAt: next.updatedAt || new Date().toISOString(),
      ...(next.updatedBy ? { updatedBy: next.updatedBy } : {})
    };
    const payload = JSON.parse(JSON.stringify(record));
    assertValidFirestoreEntity(payload);

    const fsDb = this.firestoreDb;
    if (fsDb) {
      await fsDb.collection('config').doc('faceswap_tutorial').set(payload, { merge: false });
    } else if (!isIsolatedTestEnv) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database connection is required to persist tutorial video configuration.');
    }

    this.db.faceSwapTutorial = record;
    this.save();
    return { ...record };
  }

  public async clearFaceSwapTutorialConfigAuthoritative(
    actorEmail?: string
  ): Promise<FaceSwapTutorialVideoConfig> {
    return this.setFaceSwapTutorialConfigAuthoritative({
      videoUrl: '',
      isPublished: false,
      updatedAt: new Date().toISOString(),
      updatedBy: actorEmail || 'authorized_admin'
    });
  }

  /* =========================================================================
     MULTI-PLACEMENT TUTORIAL VIDEOS (4 Placements x N Videos, Cloudflare R2)
  ========================================================================= */
  public getTutorialsByPlacement(publishedOnly: boolean = true): TutorialsByPlacement {
    const normalized = normalizeTutorialsByPlacement(
      this.db.tutorialsByPlacement,
      this.db.faceSwapTutorial
    );
    this.db.tutorialsByPlacement = normalized;
    const out = createEmptyTutorialsByPlacement();
    for (const placement of TUTORIAL_PLACEMENTS) {
      const items = (normalized[placement] || []).filter((item) =>
        publishedOnly ? Boolean(item.isPublished && item.videoUrl) : true
      );
      out[placement] = items.map((i) => ({ ...i })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }
    return out;
  }

  public getTutorialGuidesByPlacement(): TutorialGuidesByPlacement {
    const normalized = normalizeTutorialGuidesByPlacement(this.db.tutorialGuidesByPlacement);
    this.db.tutorialGuidesByPlacement = normalized;
    const out = createEmptyTutorialGuidesByPlacement();
    for (const placement of TUTORIAL_PLACEMENTS) {
      out[placement] = { ...normalized[placement] };
    }
    return out;
  }

  public async getTutorialsByPlacementAuthoritative(
    publishedOnly: boolean = false
  ): Promise<TutorialsByPlacement> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to read tutorial videos.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const docSnap = await fsDb.collection('config').doc('tutorials_by_placement').get();
      if (docSnap?.exists && docSnap.data()) {
        this.db.tutorialsByPlacement = normalizeTutorialsByPlacement(
          docSnap.data()?.placements || docSnap.data(),
          this.db.faceSwapTutorial
        );
        this.db.tutorialGuidesByPlacement = normalizeTutorialGuidesByPlacement(
          docSnap.data()?.guides
        );
        this.save();
      }
    }
    return this.getTutorialsByPlacement(publishedOnly);
  }

  private async persistTutorialsByPlacementMap(
    map: TutorialsByPlacement,
    actorEmail?: string,
    guidesOverride?: TutorialGuidesByPlacement
  ): Promise<TutorialsByPlacement> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to persist tutorial videos.');
    }
    const sanitized = normalizeTutorialsByPlacement(map);
    const sanitizedGuides = normalizeTutorialGuidesByPlacement(
      guidesOverride ?? this.db.tutorialGuidesByPlacement
    );
    const nowIso = new Date().toISOString();
    const payload = JSON.parse(
      JSON.stringify({
        placements: sanitized,
        guides: sanitizedGuides,
        updatedAt: nowIso,
        updatedBy: actorEmail || 'authorized_admin'
      })
    );
    assertValidFirestoreEntity(payload);

    const fsDb = this.firestoreDb;
    if (fsDb) {
      await fsDb.collection('config').doc('tutorials_by_placement').set(payload, { merge: false });
    } else if (!isIsolatedTestEnv) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database connection is required to persist tutorial videos.');
    }

    this.db.tutorialsByPlacement = sanitized;
    this.db.tutorialGuidesByPlacement = sanitizedGuides;
    // Keep legacy config/faceswap_tutorial synced with first published (or first) item of faceswap_create_own
    const primaryCreateOwn =
      sanitized.faceswap_create_own.find((v) => v.isPublished && v.videoUrl) ||
      sanitized.faceswap_create_own[0];
    if (primaryCreateOwn) {
      await this.setFaceSwapTutorialConfigAuthoritative({
        videoUrl: primaryCreateOwn.videoUrl,
        isPublished: Boolean(primaryCreateOwn.isPublished && primaryCreateOwn.videoUrl),
        title: primaryCreateOwn.title,
        storageProvider: primaryCreateOwn.storageProvider,
        r2Key: primaryCreateOwn.r2Key,
        fileId: primaryCreateOwn.fileId,
        updatedAt: primaryCreateOwn.updatedAt || nowIso,
        updatedBy: actorEmail || primaryCreateOwn.updatedBy || 'authorized_admin'
      });
    } else {
      await this.clearFaceSwapTutorialConfigAuthoritative(actorEmail);
    }

    this.save();
    return this.getTutorialsByPlacement(false);
  }

  public async updateTutorialGuideAuthoritative(
    placement: TutorialPlacementId,
    patch: Partial<Pick<TutorialPlacementGuide, 'titleHi' | 'titleEn' | 'guideTextHi' | 'guideTextEn'>>,
    actorEmail?: string
  ): Promise<{ guide: TutorialPlacementGuide; guides: TutorialGuidesByPlacement }> {
    const currentTutorials = await this.getTutorialsByPlacementAuthoritative(false);
    const currentGuides = this.getTutorialGuidesByPlacement();
    const existing = currentGuides[placement] || { ...DEFAULT_TUTORIAL_GUIDES[placement] };
    const nextGuide: TutorialPlacementGuide = {
      placement,
      titleHi:
        patch.titleHi !== undefined && patch.titleHi.trim()
          ? patch.titleHi.trim().slice(0, 140)
          : existing.titleHi,
      titleEn:
        patch.titleEn !== undefined && patch.titleEn.trim()
          ? patch.titleEn.trim().slice(0, 140)
          : existing.titleEn,
      guideTextHi:
        patch.guideTextHi !== undefined && patch.guideTextHi.trim()
          ? patch.guideTextHi.trim().slice(0, 2000)
          : existing.guideTextHi,
      guideTextEn:
        patch.guideTextEn !== undefined && patch.guideTextEn.trim()
          ? patch.guideTextEn.trim().slice(0, 2000)
          : existing.guideTextEn,
      updatedAt: new Date().toISOString(),
      updatedBy: actorEmail || 'authorized_admin'
    };
    const nextGuides: TutorialGuidesByPlacement = {
      ...currentGuides,
      [placement]: nextGuide
    };
    await this.persistTutorialsByPlacementMap(currentTutorials, actorEmail, nextGuides);
    return { guide: nextGuide, guides: this.getTutorialGuidesByPlacement() };
  }

  public async addTutorialItemAuthoritative(
    item: Omit<TutorialVideoItem, 'id' | 'updatedAt'> & { id?: string }
  ): Promise<{ item: TutorialVideoItem; tutorials: TutorialsByPlacement; deduplicated?: boolean }> {
    const current = await this.getTutorialsByPlacementAuthoritative(false);
    const list = [...(current[item.placement] || [])];
    const cleanTitle = (item.title || 'Tutorial Video').trim().slice(0, 120);
    const cleanIdem = typeof item.idempotencyKey === 'string' && item.idempotencyKey.trim()
      ? item.idempotencyKey.trim().slice(0, 120)
      : undefined;

    // Idempotent retry & duplicate clip reconciliation (Guardrail 1):
    // If metadata already persisted to Firestore on an earlier attempt whose HTTP response was missed,
    // return the authoritative existing record without inserting a duplicate clip.
    const existingMatch = list.find((existing) => {
      if (cleanIdem && existing.idempotencyKey && existing.idempotencyKey === cleanIdem) return true;
      if (item.fileId && existing.fileId && existing.fileId === item.fileId) return true;
      if (item.r2Key && existing.r2Key && existing.r2Key === item.r2Key) return true;
      if (item.videoUrl && existing.videoUrl === item.videoUrl && existing.title === cleanTitle) return true;
      return false;
    });
    if (existingMatch) {
      return { item: existingMatch, tutorials: current, deduplicated: true };
    }

    const nextItem: TutorialVideoItem = {
      ...item,
      id: item.id && item.id.trim() ? item.id.trim() : `tut_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      title: cleanTitle,
      description: item.description ? item.description.trim().slice(0, 300) : undefined,
      originalUrl: (item.originalUrl || item.videoUrl || '').trim() || undefined,
      order: typeof item.order === 'number' && Number.isFinite(item.order) ? item.order : list.length,
      isPublished: Boolean(item.isPublished && item.videoUrl),
      ...(cleanIdem ? { idempotencyKey: cleanIdem } : {}),
      updatedAt: new Date().toISOString()
    };
    list.push(nextItem);
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const nextMap: TutorialsByPlacement = { ...current, [item.placement]: list };
    const saved = await this.persistTutorialsByPlacementMap(nextMap, item.updatedBy);
    return { item: nextItem, tutorials: saved, deduplicated: false };
  }

  public async updateTutorialItemAuthoritative(
    placement: TutorialPlacementId,
    id: string,
    patch: Partial<Pick<TutorialVideoItem, 'title' | 'description' | 'videoUrl' | 'originalUrl' | 'posterWebpUrl' | 'preview480Url' | 'playback720Url' | 'playbackMasterUrl' | 'hlsManifestUrl' | 'optimizationStatus' | 'optimizationError' | 'optimizedAt' | 'derivatives' | 'isPublished' | 'order' | 'storageProvider' | 'r2Key' | 'fileId' | 'sizeBytes' | 'durationSeconds' | 'updatedBy'>>
  ): Promise<{ item: TutorialVideoItem | null; tutorials: TutorialsByPlacement }> {
    const current = await this.getTutorialsByPlacementAuthoritative(false);
    const list = [...(current[placement] || [])];
    const idx = list.findIndex((t) => t.id === id);
    if (idx === -1) {
      return { item: null, tutorials: current };
    }
    const existing = list[idx];
    const updatedItem: TutorialVideoItem = {
      ...existing,
      ...patch,
      placement,
      id,
      title: patch.title !== undefined ? patch.title.trim().slice(0, 120) : existing.title,
      description: patch.description !== undefined ? (patch.description.trim().slice(0, 300) || undefined) : existing.description,
      videoUrl: patch.videoUrl !== undefined ? patch.videoUrl.trim() : existing.videoUrl,
      originalUrl:
        patch.originalUrl !== undefined
          ? (patch.originalUrl.trim() || undefined)
          : (existing.originalUrl || existing.videoUrl || undefined),
      isPublished:
        patch.isPublished !== undefined
          ? Boolean(patch.isPublished && (patch.videoUrl ?? existing.videoUrl))
          : existing.isPublished,
      order: typeof patch.order === 'number' && Number.isFinite(patch.order) ? patch.order : existing.order,
      updatedAt: new Date().toISOString()
    };
    list[idx] = updatedItem;
    list.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const nextMap: TutorialsByPlacement = { ...current, [placement]: list };
    const saved = await this.persistTutorialsByPlacementMap(nextMap, patch.updatedBy);
    return { item: updatedItem, tutorials: saved };
  }

  public async deleteTutorialItemAuthoritative(
    placement: TutorialPlacementId,
    id: string,
    actorEmail?: string
  ): Promise<{ deletedItem: TutorialVideoItem | null; tutorials: TutorialsByPlacement }> {
    const current = await this.getTutorialsByPlacementAuthoritative(false);
    const list = [...(current[placement] || [])];
    const idx = list.findIndex((t) => t.id === id);
    if (idx === -1) {
      return { deletedItem: null, tutorials: current };
    }
    const [deletedItem] = list.splice(idx, 1);
    const reordered = list.map((item, i) => ({ ...item, order: i }));
    const nextMap: TutorialsByPlacement = { ...current, [placement]: reordered };
    const saved = await this.persistTutorialsByPlacementMap(nextMap, actorEmail);
    return { deletedItem, tutorials: saved };
  }

  /* =========================================================================
     FACE SWAP SCENES (Individual Scene / Template Management)
  ========================================================================= */
  public getFaceSwapScenes(includeInactive = false): FaceSwapScene[] {
    const scenes = this.db.faceSwapScenes || [];
    const sorted = [...scenes].sort((a, b) => (a.order ?? 999999) - (b.order ?? 999999));
    if (includeInactive) {
      return sorted;
    }
    return sorted.filter(s => s.isActive !== false && s.status !== 'draft');
  }

  public getFaceSwapScene(id: string): FaceSwapScene | null {
    const scenes = this.db.faceSwapScenes || [];
    return scenes.find(s => s.id === id) || null;
  }

  public async reorderFaceSwapScenes(orderedIds: string[]): Promise<FaceSwapScene[]> {
    if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
      return this.getFaceSwapScenes(true);
    }

    // 1. Sanitize and deduplicate incoming IDs
    const sanitizedIds = Array.from(
      new Set(
        orderedIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
      )
    );

    const sceneMap = new Map<string, FaceSwapScene>();
    for (const s of (this.db.faceSwapScenes || [])) {
      sceneMap.set(s.id, s);
    }

    // 2. Filter strictly to valid existing IDs
    const validOrderedIds = sanitizedIds.filter((id) => sceneMap.has(id));
    if (validOrderedIds.length === 0) {
      return this.getFaceSwapScenes(true);
    }

    // 3. Assign sequential order to specified scenes
    const reordered: FaceSwapScene[] = [];
    validOrderedIds.forEach((id, index) => {
      const s = sceneMap.get(id);
      if (s) {
        s.order = index;
        s.updatedAt = new Date().toISOString();
        reordered.push(s);
        sceneMap.delete(id);
      }
    });

    // 4. Preserve relative ordering of remaining/unspecified scenes
    const remainingScenes = Array.from(sceneMap.values()).sort(
      (a, b) => (a.order ?? 999999) - (b.order ?? 999999)
    );
    let remainingOrder = validOrderedIds.length;
    for (const remaining of remainingScenes) {
      remaining.order = remainingOrder++;
      reordered.push(remaining);
    }

    this.db.faceSwapScenes = reordered.sort((a, b) => (a.order ?? 999999) - (b.order ?? 999999));
    this.save();

    // 5. Authoritative Firestore Persistence
    if (!adminFirestoreDb) {
      if (process.env.NODE_ENV !== 'test' && !process.env.IS_ISOLATED_TEST) {
        throw new Error('Authoritative Firestore database connection is not available. Face Swap scene order cannot be saved permanently to Cloud.');
      }
    } else {
      try {
        await adminFirestoreDb.collection('config').doc('faceswap_scenes').set({
          scenes: JSON.parse(JSON.stringify(this.db.faceSwapScenes)),
          updatedAt: new Date().toISOString()
        }, { merge: true });

        // Verification read-back
        const verifyDoc = await adminFirestoreDb.collection('config').doc('faceswap_scenes').get();
        if (!verifyDoc.exists || !verifyDoc.data()?.scenes) {
          throw new Error('Firestore read-back verification failed for faceswap_scenes configuration.');
        }
      } catch (err: any) {
        console.error('[Database Critical] Failed to persist reordered FaceSwap scenes to Firestore:', err.message);
        throw new Error(`Firestore scene reorder failed: ${err.message}`);
      }
    }

    return this.getFaceSwapScenes(true);
  }

  public async createFaceSwapScene(sceneData: FaceSwapScene): Promise<FaceSwapScene> {
    if (!this.db.faceSwapScenes) {
      this.db.faceSwapScenes = [];
    }
    const normalizedCats =
      Array.isArray(sceneData.categories) && sceneData.categories.length > 0
        ? normalizeFaceSwapCategoriesList(sceneData.categories, sceneData.category)
        : undefined;
    const newScene: FaceSwapScene = {
      ...sceneData,
      ...(normalizedCats
        ? { category: normalizedCats[0], categories: normalizedCats }
        : {}),
      id: sceneData.id || `fsv_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      isActive: sceneData.isActive !== false,
      status: sceneData.status || 'published',
      createdAt: sceneData.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    if (!adminFirestoreDb) {
      if (process.env.NODE_ENV !== 'test' && !process.env.IS_ISOLATED_TEST) {
        throw new Error('Authoritative Firestore database connection is not available. Face Swap scene cannot be saved permanently to Cloud.');
      }
    } else {
      try {
        const proposedScenes = [newScene, ...this.db.faceSwapScenes.filter(s => s.id !== newScene.id)];
        await adminFirestoreDb.collection('config').doc('faceswap_scenes').set({
          scenes: JSON.parse(JSON.stringify(proposedScenes)),
          updatedAt: new Date().toISOString()
        }, { merge: true });

        // Verification read-back
        const verifyDoc = await adminFirestoreDb.collection('config').doc('faceswap_scenes').get();
        if (!verifyDoc.exists || !verifyDoc.data()?.scenes) {
          throw new Error('Firestore read-back verification failed for faceswap_scenes document.');
        }
      } catch (firestoreErr: any) {
        console.error('[Database Critical] Firestore write failure for Face Swap scene:', firestoreErr.message);
        throw new Error(`Firestore scene write failed: ${firestoreErr.message}`);
      }
    }

    this.db.faceSwapScenes.unshift(newScene);
    this.save();
    return newScene;
  }

  public async updateFaceSwapScene(id: string, updates: Partial<FaceSwapScene>): Promise<FaceSwapScene | null> {
    if (!this.db.faceSwapScenes) return null;
    const scene = this.db.faceSwapScenes.find(s => s.id === id);
    if (!scene) return null;

    const normalizedUpdates: Partial<FaceSwapScene> = { ...updates };
    if (updates.categories !== undefined) {
      const normalized = normalizeFaceSwapCategoriesList(
        updates.categories,
        updates.category ?? scene.category
      );
      normalizedUpdates.categories = normalized;
      normalizedUpdates.category = normalized[0];
    }

    const proposedScene = { ...scene, ...normalizedUpdates, updatedAt: new Date().toISOString() };
    const proposedScenes = this.db.faceSwapScenes.map(s => s.id === id ? proposedScene : s);

    if (!adminFirestoreDb) {
      if (process.env.NODE_ENV !== 'test' && !process.env.IS_ISOLATED_TEST) {
        throw new Error('Authoritative Firestore database connection is not available. Face Swap scene cannot be updated permanently on Cloud.');
      }
    } else {
      try {
        await adminFirestoreDb.collection('config').doc('faceswap_scenes').set({
          scenes: JSON.parse(JSON.stringify(proposedScenes)),
          updatedAt: new Date().toISOString()
        }, { merge: true });

        const verifyDoc = await adminFirestoreDb.collection('config').doc('faceswap_scenes').get();
        if (!verifyDoc.exists || !verifyDoc.data()?.scenes) {
          throw new Error('Firestore read-back verification failed for faceswap_scenes document.');
        }
      } catch (firestoreErr: any) {
        console.error(`[Database Critical] Firestore update failure for Face Swap scene ${id}:`, firestoreErr.message);
        throw new Error(`Firestore scene update failed: ${firestoreErr.message}`);
      }
    }

    Object.assign(scene, normalizedUpdates, { updatedAt: new Date().toISOString() });
    this.save();
    return scene;
  }

  public async deleteFaceSwapScene(id: string): Promise<boolean> {
    if (!this.db.faceSwapScenes) return false;
    const index = this.db.faceSwapScenes.findIndex(s => s.id === id);
    if (index === -1) return false;

    const proposedScenes = this.db.faceSwapScenes.filter(s => s.id !== id);

    if (!adminFirestoreDb) {
      if (process.env.NODE_ENV !== 'test' && !process.env.IS_ISOLATED_TEST) {
        throw new Error('Authoritative Firestore database connection is not available. Face Swap scene cannot be deleted permanently from Cloud.');
      }
    } else {
      try {
        await adminFirestoreDb.collection('config').doc('faceswap_scenes').set({
          scenes: JSON.parse(JSON.stringify(proposedScenes)),
          updatedAt: new Date().toISOString()
        }, { merge: true });

        const verifyDoc = await adminFirestoreDb.collection('config').doc('faceswap_scenes').get();
        if (!verifyDoc.exists || !verifyDoc.data()?.scenes) {
          throw new Error('Firestore read-back verification failed for faceswap_scenes document after delete.');
        }
      } catch (firestoreErr: any) {
        console.error(`[Database Critical] Firestore delete failure for Face Swap scene ${id}:`, firestoreErr.message);
        throw new Error(`Firestore scene delete failed: ${firestoreErr.message}`);
      }
    }

    this.db.faceSwapScenes.splice(index, 1);
    this.save();
    return true;
  }

  /**
   * Real, working user like toggle on templates.
   */
  public toggleTemplateLike(userId: string, templateId: string): { isLiked: boolean; totalLikes: number } {
    if (!this.db.userLikes[userId]) {
      this.db.userLikes[userId] = [];
    }
    const userLikes = this.db.userLikes[userId];
    const isAlreadyLiked = userLikes.includes(templateId);

    const tpl = this.db.templates.find(t => t.id === templateId);
    let totalLikes = tpl?.likesCount || 0;

    if (isAlreadyLiked) {
      this.db.userLikes[userId] = userLikes.filter(id => id !== templateId);
      totalLikes = Math.max(0, totalLikes - 1);
      if (tpl) tpl.likesCount = totalLikes;
    } else {
      this.db.userLikes[userId].push(templateId);
      totalLikes += 1;
      if (tpl) tpl.likesCount = totalLikes;
    }

    this.save();
    this.fireAndForgetSync('user_likes', userId, { templateIds: this.db.userLikes[userId] }, false);
    return { isLiked: !isAlreadyLiked, totalLikes };
  }

  public getUserLikedTemplates(userId: string): string[] {
    return this.db.userLikes[userId] || [];
  }

  /* =========================================================================
     PAYMENTS & SUBSCRIPTIONS
  ========================================================================= */
  public async recordPayment(record: PaymentRecord): Promise<void> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to record payment.');
    }

    const fsDb = this.firestoreDb;
    const subId = record.subscriptionId;
    const isNewVerifiedCapture = record.status === 'captured' && record.verificationStatus === 'verified';

    // Check shared payments/{subscriptionId} slot (authoritatively via Firestore when available) so a new attempt NEVER overwrites a distinct payment attempt
    let existingShared: PaymentRecord | null = null;
    if (subId) {
      if (fsDb) {
        try {
          const sharedSnap = await fsDb.collection('payments').doc(subId).get();
          if (sharedSnap.exists) {
            existingShared = sharedSnap.data() as PaymentRecord;
          }
        } catch (err: any) {
          console.error('[Firestore] FAIL-CLOSED recordPayment shared check failed:', err?.message || err);
          throw new AuthoritativeDatabaseError(`Firestore payment write pre-check failed: ${err?.message || err}`);
        }
      } else {
        existingShared = this.db.payments[subId] || null;
      }
    }

    const existingHasDistinctPayment = Boolean(
      existingShared?.paymentId &&
        existingShared.paymentId !== subId &&
        existingShared.paymentId !== record.paymentId
    );
    const existingIsCaptured = Boolean(
      existingShared &&
        existingShared.status === 'captured' &&
        existingShared.verificationStatus === 'verified'
    );
    const canWriteSharedSubKey =
      Boolean(subId) &&
      (!existingShared || (!existingHasDistinctPayment && !existingIsCaptured) || (isNewVerifiedCapture && !existingIsCaptured));

    // If upgrading shared slot from an older distinct attempt on verified capture, ensure old attempt stays preserved under its own pay_* doc
    if (canWriteSharedSubKey && existingShared && existingHasDistinctPayment && existingShared.paymentId) {
      this.db.payments[existingShared.paymentId] = existingShared;
      if (fsDb) {
        await this.syncToFirestore('payments', existingShared.paymentId, existingShared);
      }
    }

    const writtenDocKeys = new Set<string>();
    const primaryOrderKey =
      subId && record.orderId === subId && !canWriteSharedSubKey
        ? (record.paymentId && record.paymentId !== subId ? record.paymentId : record.id)
        : record.orderId;

    if (primaryOrderKey) {
      this.db.payments[primaryOrderKey] = record;
      writtenDocKeys.add(primaryOrderKey);
    }
    if (subId && subId !== primaryOrderKey && canWriteSharedSubKey) {
      this.db.payments[subId] = record;
      writtenDocKeys.add(subId);
    }
    if (record.paymentId && record.paymentId.startsWith('pay_')) {
      this.db.payments[record.paymentId] = record;
      writtenDocKeys.add(record.paymentId);
    } else if (record.paymentId && record.paymentId !== subId && !writtenDocKeys.has(record.paymentId)) {
      this.db.payments[record.paymentId] = record;
      writtenDocKeys.add(record.paymentId);
    }
    if (writtenDocKeys.size === 0 && record.id) {
      this.db.payments[record.id] = record;
      writtenDocKeys.add(record.id);
    }

    this.save();
    if (fsDb) {
      for (const docKey of writtenDocKeys) {
        const syncRes = await this.syncToFirestore('payments', docKey, record);
        if (!syncRes.cloudPersisted) {
          throw new AuthoritativeDatabaseError(`Failed to persist payment record '${docKey}' to Firestore: ${syncRes.error || 'write failed'}`);
        }
      }
    }
  }

  public getPayment(identifier: string): PaymentRecord | null {
    if (!identifier) return null;
    if (this.db.payments[identifier]) {
      return this.db.payments[identifier];
    }
    const found = Object.values(this.db.payments).find(
      p =>
        p.orderId === identifier ||
        p.subscriptionId === identifier ||
        p.paymentId === identifier ||
        p.id === identifier
    );
    return found || null;
  }

  public async getPaymentAuthoritative(identifier: string): Promise<PaymentRecord | null> {
    if (!identifier) return null;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to verify payment record.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        // Query Firestore directly so cross-Cloud-Run status transitions (e.g. pending -> captured) are never masked by stale RAM
        const directDoc = await fsDb.collection('payments').doc(identifier).get();
        if (directDoc.exists) {
          const rec = directDoc.data() as PaymentRecord;
          this.storePaymentInMemoryCache(rec, directDoc.id);
          return rec;
        }

        // Try where queries
        for (const field of ['paymentId', 'orderId', 'subscriptionId']) {
          const snap = await fsDb.collection('payments').where(field, '==', identifier).limit(1).get();
          if (!snap.empty) {
            const rec = snap.docs[0].data() as PaymentRecord;
            this.storePaymentInMemoryCache(rec, snap.docs[0].id);
            return rec;
          }
        }
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED getPaymentAuthoritative lookup error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore payment read failed: ${err?.message || err}`);
      }
      // Firestore explicitly confirmed no matching payment document -> purge stale RAM entries matching identifier
      for (const [k, p] of Object.entries(this.db.payments)) {
        if (
          k === identifier ||
          (p && (p.orderId === identifier || p.paymentId === identifier || p.id === identifier || p.subscriptionId === identifier))
        ) {
          delete this.db.payments[k];
        }
      }
      return null;
    }
    return this.getPayment(identifier);
  }

  public async getUserPaymentsAuthoritative(userId: string): Promise<PaymentRecord[]> {
    if (!userId) return [];
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to list user payments.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      let snap: any;
      try {
        snap = await fsDb.collection('payments').where('userId', '==', userId).get();
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED getUserPaymentsAuthoritative lookup error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore user payments read failed: ${err?.message || err}`);
      }
      for (const [k, p] of Object.entries(this.db.payments)) {
        if (p && p.userId === userId) {
          delete this.db.payments[k];
        }
      }
      if (snap && !snap.empty) {
        snap.forEach((d: any) => {
          const rec = d.data() as PaymentRecord;
          if (rec) this.storePaymentInMemoryCache(rec, d.id);
        });
      }
    }
    const dedup = new Map<string, PaymentRecord>();
    for (const p of Object.values(this.db.payments)) {
      if (p && p.userId === userId) {
        const key = p.id || `${p.orderId}_${p.subscriptionId || ''}`;
        const prev = dedup.get(key);
        if (!prev || new Date(p.updatedAt || p.createdAt).getTime() >= new Date(prev.updatedAt || prev.createdAt).getTime()) {
          dedup.set(key, p);
        }
      }
    }
    return Array.from(dedup.values()).sort(
      (a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime()
    );
  }

  public async getUserByEmailAuthoritative(email: string): Promise<UserProfile | null> {
    const normalized = (email || '').trim().toLowerCase();
    if (!normalized) return null;
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb.collection('users').where('email', '==', normalized).limit(1).get();
        if (!snap.empty) {
          const u = snap.docs[0].data() as UserProfile;
          if (u?.id) this.db.users[u.id] = u;
          return u;
        }
        const origSnap = await fsDb.collection('users').where('email', '==', email.trim()).limit(1).get();
        if (!origSnap.empty) {
          const u = origSnap.docs[0].data() as UserProfile;
          if (u?.id) this.db.users[u.id] = u;
          return u;
        }
      } catch (err: any) {
        console.warn('[Firestore] getUserByEmailAuthoritative lookup note:', err?.message || err);
      }
    }
    return Object.values(this.db.users).find((u) => (u.email || '').trim().toLowerCase() === normalized) || null;
  }

  public async setSubscription(sub: UserSubscription): Promise<void> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to update subscription.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const syncRes = await this.syncToFirestore('subscriptions', sub.userId, sub);
      if (!syncRes.cloudPersisted) {
        throw new AuthoritativeDatabaseError(`Failed to persist subscription to Firestore: ${syncRes.error || 'write failed'}`);
      }
    }
    this.db.subscriptions[sub.userId] = sub;
    this.save();
  }

  public getSubscription(userId: string): UserSubscription | null {
    return this.db.subscriptions[userId] || null;
  }

  public async getSubscriptionAuthoritative(userId: string): Promise<UserSubscription | null> {
    if (!userId) return null;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to verify subscription status.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      let docSnap: any;
      try {
        // Query Firestore directly so cross-Cloud-Run subscription updates (active/cancelled/renewed) override stale RAM
        docSnap = await fsDb.collection('subscriptions').doc(userId).get();
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED getSubscriptionAuthoritative lookup error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore subscription read failed: ${err?.message || err}`);
      }
      if (docSnap.exists) {
        const sub = docSnap.data() as UserSubscription;
        this.db.subscriptions[userId] = sub;
        return sub;
      }
      // Firestore succeeded and document does not exist -> purge stale RAM cache and return null
      if (this.db.subscriptions[userId]) {
        delete this.db.subscriptions[userId];
      }
      return null;
    }
    return this.getSubscription(userId);
  }

  /**
   * Lists live, non-cancelled Cashfree subscriptions whose nextChargeAt has passed (read-only).
   * Uses a single-field Firestore equality query (provider == 'cashfree') so no composite index is required.
   * Never returns Razorpay or Google Play subscriptions.
   */
  public async listDueCashfreeSubscriptions(nowMs: number = Date.now(), limit: number = 25): Promise<UserSubscription[]> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to list due Cashfree subscriptions.');
    }
    const LIVE_SWEEP_STATUSES = new Set(['trial', 'active', 'past_due', 'grace_period', 'on_hold', 'payment_failed']);
    const cap = Math.max(1, Math.min(100, Math.floor(limit)));
    let candidates: UserSubscription[] = [];
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb.collection('subscriptions').where('provider', '==', 'cashfree').get();
        snap.forEach((d: any) => {
          const data = d.data() as UserSubscription;
          if (data) candidates.push(data);
        });
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED listDueCashfreeSubscriptions error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore Cashfree subscription list failed: ${err?.message || err}`);
      }
    } else {
      candidates = Object.values(this.db.subscriptions).filter((s) => s && s.provider === 'cashfree');
    }

    return candidates
      .filter((s) => {
        if (s.provider !== 'cashfree') return false;
        if (s.cancelledAt) return false;
        if (!LIVE_SWEEP_STATUSES.has(s.status)) return false;
        if (!(s.subscriptionId || s.mandateId)) return false;
        const nextMs = Date.parse(String(s.nextChargeAt || ''));
        return Number.isFinite(nextMs) && nextMs <= nowMs;
      })
      .sort((a, b) => Date.parse(String(a.nextChargeAt || '')) - Date.parse(String(b.nextChargeAt || '')))
      .slice(0, cap);
  }

  public async isWebhookProcessed(eventId: string): Promise<boolean> {
    if (!eventId) return false;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to check webhook idempotency.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const docSnap = await fsDb.collection('processed_webhooks').doc(eventId).get();
        if (docSnap.exists) {
          if (!this.db.processedWebhooks.includes(eventId)) {
            this.db.processedWebhooks.push(eventId);
          }
          return true;
        }
        return false;
      } catch (err: any) {
        console.error('[Firestore] FAIL-CLOSED isWebhookProcessed lookup error:', err?.message || err);
        throw new AuthoritativeDatabaseError(`Firestore webhook idempotency lookup failed: ${err?.message || err}`);
      }
    }
    return this.db.processedWebhooks.includes(eventId);
  }

  public async markWebhookProcessed(eventId: string): Promise<void> {
    if (!eventId) return;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to record webhook idempotency.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const syncRes = await this.syncToFirestore('processed_webhooks', eventId, { eventId, processedAt: new Date().toISOString() });
      if (!syncRes.cloudPersisted) {
        throw new AuthoritativeDatabaseError(`Failed to persist processed webhook '${eventId}': ${syncRes.error || 'write failed'}`);
      }
    }
    if (!this.db.processedWebhooks.includes(eventId)) {
      this.db.processedWebhooks.push(eventId);
    }
    this.save();
  }

  /**
   * Durable record of a Google Play event that could not be turned into an entitlement and needs a human.
   * Create-once, so a redelivery never reopens a resolved record. A failed write throws so the caller retries.
   * Holds a purchase-token hash, never the token.
   */
  public async recordPlayReconciliation(entry: Omit<PlayReconciliation, 'id' | 'status' | 'createdAt'>): Promise<void> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to record Play reconciliation.');
    }
    const id = `playrec_${crypto
      .createHash('sha256')
      .update([entry.tokenHash, entry.orderId || entry.messageId || '', entry.notificationType, entry.reason].join('|'))
      .digest('hex')
      .slice(0, 40)}`;
    const record: PlayReconciliation = { ...entry, id, status: 'open', createdAt: new Date().toISOString() };
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const ref = fsDb.collection('play_reconciliations').doc(id);
      if (!(await ref.get()).exists) {
        const syncRes = await this.syncToFirestore('play_reconciliations', id, record);
        if (!syncRes.cloudPersisted) {
          throw new AuthoritativeDatabaseError(`Failed to persist Play reconciliation '${id}': ${syncRes.error || 'write failed'}`);
        }
      }
    }
    if (!this.db.playReconciliations) this.db.playReconciliations = [];
    if (!this.db.playReconciliations.some((r) => r.id === id)) this.db.playReconciliations.push(record);
    this.save();
  }

  /* =========================================================================
     AI SAFETY REPORTS (OPEN -> IN_REVIEW -> ACTIONED / DISMISSED)
  ========================================================================= */
  public async addReport(params: {
    generationId: string;
    userId?: string;
    templateId?: string;
    workflow?: string;
    consentSource?: string;
    consentVersion?: string;
    reason: string;
    details?: string;
  }): Promise<ContentReport> {
    const reportId = `rep_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const nowIso = new Date().toISOString();
    const record: ContentReport = {
      id: reportId,
      generationId: params.generationId,
      userId: params.userId,
      ...(params.templateId ? { templateId: params.templateId } : {}),
      ...(params.workflow ? { workflow: params.workflow } : {}),
      ...(params.consentSource ? { consentSource: params.consentSource } : {}),
      ...(params.consentVersion ? { consentVersion: params.consentVersion } : {}),
      reason: params.reason,
      ...(params.details ? { details: params.details } : {}),
      status: 'OPEN',
      timestamp: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    if (!this.db.reports) this.db.reports = [];
    this.db.reports.unshift(record);
    this.save();
    await this.syncToFirestore('reports', reportId, record);
    return record;
  }

  public async recordLikenessPermissionAudit(params: {
    userId: string;
    version: string;
    acceptedAt: string;
    workflow?: string;
  }): Promise<void> {
    const auditId = `lperm_${params.userId.slice(0, 16)}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const auditRecord = {
      id: auditId,
      profileId: 'global_likeness_permission',
      userId: params.userId,
      consentType: 'photo_likeness' as const,
      mediaFileId: 'stored_permission',
      mediaVersion: 1,
      policyVersion: `likeness_permission_${params.version}`,
      workflow: params.workflow || 'preset_scene_or_template',
      accepted: true,
      acceptedAt: params.acceptedAt,
      auditRef: `lperm_${params.version}_${Date.now()}`,
      status: 'active' as AiAvatarConsentStatus
    };
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const payload = JSON.parse(JSON.stringify(auditRecord));
      assertValidFirestoreEntity(payload);
      await fsDb.collection('avatar_consent_audits').doc(auditId).set(payload, { merge: false });
    }
    if (!Array.isArray(this.db.avatarConsentAudits)) this.db.avatarConsentAudits = [];
    this.db.avatarConsentAudits.unshift(auditRecord as any);
    this.save();
  }

  public async recordLikenessPermissionWithAudit(params: {
    user: UserProfile;
    version: string;
    acceptedAt: string;
    workflow?: string;
  }): Promise<{ accepted: true; version: string; acceptedAt: string; auditId: string }> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to record likeness permission.');
    }
    const userId = params.user.id;
    const likenessPermission = { version: params.version, acceptedAt: params.acceptedAt };
    const updatedUser: UserProfile = {
      ...params.user,
      likenessPermission
    };
    const auditId = `lperm_${userId.slice(0, 16)}_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const auditRecord = {
      id: auditId,
      profileId: 'global_likeness_permission',
      userId,
      consentType: 'photo_likeness' as const,
      mediaFileId: 'stored_permission',
      mediaVersion: 1,
      policyVersion: `likeness_permission_${params.version}`,
      workflow: params.workflow || 'preset_scene_or_template',
      accepted: true,
      acceptedAt: params.acceptedAt,
      auditRef: `lperm_${params.version}_${Date.now()}`,
      status: 'active' as AiAvatarConsentStatus
    };

    const fsDb = this.firestoreDb;
    if (fsDb) {
      const userPayload = JSON.parse(JSON.stringify(updatedUser));
      const permPayload = JSON.parse(JSON.stringify({ likenessPermission }));
      const auditPayload = JSON.parse(JSON.stringify(auditRecord));
      assertValidFirestoreEntity(userPayload);
      assertValidFirestoreEntity(permPayload);
      assertValidFirestoreEntity(auditPayload);

      const userRef = fsDb.collection('users').doc(userId);
      const auditRef = fsDb.collection('avatar_consent_audits').doc(auditId);

      await fsDb.runTransaction(async (tx: any) => {
        const snap = await tx.get(userRef);
        if (snap.exists) {
          tx.set(userRef, permPayload, { merge: true });
        } else {
          tx.set(userRef, userPayload, { merge: false });
        }
        tx.set(auditRef, auditPayload, { merge: false });
      });
    }

    this.db.users[userId] = updatedUser;
    if (!Array.isArray(this.db.avatarConsentAudits)) this.db.avatarConsentAudits = [];
    this.db.avatarConsentAudits.unshift(auditRecord as any);
    this.save();

    return { accepted: true, version: params.version, acceptedAt: params.acceptedAt, auditId };
  }

  /* =========================================================================
     CATEGORY-LEVEL PROMPTS (SERVER-AUTHORITATIVE & EDITABLE BY ADMIN)
  ========================================================================= */
  public getCategoryPrompts(): Record<string, string> {
    if (!this.db.categoryPrompts) {
      this.db.categoryPrompts = { ...DEFAULT_CATEGORY_PROMPTS };
    }
    return { ...DEFAULT_CATEGORY_PROMPTS, ...this.db.categoryPrompts };
  }

  public getCategoryPrompt(category: string): string {
    const prompts = this.getCategoryPrompts();
    return prompts[category] || prompts['Trending'] || DEFAULT_CATEGORY_PROMPTS['Trending'];
  }

  public setCategoryPrompts(prompts: Record<string, string>): Record<string, string> {
    this.db.categoryPrompts = {
      ...this.getCategoryPrompts(),
      ...prompts
    };
    this.save();
    this.fireAndForgetSync('config', 'category_prompts', {
      prompts: this.db.categoryPrompts,
      updatedAt: new Date().toISOString()
    }, false);
    return this.db.categoryPrompts;
  }

  public setCategoryPrompt(category: string, prompt: string): string {
    if (!this.db.categoryPrompts) {
      this.db.categoryPrompts = { ...DEFAULT_CATEGORY_PROMPTS };
    }
    this.db.categoryPrompts[category] = prompt.trim();
    this.save();
    this.fireAndForgetSync('config', 'category_prompts', {
      prompts: this.db.categoryPrompts,
      updatedAt: new Date().toISOString()
    }, false);
    return prompt.trim();
  }

  /* =========================================================================
     ADMIN TEST RUNS AUDIT LOG (Zero-Credit Testing with Real API Cost Tracking)
  ========================================================================= */
  public recordAdminTestRun(run: {
    genId: string;
    adminEmail: string;
    templateId: string;
    templateTitle: string;
    model?: string;
    estimatedCostUsd?: number;
    providerCostUsd: number;
    providerRequestId?: string;
    providerStatus?: string;
    status?: 'submitted' | 'completed' | 'failed';
  }): AdminTestRun {
    if (!this.db.adminTestRuns) this.db.adminTestRuns = [];
    const record: AdminTestRun = {
      id: `adm_run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      status: run.status || 'submitted',
      estimatedCostUsd: run.estimatedCostUsd ?? run.providerCostUsd,
      ...run,
      createdAt: new Date().toISOString()
    };
    this.db.adminTestRuns.unshift(record);
    // Keep max 500 audit entries
    if (this.db.adminTestRuns.length > 500) {
      this.db.adminTestRuns = this.db.adminTestRuns.slice(0, 500);
    }
    this.save();
    this.fireAndForgetSync('admin_test_runs', record.id, record, false);
    return record;
  }

  public updateAdminTestRun(
    genId: string,
    updates: Partial<
      Pick<
        AdminTestRun,
        'estimatedCostUsd' | 'providerCostUsd' | 'actualProviderCostUsd' | 'providerRequestId' | 'providerStatus' | 'status' | 'error' | 'reconciledAt'
      >
    >
  ): AdminTestRun | null {
    if (!genId || !this.db.adminTestRuns) return null;
    const record = this.db.adminTestRuns.find((r) => r.genId === genId);
    if (!record) return null;
    Object.assign(record, updates);
    if (!record.reconciledAt) {
      record.reconciledAt = new Date().toISOString();
    }
    this.save();
    this.fireAndForgetSync('admin_test_runs', record.id, record, false);
    return record;
  }

  public getAdminTestRuns(limit = 100): AdminTestRun[] {
    return (this.db.adminTestRuns || []).slice(0, limit);
  }

  /* =========================================================================
     ACCOUNT DELETION (RESUMABLE, AUTHORITATIVE, READ-BACK VERIFIED CASCADE)
  ========================================================================= */
  public static computeAccountDeletionPseudonym(userId: string): string {
    const hash = crypto.createHash('sha256').update(`lumina-acct-del:${userId}`).digest('hex').slice(0, 16);
    return `anon_${hash}`;
  }

  public isAccountDeletionBlockedLocal(userId: string): boolean {
    if (!userId) return false;
    if (this.db.users[userId]?.deletionPending) return true;
    if (this.db.authIdentities[userId]?.deletionPending) return true;
    const delRec = this.db.accountDeletions?.[userId];
    if (delRec && delRec.status !== 'completed') return true;
    return false;
  }

  public async isAccountDeletionBlocked(userId: string): Promise<boolean> {
    if (!userId) return false;
    if (this.isAccountDeletionBlockedLocal(userId)) return true;
    const fsDb = this.firestoreDb;
    if (!fsDb) return false;
    try {
      const [delDoc, userDoc, authDoc] = await Promise.all([
        fsDb.collection('account_deletions').doc(userId).get(),
        fsDb.collection('users').doc(userId).get(),
        fsDb.collection('auth_identities').doc(userId).get()
      ]);
      if (delDoc.exists) {
        const rec = delDoc.data() as AccountDeletionRecord;
        if (!this.db.accountDeletions) this.db.accountDeletions = {};
        this.db.accountDeletions[userId] = rec;
        if (rec && rec.status !== 'completed') return true;
      }
      if (userDoc.exists && (userDoc.data() as any)?.deletionPending === true) return true;
      if (authDoc.exists && (authDoc.data() as any)?.deletionPending === true) return true;
    } catch {}
    return false;
  }

  public async getAccountDeletionRecordAuthoritative(userId: string): Promise<AccountDeletionRecord | null> {
    if (!userId) return null;
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const doc = await fsDb.collection('account_deletions').doc(userId).get();
        if (doc.exists) {
          const rec = doc.data() as AccountDeletionRecord;
          if (!this.db.accountDeletions) this.db.accountDeletions = {};
          this.db.accountDeletions[userId] = rec;
          return rec;
        }
      } catch {}
    }
    return this.db.accountDeletions?.[userId] || null;
  }

  private async queryCollectionDocsForUser(
    collectionName: string,
    fieldName: string,
    userId: string,
    pageSize: number = 100
  ): Promise<Array<{ id: string; data: any }>> {
    const fsDb = this.firestoreDb;
    if (!fsDb) return [];
    const out: Array<{ id: string; data: any }> = [];
    let lastDocId: string | null = null;
    while (true) {
      let q = fsDb
        .collection(collectionName)
        .where(fieldName, '==', userId)
        .orderBy(FieldPath.documentId(), 'asc');
      if (lastDocId !== null) {
        q = q.startAfter(lastDocId);
      }
      const snap = await q.limit(pageSize).get();
      if (!snap || snap.empty) break;
      let batchCount = 0;
      snap.forEach((doc: any) => {
        batchCount++;
        lastDocId = String(doc.id);
        out.push({ id: String(doc.id), data: doc.data() });
      });
      if (batchCount < pageSize) break;
    }
    return out;
  }

  private async saveAccountDeletionRecord(record: AccountDeletionRecord): Promise<void> {
    if (!this.db.accountDeletions) this.db.accountDeletions = {};
    this.db.accountDeletions[record.userId] = record;
    this.save();
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const payload = JSON.parse(JSON.stringify(record));
      assertValidFirestoreEntity(payload);
      await fsDb.collection('account_deletions').doc(record.userId).set(payload, { merge: false });
    }
  }

  private extractMediaFileIdsFromGeneration(gen: Generation): string[] {
    const ids = new Set<string>();
    const pushRef = (val?: string) => {
      if (!val || typeof val !== 'string') return;
      const trimmed = val.trim();
      if (!trimmed) return;
      if (trimmed.includes('/api/media/') && !trimmed.includes('/api/media/signed/')) {
        const seg = trimmed.split('/api/media/')[1]?.split('?')[0]?.split('/')[0];
        if (seg) ids.add(path.basename(decodeURIComponent(seg)));
      } else if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://') && !trimmed.startsWith('data:')) {
        ids.add(path.basename(trimmed.split('?')[0]));
      }
    };
    pushRef(gen.inputMediaUrl);
    pushRef(gen.resultMediaUrl);
    pushRef(gen.audioFileId);
    if (Array.isArray(gen.inputMediaFileIds)) gen.inputMediaFileIds.forEach(pushRef);
    if (Array.isArray(gen.tempInputMediaFileIds)) gen.tempInputMediaFileIds.forEach(pushRef);
    return Array.from(ids);
  }

  private scrubPiiText(raw: string | undefined, email?: string, name?: string): string {
    let text = String(raw || '');
    if (!text) return '';
    if (email && email.includes('@')) {
      text = text.split(email).join('[deleted-user]');
    }
    if (name && name.trim().length >= 3) {
      text = text.replace(new RegExp(name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[deleted-user]');
    }
    return text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[deleted-email]');
  }

  private isGenerationUnresolvedForDeletion(gen: Generation, unresolvedLockGenIds: Set<string>): boolean {
    const genStatus = String(gen.status || '');
    if (
      genStatus === 'queued' ||
      genStatus === 'preparing' ||
      genStatus === 'uploading' ||
      genStatus === 'processing' ||
      genStatus === 'finalizing' ||
      genStatus === 'submission_unknown'
    ) {
      return true;
    }
    if (
      gen.submissionState === 'DISPATCHING' ||
      gen.submissionState === 'SUBMISSION_UNKNOWN' ||
      gen.submissionState === 'RESERVED_NOT_DISPATCHED'
    ) {
      return true;
    }
    if (gen.refundStatus === 'refund_pending') {
      return true;
    }
    if (unresolvedLockGenIds.has(gen.id)) {
      return true;
    }
    return false;
  }

  /**
   * Authoritative, resumable, fail-closed account deletion cascade covering all 14 collections + private R2 objects.
   * Preserves in-flight / submission_unknown jobs & AutoPay restricted billing records, revokes credit grants,
   * pseudonymizes accounting/safety/consent ledgers, deletes settled user data & media, and verifies read-back absence.
   */
  public async deleteAccountCascade(
    userId: string,
    options?: {
      mediaStorage?: {
        deleteUserMediaAuthoritative: (
          uid: string,
          opts?: { skipFileIds?: Set<string> }
        ) => Promise<{
          discoveredCount: number;
          deletedCount: number;
          skippedFileIds: string[];
          failedFiles: Array<{ fileId: string; reason: string }>;
        }>;
      };
      faultAfterStep?: string;
    }
  ): Promise<AccountDeletionCascadeResult> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to execute account deletion.');
    }

    const fsDb = this.firestoreDb;
    const nowIso = new Date().toISOString();
    const subjectPseudonym = ProductionDatabase.computeAccountDeletionPseudonym(userId);
    const existingDeletion = await this.getAccountDeletionRecordAuthoritative(userId);
    const existingUser = await this.getUserAuthoritative(userId);

    if (!existingUser && existingDeletion?.status === 'completed') {
      return {
        success: true,
        complete: true,
        status: 'completed',
        record: existingDeletion,
        pendingReconciliationCount: 0,
        failedMediaFiles: []
      };
    }

    if (!existingUser && !existingDeletion) {
      throw new Error('ACCOUNT_NOT_FOUND');
    }

    const userEmail = existingUser?.email || this.db.authIdentities[userId]?.email || '';
    const userName = existingUser?.name || '';

    const record: AccountDeletionRecord = existingDeletion
      ? {
          ...existingDeletion,
          status: 'in_progress',
          updatedAt: nowIso,
          lastError: undefined,
          stepProgress: {
            lockedOut: existingDeletion.stepProgress?.lockedOut ?? false,
            billingPreserved: existingDeletion.stepProgress?.billingPreserved ?? false,
            grantsRevoked: existingDeletion.stepProgress?.grantsRevoked ?? false,
            transactionsPseudonymized: existingDeletion.stepProgress?.transactionsPseudonymized ?? false,
            paymentsPseudonymized: existingDeletion.stepProgress?.paymentsPseudonymized ?? false,
            reportsAnonymized: existingDeletion.stepProgress?.reportsAnonymized ?? false,
            consentAuditsAnonymized: existingDeletion.stepProgress?.consentAuditsAnonymized ?? false,
            mediaCleaned: existingDeletion.stepProgress?.mediaCleaned ?? false,
            generationsDeleted: existingDeletion.stepProgress?.generationsDeleted ?? false,
            avatarProfilesDeleted: existingDeletion.stepProgress?.avatarProfilesDeleted ?? false,
            likesDeleted: existingDeletion.stepProgress?.likesDeleted ?? false,
            identityDeleted: existingDeletion.stepProgress?.identityDeleted ?? false,
            readBackVerified: existingDeletion.stepProgress?.readBackVerified ?? false
          }
        }
      : {
          userId,
          subjectPseudonym,
          status: 'in_progress',
          requestedAt: nowIso,
          updatedAt: nowIso,
          stepProgress: {
            lockedOut: false,
            billingPreserved: false,
            grantsRevoked: false,
            transactionsPseudonymized: false,
            paymentsPseudonymized: false,
            reportsAnonymized: false,
            consentAuditsAnonymized: false,
            mediaCleaned: false,
            generationsDeleted: false,
            avatarProfilesDeleted: false,
            likesDeleted: false,
            identityDeleted: false,
            readBackVerified: false
          },
          summary: {
            generationsDeleted: 0,
            generationsPreserved: 0,
            mediaDeleted: 0,
            mediaFailed: 0,
            avatarProfilesDeleted: 0,
            avatarProfilesPreserved: 0,
            grantsRevoked: 0,
            transactionsRetained: 0,
            paymentsRetained: 0,
            reportsAnonymized: 0,
            consentAuditsAnonymized: 0,
            subscriptionPreserved: false
          }
        };

    const summary = record.summary || {
      generationsDeleted: 0,
      generationsPreserved: 0,
      mediaDeleted: 0,
      mediaFailed: 0,
      avatarProfilesDeleted: 0,
      avatarProfilesPreserved: 0,
      grantsRevoked: 0,
      transactionsRetained: 0,
      paymentsRetained: 0,
      reportsAnonymized: 0,
      consentAuditsAnonymized: 0,
      subscriptionPreserved: false
    };
    record.summary = summary;

    const faultCheckpoint = async (stepName: string) => {
      record.updatedAt = new Date().toISOString();
      await this.saveAccountDeletionRecord(record);
      if (options?.faultAfterStep === stepName) {
        throw new Error(`INJECTED_DELETION_FAULT_AFTER:${stepName}`);
      }
    };

    try {
      // STEP 1: Immediate durable lockout (deletionPending = true + wipe active session tokens)
      if (!record.stepProgress!.lockedOut) {
        if (this.db.users[userId]) {
          this.db.users[userId] = { ...this.db.users[userId], deletionPending: true };
        }
        if (fsDb) {
          const userDoc = await fsDb.collection('users').doc(userId).get();
          if (userDoc.exists) {
            await fsDb.collection('users').doc(userId).set({ deletionPending: true }, { merge: true });
          }
          const authDoc = await fsDb.collection('auth_identities').doc(userId).get();
          if (authDoc.exists) {
            await fsDb.collection('auth_identities').doc(userId).set({ sessionTokens: [], deletionPending: true }, { merge: true });
          }
        }
        if (this.db.authIdentities[userId]) {
          this.db.authIdentities[userId].sessionTokens = [];
          this.db.authIdentities[userId].deletionPending = true;
        }
        record.stepProgress!.lockedOut = true;
        await faultCheckpoint('lockedOut');
      }

      // STEP 2: Preserve AutoPay subscription in restricted billing record (NEVER silently cancel Razorpay AutoPay)
      const existingSub = await this.getSubscriptionAuthoritative(userId);
      if (existingSub) {
        if (!this.db.restrictedSubscriptions) this.db.restrictedSubscriptions = {};
        const restrictedRecord = {
          ...existingSub,
          accountDeleted: true,
          customerStatus: 'deleted',
          deletedAt: (existingSub as any).deletedAt || nowIso
        };
        this.db.restrictedSubscriptions[userId] = restrictedRecord;
        if (existingSub.mandateId) {
          this.db.restrictedSubscriptions[existingSub.mandateId] = restrictedRecord;
        }
        if (existingSub.id) {
          this.db.restrictedSubscriptions[existingSub.id] = restrictedRecord;
        }
        if (fsDb) {
          await fsDb.collection('subscriptions').doc(userId).set(JSON.parse(JSON.stringify(restrictedRecord)), { merge: true });
          await fsDb.collection('restricted_subscriptions').doc(userId).set(JSON.parse(JSON.stringify(restrictedRecord)), { merge: true });
          const subVerify = await fsDb.collection('subscriptions').doc(userId).get();
          if (!subVerify.exists || (subVerify.data() as any)?.accountDeleted !== true) {
            throw new Error('Failed to verify restricted subscription retention write.');
          }
        }
        delete this.db.subscriptions[userId];
        summary.subscriptionPreserved = true;
      }
      record.stepProgress!.billingPreserved = true;
      await faultCheckpoint('billingPreserved');

      // STEP 3: Discover generations & unresolved avatar locks to protect in-flight / submission_unknown jobs
      const remoteLocks = fsDb ? await this.queryCollectionDocsForUser('avatar_idempotency_locks', 'userId', userId) : [];
      const lockMap = new Map<string, AiAvatarIdempotencyLock>();
      remoteLocks.forEach((d) => lockMap.set(d.id, d.data as AiAvatarIdempotencyLock));
      Object.values(this.db.avatarIdempotencyLocks || {})
        .filter((l) => l.userId === userId)
        .forEach((l) => lockMap.set(l.id, l));

      const unresolvedLockGenIds = new Set<string>();
      for (const lock of lockMap.values()) {
        const phase = lock.phase;
        const unresolvedByPhase =
          phase === 'CLAIMED' ||
          phase === 'RESERVED' ||
          phase === 'GENERATION_BOUND' ||
          phase === 'DISPATCH_AUTHORIZED' ||
          phase === 'SUBMISSION_UNKNOWN' ||
          phase === 'REFUND_INTENT';
        const unresolvedLegacy = !phase && (lock.state === 'IN_PROGRESS' || lock.state === 'BOUND');
        if (unresolvedByPhase || unresolvedLegacy) {
          if (lock.plannedGenerationId) unresolvedLockGenIds.add(lock.plannedGenerationId);
          if (lock.generationId) unresolvedLockGenIds.add(lock.generationId);
        }
      }

      const remoteGens = fsDb ? await this.queryCollectionDocsForUser('generations', 'userId', userId) : [];
      const genEntries = new Map<string, { docId: string; gen: Generation }>();
      remoteGens.forEach((d) => genEntries.set(d.id, { docId: d.id, gen: d.data as Generation }));
      (this.db.generations || [])
        .filter((g) => g.userId === userId)
        .forEach((g) => {
          if (!genEntries.has(g.id)) genEntries.set(g.id, { docId: g.id, gen: g });
        });

      const preservedGens: Generation[] = [];
      const deletableGenEntries: Array<{ docId: string; gen: Generation }> = [];
      for (const entry of genEntries.values()) {
        if (this.isGenerationUnresolvedForDeletion(entry.gen, unresolvedLockGenIds) || unresolvedLockGenIds.has(entry.docId)) {
          preservedGens.push(entry.gen);
        } else {
          deletableGenEntries.push(entry);
        }
      }

      const preservedProfileIds = new Set<string>();
      const preservedMediaFileIds = new Set<string>();
      for (const pGen of preservedGens) {
        if (pGen.avatarProfileId) preservedProfileIds.add(pGen.avatarProfileId);
        for (const fid of this.extractMediaFileIdsFromGeneration(pGen)) {
          preservedMediaFileIds.add(fid);
        }
      }

      // Also collect profile photos/voice referenced by preserved profiles
      const remoteProfiles = fsDb ? await this.queryCollectionDocsForUser('avatar_profiles', 'userId', userId) : [];
      const profileMap = new Map<string, AiAvatarProfile>();
      remoteProfiles.forEach((d) => profileMap.set(d.id, d.data as AiAvatarProfile));
      Object.values(this.db.avatarProfiles || {})
        .filter((p) => p.userId === userId)
        .forEach((p) => {
          if (!profileMap.has(p.id)) profileMap.set(p.id, p);
        });

      for (const [docId, prof] of profileMap.entries()) {
        if (preservedProfileIds.has(docId) || (prof.id && preservedProfileIds.has(prof.id))) {
          if (prof.photoFileId) preservedMediaFileIds.add(path.basename(prof.photoFileId));
          if (prof.preparedAvatarPhotoFileId) preservedMediaFileIds.add(path.basename(prof.preparedAvatarPhotoFileId));
          if (prof.voiceSampleFileId) preservedMediaFileIds.add(path.basename(prof.voiceSampleFileId));
        }
      }

      record.preservedGenerationIds = preservedGens.map((g) => g.id);
      record.preservedProfileIds = Array.from(preservedProfileIds);
      record.preservedMediaFileIds = Array.from(preservedMediaFileIds);
      summary.generationsPreserved = preservedGens.length;
      summary.avatarProfilesPreserved = preservedProfileIds.size;

      // STEP 4: Revoke credit_grants (never delete grant ledger; zero creditsRemaining & pseudonymize userId)
      const remoteGrants = fsDb ? await this.queryCollectionDocsForUser('credit_grants', 'userId', userId) : [];
      let revokedCount = 0;
      for (const docItem of remoteGrants) {
        const g = docItem.data as CreditGrant & Record<string, any>;
        const updatedGrant = {
          ...g,
          creditsRemaining: 0,
          status: 'revoked',
          revokedAt: g.revokedAt || nowIso,
          revokedReason: 'account_deleted',
          userId: subjectPseudonym,
          accountDeleted: true
        };
        if (fsDb) {
          await fsDb.collection('credit_grants').doc(docItem.id).set(JSON.parse(JSON.stringify(updatedGrant)), { merge: true });
        }
        revokedCount++;
      }
      this.db.creditGrants = (this.db.creditGrants || []).map((g) =>
        g.userId === userId
          ? ({ ...g, creditsRemaining: 0, status: 'revoked', revokedAt: nowIso, userId: subjectPseudonym, accountDeleted: true } as any)
          : g
      );
      summary.grantsRevoked = Math.max(summary.grantsRevoked, revokedCount);
      record.stepProgress!.grantsRevoked = true;
      await faultCheckpoint('grantsRevoked');

      // STEP 5: Retain & pseudonymize transactions (NEVER delete accounting/idempotency ledger)
      const remoteTxs = fsDb ? await this.queryCollectionDocsForUser('transactions', 'userId', userId) : [];
      let txCount = 0;
      for (const docItem of remoteTxs) {
        const tx = docItem.data as CreditTransaction & Record<string, any>;
        const updatedTx = {
          ...tx,
          userId: subjectPseudonym,
          description: this.scrubPiiText(tx.description, userEmail, userName),
          accountDeleted: true,
          anonymizedAt: nowIso,
          retentionPolicyStatus: 'pending_ca_legal_confirmation'
        };
        if (fsDb) {
          await fsDb.collection('transactions').doc(docItem.id).set(JSON.parse(JSON.stringify(updatedTx)), { merge: true });
        }
        txCount++;
      }
      this.db.transactions = (this.db.transactions || []).map((t) =>
        t.userId === userId
          ? ({
              ...t,
              userId: subjectPseudonym,
              description: this.scrubPiiText(t.description, userEmail, userName),
              accountDeleted: true,
              anonymizedAt: nowIso,
              retentionPolicyStatus: 'pending_ca_legal_confirmation'
            } as any)
          : t
      );
      summary.transactionsRetained = Math.max(summary.transactionsRetained, txCount);
      record.stepProgress!.transactionsPseudonymized = true;
      await faultCheckpoint('transactionsPseudonymized');

      // STEP 6: Retain & pseudonymize payments (strip PII, keep order/payment/refund/idempotency fields)
      const remotePayments = fsDb ? await this.queryCollectionDocsForUser('payments', 'userId', userId) : [];
      let payCount = 0;
      for (const docItem of remotePayments) {
        const pay = { ...(docItem.data as Record<string, any>) };
        delete pay.email;
        delete pay.phone;
        delete pay.contact;
        delete pay.customerName;
        delete pay.name;
        const updatedPay = {
          ...pay,
          userId: subjectPseudonym,
          accountDeleted: true,
          anonymizedAt: nowIso,
          retentionPolicyStatus: 'pending_ca_legal_retention_confirmation'
        };
        if (fsDb) {
          await fsDb.collection('payments').doc(docItem.id).set(JSON.parse(JSON.stringify(updatedPay)), { merge: false });
        }
        payCount++;
      }
      for (const [pid, pay] of Object.entries(this.db.payments || {})) {
        if (pay && pay.userId === userId) {
          const cleanPay: any = { ...pay, userId: subjectPseudonym, accountDeleted: true, anonymizedAt: nowIso, retentionPolicyStatus: 'pending_ca_legal_retention_confirmation' };
          delete cleanPay.email;
          delete cleanPay.phone;
          delete cleanPay.contact;
          delete cleanPay.customerName;
          this.db.payments[pid] = cleanPay;
        }
      }
      summary.paymentsRetained = Math.max(summary.paymentsRetained, payCount);
      record.stepProgress!.paymentsPseudonymized = true;
      await faultCheckpoint('paymentsPseudonymized');

      // STEP 7: Anonymize safety reports
      const remoteReports = fsDb ? await this.queryCollectionDocsForUser('reports', 'userId', userId) : [];
      let repCount = 0;
      for (const docItem of remoteReports) {
        const rep = docItem.data as Record<string, any>;
        const updatedRep = {
          ...rep,
          userId: subjectPseudonym,
          ...(rep.details ? { details: this.scrubPiiText(rep.details, userEmail, userName) } : {}),
          accountDeleted: true,
          anonymizedAt: nowIso
        };
        if (fsDb) {
          await fsDb.collection('reports').doc(docItem.id).set(JSON.parse(JSON.stringify(updatedRep)), { merge: true });
        }
        repCount++;
      }
      this.db.reports = (this.db.reports || []).map((r: any) =>
        r.userId === userId
          ? { ...r, userId: subjectPseudonym, ...(r.details ? { details: this.scrubPiiText(r.details, userEmail, userName) } : {}), accountDeleted: true, anonymizedAt: nowIso }
          : r
      );
      summary.reportsAnonymized = Math.max(summary.reportsAnonymized, repCount);
      record.stepProgress!.reportsAnonymized = true;
      await faultCheckpoint('reportsAnonymized');

      // STEP 8: Anonymize avatar_consent_audits and avatar_audio_rights
      const remoteAudits = fsDb ? await this.queryCollectionDocsForUser('avatar_consent_audits', 'userId', userId) : [];
      let auditCount = 0;
      for (const docItem of remoteAudits) {
        const audit = { ...(docItem.data as Record<string, any>) };
        delete audit.previewUrl;
        delete audit.signedUrl;
        delete audit.userEmail;
        delete audit.userName;
        const anonymizedAudit: Record<string, any> = {
          id: audit.id || docItem.id,
          profileId: audit.profileId,
          userId: subjectPseudonym,
          consentType: audit.consentType,
          mediaFileId: 'redacted_deleted',
          mediaVersion: audit.mediaVersion,
          policyVersion: audit.policyVersion,
          accepted: Boolean(audit.accepted),
          acceptedAt: audit.acceptedAt,
          auditRef: audit.auditRef,
          status: 'anonymized_account_deleted' as AiAvatarConsentStatus,
          accountDeleted: true,
          anonymizedAt: nowIso
        };
        if (fsDb) {
          await fsDb.collection('avatar_consent_audits').doc(docItem.id).set(JSON.parse(JSON.stringify(anonymizedAudit)), { merge: false });
        }
        auditCount++;
      }
      this.db.avatarConsentAudits = (this.db.avatarConsentAudits || []).map((a) =>
        a.userId === userId
          ? {
              ...a,
              userId: subjectPseudonym,
              mediaFileId: 'redacted_deleted',
              status: 'anonymized_account_deleted' as AiAvatarConsentStatus
            }
          : a
      );

      const remoteRights = fsDb ? await this.queryCollectionDocsForUser('avatar_audio_rights', 'userId', userId) : [];
      for (const docItem of remoteRights) {
        const right = { ...(docItem.data as Record<string, any>) };
        const anonymizedRight = {
          id: right.id || docItem.id,
          userId: subjectPseudonym,
          jobSessionId: right.jobSessionId,
          audioFileId: 'redacted_deleted',
          audioSha256: right.audioSha256,
          policyVersion: right.policyVersion,
          accepted: Boolean(right.accepted),
          acceptedAt: right.acceptedAt,
          auditRef: right.auditRef,
          disclosureText: right.disclosureText,
          accountDeleted: true,
          anonymizedAt: nowIso
        };
        if (fsDb) {
          await fsDb.collection('avatar_audio_rights').doc(docItem.id).set(JSON.parse(JSON.stringify(anonymizedRight)), { merge: false });
        }
      }
      if (!this.db.avatarAudioRights) this.db.avatarAudioRights = {};
      for (const [rid, right] of Object.entries(this.db.avatarAudioRights)) {
        if (right && right.userId === userId) {
          this.db.avatarAudioRights[rid] = {
            ...right,
            userId: subjectPseudonym,
            audioFileId: 'redacted_deleted'
          };
        }
      }
      summary.consentAuditsAnonymized = Math.max(summary.consentAuditsAnonymized, auditCount);
      record.stepProgress!.consentAuditsAnonymized = true;
      await faultCheckpoint('consentAuditsAnonymized');

      // STEP 9: Authoritative verified R2 + local + media_metadata cleanup (skip preserved media files)
      let failedMediaFiles: Array<{ fileId: string; reason: string }> = [];
      let mediaDeletedCount = 0;
      if (options?.mediaStorage) {
        const mediaRes = await options.mediaStorage.deleteUserMediaAuthoritative(userId, {
          skipFileIds: preservedMediaFileIds
        });
        mediaDeletedCount = mediaRes.deletedCount;
        failedMediaFiles = mediaRes.failedFiles;
        record.pendingMediaFileIds = Array.from(new Set([...mediaRes.skippedFileIds, ...failedMediaFiles.map((f) => f.fileId)]));
      }
      record.failedMediaFiles = failedMediaFiles;
      summary.mediaDeleted += mediaDeletedCount;
      summary.mediaFailed = failedMediaFiles.length;
      if (failedMediaFiles.length === 0) {
        record.stepProgress!.mediaCleaned = true;
      } else {
        record.stepProgress!.mediaCleaned = false;
        record.status = 'failed';
        record.lastError = `Media deletion failed for ${failedMediaFiles.length} file(s): ${failedMediaFiles.map((f) => `${f.fileId}: ${f.reason}`).join('; ')}`;
        await this.saveAccountDeletionRecord(record);
        return {
          success: false,
          complete: false,
          status: 'failed',
          record,
          pendingReconciliationCount: preservedGens.length,
          failedMediaFiles,
          error: record.lastError
        };
      }
      await faultCheckpoint('mediaCleaned');

      // STEP 10: Delete settled (non-unresolved) generations with awaited Firestore deletes
      let deletedGenCount = 0;
      const deletableGenIds = new Set<string>();
      for (const entry of deletableGenEntries) {
        if (fsDb) {
          await fsDb.collection('generations').doc(entry.docId).delete();
        }
        deletableGenIds.add(entry.docId);
        if (entry.gen.id) deletableGenIds.add(entry.gen.id);
        deletedGenCount++;
      }
      this.db.generations = (this.db.generations || []).filter((g) => !deletableGenIds.has(g.id));
      summary.generationsDeleted += deletedGenCount;
      record.stepProgress!.generationsDeleted = true;
      await faultCheckpoint('generationsDeleted');

      // STEP 11: Delete unpinned avatar_profiles + user_likes
      let deletedProfilesCount = 0;
      for (const [docId, prof] of profileMap.entries()) {
        if (preservedProfileIds.has(docId) || (prof.id && preservedProfileIds.has(prof.id))) continue;
        if (fsDb) {
          await fsDb.collection('avatar_profiles').doc(docId).delete();
        }
        if (this.db.avatarProfiles?.[docId]) {
          delete this.db.avatarProfiles[docId];
        }
        if (prof.id && this.db.avatarProfiles?.[prof.id]) {
          delete this.db.avatarProfiles[prof.id];
        }
        deletedProfilesCount++;
      }
      summary.avatarProfilesDeleted += deletedProfilesCount;
      record.stepProgress!.avatarProfilesDeleted = true;
      await faultCheckpoint('avatarProfilesDeleted');

      if (fsDb) {
        await fsDb.collection('user_likes').doc(userId).delete();
      }
      delete this.db.userLikes[userId];
      record.stepProgress!.likesDeleted = true;
      await faultCheckpoint('likesDeleted');

      // STEP 12: If unresolved in-flight / submission_unknown jobs remain, hold final user/wallet/identity deletion cleanly
      if (preservedGens.length > 0) {
        record.status = 'pending_reconciliation';
        record.updatedAt = new Date().toISOString();
        await this.saveAccountDeletionRecord(record);
        return {
          success: true,
          complete: false,
          status: 'pending_reconciliation',
          record,
          pendingReconciliationCount: preservedGens.length,
          failedMediaFiles: []
        };
      }

      // STEP 13: Final wipe of wallets, auth_identities, users + authoritative read-back verification
      if (fsDb) {
        await fsDb.collection('wallets').doc(userId).delete();
        await fsDb.collection('auth_identities').doc(userId).delete();
        await fsDb.collection('users').doc(userId).delete();
      }
      delete this.db.wallets[userId];
      delete this.db.authIdentities[userId];
      delete this.db.users[userId];
      record.stepProgress!.identityDeleted = true;
      await faultCheckpoint('identityDeleted');

      // Authoritative read-back check across all deleted user collections
      if (fsDb) {
        const [uDoc, aDoc, wDoc, lDoc, gRem, apRem, mmRem] = await Promise.all([
          fsDb.collection('users').doc(userId).get(),
          fsDb.collection('auth_identities').doc(userId).get(),
          fsDb.collection('wallets').doc(userId).get(),
          fsDb.collection('user_likes').doc(userId).get(),
          fsDb.collection('generations').where('userId', '==', userId).limit(1).get(),
          fsDb.collection('avatar_profiles').where('userId', '==', userId).limit(1).get(),
          fsDb.collection('media_metadata').where('ownerUserId', '==', userId).limit(1).get()
        ]);
        const leftover: string[] = [];
        if (uDoc.exists) leftover.push(`users/${userId}`);
        if (aDoc.exists) leftover.push(`auth_identities/${userId}`);
        if (wDoc.exists) leftover.push(`wallets/${userId}`);
        if (lDoc.exists) leftover.push(`user_likes/${userId}`);
        if (!gRem.empty) leftover.push('generations');
        if (!apRem.empty) leftover.push('avatar_profiles');
        if (!mmRem.empty) leftover.push('media_metadata');

        if (leftover.length > 0) {
          record.status = 'failed';
          record.stepProgress!.readBackVerified = false;
          record.lastError = `Authoritative read-back check found remaining records: ${leftover.join(', ')}`;
          await this.saveAccountDeletionRecord(record);
          return {
            success: false,
            complete: false,
            status: 'failed',
            record,
            pendingReconciliationCount: 0,
            failedMediaFiles: [],
            error: record.lastError
          };
        }
      }

      record.stepProgress!.readBackVerified = true;
      record.status = 'completed';
      record.completedAt = new Date().toISOString();
      record.updatedAt = record.completedAt;
      await this.saveAccountDeletionRecord(record);

      return {
        success: true,
        complete: true,
        status: 'completed',
        record,
        pendingReconciliationCount: 0,
        failedMediaFiles: []
      };
    } catch (err: any) {
      record.status = 'failed';
      record.lastError = err?.message || 'Account deletion cascade interrupted';
      record.updatedAt = new Date().toISOString();
      await this.saveAccountDeletionRecord(record).catch(() => {});
      throw err;
    }
  }

  public async resumeAccountDeletion(
    userId: string,
    options?: Parameters<ProductionDatabase['deleteAccountCascade']>[1]
  ): Promise<AccountDeletionCascadeResult | null> {
    const rec = await this.getAccountDeletionRecordAuthoritative(userId);
    if (!rec || rec.status === 'completed') return null;
    return await this.deleteAccountCascade(userId, options);
  }

  /**
   * Synchronous local helper kept for backward compatibility; delegates to restricted billing retention
   * and local state cleanup. Production HTTP routes MUST use `await prodDb.deleteAccountCascade(userId, { mediaStorage })`.
   */
  public deleteAccount(userId: string): boolean {
    if (!this.db.users[userId]) return false;

    const existingSub = this.db.subscriptions[userId];
    if (existingSub) {
      if (!this.db.restrictedSubscriptions) this.db.restrictedSubscriptions = {};
      const restrictedRecord = {
        ...existingSub,
        accountDeleted: true,
        customerStatus: 'deleted',
        deletedAt: new Date().toISOString()
      };
      this.db.restrictedSubscriptions[userId] = restrictedRecord;
      if (existingSub.mandateId) {
        this.db.restrictedSubscriptions[existingSub.mandateId] = restrictedRecord;
      }
      if (existingSub.id) {
        this.db.restrictedSubscriptions[existingSub.id] = restrictedRecord;
      }
      this.fireAndForgetSync('subscriptions', userId, restrictedRecord, true);
    }

    const pseudo = ProductionDatabase.computeAccountDeletionPseudonym(userId);
    delete this.db.users[userId];
    delete this.db.authIdentities[userId];
    delete this.db.wallets[userId];
    delete this.db.subscriptions[userId];
    delete this.db.userLikes[userId];
    this.db.generations = this.db.generations.filter(g => g.userId !== userId);
    this.db.creditGrants = (this.db.creditGrants || []).map(g =>
      g.userId === userId ? ({ ...g, creditsRemaining: 0, status: 'revoked', userId: pseudo } as any) : g
    );
    this.db.transactions = this.db.transactions.map(t =>
      t.userId === userId ? ({ ...t, userId: pseudo, accountDeleted: true } as any) : t
    );

    this.save();

    this.deleteFromFirestore('users', userId).catch((err) => this.reportBackgroundFirestoreError(`delete:users/${userId}`, err, { critical: false }));
    this.deleteFromFirestore('auth_identities', userId).catch((err) => this.reportBackgroundFirestoreError(`delete:auth_identities/${userId}`, err, { critical: false }));
    this.deleteFromFirestore('wallets', userId).catch((err) => this.reportBackgroundFirestoreError(`delete:wallets/${userId}`, err, { critical: false }));
    this.deleteFromFirestore('user_likes', userId).catch((err) => this.reportBackgroundFirestoreError(`delete:user_likes/${userId}`, err, { critical: false }));

    return true;
  }

  /* =========================================================================
     ADMIN ACTIVITY LOGS (With Sensitive Field Redaction & Authoritative Query)
  ========================================================================= */
  private sanitizeLogDetails(raw: string): string {
    if (!raw || typeof raw !== 'string') return '';
    return raw
      .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED_TOKEN]')
      .replace(/((?:token|secret|key|password|signature|x-amz-signature|x-amz-credential)=)[^&\s"']+/gi, '$1[REDACTED]')
      .replace(/(https?:\/\/[^\s"'?]+\?)([^"'\s]*(?:X-Amz-|Signature=|token=)[^"'\s]*)/gi, '$1[REDACTED_SIGNED_PARAMS]')
      .replace(/(rzp_(?:live|test)_[A-Za-z0-9]+|AIza[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,})/g, '[REDACTED_SECRET]');
  }

  public async logAdminActivity(log: Omit<AdminActivityLog, 'id' | 'timestamp'>): Promise<AdminActivityLog> {
    const entry: AdminActivityLog = {
      id: `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      actorEmail: log.actorEmail,
      action: log.action,
      targetId: log.targetId,
      details: this.sanitizeLogDetails(log.details),
      timestamp: new Date().toISOString()
    };

    if (!this.db.adminLogs) {
      this.db.adminLogs = [];
    }

    this.db.adminLogs.unshift(entry);
    if (this.db.adminLogs.length > 500) {
      this.db.adminLogs = this.db.adminLogs.slice(0, 500);
    }
    this.save();

    await this.syncToFirestore('admin_logs', entry.id, entry);
    return entry;
  }

  public getAdminLogs(limit = 50, offset = 0): { logs: AdminActivityLog[]; total: number } {
    const all = this.db.adminLogs || [];
    const total = all.length;
    const logs = all.slice(offset, offset + limit);
    return { logs, total };
  }

  /**
   * Admin activity log page. Stable keyset pagination: `orderBy(timestamp desc, documentId desc)` + `startAfter(ts, id)`
   * (identical timestamps can neither hide nor repeat a row; page cost is O(limit), not O(offset+limit)).
   * `cursor` (opaque, from the previous response `nextCursor`) is preferred. Legacy `offset` is still honoured for
   * response compatibility (reads offset+limit docs). `nextCursor` is null when there is no further page.
   */
  public async getAdminLogsAuthoritative(
    limit = 50,
    offset = 0,
    cursor?: string | null
  ): Promise<{
    logs: AdminActivityLog[];
    total: number;
    source: 'firestore_authoritative' | 'process_local_cache';
    nextCursor: string | null;
  }> {
    const fsDb = this.firestoreDb;
    const after = decodeCursor(cursor);
    const keyOf = (l: AdminActivityLog, id?: string): KeysetCursor => ({ c: String((l as any).timestamp || ''), i: String(id || l.id || '') });
    if (fsDb && !isIsolatedTestEnv) {
      try {
        const colRef = fsDb.collection('admin_logs');
        const useKeyset = !!after || offset === 0;
        let q = colRef.orderBy('timestamp', 'desc').orderBy(FieldPath.documentId(), 'desc');
        if (after) q = q.startAfter(after.c, after.i);
        const fetchN = useKeyset ? limit + 1 : offset + limit;
        const snap = await q.limit(fetchN).get();
        const rows: Array<{ item: AdminActivityLog; id: string }> = [];
        snap.forEach((d: any) => {
          const item = d.data() as AdminActivityLog;
          if (item) {
            rows.push({
              item: { ...item, details: this.sanitizeLogDetails(item.details || '') },
              id: String(d.id)
            });
          }
        });
        const pageRows = useKeyset ? rows.slice(0, limit) : rows.slice(offset, offset + limit);
        const docs: AdminActivityLog[] = pageRows.map((r) => r.item);
        const hasMore = useKeyset ? rows.length > limit : pageRows.length === limit;
        const last = pageRows[pageRows.length - 1];
        const nextCursor = hasMore && last ? encodeCursor(keyOf(last.item, last.id)) : null;
        let totalCount = docs.length;
        try {
          if (typeof colRef.count === 'function') {
            const countSnap = await colRef.count().get();
            const c = countSnap?.data?.()?.count;
            if (typeof c === 'number') totalCount = c;
          } else {
            const allSnap = await colRef.get();
            totalCount = allSnap.size ?? docs.length;
          }
        } catch {
          totalCount = Math.max(docs.length, (this.db.adminLogs || []).length);
        }
        return {
          logs: docs,
          total: totalCount,
          source: 'firestore_authoritative',
          nextCursor
        };
      } catch (err: any) {
        console.warn('[Database] Authoritative admin_logs query fallback:', err.message);
      }
    }
    // Local fallback: same deterministic (timestamp desc, id desc) order as the Firestore keyset query.
    const sortedLocal = [...(this.db.adminLogs || [])];
    const page = pageDescending(sortedLocal, (l) => keyOf(l), limit, after);
    let items = page.items;
    let nextCursorLocal = page.nextCursor;
    if (!after && offset > 0) {
      const ordered = pageDescending(sortedLocal, (l) => keyOf(l), sortedLocal.length || 1, null).items;
      items = ordered.slice(offset, offset + limit);
      const lastItem = items[items.length - 1];
      nextCursorLocal = lastItem && offset + items.length < ordered.length ? encodeCursor(keyOf(lastItem)) : null;
    }
    return {
      logs: items.map((l) => ({ ...l, details: this.sanitizeLogDetails(l.details || '') })),
      total: sortedLocal.length,
      source: 'process_local_cache',
      nextCursor: nextCursorLocal
    };
  }

  /* =========================================================================
     USER ACTIVITY METRICS (Privacy-Safe Session Counters in Asia/Kolkata + 90-Day TTL)
  ========================================================================= */
  public async recordVisitorSession(params: {
    isGuest: boolean;
    dateKey?: string;
  }): Promise<DailyActivityMetric> {
    const dateKey = params.dateKey || getKolkataDateKey(new Date());
    const nowIso = new Date().toISOString();
    const expiryMs = Date.now() + 90 * 24 * 60 * 60 * 1000;
    const expiresAtIso = new Date(expiryMs).toISOString();

    if (!this.db.dailyActivity) {
      this.db.dailyActivity = {};
    }
    const current = this.db.dailyActivity[dateKey] || {
      dateKey,
      timezone: 'Asia/Kolkata' as const,
      visitorSessions: 0,
      guestSessions: 0,
      retentionDays: 90,
      updatedAt: nowIso,
      expiresAtIso
    };
    current.visitorSessions += 1;
    if (params.isGuest) {
      current.guestSessions += 1;
    }
    current.updatedAt = nowIso;
    current.expiresAtIso = expiresAtIso;
    this.db.dailyActivity[dateKey] = current;
    this.save();

    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const docRef = fsDb.collection('daily_activity_metrics').doc(dateKey);
        const isRealFirestore = Boolean(this.firestoreOverride === undefined && adminFirestoreDb);
        if (isRealFirestore) {
          await docRef.set(
            {
              dateKey,
              timezone: 'Asia/Kolkata',
              visitorSessions: FieldValue.increment(1),
              guestSessions: FieldValue.increment(params.isGuest ? 1 : 0),
              retentionDays: 90,
              updatedAt: nowIso,
              expiresAt: Timestamp.fromMillis(expiryMs),
              expiresAtIso
            },
            { merge: true }
          );
        } else {
          // Mock Firestore atomic read-modify-write via transaction or doc set
          const existingSnap = await docRef.get();
          const prevData = existingSnap?.exists ? existingSnap.data() : {};
          await docRef.set(
            {
              dateKey,
              timezone: 'Asia/Kolkata',
              visitorSessions: Number(prevData?.visitorSessions || 0) + 1,
              guestSessions: Number(prevData?.guestSessions || 0) + (params.isGuest ? 1 : 0),
              retentionDays: 90,
              updatedAt: nowIso,
              expiresAt: expiresAtIso,
              expiresAtIso
            },
            { merge: true }
          );
        }
      } catch (err: any) {
        console.warn('[UserActivity] Non-blocking daily_activity_metrics write note:', err?.message || err);
      }
    }

    return { ...current };
  }

  public async getUserActivitySummary(targetDateKey?: string): Promise<{
    timezone: 'Asia/Kolkata';
    todayDateKey: string;
    todayMetrics: {
      visitorSessions: number;
      guestSessions: number;
      newSignups: number;
      activeUsers: number;
      generationsSuccess: number;
      generationsFailed: number;
      verifiedPaymentsCount: number;
      verifiedGrossRevenueInr: number;
      refundedInr: number;
      netVerifiedRevenueInr: number;
    };
    allTimeSummary: {
      totalRegisteredUsers: number;
      generationsSuccess: number;
      generationsFailed: number;
      verifiedPaymentsCount: number;
      verifiedGrossRevenueInr: number;
      refundedInr: number;
      netVerifiedRevenueInr: number;
    };
    recentDailySessions: DailyActivityMetric[];
    registeredUsers: Array<{
      id: string;
      name: string;
      email: string;
      role: string;
      createdAt: string;
      lastLoginAt?: string;
      generationCount: number;
    }>;
    dataSource: 'firestore_authoritative' | 'process_local_cache';
    privacyAndRetention: {
      countSemantics: 'SESSION_COUNTS_ONLY_NOT_UNIQUE_VISITORS';
      guestPiiStored: false;
      retentionDays: number;
      ttlField: string;
      ttlCollection: string;
      ttlPolicyVerification: string;
    };
  }> {
    const todayDateKey = targetDateKey || getKolkataDateKey(new Date());
    const toIstDate = (iso?: string): string => {
      if (!iso) return '';
      const parsed = new Date(iso);
      if (Number.isNaN(parsed.getTime())) return '';
      return getKolkataDateKey(parsed);
    };

    const fsDb = this.firestoreDb;
    let dailyDocsMap: Record<string, DailyActivityMetric> = { ...(this.db.dailyActivity || {}) };
    let dataSource: 'firestore_authoritative' | 'process_local_cache' = 'process_local_cache';

    let usersList: UserProfile[] = Object.values(this.db.users || {});
    let authList: AuthIdentity[] = Object.values(this.db.authIdentities || {});
    let gensList: Generation[] = [...(this.db.generations || [])];
    let paysList: PaymentRecord[] = Object.values(this.db.payments || {});

    if (fsDb && (!isIsolatedTestEnv || this.firestoreOverride)) {
      try {
        const dailySnap = await fsDb.collection('daily_activity_metrics').get();
        if (dailySnap && !dailySnap.empty) {
          dailySnap.forEach((doc: any) => {
            const d = doc.data();
            if (d?.dateKey) {
              dailyDocsMap[d.dateKey] = {
                dateKey: String(d.dateKey),
                timezone: 'Asia/Kolkata',
                visitorSessions: Number(d.visitorSessions || 0),
                guestSessions: Number(d.guestSessions || 0),
                retentionDays: Number(d.retentionDays || 90),
                updatedAt: String(d.updatedAt || ''),
                expiresAtIso: d.expiresAtIso ? String(d.expiresAtIso) : undefined
              };
            }
          });
        }
        if (!isIsolatedTestEnv) {
          const [uSnap, aSnap, gSnap, pSnap] = await Promise.all([
            fsDb.collection('users').get(),
            fsDb.collection('auth_identities').get(),
            fsDb.collection('generations').get(),
            fsDb.collection('payments').get()
          ]);
          usersList = [];
          uSnap.forEach((d: any) => usersList.push(d.data() as UserProfile));
          authList = [];
          aSnap.forEach((d: any) => authList.push(d.data() as AuthIdentity));
          gensList = [];
          gSnap.forEach((d: any) => gensList.push(d.data() as Generation));
          paysList = [];
          pSnap.forEach((d: any) => paysList.push(d.data() as PaymentRecord));
        }
        dataSource = 'firestore_authoritative';
      } catch (err: any) {
        console.warn('[UserActivity] Firestore aggregation fallback note:', err?.message || err);
      }
    }

    const todayDaily = dailyDocsMap[todayDateKey];
    const visitorSessions = Number(todayDaily?.visitorSessions || 0);
    const guestSessions = Number(todayDaily?.guestSessions || 0);

    const newSignups = usersList.filter((u) => toIstDate(u.createdAt) === todayDateKey).length;

    const activeUserIdsToday = new Set<string>();
    authList.forEach((a) => {
      if (a.userId && toIstDate(a.lastLoginAt) === todayDateKey) activeUserIdsToday.add(a.userId);
    });
    gensList.forEach((g) => {
      if (g.userId && toIstDate(g.createdAt) === todayDateKey) activeUserIdsToday.add(g.userId);
    });
    paysList.forEach((p) => {
      if (p.userId && toIstDate(p.createdAt) === todayDateKey) activeUserIdsToday.add(p.userId);
    });

    const todayGens = gensList.filter((g) => toIstDate(g.createdAt) === todayDateKey);
    const generationsSuccessToday = todayGens.filter((g) => g.status === 'completed').length;
    const generationsFailedToday = todayGens.filter((g) => g.status === 'failed').length;

    const isVerifiedCaptured = (p: PaymentRecord) =>
      p.verificationStatus === 'verified' && p.status === 'captured';
    const isVerifiedRefunded = (p: PaymentRecord) =>
      p.status === 'refunded' &&
      (p.verificationStatus === 'verified' ||
        p.verificationStatus === 'voided' ||
        p.verificationStatus === 'revoked_rtdn');

    const todayPayments = paysList.filter((p) => toIstDate(p.createdAt) === todayDateKey);
    const verifiedCapturedToday = todayPayments.filter(isVerifiedCaptured);
    const verifiedRefundedToday = todayPayments.filter(isVerifiedRefunded);
    const verifiedGrossToday = verifiedCapturedToday.reduce((acc, p) => acc + Number(p.amount || 0), 0);
    const refundedToday = verifiedRefundedToday.reduce((acc, p) => acc + Number(p.amount || 0), 0);

    const allVerifiedCaptured = paysList.filter(isVerifiedCaptured);
    const allVerifiedRefunded = paysList.filter(isVerifiedRefunded);
    const allGrossRevenue = allVerifiedCaptured.reduce((acc, p) => acc + Number(p.amount || 0), 0);
    const allRefunded = allVerifiedRefunded.reduce((acc, p) => acc + Number(p.amount || 0), 0);

    const authByUserId = new Map<string, AuthIdentity>();
    authList.forEach((a) => {
      if (a.userId) authByUserId.set(a.userId, a);
    });

    const registeredUsers = usersList
      .map((u) => ({
        id: u.id,
        name: u.name || 'Creator',
        email: u.email || '',
        role: u.role || 'user',
        createdAt: u.createdAt || '',
        lastLoginAt: authByUserId.get(u.id)?.lastLoginAt,
        generationCount: gensList.filter((g) => g.userId === u.id).length || Number(u.generationCount || 0)
      }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .slice(0, 100);

    const recentDailySessions = Object.values(dailyDocsMap)
      .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
      .slice(0, 14);

    return {
      timezone: 'Asia/Kolkata',
      todayDateKey,
      todayMetrics: {
        visitorSessions,
        guestSessions,
        newSignups,
        activeUsers: activeUserIdsToday.size,
        generationsSuccess: generationsSuccessToday,
        generationsFailed: generationsFailedToday,
        verifiedPaymentsCount: verifiedCapturedToday.length,
        verifiedGrossRevenueInr: Number(verifiedGrossToday.toFixed(2)),
        refundedInr: Number(refundedToday.toFixed(2)),
        netVerifiedRevenueInr: Number((verifiedGrossToday - refundedToday).toFixed(2))
      },
      allTimeSummary: {
        totalRegisteredUsers: usersList.length,
        generationsSuccess: gensList.filter((g) => g.status === 'completed').length,
        generationsFailed: gensList.filter((g) => g.status === 'failed').length,
        verifiedPaymentsCount: allVerifiedCaptured.length,
        verifiedGrossRevenueInr: Number(allGrossRevenue.toFixed(2)),
        refundedInr: Number(allRefunded.toFixed(2)),
        netVerifiedRevenueInr: Number((allGrossRevenue - allRefunded).toFixed(2))
      },
      recentDailySessions,
      registeredUsers,
      dataSource,
      privacyAndRetention: {
        countSemantics: 'SESSION_COUNTS_ONLY_NOT_UNIQUE_VISITORS',
        guestPiiStored: false,
        retentionDays: 90,
        ttlField: 'expiresAt',
        ttlCollection: 'daily_activity_metrics',
        ttlPolicyVerification:
          'expiresAt Timestamp (+90d) written per document; verify Firestore collection TTL policy in Cloud Console/gcloud for automated deletion.'
      }
    };
  }

  /* =========================================================================
     PERSISTENT INCIDENTS STORE (Non-blocking write-through for Error Alerts)
  ========================================================================= */
  public async persistIncidentRecord(alert: Record<string, any>): Promise<void> {
    const fsDb = this.firestoreDb;
    if (!fsDb || !alert?.id) return;
    try {
      const expiryMs = Date.now() + 90 * 24 * 60 * 60 * 1000;
      const isRealFirestore = Boolean(this.firestoreOverride === undefined && adminFirestoreDb);
      const payload = JSON.parse(
        JSON.stringify({
          ...alert,
          expiresAtIso: new Date(expiryMs).toISOString()
        })
      );
      if (isRealFirestore) {
        payload.expiresAt = Timestamp.fromMillis(expiryMs);
      } else {
        payload.expiresAt = payload.expiresAtIso;
      }
      await fsDb.collection('incidents').doc(String(alert.id)).set(payload, { merge: true });
    } catch (err: any) {
      // emitMonitoring: false prevents infinite recursion when Firestore/ADC itself is down
      this.reportBackgroundFirestoreError(`persistIncidentRecord/${alert.id}`, err, {
        critical: false,
        emitMonitoring: false
      });
    }
  }

  public async resolveIncidentRecord(alertId: string, resolvedBy?: string, resolutionNote?: string): Promise<boolean> {
    const fsDb = this.firestoreDb;
    if (!fsDb || !alertId) return false;
    try {
      const updatePayload: Record<string, any> = {
        id: alertId,
        resolved: true,
        resolvedAt: new Date().toISOString(),
        resolvedBy: resolvedBy || 'authorized_admin'
      };
      if (resolutionNote && typeof resolutionNote === 'string' && resolutionNote.trim()) {
        updatePayload.resolutionNote = resolutionNote.trim().slice(0, 300);
      }
      await fsDb.collection('incidents').doc(alertId).set(updatePayload, { merge: true });
      return true;
    } catch (err: any) {
      console.warn('[Incidents] Non-blocking resolveIncidentRecord note:', err?.message || err);
      return false;
    }
  }

  public async getIncidentsAuthoritative(limit = 100): Promise<{
    incidents: any[];
    isPersistent: boolean;
  }> {
    const fsDb = this.firestoreDb;
    if (!fsDb) {
      return { incidents: [], isPersistent: false };
    }
    try {
      const snap = await fsDb.collection('incidents').orderBy('timestamp', 'desc').limit(limit).get();
      const incidents: any[] = [];
      if (snap && !snap.empty) {
        snap.forEach((doc: any) => incidents.push(doc.data()));
      }
      return { incidents, isPersistent: true };
    } catch (err: any) {
      console.warn('[Incidents] Non-blocking getIncidentsAuthoritative note:', err?.message || err);
      return { incidents: [], isPersistent: false };
    }
  }

  /* =========================================================================
     LIVE FX RATE CACHE & OWNER OMNI 1.2 MANUAL TEST LEDGER
  ========================================================================= */
  public saveFxCacheRecord(record: {
    rate: number;
    source: string;
    fetchedAt: string;
    expiresAt: string;
  }): void {
    this.db.fxCache = record;
    this.save();
    const fsDb = this.firestoreDb;
    if (fsDb) {
      fsDb
        .collection('config')
        .doc('fx_rate_cache')
        .set(JSON.parse(JSON.stringify(record)), { merge: true })
        .catch((err: any) => {
          this.reportBackgroundFirestoreError('saveFxCacheRecord', err, { critical: false });
        });
    }
  }

  public getFxCacheRecord(): {
    rate: number;
    source: string;
    fetchedAt: string;
    expiresAt: string;
  } | null {
    return this.db.fxCache || null;
  }

  public recordOwnerOmniTest(record: OwnerOmniTestRecord): OwnerOmniTestRecord {
    if (!Array.isArray(this.db.ownerOmniTests)) {
      this.db.ownerOmniTests = [];
    }
    this.db.ownerOmniTests.unshift(record);
    if (this.db.ownerOmniTests.length > 50) {
      this.db.ownerOmniTests = this.db.ownerOmniTests.slice(0, 50);
    }
    this.save();
    const fsDb = this.firestoreDb;
    if (fsDb) {
      fsDb
        .collection('owner_omni_tests')
        .doc(record.id)
        .set(JSON.parse(JSON.stringify(record)), { merge: true })
        .catch((err: any) => {
          this.reportBackgroundFirestoreError(`recordOwnerOmniTest/${record.id}`, err, { critical: false });
        });
    }
    return record;
  }

  public getOwnerOmniTests(limit = 30): OwnerOmniTestRecord[] {
    return (this.db.ownerOmniTests || []).slice(0, limit);
  }

  /* =========================================================================
     CENTRALIZED CUSTOMER GENERATION PAUSE GATE
  ========================================================================= */
  public getGenerationGate(): CustomerGenerationGateConfig {
    return (
      this.db.generationGate || {
        customerGenerationPaused: false,
        reason: 'Customer generation is active.',
        updatedAt: new Date().toISOString()
      }
    );
  }

  public async getGenerationGateAuthoritative(): Promise<CustomerGenerationGateConfig> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const docSnap = await fsDb.collection('config').doc('generation_gate').get();
        if (docSnap.exists && docSnap.data()) {
          const data = docSnap.data() as Partial<CustomerGenerationGateConfig>;
          const normalized: CustomerGenerationGateConfig = {
            customerGenerationPaused: data.customerGenerationPaused !== undefined ? Boolean(data.customerGenerationPaused) : false,
            reason: data.reason || (data.customerGenerationPaused ? 'Temporary maintenance: Paid customer generations are paused.' : 'Customer generation is active.'),
            updatedAt: data.updatedAt || new Date().toISOString(),
            updatedBy: data.updatedBy
          };
          this.db.generationGate = normalized;
          return normalized;
        }
      } catch (err: any) {
        console.warn('[Database] getGenerationGateAuthoritative note:', err?.message || err);
      }
    }
    return this.getGenerationGate();
  }

  public async setGenerationGate(params: {
    customerGenerationPaused: boolean;
    reason?: string;
    updatedBy?: string;
  }): Promise<CustomerGenerationGateConfig> {
    const updated: CustomerGenerationGateConfig = {
      customerGenerationPaused: Boolean(params.customerGenerationPaused),
      reason:
        params.reason?.trim() ||
        (params.customerGenerationPaused
          ? 'Temporary maintenance: Paid customer generations are paused while we complete live verification.'
          : 'Customer generation is active.'),
      updatedAt: new Date().toISOString(),
      updatedBy: params.updatedBy || 'authorized_admin'
    };

    const fsDb = this.firestoreDb;
    if (fsDb) {
      await fsDb.collection('config').doc('generation_gate').set(JSON.parse(JSON.stringify(updated)), { merge: true });
    } else if (process.env.NODE_ENV === 'production' && !isIsolatedTestEnv) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to update customer generation pause gate.');
    }

    this.db.generationGate = updated;
    this.save();
    return updated;
  }

  /* =========================================================================
     TWO-PHOTO HEAD SWAP AVATAR GATE, DAILY QUOTA (3/DAY) & OWNER COST LOG
  ========================================================================= */
  public getHeadSwapGate(): AvatarHeadSwapGateConfig {
    const raw = this.db.avatarHeadSwapGate;
    return raw
      ? {
          ...raw,
          ownerSpendLimitUsd:
            typeof raw.ownerSpendLimitUsd === 'number' && Number.isFinite(raw.ownerSpendLimitUsd) && raw.ownerSpendLimitUsd >= 0
              ? Number(raw.ownerSpendLimitUsd.toFixed(2))
              : 25
        }
      : {
          headSwapEnabled: true,
          reason: 'Custom Look AI Avatar (Two-Photo Head Swap) is active.',
          dailyLimitPerUser: 3,
          ownerSpendLimitUsd: 25,
          updatedAt: new Date().toISOString()
        };
  }

  public async getHeadSwapGateAuthoritative(): Promise<AvatarHeadSwapGateConfig> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const docSnap = await fsDb.collection('config').doc('avatar_head_swap_gate').get();
        if (docSnap.exists && docSnap.data()) {
          const data = docSnap.data() as Partial<AvatarHeadSwapGateConfig>;
          const normalized: AvatarHeadSwapGateConfig = {
            headSwapEnabled: data.headSwapEnabled !== undefined ? Boolean(data.headSwapEnabled) : true,
            reason:
              data.reason ||
              (data.headSwapEnabled === false
                ? 'Custom Look Head Swap is temporarily paused by Admin.'
                : 'Custom Look AI Avatar (Two-Photo Head Swap) is active.'),
            dailyLimitPerUser:
              typeof data.dailyLimitPerUser === 'number' && data.dailyLimitPerUser > 0
                ? Math.min(20, Math.floor(data.dailyLimitPerUser))
                : 3,
            ownerSpendLimitUsd:
              typeof data.ownerSpendLimitUsd === 'number' && Number.isFinite(data.ownerSpendLimitUsd) && data.ownerSpendLimitUsd >= 0
                ? Math.min(10000, Number(data.ownerSpendLimitUsd.toFixed(2)))
                : 25,
            updatedAt: data.updatedAt || new Date().toISOString(),
            updatedBy: data.updatedBy
          };
          this.db.avatarHeadSwapGate = normalized;
          return normalized;
        }
      } catch (err: any) {
        console.warn('[Database] getHeadSwapGateAuthoritative note:', err?.message || err);
      }
    }
    return this.getHeadSwapGate();
  }

  public async setHeadSwapGate(params: {
    headSwapEnabled: boolean;
    reason?: string;
    dailyLimitPerUser?: number;
    ownerSpendLimitUsd?: number;
    updatedBy?: string;
  }): Promise<AvatarHeadSwapGateConfig> {
    const current = await this.getHeadSwapGateAuthoritative();
    const limit =
      typeof params.dailyLimitPerUser === 'number' && Number.isFinite(params.dailyLimitPerUser) && params.dailyLimitPerUser >= 1
        ? Math.min(20, Math.floor(params.dailyLimitPerUser))
        : current.dailyLimitPerUser || 3;
    const ownerSpendLimitUsd =
      typeof params.ownerSpendLimitUsd === 'number' &&
      Number.isFinite(params.ownerSpendLimitUsd) &&
      params.ownerSpendLimitUsd >= 0
        ? Math.min(10000, Number(params.ownerSpendLimitUsd.toFixed(2)))
        : typeof current.ownerSpendLimitUsd === 'number' && Number.isFinite(current.ownerSpendLimitUsd)
        ? Number(current.ownerSpendLimitUsd.toFixed(2))
        : 25;
    const updated: AvatarHeadSwapGateConfig = {
      headSwapEnabled: Boolean(params.headSwapEnabled),
      reason:
        params.reason?.trim() ||
        (params.headSwapEnabled
          ? 'Custom Look AI Avatar (Two-Photo Head Swap) is active.'
          : 'Custom Look Head Swap is temporarily paused by Admin to protect API budget.'),
      dailyLimitPerUser: limit,
      ownerSpendLimitUsd,
      updatedAt: new Date().toISOString(),
      updatedBy: params.updatedBy || 'authorized_admin'
    };

    const fsDb = this.firestoreDb;
    if (fsDb) {
      await fsDb.collection('config').doc('avatar_head_swap_gate').set(JSON.parse(JSON.stringify(updated)), { merge: true });
    } else if (process.env.NODE_ENV === 'production' && !isIsolatedTestEnv) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to update Head Swap gate.');
    }

    this.db.avatarHeadSwapGate = updated;
    this.save();
    return updated;
  }

  public async getHeadSwapDailyUsageAuthoritative(
    userId: string,
    dateKey = getKolkataDateKey()
  ): Promise<{ dateKey: string; used: number; limit: number; remaining: number }> {
    const gate = await this.getHeadSwapGateAuthoritative();
    const limit = gate.dailyLimitPerUser || 3;
    const quotaKey = `headswap_${dateKey}__${userId}`;
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const snap = await fsDb.collection('daily_activity_metrics').doc(quotaKey).get();
        if (snap.exists && snap.data()) {
          const used = Math.max(0, Number(snap.data()?.count || 0));
          return { dateKey, used, limit, remaining: Math.max(0, limit - used) };
        }
      } catch (err: any) {
        console.warn('[Database] getHeadSwapDailyUsageAuthoritative note:', err?.message || err);
      }
    }
    const localUsed = Math.max(0, Number(this.db.avatarHeadSwapDailyQuotas?.[quotaKey]?.count || 0));
    return { dateKey, used: localUsed, limit, remaining: Math.max(0, limit - localUsed) };
  }

  public async consumeHeadSwapDailyQuotaAuthoritative(params: {
    userId: string;
    isAdmin: boolean;
    dateKey?: string;
    dailyLimit?: number;
    ownerCostUsd?: number;
  }): Promise<{
    allowed: boolean;
    used: number;
    limit: number;
    remaining: number;
    dateKey: string;
  }> {
    const dateKey = params.dateKey || getKolkataDateKey();
    const gate = await this.getHeadSwapGateAuthoritative();
    const limit = params.dailyLimit ?? gate.dailyLimitPerUser ?? 3;
    const quotaKey = `headswap_${dateKey}__${params.userId}`;
    const ownerCostUsd = typeof params.ownerCostUsd === 'number' && params.ownerCostUsd >= 0 ? params.ownerCostUsd : 0.025;

    const fsDb = this.firestoreDb;
    if (fsDb) {
      const docRef = fsDb.collection('daily_activity_metrics').doc(quotaKey);
      const txRes = await fsDb.runTransaction(async (tx: any) => {
        const snap = await tx.get(docRef);
        const existing = snap.exists && snap.data() ? snap.data() : {};
        const prevCount = Math.max(0, Number(existing.count || 0));
        const prevCost = Math.max(0, Number(existing.totalOwnerCostUsd || 0));
        if (!params.isAdmin && prevCount >= limit) {
          return { allowed: false, used: prevCount, limit, remaining: 0, dateKey };
        }
        const nextCount = prevCount + 1;
        const nextCost = Number((prevCost + ownerCostUsd).toFixed(4));
        const payload = {
          kind: 'headswap_daily_quota',
          userId: params.userId,
          dateKey,
          count: nextCount,
          totalOwnerCostUsd: nextCost,
          updatedAt: new Date().toISOString()
        };
        tx.set(docRef, payload, { merge: true });
        return {
          allowed: true,
          used: nextCount,
          limit,
          remaining: Math.max(0, limit - nextCount),
          dateKey,
          payload
        };
      });
      if (!this.db.avatarHeadSwapDailyQuotas) this.db.avatarHeadSwapDailyQuotas = {};
      if (txRes.allowed && (txRes as any).payload) {
        this.db.avatarHeadSwapDailyQuotas[quotaKey] = (txRes as any).payload;
        this.save();
      }
      return {
        allowed: txRes.allowed,
        used: txRes.used,
        limit: txRes.limit,
        remaining: txRes.remaining,
        dateKey
      };
    }

    if (process.env.NODE_ENV === 'production' && !isIsolatedTestEnv) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to verify Head Swap daily quota.');
    }
    if (!this.db.avatarHeadSwapDailyQuotas) this.db.avatarHeadSwapDailyQuotas = {};
    const cur = this.db.avatarHeadSwapDailyQuotas[quotaKey] || {
      userId: params.userId,
      dateKey,
      count: 0,
      totalOwnerCostUsd: 0,
      updatedAt: new Date().toISOString()
    };
    if (!params.isAdmin && cur.count >= limit) {
      return { allowed: false, used: cur.count, limit, remaining: 0, dateKey };
    }
    const nextCount = cur.count + 1;
    this.db.avatarHeadSwapDailyQuotas[quotaKey] = {
      ...cur,
      count: nextCount,
      totalOwnerCostUsd: Number((cur.totalOwnerCostUsd + ownerCostUsd).toFixed(4)),
      updatedAt: new Date().toISOString()
    };
    this.save();
    return {
      allowed: true,
      used: nextCount,
      limit,
      remaining: Math.max(0, limit - nextCount),
      dateKey
    };
  }

  public async releaseHeadSwapDailyQuotaAuthoritative(
    userId: string,
    dateKey = getKolkataDateKey(),
    ownerCostUsd = 0.025
  ): Promise<void> {
    const quotaKey = `headswap_${dateKey}__${userId}`;
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const docRef = fsDb.collection('daily_activity_metrics').doc(quotaKey);
        await fsDb.runTransaction(async (tx: any) => {
          const snap = await tx.get(docRef);
          if (!snap.exists || !snap.data()) return;
          const prevCount = Math.max(0, Number(snap.data()?.count || 0));
          const prevCost = Math.max(0, Number(snap.data()?.totalOwnerCostUsd || 0));
          if (prevCount <= 0) return;
          tx.set(
            docRef,
            {
              count: prevCount - 1,
              totalOwnerCostUsd: Math.max(0, Number((prevCost - ownerCostUsd).toFixed(4))),
              updatedAt: new Date().toISOString()
            },
            { merge: true }
          );
        });
      } catch (err: any) {
        console.warn('[Database] releaseHeadSwapDailyQuotaAuthoritative note:', err?.message || err);
      }
    }
    if (this.db.avatarHeadSwapDailyQuotas?.[quotaKey]) {
      const q = this.db.avatarHeadSwapDailyQuotas[quotaKey];
      q.count = Math.max(0, q.count - 1);
      q.totalOwnerCostUsd = Math.max(0, Number((q.totalOwnerCostUsd - ownerCostUsd).toFixed(4)));
      q.updatedAt = new Date().toISOString();
      this.save();
    }
  }

  public async recordHeadSwapUsageLog(entry: {
    userId: string;
    isAdminFree: boolean;
    generationId: string;
    lookTemplateId: string;
    status: 'submitted' | 'completed' | 'failed';
    ownerCostUsd: number;
    customerCredits: number;
  }): Promise<void> {
    const logItem = {
      id: `hs_usage_${entry.generationId}`,
      ...entry,
      createdAt: new Date().toISOString()
    };
    if (!this.db.avatarHeadSwapUsageLogs) this.db.avatarHeadSwapUsageLogs = [];
    const existingIdx = this.db.avatarHeadSwapUsageLogs.findIndex((x) => x.id === logItem.id);
    if (existingIdx >= 0) {
      this.db.avatarHeadSwapUsageLogs[existingIdx] = logItem;
    } else {
      this.db.avatarHeadSwapUsageLogs.unshift(logItem);
      this.db.avatarHeadSwapUsageLogs = this.db.avatarHeadSwapUsageLogs.slice(0, 200);
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        await fsDb.collection('admin_logs').doc(logItem.id).set(JSON.parse(JSON.stringify(logItem)), { merge: true });
      } catch (err: any) {
        console.warn('[Database] recordHeadSwapUsageLog note:', err?.message || err);
      }
    }
    this.save();
  }

  public getHeadSwapUsageSummary(): {
    totalRuns: number;
    adminRuns: number;
    customerFreeRuns: number;
    estimatedOwnerCostUsd: number;
    ownerSpendLimitUsd: number;
    ownerSpendRemainingUsd: number;
    spendLimitReached: boolean;
    recentRuns: Array<{
      id: string;
      userId: string;
      isAdminFree: boolean;
      generationId: string;
      lookTemplateId: string;
      status: string;
      ownerCostUsd: number;
      customerCredits: number;
      createdAt: string;
    }>;
  } {
    const logs = this.db.avatarHeadSwapUsageLogs || [];
    const completedOrSubmitted = logs.filter((l) => l.status !== 'failed');
    const adminRuns = completedOrSubmitted.filter((l) => l.isAdminFree).length;
    const customerFreeRuns = completedOrSubmitted.filter((l) => !l.isAdminFree).length;
    const estimatedOwnerCostUsd = Number(
      completedOrSubmitted.reduce((sum, l) => sum + (Number(l.ownerCostUsd) || 0), 0).toFixed(4)
    );
    const gate = this.getHeadSwapGate();
    const ownerSpendLimitUsd =
      typeof gate.ownerSpendLimitUsd === 'number' && Number.isFinite(gate.ownerSpendLimitUsd) && gate.ownerSpendLimitUsd >= 0
        ? gate.ownerSpendLimitUsd
        : 25;
    const ownerSpendRemainingUsd = Number(Math.max(0, ownerSpendLimitUsd - estimatedOwnerCostUsd).toFixed(4));
    return {
      totalRuns: completedOrSubmitted.length,
      adminRuns,
      customerFreeRuns,
      estimatedOwnerCostUsd,
      ownerSpendLimitUsd,
      ownerSpendRemainingUsd,
      spendLimitReached: estimatedOwnerCostUsd >= ownerSpendLimitUsd,
      recentRuns: logs.slice(0, 25)
    };
  }

  public isHeadSwapOwnerSpendLimitReached(nextEstimatedCostUsd = 0.025): {
    reached: boolean;
    estimatedOwnerCostUsd: number;
    ownerSpendLimitUsd: number;
    ownerSpendRemainingUsd: number;
  } {
    const summary = this.getHeadSwapUsageSummary();
    const projected = summary.estimatedOwnerCostUsd + Math.max(0, Number(nextEstimatedCostUsd) || 0);
    return {
      reached: projected > summary.ownerSpendLimitUsd + 1e-9 || summary.estimatedOwnerCostUsd >= summary.ownerSpendLimitUsd,
      estimatedOwnerCostUsd: summary.estimatedOwnerCostUsd,
      ownerSpendLimitUsd: summary.ownerSpendLimitUsd,
      ownerSpendRemainingUsd: summary.ownerSpendRemainingUsd
    };
  }

  /* =========================================================================
     CUSTOM FACESWAP CATEGORIES (Admin Create & Order, Firestore Authoritative)
  ========================================================================= */
  public getFaceSwapCategories(): {
    categories: string[];
    customCategories: string[];
    defaultCategories: string[];
  } {
    const custom = Array.isArray(this.db.customFaceSwapCategories) ? this.db.customFaceSwapCategories : [];
    const explicitOrder = Array.isArray(this.db.faceSwapCategoryOrder) ? this.db.faceSwapCategoryOrder : [];
    const scenes = this.db.faceSwapScenes || [];

    const merged = mergeFaceSwapCategoryOrder(
      explicitOrder,
      scenes,
      [...DEFAULT_FACESWAP_CATEGORIES, ...custom]
    );
    return {
      categories: merged,
      customCategories: [...custom],
      defaultCategories: [...DEFAULT_FACESWAP_CATEGORIES]
    };
  }

  public async getFaceSwapCategoriesAuthoritative(): Promise<{
    categories: string[];
    customCategories: string[];
    defaultCategories: string[];
  }> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      try {
        const docSnap = await fsDb.collection('config').doc('faceswap_categories').get();
        if (docSnap?.exists) {
          const data = docSnap.data() || {};
          if (Array.isArray(data.categories)) {
            this.db.customFaceSwapCategories = data.categories
              .filter((c: any) => typeof c === 'string' && c.trim().length > 0)
              .map((c: string) => c.trim());
          }
          if (Array.isArray(data.categoryOrder)) {
            this.db.faceSwapCategoryOrder = data.categoryOrder
              .filter((c: any) => typeof c === 'string' && c.trim().length > 0)
              .map((c: string) => c.trim());
          }
        }
      } catch (err: any) {
        console.warn('[Database] getFaceSwapCategoriesAuthoritative note:', err?.message || err);
      }
    }
    return this.getFaceSwapCategories();
  }

  public async addCustomFaceSwapCategory(
    name: string,
    actorEmail?: string
  ): Promise<{
    category: string;
    alreadyExisted: boolean;
    categories: string[];
    customCategories: string[];
  }> {
    const cleaned = (name || '').replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2 || cleaned.length > 48) {
      throw new Error('Category name must be between 2 and 48 characters.');
    }

    const fsDb = this.firestoreDb;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to save custom FaceSwap category.');
    }

    // Hydrate latest custom categories & order first if Firestore is active
    if (fsDb) {
      try {
        const existingDoc = await fsDb.collection('config').doc('faceswap_categories').get();
        if (existingDoc?.exists) {
          const data = existingDoc.data() || {};
          if (Array.isArray(data.categories)) {
            this.db.customFaceSwapCategories = data.categories
              .filter((c: any) => typeof c === 'string' && c.trim().length > 0)
              .map((c: string) => c.trim());
          }
          if (Array.isArray(data.categoryOrder)) {
            this.db.faceSwapCategoryOrder = data.categoryOrder
              .filter((c: any) => typeof c === 'string' && c.trim().length > 0)
              .map((c: string) => c.trim());
          }
        }
      } catch (err: any) {
        throw new AuthoritativeDatabaseError(`Failed to read FaceSwap categories from Firestore: ${err?.message || err}`);
      }
    }

    const existingList = this.getFaceSwapCategories();
    const existingMatch = existingList.categories.find(
      (c) => c.toLowerCase() === cleaned.toLowerCase()
    );
    if (existingMatch) {
      return {
        category: existingMatch,
        alreadyExisted: true,
        categories: existingList.categories,
        customCategories: existingList.customCategories
      };
    }

    const nextCustom = Array.from(
      new Set([...(this.db.customFaceSwapCategories || []), cleaned])
    );
    const hasExplicitOrder = Array.isArray(this.db.faceSwapCategoryOrder) && this.db.faceSwapCategoryOrder.length > 0;
    const nextOrder = hasExplicitOrder
      ? mergeFaceSwapCategoryOrder(
          [...(this.db.faceSwapCategoryOrder || []), cleaned],
          this.db.faceSwapScenes || [],
          [...DEFAULT_FACESWAP_CATEGORIES, ...nextCustom]
        )
      : undefined;

    if (fsDb) {
      await fsDb.collection('config').doc('faceswap_categories').set(
        JSON.parse(
          JSON.stringify({
            categories: nextCustom,
            ...(nextOrder ? { categoryOrder: nextOrder } : {}),
            updatedAt: new Date().toISOString(),
            updatedBy: actorEmail || 'authorized_admin'
          })
        ),
        { merge: true }
      );
    } else if (!isIsolatedTestEnv) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database connection is required to persist custom FaceSwap categories.');
    }

    this.db.customFaceSwapCategories = nextCustom;
    if (nextOrder) {
      this.db.faceSwapCategoryOrder = nextOrder;
    }
    this.save();
    const updated = this.getFaceSwapCategories();
    return {
      category: cleaned,
      alreadyExisted: false,
      categories: updated.categories,
      customCategories: updated.customCategories
    };
  }

  public async reorderFaceSwapCategories(
    orderedCategories: string[],
    actorEmail?: string
  ): Promise<{
    categories: string[];
    customCategories: string[];
    defaultCategories: string[];
  }> {
    if (!Array.isArray(orderedCategories) || orderedCategories.length === 0) {
      throw new Error('orderedCategories must be a non-empty array of category names.');
    }

    const fsDb = this.firestoreDb;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to save FaceSwap category order.');
    }

    // Hydrate latest custom categories first so we never clobber existing custom categories
    if (fsDb) {
      try {
        const existingDoc = await fsDb.collection('config').doc('faceswap_categories').get();
        if (existingDoc?.exists) {
          const data = existingDoc.data() || {};
          if (Array.isArray(data.categories)) {
            this.db.customFaceSwapCategories = data.categories
              .filter((c: any) => typeof c === 'string' && c.trim().length > 0)
              .map((c: string) => c.trim());
          }
        }
      } catch (err: any) {
        throw new AuthoritativeDatabaseError(`Failed to read FaceSwap categories from Firestore: ${err?.message || err}`);
      }
    }

    const custom = Array.isArray(this.db.customFaceSwapCategories) ? this.db.customFaceSwapCategories : [];
    const nextOrder = mergeFaceSwapCategoryOrder(
      orderedCategories,
      this.db.faceSwapScenes || [],
      [...DEFAULT_FACESWAP_CATEGORIES, ...custom]
    );

    if (fsDb) {
      await fsDb.collection('config').doc('faceswap_categories').set(
        JSON.parse(
          JSON.stringify({
            categories: custom,
            categoryOrder: nextOrder,
            updatedAt: new Date().toISOString(),
            updatedBy: actorEmail || 'authorized_admin'
          })
        ),
        { merge: true }
      );
      const verifyDoc = await fsDb.collection('config').doc('faceswap_categories').get();
      if (!verifyDoc.exists || !Array.isArray(verifyDoc.data()?.categoryOrder)) {
        throw new Error('Firestore read-back verification failed for faceswap_categories categoryOrder.');
      }
    } else if (!isIsolatedTestEnv) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database connection is required to persist FaceSwap category order.');
    }

    this.db.faceSwapCategoryOrder = nextOrder;
    this.save();
    return this.getFaceSwapCategories();
  }

  /* =========================================================================
     CUSTOMER FEEDBACK & SUGGESTIONS (Authenticated Firestore Inbox)
  ========================================================================= */
  public async submitCustomerFeedback(params: {
    userId: string;
    userEmail?: string;
    userName?: string;
    type: CustomerFeedbackType;
    message: string;
  }): Promise<CustomerFeedback> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to save customer feedback.');
    }
    const cleanMessage = (params.message || '').trim();
    if (cleanMessage.length < 5 || cleanMessage.length > 2000) {
      throw new Error('Feedback message must be between 5 and 2000 characters.');
    }

    const validType: CustomerFeedbackType =
      params.type === 'problem' || params.type === 'feature' ? params.type : 'feedback';

    const record: CustomerFeedback = {
      id: `fb_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      userId: params.userId,
      userEmail: params.userEmail?.trim() || undefined,
      userName: params.userName?.trim() || undefined,
      type: validType,
      message: cleanMessage,
      status: 'new',
      createdAt: new Date().toISOString()
    };

    const fsDb = this.firestoreDb;
    if (fsDb) {
      const payload = JSON.parse(JSON.stringify(record));
      assertValidFirestoreEntity(payload);
      await fsDb.collection('customer_feedback').doc(record.id).set(payload, { merge: true });
    } else if (!isIsolatedTestEnv) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database connection is required to save feedback.');
    }

    if (!Array.isArray(this.db.customerFeedback)) {
      this.db.customerFeedback = [];
    }
    this.db.customerFeedback.unshift(record);
    if (this.db.customerFeedback.length > 250) {
      this.db.customerFeedback = this.db.customerFeedback.slice(0, 250);
    }
    this.save();
    return record;
  }

  public async getReportsAuthoritative(limit = 150): Promise<ContentReport[]> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to list content reports.');
    }
    const fsDb = this.firestoreDb;
    let items: any[] = [];
    if (fsDb) {
      const snap = await fsDb.collection('reports').limit(500).get();
      if (snap && !snap.empty) {
        snap.forEach((doc: any) => items.push(doc.data()));
      }
    } else {
      items = [...(this.db.reports || [])];
    }
    return items
      .filter((r) => r && r.id)
      .map((r) => ({
        ...r,
        status: normalizeReportStatus(r.status)
      }) as ContentReport)
      .sort((a, b) => new Date(b.timestamp || b.createdAt || 0).getTime() - new Date(a.timestamp || a.createdAt || 0).getTime())
      .slice(0, limit);
  }

  public async reviewReportAuthoritative(
    reportId: string,
    params: {
      status: ContentReportStatus;
      adminEmail: string;
      adminNote?: string;
    }
  ): Promise<{ ok: true; report: ContentReport } | { ok: false; code: 'NOT_FOUND' | 'INVALID_TRANSITION'; error: string }> {
    const cleanId = String(reportId || '').trim();
    if (!cleanId) {
      return { ok: false, code: 'NOT_FOUND', error: 'Missing report ID' };
    }
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to update content reports.');
    }

    const fsDb = this.firestoreDb;
    const nowIso = new Date().toISOString();
    const cleanNote = typeof params.adminNote === 'string' && params.adminNote.trim()
      ? params.adminNote.trim().slice(0, 500)
      : undefined;
    const adminActor = params.adminEmail || 'authorized_admin';

    let existing: any = null;
    if (fsDb) {
      const snap = await fsDb.collection('reports').doc(cleanId).get();
      if (snap.exists) {
        existing = snap.data();
      }
    } else {
      existing = (this.db.reports || []).find((r: any) => r.id === cleanId) || null;
    }

    if (!existing) {
      return { ok: false, code: 'NOT_FOUND', error: 'Content report not found.' };
    }

    const currentStatus = normalizeReportStatus(existing.status);
    if (!canTransitionReportStatus(currentStatus, params.status)) {
      return {
        ok: false,
        code: 'INVALID_TRANSITION',
        error: `Cannot transition report from ${currentStatus} to ${params.status}.`
      };
    }

    const prevHistory = Array.isArray(existing.reviewHistory) ? existing.reviewHistory : [];
    const updated: ContentReport = {
      ...existing,
      id: existing.id || cleanId,
      status: params.status,
      updatedAt: nowIso,
      reviewedBy: adminActor,
      reviewedAt: nowIso,
      ...(cleanNote !== undefined ? { adminNote: cleanNote } : {}),
      reviewHistory: [
        ...prevHistory.slice(-19),
        {
          status: params.status,
          reviewedBy: adminActor,
          reviewedAt: nowIso,
          ...(cleanNote ? { note: cleanNote } : {})
        }
      ]
    };

    if (fsDb) {
      const payload = JSON.parse(JSON.stringify(updated));
      assertValidFirestoreEntity(payload);
      await fsDb.collection('reports').doc(cleanId).set(payload, { merge: true });
    }

    const list = Array.isArray(this.db.reports) ? this.db.reports : [];
    const idx = list.findIndex((r: any) => r.id === cleanId);
    if (idx >= 0) {
      list[idx] = updated;
    } else {
      list.unshift(updated);
    }
    this.db.reports = list;
    this.save();
    return { ok: true, report: updated };
  }

  public async getCustomerFeedbackAuthoritative(limit = 150): Promise<CustomerFeedback[]> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to list customer feedback.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const snap = await fsDb
        .collection('customer_feedback')
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
      const items: CustomerFeedback[] = [];
      if (snap && !snap.empty) {
        snap.forEach((doc: any) => {
          items.push(doc.data() as CustomerFeedback);
        });
      }
      items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      this.db.customerFeedback = items;
      return items.slice(0, limit);
    }
    return [...(this.db.customerFeedback || [])]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit);
  }

  public async markCustomerFeedbackReviewed(
    feedbackId: string,
    adminEmail: string
  ): Promise<CustomerFeedback | null> {
    if (!feedbackId || typeof feedbackId !== 'string') return null;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to update feedback.');
    }

    const fsDb = this.firestoreDb;
    const nowIso = new Date().toISOString();

    if (fsDb) {
      const docRef = fsDb.collection('customer_feedback').doc(feedbackId.trim());
      const docSnap = await docRef.get();
      if (!docSnap.exists) {
        return null;
      }
      const existing = docSnap.data() as CustomerFeedback;
      const updated: CustomerFeedback = {
        ...existing,
        status: 'reviewed',
        reviewedAt: nowIso,
        reviewedBy: adminEmail || 'authorized_admin'
      };
      const payload = JSON.parse(JSON.stringify(updated));
      assertValidFirestoreEntity(payload);
      await docRef.set(payload, { merge: true });

      const list = Array.isArray(this.db.customerFeedback) ? this.db.customerFeedback : [];
      const idx = list.findIndex((f) => f.id === updated.id);
      if (idx >= 0) {
        list[idx] = updated;
      } else {
        list.unshift(updated);
      }
      this.db.customerFeedback = list;
      this.save();
      return updated;
    }

    const list = Array.isArray(this.db.customerFeedback) ? this.db.customerFeedback : [];
    const target = list.find((f) => f.id === feedbackId.trim());
    if (!target) return null;
    target.status = 'reviewed';
    target.reviewedAt = nowIso;
    target.reviewedBy = adminEmail || 'authorized_admin';
    this.save();
    return target;
  }

  /* =========================================================================
     AI AVATAR STUDIO — BATCH 2 PROFILES (MAX 5 ATOMIC), VERSIONED CONSENT
     AUDITS & PER-JOB AUDIO RIGHTS CONSENTS
  ========================================================================= */

  public async getUserAvatarProfilesAuthoritative(userId: string): Promise<AiAvatarProfile[]> {
    if (!userId) return [];
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to list avatar profiles.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const snap = await fsDb
        .collection('avatar_profiles')
        .where('userId', '==', userId)
        .get();
      const map = { ...(this.db.avatarProfiles || {}) };
      const list: AiAvatarProfile[] = [];
      if (snap && !snap.empty) {
        snap.forEach((doc: any) => {
          const p = doc.data() as AiAvatarProfile;
          if (p?.id) {
            map[p.id] = p;
            if (p.status !== 'deleted') list.push(p);
          }
        });
      }
      this.db.avatarProfiles = map;
      return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    }
    const profilesMap = this.db.avatarProfiles || {};
    return Object.values(profilesMap)
      .filter((p) => p.userId === userId && p.status !== 'deleted')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public async getAvatarProfileAuthoritative(profileId: string): Promise<AiAvatarProfile | null> {
    if (!profileId) return null;
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to fetch avatar profile.');
    }
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const doc = await fsDb.collection('avatar_profiles').doc(profileId).get();
      if (doc.exists) {
        const p = doc.data() as AiAvatarProfile;
        if (!this.db.avatarProfiles) this.db.avatarProfiles = {};
        this.db.avatarProfiles[profileId] = p;
        return p;
      }
    }
    return this.db.avatarProfiles?.[profileId] || null;
  }

  public async getAvatarConsentAuditsForProfile(
    userId: string,
    profileId: string
  ): Promise<AiAvatarConsentRecord[]> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const snap = await fsDb
        .collection('avatar_consent_audits')
        .where('profileId', '==', profileId)
        .get();
      const out: AiAvatarConsentRecord[] = [];
      if (snap && !snap.empty) {
        snap.forEach((doc: any) => {
          const r = doc.data() as AiAvatarConsentRecord;
          if (r && r.userId === userId) out.push(r);
        });
      }
      return out.sort((a, b) => new Date(a.acceptedAt).getTime() - new Date(b.acceptedAt).getTime());
    }
    return (this.db.avatarConsentAudits || [])
      .filter((r) => r.profileId === profileId && r.userId === userId)
      .sort((a, b) => new Date(a.acceptedAt).getTime() - new Date(b.acceptedAt).getTime());
  }

  public async createAvatarProfileAtomic(params: {
    userId: string;
    name: string;
    photoFileId: string;
    photoPreviewUrl: string;
    photoConsentAccepted: boolean;
    photoPolicyVersion: string;
    voiceSampleFileId?: string;
    voiceSampleName?: string;
    voiceSamplePreviewUrl?: string;
    voiceConsentAccepted?: boolean;
    voicePolicyVersion?: string;
    maxActiveProfiles?: number;
  }): Promise<AiAvatarProfile> {
    const maxActive = params.maxActiveProfiles ?? 5;
    if (!params.photoConsentAccepted) {
      throw new Error('PHOTO_CONSENT_REQUIRED');
    }
    if (params.voiceSampleFileId && !params.voiceConsentAccepted) {
      throw new Error('VOICE_CONSENT_REQUIRED');
    }
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to create avatar profile.');
    }

    const nowIso = new Date().toISOString();
    const profileId = `avatar_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const photoConsent: AiAvatarConsentRecord = {
      id: `avc_photo_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      profileId,
      userId: params.userId,
      consentType: 'photo_likeness',
      mediaFileId: params.photoFileId,
      mediaVersion: 1,
      policyVersion: params.photoPolicyVersion,
      accepted: true,
      acceptedAt: nowIso,
      auditRef: `audit_photo_${crypto.randomBytes(6).toString('hex')}`,
      status: 'active'
    };

    const voiceConsent: AiAvatarConsentRecord | undefined =
      params.voiceSampleFileId && params.voiceConsentAccepted
        ? {
            id: `avc_voice_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
            profileId,
            userId: params.userId,
            consentType: 'voice_cloning',
            mediaFileId: params.voiceSampleFileId,
            mediaVersion: 1,
            policyVersion: params.voicePolicyVersion || params.photoPolicyVersion,
            accepted: true,
            acceptedAt: nowIso,
            auditRef: `audit_voice_${crypto.randomBytes(6).toString('hex')}`,
            status: 'active'
          }
        : undefined;

    const newProfile: AiAvatarProfile = {
      id: profileId,
      userId: params.userId,
      name: params.name.trim() || 'My Studio Avatar',
      photoFileId: params.photoFileId,
      photoMediaVersion: 1,
      photoPreviewUrl: params.photoPreviewUrl,
      ...(params.voiceSampleFileId
        ? {
            voiceSampleFileId: params.voiceSampleFileId,
            voiceMediaVersion: 1,
            voiceSampleName: params.voiceSampleName || 'Voice Reference',
            voiceSamplePreviewUrl: params.voiceSamplePreviewUrl
          }
        : {}),
      photoConsentAccepted: true,
      voiceConsentAccepted: Boolean(voiceConsent),
      photoConsent,
      ...(voiceConsent ? { voiceConsent } : {}),
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
      isLocalDemo: false
    };

    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      await fsDb.runTransaction(async (t: any) => {
        const activeQuery = fsDb
          .collection('avatar_profiles')
          .where('userId', '==', params.userId)
          .where('status', '==', 'active');
        const activeSnap = await t.get(activeQuery);
        if (activeSnap.size >= maxActive) {
          throw new Error(`MAX_AVATAR_PROFILES_REACHED: Maximum ${maxActive} saved Avatar Profiles allowed per account.`);
        }
        const profilePayload = JSON.parse(JSON.stringify(newProfile));
        assertValidFirestoreEntity(profilePayload);
        t.set(fsDb.collection('avatar_profiles').doc(profileId), profilePayload);

        const photoAuditPayload = JSON.parse(JSON.stringify(photoConsent));
        assertValidFirestoreEntity(photoAuditPayload);
        t.set(fsDb.collection('avatar_consent_audits').doc(photoConsent.id), photoAuditPayload);

        if (voiceConsent) {
          const voiceAuditPayload = JSON.parse(JSON.stringify(voiceConsent));
          assertValidFirestoreEntity(voiceAuditPayload);
          t.set(fsDb.collection('avatar_consent_audits').doc(voiceConsent.id), voiceAuditPayload);
        }
      });

      if (!this.db.avatarProfiles) this.db.avatarProfiles = {};
      this.db.avatarProfiles[profileId] = newProfile;
      if (!this.db.avatarConsentAudits) this.db.avatarConsentAudits = [];
      this.db.avatarConsentAudits.push(photoConsent);
      if (voiceConsent) this.db.avatarConsentAudits.push(voiceConsent);
      this.save();
      return newProfile;
    }

    // Synchronous atomic check-and-insert for isolated test / local fallback
    if (!this.db.avatarProfiles) this.db.avatarProfiles = {};
    if (!this.db.avatarConsentAudits) this.db.avatarConsentAudits = [];
    const activeCount = Object.values(this.db.avatarProfiles).filter(
      (p) => p.userId === params.userId && p.status !== 'deleted'
    ).length;
    if (activeCount >= maxActive) {
      throw new Error(`MAX_AVATAR_PROFILES_REACHED: Maximum ${maxActive} saved Avatar Profiles allowed per account.`);
    }
    this.db.avatarProfiles[profileId] = newProfile;
    this.db.avatarConsentAudits.push(photoConsent);
    if (voiceConsent) this.db.avatarConsentAudits.push(voiceConsent);
    this.save();
    return newProfile;
  }

  public async updateAvatarProfileAtomic(params: {
    userId: string;
    profileId: string;
    name?: string;
    newPhotoFileId?: string;
    newPhotoPreviewUrl?: string;
    photoConsentAccepted?: boolean;
    photoPolicyVersion?: string;
    newVoiceSampleFileId?: string;
    newVoiceSampleName?: string;
    newVoiceSamplePreviewUrl?: string;
    voiceConsentAccepted?: boolean;
    voicePolicyVersion?: string;
    removeVoiceSample?: boolean;
    removePreparedLook?: boolean;
    clearPendingLook?: boolean;
    preparedLook?: {
      fileId: string;
      previewUrl: string;
      lookTemplateId: string;
      lookTitle: string;
      lookCategory: AvatarLookMetadata['category'];
      lookPose: AvatarLookMetadata['pose'];
      sourcePhotoFileId: string;
      sourcePhotoVersion: number;
      sourceType?: 'ready_look_upload' | 'ai_head_swap';
      consentPolicyVersion?: string;
      createdAt?: string;
    };
    pendingLook?: {
      templateId: string;
      title: string;
      category: AvatarLookMetadata['category'];
      pose: AvatarLookMetadata['pose'];
      sourcePhotoFileId: string;
      sourcePhotoVersion: number;
      consentAccepted: boolean;
      consentPolicyVersion?: string;
      createdAt?: string;
    };
  }): Promise<{
    profile: AiAvatarProfile;
    replacedFileIds: string[];
  }> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to update avatar profile.');
    }
    const existing = await this.getAvatarProfileAuthoritative(params.profileId);
    if (!existing || existing.status === 'deleted') {
      throw new Error('AVATAR_PROFILE_NOT_FOUND');
    }
    if (existing.userId !== params.userId) {
      throw new Error('FORBIDDEN_AVATAR_ACCESS');
    }

    const nowIso = new Date().toISOString();
    const replacedFileIds: string[] = [];
    const auditsToWrite: AiAvatarConsentRecord[] = [];
    let updated: AiAvatarProfile = {
      ...existing,
      ...(typeof params.name === 'string' && params.name.trim() ? { name: params.name.trim().slice(0, 80) } : {}),
      updatedAt: nowIso
    };

    if (params.newPhotoFileId && params.newPhotoFileId !== existing.photoFileId) {
      if (!params.photoConsentAccepted) {
        throw new Error('PHOTO_CONSENT_REQUIRED_ON_REPLACE');
      }
      const nextPhotoVersion = (existing.photoMediaVersion || 1) + 1;
      if (existing.photoFileId) {
        replacedFileIds.push(existing.photoFileId);
      }
      if (existing.photoConsent && existing.photoConsent.status === 'active') {
        const supersededPhotoAudit: AiAvatarConsentRecord = {
          ...existing.photoConsent,
          status: 'superseded',
          supersededAt: nowIso,
          supersededReason: 'photo_replaced'
        };
        auditsToWrite.push(supersededPhotoAudit);
      }
      const nextPhotoConsent: AiAvatarConsentRecord = {
        id: `avc_photo_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        profileId: existing.id,
        userId: params.userId,
        consentType: 'photo_likeness',
        mediaFileId: params.newPhotoFileId,
        mediaVersion: nextPhotoVersion,
        policyVersion: params.photoPolicyVersion || existing.photoConsent?.policyVersion || 'avatar_photo_likeness_v1',
        accepted: true,
        acceptedAt: nowIso,
        auditRef: `audit_photo_${crypto.randomBytes(6).toString('hex')}`,
        status: 'active'
      };
      auditsToWrite.push(nextPhotoConsent);
      updated = {
        ...updated,
        photoFileId: params.newPhotoFileId,
        photoMediaVersion: nextPhotoVersion,
        photoPreviewUrl: params.newPhotoPreviewUrl || updated.photoPreviewUrl,
        photoConsentAccepted: true,
        photoConsent: nextPhotoConsent
      };

      // Owner rule: Replacing the original Face Photo automatically invalidates any prepared Custom Look
      // or Pending AI Look created from the previous face so stale looks are never overwritten or reused.
      if (existing.preparedAvatarPhotoFileId && !params.preparedLook) {
        replacedFileIds.push(existing.preparedAvatarPhotoFileId);
        delete updated.preparedAvatarPhotoFileId;
        delete updated.preparedAvatarPreviewUrl;
        delete updated.preparedAvatarLookTemplateId;
        delete updated.preparedAvatarLookTitle;
        delete updated.preparedAvatarLookCategory;
        delete updated.preparedAvatarLookPose;
        delete updated.preparedAvatarSourcePhotoFileId;
        delete updated.preparedAvatarSourcePhotoVersion;
        delete updated.preparedAvatarCreatedAt;
        delete updated.preparedAvatarConsentAuditRef;
        delete updated.preparedAvatarSourceType;
      }
      if (!params.pendingLook) {
        delete updated.pendingLookTemplateId;
        delete updated.pendingLookTitle;
        delete updated.pendingLookCategory;
        delete updated.pendingLookPose;
        delete updated.pendingLookSourcePhotoFileId;
        delete updated.pendingLookSourcePhotoVersion;
        delete updated.pendingLookConsentAccepted;
        delete updated.pendingLookConsentAuditRef;
        delete updated.pendingLookCreatedAt;
      }
    }

    if (params.removeVoiceSample) {
      if (existing.voiceSampleFileId) {
        replacedFileIds.push(existing.voiceSampleFileId);
      }
      if (existing.voiceConsent && existing.voiceConsent.status === 'active') {
        auditsToWrite.push({
          ...existing.voiceConsent,
          status: 'superseded',
          supersededAt: nowIso,
          supersededReason: 'voice_removed'
        });
      }
      delete updated.voiceSampleFileId;
      delete updated.voiceSampleName;
      delete updated.voiceSamplePreviewUrl;
      delete updated.voiceConsent;
      updated.voiceConsentAccepted = false;
    } else if (params.newVoiceSampleFileId && params.newVoiceSampleFileId !== existing.voiceSampleFileId) {
      if (!params.voiceConsentAccepted) {
        throw new Error('VOICE_CONSENT_REQUIRED_ON_REPLACE');
      }
      const nextVoiceVersion = (existing.voiceMediaVersion || 0) + 1;
      if (existing.voiceSampleFileId) {
        replacedFileIds.push(existing.voiceSampleFileId);
      }
      if (existing.voiceConsent && existing.voiceConsent.status === 'active') {
        auditsToWrite.push({
          ...existing.voiceConsent,
          status: 'superseded',
          supersededAt: nowIso,
          supersededReason: 'voice_replaced'
        });
      }
      const nextVoiceConsent: AiAvatarConsentRecord = {
        id: `avc_voice_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        profileId: existing.id,
        userId: params.userId,
        consentType: 'voice_cloning',
        mediaFileId: params.newVoiceSampleFileId,
        mediaVersion: nextVoiceVersion,
        policyVersion: params.voicePolicyVersion || existing.voiceConsent?.policyVersion || 'avatar_voice_cloning_v1',
        accepted: true,
        acceptedAt: nowIso,
        auditRef: `audit_voice_${crypto.randomBytes(6).toString('hex')}`,
        status: 'active'
      };
      auditsToWrite.push(nextVoiceConsent);
      updated = {
        ...updated,
        voiceSampleFileId: params.newVoiceSampleFileId,
        voiceMediaVersion: nextVoiceVersion,
        voiceSampleName: params.newVoiceSampleName || 'Voice Reference',
        voiceSamplePreviewUrl: params.newVoiceSamplePreviewUrl || updated.voiceSamplePreviewUrl,
        voiceConsentAccepted: true,
        voiceConsent: nextVoiceConsent
      };
    }

    if (params.clearPendingLook) {
      delete updated.pendingLookTemplateId;
      delete updated.pendingLookTitle;
      delete updated.pendingLookCategory;
      delete updated.pendingLookPose;
      delete updated.pendingLookSourcePhotoFileId;
      delete updated.pendingLookSourcePhotoVersion;
      delete updated.pendingLookConsentAccepted;
      delete updated.pendingLookConsentAuditRef;
      delete updated.pendingLookCreatedAt;
    }

    if (params.removePreparedLook) {
      if (existing.preparedAvatarPhotoFileId) {
        replacedFileIds.push(existing.preparedAvatarPhotoFileId);
      }
      delete updated.preparedAvatarPhotoFileId;
      delete updated.preparedAvatarPreviewUrl;
      delete updated.preparedAvatarLookTemplateId;
      delete updated.preparedAvatarLookTitle;
      delete updated.preparedAvatarLookCategory;
      delete updated.preparedAvatarLookPose;
      delete updated.preparedAvatarSourcePhotoFileId;
      delete updated.preparedAvatarSourcePhotoVersion;
      delete updated.preparedAvatarCreatedAt;
      delete updated.preparedAvatarConsentAuditRef;
      delete updated.preparedAvatarSourceType;
      delete updated.pendingLookTemplateId;
      delete updated.pendingLookTitle;
      delete updated.pendingLookCategory;
      delete updated.pendingLookPose;
      delete updated.pendingLookSourcePhotoFileId;
      delete updated.pendingLookSourcePhotoVersion;
      delete updated.pendingLookConsentAccepted;
      delete updated.pendingLookConsentAuditRef;
      delete updated.pendingLookCreatedAt;
    } else if (params.preparedLook) {
      if (
        existing.preparedAvatarPhotoFileId &&
        existing.preparedAvatarPhotoFileId !== params.preparedLook.fileId
      ) {
        replacedFileIds.push(existing.preparedAvatarPhotoFileId);
      }
      const sourceType = params.preparedLook.sourceType || 'ai_head_swap';
      const defaultPolicy =
        sourceType === 'ready_look_upload'
          ? 'avatar_ready_look_upload_v1'
          : 'avatar_head_swap_profile_v1';
      const preparedConsentAuditRef =
        sourceType === 'ready_look_upload'
          ? `audit_readylook_${crypto.randomBytes(6).toString('hex')}`
          : `audit_headswap_${crypto.randomBytes(6).toString('hex')}`;
      const preparedConsentAudit: AiAvatarConsentRecord = {
        id: `avc_lk_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        profileId: existing.id,
        userId: params.userId,
        consentType: 'photo_likeness',
        mediaFileId: params.preparedLook.fileId,
        mediaVersion: updated.photoMediaVersion || 1,
        policyVersion: params.preparedLook.consentPolicyVersion || defaultPolicy,
        accepted: true,
        acceptedAt: nowIso,
        auditRef: preparedConsentAuditRef,
        status: 'active'
      };
      auditsToWrite.push(preparedConsentAudit);
      updated = {
        ...updated,
        preparedAvatarPhotoFileId: params.preparedLook.fileId,
        preparedAvatarPreviewUrl: params.preparedLook.previewUrl,
        preparedAvatarLookTemplateId: params.preparedLook.lookTemplateId,
        preparedAvatarLookTitle: params.preparedLook.lookTitle,
        preparedAvatarLookCategory: params.preparedLook.lookCategory,
        preparedAvatarLookPose: params.preparedLook.lookPose,
        preparedAvatarSourcePhotoFileId: params.preparedLook.sourcePhotoFileId,
        preparedAvatarSourcePhotoVersion: params.preparedLook.sourcePhotoVersion,
        preparedAvatarCreatedAt: params.preparedLook.createdAt || nowIso,
        preparedAvatarConsentAuditRef: preparedConsentAuditRef,
        preparedAvatarSourceType: sourceType
      };
      // Clear pending template once a prepared look is attached so setup is never charged again
      delete updated.pendingLookTemplateId;
      delete updated.pendingLookTitle;
      delete updated.pendingLookCategory;
      delete updated.pendingLookPose;
      delete updated.pendingLookSourcePhotoFileId;
      delete updated.pendingLookSourcePhotoVersion;
      delete updated.pendingLookConsentAccepted;
      delete updated.pendingLookConsentAuditRef;
      delete updated.pendingLookCreatedAt;
    } else if (params.pendingLook) {
      if (!params.pendingLook.consentAccepted) {
        throw new Error('PENDING_LOOK_CONSENT_REQUIRED');
      }
      if (existing.preparedAvatarPhotoFileId) {
        replacedFileIds.push(existing.preparedAvatarPhotoFileId);
        delete updated.preparedAvatarPhotoFileId;
        delete updated.preparedAvatarPreviewUrl;
        delete updated.preparedAvatarLookTemplateId;
        delete updated.preparedAvatarLookTitle;
        delete updated.preparedAvatarLookCategory;
        delete updated.preparedAvatarLookPose;
        delete updated.preparedAvatarSourcePhotoFileId;
        delete updated.preparedAvatarSourcePhotoVersion;
        delete updated.preparedAvatarCreatedAt;
        delete updated.preparedAvatarConsentAuditRef;
        delete updated.preparedAvatarSourceType;
      }
      const pendingAuditRef = `audit_pendinglook_${crypto.randomBytes(6).toString('hex')}`;
      const pendingAudit: AiAvatarConsentRecord = {
        id: `avc_pl_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        profileId: existing.id,
        userId: params.userId,
        consentType: 'photo_likeness',
        mediaFileId: params.pendingLook.sourcePhotoFileId,
        mediaVersion: params.pendingLook.sourcePhotoVersion,
        policyVersion: params.pendingLook.consentPolicyVersion || 'avatar_pending_look_v1',
        accepted: true,
        acceptedAt: nowIso,
        auditRef: pendingAuditRef,
        status: 'active'
      };
      auditsToWrite.push(pendingAudit);
      updated = {
        ...updated,
        pendingLookTemplateId: params.pendingLook.templateId,
        pendingLookTitle: params.pendingLook.title,
        pendingLookCategory: params.pendingLook.category,
        pendingLookPose: params.pendingLook.pose,
        pendingLookSourcePhotoFileId: params.pendingLook.sourcePhotoFileId,
        pendingLookSourcePhotoVersion: params.pendingLook.sourcePhotoVersion,
        pendingLookConsentAccepted: true,
        pendingLookConsentAuditRef: pendingAuditRef,
        pendingLookCreatedAt: params.pendingLook.createdAt || nowIso
      };
    }

    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      await fsDb.runTransaction(async (t: any) => {
        const profilePayload = JSON.parse(JSON.stringify(updated));
        assertValidFirestoreEntity(profilePayload);
        t.set(fsDb.collection('avatar_profiles').doc(updated.id), profilePayload);
        for (const audit of auditsToWrite) {
          const auditPayload = JSON.parse(JSON.stringify(audit));
          assertValidFirestoreEntity(auditPayload);
          t.set(fsDb.collection('avatar_consent_audits').doc(audit.id), auditPayload, { merge: true });
        }
      });
    }

    if (!this.db.avatarProfiles) this.db.avatarProfiles = {};
    this.db.avatarProfiles[updated.id] = updated;
    if (!this.db.avatarConsentAudits) this.db.avatarConsentAudits = [];
    for (const audit of auditsToWrite) {
      const idx = this.db.avatarConsentAudits.findIndex((a) => a.id === audit.id);
      if (idx >= 0) this.db.avatarConsentAudits[idx] = audit;
      else this.db.avatarConsentAudits.push(audit);
    }
    this.save();

    return { profile: updated, replacedFileIds };
  }

  public isMediaFileReferencedByGenerationsOrProfiles(fileId: string, ignoreProfileId?: string): boolean {
    if (!fileId) return false;
    const allGens = this.db.generations || [];
    for (const g of allGens) {
      if (g.inputMediaUrl && g.inputMediaUrl.includes(fileId)) return true;
      if (Array.isArray(g.inputMediaFileIds) && g.inputMediaFileIds.some((id) => id === fileId || id.includes(fileId))) {
        return true;
      }
      if (g.resultMediaUrl && g.resultMediaUrl.includes(fileId)) return true;
    }
    const allProfiles = Object.values(this.db.avatarProfiles || {});
    for (const p of allProfiles) {
      if (ignoreProfileId && p.id === ignoreProfileId) continue;
      if (p.status === 'deleted') continue;
      if (
        p.photoFileId === fileId ||
        p.preparedAvatarPhotoFileId === fileId ||
        p.voiceSampleFileId === fileId
      ) return true;
    }
    return false;
  }

  public async softDeleteAvatarProfileAtomic(
    userId: string,
    profileId: string
  ): Promise<{
    profile: AiAvatarProfile;
    safeToDeleteMediaFileIds: string[];
    retainedMediaFileIds: string[];
  }> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to delete avatar profile.');
    }
    const existing = await this.getAvatarProfileAuthoritative(profileId);
    if (!existing) {
      throw new Error('AVATAR_PROFILE_NOT_FOUND');
    }
    if (existing.userId !== userId) {
      throw new Error('FORBIDDEN_AVATAR_ACCESS');
    }
    if (existing.status === 'deleted') {
      return { profile: existing, safeToDeleteMediaFileIds: [], retainedMediaFileIds: [] };
    }

    const nowIso = new Date().toISOString();
    const deletedProfile: AiAvatarProfile = {
      ...existing,
      status: 'deleted',
      deletedAt: nowIso,
      updatedAt: nowIso
    };

    const fsDb = this.firestoreDb;
    if (fsDb) {
      const payload = JSON.parse(JSON.stringify(deletedProfile));
      assertValidFirestoreEntity(payload);
      await fsDb.collection('avatar_profiles').doc(profileId).set(payload, { merge: true });
    }
    if (!this.db.avatarProfiles) this.db.avatarProfiles = {};
    this.db.avatarProfiles[profileId] = deletedProfile;
    this.save();

    const candidateFiles = [
      existing.photoFileId,
      existing.preparedAvatarPhotoFileId,
      existing.voiceSampleFileId
    ].filter((fid): fid is string => Boolean(fid && fid.trim()));
    const safeToDeleteMediaFileIds: string[] = [];
    const retainedMediaFileIds: string[] = [];

    // Check authoritative Firestore generations if connected so active/past generations never lose referenced media
    let allGens = this.db.generations || [];
    if (fsDb) {
      try {
        const genSnap = await fsDb.collection('generations').where('userId', '==', userId).get();
        const remoteGens: Generation[] = [];
        if (genSnap && !genSnap.empty) {
          genSnap.forEach((doc: any) => remoteGens.push(doc.data() as Generation));
        }
        if (remoteGens.length > 0) allGens = remoteGens;
      } catch {}
    }

    for (const fid of candidateFiles) {
      const usedInGen = allGens.some(
        (g) =>
          (g.avatarProfileId === profileId &&
            (g.status === 'processing' || g.status === 'submission_unknown' || g.status === 'preparing' || g.status === 'uploading' || g.status === 'finalizing' || g.status === 'completed')) ||
          (g.inputMediaUrl && g.inputMediaUrl.includes(fid)) ||
          (Array.isArray(g.inputMediaFileIds) && g.inputMediaFileIds.some((id) => id === fid || id.includes(fid)))
      );
      const usedElsewhere = this.isMediaFileReferencedByGenerationsOrProfiles(fid, profileId);
      if (usedInGen || usedElsewhere) {
        retainedMediaFileIds.push(fid);
      } else {
        safeToDeleteMediaFileIds.push(fid);
      }
    }

    return {
      profile: deletedProfile,
      safeToDeleteMediaFileIds,
      retainedMediaFileIds
    };
  }

  public async recordOrReuseAudioRightsConsent(params: {
    userId: string;
    jobSessionId: string;
    audioFileId: string;
    audioSha256: string;
    policyVersion: string;
    disclosureText: string;
  }): Promise<{ record: AiAvatarAudioRightsConsent; reused: boolean }> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError('Authoritative Firestore database is unavailable to record audio rights consent.');
    }
    const key = `${params.userId}__${params.jobSessionId}__${params.audioFileId}`;
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const existingSnap = await fsDb.collection('avatar_audio_rights').doc(key).get();
      if (existingSnap.exists) {
        const existing = existingSnap.data() as AiAvatarAudioRightsConsent;
        if (existing && existing.audioSha256 === params.audioSha256 && existing.accepted) {
          if (!this.db.avatarAudioRights) this.db.avatarAudioRights = {};
          this.db.avatarAudioRights[key] = existing;
          return { record: existing, reused: true };
        }
      }
    } else if (this.db.avatarAudioRights?.[key]) {
      const existing = this.db.avatarAudioRights[key];
      if (existing.audioSha256 === params.audioSha256 && existing.accepted) {
        return { record: existing, reused: true };
      }
    }

    const nowIso = new Date().toISOString();
    const record: AiAvatarAudioRightsConsent = {
      id: key,
      userId: params.userId,
      jobSessionId: params.jobSessionId,
      audioFileId: params.audioFileId,
      audioSha256: params.audioSha256,
      policyVersion: params.policyVersion,
      accepted: true,
      acceptedAt: nowIso,
      auditRef: `audit_audio_${crypto.randomBytes(6).toString('hex')}`,
      disclosureText: params.disclosureText
    };

    if (fsDb) {
      const payload = JSON.parse(JSON.stringify(record));
      assertValidFirestoreEntity(payload);
      await fsDb.collection('avatar_audio_rights').doc(key).set(payload);
    }
    if (!this.db.avatarAudioRights) this.db.avatarAudioRights = {};
    this.db.avatarAudioRights[key] = record;
    this.save();
    return { record, reused: false };
  }

  public async getAudioRightsConsentAuthoritative(params: {
    userId: string;
    jobSessionId: string;
    audioFileId: string;
  }): Promise<AiAvatarAudioRightsConsent | null> {
    if (!params.userId || !params.jobSessionId || !params.audioFileId) return null;
    const key = `${params.userId}__${params.jobSessionId}__${params.audioFileId}`;
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const doc = await fsDb.collection('avatar_audio_rights').doc(key).get();
      if (doc.exists) {
        const data = doc.data() as AiAvatarAudioRightsConsent;
        if (!this.db.avatarAudioRights) this.db.avatarAudioRights = {};
        this.db.avatarAudioRights[key] = data;
        return data;
      }
    }
    return this.db.avatarAudioRights?.[key] || null;
  }

  /* =========================================================================
     ATOMIC AVATAR IDEMPOTENCY COORDINATOR
     Collection: avatar_idempotency_locks/{sha256(userId + ':' + idempotencyKey)}
     - Only 1 Leader per user + idempotencyKey
     - Followers wait / receive same existing Generation
     - Safe stale-lease takeover ONLY pre-binding; NEVER resubmits SUBMISSION_UNKNOWN
     - Production without authoritative Firestore fails closed (AuthoritativeDatabaseError)
  ========================================================================= */

  public static computeAvatarIdempotencyLockId(userId: string, idempotencyKey: string): string {
    return crypto.createHash('sha256').update(`${userId}:${idempotencyKey.trim()}`).digest('hex');
  }

  private async withLocalAvatarIdemMutex<T>(lockId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.avatarIdemMutexes.get(lockId) || Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this.avatarIdemMutexes.set(lockId, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.avatarIdemMutexes.get(lockId) === chained) {
        this.avatarIdemMutexes.delete(lockId);
      }
    }
  }

  private evaluateGenerationReuseForIdempotency(existingGen: Generation):
    | { action: 'RETURN_EXISTING'; generation: Generation }
    | { action: 'BLOCK_REFUND_PENDING'; generation: Generation }
    | { action: 'ALLOW_RETRY' } {
    if (existingGen.submissionState === 'SUBMISSION_UNKNOWN' || existingGen.status === 'submission_unknown') {
      return { action: 'RETURN_EXISTING', generation: existingGen };
    }
    if (existingGen.status !== 'failed') {
      return { action: 'RETURN_EXISTING', generation: existingGen };
    }
    if (existingGen.creditCost > 0 && existingGen.refundStatus !== 'refunded') {
      return { action: 'BLOCK_REFUND_PENDING', generation: existingGen };
    }
    return { action: 'ALLOW_RETRY' };
  }

  /* =========================================================================
     WINDOW 1 — ATTEMPT-SCOPED, FENCED AVATAR COORDINATOR (design v2)
     One lock document per (userId, idempotencyKey). Every leader-side mutation is ONE transaction that
     asserts (lockToken, leaderEpoch, attempt, expected predecessor phase). A fenced-out leader never
     refunds, never writes a Generation, never binds, never dispatches.
  ========================================================================= */

  /** Current time, shifted by the isolated-test clock offset (no effect outside isolated tests). */
  public static nowMs(): number {
    return Date.now() + (isIsolatedTestEnv ? avatarTestClockOffsetMs : 0);
  }

  public static computePlannedGenerationId(lockId: string, attempt: number): string {
    return `gen_av_${crypto.createHash('sha256').update(lockId).digest('hex').slice(0, 16)}_a${attempt}`;
  }

  public static isAvatarAttemptGenerationId(id: string | undefined | null): boolean {
    return typeof id === 'string' && /^gen_av_[0-9a-f]{16}_a\d+$/.test(id);
  }

  private static isFenceOk(
    lock: AiAvatarIdempotencyLock | null,
    f: { lockToken: string; leaderEpoch: number; attempt: number }
  ): lock is AiAvatarIdempotencyLock {
    return Boolean(
      lock && lock.lockToken === f.lockToken && lock.leaderEpoch === f.leaderEpoch && lock.attempt === f.attempt
    );
  }

  private static cleanForFirestore<T>(obj: T): T {
    const payload = JSON.parse(JSON.stringify(obj));
    assertValidFirestoreEntity(payload);
    return payload;
  }

  /**
   * Generic single-transaction helper. Reads the lock and its Generation, runs a pure decision function and
   * applies the writes it returns (lock, create-if-absent Generation, Generation patch) atomically.
   * Firestore: runTransaction. Local development / isolated tests: per-lock mutex.
   */
  private async avatarAttemptTxn<T>(
    lockId: string,
    opts: {
      genId?: string;
      legacy?: { userId: string; key: string };
      beforeWrite?: () => void | Promise<void>;
    },
    fn: (c: { lock: AiAvatarIdempotencyLock | null; gen: Generation | null; nowMs: number }) => {
      result: T;
      lock?: AiAvatarIdempotencyLock;
      createGen?: Generation;
      patchGen?: Partial<Generation>;
    }
  ): Promise<T> {
    if (this.isStrictAuthoritativeUnavailable()) {
      throw new AuthoritativeDatabaseError(
        'Authoritative Firestore database is unavailable to coordinate atomic generation idempotency.'
      );
    }
    const applyMemoryGen = (gen: Generation) => {
      const idx = this.db.generations.findIndex((g) => g.id === gen.id);
      if (idx >= 0) this.db.generations[idx] = gen;
      else {
        this.db.generations.unshift(gen);
        if (this.db.users[gen.userId]) {
          this.db.users[gen.userId].generationCount = (this.db.users[gen.userId].generationCount || 0) + 1;
        }
      }
    };
    const mergePatch = (gen: Generation, patch: Partial<Generation>): Generation => {
      const merged: any = { ...gen, ...patch };
      for (const k of Object.keys(merged)) if (merged[k] === undefined) delete merged[k];
      return merged as Generation;
    };

    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      return await fsDb.runTransaction(async (t: any) => {
        const nowMs = ProductionDatabase.nowMs();
        const lockRef = fsDb.collection('avatar_idempotency_locks').doc(lockId);
        const lockSnap = await t.get(lockRef);
        const lock = lockSnap.exists ? (lockSnap.data() as AiAvatarIdempotencyLock) : null;
        const gid = opts.genId ?? lock?.plannedGenerationId ?? lock?.generationId;
        let gen: Generation | null = null;
        if (gid) {
          const gSnap = await t.get(fsDb.collection('generations').doc(gid));
          if (gSnap.exists) gen = gSnap.data() as Generation;
        }
        if (!gen && opts.legacy && !lock?.plannedGenerationId) {
          const q = await t.get(
            fsDb
              .collection('generations')
              .where('userId', '==', opts.legacy.userId)
              .where('idempotencyKey', '==', opts.legacy.key)
              .limit(1)
          );
          if (q && !q.empty && q.docs?.[0]) gen = q.docs[0].data() as Generation;
        }
        const d = fn({ lock, gen, nowMs });
        if (opts.beforeWrite) await opts.beforeWrite();
        let finalGen = gen;
        if (d.createGen && !gen) {
          finalGen = d.createGen;
          t.set(fsDb.collection('generations').doc(finalGen.id), ProductionDatabase.cleanForFirestore(finalGen));
          applyMemoryGen(finalGen);
        }
        if (d.patchGen && finalGen) {
          finalGen = mergePatch(finalGen, d.patchGen);
          t.set(fsDb.collection('generations').doc(finalGen.id), ProductionDatabase.cleanForFirestore(finalGen));
          applyMemoryGen(finalGen);
        }
        if (d.lock) {
          t.set(lockRef, ProductionDatabase.cleanForFirestore(d.lock));
          if (!this.db.avatarIdempotencyLocks) this.db.avatarIdempotencyLocks = {};
          this.db.avatarIdempotencyLocks[lockId] = d.lock;
        }
        return d.result;
      });
    }

    return await this.withLocalAvatarIdemMutex(lockId, async () => {
      const nowMs = ProductionDatabase.nowMs();
      if (!this.db.avatarIdempotencyLocks) this.db.avatarIdempotencyLocks = {};
      const lock = this.db.avatarIdempotencyLocks[lockId] || null;
      const gid = opts.genId ?? lock?.plannedGenerationId ?? lock?.generationId;
      let gen: Generation | null = gid ? this.db.generations.find((g) => g.id === gid) || null : null;
      if (!gen && opts.legacy && !lock?.plannedGenerationId) {
        gen =
          this.db.generations.find(
            (g) => g.userId === opts.legacy!.userId && g.idempotencyKey === opts.legacy!.key
          ) || null;
      }
      const d = fn({ lock, gen, nowMs });
      if (opts.beforeWrite) await opts.beforeWrite();
      let finalGen = gen;
      if (d.createGen && !gen) {
        finalGen = d.createGen;
        applyMemoryGen(finalGen);
      }
      if (d.patchGen && finalGen) {
        finalGen = mergePatch(finalGen, d.patchGen);
        applyMemoryGen(finalGen);
      }
      if (d.lock) this.db.avatarIdempotencyLocks[lockId] = d.lock;
      if (d.createGen || d.patchGen || d.lock) this.save();
      return d.result;
    });
  }

  public async claimOrJoinAvatarIdempotency(params: {
    userId: string;
    idempotencyKey: string;
    leaseMs?: number;
  }): Promise<
    | {
        outcome: 'LEADER';
        lockId: string;
        lockToken: string;
        leaseExpiresAt: string;
        staleTakeover?: boolean;
        attempt: number;
        leaderEpoch: number;
        plannedGenerationId: string;
        phase: AiAvatarAttemptPhase;
        leaseStartedAt: string;
      }
    | { outcome: 'EXISTING'; lockId: string; generation: Generation }
    | { outcome: 'IN_PROGRESS'; lockId: string; lockToken: string; leaseExpiresAt: string }
    | { outcome: 'RETRY_BLOCKED_REFUND_PENDING'; lockId: string; generation: Generation }
    | { outcome: 'REFUND_RECOVERY'; lockId: string; generationId: string }
  > {
    const cleanKey = (params.idempotencyKey || '').trim();
    const userId = (params.userId || '').trim();
    if (!userId || !cleanKey) {
      throw new Error('INVALID_IDEMPOTENCY_PARAMS');
    }
    const lockId = ProductionDatabase.computeAvatarIdempotencyLockId(userId, cleanKey);
    const leaseMs = isIsolatedTestEnv
      ? Math.max(50, params.leaseMs ?? 90_000)
      : Math.max(5_000, params.leaseMs ?? 90_000);
    const skewMs = getAvatarLeaseSkewMs();

    return await this.avatarAttemptTxn<any>(lockId, { legacy: { userId, key: cleanKey } }, ({ lock, gen, nowMs }) => {
      const nowIso = new Date(nowMs).toISOString();

      // A pending refund is completed (idempotently) by whoever sees it first; no new work starts meanwhile.
      if (lock?.phase === 'REFUND_INTENT' && lock.plannedGenerationId) {
        return { result: { outcome: 'REFUND_RECOVERY' as const, lockId, generationId: lock.plannedGenerationId } };
      }

      let retryAfterRefund = lock?.phase === 'FAILED_REFUNDED';
      // An abandoned pre-dispatch attempt (bound, never authorized, lease expired) is RESUMED by a fenced takeover.
      const resumableBound =
        Boolean(lock && gen) &&
        lock!.phase === 'GENERATION_BOUND' &&
        lock!.dispatchEpoch === undefined &&
        gen!.status === 'processing' &&
        gen!.submissionState === 'RESERVED_NOT_DISPATCHED' &&
        Number.isFinite(Date.parse(lock!.leaseExpiresAt)) &&
        Date.parse(lock!.leaseExpiresAt) + skewMs <= nowMs;
      if (gen && !resumableBound) {
        const genEval = this.evaluateGenerationReuseForIdempotency(gen);
        if (genEval.action === 'RETURN_EXISTING') {
          const needsLegacyBackfill =
            !lock?.plannedGenerationId && (!lock || lock.state !== 'BOUND' || lock.generationId !== gen.id);
          if (needsLegacyBackfill) {
            const boundLock: AiAvatarIdempotencyLock = {
              id: lockId,
              userId,
              idempotencyKey: cleanKey,
              state: 'BOUND',
              lockToken: lock?.lockToken || `backfill_${crypto.randomBytes(8).toString('hex')}`,
              generationId: gen.id,
              leaseExpiresAt: nowIso,
              createdAt: lock?.createdAt || nowIso,
              updatedAt: nowIso
            };
            return { result: { outcome: 'EXISTING' as const, lockId, generation: gen }, lock: boundLock };
          }
          return { result: { outcome: 'EXISTING' as const, lockId, generation: gen } };
        }
        if (genEval.action === 'BLOCK_REFUND_PENDING') {
          return { result: { outcome: 'RETRY_BLOCKED_REFUND_PENDING' as const, lockId, generation: gen } };
        }
        retryAfterRefund = true; // previous attempt is failed AND refunded -> next attempt
      }

      // Fail closed if an attempt claims to be past reservation but its Generation is missing.
      if (
        lock &&
        !gen &&
        (lock.phase === 'GENERATION_BOUND' ||
          lock.phase === 'DISPATCH_AUTHORIZED' ||
          lock.phase === 'SUBMITTED' ||
          lock.phase === 'SUBMISSION_UNKNOWN')
      ) {
        throw new AuthoritativeDatabaseError(
          `Avatar attempt state is inconsistent (phase ${lock.phase} without a Generation). Failing closed.`
        );
      }

      const leaseActive =
        lock?.state === 'IN_PROGRESS' &&
        Number.isFinite(Date.parse(lock.leaseExpiresAt)) &&
        Date.parse(lock.leaseExpiresAt) + skewMs > nowMs;
      if (leaseActive && lock && !retryAfterRefund) {
        return {
          result: {
            outcome: 'IN_PROGRESS' as const,
            lockId,
            lockToken: lock.lockToken,
            leaseExpiresAt: lock.leaseExpiresAt
          }
        };
      }

      const prevAttempt = lock ? (lock.attempt ?? 1) : 0;
      const attempt = !lock ? 1 : retryAfterRefund ? prevAttempt + 1 : prevAttempt;
      const sameAttemptTakeover = Boolean(lock) && !retryAfterRefund;
      const staleTakeover = sameAttemptTakeover && lock?.state === 'IN_PROGRESS';
      const keptPhase: AiAvatarAttemptPhase =
        sameAttemptTakeover &&
        (lock?.phase === 'RESERVED' || lock?.phase === 'CLAIMED' || lock?.phase === 'GENERATION_BOUND')
          ? lock.phase
          : 'CLAIMED';
      const lockToken = `avlock_${crypto.randomBytes(12).toString('hex')}`;
      const leaseExpiresAt = new Date(nowMs + leaseMs).toISOString();
      const plannedGenerationId = ProductionDatabase.computePlannedGenerationId(lockId, attempt);
      const leaderEpoch = (lock?.leaderEpoch ?? 0) + 1;
      const nextLock: AiAvatarIdempotencyLock = {
        id: lockId,
        userId,
        idempotencyKey: cleanKey,
        state: 'IN_PROGRESS',
        lockToken,
        leaseExpiresAt,
        createdAt: lock?.createdAt || nowIso,
        updatedAt: nowIso,
        attempt,
        plannedGenerationId,
        leaderEpoch,
        phase: keptPhase,
        // Same-attempt takeover keeps the ORIGINAL start so the 300s total renewal bound can never be restarted.
        leaseStartedAt: sameAttemptTakeover && lock?.leaseStartedAt ? lock.leaseStartedAt : nowIso,
        ...(sameAttemptTakeover && lock?.reservedCredits ? { reservedCredits: lock.reservedCredits } : {}),
        ...(sameAttemptTakeover && lock?.generationBoundAt ? { generationBoundAt: lock.generationBoundAt } : {}),
        ...(sameAttemptTakeover && lock?.generationId ? { generationId: lock.generationId } : {})
      };
      return {
        result: {
          outcome: 'LEADER' as const,
          lockId,
          lockToken,
          leaseExpiresAt,
          attempt,
          leaderEpoch,
          plannedGenerationId,
          phase: keptPhase,
          leaseStartedAt: nextLock.leaseStartedAt!,
          ...(staleTakeover ? { staleTakeover: true } : {})
        },
        lock: nextLock
      };
    });
  }

  /** T2d: reservation verified -> RESERVED (fenced). */
  public async markAvatarAttemptReserved(
    f: { lockId: string; lockToken: string; leaderEpoch: number; attempt: number },
    reservedCredits: number
  ): Promise<{ ok: boolean; reason?: string }> {
    return await this.avatarAttemptTxn<any>(f.lockId, {}, ({ lock, nowMs }) => {
      if (!ProductionDatabase.isFenceOk(lock, f)) return { result: { ok: false, reason: 'FENCED_OUT' } };
      if (lock.phase === 'RESERVED' || lock.phase === 'GENERATION_BOUND') return { result: { ok: true } };
      if (lock.phase !== 'CLAIMED') return { result: { ok: false, reason: `BAD_PHASE_${lock.phase}` } };
      return {
        result: { ok: true },
        lock: {
          ...lock,
          phase: 'RESERVED',
          reservedCredits,
          updatedAt: new Date(nowMs).toISOString()
        }
      };
    });
  }

  /** T3: create the Generation (create-if-absent) AND bind it, in ONE transaction (fenced). */
  public async createAvatarAttemptGenerationAndBind(
    f: { lockId: string; lockToken: string; leaderEpoch: number; attempt: number },
    generation: Generation,
    hooks?: { beforeWrite?: () => void | Promise<void> }
  ): Promise<{ ok: boolean; reason?: string; generation?: Generation | null }> {
    return await this.avatarAttemptTxn<any>(
      f.lockId,
      { genId: generation.id, beforeWrite: hooks?.beforeWrite },
      ({ lock, gen, nowMs }) => {
        if (!ProductionDatabase.isFenceOk(lock, f)) {
          return { result: { ok: false, reason: 'FENCED_OUT', generation: gen } };
        }
        if (generation.id !== lock.plannedGenerationId) {
          return { result: { ok: false, reason: 'GENERATION_ID_MISMATCH', generation: gen } };
        }
        if (lock.phase === 'GENERATION_BOUND' && gen) {
          return {
            result: { ok: true, generation: gen },
            lock: { ...lock, state: 'BOUND', generationId: gen.id, updatedAt: new Date(nowMs).toISOString() }
          };
        }
        if (lock.phase !== 'RESERVED') {
          return { result: { ok: false, reason: `BAD_PHASE_${lock.phase}`, generation: gen } };
        }
        const nowIso = new Date(nowMs).toISOString();
        const toCreate: Generation = {
          ...generation,
          submissionState: 'RESERVED_NOT_DISPATCHED',
          idempotencyAttempt: lock.attempt
        };
        return {
          result: { ok: true, generation: gen || toCreate },
          createGen: toCreate,
          lock: {
            ...lock,
            state: 'BOUND',
            phase: 'GENERATION_BOUND',
            generationId: generation.id,
            generationBoundAt: nowIso,
            updatedAt: nowIso
          }
        };
      }
    );
  }

  /** O2: fenced, bounded lease renewal. */
  public async renewAvatarLease(
    f: { lockId: string; lockToken: string; leaderEpoch: number; attempt: number },
    leaseMs: number
  ): Promise<{ renewed: boolean; reason?: string; leaseExpiresAt?: string }> {
    return await this.avatarAttemptTxn<any>(f.lockId, {}, ({ lock, nowMs }) => {
      if (!ProductionDatabase.isFenceOk(lock, f)) return { result: { renewed: false, reason: 'FENCED_OUT' } };
      if (lock.phase !== 'CLAIMED' && lock.phase !== 'RESERVED' && lock.phase !== 'GENERATION_BOUND') {
        return { result: { renewed: false, reason: `NOT_RENEWABLE_${lock.phase}` } };
      }
      const startedMs = Date.parse(lock.leaseStartedAt || lock.createdAt);
      const hardEnd = startedMs + AVATAR_MAX_LEASE_TOTAL_MS;
      if (nowMs >= hardEnd) return { result: { renewed: false, reason: 'MAX_LEASE_REACHED' } };
      const leaseExpiresAt = new Date(Math.min(nowMs + leaseMs, hardEnd)).toISOString();
      return {
        result: { renewed: true, leaseExpiresAt },
        lock: { ...lock, leaseExpiresAt, updatedAt: new Date(nowMs).toISOString() }
      };
    });
  }

  /** T4: the ONLY transition that authorizes a provider POST (single assignment, fenced, lease-valid). */
  public async authorizeAvatarDispatch(
    f: { lockId: string; lockToken: string; leaderEpoch: number; attempt: number },
    instanceId: string
  ): Promise<{ authorized: boolean; reason?: string; dispatchEpoch?: number; dispatchDeadlineAt?: string }> {
    const skewMs = getAvatarLeaseSkewMs();
    return await this.avatarAttemptTxn<any>(f.lockId, {}, ({ lock, nowMs }) => {
      if (!ProductionDatabase.isFenceOk(lock, f)) return { result: { authorized: false, reason: 'FENCED_OUT' } };
      if (lock.phase !== 'GENERATION_BOUND' || lock.dispatchEpoch !== undefined) {
        return { result: { authorized: false, reason: `BAD_PHASE_${lock.phase}` } };
      }
      if (!(nowMs < Date.parse(lock.leaseExpiresAt) - skewMs)) {
        return { result: { authorized: false, reason: 'LEASE_EXPIRED' } };
      }
      const nowIso = new Date(nowMs).toISOString();
      const dispatchDeadlineAt = new Date(nowMs + AVATAR_DISPATCH_DEADLINE_MS).toISOString();
      return {
        result: { authorized: true, dispatchEpoch: lock.leaderEpoch!, dispatchDeadlineAt },
        lock: {
          ...lock,
          phase: 'DISPATCH_AUTHORIZED',
          dispatchEpoch: lock.leaderEpoch,
          dispatchAuthorizedAt: nowIso,
          dispatchDeadlineAt,
          dispatchInstanceId: instanceId.slice(0, 80),
          updatedAt: nowIso
        },
        patchGen: { submissionState: 'DISPATCHING' }
      };
    });
  }

  /** Pre-send guard read: is this dispatch authorization still the live one? */
  public async verifyAvatarDispatchOwnership(p: {
    lockId: string;
    lockToken: string;
    attempt: number;
    dispatchEpoch: number;
  }): Promise<{ ok: boolean; reason?: string }> {
    return await this.avatarAttemptTxn<any>(p.lockId, {}, ({ lock }) => {
      if (
        lock &&
        lock.lockToken === p.lockToken &&
        lock.attempt === p.attempt &&
        lock.dispatchEpoch === p.dispatchEpoch &&
        lock.phase === 'DISPATCH_AUTHORIZED'
      ) {
        return { result: { ok: true } };
      }
      return { result: { ok: false, reason: lock ? `PHASE_${lock.phase}` : 'NO_LOCK' } };
    });
  }

  /**
   * T5: record the provider outcome. Fenced by (attempt, dispatchEpoch) - NOT by the leader token, because the
   * dispatch owner may legitimately finish after its lease expired. Rejected once the attempt is terminal.
   */
  public async recordAvatarDispatchOutcome(p: {
    lockId: string;
    attempt: number;
    dispatchEpoch: number;
    outcome: 'SUBMITTED' | 'SUBMISSION_UNKNOWN' | 'REFUND_INTENT';
    genPatch?: Partial<Generation>;
  }): Promise<{ accepted: boolean; orphan?: boolean; reason?: string }> {
    return await this.avatarAttemptTxn<any>(p.lockId, {}, ({ lock, gen, nowMs }) => {
      if (!lock || lock.attempt !== p.attempt || lock.dispatchEpoch !== p.dispatchEpoch) {
        return { result: { accepted: false, orphan: true, reason: 'FENCED_OUT' } };
      }
      const nowIso = new Date(nowMs).toISOString();
      const terminal =
        lock.phase === 'REFUND_INTENT' ||
        lock.phase === 'FAILED_REFUNDED' ||
        gen?.status === 'failed' ||
        gen?.lateDispatchGuard === true;
      if (terminal) return { result: { accepted: false, orphan: true, reason: 'ATTEMPT_TERMINAL' } };
      if (lock.phase === 'SUBMITTED') return { result: { accepted: false, reason: 'ALREADY_SUBMITTED' } };
      if (lock.phase !== 'DISPATCH_AUTHORIZED' && lock.phase !== 'SUBMISSION_UNKNOWN') {
        return { result: { accepted: false, reason: `BAD_PHASE_${lock.phase}` } };
      }
      if (p.outcome === 'REFUND_INTENT') {
        if (lock.phase !== 'DISPATCH_AUTHORIZED') return { result: { accepted: false, reason: `BAD_PHASE_${lock.phase}` } };
        return {
          result: { accepted: true },
          lock: {
            ...lock,
            phase: 'REFUND_INTENT',
            refundIntentAt: nowIso,
            refundIntentKind: 'PROVIDER_DEFINITIVE_FAILURE',
            updatedAt: nowIso
          }
        };
      }
      return {
        result: { accepted: true },
        lock: { ...lock, phase: p.outcome, updatedAt: nowIso },
        ...(p.genPatch ? { patchGen: p.genPatch } : {})
      };
    });
  }

  /**
   * Recovery (pollers): an AVATAR job stuck in DISPATCH_AUTHORIZED without a provider handle is AMBIGUOUS.
   * Freeze it as SUBMISSION_UNKNOWN. Never refunds, never resubmits.
   */
  public async markAvatarDispatchAmbiguous(p: {
    userId: string;
    idempotencyKey: string;
    minAgeMs: number;
    errorMessage: string;
  }): Promise<{ marked: boolean }> {
    const lockId = ProductionDatabase.computeAvatarIdempotencyLockId(p.userId, p.idempotencyKey);
    return await this.avatarAttemptTxn<any>(lockId, {}, ({ lock, gen, nowMs }) => {
      if (
        !lock ||
        lock.phase !== 'DISPATCH_AUTHORIZED' ||
        !gen ||
        gen.providerRequestId ||
        gen.providerStatusUrl ||
        gen.speechProviderRequestId ||
        gen.speechProviderStatusUrl ||
        nowMs < Date.parse(lock.dispatchAuthorizedAt || '') + p.minAgeMs
      ) {
        return { result: { marked: false } };
      }
      return {
        result: { marked: true },
        lock: { ...lock, phase: 'SUBMISSION_UNKNOWN', updatedAt: new Date(nowMs).toISOString() },
        patchGen: {
          status: 'submission_unknown',
          submissionState: 'SUBMISSION_UNKNOWN',
          providerStatus: 'submission_unknown',
          error: p.errorMessage
        }
      };
    });
  }

  /**
   * Mode B Stage 2 ambiguity guard: when Stage 1 speech succeeded and Stage 2 InfiniteTalk Fast POST
   * returns SUBMISSION_UNKNOWN, freeze the attempt lock in SUBMISSION_UNKNOWN without auto-refund or retry.
   */
  public async markAvatarStage2SubmissionUnknown(p: {
    lockId: string;
    errorMessage: string;
    genPatch?: Partial<Generation>;
  }): Promise<{ marked: boolean }> {
    return await this.avatarAttemptTxn<any>(p.lockId, {}, ({ lock, gen, nowMs }) => {
      if (
        !lock ||
        lock.phase !== 'SUBMITTED' ||
        !gen ||
        gen.speechStatus !== 'submitted' ||
        gen.providerRequestId ||
        gen.providerStatusUrl
      ) {
        return { result: { marked: false } };
      }
      const nowIso = new Date(nowMs).toISOString();
      return {
        result: { marked: true },
        lock: {
          ...lock,
          phase: 'SUBMISSION_UNKNOWN',
          dispatchAuthorizedAt: nowIso,
          updatedAt: nowIso
        },
        patchGen: {
          ...(p.genPatch || {}),
          status: 'submission_unknown',
          submissionState: 'SUBMISSION_UNKNOWN',
          providerStatus: 'submission_unknown',
          error: p.errorMessage
        }
      };
    });
  }

  /**
   * Atomic REFUND_INTENT transition. Allowed predecessors depend on `kind`:
   *  - PRE_DISPATCH_AUTO: CLAIMED/RESERVED/GENERATION_BOUND, dispatchEpoch unset. Either the current leader
   *    (fence) or the lazy sweeper (grace elapsed + lease expired; the sweeper bumps leaderEpoch + token in the
   *    same transaction, fencing every older leader).
   *  - PROVIDER_DEFINITIVE_FAILURE: SUBMITTED (or SUBMISSION_UNKNOWN only with providerTaskConfirmed).
   *  - ADMIN_RISK_ACCEPTED: DISPATCH_AUTHORIZED/SUBMISSION_UNKNOWN after quiet period + hold, with audit.
   * DISPATCH_AUTHORIZED and SUBMISSION_UNKNOWN are NEVER refunded by any automatic kind.
   */
  public async beginAvatarRefundIntent(p: {
    lockId: string;
    kind: AiAvatarRefundIntentKind;
    fence?: { lockToken: string; leaderEpoch: number; attempt: number };
    sweep?: { graceMs: number };
    expectedAttempt?: number;
    providerTaskConfirmed?: boolean;
    adminAudit?: AiAvatarAdminRiskRefundAudit;
    holdMs?: number;
  }): Promise<{ outcome: 'INTENT' | 'DENIED'; reason?: string; alreadyPending?: boolean; lock?: AiAvatarIdempotencyLock }> {
    const skewMs = getAvatarLeaseSkewMs();
    return await this.avatarAttemptTxn<any>(p.lockId, {}, ({ lock, nowMs }) => {
      if (!lock) return { result: { outcome: 'DENIED' as const, reason: 'NO_LOCK' } };
      if (p.expectedAttempt !== undefined && lock.attempt !== p.expectedAttempt) {
        return { result: { outcome: 'DENIED' as const, reason: 'ATTEMPT_MISMATCH' } };
      }
      if (lock.phase === 'FAILED_REFUNDED') return { result: { outcome: 'DENIED' as const, reason: 'ALREADY_REFUNDED' } };
      if (lock.phase === 'REFUND_INTENT') {
        return { result: { outcome: 'INTENT' as const, alreadyPending: true, lock } };
      }
      const nowIso = new Date(nowMs).toISOString();
      const intentBase: AiAvatarIdempotencyLock = {
        ...lock,
        phase: 'REFUND_INTENT',
        refundIntentAt: nowIso,
        refundIntentKind: p.kind,
        updatedAt: nowIso
      };

      if (p.kind === 'PRE_DISPATCH_AUTO') {
        const pre = lock.phase === 'CLAIMED' || lock.phase === 'RESERVED' || lock.phase === 'GENERATION_BOUND';
        if (!pre || lock.dispatchEpoch !== undefined) {
          return { result: { outcome: 'DENIED' as const, reason: `NOT_PRE_DISPATCH_${lock.phase}` } };
        }
        if (p.fence) {
          if (!ProductionDatabase.isFenceOk(lock, p.fence)) {
            return { result: { outcome: 'DENIED' as const, reason: 'FENCED_OUT' } };
          }
          return { result: { outcome: 'INTENT' as const, lock: intentBase }, lock: intentBase };
        }
        if (!p.sweep) return { result: { outcome: 'DENIED' as const, reason: 'NO_AUTHORITY' } };
        const startedMs = Math.max(
          Date.parse(lock.leaseStartedAt || lock.createdAt) || 0,
          Date.parse(lock.generationBoundAt || '') || 0
        );
        if (nowMs < startedMs + p.sweep.graceMs) {
          return { result: { outcome: 'DENIED' as const, reason: 'GRACE_NOT_ELAPSED' } };
        }
        if (!(Date.parse(lock.leaseExpiresAt) + skewMs < nowMs)) {
          return { result: { outcome: 'DENIED' as const, reason: 'LEASE_STILL_ACTIVE' } };
        }
        const sweepLock: AiAvatarIdempotencyLock = {
          ...intentBase,
          lockToken: `avlock_sweep_${crypto.randomBytes(8).toString('hex')}`,
          leaderEpoch: (lock.leaderEpoch ?? 0) + 1
        };
        return { result: { outcome: 'INTENT' as const, lock: sweepLock }, lock: sweepLock };
      }

      if (p.kind === 'PROVIDER_DEFINITIVE_FAILURE') {
        const ok = lock.phase === 'SUBMITTED' || (lock.phase === 'SUBMISSION_UNKNOWN' && p.providerTaskConfirmed === true);
        if (!ok) return { result: { outcome: 'DENIED' as const, reason: `NOT_PROVIDER_CONFIRMED_${lock.phase}` } };
        return { result: { outcome: 'INTENT' as const, lock: intentBase }, lock: intentBase };
      }

      // ADMIN_RISK_ACCEPTED
      if (lock.phase !== 'DISPATCH_AUTHORIZED' && lock.phase !== 'SUBMISSION_UNKNOWN') {
        return { result: { outcome: 'DENIED' as const, reason: `NOT_AMBIGUOUS_${lock.phase}` } };
      }
      if (!p.adminAudit || p.adminAudit.riskAcceptedLateProviderTask !== true) {
        return { result: { outcome: 'DENIED' as const, reason: 'RISK_ACCEPTANCE_REQUIRED' } };
      }
      const quietUntilMs = computeAvatarDispatchQuietUntilMs(lock);
      const holdMs = Math.max(p.holdMs ?? AVATAR_AMBIGUOUS_HOLD_MIN_MS, AVATAR_AMBIGUOUS_HOLD_MIN_MS);
      if (!Number.isFinite(quietUntilMs) || nowMs < quietUntilMs + holdMs) {
        return { result: { outcome: 'DENIED' as const, reason: 'HOLD_PERIOD_NOT_ELAPSED' } };
      }
      // The audit and the late-result guard are written in the SAME transaction as the intent, so a crash can
      // never leave an Admin refund recoverable as a generic refund.
      const adminIntent: AiAvatarIdempotencyLock = {
        ...intentBase,
        adminRiskAudit: JSON.parse(JSON.stringify(p.adminAudit)),
        lateDispatchGuard: true
      };
      return {
        result: { outcome: 'INTENT' as const, lock: adminIntent },
        lock: adminIntent,
        patchGen: { lateDispatchGuard: true, adminRiskRefund: adminIntent.adminRiskAudit }
      };
    });
  }

  /** Final refund bookkeeping: REFUND_INTENT -> FAILED_REFUNDED (+ Generation failed/refunded). */
  public async finalizeAvatarAttemptRefund(p: {
    lockId: string;
    attempt: number;
    genPatch: Partial<Generation>;
  }): Promise<{ ok: boolean; reason?: string }> {
    return await this.avatarAttemptTxn<any>(p.lockId, {}, ({ lock, gen, nowMs }) => {
      if (!lock || lock.attempt !== p.attempt) return { result: { ok: false, reason: 'ATTEMPT_MISMATCH' } };
      if (lock.phase === 'FAILED_REFUNDED') return { result: { ok: true } };
      if (lock.phase !== 'REFUND_INTENT') return { result: { ok: false, reason: `BAD_PHASE_${lock.phase}` } };
      const nowIso = new Date(nowMs).toISOString();
      return {
        result: { ok: true },
        lock: { ...lock, phase: 'FAILED_REFUNDED', refundedAt: nowIso, updatedAt: nowIso },
        ...(gen ? { patchGen: p.genPatch } : {})
      };
    });
  }

  public async getAvatarLockById(lockId: string): Promise<AiAvatarIdempotencyLock | null> {
    return await this.avatarAttemptTxn(lockId, {}, ({ lock }) => ({ result: lock }));
  }

  /** READ-ONLY. All wallet transactions for an exact reference, classified. */
  public async getReservationByReference(
    userId: string,
    ref: string
  ): Promise<{
    reservation: CreditTransaction | null;
    duplicateReservations: number;
    refunds: CreditTransaction[];
    unrelated: CreditTransaction[];
  }> {
    let txs: CreditTransaction[] = [];
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const snap = await fsDb.collection('transactions').where('referenceId', '==', ref).get();
      snap.forEach((d: any) => txs.push(d.data() as CreditTransaction));
    } else {
      txs = (this.db.transactions || []).filter((t) => t.referenceId === ref);
    }
    const reservations = txs.filter(
      (t) => t.userId === userId && t.type === 'generation' && t.referenceId === ref && t.amount < 0
    );
    const refunds = txs.filter((t) => t.userId === userId && t.type === 'refund' && t.referenceId === ref);
    const unrelated = txs.filter((t) => !reservations.includes(t) && !refunds.includes(t));
    return {
      reservation: reservations[0] || null,
      duplicateReservations: Math.max(0, reservations.length - 1),
      refunds,
      unrelated
    };
  }

  /** READ-ONLY. A user's avatar locks that are still pre-dispatch (for the lazy sweeper). */
  public async listUserAvatarPreDispatchLocks(userId: string): Promise<AiAvatarIdempotencyLock[]> {
    let locks: AiAvatarIdempotencyLock[] = [];
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const snap = await fsDb.collection('avatar_idempotency_locks').where('userId', '==', userId).get();
      snap.forEach((d: any) => locks.push(d.data() as AiAvatarIdempotencyLock));
    } else {
      locks = Object.values(this.db.avatarIdempotencyLocks || {}).filter((l) => l.userId === userId);
    }
    return locks.filter(
      (l) =>
        (l.phase === 'CLAIMED' || l.phase === 'RESERVED' || l.phase === 'GENERATION_BOUND' || l.phase === 'REFUND_INTENT') &&
        l.dispatchEpoch === undefined
    );
  }

  /**
   * READ-ONLY (O4). Avatar debits older than minAgeMs that have no matching Generation document.
   * Oldest-first, genuinely cursor-paginated and bounded: each call scans at most `maxPages` pages of `pageSize`
   * transactions using Firestore keyset pagination (`where createdAt >= since`, `orderBy createdAt`, `orderBy documentId`,
   * `startAfter(createdAt, docId)`, `limit(pageSize)`), so identical timestamps can neither hide nor repeat a document.
   * Returns `nextCursor` until the window is exhausted. No over-fetch window and no in-memory filtering of a limited result.
   */
  public async listAvatarDebitsWithoutGeneration(p: {
    sinceIso: string;
    minAgeMs: number;
    limit: number;
    cursor?: string;
    pageSize?: number;
    maxPages?: number;
  }): Promise<{
    items: Array<{ transaction: CreditTransaction; lockPhase?: string; attempt?: number }>;
    nextCursor: string | null;
    scanned: number;
    exhausted: boolean;
  }> {
    const limit = Math.max(1, Math.min(200, p.limit));
    const pageSize = Math.max(10, Math.min(500, p.pageSize ?? 200));
    const maxPages = Math.max(1, Math.min(20, p.maxPages ?? 10));
    const nowMs = ProductionDatabase.nowMs();
    let cur: { c: string; i: string } | null = null;
    if (p.cursor) {
      try {
        const d = JSON.parse(Buffer.from(p.cursor, 'base64url').toString('utf8'));
        if (typeof d?.c === 'string' && typeof d?.i === 'string') cur = { c: d.c, i: d.i };
      } catch {}
    }
    const fsDb = this.firestoreDb;
    // Genuine Firestore keyset pagination: deterministic order (createdAt, document ID) + startAfter(createdAt, docId).
    // No over-fetch and no in-memory re-filtering of a limited result: every page is exactly the next `pageSize`
    // documents after the cursor, so identical timestamps can never hide or repeat a document.
    const fetchPage = async (from: { c: string; i: string } | null): Promise<Array<{ tx: CreditTransaction; docId: string }>> => {
      if (fsDb) {
        let q = fsDb
          .collection('transactions')
          .where('createdAt', '>=', p.sinceIso)
          .orderBy('createdAt', 'asc')
          .orderBy(FieldPath.documentId(), 'asc');
        if (from) q = q.startAfter(from.c, from.i);
        const snap = await q.limit(pageSize).get();
        const out: Array<{ tx: CreditTransaction; docId: string }> = [];
        snap.forEach((d: any) => out.push({ tx: d.data() as CreditTransaction, docId: String(d.id) }));
        return out;
      }
      // Local-file fallback (no Firestore): same (createdAt, id) keyset order over the in-process array.
      const all = (this.db.transactions || [])
        .filter((t) => t.createdAt >= p.sinceIso)
        .map((t) => ({ tx: t, docId: String(t.id) }))
        .sort((a, b) =>
          a.tx.createdAt === b.tx.createdAt ? (a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0) : a.tx.createdAt < b.tx.createdAt ? -1 : 1
        );
      const after = from
        ? all.filter((r) => r.tx.createdAt > from.c || (r.tx.createdAt === from.c && r.docId > from.i))
        : all;
      return after.slice(0, pageSize);
    };

    const items: Array<{ transaction: CreditTransaction; lockPhase?: string; attempt?: number }> = [];
    const lockCache = new Map<string, AiAvatarIdempotencyLock[]>();
    let scanned = 0;
    let exhausted = false;
    let lastSeen: { c: string; i: string } | null = cur;
    let resumeAfter: { c: string; i: string } | null = cur;
    for (let page = 0; page < maxPages && items.length < limit; page++) {
      const rows = await fetchPage(lastSeen);
      if (rows.length === 0) {
        exhausted = true;
        break;
      }
      // N+1 fix: resolve every eligible generation of the page in ONE batched read (getAll, chunks of 100) and fetch each
      // user's locks at most once per call, instead of one generation read + one lock query per transaction.
      const isEligible = (tx: CreditTransaction): boolean =>
        tx.type === 'generation' &&
        tx.amount < 0 &&
        typeof tx.referenceId === 'string' &&
        tx.referenceId.startsWith('gen_av_') &&
        nowMs - Date.parse(tx.createdAt) >= p.minAgeMs;
      const existingGenIds = await this.findExistingGenerationIds(
        rows.filter((r) => isEligible(r.tx)).map((r) => r.tx.referenceId as string)
      );
      for (const { tx, docId } of rows) {
        scanned++;
        lastSeen = { c: tx.createdAt, i: docId };
        const eligible = isEligible(tx);
        if (eligible) {
          const gen = existingGenIds.has(tx.referenceId as string);
          if (!gen) {
            let userLocks = lockCache.get(tx.userId);
            if (!userLocks) {
              userLocks = await this.listAvatarLocksForUser(tx.userId);
              lockCache.set(tx.userId, userLocks);
            }
            const match = userLocks.find((l) => l.plannedGenerationId === tx.referenceId);
            items.push({ transaction: tx, lockPhase: match?.phase, attempt: match?.attempt });
          }
        }
        resumeAfter = lastSeen;
        if (items.length >= limit) break;
      }
      if (rows.length < pageSize) {
        exhausted = true;
        break;
      }
    }
    const nextCursor =
      !exhausted && resumeAfter ? Buffer.from(JSON.stringify(resumeAfter), 'utf8').toString('base64url') : null;
    return { items, nextCursor, scanned, exhausted };
  }

  /**
   * Which of these generation IDs exist? Batched Firestore reads (`getAll`, chunks of 100) instead of one `get()` per ID.
   * IDs not found remotely fall back to the exact same authoritative lookup as before (local cache / disk), so the
   * result is identical to calling getGenerationAuthoritative per ID. Read-only; does not mutate the local cache.
   */
  public async findExistingGenerationIds(ids: string[]): Promise<Set<string>> {
    const unique = Array.from(new Set(ids.filter((x) => typeof x === 'string' && x.length > 0)));
    const found = new Set<string>();
    if (unique.length === 0) return found;
    const fsDb: any = this.firestoreDb;
    let needFullLookup: string[] = unique; // no usable batch read -> exact legacy per-ID lookup
    const notFoundRemotely: string[] = [];
    if (fsDb && typeof fsDb.getAll === 'function') {
      needFullLookup = [];
      for (let i = 0; i < unique.length; i += 100) {
        const chunk = unique.slice(i, i + 100);
        try {
          const refs = chunk.map((id) => fsDb.collection('generations').doc(id));
          const snaps = await fsDb.getAll(...refs);
          snaps.forEach((snap: any, idx: number) => {
            if (snap?.exists) found.add(chunk[idx]);
            else notFoundRemotely.push(chunk[idx]);
          });
        } catch (err: any) {
          console.warn('[Firestore] findExistingGenerationIds batch note:', err?.message || err);
          needFullLookup.push(...chunk);
        }
      }
    }
    // Remote said "absent": only the local cache (and disk snapshot, when persisted) can still know it. No second remote read.
    for (const id of notFoundRemotely) {
      if (this.getGeneration(id)) found.add(id);
      else if (this.persistToDisk && (await this.getGenerationAuthoritative(id))) found.add(id);
    }
    for (const id of needFullLookup) {
      if (await this.getGenerationAuthoritative(id)) found.add(id);
    }
    return found;
  }

  private async listAvatarLocksForUser(userId: string): Promise<AiAvatarIdempotencyLock[]> {
    const fsDb = this.firestoreDb;
    if (fsDb) {
      const locks: AiAvatarIdempotencyLock[] = [];
      const snap = await fsDb.collection('avatar_idempotency_locks').where('userId', '==', userId).get();
      snap.forEach((d: any) => locks.push(d.data() as AiAvatarIdempotencyLock));
      return locks;
    }
    return Object.values(this.db.avatarIdempotencyLocks || {}).filter((l) => l.userId === userId);
  }

  public async verifyAvatarIdempotencyLockOwnership(
    lockId: string,
    lockToken: string
  ): Promise<{ owned: boolean; currentGeneration?: Generation | null }> {
    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      return await fsDb.runTransaction(async (t: any) => {
        const lockSnap = await t.get(fsDb.collection('avatar_idempotency_locks').doc(lockId));
        if (!lockSnap.exists) return { owned: false, currentGeneration: null };
        const lock = lockSnap.data() as AiAvatarIdempotencyLock;
        if (lock.state === 'IN_PROGRESS' && lock.lockToken === lockToken) {
          return { owned: true };
        }
        let currentGeneration: Generation | null = null;
        if (lock.generationId) {
          const genSnap = await t.get(fsDb.collection('generations').doc(lock.generationId));
          if (genSnap.exists) currentGeneration = genSnap.data() as Generation;
        }
        return { owned: false, currentGeneration };
      });
    }

    return await this.withLocalAvatarIdemMutex(lockId, async () => {
      const lock = this.db.avatarIdempotencyLocks?.[lockId];
      if (lock && lock.state === 'IN_PROGRESS' && lock.lockToken === lockToken) {
        return { owned: true };
      }
      const currentGeneration = lock?.generationId
        ? this.db.generations.find((g) => g.id === lock.generationId) || null
        : null;
      return { owned: false, currentGeneration };
    });
  }

  public async bindAvatarIdempotencyGeneration(params: {
    lockId: string;
    lockToken: string;
    generationId: string;
  }): Promise<{ bound: boolean; reason?: string; currentGeneration?: Generation | null }> {
    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      return await fsDb.runTransaction(async (t: any) => {
        const nowIso = new Date().toISOString();
        const lockRef = fsDb.collection('avatar_idempotency_locks').doc(params.lockId);
        const lockSnap = await t.get(lockRef);
        if (!lockSnap.exists) {
          return { bound: false, reason: 'LOCK_NOT_FOUND', currentGeneration: null };
        }
        const lock = lockSnap.data() as AiAvatarIdempotencyLock;
        if (lock.lockToken !== params.lockToken || lock.state !== 'IN_PROGRESS') {
          let currentGeneration: Generation | null = null;
          if (lock.generationId) {
            const genSnap = await t.get(fsDb.collection('generations').doc(lock.generationId));
            if (genSnap.exists) currentGeneration = genSnap.data() as Generation;
          }
          return { bound: false, reason: 'STALE_LOCK_PREEMPTED', currentGeneration };
        }

        const updatedLock: AiAvatarIdempotencyLock = {
          ...lock,
          state: 'BOUND',
          generationId: params.generationId,
          updatedAt: nowIso
        };
        const payload = JSON.parse(JSON.stringify(updatedLock));
        assertValidFirestoreEntity(payload);
        t.set(lockRef, payload);
        if (!this.db.avatarIdempotencyLocks) this.db.avatarIdempotencyLocks = {};
        this.db.avatarIdempotencyLocks[params.lockId] = updatedLock;
        return { bound: true };
      });
    }

    return await this.withLocalAvatarIdemMutex(params.lockId, async () => {
      const lock = this.db.avatarIdempotencyLocks?.[params.lockId];
      if (!lock || lock.lockToken !== params.lockToken || lock.state !== 'IN_PROGRESS') {
        const currentGeneration = lock?.generationId
          ? this.db.generations.find((g) => g.id === lock.generationId) || null
          : null;
        return { bound: false, reason: 'STALE_LOCK_PREEMPTED', currentGeneration };
      }
      const updatedLock: AiAvatarIdempotencyLock = {
        ...lock,
        state: 'BOUND',
        generationId: params.generationId,
        updatedAt: new Date().toISOString()
      };
      this.db.avatarIdempotencyLocks![params.lockId] = updatedLock;
      this.save();
      return { bound: true };
    });
  }

  public async getAvatarIdempotencyLockState(
    lockId: string
  ): Promise<{ lock: AiAvatarIdempotencyLock | null; generation: Generation | null }> {
    const fsDb = this.firestoreDb;
    let lock: AiAvatarIdempotencyLock | null = null;
    if (fsDb) {
      try {
        const doc = await fsDb.collection('avatar_idempotency_locks').doc(lockId).get();
        if (doc.exists) {
          lock = doc.data() as AiAvatarIdempotencyLock;
          if (!this.db.avatarIdempotencyLocks) this.db.avatarIdempotencyLocks = {};
          this.db.avatarIdempotencyLocks[lockId] = lock;
        }
      } catch {}
    } else {
      lock = this.db.avatarIdempotencyLocks?.[lockId] || null;
    }

    let generation: Generation | null = null;
    if (lock?.generationId) {
      generation = await this.getGenerationAuthoritative(lock.generationId);
    }
    return { lock, generation };
  }

  public async releaseAvatarIdempotencyOnPreSubmitFailure(params: {
    lockId: string;
    lockToken: string;
    httpStatus: number;
    code: string;
    error: string;
  }): Promise<void> {
    const fsDb = this.firestoreDb;
    if (fsDb && typeof fsDb.runTransaction === 'function') {
      await fsDb
        .runTransaction(async (t: any) => {
          const lockRef = fsDb.collection('avatar_idempotency_locks').doc(params.lockId);
          const lockSnap = await t.get(lockRef);
          if (!lockSnap.exists) return;
          const lock = lockSnap.data() as AiAvatarIdempotencyLock;
          // NEVER release a lock that already bound a Generation (including SUBMITTED or SUBMISSION_UNKNOWN)
          if (lock.lockToken !== params.lockToken || lock.state !== 'IN_PROGRESS' || Boolean(lock.generationId)) {
            return;
          }
          const released: AiAvatarIdempotencyLock = {
            ...lock,
            state: 'FAILED_RELEASED',
            leaseExpiresAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            failureHttpStatus: params.httpStatus,
            failureCode: params.code,
            lastError: params.error.slice(0, 400)
          };
          const payload = JSON.parse(JSON.stringify(released));
          assertValidFirestoreEntity(payload);
          t.set(lockRef, payload);
          if (!this.db.avatarIdempotencyLocks) this.db.avatarIdempotencyLocks = {};
          this.db.avatarIdempotencyLocks[params.lockId] = released;
        })
        .catch(() => {});
      return;
    }

    await this.withLocalAvatarIdemMutex(params.lockId, async () => {
      const lock = this.db.avatarIdempotencyLocks?.[params.lockId];
      if (!lock || lock.lockToken !== params.lockToken || lock.state !== 'IN_PROGRESS' || Boolean(lock.generationId)) {
        return;
      }
      const released: AiAvatarIdempotencyLock = {
        ...lock,
        state: 'FAILED_RELEASED',
        leaseExpiresAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        failureHttpStatus: params.httpStatus,
        failureCode: params.code,
        lastError: params.error.slice(0, 400)
      };
      this.db.avatarIdempotencyLocks![params.lockId] = released;
      this.save();
    });
  }
}

export const prodDb = new ProductionDatabase();

