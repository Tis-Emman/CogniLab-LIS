/**
 * Sorting for the record lists (Patients, Test Request, Billing, Specimen
 * Tracking, Test Results). Each page passes how to read a row's name and date.
 */
import { useEffect, useState } from 'react';

export type SortKey = 'recent' | 'oldest' | 'az' | 'za';

export const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'recent', label: 'Most recent' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'az', label: 'Name A–Z' },
  { value: 'za', label: 'Name Z–A' },
];

const time = (v: unknown): number => {
  if (!v) return 0;
  const t = new Date(String(v)).getTime();
  return Number.isNaN(t) ? 0 : t;
};

/** Returns a sorted copy. Ties keep the newest first, so the order never jumps around. */
export function sortRecords<T>(
  rows: T[],
  key: SortKey,
  nameOf: (row: T) => string | null | undefined,
  dateOf: (row: T) => string | null | undefined,
): T[] {
  const byDate = (a: T, b: T) => time(dateOf(b)) - time(dateOf(a));
  const byName = (a: T, b: T) =>
    (nameOf(a) || '').trim().localeCompare((nameOf(b) || '').trim(), 'en', { sensitivity: 'base' });
  const copy = [...rows];
  switch (key) {
    case 'oldest': return copy.sort((a, b) => -byDate(a, b));
    case 'az':     return copy.sort((a, b) => byName(a, b) || byDate(a, b));
    case 'za':     return copy.sort((a, b) => -byName(a, b) || byDate(a, b));
    default:       return copy.sort(byDate);
  }
}

/** The chosen sort for one page, remembered in this browser (falls back to "Most recent"). */
export function useSortPreference(page: string): [SortKey, (k: SortKey) => void] {
  const storageKey = `cognilab.sort.${page}`;
  const [sort, setSort] = useState<SortKey>('recent');
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(storageKey) as SortKey | null;
      if (saved && SORT_OPTIONS.some((o) => o.value === saved)) setSort(saved);
    } catch { /* storage unavailable: keep the default */ }
  }, [storageKey]);
  const choose = (k: SortKey) => {
    setSort(k);
    try { window.localStorage.setItem(storageKey, k); } catch { /* ignore */ }
  };
  return [sort, choose];
}
