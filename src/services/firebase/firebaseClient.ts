import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  setPersistence,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  browserSessionPersistence,
  signOut,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  EmailAuthProvider,
  linkWithCredential,
  linkWithPopup,
  reload,
  type Auth,
  User as FirebaseUser
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  doc,
  getDocFromServer,
  setLogLevel,
  disableNetwork,
  enableNetwork
} from 'firebase/firestore';
import {
  initializeAppCheck,
  getToken as getAppCheckToken,
  ReCaptchaEnterpriseProvider,
  type AppCheck
} from 'firebase/app-check';
import firebaseConfig from '../../../firebase-applet-config.json';

export const CANONICAL_FIREBASE_PROJECT_ID = 'ai-prime-studio';
export const CANONICAL_FIRESTORE_DATABASE_ID = '(default)';
export const APP_CHECK_HEADER_NAME = 'X-Firebase-AppCheck';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const configuredDbId = ((firebaseConfig as any).firestoreDatabaseId || '(default)').trim();

const projectLockError =
  firebaseConfig.projectId !== CANONICAL_FIREBASE_PROJECT_ID
    ? new Error(
        `CRITICAL_FIREBASE_LOCK: Expected project '${CANONICAL_FIREBASE_PROJECT_ID}' but got '${firebaseConfig.projectId}'.`
      )
    : null;

const databaseLockError =
  configuredDbId !== CANONICAL_FIRESTORE_DATABASE_ID
    ? new Error(
        `CRITICAL_FIRESTORE_LOCK: Expected default Firestore database '${CANONICAL_FIRESTORE_DATABASE_ID}' but got '${configuredDbId}'. Silent fallback to another database is blocked.`
      )
    : null;

export const firestoreClientLockError: Error | null = projectLockError || databaseLockError;

export const firestoreClientLockState = {
  blocked: Boolean(firestoreClientLockError),
  configStatus: (firestoreClientLockError ? 'CRITICAL_BLOCKED' : 'LOCKED_DEFAULT') as 'LOCKED_DEFAULT' | 'CRITICAL_BLOCKED',
  reason: firestoreClientLockError?.message || null,
  expectedProjectId: CANONICAL_FIREBASE_PROJECT_ID,
  expectedDatabaseId: CANONICAL_FIRESTORE_DATABASE_ID,
  configuredProjectId: firebaseConfig.projectId,
  configuredDatabaseId: configuredDbId
};

if (firestoreClientLockError) {
  // Surface fail-closed lock diagnostics via console.warn without crashing React UI or triggering boot error overlay
  console.warn(`[Firebase Client Guard] ${firestoreClientLockError.message}`);
}

export function assertCanonicalFirestoreClient(): void {
  if (firestoreClientLockError) {
    throw firestoreClientLockError;
  }
}

try {
  initializeFirestore(app, {
    experimentalForceLongPolling: true,
  });
} catch {
  // Safe no-op if Firestore was already initialized (e.g., during HMR)
}

export const db = getFirestore(app);

export function getCanonicalDb() {
  assertCanonicalFirestoreClient();
  return db;
}

export type WebAppCheckProviderKind = 'enterprise';
export type WebAppCheckStatus = 'active' | 'unconfigured' | 'failed';

let webAppCheckInstance: AppCheck | null = null;
let webAppCheckStatus: WebAppCheckStatus = 'unconfigured';
let webAppCheckProviderKind: WebAppCheckProviderKind | null = null;
let webAppCheckInitError: string | null = null;

function resolveWebAppCheckConfig(): { siteKey: string; provider: string } {
  const env = (typeof import.meta !== 'undefined' ? (import.meta as any).env : undefined) || {};
  const envSiteKey = typeof env.VITE_FIREBASE_APP_CHECK_SITE_KEY === 'string' ? env.VITE_FIREBASE_APP_CHECK_SITE_KEY.trim() : '';
  const cfgSiteKey = typeof (firebaseConfig as any)?.recaptchaSiteKey === 'string' ? (firebaseConfig as any).recaptchaSiteKey.trim() : '';
  const siteKey = envSiteKey || cfgSiteKey;
  const rawProvider = typeof env.VITE_FIREBASE_APP_CHECK_PROVIDER === 'string' ? env.VITE_FIREBASE_APP_CHECK_PROVIDER.trim().toLowerCase() : '';
  const provider = rawProvider || 'enterprise';
  return { siteKey, provider };
}

