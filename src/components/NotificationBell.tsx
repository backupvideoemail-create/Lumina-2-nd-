import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, BellRing, CheckCircle2, AlertTriangle, Megaphone, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { getStoredSessionToken } from '../utils/authSession';
import {
  enablePushNotifications,
  getLocalPushStatus,
  refreshPushRegistration,
  type PushStatus
} from '../services/notifications/pushClient';

type NotificationKind = 'generation_completed' | 'generation_failed' | 'announcement';

interface NotificationItem {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link?: string;
  createdAt: string;
  read: boolean;
}

function timeAgo(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const secs = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (secs < 60) return 'Just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const KIND_ICON: Record<NotificationKind, React.ReactNode> = {
  generation_completed: <CheckCircle2 className="w-5 h-5 text-emerald-400" />,
  generation_failed: <AlertTriangle className="w-5 h-5 text-rose-400" />,
  announcement: <Megaphone className="w-5 h-5 text-[#ffb703]" />
};

/**
 * Bell icon + notification center. Shows generation results (done / stopped), admin
 * announcements (new templates, offers) and lets the customer switch on phone notifications.
 */
export const NotificationBell: React.FC = () => {
  const { user, setActiveTab, backgroundJobToast } = useApp();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unread, setUnread] = useState(0);
  const [pushStatus, setPushStatus] = useState<PushStatus>(() => getLocalPushStatus());
  const [enabling, setEnabling] = useState(false);
  const inFlightRef = useRef(false);
  const lastFocusLoadRef = useRef(0);

  const load = useCallback(async () => {
    const token = getStoredSessionToken();
    if (!token || inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const res = await fetch('/api/notifications', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.notifications)) setItems(data.notifications);
      if (typeof data?.unreadCount === 'number') setUnread(data.unreadCount);
      if (data?.pushConfigured === false && getLocalPushStatus() === 'default') {
        setPushStatus('not_configured');
      }
    } catch {
      // keep what we have
    } finally {
      inFlightRef.current = false;
    }
  }, []);

  // Initial load, slow refresh while visible, and on returning to the app
  useEffect(() => {
    if (!user) return;
    lastFocusLoadRef.current = Date.now();
    load();
    const token = getStoredSessionToken();
    if (token) refreshPushRegistration(token);
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') load();
    }, 60000);
    const onFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusLoadRef.current < 15000) return;
      lastFocusLoadRef.current = now;
      load();
    };
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onFocus);
      window.removeEventListener('focus', onFocus);
    };
  }, [user, load]);

  // A generation just finished/failed in this session: refresh right away
  useEffect(() => {
    if (user && backgroundJobToast) {
      const t = setTimeout(load, 1500);
      return () => clearTimeout(t);
    }
  }, [user, backgroundJobToast, load]);

  const markRead = useCallback(async (payload: { id?: string; all?: boolean }) => {
    const token = getStoredSessionToken();
    if (!token) return;
    try {
      await fetch('/api/notifications/read', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch {}
  }, []);

  const handleOpen = () => {
    setOpen(true);
    setPushStatus((prev) => (prev === 'not_configured' ? prev : getLocalPushStatus()));
    load();
  };

  const handleMarkAll = () => {
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnread(0);
    markRead({ all: true });
  };

  const handleItemClick = (n: NotificationItem) => {
    if (!n.read) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      setUnread((c) => Math.max(0, c - 1));
      markRead({ id: n.id });
    }
    setOpen(false);
    if (n.kind === 'announcement') {
      setActiveTab(n.link === '/templates' ? 'templates' : 'home');
    } else {
      setActiveTab('creations');
    }
  };

  const handleEnablePush = async () => {
    const token = getStoredSessionToken();
    if (!token) return;
    setEnabling(true);
    const status = await enablePushNotifications(token);
    setPushStatus(status);
    setEnabling(false);
  };

  if (!user) return null;

  const showEnableCard = pushStatus === 'default';
  const showBlockedCard = pushStatus === 'denied';

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        className="relative shrink-0 w-11 h-11 flex items-center justify-center rounded-full bg-white/5 hover:bg-white/10 text-stone-200 hover:text-white transition-colors cursor-pointer"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
      >
        {unread > 0 ? <BellRing className="w-5 h-5 text-[#ffb703]" /> : <Bell className="w-5 h-5" />}
        {unread > 0 && (
          <span className="absolute top-1 right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-black leading-[18px] text-center">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Notifications">
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setOpen(false)} />
            <div className="relative w-full sm:max-w-md max-h-[78vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#0f0d14] border border-white/10 shadow-[0_-20px_60px_rgba(0,0,0,0.85)]">
              <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-3 border-b border-white/5">
                <h2 className="text-base font-black text-white">Notifications</h2>
                <div className="flex items-center gap-1">
                  {unread > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAll}
                      className="min-h-[44px] px-3 rounded-xl text-xs font-bold text-[#ffb703] hover:bg-white/5 cursor-pointer"
                    >
                      Mark all read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="w-11 h-11 flex items-center justify-center rounded-xl text-stone-400 hover:text-white hover:bg-white/10 cursor-pointer"
                    aria-label="Close notifications"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {(showEnableCard || showBlockedCard) && (
                <div className="mx-4 mt-3 p-3 rounded-2xl bg-[#1b140f] border border-[#ff9f00]/30">
                  {showEnableCard ? (
                    <>
                      <p className="text-xs font-bold text-white">Get notified when your creation is ready</p>
                      <p className="text-[11px] text-stone-300 mt-0.5">
                        Close the app and do other things — we will alert you when a generation finishes, or if it stops.
                      </p>
                      <button
                        type="button"
                        onClick={handleEnablePush}
                        disabled={enabling}
                        className="mt-2 min-h-[44px] w-full rounded-xl gold-button text-xs font-bold cursor-pointer disabled:opacity-60"
                      >
                        {enabling ? 'Turning on…' : 'Turn on notifications'}
                      </button>
                    </>
                  ) : (
                    <p className="text-[11px] text-stone-300">
                      Notifications are blocked for this site. Allow them in your browser or phone settings to be alerted when a creation is ready.
                    </p>
                  )}
                </div>
              )}

              <div className="flex-1 overflow-y-auto overscroll-contain px-2 py-2">
                {items.length === 0 ? (
                  <div className="py-10 text-center text-stone-400">
                    <Bell className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p className="text-sm font-semibold">You are all caught up</p>
                    <p className="text-[11px] mt-1">Creation updates and new template alerts will show up here.</p>
                  </div>
                ) : (
                  <ul className="space-y-1">
                    {items.map((n) => (
                      <li key={n.id}>
                        <button
                          type="button"
                          onClick={() => handleItemClick(n)}
                          className={`w-full min-h-[56px] flex items-start gap-3 px-3 py-2.5 rounded-2xl text-left cursor-pointer transition-colors ${
                            n.read ? 'hover:bg-white/5' : 'bg-white/[0.06] hover:bg-white/10'
                          }`}
                        >
                          <span className="mt-0.5 shrink-0">{KIND_ICON[n.kind] || KIND_ICON.announcement}</span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="text-[13px] font-bold text-white truncate">{n.title}</span>
                              {!n.read && <span className="w-2 h-2 rounded-full bg-rose-500 shrink-0" aria-label="Unread" />}
                            </span>
                            <span className="block text-[12px] text-stone-300 break-words">{n.body}</span>
                            <span className="block text-[10px] text-stone-500 mt-0.5">{timeAgo(n.createdAt)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
