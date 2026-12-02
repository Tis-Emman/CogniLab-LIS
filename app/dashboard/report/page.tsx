"use client";
import { patientFullName } from "@/lib/names";
import { defaultRange } from "@/lib/rangeText";

import React, { useState, useRef, useEffect } from "react";
import { Eye, Printer, FlaskConical, CheckSquare, Square, Save, FileDown, AlertTriangle, Check, CheckCircle2, Circle, ClipboardList, Clock, Info, Lock, X, XCircle } from "lucide-react";
import { useReactToPrint } from "react-to-print";
import { fetchTestResults, fetchPatients, fetchBilling, releaseTestResults } from "@/lib/database";
import { fetchPathologist, fetchSignatureImages } from "@/lib/signatures";
import { formatLicense } from "@/lib/userInput";
import { useAuth } from "@/lib/authContext";
import { isSeniorMedtech } from "@/lib/roles";
import { supabase } from "@/lib/supabaseClient";
import {
  LabReportDocument, PATHOLOGIST, ReportData, Signatory,
  formatReportDate, formatReportDateTime,
} from "@/components/LabReport";



function AbnormalIndicator({ status, forPrint = false }: { status: "high" | "low" | "normal" | null; forPrint?: boolean }) {
  if (!status || status === "normal") return null;
  const isHigh = status === "high";
  return (
    <span style={{ color: isHigh ? "#dc2626" : "#2563eb", fontWeight: "bold", fontSize: forPrint ? "9pt" : "11pt", marginLeft: "4px", display: "inline-block" }}>
      {isHigh ? "↑" : "↓"}
    </span>
  );
}



const MEDTECH_LIST = [
  { id: "khrieanna-buenaventura", displayName: "Khrieana Rose C. Buenaventura, RMT", license: "Lic. #0001", signatureFile: "khierana-signature.png" },
  { id: "mycah-hernandez",        displayName: "Mycah Charrise M. Hernandez, RMT",    license: "Lic. #0002", signatureFile: "mycah-signature.png" },
  { id: "angel-gautane",          displayName: "Angel Winder A. Gautane, RMT",         license: "Lic. #0003", signatureFile: "angel-signature.png" },
  { id: "aaron-imbien",           displayName: "Aaron Kelvin L. Imbien, RMT",          license: "Lic. #0004", signatureFile: "aaron-signature.png" },
  { id: "ram-suarez",             displayName: "Ram Jancel V. Suarez, RMT",            license: "Lic. #0005", signatureFile: "ram-jancel-signature.png" },
  { id: "xavier-bangit",          displayName: "Xavier Beirut L. Bangit, RMT, MLS(ASCP)",         license: "Lic. #0006", signatureFile: "xavier-signature.png" },
  { id: "janna-javon",            displayName: "Janna Lea Javon, RMT",                 license: "Lic. #0007", signatureFile: "janna-signature.png" },
  { id: "ryza-alvaran",           displayName: "Ryza R. Alvaran, RMT, MLS(ASCP)",                 license: "Lic. #0008", signatureFile: "ryza-signature.png" },
];

type Medtech = Signatory;
// MEDTECH_LIST is only a fallback: the report loads signatories from the users
// table (signatory_name, license_no, signature_file — migration 004).

// ── Name matching helpers ───────────────────────────────────────────────────
const NAME_STOPWORDS = new Set(["rmt", "mls", "ascp", "md", "fpsp", "dr", "lic", "jr", "sr", "mr", "ms", "mrs"]);

/** Lowercase word tokens from a name / email / id. Drops titles, initials, and email domains. */
const nameTokens = (s?: string | null): string[] =>
  (s ?? "")
    .toString()
    .toLowerCase()
    .split("@")[0] // "mycah.hernandez@x.com" -> "mycah.hernandez"
    .replace(/[^a-z\s]/g, " ") // drops punctuation, digits, commas, dots, dashes
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !NAME_STOPWORDS.has(t));


/**
 * Resolve any stored value (full name, partial name, email, "LAST, FIRST", or a user id
 * found in `directory`) to a MEDTECH_LIST entry. Returns null if nothing matches or the match is ambiguous.
 */
function resolveMedtechValue(
  value: string | undefined | null,
  directory: Record<string, string>,
  list: Medtech[] = MEDTECH_LIST,
): Medtech | null {
  const MEDTECH_TOKENS = list.map((m) => ({
    medtech: m,
    tokens: new Set([...nameTokens(m.displayName), ...nameTokens(m.id)]),
  }));
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  // If the value is an id/email we know from the profiles table, swap it for the real name
  const viaDirectory = directory[raw.toLowerCase()];
  const candidates = viaDirectory ? [viaDirectory, raw] : [raw];

  for (const candidate of candidates) {
    const tokens = nameTokens(candidate).filter((t) => t.length >= 3);
    if (tokens.length === 0) continue;

    let best: Medtech | null = null;
    let bestScore = 0;
    let tie = false;
    for (const { medtech, tokens: mtTokens } of MEDTECH_TOKENS) {
      const score = tokens.filter((t) => mtTokens.has(t)).length;
      if (score > bestScore) { best = medtech; bestScore = score; tie = false; }
      else if (score === bestScore && score > 0) { tie = true; }
    }
    if (best && !tie) return best;
  }
  return null;
}

// ── Patient / billing matching helpers ───────────────────────────────────────

/**
 * True when a stored patient_name refers to this patient. Records are linked by
 * name (not id), and pages save names differently ("First Last" vs
 * "First Middle Last"), so compare word tokens instead of exact strings:
 * the record must contain the first + last name, and every other word in it
 * must belong to the patient (e.g. their middle name).
 */
function nameMatchesPatient(recordName: string | null | undefined, patient: any): boolean {
  if (!recordName || !patient) return false;
  const required = [...nameTokens(patient.first_name), ...nameTokens(patient.last_name)];
  if (required.length === 0) return false;
  const allowed = new Set([...required, ...nameTokens(patient.middle_name)]);
  const rec = nameTokens(recordName);
  const recSet = new Set(rec);
  return required.every((t) => recSet.has(t)) && rec.every((t) => allowed.has(t));
}

// Component results are billed under their parent test (mirrors lib/database.ts)
const BILLING_PARENT_TESTS: Record<string, string[]> = {
  HEMATOLOGY: ["Neutrophils", "Lymphocytes", "Monocytes", "Eosinophils", "Basophils"],
  "CLINICAL MICROSCOPY": ["UA Color", "UA Transparency", "UA pH", "UA Protein/Glucose", "UA Bilirubin/Ketone", "UA Urobilinogen", "UA WBC (Microscopic)", "UA RBC (Microscopic)", "UA Bacteria/Casts/Crystals"],
  MICROBIOLOGY: ["Culture", "Preliminary Report", "Final Report", "Sensitivity (Antibiogram)"],
};
const BILLING_PARENT_NAMES: Record<string, string> = {
  HEMATOLOGY: "CBC",
  "CLINICAL MICROSCOPY": "Routine Urinalysis (UA)",
  MICROBIOLOGY: "Culture and Sensitivity",
};

type PaymentState = "paid" | "unpaid" | "no_billing";

/**
 * Payment state of ONE result, from the patient's billing rows:
 * 1. a bill with the same test name, else
 * 2. the parent-test bill for a component (e.g. Neutrophils -> CBC), else
 * 3. bills in the same section (all must be paid), else
 * 4. no billing record found.
 */
function paymentStateFor(result: any, allPatientBillings: any[]): PaymentState {
  // When the result is linked to a request, only that request's bills (or old unlinked ones) count.
  const patientBillings = result.test_request_id
    ? allPatientBillings.filter((b) => !b.test_request_id || b.test_request_id === result.test_request_id)
    : allPatientBillings;
  const norm = (v?: string) => (v ?? "").trim().toLowerCase();
  const decide = (rows: any[]): PaymentState | null =>
    rows.length === 0 ? null : rows.some((b) => b.status === "paid") ? "paid" : "unpaid";

  const exact = decide(patientBillings.filter((b) => norm(b.test_name) === norm(result.test_name)));
  if (exact) return exact;

  const isComponent = BILLING_PARENT_TESTS[result.section]?.includes(result.test_name);
  if (isComponent) {
    const parent = decide(patientBillings.filter((b) => norm(b.test_name) === norm(BILLING_PARENT_NAMES[result.section])));
    if (parent) return parent;
  }

  const sameSection = patientBillings.filter((b) => norm(b.section) === norm(result.section));
  if (sameSection.length > 0) return sameSection.every((b) => b.status === "paid") ? "paid" : "unpaid";

  return "no_billing";
}