/**
 * Initializes Firebase App Check on Web strictly with Fraud Defense / reCAPTCHA Enterprise.
 * Security invariants:
 * - Never falls back to legacy reCAPTCHA v3.
 * - Never embeds debug tokens.
 * - Enables automatic token refresh (`isTokenAutoRefreshEnabled: true`).
 * - Leaves status as 'unconfigured' / 'failed' when misconfigured so backend fails closed with HTTP 403.
 */
export function initializeWebAppCheck(): AppCheck | null {
  if (typeof window === 'undefined') {
    return null;
  }
  if (webAppCheckInstance) {
    return webAppCheckInstance;
  }
  if (firestoreClientLockError) {
    webAppCheckStatus = 'failed';
    webAppCheckInitError = firestoreClientLockError.message;
    return null;
  }

  const { siteKey, provider } = resolveWebAppCheckConfig();
  if (!siteKey) {
    webAppCheckStatus = 'unconfigured';
    return null;
  }

  if (provider !== 'enterprise') {
    webAppCheckStatus = 'failed';
    webAppCheckInitError = `Unsupported App Check provider '${provider}'. Web app is registered strictly with reCAPTCHA Enterprise ('enterprise').`;
    console.warn(`[Firebase App Check] ${webAppCheckInitError}`);
    return null;
  }

  try {
    webAppCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(siteKey),
      isTokenAutoRefreshEnabled: true
    });
    webAppCheckProviderKind = 'enterprise';
    webAppCheckStatus = 'active';
    webAppCheckInitError = null;
    return webAppCheckInstance;
  } catch (err: any) {
    webAppCheckStatus = 'failed';
    webAppCheckInitError = err?.message || String(err || 'App Check initialization failed');
    console.warn('[Firebase App Check] Initialization notice:', webAppCheckInitError);
    return null;
  }
}

// Initialize Web App Check early before Firebase Auth or protected API requests
initializeWebAppCheck();

/**
 * Acquires a genuine Firebase App Check token (using SDK cache/auto-refresh unless forceRefresh=true).
 * Returns null if App Check is not configured or unavailable so the backend enforces fail-closed 403.
 */
export async function getWebAppCheckToken(forceRefresh: boolean = false): Promise<string | null> {
  if (typeof window === 'undefined') {
    return null;
  }
  const instance = webAppCheckInstance || initializeWebAppCheck();
  if (!instance) {
    return null;
  }
  try {
    const result = await getAppCheckToken(instance, forceRefresh);
    const token = result?.token?.trim();
    return token ? token : null;
  } catch (err: any) {
    console.warn('[Firebase App Check] Token acquisition failed:', err?.message || String(err));
    return null;
  }
}

export function getWebAppCheckStatus(): {
  status: WebAppCheckStatus;
  provider: WebAppCheckProviderKind | null;
  error: string | null;
} {
  return {
    status: webAppCheckStatus,
    provider: webAppCheckProviderKind,
    error: webAppCheckInitError
  };
}

/**
 * Single authoritative Firebase Auth instance.
 * Uses initializeAuth with browserPopupRedirectResolver (required by signInWithPopup and signInWithRedirect)
 * and IndexedDB-first durable persistence so Android Chrome / installed PWAs never lose sessions to a
 * destructive post-init setPersistence(browserLocalPersistence) migration.
 */
function createSingleAuthInstance(): Auth {
  if (typeof window === 'undefined') {
    return getAuth(app);
  }
  try {
    return initializeAuth(app, {
      popupRedirectResolver: browserPopupRedirectResolver,
      persistence: [
        indexedDBLocalPersistence,
        browserLocalPersistence,
        browserSessionPersistence
      ]
    });
  } catch {
    // Already initialized on this app (e.g., during HMR) — reuse the existing single instance
    return getAuth(app);
  }
}

export const auth: Auth = createSingleAuthInstance();
export type AuthStorageKind = 'browserLocal' | 'indexedDBLocal' | 'browserSession' | 'none';
export interface AuthPersistenceStatus {
  persisted: boolean;
  durable?: boolean;
  mode: 'local' | 'session' | 'none' | 'failed';
  storageKind?: AuthStorageKind;
  warning?: string;
  error?: string;
}

const SESSION_ONLY_WARNING =
  'Session-only login: persistent browser storage is blocked. You will remain signed in only until you close this tab or browser.';

