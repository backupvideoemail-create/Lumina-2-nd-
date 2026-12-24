import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  Sparkles,
  CreditCard,
  History,
  Shield,
  FileText,
  HelpCircle,
  RotateCcw,
  Trash2,
  ChevronRight,
  LogOut,
  Edit2,
  Check,
  AlertTriangle,
  Zap,
  Lock,
  Mail,
  Heart,
  UploadCloud,
  Cpu,
  MessageSquareHeart
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { SUPPORT_CONFIG } from '../config/subscriptionConfig.ts';
import { isAuthorizedAdminEmail } from '../config/adminConfig.ts';
import { HowItWorksControls } from '../components/FaceSwapHelpModal';
import {
  NEON_VIOLET_CARD_SURFACE,
  NEON_VIOLET_PANEL_SURFACE
} from '../utils/neonSurfaceClasses';
import { AUTH_POLICY } from '../config/authConfig';
import {
  auth,
  googleProvider,
  EmailAuthProvider,
  linkWithCredential,
  linkWithPopup
} from '../services/firebase/firebaseClient';

export const ProfileView: React.FC = () => {
  const {
    user,
    authRestoring,
    wallet,
    activeSubscription,
    cancelSubscription,
    logout,
    setPlansModalOpen,
    setTransactionsModalOpen,
    setSupportModalOpen,
    setFeedbackModalOpen,
    setLegalModal,
    setAuthModalOpen,
    setTopUpModalOpen,
    hasActivePlan,
    isIntroEligible,
    introOfferState,
    updateProfile,
    templates,
    likedTemplates,
    setSelectedTemplate,
    setTemplateManagerOpen,
    setDiagnosticsModalOpen,
    setAdminDashboardOpen,
    isAdmin: serverVerifiedAdmin,
    serverAdminVerified
  } = useApp();

  const isAdmin = Boolean(
    (serverAdminVerified && serverVerifiedAdmin) ||
    serverVerifiedAdmin ||
    (user?.email && isAuthorizedAdminEmail(user.email))
  );

  const [isEditing, setIsEditing] = useState(false);
  const [nameInput, setNameInput] = useState(user?.name || '');
  const [cancellingSub, setCancellingSub] = useState(false);

  const handleSaveProfile = async () => {
    if (nameInput.trim()) {
      await updateProfile(nameInput.trim(), user?.avatar || '');
    }
    setIsEditing(false);
  };

  // In-app confirmation dialog (window.confirm is unreliable inside the Android WebView / Play app).
  const [confirmAction, setConfirmAction] = useState<'cancel_subscription' | 'sign_out' | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);

  // Account Security same-UID linking state (strictly gated behind AUTH_POLICY.emailPasswordEnabled)
  const [linkPassword, setLinkPassword] = useState('');
  const [linkPasswordConfirm, setLinkPasswordConfirm] = useState('');
  const [linkingBusy, setLinkingBusy] = useState(false);
  const [linkMessage, setLinkMessage] = useState('');
  const [linkError, setLinkError] = useState('');
  const [, setProviderRefreshTick] = useState(0);

  const firebaseUser = AUTH_POLICY.emailPasswordEnabled && user ? auth.currentUser : null;
  const linkedProviderIds = firebaseUser?.providerData?.map((p) => p.providerId) || [];
  const hasGoogleLinked = linkedProviderIds.includes('google.com');
  const hasPasswordLinked = linkedProviderIds.includes('password');

  const handleAddStudioPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!AUTH_POLICY.emailPasswordEnabled || !auth.currentUser?.email) return;
    setLinkMessage('');
    setLinkError('');
    if (linkPassword.length < 8) {
      setLinkError('AI Prime Studio password must be at least 8 characters.');
      return;
    }
    if (linkPassword !== linkPasswordConfirm) {
      setLinkError('Passwords do not match.');
      return;
    }
    setLinkingBusy(true);
    try {
      const credential = EmailAuthProvider.credential(auth.currentUser.email, linkPassword);
      const linked = await linkWithCredential(auth.currentUser, credential);
      await linked.user.getIdToken(true);
      setLinkPassword('');
      setLinkPasswordConfirm('');
      setLinkMessage('Studio password added to your existing account and wallet.');
      setProviderRefreshTick((t) => t + 1);
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/email-already-in-use' || code === 'auth/credential-already-in-use') {
        setLinkError('This email already has a separate login credential. Please keep signing in with Google; automatic merging is disabled for safety.');
      } else if (code === 'auth/requires-recent-login') {
        setLinkError('Please sign out and sign back in with Google, then add your Studio password.');
      } else if (code === 'auth/weak-password') {
        setLinkError('Please choose a stronger password (at least 8 characters).');
      } else {
        setLinkError('Could not add a Studio password right now. Please try again later.');
      }
    } finally {
      setLinkingBusy(false);
    }
  };

  const handleLinkGoogleAccount = async () => {
    if (!AUTH_POLICY.emailPasswordEnabled || !auth.currentUser) return;
    setLinkMessage('');
    setLinkError('');
    setLinkingBusy(true);
    try {
      const linked = await linkWithPopup(auth.currentUser, googleProvider);
      await linked.user.getIdToken(true);
      setLinkMessage('Google account linked to your existing account and wallet.');
      setProviderRefreshTick((t) => t + 1);
    } catch (err: any) {
      const code = String(err?.code || '');
      if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
        setLinkError('That Google account is already linked to another user. Automatic account merging is disabled to protect your wallet.');
      } else if (code === 'auth/popup-closed-by-user') {
        setLinkError('Google linking popup was closed before completing.');
      } else {
        setLinkError('Could not link Google account right now. Please try again.');
      }
    } finally {
      setLinkingBusy(false);
    }
  };

  const handleCancelSubscription = async () => {
    setConfirmAction(null);
    setCancellingSub(true);
    try {
      await cancelSubscription();
    } finally {
      setCancellingSub(false);
    }
  };

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await logout();
    } finally {
      setIsSigningOut(false);
      setConfirmAction(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#08080a] pb-32 text-stone-100">
      {/* Header */}
      <div className="sticky top-0 z-30 bg-[#08080a]/85 backdrop-blur-xl border-b border-white/5 px-4 md:px-6 lg:px-8 py-3">
        <div className="max-w-xl md:max-w-3xl lg:max-w-5xl xl:max-w-6xl mx-auto flex items-center justify-between">
          <h2 className="text-xl font-bold font-display text-white">Profile & Account</h2>
          {hasActivePlan ? (
            <button
              onClick={() => setTopUpModalOpen(true)}
              className="hit-44 px-3 py-1.5 rounded-full gold-button text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5 fill-black" />
              <span>Buy More Credits</span>
            </button>
          ) : (
            <button
              onClick={() => setPlansModalOpen(true)}
              className="hit-44 px-3 py-1.5 rounded-full gold-button text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>
                {introOfferState === 'pending_reconciliation'
                  ? 'Verify ₹1 Payment'
                  : isIntroEligible
                  ? 'Unlock Pro (₹1)'
                  : 'View Pro Plans'}
              </span>
            </button>
          )}
        </div>
      </div>

      <div className="max-w-xl md:max-w-3xl lg:max-w-5xl xl:max-w-6xl mx-auto px-4 md:px-6 lg:px-8 pt-6 space-y-6 lg:space-y-0 lg:grid lg:grid-cols-12 lg:gap-6 lg:items-start">
        {/* Left Column on Desktop */}
        <div className="space-y-6 lg:col-span-6 min-w-0">
        {/* 1. Profile Card Header (Overlapping UI concept with Avatar) */}
        <div className={`relative rounded-3xl ${NEON_VIOLET_CARD_SURFACE} p-6 shadow-2xl`}>
          {/* Subtle gold gradient header backdrop */}
          <div className="absolute top-0 inset-x-0 h-20 rounded-t-3xl bg-gradient-to-r from-[#d4af37]/20 via-[#d4af37]/5 to-transparent pointer-events-none" />

          <div className="relative z-10 flex items-start gap-4">
            {authRestoring && !user ? (
              <div className="flex items-center gap-4 w-full" role="status" aria-live="polite">
                <div className="w-16 h-16 rounded-2xl bg-white/5 border border-white/10 animate-pulse shrink-0" />
                <div className="flex-1 min-w-0 space-y-2">
                  <div className="h-5 w-40 rounded-lg bg-white/10 animate-pulse" />
                  <p className="text-xs text-stone-400">Restoring your session…</p>
                </div>
              </div>
            ) : (
              <>
                {/* Avatar */}
                <div className="relative">
                  <img
                    src={user?.avatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=300&q=80'}
                    alt={user?.name || 'Creator'}
                    className="w-16 h-16 rounded-2xl object-cover border-2 border-[#d4af37]/60 shadow-[0_0_16px_rgba(212,175,55,0.25)]"
                  />
                  <div className="absolute -bottom-1 -right-1 px-1.5 py-0.5 rounded-full bg-[#d4af37] text-stone-950 text-[9px] font-extrabold uppercase">
                    {user?.role || 'Creator'}
                  </div>
                </div>

                {/* User Meta */}
                <div className="flex-1 min-w-0">
                  {isEditing ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={nameInput}
                        onChange={(e) => setNameInput(e.target.value)}
                        className="px-2.5 py-1 bg-stone-900 border border-white/20 rounded-lg text-sm text-white focus:outline-none focus:border-[#d4af37]"
                      />
                      <button
                        onClick={handleSaveProfile}
                        className="p-1.5 rounded-lg bg-[#d4af37] text-black hover:bg-amber-400"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <h3 className="text-lg font-bold font-display text-white truncate">
                        {user?.name || 'Guest Creator'}
                      </h3>
                      <button
                        onClick={() => {
                          setNameInput(user?.name || '');
                          setIsEditing(true);
                        }}
                        className="p-1 text-stone-400 hover:text-white"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  <p className="text-xs text-stone-400 mt-0.5 truncate">
                    {user?.email || 'creator@aiprime.studio'}
                  </p>
                  <div className="flex items-center gap-3 mt-2 text-xs text-stone-400">
                    <span>{user?.generationCount || 0} Total Creations</span>
                    <span aria-hidden="true" className="text-stone-600">·</span>
                    <span className="text-[#d4af37]">Active Member</span>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* 2. Server-Authoritative Credit Wallet Card */}
        <div className="p-5 rounded-3xl luxury-irid-thin space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-stone-400">
              Credit Ledger Balance
            </span>
            <button
              onClick={() => setTransactionsModalOpen(true)}
              className="text-xs font-semibold text-[#d4af37] hover:underline flex items-center gap-1"
            >
              <History className="w-3.5 h-3.5" />
              <span>Transaction History</span>
            </button>
          </div>

          <div className="flex items-baseline justify-between">
            <div className="flex items-center gap-2">
              <span className="text-3xl sm:text-4xl font-extrabold font-display text-white">
                {wallet?.balance ?? 0}
              </span>
              <span className="text-base font-bold text-[#f5d77f]">✦ Credits</span>
            </div>

            {hasActivePlan ? (
              <button
                onClick={() => setTopUpModalOpen(true)}
                className="py-2 px-4 gold-button rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 fill-black" />
                <span>+ Buy More Credits</span>
              </button>
            ) : (
              <button
                onClick={() => setPlansModalOpen(true)}
                className="py-2 px-4 gold-button rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <span>
                  {introOfferState === 'pending_reconciliation'
                    ? 'Verify ₹1 Payment'
                    : isIntroEligible
                    ? 'Activate Plan (₹1)'
                    : 'Choose Pro Plan'}
                </span>
              </button>
            )}
          </div>

          <div className="pt-3 border-t border-white/5 grid grid-cols-2 gap-3 text-xs text-stone-400">
            <div>
              <span className="text-stone-500 block text-[11px]">Lifetime Credited:</span>
              <span className="text-stone-200 font-semibold">{wallet?.lifetimeCredits || 0} Credits</span>
            </div>
            <div>
              <span className="text-stone-500 block text-[11px]">Total Spent:</span>
              <span className="text-stone-200 font-semibold">{wallet?.spentCredits || 0} Credits</span>
            </div>
          </div>
        </div>

        {/* Studio Admin Tools - Strictly visible only when authenticated as authorized admin */}
        {isAdmin && (
          <div className="p-5 rounded-3xl bg-gradient-to-br from-[#1c150c] via-[#120f09] to-[#0a0907] border border-[#ff9f00]/40 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-[#ff9f00]" />
                <h4 className="text-base font-bold text-white">Studio Admin Controls</h4>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#ff9f00]/20 text-[#ff9f00] border border-[#ff9f00]/30">
                Authoritative Admin
              </span>
            </div>

            <p className="text-xs text-stone-300">
              Authorized session for <strong className="text-amber-200">{user?.email}</strong>. Access full system controls below:
            </p>

            <button
              onClick={() => setAdminDashboardOpen(true)}
              className="w-full py-3.5 px-4 rounded-2xl bg-gradient-to-r from-[#ff9f00] to-[#ea580c] text-black font-extrabold text-sm flex items-center justify-center gap-2 shadow-[0_8px_25px_rgba(255,159,0,0.35)] cursor-pointer hover:scale-[1.01] transition-all"
            >
              <Shield className="w-4 h-4 text-black stroke-[2.5]" />
              <span>Open Admin Dashboard (5 Sections)</span>
            </button>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                onClick={() => setTemplateManagerOpen(true)}
                className="p-3 rounded-2xl bg-black/60 border border-[#ff9f00]/30 hover:border-[#ff9f00] text-left transition-colors flex items-center justify-between group cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-7 h-7 rounded-xl bg-[#ff9f00]/15 flex items-center justify-center">
                    <UploadCloud className="w-3.5 h-3.5 text-[#ff9f00]" />
                  </div>
                  <div>
                    <h5 className="text-xs font-bold text-white group-hover:text-[#ff9f00] transition-colors">Template Manager</h5>
                    <p className="text-[10px] text-stone-400">Add, Edit & Publish</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-stone-500 group-hover:text-[#ff9f00] transition-colors" />
              </button>

              <button
                onClick={() => setDiagnosticsModalOpen(true)}
                className="p-3 rounded-2xl bg-black/60 border border-emerald-500/30 hover:border-emerald-400 text-left transition-colors flex items-center justify-between group cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <div className="w-7 h-7 rounded-xl bg-emerald-500/15 flex items-center justify-center">
                    <Cpu className="w-3.5 h-3.5 text-emerald-400" />
                  </div>
                  <div>
                    <h5 className="text-xs font-bold text-white group-hover:text-emerald-300 transition-colors">System Diagnostics</h5>
                    <p className="text-[10px] text-stone-400">14 Live Health Probes</p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-stone-500 group-hover:text-emerald-400 transition-colors" />
              </button>
            </div>
          </div>
        )}
        </div>

        {/* Right Column on Desktop */}
        <div className="space-y-6 lg:col-span-6 min-w-0">
        {/* 3. Subscription & Plan Status Card */}
        <div className={`p-5 rounded-3xl ${NEON_VIOLET_CARD_SURFACE} space-y-3`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#d4af37]" />
              <h4 className="text-sm font-bold text-white">Subscription & Mandate</h4>
            </div>

            {activeSubscription && (
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                  activeSubscription.status === 'trial'
                    ? 'bg-amber-400/20 text-amber-300 border border-amber-400/30'
                    : activeSubscription.status === 'active'
                    ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/30'
                    : 'bg-stone-800 text-stone-400'
                }`}
              >
                {activeSubscription.status}
              </span>
            )}
          </div>

          {activeSubscription && activeSubscription.status !== 'cancelled' ? (
            <div className="space-y-3 pt-1">
              <div className={`p-3 rounded-2xl ${NEON_VIOLET_PANEL_SURFACE} flex items-center justify-between`}>
                <div>
                  <h5 className="text-xs font-bold text-white">{activeSubscription.planName}</h5>
                  <p className="text-[11px] text-stone-400 mt-0.5">
                    Next renewal: ₹{activeSubscription.renewalAmount} on{' '}
                    {new Date(activeSubscription.nextChargeAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}
                  </p>
                </div>
                <div className="text-[11px] text-stone-500 font-mono">
                  {activeSubscription.mandateId.slice(0, 12)}
                </div>
              </div>

              {/* Manage / Cancel Subscription Button */}
              <button
                onClick={() => setConfirmAction('cancel_subscription')}
                disabled={cancellingSub}
                className="w-full py-2.5 px-3 rounded-xl border border-red-500/30 bg-red-950/20 hover:bg-red-950/40 text-red-300 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"
              >
                <span>{cancellingSub ? 'Cancelling...' : 'Cancel Subscription (No Fees)'}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between pt-1">
              <div>
                <p className="text-xs text-stone-300 font-medium">
                  {introOfferState === 'pending_reconciliation' ? 'Pending Verification' : 'Free Tier'}
                </p>
                <p className="text-[11px] text-stone-400">
                  {introOfferState === 'pending_reconciliation'
                    ? 'Your ₹1 intro payment is awaiting Razorpay confirmation. Tap to verify and claim 40 credits.'
                    : isIntroEligible
                    ? 'Unlock Pro Pass for ₹1 intro payment (40 credits / 24h, then ₹499/week for 400 credits)'
                    : 'Subscribe to Creator Weekly (₹199) or Creator Monthly (₹998) to generate AI creations.'}
                </p>
              </div>
              <button
                onClick={() => setPlansModalOpen(true)}
                className="hit-44 px-3 py-1.5 rounded-xl gold-button text-xs font-semibold"
              >
                {introOfferState === 'pending_reconciliation'
                  ? 'Verify ₹1'
                  : isIntroEligible
                  ? 'Unlock Pro (₹1)'
                  : 'View Plans'}
              </button>
            </div>
          )}
        </div>
        </div>

        {/* 4. Liked Templates / Favorites (Keeps creations and liked templates separate) */}
        <div className={`p-5 rounded-3xl ${NEON_VIOLET_CARD_SURFACE} space-y-3 lg:col-span-12`}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Heart className="w-4 h-4 text-rose-400 fill-rose-400" />
              <h4 className="text-sm font-bold text-white">Liked Templates & Favorites</h4>
            </div>
            <span className="text-xs font-semibold text-stone-400">
              {likedTemplates.length} Saved
            </span>
          </div>

          {likedTemplates.length === 0 ? (
            <div className={`py-6 text-center text-xs text-stone-400 ${NEON_VIOLET_PANEL_SURFACE} rounded-2xl`}>
              <Heart className="w-6 h-6 text-stone-600 mx-auto mb-1.5 opacity-40" />
              <p>No liked templates yet.</p>
              <p className="text-[11px] text-stone-600 mt-0.5">Tap the heart icon on any template to save it here.</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 lg:gap-3.5 pt-1">
              {templates
                .filter((t) => likedTemplates.includes(t.id))
                .map((tpl) => (
                  <div
                    key={tpl.id}
                    onClick={() => setSelectedTemplate(tpl)}
                    className="group relative rounded-xl overflow-hidden aspect-[9/16] bg-stone-950 border border-white/10 hover:border-amber-400/50 transition-all cursor-pointer shadow-md"
                  >
                    <img
                      src={tpl.cover}
                      alt={tpl.title}
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                    <div className="absolute top-2 right-2 p-1 rounded-full bg-black/60 backdrop-blur-md">
                      <Heart className="w-3 h-3 text-rose-400 fill-rose-400" />
                    </div>
                    <div className="absolute bottom-2 inset-x-2">
                      <p className="text-xs font-bold text-white truncate drop-shadow">{tpl.title}</p>
                      <span className="text-[10px] text-amber-300 font-medium">{tpl.category}</span>
                    </div>
                  </div>
                ))}
            </div>
          )}
        </div>

        {/* Support & Policies side-by-side on desktop */}
        <div className="space-y-6 lg:space-y-0 lg:grid lg:grid-cols-2 lg:gap-6 lg:col-span-12 lg:items-start">
        {/* 5. Support & Direct Assistance */}
        <div className={`p-4 rounded-3xl ${NEON_VIOLET_CARD_SURFACE} space-y-2`}>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-400 px-1">
            Support & Help Desk
          </h4>

          <div className="space-y-1">
            <button
              onClick={() => setSupportModalOpen(true)}
              className="w-full p-3 rounded-2xl hover:bg-white/5 flex items-center justify-between text-xs text-stone-200 transition-colors"
            >
              <div className="flex items-center gap-3">
                <HelpCircle className="w-4 h-4 text-stone-400" />
                <span>Help Desk & FAQs</span>
              </div>
              <ChevronRight className="w-4 h-4 text-stone-500" />
            </button>

            <button
              onClick={() => window.location.href = `mailto:${SUPPORT_CONFIG.email}?subject=AI%20Prime%20Studio%20Support`}
              className="w-full p-3 rounded-2xl hover:bg-white/5 flex items-center justify-between text-xs text-stone-200 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Mail className="w-4 h-4 text-[#d4af37]" />
                <div className="text-left">
                  <span className="block text-white font-medium">Email Support</span>
                  <span className="block text-[10px] text-stone-400 font-mono">{SUPPORT_CONFIG.email}</span>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-stone-500" />
            </button>

            <button
              onClick={() => setLegalModal('refund')}
              className="w-full p-3 rounded-2xl hover:bg-white/5 flex items-center justify-between text-xs text-stone-200 transition-colors"
            >
              <div className="flex items-center gap-3">
                <RotateCcw className="w-4 h-4 text-stone-400" />
                <span>Refund &amp; Credit Policy</span>
              </div>
              <ChevronRight className="w-4 h-4 text-stone-500" />
            </button>

            <button
              type="button"
              onClick={() => setFeedbackModalOpen(true)}
              className="w-full min-h-[44px] p-3 rounded-2xl hover:bg-white/5 flex items-center justify-between text-xs text-stone-200 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-3">
                <MessageSquareHeart className="w-4 h-4 text-[#d4af37]" />
                <div className="text-left">
                  <span className="block text-white font-medium">Feedback &amp; Suggestions</span>
                  <span className="block text-[10px] text-stone-400">Report issue or suggest feature</span>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-stone-500" />
            </button>

            <div className={`w-full p-3 rounded-2xl ${NEON_VIOLET_PANEL_SURFACE} flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-stone-200`}>
              <div className="text-left">
                <span className="block text-white font-medium">Studio Video Tutorials</span>
                <span className="block text-[10px] text-stone-400">Step-by-step FaceSwap, Photo &amp; Video guides</span>
              </div>
              <HowItWorksControls placement="profile_support" />
            </div>
          </div>
        </div>

        {/* 4b. Account Security (Same-UID linking; strictly gated behind AUTH_POLICY.emailPasswordEnabled) */}
        {AUTH_POLICY.emailPasswordEnabled && user && firebaseUser && (
          <div className={`p-4 rounded-3xl ${NEON_VIOLET_CARD_SURFACE} space-y-3`}>
            <div className="flex items-center justify-between px-1">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#d4af37]" />
                <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-300">
                  Account Security
                </h4>
              </div>
              <span className="text-[10px] font-semibold text-stone-400">
                Single Wallet &amp; UID
              </span>
            </div>

            {linkMessage && (
              <div className="p-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/35 text-emerald-200 text-xs">
                {linkMessage}
              </div>
            )}
            {linkError && (
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs">
                {linkError}
              </div>
            )}

            {hasGoogleLinked && hasPasswordLinked ? (
              <div className="p-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2.5 text-xs text-emerald-200">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Both Google Sign-In and AI Prime Studio Password are linked to this same account.</span>
              </div>
            ) : hasGoogleLinked && !hasPasswordLinked ? (
              <form onSubmit={handleAddStudioPassword} className="space-y-2.5">
                <p className="text-[11px] text-stone-400 px-1 leading-relaxed">
                  Add a separate AI Prime Studio password for <strong className="text-stone-200">{firebaseUser.email}</strong> (never use your Google password).
                </p>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={linkPassword}
                  onChange={(e) => setLinkPassword(e.target.value)}
                  placeholder="New Studio password (min 8 chars)"
                  className="w-full px-3 py-2.5 rounded-xl bg-black/50 border border-white/12 text-xs text-white placeholder:text-stone-500 focus:outline-none focus:border-[#d4af37]/60"
                />
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={linkPasswordConfirm}
                  onChange={(e) => setLinkPasswordConfirm(e.target.value)}
                  placeholder="Confirm Studio password"
                  className="w-full px-3 py-2.5 rounded-xl bg-black/50 border border-white/12 text-xs text-white placeholder:text-stone-500 focus:outline-none focus:border-[#d4af37]/60"
                />
                <button
                  type="submit"
                  disabled={linkingBusy}
                  className="w-full py-2.5 px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-[#d4af37]/30 text-xs font-bold text-[#f5d77f] cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {linkingBusy ? 'Linking...' : 'Add Studio Password'}
                </button>
              </form>
            ) : hasPasswordLinked && !hasGoogleLinked ? (
              <div className="space-y-2.5">
                <p className="text-[11px] text-stone-400 px-1 leading-relaxed">
                  Link your Google account for faster one-tap sign-in on this same account and credit wallet.
                </p>
                <button
                  type="button"
                  onClick={handleLinkGoogleAccount}
                  disabled={linkingBusy}
                  className="w-full py-2.5 px-3 rounded-xl bg-white text-stone-900 text-xs font-bold cursor-pointer hover:bg-stone-100 disabled:opacity-50 transition-colors"
                >
                  {linkingBusy ? 'Linking...' : 'Link Google Account'}
                </button>
              </div>
            ) : null}
          </div>
        )}

        {/* 5. Legal, Privacy & Account Deletion */}
        <div className={`p-4 rounded-3xl ${NEON_VIOLET_CARD_SURFACE} space-y-2`}>
          <h4 className="text-xs font-semibold uppercase tracking-wider text-stone-400 px-1">
            Policies & Account Management
          </h4>

          <div className="space-y-1">
            <button
              onClick={() => setLegalModal('privacy')}
              className="w-full p-3 rounded-2xl hover:bg-white/5 flex items-center justify-between text-xs text-stone-200 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Shield className="w-4 h-4 text-stone-400" />
                <span>Privacy Policy</span>
              </div>
              <ChevronRight className="w-4 h-4 text-stone-500" />
            </button>

            <button
              onClick={() => setLegalModal('terms')}
              className="w-full p-3 rounded-2xl hover:bg-white/5 flex items-center justify-between text-xs text-stone-200 transition-colors"
            >
              <div className="flex items-center gap-3">
                <FileText className="w-4 h-4 text-stone-400" />
                <span>Terms & Conditions</span>
              </div>
              <ChevronRight className="w-4 h-4 text-stone-500" />
            </button>

            <button
              onClick={() => setLegalModal('delete')}
              className="w-full p-3 rounded-2xl hover:bg-red-950/20 flex items-center justify-between text-xs text-red-400 transition-colors"
            >
              <div className="flex items-center gap-3">
                <Trash2 className="w-4 h-4 text-red-400" />
                <span>Permanent Account & Media Deletion</span>
              </div>
              <ChevronRight className="w-4 h-4 text-red-500/60" />
            </button>

            {user ? (
              <button
                type="button"
                onClick={() => setConfirmAction('sign_out')}
                className="w-full p-3 rounded-2xl hover:bg-white/5 flex items-center justify-between text-xs text-stone-300 hover:text-white transition-colors min-h-[44px]"
              >
                <div className="flex items-center gap-3">
                  <LogOut className="w-4 h-4 text-stone-400" />
                  <span>Sign out</span>
                </div>
                <ChevronRight className="w-4 h-4 text-stone-500" />
              </button>
            ) : authRestoring ? (
              <div
                role="status"
                aria-live="polite"
                className="w-full p-3 rounded-2xl flex items-center justify-between text-xs text-stone-400 min-h-[44px]"
              >
                <span>Restoring session…</span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="w-full p-3 rounded-2xl hover:bg-white/5 flex items-center justify-between text-xs text-stone-300 hover:text-white transition-colors min-h-[44px]"
              >
                <div className="flex items-center gap-3">
                  <LogOut className="w-4 h-4 text-stone-400" />
                  <span>Sign in</span>
                </div>
                <ChevronRight className="w-4 h-4 text-stone-500" />
              </button>
            )}
          </div>
        </div>
        </div>

        {/* Footer info */}
        <div className="text-center text-[11px] text-stone-600 pt-2 pb-6 lg:col-span-12">
          AI Prime Studio · Secure HTTPS connection
        </div>
      </div>
      {confirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={confirmAction === 'sign_out' ? 'Sign out' : 'Cancel subscription'}
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 px-5"
          onClick={() => !isSigningOut && setConfirmAction(null)}
        >
          <div
            className={`w-full max-w-sm rounded-3xl ${NEON_VIOLET_PANEL_SURFACE} p-5 space-y-4 shadow-2xl`}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-extrabold text-white">
              {confirmAction === 'sign_out' ? 'Sign out?' : 'Cancel subscription?'}
            </h3>
            <p className="text-sm text-stone-300 leading-relaxed">
              {confirmAction === 'sign_out'
                ? 'You will be signed out on this device. Your creations and credits stay safe in your account — sign in again anytime.'
                : 'Are you sure you want to cancel your Double Bonanza subscription (₹499/week)? You will retain all your current unexpired credits.'}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                disabled={isSigningOut}
                className="min-h-[44px] rounded-2xl bg-white/10 text-sm font-bold text-white hover:bg-white/15 transition-colors"
              >
                {confirmAction === 'sign_out' ? 'Stay signed in' : 'Keep plan'}
              </button>
              <button
                type="button"
                onClick={confirmAction === 'sign_out' ? handleSignOut : handleCancelSubscription}
                disabled={isSigningOut}
                className="min-h-[44px] rounded-2xl gold-button text-sm font-extrabold"
              >
                {confirmAction === 'sign_out'
                  ? (isSigningOut ? 'Signing out…' : 'Sign out')
                  : 'Yes, cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
