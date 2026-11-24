/**
 * Delinquency and pricing rules shared by stats, the daily classification job and tests.
 * Schedule convention (matches maturity = start + days − 1): installment i (1-based)
 * is due on start date + (i − 1) days.
 */
export type AssetClassName = 'STANDARD' | 'SMA_0' | 'SMA_1' | 'SMA_2' | 'NPA';

const round2 = (value: number) => Math.round(value * 100) / 100;

export function classifyDpd(dpd: number): AssetClassName {
  if (dpd <= 0) return 'STANDARD';
  if (dpd <= 30) return 'SMA_0';
  if (dpd <= 60) return 'SMA_1';
  if (dpd <= 90) return 'SMA_2';
  return 'NPA';
}

/**
 * @param startDay  day number of the start date (days since epoch)
 * @param today     day number of today
 * @param paid      verified collections incl. late fees (same basis as remaining balance)
 */
export function delinquency(params: { receivable: number; daily: number; totalDays: number; startDay: number; today: number; paid: number; active: boolean }) {
  const { receivable, daily, totalDays, startDay, today, paid, active } = params;
  if (!active || daily <= 0 || totalDays <= 0) return { dpd: 0, overdueAmount: 0, assetClass: 'STANDARD' as AssetClassName };
  // Installments that fell due before today.
  const dueBeforeToday = Math.max(0, Math.min(totalDays, today - startDay));
  const expected = dueBeforeToday >= totalDays ? receivable : Math.min(receivable, dueBeforeToday * daily);
  const overdueAmount = round2(Math.max(0, expected - paid));
  if (overdueAmount <= 0.005) return { dpd: 0, overdueAmount: 0, assetClass: 'STANDARD' as AssetClassName };
  // Oldest unpaid installment and how long ago it fell due.
  const oldestUnpaid = Math.min(totalDays, Math.floor(round2(paid / daily)) + 1);
  const dpd = Math.max(0, today - (startDay + oldestUnpaid - 1));
  return { dpd, overdueAmount, assetClass: classifyDpd(dpd) };
}

/**
 * Loan pricing for the Key Fact Statement.
 * APR solves: net disbursed = Σ installment / (1 + r)^(i − 1) for i = 1..days (daily rate r),
 * annualised as r × 365. Fees are included through the lower net disbursed amount.
 */
export function loanPricing(params: { principal: number; receivable: number; days: number; fees: number }) {
  const { principal, receivable, days, fees } = params;
  const interestAmount = round2(Math.max(0, receivable - principal));
  const flatRatePa = principal > 0 && days > 0 ? round2((interestAmount / principal) * (365 / days) * 100) : 0;
  const net = principal - fees;
  const installment = days > 0 ? receivable / days : 0;
  let apr: number | null = null;
  if (days > 1 && net > 0 && receivable > net) {
    const pv = (r: number) => { let sum = 0; for (let i = 0; i < days; i++) sum += installment / Math.pow(1 + r, i); return sum; };
    let lo = 0;
    let hi = 1;
    while (pv(hi) > net && hi < 1e6) hi *= 2;
    for (let k = 0; k < 200; k++) { const mid = (lo + hi) / 2; if (pv(mid) > net) lo = mid; else hi = mid; }
    apr = round2(((lo + hi) / 2) * 365 * 100);
  } else if (days > 0 && receivable <= net) {
    apr = 0;
  }
  const totalCost = round2(interestAmount + fees);
  return { interestAmount, fees: round2(fees), totalCost, flatRatePa, apr };
}
