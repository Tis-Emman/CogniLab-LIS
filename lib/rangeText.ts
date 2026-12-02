/**
 * The reference range text and unit of a test, from the built-in list
 * (lib/mockData TEST_REFERENCE_RANGES, which follows the LIS-Data reference list).
 * Used when a result was saved without a range (e.g. FBS encoded straight from
 * the test request), so the report still shows the range and the ↑ / ↓ flag.
 */
import { TEST_REFERENCE_RANGES } from './mockData';

export function defaultRange(section?: string | null, testName?: string | null): { range: string; unit: string } | null {
  if (!testName) return null;
  const name = testName.trim();
  const bySection = section ? TEST_REFERENCE_RANGES[section.trim().toUpperCase()] : undefined;
  const r = bySection?.[name]
    ?? Object.values(TEST_REFERENCE_RANGES).map((s) => s[name]).find(Boolean);
  if (!r) return null;
  const range =
    r.min !== undefined && r.max !== undefined ? `${r.min} - ${r.max}`
    : r.max !== undefined ? `< ${r.max}`
    : r.min !== undefined ? `> ${r.min}`
    : '';
  if (!range) return null; // text-only descriptions (dropdown tests, panels) are not ranges
  return { range: r.unit ? `${range} ${r.unit}` : range, unit: r.unit || '' };
}

/** A result row with its range and unit filled in when they were saved blank (single-value results only). */
export function withRange<T extends { section?: string | null; test_name?: string | null; result_value?: string | null; reference_range?: string | null; unit?: string | null }>(r: T): T {
  if (!r || String(r.result_value ?? '').includes('\n')) return r;
  if (r.reference_range?.trim() && r.unit?.trim()) return r;
  const d = defaultRange(r.section, r.test_name);
  if (!d) return r;
  return { ...r, reference_range: r.reference_range?.trim() || d.range, unit: r.unit?.trim() || d.unit };
}
