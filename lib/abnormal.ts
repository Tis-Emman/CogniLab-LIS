/**
 * Reference ranges, alert (critical) values and the High / Low flags.
 *
 * One place for all of it. The values live in public.reference_ranges
 * (migration 024), where the senior MedTech records each value's SOURCE
 * (e.g. the laboratory's critical value policy or the reagent package insert):
 *   • Reference intervals are laboratory-specific (CLSI EP28-A3c).
 *   • Critical / alert values are defined by each laboratory (CLSI GP47).
 * lib/referenceRangeDefaults.json is only the starting point (and the fallback
 * before the table loads or when migration 024 is not run yet).
 *
 * Flags (the report legend):  ↑ High   ↑↑ Alert value high   ↓ Low   ↓↓ Alert value low
 */
import { useEffect, useSyncExternalStore } from 'react';
import { supabase } from './supabaseClient';
import defaults from './referenceRangeDefaults.json';

export type AbnormalStatus = 'normal' | 'low' | 'high' | 'alert-low' | 'alert-high';

export interface RangeEntry {
  unit?: string;
  min?: number;
  max?: number;
  alertLow?: number;
  alertHigh?: number;
}

export interface ReferenceRangeRow {
  test_name: string;
  unit: string | null;
  ref_min: number | null;
  ref_max: number | null;
  ref_source: string | null;
  alert_low: number | null;
  alert_high: number | null;
  alert_source: string | null;
  updated_by: string | null;
  updated_at: string | null;
}

export const DEFAULT_RANGES: Record<string, RangeEntry> = (defaults as any).ranges;

// ── Store: database rows over the built-in defaults ─────────────────────────
let fromDb: Record<string, RangeEntry> = {};
let version = 0;
let loading: Promise<void> | null = null;
let loaded = false;
const listeners = new Set<() => void>();
const notify = () => { version += 1; listeners.forEach((l) => l()); };

const num = (v: any): number | undefined => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? undefined : Number(v));

export const rowToEntry = (r: ReferenceRangeRow): RangeEntry => ({
  unit: r.unit ?? undefined,
  min: num(r.ref_min),
  max: num(r.ref_max),
  alertLow: num(r.alert_low),
  alertHigh: num(r.alert_high),
});

/** Loads the laboratory's ranges once per page load (call again with force after editing). */
export function loadReferenceRanges(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = (async () => {
    const { data, error } = await supabase.from('reference_ranges').select('*');
    if (error) {
      // Table missing (migration 024 not run): keep the built-in values
      console.warn('[reference ranges] using built-in values:', error.message);
    } else {
      fromDb = Object.fromEntries(((data as ReferenceRangeRow[]) || []).map((r) => [r.test_name, rowToEntry(r)]));
    }
    loaded = true;
    notify();
  })();
  return loading;
}

/** Re-renders the component when the laboratory's ranges arrive. */
export function useReferenceRanges(): number {
  useEffect(() => { if (!loaded) loadReferenceRanges(); }, []);
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => version,
    () => 0,
  );
}

/** The range for a test name or result line label (e.g. "Potassium (K+)", "pH (Urine)"). */
export function rangeFor(testName: string): RangeEntry | undefined {
  const key = (testName || '').trim();
  return fromDb[key] ?? DEFAULT_RANGES[key];
}

/** "135 - 145", "< 200", "> 60" (empty when there is no range). */
export function formatRange(r?: RangeEntry): string {
  if (!r) return '';
  if (r.min !== undefined && r.max !== undefined) return `${r.min} - ${r.max}`;
  if (r.max !== undefined) return `< ${r.max}`;
  if (r.min !== undefined) return `> ${r.min}`;
  return '';
}

/** Reads a printed range such as "70 - 110 mg/dL", "< 200", "> 60". */
export function parseRangeText(text?: string | null): { min?: number; max?: number } | null {
  if (!text) return null;
  const t = String(text).trim();
  const lt = t.match(/^[<≤]\s*(-?[\d.]+)/);
  if (lt) return { max: parseFloat(lt[1]) };
  const gt = t.match(/^[>≥]\s*(-?[\d.]+)/);
  if (gt) return { min: parseFloat(gt[1]) };
  const between = t.match(/(-?[\d.]+)\s*[-–]\s*(-?[\d.]+)/);
  if (between) return { min: parseFloat(between[1]), max: parseFloat(between[2]) };
  return null;
}

