import React, { useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, RefreshCw, ChevronRight, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Generation } from '../types';

function isGenerationActive(g: Generation): boolean {
  return (
    g.status === 'preparing' ||
    g.status === 'uploading' ||
    g.status === 'processing' ||
    g.status === 'finalizing'
  );
}

function formatElapsedCompact(createdAt: string, nowMs: number): string {
  const start = createdAt ? Date.parse(createdAt) : NaN;
  if (!Number.isFinite(start)) return '0s';
  const secs = Math.max(0, Math.floor((nowMs - start) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}s`;
}

function getStageSummary(gen: Generation): string {
  if (gen.status === 'preparing' || gen.status === 'uploading') return 'Preparing';
  if (gen.status === 'finalizing') return 'Saving';
  const ps = String(gen.providerStatus || '').toLowerCase();
  if (ps.includes('queue') || ps === 'submitted' || ps === 'pending') return 'In Queue';
  return 'Rendering';
}

export const BackgroundGenerationPill: React.FC = () => {
  const {
    generations,
    activeGeneration,
    activeTab,
    studioSubView,
    avatarScreen,
    activeAvatarResult,
    faceSwapModalOpen,
    openBackgroundJob,
    backgroundJobToast,
    dismissBackgroundToast,
    setActiveTab
  } = useApp();

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const activeJobs = generations.filter(isGenerationActive);
  const visibleBackgroundJobs = activeJobs.filter((g) => {
    if (activeGeneration?.id === g.id) return false;
    const isViewingThisAvatar =
      activeTab === 'studio' &&
      studioSubView === 'avatar' &&
      avatarScreen === 'result' &&
      activeAvatarResult?.generationId === g.id;
    return !isViewingThisAvatar;
  });

  useEffect(() => {
    if (visibleBackgroundJobs.length === 0) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visibleBackgroundJobs.length]);

  // Suppress floating dock while full-screen viewer/wizard modals are open
  const isViewingFullscreenRender =
    Boolean(activeGeneration) ||
    faceSwapModalOpen ||
    (activeTab === 'studio' && studioSubView === 'avatar' && avatarScreen === 'result');

  if (isViewingFullscreenRender) return null;

  const primaryJob = visibleBackgroundJobs[0];

  if (primaryJob) {
    const extraCount = visibleBackgroundJobs.length - 1;
    const stageText = getStageSummary(primaryJob);
    const elapsedText = formatElapsedCompact(primaryJob.createdAt, nowMs);

    return (
      <div className="fixed bottom-[78px] sm:bottom-[84px] lg:bottom-6 inset-x-3 lg:left-auto lg:right-6 lg:w-[360px] z-40 max-w-md lg:max-w-none mx-auto lg:mx-0 pointer-events-none">
        <div className="pointer-events-auto flex items-center gap-2.5 px-3 py-2 rounded-2xl bg-[#14141b]/95 backdrop-blur-xl border border-[#d4af37]/40 shadow-[0_12px_30px_rgba(0,0,0,0.85)]">
          <div className="w-8 h-8 rounded-xl bg-[#d4af37]/15 border border-[#d4af37]/30 flex items-center justify-center shrink-0">
            <RefreshCw className="w-4 h-4 text-[#f5d77f] animate-spin" />
          </div>

          <button
            type="button"
            onClick={() => openBackgroundJob(primaryJob)}
            className="min-w-0 flex-1 text-left cursor-pointer"
          >
            <p className="text-xs font-bold text-white truncate">
              {primaryJob.templateTitle}
              {extraCount > 0 ? ` (+${extraCount} more)` : ''}
            </p>
            <p className="text-[11px] text-stone-300 tabular-nums truncate">
              {stageText} · {elapsedText} · Live tracking
            </p>
          </button>

          <button
            type="button"
            onClick={() => openBackgroundJob(primaryJob)}
            className="min-h-[38px] px-3 py-1.5 rounded-xl gold-button text-xs font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap"
          >
            <span>Open</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  if (backgroundJobToast) {
    const isCompleted = backgroundJobToast.status === 'completed';
    const matchedGen = generations.find((g) => g.id === backgroundJobToast.id);

    return (
      <div className="fixed bottom-[78px] sm:bottom-[84px] lg:bottom-6 inset-x-3 lg:left-auto lg:right-6 lg:w-[360px] z-40 max-w-md lg:max-w-none mx-auto lg:mx-0 pointer-events-none">
        <div
          className={`pointer-events-auto flex items-center gap-2.5 px-3 py-2 rounded-2xl backdrop-blur-xl shadow-[0_12px_30px_rgba(0,0,0,0.85)] border ${
            isCompleted
              ? 'bg-[#0f1a15]/95 border-emerald-500/45'
              : 'bg-[#1f1215]/95 border-rose-500/45'
          }`}
        >
          <div className="shrink-0">
            {isCompleted ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-rose-400" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-white truncate">
              {isCompleted ? 'Creation Ready!' : 'Generation Stopped'}
            </p>
            <p className="text-[11px] text-stone-300 truncate">
              {backgroundJobToast.title}
              {!isCompleted ? ' · Credits handled safely' : ' · Saved in My Creations'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              dismissBackgroundToast();
              if (matchedGen) {
                openBackgroundJob(matchedGen);
              } else {
                setActiveTab('creations');
              }
            }}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold text-white shrink-0 cursor-pointer whitespace-nowrap"
          >
            View
          </button>

          <button
            type="button"
            onClick={dismissBackgroundToast}
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-stone-400 hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
            aria-label="Dismiss notification"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  return null;
};
