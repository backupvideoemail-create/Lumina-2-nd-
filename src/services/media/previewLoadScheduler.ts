/**
 * Preview Load Scheduler (Instagram-style staggered loading).
 *
 * Template cards may all autoplay (muted / inline / loop) — this scheduler does NOT stop any
 * visible card from playing. It only limits how many preview videos are allowed to START
 * DOWNLOADING at the same time, so a screen full of cards does not fight for the same
 * bandwidth (the cause of buffering and scroll jank on slow networks).
 *
 * - Newest requester wins (LIFO): cards the user just scrolled to load before older ones.
 * - Every granted slot has a safety timeout so one stalled card can never starve the rest.
 * - Pure in-memory, no network, no storage.
 */

type Waiter = { id: string; grant: () => void };

export const PREVIEW_MAX_CONCURRENT_LOADS = 3;
export const PREVIEW_SLOT_TIMEOUT_MS = 8000;

export class PreviewLoadScheduler {
  private active = new Map<string, ReturnType<typeof setTimeout>>();
  private waiters: Waiter[] = [];

  constructor(
    private readonly maxConcurrent: number = PREVIEW_MAX_CONCURRENT_LOADS,
    private readonly slotTimeoutMs: number = PREVIEW_SLOT_TIMEOUT_MS
  ) {}

  /**
   * Requests a load slot. `grant` is called immediately (or later, when a slot frees up).
   * Returns a cancel function that is safe to call at any time (also releases a held slot).
   */
  public request(id: string, grant: () => void): () => void {
    if (this.active.has(id)) {
      grant();
      return () => this.release(id);
    }
    this.waiters = this.waiters.filter((w) => w.id !== id);
    if (this.active.size < this.maxConcurrent) {
      this.start(id, grant);
    } else {
      this.waiters.push({ id, grant });
    }
    return () => this.release(id);
  }

  /** Releases a held slot (or removes a waiting request) and lets the next card start. */
  public release(id: string): void {
    this.waiters = this.waiters.filter((w) => w.id !== id);
    const timer = this.active.get(id);
    if (timer !== undefined) {
      clearTimeout(timer);
      this.active.delete(id);
    }
    this.drain();
  }

  public getStats(): { active: number; waiting: number; max: number } {
    return { active: this.active.size, waiting: this.waiters.length, max: this.maxConcurrent };
  }

  private start(id: string, grant: () => void): void {
    const timer = setTimeout(() => this.release(id), this.slotTimeoutMs);
    this.active.set(id, timer);
    try {
      grant();
    } catch {
      this.release(id);
    }
  }

  private drain(): void {
    while (this.active.size < this.maxConcurrent && this.waiters.length > 0) {
      const next = this.waiters.pop(); // LIFO: most recently visible card first
      if (next) this.start(next.id, next.grant);
    }
  }
}

export const previewLoadScheduler = new PreviewLoadScheduler();
