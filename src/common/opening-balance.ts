import { addDaysToKey } from './business-date';

/**
 * Splits an existing loan's history (collected so far + gap days) into day-wise entries.
 * Shared by preview and save so the preview is exactly what gets stored.
 * Day 1 = start date (same convention as maturity = start + days − 1).
 */
export type OpeningBalanceInput = {
  startDate: string; // YYYY-MM-DD, before today
  today: string; // YYYY-MM-DD
  principal: number;
  totalReceivable: number;
  totalDays: number;
  dailyInstallment: number;
  collectedAmount: number;
  gapDays: number;
};

export type OpeningBalancePlan = {
  errors: string[];
  elapsedDays: number; // days from start date up to yesterday
  paidEntries: Array<{ date: string; day: number; amount: number }>;
  gapEntries: Array<{ date: string; day: number }>;
  fullInstallments: number;
  partialAmount: number;
  notRecordedDays: number;
  remainingBalance: number;
  maturityDate: string;
};

const round2 = (value: number) => Math.round(value * 100) / 100;
const dayNumber = (key: string) => {
  const [y, m, d] = key.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

export function planOpeningBalance(input: OpeningBalanceInput): OpeningBalancePlan {
  const errors: string[] = [];
  const { startDate, today, principal, totalReceivable, totalDays, dailyInstallment, collectedAmount, gapDays } = input;
  const elapsedDays = Math.max(0, dayNumber(today) - dayNumber(startDate));
  if (!(startDate < today)) errors.push('Start date must be before today. For a loan that starts today, use Disburse loan.');
  if (!Number.isInteger(totalDays) || totalDays < 1 || totalDays > 365) errors.push('Loan duration must be 1 to 365 days.');
  if (!(principal > 0)) errors.push('Loan amount must be greater than zero.');
  if (totalReceivable < principal) errors.push('Total repayable cannot be less than the loan amount.');
  if (!(dailyInstallment > 0)) errors.push('Daily installment must be greater than zero.');
  if (collectedAmount < 0) errors.push('Collected amount cannot be negative.');
  if (collectedAmount >= totalReceivable - 0.005) errors.push('Collected amount covers the whole loan. A fully paid loan does not need to be added.');
  if (!Number.isInteger(gapDays) || gapDays < 0) errors.push('Gap days must be a whole number (0 or more).');

  const daily = dailyInstallment > 0 ? dailyInstallment : 1;
  const fullInstallments = Math.floor((collectedAmount + 0.005) / daily);
  const partialAmount = round2(collectedAmount - fullInstallments * daily);
  const paidCount = fullInstallments + (partialAmount > 0.005 ? 1 : 0);
  const recorded = paidCount + Math.max(0, gapDays);
  if (!errors.length && recorded > elapsedDays) {
    errors.push(`${paidCount} paid day${paidCount === 1 ? '' : 's'} + ${gapDays} gap day${gapDays === 1 ? '' : 's'} = ${recorded} days, but only ${elapsedDays} day${elapsedDays === 1 ? ' has' : 's have'} passed since the start date (today is not included).`);
  }

  // Spread gap days evenly across the recorded days.
  const gapSlots = new Set<number>();
  for (let k = 0; k < gapDays && recorded > 0; k++) gapSlots.add(Math.min(recorded - 1, Math.floor(((k + 0.5) * recorded) / gapDays)));
  // Guard against rounding collisions: fill the next free slots.
  for (let i = 0; gapSlots.size < Math.min(gapDays, recorded) && i < recorded; i++) gapSlots.add(i);

  const paidEntries: OpeningBalancePlan['paidEntries'] = [];
  const gapEntries: OpeningBalancePlan['gapEntries'] = [];
  let paidLeft = paidCount;
  for (let i = 0; i < recorded; i++) {
    const date = addDaysToKey(startDate, i);
    if (gapSlots.has(i)) {
      gapEntries.push({ date, day: i + 1 });
    } else {
      paidLeft -= 1;
      const isPartial = paidLeft === 0 && partialAmount > 0.005;
      paidEntries.push({ date, day: i + 1, amount: isPartial ? partialAmount : round2(daily) });
    }
  }
  return {
    errors,
    elapsedDays,
    paidEntries,
    gapEntries,
    fullInstallments,
    partialAmount: partialAmount > 0.005 ? partialAmount : 0,
    notRecordedDays: Math.max(0, Math.min(elapsedDays, totalDays) - recorded),
    remainingBalance: round2(Math.max(0, totalReceivable - collectedAmount)),
    maturityDate: addDaysToKey(startDate, Math.max(0, totalDays - 1)),
  };
}
