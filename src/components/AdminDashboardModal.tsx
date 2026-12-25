import React, { useState, useEffect, useCallback, useRef } from 'react';
import { motion } from 'motion/react';
import {
  X,
  ArrowLeft,
  Shield,
  Cpu,
  Activity,
  ScrollText,
  Copy,
  Check,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Server,
  HardDrive,
  Clock,
  Grid,
  ChevronLeft,
  ChevronRight,
  Users,
  Bell,
  MessageSquareHeart
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { CustomerFeedback } from '../types';
import firebaseConfig from '../../firebase-applet-config.json';
import { mediaCacheStorage, MediaCacheTelemetry } from '../services/media/mediaCacheStorage';
import { getQueueStats, QueueStats } from '../services/media/hdDownloadQueue';
import { AUTHORIZED_ADMIN_EMAILS } from '../config/adminConfig';
import { normalizeAlertTo12Fields } from '../services/monitoring/cloudMonitoring';
import { AUTH_POLICY } from '../config/authConfig';
import { getStoredSessionToken } from '../utils/authSession';
import { AdminNotificationBell, type AdminAlertJumpTarget } from './AdminNotificationBell';

interface AdminDashboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenContentStudio?: () => void;
}

interface AdminHealthCheckData {
  authorized: boolean;
  actorEmail: string | null;
  timestamp: string;
  environment?: string;
  appVersion?: string;
  firebaseProjectName?: string;
  firebaseProjectNumber?: string;
  runtimeServiceAccountEmail?: string;
  cloudRunRegion?: string;
  gitBranch?: string;
  firestoreConnectionSource?: string;
  envOverride?: {
    envVarName: string;
    rawValue: string;
    status: 'NONE' | 'MATCH_DEFAULT' | 'CRITICAL_BLOCKED';
    effectiveDatabaseId: string;
    blocked: boolean;
    blockedReason: string | null;
  };
  clientFirebase: {
    projectId: string | null;
    firestoreDatabaseId?: string | null;
    authDomain: string | null;
    appId: string | null;
    storageBucket: string | null;
  };
  adminSdk: {
    initialized: boolean;
    projectId: string | null;
    databaseId: string | null;
    blocked?: boolean;
    blockedReason?: string | null;
  };
  firestoreMode: string;
  databaseId: string | null;
  sessionPersistence: string;
  cloudRunRevision: string;
  gitCommitSha: string;
  startupTime: string;
  storage: {
    driver: string;
    r2Configured: boolean;
    bucket: string | null;
    missingEnvVars?: string[];
    requiredVarsPresent?: Record<string, boolean>;
    objectCountAndUsage?: string;
  };
  catalogBreakdown?: {
    rawFirestoreTemplatesCount: number | string;
    publicActiveTemplatesCount: number;
    adminTotalTemplatesCount: number;
    adminActiveTemplatesCount: number;
    adminInactiveTemplatesCount: number;
    deletedTombstonesCount: number;
    quarantinedTemplatesCount: number;
    catalogRevision: number;
    lastSyncAt: string;
    heroBannersTotalCount: number;
    heroBannersActiveCount: number;
    faceswapScenesTotalCount: number;
    faceswapScenesActiveCount: number;
  };
  androidBuild?: {
    packageId: string;
    versionCode: number | string;
    versionName: string;
    compileSdk: number | string;
    targetSdk: number | string;
    firebaseProjectId: string;
    firebaseProjectNumber: string;
    firebaseConfigStatus?: string;
    playStoreIconAsset: string;
  };
  chromePwa?: {
    manifestUrl: string;
    startUrl: string;
    iconUrls: string[];
    serviceWorkerUrl: string;
    cacheVersion: string;
  };
  syncParity?: {
    primaryCommitSha: string;
    provenanceSource?: string;
    secondaryCommitSha: string;
    gitBranch: string;
    sanitizedConfigFingerprint: string;
    fingerprintScope: string[];
  };
  mismatchExplanations?: Record<string, string>;
}

interface RecentApiErrorItem {
  timestamp: string;
  method: string;
  path: string;
  status: number;
}

interface SystemHealthData {
  status: string;
  timestamp: string;
  uptimeSeconds: number;
  firestore: {
    status: string;
    latencyMs: number;
    projectId: string | null;
    databaseId: string | null;
  };
  storage: {
    driver: string;
    r2Configured: boolean;
    bucket: string | null;
  };
  memory: {
    rssMb: number;
    heapUsedMb: number;
    heapTotalMb: number;
  };
  recentErrorsCount: number;
  recentErrorsWindowMinutes?: number;
  telemetryStartedAt?: string;
  actualObservedSeconds?: number;
  windowScope?: string;
  windowCoverageStatus?: string;
  recentApiErrors?: RecentApiErrorItem[];
}

interface VersionData {
  commitSha: string;
  gitBranch?: string;
  buildTime: string;
  cloudRunRevision: string;
  cloudRunRegion?: string;
  catalogueStatus: string;
  catalogRevision: number;
  lastSyncAt?: string;
  templateCount: number;
  faceswapSceneCount: number;
  databaseMode: string;
  databaseGuardBlocked?: boolean;
}

interface AdminLogItem {
  id: string;
  actorEmail: string;
  action: string;
  targetId: string;
  details: string;
  timestamp: string;
}

interface DiagnosticProbeResultItem {
  id: string;
  name: string;
  category: string;
  status: string;
  severity: string;
  testType?: string;
  endpointOrProvider: string;
  actualResult: string;
  failureReason?: string;
  durationMs: number;
}

interface DiagnosticRunRecord {
  runId: string;
  timestamp: string;
  environment: string;
  commitSha: string;
  cloudRunRevision: string;
  overallStatus: string;
  stats: {
    total: number;
    passed: number;
    failed: number;
    blocked: number;
    warning: number;
  };
  results: DiagnosticProbeResultItem[];
}

interface MonitoringAlertItem {
  id: string;
  vector?: string;
  severity?: string;
  message?: string;
  title?: string;
  resolved?: boolean;
  timestamp: string;
  safeTraceId?: string;
  source?: string;
  templateId?: string;
  templateTitle?: string;
  provider?: string;
  adapter?: string;
  model?: string;
  generationId?: string;
  errorStage?: string;
  errorCode?: string;
  rootCause?: string;
  recommendedAction?: string;
  correlationId?: string;
  endpoint?: string;
  occurrenceCount?: number;
  resolvedBy?: string;
}

interface UserActivityData {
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
  recentDailySessions: Array<{
    dateKey: string;
    visitorSessions: number;
    guestSessions: number;
    retentionDays?: number;
    updatedAt?: string;
  }>;
  registeredUsers: Array<{
    id: string;
    name: string;
    email: string;
    role: string;
    createdAt: string;
    lastLoginAt?: string;
    generationCount: number;
  }>;
  dataSource: string;
  privacyAndRetention: {
    countSemantics: string;
    guestPiiStored: boolean;
    retentionDays: number;
    ttlField: string;
    ttlCollection: string;
    ttlPolicyVerification: string;
  };
}

type DashboardTab = 'gallery' | 'diagnostics' | 'health_check' | 'system_health' | 'logs' | 'user_activity' | 'feedback';

