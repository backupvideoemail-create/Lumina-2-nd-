import type {
  CreditGrant,
  CreditTransaction,
  CreditWallet,
  FxRateStatus,
  Generation,
  PaymentRecord,
  UserProfile,
  UserSubscription
} from '../../types/index.ts';

export type GenerationCostRecordStatus = 'MEASURED_RECEIPT' | 'ACTUAL COST NOT RECORDED';

export interface FinancialAuditInput {
  users: UserProfile[];
  wallets: Record<string, CreditWallet> | CreditWallet[];
  creditGrants: CreditGrant[];
  transactions: CreditTransaction[];
  generations: Generation[];
  payments: PaymentRecord[];
  subscriptions?: UserSubscription[];
  fxStatus?: FxRateStatus | null;
  dataSourceLabel?: string;
}

export interface AuditedGenerationLine {
  generationId: string;
  maskedUserId: string;
  maskedUserEmail: string;
  templateId: string;
  templateTitle: string;
  templateType: 'photo' | 'video';
  provider: string;
  model: string;
  status: string;
  chargeStatus: string;
  refundStatus: string;
  creditCost: number;
  reconciledCostCredits: number | null;
  costRecordStatus: GenerationCostRecordStatus;
  measuredProviderCostUsd: number | null;
  estimatedTariffCostUsd: number | null;
  snapshotFxRate: number | null;
  snapshotMarkupPercent: number | null;
  expectedCreditsAt40Markup: number | null;
  markupCheckStatus:
    | 'ADMIN_FREE_0_CR'
    | 'REFUNDED_0_NET'
    | 'LOCAL_FREE_SMART'
    | 'VERIFIED_40_MARKUP'
    | 'DOUBLE_MARKUP_SUSPECT'
    | 'UNDER_MARKUP_ANOMALY'
    | 'UNMEASURED_LEGACY';
  markupNote: string;
  consentRecorded: boolean;
  consentSource: string | null;
  consentVersion: string | null;
  consentAcceptedAt: string | null;
  createdAt: string;
}

export interface AuditedCustomerFinancialRow {
  maskedUserId: string;
  maskedEmail: string;
  maskedName: string;
  walletBalance: number;
  grantRemainingSum: number;
  grantParityDelta: number;
  ledgerNetCredits: number;
  ledgerParityDelta: number;
  capturedPaymentsInr: number;
  refundedPaymentsInr: number;
  netPaymentsInr: number;
  totalGenerations: number;
  paidCompletedGenerations: number;
  adminFreeGenerations: number;
  measuredCostCount: number;
  unmeasuredCostCount: number;
  measuredProviderSpendUsd: number;
  creditsSpentOnGenerations: number;
  duplicateTxFlags: string[];
  anomalies: string[];
}

export interface CustomerFinancialAuditReport {
  reportSchemaVersion: '1.0-readonly-financial-audit';
  generatedAt: string;
  readOnlyVerified: true;
  databaseWriteCount: 0;
  dataSource: string;
  fxContext: {
    rate: number | null;
    source: string;
    isFresh: boolean;
    status: string;
  };
  razorpaySummary: {
    capturedPaymentsCount: number;
    refundedPaymentsCount: number;
    grossCollectedInr: number;
    refundsInr: number;
    netCollectedInr: number;
    activeSubscriptionsCount: number;
  };
  ledgerSummary: {
    totalUsersAudited: number;
    totalWalletsAudited: number;
    totalWalletBalanceCredits: number;
    totalActiveGrantCredits: number;
    walletGrantMismatchesCount: number;
    duplicateTransactionRefsCount: number;
    negativeWalletCount: number;
  };
  generationCostSummary: {
    totalGenerations: number;
    customerPaidCompletedCount: number;
    adminFreeTestCount: number;
    measuredReceiptCount: number;
    actualCostNotRecordedCount: number;
    measuredProviderSpendUsd: number;
    measuredProviderSpendInr: number;
    customerCreditsChargedOnMeasuredRuns: number;
    measuredGrossProfitInr: number | null;
    estimatedUnmeasuredTariffUsd: number;
    markup40VerifiedCount: number;
    doubleMarkupSuspectCount: number;
    underMarkupAnomalyCount: number;
  };
  discrepancies: Array<{
    severity: 'HIGH' | 'MEDIUM' | 'INFO';
    category: 'WALLET_PARITY' | 'DUPLICATE_TX' | 'MARKUP_40' | 'UNMEASURED_COST' | 'PAYMENT_RECON';
    maskedTarget: string;
    message: string;
  }>;
  paymentTraceSummary: {
    verifiedCapturedPaymentsCount: number;
    ledgerTransactionsCount: number;
    generationsWithConsentCount: number;
    generationsWithoutConsentCount: number;
  };
  customers: AuditedCustomerFinancialRow[];
  generations: AuditedGenerationLine[];
}

