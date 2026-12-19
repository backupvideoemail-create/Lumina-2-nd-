/**
 * Customer notification service (in-app bell + Web Push via Firebase Cloud Messaging).
 *
 * Storage (Firestore, server-side only — clients never read/write these directly):
 *   user_notifications/{userId}/items/{notificationId}   per-customer notifications
 *   notification_broadcasts/{broadcastId}                admin announcements (new templates, offers)
 *   notification_state/{userId}                          { broadcastsReadAt }
 *   push_tokens/{sha256(token)}                          { userId, token, platform, ... }
 *
 * Guarantees:
 *  - Generation notifications are idempotent: deterministic id `gen_<generationId>_<status>` and
 *    Firestore `create()`, so several Cloud Run instances / retries can never duplicate one.
 *  - Never exposes provider / model internals or raw error text to customers.
 *  - Every function is fail-safe: a notification problem must never break generation, billing or refunds.
 */
import crypto from 'crypto';
import { adminFirestoreDb, getFirebaseAdminApp } from '../db/database.ts';

export type NotificationKind = 'generation_completed' | 'generation_failed' | 'announcement';

export interface NotificationView {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link?: string;
  createdAt: string;
  read: boolean;
}

export const NOTIFICATION_COLLECTIONS = {
  userNotifications: 'user_notifications',
  broadcasts: 'notification_broadcasts',
  state: 'notification_state',
  pushTokens: 'push_tokens'
} as const;

const BROADCAST_TOPIC = 'all_users';
const BROADCAST_VISIBLE_DAYS = 14;
const MAX_ITEMS = 30;

function cleanText(value: unknown, max: number): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function safeLink(link: unknown): string {
  const l = typeof link === 'string' ? link.trim() : '';
  return l.startsWith('/') && !l.startsWith('//') ? l.slice(0, 120) : '/';
}

/** Pure copy builder (unit-tested). Never includes provider/model names or raw error text. */
export function buildGenerationNotificationCopy(gen: {
  status?: string;
  templateTitle?: string;
  creditCost?: number;
}): { kind: NotificationKind; title: string; body: string; link: string } | null {
  const name = cleanText(gen.templateTitle, 60) || 'Your creation';
  if (gen.status === 'completed') {
    return {
      kind: 'generation_completed',
      title: 'Creation Ready!',
      body: `${name} is ready in My Creations.`,
      link: '/creations'
    };
  }
  if (gen.status === 'failed') {
    const credits = Number(gen.creditCost) > 0 ? ' Your credits are handled safely — check My Creations for details.' : '';
    return {
      kind: 'generation_failed',
      title: 'Generation Stopped',
      body: `${name} could not be completed.${credits}`,
      link: '/creations'
    };
  }
  return null;
}

export function isPushConfigured(): boolean {
  return Boolean(process.env.FCM_VAPID_PUBLIC_KEY && process.env.FCM_VAPID_PUBLIC_KEY.trim());
}

export function getPublicVapidKey(): string {
  return (process.env.FCM_VAPID_PUBLIC_KEY || '').trim();
}

async function getMessagingSafe(): Promise<any | null> {
  try {
    const app = getFirebaseAdminApp();
    if (!app) return null;
    const { getMessaging } = await import('firebase-admin/messaging');
    return getMessaging(app);
  } catch {
    return null;
  }
}

function pushPayload(p: { title: string; body: string; link?: string; tag?: string }) {
  return {
    data: {
      title: cleanText(p.title, 80),
      body: cleanText(p.body, 180),
      link: safeLink(p.link),
      tag: cleanText(p.tag || '', 80)
    },
    webpush: { headers: { Urgency: 'high', TTL: '86400' } }
  };
}