export const AdminDashboardModal: React.FC<AdminDashboardModalProps> = ({ isOpen, onClose, onOpenContentStudio }) => {
  const {
    user,
    setTemplateManagerOpen,
    setDiagnosticsModalOpen,
    templates
  } = useApp();

  const [activeTab, setActiveTab] = useState<DashboardTab>('health_check');

  // Section states & explicit error tracking (never mask failures as healthy)
  const [healthCheck, setHealthCheck] = useState<AdminHealthCheckData | null>(null);
  const [healthCheckError, setHealthCheckError] = useState<string | null>(null);

  const [systemHealth, setSystemHealth] = useState<SystemHealthData | null>(null);
  const [systemHealthError, setSystemHealthError] = useState<string | null>(null);
  const [pingingFirestore, setPingingFirestore] = useState(false);

  const [versionInfo, setVersionInfo] = useState<VersionData | null>(null);
  const [versionError, setVersionError] = useState<string | null>(null);

  const [banners, setBanners] = useState<any[] | null>(null);
  const [bannersError, setBannersError] = useState<string | null>(null);

  const [adminTemplates, setAdminTemplates] = useState<any[] | null>(null);
  const [adminTemplatesError, setAdminTemplatesError] = useState<string | null>(null);

  const [diagHistory, setDiagHistory] = useState<DiagnosticRunRecord[] | null>(null);
  const [diagHistorySource, setDiagHistorySource] = useState<string>('UNAVAILABLE');
  const [diagHistoryWarning, setDiagHistoryWarning] = useState<string | null>(null);
  const [diagHistoryError, setDiagHistoryError] = useState<string | null>(null);

  const [alerts, setAlerts] = useState<MonitoringAlertItem[] | null>(null);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [readinessData, setReadinessData] = useState<any | null>(null);
  const [readinessError, setReadinessError] = useState<string | null>(null);

  const [submissionUnknownList, setSubmissionUnknownList] = useState<any[]>([]);
  const [submissionUnknownLoading, setSubmissionUnknownLoading] = useState(false);
  const [submissionUnknownError, setSubmissionUnknownError] = useState<string | null>(null);
  const [reconcilingGenId, setReconcilingGenId] = useState<string | null>(null);
  const [reconcileInputs, setReconcileInputs] = useState<Record<string, { jobId: string; videoUrl: string; note: string }>>({});

  const [cacheStats, setCacheStats] = useState<MediaCacheTelemetry | null>(null);
  const [queueStats, setQueueStats] = useState<QueueStats | null>(null);

  const [logs, setLogs] = useState<AdminLogItem[]>([]);
  const [totalLogs, setTotalLogs] = useState<number | null>(null);
  const [logPage, setLogPage] = useState(0);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);

  const [userActivity, setUserActivity] = useState<UserActivityData | null>(null);
  const [userActivityLoading, setUserActivityLoading] = useState(false);
  const [userActivityError, setUserActivityError] = useState<string | null>(null);

  const [customerFeedback, setCustomerFeedback] = useState<CustomerFeedback[]>([]);
  const [customerFeedbackLoading, setCustomerFeedbackLoading] = useState(false);
  const [customerFeedbackError, setCustomerFeedbackError] = useState<string | null>(null);
  const [contentReports, setContentReports] = useState<Array<{
    id: string;
    generationId: string;
    userId?: string;
    templateId?: string;
    workflow?: string;
    consentSource?: string;
    reason: string;
    details?: string;
    status?: 'OPEN' | 'IN_REVIEW' | 'ACTIONED' | 'DISMISSED';
    timestamp: string;
    reviewedBy?: string;
    reviewedAt?: string;
    adminNote?: string;
  }>>([]);
  const [reviewingReportId, setReviewingReportId] = useState<string | null>(null);
  const [reportNoteDrafts, setReportNoteDrafts] = useState<Record<string, string>>({});
  const [contentReportsError, setContentReportsError] = useState<string | null>(null);
  const [markingFeedbackId, setMarkingFeedbackId] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [copyJsonStatus, setCopyJsonStatus] = useState<'idle' | 'copied' | 'failed'>('idle');

  const logPageRef = useRef(0);
  logPageRef.current = logPage;
  const pageSize = 15;

  const getHeaders = useCallback((): Record<string, string> => {
    const token = getStoredSessionToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, []);

  const fetchHealthCheck = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/health-check', { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setHealthCheck(data);
        setHealthCheckError(null);
      } else {
        const errData = await res.json().catch(() => ({}));
        setHealthCheck(null);
        setHealthCheckError(errData?.error || `HTTP ${res.status}`);
      }
    } catch (err: any) {
      setHealthCheck(null);
      setHealthCheckError(err?.message || 'Network error');
    }
  }, [getHeaders]);

  const fetchSystemHealth = useCallback(async () => {
    setPingingFirestore(true);
    try {
      const res = await fetch('/api/admin/system-health', { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setSystemHealth(data);
        setSystemHealthError(null);
      } else {
        const errData = await res.json().catch(() => ({}));
        setSystemHealth(null);
        setSystemHealthError(errData?.error || `HTTP ${res.status}`);
      }
    } catch (err: any) {
      setSystemHealth(null);
      setSystemHealthError(err?.message || 'Network error');
    } finally {
      setPingingFirestore(false);
    }
  }, [getHeaders]);

  const fetchCatalogAndVersion = useCallback(async () => {
    await Promise.all([
      (async () => {
        try {
          const res = await fetch('/api/version', { cache: 'no-store' });
          if (res.ok) {
            setVersionInfo(await res.json());
            setVersionError(null);
          } else {
            setVersionInfo(null);
            setVersionError(`HTTP ${res.status}`);
          }
        } catch (err: any) {
          setVersionInfo(null);
          setVersionError(err?.message || 'Network error');
        }
      })(),
      (async () => {
        try {
          const res = await fetch('/api/banners', { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            setBanners(Array.isArray(data?.banners) ? data.banners : []);
            setBannersError(null);
          } else {
            setBanners(null);
            setBannersError(`HTTP ${res.status}`);
          }
        } catch (err: any) {
          setBanners(null);
          setBannersError(err?.message || 'Network error');
        }
      })(),
      (async () => {
        try {
          const res = await fetch('/api/admin/templates', { headers: getHeaders() });
          if (res.ok) {
            const data = await res.json();
            setAdminTemplates(Array.isArray(data?.templates) ? data.templates : []);
            setAdminTemplatesError(null);
          } else {
            const errData = await res.json().catch(() => ({}));
            setAdminTemplates(null);
            setAdminTemplatesError(errData?.error || `HTTP ${res.status}`);
          }
        } catch (err: any) {
          setAdminTemplates(null);
          setAdminTemplatesError(err?.message || 'Network error');
        }
      })()
    ]);
  }, [getHeaders]);

  const fetchDiagnosticsSummary = useCallback(async () => {
    await Promise.all([
      (async () => {
        try {
          const res = await fetch('/api/admin/diagnostics/history', { headers: getHeaders() });
          if (res.ok) {
            const data = await res.json();
            setDiagHistory(Array.isArray(data?.history) ? data.history : []);
            setDiagHistorySource(data?.source || 'UNAVAILABLE');
            setDiagHistoryWarning(data?.warning || null);
            setDiagHistoryError(null);
          } else {
            const errData = await res.json().catch(() => ({}));
            setDiagHistory(null);
            setDiagHistorySource('UNAVAILABLE');
            setDiagHistoryError(errData?.error || `HTTP ${res.status}`);
          }
        } catch (err: any) {
          setDiagHistory(null);
          setDiagHistorySource('UNAVAILABLE');
          setDiagHistoryError(err?.message || 'Network error');
        }
      })(),
      (async () => {
        try {
          const res = await fetch('/api/admin/monitoring/alerts', { headers: getHeaders() });
          if (res.ok) {
            const data = await res.json();
            const rawAlerts = data?.alerts;
            if (Array.isArray(rawAlerts)) {
              setAlerts(rawAlerts);
            } else if (rawAlerts && Array.isArray(rawAlerts.active)) {
              setAlerts(rawAlerts.active);
            } else {
              setAlerts([]);
            }
            setAlertsError(null);
          } else {
            const errData = await res.json().catch(() => ({}));
            setAlerts(null);
            setAlertsError(errData?.error || `HTTP ${res.status}`);
          }
        } catch (err: any) {
          setAlerts(null);
          setAlertsError(err?.message || 'Network error');
        }
      })(),
      (async () => {
        try {
          const res = await fetch('/api/admin/readiness/matrix', { headers: getHeaders() });
          if (res.ok) {
            const data = await res.json();
            setReadinessData(data);
            setReadinessError(null);
          } else {
            const errData = await res.json().catch(() => ({}));
            setReadinessData(null);
            setReadinessError(errData?.error || `HTTP ${res.status}`);
          }
        } catch (err: any) {
          setReadinessData(null);
          setReadinessError(err?.message || 'Network error');
        }
      })(),
      (async () => {
        setSubmissionUnknownLoading(true);
        try {
          const res = await fetch('/api/admin/generations/submission-unknown', { headers: getHeaders() });
          if (res.ok) {
            const data = await res.json();
            setSubmissionUnknownList(Array.isArray(data?.items) ? data.items : []);
            setSubmissionUnknownError(null);
          } else {
            const errData = await res.json().catch(() => ({}));
            setSubmissionUnknownError(errData?.error || `HTTP ${res.status}`);
          }
        } catch (err: any) {
          setSubmissionUnknownError(err?.message || 'Network error');
        } finally {
          setSubmissionUnknownLoading(false);
        }
      })()
    ]);
  }, [getHeaders]);

  const handleReconcileUnknownGeneration = useCallback(async (
    genId: string,
    action: 'attach_provider_job' | 'completed' | 'failed_uncharged'
  ) => {
    setReconcilingGenId(genId);
    setSubmissionUnknownError(null);
    const input = reconcileInputs[genId] || { jobId: '', videoUrl: '', note: '' };
    try {
      const res = await fetch(`/api/admin/generations/${encodeURIComponent(genId)}/reconcile-unknown`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getHeaders()
        },
        body: JSON.stringify({
          action,
          ...(action === 'attach_provider_job' && input.jobId.trim()
            ? input.jobId.trim().startsWith('http')
              ? { providerStatusUrl: input.jobId.trim() }
              : { providerRequestId: input.jobId.trim() }
            : {}),
          ...(action === 'completed' && input.videoUrl.trim() ? { resultVideoUrl: input.videoUrl.trim() } : {}),
          ...(input.note.trim() ? { note: input.note.trim() } : {})
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `Reconciliation failed (HTTP ${res.status})`);
      }
      await fetchDiagnosticsSummary();
    } catch (err: any) {
      setSubmissionUnknownError(err?.message || 'Failed to reconcile generation');
    } finally {
      setReconcilingGenId(null);
    }
  }, [getHeaders, reconcileInputs, fetchDiagnosticsSummary]);

  const fetchLogs = useCallback(async (page: number) => {
    setLogsLoading(true);
    try {
      const offset = page * pageSize;
      const res = await fetch(`/api/admin/logs?limit=${pageSize}&offset=${offset}`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setLogs(Array.isArray(data.logs) ? data.logs : []);
        setTotalLogs(typeof data.total === 'number' ? data.total : 0);
        setLogsError(null);
      } else {
        const errData = await res.json().catch(() => ({}));
        setLogs([]);
        setTotalLogs(null);
        setLogsError(errData?.error || `HTTP ${res.status}`);
      }
    } catch (err: any) {
      setLogs([]);
      setTotalLogs(null);
      setLogsError(err?.message || 'Network error');
    } finally {
      setLogsLoading(false);
    }
  }, [getHeaders]);

  const loadClientMediaStats = useCallback(async () => {
    try {
      setQueueStats(getQueueStats());
      const stats = await mediaCacheStorage.getStats();
      setCacheStats(stats);
    } catch {
      setCacheStats(null);
      setQueueStats(null);
    }
  }, []);

  const fetchCustomerFeedback = useCallback(async () => {
    setCustomerFeedbackLoading(true);
    try {
      fetch('/api/admin/reports', { headers: getHeaders() })
        .then((r) => r.json().catch(() => ({})))
        .then((d) => { if (d?.success && Array.isArray(d.reports)) setContentReports(d.reports); })
        .catch(() => {});
      const res = await fetch('/api/admin/feedback', { headers: getHeaders() });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setCustomerFeedback(Array.isArray(data.feedback) ? data.feedback : []);
        setCustomerFeedbackError(null);
      } else {
        setCustomerFeedbackError(data?.error || `HTTP ${res.status}`);
      }
    } catch (err: any) {
      setCustomerFeedbackError(err?.message || 'Network error loading feedback');
    } finally {
      setCustomerFeedbackLoading(false);
    }
  }, [getHeaders]);

  const handleReviewContentReport = useCallback(async (
    reportId: string,
    status: 'IN_REVIEW' | 'ACTIONED' | 'DISMISSED'
  ) => {
    setReviewingReportId(reportId);
    setContentReportsError(null);
    try {
      const adminNote = (reportNoteDrafts[reportId] || '').trim() || undefined;
      const res = await fetch(`/api/admin/reports/${encodeURIComponent(reportId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...getHeaders() },
        body: JSON.stringify({ status, adminNote })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.report) {
        setContentReports((prev) => prev.map((r) => (r.id === reportId ? { ...r, ...data.report } : r)));
        setReportNoteDrafts((prev) => {
          const next = { ...prev };
          delete next[reportId];
          return next;
        });
      } else {
        setContentReportsError(data?.error || `Could not update report (HTTP ${res.status})`);
      }
    } catch (err: any) {
      setContentReportsError(err?.message || 'Network error updating report status');
    } finally {
      setReviewingReportId(null);
    }
  }, [getHeaders, reportNoteDrafts]);

  const handleMarkFeedbackReviewed = useCallback(async (feedbackId: string) => {
    setMarkingFeedbackId(feedbackId);
    try {
      const res = await fetch(`/api/admin/feedback/${encodeURIComponent(feedbackId)}/review`, {
        method: 'PATCH',
        headers: getHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.feedback) {
        setCustomerFeedback((prev) =>
          prev.map((item) => (item.id === feedbackId ? data.feedback : item))
        );
        setCustomerFeedbackError(null);
      } else {
        setCustomerFeedbackError(data?.error || `Failed to update feedback (${res.status})`);
      }
    } catch (err: any) {
      setCustomerFeedbackError(err?.message || 'Network error updating feedback');
    } finally {
      setMarkingFeedbackId(null);
    }
  }, [getHeaders]);

  const fetchUserActivity = useCallback(async () => {
    setUserActivityLoading(true);
    try {
      const res = await fetch('/api/admin/activity', { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setUserActivity(data);
        setUserActivityError(null);
      } else {
        const errData = await res.json().catch(() => ({}));
        setUserActivity(null);
        setUserActivityError(errData?.error || `HTTP ${res.status}`);
      }
    } catch (err: any) {
      setUserActivity(null);
      setUserActivityError(err?.message || 'Network error');
    } finally {
      setUserActivityLoading(false);
    }
  }, [getHeaders]);

  const handleResolveMonitoringAlert = useCallback(async (alertId: string) => {
    try {
      await fetch('/api/admin/monitoring/resolve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getHeaders()
        },
        body: JSON.stringify({ alertId })
      });
      await fetchDiagnosticsSummary();
    } catch (e) {
      console.error('[AdminDashboard Resolve Alert Error]:', e);
    }
  }, [getHeaders, fetchDiagnosticsSummary]);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([
      fetchHealthCheck(),
      fetchSystemHealth(),
      fetchCatalogAndVersion(),
      fetchDiagnosticsSummary(),
      fetchLogs(logPageRef.current),
      fetchUserActivity(),
      loadClientMediaStats()
    ]);
    setLoading(false);
  }, [
    fetchHealthCheck,
    fetchSystemHealth,
    fetchCatalogAndVersion,
    fetchDiagnosticsSummary,
    fetchLogs,
    fetchUserActivity,
    loadClientMediaStats
  ]);

  useEffect(() => {
    if (isOpen) {
      refreshAll();
    }
  }, [isOpen, refreshAll]);

  const onCloseRef = useRef(onClose);
  const activeTabRef = useRef(activeTab);
  onCloseRef.current = onClose;
  activeTabRef.current = activeTab;

  // Scoped Android hardware / browser Back handling while Admin Dashboard is open (never logs out)
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const sentinelKey = '__luminaAdminDashboardGuard';
    let pushedGuard = false;
    try {
      window.history.pushState({ ...(window.history.state || {}), [sentinelKey]: true }, '');
      pushedGuard = true;
    } catch {}

    const handlePopState = () => {
      if (activeTabRef.current !== 'gallery') {
        setActiveTab('gallery');
        try {
          window.history.pushState({ ...(window.history.state || {}), [sentinelKey]: true }, '');
        } catch {}
        return;
      }
      pushedGuard = false;
      onCloseRef.current();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      if (pushedGuard) {
        try {
          if (window.history.state && window.history.state[sentinelKey]) {
            window.history.replaceState({ ...window.history.state, [sentinelKey]: false }, '');
          }
        } catch {}
      }
    };
  }, [isOpen]);

  const handleDashboardBack = () => {
    if (activeTab !== 'gallery') {
      setActiveTab('gallery');
      return;
    }
    onClose();
  };

  // Derived genuine values (NO hardcoded HEALTHY, VERIFIED, 5, or c2f21a6)
  const clientProjectId = healthCheck?.clientFirebase?.projectId || (firebaseConfig as any).projectId || 'UNAVAILABLE';
  const clientDatabaseId =
    healthCheck?.clientFirebase?.firestoreDatabaseId ||
    (firebaseConfig as any).firestoreDatabaseId ||
    '(default)';
  const backendProjectId = healthCheck
    ? healthCheck.adminSdk.initialized
      ? healthCheck.adminSdk.projectId || 'UNAVAILABLE'
      : 'NOT_CONNECTED'
    : 'NOT_VERIFIED';
  const backendDatabaseId = healthCheck
    ? healthCheck.adminSdk.initialized
      ? healthCheck.adminSdk.databaseId || healthCheck.databaseId || '(default)'
      : 'NOT_CONNECTED'
    : 'NOT_VERIFIED';

  const projectParityStatus = !healthCheck
    ? 'NOT_VERIFIED'
    : !healthCheck.adminSdk.initialized
    ? 'DISCONNECTED'
    : clientProjectId === backendProjectId
    ? 'MATCH'
    : 'MISMATCH';

  const databaseParityStatus = !healthCheck
    ? 'NOT_VERIFIED'
    : !healthCheck.adminSdk.initialized
    ? 'DISCONNECTED'
    : clientDatabaseId === backendDatabaseId
    ? 'MATCH'
    : 'MISMATCH';

  const commitShaValue = healthCheck?.gitCommitSha || versionInfo?.commitSha || 'UNAVAILABLE';
  const cloudRunRevValue = healthCheck?.cloudRunRevision || versionInfo?.cloudRunRevision || 'UNAVAILABLE';
  const appEnvValue = healthCheck?.environment || 'UNAVAILABLE';
  const appVersionValue = healthCheck?.appVersion || 'UNAVAILABLE';
  const buildTimeValue = versionInfo?.buildTime || healthCheck?.startupTime || 'UNAVAILABLE';

  const activeBannersCount = banners !== null ? banners.filter((b) => b?.isActive !== false).length : null;
  const totalBannersCount = banners !== null ? banners.length : null;
  const adminActiveTemplatesCount = adminTemplates !== null ? adminTemplates.filter((t) => t?.isActive !== false).length : null;
  const adminInactiveTemplatesCount = adminTemplates !== null ? adminTemplates.filter((t) => t?.isActive === false).length : null;
  const latestDiagRun = diagHistory && diagHistory.length > 0 ? diagHistory[0] : null;
  const activeAlertsList = alerts ? alerts.filter((a) => !a.resolved) : null;

  // Compute genuine unresolved warnings & mismatches
  const warningsAndMismatches: string[] = [];
  if (healthCheckError) warningsAndMismatches.push(`Health Check Endpoint Failed: ${healthCheckError}`);
  if (systemHealthError) warningsAndMismatches.push(`System Health Endpoint Failed: ${systemHealthError}`);
  if (versionError) warningsAndMismatches.push(`Version Endpoint Failed: ${versionError}`);
  if (bannersError) warningsAndMismatches.push(`Banners Endpoint Failed: ${bannersError}`);
  if (adminTemplatesError) warningsAndMismatches.push(`Admin Templates Endpoint Failed: ${adminTemplatesError}`);
  if (diagHistoryError) warningsAndMismatches.push(`Diagnostics History Endpoint Failed: ${diagHistoryError}`);
  if (logsError) warningsAndMismatches.push(`Admin Logs Endpoint Failed: ${logsError}`);
  if (projectParityStatus === 'MISMATCH') {
    warningsAndMismatches.push(`Firebase Project ID Mismatch: Client=${clientProjectId} vs Backend=${backendProjectId}`);
  }
  if (databaseParityStatus === 'MISMATCH') {
    warningsAndMismatches.push(`Firestore Database ID Mismatch: Client=${clientDatabaseId} vs Backend=${backendDatabaseId}`);
  }
  if (healthCheck?.envOverride?.blocked || healthCheck?.adminSdk?.blocked) {
    warningsAndMismatches.push(
      `CRITICAL_BLOCKED: ${healthCheck.envOverride?.blockedReason || healthCheck.adminSdk?.blockedReason || 'Invalid Firestore database override detected'}`
    );
  } else if (healthCheck && !healthCheck.adminSdk.initialized) {
    warningsAndMismatches.push('Firebase Admin SDK is NOT initialized on backend.');
  }
  if (commitShaValue === 'UNVERIFIED/BLOCKED' || commitShaValue === 'UNAVAILABLE' || commitShaValue === 'UNKNOWN') {
    warningsAndMismatches.push(`Git Commit SHA unavailable in runtime (${commitShaValue}).`);
  }
  if (healthCheck && !healthCheck.storage.r2Configured) {
    const missing = healthCheck.storage.missingEnvVars?.length
      ? ` (missing: ${healthCheck.storage.missingEnvVars.join(', ')})`
      : '';
    warningsAndMismatches.push(`Cloudflare R2 not configured${missing}; active driver=${healthCheck.storage.driver}.`);
  }
  if (systemHealth && systemHealth.recentErrorsCount > 0) {
    const coverageNote =
      systemHealth.windowCoverageStatus === 'PARTIAL_SINCE_STARTUP' && systemHealth.actualObservedSeconds !== undefined
        ? `observed ${systemHealth.actualObservedSeconds}s since startup, instance-local`
        : `${systemHealth.recentErrorsWindowMinutes ?? 15}m, instance-local`;
    warningsAndMismatches.push(
      `${systemHealth.recentErrorsCount} API 4xx/5xx error(s) recorded (${coverageNote}).`
    );
  }
  if (latestDiagRun && (latestDiagRun.stats.failed > 0 || latestDiagRun.stats.blocked > 0)) {
    warningsAndMismatches.push(
      `Latest diagnostic run (${latestDiagRun.runId}) reported ${latestDiagRun.stats.failed} FAILED and ${latestDiagRun.stats.blocked} BLOCKED probes.`
    );
  }
  if (activeAlertsList && activeAlertsList.length > 0) {
    warningsAndMismatches.push(`${activeAlertsList.length} unresolved Cloud Monitoring alert(s) active.`);
  }

  // Generate 1-Click Complete Sanitized Diagnostic Report (Markdown + Structured JSON)
  const handleCopyReport = async (format: 'markdown' | 'json' = 'markdown') => {
    const now = new Date().toISOString();
    const activeActor = user?.email || healthCheck?.actorEmail || 'NOT_VERIFIED';
    const rawUnresolved =
      activeAlertsList && activeAlertsList.length > 0
        ? activeAlertsList
        : Array.isArray(readinessData?.unresolvedAlerts)
        ? readinessData.unresolvedAlerts
        : [];
    const unresolvedAlertsForReport = rawUnresolved.map((a: any) => normalizeAlertTo12Fields(a));
    const readinessItemsList: any[] = Array.isArray(readinessData?.items) ? readinessData.items : [];
    const fxReportStatus = readinessData?.fxStatus || 'UNAVAILABLE';
    const omniTestsList: any[] = Array.isArray(readinessData?.ownerOmniTests) ? readinessData.ownerOmniTests : [];

    const sanitizedPayload = {
      reportSchemaVersion: '3.0-sanitized',
      generatedAt: now,
      authPolicy: (healthCheck as any)?.authPolicy || AUTH_POLICY,
      applicationAndBuild: {
        environment: appEnvValue,
        appVersion: appVersionValue,
        gitCommitSha: commitShaValue,
        gitBranch: healthCheck?.gitBranch || versionInfo?.gitBranch || 'BLOCKED (no .git metadata in runtime)',
        cloudRunRevision: cloudRunRevValue,
        cloudRunRegion: healthCheck?.cloudRunRegion || versionInfo?.cloudRunRegion || 'UNAVAILABLE',
        buildTimestamp: buildTimeValue,
        uptimeSeconds: systemHealth ? systemHealth.uptimeSeconds : 'UNAVAILABLE'
      },
      firebaseAndAuth: {
        firebaseProjectName: healthCheck?.firebaseProjectName || 'AI Prime Studio',
        firebaseProjectNumber: healthCheck?.firebaseProjectNumber || '855598524398',
        clientProjectId,
        clientDatabaseId,
        clientAuthDomain: healthCheck?.clientFirebase?.authDomain || (firebaseConfig as any).authDomain || 'UNAVAILABLE',
        adminSdkInitialized: healthCheck ? healthCheck.adminSdk.initialized : 'NOT_VERIFIED',
        adminSdkProjectId: backendProjectId,
        adminSdkDatabaseId: backendDatabaseId,
        firestoreConnectionSource: healthCheck?.firestoreConnectionSource || 'UNAVAILABLE',
        runtimeServiceAccountEmail: healthCheck?.runtimeServiceAccountEmail || 'UNAVAILABLE',
        envOverride: healthCheck?.envOverride || 'UNAVAILABLE',
        projectParity: projectParityStatus,
        databaseParity: databaseParityStatus,
        firestoreMode: healthCheck?.firestoreMode || 'NOT_VERIFIED',
        sessionPersistence: healthCheck?.sessionPersistence || 'NOT_VERIFIED',
        actorEmail: activeActor,
        authorizedAdminEmails: AUTHORIZED_ADMIN_EMAILS
      },
      catalogue: {
        catalogueStatus: versionInfo?.catalogueStatus || 'UNAVAILABLE',
        catalogRevision: healthCheck?.catalogBreakdown?.catalogRevision ?? versionInfo?.catalogRevision ?? 'UNAVAILABLE',
        lastSyncAt: healthCheck?.catalogBreakdown?.lastSyncAt || versionInfo?.lastSyncAt || 'UNAVAILABLE',
        rawFirestoreTemplatesCount: healthCheck?.catalogBreakdown?.rawFirestoreTemplatesCount ?? 'UNAVAILABLE',
        publicActiveTemplatesCount: templates.length,
        adminTotalTemplatesCount: adminTemplates !== null ? adminTemplates.length : (healthCheck?.catalogBreakdown?.adminTotalTemplatesCount ?? 'UNAVAILABLE'),
        adminActiveTemplatesCount: adminActiveTemplatesCount ?? healthCheck?.catalogBreakdown?.adminActiveTemplatesCount ?? 'UNAVAILABLE',
        adminInactiveTemplatesCount: adminInactiveTemplatesCount ?? healthCheck?.catalogBreakdown?.adminInactiveTemplatesCount ?? 'UNAVAILABLE',
        deletedTombstonesCount: healthCheck?.catalogBreakdown?.deletedTombstonesCount ?? 'UNAVAILABLE',
        quarantinedTemplatesCount: healthCheck?.catalogBreakdown?.quarantinedTemplatesCount ?? 'UNAVAILABLE',
        activeHeroBannersCount: activeBannersCount ?? healthCheck?.catalogBreakdown?.heroBannersActiveCount ?? 'UNAVAILABLE',
        totalHeroBannersCount: totalBannersCount ?? healthCheck?.catalogBreakdown?.heroBannersTotalCount ?? 'UNAVAILABLE',
        faceswapScenesTotalCount: healthCheck?.catalogBreakdown?.faceswapScenesTotalCount ?? versionInfo?.faceswapSceneCount ?? 'UNAVAILABLE',
        faceswapScenesActiveCount: healthCheck?.catalogBreakdown?.faceswapScenesActiveCount ?? 'UNAVAILABLE'
      },
      savedDiagnosticHistorySnapshot: latestDiagRun
        ? {
            snapshotType: 'ARCHIVED_HISTORY_SNAPSHOT (not automatically re-executed on report copy)',
            source: diagHistorySource,
            runId: latestDiagRun.runId,
            recordedAt: latestDiagRun.timestamp,
            overallStatus: latestDiagRun.overallStatus,
            stats: latestDiagRun.stats,
            probes: latestDiagRun.results.map((r) => ({
              id: r.id,
              name: r.name,
              category: r.category,
              status: r.status,
              testType: r.testType || 'LIVE_PROBE',
              durationMs: r.durationMs,
              endpointOrProvider: r.endpointOrProvider,
              failureReason: r.failureReason || null
            }))
          }
        : {
            snapshotType: 'NONE',
            status: diagHistoryError ? 'UNAVAILABLE' : 'NOT_TESTED',
            error: diagHistoryError || null,
            note: 'No diagnostic run found in history. Trigger Execute Full Audit in Diagnostics Modal for a fresh live run.'
          },
      storageAndMediaCache: {
        storageDriver: healthCheck?.storage?.driver || systemHealth?.storage?.driver || 'UNAVAILABLE',
        r2Configured: healthCheck ? healthCheck.storage.r2Configured : 'NOT_VERIFIED',
        r2Bucket: healthCheck?.storage?.bucket || systemHealth?.storage?.bucket || 'UNAVAILABLE',
        r2RequiredVarsPresent: healthCheck?.storage?.requiredVarsPresent || 'UNAVAILABLE',
        r2StorageUsageAndObjectCount: healthCheck?.storage?.objectCountAndUsage || 'NOT_INSTRUMENTED',
        clientMediaCache: cacheStats
          ? {
              storedMb: Number((cacheStats.totalBytesStored / (1024 * 1024)).toFixed(2)),
              cachedItemCount: cacheStats.itemCount,
              hitCount: cacheStats.hitCount,
              missCount: cacheStats.missCount,
              evictionCount: cacheStats.evictionCount,
              inMemoryQueueCacheSize: queueStats?.cacheSize ?? 'UNAVAILABLE',
              pendingDownloads: queueStats?.pendingCount ?? 'UNAVAILABLE',
              activeDownloads: queueStats?.activeCount ?? 'UNAVAILABLE',
              isDataSaver: queueStats?.isDataSaver ?? 'UNAVAILABLE'
            }
          : 'UNAVAILABLE'
      },
      androidAndPwa: {
        androidBuild: healthCheck?.androidBuild || 'UNAVAILABLE',
        chromePwa: healthCheck?.chromePwa || 'UNAVAILABLE',
        syncParity: healthCheck?.syncParity || 'UNAVAILABLE'
      },
      backendApiAndHealth: {
        serverStatus: systemHealth?.status || (systemHealthError ? 'ERROR' : 'NOT_VERIFIED'),
        firestoreStatus: systemHealth?.firestore?.status || 'NOT_VERIFIED',
        firestoreLatencyMs:
          systemHealth && systemHealth.firestore.latencyMs >= 0 ? systemHealth.firestore.latencyMs : 'UNAVAILABLE',
        memoryRssMb: systemHealth?.memory?.rssMb ?? 'UNAVAILABLE',
        memoryHeapUsedMb: systemHealth?.memory?.heapUsedMb ?? 'UNAVAILABLE',
        memoryHeapTotalMb: systemHealth?.memory?.heapTotalMb ?? 'UNAVAILABLE',
        recentErrorsCount: systemHealth ? systemHealth.recentErrorsCount : 'UNAVAILABLE',
        recentErrorsWindowMinutes: systemHealth?.recentErrorsWindowMinutes ?? 'UNAVAILABLE',
        actualObservedSeconds: systemHealth?.actualObservedSeconds ?? 'UNAVAILABLE',
        windowCoverageStatus: systemHealth?.windowCoverageStatus ?? 'UNAVAILABLE',
        windowScope: systemHealth?.windowScope ?? 'UNAVAILABLE',
        recentApiErrors: systemHealth?.recentApiErrors || [],
        activeMonitoringAlertsCount: unresolvedAlertsForReport.length
      },
      liveUsdInrFx: fxReportStatus,
      perTemplateReadinessMatrix: {
        summary: readinessData?.summary || 'UNAVAILABLE',
        error: readinessError || null,
        items: readinessItemsList
      },
      unresolvedMonitoringAlerts: {
        count: unresolvedAlertsForReport.length,
        items: unresolvedAlertsForReport.map((a: any) => ({
          id: a.id,
          vector: a.vector,
          severity: a.severity,
          source: a.source,
          title: a.title,
          message: a.message,
          projectDatabaseService: a.projectDatabaseService,
          templateId: a.templateId || null,
          templateTitle: a.templateTitle || null,
          provider: a.provider,
          adapter: a.adapter,
          model: a.model,
          generationId: a.generationId || null,
          apiKeyAccessStatus: a.apiKeyAccessStatus,
          billingQuotaEntitlementStatus: a.billingQuotaEntitlementStatus,
          httpStatus: a.httpStatus,
          errorStage: a.errorStage || 'runtime',
          errorCode: a.errorCode || null,
          rootCause: a.rootCause || null,
          recommendedAction: a.recommendedAction || null,
          ownerAction: a.ownerAction || null,
          officialSetupUrl: a.officialSetupUrl || null,
          correlationId: a.correlationId || a.safeTraceId || a.id,
          occurrenceCount: a.occurrenceCount || 1,
          timestamp: a.timestamp
        }))
      },
      ownerOmniManualTests: omniTestsList,
      recentAdminLogs: {
        totalLogs: totalLogs ?? 'UNAVAILABLE',
        shownCount: logs.length,
        entries: logs.map((l) => ({
          timestamp: l.timestamp,
          actorEmail: l.actorEmail,
          action: l.action,
          targetId: l.targetId,
          details: l.details
        }))
      },
      mismatchExplanations: healthCheck?.mismatchExplanations || {},
      warningsAndMismatches: warningsAndMismatches.length > 0 ? warningsAndMismatches : ['None detected in current checks']
    };

    const reportMarkdown = `# AI PRIME STUDIO — SANITIZED DIAGNOSTIC REPORT
Generated At: ${now}
Actor Email: ${activeActor}

## 1. APPLICATION, RUNTIME & BUILD
- Environment: ${appEnvValue}
- App Version: ${appVersionValue}
- Git Commit SHA: ${commitShaValue}
- Git Branch: ${healthCheck?.gitBranch || versionInfo?.gitBranch || 'BLOCKED (no .git metadata in runtime)'}
- Cloud Run Revision: ${cloudRunRevValue}
- Cloud Run Region: ${healthCheck?.cloudRunRegion || versionInfo?.cloudRunRegion || 'UNAVAILABLE'}
- Startup Timestamp: ${buildTimeValue}
- Server Uptime: ${systemHealth ? `${Math.floor(systemHealth.uptimeSeconds / 60)} min (${systemHealth.uptimeSeconds}s)` : 'UNAVAILABLE'}

## 2. FIREBASE, DATABASE LOCK & SERVICE ACCOUNT
- Firebase Project Name: ${healthCheck?.firebaseProjectName || 'AI Prime Studio'}
- Firebase Project ID (Web / Backend): ${clientProjectId} / ${backendProjectId} (Parity: ${projectParityStatus})
- Firebase Project Number: ${healthCheck?.firebaseProjectNumber || '855598524398'}
- Client Database ID: ${clientDatabaseId}
- Backend Admin SDK Database ID: ${backendDatabaseId} (Parity: ${databaseParityStatus})
- FIRESTORE_DATABASE_ID Override: ${healthCheck?.envOverride ? `${healthCheck.envOverride.status} (raw=${healthCheck.envOverride.rawValue}, effective=${healthCheck.envOverride.effectiveDatabaseId})` : 'UNAVAILABLE'}
- Runtime Service Account Email: ${healthCheck?.runtimeServiceAccountEmail || 'UNAVAILABLE'}
- Firestore Connection Source: ${healthCheck?.firestoreConnectionSource || 'UNAVAILABLE'}
- Firestore Mode: ${healthCheck?.firestoreMode || 'NOT_VERIFIED'}
- Session Persistence: ${healthCheck?.sessionPersistence || 'NOT_VERIFIED'}
- Authorized Admin Allowlist: ${AUTHORIZED_ADMIN_EMAILS.join(', ')}

## 3. TEMPLATES, TOMBSTONES, HERO BANNERS & FACESWAP
- Catalogue Status: ${versionInfo?.catalogueStatus || 'UNAVAILABLE'} (Rev: ${healthCheck?.catalogBreakdown?.catalogRevision ?? versionInfo?.catalogRevision ?? 'UNAVAILABLE'}, Last Sync: ${healthCheck?.catalogBreakdown?.lastSyncAt || versionInfo?.lastSyncAt || 'UNAVAILABLE'})
- Raw Firestore Templates Docs: ${healthCheck?.catalogBreakdown?.rawFirestoreTemplatesCount ?? 'UNAVAILABLE'}
- Public Active Templates: ${templates.length}
- Admin Total Templates: ${adminTemplates !== null ? adminTemplates.length : (healthCheck?.catalogBreakdown?.adminTotalTemplatesCount ?? 'UNAVAILABLE')} (Active: ${adminActiveTemplatesCount ?? healthCheck?.catalogBreakdown?.adminActiveTemplatesCount ?? 'UNAVAILABLE'}, Inactive: ${adminInactiveTemplatesCount ?? healthCheck?.catalogBreakdown?.adminInactiveTemplatesCount ?? 'UNAVAILABLE'})
- Deleted Tombstones (suppressed): ${healthCheck?.catalogBreakdown?.deletedTombstonesCount ?? 'UNAVAILABLE'} | Quarantined: ${healthCheck?.catalogBreakdown?.quarantinedTemplatesCount ?? 'UNAVAILABLE'}
- Hero Banners: ${activeBannersCount ?? healthCheck?.catalogBreakdown?.heroBannersActiveCount ?? 'UNAVAILABLE'} Active / ${totalBannersCount ?? healthCheck?.catalogBreakdown?.heroBannersTotalCount ?? 'UNAVAILABLE'} Total
- FaceSwap Scenes: ${healthCheck?.catalogBreakdown?.faceswapScenesActiveCount ?? 'UNAVAILABLE'} Active / ${healthCheck?.catalogBreakdown?.faceswapScenesTotalCount ?? versionInfo?.faceswapSceneCount ?? 'UNAVAILABLE'} Total

## 4. SAVED DIAGNOSTIC RUN SNAPSHOT (HISTORY — NOT LIVE EXECUTION)
${
  latestDiagRun
    ? `- Archived Run ID: ${latestDiagRun.runId} (Recorded: ${latestDiagRun.timestamp})
- Source: ${diagHistorySource}
- Overall Status: ${latestDiagRun.overallStatus}
- Counts: ${latestDiagRun.stats.passed} PASS, ${latestDiagRun.stats.failed} FAIL, ${latestDiagRun.stats.blocked} BLOCKED, ${latestDiagRun.stats.warning} WARNING
${latestDiagRun.results.map((r) => `  - [${r.status.toUpperCase()}] ${r.name} (${r.testType || 'LIVE_PROBE'}, ${r.durationMs}ms)${r.failureReason ? ` — Reason: ${r.failureReason}` : ''}`).join('\n')}`
    : `- Status: ${diagHistoryError ? `UNAVAILABLE (${diagHistoryError})` : 'NOT_TESTED (No diagnostic run recorded yet; click Execute Full Audit for live run)'}`
}

## 5. STORAGE (CLOUDFLARE R2) & CLIENT MEDIA CACHE
- Storage Driver: ${healthCheck?.storage?.driver || systemHealth?.storage?.driver || 'UNAVAILABLE'}
- R2 Configured: ${healthCheck ? String(healthCheck.storage.r2Configured) : 'NOT_VERIFIED'}
- R2 Bucket: ${healthCheck?.storage?.bucket || systemHealth?.storage?.bucket || 'UNAVAILABLE'}
- R2 Env Flags Present: ${healthCheck?.storage?.requiredVarsPresent ? Object.entries(healthCheck.storage.requiredVarsPresent).map(([k, v]) => `${k}=${v}`).join(', ') : 'UNAVAILABLE'}
- R2 Usage / Object Count: ${healthCheck?.storage?.objectCountAndUsage || 'NOT_INSTRUMENTED'}
- Client IndexedDB Cache: ${
      cacheStats
        ? `${(cacheStats.totalBytesStored / (1024 * 1024)).toFixed(2)} MB (${cacheStats.itemCount} items, ${cacheStats.hitCount} hits / ${cacheStats.missCount} misses, ${cacheStats.evictionCount} evictions, pending=${queueStats?.pendingCount ?? 'UNAVAILABLE'}, active=${queueStats?.activeCount ?? 'UNAVAILABLE'}, dataSaver=${queueStats?.isDataSaver ? 'ON' : 'OFF'})`
        : 'UNAVAILABLE'
    }

## 6. ANDROID, CHROME PWA & CROSS-BUILDER SYNC PARITY
- Android Package: ${healthCheck?.androidBuild?.packageId || 'UNAVAILABLE'} (versionCode=${healthCheck?.androidBuild?.versionCode ?? 'N/A'}, versionName=${healthCheck?.androidBuild?.versionName || 'N/A'}, compileSdk=${healthCheck?.androidBuild?.compileSdk ?? 'N/A'}, targetSdk=${healthCheck?.androidBuild?.targetSdk ?? 'N/A'})
- Android Firebase Project: ${healthCheck?.androidBuild?.firebaseProjectId || 'UNAVAILABLE'} (#${healthCheck?.androidBuild?.firebaseProjectNumber || 'N/A'}) · Status: ${healthCheck?.androidBuild?.firebaseConfigStatus || 'UNAVAILABLE / NOT VERIFIED IN CURRENT RUNTIME'}
- Play Store 512px PNG Asset: ${healthCheck?.androidBuild?.playStoreIconAsset || 'UNAVAILABLE'}
- Chrome PWA Manifest: ${healthCheck?.chromePwa?.manifestUrl || '/manifest.webmanifest'} (SW Cache: ${healthCheck?.chromePwa?.cacheVersion || 'UNAVAILABLE'})
- Chrome PWA Icons: ${healthCheck?.chromePwa?.iconUrls?.join(', ') || 'UNAVAILABLE'}
- Primary Commit SHA: ${healthCheck?.syncParity?.primaryCommitSha || commitShaValue} (${healthCheck?.syncParity?.provenanceSource || 'runtime'})
- Secondary Commit SHA: ${healthCheck?.syncParity?.secondaryCommitSha || 'EXTERNAL_WORKSPACE'}
- Sanitized Config Fingerprint (SHA-256 prefix): ${healthCheck?.syncParity?.sanitizedConfigFingerprint || 'UNAVAILABLE'}

## 7. MISMATCH EXPLANATIONS & ROOT CAUSES
${
  healthCheck?.mismatchExplanations
    ? Object.entries(healthCheck.mismatchExplanations).map(([k, v]) => `- **${k}**: ${v}`).join('\n')
    : '- Unavailable (healthCheck payload missing)'
}

## 8. BACKEND HEALTH, LATENCY & API ERRORS
- Server Status: ${systemHealth?.status || (systemHealthError ? `ERROR (${systemHealthError})` : 'NOT_VERIFIED')}
- Firestore Health: ${systemHealth?.firestore?.status || 'NOT_VERIFIED'}
- Firestore Latency: ${systemHealth && systemHealth.firestore.latencyMs >= 0 ? `${systemHealth.firestore.latencyMs} ms` : 'UNAVAILABLE'}
- Container Memory: ${systemHealth ? `${systemHealth.memory.rssMb} MB RSS (Heap ${systemHealth.memory.heapUsedMb}/${systemHealth.memory.heapTotalMb} MB)` : 'UNAVAILABLE'}
- Recent API 4xx/5xx Errors (${systemHealth?.recentErrorsWindowMinutes ?? 15}m max · ${systemHealth?.windowCoverageStatus || 'UNAVAILABLE'}, observed ${systemHealth?.actualObservedSeconds ?? systemHealth?.uptimeSeconds ?? 'N/A'}s, ${systemHealth?.windowScope || 'instance-local'}): ${systemHealth ? systemHealth.recentErrorsCount : 'UNAVAILABLE'}
${
  systemHealth?.recentApiErrors && systemHealth.recentApiErrors.length > 0
    ? systemHealth.recentApiErrors.map((e) => `  - [${e.timestamp}] ${e.method} ${e.path} -> HTTP ${e.status}`).join('\n')
    : '  - No 4xx/5xx entries in window (or unavailable)'
}
- Active Monitoring Alerts: ${unresolvedAlertsForReport.length}

## 9. LIVE USD/INR FX & 11-COLUMN TEMPLATE READINESS MATRIX
- Live USD/INR FX: ${fxReportStatus && typeof fxReportStatus === 'object' ? `Rate=${fxReportStatus.rate ?? 'UNAVAILABLE'} | Status=${fxReportStatus.status} | Source=${fxReportStatus.source} | Expires=${fxReportStatus.expiresAt || 'N/A'}` : 'UNAVAILABLE'}
- Summary: ${readinessData?.summary ? `Total=${readinessData.summary.totalActive}, ReadyConfig=${readinessData.summary.readyConfigCount}, EvalGuarded=${readinessData.summary.guardedEvalCount}, MissingSecret=${readinessData.summary.blockedSecretCount}, FxBlocked=${readinessData.summary.blockedFxCount}, ConfigBlocked=${readinessData.summary.blockedConfigCount}` : (readinessError || 'UNAVAILABLE')}
${
  readinessItemsList.length > 0
    ? readinessItemsList
        .map(
          (it: any) =>
            `- [${it.finalStatus}] ${it.title} (${it.itemKind}:${it.id}) | Provider=${it.provider} | Adapter=${it.adapter} | Model=${it.model} | Workflow=${it.workflow} | Key=${it.apiKeyStatus} | Billing=${it.billingStatus} | Quota=${it.quotaOrBalanceStatus} | ResDur=${it.resDurVerification} | Quote=${it.quoteStatus} (${it.creditsQuoted}✦) | Test=${it.realTestStatus}${it.rootCause ? ` | RootCause=${it.rootCause}` : ''}${it.recommendedSolution ? ` | Fix=${it.recommendedSolution}` : ''}`
        )
        .join('\n')
    : '- Readiness matrix items unavailable.'
}

## 10. ALL UNRESOLVED MONITORING ALERTS — 12-FIELD FORMAT (${unresolvedAlertsForReport.length})
${
  unresolvedAlertsForReport.length > 0
    ? unresolvedAlertsForReport
        .map(
          (a: any, i: number) =>
            `${i + 1}. **What failed:** [${a.severity || 'ERROR'}] ${a.title || a.vector || 'ALERT'} — ${a.message || ''}
   - Project / Database / Service: ${a.projectDatabaseService}
   - Affected Template: ${a.templateTitle ? `${a.templateTitle} (${a.templateId || 'N/A'})` : (a.templateId || 'N/A (Platform)')}
   - Provider / Adapter / Model: ${a.provider} / ${a.adapter} / ${a.model}
   - API Key / Access Status: ${a.apiKeyAccessStatus}
   - Billing / Quota / Entitlement: ${a.billingQuotaEntitlementStatus}
   - HTTP / Error Code & Stage: HTTP=${a.httpStatus} | Code=${a.errorCode || 'N/A'} | Stage=${a.errorStage || 'runtime'} | Occurrences=${a.occurrenceCount || 1}
   - Root Cause: ${a.rootCause || 'N/A'}
   - Recommended Fix: ${a.recommendedAction || 'N/A'}
   - Next Owner Action: ${a.ownerAction || 'N/A'}
   - Official Setup / Billing URL: ${a.officialSetupUrl || 'N/A'}
   - Timestamp & Correlation ID: ${a.timestamp} | CorrID=${a.correlationId || a.safeTraceId || a.id}`
        )
        .join('\n')
    : '- No unresolved monitoring alerts.'
}

## 11. OWNER OMNI 1.2 MANUAL TEST HISTORY (${omniTestsList.length})
${
  omniTestsList.length > 0
    ? omniTestsList
        .map(
          (t: any) =>
            `- [${String(t.status || '').toUpperCase()}] ${t.id} | ${t.durationSeconds}s ${t.resolution} | Est=$${t.estimatedUsd} | ${t.createdAt}${t.error ? ` | Error=${t.error}` : ''}`
        )
        .join('\n')
    : '- No Owner Omni 1.2 manual tests executed yet.'
}

## 12. RECENT ADMIN ACTIVITY LOGS (${logs.length} of ${totalLogs ?? 'UNAVAILABLE'})
${
  logs.length > 0
    ? logs.map((l) => `- [${l.timestamp.slice(0, 19).replace('T', ' ')}] ${l.action} by ${l.actorEmail} (${l.targetId}): ${l.details}`).join('\n')
    : logsError
    ? `- UNAVAILABLE (${logsError})`
    : '- No admin activity logs recorded yet.'
}

## 13. KNOWN WARNINGS & UNRESOLVED MISMATCHES
${warningsAndMismatches.length > 0 ? warningsAndMismatches.map((w) => `- ${w}`).join('\n') : '- None detected.'}

## 14. STRUCTURED JSON DATA
\`\`\`json
${JSON.stringify(sanitizedPayload, null, 2)}
\`\`\`

Note: Strictly sanitized report. API keys, private keys, session tokens, signed URLs, and customer media are excluded.`.trim();

    const textToCopy = format === 'json' ? JSON.stringify(sanitizedPayload, null, 2) : reportMarkdown;
    let copied = false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(textToCopy);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = textToCopy;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (format === 'json') {
      setCopyJsonStatus(copied ? 'copied' : 'failed');
      setTimeout(() => setCopyJsonStatus('idle'), 2800);
    } else {
      setCopyStatus(copied ? 'copied' : 'failed');
      setTimeout(() => setCopyStatus('idle'), 2800);
    }
  };

  if (!isOpen) return null;

  const renderStatusLabel = (status: string) => {
    const map: Record<string, string> = {
      MATCH: 'text-emerald-400',
      VERIFIED: 'text-emerald-400',
      CONNECTED: 'text-emerald-400',
      FIRESTORE_SESSION_DURABLE: 'text-emerald-400',
      LIVE_CLOUD_FIRESTORE: 'text-emerald-400',
      HEALTHY: 'text-emerald-400',
      MISMATCH: 'text-rose-400',
      DISCONNECTED: 'text-rose-400',
      ERROR: 'text-rose-400',
      STANDBY_LOCAL: 'text-amber-300',
      LOCAL_FALLBACK_ONLY: 'text-amber-300',
      UNVERIFIED: 'text-amber-300',
      CRITICAL_BLOCKED: 'text-rose-400',
      NONE: 'text-emerald-400',
      MATCH_DEFAULT: 'text-emerald-400',
      NOT_VERIFIED: 'text-stone-400',
      UNAVAILABLE: 'text-stone-400'
    };
    return map[status] || 'text-stone-300';
  };

  const handleAdminBellNavigate = (target: AdminAlertJumpTarget) => {
    if (target === 'feedback' || target === 'reports') setActiveTab('feedback');
    else if (target === 'monitoring') setActiveTab('system_health');
    else setActiveTab('diagnostics');
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0c0c11] overflow-hidden">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="relative w-full h-[100dvh] bg-[#0c0c11] flex flex-col overflow-hidden"
      >
        {/* Compact Sticky Top Header Bar */}
        <div className="pt-[max(0.65rem,env(safe-area-inset-top))] pb-2.5 px-3 sm:px-6 lg:px-10 xl:px-12 pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] border-b border-white/10 bg-gradient-to-r from-[#171520] via-[#100f16] to-[#0c0c11] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={handleDashboardBack}
              aria-label={activeTab !== 'gallery' ? 'Back to Admin Overview' : 'Back to App'}
              title={activeTab !== 'gallery' ? 'Back to Admin Overview' : 'Back to App'}
              className="min-h-[40px] min-w-[40px] p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-stone-200 hover:text-white transition-colors cursor-pointer flex items-center justify-center shrink-0"
            >
              <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
            <div className="hidden sm:flex w-9 h-9 rounded-2xl bg-gradient-to-br from-[#ff9f00] to-[#ea580c] items-center justify-center shadow-lg shrink-0">
              <Shield className="w-4 h-4 text-black stroke-[2.5]" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-sm sm:text-base font-bold font-display text-white truncate">
                  Admin Dashboard
                </h3>
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#ff9f00] hidden sm:inline">
                  Dual-Admin
                </span>
              </div>
              <p className="text-[11px] text-stone-400 truncate">
                {user?.email || healthCheck?.actorEmail || 'NOT_VERIFIED'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* 1-Click Copy Diagnostic Report (Markdown) */}
            <button
              type="button"
              onClick={() => handleCopyReport('markdown')}
              className={`hidden md:flex min-h-[40px] px-3 py-2 rounded-xl border text-xs font-semibold items-center gap-1.5 transition-all cursor-pointer ${
                copyStatus === 'copied'
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                  : copyStatus === 'failed'
                  ? 'bg-rose-500/20 border-rose-400/60 text-rose-300'
                  : 'bg-gradient-to-r from-amber-500/20 to-orange-500/20 border-amber-500/45 hover:border-amber-400 text-amber-200'
              }`}
              title="Copy complete sanitized Markdown diagnostic report"
            >
              {copyStatus === 'copied' ? (
                <>
                  <Check className="w-4 h-4 text-emerald-400" />
                  <span>Report Copied!</span>
                </>
              ) : copyStatus === 'failed' ? (
                <>
                  <AlertTriangle className="w-4 h-4 text-rose-400" />
                  <span>Copy Blocked</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-amber-300" />
                  <span>Copy Diagnostic Report</span>
                </>
              )}
            </button>

            {/* 1-Click Copy Sanitized JSON Report */}
            <button
              type="button"
              onClick={() => handleCopyReport('json')}
              className={`hidden md:flex min-h-[40px] px-3 py-2 rounded-xl border text-xs font-semibold items-center gap-1.5 transition-all cursor-pointer ${
                copyJsonStatus === 'copied'
                  ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                  : copyJsonStatus === 'failed'
                  ? 'bg-rose-500/20 border-rose-400/60 text-rose-300'
                  : 'bg-sky-500/15 border-sky-500/40 hover:border-sky-400 text-sky-200'
              }`}
              title="Copy pure sanitized JSON diagnostic payload"
            >
              {copyJsonStatus === 'copied' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4 text-sky-300" />}
              <span>{copyJsonStatus === 'copied' ? 'JSON Copied!' : 'Copy JSON'}</span>
            </button>

            {/* Refresh Button */}
            <button
              type="button"
              onClick={refreshAll}
              disabled={loading}
              aria-label="Refresh Dashboard Data"
              className="min-h-[40px] min-w-[40px] p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-stone-300 hover:text-white transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center"
              title="Refresh Dashboard Data"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#ff9f00]' : ''}`} />
            </button>

            {/* Authorized-Only Admin Notification Bell */}
            <AdminNotificationBell
              isAuthorizedAdmin={Boolean(
                isOpen &&
                  user?.email &&
                  (healthCheck?.authorized === true ||
                    (AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(user.email.toLowerCase()))
              )}
              adminScopeKey={user?.id || user?.email || 'dashboard_admin'}
              onNavigate={handleAdminBellNavigate}
            />

            {/* Root Close Button */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Admin Dashboard"
              className="min-h-[40px] min-w-[40px] p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-stone-300 hover:text-white transition-colors cursor-pointer flex items-center justify-center"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Unified Scrollable Workspace (Tabs scroll away smoothly with content on mobile & desktop) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {/* Quick Export Actions on Mobile (inside scroll flow so header stays compact) */}
          <div className="flex md:hidden items-center gap-2 px-3 pt-2.5">
            <button
              type="button"
              onClick={() => handleCopyReport('markdown')}
              className="flex-1 min-h-[36px] px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1.5 bg-amber-500/15 border-amber-500/35 text-amber-200 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copyStatus === 'copied' ? 'Copied!' : 'Copy Report'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleCopyReport('json')}
              className="flex-1 min-h-[36px] px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold flex items-center justify-center gap-1.5 bg-sky-500/15 border-sky-500/35 text-sky-200 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copyJsonStatus === 'copied' ? 'Copied!' : 'Copy JSON'}</span>
            </button>
          </div>

          {/* Navigation Tabs (Inside vertical scroll flow for maximum working height) */}
          <div
            role="tablist"
            aria-label="Admin Dashboard Sections"
            className="px-3 sm:px-6 lg:px-10 xl:px-12 pt-2.5 border-b border-white/10 bg-[#08080c] flex items-center gap-1.5 overflow-x-auto no-scrollbar"
          >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'gallery'}
            onClick={() => setActiveTab('gallery')}
            className={`min-h-[44px] px-3.5 py-2 rounded-t-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 border-x border-t-2 ${
              activeTab === 'gallery'
                ? 'bg-[#181410] text-[#ff9f00] border-t-[#ff9f00] border-x-[#ff9f00]/30 shadow-inner'
                : 'text-stone-300 bg-white/[0.03] hover:bg-white/[0.07] hover:text-white border-transparent'
            }`}
          >
            <Grid className={`w-4 h-4 ${activeTab === 'gallery' ? 'text-[#ff9f00]' : 'text-[#ff9f00]/75'}`} />
            <span>Admin Gallery & Templates</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'diagnostics'}
            onClick={() => setActiveTab('diagnostics')}
            className={`min-h-[44px] px-3.5 py-2 rounded-t-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 border-x border-t-2 ${
              activeTab === 'diagnostics'
                ? 'bg-[#0d1914] text-emerald-400 border-t-emerald-400 border-x-emerald-500/30 shadow-inner'
                : 'text-stone-300 bg-white/[0.03] hover:bg-white/[0.07] hover:text-white border-transparent'
            }`}
          >
            <Cpu className={`w-4 h-4 ${activeTab === 'diagnostics' ? 'text-emerald-400' : 'text-emerald-400/75'}`} />
            <span>System Diagnostics</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'health_check'}
            onClick={() => setActiveTab('health_check')}
            className={`min-h-[44px] px-3.5 py-2 rounded-t-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 border-x border-t-2 ${
              activeTab === 'health_check'
                ? 'bg-[#19160d] text-amber-300 border-t-amber-300 border-x-amber-400/30 shadow-inner'
                : 'text-stone-300 bg-white/[0.03] hover:bg-white/[0.07] hover:text-white border-transparent'
            }`}
          >
            <Shield className={`w-4 h-4 ${activeTab === 'health_check' ? 'text-amber-300' : 'text-amber-300/75'}`} />
            <span>Admin Health Check</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'system_health'}
            onClick={() => setActiveTab('system_health')}
            className={`min-h-[44px] px-3.5 py-2 rounded-t-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 border-x border-t-2 ${
              activeTab === 'system_health'
                ? 'bg-[#0d161e] text-sky-400 border-t-sky-400 border-x-sky-500/30 shadow-inner'
                : 'text-stone-300 bg-white/[0.03] hover:bg-white/[0.07] hover:text-white border-transparent'
            }`}
          >
            <Activity className={`w-4 h-4 ${activeTab === 'system_health' ? 'text-sky-400' : 'text-sky-400/75'}`} />
            <span>System Health & Metrics</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'logs'}
            onClick={() => setActiveTab('logs')}
            className={`min-h-[44px] px-3.5 py-2 rounded-t-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 border-x border-t-2 ${
              activeTab === 'logs'
                ? 'bg-[#16101e] text-purple-400 border-t-purple-400 border-x-purple-500/30 shadow-inner'
                : 'text-stone-300 bg-white/[0.03] hover:bg-white/[0.07] hover:text-white border-transparent'
            }`}
          >
            <ScrollText className={`w-4 h-4 ${activeTab === 'logs' ? 'text-purple-400' : 'text-purple-400/75'}`} />
            <span>Admin Activity Logs</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'user_activity'}
            onClick={() => {
              setActiveTab('user_activity');
              fetchUserActivity();
            }}
            className={`min-h-[44px] px-3.5 py-2 rounded-t-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 border-x border-t-2 ${
              activeTab === 'user_activity'
                ? 'bg-[#181118] text-pink-400 border-t-pink-400 border-x-pink-500/30 shadow-inner'
                : 'text-stone-300 bg-white/[0.03] hover:bg-white/[0.07] hover:text-white border-transparent'
            }`}
          >
            <Users className={`w-4 h-4 ${activeTab === 'user_activity' ? 'text-pink-400' : 'text-pink-400/75'}`} />
            <span>User Activity</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'feedback'}
            onClick={() => {
              setActiveTab('feedback');
              fetchCustomerFeedback();
            }}
            className={`min-h-[44px] px-3.5 py-2 rounded-t-xl text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap shrink-0 border-x border-t-2 ${
              activeTab === 'feedback'
                ? 'bg-[#191510] text-amber-300 border-t-amber-400 border-x-amber-500/30 shadow-inner'
                : 'text-stone-300 bg-white/[0.03] hover:bg-white/[0.07] hover:text-white border-transparent'
            }`}
          >
            <MessageSquareHeart className={`w-4 h-4 ${activeTab === 'feedback' ? 'text-amber-300' : 'text-amber-400/75'}`} />
            <span>Customer Feedback</span>
          </button>
        </div>

        {/* Tab Body Content */}
        <div className="p-4 sm:p-6 lg:px-10 xl:px-12 pb-[max(2rem,env(safe-area-inset-bottom))] space-y-5">
          {/* TAB 1: Admin Gallery & Templates */}
          {activeTab === 'gallery' && (
            <div className="space-y-5">
              <div className="p-5 rounded-2xl bg-gradient-to-br from-[#1a1510] to-[#100f14] border border-[#ff9f00]/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h4 className="text-base font-bold text-white flex items-center gap-2">
                    <Grid className="w-4 h-4 text-[#ff9f00]" />
                    <span>Template Manager & Catalog Management</span>
                  </h4>
                  <p className="text-xs text-stone-300 mt-1 max-w-xl">
                    Add new templates from your device gallery, adjust execution prompts, set credit pricing, and manage homepage hero banners.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={fetchCatalogAndVersion}
                    disabled={loading}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-stone-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>Refresh Counts</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenContentStudio) {
                        onOpenContentStudio();
                      } else {
                        onClose();
                        setTemplateManagerOpen(true);
                      }
                    }}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-[#ff9f00] to-[#ea580c] text-black font-bold text-xs flex items-center gap-2 shadow-lg cursor-pointer hover:brightness-105"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Full Template Manager</span>
                  </button>
                </div>
              </div>

              {(adminTemplatesError || bannersError || versionError) && (
                <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    {adminTemplatesError && <div>Admin Templates Error: {adminTemplatesError}</div>}
                    {bannersError && <div>Banners API Error: {bannersError}</div>}
                    {versionError && <div>Version API Error: {versionError}</div>}
                  </div>
                </div>
              )}

              {/* Genuine Catalog Stats */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Admin Templates</span>
                  <span className="text-2xl font-bold font-mono tabular-nums text-white mt-1 block">
                    {loading && adminTemplates === null ? '...' : adminTemplates !== null ? adminTemplates.length : 'UNAVAILABLE'}
                  </span>
                  <span className="text-[11px] text-stone-400 font-mono tabular-nums mt-1 block">
                    {adminTemplates !== null
                      ? `Active ${adminActiveTemplatesCount} · Inactive ${adminInactiveTemplatesCount} · Public ${templates.length}`
                      : `Public UI: ${templates.length}`}
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Active Hero Banners</span>
                  <span className="text-2xl font-bold font-mono tabular-nums text-[#ff9f00] mt-1 block">
                    {loading && activeBannersCount === null ? '...' : activeBannersCount !== null ? activeBannersCount : 'UNAVAILABLE'}
                  </span>
                  <span className="text-[11px] text-stone-400 font-mono tabular-nums mt-1 block">
                    {totalBannersCount !== null ? `Persisted Total: ${totalBannersCount}` : 'Source: /api/banners'}
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Storage Driver</span>
                  <span
                    className={`text-sm font-bold mt-2 block truncate ${
                      healthCheck
                        ? healthCheck.storage.r2Configured
                          ? 'text-emerald-400'
                          : 'text-amber-300'
                        : 'text-stone-400'
                    }`}
                  >
                    {loading && !healthCheck
                      ? 'Checking...'
                      : healthCheck
                      ? healthCheck.storage.r2Configured
                        ? 'Cloudflare R2'
                        : healthCheck.storage.driver
                      : 'NOT_VERIFIED'}
                  </span>
                  <span className="text-[11px] text-stone-400 font-mono truncate block mt-1">
                    {healthCheck?.storage?.bucket || 'Bucket: UNAVAILABLE'}
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Catalog Status</span>
                  <span className="text-sm font-bold font-mono text-stone-200 mt-2 block">
                    {loading && !versionInfo ? 'Checking...' : versionInfo?.catalogueStatus || 'UNAVAILABLE'}
                  </span>
                  <span className="text-[11px] text-stone-400 font-mono tabular-nums block mt-1">
                    {versionInfo ? `Rev ${versionInfo.catalogRevision} · ${versionInfo.databaseMode}` : 'Source: /api/version'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: System Diagnostics */}
          {activeTab === 'diagnostics' && (
            <div className="space-y-5">
              <div className="p-5 rounded-2xl bg-gradient-to-br from-[#0e1a14] to-[#0c1210] border border-emerald-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h4 className="text-base font-bold text-white flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-emerald-400" />
                    <span>Automated Diagnostic Suite & Live Probes</span>
                  </h4>
                  <p className="text-xs text-stone-300 mt-1 max-w-xl">
                    Run the existing 14 verification probes across Firebase, Google Cloud, Razorpay, Cloudflare R2, and AI adapters.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={fetchDiagnosticsSummary}
                    disabled={loading}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-stone-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                    <span>Refresh Latest Run</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      setDiagnosticsModalOpen(true);
                    }}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 text-black font-bold text-xs flex items-center gap-2 shadow-lg cursor-pointer hover:brightness-105"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Launch Diagnostics Modal</span>
                  </button>
                </div>
              </div>

              {diagHistoryError && (
                <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Failed to fetch diagnostic run history: {diagHistoryError}</span>
                </div>
              )}

              {diagHistoryWarning && (
                <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-500/40 text-amber-200 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{diagHistoryWarning}</span>
                </div>
              )}

              {/* Genuine Latest Recorded Run Summary */}
              {latestDiagRun ? (
                <div className="p-4 rounded-2xl bg-black/40 border border-white/10 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      {latestDiagRun.overallStatus === 'HEALTHY' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-400" />
                      )}
                      <span className="font-bold text-white font-mono">{latestDiagRun.runId}</span>
                      <span className="text-stone-400">·</span>
                      <span className="font-mono text-stone-300">{latestDiagRun.overallStatus}</span>
                    </div>
                    <span className="text-[11px] font-mono text-stone-400 tabular-nums">
                      {new Date(latestDiagRun.timestamp).toLocaleString()} ({diagHistorySource})
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                    <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
                      Passed: {latestDiagRun.stats.passed}
                    </div>
                    <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300">
                      Failed: {latestDiagRun.stats.failed}
                    </div>
                    <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300">
                      Blocked: {latestDiagRun.stats.blocked}
                    </div>
                    <div className="p-2.5 rounded-xl bg-yellow-500/10 border border-yellow-500/20 text-yellow-300">
                      Warning: {latestDiagRun.stats.warning}
                    </div>
                  </div>

                  <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-black/30 max-h-60 overflow-y-auto">
                    {latestDiagRun.results.map((probe) => (
                      <div key={probe.id} className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="text-stone-200 font-medium truncate">{probe.name}</div>
                          <div className="text-[11px] text-stone-500 font-mono truncate">
                            {probe.endpointOrProvider} · {probe.durationMs}ms
                          </div>
                        </div>
                        <span
                          className={`font-mono text-[11px] font-bold shrink-0 ${
                            probe.status === 'passed'
                              ? 'text-emerald-400'
                              : probe.status === 'failed'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                          }`}
                        >
                          {probe.status.toUpperCase()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="p-5 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-stone-300 uppercase tracking-wider">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    <span>Diagnostic Run Status: {loading ? 'LOADING...' : diagHistoryError ? 'UNAVAILABLE' : 'NOT_TESTED'}</span>
                  </div>
                  <p className="text-xs text-stone-400 leading-relaxed">
                    {diagHistoryError
                      ? 'Could not retrieve past diagnostic runs from the server.'
                      : 'No recent diagnostic run is recorded in history yet. Click "Launch Diagnostics Modal" above to run the 14 existing verification probes.'}
                  </p>
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-300">
                <span>
                  Authorized Admin Accounts:{' '}
                  <code className="text-amber-300">{AUTHORIZED_ADMIN_EMAILS.join(', ')}</code>
                </span>
                <span className="font-mono tabular-nums text-stone-400">
                  Monitoring Alerts:{' '}
                  {alertsError
                    ? 'UNAVAILABLE'
                    : activeAlertsList !== null
                    ? `${activeAlertsList.length} Active`
                    : 'Loading...'}
                </span>
              </div>

              {/* Actionable Error Alerts & Incident Stream */}
              <div className="p-4 rounded-2xl bg-black/40 border border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bell className="w-4 h-4 text-rose-400" />
                    <h5 className="text-xs font-bold uppercase tracking-wider text-white">
                      Production Error Alerts (5xx · Client Errors · User Reports)
                    </h5>
                  </div>
                  <button
                    type="button"
                    onClick={fetchDiagnosticsSummary}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-stone-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer border border-white/10"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Refresh Alerts</span>
                  </button>
                </div>

                {alertsError && (
                  <div className="p-2.5 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs">
                    Error loading alerts: {alertsError}
                  </div>
                )}

                {!alerts || alerts.length === 0 ? (
                  <div className="text-xs text-stone-400 py-4 text-center">
                    No active or recent incidents detected.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {alerts.map((alert) => (
                      <div
                        key={alert.id}
                        className={`p-3 rounded-xl border space-y-1.5 text-xs ${
                          alert.resolved
                            ? 'bg-white/[0.02] border-white/5 opacity-60'
                            : alert.severity === 'CRITICAL'
                            ? 'bg-rose-950/25 border-rose-500/40'
                            : 'bg-amber-950/20 border-amber-500/30'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`text-[9px] font-black uppercase px-1.5 py-0.5 rounded border ${
                                alert.severity === 'CRITICAL'
                                  ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                                  : 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                              }`}
                            >
                              {alert.severity || 'ERROR'}
                            </span>
                            {alert.source && (
                              <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                                {alert.source}
                              </span>
                            )}
                            <span className="font-bold text-white">{alert.title || alert.vector || 'Incident'}</span>
                          </div>
                          <span className="text-[10px] font-mono text-stone-400">
                            {new Date(alert.timestamp).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-stone-300 break-words">
                          {alert.message}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] font-mono text-stone-400">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>Template: <strong className="text-stone-200">{alert.templateTitle ? `${alert.templateTitle} (${alert.templateId || 'N/A'})` : (alert.templateId || 'N/A')}</strong></span>
                            {alert.provider && <span>Provider: <strong className="text-sky-300">{alert.provider}</strong></span>}
                            {alert.adapter && <span>Adapter: <strong className="text-purple-300">{alert.adapter}</strong></span>}
                            {alert.model && <span>Model: <strong className="text-amber-300">{alert.model}</strong></span>}
                            {alert.errorCode && <span>Code: <strong className="text-rose-300">{alert.errorCode}</strong></span>}
                            {alert.generationId && <span>Gen ID: <strong className="text-stone-200">{alert.generationId}</strong></span>}
                            <span>Stage: <strong className="text-stone-200">{alert.errorStage || 'runtime'}</strong></span>
                            <span>Correlation ID: <strong className="text-stone-200">{alert.correlationId || alert.safeTraceId || alert.id}</strong></span>
                          </div>
                          {!alert.resolved ? (
                            <button
                              type="button"
                              onClick={() => handleResolveMonitoringAlert(alert.id)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 font-sans text-[10px] font-semibold border border-emerald-500/30 cursor-pointer"
                            >
                              Resolve
                            </button>
                          ) : (
                            <span className="text-emerald-400 font-semibold">Resolved</span>
                          )}
                        </div>
                        {(alert.rootCause || alert.recommendedAction) && (
                          <div className="p-2 rounded-lg bg-black/50 border border-white/5 text-[10.5px] space-y-0.5">
                            {alert.rootCause && <div className="text-amber-200"><strong>Root Cause:</strong> {alert.rootCause}</div>}
                            {alert.recommendedAction && <div className="text-sky-200"><strong>Recommended Fix:</strong> {alert.recommendedAction}</div>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Live FX & Per-Template Readiness Summary Strip */}
              {readinessData?.summary && (
                <div className="p-4 rounded-2xl bg-black/40 border border-white/10 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-white uppercase tracking-wider">
                      Per-Template Readiness & Live FX Summary
                    </span>
                    <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                      FX: {readinessData.fxStatus?.rate ? `₹${readinessData.fxStatus.rate}` : 'UNAVAILABLE'} ({readinessData.fxStatus?.status || 'UNKNOWN'})
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2 font-mono text-[11px] tabular-nums">
                    <span className="px-2 py-1 rounded bg-white/5 text-stone-200">Active: {readinessData.summary.totalActive}</span>
                    <span className="px-2 py-1 rounded bg-emerald-500/15 text-emerald-300">Ready Config: {readinessData.summary.readyConfigCount}</span>
                    <span className="px-2 py-1 rounded bg-purple-500/15 text-purple-300">Eval Guarded: {readinessData.summary.guardedEvalCount}</span>
                    <span className="px-2 py-1 rounded bg-rose-500/15 text-rose-300">Missing Secret: {readinessData.summary.blockedSecretCount}</span>
                    <span className="px-2 py-1 rounded bg-amber-500/15 text-amber-300">Config Blocked: {readinessData.summary.blockedConfigCount}</span>
                  </div>
                </div>
              )}

              {/* Uncertain Provider Submissions (SUBMISSION_UNKNOWN) Reconciliation Panel */}
              <div className="p-4 rounded-2xl bg-black/40 border border-amber-500/30 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-400" />
                    <h5 className="text-xs font-bold uppercase tracking-wider text-white">
                      Uncertain Provider Submissions (SUBMISSION_UNKNOWN Reconciliation)
                    </h5>
                  </div>
                  <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-mono text-[10px] tabular-nums">
                    Pending: {submissionUnknownList.length}
                  </span>
                </div>

                {submissionUnknownError && (
                  <div className="p-2.5 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs">
                    {submissionUnknownError}
                  </div>
                )}

                {submissionUnknownLoading ? (
                  <div className="text-xs text-stone-400 py-3">Checking uncertain provider submissions...</div>
                ) : submissionUnknownList.length === 0 ? (
                  <div className="text-xs text-stone-400 py-2">
                    No uncertain submissions awaiting reconciliation. Timeout-protected jobs never auto-refund blindly until verified here.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {submissionUnknownList.map((genItem) => {
                      const fields = reconcileInputs[genItem.id] || { jobId: '', videoUrl: '', note: '' };
                      const isBusy = reconcilingGenId === genItem.id;
                      return (
                        <div key={genItem.id} className="p-3 rounded-xl bg-black/60 border border-amber-500/25 space-y-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-bold text-white">{genItem.templateTitle || 'Generation Job'}</span>
                              <span className="ml-2 font-mono text-[10px] text-amber-300">
                                {genItem.id} · {genItem.creditCost}✦ reserved
                              </span>
                            </div>
                            <span className="text-[10px] font-mono text-stone-400">
                              User: {genItem.userId} · {genItem.model}
                            </span>
                          </div>
                          {genItem.error && (
                            <p className="text-[11px] text-amber-200/90 font-mono break-words">{genItem.error}</p>
                          )}
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              type="text"
                              value={fields.jobId}
                              onChange={(e) =>
                                setReconcileInputs((prev) => ({
                                  ...prev,
                                  [genItem.id]: { ...fields, jobId: e.target.value }
                                }))
                              }
                              placeholder="Provider Request ID or Status URL"
                              className="px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-[11px] text-white font-mono focus:outline-none focus:border-amber-400"
                            />
                            <input
                              type="text"
                              value={fields.videoUrl}
                              onChange={(e) =>
                                setReconcileInputs((prev) => ({
                                  ...prev,
                                  [genItem.id]: { ...fields, videoUrl: e.target.value }
                                }))
                              }
                              placeholder="Result Video URL (if completed)"
                              className="px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-[11px] text-white font-mono focus:outline-none focus:border-amber-400"
                            />
                            <input
                              type="text"
                              value={fields.note}
                              onChange={(e) =>
                                setReconcileInputs((prev) => ({
                                  ...prev,
                                  [genItem.id]: { ...fields, note: e.target.value }
                                }))
                              }
                              placeholder="Admin verification note"
                              className="px-2.5 py-1.5 rounded-lg bg-stone-900 border border-white/10 text-[11px] text-white focus:outline-none focus:border-amber-400"
                            />
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={isBusy || !fields.jobId.trim()}
                              onClick={() => handleReconcileUnknownGeneration(genItem.id, 'attach_provider_job')}
                              className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 font-bold text-[11px] cursor-pointer disabled:opacity-40"
                            >
                              Attach Provider Job
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReconcileUnknownGeneration(genItem.id, 'completed')}
                              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 font-bold text-[11px] cursor-pointer disabled:opacity-40"
                            >
                              Mark Completed
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReconcileUnknownGeneration(genItem.id, 'failed_uncharged')}
                              className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 font-bold text-[11px] cursor-pointer disabled:opacity-40"
                            >
                              Verify Uncharged & Refund Credits
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: Admin Health Check Table */}
          {activeTab === 'health_check' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <Shield className="w-4 h-4 text-amber-300" />
                  <span>Authoritative Project & Session Configuration</span>
                </h4>
                <span className="text-[11px] text-stone-400 font-mono tabular-nums">
                  Checked:{' '}
                  {healthCheck
                    ? new Date(healthCheck.timestamp).toLocaleTimeString()
                    : healthCheckError
                    ? 'FAILED'
                    : 'Loading...'}
                </span>
              </div>

              {healthCheckError && (
                <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Admin Health Check API Error: {healthCheckError}</span>
                </div>
              )}

              {(projectParityStatus === 'MISMATCH' || databaseParityStatus === 'MISMATCH') && (
                <div className="p-3.5 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-rose-300">Configuration Mismatch Detected</div>
                    {projectParityStatus === 'MISMATCH' && (
                      <div>
                        Client Project (<code>{clientProjectId}</code>) differs from Backend Admin SDK (<code>{backendProjectId}</code>).
                      </div>
                    )}
                    {databaseParityStatus === 'MISMATCH' && (
                      <div>
                        Client Database ID (<code>{clientDatabaseId}</code>) differs from Backend Database ID (<code>{backendDatabaseId}</code>).
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="rounded-2xl border border-white/10 overflow-x-auto bg-black/30">
                <table className="w-full text-left text-xs min-w-[560px]">
                  <thead className="bg-white/5 border-b border-white/10 text-stone-400 font-semibold uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="py-3 px-4">Component</th>
                      <th className="py-3 px-4">Client / Configured</th>
                      <th className="py-3 px-4">Backend Authoritative</th>
                      <th className="py-3 px-4">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-stone-300">
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Firebase Project ID</td>
                      <td className="py-3 px-4 font-mono text-amber-200">{clientProjectId}</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{backendProjectId}</td>
                      <td className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(projectParityStatus)}`}>
                        {projectParityStatus}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Firestore Database ID</td>
                      <td className="py-3 px-4 font-mono text-amber-200">{clientDatabaseId}</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{backendDatabaseId}</td>
                      <td className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(databaseParityStatus)}`}>
                        {databaseParityStatus}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Firebase Admin SDK</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{healthCheck?.firestoreMode || 'NOT_VERIFIED'}</td>
                      <td className="py-3 px-4 font-mono text-stone-300">
                        {healthCheck ? (healthCheck.adminSdk.initialized ? 'INITIALIZED' : 'NOT_INITIALIZED') : 'NOT_VERIFIED'}
                      </td>
                      <td
                        className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(
                          !healthCheck ? 'NOT_VERIFIED' : healthCheck.adminSdk.initialized ? 'CONNECTED' : 'DISCONNECTED'
                        )}`}
                      >
                        {!healthCheck ? 'NOT_VERIFIED' : healthCheck.adminSdk.initialized ? 'CONNECTED' : 'DISCONNECTED'}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Session Persistence</td>
                      <td className="py-3 px-4 font-mono text-stone-300">Bearer Token Auth</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{healthCheck?.sessionPersistence || 'NOT_VERIFIED'}</td>
                      <td
                        className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(
                          healthCheck?.sessionPersistence || 'NOT_VERIFIED'
                        )}`}
                      >
                        {healthCheck?.sessionPersistence || 'NOT_VERIFIED'}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Storage / Cloudflare R2</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{healthCheck?.storage?.driver || 'NOT_VERIFIED'}</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{healthCheck?.storage?.bucket || 'UNAVAILABLE'}</td>
                      <td
                        className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(
                          !healthCheck ? 'NOT_VERIFIED' : healthCheck.storage.r2Configured ? 'CONNECTED' : 'STANDBY_LOCAL'
                        )}`}
                      >
                        {!healthCheck ? 'NOT_VERIFIED' : healthCheck.storage.r2Configured ? 'CONNECTED' : 'STANDBY_LOCAL'}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Runtime Service Account</td>
                      <td className="py-3 px-4 font-mono text-stone-300 break-all">{healthCheck?.runtimeServiceAccountEmail || 'NOT_VERIFIED'}</td>
                      <td className="py-3 px-4 font-mono text-stone-400">Source: {healthCheck?.firestoreConnectionSource || 'UNAVAILABLE'}</td>
                      <td className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(healthCheck?.runtimeServiceAccountEmail && !healthCheck.runtimeServiceAccountEmail.startsWith('UNAVAILABLE') ? 'VERIFIED' : 'UNAVAILABLE')}`}>
                        {healthCheck?.runtimeServiceAccountEmail && !healthCheck.runtimeServiceAccountEmail.startsWith('UNAVAILABLE') ? 'DETECTED' : 'UNAVAILABLE'}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">FIRESTORE_DATABASE_ID Override</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{healthCheck?.envOverride?.rawValue || 'UNSET'}</td>
                      <td className="py-3 px-4 font-mono text-stone-300">Effective: {healthCheck?.envOverride?.effectiveDatabaseId || 'NOT_VERIFIED'}</td>
                      <td className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(healthCheck?.envOverride?.status || 'NOT_VERIFIED')}`}>
                        {healthCheck?.envOverride?.status || 'NOT_VERIFIED'}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Git Commit SHA & Branch</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{commitShaValue}</td>
                      <td className="py-3 px-4 font-mono text-stone-400">{healthCheck?.gitBranch || 'UNAVAILABLE'}</td>
                      <td
                        className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(
                          commitShaValue === 'UNVERIFIED/BLOCKED' || commitShaValue === 'UNAVAILABLE' ? 'UNVERIFIED' : 'VERIFIED'
                        )}`}
                      >
                        {commitShaValue === 'UNVERIFIED/BLOCKED' || commitShaValue === 'UNAVAILABLE' ? 'UNVERIFIED' : 'VERIFIED'}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Cloud Run Revision & Region</td>
                      <td className="py-3 px-4 font-mono text-stone-300">{cloudRunRevValue}</td>
                      <td className="py-3 px-4 font-mono text-stone-400">{healthCheck?.cloudRunRegion || 'UNAVAILABLE'} · Env: {appEnvValue}</td>
                      <td
                        className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(
                          cloudRunRevValue === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'VERIFIED'
                        )}`}
                      >
                        {cloudRunRevValue === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'DETECTED'}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-3 px-4 font-semibold text-white">Android & PWA Parity</td>
                      <td className="py-3 px-4 font-mono text-stone-300">
                        {healthCheck?.androidBuild?.packageId || 'N/A'} v{healthCheck?.androidBuild?.versionName || '?'} (
                        {healthCheck?.androidBuild?.firebaseProjectId && healthCheck.androidBuild.firebaseProjectId !== 'UNAVAILABLE'
                          ? healthCheck.androidBuild.firebaseProjectId
                          : healthCheck?.androidBuild?.firebaseConfigStatus || 'UNAVAILABLE / NOT VERIFIED IN CURRENT RUNTIME'}
                        )
                      </td>
                      <td className="py-3 px-4 font-mono text-stone-400">
                        SW: {healthCheck?.chromePwa?.cacheVersion || 'N/A'} · FP: {healthCheck?.syncParity?.sanitizedConfigFingerprint || 'N/A'}
                      </td>
                      <td
                        className={`py-3 px-4 font-mono font-bold text-[11px] ${renderStatusLabel(
                          healthCheck?.androidBuild?.firebaseProjectId && healthCheck.androidBuild.firebaseProjectId !== 'UNAVAILABLE'
                            ? 'VERIFIED'
                            : 'UNAVAILABLE'
                        )}`}
                      >
                        {healthCheck?.androidBuild?.firebaseProjectId && healthCheck.androidBuild.firebaseProjectId !== 'UNAVAILABLE'
                          ? 'TRACKED'
                          : 'UNAVAILABLE / NOT VERIFIED'}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {healthCheck?.catalogBreakdown && (
                <div className="p-4 rounded-2xl bg-black/30 border border-white/10 space-y-2 text-xs">
                  <div className="font-bold text-stone-200 uppercase tracking-wider text-[11px]">
                    Catalog Integrity & Historical Mismatch Notes
                  </div>
                  <div className="font-mono text-[11px] text-stone-300 flex flex-wrap gap-x-4 gap-y-1">
                    <span>Project #: {healthCheck.firebaseProjectNumber}</span>
                    <span>Raw Firestore Docs: {healthCheck.catalogBreakdown.rawFirestoreTemplatesCount}</span>
                    <span>Public Active: {healthCheck.catalogBreakdown.publicActiveTemplatesCount}</span>
                    <span>Admin Active/Inactive: {healthCheck.catalogBreakdown.adminActiveTemplatesCount}/{healthCheck.catalogBreakdown.adminInactiveTemplatesCount}</span>
                    <span>Tombstones: {healthCheck.catalogBreakdown.deletedTombstonesCount}</span>
                    <span>Rev: {healthCheck.catalogBreakdown.catalogRevision}</span>
                    <span>Last Sync: {healthCheck.catalogBreakdown.lastSyncAt}</span>
                  </div>
                  {healthCheck.mismatchExplanations && (
                    <ul className="list-disc pl-4 space-y-1 text-[11px] text-stone-400">
                      {Object.values(healthCheck.mismatchExplanations).map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: System Health & Metrics */}
          {activeTab === 'system_health' && (
            <div className="space-y-5">
              {systemHealthError && (
                <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>System Health API Error: {systemHealthError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {/* Latency Card */}
                <div className="p-5 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                  <div className="flex items-center justify-between text-xs text-stone-400">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <Clock className="w-4 h-4 text-sky-400" />
                      <span>Firestore Latency Probe</span>
                    </span>
                    <button
                      type="button"
                      onClick={fetchSystemHealth}
                      disabled={pingingFirestore}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 text-[11px] text-sky-300 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${pingingFirestore ? 'animate-spin' : ''}`} />
                      <span>Ping</span>
                    </button>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-white">
                      {systemHealth && systemHealth.firestore.latencyMs >= 0
                        ? systemHealth.firestore.latencyMs
                        : 'UNAVAILABLE'}
                    </span>
                    {systemHealth && systemHealth.firestore.latencyMs >= 0 && (
                      <span className="text-xs text-sky-400 font-bold">ms roundtrip</span>
                    )}
                  </div>
                  <span
                    className={`text-[11px] block font-mono font-medium ${renderStatusLabel(
                      systemHealth?.firestore?.status || 'NOT_VERIFIED'
                    )}`}
                  >
                    Status: {systemHealth?.firestore?.status || 'NOT_VERIFIED'}
                  </span>
                </div>

                {/* Storage Driver Card */}
                <div className="p-5 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                  <span className="flex items-center gap-1.5 text-xs text-stone-400 font-semibold">
                    <HardDrive className="w-4 h-4 text-emerald-400" />
                    <span>Storage Driver</span>
                  </span>
                  <div className="text-xl font-bold font-mono text-white truncate">
                    {systemHealth?.storage?.driver || 'UNAVAILABLE'}
                  </div>
                  <span className="text-[11px] text-stone-400 font-mono block truncate">
                    Bucket: {systemHealth?.storage?.bucket || 'UNAVAILABLE'}
                  </span>
                  <span
                    className={`text-[11px] font-mono block ${
                      systemHealth
                        ? systemHealth.storage.r2Configured
                          ? 'text-emerald-400'
                          : 'text-amber-300'
                        : 'text-stone-400'
                    }`}
                  >
                    R2 Configured: {systemHealth ? (systemHealth.storage.r2Configured ? 'YES' : 'NO') : 'NOT_VERIFIED'}
                  </span>
                </div>

                {/* Memory RSS Card */}
                <div className="p-5 rounded-2xl bg-black/40 border border-white/10 space-y-2">
                  <span className="flex items-center gap-1.5 text-xs text-stone-400 font-semibold">
                    <Server className="w-4 h-4 text-purple-400" />
                    <span>Container Memory</span>
                  </span>
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-white">
                      {systemHealth?.memory ? systemHealth.memory.rssMb : 'UNAVAILABLE'}
                    </span>
                    {systemHealth?.memory && <span className="text-xs text-purple-400 font-bold">MB RSS</span>}
                  </div>
                  <span className="text-[11px] text-stone-400 font-mono tabular-nums block">
                    {systemHealth?.memory
                      ? `Heap: ${systemHealth.memory.heapUsedMb} / ${systemHealth.memory.heapTotalMb} MB`
                      : 'Heap: UNAVAILABLE'}
                  </span>
                </div>
              </div>

              {/* Uptime and Real API Error Count */}
              <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs text-stone-300">
                <div className="flex items-center gap-2 font-mono tabular-nums">
                  <div
                    className={`w-2.5 h-2.5 rounded-full ${
                      systemHealth ? 'bg-emerald-400 animate-pulse' : 'bg-stone-500'
                    }`}
                  />
                  <span>
                    Uptime:{' '}
                    <strong className="text-white">
                      {systemHealth ? `${Math.floor(systemHealth.uptimeSeconds / 60)} min (${systemHealth.uptimeSeconds}s)` : 'UNAVAILABLE'}
                    </strong>
                  </span>
                </div>
                <div className="font-mono tabular-nums text-right">
                  <span>
                    API 4xx/5xx ({systemHealth?.windowCoverageStatus === 'PARTIAL_SINCE_STARTUP'
                      ? `since start: ${systemHealth?.actualObservedSeconds ?? systemHealth?.uptimeSeconds ?? 0}s`
                      : `${systemHealth?.recentErrorsWindowMinutes ?? 15}m`}):{' '}
                    <strong
                      className={
                        !systemHealth
                          ? 'text-stone-400'
                          : systemHealth.recentErrorsCount > 0
                          ? 'text-rose-400'
                          : 'text-emerald-400'
                      }
                    >
                      {systemHealth ? systemHealth.recentErrorsCount : 'UNAVAILABLE'}
                    </strong>
                  </span>
                  {systemHealth?.windowScope && (
                    <span className="block text-[10px] text-stone-400">
                      Scope: {systemHealth.windowScope}
                    </span>
                  )}
                </div>
              </div>

              {/* Recent 4xx/5xx API Error Details when present */}
              {systemHealth?.recentApiErrors && systemHealth.recentApiErrors.length > 0 && (
                <div className="rounded-2xl border border-rose-500/30 bg-rose-950/15 p-3.5 space-y-2">
                  <div className="text-xs font-bold text-rose-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Recent API Errors (Sanitized)</span>
                  </div>
                  <div className="space-y-1 font-mono text-[11px]">
                    {systemHealth.recentApiErrors.map((err, idx) => (
                      <div key={`${err.timestamp}-${idx}`} className="flex items-center justify-between text-stone-300">
                        <span className="truncate">
                          {err.method} {err.path}
                        </span>
                        <span className="text-rose-400 shrink-0 ml-2">
                          HTTP {err.status} · {err.timestamp.slice(11, 19)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: Admin Activity Logs */}
          {activeTab === 'logs' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <ScrollText className="w-4 h-4 text-purple-400" />
                    <span>Admin Audit Trail</span>
                  </h4>
                  <p className="text-[11px] text-stone-400">
                    Loaded from <code className="text-amber-300">/api/admin/logs</code> (backed by <code className="text-amber-300">admin_logs</code>).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono tabular-nums text-stone-400">
                    Total: {totalLogs !== null ? `${totalLogs} events` : 'UNAVAILABLE'}
                  </span>
                  <button
                    type="button"
                    onClick={() => fetchLogs(logPage)}
                    disabled={logsLoading}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-stone-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                    <span>Reload</span>
                  </button>
                </div>
              </div>

              {logsError && (
                <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Failed to load admin logs: {logsError}</span>
                </div>
              )}

              <div className="rounded-2xl border border-white/10 overflow-x-auto bg-black/30">
                <table className="w-full text-left text-xs min-w-[600px]">
                  <thead className="bg-white/5 border-b border-white/10 text-stone-400 font-semibold uppercase text-[10px] tracking-wider">
                    <tr>
                      <th className="py-2.5 px-3">Timestamp</th>
                      <th className="py-2.5 px-3">Actor</th>
                      <th className="py-2.5 px-3">Action</th>
                      <th className="py-2.5 px-3">Target ID</th>
                      <th className="py-2.5 px-3">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-stone-300">
                    {logsLoading && logs.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-stone-400">
                          Loading admin activity logs...
                        </td>
                      </tr>
                    ) : logs.length > 0 ? (
                      logs.map((log) => (
                        <tr key={log.id} className="hover:bg-white/5 transition-colors">
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-stone-400 whitespace-nowrap">
                            {log.timestamp.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-amber-200 truncate max-w-[150px]">
                            {log.actorEmail}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`font-mono text-[11px] font-bold ${
                                log.action.includes('CREATED')
                                  ? 'text-emerald-400'
                                  : log.action.includes('DELETED')
                                  ? 'text-rose-400'
                                  : log.action.includes('UPDATED')
                                  ? 'text-amber-300'
                                  : 'text-purple-400'
                              }`}
                            >
                              {log.action}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-stone-400 truncate max-w-[130px]">
                            {log.targetId}
                          </td>
                          <td className="py-2.5 px-3 text-stone-200">
                            {log.details}
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-stone-500">
                          {logsError ? 'Logs unavailable due to API error.' : 'No admin activity logs recorded yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {totalLogs !== null && totalLogs > pageSize && (
                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    disabled={logPage === 0 || logsLoading}
                    onClick={() => {
                      const next = logPage - 1;
                      setLogPage(next);
                      fetchLogs(next);
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-stone-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Previous</span>
                  </button>
                  <span className="text-xs font-mono tabular-nums text-stone-400">
                    Page {logPage + 1} of {Math.ceil(totalLogs / pageSize)}
                  </span>
                  <button
                    type="button"
                    disabled={(logPage + 1) * pageSize >= totalLogs || logsLoading}
                    onClick={() => {
                      const next = logPage + 1;
                      setLogPage(next);
                      fetchLogs(next);
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-stone-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* TAB 6: User Activity (Asia/Kolkata IST · Privacy-Safe Session Counts & Verified Revenue) */}
          {activeTab === 'user_activity' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Users className="w-4 h-4 text-pink-400" />
                    <span>User Activity & Business Metrics (IST · Asia/Kolkata)</span>
                  </h4>
                  <p className="text-[11px] text-stone-400">
                    Date Key: <code className="text-pink-300">{userActivity?.todayDateKey || 'Asia/Kolkata'}</code> · Source:{' '}
                    <code className="text-amber-300">{userActivity?.dataSource || 'Loading...'}</code>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={fetchUserActivity}
                  disabled={userActivityLoading}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-stone-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${userActivityLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Activity</span>
                </button>
              </div>

              {userActivityError && (
                <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>Failed to load User Activity: {userActivityError}</span>
                </div>
              )}

              {/* Privacy & Retention Disclosure */}
              <div className="p-3.5 rounded-2xl bg-pink-950/20 border border-pink-500/25 text-xs text-pink-100/90 space-y-1">
                <div className="font-bold text-pink-300">
                  Privacy-Safe Session Counters (Session Counts Only · Not Unique Visitors)
                </div>
                <p className="text-[11px] text-stone-300 leading-relaxed">
                  Visitor Sessions & Guest Sessions reflect privacy-safe session counts without storing guest Gmail, IP address, or device fingerprints. Daily counters carry a 90-day <code className="text-pink-200">expiresAt</code> retention field.
                </p>
              </div>

              {/* Today's Metrics (Asia/Kolkata IST) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Today&apos;s Visitor Sessions (IST)</span>
                  <span className="text-2xl font-bold font-mono tabular-nums text-white mt-1 block">
                    {userActivity ? userActivity.todayMetrics.visitorSessions : '...'}
                  </span>
                  <span className="text-[10px] text-stone-400 mt-1 block">Session Count (All Visits)</span>
                </div>

                <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Today&apos;s Guest Sessions (IST)</span>
                  <span className="text-2xl font-bold font-mono tabular-nums text-amber-300 mt-1 block">
                    {userActivity ? userActivity.todayMetrics.guestSessions : '...'}
                  </span>
                  <span className="text-[10px] text-stone-400 mt-1 block">Session Count (No Guest PII)</span>
                </div>

                <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Today&apos;s New Signups / Active Users</span>
                  <span className="text-2xl font-bold font-mono tabular-nums text-emerald-400 mt-1 block">
                    {userActivity ? `${userActivity.todayMetrics.newSignups} / ${userActivity.todayMetrics.activeUsers}` : '...'}
                  </span>
                  <span className="text-[10px] text-stone-400 mt-1 block">
                    Total Registered: {userActivity?.allTimeSummary.totalRegisteredUsers ?? '—'}
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-white/[0.04] border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Net Verified Revenue (IST Today)</span>
                  <span className="text-2xl font-bold font-mono tabular-nums text-sky-400 mt-1 block">
                    {userActivity ? `₹${userActivity.todayMetrics.netVerifiedRevenueInr}` : '...'}
                  </span>
                  <span className="text-[10px] text-stone-400 mt-1 block">
                    Gross ₹{userActivity?.todayMetrics.verifiedGrossRevenueInr ?? 0} − Refunds ₹{userActivity?.todayMetrics.refundedInr ?? 0}
                  </span>
                </div>
              </div>

              {/* Generations & All-Time Verified Payments Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-4 rounded-xl bg-black/40 border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Today Generations (IST)</span>
                  <div className="mt-1.5 flex items-center gap-3 font-mono text-sm">
                    <span className="text-emerald-400 font-bold">
                      {userActivity ? userActivity.todayMetrics.generationsSuccess : 0} Success
                    </span>
                    <span className="text-stone-600">·</span>
                    <span className="text-rose-400 font-bold">
                      {userActivity ? userActivity.todayMetrics.generationsFailed : 0} Failed
                    </span>
                  </div>
                  <span className="text-[10px] text-stone-500 font-mono block mt-1">
                    All-Time: {userActivity?.allTimeSummary.generationsSuccess ?? 0} Success / {userActivity?.allTimeSummary.generationsFailed ?? 0} Failed
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-black/40 border border-white/10">
                  <span className="text-[11px] text-stone-400 block">Server-Verified Payments</span>
                  <div className="mt-1.5 text-lg font-bold font-mono text-white">
                    {userActivity ? userActivity.todayMetrics.verifiedPaymentsCount : 0} Today{' '}
                    <span className="text-xs font-normal text-stone-400">
                      ({userActivity?.allTimeSummary.verifiedPaymentsCount ?? 0} Total)
                    </span>
                  </div>
                  <span className="text-[10px] text-stone-500 block mt-1">
                    Excludes pending, failed & unverified attempts
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-black/40 border border-white/10">
                  <span className="text-[11px] text-stone-400 block">All-Time Net Verified Revenue</span>
                  <div className="mt-1.5 text-lg font-bold font-mono text-emerald-400">
                    ₹{userActivity?.allTimeSummary.netVerifiedRevenueInr ?? 0}
                  </div>
                  <span className="text-[10px] text-stone-500 font-mono block mt-1">
                    Gross ₹{userActivity?.allTimeSummary.verifiedGrossRevenueInr ?? 0} − Refunds ₹{userActivity?.allTimeSummary.refundedInr ?? 0}
                  </span>
                </div>
              </div>

              {/* Recent Daily Session Counts (IST) */}
              {userActivity?.recentDailySessions && userActivity.recentDailySessions.length > 0 && (
                <div className="rounded-2xl border border-white/10 overflow-x-auto bg-black/30">
                  <div className="px-3.5 py-2.5 border-b border-white/10 text-[11px] font-bold uppercase tracking-wider text-stone-300">
                    Daily Session Counts (Asia/Kolkata · 90-Day Retention)
                  </div>
                  <table className="w-full text-left text-xs min-w-[420px]">
                    <thead className="bg-white/5 border-b border-white/10 text-stone-400 text-[10px] uppercase">
                      <tr>
                        <th className="py-2 px-3">IST Date</th>
                        <th className="py-2 px-3">Visitor Sessions</th>
                        <th className="py-2 px-3">Guest Sessions</th>
                        <th className="py-2 px-3">Retention</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5 font-mono text-[11px] text-stone-300">
                      {userActivity.recentDailySessions.map((d) => (
                        <tr key={d.dateKey}>
                          <td className="py-2 px-3 text-pink-300 font-bold">{d.dateKey}</td>
                          <td className="py-2 px-3">{d.visitorSessions}</td>
                          <td className="py-2 px-3 text-amber-300">{d.guestSessions}</td>
                          <td className="py-2 px-3 text-stone-400">{d.retentionDays || 90}d TTL</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Registered Users Table (Strictly Authorized Admin View Only) */}
              <div className="rounded-2xl border border-white/10 overflow-x-auto bg-black/30">
                <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-stone-300">
                  <span>Registered Accounts (Authorized Admin View Only)</span>
                  <span className="font-mono text-stone-400">{userActivity?.registeredUsers.length ?? 0} Accounts</span>
                </div>
                <table className="w-full text-left text-xs min-w-[580px]">
                  <thead className="bg-white/5 border-b border-white/10 text-stone-400 text-[10px] uppercase">
                    <tr>
                      <th className="py-2 px-3">Name</th>
                      <th className="py-2 px-3">Email</th>
                      <th className="py-2 px-3">Role</th>
                      <th className="py-2 px-3">Created</th>
                      <th className="py-2 px-3">Generations</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5 text-stone-300">
                    {userActivity?.registeredUsers && userActivity.registeredUsers.length > 0 ? (
                      userActivity.registeredUsers.map((u) => (
                        <tr key={u.id} className="hover:bg-white/5">
                          <td className="py-2 px-3 font-medium text-white">{u.name}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-amber-200">{u.email}</td>
                          <td className="py-2 px-3 font-mono text-[11px] uppercase">{u.role}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-stone-400">
                            {u.createdAt ? u.createdAt.slice(0, 10) : 'N/A'}
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px]">{u.generationCount}</td>
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-stone-500 text-xs">
                          {userActivityLoading ? 'Loading registered users...' : 'No registered users found in current view.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 7: Customer Feedback & Suggestions Inbox */}
          {activeTab === 'feedback' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-gradient-to-br from-[#191510] to-[#100f14] border border-amber-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-base font-bold text-white flex items-center gap-2">
                    <MessageSquareHeart className="w-4 h-4 text-amber-400" />
                    <span>Customer Feedback &amp; Suggestions Inbox</span>
                  </h4>
                  <p className="text-xs text-stone-300 mt-0.5">
                    Review customer feedback, problem reports, and feature ideas persisted in Firestore.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-2.5 py-1 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono text-amber-300">
                    {customerFeedback.filter((f) => f.status !== 'reviewed').length} New · {customerFeedback.length} Total
                  </span>
                  <button
                    type="button"
                    onClick={fetchCustomerFeedback}
                    disabled={customerFeedbackLoading}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-stone-200 font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${customerFeedbackLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-black/30 border border-white/10 space-y-2" data-testid="admin-content-reports">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-white">AI Content Reports</span>
                  <span className="font-mono text-amber-300">
                    {contentReports.filter((r) => !r.status || r.status === 'OPEN' || r.status === 'IN_REVIEW').length} open · {contentReports.length} total
                  </span>
                </div>
                {contentReportsError && (
                  <p className="text-[11px] text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded-lg px-2 py-1">{contentReportsError}</p>
                )}
                {contentReports.length === 0 ? (
                  <p className="text-[11px] text-stone-500">No content reports submitted.</p>
                ) : (
                  <ul className="space-y-2 max-h-72 overflow-y-auto">
                    {contentReports.slice(0, 50).map((r) => {
                      const st = r.status || 'OPEN';
                      const isTerminal = st === 'ACTIONED' || st === 'DISMISSED';
                      const isBusy = reviewingReportId === r.id;
                      const badgeCls =
                        st === 'ACTIONED'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : st === 'DISMISSED'
                          ? 'bg-stone-500/20 text-stone-300 border-stone-500/40'
                          : st === 'IN_REVIEW'
                          ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                          : 'bg-amber-500/20 text-amber-300 border-amber-500/40';
                      return (
                        <li key={r.id} className="text-[11px] text-stone-300 border-t border-white/10 pt-2 space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-mono text-[10px] text-stone-400">{new Date(r.timestamp).toLocaleString()}</span>
                            <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold uppercase ${badgeCls}`}>{st}</span>
                          </div>
                          <span className="block break-words font-medium text-stone-200">{r.reason}</span>
                          {r.details && <span className="block break-words text-[10px] text-stone-400">{r.details}</span>}
                          <span className="block font-mono text-[10px] text-stone-500">
                            gen: {r.generationId} · user: {r.userId || 'n/a'}
                            {r.templateId ? ` · tpl: ${r.templateId}` : ''}
                            {r.consentSource ? ` · consent: ${r.consentSource}` : ''}
                          </span>
                          {r.reviewedBy && (
                            <span className="block text-[10px] text-stone-400">
                              Reviewed by {r.reviewedBy}{r.reviewedAt ? ` · ${new Date(r.reviewedAt).toLocaleString()}` : ''}{r.adminNote ? ` — ${r.adminNote}` : ''}
                            </span>
                          )}
                          {!isTerminal && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1">
                              <input
                                type="text"
                                value={reportNoteDrafts[r.id] || ''}
                                onChange={(e) => setReportNoteDrafts((prev) => ({ ...prev, [r.id]: e.target.value.slice(0, 200) }))}
                                placeholder="Optional review note..."
                                className="flex-1 min-w-[140px] px-2 py-1 rounded-lg bg-black/50 border border-white/10 text-[10px] text-white placeholder-stone-500 focus:outline-none focus:border-[#d4af37]"
                              />
                              {st === 'OPEN' && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleReviewContentReport(r.id, 'IN_REVIEW')}
                                  className="px-2 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  In Review
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReviewContentReport(r.id, 'ACTIONED')}
                                className="px-2 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/40 text-emerald-200 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                Actioned
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleReviewContentReport(r.id, 'DISMISSED')}
                                className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 text-stone-300 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                Dismiss
                              </button>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {customerFeedbackError && (
                <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{customerFeedbackError}</span>
                </div>
              )}

              {customerFeedbackLoading && customerFeedback.length === 0 ? (
                <div className="py-12 text-center text-stone-400 text-xs">
                  Loading customer feedback...
                </div>
              ) : customerFeedback.length === 0 ? (
                <div className="py-12 text-center rounded-2xl border border-white/10 bg-black/30 space-y-1.5">
                  <MessageSquareHeart className="w-8 h-8 text-stone-600 mx-auto" />
                  <p className="text-sm font-semibold text-stone-300">No customer feedback yet</p>
                  <p className="text-xs text-stone-500">Customer feedback, problems, and feature suggestions will appear here.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {customerFeedback.map((item) => {
                    const isReviewed = item.status === 'reviewed';
                    const typeLabel =
                      item.type === 'problem'
                        ? 'Report a Problem'
                        : item.type === 'feature'
                        ? 'Suggest a New Feature'
                        : 'Application Feedback';
                    return (
                      <div
                        key={item.id}
                        className={`p-4 rounded-2xl border transition-colors ${
                          isReviewed
                            ? 'bg-black/30 border-white/10 opacity-80'
                            : 'bg-[#17141f] border-amber-500/35'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase tracking-wider border ${
                                  item.type === 'problem'
                                    ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                                    : item.type === 'feature'
                                    ? 'bg-cyan-500/15 border-cyan-500/30 text-cyan-300'
                                    : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                                }`}
                              >
                                {typeLabel}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold uppercase ${
                                  isReviewed
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-amber-400 text-stone-950'
                                }`}
                              >
                                {isReviewed ? 'Reviewed' : 'New'}
                              </span>
                              <span className="text-[11px] font-mono text-stone-400">
                                {item.createdAt ? new Date(item.createdAt).toLocaleString() : 'N/A'}
                              </span>
                            </div>

                            <div className="text-xs text-stone-200 font-semibold">
                              {item.userName || 'Customer'}{' '}
                              {item.userEmail && (
                                <span className="text-amber-200/90 font-mono text-[11px]">
                                  ({item.userEmail})
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="shrink-0">
                            {isReviewed ? (
                              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Reviewed</span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleMarkFeedbackReviewed(item.id)}
                                disabled={markingFeedbackId === item.id}
                                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-stone-950 font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{markingFeedbackId === item.id ? 'Saving...' : 'Mark Reviewed'}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        <p className="mt-3 p-3 rounded-xl bg-black/45 border border-white/5 text-xs sm:text-[13px] text-stone-100 whitespace-pre-wrap leading-relaxed">
                          {item.message}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
        </div>
      </motion.div>
    </div>
  );
};
