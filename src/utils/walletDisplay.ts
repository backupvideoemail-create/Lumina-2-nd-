import type { CreditWallet } from '../types/index.ts';

/**
 * Returns the channel-scoped spendable credit balance for display in UI.
 * Never aggregates PLAY + WEB + LEGACY_UNASSIGNED + ADMIN_GRANT as one spendable total.
 */
export function getDisplayedSpendableBalance(
  wallet: Partial<CreditWallet> | null | undefined
): number {
  if (!wallet) return 0;
  if (typeof wallet.spendableBalance === 'number' && Number.isFinite(wallet.spendableBalance)) {
    return Math.max(0, wallet.spendableBalance);
  }
  if (wallet.activeChannel === 'PLAY') {
    return Math.max(0, Number(wallet.playBalance ?? 0));
  }
  if (wallet.activeChannel === 'WEB') {
    return Math.max(0, Number(wallet.webBalance ?? 0));
  }
  // When activeChannel is not yet attested on this web client, show only webBalance if channel buckets exist (never aggregate PLAY/LEGACY/ADMIN).
  const hasChannelBuckets =
    typeof wallet.playBalance === 'number' ||
    typeof wallet.webBalance === 'number' ||
    typeof wallet.legacyBalance === 'number' ||
    typeof wallet.adminBalance === 'number';
  if (hasChannelBuckets) {
    return Math.max(0, Number(wallet.webBalance ?? 0));
  }
  return 0;
}

export function getDisplayedChannelLabel(
  wallet: Partial<CreditWallet> | null | undefined
): string {
  if (wallet?.activeChannel === 'PLAY') return 'Google Play Credits';
  if (wallet?.activeChannel === 'WEB') return 'Web Credits';
  return 'Web Credits (Verification Required to Spend)';
}
