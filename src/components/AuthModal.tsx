import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Mail,
  Lock,
  ArrowLeft
} from 'lucide-react';
import {
  AuthAnimatedHero,
  AuthCardHeader,
  type AuthHeroMode
} from './AuthAnimatedHero';
import { useApp } from '../context/AppContext';
import { AUTH_POLICY, PHONE_AUTH_ENABLED } from '../config/authConfig';
import {
  auth,
  googleProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  reload,
  ensureAuthBestPersistence,
  type FirebaseUser
} from '../services/firebase/firebaseClient';
import {
  clearStoredSessionToken,
  exchangeFirebaseSessionWithRetry,
  isMobileOrStandaloneBrowser,
  isRunningInsideIframe,
  savePendingAuthActionToStorage,
  REDIRECT_AUTH_IN_PROGRESS_KEY,
  REDIRECT_ATTEMPT_TS_KEY
} from '../utils/authSession';

function reportAuthFailure(
  vector: 'AUTH_LOGIN_FAILURE' | 'SESSION_PERSISTENCE_FAILURE',
  message: string,
  errorStage: string,
  errorCode?: string
) {
  try {
    fetch('/api/errors/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        vector,
        severity: vector === 'SESSION_PERSISTENCE_FAILURE' ? 'CRITICAL' : 'ERROR',
        message: message.slice(0, 220),
        errorStage,
        errorCode,
        endpoint: '/api/auth/firebase-session'
      })
    }).catch(() => {});
  } catch {}
}

function getFriendlyEmailAuthError(code: string, mode: 'signin' | 'signup'): string {
  switch (code) {
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Please choose a stronger AI Prime Studio password (at least 8 characters).';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in with Google or resetting your password.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Email or password did not match. If you originally signed up with Google, please use Continue with Google.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support.';
    case 'auth/network-request-failed':
      return 'Network request failed. Please check your internet connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Email sign-in is not available right now. Please continue with Google.';
    default:
      return mode === 'signup'
        ? 'Could not create your account right now. Please try again or continue with Google.'
        : 'Could not sign in right now. Please check your details or continue with Google.';
  }
}

