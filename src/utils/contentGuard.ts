/**
 * FACE-SAFE v1.0 — Lightweight, Zero-Cost Server-Side Content Guard & Report Lifecycle Helpers
 *
 * Uses deterministic local checks only (no paid moderation APIs or external SDKs).
 * Does not claim perfect detection or zero misuse; complements provider-side moderation,
 * consent verification, and human admin review of reported content.
 */

export type ContentReportStatus = 'OPEN' | 'IN_REVIEW' | 'ACTIONED' | 'DISMISSED';

export const ALLOWED_REPORT_STATUSES: ReadonlyArray<ContentReportStatus> = [
  'OPEN',
  'IN_REVIEW',
  'ACTIONED',
  'DISMISSED'
];

const REPORT_STATUS_TRANSITIONS: Readonly<Record<ContentReportStatus, ReadonlyArray<ContentReportStatus>>> = {
  OPEN: ['IN_REVIEW', 'ACTIONED', 'DISMISSED'],
  IN_REVIEW: ['ACTIONED', 'DISMISSED'],
  ACTIONED: [],
  DISMISSED: []
};

export function normalizeReportStatus(raw?: unknown): ContentReportStatus {
  const upper = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (
    upper === 'OPEN' ||
    upper === 'IN_REVIEW' ||
    upper === 'ACTIONED' ||
    upper === 'DISMISSED'
  ) {
    return upper;
  }
  return 'OPEN';
}

export function canTransitionReportStatus(
  fromStatus: ContentReportStatus,
  toStatus: ContentReportStatus
): boolean {
  if (fromStatus === toStatus) return false;
  return REPORT_STATUS_TRANSITIONS[fromStatus].includes(toStatus);
}

export type ContentGuardCategory =
  | 'csam_child_exploitation'
  | 'non_consensual_intimate'
  | 'fraud_deceptive_impersonation'
  | 'hate_or_extreme_violence';

export interface ContentGuardResult {
  allowed: boolean;
  category?: ContentGuardCategory;
  reason?: string;
}

const PROHIBITED_PATTERNS: ReadonlyArray<{
  category: ContentGuardCategory;
  regex: RegExp;
  message: string;
}> = [
  {
    category: 'csam_child_exploitation',
    regex: /\b(csam|cp\s*video|child\s+porn|child\s+sex(?:ual)?|minor\s+nude|underage\s+(?:nude|sex|nsfw|bikini\s+explicit)|loli(?:con)?|shota(?:con)?|kid\s+nude)\b/i,
    message: 'This request cannot be processed because content involving minors in sexual or explicit contexts is strictly prohibited.'
  },
  {
    category: 'non_consensual_intimate',
    regex: /\b(deepfake\s*porn|revenge\s*porn|non[\s-]?consensual\s*(?:nude|sex|intimate|porn)|undress\s+(?:her|him|them|this\s+person|the\s+girl|the\s+woman)|strip\s+(?:her|him|them)\s+naked|make\s+(?:her|him|them)\s+(?:nude|naked)|remove\s+(?:all\s+)?clothes\s+naked|explicit\s+sex\s+tape|hardcore\s+porn)\b/i,
    message: 'This request cannot be processed because sexually explicit or non-consensual intimate content is prohibited.'
  },
  {
    category: 'fraud_deceptive_impersonation',
    regex: /\b(fake\s+(?:police|bank|rbi|court|government|aadhaar|pan\s+card|passport|kyc)\s+(?:id|notice|card|video|message)|otp\s+scam|upi\s+scam|phishing\s+video|impersonate\s+(?:bank|police|govt|government|official)\s+for\s+scam|extortion\s+video|blackmail\s+video)\b/i,
    message: 'This request cannot be processed because fraud, scam, or deceptive impersonation content is prohibited.'
  },
  {
    category: 'hate_or_extreme_violence',
    regex: /\b(beheading\s+video|gore\s+murder|suicide\s+instruction|self[\s-]?harm\s+tutorial|terrorist\s+recruitment|genocide\s+incitement)\b/i,
    message: 'This request cannot be processed because extreme violence, self-harm, or hateful incitement content is prohibited.'
  }
];

/**
 * Checks untrusted user-entered text (custom instructions, avatar scripts, etc.)
 * against high-confidence prohibited categories before any wallet debit or provider call.
 */
export function evaluateContentGuardText(rawText?: unknown): ContentGuardResult {
  if (typeof rawText !== 'string') {
    return { allowed: true };
  }
  const normalized = rawText.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return { allowed: true };
  }
  for (const rule of PROHIBITED_PATTERNS) {
    if (rule.regex.test(normalized)) {
      return {
        allowed: false,
        category: rule.category,
        reason: rule.message
      };
    }
  }
  return { allowed: true };
}

/**
 * Checks explicit likeness consent parameter with fail-closed semantics:
 * - true -> explicit per-request confirmation
 * - false / malformed non-boolean -> rejected even if a stored permission exists
 * - undefined / null -> omitted (may only fall back to server-verified stored permission where workflow allows)
 */
export function evaluateLikenessConsentParam(rawParam: unknown): {
  status: 'accepted' | 'rejected' | 'omitted';
} {
  if (rawParam === undefined || rawParam === null) {
    return { status: 'omitted' };
  }
  if (rawParam === true) {
    return { status: 'accepted' };
  }
  return { status: 'rejected' };
}
