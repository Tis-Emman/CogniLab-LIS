'use client';
import SortSelect from "@/components/SortSelect";
import { sortRecords, useSortPreference } from "@/lib/sorting";

import { useState, useEffect } from 'react';
import { CheckCircle, Clock, TrendingUp, AlertCircle, Download, FileText, Banknote, Trash2, Undo2, Receipt, X, XCircle, Lock, Printer, Ban } from 'lucide-react';
import { fetchBilling, updateBillingStatus, deleteBilling, logActivity } from '@/lib/database';
import { useAuth } from '@/lib/authContext';
import { supabase } from '@/lib/supabaseClient';
import { useBusy } from '@/components/BusyProvider';
import { LAB_NAME } from '@/config/constants';
import ReceivePaymentDialog, { PaymentDone, PaymentInput, patientKeyOf } from '@/components/ReceivePaymentDialog';
import { Receipt as ReceiptRecord, fetchReceipts, printReceipt, recordPayment, voidReceipt, DISCOUNT_LABEL } from '@/lib/receipts';

interface BillingRecord {
  id: string;
  patient_name?: string;
  patientName?: string;
  test_name?: string;
  testName?: string;
  amount: number;
  status: 'paid' | 'unpaid';
  paymentStatus?: 'paid' | 'unpaid';
  date_paid?: string;
  datePaid?: string;
  or_number?: string;
  orNumber?: string;
  date_created?: string;
  dateCreated?: string;
  description?: string;
  section?: string;
  created_at?: string;
  patient_id?: string | null;
  test_request_id?: string | null;
  /** Receipt this bill was paid under (migration 023) */
  receipt_id?: string | null;
  /** This bill's share of a Senior / PWD discount */
  discount_amount?: number | null;
}

/** What was actually collected for a bill (amount less its discount). */
const netOf = (b: BillingRecord) => (Number(b.amount) || 0) - (Number(b.discount_amount) || 0);

