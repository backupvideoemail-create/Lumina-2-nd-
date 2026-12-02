import React, { useState, useEffect } from 'react';
import { X, MessageSquareHeart, Send, CheckCircle2, AlertCircle, Lock } from 'lucide-react';
import { useApp, safeParseJsonResponse } from '../context/AppContext';
import { CustomerFeedbackType } from '../types';
import { getStoredSessionToken } from '../utils/authSession';

export const FeedbackModal: React.FC = () => {
  const {
    feedbackModalOpen,
    setFeedbackModalOpen,
    user,
    setAuthModalOpen
  } = useApp();

  const [type, setType] = useState<CustomerFeedbackType>('feedback');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    if (feedbackModalOpen) {
      setError(null);
      setSubmitted(false);
    }
  }, [feedbackModalOpen]);

  if (!feedbackModalOpen) return null;

  const trimmedLength = message.trim().length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!user) {
      setFeedbackModalOpen(false);
      setAuthModalOpen(true);
      return;
    }

    if (trimmedLength < 5) {
      setError('कृपया कम से कम 5 अक्षर लिखें / Please write at least 5 characters.');
      return;
    }

    if (trimmedLength > 2000) {
      setError('कृपया 2000 अक्षरों से कम लिखें / Maximum 2000 characters allowed.');
      return;
    }

    setIsSubmitting(true);
    try {
      const token = getStoredSessionToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          type,
          message: message.trim()
        })
      });
      const parsed = await safeParseJsonResponse(res);
      if (!parsed.ok || !parsed.data?.success) {
        if (parsed.status === 401) {
          setError('Session expired. Please sign in again to send feedback.');
        } else {
          setError(parsed.error || parsed.data?.error || 'Could not send feedback right now. Please try again.');
        }
        return;
      }

      setSubmitted(true);
      setMessage('');
    } catch (err: any) {
      setError(err?.message || 'Network error while sending feedback.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const options: Array<{ id: CustomerFeedbackType; label: string; sub: string }> = [
    { id: 'feedback', label: 'Application Feedback', sub: 'ऐप अनुभव और सुझाव' },
    { id: 'problem', label: 'Report a Problem', sub: 'कोई समस्या बताएं' },
    { id: 'feature', label: 'Suggest a New Feature', sub: 'नया फीचर सुझाएं' }
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Feedback and Suggestions"
    >
      <div className="relative w-full max-w-lg bg-[#0e0d13] border border-white/15 rounded-3xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 bg-[#14121b] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#d4af37]/15 border border-[#d4af37]/35 flex items-center justify-center text-[#d4af37] shrink-0">
              <MessageSquareHeart className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-white truncate">
                Feedback &amp; Suggestions
              </h2>
              <p className="text-[11px] text-stone-400 truncate">
                अपना सुझाव या समस्या सीधे हमारी टीम को भेजें
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setFeedbackModalOpen(false)}
            aria-label="Close feedback"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 text-stone-300 hover:text-white cursor-pointer transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {submitted ? (
            <div className="py-8 px-4 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400">
                <CheckCircle2 className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-white">
                  धन्यवाद! आपका Feedback सुरक्षित भेज दिया गया है
                </h3>
                <p className="text-xs text-stone-300 leading-relaxed">
                  Thank you! Your message has been received by the AI Prime Studio team and will be reviewed shortly.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setSubmitted(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white cursor-pointer"
                >
                  Send Another
                </button>
                <button
                  type="button"
                  onClick={() => setFeedbackModalOpen(false)}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#d4af37] text-stone-950 text-xs font-black cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          ) : !user ? (
            <div className="py-8 px-4 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400">
                <Lock className="w-7 h-7" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-sm font-bold text-white">
                  Feedback भेजने के लिए Sign In करें
                </h3>
                <p className="text-xs text-stone-400 leading-relaxed">
                  Please sign in first so our team can link your feedback to your account and prevent spam.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setFeedbackModalOpen(false);
                  setAuthModalOpen(true);
                }}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#f5d77f] to-[#d4af37] text-stone-950 text-xs font-black cursor-pointer"
              >
                Sign In to Send Feedback
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Type Selection */}
              <div className="space-y-2">
                <label className="text-xs font-bold uppercase tracking-wider text-stone-300 block">
                  Select Category / विषय चुनें
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {options.map((opt) => {
                    const selected = type === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setType(opt.id)}
                        className={`min-h-[48px] p-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                          selected
                            ? 'bg-[#d4af37]/15 border-[#d4af37] text-white shadow'
                            : 'bg-white/5 border-white/10 text-stone-300 hover:bg-white/10'
                        }`}
                      >
                        <div className="text-xs font-bold leading-snug">{opt.label}</div>
                        <div className="text-[10px] text-stone-400 mt-0.5">{opt.sub}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Message Input */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="customer-feedback-message" className="text-xs font-bold text-stone-300">
                    Your Message (किसी भी भाषा में लिखें)
                  </label>
                  <span className={`text-[11px] font-mono ${trimmedLength > 2000 ? 'text-rose-400' : 'text-stone-400'}`}>
                    {trimmedLength}/2000
                  </span>
                </div>
                <textarea
                  id="customer-feedback-message"
                  rows={5}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="अपना अनुभव, कोई दिक्कत या नया फीचर सुझाव हिंदी / English / Hinglish में लिखें..."
                  className="w-full p-3.5 rounded-2xl bg-black/50 border border-white/15 focus:border-[#d4af37] focus:outline-none text-xs sm:text-sm text-white placeholder-stone-500 resize-none leading-relaxed"
                />
              </div>

              {error && (
                <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/40 text-rose-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[48px] px-5 py-3 rounded-2xl bg-gradient-to-r from-[#f5d77f] to-[#d4af37] text-stone-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer hover:brightness-105 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                <Send className="w-4 h-4" />
                <span>{isSubmitting ? 'Sending Feedback...' : 'Submit Feedback'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
