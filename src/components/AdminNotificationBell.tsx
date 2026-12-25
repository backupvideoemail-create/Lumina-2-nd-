import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bell,
  X,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  MessageSquareWarning,
  ShieldAlert,
  Eye,
  ExternalLink
} from 'lucide-react';
import { getStoredSessionToken } from '../utils/authSession';

export type AdminAlertJumpTarget =
  | 'templates'
  | 'catalog'
  | 'adapters'
  | 'monitoring'
  | 'feedback'
  | 'reports';

export interface AdminMonitoringAlertItem {
  id: string;
  fingerprint?: string;
  vector?: string;
  severity?: 'CRITICAL' | 'ERROR' | 'WARNING' | 'INFO';
  title?: string;
  message?: string;
  templateId?: string;
  templateTitle?: string;
  errorCode?: string;
  recommendedAction?: string;
  timestamp?: string;
  resolved?: boolean;
}

export interface AdminFeedbackItem {
  id: string;
  category?: string;
  message?: string;
  subject?: string;
  createdAt?: string;
  timestamp?: string;
  reviewed?: boolean;
  status?: string;
}

export interface AdminContentReportItem {
  id: string;
  reason?: string;
  details?: string;
  status?: 'OPEN' | 'IN_REVIEW' | 'ACTIONED' | 'DISMISSED';
  templateId?: string;
  templateTitle?: string;
  workflow?: string;
  createdAt?: string;
  timestamp?: string;
}

interface AdminNotificationBellProps {
  /** Must only be true after server-verified authorized admin access. */
  isAuthorizedAdmin: boolean;
  /** Optional stable scope key (e.g. admin uid/email hash) for local Read-only indicator. */
  adminScopeKey?: string;
  /** Optional jump handler to navigate inside Content Studio or Admin Dashboard. */
  onNavigate?: (target: AdminAlertJumpTarget, templateId?: string) => void;
  /** Optional trigger counter bumped by parent after admin save/publish actions. */
  refreshSignal?: number;
}

const POLL_INTERVAL_MS = 60_000;
const READ_STORAGE_PREFIX = 'admin_bell_read_ids_v1_';

const VECTOR_HINDI_TITLE_MAP: Record<string, string> = {
  TEMPLATE_MISMATCH: 'Template सत्यापन या मिलान समस्या',
  CATALOGUE_SYNC_FAILURE: 'Catalogue सिंक विफल हुआ',
  PROVIDER_ROUTING_MISMATCH: 'AI Provider / AUTO Recipe मिलान समस्या',
  GENERATION_PIPELINE_FAILURE: 'Generation पाइपलाइन समस्या',
  FACESWAP_PIPELINE_FAILURE: 'Face Swap पाइपलाइन समस्या',
  GEMINI_QUOTA_EXHAUSTED: 'Gemini कोटा समाप्त हो गया',
  VEO_TIMEOUT_QUOTA: 'Video Provider टाइमआउट या कोटा समस्या',
  R2_STORAGE_ERROR: 'Private R2 स्टोरेज समस्या',
  FIRESTORE_ERROR: 'Database कनेक्शन या लेखन समस्या',
  DATABASE_LOCK_FAILURE: 'Database सुरक्षा लॉक चेतावनी',
  PAYMENT_FAILURE: 'Payment प्रक्रिया विफल हुई',
  LEDGER_MISMATCH: 'Wallet / Credit रिकॉर्ड अंतर',
  AUTH_LOGIN_FAILURE: 'Login सत्यापन विफलता',
  AUTH_RBAC_FAILURE: 'अनधिकृत Admin एक्सेस प्रयास',
  SESSION_PERSISTENCE_FAILURE: 'Session सहेजने में समस्या',
  SERVER_5XX_INCIDENT: 'Server त्रुटि (5xx)',
  API_UNHANDLED_5XX: 'अनपेक्षित Server त्रुटि',
  CLIENT_RUNTIME_ERROR: 'App Runtime त्रुटि',
  MEDIA_PLAYBACK_FAILURE: 'Media चलाने में समस्या',
  MEDIA_SLOW_BUFFERING: 'धीमी Media बफरिंग',
  PRICING_FX_EXPIRED: 'FX रेट अद्यतन आवश्यक',
  OMNI_MANUAL_TEST_FAILURE: 'Manual Test विफल हुआ',
  USER_CRITICAL_REPORT: 'ग्राहक की गंभीर समस्या रिपोर्ट',
  ACCOUNT_DELETION_CASCADE: 'खाता हटाने की प्रक्रिया में चेतावनी'
};

