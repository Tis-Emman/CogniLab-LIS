"use client";

/**
 * The printed CogniLab laboratory report, shared by Report Generation (MedTech)
 * and the Doctor portal preview, so both always show the same layout.
 */

import React, { forwardRef, useEffect, useState } from "react";
import { formatLicense } from "@/lib/userInput";
import { LAB_NAME, SERVICE_AREA } from "@/config/constants";
import { ABNORMAL_ARROW, classifyResult, formatRange, rangeFor, useReferenceRanges } from "@/lib/abnormal";

const DROPDOWN_TESTS = [
  "ABO Blood Typing","Rh Typing","Crossmatching","Antibody Screening",
  "Infectious Disease Screening","Culture","Sensitivity","Sensitivity (Antibiogram)",
  "Gram Staining","India Ink","Wet Mount","KOH Mount","Pregnancy Test (hCG)",
  "Pregnancy Test (PT)","Fecal Occult Blood Test","Fecal Occult Blood Test (FOBT)",
  "Fecalysis - Ova or Parasite","Routine Fecalysis (FA)","UA Color","UA Transparency",
  "UA Protein/Glucose","UA Bilirubin/Ketone","UA Bacteria/Casts/Crystals",
  "Preliminary Report","Final Report",
];

const shouldShowReferenceRange = (testName: string): boolean =>
  !DROPDOWN_TESTS.includes(testName);

export const PATHOLOGIST = {
  displayName: "Elizabeth E. Chua, MD, FPSP",
  license: "Lic. #00078301",
  signatureFile: "elizabeth-chua-signature.png",
};

/** A MedTech who signs the report. */
export interface Signatory {
  id: string;
  displayName: string;
  license: string;
  /** Older signature image in public/signatures (file name) */
  signatureFile: string;
  /** Uploaded signature (PNG data URL, migration 016); shown instead of signatureFile */
  signatureImage?: string | null;
}

export interface ReportData {
  patientId: string;
  patientName: string;
  age: number;
  sex: string;
  birthdate: string;
  municipality: string;
  province: string;
  address: string;
  physician: string;
  dateRequested: string;
  dateReceived: string;
  tests: Array<{ section: string; name: string; result: string; referenceRange: string; unit: string; }>;
  billingStatus: "paid" | "unpaid";
  dateReleased: string;
}

function groupTestsBySection(tests: ReportData["tests"]) {
  const map: Record<string, ReportData["tests"]> = {};
  for (const t of tests) {
    if (!map[t.section]) map[t.section] = [];
    map[t.section].push(t);
  }
  return map;
}

export const formatReportDate = (d: Date) =>
  `${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}-${d.getFullYear()}`;

export const formatReportDateTime = (d: Date) => {
  const h = d.getHours();
  const h12 = h % 12 || 12;
  const ampm = h >= 12 ? "PM" : "AM";
  return `${formatReportDate(d)} ${String(h12).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")} ${ampm}`;
};

// ── A4 page layout ───────────────────────────────────────────────────────────
// Screen: one A4-shaped sheet; signatures and footer sit at the bottom.
// Print / Save as PDF: A4 pages. The footer (lab, patient, Lab No., confidentiality)
// repeats on every page, "Page X of Y" is printed in the page margin, the table
// headings repeat when results continue, and the signatures come once, at the
// end (at the bottom of a one-page report). Page numbers need a recent
// Chrome / Edge; older browsers leave them out.
const PAGE_MARGIN = { top: 12, side: 12, bottom: 14 }; // mm
const PRINT_FOOTER_MM = 18; // room for the repeated footer
const REPORT_PRINT_CSS = `
@page {
  size: A4;
  margin: ${PAGE_MARGIN.top}mm ${PAGE_MARGIN.side}mm ${PAGE_MARGIN.bottom}mm;
  @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5pt Arial, sans-serif; color: #555; }
}
.lr-footer-print { display: none; }
@media print {
  #report-content { box-shadow: none !important; width: auto !important; }
  .lr-page { min-height: calc(297mm - ${PAGE_MARGIN.top + PAGE_MARGIN.bottom + PRINT_FOOTER_MM}mm) !important; padding: 0 !important; }
  .lr-footer-screen { display: none !important; }
  .lr-footer-print { display: table-footer-group !important; }
  .lr-sign { break-inside: avoid; page-break-inside: avoid; }
  .lr-results tr { break-inside: avoid; page-break-inside: avoid; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`;

