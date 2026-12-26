import { APP_CHECK_HEADER_NAME, getWebAppCheckToken } from '../services/firebase/firebaseClient';

/**
 * Builds Web App Check attestation headers for protected custom-backend requests.
 * Never injects client platform hints (X-Platform, channel, platform) or fake tokens.
 */
export async function getWebAppCheckHeaders(forceRefresh: boolean = false): Promise<Record<string, string>> {
  const token = await getWebAppCheckToken(forceRefresh);
  if (!token) {
    return {};
  }
  return { [APP_CHECK_HEADER_NAME]: token };
}

function mergeHeaders(
  base: HeadersInit | undefined,
  appCheckHeaders: Record<string, string>
): Headers {
  const merged = new Headers(base);
  for (const [k, v] of Object.entries(appCheckHeaders)) {
    merged.set(k, v);
  }
  // Defensive invariant: never send spoofable client platform-override headers
  merged.delete('X-Platform');
  merged.delete('x-platform');
  return merged;
}

/**
 * Central Web API client for protected backend endpoints (auth session/profile, generation,
 * face swap, and AI Avatar mutations).
 *
 * Automatically attaches the real Firebase App Check token as `X-Firebase-AppCheck`.
 * If the server explicitly rejects a stale/expired token with HTTP 403 `PLATFORM_ATTESTATION_INVALID`
 * (before reserving credits or calling any provider), forces one token refresh and retries once.
 */
export async function protectedApiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const initialAppCheckHeaders = await getWebAppCheckHeaders(false);
  const response = await fetch(input, {
    ...init,
    headers: mergeHeaders(init.headers, initialAppCheckHeaders)
  });

  if (response.status === 403 && initialAppCheckHeaders[APP_CHECK_HEADER_NAME]) {
    let errorCode: string | null = null;
    try {
      const cloned = await response.clone().json();
      errorCode = typeof cloned?.code === 'string' ? cloned.code : null;
    } catch {
      errorCode = null;
    }

    if (errorCode === 'PLATFORM_ATTESTATION_INVALID') {
      const refreshedHeaders = await getWebAppCheckHeaders(true);
      const newToken = refreshedHeaders[APP_CHECK_HEADER_NAME];
      if (newToken && newToken !== initialAppCheckHeaders[APP_CHECK_HEADER_NAME]) {
        return fetch(input, {
          ...init,
          headers: mergeHeaders(init.headers, refreshedHeaders)
        });
      }
    }
  }

  return response;
}
