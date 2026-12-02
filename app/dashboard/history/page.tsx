"use client";

import { useState, useEffect } from "react";
import {
  Users,
  LogIn,
  CheckCircle,
  Clock,
  Download,
  Loader,
  ShieldCheck,
} from "lucide-react";
import { fetchAuditLogs, logActivity } from "@/lib/database";
import { useAuth } from "@/lib/authContext";
import { LAB_NAME } from "@/config/constants";

interface AuditLog {
  id: string;
  user_name: string;
  action: string;
  created_at: string;
  ip_address?: string;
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

export default function AccessHistoryPage() {
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterAction, setFilterAction] = useState<string>("");
  const [filterUser, setFilterUser] = useState<string>("");
  const [exportError, setExportError] = useState<string | null>(null);
  const { user } = useAuth();

  // Load audit logs
  useEffect(() => {
    loadAuditLogs();
  }, []);

  const loadAuditLogs = async () => {
    setLoading(true);
    const data = await fetchAuditLogs();
    setAuditLogs(data);
    setLoading(false);
  };

  // Inject animation keyframes
  useEffect(() => {
    const style = document.createElement("style");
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

  const filteredLogs = auditLogs.filter((log) => {
    if (filterAction && log.action !== filterAction) return false;
    if (
      filterUser &&
      !log.user_name.toLowerCase().includes(filterUser.toLowerCase())
    )
      return false;
    return true;
  });

  // Opens the filtered audit log as a printable page; "Save as PDF" in the print dialog makes the file.
  const exportPdf = () => {
    setExportError(null);
    if (filteredLogs.length === 0) {
      setExportError("There are no audit records to export with the current filters.");
      return;
    }
    const win = window.open("", "_blank");
    if (!win) {
      setExportError("The export window was blocked. Allow pop-ups for this site and try again.");
      return;
    }
    const esc = (v?: string | null) =>
      String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
    const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
    const generated = new Date().toLocaleString("en-PH", { timeZone: "Asia/Manila", dateStyle: "long", timeStyle: "short" });
    const filters = [
      filterAction ? `Action: ${cap(filterAction)}` : "",
      filterUser ? `User: "${filterUser}"` : "",
    ].filter(Boolean).join(", ") || "All records";
    const body = filteredLogs
      .map((log) => `<tr>
        <td class="nowrap">${esc(formatTimestamp(log.created_at))}</td>
        <td>${esc(log.user_name)}</td>
        <td class="mono">${esc(log.encryption_key) || "&mdash;"}</td>
        <td><span class="act act-${esc(log.action)}">${esc(cap(log.action || ""))}</span></td>
        <td>${esc(log.resource_type) || "&mdash;"}</td>
        <td>${esc(log.description) || "&mdash;"}</td>
        <td class="mono">${esc(log.ip_address) || "&mdash;"}</td></tr>`)
      .join("");
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    win.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Audit Log - ${esc(today)}</title>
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
  .nowrap{white-space:nowrap} .mono{font-family:Consolas,monospace;white-space:nowrap}
  .act{font-weight:bold} .act-delete{color:#b91c1c} .act-edit{color:#a16207} .act-login{color:#15803d}
  .actions{margin-bottom:16px} button{padding:8px 16px;background:#3B6255;color:#fff;border:0;border-radius:6px;cursor:pointer;font-weight:bold}
  .foot{margin-top:16px;font-size:10px;color:#777}
  @media print{.actions{display:none} body{padding:0} th,td{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>
<h1>${esc(LAB_NAME)} &mdash; Access History &amp; Audit Log</h1>
<div class="sub">Generated ${esc(generated)} by ${esc(user?.full_name || "Unknown User")} &middot; Filter: ${esc(filters)}</div>
<div class="summary">
  <div class="box">Records<b>${filteredLogs.length}</b></div>
  <div class="box">Users<b>${new Set(filteredLogs.map((l) => l.user_name)).size}</b></div>
  <div class="box">Logins<b>${filteredLogs.filter((l) => l.action === "login").length}</b></div>
</div>
<table><thead><tr><th>Timestamp</th><th>User</th><th>Audit ID</th><th>Action</th><th>Resource</th><th>Description</th><th>IP Address</th></tr></thead>
<tbody>${body}</tbody></table>
<div class="foot">CogniLab LIS &middot; Confidential: for authorized audit use only.</div>
</body></html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
    // Exporting the audit log is itself recorded
    logActivity({
      user_id: user?.id,
      user_name: user?.full_name || "Unknown User",
      encryption_key: user?.encryption_key || "",
      action: "download",
      resource: "Audit Log",
      resource_type: "Audit Log",
      description: `Exported ${filteredLogs.length} audit record(s) as PDF (${filters})`,
    }).then(loadAuditLogs).catch(() => {});
  };

  const uniqueUsers = [...new Set(auditLogs.map((log) => log.user_name))];
  const uniqueActions = [...new Set(auditLogs.map((log) => log.action))];
  const totalLogs = auditLogs.length;

  return (
    <div
      className="space-y-8"
      style={{
        animation: "fadeIn 0.5s ease-out",
      }}
    >
      {/* Header */}
      <div
        style={{
          animation: "fadeInSlideUp 0.6s ease-out",
          animationDelay: "0.1s",
          animationFillMode: "both",
        }}
      >
        <h1 className="text-3xl font-bold text-gray-800">
          Access History & Audit Log
        </h1>
        <p className="text-gray-600 text-sm mt-1">
          Monitor user access and login records
        </p>
      </div>

      {/* Statistics */}
      <div
        className="grid grid-cols-1 md:grid-cols-3 gap-6"
        style={{
          animation: "fadeInSlideUp 0.6s ease-out 0.2s backwards",
        }}
      >
        <div
          className="bg-gradient-to-br from-[#3B6255] to-green-900 text-white rounded-lg shadow-lg p-6"
          style={{
            animation: "fadeInScale 0.5s ease-out 0.25s backwards",
          }}
        >
          <div className="flex items-center justify-between mb-4">
            <Users className="w-8 h-8" />
          </div>
          <p className="text-sm opacity-90">Total Users</p>
          <p className="text-3xl font-bold">8</p>
        </div>

        <div
          className="bg-gradient-to-br from-yellow-400 to-yellow-600 text-white rounded-lg shadow-lg p-6"
          style={{
            animation: "fadeInScale 0.5s ease-out 0.3s backwards",
          }}
        >
          <div className="flex items-center justify-between mb-4">
            <LogIn className="w-8 h-8" />
          </div>
          <p className="text-sm opacity-90">Total Actions</p>
          <p className="text-3xl font-bold">{uniqueActions.length}</p>
        </div>

        <div
          className="bg-gradient-to-br from-green-400 to-green-600 text-white rounded-lg shadow-lg p-6"
          style={{
            animation: "fadeInScale 0.5s ease-out 0.35s backwards",
          }}
        >
          <div className="flex items-center justify-between mb-4">
            <CheckCircle className="w-8 h-8" />
          </div>
          <p className="text-sm opacity-90">Total Logs</p>
          <p className="text-3xl font-bold">{totalLogs}</p>
        </div>
      </div>

      {/* Filters */}
      <div
        className="bg-white rounded-lg shadow-lg p-6"
        style={{
          animation: "fadeInSlideUp 0.6s ease-out 0.4s backwards",
        }}
      >
        <h2 className="text-lg font-bold text-gray-800 mb-4">Filter Records</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Filter by Action
            </label>
            <select
              value={filterAction}
              onChange={(e) => setFilterAction(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none transition text-gray-800 bg-white"
            >
              <option value="">All Actions</option>
              {uniqueActions.map((action) => (
                <option key={action} value={action}>
                  {action.charAt(0).toUpperCase() + action.slice(1)}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Filter by User
            </label>
            <input
              type="text"
              value={filterUser}
              onChange={(e) => setFilterUser(e.target.value)}
              placeholder="Search user name..."
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none transition text-gray-800 placeholder-gray-500 bg-white"
            />
          </div>
        </div>
      </div>

      {/* Audit Logs Table */}
      <div
        className="bg-white rounded-lg shadow-lg overflow-hidden"
        style={{
          animation: "fadeInSlideUp 0.6s ease-out 0.5s backwards",
        }}
      >
        <div className="px-8 py-6 border-b border-gray-200">
          <div className="flex items-center justify-between">
            <h2 className="text-2xl font-bold text-gray-800">
              Audit Log Records ({filteredLogs.length})
            </h2>
            <button
              onClick={exportPdf}
              disabled={loading}
              title="Opens the filtered records, ready to save as PDF"
              className="px-4 py-2 text-sm font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-lg transition flex items-center gap-2 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              Export as PDF
            </button>
          </div>
          {exportError && (
            <p className="mt-3 text-sm text-red-600">{exportError}</p>
          )}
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
                  <th className="text-left py-4 px-8 font-semibold text-gray-700">
                    User Name
                  </th>
                  <th className="text-left py-4 px-8 font-semibold text-gray-700">
                    Action
                  </th>
                  <th className="text-left py-4 px-8 font-semibold text-gray-700">
                    Resource
                  </th>
                  <th className="text-left py-4 px-8 font-semibold text-gray-700">
                    Description
                  </th>
                  <th className="text-left py-4 px-8 font-semibold text-gray-700">
                    Timestamp
                  </th>
                  <th className="text-left py-4 px-8 font-semibold text-gray-700">
                    IP Address
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => (
                  <tr
                    key={log.id}
                    className="border-b border-gray-100 hover:bg-[#F0F4F1] transition"
                  >
                    <td className="py-4 px-8 font-medium text-gray-800">
                      {log.user_name}
                    </td>
                    <td className="py-4 px-8">
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-semibold ${
                          log.action === "login"
                            ? "bg-green-100 text-green-800"
                            : log.action === "logout"
                              ? "bg-gray-100 text-gray-800"
                              : log.action === "edit"
                                ? "bg-yellow-100 text-yellow-800"
                                : log.action === "delete"
                                  ? "bg-red-100 text-red-800"
                                  : "bg-[#CBDED3] text-[#3B6255]"
                        }`}
                      >
                        {log.action.charAt(0).toUpperCase() +
                          log.action.slice(1)}
                      </span>
                    </td>
                    <td className="py-4 px-8 text-gray-600 text-sm">
                      {log.resource_type || "—"}
                    </td>
                    <td className="py-4 px-8 text-gray-600 text-sm">
                      {log.description || "—"}
                    </td>
                    <td className="py-4 px-8 font-mono text-sm text-gray-600">
                      {formatTimestamp(log.created_at) || "—"}
                    </td>
                    <td className="py-4 px-8 font-mono text-sm text-gray-600">
                      {log.ip_address || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {filteredLogs.length === 0 && !loading && (
              <div className="p-8 text-center text-gray-500">
                <p>No audit records match your filters</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Security Notes */}
      <div className="bg-[#CBDED3] border-l-4 border-[#3B6255] p-6 rounded-lg">
        <h3 className="font-semibold text-[#3B6255] mb-2">
          <span className="inline-flex items-center gap-2"><ShieldCheck className="w-4 h-4 flex-shrink-0" />Audit &amp; Compliance</span>
        </h3>
        <ul className="text-sm text-[#3B6255] space-y-1 list-disc list-inside">
          <li>
            All system activities are logged automatically for audit purposes
          </li>
          <li>IP addresses are recorded to track user access patterns</li>
          <li>
            Action types include login, logout, view, edit, and delete
            operations
          </li>
          <li>Detailed descriptions help identify specific changes made</li>
          <li>Audit logs are retained for 12 months per security policy</li>
        </ul>
      </div>
    </div>
  );
}