export default function BillingPage() {
  const { user } = useAuth();
  const runBusy = useBusy();
  const [billings, setBillings] = useState<BillingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [billingSort, setBillingSort] = useSortPreference('billing');
  const [paymentFilter, setPaymentFilter] = useState<string>('all');
  const [billingError, setBillingError] = useState<string | null>(null);
  // "Mark Paid" dialog: records the official receipt (OR) number
  // Receive Payment dialog (one receipt for several bills, migration 023)
  const [payDialog, setPayDialog] = useState<{ patientKey: string | null; requestId: string | null } | null>(null);
  const [payBusy, setPayBusy] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [payDone, setPayDone] = useState<PaymentDone | null>(null);
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [receiptsAvailable, setReceiptsAvailable] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const peso = (n: number) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  // ── Export CSV / Generate Report (same search + status filter as the table) ──
  const matchesFilters = (billing: BillingRecord) => {
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      const pName = (billing.patient_name || billing.patientName || '').toLowerCase();
      const tName = (billing.test_name || billing.testName || '').toLowerCase();
      if (!pName.includes(q) && !tName.includes(q)) return false;
    }
    if (paymentFilter !== 'all') {
      const status = billing.status || billing.paymentStatus;
      if (paymentFilter === 'paid' && status !== 'paid') return false;
      if (paymentFilter === 'unpaid' && status === 'paid') return false;
    }
    return true;
  };
  // Same order in the table, the CSV and the printed report
  const sortedBillings = sortRecords(billings, billingSort, (b: any) => b.patient_name || b.patientName, (b: any) => b.created_at || b.date_created);
  const visibleBillings = sortedBillings.filter(matchesFilters);

  // date_paid is stored in UTC without a time zone; show it in Philippine time
  const phDateTime = (ts?: string | null) => {
    if (!ts) return '';
    const d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : ts.replace(' ', 'T') + 'Z');
    return isNaN(d.getTime())
      ? ''
      : d.toLocaleString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  };
  const rowOf = (b: BillingRecord) => {
    const paid = (b.status || b.paymentStatus) === 'paid';
    return {
      patient: b.patient_name || b.patientName || '',
      test: b.test_name || b.testName || '',
      section: b.section || '',
      amount: paid ? netOf(b) : Number(b.amount) || 0,
      status: paid ? 'Paid' : 'Unpaid',
      or: paid ? (b.or_number || b.orNumber || '') : '',
      datePaid: paid ? phDateTime(b.date_paid || b.datePaid) : '',
      dateCreated: b.date_created || b.dateCreated || '',
    };
  };
  const filterLabel = () =>
    [paymentFilter === 'all' ? 'All statuses' : paymentFilter === 'paid' ? 'Paid only' : 'Unpaid only', searchTerm ? `search "${searchTerm}"` : '']
      .filter(Boolean)
      .join(', ');
  const todayPH = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }); // YYYY-MM-DD

  const logExport = (what: string, count: number) =>
    logActivity({
      user_id: user?.id,
      user_name: user?.full_name || 'Unknown User',
      encryption_key: user?.encryption_key || '',
      action: 'download',
      resource: 'Billing',
      resource_type: 'Billing Report',
      description: `${what} of ${count} billing record(s) (${filterLabel()})`,
    }).catch(() => {});

  const exportCsv = () => {
    const rows = visibleBillings.map(rowOf);
    if (rows.length === 0) {
      setBillingError('There are no billing records to export with the current filters.');
      return;
    }
    const cell = (v: string | number) => {
      const t = String(v ?? '');
      return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
    };
    const header = ['Patient', 'Test', 'Section', 'Amount (PHP)', 'Status', 'OR Number', 'Date Paid', 'Date Created'];
    const lines = [header, ...rows.map((r) => [r.patient, r.test, r.section, r.amount.toFixed(2), r.status, r.or, r.datePaid, r.dateCreated])]
      .map((cols) => cols.map(cell).join(','));
    // BOM so Excel shows names with ñ and other accents correctly
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `billing_${todayPH()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setToast(`Exported ${rows.length} billing record(s) to CSV`);
    logExport('Exported a CSV', rows.length);
  };

  const generateReport = () => {
    const rows = visibleBillings.map(rowOf);
    if (rows.length === 0) {
      setBillingError('There are no billing records to include with the current filters.');
      return;
    }
    const win = window.open('', '_blank');
    if (!win) {
      setBillingError('The report window was blocked. Allow pop-ups for this site and try again.');
      return;
    }
    const esc = (v: string | number) =>
      String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
    const money = (n: number) => '&#8369;' + n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const paidRows = rows.filter((r) => r.status === 'Paid');
    const paidTotal = paidRows.reduce((sum, r) => sum + r.amount, 0);
    const unpaidTotal = rows.filter((r) => r.status !== 'Paid').reduce((sum, r) => sum + r.amount, 0);
    const generated = new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long', timeStyle: 'short' });
    const body = rows
      .map((r) => `<tr>
        <td>${esc(r.patient)}</td><td>${esc(r.test)}</td><td>${esc(r.section)}</td>
        <td class="num">${money(r.amount)}</td>
        <td class="${r.status === 'Paid' ? 'paid' : 'unpaid'}">${r.status}</td>
        <td>${esc(r.or)}</td><td>${esc(r.datePaid)}</td><td>${esc(r.dateCreated)}</td></tr>`)
      .join('');
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Billing Report - ${esc(todayPH())}</title>
<style>
  body{font-family:Arial,sans-serif;padding:32px;color:#111}
  h1{margin:0;font-size:22px;color:#3B6255} .sub{color:#555;font-size:12px;margin-top:4px}
  .summary{display:flex;gap:16px;margin:20px 0;flex-wrap:wrap}
  .box{border:1px solid #ddd;border-radius:6px;padding:10px 14px;min-width:150px;font-size:12px;color:#555}
  .box b{display:block;font-size:18px;margin-top:2px;color:#111}
  table{width:100%;border-collapse:collapse;font-size:12px}
  th{background:#3B6255;color:#fff;text-align:left;padding:8px 10px}
  td{padding:7px 10px;border-bottom:1px solid #eee} tr:nth-child(even) td{background:#f8f8f8}
  .num{text-align:right;white-space:nowrap} .paid{color:#15803d;font-weight:bold} .unpaid{color:#b45309;font-weight:bold}
  .actions{margin-bottom:16px} button{padding:8px 16px;background:#3B6255;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:bold}
  @media print{.actions{display:none} body{padding:0} th{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>
<h1>${esc(LAB_NAME)} &mdash; Billing Report</h1>
<div class="sub">Generated ${esc(generated)} by ${esc(user?.full_name || 'Unknown User')} &middot; Filter: ${esc(filterLabel())}</div>
<div class="summary">
  <div class="box">Records<b>${rows.length}</b></div>
  <div class="box">Collected (${paidRows.length} paid)<b>${money(paidTotal)}</b></div>
  <div class="box">Outstanding (${rows.length - paidRows.length} unpaid)<b>${money(unpaidTotal)}</b></div>
</div>
<table><thead><tr><th>Patient</th><th>Test</th><th>Section</th><th class="num">Amount</th><th>Status</th><th>OR No.</th><th>Date Paid</th><th>Date Created</th></tr></thead>
<tbody>${body}</tbody></table>
</body></html>`);
    win.document.close();
    win.focus();
    logExport('Generated a report', rows.length);
  };

  const openPayment = (billing?: BillingRecord) => {
    setPayError(null);
    setPayDone(null);
    setPayDialog(billing
      ? { patientKey: patientKeyOf({ patient_id: billing.patient_id, patient_name: billing.patient_name || billing.patientName }), requestId: billing.test_request_id ? String(billing.test_request_id) : null }
      : { patientKey: null, requestId: null });
  };

  // One payment -> one receipt (OR no.) for all the ticked bills
  const submitPayment = async (input: PaymentInput) => {
    setPayBusy(true);
    setPayError(null);
    const chosen = billings.filter((b) => input.billingIds.includes(String(b.id)));
    const res = await runBusy('Recording payment…', () => recordPayment(input));
    if (res.missingMigration) {
      // Database migration 023 not run yet: pay each bill the old way, same OR no.
      setReceiptsAvailable(false);
      if (input.discountType !== 'none') {
        setPayError('Discounts need database migration 023. Run it in Supabase first.');
        setPayBusy(false);
        return;
      }
      for (const b of chosen) {
        const ok = await handlePaymentStatusChange(String(b.id), 'paid', input.orNumber);
        if (!ok) { setPayBusy(false); setPayDialog(null); return; }
      }
      const total = chosen.reduce((s, b) => s + (Number(b.amount) || 0), 0);
      setPayDone({ orNumber: input.orNumber, total, change: input.amountReceived - total });
      setPayBusy(false);
      return;
    }
    if (res.error) {
      setPayError(res.error);
      setPayBusy(false);
      return;
    }
    await logActivity({
      user_id: user?.id,
      user_name: user?.full_name || 'Unknown User',
      encryption_key: user?.encryption_key || '',
      action: 'edit',
      resource: `OR #${input.orNumber} - ${chosen[0]?.patient_name || ''}`,
      resource_type: 'Billing',
      description:
        `Received payment OR #${input.orNumber} for ${chosen.length} test(s): ${chosen.map((b) => b.test_name).join(', ')}. ` +
        `Total ₱${(res.total ?? 0).toFixed(2)}` +
        (input.discountType !== 'none' ? ` after ${DISCOUNT_LABEL[input.discountType]} (ID ${input.discountIdNo}${input.discountIssuedBy ? `, ${input.discountIssuedBy}` : ''})` : ''),
    }).catch(() => {});
    await loadBilling();
    setPayDone({ orNumber: input.orNumber, total: res.total ?? 0, change: res.change ?? 0, receiptId: res.receiptId });
    setPayBusy(false);
  };

  const receiptItems = (receiptId: string) => billings.filter((b) => String(b.receipt_id) === String(receiptId));
  const handlePrintReceipt = (receiptId: string) => {
    const r = receipts.find((x) => String(x.id) === String(receiptId));
    if (!r) { setBillingError('Receipt not found. Refresh the page and try again.'); return; }
    const items = receiptItems(receiptId).map((b) => ({ test_name: b.test_name || b.testName, section: b.section, amount: Number(b.amount) || 0 }));
    if (!printReceipt(r, items)) setBillingError('The receipt window was blocked. Allow pop-ups for this site and try again.');
  };
  // A receipt can be voided only while no lab work started on any of its tests
  const receiptLock = (receiptId: string) =>
    receiptItems(receiptId).map((b) => undoLocks[String(b.id)]).find(Boolean) || null;

  const handleVoidReceipt = async (receiptId: string) => {
    const r = receipts.find((x) => String(x.id) === String(receiptId));
    const items = receiptItems(receiptId);
    const reason = window.prompt(
      `Void OR #${r?.or_number ?? ''}?\n\nThis reverses the payment for ${items.length} test(s): ` +
      `${items.map((b) => b.test_name).join(', ')}. Only do this for a payment entered by mistake. ` +
      `The receipt stays on record as VOIDED.\n\nReason:`,
    );
    if (reason === null) return;
    if (!reason.trim()) { setBillingError('A reason is required to void a receipt.'); return; }
    await runBusy('Voiding receipt…', async () => {
      const res = await voidReceipt(receiptId, reason.trim());
      if (res.error) {
        setBillingError(res.error);
      } else {
        setBillingError(null);
        await logActivity({
          user_id: user?.id,
          user_name: user?.full_name || 'Unknown User',
          encryption_key: user?.encryption_key || '',
          action: 'edit',
          resource: `OR #${r?.or_number ?? ''}`,
          resource_type: 'Billing',
          description: `Voided receipt OR #${r?.or_number ?? ''} (${items.length} test(s)). Reason: ${reason.trim()}`,
        }).catch(() => {});
        setToast(`OR #${r?.or_number ?? ''} voided`);
      }
      await loadBilling();
    });
  };

  // Inject animation keyframes
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = `
      @keyframes fadeInSlideUp {
        from {
          opacity: 0;
          transform: translateY(20px);
        }
        to {
          opacity: 1;
          transform: translateY(0);
        }
      }
      
      @keyframes fadeInScale {
        from {
          opacity: 0;
          transform: scale(0.95);
        }
        to {
          opacity: 1;
          transform: scale(1);
        }
      }
      
      @keyframes fadeIn {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    document.head.appendChild(style);

  return () => {
      document.head.removeChild(style);
    };
  }, []);

  // Load billing records on mount
  useEffect(() => {
    loadBilling();
  }, []);

  // bill id -> why its payment can't be undone (lab work started; migration 019)
  const [undoLocks, setUndoLocks] = useState<Record<string, string>>({});

  const loadUndoLocks = async (rows: BillingRecord[]) => {
    const paid = rows.filter((b) => (b.status || b.paymentStatus) === 'paid');
    if (paid.length === 0) { setUndoLocks({}); return; }
    const ids = paid.map((b) => String(b.id));
    const requestIds = [...new Set(paid.map((b) => (b as any).test_request_id).filter(Boolean).map(String))];
    const [specs, results] = await Promise.all([
      supabase.from('specimen_tracking').select('billing_id, status').in('billing_id', ids),
      requestIds.length
        ? supabase.from('test_results').select('test_request_id, section').in('test_request_id', requestIds)
        : Promise.resolve({ data: [] as any[] }),
    ]);
    const sec = (v: any) => String(v || '').trim().toUpperCase();
    const locks: Record<string, string> = {};
    for (const b of paid) {
      const sp = (specs.data || []).find((x: any) => String(x.billing_id) === String(b.id));
      if (sp && sp.status && sp.status !== 'pending_accession') {
        locks[String(b.id)] = 'The specimen was already collected, so this payment can\'t be undone.';
        continue;
      }
      const reqId = (b as any).test_request_id;
      if (reqId && (results.data || []).some((r: any) => String(r.test_request_id) === String(reqId) && sec(r.section) === sec(b.section))) {
        locks[String(b.id)] = 'A result is already encoded for this test, so this payment can\'t be undone.';
      }
    }
    setUndoLocks(locks);
  };

  const loadBilling = async () => {
    setLoading(true);
    const [data, rec] = await Promise.all([fetchBilling(), fetchReceipts()]);
    setBillings(data);
    setReceipts(rec.receipts);
    setReceiptsAvailable(rec.available);
    setLoading(false);
    loadUndoLocks(data).catch((e) => console.warn('[billing] undo check skipped:', e));
  };

  const handlePaymentStatusChange = async (id: string, newStatus: 'paid' | 'unpaid', orNo?: string) => {
    return await runBusy(newStatus === 'paid' ? 'Recording payment…' : 'Undoing payment…', async () => {
      const billing = billings.find(b => b.id === id);
      try {
        await updateBillingStatus(
          id,
          newStatus,
          user,
          newStatus === 'paid'
            ? { or_number: orNo?.trim() || null, date_paid: new Date().toISOString() }
            : { or_number: null, date_paid: null },
        );
        setBillingError(null);
      } catch (err: any) {
        setBillingError(err.message);
        return false;
      }

      if (newStatus === 'paid' && billing) {
        // Auto-create specimen_tracking record if one doesn't exist yet
        const { data: existing } = await supabase
          .from('specimen_tracking')
          .select('id')
          .eq('billing_id', id)
          .maybeSingle();

        if (!existing) {
          await supabase.from('specimen_tracking').insert([{
            patient_name: billing.patient_name || billing.patientName || '',
            test_name:    billing.test_name    || billing.testName    || '',
            section:      billing.section      || '',
            billing_id:   id,
            // link the specimen to the patient and request (not just the name)
            patient_id:      (billing as any).patient_id ?? null,
            test_request_id: (billing as any).test_request_id ?? null,
            status:       'pending_accession',
          }]);
        }
      }

      if (newStatus === 'unpaid') {
        // Remove specimen only if it hasn't progressed past pending_accession
        await supabase
          .from('specimen_tracking')
          .delete()
          .eq('billing_id', id)
          .eq('status', 'pending_accession');
      }

      await logActivity({
        user_id: user?.id,
        user_name: user?.full_name || 'Unknown User',
        encryption_key: user?.encryption_key || '',
        action: 'edit',
        resource: `Billing Status Updated`,
        resource_type: 'Billing',
        description: `Changed billing status to ${newStatus.toUpperCase()}`,
      });
      await loadBilling();
      return true;
    });
  };

  const handleDeleteBilling = async (id: string) => {
    if (!confirm('Delete this unpaid bill?')) return;
    await runBusy('Deleting bill…', async () => {
      const billing = billings.find(b => b.id === id);
      try {
        await deleteBilling(id);
        setBillingError(null);
      } catch (err: any) {
        setBillingError(err.message);
        return;
      }
      await logActivity({
        user_id: user?.id,
        user_name: user?.full_name || 'Unknown User',
        encryption_key: user?.encryption_key || '',
        action: 'delete',
        resource: `${billing?.description || 'Billing Record'}`,
        resource_type: 'Billing',
        description: `Deleted billing record for ${billing?.patient_name || 'Unknown Patient'}: ${billing?.description || ''}. Amount: ₱${billing?.amount.toFixed(2) || '0.00'}`,
      });
      await loadBilling();
    });
  };

  const totalRevenue = billings
    .filter((b) => (b.status || b.paymentStatus) === 'paid')
    .reduce((sum, b) => sum + netOf(b), 0);

  const totalUnpaid = billings
    .filter((b) => (b.status || b.paymentStatus) === 'unpaid')
    .reduce((sum, b) => sum + b.amount, 0);

  const paidCount = billings.filter((b) => (b.status || b.paymentStatus) === 'paid').length;
  const unpaidCount = billings.filter((b) => (b.status || b.paymentStatus) === 'unpaid').length;

  // Same path as the status change, so the guard and specimen clean-up apply
  const handleMarkUnpaid = async (billing: BillingRecord) => {
    await handlePaymentStatusChange(billing.id as string, 'unpaid');
  };

  return (
    <div className="space-y-8" style={{
      animation: 'fadeIn 0.5s ease-out'
    }}>
      {billingError && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm flex justify-between gap-4">
          <span className="inline-flex items-start gap-2"><XCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{billingError}</span></span>
          <button onClick={() => setBillingError(null)} className="font-bold" aria-label="Dismiss"><X className="w-4 h-4 flex-shrink-0" /></button>
        </div>
      )}
      {/* Header */}
      <div style={{
        animation: 'fadeInSlideUp 0.6s ease-out',
        animationDelay: '0.1s',
        animationFillMode: 'both'
      }}>
        <h1 className="text-3xl font-bold text-gray-800">Billing Management</h1>
        <p className="text-gray-600 text-sm mt-1">Track payments and manage billing records</p>
      </div>

      {/* Statistics Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6" style={{
        animation: 'fadeInSlideUp 0.6s ease-out 0.2s backwards'
      }}>
        <div className="bg-gradient-to-br from-emerald-200 to-emerald-400 text-gray-800 rounded-lg shadow-lg p-6" style={{
          animation: 'fadeInScale 0.5s ease-out 0.25s backwards'
        }}>
          <div className="flex items-center justify-between mb-4">
            <CheckCircle className="w-8 h-8" />
          </div>
          <p className="text-sm opacity-90 font-medium">Paid Transactions</p>
          <p className="text-3xl font-bold">{paidCount}</p>
        </div>

        <div className="bg-gradient-to-br from-lime-200 to-emerald-300 text-gray-800 rounded-lg shadow-lg p-6" style={{
          animation: 'fadeInScale 0.5s ease-out 0.3s backwards'
        }}>
          <div className="flex items-center justify-between mb-4">
            <Clock className="w-8 h-8" />
          </div>
          <p className="text-sm opacity-90 font-medium">Unpaid Transactions</p>
          <p className="text-3xl font-bold">{unpaidCount}</p>
        </div>

        <div className="bg-gradient-to-br from-[#3B6255] to-green-800 text-white rounded-lg shadow-lg p-6" style={{
          animation: 'fadeInScale 0.5s ease-out 0.35s backwards'
        }}>
          <div className="flex items-center justify-between mb-4">
            <TrendingUp className="w-8 h-8" />
          </div>
          <p className="text-sm opacity-90 font-medium">Total Revenue</p>
          <p className="text-3xl font-bold">₱{totalRevenue.toLocaleString()}</p>
        </div>

        <div className="bg-gradient-to-br from-green-200 to-emerald-400 text-gray-800 rounded-lg shadow-lg p-6" style={{
          animation: 'fadeInScale 0.5s ease-out 0.4s backwards'
        }}>
          <div className="flex items-center justify-between mb-4">
            <AlertCircle className="w-8 h-8" />
          </div>
          <p className="text-sm opacity-90 font-medium">Outstanding Balance</p>
          <p className="text-3xl font-bold">₱{totalUnpaid.toLocaleString()}</p>
        </div>
      </div>

      {/* Billing Records */}
      <div className="bg-white rounded-lg shadow-lg overflow-hidden" style={{
        animation: 'fadeInSlideUp 0.6s ease-out 0.5s backwards'
      }}>
        <div className="px-8 py-6 border-b border-gray-200">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <h2 className="text-2xl font-bold text-gray-800">Billing Records ({billings.length})</h2>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by patient or test..."
                  className="w-full sm:w-64 px-4 py-2 pl-10 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none transition text-gray-800 placeholder-gray-500 bg-white"
                />
                <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                </svg>
                {searchTerm && (
                  <button
                    onClick={() => setSearchTerm('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <SortSelect value={billingSort} onChange={setBillingSort} className="sm:w-44" />
              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
                className="px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none transition text-gray-800 bg-white"
              >
                <option value="all">All Status</option>
                <option value="paid">Paid</option>
                <option value="unpaid">Unpaid</option>
              </select>
              <div className="flex gap-2">
                <button
                  onClick={() => openPayment()}
                  title="Receive one payment (one OR no.) for any of a patient's unpaid tests"
                  className="px-4 py-2 text-sm font-semibold text-white bg-gradient-to-r from-[#3B6255] to-green-800 hover:shadow-md rounded-lg transition flex items-center gap-2"
                >
                  <Banknote className="w-4 h-4" />
                  Receive Payment
                </button>
                <button
                  onClick={exportCsv}
                  disabled={visibleBillings.length === 0}
                  title="Download the records shown below as a CSV file (opens in Excel)"
                  className="px-4 py-2 text-sm font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Download className="w-4 h-4" />
                  Export CSV
                </button>
                <button
                  onClick={generateReport}
                  disabled={visibleBillings.length === 0}
                  title="Open a printable report of the records shown below"
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#3B6255] hover:bg-[#5A7669] rounded-lg transition flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <FileText className="w-4 h-4" />
                  Generate Report
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b-2 border-gray-200">
              <tr>
                <th className="text-left py-4 px-8 font-semibold text-gray-700">Patient Name</th>
                <th className="text-left py-4 px-8 font-semibold text-gray-700">Test Name</th>
                <th className="text-left py-4 px-8 font-semibold text-gray-700">Amount</th>
                <th className="text-left py-4 px-8 font-semibold text-gray-700">Status</th>
                <th className="text-left py-4 px-8 font-semibold text-gray-700">Date Created</th>
                <th className="text-left py-4 px-8 font-semibold text-gray-700">Action</th>
              </tr>
            </thead>
            <tbody>
              {billings.length > 0 && sortedBillings
                .filter((billing) => {
                  // Search filter
                  if (searchTerm) {
                    const search = searchTerm.toLowerCase();
                    const patientName = (billing.patient_name || billing.patientName || '').toLowerCase();
                    const testName = (billing.test_name || billing.testName || '').toLowerCase();
                    if (!patientName.includes(search) && !testName.includes(search)) return false;
                  }
                  // Payment status filter
                  if (paymentFilter !== 'all') {
                    const status = billing.status || billing.paymentStatus;
                    if (paymentFilter === 'paid' && status !== 'paid') return false;
                    if (paymentFilter === 'unpaid' && status === 'paid') return false;
                  }
                  return true;
                })
                .map((billing) => {
                  const isPaid = (billing.status || billing.paymentStatus) === 'paid';
                  return (
                <tr
                  key={billing.id}
                  className={`border-b border-gray-100 transition ${
                    isPaid
                      ? 'hover:bg-[#F0F4F1]'
                      : 'bg-amber-50/60 hover:bg-amber-50 shadow-[inset_4px_0_0_#D97706]'
                  }`}
                >
                  <td className={`py-4 px-8 font-medium ${isPaid ? 'text-gray-600' : 'text-gray-900'}`}>{billing.patient_name || billing.patientName || ''}</td>
                  <td className="py-4 px-8 text-gray-600">{billing.test_name || billing.testName || ''}</td>
                  <td className={`py-4 px-8 font-bold tabular-nums ${isPaid ? 'text-gray-500' : 'text-gray-900'}`}>{peso(billing.amount)}</td>
                  <td className="py-4 px-8">
                    {isPaid ? (
                      <div>
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-800">
                          <CheckCircle className="w-3.5 h-3.5" /> Paid
                        </span>
                        {Number(billing.discount_amount) > 0 && (
                          <p className="text-xs text-green-700 mt-1">Paid {peso(netOf(billing))} (less {peso(Number(billing.discount_amount))})</p>
                        )}
                        <p className="text-xs text-gray-500 mt-1">
                          {billing.or_number ? `OR #${billing.or_number}` : 'No OR no.'}
                          {billing.date_paid ? ` · ${new Date(billing.date_paid).toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}` : ''}
                        </p>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800 border border-amber-300">
                        <Clock className="w-3.5 h-3.5" /> Unpaid
                      </span>
                    )}
                  </td>
                  <td className="py-4 px-8 text-gray-600">{billing.date_created || billing.dateCreated || ''}</td>
                  <td className="py-4 px-8">
                    {!isPaid ? (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => openPayment(billing)}
                          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-gradient-to-r from-[#3B6255] to-green-800 text-white text-sm font-semibold shadow-sm hover:shadow-md hover:scale-[1.03] active:scale-95 transition"
                          title="Receive payment for this patient's tests (one receipt)"
                        >
                          <Banknote className="w-4 h-4" /> Collect payment
                        </button>
                        <button
                          onClick={() => handleDeleteBilling(billing.id as string)}
                          className="p-2 rounded-full text-gray-400 hover:text-red-600 hover:bg-red-50 transition"
                          title="Delete this unpaid bill"
                          aria-label="Delete this unpaid bill"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ) : billing.receipt_id ? (
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => handlePrintReceipt(String(billing.receipt_id))}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold text-[#3B6255] hover:bg-[#F0F4F1] transition"
                          title="Print the receipt for this payment"
                        >
                          <Printer className="w-3.5 h-3.5" /> Receipt
                        </button>
                        {receiptLock(String(billing.receipt_id)) ? (
                          <span
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold text-gray-400 bg-gray-50 cursor-not-allowed"
                            title={`${receiptLock(String(billing.receipt_id))} Lab work has started on a test in this receipt.`}
                          >
                            <Lock className="w-3.5 h-3.5" /> Void locked
                          </span>
                        ) : (
                          <button
                            onClick={() => handleVoidReceipt(String(billing.receipt_id))}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold text-gray-500 hover:text-red-700 hover:bg-red-50 transition"
                            title="Void this receipt (a payment entered by mistake, before lab work starts)"
                          >
                            <Ban className="w-3.5 h-3.5" /> Void
                          </button>
                        )}
                      </div>
                    ) : (
                      undoLocks[String(billing.id)] ? (
                        <span
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold text-gray-400 bg-gray-50 cursor-not-allowed"
                          title={`${undoLocks[String(billing.id)]} Lab work has started.`}
                        >
                          <Lock className="w-3.5 h-3.5" /> Undo locked
                        </span>
                      ) : (
                      <button
                        onClick={() => {
                          if (confirm('Undo this payment? Only do this to fix a payment entered by mistake. It can\'t be undone after the specimen is collected.')) handleMarkUnpaid(billing);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold text-gray-500 hover:text-orange-700 hover:bg-orange-50 transition"
                        title="Undo a payment entered by mistake (only before the specimen is collected)"
                      >
                        <Undo2 className="w-3.5 h-3.5" /> Undo
                      </button>
                      )
                    )}
                  </td>
                </tr>
                  );
                })}
            </tbody>
          </table>
          {/* Loading / empty states (this used to be a separate, mostly empty card) */}
          {loading ? (
            <p className="text-center text-gray-600 py-10">Loading billing records...</p>
          ) : billings.length === 0 ? (
            <div className="m-8 text-center py-8 bg-gray-50 rounded-lg border-2 border-dashed border-gray-300">
              <AlertCircle className="w-12 h-12 mx-auto text-gray-400 mb-3" />
              <p className="text-gray-600 font-medium">No billing records yet</p>
              <p className="text-sm text-gray-500">Bills are created automatically when a test request is saved.</p>
            </div>
          ) : visibleBillings.length === 0 ? (
            <p className="text-center text-gray-500 py-10">No billing records match your search or status filter.</p>
          ) : null}
        </div>
      </div>


      {payDialog && (
        <ReceivePaymentDialog
          bills={billings.map((b) => ({ ...b, status: b.status || b.paymentStatus || 'unpaid', patient_name: b.patient_name || b.patientName, test_name: b.test_name || b.testName })) as any}
          initialPatientKey={payDialog.patientKey}
          initialRequestId={payDialog.requestId}
          busy={payBusy}
          error={payError}
          done={payDone}
          discountsAvailable={receiptsAvailable}
          onSubmit={submitPayment}
          onPrint={handlePrintReceipt}
          onClose={() => { setPayDialog(null); setPayDone(null); setPayError(null); }}
        />
      )}

      {toast && (
        <div
          role="status"
          className="fixed top-6 right-6 z-[60] flex items-center gap-3 bg-[#15302A] text-white px-5 py-3 rounded-xl shadow-2xl"
          style={{ animation: 'fadeIn 0.2s ease-out' }}
        >
          <CheckCircle className="w-5 h-5 text-green-300" />
          <span className="text-sm font-semibold">{toast}</span>
          <button onClick={() => setToast(null)} className="text-white/60 hover:text-white" aria-label="Dismiss"><X className="w-4 h-4" /></button>
        </div>
      )}
    </div>
  );
}