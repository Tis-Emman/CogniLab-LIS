"use client";
import SortSelect from "@/components/SortSelect";
import { sortRecords, useSortPreference } from "@/lib/sorting";

import React, { useState, useEffect } from "react";
import {
  Plus,
  Search,
  ClipboardList,
  Clock,
  CheckCircle,
  XCircle,
  Loader,
  ChevronDown,
  ChevronUp,
  User,
  Calendar,
  Stethoscope,
  FlaskConical,
  Check,
  Trash2,
  X,
} from "lucide-react";
import { fetchPatients, addBilling, getTestPrice } from "@/lib/database";
import { supabase } from "@/lib/supabaseClient";
import { useAuth } from "@/lib/authContext";
import { logActivity } from "@/lib/database";
import PhysicianPicker from "@/components/PhysicianPicker";
import { REQUEST_SECTIONS as LAB_SECTIONS, REQUEST_TESTS as TESTS_BY_SECTION } from "@/config/testCatalog";
import { priceRequestedTests } from "@/lib/prices";
import { findAlreadyRequested } from "@/lib/database";
import { useBusy } from '@/components/BusyProvider';

// ─── Constants (mirrors your existing LAB_SECTIONS / TESTS_BY_SECTION) ────────





// ─── Types ────────────────────────────────────────────────────────────────────

interface Patient {
  id: string;
  full_name?: string;
  first_name?: string;
  last_name?: string;
  middle_name?: string;
  birthdate?: string;
  sex?: string;
  patient_id_no?: string;
  municipality?: string;
  province?: string;
  address_barangay?: string;
}

interface RequestedTest {
  section: string;
  test_name: string;
}

interface TestRequest {
  id: string;
  patient_id: string;
  patient_name: string;
  requesting_physician: string;
  doctor_id?: string | null;
  requested_tests: RequestedTest[];
  sample_collection_datetime: string;
  status: "pending" | "in_progress" | "completed" | "cancelled";
  notes?: string;
  created_by?: string;
  created_at: string;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const getPatientFullName = (p: Patient): string => {
  if (p.full_name) return p.full_name;
  const parts = [p.first_name, p.middle_name, p.last_name].filter(Boolean);
  return parts.join(" ") || "Unknown";
};

const toLocalDatetimeValue = (date: Date): string => {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Manila",
  });

// ─── Status config ────────────────────────────────────────────────────────────

const STATUS_CONFIG = {
  pending: {
    label: "Pending",
    color: "bg-yellow-100 text-yellow-800",
    gradient: "from-yellow-400 to-yellow-600",
  },
  in_progress: {
    label: "In Progress",
    color: "bg-blue-100 text-blue-800",
    gradient: "from-blue-400 to-blue-600",
  },
  completed: {
    label: "Completed",
    color: "bg-green-100 text-green-800",
    gradient: "from-[#3B6255] to-green-900",
  },
  cancelled: {
    label: "Cancelled",
    color: "bg-red-100 text-red-800",
    gradient: "from-red-400 to-red-600",
  },
};

const USE_MOCK_DATA = process.env.NEXT_PUBLIC_USE_MOCK_DATA === "true";

// In-memory mock store (only used when USE_MOCK_DATA=true)
let MOCK_TEST_REQUESTS: TestRequest[] = [];

// ─── Database helpers (mirrors pattern from database.ts) ──────────────────────

const fetchTestRequests = async (): Promise<TestRequest[]> => {
  if (USE_MOCK_DATA) {
    return [...MOCK_TEST_REQUESTS].reverse();
  }
  const { data, error } = await supabase
    .from("test_requests")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) {
    console.error("Error fetching test requests:", error);
    return [];
  }
  return data || [];
};

