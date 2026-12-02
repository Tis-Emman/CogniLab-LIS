-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 024: reference ranges and alert values, with sources.
-- Run after 023. Safe to re-run (never overwrites values the lab already edited).
--
-- Why: reference intervals are laboratory-specific (CLSI EP28-A3c) and critical
-- (alert) values are defined by each laboratory (CLSI GP47). So the values live
-- in the database, where the senior MedTech records WHERE EACH VALUE CAME FROM
-- (e.g. "Precisa critical value policy, approved by the pathologist, Dec 2026"
-- or "Reagent package insert, <analyzer>"), instead of being hard-coded.
--
-- The seed below is CogniLab's built-in starting list (lib/referenceRangeDefaults.json).
-- It has NO source on purpose: every row shows "Source needed" in
-- Reference Ranges until the laboratory confirms it.
--
-- Read: any signed-in user (results, reports and the doctor portal flag values).
-- Change: senior MedTech or admin only.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.reference_ranges (
  test_name    TEXT PRIMARY KEY,
  unit         TEXT,
  ref_min      NUMERIC,
  ref_max      NUMERIC,
  ref_source   TEXT,
  alert_low    NUMERIC,
  alert_high   NUMERIC,
  alert_source TEXT,
  updated_by   TEXT,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT reference_ranges_ref_order   CHECK (ref_min IS NULL OR ref_max IS NULL OR ref_min <= ref_max),
  CONSTRAINT reference_ranges_alert_low   CHECK (alert_low IS NULL OR ref_min IS NULL OR alert_low <= ref_min),
  CONSTRAINT reference_ranges_alert_high  CHECK (alert_high IS NULL OR ref_max IS NULL OR alert_high >= ref_max)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.reference_ranges TO authenticated;
ALTER TABLE public.reference_ranges ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS reference_ranges_read ON public.reference_ranges;
CREATE POLICY reference_ranges_read ON public.reference_ranges FOR SELECT
  USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS reference_ranges_write ON public.reference_ranges;
CREATE POLICY reference_ranges_write ON public.reference_ranges FOR ALL
  USING (public.is_senior_staff() OR public.is_admin())
  WITH CHECK (public.is_senior_staff() OR public.is_admin());

INSERT INTO public.reference_ranges (test_name, unit, ref_min, ref_max, alert_low, alert_high) VALUES
  ('Neutrophils', '%', 45, 75, 20, 90),
  ('Lymphocytes', '%', 16, 46, NULL, NULL),
  ('Monocytes', '%', 4, 11, NULL, NULL),
  ('Eosinophils', '%', 0, 8, NULL, NULL),
  ('Basophils', '%', 0, 3, NULL, NULL),
  ('WBC Count', 'x10^9/L', 5.0, 10.0, 2.0, 30.0),
  ('MCV', 'fL', 80, 100, NULL, NULL),
  ('MCH', 'pg', 27, 31, NULL, NULL),
  ('RDW', '%', 11.5, 14.5, NULL, NULL),
  ('Hemoglobin (Male)', 'g/dL', 14.0, 17.0, 7.0, 20.0),
  ('Hemoglobin (Female)', 'g/dL', 12.0, 15.0, 7.0, 20.0),
  ('Hematocrit (Male)', '%', 40, 54, NULL, NULL),
  ('Hematocrit (Female)', '%', 37, 47, NULL, NULL),
  ('Platelet Count', 'x10^9/L', 150, 450, 50, 1000),
  ('PT', 'seconds', 11.0, 13.5, NULL, 30),
  ('INR', '', 0.8, 1.2, NULL, 4.0),
  ('aPTT', 'seconds', 25.0, 35.0, NULL, 70),
  ('ESR (Male)', 'mm/hr', 0, 15, NULL, NULL),
  ('ESR (Female)', 'mm/hr', 0, 15, NULL, NULL),
  ('ESR', 'mm/hr', 0, 15, NULL, NULL),
  ('HBsAg (Hepa B Surface Ag) - Quantitative', '', NULL, 1.0, NULL, NULL),
  ('Anti-HBs (Quantitative)', 'mIU/mL', 10, NULL, NULL, NULL),
  ('Anti-HCV (Quantitative)', '', NULL, 1.0, NULL, NULL),
  ('Anti-HIV 1 & 2 (Quantitative)', '', NULL, 1.0, NULL, NULL),
  ('Anti-Streptolysin O (ASO) - Adult', 'IU/mL', NULL, 200, NULL, NULL),
  ('Anti-Streptolysin O (ASO) - Child', 'IU/mL', NULL, 150, NULL, NULL),
  ('C3', 'mg/dL', 80, 160, NULL, NULL),
  ('C-Reactive Protein (CRP)', 'mg/L', 0, 10, NULL, NULL),
  ('Rheumatoid Factor (RF)', 'IU/mL', NULL, 14, NULL, NULL),
  ('Random Blood Sugar (RBS)', 'mg/dL', NULL, 140, 50, 400),
  ('Fasting Blood Sugar (FBS)', 'mg/dL', 70, 110, 50, 400),
  ('Oral Glucose Tolerance Test (OGTT) 100g', 'mg/dL', NULL, 140, NULL, NULL),
  ('Oral Glucose Tolerance Test (OGTT) 75g', 'mg/dL', NULL, 140, NULL, NULL),
  ('Oral Glucose Challenge Test (OGCT) 50g', 'mg/dL', NULL, 140, NULL, NULL),
  ('Hemoglobin A1c (HBA1c)', '%', NULL, 5.7, NULL, NULL),
  ('Total Cholesterol', 'mg/dL', NULL, 200, NULL, NULL),
  ('Triglycerides', 'mg/dL', 40, 150, NULL, NULL),
  ('HDL', 'mg/dL', 60, NULL, NULL, NULL),
  ('LDL', 'mg/dL', NULL, 100, NULL, NULL),
  ('Sodium (Na+)', 'mmol/L', 135, 145, 120, 160),
  ('Potassium (K+)', 'mmol/L', 3.4, 5.0, 2.5, 6.5),
  ('Chloride (Cl-)', 'mmol/L', 95, 108, NULL, NULL),
  ('Bicarbonate', 'mEq/L', 22, 28, NULL, NULL),
  ('Calcium – Total (Ca++)', 'mg/dL', 8.5, 10.5, 6.5, 13.0),
  ('Phosphorus', 'mmol/L', 3.0, 4.5, NULL, NULL),
  ('Magnesium (Mg++)', 'mmol/L', 1.8, 3.0, NULL, NULL),
  ('Total Bilirubin', 'mg/dL', 0.0, 1.0, NULL, NULL),
  ('Direct Bilirubin', 'mg/dL', 0.0, 0.4, NULL, NULL),
  ('Indirect Bilirubin', 'mg/dL', 0.2, 0.8, NULL, NULL),
  ('SGOT / AST (Female)', 'U/L', 9, 25, NULL, NULL),
  ('SGOT / AST (Male)', 'U/L', 10, 40, NULL, NULL),
  ('SGPT / ALT (Female)', 'U/L', 7, 30, NULL, NULL),
  ('SGPT / ALT (Male)', 'U/L', 10, 55, NULL, NULL),
  ('Total Protein', 'g/dL', 6.4, 8.3, NULL, NULL),
  ('Albumin (Adults)', 'g/dL', 3.5, 5.0, NULL, NULL),
  ('Albumin (Children)', 'g/dL', 3.4, 4.2, NULL, NULL),
  ('Alkaline Phosphatase ALP (Female)', 'U/L', 30, 100, NULL, NULL),
  ('Alkaline Phosphatase ALP (Male)', 'U/L', 45, 115, NULL, NULL),
  ('Blood Urea Nitrogen (BUN)', 'mg/dL', 8, 23, NULL, NULL),
  ('Blood Uric Acid (BUA)', 'mg/dL', 4, 8, NULL, NULL),
  ('Creatinine (Male)', 'mg/dL', 0.7, 1.3, NULL, NULL),
  ('Creatinine (Female)', 'mg/dL', 0.6, 1.1, NULL, NULL),
  ('Ammonia', 'umol/L', 15, 45, NULL, NULL),
  ('Amylase', 'U/L', 53, 123, NULL, NULL),
  ('Lipase', 'U/L', 31, 186, NULL, NULL),
  ('CK (Female)', 'U/L', 40, 150, NULL, NULL),
  ('CK (Male)', 'U/L', 60, 400, NULL, NULL),
  ('CK-MB', 'ng/mL', NULL, 5, NULL, NULL),
  ('Lactate Dehydrogenase (LDH)', 'U/L', NULL, 270, NULL, NULL),
  ('Lactic Acid', 'mmol/L', 0.5, 2.2, NULL, NULL),
  ('Serum Osmolality', 'mOsm/kg', 275, 295, NULL, NULL),
  ('Prealbumin', 'mg/dL', 19.5, 35.8, NULL, NULL),
  ('Troponin I', 'ng/mL', 0, 0.4, NULL, 2.0),
  ('Troponin T', 'ng/mL', 0, 0.01, NULL, 0.1),
  ('Testosterone (Male)', 'ng/dL', 270, 1070, NULL, NULL),
  ('Testosterone (Female)', 'ng/dL', 6, 86, NULL, NULL),
  ('Folate', 'ng/mL', 3.1, 17.5, NULL, NULL),
  ('pH', '', 7.35, 7.45, 7.2, 7.6),
  ('pCO2', 'mm Hg', 35, 45, 20, 70),
  ('PO2', 'mm Hg', 80, 100, 40, NULL),
  ('SaO2', '%', 90, NULL, NULL, NULL),
  ('HCO3-', 'mEq/L', 22, 26, NULL, NULL),
  ('pH (Urine)', '', 4.5, 8.0, NULL, NULL),
  ('WBC (Microscopic)', '/hpf', 0, 5, NULL, NULL),
  ('RBC (Microscopic)', '/hpf', 0, 2, NULL, NULL),
  ('Urobilinogen', '', 0.2, 1.0, NULL, NULL)
ON CONFLICT (test_name) DO NOTHING;