export function maskEmailForAudit(email?: string | null): string {
  const clean = String(email || '').trim();
  if (!clean || !clean.includes('@')) return clean ? `${clean.slice(0, 2)}***` : 'hidden';
  const [local, domain] = clean.split('@');
  const maskedLocal =
    local.length <= 2 ? `${local[0] || '*'}***` : `${local.slice(0, 2)}***${local.slice(-1)}`;
  const domParts = (domain || '').split('.');
  const tld = domParts.length > 1 ? domParts.pop() : '';
  const domMain = domParts.join('.') || domain;
  const maskedDom =
    domMain.length <= 2 ? `${domMain[0] || '*'}***` : `${domMain.slice(0, 2)}***`;
  return tld ? `${maskedLocal}@${maskedDom}.${tld}` : `${maskedLocal}@${maskedDom}`;
}

export function maskUserIdForAudit(userId?: string | null): string {
  const clean = String(userId || '').trim();
  if (!clean) return 'usr_***';
  if (clean.length <= 8) return `${clean.slice(0, 3)}***`;
  return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
}

export function maskNameForAudit(name?: string | null): string {
  const clean = String(name || '').trim();
  if (!clean) return 'User***';
  if (clean.length <= 2) return `${clean[0]}***`;
  return `${clean.slice(0, 2)}***`;
}

function normalizeWalletsMap(
  wallets: Record<string, CreditWallet> | CreditWallet[]
): Map<string, CreditWallet> {
  const map = new Map<string, CreditWallet>();
  if (Array.isArray(wallets)) {
    for (const w of wallets) {
      if (w?.userId) map.set(w.userId, w);
    }
  } else if (wallets && typeof wallets === 'object') {
    for (const [k, w] of Object.entries(wallets)) {
      if (w) map.set(w.userId || k, w);
    }
  }
  return map;
}

function inferProviderForGeneration(g: Generation): string {
  if (g.engine === 'SMART_TEMPLATE' || g.model === 'smart_canvas_ffmpeg') return 'smart_template';
  const m = (g.model || '').toLowerCase();
  if (m.startsWith('hf_') || m.includes('genjutsu') || (g.workflow || '').toUpperCase() === 'MOTION_TRANSFER' || (g.workflow || '').toUpperCase() === 'OBJECT_SWAP') {
    return 'higgsfield';
  }
  if (m.includes('omni')) return 'google_omni';
  return 'gemini';
}