const SEVERITY_STYLES: Record<string, string> = {
  CRITICAL: 'text-rose-300',
  ERROR: 'text-red-300',
  WARNING: 'text-amber-300',
  INFO: 'text-sky-300'
};

/** Scrub emails, phone numbers, API keys, bearer tokens, and signed URL query params. */
export function sanitizeAdminNotificationText(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  if (!text) return '';
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/https?:\/\/[^\s"'<>]+\?[^\s"'<>]+/gi, (m) => `${m.split('?')[0]}?[SIGNED_URL_REDACTED]`)
    .replace(/(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z_-]{16,}|ws_[0-9A-Za-z_-]{16,}|ghp_[0-9A-Za-z]{20,})/g, '[KEY_REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_HIDDEN]')
    .replace(/(?:\+?\d[\d\s\-()]{8,}\d)/g, '[PHONE_HIDDEN]')
    .slice(0, 260);
}

/** Deduplicate alerts by incident id and fingerprint, keeping unresolved status authoritative. */
export function deduplicateAdminAlerts(rawAlerts: AdminMonitoringAlertItem[]): AdminMonitoringAlertItem[] {
  const byKey = new Map<string, AdminMonitoringAlertItem>();
  for (const item of rawAlerts) {
    if (!item || !item.id) continue;
    const key = (item.fingerprint && item.fingerprint.trim()) || item.id;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, item);
    } else {
      const prevTime = Date.parse(prev.timestamp || '') || 0;
      const curTime = Date.parse(item.timestamp || '') || 0;
      const newer = curTime >= prevTime ? item : prev;
      byKey.set(key, {
        ...prev,
        ...newer,
        // If any merged record for the same fingerprint is still unresolved, keep it actionable
        resolved: Boolean(prev.resolved && item.resolved)
      });
    }
  }
  return Array.from(byKey.values()).sort((a, b) => {
    if (Boolean(a.resolved) !== Boolean(b.resolved)) return a.resolved ? 1 : -1;
    return String(b.timestamp || '').localeCompare(String(a.timestamp || ''));
  });
}

/** Actionable count strictly excludes View-only Content Reports so badge never gets stuck. */
export function computeActionableAdminCount(
  alerts: AdminMonitoringAlertItem[],
  feedback: AdminFeedbackItem[]
): number {
  const unresolvedAlerts = alerts.filter((a) => !a.resolved).length;
  const unreviewedFeedback = feedback.filter((f) => !f.reviewed && f.status !== 'reviewed').length;
  return unresolvedAlerts + unreviewedFeedback;
}

export function getHindiAlertTitle(vector?: string, fallback?: string): string {
  if (vector && VECTOR_HINDI_TITLE_MAP[vector]) return VECTOR_HINDI_TITLE_MAP[vector];
  return sanitizeAdminNotificationText(fallback) || 'सिस्टम चेतावनी (Alert)';
}

function getJumpTargetForVector(vector?: string): AdminAlertJumpTarget {
  if (vector === 'TEMPLATE_MISMATCH' || vector === 'CATALOGUE_SYNC_FAILURE') return 'templates';
  if (vector === 'PROVIDER_ROUTING_MISMATCH') return 'catalog';
  if (vector === 'OMNI_MANUAL_TEST_FAILURE' || vector === 'GEMINI_QUOTA_EXHAUSTED' || vector === 'VEO_TIMEOUT_QUOTA') {
    return 'adapters';
  }
  return 'monitoring';
}

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  const secs = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (secs < 60) return 'अभी';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins} मिनट पहले`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} घंटे पहले`;
  return new Date(ms).toLocaleDateString('hi-IN', { day: '2-digit', month: 'short' });
}

