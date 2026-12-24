/**
 * Central Authentication Policy Flag Configuration.
 *
 * Google Sign-In is the primary customer authentication method.
 * Phone OTP / SMS verification is permanently disabled (PHONE_AUTH_ENABLED=false)
 * so zero SMS billing or reCAPTCHA phone flow is triggered.
 *
 * Firebase Email/Password authentication stays strictly OFF by default
 * (EMAIL_PASSWORD_AUTH_ENABLED=false) until the Owner verifies the Firebase
 * Console billing plan and enables the standard Email/Password provider.
 */
export const PHONE_AUTH_ENABLED: boolean =
  typeof process !== 'undefined' && process.env?.PHONE_AUTH_ENABLED === 'true';

const serverEmailPasswordFlag =
  typeof process !== 'undefined' && process.env?.EMAIL_PASSWORD_AUTH_ENABLED === 'true';

const clientEmailPasswordFlag =
  typeof import.meta !== 'undefined' &&
  (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_EMAIL_PASSWORD_AUTH_ENABLED === 'true';

export const EMAIL_PASSWORD_AUTH_ENABLED: boolean =
  serverEmailPasswordFlag || clientEmailPasswordFlag;

export const AUTH_POLICY = {
  googleOnly: !PHONE_AUTH_ENABLED && !EMAIL_PASSWORD_AUTH_ENABLED,
  phoneAuthEnabled: PHONE_AUTH_ENABLED,
  emailPasswordEnabled: EMAIL_PASSWORD_AUTH_ENABLED
} as const;

