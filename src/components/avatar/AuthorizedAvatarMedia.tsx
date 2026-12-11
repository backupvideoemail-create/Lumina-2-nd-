import React from 'react';
import { RefreshCw, UserRound, Volume2, Video as VideoIcon } from 'lucide-react';
import { useAuthorizedMedia } from '../../utils/authorizedMediaResolver';

export const AuthorizedAvatarImage: React.FC<{
  src?: string | null;
  alt: string;
  className?: string;
}> = ({ src, alt, className = '' }) => {
  const { resolvedUrl, loading, error, handleMediaLoadError } = useAuthorizedMedia(src, {
    isActive: Boolean(src)
  });

  if (loading) {
    return (
      <div className={`flex items-center justify-center bg-stone-900 text-stone-400 ${className}`}>
        <RefreshCw className="w-5 h-5 animate-spin text-[#d4af37]" />
      </div>
    );
  }

  if (error || !resolvedUrl) {
    return (
      <div className={`flex items-center justify-center bg-stone-900 text-stone-400 ${className}`}>
        <UserRound className="w-6 h-6 text-stone-500" />
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => {
        handleMediaLoadError();
      }}
      className={className}
    />
  );
};

export const AuthorizedAvatarAudio: React.FC<{
  src?: string | null;
  className?: string;
}> = ({ src, className = 'w-full h-10' }) => {
  const { resolvedUrl, loading, error, handleMediaLoadError } = useAuthorizedMedia(src, {
    isActive: Boolean(src)
  });

  if (loading) {
    return (
      <div className="h-10 rounded-xl bg-black/50 border border-white/10 px-3 flex items-center gap-2 text-xs text-stone-400">
        <RefreshCw className="w-3.5 h-3.5 animate-spin text-purple-300" />
        <span>Loading saved private audio…</span>
      </div>
    );
  }

  if (error || !resolvedUrl) {
    return (
      <div className="h-10 rounded-xl bg-black/50 border border-white/10 px-3 flex items-center gap-2 text-xs text-amber-300">
        <Volume2 className="w-3.5 h-3.5" />
        <span>{error || 'Private audio preview unavailable'}</span>
      </div>
    );
  }

  return (
    <audio
      key={resolvedUrl}
      controls
      src={resolvedUrl}
      onError={() => {
        handleMediaLoadError();
      }}
      className={className}
    />
  );
};

export const AuthorizedAvatarVideo: React.FC<{
  src?: string | null;
  className?: string;
  poster?: string;
}> = ({ src, className = 'w-full h-full object-contain bg-black', poster }) => {
  const { resolvedUrl, loading, error, refresh, handleMediaLoadError } = useAuthorizedMedia(src, {
    isActive: Boolean(src)
  });

  if (loading) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-black text-stone-300 gap-2 p-6">
        <RefreshCw className="w-7 h-7 animate-spin text-[#f5d77f]" />
        <span className="text-xs font-semibold">Loading private Avatar video…</span>
      </div>
    );
  }

  if (error || !resolvedUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-black text-stone-300 gap-3 p-6 text-center">
        <VideoIcon className="w-7 h-7 text-amber-300" />
        <span className="text-xs text-stone-300">{error || 'Video preview unavailable'}</span>
        {src && (
          <button
            type="button"
            onClick={() => refresh()}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
          >
            Retry Video
          </button>
        )}
      </div>
    );
  }

  return (
    <video
      key={resolvedUrl}
      src={resolvedUrl}
      poster={poster}
      controls
      playsInline
      preload="metadata"
      onError={() => {
        handleMediaLoadError();
      }}
      className={className}
    />
  );
};