export function buildCustomerFinancialAuditReport(
  input: FinancialAuditInput
): CustomerFinancialAuditReport {
  const nowIso = new Date().toISOString();
  const users = Array.isArray(input.users) ? input.users : [];
  const walletsMap = normalizeWalletsMap(input.wallets);
  const creditGrants = Array.isArray(input.creditGrants) ? input.creditGrants : [];
  const transactions = Array.isArray(input.transactions) ? input.transactions : [];
  const generations = Array.isArray(input.generations) ? input.generations : [];
  const payments = Array.isArray(input.payments) ? input.payments : [];
  const subscriptions = Array.isArray(input.subscriptions) ? input.subscriptions : [];
  const liveFxRate =
    typeof input.fxStatus?.rate === 'number' && Number.isFinite(input.fxStatus.rate) && input.fxStatus.rate > 0
      ? input.fxStatus.rate
      : null;

  const userById = new Map<string, UserProfile>();
  for (const u of users) {
    if (u?.id) userById.set(u.id, u);
  }

  // Razorpay Gross vs Refunds vs Net
  let capturedPaymentsCount = 0;
  let refundedPaymentsCount = 0;
  let grossCollectedInr = 0;
  let refundsInr = 0;
  for (const p of payments) {
    if (!p) continue;
    const amt = Number(p.amount ?? (p as any).amountInr ?? 0) || 0;
    const refundedAmt = Number((p as any).refundedAmountInr ?? (p.status === 'refunded' ? amt : 0)) || 0;
    if (p.status === 'captured' || p.status === 'refunded') {
      capturedPaymentsCount += 1;
      grossCollectedInr += amt;
    }
    if (p.status === 'refunded' || refundedAmt > 0) {
      refundedPaymentsCount += 1;
      refundsInr += refundedAmt > 0 ? refundedAmt : amt;
    }
  }
  const netCollectedInr = Number((grossCollectedInr - refundsInr).toFixed(2));
  const activeSubscriptionsCount = subscriptions.filter((s) =>
    ['active', 'authenticated', 'pending'].includes(String(s?.status || '').toLowerCase())
  ).length;

  // Group grants, transactions, payments, generations by userId
  const grantsByUser = new Map<string, CreditGrant[]>();
  for (const gr of creditGrants) {
    if (!gr?.userId) continue;
    const list = grantsByUser.get(gr.userId) || [];
    list.push(gr);
    grantsByUser.set(gr.userId, list);
  }

  const txByUser = new Map<string, CreditTransaction[]>();
  const txDedupeCount = new Map<string, number>();
  for (const tx of transactions) {
    if (!tx?.userId) continue;
    const list = txByUser.get(tx.userId) || [];
    list.push(tx);
    txByUser.set(tx.userId, list);
    if (tx.referenceId && (tx.type === 'generation' || tx.type === 'refund' || tx.type === 'purchase' || tx.type === 'subscription' || tx.type === 'topup')) {
      const k = `${tx.userId}::${tx.type}::${tx.referenceId}`;
      txDedupeCount.set(k, (txDedupeCount.get(k) || 0) + 1);
    }
  }

  const paymentsByUser = new Map<string, PaymentRecord[]>();
  for (const p of payments) {
    if (!p?.userId) continue;
    const list = paymentsByUser.get(p.userId) || [];
    list.push(p);
    paymentsByUser.set(p.userId, list);
  }

  const gensByUser = new Map<string, Generation[]>();
  for (const g of generations) {
    if (!g?.userId) continue;
    const list = gensByUser.get(g.userId) || [];
    list.push(g);
    gensByUser.set(g.userId, list);
  }

  const allUserIds = new Set<string>([
    ...userById.keys(),
    ...walletsMap.keys(),
    ...grantsByUser.keys(),
    ...txByUser.keys(),
    ...gensByUser.keys(),
    ...paymentsByUser.keys()
  ]);

  const discrepancies: CustomerFinancialAuditReport['discrepancies'] = [];
  let totalWalletBalanceCredits = 0;
  let totalActiveGrantCredits = 0;
  let walletGrantMismatchesCount = 0;
  let duplicateTransactionRefsCount = 0;
  let negativeWalletCount = 0;

  const nowMs = Date.now();
  const customers: AuditedCustomerFinancialRow[] = [];

  for (const uid of allUserIds) {
    const u = userById.get(uid);
    const wallet = walletsMap.get(uid);
    const uGrants = grantsByUser.get(uid) || [];
    const uTxs = txByUser.get(uid) || [];
    const uPayments = paymentsByUser.get(uid) || [];
    const uGens = gensByUser.get(uid) || [];

    const walletBalance = Number(wallet?.balance) || 0;
    totalWalletBalanceCredits += walletBalance;
    if (walletBalance < 0) negativeWalletCount += 1;

    const grantRemainingSum = uGrants
      .filter((gr) => Number(gr.creditsRemaining) > 0 && (!gr.expiresAt || new Date(gr.expiresAt).getTime() > nowMs))
      .reduce((sum, gr) => sum + Math.max(0, Number(gr.creditsRemaining) || 0), 0);
    totalActiveGrantCredits += grantRemainingSum;

    const grantParityDelta = Number((walletBalance - grantRemainingSum).toFixed(2));

    let ledgerNetCredits = 0;
    for (const tx of uTxs) {
      const rawAmt = Number(tx.amount) || 0;
      if (tx.type === 'generation' && rawAmt > 0) {
        ledgerNetCredits -= rawAmt;
      } else {
        ledgerNetCredits += rawAmt;
      }
    }
    const ledgerParityDelta = Number((walletBalance - ledgerNetCredits).toFixed(2));

    const duplicateTxFlags: string[] = [];
    for (const [k, cnt] of txDedupeCount.entries()) {
      if (k.startsWith(`${uid}::`) && cnt > 1) {
        const [, txType, refId] = k.split('::');
        duplicateTxFlags.push(`${txType}:${refId} (x${cnt})`);
        duplicateTransactionRefsCount += 1;
        discrepancies.push({
          severity: 'HIGH',
          category: 'DUPLICATE_TX',
          maskedTarget: maskUserIdForAudit(uid),
          message: `Duplicate ${txType} ledger entries (${cnt}x) for reference ${refId}.`
        });
      }
    }

    const anomalies: string[] = [];
    if (walletBalance < 0) {
      anomalies.push(`NEGATIVE_WALLET (${walletBalance})`);
      discrepancies.push({
        severity: 'HIGH',
        category: 'WALLET_PARITY',
        maskedTarget: maskUserIdForAudit(uid),
        message: `Negative wallet balance detected (${walletBalance} credits).`
      });
    }
    if (uGrants.length > 0 && Math.abs(grantParityDelta) > 0.01) {
      walletGrantMismatchesCount += 1;
      anomalies.push(`WALLET_GRANT_DELTA (${grantParityDelta > 0 ? '+' : ''}${grantParityDelta})`);
      discrepancies.push({
        severity: 'HIGH',
        category: 'WALLET_PARITY',
        maskedTarget: maskUserIdForAudit(uid),
        message: `Wallet balance (${walletBalance}) differs from active grant remainingCredits (${grantRemainingSum}).`
      });
    }

    let capturedPaymentsInr = 0;
    let refundedPaymentsInr = 0;
    for (const p of uPayments) {
      const amt = Number(p.amount ?? (p as any).amountInr ?? 0) || 0;
      const refAmt = Number((p as any).refundedAmountInr ?? (p.status === 'refunded' ? amt : 0)) || 0;
      if (p.status === 'captured' || p.status === 'refunded') capturedPaymentsInr += amt;
      if (p.status === 'refunded' || refAmt > 0) refundedPaymentsInr += refAmt > 0 ? refAmt : amt;
    }

    let measuredCostCount = 0;
    let unmeasuredCostCount = 0;
    let measuredProviderSpendUsd = 0;
    let creditsSpentOnGenerations = 0;
    let paidCompletedGenerations = 0;
    let adminFreeGenerations = 0;

    for (const g of uGens) {
      const isAdminFree = g.chargeStatus === 'admin_free' || g.creditCost === 0;
      if (isAdminFree) adminFreeGenerations += 1;
      if (!isAdminFree && g.status === 'completed' && g.refundStatus !== 'refunded') {
        paidCompletedGenerations += 1;
        creditsSpentOnGenerations += Number(g.reconciledCostCredits ?? g.creditCost ?? 0) || 0;
      }
      if (g.actualCostStatus === 'MEASURED_RECEIPT' && typeof g.actualProviderCostUsd === 'number') {
        measuredCostCount += 1;
        measuredProviderSpendUsd += g.actualProviderCostUsd;
      } else if (g.status === 'completed' && g.engine !== 'SMART_TEMPLATE') {
        unmeasuredCostCount += 1;
      }
    }

    customers.push({
      maskedUserId: maskUserIdForAudit(uid),
      maskedEmail: maskEmailForAudit(u?.email),
      maskedName: maskNameForAudit(u?.name),
      walletBalance,
      grantRemainingSum,
      grantParityDelta,
      ledgerNetCredits,
      ledgerParityDelta,
      capturedPaymentsInr: Number(capturedPaymentsInr.toFixed(2)),
      refundedPaymentsInr: Number(refundedPaymentsInr.toFixed(2)),
      netPaymentsInr: Number((capturedPaymentsInr - refundedPaymentsInr).toFixed(2)),
      totalGenerations: uGens.length,
      paidCompletedGenerations,
      adminFreeGenerations,
      measuredCostCount,
      unmeasuredCostCount,
      measuredProviderSpendUsd: Number(measuredProviderSpendUsd.toFixed(4)),
      creditsSpentOnGenerations,
      duplicateTxFlags,
      anomalies
    });
  }

  // Audit every generation line
  let customerPaidCompletedCount = 0;
  let adminFreeTestCount = 0;
  let measuredReceiptCount = 0;
  let actualCostNotRecordedCount = 0;
  let measuredProviderSpendUsd = 0;
  let customerCreditsChargedOnMeasuredRuns = 0;
  let estimatedUnmeasuredTariffUsd = 0;
  let markup40VerifiedCount = 0;
  let doubleMarkupSuspectCount = 0;
  let underMarkupAnomalyCount = 0;

  const auditedGenerations: AuditedGenerationLine[] = generations.map((g) => {
    const u = userById.get(g.userId);
    const provider = inferProviderForGeneration(g);
    const isAdminFree = g.chargeStatus === 'admin_free';
    const isSmartLocal = g.engine === 'SMART_TEMPLATE' || g.model === 'smart_canvas_ffmpeg';
    const isRefunded = g.refundStatus === 'refunded' || g.chargeStatus === 'refunded';

    if (isAdminFree) {
      adminFreeTestCount += 1;
    } else if (g.status === 'completed' && !isRefunded) {
      customerPaidCompletedCount += 1;
    }

    const hasMeasuredReceipt =
      g.actualCostStatus === 'MEASURED_RECEIPT' &&
      typeof g.actualProviderCostUsd === 'number' &&
      Number.isFinite(g.actualProviderCostUsd);

    const snapFx =
      typeof g.pricingSnapshot?.usdToInrRate === 'number' && g.pricingSnapshot.usdToInrRate > 0
        ? g.pricingSnapshot.usdToInrRate
        : liveFxRate;

    const snapMarkup =
      typeof g.pricingSnapshot?.markupPercent === 'number'
        ? g.pricingSnapshot.markupPercent
        : 40;

    const costRecordStatus: GenerationCostRecordStatus = hasMeasuredReceipt
      ? 'MEASURED_RECEIPT'
      : 'ACTUAL COST NOT RECORDED';

    const measuredCost = hasMeasuredReceipt ? Number(g.actualProviderCostUsd!.toFixed(5)) : null;
    const estTariff =
      !hasMeasuredReceipt && typeof g.pricingSnapshot?.estimatedProviderCostUsd === 'number'
        ? Number(g.pricingSnapshot.estimatedProviderCostUsd.toFixed(5))
        : !hasMeasuredReceipt && typeof g.actualProviderCostUsd === 'number' && g.actualProviderCostUsd > 0
        ? Number(g.actualProviderCostUsd.toFixed(5))
        : null;

    if (hasMeasuredReceipt) {
      measuredReceiptCount += 1;
      measuredProviderSpendUsd += measuredCost!;
      if (!isAdminFree && !isRefunded && g.status === 'completed') {
        customerCreditsChargedOnMeasuredRuns += Number(g.reconciledCostCredits ?? g.creditCost ?? 0) || 0;
      }
    } else if (!isSmartLocal && g.status === 'completed') {
      actualCostNotRecordedCount += 1;
      if (estTariff !== null) {
        estimatedUnmeasuredTariffUsd += estTariff;
      }
    }

    const chargedCredits = isRefunded
      ? 0
      : Number(g.reconciledCostCredits ?? g.creditCost ?? 0) || 0;

    let expectedCreditsAt40Markup: number | null = null;
    const basisUsd = measuredCost ?? g.pricingSnapshot?.estimatedProviderCostUsd ?? null;
    if (basisUsd !== null && basisUsd > 0 && snapFx !== null) {
      expectedCreditsAt40Markup = Math.max(1, Math.ceil(basisUsd * snapFx * 1.4));
    }

    let markupCheckStatus: AuditedGenerationLine['markupCheckStatus'] = 'UNMEASURED_LEGACY';
    let markupNote = 'ACTUAL COST NOT RECORDED — missing provider usage/receipt metadata.';

    if (isAdminFree) {
      markupCheckStatus = 'ADMIN_FREE_0_CR';
      markupNote = 'Authorized Admin 0-credit test run (isolated from customer balance).';
    } else if (isRefunded) {
      markupCheckStatus = 'REFUNDED_0_NET';
      markupNote = 'Generation refunded to customer wallet (0 net credits retained).';
    } else if (isSmartLocal) {
      markupCheckStatus = 'LOCAL_FREE_SMART';
      markupNote = 'Local SmartCanvas FFmpeg/Resvg render ($0 external AI API cost).';
    } else if (!hasMeasuredReceipt && expectedCreditsAt40Markup === null) {
      markupCheckStatus = 'UNMEASURED_LEGACY';
      markupNote = 'ACTUAL COST NOT RECORDED (legacy generation before measured receipt & pricingSnapshot).';
    } else if (expectedCreditsAt40Markup !== null && expectedCreditsAt40Markup > 0) {
      const ratio = chargedCredits / expectedCreditsAt40Markup;
      if (ratio >= 1.32 && chargedCredits - expectedCreditsAt40Markup >= 4) {
        markupCheckStatus = 'DOUBLE_MARKUP_SUSPECT';
        markupNote = `Charged ${chargedCredits}✦ vs expected 40% markup ${expectedCreditsAt40Markup}✦ (${ratio.toFixed(2)}x) — inspect for double markup.`;
        doubleMarkupSuspectCount += 1;
        discrepancies.push({
          severity: 'HIGH',
          category: 'MARKUP_40',
          maskedTarget: g.id,
          message: `Possible double markup on ${g.templateTitle}: charged ${chargedCredits}✦ vs expected ${expectedCreditsAt40Markup}✦.`
        });
      } else if (ratio < 0.85 && chargedCredits > 0) {
        markupCheckStatus = 'UNDER_MARKUP_ANOMALY';
        markupNote = `Charged ${chargedCredits}✦ below expected 40% markup ${expectedCreditsAt40Markup}✦ (${ratio.toFixed(2)}x).`;
        underMarkupAnomalyCount += 1;
        discrepancies.push({
          severity: 'MEDIUM',
          category: 'MARKUP_40',
          maskedTarget: g.id,
          message: `Under-markup charge on ${g.templateTitle}: charged ${chargedCredits}✦ vs expected ${expectedCreditsAt40Markup}✦.`
        });
      } else {
        markupCheckStatus = 'VERIFIED_40_MARKUP';
        markupNote = hasMeasuredReceipt
          ? `Single 40% markup verified (${chargedCredits}✦ charged vs ${expectedCreditsAt40Markup}✦ expected from measured $${measuredCost}).`
          : `Single 40% markup snapshot consistent (${chargedCredits}✦ vs ${expectedCreditsAt40Markup}✦ est.); ACTUAL COST NOT RECORDED.`;
        markup40VerifiedCount += 1;
      }
    }

    return {
      generationId: g.id,
      maskedUserId: maskUserIdForAudit(g.userId),
      maskedUserEmail: maskEmailForAudit(u?.email),
      templateId: g.templateId,
      templateTitle: g.templateTitle,
      templateType: g.templateType,
      provider,
      model: g.model || 'unset',
      status: g.status,
      chargeStatus: g.chargeStatus || 'unknown',
      refundStatus: g.refundStatus || 'none',
      creditCost: g.creditCost,
      reconciledCostCredits: g.reconciledCostCredits ?? null,
      costRecordStatus,
      measuredProviderCostUsd: measuredCost,
      estimatedTariffCostUsd: estTariff,
      snapshotFxRate: snapFx,
      snapshotMarkupPercent: snapMarkup,
      expectedCreditsAt40Markup,
      markupCheckStatus,
      markupNote,
      consentRecorded: Boolean(g.likenessConsent?.accepted),
      consentSource: g.likenessConsent?.source || null,
      consentVersion: g.likenessConsent?.version || null,
      consentAcceptedAt: g.likenessConsent?.acceptedAt || null,
      createdAt: g.createdAt
    };
  });

  if (actualCostNotRecordedCount > 0) {
    discrepancies.push({
      severity: 'INFO',
      category: 'UNMEASURED_COST',
      maskedTarget: 'historical_generations',
      message: `${actualCostNotRecordedCount} completed AI generation(s) have ACTUAL COST NOT RECORDED and are excluded from measured provider spend/profit totals.`
    });
  }

  const measuredProviderSpendInr =
    liveFxRate !== null ? Number((measuredProviderSpendUsd * liveFxRate).toFixed(2)) : 0;
  const measuredGrossProfitInr =
    measuredReceiptCount > 0 && liveFxRate !== null
      ? Number((customerCreditsChargedOnMeasuredRuns - measuredProviderSpendInr).toFixed(2))
      : null;

  return {
    reportSchemaVersion: '1.0-readonly-financial-audit',
    generatedAt: nowIso,
    readOnlyVerified: true,
    databaseWriteCount: 0,
    dataSource: input.dataSourceLabel || 'authoritative_database_readonly',
    fxContext: {
      rate: liveFxRate,
      source: input.fxStatus?.source || 'UNINITIALIZED',
      isFresh: Boolean(input.fxStatus?.isFresh),
      status: input.fxStatus?.status || 'UNFETCHED'
    },
    razorpaySummary: {
      capturedPaymentsCount,
      refundedPaymentsCount,
      grossCollectedInr: Number(grossCollectedInr.toFixed(2)),
      refundsInr: Number(refundsInr.toFixed(2)),
      netCollectedInr,
      activeSubscriptionsCount
    },
    ledgerSummary: {
      totalUsersAudited: allUserIds.size,
      totalWalletsAudited: walletsMap.size,
      totalWalletBalanceCredits,
      totalActiveGrantCredits,
      walletGrantMismatchesCount,
      duplicateTransactionRefsCount,
      negativeWalletCount
    },
    generationCostSummary: {
      totalGenerations: generations.length,
      customerPaidCompletedCount,
      adminFreeTestCount,
      measuredReceiptCount,
      actualCostNotRecordedCount,
      measuredProviderSpendUsd: Number(measuredProviderSpendUsd.toFixed(5)),
      measuredProviderSpendInr,
      customerCreditsChargedOnMeasuredRuns,
      measuredGrossProfitInr,
      estimatedUnmeasuredTariffUsd: Number(estimatedUnmeasuredTariffUsd.toFixed(5)),
      markup40VerifiedCount,
      doubleMarkupSuspectCount,
      underMarkupAnomalyCount
    },
    discrepancies,
    paymentTraceSummary: {
      verifiedCapturedPaymentsCount: capturedPaymentsCount,
      ledgerTransactionsCount: transactions.length,
      generationsWithConsentCount: auditedGenerations.filter((g) => g.consentRecorded).length,
      generationsWithoutConsentCount: auditedGenerations.filter((g) => !g.consentRecorded).length
    },
    customers: customers.sort((a, b) => b.totalGenerations - a.totalGenerations || b.walletBalance - a.walletBalance),
    generations: auditedGenerations
  };
}

