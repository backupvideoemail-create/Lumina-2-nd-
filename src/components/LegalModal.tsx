import React, { useState } from 'react';
import { motion } from 'motion/react';
import { X, ShieldAlert, CheckCircle2, Trash2 } from 'lucide-react';
import { useApp } from '../context/AppContext';

export const LegalModal: React.FC = () => {
  const { user, legalModal, setLegalModal, setAuthModalOpen, deleteAccount } = useApp();
  const [confirmText, setConfirmText] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  if (!legalModal) return null;

  const closeLegalModal = () => {
    if (isDeleting) return;
    setLegalModal(null);
    const normalized = window.location.pathname.toLowerCase().replace(/\/+$/, '');
    if (['/privacy', '/privacy-policy', '/terms', '/terms-of-service', '/refund', '/refund-policy', '/delete-account'].includes(normalized)) {
      window.history.replaceState({}, '', '/');
    }
  };

  const handleDelete = async () => {
    if (confirmText.toLowerCase() !== 'delete') return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const ok = await deleteAccount();
      if (!ok) {
        setDeleteError('Account deletion failed. Please check your network connection and retry.');
        setIsDeleting(false);
      } else {
        closeLegalModal();
      }
    } catch (err: any) {
      setDeleteError(err.message || 'An unexpected error occurred during account deletion.');
      setIsDeleting(false);
    }
  };

  const titles = {
    privacy: 'Privacy Policy',
    terms: 'Terms of Service',
    refund: 'Refund & Credit Policy',
    delete: 'Account & Media Deletion'
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
      <div className="absolute inset-0" onClick={closeLegalModal} />

      <motion.div
        initial={{ scale: 0.94, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.94, opacity: 0 }}
        className="relative w-full max-w-lg bg-[#111116] border border-white/10 rounded-3xl p-6 sm:p-8 shadow-2xl z-10 max-h-[85vh] flex flex-col justify-between"
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-white/10">
          <h3 className="text-lg font-bold font-display text-white">
            {titles[legalModal]}
          </h3>
          <button
            onClick={closeLegalModal}
            className="p-2 text-stone-400 hover:text-white rounded-full bg-white/5 hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto no-scrollbar py-4 space-y-4 text-xs text-stone-300 leading-relaxed pr-1">
          {legalModal === 'privacy' && (
            <>
              <p>
                <strong>1. Customer Media Usage:</strong> Photos, videos, and audio uploaded to AI Prime Studio (including face photos, source clips, Couple A/B photos, avatar portraits, and optional voice samples) are processed solely to generate the output or avatar feature you request. Your personal media files are never sold or published publicly by AI Prime Studio.
              </p>
              <p>
                <strong>2. Third-Party AI Processing &amp; Storage:</strong> Depending on the feature or template you select, your requested inputs may be sent to configured third-party AI processing providers (such as Google Gemini, WaveSpeed AI, and configured video generation providers). Account records, credit ledger data, consent records, and metadata are stored in Firebase Firestore; private media files are stored in Cloudflare R2 when configured (or local server storage otherwise). Payments use Cashfree (when enabled) or Google Play Billing on Android, with historical Razorpay records retained only for legacy transactions.
              </p>
              <p>
                <strong>3. Retention, Deletion &amp; Security:</strong> Network traffic uses encrypted HTTPS/TLS and private media is protected by server-side ownership checks. Saved creations and avatar profiles remain in your account until you delete them. Delete creations in My Creations or delete your account via <span className="text-[#d4af37]">/delete-account</span>. Minimal pseudonymized payment, report, and consent-audit records may be retained only as required for tax, fraud-prevention, or legal compliance.
              </p>
              <p>
                <strong>4. Biometric Verification &amp; Contact:</strong> AI Prime Studio does not currently collect live selfies, run liveness detection, or store biometric templates. For privacy requests, email <span className="text-[#d4af37]">ai.prime.studio.pro@gmail.com</span>.
              </p>
            </>
          )}

          {legalModal === 'terms' && (
            <>
              <p>
                <strong>1. Acceptable Use &amp; Consent:</strong> Only upload your own photos, videos, and audio, or media for which you have clear permission from every person shown or heard (including Couple A/B). Non-consensual intimate/explicit imagery, child sexual exploitation, unauthorized impersonation, fraud, scams, harassment, hate speech, defamatory depictions of real persons, and copyright infringement are strictly prohibited.
              </p>
              <p>
                <strong>2. Subscriptions &amp; Autopay Mandates:</strong> Double Bonanza (₹1 for 24-hour intro / 40 credits, then ₹499 every 7 days / 400 credits) is preserved as a launch offer and is <strong>currently pending payment activation (not purchasable)</strong>. Creator Weekly (₹199 / 7 days, 230 credits) and Creator Monthly (₹998 / 30 days, 1,200 credits) renew at the cadence shown before payment. Unused subscription credits do not roll over. One-time top-up credits do not expire. Cancel via Profile or ai.prime.studio.pro@gmail.com.
              </p>
              <p>
                <strong>3. AI Disclosure &amp; Reporting:</strong> Generated photos and videos display an &ldquo;AI Generated &middot; AI Prime Studio&rdquo; label in the app viewer. Please disclose AI-generated content when sharing. Every creation has an in-app Report button reviewed by authorized administrators (OPEN &rarr; IN_REVIEW &rarr; ACTIONED / DISMISSED).
              </p>
            </>
          )}

          {legalModal === 'refund' && (
            <>
              <p>
                <strong>1. Automatic Generation Failure Refund:</strong> If a generation fails, times out, or encounters a server error, the credits reserved for it are automatically restored to your wallet ledger.
              </p>
              <p>
                <strong>2. Pending, Duplicate &amp; Unverified Payments:</strong> Credits are granted only after server-verified payment capture. Pending, failed, or duplicate attempts never grant extra credits. The ₹1 Double Bonanza launch offer is preserved for future activation and is not currently purchasable.
              </p>
              <p>
                <strong>3. Subscription Cancellation &amp; Disputes:</strong> Cancelling stops future renewals once confirmed; unexpired credits remain usable until expiry. For billing issues or double charges, contact <span className="text-[#d4af37]">ai.prime.studio.pro@gmail.com</span> with your payment reference. Completed generations are not automatically reversed for subjective style preferences.
              </p>
              <p>
                <strong>4. Account Deletion &amp; AutoPay:</strong> Deleting your user profile deletes personal data, creations, and login access, but does not cancel active Google Play, bank, or UPI AutoPay mandates. Cancel recurring subscriptions separately in Google Play Subscriptions or your UPI/bank app.
              </p>
            </>
          )}

          {legalModal === 'delete' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-red-950/40 border border-red-800/60 flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div className="text-xs text-red-200">
                  <p className="font-bold">AI Prime Studio Account &amp; Data Deletion</p>
                  <p className="mt-1 text-red-300/80">
                    Account deletion removes your user profile, login identity, avatar profiles, generations, likes, and attempts removal of uploaded/generated media files. Minimum pseudonymized payment, report, and consent-audit records required for statutory tax/fraud compliance may be retained without profile PII. However, <strong>active UPI AutoPay subscriptions will continue billing</strong> and active Google Play subscriptions must be cancelled separately via Google Play or your UPI/bank app.
                  </p>
                </div>
              </div>

              {user ? (
                <>
                  {deleteError && (
                    <div className="p-3 rounded-xl bg-red-900/40 border border-red-500/50 text-red-300 text-xs">
                      {deleteError}
                    </div>
                  )}

                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-stone-300 block">
                      Type <span className="text-red-400 font-mono font-bold">DELETE</span> to confirm permanent deletion for <span className="text-white">{user.email || user.phone || user.id}</span>:
                    </label>
                    <input
                      type="text"
                      value={confirmText}
                      onChange={(e) => setConfirmText(e.target.value)}
                      placeholder="DELETE"
                      disabled={isDeleting}
                      className="w-full px-4 py-2.5 bg-stone-900 border border-white/10 rounded-xl text-white text-sm focus:outline-none focus:border-red-500 font-mono disabled:opacity-50"
                    />
                  </div>

                  <button
                    onClick={handleDelete}
                    disabled={confirmText.toLowerCase() !== 'delete' || isDeleting}
                    className="w-full py-3 px-4 bg-red-600 hover:bg-red-500 disabled:opacity-40 text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>{isDeleting ? 'Wiping Profile & Media...' : 'Permanently Delete Account & Media'}</span>
                  </button>
                </>
              ) : (
                <div className="space-y-3 p-4 rounded-2xl bg-white/[0.03] border border-white/10">
                  <p className="font-semibold text-white">How to delete your account:</p>
                  <ol className="list-decimal list-inside space-y-1.5 text-stone-300">
                    <li>Sign in to the account you want to delete and confirm permanent deletion here immediately.</li>
                    <li>Or email <a href="mailto:ai.prime.studio.pro@gmail.com?subject=Account%20Deletion%20Request" className="text-[#d4af37] underline">ai.prime.studio.pro@gmail.com</a> from your registered email address with the subject <strong>Account Deletion Request</strong>.</li>
                  </ol>
                  <button
                    type="button"
                    onClick={() => {
                      closeLegalModal();
                      setAuthModalOpen(true);
                    }}
                    className="w-full py-2.5 px-4 gold-button rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Sign In to Delete Account Now
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="pt-3 border-t border-white/10 flex items-center justify-between gap-3">
          <span className="text-[11px] text-stone-500">Last updated: 2026-12-25</span>
          <button
            onClick={closeLegalModal}
            className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white transition-colors"
          >
            Close
          </button>
        </div>
      </motion.div>
    </div>
  );
};