export const AuthModal: React.FC = () => {
  const { authModalOpen, setAuthModalOpen, onAuthSuccess, pendingAction } = useApp();

  const [step, setStep] = useState<'ready' | 'authenticated'>('ready');
  const [authView, setAuthView] = useState<'google' | 'email'>('google');
  const [emailMode, setEmailMode] = useState<'signin' | 'signup'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [emailNotice, setEmailNotice] = useState('');
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [persistenceNotice, setPersistenceNotice] = useState('');
  const [persistenceMode, setPersistenceMode] = useState<'local' | 'session' | 'none'>('local');
  const [showRedirectFallbackButton, setShowRedirectFallbackButton] = useState(false);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);

  // Scoped fullscreen interactive ribbon gesture refs (zero React re-renders per pointer frame)
  const gestureHostRef = useRef<HTMLDivElement | null>(null);
  const ribbonStageRef = useRef<HTMLDivElement | null>(null);

  const setParallaxVars = (nx: number, ny: number) => {
    const stage = ribbonStageRef.current;
    if (!stage) return;
    stage.style.setProperty('--authfx-far-x', `${(nx * 10).toFixed(2)}px`);
    stage.style.setProperty('--authfx-far-y', `${(ny * 8).toFixed(2)}px`);
    stage.style.setProperty('--authfx-mid-x', `${(nx * -16).toFixed(2)}px`);
    stage.style.setProperty('--authfx-mid-y', `${(ny * 12).toFixed(2)}px`);
    stage.style.setProperty('--authfx-near-x', `${(nx * 24).toFixed(2)}px`);
    stage.style.setProperty('--authfx-near-y', `${(ny * -16).toFixed(2)}px`);
  };

  const resetPointerMotion = () => {
    const stage = ribbonStageRef.current;
    if (!stage) return;
    stage.style.setProperty('--authfx-far-x', '0px');
    stage.style.setProperty('--authfx-far-y', '0px');
    stage.style.setProperty('--authfx-mid-x', '0px');
    stage.style.setProperty('--authfx-mid-y', '0px');
    stage.style.setProperty('--authfx-near-x', '0px');
    stage.style.setProperty('--authfx-near-y', '0px');
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const host = gestureHostRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height) * 2 - 1));
    setParallaxVars(nx, ny);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    handlePointerMove(e);
    const stage = ribbonStageRef.current;
    if (!stage) return;
    stage.classList.remove('authfx-is-pulsing');
    void stage.offsetWidth;
    stage.classList.add('authfx-is-pulsing');
  };

  const handleRibbonAnimationEnd = (e: React.AnimationEvent<HTMLDivElement>) => {
    if (e.animationName === 'authfx-tap-pulse') {
      ribbonStageRef.current?.classList.remove('authfx-is-pulsing');
    }
  };

  useEffect(() => {
    if (!authModalOpen) {
      setStep('ready');
      setAuthView('google');
      setEmailMode('signin');
      setEmailInput('');
      setPasswordInput('');
      setConfirmPasswordInput('');
      setEmailNotice('');
      setErrorMessage('');
      setPersistenceNotice('');
      setPersistenceMode('local');
      setUnauthorizedDomain(null);
      setCopiedDomain(false);
      setLoading(false);
      setRedirecting(false);
      setShowRedirectFallbackButton(false);
      resetPointerMotion();
      ribbonStageRef.current?.classList.remove('authfx-is-pulsing');
    }
  }, [authModalOpen]);

  if (!authModalOpen) return null;

  const ensurePersistenceOrReport = async (stagePrefix: string): Promise<'local' | 'session' | null> => {
    const persistRes = await ensureAuthBestPersistence();
    if (persistRes.mode === 'none' || !persistRes.persisted) {
      clearStoredSessionToken();
      setPersistenceMode('none');
      setErrorMessage(
        'Persistent and session browser storage are both blocked. Durable login is unavailable—please enable cookies/site storage in browser settings and retry.'
      );
      reportAuthFailure(
        'SESSION_PERSISTENCE_FAILURE',
        `Both local and session persistence unavailable (${persistRes.error || 'unknown'}) on host ${window.location.hostname}`,
        `${stagePrefix}_persistence_blocked`,
        'AUTH_STORAGE_COMPLETELY_BLOCKED'
      );
      return null;
    }

    const activeMode: 'local' | 'session' = persistRes.mode === 'session' ? 'session' : 'local';
    setPersistenceMode(activeMode);
    if (activeMode === 'session') {
      setPersistenceNotice(
        persistRes.warning ||
          'Session-only login: persistent storage is blocked in this browser. Your login will stay active for this session only.'
      );
      reportAuthFailure(
        'SESSION_PERSISTENCE_FAILURE',
        `Browser local persistence unavailable (${persistRes.error || 'unknown'}); fell back to browserSessionPersistence on ${window.location.hostname}`,
        `${stagePrefix}_session_fallback`,
        'AUTH_SESSION_PERSISTENCE_FALLBACK'
      );
    }
    return activeMode;
  };

  const completeVerifiedFirebaseSession = async (
    firebaseUser: FirebaseUser,
    activeMode: 'local' | 'session',
    stageLabel: string
  ) => {
    const idToken = await firebaseUser.getIdToken();

    // Establish server session with automatic retry on transient 503 sync delays
    const sessionRes = await exchangeFirebaseSessionWithRetry({
      idToken,
      firebaseUid: firebaseUser.uid,
      email: firebaseUser.email,
      name: firebaseUser.displayName,
      avatar: firebaseUser.photoURL,
      authPolicy: AUTH_POLICY.googleOnly ? 'google_only' : 'multi'
    });

    setLoading(false);

    if (sessionRes.ok && sessionRes.data?.success && sessionRes.data?.cloudPersisted === true) {
      setPasswordInput('');
      setConfirmPasswordInput('');
      setStep('authenticated');
      setTimeout(() => {
        onAuthSuccess(sessionRes.data.user, sessionRes.data.token, activeMode);
      }, 1200);
    } else if (sessionRes.isStartupHtml) {
      setErrorMessage('Preview server is finishing startup. Please try again in a moment.');
    } else if (sessionRes.isAuthHtml) {
      setErrorMessage(
        'Preview proxy session expired and returned a Google login page instead of API JSON. Please reload this AI Studio preview tab (or open the app directly in a new tab) and try again.'
      );
    } else {
      const errMsg = sessionRes.error || 'Authentication session mapping failed.';
      setErrorMessage(errMsg);
      reportAuthFailure(
        sessionRes.status >= 500 ? 'SESSION_PERSISTENCE_FAILURE' : 'AUTH_LOGIN_FAILURE',
        errMsg,
        stageLabel,
        sessionRes.data?.code || `HTTP_${sessionRes.status}`
      );
    }
  };

  const startGoogleRedirectFlow = async (triggerReason: string) => {
    setLoading(true);
    setRedirecting(true);
    setErrorMessage('');
    setEmailNotice('');
    setPersistenceNotice('');
    try {
      const activeMode = await ensurePersistenceOrReport('google_signin');
      if (!activeMode) {
        setLoading(false);
        setRedirecting(false);
        return;
      }
      if (pendingAction) {
        savePendingAuthActionToStorage(pendingAction);
      }
      try {
        sessionStorage.setItem(REDIRECT_AUTH_IN_PROGRESS_KEY, '1');
        sessionStorage.setItem(REDIRECT_ATTEMPT_TS_KEY, String(Date.now()));
      } catch {}
      await signInWithRedirect(auth, googleProvider);
    } catch (redirectErr: any) {
      setLoading(false);
      setRedirecting(false);
      try {
        sessionStorage.removeItem(REDIRECT_AUTH_IN_PROGRESS_KEY);
      } catch {}
      if (redirectErr?.code === 'auth/unauthorized-domain') {
        const domain = window.location.hostname;
        setUnauthorizedDomain(domain);
        setErrorMessage(`Hosting domain (${domain}) is not authorized in Firebase Authentication.`);
        reportAuthFailure(
          'AUTH_LOGIN_FAILURE',
          `Unauthorized domain during redirect (${domain})`,
          'google_unauthorized_domain',
          'auth/unauthorized-domain'
        );
      } else {
        const msg = redirectErr?.message || 'Google redirect sign-in failed.';
        setErrorMessage(msg);
        reportAuthFailure(
          'AUTH_LOGIN_FAILURE',
          `Google redirect (${triggerReason}) failed on ${window.location.hostname}: ${msg}`,
          'google_signin_redirect',
          redirectErr?.code || 'AUTH_REDIRECT_ERROR'
        );
      }
    }
  };

  // Real Firebase Google Sign-In (Primary customer authentication method)
  const handleGoogleSignIn = async () => {
    setLoading(true);
    setErrorMessage('');
    setEmailNotice('');
    setPersistenceNotice('');
    setUnauthorizedDomain(null);
    setShowRedirectFallbackButton(false);

    try {
      const activeMode = await ensurePersistenceOrReport('google_signin');
      if (!activeMode) {
        setLoading(false);
        return;
      }

      const result = await signInWithPopup(auth, googleProvider);
      await completeVerifiedFirebaseSession(result.user, activeMode, 'google_signin_session_exchange');
    } catch (err: any) {
      const code = String(err?.code || '');
      const isPopupOrEnvFallbackCode =
        code === 'auth/popup-blocked' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/operation-not-supported-in-this-environment' ||
        code === 'auth/web-storage-unsupported';

      let lastRedirectTs = 0;
      try {
        lastRedirectTs = Number(sessionStorage.getItem(REDIRECT_ATTEMPT_TS_KEY) || '0');
      } catch {}
      const canAutoRedirect = !lastRedirectTs || Date.now() - lastRedirectTs > 15000;

      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      const shouldAutoRedirectOnNetworkErr =
        code === 'auth/network-request-failed' &&
        isOnline &&
        isMobileOrStandaloneBrowser() &&
        !isRunningInsideIframe() &&
        canAutoRedirect;

      if ((isPopupOrEnvFallbackCode && canAutoRedirect) || shouldAutoRedirectOnNetworkErr) {
        await startGoogleRedirectFlow(code || 'popup_fallback');
        return;
      }

      setLoading(false);

      if (code === 'auth/popup-closed-by-user') {
        setErrorMessage('Sign-in popup was closed. Please try again or use Safe Redirect Sign-In.');
        setShowRedirectFallbackButton(true);
      } else if (code === 'auth/unauthorized-domain') {
        const domain = window.location.hostname;
        console.warn('[Google Auth Note]: Domain not yet authorized in Firebase Console:', domain);
        setUnauthorizedDomain(domain);
        setErrorMessage(`Hosting domain (${domain}) is not authorized in Firebase Authentication.`);
        reportAuthFailure(
          'AUTH_LOGIN_FAILURE',
          `Unauthorized domain for Google Sign-In (${domain})`,
          'google_unauthorized_domain',
          'auth/unauthorized-domain'
        );
      } else if (code === 'auth/network-request-failed') {
        const inIframe = isRunningInsideIframe();
        const hint = !isOnline
          ? 'Internet connection looks offline. Reconnect and tap Retry.'
          : inIframe
          ? 'Preview iframe blocked external Google auth network request. Open app directly on production URL or tap Redirect Sign-In.'
          : 'Mobile network or popup interruption occurred (auth/network-request-failed). Please tap Redirect Sign-In below.';
        setErrorMessage(hint);
        setShowRedirectFallbackButton(true);
        reportAuthFailure(
          'AUTH_LOGIN_FAILURE',
          `Google Sign-In network error (iframe=${inIframe}, online=${isOnline}): ${err?.message || code}`,
          'google_signin_network_failed',
          code
        );
      } else {
        console.error('[Google Auth Error]:', err);
        const msg = err?.message || 'Google Sign-In failed.';
        setErrorMessage(msg);
        setShowRedirectFallbackButton(true);
        reportAuthFailure(
          'AUTH_LOGIN_FAILURE',
          `Google Sign-In error (${code || 'unknown'}): ${msg}`,
          'google_signin_popup',
          code || 'AUTH_POPUP_ERROR'
        );
      }
    }
  };

  // Secondary Firebase Email/Password authentication (strictly gated by AUTH_POLICY.emailPasswordEnabled)
  const handleEmailAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!AUTH_POLICY.emailPasswordEnabled) return;

    const trimmedEmail = emailInput.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorMessage('Please enter a valid email address.');
      return;
    }
    if (passwordInput.length < 8) {
      setErrorMessage('AI Prime Studio password must be at least 8 characters.');
      return;
    }
    if (emailMode === 'signup' && passwordInput !== confirmPasswordInput) {
      setErrorMessage('Passwords do not match. Please re-enter them.');
      return;
    }

    setLoading(true);
    setErrorMessage('');
    setEmailNotice('');
    setPersistenceNotice('');
    setUnauthorizedDomain(null);

    try {
      const activeMode = await ensurePersistenceOrReport('email_signin');
      if (!activeMode) {
        setLoading(false);
        return;
      }

      if (emailMode === 'signup') {
        const credential = await createUserWithEmailAndPassword(auth, trimmedEmail, passwordInput);
        await sendEmailVerification(credential.user);
        await signOut(auth);
        setPasswordInput('');
        setConfirmPasswordInput('');
        setLoading(false);
        setEmailMode('signin');
        setEmailNotice(
          'Verification email sent! Please open the link in your inbox (or spam folder) to verify your email before signing in.'
        );
        return;
      }

      const credential = await signInWithEmailAndPassword(auth, trimmedEmail, passwordInput);
      await reload(credential.user);
      if (!credential.user.emailVerified) {
        await signOut(auth);
        clearStoredSessionToken();
        setLoading(false);
        setErrorMessage(
          'Please verify your email address first using the link sent to your inbox, then sign in again.'
        );
        return;
      }

      await completeVerifiedFirebaseSession(
        credential.user,
        activeMode,
        'email_signin_session_exchange'
      );
    } catch (err: any) {
      const code = String(err?.code || '');
      setLoading(false);
      setErrorMessage(getFriendlyEmailAuthError(code, emailMode));
      reportAuthFailure(
        'AUTH_LOGIN_FAILURE',
        `Email/Password ${emailMode} failed (${code || 'unknown'})`,
        `email_${emailMode}`,
        code || 'EMAIL_AUTH_ERROR'
      );
    }
  };

  const handlePasswordReset = async () => {
    if (!AUTH_POLICY.emailPasswordEnabled) return;
    const trimmedEmail = emailInput.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setErrorMessage('Enter your email address above first to receive a password reset link.');
      return;
    }
    setLoading(true);
    setErrorMessage('');
    setEmailNotice('');
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
    } catch {
      // Intentionally swallow enumeration-leaking errors and return neutral copy below.
    } finally {
      setLoading(false);
      setEmailNotice(
        'If an AI Prime Studio password account exists for that email, a reset link has been sent. Please check your inbox and spam folder.'
      );
    }
  };

  const heroMode: AuthHeroMode =
    AUTH_POLICY.emailPasswordEnabled && authView === 'email'
      ? emailMode
      : pendingAction
      ? 'return'
      : 'discover';

  const authTitle =
    AUTH_POLICY.emailPasswordEnabled && authView === 'email'
      ? emailMode === 'signup'
        ? 'Create Account'
        : 'Sign In with Email'
      : pendingAction
      ? 'Welcome Back'
      : 'Create Something New';

  const actionHint =
    AUTH_POLICY.emailPasswordEnabled && authView === 'email'
      ? emailMode === 'signup'
        ? 'Create a separate AI Prime Studio password (never use your Google password).'
        : 'Use your verified email and AI Prime Studio password.'
      : pendingAction
      ? pendingAction.type === 'generate'
        ? 'Sign in with Google to generate this AI template'
        : pendingAction.type === 'buy_plan'
        ? 'Sign in with Google to continue with your Pro Pass'
        : 'Sign in with Google to view your creations'
      : 'Sign in with Google to create high-definition AI videos & portraits';

  return (
    <div
      className="authfx-viewport"
      ref={gestureHostRef}
      onPointerMove={handlePointerMove}
      onPointerDown={handlePointerDown}
      onPointerUp={resetPointerMotion}
      onPointerCancel={resetPointerMotion}
      onPointerLeave={resetPointerMotion}
      data-phone-auth-enabled={String(PHONE_AUTH_ENABLED)}
    >
      <AuthAnimatedHero
        mode={heroMode}
        stageRef={ribbonStageRef}
        onAnimationEnd={handleRibbonAnimationEnd}
      />

      <div className="authfx-login-overlay">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 14 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 14 }}
          transition={{ type: 'spring', damping: 25, stiffness: 340 }}
          className="authfx-login-card p-6 sm:p-7"
        >
          {/* Close Button (kept elevated above card content) */}
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            className="absolute top-4 right-4 z-30 w-8 h-8 rounded-full bg-black/45 hover:bg-white/15 backdrop-blur-md border border-white/15 flex items-center justify-center text-stone-200 hover:text-white transition-colors cursor-pointer"
            aria-label="Close Sign-In modal"
          >
            <X className="w-4 h-4" />
          </button>

          <AuthCardHeader title={authTitle} subtitle={actionHint} mode={heroMode} />

          {/* Unauthorized Domain Diagnostic Guide */}
          {unauthorizedDomain && (
            <div className="mb-4 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs text-left">
              <div className="flex items-center gap-2 text-amber-300 font-bold mb-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>Firebase Domain Authorization Required</span>
              </div>
              <p className="text-[11px] text-stone-300 leading-relaxed mb-2">
                This deployment host is not yet added to Firebase Authentication Authorized Domains:
              </p>
              <div className="flex items-center justify-between p-2 rounded-xl bg-black/60 border border-amber-500/25 text-amber-200 font-mono text-[11px] break-all mb-2.5">
                <span className="truncate select-all">{unauthorizedDomain}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(unauthorizedDomain);
                    setCopiedDomain(true);
                    setTimeout(() => setCopiedDomain(false), 2000);
                  }}
                  className="ml-2 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-sans font-bold shrink-0 transition-colors flex items-center gap-1 cursor-pointer"
                >
                  {copiedDomain ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedDomain ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <div className="text-[11px] text-stone-300 space-y-1 bg-white/5 p-2.5 rounded-xl border border-white/5">
                <div className="font-semibold text-amber-300">Quick 1-Minute Fix:</div>
                <ol className="list-decimal list-inside space-y-1 text-stone-400">
                  <li>Go to <span className="text-white font-medium">console.firebase.google.com</span></li>
                  <li>Project: <span className="text-white font-medium">ai-prime-studio</span></li>
                  <li>Open <span className="text-white font-medium">Authentication</span> → <span className="text-white font-medium">Settings</span> → <span className="text-white font-medium">Authorized Domains</span></li>
                  <li>Click <span className="text-white font-medium">Add domain</span> and paste the copied host</li>
                </ol>
              </div>
            </div>
          )}

          {/* Session-only Login Notice */}
          {persistenceNotice && (
            <div className="mb-4 p-3 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-200 text-xs font-medium text-center">
              {persistenceNotice}
            </div>
          )}

          {/* Neutral Email Notice (Verification / Password Reset) */}
          {emailNotice && (
            <div className="mb-4 p-3 rounded-2xl bg-emerald-500/12 border border-emerald-500/35 text-emerald-200 text-xs font-medium text-center">
              {emailNotice}
            </div>
          )}

          {/* Error message (when not unauthorized domain) */}
          {errorMessage && !unauthorizedDomain && (
            <div className="mb-4 p-3 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs font-semibold text-center">
              {errorMessage}
            </div>
          )}

          <AnimatePresence mode="wait">
            {step === 'authenticated' ? (
              <motion.div
                key="auth_success"
                initial={{ scale: 0.85, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="py-8 flex flex-col items-center justify-center space-y-3 text-center"
              >
                <div className="w-16 h-16 rounded-full bg-emerald-500/20 border-2 border-emerald-400 flex items-center justify-center shadow-[0_0_24px_rgba(16,185,129,0.4)]">
                  <CheckCircle2 className="w-8 h-8 text-emerald-400 stroke-[3]" />
                </div>
                <h4 className="text-xl font-black text-white">
                  {persistenceMode === 'session' ? 'Signed In (Session-Only)' : 'Authenticated!'}
                </h4>
                <p className="text-xs text-stone-300">
                  {persistenceMode === 'session'
                    ? 'Active for this browser session only (persistent local storage was blocked).'
                    : 'Resuming your creative studio session...'}
                </p>
              </motion.div>
            ) : AUTH_POLICY.emailPasswordEnabled && authView === 'email' ? (
              <motion.div
                key="auth_email_view"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="space-y-4"
              >
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/45 border border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setEmailMode('signin');
                      setErrorMessage('');
                      setEmailNotice('');
                    }}
                    className={`py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                      emailMode === 'signin'
                        ? 'bg-white/15 text-white'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailMode('signup');
                      setErrorMessage('');
                      setEmailNotice('');
                    }}
                    className={`py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer ${
                      emailMode === 'signup'
                        ? 'bg-white/15 text-white'
                        : 'text-stone-400 hover:text-stone-200'
                    }`}
                  >
                    Create Account
                  </button>
                </div>

                <form onSubmit={handleEmailAuthSubmit} className="space-y-3">
                  <div>
                    <label htmlFor="authfx-email-input" className="block text-[11px] font-semibold text-stone-300 mb-1.5">
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="authfx-email-input"
                        type="email"
                        required
                        autoComplete="email"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full pl-10 pr-3.5 py-3 rounded-2xl bg-black/50 border border-white/12 text-sm text-white placeholder:text-stone-500 focus:outline-none focus:border-[#f5d77f]/60"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="authfx-password-input" className="block text-[11px] font-semibold text-stone-300 mb-1.5">
                      AI Prime Studio Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="authfx-password-input"
                        type="password"
                        required
                        minLength={8}
                        autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder="At least 8 characters"
                        className="w-full pl-10 pr-3.5 py-3 rounded-2xl bg-black/50 border border-white/12 text-sm text-white placeholder:text-stone-500 focus:outline-none focus:border-[#f5d77f]/60"
                      />
                    </div>
                  </div>

                  {emailMode === 'signup' && (
                    <div>
                      <label htmlFor="authfx-confirm-password-input" className="block text-[11px] font-semibold text-stone-300 mb-1.5">
                        Confirm Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="authfx-confirm-password-input"
                          type="password"
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={confirmPasswordInput}
                          onChange={(e) => setConfirmPasswordInput(e.target.value)}
                          placeholder="Re-enter password"
                          className="w-full pl-10 pr-3.5 py-3 rounded-2xl bg-black/50 border border-white/12 text-sm text-white placeholder:text-stone-500 focus:outline-none focus:border-[#f5d77f]/60"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-4 rounded-2xl gold-button text-sm font-extrabold flex items-center justify-center gap-2 transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50"
                  >
                    <span>
                      {loading
                        ? emailMode === 'signup'
                          ? 'Creating Account...'
                          : 'Signing In...'
                        : emailMode === 'signup'
                        ? 'Create Account & Verify Email'
                        : 'Sign In with Email'}
                    </span>
                  </button>
                </form>

                {emailMode === 'signin' && (
                  <div className="text-center">
                    <button
                      type="button"
                      onClick={handlePasswordReset}
                      disabled={loading}
                      className="text-xs text-[#f5d77f] hover:underline cursor-pointer disabled:opacity-50"
                    >
                      Forgot Password?
                    </button>
                  </div>
                )}

                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthView('google');
                      setErrorMessage('');
                      setEmailNotice('');
                      setPasswordInput('');
                      setConfirmPasswordInput('');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-stone-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Google Sign-In</span>
                  </button>
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="auth_google_primary"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="space-y-4"
              >
                <div className="space-y-3.5 pt-1">
                  <p className="text-xs text-stone-300 text-center leading-relaxed">
                    Fast, secure Google Sign-In. Your creations, wallet credits, and history stay strictly private to your account.
                  </p>

                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={loading}
                    className="w-full py-4 px-4 rounded-2xl bg-white text-stone-900 font-extrabold text-sm flex items-center justify-center gap-3 shadow-lg hover:bg-stone-100 transition-all cursor-pointer active:scale-[0.98] disabled:opacity-50"
                  >
                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                      />
                    </svg>
                    <span>
                      {redirecting
                        ? 'Redirecting to Google...'
                        : loading
                        ? 'Connecting with Google...'
                        : 'Continue with Google'}
                    </span>
                  </button>

                  {showRedirectFallbackButton && !loading && (
                    <button
                      type="button"
                      onClick={() => startGoogleRedirectFlow('manual_fallback_button')}
                      className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-amber-200 font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer"
                    >
                      <span>Safe Mobile Redirect Sign-In (Popup-Free)</span>
                    </button>
                  )}

                  {AUTH_POLICY.emailPasswordEnabled && (
                    <>
                      <div className="flex items-center gap-3 py-1" aria-hidden="true">
                        <div className="h-px flex-1 bg-white/12" />
                        <span className="text-[10px] font-bold tracking-[0.18em] text-stone-400">OR</span>
                        <div className="h-px flex-1 bg-white/12" />
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setAuthView('email');
                          setErrorMessage('');
                          setEmailNotice('');
                        }}
                        disabled={loading}
                        className="authfx-email-secondary"
                      >
                        <Mail className="w-4 h-4 text-[#f5d77f]" />
                        <span>Continue with Email</span>
                      </button>
                    </>
                  )}
                </div>

                {/* Dismiss & Browse */}
                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => setAuthModalOpen(false)}
                    className="text-xs text-stone-400 hover:text-stone-200 transition-colors cursor-pointer"
                  >
                    Continue browsing as visitor
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </div>
    </div>
  );
};