const addTestRequest = async (
  payload: Omit<TestRequest, "id" | "created_at">,
  currentUser?: any
): Promise<TestRequest | null> => {
  if (USE_MOCK_DATA) {
    const newReq: TestRequest = {
      id: `tr-${Date.now()}`,
      ...payload,
      created_at: new Date().toISOString(),
    };
    MOCK_TEST_REQUESTS.push(newReq);
    await logActivity({
      user_id: currentUser?.id,
      user_name: currentUser?.full_name || "Unknown User",
      encryption_key: currentUser?.encryption_key || "",
      action: "edit",
      resource: `Test Request - ${payload.patient_name}`,
      resource_type: "Test Request",
      description: `Created test request for ${payload.patient_name} with ${payload.requested_tests.length} test(s)`,
    });
    return newReq;
  }

  const { data, error } = await supabase
    .from("test_requests")
    .insert([payload])
    .select();
  if (error) {
    console.error("Error adding test request:", error);
    return null;
  }
  if (data?.[0]) {
    await logActivity({
      user_id: currentUser?.id,
      user_name: currentUser?.full_name || "Unknown User",
      encryption_key: currentUser?.encryption_key || "",
      action: "edit",
      resource: `Test Request - ${payload.patient_name}`,
      resource_type: "Test Request",
      description: `Created test request for ${payload.patient_name} with ${payload.requested_tests.length} test(s)`,
    });
  }
  return data?.[0] || null;
};

const updateTestRequestStatus = async (
  id: string,
  status: TestRequest["status"],
  currentUser?: any
): Promise<boolean> => {
  if (USE_MOCK_DATA) {
    const idx = MOCK_TEST_REQUESTS.findIndex((r) => r.id === id);
    if (idx !== -1) MOCK_TEST_REQUESTS[idx].status = status;
    return true;
  }
  const { error } = await supabase
    .from("test_requests")
    .update({ status })
    .eq("id", id);
  if (error) {
    console.error("Error updating test request:", error);
    return false;
  }
  return true;
};

const deleteTestRequest = async (
  id: string,
  currentUser?: any
): Promise<boolean> => {
  if (USE_MOCK_DATA) {
    const idx = MOCK_TEST_REQUESTS.findIndex((r) => r.id === id);
    if (idx !== -1) {
      const req = MOCK_TEST_REQUESTS[idx];
      MOCK_TEST_REQUESTS.splice(idx, 1);
      await logActivity({
        user_id: currentUser?.id,
        user_name: currentUser?.full_name || "Unknown User",
        encryption_key: currentUser?.encryption_key || "",
        action: "delete",
        resource: `Test Request - ${req.patient_name}`,
        resource_type: "Test Request",
        description: `Deleted test request for ${req.patient_name}`,
      });
    }
    return true;
  }
  const { data: reqData } = await supabase
    .from("test_requests")
    .select("patient_name")
    .eq("id", id)
    .single();
  const { error } = await supabase
    .from("test_requests")
    .delete()
    .eq("id", id);
  if (error) {
    console.error("Error deleting test request:", error);
    return false;
  }
  if (reqData) {
    await logActivity({
      user_id: currentUser?.id,
      user_name: currentUser?.full_name || "Unknown User",
      encryption_key: currentUser?.encryption_key || "",
      action: "delete",
      resource: `Test Request - ${reqData.patient_name}`,
      resource_type: "Test Request",
      description: `Deleted test request for ${reqData.patient_name}`,
    });
  }
  return true;
};

// ─── Main Component ───────────────────────────────────────────────────────────

