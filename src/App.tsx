import React, { Component, ErrorInfo, ReactNode, Suspense, lazy, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ShieldAlert, RotateCw } from 'lucide-react';
import { AppProvider, useApp } from './context/AppContext';
import { HomeView } from './views/HomeView';
import { BottomNav } from './components/BottomNav';
import { BackgroundGenerationPill } from './components/BackgroundGenerationPill';
import { FaceSwapHelpModal } from './components/FaceSwapHelpModal';

interface LazyBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class LazyViewErrorBoundary extends Component<{ children: ReactNode }, LazyBoundaryState> {
  state: LazyBoundaryState = { hasError: false, errorMessage: '' };

  static getDerivedStateFromError(error: Error): LazyBoundaryState {
    return { hasError: true, errorMessage: error?.message || 'View failed to render' };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    const msg = error?.message || '';
    const isStaleBundleError =
      msg.includes("reading 'useState'") ||
      msg.includes("reading 'useEffect'") ||
      msg.includes('Invalid hook call') ||
      msg.includes('Failed to fetch dynamically imported module') ||
      msg.includes('Importing a module script failed');

    if (isStaleBundleError && typeof window !== 'undefined') {
      try {
        const key = 'ai_prime_chunk_reload_at';
        const lastReload = Number(window.sessionStorage.getItem(key) || '0');
        if (!lastReload || Date.now() - lastReload > 15000) {
          window.sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {
        // Fallback to manual reload button below
      }
    }
    console.error('[App] View render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center">
            <ShieldAlert className="w-7 h-7 text-amber-300" />
          </div>
          <div className="space-y-1 max-w-sm">
            <h3 className="text-base font-bold text-white">App Updated — Refresh Needed</h3>
            <p className="text-xs text-stone-400">
              A newer studio bundle is active. Tap reload to refresh cleanly.
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2.5 rounded-xl gold-button text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer"
          >
            <RotateCw className="w-4 h-4" />
            <span>Reload Studio</span>
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const TemplatesView = lazy(() =>
  import('./views/TemplatesView').then((m) => ({ default: m.TemplatesView }))
);
const StudioView = lazy(() =>
  import('./views/StudioView').then((m) => ({ default: m.StudioView }))
);
const CreationsView = lazy(() =>
  import('./views/CreationsView').then((m) => ({ default: m.CreationsView }))
);
const ProfileView = lazy(() =>
  import('./views/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const Drawer = lazy(() =>
  import('./components/Drawer').then((m) => ({ default: m.Drawer }))
);
const TemplateDetailModal = lazy(() =>
  import('./components/TemplateDetailModal').then((m) => ({ default: m.TemplateDetailModal }))
);
const InsufficientCreditsModal = lazy(() =>
  import('./components/InsufficientCreditsModal').then((m) => ({ default: m.InsufficientCreditsModal }))
);
const GenerationViewerModal = lazy(() =>
  import('./components/GenerationViewerModal').then((m) => ({ default: m.GenerationViewerModal }))
);
const PlansModal = lazy(() =>
  import('./components/PlansModal').then((m) => ({ default: m.PlansModal }))
);
const TopUpModal = lazy(() =>
  import('./components/TopUpModal').then((m) => ({ default: m.TopUpModal }))
);
const TransactionLedgerModal = lazy(() =>
  import('./components/TransactionLedgerModal').then((m) => ({ default: m.TransactionLedgerModal }))
);
const SupportModal = lazy(() =>
  import('./components/SupportModal').then((m) => ({ default: m.SupportModal }))
);
const LegalModal = lazy(() =>
  import('./components/LegalModal').then((m) => ({ default: m.LegalModal }))
);
const ReportModal = lazy(() =>
  import('./components/ReportModal').then((m) => ({ default: m.ReportModal }))
);
const AuthModal = lazy(() =>
  import('./components/AuthModal').then((m) => ({ default: m.AuthModal }))
);
const FaceSwapModal = lazy(() =>
  import('./components/FaceSwapModal').then((m) => ({ default: m.FaceSwapModal }))
);
const TemplateManagerModal = lazy(() =>
  import('./components/TemplateManagerModal').then((m) => ({ default: m.TemplateManagerModal }))
);
const DiagnosticsModal = lazy(() =>
  import('./components/DiagnosticsModal').then((m) => ({ default: m.DiagnosticsModal }))
);
const AdminDashboardModal = lazy(() =>
  import('./components/AdminDashboardModal').then((m) => ({ default: m.AdminDashboardModal }))
);
const FeedbackModal = lazy(() =>
  import('./components/FeedbackModal').then((m) => ({ default: m.FeedbackModal }))
);

const AppContent: React.FC = () => {
  const {
    activeTab,
    templateManagerOpen,
    setTemplateManagerOpen,
    diagnosticsModalOpen,
    setDiagnosticsModalOpen,
    adminDashboardOpen,
    setAdminDashboardOpen,
    selectedTemplate,
    setLegalModal,
    legalModal,
    faceSwapHelpOpen,
    setFaceSwapHelpOpen,
    faceSwapHelpPlacement,
    faceSwapModalOpen,
    drawerOpen,
    insufficientCreditsModal,
    activeGeneration,
    plansModalOpen,
    topUpModalOpen,
    transactionsModalOpen,
    supportModalOpen,
    feedbackModalOpen,
    reportModalGenId,
    authModalOpen
  } = useApp();
  const [screenshotWarning, setScreenshotWarning] = useState(false);
  const [isWindowBlurred, setIsWindowBlurred] = useState(false);
  const [returnToAdminDashboard, setReturnToAdminDashboard] = useState(false);

  // Sync direct web URL routes (/privacy, /terms, /refund, /delete-account) used by Android & Play Console
  useEffect(() => {
    const syncLegalRouteFromPath = () => {
      const normalized = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
      if (normalized === '/privacy' || normalized === '/privacy-policy') {
        setLegalModal('privacy');
      } else if (normalized === '/terms' || normalized === '/terms-of-service') {
        setLegalModal('terms');
      } else if (normalized === '/refund' || normalized === '/refund-policy') {
        setLegalModal('refund');
      } else if (normalized === '/delete-account') {
        setLegalModal('delete');
      }
    };
    syncLegalRouteFromPath();
    window.addEventListener('popstate', syncLegalRouteFromPath);
    return () => window.removeEventListener('popstate', syncLegalRouteFromPath);
  }, [setLegalModal]);

  // COMPREHENSIVE ANTI-SCREENSHOT & CONTENT PROTECTION
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Detect PrintScreen, Ctrl+P (Print), Ctrl+S (Save), or Mac screenshot shortcuts
      const isPrintScreen = e.key === 'PrintScreen' || e.code === 'PrintScreen';
      const isPrintShortcut = (e.ctrlKey || e.metaKey) && (e.key === 'p' || e.key === 'P');
      const isSaveShortcut = (e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S');
      const isMacScreenshot = (e.metaKey && e.shiftKey && (e.key === '3' || e.key === '4' || e.key === '5'));
      const isInspectShortcut = (e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'I' || e.key === 'i' || e.key === 'C' || e.key === 'c');

      if (isPrintScreen || isPrintShortcut || isSaveShortcut || isMacScreenshot || isInspectShortcut) {
        e.preventDefault();
        e.stopPropagation();
        setScreenshotWarning(true);
        setTimeout(() => setScreenshotWarning(false), 3000);
      }
    };

    // When snipping tool or screen capture is invoked, browser window blurs
    const handleBlur = () => {
      if (selectedTemplate) {
        setIsWindowBlurred(true);
      }
    };

    const handleFocus = () => {
      setIsWindowBlurred(false);
    };

    // Global right-click & drag prevention
    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleDragStart = (e: DragEvent) => {
      e.preventDefault();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('dragstart', handleDragStart);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('dragstart', handleDragStart);
    };
  }, [selectedTemplate]);

  return (
    <div className={`relative min-h-screen bg-[#08080a] text-stone-100 flex flex-col font-sans selection:bg-[#d4af37]/30 selection:text-amber-200 ${isWindowBlurred ? 'filter blur-md select-none' : ''}`}>
      {/* Screenshot Warning Banner */}
      <AnimatePresence>
        {screenshotWarning && (
          <motion.div
            initial={{ opacity: 0, y: -40 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -40 }}
            className="fixed top-4 inset-x-4 z-50 max-w-md mx-auto p-3.5 rounded-2xl bg-amber-500 text-black font-extrabold text-xs shadow-2xl flex items-center justify-center gap-2 border border-amber-300"
          >
            <ShieldAlert className="w-5 h-5 shrink-0" />
            <span>Protected Content: Screenshots and screen recording are restricted in AI Prime Studio.</span>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Active Tab Screen with Smooth Transition */}
      <main className="flex-1 w-full">
        <LazyViewErrorBoundary>
          <Suspense fallback={null}>
            <AnimatePresence initial={false} mode="wait">
              {activeTab === 'home' && (
                <motion.div
                  key="home"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <HomeView />
                </motion.div>
              )}

              {activeTab === 'templates' && (
                <motion.div
                  key="templates"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <TemplatesView />
                </motion.div>
              )}

              {activeTab === 'studio' && (
                <motion.div
                  key="studio"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <StudioView />
                </motion.div>
              )}

              {activeTab === 'creations' && (
                <motion.div
                  key="creations"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <CreationsView />
                </motion.div>
              )}

              {activeTab === 'profile' && (
                <motion.div
                  key="profile"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  <ProfileView />
                </motion.div>
              )}
            </AnimatePresence>
          </Suspense>
        </LazyViewErrorBoundary>
      </main>

      {/* Floating Background Job Status Pill & Bottom Navigation Bar */}
      <BackgroundGenerationPill />
      <BottomNav />

      {/* Lazy-Loaded Side Drawer, Overlay Modals & Admin Tools */}
      <LazyViewErrorBoundary>
        <Suspense fallback={null}>
          {drawerOpen && <Drawer />}
          {selectedTemplate && <TemplateDetailModal />}
          {insufficientCreditsModal?.open && <InsufficientCreditsModal />}
          {activeGeneration && <GenerationViewerModal />}
          {plansModalOpen && <PlansModal />}
          {topUpModalOpen && <TopUpModal />}
          {transactionsModalOpen && <TransactionLedgerModal />}
          {supportModalOpen && <SupportModal />}
          {feedbackModalOpen && <FeedbackModal />}
          {legalModal && <LegalModal />}
          {reportModalGenId && <ReportModal />}
          {authModalOpen && <AuthModal />}
          {faceSwapModalOpen && <FaceSwapModal />}
          {faceSwapHelpOpen && !faceSwapModalOpen && (
            <FaceSwapHelpModal
              isOpen={faceSwapHelpOpen && !faceSwapModalOpen}
              placement={faceSwapHelpPlacement}
              onClose={() => setFaceSwapHelpOpen(false)}
            />
          )}
          {templateManagerOpen && (
            <TemplateManagerModal
              isOpen={templateManagerOpen}
              onClose={() => {
                setTemplateManagerOpen(false);
                setReturnToAdminDashboard(false);
              }}
              onBackToParent={
                returnToAdminDashboard
                  ? () => {
                      setTemplateManagerOpen(false);
                      setReturnToAdminDashboard(false);
                      setAdminDashboardOpen(true);
                    }
                  : undefined
              }
            />
          )}
          {diagnosticsModalOpen && (
            <DiagnosticsModal isOpen={diagnosticsModalOpen} onClose={() => setDiagnosticsModalOpen(false)} />
          )}
          {adminDashboardOpen && (
            <AdminDashboardModal
              isOpen={adminDashboardOpen}
              onClose={() => setAdminDashboardOpen(false)}
              onOpenContentStudio={() => {
                setReturnToAdminDashboard(true);
                setAdminDashboardOpen(false);
                setTemplateManagerOpen(true);
              }}
            />
          )}
        </Suspense>
      </LazyViewErrorBoundary>
    </div>
  );
};

export default function App() {
  return (
    <AppProvider>
      <AppContent />
    </AppProvider>
  );
}
