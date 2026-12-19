/**
 * Background generation advancer.
 *
 * Before this module, a provider job only moved forward when a customer's app happened to poll
 * `/api/generations`. If the customer closed the app, the job sat in "processing" until they came
 * back. This advancer keeps processing jobs moving on the server, so results are saved (and
 * notifications fire) even when nobody is watching.
 *
 * It does NOT add any new provider logic: it only calls the same lease-protected
 * `advanceGenerationIfNeeded` the client poll already uses, so refunds / billing / idempotency are
 * unchanged and several instances can run it safely (the poll lease serialises each job).
 */

export interface BackgroundJobAdvancerDeps {
  /** Ids of generations that look like they need provider polling. Must be cheap. */
  listCandidateIds: () => Promise<string[]>;
  /** The existing lease-protected advance function. */
  advance: (generationId: string) => Promise<unknown>;
  concurrency?: number;
  maxPerTick?: number;
  onError?: (err: unknown, generationId?: string) => void;
}

export interface BackgroundJobAdvancer {
  tickOnce: () => Promise<{ scanned: number; advanced: number; errors: number; skipped?: boolean }>;
  start: (intervalMs: number) => void;
  stop: () => void;
  isRunning: () => boolean;
}

export function createBackgroundJobAdvancer(deps: BackgroundJobAdvancerDeps): BackgroundJobAdvancer {
  const concurrency = Math.max(1, deps.concurrency ?? 3);
  const maxPerTick = Math.max(1, deps.maxPerTick ?? 25);
  let timer: ReturnType<typeof setInterval> | null = null;
  let busy = false;

  async function tickOnce() {
    if (busy) return { scanned: 0, advanced: 0, errors: 0, skipped: true };
    busy = true;
    let scanned = 0;
    let advanced = 0;
    let errors = 0;
    try {
      const ids = (await deps.listCandidateIds()).slice(0, maxPerTick);
      scanned = ids.length;
      let cursor = 0;
      const worker = async () => {
        while (cursor < ids.length) {
          const id = ids[cursor++];
          try {
            await deps.advance(id);
            advanced++;
          } catch (err) {
            errors++;
            deps.onError?.(err, id);
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
    } catch (err) {
      errors++;
      deps.onError?.(err);
    } finally {
      busy = false;
    }
    return { scanned, advanced, errors };
  }

  return {
    tickOnce,
    start(intervalMs: number) {
      if (timer) return;
      timer = setInterval(() => {
        tickOnce().catch(() => {});
      }, Math.max(2000, intervalMs));
      // never keep the process alive just for this timer
      (timer as any)?.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    isRunning: () => timer !== null
  };
}
