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
