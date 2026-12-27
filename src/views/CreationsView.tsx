import React, { useState } from 'react';
import {
  Clapperboard,
  Sparkles,
  Download,
  Share2,
  Trash2,
  AlertCircle,
  ExternalLink,
  Clock,
  RotateCw,
  Check,
  Film,
  RefreshCw
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { Generation } from '../types';
import { isVideoMedia } from '../utils/mediaUtils';
import { useAuthorizedMedia, downloadAuthorizedMedia } from '../utils/authorizedMediaResolver';
import {
  isAvatarGeneration,
  isAuthorizedAvatarResultUrl,
  resolveCreationThumbnailPlan
} from '../utils/creationThumbnail';
import {
  NEON_VIOLET_CARD_SURFACE,
  NEON_VIOLET_PANEL_SURFACE
} from '../utils/neonSurfaceClasses';

const CreationMediaThumbnail: React.FC<{
  gen: Generation;
  isProcessing: boolean;
}> = ({ gen, isProcessing }) => {
  const plan = resolveCreationThumbnailPlan(gen);
  const rawUrl = plan.rawUrl;
  const { resolvedUrl, mimeType, loading, error, refresh, handleMediaLoadError } = useAuthorizedMedia(rawUrl, {
    isActive: plan.mode === 'media' && Boolean(rawUrl)
  });

  if (plan.mode === 'avatar_processing') {
    return <div className="w-full h-full bg-gradient-to-br from-[#141122] via-[#0c0d16] to-stone-950" />;
  }

  if (plan.mode === 'avatar_submission_unknown') {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#1a1510] via-[#100e14] to-stone-950 p-4 text-center gap-2">
        <Clock className="w-6 h-6 text-amber-300/80" />
        <span className="text-[11px] font-semibold text-amber-200/90">
          Submission Verification Pending
        </span>
      </div>
    );
  }

  if (plan.mode === 'failed') {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-stone-950 p-4 text-center gap-2">
        <AlertCircle className="w-6 h-6 text-amber-400/80" />
        <span className="text-[11px] font-semibold text-stone-300">Generation Failed</span>
      </div>
    );
  }

  if (plan.mode === 'preview_unavailable') {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-stone-950 p-4 text-center gap-2">
        <AlertCircle className="w-6 h-6 text-amber-400/80" />
        <span className="text-[11px] font-semibold text-stone-300">Preview Unavailable</span>
      </div>
    );
  }

  const isVid =
    gen.templateType === 'video' ||
    mimeType.startsWith('video/') ||
    isVideoMedia(rawUrl) ||
    isVideoMedia(resolvedUrl);

  if (loading) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-stone-950 text-stone-400 gap-2">
        <RefreshCw className="w-5 h-5 animate-spin text-[#d4af37]" />
        <span className="text-[10px] font-medium">Loading preview…</span>
      </div>
    );
  }

  // While a generation is still rendering, the card already shows "Neural Rendering" in the centre.
  // Never stack a "Preview Unavailable / Retry" message on top of it (they used to overlap).
  if ((error || !resolvedUrl) && isProcessing) {
    return <div className="w-full h-full bg-gradient-to-br from-[#141122] via-[#0c0d16] to-stone-950" />;
  }

  if (error || !resolvedUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-stone-950 p-4 text-center gap-2">
        <AlertCircle className="w-6 h-6 text-amber-400/80" />
        <span className="text-[11px] font-semibold text-stone-300">
          {gen.status === 'failed' ? 'Generation Failed' : 'Preview Unavailable'}
        </span>
        {gen.status !== 'failed' && rawUrl && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              refresh();
            }}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[10px] font-bold text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <RotateCw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        )}
      </div>
    );
  }

  if (isVid) {
    return (
      <div className="relative w-full h-full bg-black">
        <video
          src={resolvedUrl}
          muted
          playsInline
          loop
          preload="metadata"
          onError={() => {
            handleMediaLoadError();
          }}
          className={`w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 ${
            isProcessing ? 'filter blur-sm brightness-50' : ''
          }`}
        />
        <div className="absolute bottom-2.5 left-2.5 z-10 px-2 py-0.5 rounded-full bg-black/70 border border-white/15 text-[9px] font-bold text-amber-300 inline-flex items-center gap-1 pointer-events-none">
          <Film className="w-2.5 h-2.5" />
          <span>VIDEO</span>
        </div>
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={gen.templateTitle}
      loading="lazy"
      decoding="async"
      onError={() => {
        handleMediaLoadError();
      }}
      className={`w-full h-full object-cover transition-transform duration-500 group-hover:scale-105 ${
        isProcessing ? 'filter blur-sm brightness-50' : ''
      }`}
    />
  );
};

