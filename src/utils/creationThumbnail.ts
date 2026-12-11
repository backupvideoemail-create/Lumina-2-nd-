import { Generation } from '../types';
import { isPrivateAppMediaUrl } from './authorizedMediaResolver';

export const AVATAR_WORKFLOWS = new Set(['AVATAR_LIP_SYNC', 'AVATAR_SPEAK_SCRIPT']);

export type CreationThumbnailMode =
  | 'media'
  | 'avatar_processing'
  | 'avatar_submission_unknown'
  | 'failed'
  | 'preview_unavailable';

export interface CreationThumbnailPlan {
  isAvatar: boolean;
  mode: CreationThumbnailMode;
  rawUrl: string;
}

export function isAvatarGeneration(gen: Pick<Generation, 'workflow'>): boolean {
  return AVATAR_WORKFLOWS.has(String(gen.workflow || '').trim());
}

export function isProcessingStatus(status: Generation['status']): boolean {
  return (
    status === 'preparing' ||
    status === 'uploading' ||
    status === 'processing' ||
    status === 'finalizing'
  );
}

export function isTemporaryWaveSpeedUrl(rawUrl?: string | null): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.includes('wavespeed.ai') || lower.includes('wavespeed.cn')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'wavespeed.ai' ||
      host.endsWith('.wavespeed.ai') ||
      host === 'wavespeed.cn' ||
      host.endsWith('.wavespeed.cn')
    ) {
      return true;
    }
  } catch {
    // Relative paths are not temporary provider URLs
  }
  return false;
}

export function isAuthorizedAvatarResultUrl(rawUrl?: string | null): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  if (isTemporaryWaveSpeedUrl(trimmed)) return false;
  if (!isPrivateAppMediaUrl(trimmed)) return false;

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    if (typeof window === 'undefined') {
      return false;
    }
    try {
      return new URL(trimmed).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  return trimmed.startsWith('/api/media/');
}

export function resolveCreationThumbnailPlan(
  gen: Pick<Generation, 'workflow' | 'status' | 'resultMediaUrl' | 'inputMediaUrl'>
): CreationThumbnailPlan {
  const isAvatar = isAvatarGeneration(gen);
  const isProcessing = isProcessingStatus(gen.status);

  if (!isAvatar) {
    const rawUrl = gen.resultMediaUrl || (isProcessing ? gen.inputMediaUrl : '') || '';
    return {
      isAvatar: false,
      mode: 'media',
      rawUrl
    };
  }

  // Avatar generations must NEVER fall back to inputMediaUrl (source portrait)
  if (isProcessing) {
    return {
      isAvatar: true,
      mode: 'avatar_processing',
      rawUrl: ''
    };
  }

  if (gen.status === 'submission_unknown') {
    return {
      isAvatar: true,
      mode: 'avatar_submission_unknown',
      rawUrl: ''
    };
  }

  if (gen.status === 'failed') {
    return {
      isAvatar: true,
      mode: 'failed',
      rawUrl: ''
    };
  }

  if (gen.status === 'completed' && isAuthorizedAvatarResultUrl(gen.resultMediaUrl)) {
    return {
      isAvatar: true,
      mode: 'media',
      rawUrl: gen.resultMediaUrl!.trim()
    };
  }

  return {
    isAvatar: true,
    mode: 'preview_unavailable',
    rawUrl: ''
  };
}
