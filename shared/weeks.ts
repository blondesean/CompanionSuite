// Calendar math on plain 'YYYY-MM-DD' strings. All arithmetic is done in UTC
// so daylight-saving changes never shift a date.
//
// Every week is stored under the date of its Monday (the "week key"), so saved
// chores and meal plans never move. The household picks which weekday a week
// starts on, and the week keyed by Monday M runs for 7 days from the chosen
// weekday nearest M. With Saturday, week 2026-12-07 runs Sat Dec 5 – Fri Dec 11.

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** First day of the week as a JS weekday: 0 = Sunday … 6 = Saturday. */
export type WeekStartDay = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export const DEFAULT_WEEK_START: WeekStartDay = 1;
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export function isWeekStartDay(value: unknown): value is WeekStartDay {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 6;
}

function toUtcMs(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isISODate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = toUtcMs(value);
  return !Number.isNaN(ms) && fromUtcMs(ms) === value;
}

/** The calendar date in the device's local time zone. */
export function localDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(date: string, days: number): string {
  return fromUtcMs(toUtcMs(date) + days * DAY_MS);
}

/** Monday of the calendar week (Mon–Sun) containing `date`. */
export function weekStart(date: string): string {
  const ms = toUtcMs(date);
  const daysSinceMonday = (new Date(ms).getUTCDay() + 6) % 7;
  return fromUtcMs(ms - daysSinceMonday * DAY_MS);
}

/** True for a valid week key (a Monday). */
export function isWeekStart(value: unknown): value is string {
  return isISODate(value) && weekStart(value) === value;
}

/** Days from a week's Monday key to its first day: −3 (Friday) … +3 (Thursday). */
export function weekOffset(startDay: WeekStartDay): number {
  return ((startDay + 2) % 7) - 3;
}

/** Key of the week that `date` falls in, when weeks start on `startDay`. */
export function weekOf(date: string, startDay: WeekStartDay = DEFAULT_WEEK_START): string {
  return weekStart(addDays(date, -weekOffset(startDay)));
}

/** The date a week actually begins on, e.g. the Saturday before its Monday key. */
export function weekFirstDay(week: string, startDay: WeekStartDay = DEFAULT_WEEK_START): string {
  return addDays(week, weekOffset(startDay));
}

export function currentWeek(now: Date = new Date(), startDay: WeekStartDay = DEFAULT_WEEK_START): string {
  return weekOf(localDate(now), startDay);
}

export function addWeeks(week: string, weeks: number): string {
  return addDays(week, weeks * 7);
}

/** Whole weeks from week `a` to week `b` (negative if b is earlier). */
export function weeksBetween(a: string, b: string): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / (7 * DAY_MS));
}

export function formatDay(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

/** "Nov 3 – 9" or "Oct 27 – Nov 2", starting on the household's first weekday. */
export function formatWeekRange(week: string, startDay: WeekStartDay = DEFAULT_WEEK_START): string {
  const start = weekFirstDay(week, startDay);
  const end = addDays(start, 6);
  const [, sm, sd] = start.split('-').map(Number);
  const [, em, ed] = end.split('-').map(Number);
  return sm === em ? `${MONTHS[sm - 1]} ${sd} – ${ed}` : `${MONTHS[sm - 1]} ${sd} – ${MONTHS[em - 1]} ${ed}`;
}