export async function registerPushToken(userId: string, token: string, platform = 'web'): Promise<boolean> {
  try {
    const fs = adminFirestoreDb;
    const t = String(token || '').trim();
    if (!fs || !userId || t.length < 20 || t.length > 4096) return false;
    const docId = crypto.createHash('sha256').update(t).digest('hex');
    const now = new Date().toISOString();
    const ref = fs.collection(NOTIFICATION_COLLECTIONS.pushTokens).doc(docId);
    await ref.set(
      { userId, token: t, platform: cleanText(platform, 20) || 'web', lastSeenAt: now, createdAt: now },
      { merge: true }
    );
    const messaging = await getMessagingSafe();
    if (messaging) {
      messaging.subscribeToTopic([t], BROADCAST_TOPIC).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

export async function unregisterPushToken(userId: string, token: string): Promise<boolean> {
  try {
    const fs = adminFirestoreDb;
    const t = String(token || '').trim();
    if (!fs || !userId || !t) return false;
    const ref = fs.collection(NOTIFICATION_COLLECTIONS.pushTokens).doc(crypto.createHash('sha256').update(t).digest('hex'));
    const snap = await ref.get();
    if (snap.exists && snap.data()?.userId === userId) {
      await ref.delete();
      const messaging = await getMessagingSafe();
      if (messaging) messaging.unsubscribeFromTopic([t], BROADCAST_TOPIC).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

export async function sendPushToUser(
  userId: string,
  payload: { title: string; body: string; link?: string; tag?: string }
): Promise<number> {
  try {
    const fs = adminFirestoreDb;
    const messaging = await getMessagingSafe();
    if (!fs || !messaging || !userId) return 0;
    const snap = await fs
      .collection(NOTIFICATION_COLLECTIONS.pushTokens)
      .where('userId', '==', userId)
      .limit(10)
      .get();
    const docs: any[] = snap?.docs || [];
    const tokens: string[] = docs.map((d) => d.data()?.token).filter((t: any) => typeof t === 'string' && t);
    if (tokens.length === 0) return 0;
    const res = await messaging.sendEachForMulticast({ tokens, ...pushPayload(payload) });
    // Drop tokens FCM says are permanently invalid
    const stale: Promise<unknown>[] = [];
    (res?.responses || []).forEach((r: any, i: number) => {
      const code = r?.error?.code || '';
      if (!r?.success && (code.includes('registration-token-not-registered') || code.includes('invalid-registration-token'))) {
        stale.push(
          fs
            .collection(NOTIFICATION_COLLECTIONS.pushTokens)
            .doc(crypto.createHash('sha256').update(tokens[i]).digest('hex'))
            .delete()
            .catch(() => {})
        );
      }
    });
    await Promise.all(stale);
    return Number(res?.successCount) || 0;
  } catch {
    return 0;
  }
}

/** Creates the bell entry (exactly once) and sends a push. Safe to call from any instance. */
export async function createGenerationNotification(gen: {
  id?: string;
  userId?: string;
  status?: string;
  templateTitle?: string;
  creditCost?: number;
}): Promise<boolean> {
  try {
    const fs = adminFirestoreDb;
    if (!fs || !gen?.id || !gen?.userId) return false;
    const copy = buildGenerationNotificationCopy(gen);
    if (!copy) return false;

    const id = `gen_${gen.id}_${gen.status}`;
    const ref = fs
      .collection(NOTIFICATION_COLLECTIONS.userNotifications)
      .doc(gen.userId)
      .collection('items')
      .doc(id);
    const data = {
      id,
      kind: copy.kind,
      title: copy.title,
      body: copy.body,
      link: copy.link,
      generationId: gen.id,
      createdAt: new Date().toISOString(),
      readAt: null
    };

    if (typeof ref.create === 'function') {
      try {
        await ref.create(data);
      } catch (err: any) {
        const code = err?.code;
        if (code === 6 || code === 'already-exists' || /already exists/i.test(String(err?.message || ''))) return false;
        throw err;
      }
    } else {
      const existing = await ref.get();
      if (existing?.exists) return false;
      await ref.set(data);
    }

    await sendPushToUser(gen.userId, { title: copy.title, body: copy.body, link: '/', tag: gen.id });
    return true;
  } catch (err: any) {
    console.warn('[Notifications] createGenerationNotification note:', err?.message || err);
    return false;
  }
}

export async function listNotificationsForUser(
  userId: string
): Promise<{ notifications: NotificationView[]; unreadCount: number }> {
  const out: NotificationView[] = [];
  try {
    const fs = adminFirestoreDb;
    if (!fs || !userId) return { notifications: [], unreadCount: 0 };

    const [itemsSnap, bcSnap, stateSnap] = await Promise.all([
      fs
        .collection(NOTIFICATION_COLLECTIONS.userNotifications)
        .doc(userId)
        .collection('items')
        .orderBy('createdAt', 'desc')
        .limit(MAX_ITEMS)
        .get(),
      fs.collection(NOTIFICATION_COLLECTIONS.broadcasts).orderBy('createdAt', 'desc').limit(10).get(),
      fs.collection(NOTIFICATION_COLLECTIONS.state).doc(userId).get()
    ]);

    for (const d of itemsSnap?.docs || []) {
      const v = d.data() || {};
      out.push({
        id: String(v.id || d.id),
        kind: (v.kind as NotificationKind) || 'announcement',
        title: cleanText(v.title, 80),
        body: cleanText(v.body, 220),
        link: safeLink(v.link),
        createdAt: String(v.createdAt || ''),
        read: Boolean(v.readAt)
      });
    }

    const readAt = stateSnap?.exists ? String(stateSnap.data()?.broadcastsReadAt || '') : '';
    const cutoff = Date.now() - BROADCAST_VISIBLE_DAYS * 86400000;
    for (const d of bcSnap?.docs || []) {
      const v = d.data() || {};
      const created = String(v.createdAt || '');
      if (!created || Date.parse(created) < cutoff) continue;
      out.push({
        id: String(v.id || d.id),
        kind: 'announcement',
        title: cleanText(v.title, 80),
        body: cleanText(v.body, 220),
        link: safeLink(v.link),
        createdAt: created,
        read: Boolean(readAt && created <= readAt)
      });
    }
  } catch (err: any) {
    console.warn('[Notifications] list note:', err?.message || err);
  }
  out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const notifications = out.slice(0, 40);
  return { notifications, unreadCount: notifications.filter((n) => !n.read).length };
}

export async function markNotificationsRead(
  userId: string,
  opts: { id?: string; all?: boolean }
): Promise<boolean> {
  try {
    const fs = adminFirestoreDb;
    if (!fs || !userId) return false;
    const now = new Date().toISOString();
    const stateRef = fs.collection(NOTIFICATION_COLLECTIONS.state).doc(userId);
    const itemsRef = fs.collection(NOTIFICATION_COLLECTIONS.userNotifications).doc(userId).collection('items');

    if (opts.all) {
      const snap = await itemsRef.where('readAt', '==', null).limit(100).get();
      await Promise.all((snap?.docs || []).map((d: any) => d.ref.update({ readAt: now }).catch(() => {})));
      await stateRef.set({ broadcastsReadAt: now }, { merge: true });
      return true;
    }

    const id = cleanText(opts.id, 160);
    if (!id) return false;
    if (id.startsWith('bc_')) {
      const bc = await fs.collection(NOTIFICATION_COLLECTIONS.broadcasts).doc(id).get();
      const created = bc?.exists ? String(bc.data()?.createdAt || '') : '';
      if (created) {
        const cur = await stateRef.get();
        const prev = cur?.exists ? String(cur.data()?.broadcastsReadAt || '') : '';
        if (created > prev) await stateRef.set({ broadcastsReadAt: created }, { merge: true });
      }
      return true;
    }
    await itemsRef.doc(id).update({ readAt: now });
    return true;
  } catch {
    return false;
  }
}

/** Admin announcement (e.g. new template). Appears in every customer's bell; push goes to all subscribers. */
export async function createBroadcast(
  input: { title: string; body: string; link?: string; sendPush?: boolean },
  createdBy: string
): Promise<{ id: string; pushed: boolean } | null> {
  try {
    const fs = adminFirestoreDb;
    const title = cleanText(input.title, 80);
    const body = cleanText(input.body, 220);
    if (!fs || !title || !body) return null;
    const id = `bc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const link = safeLink(input.link);
    await fs.collection(NOTIFICATION_COLLECTIONS.broadcasts).doc(id).set({
      id,
      title,
      body,
      link,
      createdAt: new Date().toISOString(),
      createdBy: cleanText(createdBy, 80)
    });
    let pushed = false;
    if (input.sendPush !== false) {
      const messaging = await getMessagingSafe();
      if (messaging) {
        try {
          await messaging.send({ topic: BROADCAST_TOPIC, ...pushPayload({ title, body, link, tag: id }) });
          pushed = true;
        } catch (err: any) {
          console.warn('[Notifications] broadcast push note:', err?.message || err);
        }
      }
    }
    return { id, pushed };
  } catch {
    return null;
  }
}