export function detectActiveAuthPersistenceStatus(authInstance: any = auth): AuthPersistenceStatus {
  const activePersistence = authInstance?.persistenceManager?.persistence;
  const pType = typeof activePersistence?.type === 'string' ? activePersistence.type.toUpperCase() : '';
  const ctorName = String(activePersistence?.constructor?.name || '');

  if (pType === 'LOCAL') {
    const isIndexedDb =
      (activePersistence && 'dbPromise' in activePersistence) || /indexeddb/i.test(ctorName);
    return {
      persisted: true,
      durable: true,
      mode: 'local',
      storageKind: isIndexedDb ? 'indexedDBLocal' : 'browserLocal'
    };
  }
  if (pType === 'SESSION') {
    return {
      persisted: true,
      durable: false,
      mode: 'session',
      storageKind: 'browserSession',
      warning: SESSION_ONLY_WARNING
    };
  }
  if (pType === 'NONE') {
    return {
      persisted: false,
      durable: false,
      mode: 'none',
      storageKind: 'none',
      error: 'In-memory auth persistence active; durable browser storage unavailable.'
    };
  }
  return {
    persisted: false,
    durable: false,
    mode: 'failed',
    storageKind: 'none',
    error: 'Unable to determine active Firebase Auth persistence mode.'
  };
}

export const authPersistencePromise: Promise<AuthPersistenceStatus> =
  typeof window !== 'undefined'
    ? Promise.resolve(
        typeof (auth as any).authStateReady === 'function' ? (auth as any).authStateReady() : undefined
      )
        .then(() => detectActiveAuthPersistenceStatus(auth))
        .catch((err: any) => {
          const msg = err?.message || String(err || 'authStateReady failed');
          console.warn('[Firebase Auth] Initial auth persistence readiness note:', msg);
          return { persisted: false, durable: false, mode: 'failed' as const, storageKind: 'none' as const, error: msg };
        })
    : Promise.resolve({ persisted: true, durable: true, mode: 'local' as const, storageKind: 'indexedDBLocal' as const });

/**
 * Ensures durable Firebase Auth persistence without ever downgrading an already-active
 * IndexedDB persistence back to browserLocalPersistence.
 */
export async function ensureAuthLocalPersistence(): Promise<AuthPersistenceStatus> {
  if (typeof window === 'undefined') {
    return { persisted: true, durable: true, mode: 'local', storageKind: 'indexedDBLocal' };
  }
  return ensureAuthBestPersistence();
}

/**
 * Durable-first Firebase Auth persistence resolver (never downgrades active IndexedDB):
 * 1. If Firebase Auth already initialized with a durable store (indexedDBLocal or browserLocal), preserve it as-is.
 * 2. Primary fallback: indexedDBLocalPersistence (most durable in Android Chrome / installed PWAs).
 * 3. Secondary durable fallback: browserLocalPersistence.
 * 4. Session fallback: browserSessionPersistence ONLY when both durable modes fail (explicit warning notice).
 * 5. Fail-honest: 'none' if all fail (never claim durable login).
 */
export async function ensureAuthBestPersistence(hooks?: {
  initialStatus?: AuthPersistenceStatus;
  applyLocal?: () => Promise<void>;
  applyIndexedDb?: () => Promise<void>;
  applySession?: () => Promise<void>;
}): Promise<AuthPersistenceStatus> {
  if (typeof window === 'undefined' && !hooks) {
    return { persisted: true, durable: true, mode: 'local', storageKind: 'indexedDBLocal' };
  }

  // Preserve an already-active durable persistence (indexedDBLocal or browserLocal) without calling setPersistence
  const activeStatus = hooks?.initialStatus ?? (!hooks ? await authPersistencePromise : undefined);
  if (activeStatus && activeStatus.persisted && activeStatus.durable === true && activeStatus.mode === 'local') {
    return activeStatus;
  }

  // Re-check live auth instance in case authStateReady settled after module load
  if (!hooks) {
    const liveStatus = detectActiveAuthPersistenceStatus(auth);
    if (liveStatus.persisted && liveStatus.durable === true && liveStatus.mode === 'local') {
      return liveStatus;
    }
  }

  const applyIndexedDb = hooks?.applyIndexedDb || (async () => {
    await setPersistence(auth, indexedDBLocalPersistence);
  });
  const applyLocal = hooks?.applyLocal || (async () => {
    await setPersistence(auth, browserLocalPersistence);
  });
  const applySession = hooks?.applySession || (async () => {
    await setPersistence(auth, browserSessionPersistence);
  });

  let idbMsg = '';
  try {
    await applyIndexedDb();
    return { persisted: true, durable: true, mode: 'local', storageKind: 'indexedDBLocal' };
  } catch (idbErr: any) {
    idbMsg = idbErr?.message || String(idbErr || 'indexedDBLocalPersistence unavailable');
    console.warn('[Firebase Auth] indexedDBLocalPersistence unavailable, trying browserLocalPersistence:', idbMsg);
  }

  let localMsg = '';
  try {
    await applyLocal();
    return { persisted: true, durable: true, mode: 'local', storageKind: 'browserLocal' };
  } catch (localErr: any) {
    localMsg = localErr?.message || String(localErr || 'browserLocalPersistence unavailable');
    console.warn('[Firebase Auth] browserLocalPersistence unavailable, trying browserSessionPersistence:', localMsg);
  }

  try {
    await applySession();
    return {
      persisted: true,
      durable: false,
      mode: 'session',
      storageKind: 'browserSession',
      warning: SESSION_ONLY_WARNING,
      error: `idb=${idbMsg}; local=${localMsg}`
    };
  } catch (sessionErr: any) {
    const sessionMsg = sessionErr?.message || String(sessionErr || 'browserSessionPersistence unavailable');
    console.warn('[Firebase Auth] All persistence modes unavailable:', sessionMsg);
    return {
      persisted: false,
      durable: false,
      mode: 'none',
      storageKind: 'none',
      error: `IndexedDB (${idbMsg}), local (${localMsg}), and session (${sessionMsg}) persistence unavailable.`
    };
  }
}

