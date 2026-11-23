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