export const CreationsView: React.FC = () => {
  const {
    generations,
    loadingGenerations,
    setActiveGeneration,
    deleteGeneration,
    setActiveTab,
    refreshGenerations
  } = useApp();

  const [statusFilter, setStatusFilter] = useState<'all' | 'processing' | 'completed' | 'failed'>('all');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [copiedGenId, setCopiedGenId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const filteredGenerations = generations.filter((g) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'processing') {
      return (
        g.status === 'processing' ||
        g.status === 'preparing' ||
        g.status === 'uploading' ||
        g.status === 'finalizing' ||
        g.status === 'submission_unknown'
      );
    }
    return g.status === statusFilter;
  });

  const handleShare = async (e: React.MouseEvent, gen: Generation) => {
    e.stopPropagation();
    const shareData = {
      title: `${gen.templateTitle} · AI Prime Studio`,
      text: `AI-generated with ${gen.templateTitle} on AI Prime Studio`,
      url: window.location.href
    };
    if (navigator.share && navigator.canShare && navigator.canShare(shareData)) {
      try {
        await navigator.share(shareData);
      } catch {
        // Share dismissed
      }
    } else {
      try {
        await navigator.clipboard.writeText(window.location.href);
        setCopiedGenId(gen.id);
        setTimeout(() => setCopiedGenId((prev) => (prev === gen.id ? null : prev)), 2000);
      } catch {
        setActionError('Could not copy share link on this browser.');
      }
    }
  };

  const handleDownload = async (e: React.MouseEvent, gen: Generation) => {
    e.stopPropagation();
    const url = gen.resultMediaUrl || '';
    if (!url || downloadingId === gen.id) return;
    if (isAvatarGeneration(gen) && !isAuthorizedAvatarResultUrl(url)) {
      setActionError('Authorized Avatar video is not available for download.');
      return;
    }
    setActionError(null);
    setDownloadingId(gen.id);

    const mediaKind: 'photo' | 'video' =
      gen.templateType === 'video' || isVideoMedia(url) ? 'video' : 'photo';

    const result = await downloadAuthorizedMedia({
      rawUrl: url,
      preferredFilename: `aiprime_${gen.templateTitle}_${gen.id}`,
      mediaKind
    });

    setDownloadingId(null);
    if (!result.ok) {
      setActionError(result.error || 'Download failed. Please tap Save again.');
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    await deleteGeneration(id);
    setDeleteConfirmId(null);
  };

  return (
    <div className="min-h-screen bg-[#08080a] pb-28 text-stone-100">
      {/* Header */}
      <div className="sticky top-0 z-30 bg-[#08080a]/85 backdrop-blur-xl border-b border-white/5 px-4 md:px-6 lg:px-8 py-3">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold font-display text-white">My Creations</h2>
            <p className="text-xs text-stone-400">
              {generations.length} items rendered
            </p>
          </div>

          <button
            onClick={() => refreshGenerations()}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-stone-400 hover:text-white transition-colors"
            title="Refresh history"
          >
            <RotateCw className={`w-4 h-4 ${loadingGenerations ? 'animate-spin text-[#d4af37]' : ''}`} />
          </button>
        </div>

        {/* Filter Tabs */}
        <div className="max-w-7xl mx-auto mt-3">
          <div className={`flex items-center p-1 rounded-xl ${NEON_VIOLET_PANEL_SURFACE} md:max-w-md`}>
          {(['all', 'processing', 'completed', 'failed'] as const).map((tab) => (
            <button
              key={tab}
              onClick={() => setStatusFilter(tab)}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg capitalize transition-all ${
                statusFilter === tab
                  ? 'bg-gradient-to-r from-[#d4af37] to-amber-500 text-stone-950 shadow'
                  : 'text-stone-400 hover:text-white'
              }`}
            >
              {tab}
            </button>
          ))}
          </div>
        </div>
      </div>

      {/* List Container */}
      <div className="max-w-7xl mx-auto px-4 md:px-6 lg:px-8 pt-4">
        {actionError && (
          <div className="mb-4 p-3 rounded-xl bg-red-950/60 border border-red-500/40 text-xs text-red-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span className="truncate">{actionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-[11px] font-bold text-red-300 hover:text-white px-2 py-0.5 rounded bg-white/5 shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {filteredGenerations.length === 0 ? (
          <div className="py-20 text-center space-y-4">
            <div className={`w-16 h-16 mx-auto rounded-3xl ${NEON_VIOLET_CARD_SURFACE} flex items-center justify-center`}>
              <Clapperboard className="w-8 h-8 text-stone-500" />
            </div>
            <div>
              <h4 className="text-base font-bold text-white">No creations found</h4>
              <p className="text-xs text-stone-400 mt-1 max-w-xs mx-auto">
                {statusFilter !== 'all'
                  ? `No creations with status "${statusFilter}".`
                  : 'You have not created any templates yet. Explore our curated gallery to start!'}
              </p>
            </div>
            <button
              onClick={() => setActiveTab('templates')}
              className="py-2.5 px-5 gold-button rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4 fill-current" />
              <span>Browse Templates</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
            {filteredGenerations.map((gen) => {
              const isProcessing =
                gen.status === 'processing' ||
                gen.status === 'preparing' ||
                gen.status === 'uploading' ||
                gen.status === 'finalizing';

              return (
                <div
                  key={gen.id}
                  onClick={() => setActiveGeneration(gen)}
                  className={`group relative rounded-2xl overflow-hidden ${NEON_VIOLET_CARD_SURFACE} shadow-lg cursor-pointer transition-all hover:border-[#d4af37]/50`}
                >
                  {/* Thumbnail */}
                  <div className="relative aspect-[4/5] w-full bg-black overflow-hidden">
                    <CreationMediaThumbnail gen={gen} isProcessing={isProcessing} />

                    {/* Gradient Overlay */}
                    <div className="absolute inset-0 bg-gradient-to-t from-black via-black/20 to-transparent pointer-events-none" />

                    {/* Status Badge */}
                    <div className="absolute top-3 left-3 z-10 flex flex-col gap-1">
                      {isProcessing ? (
                        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#1c1912]/90 border border-[#d4af37]/60 text-[10px] font-bold text-[#f5d77f] shadow-lg">
                          <span className="w-2 h-2 rounded-full bg-[#d4af37] animate-ping" />
                          <span>Synthesizing...</span>
                        </div>
                      ) : gen.status === 'submission_unknown' ? (
                        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-950/90 border border-amber-400/60 text-[10px] font-bold text-amber-200 shadow-lg">
                          <Clock className="w-3 h-3 text-amber-300" />
                          <span>Verifying Submission...</span>
                        </div>
                      ) : gen.status === 'completed' ? (
                        <div className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-950/80 border border-emerald-500/40 text-[10px] font-bold text-emerald-300">
                          <span>Completed</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-red-950/80 border border-red-500/40 text-[10px] font-bold text-red-300">
                          <AlertCircle className="w-3 h-3" />
                          <span>
                            {gen.refundStatus === 'refunded' || gen.chargeStatus === 'refunded'
                              ? 'Failed · Credits refunded'
                              : gen.refundStatus === 'refund_pending'
                              ? 'Failed · Refund in progress'
                              : 'Failed'}
                          </span>
                        </div>
                      )}
                      {gen.partCount && gen.partCount > 1 && gen.partIndex && (
                        <div className="w-fit px-2 py-0.5 rounded-full bg-black/80 border border-[#d4af37]/50 text-[9px] font-bold text-[#f5d77f]">
                          Part {gen.partIndex}/{gen.partCount}
                        </div>
                      )}
                    </div>

                    {/* Aspect Ratio Badge */}
                    <div className="absolute top-3 right-3 z-10 px-2 py-0.5 rounded-full bg-black/60 border border-white/15 text-[10px] font-semibold text-stone-300">
                      {gen.aspectRatio}
                    </div>

                    {/* Center Processing Spinner if active */}
                    {isProcessing && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none p-4 text-center">
                        <div className="w-10 h-10 rounded-full border-2 border-dashed border-[#d4af37] animate-spin mb-2" />
                        <span className="text-xs font-semibold text-white drop-shadow">
                          Neural Rendering
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Card Content & Quick Action Bar */}
                  <div className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between">
                      <div className="min-w-0 flex-1">
                        <h4 className="text-sm font-bold text-white truncate group-hover:text-amber-200 transition-colors">
                          {gen.templateTitle}
                        </h4>
                        <div className="flex items-center gap-1.5 text-[10px] text-stone-400 mt-0.5">
                          <Clock className="w-3 h-3 text-stone-500" />
                          <span>
                            {new Date(gen.createdAt).toLocaleDateString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </span>
                        </div>
                      </div>

                      {/* Delete action button */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteConfirmId(gen.id);
                        }}
                        className="p-1.5 text-stone-400 hover:text-red-400 rounded-lg hover:bg-white/5"
                        title="Delete creation"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Actions if completed */}
                    {gen.status === 'completed' && (
                      <div className="pt-2 border-t border-white/5 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={downloadingId === gen.id}
                          onClick={(e) => handleDownload(e, gen)}
                          className="flex-1 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-50 text-stone-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          {downloadingId === gen.id ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Saving…</span>
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5" />
                              <span>Save</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={(e) => handleShare(e, gen)}
                          className="flex-1 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-stone-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          {copiedGenId === gen.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Share2 className="w-3.5 h-3.5" />
                              <span>Share</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#121217] border border-white/10 rounded-2xl p-5 max-w-xs w-full text-center space-y-3 shadow-2xl">
            <h4 className="text-sm font-bold text-white">Delete this creation?</h4>
            <p className="text-xs text-stone-400">
              This will permanently remove the synthesized media record from your account.
            </p>
            <div className="flex gap-2 pt-1">
              <button
                onClick={() => setDeleteConfirmId(null)}
                className="flex-1 py-2 rounded-xl bg-white/5 text-xs font-semibold text-stone-300"
              >
                Cancel
              </button>
              <button
                onClick={(e) => handleDelete(e, deleteConfirmId)}
                className="flex-1 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-bold text-white"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