// ── Status badge for the checklist ──────────────────────────────────────────
const STATUS_STYLES: Record<string, { bg: string; text: string; label: string }> = {
  approved:         { bg: "bg-purple-100", text: "text-purple-700", label: "Approved" },
  released:         { bg: "bg-green-100",  text: "text-green-700",  label: "Released"  },
  for_verification: { bg: "bg-orange-100", text: "text-orange-700", label: "For Verification" },
  encoding:         { bg: "bg-blue-100",   text: "text-blue-700",   label: "Encoding"  },
  pending:          { bg: "bg-gray-100",   text: "text-gray-600",   label: "Pending"   },
};


export default function PrintReportPage() {
  const [showPreview, setShowPreview] = useState(false);
  const [selectedPatientId, setSelectedPatientId] = useState<string>("");
  const [testResults, setTestResults] = useState<any[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [billings, setBillings] = useState<any[]>([]);
  const [qualityChecks, setQualityChecks] = useState<any[]>([]);
  const [testRequests, setTestRequests] = useState<any[]>([]);
  const [patientSearch, setPatientSearch] = useState<string>("");
  const [showPatientDropdown, setShowPatientDropdown] = useState(false);

  // id/email (lowercase) -> full name, built from the profiles table if it exists
  const [directory, setDirectory] = useState<Record<string, string>>({});

  // ── Selective release state ─────────────────────────────────────────────
  const [patientResults, setPatientResults] = useState<any[]>([]);
  const [selectedResultIds, setSelectedResultIds] = useState<Set<string>>(new Set());

  // ── Auto-resolved medtechs (no dropdowns) ───────────────────────────
  const [medtech1, setMedtech1] = useState<Medtech | null>(null);
  const [medtech2, setMedtech2] = useState<Medtech | null>(null);
  const [medtechList, setMedtechList] = useState<Medtech[]>(MEDTECH_LIST);
  const { user } = useAuth();
  const [releasing, setReleasing] = useState(false);
  // Pathologist from Admin → Users (migration 016); falls back to the built-in one
  const [pathologist, setPathologist] = useState<Medtech>({ id: "pathologist", ...PATHOLOGIST });
  // Signed releases (migration 016) of the selected patient's results, by release id
  const [releases, setReleases] = useState<Record<string, any>>({});
  // Save & Release: inline confirmation step, then a success / error message
  const [confirmingRelease, setConfirmingRelease] = useState(false);
  const [releaseMessage, setReleaseMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  // Ticked results encoded / quality-checked by more than one MedTech (then nothing is guessed)
  const [mixedSigners, setMixedSigners] = useState<{ encoders: { who: string; tests: string[] }[]; checkers: { who: string; tests: string[] }[] }>({ encoders: [], checkers: [] });

  // A record belongs to the patient by id when linked (migration 004), else by name.
  const ofPatient = (rec: any, patient: any) =>
    rec?.patient_id ? rec.patient_id === patient.id : nameMatchesPatient(rec?.patient_name ?? rec?.patientName, patient);
  // True when staff picked the signatory because the stored name didn't match a MedTech
  const [medtech1Manual, setMedtech1Manual] = useState(false);
  const [medtech2Manual, setMedtech2Manual] = useState(false);
  // Raw values found in the DB, shown in the warning boxes so you can see why resolving failed
  const [medtech1Raw, setMedtech1Raw] = useState<string>("");
  const [medtech2Raw, setMedtech2Raw] = useState<string>("");

  // Find the test request for a patient: matches first + last name tokens (handles middle names,
  // "LAST, FIRST" ordering), prefers rows that have created_by, newest first.
  const findTestRequest = (patient: any) => {
    // 1. The request the TICKED results are linked to (else any of the patient's results)
    const ticked = patientResults.filter((r) => selectedResultIds.has(r.id));
    const linkedIds = new Set((ticked.length ? ticked : patientResults).map((r) => r.test_request_id).filter(Boolean));
    const linked = testRequests.filter((tr) => linkedIds.has(tr.id));
    if (linked.length > 0) {
      return [...linked].sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime())[0];
    }
    // 2. Test requests store patient_id, so use it; fall back to name for old rows.
    const byId = testRequests.filter((tr) => tr.patient_id && tr.patient_id === patient.id);
    const matches = byId.length > 0
      ? byId
      : testRequests.filter((tr) => nameMatchesPatient(tr.patient_name, patient));
    matches.sort((a, b) => {
      const aHas = a.created_by ? 1 : 0;
      const bHas = b.created_by ? 1 : 0;
      if (aHas !== bHas) return bHas - aHas;
      return new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime();
    });
    return matches[0];
  };

  // ── Visits: one report covers ONE test request (visit) ─────────────────────
  // A returning patient has results from several visits; each visit is its own
  // report, signed by the MedTechs who encoded and checked THOSE results.
  const visitKey = (r: any) => (r?.test_request_id ? String(r.test_request_id) : "unlinked");
  const resultTime = (r: any) => new Date(r?.created_at ?? r?.date_created ?? 0).getTime();
  const visitsOf = (rows: any[]) => {
    const keys = [...new Set(rows.map(visitKey))];
    return keys
      .map((key) => {
        const mine = rows.filter((r) => visitKey(r) === key);
        const req = testRequests.find((tr) => String(tr.id) === key);
        const time = req?.created_at ? new Date(req.created_at).getTime() : Math.max(0, ...mine.map(resultTime));
        return { key, time, rows: [...mine].sort((a, b) => resultTime(b) - resultTime(a)) };
      })
      // Newest visit first; results not linked to a request last
      .sort((a, b) => (a.key === "unlinked" ? 1 : 0) - (b.key === "unlinked" ? 1 : 0) || b.time - a.time);
  };

  // Loads everything the report depends on. Called on mount and again whenever
  // a patient is picked, so approvals/QC/payments made elsewhere are picked up.
  const loadReportData = async () => {
      const [pts, results, bills] = await Promise.all([fetchPatients(), fetchTestResults(), fetchBilling()]);
      setPatients(pts);
      setTestResults(results);
      setBillings(bills);

      const { data: qcData, error: qcError } = await supabase.from("quality_checks").select("*");
      if (qcError) console.error("[quality_checks] query error:", qcError);
      setQualityChecks(qcData || []);

      // select("*") so a wrong/missing column name can't make the whole query fail silently
      const { data: trData, error: trError } = await supabase.from("test_requests").select("*");
      if (trError) console.error("[test_requests] query error:", trError);
      setTestRequests(trData || []);

      // Staff directory (id/email -> full name) and signatories, from the users table.
      try {
        const { data: staff, error: staffError } = await supabase.from("users").select("*");
        if (staffError) {
          console.warn("[users] lookup skipped:", staffError.message);
        } else if (staff) {
          const map: Record<string, string> = {};
          for (const p of staff as any[]) {
            if (!p.full_name) continue;
            for (const key of [p.id, p.email]) {
              if (key) map[String(key).toLowerCase()] = p.full_name;
            }
          }
          setDirectory(map);
          // Uploaded signatures (migration 016); older ones are files in public/signatures
          const { images } = await fetchSignatureImages();
          const signatories: Medtech[] = (staff as any[])
            .filter((u) => u.signatory_name && u.role !== "doctor" && u.role !== "admin")
            .map((u) => ({
              id: u.id,
              displayName: u.signatory_name,
              license: u.license_no || "",
              signatureFile: u.signature_file || "",
              signatureImage: images[u.id] || null,
            }));
          if (signatories.length > 0) setMedtechList(signatories);
        }
      } catch (e) {
        console.warn("[profiles] lookup skipped:", e);
      }

      const { pathologist: p } = await fetchPathologist();
      setPathologist({ id: "pathologist", displayName: p.name, license: p.license, signatureFile: p.signatureFile || "", signatureImage: p.signatureImage });
  };

  // Results encoded without a received specimen (before the specimen check, migration 018)
  const [noSpecimen, setNoSpecimen] = useState<any[]>([]);
  useEffect(() => {
    if (patientResults.length === 0) { setNoSpecimen([]); return; }
    let active = true;
    const patientIds = [...new Set(patientResults.map((r) => r.patient_id).filter(Boolean))] as string[];
    const requestIds = [...new Set(patientResults.map((r) => r.test_request_id).filter(Boolean))] as string[];
    const ors = [
      ...(requestIds.length ? [`test_request_id.in.(${requestIds.join(",")})`] : []),
      ...(patientIds.length ? [`patient_id.in.(${patientIds.join(",")})`] : []),
    ];
    if (ors.length === 0) { setNoSpecimen([]); return; }
    supabase
      .from("specimen_tracking")
      .select("test_request_id, patient_id, section, status")
      .or(ors.join(","))
      .then(({ data, error }) => {
        if (!active || error) return;
        const received = (data || []).filter((sp: any) => sp.status === "sample_received" || sp.status === "test_complete");
        const sec = (v: any) => String(v || "").trim().toUpperCase();
        setNoSpecimen(patientResults.filter((r) => !received.some((sp: any) =>
          sec(sp.section) === sec(r.section) &&
          ((r.test_request_id && sp.test_request_id === r.test_request_id) ||
           ((!r.test_request_id || !sp.test_request_id) && r.patient_id && sp.patient_id === r.patient_id)))));
      });
    return () => { active = false; };
  }, [patientResults]);

  // The signed releases behind the patient's released results
  useEffect(() => {
    const ids = [...new Set(patientResults.map((r) => r.release_id).filter(Boolean))] as string[];
    const missing = ids.filter((id) => !releases[id]);
    if (missing.length === 0) return;
    supabase.from("report_releases").select("*").in("id", missing).then(({ data, error }) => {
      if (error) { console.warn("[report_releases]", error.message); return; }
      setReleases((prev) => ({ ...prev, ...Object.fromEntries((data || []).map((r: any) => [r.id, r])) }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientResults]);

  useEffect(() => {
    loadReportData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Opened from Test Results ("Open in Reports"): pre-select that patient once
  const preselectDone = useRef(false);
  useEffect(() => {
    if (preselectDone.current || patients.length === 0 || typeof window === "undefined") return;
    preselectDone.current = true;
    const params = new URLSearchParams(window.location.search);
    const wantedId = params.get("patient") || "";
    const wantedName = (params.get("name") || "").trim();
    const p = (wantedId && patients.find((x) => x.id === wantedId))
      || (wantedName && patients.find((x) => nameMatchesPatient(wantedName, x)));
    if (p) {
      setSelectedPatientId(p.id);
      setPatientSearch(patientFullName(p));
      setShowPatientDropdown(false);
    }
  }, [patients]);

  // Fresh data every time a patient is selected
  useEffect(() => {
    if (selectedPatientId) loadReportData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPatientId]);

  // When a patient is selected, populate their approved/released results for the checklist.
  // When the data is only refreshed for the SAME patient (e.g. right after Save & Release),
  // keep the ticked results and the open preview instead of starting over.
  const checklistPatientRef = useRef<string>("");
  useEffect(() => {
    if (!selectedPatientId) {
      checklistPatientRef.current = "";
      setPatientResults([]);
      setSelectedResultIds(new Set());
      return;
    }
    const patient = patients.find((p) => p.id === selectedPatientId);
    if (!patient) return;
    const eligible = testResults.filter(
      (r) => ofPatient(r, patient) && (r.status === "approved" || r.status === "released")
    );
    setPatientResults(eligible);
    if (checklistPatientRef.current === selectedPatientId) {
      const stillThere = new Set(eligible.map((r: any) => r.id));
      setSelectedResultIds((prev) => new Set([...prev].filter((id) => stillThere.has(id))));
      return;
    }
    checklistPatientRef.current = selectedPatientId;
    // New patient: tick only the newest visit that still has results to release
    // (else the newest visit). Older visits stay in the list, unticked.
    const visits = visitsOf(eligible);
    const target = visits.find((v) => v.rows.some((r: any) => r.status === "approved")) ?? visits[0];
    setSelectedResultIds(new Set((target?.rows ?? []).map((r: any) => r.id)));
    setShowPreview(false);
    setConfirmingRelease(false);
    setReleaseMessage(null);
  }, [selectedPatientId, testResults, patients, testRequests]);

  // Signatories picked by hand survive a data refresh for the same patient
  // (e.g. after Save & Release), so Print uses the same names that were released.
  const manualPickRef = useRef<{ patientId: string; m1: Medtech | null; m2: Medtech | null }>({ patientId: "", m1: null, m2: null });
  const pickMedtech = (slot: 1 | 2, m: Medtech | null) => {
    const prev = manualPickRef.current.patientId === selectedPatientId
      ? manualPickRef.current
      : { patientId: selectedPatientId, m1: null, m2: null };
    manualPickRef.current = slot === 1 ? { ...prev, m1: m } : { ...prev, m2: m };
    if (slot === 1) { setMedtech1(m); setMedtech1Manual(true); }
    else { setMedtech2(m); setMedtech2Manual(true); }
  };

  // Auto-resolve medtechs when patient is selected
  useEffect(() => {
    if (!selectedPatientId || patientResults.length === 0) {
      setMedtech1(null);
      setMedtech2(null);
      setMedtech1Raw("");
      setMedtech2Raw("");
      setMedtech1Manual(false);
      setMedtech2Manual(false);
      setMixedSigners({ encoders: [], checkers: [] });
      return;
    }
    const patient = patients.find((p) => p.id === selectedPatientId);
    if (!patient) return;

    // Signatories come from the TICKED results only, never from another visit.
    const testRequest = findTestRequest(patient);
    const chosen = patientResults.filter((r) => selectedResultIds.has(r.id));
    const norm = (v: any) => String(v ?? "").trim().toLowerCase();
    const group = (pairs: { key: string; who: string; test: string }[]) => {
      const m = new Map<string, { who: string; tests: string[] }>();
      for (const x of pairs) {
        const g = m.get(x.key) ?? { who: x.who, tests: [] };
        g.tests.push(x.test);
        m.set(x.key, g);
      }
      return [...m.values()];
    };

    // Encoder = who encoded each result (test_results.created_by, set by the database);
    // older results without it fall back to whoever created their test request.
    const encoders = group(chosen
      .map((r) => {
        const who = String(r.created_by || testRequests.find((tr) => tr.id === r.test_request_id)?.created_by || "").trim();
        return { key: norm(who), who, test: r.test_name };
      })
      .filter((x) => x.who));
    const createdBy = encoders.length === 1 ? encoders[0].who : encoders.length === 0 ? (testRequest?.created_by ?? "") : "";

    // Quality checker = the newest check of each ticked result
    const latestQc: Record<string, any> = {};
    for (const q of qualityChecks) {
      if (!q.checked_by || !chosen.some((r) => r.id === q.test_result_id)) continue;
      const prev = latestQc[q.test_result_id];
      if (!prev || new Date(q.created_at ?? 0) >= new Date(prev.created_at ?? 0)) latestQc[q.test_result_id] = q;
    }
    const checkers = group(Object.values(latestQc).map((q: any) => ({
      key: norm(q.checked_by_id || q.checked_by),
      who: String(q.checked_by),
      test: chosen.find((r) => r.id === q.test_result_id)?.test_name ?? "",
    })));
    const checkedBy = checkers.length === 1 ? checkers[0].who : "";
    setMixedSigners({ encoders: encoders.length > 1 ? encoders : [], checkers: checkers.length > 1 ? checkers : [] });

    setMedtech1Raw(String(createdBy));
    setMedtech2Raw(String(checkedBy));
    const manual = manualPickRef.current.patientId === selectedPatientId ? manualPickRef.current : null;
    setMedtech1(manual?.m1 ?? resolveMedtechValue(createdBy, directory, medtechList));
    setMedtech2(manual?.m2 ?? resolveMedtechValue(checkedBy, directory, medtechList));
    setMedtech1Manual(!!manual?.m1);
    setMedtech2Manual(!!manual?.m2);
  }, [selectedPatientId, patientResults, selectedResultIds, testRequests, qualityChecks, patients, directory, medtechList]);

  const formatDate = formatReportDate;
  const formatDateTime = formatReportDateTime;

  // Build report using only the staff-selected results
  const buildReportData = (patientId: string): ReportData | null => {
    const patient = patients.find((p) => p.id === patientId);
    if (!patient) return null;

    // Only include results the staff selected
    const chosenResults = patientResults.filter((r) => selectedResultIds.has(r.id));

    // Every selected result must be paid, not just any bill of the patient
    const patientBillings = billings.filter((b) => ofPatient(b, patient));
    const allTestsPaid =
      chosenResults.length > 0 && chosenResults.every((r) => paymentStateFor(r, patientBillings) === "paid");

    // Pull actual timestamps from DB records
    const testRequest = findTestRequest(patient);
    const earliestResult = chosenResults.reduce((earliest: any, r: any) => {
      if (!earliest) return r;
      return new Date(r.created_at) < new Date(earliest.created_at) ? r : earliest;
    }, null);

    const now = new Date();
    const dateRequested = testRequest?.created_at
      ? formatDateTime(new Date(testRequest.created_at))
      : earliestResult?.created_at
        ? formatDateTime(new Date(earliestResult.created_at))
        : formatDateTime(now);

    const dateReceived = earliestResult?.received_at
      ? formatDateTime(new Date(earliestResult.received_at))
      : earliestResult?.created_at
        ? formatDateTime(new Date(earliestResult.created_at))
        : dateRequested;

    return {
      patientId: patient.patient_id_no,
      patientName: `${patient.last_name.toUpperCase()}, ${patient.first_name.toUpperCase()}${patient.middle_name ? " " + patient.middle_name.toUpperCase() : ""}`,
      age: patient.age,
      sex: patient.sex.toUpperCase(),
      birthdate: patient.birthdate
        ? new Date(patient.birthdate).toLocaleDateString("en-US", { month:"2-digit", day:"2-digit", year:"numeric" })
        : "N/A",
      municipality: patient.municipality,
      province: patient.province,
      address: [patient.address_house_no, patient.address_street, patient.address_barangay, patient.municipality, patient.province]
        .filter(Boolean).join(", "),
      physician: testRequest?.requesting_physician?.trim() || "N/A",
      dateRequested,
      dateReceived,
      tests: chosenResults.length > 0
        ? chosenResults.map((r) => ({
            section: r.section || "GENERAL",
            name: r.test_name,
            result: r.result_value,
            // Older results saved without a range still get it (and the ↑ / ↓ flag)
            referenceRange: r.reference_range?.trim() || defaultRange(r.section, r.test_name)?.range || "",
            unit: r.unit?.trim() || defaultRange(r.section, r.test_name)?.unit || "",
          }))
        : [{ section: "GENERAL", name: "No test results selected", result: "-", referenceRange: "-", unit: "-" }],
      billingStatus: allTestsPaid ? "paid" : "unpaid",
      // Shown only once every result on the report is released (newest release time)
      dateReleased: (() => {
        if (chosenResults.length === 0 || chosenResults.some((r) => r.status !== "released")) return "";
        // The signed release time when known (migration 016), else when the row last changed
        const last = Math.max(...chosenResults.map((r) =>
          new Date(releases[r.release_id]?.released_at ?? r.updated_at ?? r.created_at ?? 0).getTime()));
        return last > 0 ? formatDateTime(new Date(last)) : "";
      })(),
    };
  };

  const reportContentRef = useRef<HTMLDivElement>(null);

  const getPatientQCStatus = (patientId: string): "eligible" | "pending" | "failed" | "no_results" => {
    const patient = patients.find((p) => p.id === patientId);
    if (!patient) return "no_results";
    const allResults = testResults.filter((r) => ofPatient(r, patient));
    if (allResults.length === 0) return "no_results";
    const patientTestResults = allResults.filter((r) => r.status === "approved" || r.status === "released");
    if (patientTestResults.length === 0) {
      // Nothing verified yet: either waiting for QC, or returned for correction
      return allResults.some((r) => r.status === "encoding") && !allResults.some((r) => r.status === "for_verification")
        ? "failed"
        : "pending";
    }
    // Newest QC check per result wins (a FAIL later re-checked as PASS counts as PASS)
    const qcMap: Record<string, string> = {};
    const qcTime: Record<string, number> = {};
    for (const qc of qualityChecks) {
      const t = new Date(qc.created_at ?? 0).getTime();
      if (qcTime[qc.test_result_id] === undefined || t >= qcTime[qc.test_result_id]) {
        qcTime[qc.test_result_id] = t;
        qcMap[qc.test_result_id] = qc.qc_result;
      }
    }
    let hasFail = false, hasPending = false;
    for (const r of patientTestResults) {
      // Released results are already approved — skip QC check for them
      if (r.status === "released") continue;
      const qcResult = qcMap[r.id];
      if (!qcResult) { hasPending = true; }
      else if (qcResult === "fail") { hasFail = true; }
    }
    if (hasFail) return "failed";
    if (hasPending) return "pending";
    return "eligible";
  };

  const selectedQCStatus = selectedPatientId ? getPatientQCStatus(selectedPatientId) : null;

  // Where each of the selected patient's results is in the pipeline
  const selectedProgress = (() => {
    const patient = patients.find((p) => p.id === selectedPatientId);
    if (!patient) return null;
    const all = testResults.filter((r) => ofPatient(r, patient));
    const latestQc: Record<string, any> = {};
    for (const q of qualityChecks) {
      const prev = latestQc[q.test_result_id];
      if (!prev || new Date(q.created_at ?? 0) >= new Date(prev.created_at ?? 0)) latestQc[q.test_result_id] = q;
    }
    return {
      total: all.length,
      waiting: all.filter((r) => r.status === "for_verification" || r.status === "pending"),
      returned: all.filter((r) => r.status === "encoding").map((r) => ({ ...r, qc: latestQc[r.id] })),
      approved: all.filter((r) => r.status === "approved"),
      released: all.filter((r) => r.status === "released"),
    };
  })();

  // ── Payment check: every SELECTED result must be paid ──
  const selectedUnpaidTests: any[] = (() => {
    if (!selectedPatientId || selectedResultIds.size === 0) return [];
    const patient = patients.find((p) => p.id === selectedPatientId);
    if (!patient) return [];
    const patientBillings = billings.filter((b) => ofPatient(b, patient));
    return patientResults
      .filter((r) => selectedResultIds.has(r.id))
      .map((r) => ({ ...r, paymentState: paymentStateFor(r, patientBillings) }))
      .filter((r) => r.paymentState !== "paid");
  })();
  const hasUnpaid = selectedUnpaidTests.length > 0;

  // ── Save & Release / Print / Save as PDF ─────────────────────────────────
  // Saving (releasing) is its own step. Print and Save as PDF never change data and
  // are only available once every result on the report is released, so a paper or
  // PDF copy can't exist for results the doctor can't see yet.
  const selectedResults = patientResults.filter((r) => selectedResultIds.has(r.id));
  const unreleasedSelected = selectedResults.filter((r) => r.status !== "released");
  const allSelectedReleased = selectedResults.length > 0 && unreleasedSelected.length === 0;
  const isSenior = isSeniorMedtech(user);
  const signatoriesOk = !!medtech1 && !!medtech2 && medtech1.id !== medtech2.id;
  // A report is signed by the people who did ITS results. Results from several
  // visits may share one report when the same MedTechs encoded and checked them;
  // different MedTechs are never combined (nothing is guessed).
  const selectedVisitCount = new Set(selectedResults.map(visitKey)).size;
  const mixedSignatories = mixedSigners.encoders.length > 0 || mixedSigners.checkers.length > 0;
  const canRelease = isSenior && signatoriesOk && !mixedSignatories && !hasUnpaid && selectedQCStatus === "eligible" && unreleasedSelected.length > 0;
  // A released report shows the signatures saved at Save & Release (migration 016).
  // Results released before that have no saved release and use the current details.
  const signedRelease: any = (() => {
    if (!allSelectedReleased) return null;
    const rels = selectedResults.map((r) => (r.release_id ? releases[r.release_id] : null));
    if (rels.some((x) => !x)) return null;
    return [...rels].sort((a, b) => String(b.released_at).localeCompare(String(a.released_at)))[0];
  })();
  const releaseBatches = new Set(selectedResults.map((r) => r.release_id).filter(Boolean)).size;
  const fromSnapshot = (sig: any, fallbackId: string): Medtech | null =>
    sig ? { id: sig.id || fallbackId, displayName: sig.name || "", license: sig.license || "", signatureFile: sig.file || "", signatureImage: sig.image || null } : null;
  const reportEncoder = signedRelease ? fromSnapshot(signedRelease.signatories?.encoder, "encoder") : medtech1;
  const reportQc = signedRelease ? fromSnapshot(signedRelease.signatories?.qc, "qc") : medtech2;
  const reportPathologist = (signedRelease && fromSnapshot(signedRelease.signatories?.pathologist, "pathologist")) || pathologist;
  const signedAt = signedRelease ? formatDateTime(new Date(signedRelease.released_at)) : null;
  const hasSignature = (m: Medtech | null) => !!m && !!(m.signatureImage || m.signatureFile);

  // Results from separate releases print together only when those releases were
  // signed by the same MedTechs; otherwise each release prints on its own.
  const mixedReleases = (() => {
    if (releaseBatches < 2) return false;
    const who = (sig: any) => String(sig?.id || sig?.name || "").trim().toLowerCase();
    const keys = new Set(
      [...new Set(selectedResults.map((r) => r.release_id).filter(Boolean))]
        .map((id) => releases[id as string])
        .map((rel) => (rel ? `${who(rel.signatories?.encoder)}|${who(rel.signatories?.qc)}` : "?")),
    );
    return keys.size > 1 || keys.has("?");
  })();
  const canPrint = isSenior && allSelectedReleased && !mixedReleases && (signedRelease ? true : signatoriesOk && !mixedSignatories);

  const saveAndRelease = async () => {
    if (!canRelease || releasing) return; // Senior MedTech only (also enforced in the database)
    setReleasing(true);
    setReleaseMessage(null);
    const signers =
      `Signatories: encoder ${medtech1?.displayName ?? "—"}${medtech1Manual ? " (picked manually)" : ""}, ` +
      `QC ${medtech2?.displayName ?? "—"}${medtech2Manual ? " (picked manually)" : ""}`;
    const ids = unreleasedSelected.map((r) => r.id);
    const { released, error } = await releaseTestResults(ids, user, {
      encoder: { id: medtech1!.id, name: medtech1!.displayName, license: medtech1!.license },
      qc: { id: medtech2!.id, name: medtech2!.displayName, license: medtech2!.license },
    }, signers);
    await loadReportData();
    setReleasing(false);
    setConfirmingRelease(false);
    if (error || released === 0) {
      setReleaseMessage({
        kind: "error",
        text: `Nothing was released${error ? `: ${error}` : ". You may not have permission, or the results changed. Refresh and try again."}`,
      });
    } else if (released < ids.length) {
      setReleaseMessage({
        kind: "error",
        text: `Only ${released} of ${ids.length} result(s) were released. Refresh the page and check the remaining results.`,
      });
    } else {
      setReleaseMessage({
        kind: "success",
        text: `Report saved. ${released} result(s) released and now visible to the requesting doctor. You can print it or save it as PDF.`,
      });
    }
  };

  const reportPatient = patients.find((p) => p.id === selectedPatientId);
  const handlePrint = useReactToPrint({
    contentRef: reportContentRef,
    // Also the suggested file name when "Save as PDF" is chosen in the print window
    documentTitle: reportPatient
      ? `CogniLab Report - ${reportPatient.last_name}, ${reportPatient.first_name} - ${formatDate(new Date())}`
      : "CogniLab Laboratory Report",
  });

  const printReport = () => { if (canPrint) handlePrint(); };

  // Live report: rebuilt from the latest data, so it updates right after Save & Release
  const previewReport = showPreview && selectedPatientId ? buildReportData(selectedPatientId) : null;

  const togglePreview = () => {
    if (!selectedPatientId) { alert("Please select a patient"); return; }
    if (selectedResultIds.size === 0) { alert("Please select at least one test result to include in the report."); return; }
    setShowPreview((v) => !v);
    setConfirmingRelease(false);
    setReleaseMessage(null);
  };

  // Changing the ticked results closes the preview, so a report is always saved as previewed
  const resetPreview = () => {
    setShowPreview(false);
    setConfirmingRelease(false);
    setReleaseMessage(null);
  };

  // Toggle a single result
  const toggleResult = (id: string) => {
    setSelectedResultIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    resetPreview();
  };

  // Select / deselect all
  const toggleAll = () => {
    if (selectedResultIds.size === patientResults.length) {
      setSelectedResultIds(new Set());
    } else {
      setSelectedResultIds(new Set(patientResults.map((r) => r.id)));
    }
    resetPreview();
  };

  return (
    <div className="space-y-8" style={{ animation: "fadeInSlideUp 0.6s ease-out" }}>
      {/* Page Header */}
      <div style={{ animation: "fadeInSlideUp 0.6s ease-out 0.1s both" }}>
        <h1 className="text-3xl font-bold text-gray-800">CogniLab Laboratory Report Generation</h1>
        <p className="text-gray-600 text-sm mt-1">Generate and print professional laboratory reports</p>
      </div>

      <div className="flex gap-6 items-start">
        {/* Controls Panel */}
        <div className="w-full lg:w-1/3 shrink-0" style={{ animation: "fadeInSlideUp 0.6s ease-out 0.3s both" }}>
          <div className="bg-white rounded-lg shadow-lg p-8 space-y-6">
            <h2 className="text-xl font-bold text-gray-800">Report Configuration</h2>

            {/* Patient Selection */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Select Patient <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  placeholder="Search patient name or ID..."
                  value={patientSearch}
                  onChange={(e) => {
                    setPatientSearch(e.target.value);
                    setShowPatientDropdown(true);
                    setSelectedPatientId("");
                    resetPreview();
                    setPatientResults([]);
                    setSelectedResultIds(new Set());
                  }}
                  onFocus={() => setShowPatientDropdown(true)}
                  className="w-full px-4 py-2 border-2 border-gray-300 rounded-xl focus:ring-2 focus:ring-[#3B6255] focus:border-[#3B6255] outline-none transition text-gray-800 font-medium bg-white"
                />
                {showPatientDropdown && patientSearch && (
                  <div className="absolute z-10 w-full bg-white border-2 border-gray-300 rounded-xl shadow-lg mt-1 max-h-64 overflow-y-auto">
                    {(() => {
                      const searchLower = patientSearch.toLowerCase();
                      const matched = patients.filter((p) =>
                        patientFullName(p).toLowerCase().includes(searchLower) ||
                        `${p.first_name} ${p.last_name}`.toLowerCase().includes(searchLower) ||
                        p.patient_id_no?.toLowerCase().includes(searchLower)
                      );
                      const eligible = matched.filter((p) => getPatientQCStatus(p.id) === "eligible");
                      const blocked  = matched.filter((p) => getPatientQCStatus(p.id) !== "eligible");
                      return (
                        <>
                          {eligible.map((p) => (
                            <div
                              key={p.id}
                              onClick={() => {
                                setSelectedPatientId(p.id);
                                setPatientSearch(patientFullName(p));
                                setShowPatientDropdown(false);
                              }}
                              className="px-4 py-2.5 hover:bg-[#F0F4F1] cursor-pointer border-b border-gray-50 last:border-0"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-semibold text-gray-800 text-sm">{patientFullName(p)}</span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-green-100 text-green-700"><span className="inline-flex items-center gap-1"><Check className="w-3 h-3" />QC Passed</span></span>
                              </div>
                              <span className="text-gray-400 text-xs">{p.patient_id_no}</span>
                            </div>
                          ))}
                          {blocked.length > 0 && (
                            <>
                              {eligible.length > 0 && (
                                <div className="px-4 py-1.5 bg-gray-50 border-y border-gray-100">
                                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wide">Not yet QC approved</p>
                                </div>
                              )}
                              {blocked.map((p) => {
                                const status = getPatientQCStatus(p.id);
                                return (
                                  <div key={p.id} className="px-4 py-2.5 bg-gray-50 cursor-not-allowed border-b border-gray-100 last:border-0 opacity-60">
                                    <div className="flex items-center justify-between">
                                      <span className="font-semibold text-gray-500 text-sm">{patientFullName(p)}</span>
                                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${status === "failed" ? "bg-red-100 text-red-600" : status === "pending" ? "bg-yellow-100 text-yellow-600" : "bg-gray-100 text-gray-500"}`}>
                                        {status === "failed" ? <span className="inline-flex items-center gap-1"><X className="w-3 h-3" />QC Failed</span> : status === "pending" ? <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" />QC Pending</span> : "No Results"}
                                      </span>
                                    </div>
                                    <span className="text-gray-400 text-xs">{p.patient_id_no}</span>
                                  </div>
                                );
                              })}
                            </>
                          )}
                          {matched.length === 0 && (
                            <div className="px-4 py-3 text-gray-400 text-sm">No patients found</div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                )}
              </div>

              {selectedPatientId && selectedProgress && (
                <div className="mt-3 rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs space-y-2">
                  <p className="font-bold text-gray-700 uppercase tracking-wide">Release checklist</p>
                  {selectedProgress.total === 0 ? (
                    <p className="text-gray-500 inline-flex items-center gap-1"><Info className="w-3.5 h-3.5" />No test results have been encoded for this patient yet.</p>
                  ) : (
                    <ol className="space-y-1.5">
                      <li className="text-green-700 flex items-center gap-1"><Check className="w-3.5 h-3.5" />1. Results encoded ({selectedProgress.total})</li>
                      <li className={selectedProgress.waiting.length || selectedProgress.returned.length ? "text-yellow-700" : "text-green-700"}>
                        {selectedProgress.waiting.length || selectedProgress.returned.length ? <Clock className="w-3.5 h-3.5 inline -mt-0.5 mr-1" /> : <Check className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />}2. Verified by a Senior MedTech
                        {selectedProgress.waiting.length > 0 && (
                          <span className="block ml-5 text-yellow-700">
                            {selectedProgress.waiting.length} waiting in Quality Checking: {selectedProgress.waiting.map((r) => r.test_name).join(", ")}
                          </span>
                        )}
                        {selectedProgress.returned.map((r) => (
                          <span key={r.id} className="block ml-5 text-red-700">
                            <XCircle className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />{r.test_name} returned for correction{r.qc ? ` by ${r.qc.checked_by}` : ""}{r.qc?.comments ? `: “${r.qc.comments}”` : ""} — fix it in Test Results
                          </span>
                        ))}
                      </li>
                      <li className={hasUnpaid ? "text-red-700" : "text-green-700"}>
                        {hasUnpaid ? <XCircle className="w-3.5 h-3.5 inline -mt-0.5 mr-1" /> : <Check className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />}3. Paid {hasUnpaid ? "— see unpaid tests below" : ""}
                      </li>
                      <li className={selectedProgress.approved.length ? "text-green-700" : "text-gray-500"}>
                        {selectedProgress.approved.length ? <Check className="w-3.5 h-3.5 inline -mt-0.5 mr-1" /> : <Circle className="w-2 h-2 inline -mt-0.5 mr-1.5 ml-0.5 fill-current" />}4. Ready to release: {selectedProgress.approved.length} result(s)
                        {selectedProgress.released.length > 0 && <span className="text-gray-500"> · {selectedProgress.released.length} already released</span>}
                        <span className="block ml-5 text-gray-500">
                          Only ticked results are released. The request is completed once every requested test is released.
                        </span>
                      </li>
                    </ol>
                  )}
                  {noSpecimen.length > 0 && (
                    <p className="mt-2 text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1.5 flex items-start gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                      <span>
                        No received specimen on record for: {noSpecimen.map((r) => r.test_name).join(", ")}.
                        These were encoded before specimen checks were required; confirm the specimen before releasing.
                      </span>
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* ── SELECT RESULTS TO RELEASE ────────────────────────────────── */}
            {selectedPatientId && selectedQCStatus === "eligible" && patientResults.length > 0 && (
              <div className="border border-[#CBDED3] rounded-xl overflow-hidden">
                {/* Header */}
                <div className="bg-[#F0F4F1] px-4 py-3 flex items-center justify-between border-b border-[#CBDED3]">
                  <div className="flex items-center gap-2">
                    <FlaskConical className="w-4 h-4 text-[#3B6255]" />
                    <span className="text-sm font-bold text-gray-700">Select Results to Release</span>
                  </div>
                  <button
                    onClick={toggleAll}
                    className="text-xs font-semibold text-[#3B6255] hover:underline flex items-center gap-1"
                  >
                    {selectedResultIds.size === patientResults.length ? (
                      <><CheckSquare className="w-3.5 h-3.5" /> Deselect All</>
                    ) : (
                      <><Square className="w-3.5 h-3.5" /> Select All</>
                    )}
                  </button>
                </div>

                {/* Result checklist */}
                <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto">
                  {visitsOf(patientResults).map((v, vi) => (
                    <React.Fragment key={v.key}>
                    <div className="px-4 py-2 bg-gray-50 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">
                        {v.key === "unlinked" ? "Older records (no test request)" : `Visit · requested ${formatDateTime(new Date(v.time))}`}
                        {vi === 0 && v.key !== "unlinked" && <span className="ml-2 normal-case text-[10px] font-bold text-[#3B6255] bg-[#CBDED3] px-1.5 py-0.5 rounded">Newest</span>}
                      </span>
                      {!(selectedResultIds.size === v.rows.length && v.rows.every((r: any) => selectedResultIds.has(r.id))) && (
                        <button
                          type="button"
                          onClick={() => { setSelectedResultIds(new Set(v.rows.map((r: any) => r.id))); resetPreview(); }}
                          className="text-[11px] font-semibold text-[#3B6255] hover:underline flex-shrink-0"
                        >
                          Select only this visit
                        </button>
                      )}
                    </div>
                  {v.rows.map((r: any) => {
                    const isChecked = selectedResultIds.has(r.id);
                    const statusStyle = STATUS_STYLES[r.status] ?? STATUS_STYLES["pending"];
                    return (
                      <label
                        key={r.id}
                        className={`flex items-start gap-3 px-4 py-3 cursor-pointer transition ${isChecked ? "bg-white" : "bg-gray-50 opacity-60"} hover:bg-[#F0F4F1]`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleResult(r.id)}
                          className="mt-0.5 w-4 h-4 accent-[#3B6255] rounded cursor-pointer flex-shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-gray-800 truncate">{r.test_name}</span>
                            <span className={`flex-shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full ${statusStyle.bg} ${statusStyle.text}`}>
                              {statusStyle.label}
                            </span>
                          </div>
                          <span className="text-xs text-gray-400">{r.section}</span>
                        </div>
                      </label>
                    );
                  })}
                    </React.Fragment>
                  ))}
                </div>

                {/* Footer count */}
                <div className="bg-[#F0F4F1] px-4 py-2 border-t border-[#CBDED3]">
                  <p className="text-xs text-[#3B6255] font-medium">
                    {selectedResultIds.size} of {patientResults.length} result{patientResults.length !== 1 ? "s" : ""} selected for this report
                  </p>
                </div>

                {/* A report is signed by the people who did its results */}
                {mixedSignatories ? (
                  <div className="bg-red-50 border-t border-red-200 px-4 py-3">
                    <p className="text-xs font-bold text-red-700 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                      {mixedSigners.encoders.length > 0
                        ? `These results were encoded by ${mixedSigners.encoders.length} MedTechs`
                        : `These results were quality-checked by ${mixedSigners.checkers.length} MedTechs`}
                    </p>
                    <ul className="text-xs text-red-600 mt-1 list-disc list-inside space-y-0.5">
                      {(mixedSigners.encoders.length > 0 ? mixedSigners.encoders : mixedSigners.checkers).map((g) => (
                        <li key={g.who}><span className="font-semibold">{g.who}</span>: {g.tests.join(", ")}</li>
                      ))}
                    </ul>
                    <p className="text-xs text-red-600 mt-1">Each report is signed by the people who did its results. Untick one group and release them separately.</p>
                  </div>
                ) : mixedReleases && allSelectedReleased ? (
                  <div className="bg-amber-50 border-t border-amber-200 px-4 py-3">
                    <p className="text-xs font-bold text-amber-800 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />These results were released in {releaseBatches} separate releases</p>
                    <p className="text-xs text-amber-700 mt-0.5">They were signed by different MedTechs. Print each release on its own, so every result shows the signatures it was released with.</p>
                  </div>
                ) : selectedVisitCount > 1 ? (
                  <div className="bg-blue-50 border-t border-blue-100 px-4 py-2.5">
                    <p className="text-xs text-blue-800 flex items-center gap-1"><Info className="w-3.5 h-3.5 flex-shrink-0" />Results from {selectedVisitCount} visits, all encoded and checked by the same MedTechs, so they can share one report.</p>
                  </div>
                ) : null}
              </div>
            )}

            {/* No eligible results message */}
            {selectedPatientId && selectedQCStatus === "eligible" && patientResults.length === 0 && (
              <div className="text-center py-6 text-gray-400 border border-dashed border-gray-200 rounded-xl">
                <FlaskConical className="w-8 h-8 mx-auto mb-2 opacity-30" />
                <p className="text-sm">No approved or released results found for this patient.</p>
              </div>
            )}

            {/* Preview Button */}
            <button
              onClick={togglePreview}
              disabled={!selectedPatientId || selectedQCStatus !== "eligible" || selectedResultIds.size === 0 || hasUnpaid}
              className="w-full px-8 py-4 bg-gradient-to-r from-emerald-500 to-emerald-600 text-white rounded-xl hover:shadow-2xl hover:scale-105 transition-all duration-200 font-bold text-lg flex items-center justify-center gap-3 border border-emerald-400 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 disabled:hover:shadow-none"
            >
              {showPreview ? <><X className="w-6 h-6" /> Close Preview</> : <><Eye className="w-6 h-6" /> Preview Report</>}
            </button>

            {selectedPatientId && selectedQCStatus === "eligible" && selectedResultIds.size === 0 && (
              <p className="text-xs text-center text-amber-600 font-medium -mt-3">
                Please select at least one result to preview.
              </p>
            )}

            {selectedPatientId && selectedQCStatus === "eligible" && selectedResultIds.size > 0 && hasUnpaid && (
              <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 -mt-3">
                <p className="text-xs font-bold text-red-700 mb-1 flex items-center gap-1"><XCircle className="w-3.5 h-3.5" />Cannot generate report — unpaid balance</p>
                <p className="text-xs text-red-600 mb-1">The following selected test(s) are not yet paid:</p>
                <ul className="text-xs text-red-600 list-disc list-inside space-y-0.5">
                  {selectedUnpaidTests.map((r: any) => (
                    <li key={r.id}>
                      {r.test_name} <span className="text-red-400">({r.section})</span>
                      {r.paymentState === "no_billing" && <span className="text-red-400"> — no billing record found</span>}
                    </li>
                  ))}
                </ul>
                <p className="text-xs text-red-500 mt-1">Please settle the balance in Billing before releasing, or untick these tests to print the rest.</p>
              </div>
            )}

            {/* Signature Setup — auto-resolved, no dropdowns */}
            {showPreview && (
              <div className="border-t pt-6 space-y-4">
                <h3 className="font-semibold text-gray-800">Signatories</h3>

                {signedRelease ? (
                  /* Released: the signatures saved at Save & Release (never change) */
                  <div className="rounded-lg border border-green-200 bg-green-50 p-3 space-y-2">
                    <p className="text-xs font-bold text-green-800 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" />Signed {signedAt}{signedRelease.released_by ? ` · released by ${signedRelease.released_by}` : ""}</p>
                    {([["Medical Technologist (Encoder)", reportEncoder], ["Medical Technologist (Quality Check)", reportQc], ["Pathologist", reportPathologist]] as const).map(([label, m]) => (
                      <div key={label}>
                        <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">{label}</p>
                        <p className="text-sm font-bold text-gray-800">{m?.displayName || "—"}</p>
                        <p className="text-xs text-gray-500">{formatLicense(m?.license)}{!hasSignature(m) ? " · no signature image" : ""}</p>
                      </div>
                    ))}
                    {releaseBatches > 1 && (
                      <p className={`text-xs ${mixedReleases ? "text-amber-800" : "text-green-800"}`}>
                        {mixedReleases
                          ? `These results were released in ${releaseBatches} separate releases by different MedTechs. Untick to print one release at a time.`
                          : `Released in ${releaseBatches} separate releases, all signed by the same MedTechs.`}
                      </p>
                    )}
                  </div>
                ) : (<>

                {/* Pathologist — from Admin → Users */}
                <div className="p-3 rounded-lg bg-gray-50 border border-gray-200">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Pathologist</p>
                  <p className="text-sm font-bold text-gray-800">{pathologist.displayName}</p>
                  <p className="text-xs text-gray-400">{formatLicense(pathologist.license)}</p>
                </div>

                {/* Encoder: who encoded the ticked results (test_results.created_by) */}
                <div className={`p-3 rounded-lg border ${medtech1 && !medtech1Manual ? "bg-[#F0F4F1] border-[#CBDED3]" : "bg-yellow-50 border-yellow-200"}`}>
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Medical Technologist (Encoder)</p>
                  {mixedSigners.encoders.length > 0 ? (
                    <p className="text-xs text-red-700">Encoded by {mixedSigners.encoders.map((g) => g.who).join(" and ")}. Release each one&apos;s results separately.</p>
                  ) : medtech1 && !medtech1Manual ? (
                    <>
                      <p className="text-sm font-bold text-gray-800">{medtech1.displayName}</p>
                      <p className="text-xs text-gray-400">{formatLicense(medtech1.license)}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-xs text-yellow-700">
                        {medtech1Raw
                          ? <>Recorded as <span className="font-mono">&quot;{medtech1Raw}&quot;</span>, which is not a registered MedTech. Select who actually performed it:</>
                          : <>(empty — no matching test request, or the column is blank) Select who performed it:</>}
                      </p>
                      <select
                        value={medtech1?.id ?? ""}
                        onChange={(e) => pickMedtech(1, medtechList.find((x) => x.id === e.target.value) ?? null)}
                        className="mt-2 w-full px-3 py-2 border border-yellow-300 rounded-lg text-sm text-gray-800 bg-white"
                      >
                        <option value="">Select medical technologist…</option>
                        {medtechList.filter((m) => m.id !== medtech2?.id).map((m) => (
                          <option key={m.id} value={m.id}>{m.displayName}</option>
                        ))}
                      </select>
                    </>
                  )}
                </div>

                {/* Quality checker: who checked the ticked results (quality_checks.checked_by) */}
                <div className={`p-3 rounded-lg border ${medtech2 && !medtech2Manual ? "bg-[#F0F4F1] border-[#CBDED3]" : "bg-yellow-50 border-yellow-200"}`}>
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">Medical Technologist (Quality Check)</p>
                  {mixedSigners.checkers.length > 0 ? (
                    <p className="text-xs text-red-700">Quality-checked by {mixedSigners.checkers.map((g) => g.who).join(" and ")}. Release each one&apos;s results separately.</p>
                  ) : medtech2 && !medtech2Manual ? (
                    <>
                      <p className="text-sm font-bold text-gray-800">{medtech2.displayName}</p>
                      <p className="text-xs text-gray-400">{formatLicense(medtech2.license)}</p>
                    </>
                  ) : (
                    <>
                      <p className="text-xs text-yellow-700">
                        {medtech2Raw
                          ? <>Recorded as <span className="font-mono">&quot;{medtech2Raw}&quot;</span>, which is not a registered MedTech. Select who actually performed it:</>
                          : <>(empty — no quality check found for these results) Select who performed it:</>}
                      </p>
                      <select
                        value={medtech2?.id ?? ""}
                        onChange={(e) => pickMedtech(2, medtechList.find((x) => x.id === e.target.value) ?? null)}
                        className="mt-2 w-full px-3 py-2 border border-yellow-300 rounded-lg text-sm text-gray-800 bg-white"
                      >
                        <option value="">Select medical technologist…</option>
                        {medtechList.filter((m) => m.id !== medtech1?.id).map((m) => (
                          <option key={m.id} value={m.id}>{m.displayName}</option>
                        ))}
                      </select>
                    </>
                  )}
                </div>

                {!isSenior && (
                  <p className="text-xs text-center text-amber-700 font-medium bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <Lock className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />Only a Senior MedTech can save, release, and print reports. You can preview this report;
                    ask a Senior MedTech (e.g. Ryza or Xavier) to release it.
                  </p>
                )}
                {(!medtech1 || !medtech2) && (
                  <p className="text-xs text-center text-amber-600 font-medium">Both medical technologists are required before saving or printing.</p>
                )}
                {medtech1 && medtech2 && medtech1.id === medtech2.id && (
                  <p className="text-xs text-center text-red-600 font-medium">The encoder and the quality checker must be different people.</p>
                )}
                {[medtech1, medtech2, pathologist].filter((m) => m && !hasSignature(m)).map((m) => (
                  <p key={m!.id} className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <AlertTriangle className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />{m!.displayName} has no signature uploaded; the report will show &quot;Signature pending&quot;. Ask the administrator to upload it in Admin → Users.
                  </p>
                ))}
                </>)}
                {signedRelease && !isSenior && (
                  <p className="text-xs text-center text-amber-700 font-medium bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                    <Lock className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />Only a Senior MedTech can print or save this report as PDF.
                  </p>
                )}

                {/* ── Step 1: Save & Release ── */}
                <div className="space-y-2">
                  <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Step 1 · Save &amp; Release</p>
                  {allSelectedReleased ? (
                    <div className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs text-green-800 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />Saved and released{previewReport?.dateReleased ? ` on ${previewReport.dateReleased}` : ""}. The requesting doctor can see these results.
                    </div>
                  ) : confirmingRelease ? (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
                      <p className="text-xs font-bold text-amber-900">Release these {unreleasedSelected.length} result(s)?</p>
                      <ul className="text-xs text-amber-900 list-disc list-inside max-h-32 overflow-y-auto">
                        {unreleasedSelected.map((r) => (
                          <li key={r.id}>{r.test_name} <span className="text-amber-700">({r.section})</span></li>
                        ))}
                      </ul>
                      <p className="text-xs text-amber-800">
                        Released results become visible to the requesting doctor right away.
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={saveAndRelease}
                          disabled={!canRelease || releasing}
                          className="flex-1 px-3 py-2 rounded-lg bg-[#3B6255] text-white text-sm font-bold hover:bg-[#2f4f44] disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {releasing ? "Saving…" : "Yes, save & release"}
                        </button>
                        <button
                          onClick={() => setConfirmingRelease(false)}
                          disabled={releasing}
                          className="flex-1 px-3 py-2 rounded-lg border border-gray-300 bg-white text-gray-700 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => { setReleaseMessage(null); setConfirmingRelease(true); }}
                      disabled={!canRelease}
                      className="w-full px-6 py-3 bg-gradient-to-r from-[#3B6255] to-[#2f4f44] text-white rounded-xl hover:shadow-xl transition-all duration-200 font-bold text-base flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Save className="w-5 h-5" /> Save &amp; Release ({unreleasedSelected.length})
                    </button>
                  )}
                  {releaseMessage && (
                    <p className={`text-xs font-medium rounded-lg px-3 py-2 border ${releaseMessage.kind === "success" ? "text-green-800 bg-green-50 border-green-200" : "text-red-700 bg-red-50 border-red-200"}`}>
                      {releaseMessage.kind === "success" ? <CheckCircle2 className="w-3.5 h-3.5 inline -mt-0.5 mr-1" /> : <XCircle className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />}{releaseMessage.text}
                    </p>
                  )}
                </div>

                {/* ── Step 2: Print / Save as PDF (released reports only) ── */}
                <div className="space-y-2">
                  <p className="text-xs font-bold text-gray-500 uppercase tracking-wide">Step 2 · Print or Save as PDF</p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={printReport}
                      disabled={!canPrint}
                      className="px-4 py-3 bg-gradient-to-r from-blue-500 to-blue-600 text-white rounded-xl hover:shadow-xl transition-all duration-200 font-bold text-sm flex items-center justify-center gap-2 border border-blue-400 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Printer className="w-5 h-5" /> Print
                    </button>
                    <button
                      onClick={printReport}
                      disabled={!canPrint}
                      className="px-4 py-3 bg-white text-blue-700 rounded-xl hover:bg-blue-50 transition-all duration-200 font-bold text-sm flex items-center justify-center gap-2 border-2 border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <FileDown className="w-5 h-5" /> Save as PDF
                    </button>
                  </div>
                  <p className="text-xs text-gray-500">
                    {allSelectedReleased
                      ? <>For a PDF, choose <span className="font-semibold">&quot;Save as PDF&quot;</span> as the destination in the print window. Printing does not change any data.</>
                      : "Available after the report is saved and released."}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Report Preview */}
        {showPreview && previewReport && (
          <div className="w-full lg:w-2/3" style={{ animation: "fadeInSlideRight 0.6s ease-out 0.3s both" }}>
            <LabReportDocument
              ref={reportContentRef}
              report={previewReport}
              encoder={reportEncoder}
              qualityChecker={reportQc}
              pathologist={reportPathologist}
              signedAt={signedAt}
              draft={!allSelectedReleased}
            />
          </div>
        )}
      </div>

      {/* Info Panel */}
      {!showPreview && (
        <div className="bg-[#CBDED3] border-l-4 border-[#3B6255] p-6 rounded-lg" style={{ animation: "fadeInSlideUp 0.6s ease-out 0.4s both" }}>
          <h3 className="font-semibold text-[#3B6255] mb-2 flex items-center gap-2"><ClipboardList className="w-4 h-4" />Report Features</h3>
          <ul className="text-sm text-[#3B6255] space-y-1 list-disc list-inside">
            <li>Select a patient → choose which specific results to include in the release</li>
            <li>Only Approved or Released results are available for selection</li>
            <li>Hi-Precision style professional layout with logo header</li>
            <li>Tests grouped by section with dual SI/Conv. unit columns</li>
            <li>Multiline results (CBC, UA, etc.) displayed line-by-line</li>
            <li>Three-column signature area (MedTech 1, MedTech 2, Pathologist)</li>
            <li>Save &amp; Release first, then Print or Save as PDF — printing never changes data</li>
          </ul>
        </div>
      )}

      <style>{`
        @keyframes fadeInSlideUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes fadeInSlideLeft { from { opacity: 0; transform: translateX(-30px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes fadeInSlideRight { from { opacity: 0; transform: translateX(30px); } to { opacity: 1; transform: translateX(0); } }
        @media print {
          body { margin: 0; padding: 0; }
          #report-content { box-shadow: none !important; border-radius: 0 !important; }
          .print\\:hidden { display: none !important; }
        }
      `}</style>
    </div>
  );
}

