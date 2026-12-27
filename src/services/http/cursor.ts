/**
 * Stable keyset (cursor) pagination helpers: order by (sortValue, documentId), resume with startAfter(sortValue, id).
 * Identical timestamps can neither hide nor repeat a record. Cursors are opaque base64url JSON and fully validated.
 */
export interface KeysetCursor {
  /** sort field value (e.g. timestamp / createdAt ISO string) */
  c: string;
  /** document id tiebreaker */
  i: string;
}

export function encodeCursor(c: KeysetCursor): string {
  return Buffer.from(JSON.stringify({ c: c.c, i: c.i }), 'utf8').toString('base64url');
}

/** Returns null for anything that is not a well-formed cursor (never throws; never trusts input). */
export function decodeCursor(raw: unknown): KeysetCursor | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const d = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (d && typeof d.c === 'string' && typeof d.i === 'string' && d.c.length <= 64 && d.i.length > 0 && d.i.length <= 200) {
      return { c: d.c, i: d.i };
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** Descending (newest first) keyset comparator on (sort value, id). */
export function compareDesc(a: KeysetCursor, b: KeysetCursor): number {
  if (a.c !== b.c) return a.c < b.c ? 1 : -1;
  if (a.i !== b.i) return a.i < b.i ? 1 : -1;
  return 0;
}

/** In-memory keyset page over rows (used for local fallback paths); rows get sorted (sort value desc, id desc). */
export function pageDescending<T>(
  rows: T[],
  keyOf: (row: T) => KeysetCursor,
  limit: number,
  after: KeysetCursor | null
): { items: T[]; nextCursor: string | null } {
  const sorted = [...rows].sort((x, y) => compareDesc(keyOf(x), keyOf(y)));
  const start = after ? sorted.findIndex((r) => compareDesc(keyOf(r), after) > 0) : 0;
  if (start < 0) return { items: [], nextCursor: null };
  const items = sorted.slice(start, start + limit);
  const hasMore = start + limit < sorted.length;
  return { items, nextCursor: hasMore && items.length ? encodeCursor(keyOf(items[items.length - 1])) : null };
}
