"use client";

/**
 * My Activity: the signed-in MedTech's OWN audit-log entries.
 * Everyone's logs are reviewed only by the administrator (Admin -> Audit Log).
 * The database enforces the same rule (migration 024), so other people's
 * entries can't be read from outside the app either.
 */
import { useState, useEffect, useMemo } from "react";
import { LogIn, Activity, Download, Loader, ShieldCheck, ListChecks } from "lucide-react";
import { fetchAuditLogs, logActivity } from "@/lib/database";
import { useAuth } from "@/lib/authContext";
import { LAB_NAME } from "@/config/constants";

interface AuditLog {
  id: string;
  user_id?: string | null;
  user_name: string;
  action: string;
  created_at: string;
  description?: string;
  resource_type?: string;
  encryption_key?: string;
}

const formatTimestamp = (iso?: string) =>
  iso
    ? new Date(iso).toLocaleString("en-US", {
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
        hour12: true, timeZone: "Asia/Manila",
      })
    : "";

const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

const ACTION_CLS: Record<string, string> = {
  login: "bg-green-100 text-green-800",
  logout: "bg-gray-100 text-gray-800",
  edit: "bg-yellow-100 text-yellow-800",
  delete: "bg-red-100 text-red-800",
};

export default function MyActivityPage() {
  const { user } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterAction, setFilterAction] = useState("");
  const [search, setSearch] = useState("");
  const [exportError, setExportError] = useState<string | null>(null);

  const load = async () => {
    if (!user) return;
    setLoading(true);
    const data = (await fetchAuditLogs()) as AuditLog[];
    // Own entries only (the database returns only these once migration 024 is run)
    setLogs(data.filter((l) => String(l.user_id ?? "") === String(user.id)));
    setLoading(false);
  };

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [user?.id]);

  const actions = useMemo(() => [...new Set(logs.map((l) => l.action))].sort(), [logs]);
  const filtered = logs.filter((l) =>
    (!filterAction || l.action === filterAction) &&
    (!search || `${l.description ?? ""} ${l.resource_type ?? ""}`.toLowerCase().includes(search.toLowerCase())),
  );
  const lastLogin = logs.find((l) => l.action === "login");

  // The filtered entries as a printable page; "Save as PDF" in the print dialog makes the file.
  const exportPdf = () => {
    setExportError(null);
    if (filtered.length === 0) { setExportError("There are no records to export with the current filters."); return; }
    const win = window.open("", "_blank");
    if (!win) { setExportError("The export window was blocked. Allow pop-ups for this site and try again."); return; }
    const esc = (v?: string | null) =>
      String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
    const generated = new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "long", timeStyle: "short" });
    const filters = [filterAction ? `Action: ${cap(filterAction)}` : "", search ? `Search: "${search}"` : ""].filter(Boolean).join(", ") || "All records";
    const body = filtered.map((l) => `<tr>
        <td class="nowrap">${esc(formatTimestamp(l.created_at))}</td>
        <td><span class="act act-${esc(l.action)}">${esc(cap(l.action || ""))}</span></td>
        <td>${esc(l.resource_type) || "&mdash;"}</td>
        <td>${esc(l.description) || "&mdash;"}</td></tr>`).join("");
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>My Activity - ${esc(today)}</title>
<style>
  @page{size:A4 landscape;margin:12mm}
  body{font-family:Arial,sans-serif;padding:32px;color:#111}
  h1{margin:0;font-size:22px;color:#3B6255} .sub{color:#555;font-size:12px;margin-top:4px}
  .summary{display:flex;gap:16px;margin:20px 0;flex-wrap:wrap}
  .box{border:1px solid #ddd;border-radius:6px;padding:10px 14px;min-width:150px;font-size:12px;color:#555}
  .box b{display:block;font-size:18px;margin-top:2px;color:#111}
  table{width:100%;border-collapse:collapse;font-size:11px}
  thead{display:table-header-group} tr{page-break-inside:avoid}
  th{background:#3B6255;color:#fff;text-align:left;padding:7px 8px}
  td{padding:6px 8px;border-bottom:1px solid #eee;vertical-align:top} tr:nth-child(even) td{background:#f8f8f8}
  .nowrap{white-space:nowrap}
  .act{font-weight:bold} .act-delete{color:#b91c1c} .act-edit{color:#a16207} .act-login{color:#15803d}
  .actions{margin-bottom:16px} button{padding:8px 16px;background:#3B6255;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:bold}
  .foot{margin-top:16px;font-size:10px;color:#777}
  @media print{.actions{display:none} body{padding:0} th,td{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>
<h1>${esc(LAB_NAME)} &mdash; My Activity</h1>
<div class="sub">${esc(user?.full_name || "")} &middot; Audit ID ${esc(user?.encryption_key || "")} &middot; Generated ${esc(generated)} &middot; Filter: ${esc(filters)}</div>
<div class="summary">
  <div class="box">Records<b>${filtered.length}</b></div>
  <div class="box">Sign-ins<b>${filtered.filter((l) => l.action === "login").length}</b></div>
</div>
<table><thead><tr><th>Timestamp</th><th>Action</th><th>Resource</th><th>Description</th></tr></thead>
<tbody>${body}</tbody></table>
<div class="foot">CogniLab LIS &middot; Confidential.</div>
</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
    logActivity({
      user_id: user?.id,
      user_name: user?.full_name || "Unknown User",
      encryption_key: user?.encryption_key || "",
      action: "download",
      resource: "My Activity",
      resource_type: "Audit Log",
      description: `Exported ${filtered.length} of their own activity record(s) as PDF (${filters})`,
    }).then(load).catch(() => {});
  };

  const stat = (label: string, value: string | number, Icon: any, cls: string) => (
    <div className={`${cls} text-white rounded-lg shadow-lg p-6`}>
      <Icon className="w-8 h-8 mb-4" />
      <p className="text-sm opacity-90">{label}</p>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold text-gray-800">My Activity</h1>
        <p className="text-gray-600 text-sm mt-1">
          What the system recorded under your account: sign-ins, sign-outs, views, edits, deletions, and downloads.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {stat("My Records", logs.length, ListChecks, "bg-gradient-to-br from-[#3B6255] to-green-900")}
        {stat("Sign-ins", logs.filter((l) => l.action === "login").length, LogIn, "bg-gradient-to-br from-yellow-400 to-yellow-600")}
        {stat("Last Sign-in", lastLogin ? formatTimestamp(lastLogin.created_at) : "—", Activity, "bg-gradient-to-br from-green-400 to-green-600")}
      </div>

      <div className="bg-white rounded-lg shadow-lg p-6">
        <h2 className="text-lg font-bold text-gray-800 mb-4">Filter Records</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">Action</label>
            <select
              value={filterAction}
              onChange={(e) => setFilterAction(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#3B6255] outline-none text-gray-800 bg-white"
            >
              <option value="">All Actions</option>
              {actions.map((a) => <option key={a} value={a}>{cap(a)}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">Search</label>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search the description, e.g. a patient or test…"
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#3B6255] outline-none text-gray-800 placeholder-gray-500 bg-white"
            />
          </div>
        </div>
      </div>

      <div className="bg-white rounded-lg shadow-lg overflow-hidden">
        <div className="px-8 py-6 border-b border-gray-200">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-bold text-gray-800">My Records ({filtered.length})</h2>
            <button
              onClick={exportPdf}
              disabled={loading}
              title="Opens the filtered records, ready to save as PDF"
              className="px-4 py-2 text-sm font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition flex items-center gap-2 disabled:opacity-50"
            >
              <Download className="w-4 h-4" /> Export as PDF
            </button>
          </div>
          {exportError && <p className="mt-3 text-sm text-red-600">{exportError}</p>}
        </div>

        {loading ? (
          <div className="flex items-center justify-center h-64">
            <Loader className="w-8 h-8 text-[#3B6255] animate-spin" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b-2 border-gray-200">
                <tr>
                  {["Timestamp", "Action", "Resource", "Description"].map((h) => (
                    <th key={h} className="text-left py-4 px-8 font-semibold text-gray-700">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filtered.map((l) => (
                  <tr key={l.id} className="border-b border-gray-100 hover:bg-[#F0F4F1] transition">
                    <td className="py-4 px-8 font-mono text-sm text-gray-600 whitespace-nowrap">{formatTimestamp(l.created_at) || "—"}</td>
                    <td className="py-4 px-8">
                      <span className={`px-3 py-1 rounded-full text-xs font-semibold ${ACTION_CLS[l.action] || "bg-[#CBDED3] text-[#3B6255]"}`}>
                        {cap(l.action || "")}
                      </span>
                    </td>
                    <td className="py-4 px-8 text-gray-600 text-sm">{l.resource_type || "—"}</td>
                    <td className="py-4 px-8 text-gray-600 text-sm">{l.description || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <div className="p-8 text-center text-gray-500">No records match your filters.</div>
            )}
          </div>
        )}
      </div>

      <div className="bg-[#CBDED3] border-l-4 border-[#3B6255] p-6 rounded-lg">
        <h3 className="font-semibold text-[#3B6255] mb-2">
          <span className="inline-flex items-center gap-2"><ShieldCheck className="w-4 h-4 flex-shrink-0" />Audit &amp; Privacy</span>
        </h3>
        <ul className="text-sm text-[#3B6255] space-y-1 list-disc list-inside">
          <li>Your actions are recorded automatically and can&apos;t be edited or deleted.</li>
          <li>You see only your own records. Everyone&apos;s records are reviewed by the administrator.</li>
        </ul>
      </div>
    </div>
  );
}
