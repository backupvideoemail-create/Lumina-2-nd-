import { AiAvatarJobStage, Generation } from '../../types';

export interface AvatarPollResponse {
  ok: boolean;
  generation?: Generation;
  stage?: AiAvatarJobStage;
  resultDeliveryUrl?: string;
  status?: number;
  error?: string;
}

export interface AvatarPollGuardState {
  inFlightPromise: Promise<void> | null;
  activeRunId: number;
}

export function createAvatarPollGuardState(): AvatarPollGuardState {
  return { inFlightPromise: null, activeRunId: 0 };
}

export async function runGuardedAvatarPoll(params: {
  state: AvatarPollGuardState;
  trigger: 'auto' | 'manual';
  generationId?: string;
  pollJob: (generationId: string) => Promise<AvatarPollResponse>;
  onPollSuccess: (res: AvatarPollResponse) => Promise<void> | void;
  onPollError: (message: string) => void;
  onManualLoadingChange?: (loading: boolean) => void;
}): Promise<{ executed: boolean; joinedInFlight: boolean }> {
  const {
    state,
    trigger,
    generationId,
    pollJob,
    onPollSuccess,
    onPollError,
    onManualLoadingChange
  } = params;

  if (!generationId) {
    return { executed: false, joinedInFlight: false };
  }

  if (state.inFlightPromise) {
    if (trigger === 'auto') {
      return { executed: false, joinedInFlight: false };
    }
    onManualLoadingChange?.(true);
    try {
      await state.inFlightPromise;
    } catch {
      // Errors from the underlying in-flight request are already surfaced via onPollError
    } finally {
      onManualLoadingChange?.(false);
    }
    return { executed: false, joinedInFlight: true };
  }

  if (trigger === 'manual') {
    onManualLoadingChange?.(true);
  }

  const runId = state.activeRunId + 1;
  state.activeRunId = runId;

  const runPromise = (async () => {
    try {
      const res = await pollJob(generationId);
      if (!res || !res.ok || !res.generation) {
        onPollError(res?.error || 'Temporary status check delay — retrying…');
        return;
      }
      await onPollSuccess(res);
    } catch (err: unknown) {
      const message =
        err instanceof Error && err.message.trim()
          ? err.message
          : 'Temporary status check delay — retrying…';
      onPollError(message);
    } finally {
      if (state.activeRunId === runId) {
        state.inFlightPromise = null;
      }
    }
  })();

  state.inFlightPromise = runPromise;

  try {
    await runPromise;
  } finally {
    if (trigger === 'manual') {
      onManualLoadingChange?.(false);
    }
  }

  return { executed: true, joinedInFlight: false };
}
