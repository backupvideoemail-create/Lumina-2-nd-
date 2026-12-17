/**
 * Real AI voice samples for the Speak My Script voice list.
 *
 * The server route /api/ai-avatar/voice-samples/:voiceId plays the SAME Gemini TTS voice that is used in the final
 * video. This file only fetches that clip (with the customer's login token), keeps it in memory for this session and
 * returns a playable blob URL. It NEVER falls back to the phone/computer voice (speechSynthesis): if the real sample
 * cannot be loaded the customer sees a clear message instead.
 */
import { getStoredSessionToken } from '../../utils/authSession';

export type AvatarVoiceSampleLanguage = 'hi-IN' | 'en-IN';

export type AvatarVoiceSampleResult =
  | { ok: true; url: string }
  | { ok: false; message: string; code?: string; needsSignIn?: boolean };

const sampleUrlCache = new Map<string, string>();
const sampleInFlight = new Map<string, Promise<AvatarVoiceSampleResult>>();

export function friendlyVoiceSampleError(status: number, code?: string): string {
  if (status === 401 || status === 403) return 'Please sign in to hear voice samples.';
  if (code === 'VOICE_SAMPLE_BUDGET_REACHED' || status === 429) {
    return 'Voice samples are busy right now. Please try again in a minute.';
  }
  if (code === 'AI_AVATAR_DISABLED' || code === 'GEMINI_TTS_NOT_CONFIGURED' || status === 503) {
    return 'AI voice samples are not available right now.';
  }
  return 'Could not load this voice sample. Please check your internet and try again.';
}

export function avatarVoiceSampleEndpoint(voiceId: string, lang: AvatarVoiceSampleLanguage): string {
  return `/api/ai-avatar/voice-samples/${encodeURIComponent(voiceId)}?lang=${encodeURIComponent(lang)}`;
}

export function loadAvatarVoiceSample(
  voiceId: string,
  lang: AvatarVoiceSampleLanguage
): Promise<AvatarVoiceSampleResult> {
  const key = `${voiceId}|${lang}`;
  const cachedUrl = sampleUrlCache.get(key);
  if (cachedUrl) return Promise.resolve({ ok: true, url: cachedUrl });

  const running = sampleInFlight.get(key);
  if (running) return running;

  const task = (async (): Promise<AvatarVoiceSampleResult> => {
    try {
      const token = getStoredSessionToken();
      const res = await fetch(avatarVoiceSampleEndpoint(voiceId, lang), {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) {
        let code: string | undefined;
        try {
          const body = await res.json();
          code = typeof body?.code === 'string' ? body.code : undefined;
        } catch {
          // non-JSON error body
        }
        return {
          ok: false,
          code,
          needsSignIn: res.status === 401 || res.status === 403,
          message: friendlyVoiceSampleError(res.status, code)
        };
      }
      const type = (res.headers.get('content-type') || '').toLowerCase();
      if (!type.startsWith('audio/')) {
        return { ok: false, message: friendlyVoiceSampleError(500) };
      }
      const blob = await res.blob();
      if (!blob.size) return { ok: false, message: friendlyVoiceSampleError(500) };
      const url = URL.createObjectURL(blob);
      sampleUrlCache.set(key, url);
      return { ok: true, url };
    } catch {
      return { ok: false, message: friendlyVoiceSampleError(0) };
    } finally {
      sampleInFlight.delete(key);
    }
  })();
  sampleInFlight.set(key, task);
  return task;
}