/**
 * Classifies a numeric result.
 * Alert values come from the laboratory's list for that test.
 * High / low follow the reference range printed with the result when there is
 * one (so the arrow always agrees with the range the reader sees), otherwise
 * the laboratory's current range.
 */
export function classifyResult(value: string | number | null | undefined, testName: string, printedRange?: string | null): AbnormalStatus {
  if (value === null || value === undefined || !testName) return 'normal';
  const v = parseFloat(String(value));
  if (isNaN(v)) return 'normal';
  const r = rangeFor(testName);
  if (r?.alertLow !== undefined && v < r.alertLow) return 'alert-low';
  if (r?.alertHigh !== undefined && v > r.alertHigh) return 'alert-high';
  const shown = parseRangeText(printedRange);
  const min = shown ? shown.min : r?.min;
  const max = shown ? shown.max : r?.max;
  if (min !== undefined && v < min) return 'low';
  if (max !== undefined && v > max) return 'high';
  return 'normal';
}

export const ABNORMAL_ARROW: Record<AbnormalStatus, string> = {
  normal: '', high: '↑', 'alert-high': '↑↑', low: '↓', 'alert-low': '↓↓',
};
export const ABNORMAL_LABEL: Record<AbnormalStatus, string> = {
  normal: 'Normal', high: 'High', 'alert-high': 'Alert value high', low: 'Low', 'alert-low': 'Alert value low',
};
export const isAlert = (s: AbnormalStatus) => s === 'alert-high' || s === 'alert-low';

/**
 * For a NEW single-value result: if the laboratory changed the range for this
 * test, save the result with the current range text (old results keep theirs).
 */
export function withCurrentRange<T extends { test_name?: string; result_value?: string; reference_range?: string; unit?: string }>(payload: T): T {
  if (!payload?.test_name || String(payload.result_value ?? '').includes('\n')) return payload;
  const db = fromDb[payload.test_name.trim()];
  if (!db || (db.min === undefined && db.max === undefined)) return payload;
  const shown = parseRangeText(payload.reference_range);
  if (shown && shown.min === db.min && shown.max === db.max) return payload;
  const unit = db.unit || payload.unit || '';
  return { ...payload, reference_range: `${formatRange(db)}${unit ? ` ${unit}` : ''}` };
}

const SEVERITY: Record<AbnormalStatus, number> = { normal: 0, low: 1, high: 1, 'alert-low': 2, 'alert-high': 2 };

/** The most severe flag of a stored result (checks every line of a multi-line result such as CBC). */
export function resultStatus(result: { test_name: string; result_value: string; reference_range?: string | null }): AbnormalStatus {
  const val = String(result.result_value || '');
  if (!val.includes('\n')) return classifyResult(val, result.test_name, result.reference_range);
  let worst: AbnormalStatus = 'normal';
  for (const line of val.split('\n')) {
    const i = line.indexOf(':');
    if (i === -1) continue;
    const s = classifyResult(line.slice(i + 1).trim(), line.slice(0, i).trim());
    if (SEVERITY[s] > SEVERITY[worst]) worst = s;
  }
  return worst;
}

/** All results lines that are at an alert value ("K+ 7.0 ↑↑"), for one stored result. */
export function alertLines(result: { test_name: string; result_value: string; reference_range?: string | null }): string[] {
  const out: string[] = [];
  const val = String(result.result_value || '');
  if (val.includes('\n')) {
    for (const line of val.split('\n')) {
      const i = line.indexOf(':');
      if (i === -1) continue;
      const label = line.slice(0, i).trim();
      const v = line.slice(i + 1).trim();
      const s = classifyResult(v, label);
      if (isAlert(s)) out.push(`${label} ${v} ${ABNORMAL_ARROW[s]}`);
    }
  } else {
    const s = classifyResult(val, result.test_name, result.reference_range);
    if (isAlert(s)) out.push(`${result.test_name} ${val} ${ABNORMAL_ARROW[s]}`);
  }
  return out;
}