export default function TestRequestPage() {
  const { user } = useAuth();
  const runBusy = useBusy();

  // Data
  const [patients, setPatients] = useState<Patient[]>([]);
  const [testRequests, setTestRequests] = useState<TestRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Form visibility
  const [showForm, setShowForm] = useState(false);

  // Form fields
  const [patientSearch, setPatientSearch] = useState("");
  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [showPatientDropdown, setShowPatientDropdown] = useState(false);
  const [physician, setPhysician] = useState("");
  const [physicianDoctorId, setPhysicianDoctorId] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [selectedSection, setSelectedSection] = useState(LAB_SECTIONS[0]);
  const [requestedTests, setRequestedTests] = useState<RequestedTest[]>([]);

  // Filters
  const [filterStatus, setFilterStatus] = useState("");
  const [filterSearch, setFilterSearch] = useState("");
  const [requestSort, setRequestSort] = useSortPreference("test-request");

  // Expand row
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Delete confirm
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [hasResults, setHasResults] = useState<Set<string>>(new Set());
  const [hasPaidBill, setHasPaidBill] = useState<Set<string>>(new Set());
  const [rowError, setRowError] = useState<string | null>(null);

  // ── Animations ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = `
      @keyframes fadeInSlideUp {
        from { opacity: 0; transform: translateY(20px); }
        to   { opacity: 1; transform: translateY(0); }
      }
      @keyframes fadeInScale {
        from { opacity: 0; transform: scale(0.95); }
        to   { opacity: 1; transform: scale(1); }
      }
      @keyframes fadeIn {
        from { opacity: 0; }
        to   { opacity: 1; }
      }
    `;
    document.head.appendChild(style);
    return () => { document.head.removeChild(style); };
  }, []);

  // ── Load data ────────────────────────────────────────────────────────────────
  useEffect(() => {
    loadData();

    // Re-fetch patients when window regains focus — catches redirect from Patients page
    const handleFocus = () => {
      fetchPatients().then((pts) => setPatients(pts || []));
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, []);

  const loadData = async () => {
    setLoading(true);
    const [pts, reqs] = await Promise.all([
      fetchPatients(),
      fetchTestRequests(),
    ]);
    setPatients(pts || []);
    setTestRequests(reqs);
    // Which requests already have results or paid bills (limits Cancel/Delete)
    if (!USE_MOCK_DATA) {
      const [{ data: res }, { data: bills }] = await Promise.all([
        supabase.from("test_results").select("test_request_id"),
        supabase.from("billing").select("test_request_id, status"),
      ]);
      setHasResults(new Set((res || []).map((r: any) => r.test_request_id).filter(Boolean)));
      setHasPaidBill(new Set((bills || []).filter((b: any) => b.status === "paid").map((b: any) => b.test_request_id).filter(Boolean)));
    }
    setLoading(false);
  };

  // Reload patients every time the form is opened (catches newly registered patients)
  useEffect(() => {
    if (showForm) {
      fetchPatients().then((pts) => setPatients(pts || []));
    }
  }, [showForm]);

  // ── Patient search ───────────────────────────────────────────────────────────
  const filteredPatients = patients.filter((p) =>
    getPatientFullName(p)
      .toLowerCase()
      .includes(patientSearch.toLowerCase())
  );

  // ── Test selection ───────────────────────────────────────────────────────────
  const addTest = (testName: string) => {
    if (
      requestedTests.some(
        (t) => t.test_name === testName && t.section === selectedSection
      )
    )
      return;
    setRequestedTests([
      ...requestedTests,
      { section: selectedSection, test_name: testName },
    ]);
  };

  const removeTest = (index: number) => {
    setRequestedTests(requestedTests.filter((_, i) => i !== index));
  };

  // ── Submit ───────────────────────────────────────────────────────────────────
  const handleSubmit = async () => {
    if (!selectedPatient || !physician.trim() || requestedTests.length === 0)
      return;

    setSubmitting(true);
    setSubmitError(null);

    // C3: don't request a test the patient already has on an open request
    const dupes = await findAlreadyRequested(selectedPatient.id, requestedTests);
    if (dupes.length) {
      setSubmitting(false);
      setSubmitError(`Already requested and still open for this patient: ${dupes.join(", ")}. Remove them or finish the existing request.`);
      return;
    }

    // Every requested test must have a price (Admin → Test Prices)
    const { priced, missing } = await priceRequestedTests(requestedTests);
    if (missing.length) {
      setSubmitting(false);
      setSubmitError(`No price is set for: ${missing.join(", ")}. Ask the administrator to set it in Admin → Test Prices.`);
      return;
    }

    const payload = {
      patient_id: selectedPatient.id,
      patient_name: getPatientFullName(selectedPatient),
      requesting_physician: physician.trim(),
      // Only send doctor_id when a predefined doctor was picked (column added by migration 001)
      ...(physicianDoctorId ? { doctor_id: physicianDoctorId } : {}),
      requested_tests: requestedTests,
      sample_collection_datetime: new Date().toISOString(),
      status: "pending" as const,
      notes: notes.trim() || undefined,
      created_by: user?.full_name || user?.email || "Unknown",
    };

    const result = await addTestRequest(payload, user);

    if (!result) {
      setSubmitting(false);
      setSubmitError("Failed to submit. Please try again.");
      return;
    }

    // ── Auto-create billing records for each requested test ──────────────
    for (const t of priced) {
      const price = t.price as number;
      await addBilling({
        patient_id: selectedPatient.id,
        test_request_id: result.id,
        patient_name: payload.patient_name,
        test_name: t.test_name,
        section: t.section,
        amount: price,
        description: `Lab test: ${t.test_name}`,
      });
    }

    setSubmitting(false);
    resetForm();
    loadData();
  };

  const resetForm = () => {
    setShowForm(false);
    setSelectedPatient(null);
    setPatientSearch("");
    setPhysician("");
    setPhysicianDoctorId(null);
    setNotes("");
    setRequestedTests([]);
    setSelectedSection(LAB_SECTIONS[0]);
    setSubmitError(null);
    setShowPatientDropdown(false);
  };

  // ── Status update ────────────────────────────────────────────────────────────
  // Only "cancelled" is set by hand now; pending/in progress/completed follow the results.
  const handleStatusUpdate = async (
    id: string,
    status: TestRequest["status"]
  ) => {
    return await runBusy(status === "cancelled" ? "Cancelling request…" : "Updating request…", async () => {
      if (status === "cancelled") {
        if (hasResults.has(id)) {
          setRowError("This request already has results, so it can't be cancelled.");
          return;
        }
        // The patient shouldn't owe for cancelled tests
        if (!USE_MOCK_DATA) {
          await supabase.from("billing").delete().eq("test_request_id", id).eq("status", "unpaid");
        }
      }
      setRowError(null);
      await updateTestRequestStatus(id, status, user);
      setTestRequests((prev) =>
        prev.map((r) => (r.id === id ? { ...r, status } : r))
      );
    });
  };

  // ── Delete ───────────────────────────────────────────────────────────────────
  const handleDelete = async (id: string) => {
    return await runBusy("Deleting request…", async () => {
      if (hasResults.has(id) || hasPaidBill.has(id)) {
        setRowError("Requests with results or paid bills can't be deleted. Cancel it instead if no results exist.");
        setDeleteConfirmId(null);
        return;
      }
      if (!USE_MOCK_DATA) {
        await supabase.from("billing").delete().eq("test_request_id", id).eq("status", "unpaid");
      }
      setRowError(null);
      await deleteTestRequest(id, user);
      setTestRequests((prev) => prev.filter((r) => r.id !== id));
      setDeleteConfirmId(null);
      if (expandedId === id) setExpandedId(null);
    });
  };

  // ── Filtered list ─────────────────────────────────────────────────────────────
  const filteredRequests = sortRecords(testRequests, requestSort, (r: any) => r.patient_name, (r: any) => r.created_at).filter((r) => {
    if (filterStatus && r.status !== filterStatus) return false;
    if (
      filterSearch &&
      !r.patient_name.toLowerCase().includes(filterSearch.toLowerCase()) &&
      !r.requesting_physician
        .toLowerCase()
        .includes(filterSearch.toLowerCase())
    )
      return false;
    return true;
  });

  // ── Shared input class ────────────────────────────────────────────────────────
  const inputCls =
    "w-full px-4 py-2 border border-gray-300 rounded-lg text-gray-800 focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none transition bg-white";

  // ─────────────────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-8" style={{ animation: "fadeIn 0.5s ease-out" }}>

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div
        className="flex items-center justify-between"
        style={{ animation: "fadeInSlideUp 0.6s ease-out 0.1s both" }}
      >
        <div>
          <h1 className="text-3xl font-bold text-gray-800">Test Requests</h1>
          <p className="text-gray-600 text-sm mt-1">
            Manage and create laboratory test requests for patients
          </p>
        </div>
        {!showForm && (
          <div className="flex items-center gap-3">
            <button
              onClick={() => fetchPatients().then((pts) => setPatients(pts || []))}
              className="px-4 py-3 border-2 border-[#3B6255] text-[#3B6255] rounded-lg hover:bg-[#F0F4F1] transition font-semibold flex items-center gap-2"
              title="Refresh patient list"
            >
              <Loader className="w-4 h-4" />
              Refresh
            </button>
            <button
              onClick={() => setShowForm(true)}
              className="px-6 py-3 bg-gradient-to-r from-[#3B6255] to-green-900 text-white rounded-lg hover:shadow-lg transition font-semibold flex items-center gap-2"
            >
              <Plus className="w-5 h-5" />
              New Test Request
            </button>
          </div>
        )}
      </div>

      {/* ── Stats ──────────────────────────────────────────────────────────── */}
      <div
        className="grid grid-cols-2 md:grid-cols-4 gap-4"
        style={{ animation: "fadeInSlideUp 0.6s ease-out 0.2s both" }}
      >
        {(["pending", "in_progress", "completed", "cancelled"] as const).map(
          (status, i) => {
            const count = testRequests.filter(
              (r) => r.status === status
            ).length;
            const cfg = STATUS_CONFIG[status];
            const icons = [Clock, Loader, CheckCircle, XCircle];
            const Icon = icons[i];
            return (
              <div
                key={status}
                className={`bg-gradient-to-br ${cfg.gradient} text-white rounded-lg shadow-lg p-5`}
                style={{
                  animation: `fadeInScale 0.5s ease-out ${0.25 + i * 0.05}s both`,
                }}
              >
                <Icon className="w-7 h-7 mb-3 opacity-90" />
                <p className="text-sm opacity-90">{cfg.label}</p>
                <p className="text-3xl font-bold">{count}</p>
              </div>
            );
          }
        )}
      </div>

      {/* ── New Request Form ───────────────────────────────────────────────── */}
      {showForm && (
        <div
          className="bg-white rounded-lg shadow-lg p-8 border-l-4 border-[#3B6255]"
          style={{ animation: "fadeInScale 0.4s ease-out" }}
        >
          <h2 className="text-xl font-bold text-gray-800 mb-6 flex items-center gap-2">
            <ClipboardList className="w-5 h-5 text-[#3B6255]" />
            New Test Request
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-6">

            {/* Patient Search */}
            <div className="relative">
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                <User className="w-4 h-4 inline mr-1" />
                Patient <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  type="text"
                  value={
                    selectedPatient
                      ? getPatientFullName(selectedPatient)
                      : patientSearch
                  }
                  onChange={(e) => {
                    setPatientSearch(e.target.value);
                    setSelectedPatient(null);
                    setShowPatientDropdown(true);
                  }}
                  onFocus={() => setShowPatientDropdown(true)}
                  onBlur={() =>
                    setTimeout(() => setShowPatientDropdown(false), 150)
                  }
                  placeholder="Search patient name..."
                  className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg text-gray-800 focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none transition bg-white"
                />
              </div>
              {showPatientDropdown && !selectedPatient && (
                <div className="absolute z-20 w-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl max-h-48 overflow-y-auto">
                  {filteredPatients.length === 0 ? (
                    <div className="px-4 py-3 text-sm text-gray-500">
                      <p>No patients found.</p>
                      <p className="text-xs mt-1 text-[#3B6255]">
                        If a patient was just registered, close this form and click <strong>Refresh</strong>.
                      </p>
                    </div>
                  ) : (
                    filteredPatients.slice(0, 10).map((p) => (
                      <button
                        key={p.id}
                        onMouseDown={() => {
                          setSelectedPatient(p);
                          setPatientSearch(getPatientFullName(p));
                          setShowPatientDropdown(false);
                        }}
                        className="w-full px-4 py-3 text-left hover:bg-[#F0F4F1] transition text-sm border-b border-gray-100 last:border-0"
                      >
                        <p className="font-medium text-gray-800">
                          {getPatientFullName(p)}
                        </p>
                        <p className="text-xs text-gray-500">
                          {p.patient_id_no && `ID: ${p.patient_id_no}`}
                          {p.birthdate &&
                            ` · DOB: ${new Date(p.birthdate).toLocaleDateString("en-US")}`}
                          {p.sex && ` · ${p.sex}`}
                        </p>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>

            {/* Requesting Physician */}
            <PhysicianPicker
              area={selectedPatient ? { barangay: selectedPatient.address_barangay, municipality: selectedPatient.municipality, province: selectedPatient.province } : null}
              value={{ doctorId: physicianDoctorId, name: physician }}
              onChange={(v) => { setPhysicianDoctorId(v.doctorId); setPhysician(v.name); }}
              className={inputCls}
            />

            {/* Notes */}
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Notes{" "}
                <span className="text-gray-400 font-normal">(optional)</span>
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Fasting required, STAT request..."
                className={inputCls}
              />
            </div>
          </div>

          {/* Test Selection */}
          <div className="border border-gray-200 rounded-lg p-5 mb-6">
            <h3 className="text-sm font-bold text-gray-700 mb-4 flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#3B6255]" />
              Select Tests <span className="text-red-500">*</span>
            </h3>

            {/* Section Tabs */}
            <div className="flex flex-wrap gap-2 mb-4">
              {LAB_SECTIONS.map((section) => (
                <button
                  key={section}
                  onClick={() => setSelectedSection(section)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    selectedSection === section
                      ? "bg-[#3B6255] text-white"
                      : "bg-gray-100 text-gray-600 hover:bg-[#CBDED3] hover:text-[#3B6255]"
                  }`}
                >
                  {section}
                </button>
              ))}
            </div>

            {/* Tests Grid */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2 mb-5">
              {(TESTS_BY_SECTION[selectedSection] || []).map((test) => {
                const alreadyAdded = requestedTests.some(
                  (t) =>
                    t.test_name === test && t.section === selectedSection
                );
                return (
                  <button
                    key={test}
                    onClick={() => addTest(test)}
                    disabled={alreadyAdded}
                    className={`px-3 py-2 rounded-lg text-xs font-medium text-left transition border ${
                      alreadyAdded
                        ? "bg-[#CBDED3] text-[#3B6255] border-[#3B6255] cursor-default"
                        : "bg-white text-gray-700 border-gray-200 hover:border-[#3B6255] hover:bg-[#F0F4F1]"
                    }`}
                  >
                    {alreadyAdded ? (
                      <Check className="w-3 h-3 inline mr-1" />
                    ) : (
                      <span className="mr-1">+</span>
                    )}
                    {test}
                  </button>
                );
              })}
            </div>

            {/* Selected Tests */}
            {requestedTests.length > 0 && (
              <div>
                <p className="text-xs font-bold text-gray-500 mb-2 uppercase tracking-wide">
                  Selected Tests ({requestedTests.length})
                </p>
                <div className="flex flex-wrap gap-2">
                  {requestedTests.map((t, i) => (
                    <span
                      key={i}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-[#3B6255] text-white rounded-full text-xs font-medium"
                    >
                      <span className="opacity-60 text-[10px] uppercase">
                        {t.section.split(" ")[0]}
                      </span>
                      <span>{t.test_name}</span>
                      <button
                        onClick={() => removeTest(i)}
                        className="ml-1 opacity-70 hover:opacity-100 transition text-sm leading-none"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Validation message */}
          {submitError && (
            <p className="text-sm text-red-600 mb-4 bg-red-50 px-4 py-2 rounded-lg border border-red-200">
              <span className="inline-flex items-start gap-2"><XCircle className="w-4 h-4 mt-0.5 flex-shrink-0" /><span>{submitError}</span></span>
            </p>
          )}
          {(!selectedPatient ||
            !physician.trim() ||
            requestedTests.length === 0) && (
            <p className="text-xs text-gray-500 mb-4">
              <span className="text-red-500">*</span> Patient, requesting
              physician, and at least one test are required.
            </p>
          )}

          {/* Action Buttons */}
          <div className="flex gap-4">
            <button
              onClick={handleSubmit}
              disabled={
                submitting ||
                !selectedPatient ||
                !physician.trim() ||
                requestedTests.length === 0
              }
              className="flex-1 px-6 py-3 bg-gradient-to-r from-[#3B6255] to-green-900 text-white rounded-lg hover:shadow-lg transition font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting ? (
                <Loader className="w-5 h-5 animate-spin" />
              ) : (
                <CheckCircle className="w-5 h-5" />
              )}
              {submitting ? "Submitting..." : "Submit Test Request"}
            </button>
            <button
              onClick={resetForm}
              disabled={submitting}
              className="flex-1 px-6 py-3 border-2 border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50 transition font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ── Filters ───────────────────────────────────────────────────────── */}
      <div
        className="bg-white rounded-lg shadow-lg p-6"
        style={{ animation: "fadeInSlideUp 0.6s ease-out 0.4s both" }}
      >
        <h2 className="text-lg font-bold text-gray-800 mb-4">
          Filter Records
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Filter by Status
            </label>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className={inputCls}
            >
              <option value="">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Search Patient / Physician
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
              <input
                type="text"
                value={filterSearch}
                onChange={(e) => setFilterSearch(e.target.value)}
                placeholder="Search by name..."
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg text-gray-800 focus:ring-2 focus:ring-[#3B6255] focus:border-transparent outline-none transition bg-white"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-2">
              Sort by
            </label>
            <SortSelect value={requestSort} onChange={setRequestSort} />
          </div>
        </div>
      </div>

      {rowError && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm flex justify-between gap-4">
          <span>{rowError}</span>
          <button onClick={() => setRowError(null)} className="font-bold" aria-label="Dismiss"><X className="w-4 h-4 flex-shrink-0" /></button>
        </div>
      )}

      {/* ── Requests Table ────────────────────────────────────────────────── */}
      <div
        className="bg-white rounded-lg shadow-lg overflow-hidden"
        style={{ animation: "fadeInSlideUp 0.6s ease-out 0.5s both" }}
      >
        <div className="px-8 py-6 border-b border-gray-200">
          <h2 className="text-2xl font-bold text-gray-800">
            Test Request Records ({filteredRequests.length})
          </h2>
        </div>

        {loading ? (
          <div className="flex items-center justify-center h-48">
            <Loader className="w-8 h-8 text-[#3B6255] animate-spin" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b-2 border-gray-200">
                <tr>
                  <th className="text-left py-4 px-6 font-semibold text-gray-700">
                    Patient
                  </th>
                  <th className="text-left py-4 px-6 font-semibold text-gray-700">
                    Physician
                  </th>
                  <th className="text-left py-4 px-6 font-semibold text-gray-700">
                    Tests
                  </th>
                  <th className="text-left py-4 px-6 font-semibold text-gray-700">
                    Status
                  </th>
                  <th className="text-left py-4 px-6 font-semibold text-gray-700">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.map((req) => {
                  const cfg = STATUS_CONFIG[req.status];
                  const isExpanded = expandedId === req.id;
                  return (
                    <React.Fragment key={req.id}>
                      <tr
                        className="border-b border-gray-100 hover:bg-[#F0F4F1] transition cursor-pointer"
                        onClick={() =>
                          setExpandedId(isExpanded ? null : req.id)
                        }
                      >
                        <td className="py-4 px-6 font-medium text-gray-800">
                          {req.patient_name}
                        </td>
                        <td className="py-4 px-6 text-gray-600 text-sm">
                          {req.requesting_physician}
                        </td>
                        <td className="py-4 px-6">
                          <span className="px-2 py-1 bg-[#CBDED3] text-[#3B6255] rounded-full text-xs font-semibold">
                            {req.requested_tests?.length ?? 0} test
                            {(req.requested_tests?.length ?? 0) !== 1
                              ? "s"
                              : ""}
                          </span>
                        </td>
                        <td className="py-4 px-6">
                          <span
                            className={`px-3 py-1 rounded-full text-xs font-semibold ${cfg.color}`}
                          >
                            {cfg.label}
                          </span>
                        </td>
                        <td
                          className="py-4 px-6"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center gap-2">
                            {/* Status moves automatically from the results; only Cancel is manual */}
                            {(req.status === "pending" || req.status === "in_progress") &&
                              !hasResults.has(req.id) && (
                              <button
                                onClick={() =>
                                  handleStatusUpdate(req.id, "cancelled")
                                }
                                className="px-3 py-1 bg-red-100 text-red-700 rounded-lg text-xs font-semibold hover:bg-red-200 transition"
                              >
                                Cancel
                              </button>
                            )}
                            {/* Delete (only when no results and no paid bills) */}
                            {hasResults.has(req.id) || hasPaidBill.has(req.id) ? null : deleteConfirmId === req.id ? (
                              <div className="flex items-center gap-1">
                                <button
                                  onClick={() => handleDelete(req.id)}
                                  className="px-2 py-1 bg-red-600 text-white rounded text-xs font-semibold hover:bg-red-700 transition"
                                >
                                  Confirm
                                </button>
                                <button
                                  onClick={() => setDeleteConfirmId(null)}
                                  className="px-2 py-1 bg-gray-200 text-gray-700 rounded text-xs font-semibold hover:bg-gray-300 transition"
                                >
                                  No
                                </button>
                              </div>
                            ) : (
                              <button
                                onClick={() => setDeleteConfirmId(req.id)}
                                className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition"
                                title="Delete request"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                            {/* Expand toggle (the cell stops row clicks, so it needs its own handler) */}
                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : req.id)}
                              aria-expanded={isExpanded}
                              title={isExpanded ? "Hide details" : "Show requested tests and details"}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-[#3B6255] hover:bg-[#E3EDE7] transition"
                            >
                              {isExpanded ? "Hide" : "Details"}
                              {isExpanded ? (
                                <ChevronUp className="w-4 h-4" />
                              ) : (
                                <ChevronDown className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Expanded row */}
                      {isExpanded && (
                        <tr
                          className="bg-[#F8FBF9] border-b border-gray-200"
                        >
                          <td colSpan={5} className="px-8 py-5">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                              <div>
                                <p className="text-xs font-bold text-gray-500 mb-3 uppercase tracking-wide">
                                  Requested Tests (
                                  {req.requested_tests?.length ?? 0})
                                </p>
                                <div className="flex flex-wrap gap-2">
                                  {(req.requested_tests || []).map((t, i) => (
                                    <span
                                      key={i}
                                      className="px-3 py-1.5 bg-white border border-[#CBDED3] text-[#3B6255] rounded-full text-xs font-medium"
                                    >
                                      <span className="text-gray-400 mr-1 uppercase">
                                        [{t.section.split(" ")[0]}]
                                      </span>
                                      {t.test_name}
                                    </span>
                                  ))}
                                </div>
                              </div>
                              <div className="space-y-2 text-sm text-gray-600">
                                <p>
                                  <span className="font-semibold">
                                    Date Requested:
                                  </span>{" "}
                                  {formatDateTime(req.created_at)}
                                </p>
                                {req.created_by && (
                                  <p>
                                    <span className="font-semibold">
                                      Requested by:
                                    </span>{" "}
                                    {req.created_by}
                                  </p>
                                )}
                                {req.notes && (
                                  <p>
                                    <span className="font-semibold">
                                      Notes:
                                    </span>{" "}
                                    {req.notes}
                                  </p>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>

            {filteredRequests.length === 0 && !loading && (
              <div className="p-12 text-center text-gray-500">
                <ClipboardList className="w-12 h-12 mx-auto mb-3 opacity-30" />
                <p>No test requests found</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── Workflow Note ─────────────────────────────────────────────────── */}
      <div className="bg-[#CBDED3] border-l-4 border-[#3B6255] p-6 rounded-lg">
        <h3 className="font-semibold text-[#3B6255] mb-2">
          <span className="inline-flex items-center gap-2"><ClipboardList className="w-4 h-4 flex-shrink-0" />Workflow Reminder</span>
        </h3>
        <ul className="text-sm text-[#3B6255] space-y-1 list-disc list-inside">
          <li>
            Test Requests must be submitted before proceeding to Billing
          </li>
          <li>
            Each request records the patient, physician, tests, and sample
            collection time
          </li>
          <li>Status flow: Pending → In Progress → Completed</li>
          <li>
            Cancelled requests cannot be reactivated — create a new request
            instead
          </li>
        </ul>
      </div>
    </div>
  );
}