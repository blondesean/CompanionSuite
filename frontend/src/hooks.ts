import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import type { HouseholdSettings } from '../../shared/types';
import {
  currentWeek,
  DEFAULT_WEEK_START,
  formatWeekRange,
  isWeekStart,
  isWeekStartDay,
  weekFirstDay,
  weekOf,
  type WeekStartDay,
} from '../../shared/weeks';
import { api } from './api';

// The week start day decides which week is "this week", so the device keeps a
// copy and the app opens on the right week before the server has answered.
const SETTINGS_CACHE_KEY = 'companion.settings';

function readCachedSettings(): HouseholdSettings | undefined {
  try {
    const parsed = JSON.parse(localStorage.getItem(SETTINGS_CACHE_KEY) ?? 'null');
    return parsed && isWeekStartDay(parsed.weekStartDay) ? { weekStartDay: parsed.weekStartDay } : undefined;
  } catch {
    return undefined;
  }
}

export function rememberSettings(settings: HouseholdSettings): void {
  try {
    localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be unavailable (private browsing); the server copy still works.
  }
}

/** Household settings shared by both people. */
export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const settings = await api.settings();
      rememberSettings(settings);
      return settings;
    },
    initialData: readCachedSettings,
    initialDataUpdatedAt: 0, // the device copy is a head start; always check the server
    staleTime: 60_000,
  });
}

/** Week helpers that follow the household's chosen first day of the week. */
export function useWeeks() {
  const startDay: WeekStartDay = useSettings().data?.weekStartDay ?? DEFAULT_WEEK_START;
  return {
    startDay,
    /** Key of the week we're in today. */
    current: currentWeek(new Date(), startDay),
    /** Key of the week a date falls in. */
    of: (date: string) => weekOf(date, startDay),
    /** The date a week begins on. */
    firstDay: (week: string) => weekFirstDay(week, startDay),
    /** "Dec 5 – 11". */
    range: (week: string) => formatWeekRange(week, startDay),
  };
}

/** Week shown on a module page, kept in the URL (?week=) so Back works. */
export function useWeekParam(): [string, (week: string) => void] {
  const [params, setParams] = useSearchParams();
  const { current } = useWeeks();
  const raw = params.get('week');
  const week = isWeekStart(raw) ? raw : current;
  return [week, (next) => setParams(next === current ? {} : { week: next }, { replace: true })];
}

/** The household's core meals and their components. */
export function useMealLayout() {
  return useQuery({ queryKey: ['mealLayout'], queryFn: api.mealLayout, staleTime: 60_000 });
}
