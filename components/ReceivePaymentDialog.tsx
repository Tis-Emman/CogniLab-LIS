'use client';

import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';
import { CheckCircle, Printer, Receipt as ReceiptIcon, Search, X, XCircle } from 'lucide-react';
import { DISCOUNT_LABEL, DiscountType, ageOn, checkDiscountId, discountFor } from '@/lib/receipts';

export interface PayableBill {
  id: string;
  patient_id?: string | null;
  patient_name?: string;
  test_name?: string;
  section?: string;
  amount: number;
  status: string;
  test_request_id?: string | null;
  date_created?: string;
  created_at?: string;
}

/** The patient a bill belongs to (by id when linked, else by name). */
export const patientKeyOf = (b: { patient_id?: string | null; patient_name?: string }) =>
  b.patient_id ? `id:${b.patient_id}` : `name:${(b.patient_name || '').trim().toLowerCase()}`;

const peso = (n: number) =>
  `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface PaymentInput {
  billingIds: string[];
  orNumber: string;
  discountType: DiscountType;
  discountIdNo: string;
  discountIssuedBy: string;
  amountReceived: number;
}

export interface PaymentDone {
  orNumber: string;
  total: number;
  change: number;
  receiptId?: string;
}

/**
 * Receive Payment: one receipt (one OR no.) for any of the patient's unpaid
 * tests, across one or more test requests, with the Senior Citizen / PWD discount.
 */
export default function ReceivePaymentDialog({
  bills,
  initialPatientKey,
  initialRequestId,
  busy,
  error,
  done,
  discountsAvailable,
  onSubmit,
  onPrint,
  onClose,
}: {
  bills: PayableBill[];
  initialPatientKey?: string | null;
  initialRequestId?: string | null;
  busy: boolean;
  error: string | null;
  done: PaymentDone | null;
  /** False until migration 023 is run (then only full-price payments work). */
  discountsAvailable: boolean;
  onSubmit: (input: PaymentInput) => void;
  onPrint: (receiptId: string) => void;
  onClose: () => void;
}) {
  const unpaid = useMemo(() => bills.filter((b) => b.status !== 'paid'), [bills]);
  const [patientKey, setPatientKey] = useState<string | null>(initialPatientKey ?? null);
  const [search, setSearch] = useState('');
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [discount, setDiscount] = useState<DiscountType>('none');
  const [idNo, setIdNo] = useState('');
  const [issuedBy, setIssuedBy] = useState('');
  // Birthdate of the chosen patient, for the Senior Citizen age check (undefined = not loaded)
  const [birthdate, setBirthdate] = useState<string | null | undefined>(undefined);
  const [orNumber, setOrNumber] = useState('');
  const [received, setReceived] = useState('');

  // Patients with something to pay
  const patients = useMemo(() => {
    const m = new Map<string, { key: string; name: string; count: number; total: number }>();
    for (const b of unpaid) {
      const key = patientKeyOf(b);
      const cur = m.get(key) ?? { key, name: b.patient_name || '', count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(b.amount) || 0;
      m.set(key, cur);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [unpaid]);

  // The chosen patient's unpaid bills, grouped by test request (newest first)
  const groups = useMemo(() => {
    if (!patientKey) return [];
    const mine = unpaid.filter((b) => patientKeyOf(b) === patientKey);
    const m = new Map<string, PayableBill[]>();
    for (const b of mine) {
      const k = b.test_request_id ? String(b.test_request_id) : 'none';
      m.set(k, [...(m.get(k) ?? []), b]);
    }
    const when = (rows: PayableBill[]) => Math.max(...rows.map((r) => new Date(r.created_at || r.date_created || 0).getTime()));
    return [...m.entries()]
      .map(([key, rows]) => ({ key, rows, time: when(rows) }))
      .sort((a, b) => b.time - a.time);
  }, [unpaid, patientKey]);

  // Tick the request the cashier came from (else the newest one) when the patient changes
  useEffect(() => {
    if (!patientKey || groups.length === 0) { setTicked(new Set()); return; }
    const start = groups.find((g) => initialRequestId && g.key === String(initialRequestId)) ?? groups[0];
    setTicked(new Set(start.rows.map((r) => String(r.id))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientKey]);

  useEffect(() => {
    setBirthdate(undefined);
    if (!patientKey?.startsWith('id:')) { setBirthdate(null); return; }
    let live = true;
    supabase.from('patients').select('birthdate').eq('id', patientKey.slice(3)).maybeSingle()
      .then(({ data }) => { if (live) setBirthdate((data as any)?.birthdate ?? null); }, () => { if (live) setBirthdate(null); });
    return () => { live = false; };
  }, [patientKey]);

  const idCheck = checkDiscountId(discount, idNo);
  const age = birthdate ? ageOn(birthdate) : null;
  const tooYoung = discount === 'senior' && age !== null && age < 60;

  const chosen = groups.flatMap((g) => g.rows).filter((b) => ticked.has(String(b.id)));
  const subtotal = chosen.reduce((s, b) => s + (Number(b.amount) || 0), 0);
  const discountAmount = discountFor(chosen.map((b) => Number(b.amount) || 0), discount);
  const total = Math.round((subtotal - discountAmount) * 100) / 100;
  const receivedNum = received.trim() === '' ? total : Number(received);
  const change = Math.round((receivedNum - total) * 100) / 100;

  const problem =
    chosen.length === 0 ? 'Tick at least one test to pay.'
    : !orNumber.trim() ? 'Enter the Official Receipt (OR) number.'
    : tooYoung ? `The Senior Citizen discount is for patients 60 or older. This patient is ${age}.`
    : discount !== 'none' && idCheck.error ? idCheck.error
    : discount === 'senior' && issuedBy.trim().length < 2 ? 'Enter the city/municipality that issued the Senior Citizen ID.'
    : Number.isNaN(receivedNum) || receivedNum < total ? 'Cash received is less than the total.'
    : null;

  const toggle = (id: string) =>
    setTicked((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleGroup = (rows: PayableBill[]) =>
    setTicked((prev) => {
      const n = new Set(prev);
      const all = rows.every((r) => n.has(String(r.id)));
      rows.forEach((r) => (all ? n.delete(String(r.id)) : n.add(String(r.id))));
      return n;
    });

  const patientName = patients.find((p) => p.key === patientKey)?.name
    ?? unpaid.find((b) => patientKeyOf(b) === patientKey)?.patient_name ?? '';

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4" style={{ animation: 'fadeIn 0.15s ease-out' }}>
      <form
        onSubmit={(e) => { e.preventDefault(); if (!problem && !busy) onSubmit({ billingIds: chosen.map((b) => String(b.id)), orNumber: orNumber.trim(), discountType: discount, discountIdNo: idCheck.value || '', discountIssuedBy: discount === 'senior' ? issuedBy.trim() : '', amountReceived: receivedNum }); }}
        className="bg-white rounded-2xl shadow-2xl max-w-xl w-full overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="bg-gradient-to-r from-[#3B6255] to-green-900 text-white px-6 py-5 flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-white/15 flex items-center justify-center"><ReceiptIcon className="w-5 h-5" /></div>
            <div>
              <h3 className="text-lg font-bold">Receive payment</h3>
              <p className="text-sm text-[#CBDED3]">{patientKey ? patientName : 'Choose the patient'}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-white/70 hover:text-white" aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        {done ? (
          /* ── Paid ── */
          <div className="p-6 space-y-4 text-center">
            <CheckCircle className="w-14 h-14 text-green-600 mx-auto" />
            <div>
              <p className="text-lg font-bold text-gray-800">Payment recorded</p>
              <p className="text-sm text-gray-500">OR No. {done.orNumber}</p>
            </div>
            <div className="rounded-xl bg-[#F0F4F1] border border-[#CBDED3] px-5 py-4 grid grid-cols-2 gap-2 text-left">
              <span className="text-sm text-gray-600">Total paid</span><span className="text-right font-bold tabular-nums">{peso(done.total)}</span>
              <span className="text-sm text-gray-600">Change</span><span className="text-right font-bold tabular-nums text-[#15302A] text-xl">{peso(done.change)}</span>
            </div>
            <div className="flex justify-center gap-3 pt-2">
              {done.receiptId && (
                <button type="button" onClick={() => onPrint(done.receiptId!)} className="inline-flex items-center gap-2 px-5 py-2.5 border border-[#3B6255] text-[#3B6255] rounded-lg font-semibold hover:bg-[#F0F4F1]">
                  <Printer className="w-4 h-4" /> Print receipt
                </button>
              )}
              <button type="button" onClick={onClose} className="px-6 py-2.5 bg-gradient-to-r from-[#3B6255] to-green-800 text-white rounded-lg font-semibold">Done</button>
            </div>
          </div>
        ) : !patientKey ? (
          /* ── Step 1: patient ── */
          <div className="p-6 space-y-3 overflow-y-auto">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search patient…"
                className="w-full pl-9 pr-3 py-2.5 border border-gray-300 rounded-lg text-gray-800 bg-white focus:ring-2 focus:ring-[#3B6255] outline-none" />
            </div>
            <div className="divide-y divide-gray-100 border border-gray-200 rounded-lg max-h-80 overflow-y-auto">
              {patients.filter((p) => p.name.toLowerCase().includes(search.trim().toLowerCase())).map((p) => (
                <button type="button" key={p.key} onClick={() => setPatientKey(p.key)}
                  className="w-full flex items-center justify-between px-4 py-3 text-left hover:bg-[#F0F4F1]">
                  <span className="font-semibold text-gray-800">{p.name}</span>
                  <span className="text-sm text-gray-500">{p.count} unpaid · <b className="text-gray-800 tabular-nums">{peso(p.total)}</b></span>
                </button>
              ))}
              {patients.length === 0 && <p className="px-4 py-6 text-center text-sm text-gray-500">No unpaid bills.</p>}
            </div>
          </div>
        ) : (
          /* ── Step 2: what is paid, discount, OR, cash ── */
          <>
            <div className="p-6 space-y-5 overflow-y-auto">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <p className="text-sm font-semibold text-gray-700">Tests to pay</p>
                  {!initialPatientKey && (
                    <button type="button" onClick={() => setPatientKey(null)} className="text-xs font-semibold text-[#3B6255] hover:underline">Change patient</button>
                  )}
                </div>
                <div className="border border-gray-200 rounded-lg divide-y divide-gray-100">
                  {groups.map((g) => {
                    const all = g.rows.every((r) => ticked.has(String(r.id)));
                    return (
                      <div key={g.key}>
                        <label className="flex items-center gap-2 px-4 py-2 bg-gray-50 text-[11px] font-bold text-gray-500 uppercase tracking-wide cursor-pointer">
                          <input type="checkbox" checked={all} onChange={() => toggleGroup(g.rows)} className="accent-[#3B6255]" />
                          {g.key === 'none' ? 'Bills without a test request' : `Test request · ${g.rows[0].date_created || ''}`}
                        </label>
                        {g.rows.map((b) => (
                          <label key={b.id} className="flex items-center gap-3 px-4 py-2.5 cursor-pointer hover:bg-[#F0F4F1]">
                            <input type="checkbox" checked={ticked.has(String(b.id))} onChange={() => toggle(String(b.id))} className="accent-[#3B6255]" />
                            <span className="flex-1 text-sm text-gray-800">{b.test_name}<span className="text-xs text-gray-400 ml-2">{b.section}</span></span>
                            <span className="text-sm font-semibold tabular-nums text-gray-800">{peso(Number(b.amount) || 0)}</span>
                          </label>
                        ))}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="text-sm font-semibold text-gray-700 mb-2">Discount</p>
                <div className="grid grid-cols-3 gap-2">
                  {(['none', 'senior', 'pwd'] as DiscountType[]).map((t) => (
                    <button type="button" key={t} disabled={t !== 'none' && !discountsAvailable}
                      onClick={() => setDiscount(t)}
                      className={`px-3 py-2 rounded-lg text-xs font-semibold border transition disabled:opacity-40 disabled:cursor-not-allowed ${discount === t ? 'bg-[#3B6255] text-white border-[#3B6255]' : 'bg-white text-gray-700 border-gray-300 hover:border-[#3B6255]'}`}>
                      {DISCOUNT_LABEL[t]}
                    </button>
                  ))}
                </div>
                {!discountsAvailable && <p className="text-xs text-amber-700 mt-1">Discounts need database migration 023.</p>}
                {discount !== 'none' && (
                  <div className="mt-2 space-y-2">
                    <div className={`grid gap-2 ${discount === 'senior' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                      <input value={idNo} onChange={(e) => setIdNo(e.target.value)}
                        placeholder={discount === 'senior' ? 'OSCA / Senior Citizen ID No.' : 'PWD ID No. (e.g. 03-5402-013-0000001)'}
                        className={`w-full px-4 py-2 border rounded-lg text-gray-800 bg-white focus:ring-2 focus:ring-[#3B6255] outline-none ${idNo.trim() && idCheck.error ? 'border-red-400' : 'border-gray-300'}`} />
                      {discount === 'senior' && (
                        <input value={issuedBy} onChange={(e) => setIssuedBy(e.target.value)} placeholder="Issued by (city/municipality)"
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg text-gray-800 bg-white focus:ring-2 focus:ring-[#3B6255] outline-none" />
                      )}
                    </div>
                    {idNo.trim() && idCheck.error && <p className="text-xs text-red-600">{idCheck.error}</p>}
                    {discount === 'pwd' && idCheck.value && idCheck.value !== idNo.trim().toUpperCase() && (
                      <p className="text-xs text-gray-500">Saved as <b className="tabular-nums">{idCheck.value}</b></p>
                    )}
                    {discount === 'senior' && (
                      tooYoung ? <p className="text-xs text-red-600">Patient is {age} — the Senior Citizen discount is for 60 and older.</p>
                      : age !== null ? <p className="text-xs text-green-700">Patient is {age} years old.</p>
                      : birthdate === undefined ? null
                      : <p className="text-xs text-amber-700">No birthdate on file — check the patient&apos;s age on the ID.</p>
                    )}
                    <p className="text-[11px] text-gray-400">Check the ID card. The patient signs the printed receipt.</p>
                  </div>
                )}
              </div>

              <div className="rounded-xl bg-[#F0F4F1] border border-[#CBDED3] px-5 py-4 space-y-1 text-sm">
                <div className="flex justify-between text-gray-600"><span>Subtotal ({chosen.length} test{chosen.length === 1 ? '' : 's'})</span><span className="tabular-nums">{peso(subtotal)}</span></div>
                {discountAmount > 0 && <div className="flex justify-between text-gray-600"><span>Less {DISCOUNT_LABEL[discount]}</span><span className="tabular-nums">-{peso(discountAmount)}</span></div>}
                <div className="flex justify-between items-end pt-1 border-t border-[#CBDED3]"><span className="font-semibold text-gray-700">Total due</span><span className="text-2xl font-bold text-[#15302A] tabular-nums">{peso(total)}</span></div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">OR No. <span className="text-red-500">*</span></label>
                  <input autoFocus value={orNumber} onChange={(e) => setOrNumber(e.target.value)} placeholder="e.g. 0012345"
                    className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-lg text-gray-800 bg-white focus:border-[#3B6255] outline-none tracking-wide" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Cash received</label>
                  <input type="number" min={0} step="0.01" value={received} onChange={(e) => setReceived(e.target.value)} placeholder={total.toFixed(2)}
                    className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-lg text-gray-800 bg-white focus:border-[#3B6255] outline-none tabular-nums" />
                </div>
              </div>
              {!Number.isNaN(change) && change > 0 && (
                <p className="text-sm text-gray-700">Change: <b className="tabular-nums">{peso(change)}</b></p>
              )}
              {(error || problem) && (
                <p className={`text-sm flex items-start gap-1.5 ${error ? 'text-red-600' : 'text-gray-500'}`}>
                  {error && <XCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />}{error || problem}
                </p>
              )}
            </div>

            <div className="bg-gray-50 border-t border-gray-200 px-6 py-4 flex justify-end gap-3">
              <button type="button" onClick={onClose} className="px-5 py-2.5 text-gray-700 rounded-lg hover:bg-gray-100 font-semibold">Cancel</button>
              <button type="submit" disabled={!!problem || busy}
                className="inline-flex items-center gap-2 px-6 py-2.5 bg-gradient-to-r from-[#3B6255] to-green-800 text-white rounded-lg hover:shadow-lg font-semibold disabled:opacity-50">
                <CheckCircle className="w-4 h-4" /> {busy ? 'Recording…' : `Receive ${peso(total)}`}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
