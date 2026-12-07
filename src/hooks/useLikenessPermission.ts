import { useCallback, useEffect, useState } from 'react';
import { getStoredSessionToken } from '../utils/authSession';

/**
 * One-time, server-recorded likeness permission (Template / preset-scene FaceSwap).
 * The server is the source of truth: nothing is stored on the client and a failed
 * lookup is treated as "not accepted" (fail closed).
 */
export function useLikenessPermission(enabled: boolean) {
  const [accepted, setAccepted] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const headers = (): Record<string, string> => {
    const token = getStoredSessionToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  };

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/likeness-permission', { headers: headers() });
        const ct = res.headers.get('content-type') || '';
        if (!res.ok || !ct.includes('application/json')) {
          if (!cancelled) setAccepted(false);
          return;
        }
        const data = await res.json();
        if (!cancelled) setAccepted(data?.accepted === true);
      } catch {
        if (!cancelled) setAccepted(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  const accept = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/likeness-permission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers() },
        body: JSON.stringify({ accepted: true })
      });
      const ct = res.headers.get('content-type') || '';
      const data = ct.includes('application/json') ? await res.json() : null;
      if (res.ok && data?.accepted === true) {
        setAccepted(true);
        return true;
      }
      setError(data?.error || 'Could not save permission. Please try again.');
      return false;
    } catch {
      setError('Network error. Please try again.');
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  return { accepted, saving, error, accept };
}
