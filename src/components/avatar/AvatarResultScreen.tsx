import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  Download,
  Share2,
  Flag,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  MessageCircle,
  ShieldCheck,
  X
} from 'lucide-react';
import { AiAvatarDemoResult, AiAvatarJobStage } from '../../types';

interface AvatarResultScreenProps {
  result: AiAvatarDemoResult;
  onBack: () => void;
}

const STAGE_STEPS: Array<{ id: AiAvatarJobStage; label: string }> = [
  { id: 'preparing_audio', label: 'Preparing Audio' },
  { id: 'creating_video', label: 'Creating Video' },
  { id: 'saving_result', label: 'Saving Result' },
  { id: 'completed', label: 'Completed' }
];

export const AvatarResultScreen: React.FC<AvatarResultScreenProps> = ({
  result,
  onBack
}) => {
  const [stage, setStage] = useState<AiAvatarJobStage>(result.stage);
  const [copiedShare, setCopiedShare] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Likeness or voice consent concern');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSubmitted, setReportSubmitted] = useState(false);

  // Automatic demo progression unless user selects a stage manually
  useEffect(() => {
    if (stage === 'completed' || stage === 'failed') return;
    const order: AiAvatarJobStage[] = ['preparing_audio', 'creating_video', 'saving_result', 'completed'];
    const idx = order.indexOf(stage);
    if (idx < 0 || idx >= order.length - 1) return;
    const timer = setTimeout(() => {
      setStage(order[idx + 1]);
    }, 1100);
    return () => clearTimeout(timer);
  }, [stage]);

  const handleShare = async () => {
    const shareText = `AI-generated Avatar preview from AI Prime Studio (${result.avatarName})`;
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'AI Prime Studio · AI Avatar',
          text: shareText,
          url: window.location.href
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedShare(true);
      setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // Ignore clipboard failure in restricted iframe
    }
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(
    `Check out my AI-generated Avatar from AI Prime Studio: ${window.location.href}`
  )}`;

  const handleSubmitReport = (e: React.FormEvent) => {
    e.preventDefault();
    setReportSubmitted(true);
    setTimeout(() => {
      setReportSubmitted(false);
      setReportOpen(false);
      setReportDetails('');
    }, 1500);
  };

  return (
    <div className="min-h-screen bg-[#07080C] pb-28 text-stone-100">
      <header className="sticky top-0 z-30 bg-[#07080C]/90 backdrop-blur-xl border-b border-white/10 px-4 py-3">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Back to Avatar Editor"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold font-display text-white truncate">
                Avatar Result Preview
              </h1>
              <p className="text-xs text-stone-400 truncate">
                Batch 1 Demo Shell · Private video preview workflow
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setReportOpen(true)}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-white/5 hover:bg-rose-950/50 border border-white/10 hover:border-rose-500/40 text-xs font-semibold text-stone-200 hover:text-rose-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Flag className="w-4 h-4 text-rose-400" />
            <span>Report / Flag</span>
          </button>
        </div>
      </header>

      <div className="max-w-3xl mx-auto px-4 pt-5 space-y-5">
        {/* Stage Switcher for Batch 1 Inspection */}
        <div className="p-3.5 rounded-2xl bg-[#12151D] border border-white/10 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold text-white">Pipeline Status</span>
            <span className="text-stone-400">Tap any state to inspect UI</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              ...STAGE_STEPS,
              { id: 'failed' as AiAvatarJobStage, label: 'Failed' }
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setStage(item.id)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                  stage === item.id
                    ? item.id === 'failed'
                      ? 'bg-rose-600 text-white'
                      : 'bg-[#d4af37] text-black'
                    : 'bg-[#07080C] text-stone-300 border border-white/10 hover:border-white/25'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Private Preview Card */}
        <section className="rounded-3xl overflow-hidden bg-[#12151D] border border-purple-500/35 shadow-2xl">
          <div className="relative aspect-[9/16] max-h-[480px] w-full bg-[#090A0F] flex items-center justify-center overflow-hidden">
            <img
              src={result.avatarPhotoUrl}
              alt={result.avatarName}
              referrerPolicy="no-referrer"
              className={`w-full h-full object-cover ${
                stage !== 'completed' ? 'brightness-50 blur-[2px]' : ''
              }`}
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-black/40" />

            {/* Mandatory AI-generated Transparency Label */}
            <div className="absolute top-4 left-4 z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/75 backdrop-blur-md border border-white/20 text-xs font-bold text-white">
              <Sparkles className="w-3.5 h-3.5 text-[#f5d77f]" />
              <span>AI-generated · AI Prime Studio</span>
            </div>

            <div className="absolute top-4 right-4 z-10 px-2.5 py-1 rounded-xl bg-black/75 border border-white/15 text-[11px] font-semibold text-purple-200">
              Private Demo Preview
            </div>

            {/* Center Stage Status Overlay */}
            {stage !== 'completed' && stage !== 'failed' && (
              <div className="relative z-10 p-6 text-center space-y-3 max-w-xs">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-black/70 border border-[#d4af37]/50 flex items-center justify-center">
                  <RefreshCw className="w-7 h-7 text-[#f5d77f] animate-spin" />
                </div>
                <h2 className="text-lg font-extrabold text-white">
                  {STAGE_STEPS.find((s) => s.id === stage)?.label}
                </h2>
                <p className="text-xs text-stone-300">
                  {stage === 'preparing_audio' && 'Preparing audio track for lip-sync alignment...'}
                  {stage === 'creating_video' && 'Rendering avatar facial motion (Batch 1 UI preview)...'}
                  {stage === 'saving_result' && 'Securing private output stream...'}
                </p>
              </div>
            )}

            {stage === 'failed' && (
              <div className="relative z-10 p-6 text-center space-y-3 max-w-sm">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-950/80 border border-rose-500/60 flex items-center justify-center">
                  <AlertTriangle className="w-7 h-7 text-rose-400" />
                </div>
                <h2 className="text-lg font-extrabold text-white">Generation Failed</h2>
                <p className="text-xs text-stone-300">
                  {result.errorMessage || 'Simulated failure preview (Batch 1 UI shell only; live generation and credit billing/refund logic are not connected yet).'}
                </p>
                <div className="p-3 rounded-xl bg-black/70 border border-emerald-500/40 text-xs text-emerald-300 inline-flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>UI preview mode · No credits charged</span>
                </div>
              </div>
            )}

            {stage === 'completed' && (
              <div className="absolute bottom-4 inset-x-4 z-10 flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" /> Completed (Demo Preview)
                  </p>
                  <p className="text-xs text-stone-200 mt-0.5">
                    {result.avatarName} · {result.mode === 'lip_sync' ? 'Sing / Lip-Sync' : 'Speak My Script'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Pipeline Progress Bar */}
          <div className="p-4 border-t border-white/10 grid grid-cols-4 gap-2 text-center">
            {STAGE_STEPS.map((step, index) => {
              const currentIdx = STAGE_STEPS.findIndex((s) => s.id === stage);
              const isDone = stage === 'completed' || (currentIdx >= 0 && index <= currentIdx);
              return (
                <div
                  key={step.id}
                  className={`p-2 rounded-xl text-[11px] font-bold border ${
                    stage === 'failed'
                      ? 'bg-[#07080C] border-white/10 text-stone-500'
                      : isDone
                      ? 'bg-emerald-950/40 border-emerald-500/45 text-emerald-200'
                      : 'bg-[#07080C] border-white/10 text-stone-400'
                  }`}
                >
                  {step.label}
                </div>
              );
            })}
          </div>
        </section>

        {/* Download & Share (with WhatsApp destination) */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() =>
              setDownloadNotice('Download is disabled in Batch 1 demo preview (no real MP4 rendered yet).')
            }
            className="min-h-[48px] py-3 px-4 rounded-2xl gold-button text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Download</span>
          </button>

          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[48px] py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            <span>WhatsApp</span>
          </a>

          <button
            type="button"
            onClick={handleShare}
            className="min-h-[48px] py-3 px-4 rounded-2xl bg-[#1B1F29] hover:bg-[#252A38] border border-white/15 text-sm font-bold text-white flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            <Share2 className="w-4 h-4" />
            <span>{copiedShare ? 'Link Copied' : 'Share'}</span>
          </button>
        </section>

        {downloadNotice && (
          <div className="p-3 rounded-xl bg-[#12151D] border border-amber-500/35 text-xs text-amber-200 text-center">
            {downloadNotice}
          </div>
        )}
      </div>

      {/* In-App Report / Flag Dialog */}
      {reportOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="relative w-full max-w-sm bg-[#12151D] border border-white/15 rounded-3xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-white font-bold text-sm">
                <Flag className="w-4 h-4 text-rose-400" />
                <span>Report / Flag AI Avatar Output</span>
              </div>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-stone-400 hover:text-white cursor-pointer"
                aria-label="Close report dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!reportSubmitted ? (
              <form onSubmit={handleSubmitReport} className="space-y-3">
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-[#07080C] border border-white/15 text-xs text-white"
                >
                  <option value="Likeness or voice consent concern">Likeness or voice consent concern</option>
                  <option value="Lip-sync or audio defect">Lip-sync or audio defect</option>
                  <option value="Inappropriate or unsafe content">Inappropriate or unsafe content</option>
                  <option value="Other quality concern">Other quality concern</option>
                </select>

                <textarea
                  rows={3}
                  value={reportDetails}
                  onChange={(e) => setReportDetails(e.target.value)}
                  placeholder="Optional details..."
                  className="w-full p-3 rounded-xl bg-[#07080C] border border-white/15 text-xs text-white placeholder-stone-500"
                />

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    className="flex-1 min-h-[44px] rounded-xl bg-white/10 text-xs font-bold text-stone-200 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer"
                  >
                    Submit Flag
                  </button>
                </div>
              </form>
            ) : (
              <div className="py-5 text-center space-y-2">
                <CheckCircle2 className="w-9 h-9 text-emerald-400 mx-auto" />
                <p className="text-sm font-bold text-white">Flag Recorded (Demo Preview)</p>
                <p className="text-xs text-stone-400">In live mode this submits directly to safety review via /api/reports.</p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