export function getFirebaseAuthDiagnosticSnapshot(): {
  firebaseAuthUserRestored: 'YES' | 'NO';
  origin: string;
  host: string;
} {
  return {
    firebaseAuthUserRestored: auth.currentUser ? 'YES' : 'NO',
    origin: typeof window !== 'undefined' ? window.location.origin : 'server',
    host: typeof window !== 'undefined' ? window.location.host : 'server'
  };
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let onlineRecoveryListenerAttached = false;

function attachOnlineRecoveryListener(): void {
  if (onlineRecoveryListenerAttached || typeof window === 'undefined') return;
  onlineRecoveryListenerAttached = true;
  window.addEventListener(
    'online',
    () => {
      enableNetwork(db).catch(() => {});
    },
    { once: true }
  );
}

// Connection test per skill guidelines with timeout, fail-closed DB lock guard, and offline resilience
async function testConnection() {
  if (typeof window === 'undefined') {
    return;
  }
  if (firestoreClientLockError) {
    console.warn('[Firebase] Client Firestore probe skipped because canonical (default) database lock is active.');
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    await disableNetwork(db).catch(() => {});
    attachOnlineRecoveryListener();
    console.warn('[Firebase] Browser reports offline; Firestore client operating in local/offline-resilient mode.');
    return;
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const probePromise = getDocFromServer(doc(db, 'test', 'connection'));
  try {
    // Suppress internal WebChannel/OnlineStateTracker console.error noise during non-blocking startup probe
    setLogLevel('silent');
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error('connection-timeout: the client is offline or backend unreachable')),
        4000
      );
    });
    await Promise.race([probePromise, timeoutPromise]);
    setLogLevel('error');
  } catch (error) {
    probePromise.catch(() => {});
    const errMsg = error instanceof Error ? error.message : String(error);
    const errCode = (error as any)?.code;
    if (errCode === 'permission-denied' || errMsg.includes('Missing or insufficient permissions')) {
      // Cloud Firestore responded cleanly over the network; app data flows via server-side API routes.
      setLogLevel('error');
      return;
    }
    // Cancel lingering background retry timers so OnlineStateTracker never logs delayed console.error
    await disableNetwork(db).catch(() => {});
    attachOnlineRecoveryListener();
    setLogLevel('error');
    if (
      errCode === 'unavailable' ||
      errMsg.includes('client is offline') ||
      errMsg.includes('connection-timeout') ||
      errMsg.includes('Could not reach Cloud Firestore')
    ) {
      console.warn('[Firebase] Firestore client is operating in local/offline-resilient mode.');
    } else {
      console.warn('[Firebase] Firestore probe notice:', error);
    }
  } finally {
    if (timeoutId !== undefined) {
      clearTimeout(timeoutId);
    }
  }
}
testConnection();

export type { FirebaseUser };
export {
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  setPersistence,
  browserLocalPersistence,
  indexedDBLocalPersistence,
  browserSessionPersistence,
  signOut,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  EmailAuthProvider,
  linkWithCredential,
  linkWithPopup,
  reload
};

