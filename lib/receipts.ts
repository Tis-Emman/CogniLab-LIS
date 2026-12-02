/**
 * Receipts (migration 023): one payment = one Official Receipt (OR) number,
 * covering any number of the patient's unpaid bills.
 */
import { supabase } from './supabaseClient';
import { LAB_NAME, SERVICE_AREA } from '@/config/constants';

export type DiscountType = 'none' | 'senior' | 'pwd';

export const DISCOUNT_RATE = 0.2; // Senior Citizen (RA 9994) and PWD (RA 10754)
export const DISCOUNT_LABEL: Record<DiscountType, string> = {
  none: 'No discount',
  senior: 'Senior Citizen (20%)',
  pwd: 'PWD (20%)',
};

export interface Receipt {
  id: string;
  or_number: string;
  patient_id?: string | null;
  patient_name: string;
  subtotal: number;
  discount_type: DiscountType;
  discount_id_no?: string | null;
  discount_issued_by?: string | null;
  discount_amount: number;
  total: number;
  amount_received: number;
  change_due: number;
  item_count: number;
  received_by?: string | null;
  paid_at: string;
  voided_at?: string | null;
  voided_by?: string | null;
  void_reason?: string | null;
}

/**
 * Discount ID check, same rules as public.discount_id_check (migration 023).
 * PWD: NCDA AO No. 001 s. 2021 format RR-PPMM-BBB-NNNNNNN; older 3- or 5-digit
 * sequences are zero-padded to 7 (DOH advice). Senior: OSCA numbers have no
 * national format, so only a loose check.
 * Returns the ID in its stored form, or an error message.
 */
export function checkDiscountId(type: DiscountType, raw: string): { value?: string; error?: string } {
  const v = raw.trim().replace(/\s+/g, ' ').toUpperCase();
  if (type === 'none') return { value: '' };
  if (!v) return { error: type === 'pwd' ? 'Enter the PWD ID number.' : 'Enter the Senior Citizen ID number.' };
  if (type === 'pwd') {
    const m = v.match(/^(\d{2})[ -]*(\d{4})[ -]*(\d{3})[ -]*(\d{7}|\d{5}|\d{3})$/);
    if (!m) return { error: 'PWD ID No. must follow the NCDA format RR-PPMM-BBB-NNNNNNN (e.g. 03-5402-013-0000001).' };
    return { value: `${m[1]}-${m[2]}-${m[3]}-${m[4].padStart(7, '0')}` };
  }
  if (!/^[A-Z0-9][A-Z0-9 /-]{1,28}[A-Z0-9]$/.test(v) || !/\d/.test(v)) {
    return { error: 'Senior Citizen ID No. should be 3–30 letters or digits (dashes, slashes and spaces allowed) and contain a number.' };
  }
  return { value: v };
}

/** Age in whole years on a given day (Philippine date). */
export function ageOn(birthdate: string, day = new Date()): number | null {
  const b = new Date(`${String(birthdate).slice(0, 10)}T00:00:00`);
  if (isNaN(b.getTime())) return null;
  const [y, m, d] = day.toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }).split('-').map(Number);
  let age = y - b.getFullYear();
  if (m < b.getMonth() + 1 || (m === b.getMonth() + 1 && d < b.getDate())) age -= 1;
  return age;
}

/** Same rounding as the database: 20% of each bill, rounded to centavos. */
export const discountFor = (amounts: number[], type: DiscountType) =>
  type === 'none' ? 0 : amounts.reduce((s, a) => s + Math.round(a * DISCOUNT_RATE * 100) / 100, 0);

/** True when the database doesn't have the receipt functions yet (migration 023 not run). */
const isMissing = (err: any) =>
  !!err && (err.code === 'PGRST202' || err.code === '42883' || err.code === '42P01' ||
    /could not find the function|does not exist/i.test(err.message || ''));

export async function fetchReceipts(): Promise<{ receipts: Receipt[]; available: boolean }> {
  const { data, error } = await supabase.from('receipts').select('*').order('paid_at', { ascending: false });
  if (error) return { receipts: [], available: !isMissing(error) };
  return {
    receipts: ((data as any[]) || []).map((r) => ({
      ...r,
      subtotal: Number(r.subtotal) || 0,
      discount_amount: Number(r.discount_amount) || 0,
      total: Number(r.total) || 0,
      amount_received: Number(r.amount_received) || 0,
      change_due: Number(r.change_due) || 0,
    })),
    available: true,
  };
}