function readLocalSeenIds(storageKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is string => typeof v === 'string').slice(-300));
  } catch {
    return new Set();
  }
}

function writeLocalSeenIds(storageKey: string, ids: Set<string>): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(Array.from(ids).slice(-300)));
  } catch {}
}

/**
 * Customer-independent Admin Notification Bell.
 * Reuses existing requireAdmin endpoints ONLY (monitoring alerts, feedback, view-only reports).
 * Never touches Customer NotificationBell, Firestore directly, or all_users FCM topics.
 */
export const AdminNotificationBell: React.FC<AdminNotificationBellProps> = ({
  isAuthorizedAdmin,
  adminScopeKey = 'admin',
  onNavigate,
  refreshSignal = 0
}) => {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<'alerts' | 'feedback' | 'reports'>('alerts');
  const [alerts, setAlerts] = useState<AdminMonitoringAlertItem[]>([]);
  const [feedback, setFeedback] = useState<AdminFeedbackItem[]>([]);
  const [reports, setReports] = useState<AdminContentReportItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [lastFetchedOk, setLastFetchedOk] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [readIds, setReadIds] = useState<Set<string>>(() =>
    readLocalSeenIds(`${READ_STORAGE_PREFIX}${adminScopeKey}`)
  );
  const inFlightRef = useRef(false);

  const storageKey = `${READ_STORAGE_PREFIX}${adminScopeKey}`;

  const fetchAll = useCallback(async () => {
    if (!isAuthorizedAdmin) return;
    const token = getStoredSessionToken();
    if (!token || inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [alertsRes, feedbackRes, reportsRes] = await Promise.allSettled([
        fetch('/api/admin/monitoring/alerts', { headers }),
        fetch('/api/admin/feedback', { headers }),
        fetch('/api/admin/reports', { headers })
      ]);

      const failures: string[] = [];

      if (alertsRes.status === 'fulfilled' && alertsRes.value.ok) {
        const data = await alertsRes.value.json();
        const rawList = Array.isArray(data?.alerts) ? data.alerts : [];
        setAlerts(deduplicateAdminAlerts(rawList));
      } else {
        failures.push('Monitoring Alerts');
      }

      if (feedbackRes.status === 'fulfilled' && feedbackRes.value.ok) {
        const data = await feedbackRes.value.json();
        const rawList = Array.isArray(data?.feedback) ? data.feedback : [];
        setFeedback(rawList);
      } else {
        failures.push('Feedback');
      }

      if (reportsRes.status === 'fulfilled' && reportsRes.value.ok) {
        const data = await reportsRes.value.json();
        const rawList = Array.isArray(data?.reports) ? data.reports : [];
        setReports(rawList);
      } else {
        failures.push('Reports');
      }

      if (failures.length > 0) {
        setFetchError(`Alerts Unavailable (${failures.join(', ')})`);
        if (failures.length === 3) setLastFetchedOk(false);
        else setLastFetchedOk(true);
      } else {
        setFetchError(null);
        setLastFetchedOk(true);
      }
    } catch {
      setFetchError('Alerts Unavailable (Network Error)');
      setLastFetchedOk(false);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [isAuthorizedAdmin]);

  // Refresh when authorized admin session mounts or parent triggers refresh after save/publish
  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    fetchAll();
  }, [isAuthorizedAdmin, refreshSignal, fetchAll]);

  // Refresh immediately when notification panel opens
  useEffect(() => {
    if (open && isAuthorizedAdmin) fetchAll();
  }, [open, isAuthorizedAdmin, fetchAll]);

  // Safe ~60s foreground polling only when page is visible
  useEffect(() => {
    if (!isAuthorizedAdmin) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchAll();
      }
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [isAuthorizedAdmin, fetchAll]);

  const actionableCount = useMemo(
    () => computeActionableAdminCount(alerts, feedback),
    [alerts, feedback]
  );
  const unresolvedAlertsCount = useMemo(
    () => alerts.filter((a) => !a.resolved).length,
    [alerts]
  );
  const unreviewedFeedbackCount = useMemo(
    () => feedback.filter((f) => !f.reviewed && f.status !== 'reviewed').length,
    [feedback]
  );

  const markLocalRead = (id: string) => {
    setReadIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      writeLocalSeenIds(storageKey, next);
      return next;
    });
  };

  const handleResolveAlert = async (alertId: string) => {
    const token = getStoredSessionToken();
    if (!token) return;
    setActionBusyId(alertId);
    try {
      const res = await fetch('/api/admin/monitoring/resolve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ alertId, resolutionNote: 'Resolved from Admin Notification Bell' })
      });
      if (!res.ok) {
        setFetchError('Alerts Unavailable (Resolve action failed)');
        return;
      }
      await fetchAll();
    } catch {
      setFetchError('Alerts Unavailable (Network Error)');
    } finally {
      setActionBusyId(null);
    }
  };

  const handleReviewFeedback = async (feedbackId: string) => {
    const token = getStoredSessionToken();
    if (!token) return;
    setActionBusyId(feedbackId);
    try {
      const res = await fetch(`/api/admin/feedback/${encodeURIComponent(feedbackId)}/review`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        setFetchError('Alerts Unavailable (Review action failed)');
        return;
      }
      await fetchAll();
    } catch {
      setFetchError('Alerts Unavailable (Network Error)');
    } finally {
      setActionBusyId(null);
    }
  };

  if (!isAuthorizedAdmin) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Admin Alerts and Notifications"
        title="Admin अलर्ट और सूचना केंद्र (केवल Admin के लिए)"
        className="relative min-h-[40px] min-w-[40px] p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 hover:text-white transition-colors cursor-pointer flex items-center justify-center shrink-0"
      >
        <Bell className={`w-4 h-4 ${fetchError ? 'text-amber-300' : ''}`} />
        {fetchError && !lastFetchedOk ? (
          <span
            className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-black text-[9px] font-black flex items-center justify-center"
            title="Alerts Unavailable"
          >
            !
          </span>
        ) : actionableCount > 0 ? (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold tabular-nums flex items-center justify-center">
            {actionableCount > 99 ? '99+' : actionableCount}
          </span>
        ) : null}
      </button>

      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[120] flex items-end sm:items-start justify-end bg-black/70 backdrop-blur-sm sm:p-4"
            onClick={() => setOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Admin Notification Center"
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:w-[440px] max-h-[88dvh] sm:max-h-[84vh] bg-[#0e0e14] border border-white/15 rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]"
            >
              {/* Panel Header */}
              <div className="px-4 py-3 border-b border-white/10 bg-stone-950/90 flex items-center justify-between gap-2 shrink-0">
                <div className="min-w-0">
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[#ff9f00] shrink-0" />
                    <span className="truncate">Admin सूचना केंद्र</span>
                  </h4>
                  <p className="text-[11px] text-stone-400">
                    Monitoring Alerts · Feedback · Reports (View-only)
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={fetchAll}
                    disabled={loading}
                    title="ताज़ा करें (Refresh)"
                    className="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-stone-300 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#ff9f00]' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    aria-label="Close Admin Notification Center"
                    className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-stone-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Explicit Fetch Error Banner (NEVER hide failure as 0 Alerts) */}
              {fetchError && (
                <div className="mx-3 mt-3 p-2.5 rounded-xl bg-amber-950/60 border border-amber-500/40 text-amber-200 text-xs flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    <span className="truncate">{fetchError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={fetchAll}
                    className="px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 text-[11px] font-semibold cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              {/* Section Segmented Tabs */}
              <div className="px-3 pt-3 pb-2 border-b border-white/10 flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setSection('alerts')}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                    section === 'alerts'
                      ? 'bg-white/15 text-white border border-white/20'
                      : 'bg-white/5 text-stone-400 hover:text-white'
                  }`}
                >
                  Alerts ({unresolvedAlertsCount})
                </button>
                <button
                  type="button"
                  onClick={() => setSection('feedback')}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                    section === 'feedback'
                      ? 'bg-white/15 text-white border border-white/20'
                      : 'bg-white/5 text-stone-400 hover:text-white'
                  }`}
                >
                  Feedback ({unreviewedFeedbackCount})
                </button>
                <button
                  type="button"
                  onClick={() => setSection('reports')}
                  className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                    section === 'reports'
                      ? 'bg-white/15 text-white border border-white/20'
                      : 'bg-white/5 text-stone-400 hover:text-white'
                  }`}
                  title="Content Reports केवल देखने के लिए (badge count में शामिल नहीं)"
                >
                  Reports (View)
                </button>
              </div>

              {/* Scrollable Notification Feed */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 space-y-2.5">
                {section === 'alerts' && (
                  <>
                    {!lastFetchedOk && fetchError ? (
                      <div className="p-6 text-center text-xs text-amber-300">
                        Alerts Unavailable — कृपया दोबारा कोशिश करें।
                      </div>
                    ) : alerts.length === 0 ? (
                      <div className="p-6 text-center text-xs text-stone-400 space-y-1">
                        <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto" />
                        <p>कोई सक्रिय Monitoring Alert उपलब्ध नहीं है।</p>
                      </div>
                    ) : (
                      alerts.map((alert) => {
                        const isRead = readIds.has(alert.id);
                        const sev = alert.severity || 'ERROR';
                        const target = getJumpTargetForVector(alert.vector);
                        return (
                          <div
                            key={alert.id}
                            onClick={() => markLocalRead(alert.id)}
                            className={`p-3 rounded-xl border transition-colors space-y-1.5 ${
                              alert.resolved
                                ? 'bg-stone-900/40 border-white/5 opacity-70'
                                : isRead
                                ? 'bg-stone-900/70 border-white/10'
                                : 'bg-[#1a1520] border-amber-500/30'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-white leading-snug">
                                  {getHindiAlertTitle(alert.vector, alert.title)}
                                </p>
                                <p className="text-[10px] text-stone-400 font-mono truncate mt-0.5">
                                  <span className={SEVERITY_STYLES[sev] || 'text-stone-300'}>{sev}</span>
                                  {' · '}
                                  <span>{alert.errorCode || alert.vector || 'ALERT'}</span>
                                  {' · '}
                                  <span className="tabular-nums">{formatShortTime(alert.timestamp)}</span>
                                </p>
                              </div>
                              <span className="text-[10px] text-stone-400 shrink-0 font-semibold">
                                {alert.resolved ? 'Resolved' : isRead ? 'Read' : 'Unread'}
                              </span>
                            </div>

                            {alert.templateTitle || alert.templateId ? (
                              <p className="text-[10px] text-stone-300 font-mono truncate">
                                Template: {sanitizeAdminNotificationText(alert.templateTitle || '—')} ({sanitizeAdminNotificationText(alert.templateId || '—')})
                              </p>
                            ) : null}

                            {alert.message && (
                              <p className="text-[11px] text-stone-300 leading-relaxed">
                                {sanitizeAdminNotificationText(alert.message)}
                              </p>
                            )}

                            {alert.recommendedAction && (
                              <p className="text-[10.5px] text-amber-200/90 leading-snug">
                                सुझाव: {sanitizeAdminNotificationText(alert.recommendedAction)}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              {!alert.resolved && (
                                <button
                                  type="button"
                                  disabled={actionBusyId === alert.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleResolveAlert(alert.id);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 text-emerald-200 text-[10.5px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {actionBusyId === alert.id ? 'Updating...' : 'Resolve Incident'}
                                </button>
                              )}
                              {onNavigate && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    markLocalRead(alert.id);
                                    setOpen(false);
                                    onNavigate(target, alert.templateId);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 text-[10.5px] font-semibold flex items-center gap-1 cursor-pointer"
                                >
                                  <span>Open Section</span>
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </>
                )}

                {section === 'feedback' && (
                  <>
                    {feedback.length === 0 ? (
                      <div className="p-6 text-center text-xs text-stone-400">
                        कोई नया Customer Feedback उपलब्ध नहीं है।
                      </div>
                    ) : (
                      feedback.map((item) => {
                        const reviewed = Boolean(item.reviewed || item.status === 'reviewed');
                        const isRead = readIds.has(`fb_${item.id}`);
                        return (
                          <div
                            key={item.id}
                            onClick={() => markLocalRead(`fb_${item.id}`)}
                            className={`p-3 rounded-xl border space-y-1.5 ${
                              reviewed
                                ? 'bg-stone-900/40 border-white/5 opacity-70'
                                : 'bg-[#151820] border-sky-500/25'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex items-center gap-1.5">
                                <MessageSquareWarning className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                                <p className="text-xs font-bold text-white truncate">
                                  ग्राहक समस्या / Feedback
                                </p>
                              </div>
                              <span className="text-[10px] text-stone-400 shrink-0">
                                {reviewed ? 'Reviewed' : isRead ? 'Read' : 'Pending'}
                              </span>
                            </div>
                            <p className="text-[10px] text-stone-400 tabular-nums">
                              {sanitizeAdminNotificationText(item.category || 'general')} ·{' '}
                              {formatShortTime(item.createdAt || item.timestamp)}
                            </p>
                            <p className="text-[11px] text-stone-200 leading-relaxed">
                              {sanitizeAdminNotificationText(item.message || item.subject || '—')}
                            </p>
                            <div className="flex items-center gap-2 pt-1">
                              {!reviewed && (
                                <button
                                  type="button"
                                  disabled={actionBusyId === item.id}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleReviewFeedback(item.id);
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/30 text-sky-200 text-[10.5px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {actionBusyId === item.id ? 'Updating...' : 'Mark Feedback Reviewed'}
                                </button>
                              )}
                              {onNavigate && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setOpen(false);
                                    onNavigate('feedback');
                                  }}
                                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-stone-200 text-[10.5px] font-semibold cursor-pointer"
                                >
                                  View All
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </>
                )}

                {section === 'reports' && (
                  <>
                    <div className="p-2.5 rounded-xl bg-stone-900/80 border border-white/10 text-[10.5px] text-stone-300 flex items-center gap-2">
                      <Eye className="w-3.5 h-3.5 text-stone-400 shrink-0" />
                      <span>Content Reports केवल View-only हैं और Pending Badge Count में नहीं गिने जाते।</span>
                    </div>
                    {reports.length === 0 ? (
                      <div className="p-6 text-center text-xs text-stone-400">
                        कोई Content Report उपलब्ध नहीं है।
                      </div>
                    ) : (
                      reports.map((rep) => (
                        <div
                          key={rep.id}
                          className="p-3 rounded-xl bg-stone-900/60 border border-white/10 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-white truncate">
                              Content Report (View-only)
                            </p>
                            <span className="text-[10px] text-stone-400 tabular-nums shrink-0">
                              {formatShortTime(rep.createdAt || rep.timestamp)}
                            </span>
                          </div>
                          {rep.templateId && (
                            <p className="text-[10px] text-stone-400 font-mono truncate">
                              Template: {sanitizeAdminNotificationText(rep.templateTitle || '—')} ({sanitizeAdminNotificationText(rep.templateId)})
                            </p>
                          )}
                          <p className="text-[11px] text-stone-300 leading-relaxed">
                            {sanitizeAdminNotificationText(rep.reason || rep.details || '—')}
                          </p>
                        </div>
                      ))
                    )}
                  </>
                )}
              </div>

              {/* Footer */}
              <div className="px-4 py-2 border-t border-white/10 bg-stone-950/90 text-[10px] text-stone-400 flex items-center justify-between shrink-0">
                <span>Read (local) ≠ Resolved (server)</span>
                <span className="tabular-nums">60s auto-refresh</span>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
