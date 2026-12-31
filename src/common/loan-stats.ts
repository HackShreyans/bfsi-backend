import { INCLUDE_IMPORTED, PrismaService } from '../shared/prisma.service';
import { businessDateKey, todayKey } from './business-date';
import { AssetClassName, delinquency, loanPricing } from './loan-risk';

/**
 * Repayment statistics shared by agent and manager screens.
 * Only VERIFIED (COMPLETED) entries count; pending entries are reported separately.
 */
export type RepaymentBand = 'BEST' | 'GOOD' | 'POOR' | 'NEW';

export type RepaymentScore = {
  score: number | null; // 300–900, null when there is no verified history yet
  band: RepaymentBand;
  gapPercent: number; // gap days ÷ (paid days + gap days) × 100
  paidDays: number;
  gapDays: number;
};

export type LoanStats = RepaymentScore & {
  pendingCount: number;
  pendingAmount: number;
  collectedAmount: number; // verified collections (principal + interest)
  lateFees: number; // verified late payment charges
  remainingBalance: number; // total repayable − collected installments (late charges are extra; same rule as loan auto-close)
  installmentsLeft: number; // remaining balance ÷ daily installment, rounded up
  daysElapsed: number; // calendar days since start (day 1 = start date), capped at tenure
  daysToMaturity: number | null;
  progressPercent: number; // share of total repayable collected
  dpd: number; // days past due of the oldest unpaid installment
  overdueAmount: number; // installments due before today that are unpaid
  assetClass: AssetClassName; // STANDARD / SMA_0 / SMA_1 / SMA_2 / NPA
  pricing: ReturnType<typeof loanPricing>;
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const dayNumber = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

/**
 * Score rule (agreed with the business):
 *   gap ≤ 2%  → BEST,  gap ≤ 4% → GOOD,  gap > 4% → POOR.
 * Score = 900 − gap% × 50, clamped to 300–900, so 2% = 800 and 4% = 700.
 */
export function repaymentScore(paidDays: number, gapDays: number): RepaymentScore {
  const recorded = paidDays + gapDays;
  if (!recorded) return { score: null, band: 'NEW', gapPercent: 0, paidDays, gapDays };
  const gapPercent = Math.round((gapDays / recorded) * 1000) / 10;
  const score = Math.max(300, Math.min(900, Math.round(900 - gapPercent * 50)));
  const band: RepaymentBand = gapPercent <= 2 ? 'BEST' : gapPercent <= 4 ? 'GOOD' : 'POOR';
  return { score, band, gapPercent, paidDays, gapDays };
}

type LoanLike = {
  id: number;
  principalAmount?: unknown;
  processingFee?: unknown;
  otherCharges?: unknown;
  status?: string;
  totalReceivable: unknown;
  dailyInstallment: unknown;
  totalDays: number;
  startDate: Date;
  maturityDate: Date | null;
};

/** One pass over the groupBy rows (filtering them per loan was O(loans × rows)). */
function groupRows<T>(rows: T[], key: (row: T) => number | null) {
  const map = new Map<number, T[]>();
  for (const row of rows) {
    const k = key(row);
    if (k === null) continue;
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}

export async function loadLoanStats(prisma: PrismaService, loans: LoanLike[]) {
  const stats = new Map<number, LoanStats>();
  if (!loans.length) return stats;
  const groups = await prisma.moneyTransaction.groupBy({
    by: ['loanAccountId', 'isGap', 'status'],
    // Opening-balance entries count for repayment.
    where: { type: 'RECEIVE', loanAccountId: { in: loans.map((loan) => loan.id) }, ...INCLUDE_IMPORTED },
    _count: { _all: true },
    _sum: { amount: true, latePaymentCharge: true },
  });
  const today = dayNumber(todayKey());
  const byLoan = groupRows(groups, (row) => row.loanAccountId);
  for (const loan of loans) {
    const rows = byLoan.get(loan.id) || [];
    const pick = (isGap: boolean, status: string) => rows.filter((row) => row.isGap === isGap && row.status === status);
    const paid = pick(false, 'COMPLETED');
    const gaps = pick(true, 'COMPLETED');
    const pending = rows.filter((row) => row.status === 'PENDING');
    const paidDays = paid.reduce((sum, row) => sum + row._count._all, 0);
    const gapDays = gaps.reduce((sum, row) => sum + row._count._all, 0);
    const collectedAmount = round2(paid.reduce((sum, row) => sum + Number(row._sum.amount || 0), 0));
    const lateFees = round2(paid.reduce((sum, row) => sum + Number(row._sum.latePaymentCharge || 0), 0));
    const receivable = Number(loan.totalReceivable || 0);
    const daily = Number(loan.dailyInstallment || 0);
    const remainingBalance = round2(Math.max(0, receivable - collectedAmount));
    const start = dayNumber(businessDateKey(loan.startDate));
    const maturity = loan.maturityDate ? dayNumber(businessDateKey(loan.maturityDate)) : null;
    stats.set(loan.id, {
      ...repaymentScore(paidDays, gapDays),
      pendingCount: pending.reduce((sum, row) => sum + row._count._all, 0),
      pendingAmount: round2(pending.reduce((sum, row) => sum + Number(row._sum.amount || 0), 0)),
      collectedAmount,
      lateFees,
      remainingBalance,
      installmentsLeft: daily > 0 ? Math.ceil(round2(remainingBalance / daily)) : 0,
      daysElapsed: Math.max(0, Math.min(loan.totalDays, today - start + 1)),
      daysToMaturity: maturity === null ? null : Math.max(0, maturity - today),
      progressPercent: receivable > 0 ? Math.min(100, Math.round((collectedAmount / receivable) * 1000) / 10) : 0,
      ...delinquency({ receivable, daily, totalDays: loan.totalDays, startDay: start, today, paid: collectedAmount, active: (loan.status ?? 'ACTIVE') === 'ACTIVE' }),
      pricing: loanPricing({
        principal: Number(loan.principalAmount || 0),
        receivable,
        days: loan.totalDays,
        fees: Number(loan.processingFee || 0) + Number(loan.otherCharges || 0),
      }),
    });
  }
  return stats;
}

/** Customer-level score across all of a customer's loans (verified entries only). */
export async function loadCustomerScores(prisma: PrismaService, shopOwnerIds: number[]) {
  const scores = new Map<number, RepaymentScore>();
  if (!shopOwnerIds.length) return scores;
  const groups = await prisma.moneyTransaction.groupBy({
    by: ['shopOwnerId', 'isGap'],
    where: { type: 'RECEIVE', status: 'COMPLETED', shopOwnerId: { in: shopOwnerIds }, ...INCLUDE_IMPORTED },
    _count: { _all: true },
  });
  const byOwner = groupRows(groups, (row) => row.shopOwnerId);
  for (const id of shopOwnerIds) {
    const rows = byOwner.get(id) || [];
    const paid = rows.filter((row) => !row.isGap).reduce((sum, row) => sum + row._count._all, 0);
    const gap = rows.filter((row) => row.isGap).reduce((sum, row) => sum + row._count._all, 0);
    scores.set(id, repaymentScore(paid, gap));
  }
  return scores;
}