export async function recordPayment(input: {
  billingIds: string[];
  orNumber: string;
  discountType: DiscountType;
  discountIdNo: string;
  discountIssuedBy: string;
  amountReceived: number;
}): Promise<{ receiptId?: string; total?: number; change?: number; error?: string; missingMigration?: boolean }> {
  const { data, error } = await supabase.rpc('record_payment', {
    p_billing_ids: input.billingIds,
    p_or_number: input.orNumber,
    p_discount_type: input.discountType,
    p_discount_id_no: input.discountIdNo,
    p_discount_issued_by: input.discountIssuedBy,
    p_amount_received: input.amountReceived,
  });
  if (error) return isMissing(error) ? { missingMigration: true } : { error: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  return { receiptId: row?.receipt_id, total: Number(row?.total) || 0, change: Number(row?.change_due) || 0 };
}

export async function voidReceipt(id: string, reason: string): Promise<{ count?: number; error?: string }> {
  const { data, error } = await supabase.rpc('void_receipt', { p_receipt_id: id, p_reason: reason });
  if (error) return { error: error.message };
  return { count: Number(data) || 0 };
}

const peso = (n: number) =>
  '&#8369;' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Opens a printable payment receipt (the OR number refers to the official BIR receipt). */
export function printReceipt(
  receipt: Receipt,
  items: { test_name?: string; section?: string; amount: number; discount_amount?: number | null }[],
): boolean {
  const win = window.open('', '_blank');
  if (!win) return false;
  const paidAt = new Date(receipt.paid_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'long', timeStyle: 'short' });
  const rows = items
    .map((i) => `<tr><td>${esc(i.test_name)}</td><td>${esc(i.section)}</td><td class="num">${peso(i.amount)}</td></tr>`)
    .join('');
  win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Receipt OR ${esc(receipt.or_number)}</title>
<style>
  @page{size:A5;margin:10mm}
  body{font-family:Arial,sans-serif;color:#111;padding:24px;max-width:560px;margin:0 auto}
  h1{margin:0;font-size:18px;color:#3B6255} .sub{color:#555;font-size:11px}
  .title{margin:16px 0 8px;font-size:14px;font-weight:bold;letter-spacing:1px;border-top:2px solid #111;border-bottom:1px solid #111;padding:6px 0;display:flex;justify-content:space-between}
  .meta{font-size:12px;line-height:1.6}
  table{width:100%;border-collapse:collapse;font-size:12px;margin-top:10px}
  th{text-align:left;border-bottom:1px solid #111;padding:5px 4px} td{padding:5px 4px;border-bottom:1px solid #eee}
  .num{text-align:right;white-space:nowrap} .tot td{border:0;padding:3px 4px} .grand td{font-weight:bold;font-size:14px;border-top:2px solid #111}
  .void{color:#b91c1c;font-weight:bold;border:2px solid #b91c1c;text-align:center;padding:6px;margin:10px 0}
  .sig{margin-top:34px;font-size:11px;text-align:center;width:60%;margin-left:auto} .sig .line{border-top:1px solid #111;margin-bottom:4px}
  .foot{margin-top:18px;font-size:10px;color:#666;text-align:center}
  .actions{margin-bottom:14px} button{padding:8px 16px;background:#3B6255;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:bold}
  @media print{.actions{display:none} body{padding:0}}
</style></head><body>
<div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>
<h1>${esc(LAB_NAME)}</h1>
<div class="sub">${esc(SERVICE_AREA.city)}, ${esc(SERVICE_AREA.province)} &middot; Professional Medical Testing Services</div>
<div class="title"><span>PAYMENT RECEIPT</span><span>OR No. ${esc(receipt.or_number)}</span></div>
${receipt.voided_at ? `<div class="void">VOIDED${receipt.void_reason ? ` &mdash; ${esc(receipt.void_reason)}` : ''}</div>` : ''}
<div class="meta">
  <div><b>Patient:</b> ${esc(receipt.patient_name)}</div>
  <div><b>Date paid:</b> ${esc(paidAt)}</div>
  <div><b>Received by:</b> ${esc(receipt.received_by || '')}</div>
  ${receipt.discount_type !== 'none' ? `<div><b>Discount:</b> ${esc(DISCOUNT_LABEL[receipt.discount_type])} &middot; ID No. ${esc(receipt.discount_id_no)}${receipt.discount_issued_by ? ` (issued by ${esc(receipt.discount_issued_by)})` : ''}</div>` : ''}
</div>
<table><thead><tr><th>Test</th><th>Section</th><th class="num">Amount</th></tr></thead><tbody>${rows}</tbody></table>
<table>
  <tr class="tot"><td>Subtotal (${receipt.item_count} test${receipt.item_count === 1 ? '' : 's'})</td><td class="num">${peso(receipt.subtotal)}</td></tr>
  ${receipt.discount_amount > 0 ? `<tr class="tot"><td>Less: ${esc(DISCOUNT_LABEL[receipt.discount_type])}</td><td class="num">-${peso(receipt.discount_amount)}</td></tr>` : ''}
  <tr class="grand"><td>TOTAL</td><td class="num">${peso(receipt.total)}</td></tr>
  <tr class="tot"><td>Cash received</td><td class="num">${peso(receipt.amount_received)}</td></tr>
  <tr class="tot"><td>Change</td><td class="num">${peso(receipt.change_due)}</td></tr>
</table>
${receipt.discount_type !== 'none' ? `<div class="sig"><div class="line"></div>Signature of ${receipt.discount_type === 'senior' ? 'Senior Citizen' : 'PWD'} &middot; ${esc(receipt.patient_name)}</div>` : ''}
<div class="foot">Acknowledgment of payment. The Official Receipt No. above refers to the official receipt issued by the cashier.</div>
</body></html>`);
  win.document.close();
  win.focus();
  return true;
}
