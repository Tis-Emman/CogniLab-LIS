'use client';

/**
 * Reference Ranges: the laboratory's normal ranges and alert (critical) values,
 * each with its SOURCE. Reference intervals are laboratory-specific (CLSI EP28-A3c)
 * and critical values are defined by each laboratory (CLSI GP47), so the senior
 * MedTech maintains them here instead of them being hard-coded.
 */

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, CheckCircle2, Pencil, Save, Search, X, XCircle } from 'lucide-react';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/lib/authContext';
import { isSeniorMedtech } from '@/lib/roles';
import { logActivity } from '@/lib/database';
import { ReferenceRangeRow, formatRange, loadReferenceRanges, rowToEntry } from '@/lib/abnormal';

type Draft = { unit: string; ref_min: string; ref_max: string; ref_source: string; alert_low: string; alert_high: string; alert_source: string };

const toText = (v: number | null) => (v === null || v === undefined ? '' : String(v));
const toNum = (v: string): number | null | 'bad' => {
  const t = v.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : 'bad';
};

export default function ReferenceRangesPage() {
  const { user } = useAuth();
  const canEdit = isSeniorMedtech(user);
  const [rows, setRows] = useState<ReferenceRangeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [search, setSearch] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    const { data, error } = await supabase.from('reference_ranges').select('*').order('test_name');
    setMissingTable(!!error);
    setRows((data as ReferenceRangeRow[]) || []);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const hasRange = (r: ReferenceRangeRow) => r.ref_min !== null || r.ref_max !== null;
  const hasAlert = (r: ReferenceRangeRow) => r.alert_low !== null || r.alert_high !== null;
  const needsSource = (r: ReferenceRangeRow) =>
    (hasRange(r) && !r.ref_source?.trim()) || (hasAlert(r) && !r.alert_source?.trim());

  const missingCount = rows.filter(needsSource).length;
  const visible = useMemo(
    () => rows.filter((r) =>
      (!onlyMissing || needsSource(r)) &&
      (!search || r.test_name.toLowerCase().includes(search.trim().toLowerCase()))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, onlyMissing, search],
  );

  const startEdit = (r: ReferenceRangeRow) => {
    setNotice(null);
    setEditing(r.test_name);
    setDraft({
      unit: r.unit ?? '', ref_min: toText(r.ref_min), ref_max: toText(r.ref_max), ref_source: r.ref_source ?? '',
      alert_low: toText(r.alert_low), alert_high: toText(r.alert_high), alert_source: r.alert_source ?? '',
    });
  };

  const save = async (r: ReferenceRangeRow) => {
    if (!draft) return;
    const min = toNum(draft.ref_min), max = toNum(draft.ref_max), lo = toNum(draft.alert_low), hi = toNum(draft.alert_high);
    const problem =
      [min, max, lo, hi].includes('bad') ? 'Values must be numbers.'
      : min !== null && max !== null && (min as number) > (max as number) ? 'The normal low must not be above the normal high.'
      : lo !== null && min !== null && (lo as number) > (min as number) ? 'The alert low must be at or below the normal low.'
      : hi !== null && max !== null && (hi as number) < (max as number) ? 'The alert high must be at or above the normal high.'
      : (min !== null || max !== null) && !draft.ref_source.trim() ? 'Enter the source of the normal range (e.g. reagent package insert, lab policy).'
      : (lo !== null || hi !== null) && !draft.alert_source.trim() ? 'Enter the source of the alert values (e.g. the lab\'s critical value policy approved by the pathologist).'
      : null;
    if (problem) { setNotice({ ok: false, text: problem }); return; }

    const next = {
      unit: draft.unit.trim() || null,
      ref_min: min as number | null, ref_max: max as number | null, ref_source: draft.ref_source.trim() || null,
      alert_low: lo as number | null, alert_high: hi as number | null, alert_source: draft.alert_source.trim() || null,
      updated_by: user?.full_name || null, updated_at: new Date().toISOString(),
    };
    setSaving(true);
    const { error } = await supabase.from('reference_ranges').update(next).eq('test_name', r.test_name);
    setSaving(false);
    if (error) { setNotice({ ok: false, text: error.message }); return; }

    const before = `${formatRange(rowToEntry(r)) || '—'} (alert ${r.alert_low ?? '—'}/${r.alert_high ?? '—'})`;
    const after = `${formatRange(rowToEntry({ ...r, ...next } as ReferenceRangeRow)) || '—'} (alert ${next.alert_low ?? '—'}/${next.alert_high ?? '—'})`;
    await logActivity({
      user_id: user?.id,
      user_name: user?.full_name || 'Unknown User',
      encryption_key: user?.encryption_key || '',
      action: 'edit',
      resource: r.test_name,
      resource_type: 'Reference Range',
      description: `Updated ${r.test_name}: ${before} → ${after}. Range source: ${next.ref_source ?? '—'}. Alert source: ${next.alert_source ?? '—'}`,
    }).catch(() => {});
    setEditing(null);
    setDraft(null);
    setNotice({ ok: true, text: `${r.test_name} saved. New results and flags use it right away.` });
    await load();
    loadReferenceRanges(true);
  };

  const input = (key: keyof Draft, placeholder: string, wide = false) => (
    <input
      value={draft?.[key] ?? ''}
      onChange={(e) => setDraft((d) => (d ? { ...d, [key]: e.target.value } : d))}
      placeholder={placeholder}
      className={`${wide ? 'w-full' : 'w-20'} px-2 py-1 border border-gray-300 rounded text-sm text-gray-800 bg-white focus:ring-2 focus:ring-[#3B6255] outline-none`}
    />
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-gray-800">Reference Ranges</h1>
        <p className="text-gray-600 text-sm mt-1">The laboratory&apos;s normal ranges and alert (critical) values, and where each one comes from.</p>
      </div>

      <div className="rounded-xl border border-[#CBDED3] bg-[#F0F4F1] px-5 py-4 text-sm text-gray-700 flex gap-3">
        <BookOpen className="w-5 h-5 text-[#3B6255] flex-shrink-0 mt-0.5" />
        <div className="space-y-1">
          <p><b>Normal range (↑ / ↓):</b> reference intervals are laboratory-specific (CLSI EP28-A3c). Use the range verified for this laboratory, e.g. from the reagent / analyzer package insert.</p>
          <p><b>Alert value (↑↑ / ↓↓):</b> each laboratory defines its own critical values (CLSI GP47), approved by the pathologist. These values trigger the physician-notification warning in Quality Checking.</p>
          <p className="text-xs text-gray-500">Changes apply to new results and to the flags; results already encoded keep the range printed with them.</p>
        </div>
      </div>

      {missingTable && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4" /> Run database migration 024 in Supabase to manage ranges here. Until then the built-in values are used.
        </div>
      )}
      {!canEdit && !missingTable && (
        <p className="text-sm text-gray-500">View only. A senior MedTech maintains these values.</p>
      )}
      {notice && (
        <div className={`rounded-lg px-4 py-3 text-sm flex items-start justify-between gap-3 ${notice.ok ? 'bg-green-50 border border-green-200 text-green-800' : 'bg-red-50 border border-red-200 text-red-700'}`}>
          <span className="inline-flex items-start gap-2">{notice.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5" /> : <XCircle className="w-4 h-4 mt-0.5" />}{notice.text}</span>
          <button onClick={() => setNotice(null)} aria-label="Dismiss"><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="bg-white rounded-lg shadow-md overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 px-6 py-4 border-b border-gray-100">
          <div className="relative flex-1 min-w-56">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search test…"
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-gray-800 bg-white focus:ring-2 focus:ring-[#3B6255] outline-none" />
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} className="accent-[#3B6255]" />
            Only values without a source
          </label>
          {!missingTable && (
            <span className={`text-xs font-semibold px-3 py-1 rounded-full ${missingCount ? 'bg-amber-100 text-amber-800' : 'bg-green-100 text-green-800'}`}>
              {missingCount ? `${missingCount} of ${rows.length} need a source` : 'All values have a source'}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs uppercase tracking-wide">
              <tr>
                <th className="text-left px-4 py-3">Test</th>
                <th className="text-left px-4 py-3">Unit</th>
                <th className="text-left px-4 py-3">Normal range</th>
                <th className="text-left px-4 py-3">Range source</th>
                <th className="text-left px-4 py-3">Alert low / high</th>
                <th className="text-left px-4 py-3">Alert source</th>
                <th className="text-left px-4 py-3">Updated</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const isEditing = editing === r.test_name;
                const missing = <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700"><AlertTriangle className="w-3.5 h-3.5" /> Source needed</span>;
                return (
                  <tr key={r.test_name} className={`border-t border-gray-100 align-top ${isEditing ? 'bg-[#F0F4F1]' : ''}`}>
                    <td className="px-4 py-3 font-medium text-gray-800">{r.test_name}</td>
                    {isEditing ? (
                      <>
                        <td className="px-4 py-3">{input('unit', 'unit')}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{input('ref_min', 'low')} – {input('ref_max', 'high')}</td>
                        <td className="px-4 py-3 min-w-56">{input('ref_source', 'e.g. Reagent insert, <analyzer>', true)}</td>
                        <td className="px-4 py-3 whitespace-nowrap">{input('alert_low', 'low')} / {input('alert_high', 'high')}</td>
                        <td className="px-4 py-3 min-w-56">{input('alert_source', 'e.g. Critical value policy, approved by Dr. …', true)}</td>
                        <td className="px-4 py-3" />
                        <td className="px-4 py-3 whitespace-nowrap">
                          <button disabled={saving} onClick={() => save(r)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#3B6255] text-white text-xs font-semibold disabled:opacity-60"><Save className="w-3.5 h-3.5" /> Save</button>
                          <button onClick={() => { setEditing(null); setDraft(null); }} className="ml-1 px-2 py-1.5 text-xs text-gray-600 hover:bg-gray-100 rounded-lg">Cancel</button>
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="px-4 py-3 text-gray-600">{r.unit}</td>
                        <td className="px-4 py-3 text-gray-800 tabular-nums">{formatRange(rowToEntry(r)) || <span className="text-gray-400">—</span>}</td>
                        <td className="px-4 py-3 text-gray-600">{hasRange(r) ? (r.ref_source?.trim() || missing) : <span className="text-gray-400">—</span>}</td>
                        <td className="px-4 py-3 text-gray-800 tabular-nums">
                          {hasAlert(r) ? <>{r.alert_low ?? '—'} / {r.alert_high ?? '—'}</> : <span className="text-gray-400">—</span>}
                        </td>
                        <td className="px-4 py-3 text-gray-600">{hasAlert(r) ? (r.alert_source?.trim() || missing) : <span className="text-gray-400">—</span>}</td>
                        <td className="px-4 py-3 text-xs text-gray-500">
                          {r.updated_by ? <>{r.updated_by}<br />{r.updated_at ? new Date(r.updated_at).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : ''}</> : 'Built-in value'}
                        </td>
                        <td className="px-4 py-3">
                          {canEdit && !missingTable && (
                            <button onClick={() => startEdit(r)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold text-[#3B6255] hover:bg-[#F0F4F1]">
                              <Pencil className="w-3.5 h-3.5" /> Edit
                            </button>
                          )}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {loading ? <p className="text-center text-gray-500 py-8">Loading…</p>
            : visible.length === 0 ? <p className="text-center text-gray-500 py-8">{missingTable ? 'Migration 024 not run yet.' : 'No tests match.'}</p> : null}
        </div>
      </div>
    </div>
  );
}
