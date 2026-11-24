import { BadRequestException } from '@nestjs/common';

/**
 * Business (calendar) dates.
 *
 * Two storage conventions exist in this database:
 *  - date-only inputs such as entryDate / expenseDate ("2026-11-23") are stored at UTC midnight;
 *  - day-close dates are built with setHours(0,0,0,0) and stored at server-local midnight.
 * Comparing them with toISOString() breaks in any non-UTC timezone (in India the close
 * date reads as the previous day), so always compare through businessDateKey().
 */
const pad = (value: number) => String(value).padStart(2, '0');

export const localDateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const isUtcMidnight = (date: Date) =>
  date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;

export const businessDateKey = (date: Date) => (isUtcMidnight(date) ? date.toISOString().slice(0, 10) : localDateKey(date));

/** Today's business date on the server (local calendar day, not UTC). */
export const todayKey = () => localDateKey(new Date());

/** Business date key for a date input ("YYYY-MM-DD" or ISO string / Date). */
export const inputDateKey = (input: string | Date) =>
  typeof input === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input) ? input.slice(0, 10) : businessDateKey(new Date(input));

/** Money records may not be dated after today (no pre-dated collections, loans, expenses or closes). */
export const assertNotFutureDate = (input: string | Date | undefined | null, label = 'Date') => {
  if (!input) return;
  if (inputDateKey(input) > todayKey()) {
    throw new BadRequestException(`${label} cannot be in the future.`);
  }
};

/**
 * Start of the business day for a "YYYY-MM-DD" filter value (server-local midnight).
 * Works for both storage conventions: UTC-midnight dates (entries) and local-midnight
 * dates (day closes, handovers), while still excluding the previous day.
 */
export const startOfBusinessDay = (input: string | Date) => {
  const date = new Date(input);
  date.setHours(0, 0, 0, 0);
  return date;
};

/** Adds whole days to a "YYYY-MM-DD" key. */
export const addDaysToKey = (key: string, days: number) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** Late charge may be added only this many days after the loan end (maturity) date. */
export const LATE_CHARGE_GRACE_DAYS = 8;
