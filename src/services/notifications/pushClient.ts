/**
 * Browser-side Web Push (Firebase Cloud Messaging) registration.
 *
 * Fully optional and fail-safe: if the browser, the server config (VAPID key) or the service
 * worker is unavailable, every function resolves with a clear status and never throws.
 * Customer-facing copy never exposes provider / model internals.
 */
import firebaseConfig from '../../../firebase-applet-config.json';

export type PushStatus =
  | 'unsupported'
  | 'not_configured'
  | 'denied'
  | 'default'
  | 'enabled'
  | 'error';

const PUSH_ENABLED_KEY = 'ai_prime_push_enabled';

function authHeaders(sessionToken: string): Record<string, string> {
  return { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' };
}

export function isPushSupportedInBrowser(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export function getLocalPushStatus(): PushStatus {
  if (!isPushSupportedInBrowser()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission === 'granted') {
    try {
      return localStorage.getItem(PUSH_ENABLED_KEY) === '1' ? 'enabled' : 'default';
    } catch {
      return 'default';
    }
  }
  return 'default';
}

async function fetchVapidKey(): Promise<string> {
  try {
    const res = await fetch('/api/notifications/config');
    if (!res.ok) return '';
    const data = await res.json();
    return typeof data?.vapidKey === 'string' ? data.vapidKey : '';
  } catch {
    return '';
  }
}

async function getMessagingToken(vapidKey: string): Promise<string> {
  const [{ initializeApp, getApps, getApp }, messagingMod] = await Promise.all([
    import('firebase/app'),
    import('firebase/messaging')
  ]);
  if (!(await messagingMod.isSupported())) return '';
  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig as any);
  const messaging = messagingMod.getMessaging(app);
  const registration = await navigator.serviceWorker.ready;
  return (await messagingMod.getToken(messaging, { vapidKey, serviceWorkerRegistration: registration })) || '';
}

/**
 * Asks for permission (only when called from a user tap), gets an FCM token and registers it
 * with the server for the signed-in customer.
 */
export async function enablePushNotifications(sessionToken: string): Promise<PushStatus> {
  try {
    if (!isPushSupportedInBrowser()) return 'unsupported';
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission === 'denied') return 'denied';
    if (permission !== 'granted') return 'default';

    const vapidKey = await fetchVapidKey();
    if (!vapidKey) return 'not_configured';

    const token = await getMessagingToken(vapidKey);
    if (!token) return 'error';

    const res = await fetch('/api/notifications/push-token', {
      method: 'POST',
      headers: authHeaders(sessionToken),
      body: JSON.stringify({ token, platform: 'web' })
    });
    if (!res.ok) return 'error';
    try {
      localStorage.setItem(PUSH_ENABLED_KEY, '1');
    } catch {}
    return 'enabled';
  } catch {
    return 'error';
  }
}

/** Re-registers the token silently on app start (tokens rotate); only if already enabled. */
export async function refreshPushRegistration(sessionToken: string): Promise<void> {
  try {
    if (getLocalPushStatus() !== 'enabled') return;
    await enablePushNotifications(sessionToken);
  } catch {}
}
