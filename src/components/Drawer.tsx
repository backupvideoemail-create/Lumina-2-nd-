import React, { useEffect } from 'react';
import { getDisplayedSpendableBalance } from '../utils/walletDisplay';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  Sparkles,
  Zap,
  Grid,
  Clapperboard,
  User,
  CreditCard,
  HelpCircle,
  Shield,
  FileText,
  RotateCcw,
  Trash2,
  ChevronRight,
  ExternalLink,
  Cpu,
  UploadCloud,
  MessageSquareHeart,
  Layers
} from 'lucide-react';
import { Logo, LogoMark } from './Logo';
import { useApp } from '../context/AppContext';

export const Drawer: React.FC = () => {
  const {
    drawerOpen,
    setDrawerOpen,
    user,
    authRestoring,
    wallet,
    activeTab,
    setActiveTab,
    setPlansModalOpen,
    setTopUpModalOpen,
    hasActivePlan,
    isIntroEligible,
    introOfferState,
    setSupportModalOpen,
    setFeedbackModalOpen,
    setLegalModal,
    setAuthModalOpen,
    setTemplateManagerOpen,
    setDiagnosticsModalOpen,
    setAdminDashboardOpen,
    isAdmin: serverVerifiedAdmin,
    serverAdminVerified,
    refreshUserData,
    setStudioSubView
  } = useApp();

  // Authoritative dual-admin accounts: backupvideoemail@gmail.com and ai.prime.studio.pro@gmail.com
  // Admin UI is strictly isolated to server-verified session (eliminating client-side user.role/email fallback)
  const isAdmin = Boolean(serverAdminVerified && serverVerifiedAdmin);

  // Proactively re-verify admin session when drawer opens if verification is pending
  useEffect(() => {
    if (drawerOpen && user && !serverAdminVerified) {
      refreshUserData();
    }
  }, [drawerOpen, user, serverAdminVerified, refreshUserData]);

  const handleNav = (tab: 'home' | 'templates' | 'studio' | 'creations' | 'profile') => {
    if (tab === 'studio') setStudioSubView('hub');
    setActiveTab(tab);
    setDrawerOpen(false);
  };

  return (
    <AnimatePresence>
      {drawerOpen && (
        <div className="fixed inset-0 z-50 overflow-hidden">
          {/* Backdrop Dimming */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 bg-black/75 backdrop-blur-sm"
          />

          {/* Drawer Content */}
          <motion.div
            initial={{ x: '-100%' }}
            animate={{ x: 0 }}
            exit={{ x: '-100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 300 }}
            className="relative w-full max-w-xs h-full bg-[#0d0d12] border-r border-white/10 shadow-2xl flex flex-col justify-between overflow-y-auto no-scrollbar"
          >
            <div>
              {/* Header */}
              <div className="p-5 border-b border-white/10 flex items-center justify-between">
                <Logo size="sm" />
                <button
                  onClick={() => setDrawerOpen(false)}
                  className="p-2 text-stone-400 hover:text-white rounded-lg hover:bg-white/5 transition-colors"
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* User Quick Profile Card */}
              <div className="p-4 m-4 rounded-2xl bg-gradient-to-br from-stone-900/90 to-stone-950/80 border border-white/10">
                {user ? (
                  <div className="flex items-center gap-3">
                    <img
                      src={user.avatar}
                      alt={user.name}
                      className="w-12 h-12 rounded-xl object-cover border border-[#d4af37]/40 shadow-md"
                    />
                    <div className="flex-1 min-w-0">
                      <h4 className="text-sm font-semibold text-white truncate">{user.name}</h4>
                      <div className="flex items-center gap-1.5 text-xs text-[#d4af37]">
                        <Sparkles className="w-3.5 h-3.5 fill-[#d4af37]" />
                        <span className="font-semibold">{getDisplayedSpendableBalance(wallet)} Credits</span>
                      </div>
                    </div>
                  </div>
                ) : authRestoring ? (
                  <div className="flex items-center gap-3" role="status" aria-live="polite">
                    <div className="w-12 h-12 rounded-xl bg-white/5 border border-white/10 animate-pulse shrink-0" />
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <h4 className="text-sm font-semibold text-stone-200">Restoring session…</h4>
                      <p className="text-xs text-stone-400">Verifying your account</p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-semibold text-white">Guest Creator</h4>
                      <p className="text-xs text-stone-400">Join AI Prime Studio</p>
                    </div>
                    <button
                      onClick={() => {
                        setDrawerOpen(false);
                        setAuthModalOpen(true);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#d4af37] text-black"
                    >
                      Join
                    </button>
                  </div>
                )}

                {/* Plan / Top-Up Action Button */}
                {hasActivePlan ? (
                  <button
                    onClick={() => {
                      setDrawerOpen(false);
                      setTopUpModalOpen(true);
                    }}
                    className="mt-3 w-full py-2.5 px-3 rounded-xl gold-button text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Zap className="w-3.5 h-3.5 fill-black" />
                    <span>Buy More Credits (Top-Up)</span>
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setDrawerOpen(false);
                      setPlansModalOpen(true);
                    }}
                    className="mt-3 w-full py-2.5 px-3 rounded-xl gold-button text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span>
                      {introOfferState === 'pending_reconciliation'
                        ? 'Verify Pending ₹1 Payment'
                        : isIntroEligible
                        ? 'Unlock Pro Pass (₹1)'
                        : 'Unlock Pro Plans'}
                    </span>
                  </button>
                )}
              </div>

              {/* Primary Links */}
              <div className="px-3 py-2 space-y-1">
                <button
                  onClick={() => handleNav('home')}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    activeTab === 'home'
                      ? 'bg-white/10 text-white'
                      : 'text-stone-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="relative flex h-4 w-4 items-center justify-center"><LogoMark size={26} active={activeTab === 'home'} className="absolute" /></span>
                    <span>Home</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-600" />
                </button>

                <button
                  onClick={() => handleNav('templates')}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    activeTab === 'templates'
                      ? 'bg-white/10 text-white'
                      : 'text-stone-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Grid className={`w-4 h-4 ${activeTab === 'templates' ? 'text-[#d4af37]' : 'text-stone-400'}`} />
                    <span>Explore Templates</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-600" />
                </button>

                <button
                  onClick={() => handleNav('studio')}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    activeTab === 'studio'
                      ? 'bg-white/10 text-white'
                      : 'text-stone-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Layers className={`w-4 h-4 ${activeTab === 'studio' ? 'text-[#d4af37]' : 'text-stone-400'}`} />
                    <span>Studio Hub</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-600" />
                </button>

                <button
                  onClick={() => handleNav('creations')}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    activeTab === 'creations'
                      ? 'bg-white/10 text-white'
                      : 'text-stone-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Clapperboard className={`w-4 h-4 ${activeTab === 'creations' ? 'text-[#d4af37]' : 'text-stone-400'}`} />
                    <span>My Creations</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-600" />
                </button>

                <button
                  onClick={() => handleNav('profile')}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    activeTab === 'profile'
                      ? 'bg-white/10 text-white'
                      : 'text-stone-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <User className={`w-4 h-4 ${activeTab === 'profile' ? 'text-[#d4af37]' : 'text-stone-400'}`} />
                    <span>User Profile & Wallet</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-600" />
                </button>

                <button
                  onClick={() => {
                    setDrawerOpen(false);
                    setPlansModalOpen(true);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-stone-300 hover:bg-white/5 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <CreditCard className="w-4 h-4 text-[#d4af37]" />
                    <span>Credits & Plans</span>
                  </div>
                  <span className="text-[11px] font-semibold text-[#d4af37] px-2 py-0.5 rounded bg-[#d4af37]/10">
                    {isIntroEligible ? 'From ₹1' : 'From ₹199'}
                  </span>
                </button>

                <button
                  onClick={() => {
                    setDrawerOpen(false);
                    setSupportModalOpen(true);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-stone-300 hover:bg-white/5 hover:text-white transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <HelpCircle className="w-4 h-4 text-stone-400" />
                    <span>Support & FAQs</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-600" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    setFeedbackModalOpen(true);
                  }}
                  className="w-full min-h-[44px] flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium text-stone-300 hover:bg-white/5 hover:text-white transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3">
                    <MessageSquareHeart className="w-4 h-4 text-[#d4af37]" />
                    <span>Feedback &amp; Suggestions</span>
                  </div>
                  <ChevronRight className="w-4 h-4 text-stone-600" />
                </button>

                {/* Studio Tools & Admin - Strictly isolated to verified business admins */}
                {isAdmin && (
                  <div className="pt-2 border-t border-white/5 space-y-1">
                    <button
                      onClick={() => {
                        setDrawerOpen(false);
                        setAdminDashboardOpen(true);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-[#ff9f00]/15 to-transparent border border-[#ff9f00]/30 hover:border-[#ff9f00] transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <Shield className="w-4 h-4 text-[#ff9f00]" />
                        <span>Admin Dashboard</span>
                      </div>
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#ff9f00] text-black">
                        PRO
                      </span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Footer Legal & Safety Links */}
            <div className="p-4 border-t border-white/10 space-y-2">
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-stone-500">
                <button
                  onClick={() => {
                    setDrawerOpen(false);
                    setLegalModal('privacy');
                  }}
                  className="hover:text-stone-300 transition-colors"
                >
                  Privacy
                </button>
                <button
                  onClick={() => {
                    setDrawerOpen(false);
                    setLegalModal('terms');
                  }}
                  className="hover:text-stone-300 transition-colors"
                >
                  Terms
                </button>
                <button
                  onClick={() => {
                    setDrawerOpen(false);
                    setLegalModal('refund');
                  }}
                  className="hover:text-stone-300 transition-colors"
                >
                  Refund Policy
                </button>
                <button
                  onClick={() => {
                    setDrawerOpen(false);
                    setLegalModal('delete');
                  }}
                  className="hover:text-red-400 transition-colors"
                >
                  Delete Account
                </button>
              </div>

              <p className="text-[11px] text-stone-600 pt-1">
                AI Prime Studio © 2026. All rights reserved.
              </p>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