export function formatFinancialAuditMarkdown(report: CustomerFinancialAuditReport): string {
  const lines: string[] = [];
  lines.push(`# AI Prime Studio — Read-Only Financial & 40% Markup Audit`);
  lines.push(`- Generated: ${report.generatedAt}`);
  lines.push(`- Source: ${report.dataSource} (DB Writes: ${report.databaseWriteCount})`);
  lines.push(`- Live FX: ${report.fxContext.rate ? `₹${report.fxContext.rate}` : 'UNAVAILABLE'} (${report.fxContext.status})`);
  lines.push('');
  lines.push(`## Razorpay Summary`);
  lines.push(`- Gross Collected: ₹${report.razorpaySummary.grossCollectedInr} (${report.razorpaySummary.capturedPaymentsCount} payments)`);
  lines.push(`- Refunds: ₹${report.razorpaySummary.refundsInr} (${report.razorpaySummary.refundedPaymentsCount})`);
  lines.push(`- Net Collected: ₹${report.razorpaySummary.netCollectedInr}`);
  lines.push(`- Active/Pending Subscriptions: ${report.razorpaySummary.activeSubscriptionsCount}`);
  lines.push('');
  lines.push(`## Wallet & Ledger Parity`);
  lines.push(`- Users Audited: ${report.ledgerSummary.totalUsersAudited}`);
  lines.push(`- Total Wallet Credits: ${report.ledgerSummary.totalWalletBalanceCredits}✦`);
  lines.push(`- Total Active Grant Credits: ${report.ledgerSummary.totalActiveGrantCredits}✦`);
  lines.push(`- Wallet/Grant Mismatches: ${report.ledgerSummary.walletGrantMismatchesCount}`);
  lines.push(`- Duplicate Tx Refs: ${report.ledgerSummary.duplicateTransactionRefsCount}`);
  lines.push('');
  lines.push(`## Generation Cost & 40% Markup Audit`);
  lines.push(`- Total Generations: ${report.generationCostSummary.totalGenerations} (Paid Completed: ${report.generationCostSummary.customerPaidCompletedCount}, Admin 0-Credit: ${report.generationCostSummary.adminFreeTestCount})`);
  lines.push(`- Measured Provider Spend: $${report.generationCostSummary.measuredProviderSpendUsd} (~₹${report.generationCostSummary.measuredProviderSpendInr}) across ${report.generationCostSummary.measuredReceiptCount} measured run(s)`);
  lines.push(`- Measured Gross Margin: ${report.generationCostSummary.measuredGrossProfitInr !== null ? `₹${report.generationCostSummary.measuredGrossProfitInr}` : 'UNAVAILABLE (no measured receipts or FX)'}`);
  lines.push(`- ACTUAL COST NOT RECORDED: ${report.generationCostSummary.actualCostNotRecordedCount} completed AI run(s) (excluded from measured spend/profit; est. list tariff $${report.generationCostSummary.estimatedUnmeasuredTariffUsd})`);
  lines.push(`- Single 40% Markup Verified: ${report.generationCostSummary.markup40VerifiedCount} | Double-Markup Suspect: ${report.generationCostSummary.doubleMarkupSuspectCount} | Under-Markup: ${report.generationCostSummary.underMarkupAnomalyCount}`);
  lines.push('');
  if (report.discrepancies.length > 0) {
    lines.push(`## Discrepancies & Notices (${report.discrepancies.length})`);
    report.discrepancies.slice(0, 30).forEach((d) => {
      lines.push(`- [${d.severity}] ${d.category} (${d.maskedTarget}): ${d.message}`);
    });
  }
  return lines.join('\n');
}