interface LabReportDocumentProps {
  report: ReportData;
  encoder: Signatory | null;
  qualityChecker: Signatory | null;
  /** Pathologist (from Admin → Users); defaults to PATHOLOGIST */
  pathologist?: Signatory | null;
  /** When the report was signed (Save & Release), e.g. "11-29-2026 03:42 PM" */
  signedAt?: string | null;
  /** True while the results are not released yet: shows a DRAFT banner. */
  draft?: boolean;
}

export const LabReportDocument = forwardRef<HTMLDivElement, LabReportDocumentProps>(
  function LabReportDocument({ report, encoder, qualityChecker, pathologist, signedAt, draft = false }, ref) {
    useReferenceRanges(); // flags and sub-line ranges use the laboratory's current list
    const path: Signatory = pathologist ?? { id: "pathologist", ...PATHOLOGIST };
    const footer = (
      <div style={{ borderTop: "1px solid #ccc", paddingTop: "5px", textAlign: "center", fontFamily: "Arial, sans-serif", fontSize: "7.5pt", color: "#666" }}>
        <div style={{ fontWeight: "bold", color: "#444", marginBottom: "2px" }}>
          {LAB_NAME} · {report.patientName} · Lab. No. {report.patientId}
        </div>
        This report is confidential and intended solely for the use of the addressed recipient. Unauthorized access, distribution, or copying is strictly prohibited.
      </div>
    );
    return (
      <div ref={ref} id="report-content" className="bg-white shadow-lg">
        <style>{REPORT_PRINT_CSS}</style>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <tbody>
            <tr>
              <td style={{ padding: 0, verticalAlign: "top" }}>
        <div className="lr-page" style={{ fontFamily: "'Times New Roman', Times, serif", fontSize: "10pt", color: "#000", padding: "24px 28px", minHeight: "297mm", boxSizing: "border-box", display: "flex", flexDirection: "column" }}>

          {draft && (
            <div style={{ border: "2px dashed #b45309", background: "#fffbeb", color: "#92400e", textAlign: "center", fontFamily: "Arial, sans-serif", fontSize: "10pt", fontWeight: "bold", padding: "6px", marginBottom: "10px", letterSpacing: "1px" }}>
              DRAFT — NOT YET RELEASED · Not valid as an official report
            </div>
          )}

          {/* ── HEADER ── */}
          <div style={{ borderBottom: "2px solid #000", paddingBottom: "10px", marginBottom: "8px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
              <img src="/images/logo-mark.png" alt={`${LAB_NAME} logo`} style={{ height: "56px", width: "auto", objectFit: "contain" }} onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
              <div>
                <div style={{ fontSize: "18pt", fontWeight: "900", letterSpacing: "0.5px", fontFamily: "Arial, sans-serif" }}>{LAB_NAME}</div>
                <div style={{ fontSize: "9pt", color: "#444", fontFamily: "Arial, sans-serif" }}>{SERVICE_AREA.city}, {SERVICE_AREA.province} · Professional Medical Testing Services</div>
              </div>
              <div style={{ marginLeft: "auto", textAlign: "right", fontSize: "8.5pt", fontFamily: "Arial, sans-serif" }}>
                <div style={{ fontWeight: "bold" }}>Lab. Number: {report.patientId}</div>
                <div>Birthdate: {report.birthdate}</div>
                <div>Dispatch: ONLINE/PICK-UP</div>
              </div>
            </div>
          </div>

          {/* ── PATIENT INFO BLOCK ── */}
          <div style={{ borderBottom: "1px solid #aaa", paddingBottom: "8px", marginBottom: "10px", fontFamily: "Arial, sans-serif", fontSize: "9pt" }}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <tbody>
                <tr>
                  <td style={{ width: "12%", color: "#555", paddingBottom: "3px" }}>Name</td>
                  <td style={{ width: "1%" }}>:</td>
                  <td style={{ width: "37%", fontWeight: "bold", paddingBottom: "3px" }}>{report.patientName}</td>
                  <td style={{ width: "12%", color: "#555", paddingBottom: "3px" }}>Lab. Number</td>
                  <td style={{ width: "1%" }}>:</td>
                  <td style={{ fontWeight: "bold", paddingBottom: "3px" }}>{report.patientId}</td>
                </tr>
                <tr>
                  <td style={{ color: "#555", paddingBottom: "3px" }}>Age</td>
                  <td>:</td>
                  <td style={{ paddingBottom: "3px" }}>
                    <span style={{ fontWeight: "bold" }}>{report.age}</span>
                    <span style={{ marginLeft: "16px", color: "#555" }}>Sex :</span>
                    <span style={{ fontWeight: "bold", marginLeft: "4px" }}>{report.sex}</span>
                  </td>
                  <td style={{ color: "#555", paddingBottom: "3px" }}>Birthdate</td>
                  <td>:</td>
                  <td style={{ paddingBottom: "3px" }}>{report.birthdate}</td>
                </tr>
                <tr>
                  <td style={{ color: "#555", paddingBottom: "3px" }}>Source</td>
                  <td>:</td>
                  <td style={{ paddingBottom: "3px", fontWeight: "bold" }}>{report.address || "N/A"}</td>
                  <td style={{ color: "#555", paddingBottom: "3px" }}>Dispatch</td>
                  <td>:</td>
                  <td style={{ paddingBottom: "3px" }}>ONLINE/PICK-UP</td>
                </tr>
                <tr>
                  <td style={{ color: "#555", paddingBottom: "3px" }}>Clinician</td>
                  <td>:</td>
                  <td style={{ paddingBottom: "3px" }}>{report.physician}</td>
                  <td style={{ color: "#555", paddingBottom: "3px" }}>Released</td>
                  <td>:</td>
                  <td style={{ paddingBottom: "3px" }}>{report.dateReleased || "Not yet released"}</td>
                </tr>
                <tr>
                  <td style={{ color: "#555" }}>Date Requested</td>
                  <td>:</td>
                  <td>{report.dateRequested}</td>
                  <td style={{ color: "#555" }}>Received</td>
                  <td>:</td>
                  <td>{report.dateReceived}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* ── TEST RESULTS TABLE (4-column: Test Name | Result | Normal Range | Units) ── */}
          {(() => {
            const grouped = groupTestsBySection(report.tests);

            interface FlatRow {
              label: string;
              result: string;
              referenceRange: string;
              unit: string;
              isGroupHeader?: boolean;
              indent?: boolean;
            }

            const buildRows = (): { section: string; rows: FlatRow[] }[] => {
              return Object.entries(grouped).map(([section, tests]) => {
                const rows: FlatRow[] = [];
                for (const test of tests) {
                  const isMultiline = test.result.includes("\n");
                  if (isMultiline) {
                    rows.push({ label: test.name, result: "", referenceRange: "", unit: "", isGroupHeader: true });
                    const lines = test.result.split("\n");
                    for (const line of lines) {
                      const colonIdx = line.indexOf(":");
                      if (colonIdx === -1) { rows.push({ label: line, result: "", referenceRange: "", unit: "", indent: true }); continue; }
                      const subLabel = line.slice(0, colonIdx).trim();
                      const val = line.slice(colonIdx + 1).trim();
                      // Sub-line ranges come from the laboratory's list (lib/abnormal.ts)
                      const subRef = rangeFor(subLabel);
                      const subRangeStr = formatRange(subRef).replace(" - ", " – ");
                      const subUnit = subRef?.unit || test.unit || "";
                      rows.push({ label: subLabel, result: val, referenceRange: subRangeStr, unit: subUnit, indent: true });
                    }
                  } else {
                    rows.push({ label: test.name, result: test.result, referenceRange: test.referenceRange || "", unit: test.unit || "" });
                  }
                }
                return { section, rows };
              });
            };

            const allSections = buildRows();

            return (
              <table className="lr-results" style={{ width: "100%", borderCollapse: "collapse", fontFamily: "Arial, sans-serif", fontSize: "9.5pt", marginBottom: "12px" }}>
                <thead>
                  <tr style={{ borderBottom: "1.5px solid #000", borderTop: "1.5px solid #000" }}>
                    <th style={{ textAlign: "left",   padding: "5px 8px", fontWeight: "bold", width: "40%" }}>Test Name</th>
                    <th style={{ textAlign: "center", padding: "5px 8px", fontWeight: "bold", width: "15%" }}>Result</th>
                    <th style={{ textAlign: "center", padding: "5px 8px", fontWeight: "bold", width: "30%" }}>Normal Range</th>
                    <th style={{ textAlign: "center", padding: "5px 8px", fontWeight: "bold", width: "15%" }}>Units</th>
                  </tr>
                </thead>
                <tbody>
                  {allSections.map(({ section, rows }) => (
                    <React.Fragment key={`sec-${section}`}>
                      <tr>
                        <td colSpan={4} style={{ paddingTop: "10px", paddingBottom: "3px", paddingLeft: "6px", fontWeight: "bold", fontSize: "9.5pt", borderBottom: "1px solid #bbb", color: "#222" }}>
                          {section}
                        </td>
                      </tr>
                      {rows.map((row, ri) => {
                        if (row.isGroupHeader) {
                          return (
                            <tr key={`gh-${ri}`}>
                              <td colSpan={4} style={{ paddingLeft: "10px", paddingTop: "6px", paddingBottom: "2px", fontWeight: "bold", fontSize: "9pt", color: "#333" }}>
                                {row.label}
                              </td>
                            </tr>
                          );
                        }
                        // ↑ high, ↑↑ alert value high, ↓ low, ↓↓ alert value low (see LEGEND)
                        const abnormal = row.result ? classifyResult(row.result, row.label, row.referenceRange) : "normal";
                        const isHigh = abnormal === "high" || abnormal === "alert-high";
                        const isLow  = abnormal === "low" || abnormal === "alert-low";
                        const isAlertValue = abnormal === "alert-high" || abnormal === "alert-low";
                        const resultColor = abnormal === "alert-high" ? "#991b1b" : abnormal === "alert-low" ? "#1e3a8a" : isHigh ? "#dc2626" : isLow ? "#2563eb" : "inherit";
                        const arrow = ABNORMAL_ARROW[abnormal] ? ` ${ABNORMAL_ARROW[abnormal]}` : "";
                        return (
                          <tr key={`row-${ri}`} style={{ borderBottom: "1px solid #e8e8e8" }}>
                            <td style={{ paddingLeft: row.indent ? "20px" : "10px", paddingTop: "4px", paddingBottom: "4px" }}>
                              {row.label}
                            </td>
                            <td style={{ textAlign: "center", paddingTop: "4px", paddingBottom: "4px", fontWeight: isAlertValue ? "900" : (isHigh || isLow) ? "700" : "normal", color: resultColor }}>
                              {row.result}{arrow}
                            </td>
                            <td style={{ textAlign: "center", paddingTop: "4px", paddingBottom: "4px", color: "#333" }}>
                              {row.referenceRange || ""}
                            </td>
                            <td style={{ textAlign: "center", paddingTop: "4px", paddingBottom: "4px", color: "#555" }}>
                              {row.unit || ""}
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            );
          })()}

          {/* ── LEGEND ── */}
          {report.tests.some((t) => shouldShowReferenceRange(t.name)) && (
            <div style={{ borderTop: "1.5px solid #000", paddingTop: "6px", marginBottom: "12px", fontFamily: "Arial, sans-serif", fontSize: "8pt", display: "flex", gap: "24px" }}>
              <span><strong>LEGEND:</strong></span>
              <span>↑ - High</span>
              <span>↑↑ - Alert Value High</span>
              <span>↓ - Low</span>
              <span>↓↓ - Alert Value Low</span>
            </div>
          )}

          {/* ── SIGNATURE SECTION (bottom of the sheet; once, at the end when printed) ── */}
          <div className="lr-sign" style={{ marginTop: "auto", borderTop: "1.5px solid #000", paddingTop: "8px", fontFamily: "Arial, sans-serif" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "16px", textAlign: "center" }}>
              <SignatureBlock name={encoder?.displayName ?? ""} license={encoder?.license ?? ""} role="REGISTERED MEDICAL TECHNOLOGIST" signatureFile={encoder?.signatureFile} signatureImage={encoder?.signatureImage} placeholder={!encoder} />
              <SignatureBlock name={qualityChecker?.displayName ?? ""} license={qualityChecker?.license ?? ""} role="REGISTERED MEDICAL TECHNOLOGIST" signatureFile={qualityChecker?.signatureFile} signatureImage={qualityChecker?.signatureImage} placeholder={!qualityChecker} />
              <SignatureBlock name={path.displayName} license={path.license} role="PATHOLOGIST" signatureFile={path.signatureFile} signatureImage={path.signatureImage} />
            </div>
            <div style={{ marginTop: "6px", textAlign: "center", fontSize: "7.5pt", color: "#444", fontStyle: "italic" }}>
              {draft ? "** Draft — not signed **" : signedAt ? `** Electronically signed ${signedAt} **` : "** Report Electronically Signed Out **"}
            </div>
          </div>

          {/* ── FOOTER (screen); when printed, the repeating footer below is used ── */}
          <div className="lr-footer-screen" style={{ marginTop: "10px" }}>{footer}</div>

        </div>
              </td>
            </tr>
          </tbody>
          {/* Repeats at the bottom of every printed page */}
          <tfoot className="lr-footer-print">
            <tr>
              <td style={{ padding: "4px 0 0" }}>{footer}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    );
  },
);

interface SignatureBlockProps {
  name: string;
  license: string;
  role: string;
  signatureFile?: string | null;
  /** Uploaded signature (PNG data URL); used before signatureFile */
  signatureImage?: string | null;
  placeholder?: boolean;
}

function SignatureBlock({ name, license, role, signatureFile, signatureImage, placeholder = false }: SignatureBlockProps) {
  const [imgError, setImgError] = useState(false);
  const src = signatureImage || (signatureFile ? `/signatures/${signatureFile}` : "");
  useEffect(() => { setImgError(false); }, [src]);
  return (
    <div style={{ textAlign: "center", fontSize: "8.5pt", fontFamily: "Arial, sans-serif" }}>
      <div style={{ height: "52px", display: "flex", alignItems: "center", justifyContent: "center", marginBottom: "4px" }}>
        {placeholder ? (
          <span style={{ color: "#aaa", fontStyle: "italic", fontSize: "8pt" }}>No selection</span>
        ) : src && !imgError ? (
          <img src={src} alt={`Signature of ${name}`} style={{ maxHeight: "52px", maxWidth: "100%", objectFit: "contain" }} onError={() => setImgError(true)} />
        ) : (
          <span style={{ color: "#aaa", fontStyle: "italic", fontSize: "8pt" }}>Signature pending</span>
        )}
      </div>
      <div style={{ borderTop: "1px solid #000", paddingTop: "4px" }}></div>
      <div style={{ fontWeight: "bold", fontSize: "8.5pt" }}>{name || "—"}</div>
      <div style={{ color: "#555", fontSize: "7.5pt" }}>{formatLicense(license)}</div>
      <div style={{ fontWeight: "bold", fontSize: "7.5pt", marginTop: "2px", textTransform: "uppercase" }}>{role}</div>
    </div>
  );
}
