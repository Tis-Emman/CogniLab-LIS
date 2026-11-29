-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 016: departments, signatures, and signed releases.
-- Run after 015. Safe to re-run.
--
-- 1. DEPARTMENTS follow the role:
--      Admin                   -> always "Administration"
--      MedTech / Senior MedTech -> one of the lab departments below
--      Doctor                  -> their specialization (unchanged)
--    Existing values are cleaned up where the meaning is clear; unclear ones are
--    left for the admin to fix (Admin -> Users shows "Needs review").
--
-- 2. SIGNATURES are uploaded by the admin (who creates the accounts) in
--    Admin -> Users and stored in user_signatures, not in the public folder.
--    Lab staff can read them (they sign reports); doctors get them only through
--    doctor_report_signatories(). The pathologist (no account) is kept in
--    lab_settings, also edited by the admin.
--
-- 3. SIGNED RELEASES: results are released only through release_report()
--    (Save & Release). It records who signed — names, license numbers and
--    signature images as they were at that moment — in report_releases, so a
--    released report never changes later, even if someone updates their
--    signature or leaves.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Helper: the signed-in user's row id (users are matched by email, like app_role)
CREATE OR REPLACE FUNCTION public.my_user_id() RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.users
  WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  LIMIT 1
$$;

-- ═════════════════════════════════════════════════════════════════════════════
-- 1. DEPARTMENTS
-- ═════════════════════════════════════════════════════════════════════════════

-- Maps a typed department to the official name, or NULL if it isn't clear
CREATE OR REPLACE FUNCTION public.normalize_lab_department(d TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE regexp_replace(lower(coalesce(d, '')), '[^a-z]', '', 'g')
    WHEN 'generallaboratory'   THEN 'General Laboratory'
    WHEN 'generallab'          THEN 'General Laboratory'
    WHEN 'general'             THEN 'General Laboratory'
    WHEN 'laboratory'          THEN 'General Laboratory'
    WHEN 'allsections'         THEN 'General Laboratory'
    WHEN 'bloodbank'           THEN 'Blood Bank'
    WHEN 'bloodbanking'        THEN 'Blood Bank'
    WHEN 'hematology'          THEN 'Hematology'
    WHEN 'haematology'         THEN 'Hematology'
    WHEN 'hema'                THEN 'Hematology'
    WHEN 'clinicalmicroscopy'  THEN 'Clinical Microscopy'
    WHEN 'microscopy'          THEN 'Clinical Microscopy'
    WHEN 'clinicalchemistry'   THEN 'Clinical Chemistry'
    WHEN 'chemistry'           THEN 'Clinical Chemistry'
    WHEN 'clinchem'            THEN 'Clinical Chemistry'
    WHEN 'clinicalchem'        THEN 'Clinical Chemistry'
    WHEN 'microbiology'        THEN 'Microbiology'
    WHEN 'microbio'            THEN 'Microbiology'
    WHEN 'immunologyserology'  THEN 'Immunology/Serology'
    WHEN 'serologyimmunology'  THEN 'Immunology/Serology'
    WHEN 'immunology'          THEN 'Immunology/Serology'
    WHEN 'serology'            THEN 'Immunology/Serology'
    WHEN 'histopathology'      THEN 'Histopathology'
    WHEN 'histopath'           THEN 'Histopathology'
    WHEN 'histo'               THEN 'Histopathology'
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION public.guard_user_department() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  dept TEXT;
BEGIN
  -- Only check new users and changes to role / department (older rows stay editable)
  IF TG_OP = 'UPDATE'
     AND NEW.role IS NOT DISTINCT FROM OLD.role
     AND NEW.department IS NOT DISTINCT FROM OLD.department THEN
    RETURN NEW;
  END IF;

  IF NEW.role = 'admin' THEN
    NEW.department := 'Administration';
  ELSIF NEW.role IN ('member', 'senior_medtech') THEN
    dept := public.normalize_lab_department(NEW.department);
    IF dept IS NULL THEN
      RAISE EXCEPTION 'Choose a laboratory department for a MedTech (e.g. Hematology or General Laboratory), not "%"', NEW.department;
    END IF;
    NEW.department := dept;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_user_department ON public.users;
CREATE TRIGGER trg_guard_user_department
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_user_department();

-- Clean up existing rows
UPDATE public.users SET department = 'Administration'
WHERE role = 'admin' AND department IS DISTINCT FROM 'Administration';

UPDATE public.users SET department = public.normalize_lab_department(department)
WHERE role IN ('member', 'senior_medtech')
  AND public.normalize_lab_department(department) IS NOT NULL
  AND department IS DISTINCT FROM public.normalize_lab_department(department);

-- ═════════════════════════════════════════════════════════════════════════════
-- 2. SIGNATURES
-- ═════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.user_signatures (
  user_id    UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  image_data TEXT NOT NULL CHECK (image_data LIKE 'data:image/png;base64,%' AND char_length(image_data) <= 400000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.user_signatures_stamp() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.user_id    := OLD.user_id;
    NEW.created_at := OLD.created_at;
  ELSE
    NEW.created_at := now();
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_user_signatures_stamp ON public.user_signatures;
CREATE TRIGGER trg_user_signatures_stamp
  BEFORE INSERT OR UPDATE ON public.user_signatures
  FOR EACH ROW EXECUTE FUNCTION public.user_signatures_stamp();

ALTER TABLE public.user_signatures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS user_signatures_read   ON public.user_signatures;
DROP POLICY IF EXISTS user_signatures_insert ON public.user_signatures;
DROP POLICY IF EXISTS user_signatures_update ON public.user_signatures;
DROP POLICY IF EXISTS user_signatures_delete ON public.user_signatures;

-- Lab staff (they sign reports) and the admin can read
CREATE POLICY user_signatures_read ON public.user_signatures FOR SELECT TO authenticated
  USING (public.is_lab_staff() OR public.is_admin());
-- Only the admin uploads, replaces or removes signatures, and only for MedTechs
CREATE POLICY user_signatures_insert ON public.user_signatures FOR INSERT TO authenticated
  WITH CHECK (public.is_admin()
              AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = user_id AND u.role IN ('member', 'senior_medtech')));
CREATE POLICY user_signatures_update ON public.user_signatures FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY user_signatures_delete ON public.user_signatures FOR DELETE TO authenticated
  USING (public.is_admin());

REVOKE ALL ON public.user_signatures FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_signatures TO authenticated;

-- Pathologist (no login): one settings row, edited by the admin
CREATE TABLE IF NOT EXISTS public.lab_settings (
  id                         INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pathologist_name           TEXT NOT NULL,
  pathologist_license        TEXT NOT NULL DEFAULT '',
  pathologist_signature      TEXT CHECK (pathologist_signature IS NULL OR
                               (pathologist_signature LIKE 'data:image/png;base64,%' AND char_length(pathologist_signature) <= 400000)),
  pathologist_signature_file TEXT,
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by                 TEXT
);
INSERT INTO public.lab_settings (id, pathologist_name, pathologist_license, pathologist_signature_file)
VALUES (1, 'Elizabeth E. Chua, MD, FPSP', 'Lic. #00078301', 'elizabeth-chua-signature.png')
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.lab_settings_stamp() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.id := 1;
  NEW.updated_at := now();
  SELECT full_name INTO NEW.updated_by FROM public.users WHERE id = public.my_user_id();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_lab_settings_stamp ON public.lab_settings;
CREATE TRIGGER trg_lab_settings_stamp
  BEFORE UPDATE ON public.lab_settings
  FOR EACH ROW EXECUTE FUNCTION public.lab_settings_stamp();

ALTER TABLE public.lab_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS lab_settings_read   ON public.lab_settings;
DROP POLICY IF EXISTS lab_settings_update ON public.lab_settings;
CREATE POLICY lab_settings_read ON public.lab_settings FOR SELECT TO authenticated
  USING (public.app_role() IS NOT NULL);
CREATE POLICY lab_settings_update ON public.lab_settings FOR UPDATE TO authenticated
  USING (public.is_admin()) WITH CHECK (public.is_admin());
REVOKE ALL ON public.lab_settings FROM anon;
GRANT SELECT, UPDATE ON public.lab_settings TO authenticated;

-- ═════════════════════════════════════════════════════════════════════════════
-- 3. SIGNED RELEASES
-- ═════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.report_releases (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  released_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_by    TEXT,
  released_by_id UUID,
  -- { "encoder": {id,name,license,image,file}, "qc": {...}, "pathologist": {...} }
  signatories    JSONB NOT NULL,
  result_count   INT NOT NULL DEFAULT 0
);
ALTER TABLE public.test_results
  ADD COLUMN IF NOT EXISTS release_id UUID REFERENCES public.report_releases(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_test_results_release ON public.test_results (release_id);

ALTER TABLE public.report_releases ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS report_releases_read ON public.report_releases;
-- Staff and admin read all; a doctor reads a release only if they can see one of its results
CREATE POLICY report_releases_read ON public.report_releases FOR SELECT TO authenticated
  USING (public.is_lab_staff() OR public.is_admin()
         OR EXISTS (SELECT 1 FROM public.test_results r WHERE r.release_id = report_releases.id));
REVOKE ALL ON public.report_releases FROM anon;
GRANT SELECT ON public.report_releases TO authenticated;   -- written only by release_report()

-- Results become Released only through release_report(); leaving Released clears the link
CREATE OR REPLACE FUNCTION public.guard_result_release() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  releasing BOOLEAN := coalesce(current_setting('cognilab.releasing', true), '') = 'on';
BEGIN
  IF auth.role() = 'authenticated' AND NOT releasing THEN
    IF TG_OP = 'INSERT' THEN
      IF NEW.status = 'released' THEN
        RAISE EXCEPTION 'Results are released with Save & Release in Report Generation';
      END IF;
      NEW.release_id := NULL;
    ELSE
      IF NEW.status = 'released' AND OLD.status IS DISTINCT FROM 'released' THEN
        RAISE EXCEPTION 'Results are released with Save & Release in Report Generation';
      END IF;
      IF NEW.release_id IS DISTINCT FROM OLD.release_id THEN
        RAISE EXCEPTION 'Release details are set by Save & Release only';
      END IF;
    END IF;
  END IF;
  IF NEW.status IS DISTINCT FROM 'released' THEN
    NEW.release_id := NULL;   -- amended / reopened: no longer part of a signed release
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_guard_result_release ON public.test_results;
CREATE TRIGGER trg_guard_result_release
  BEFORE INSERT OR UPDATE ON public.test_results
  FOR EACH ROW EXECUTE FUNCTION public.guard_result_release();

-- One signer, as it is right now: registered users from the database, otherwise
-- the name / license given by the app (older setups without signatory details)
CREATE OR REPLACE FUNCTION public.signer_snapshot(p_id TEXT, p_name TEXT, p_license TEXT) RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT coalesce(
    (SELECT jsonb_build_object(
              'id', u.id,
              'name', coalesce(nullif(btrim(u.signatory_name), ''), u.full_name),
              'license', coalesce(u.license_no, ''),
              'image', (SELECT s.image_data FROM public.user_signatures s WHERE s.user_id = u.id),
              'file', u.signature_file)
     FROM public.users u WHERE u.id::text = p_id AND u.role IN ('member', 'senior_medtech')),
    jsonb_build_object('id', p_id, 'name', coalesce(p_name, ''), 'license', coalesce(p_license, ''),
                       'image', NULL, 'file', NULL))
$$;

CREATE OR REPLACE FUNCTION public.release_report(
  p_result_ids     UUID[],
  p_encoder_id     TEXT,
  p_encoder_name   TEXT,
  p_encoder_license TEXT,
  p_qc_id          TEXT,
  p_qc_name        TEXT,
  p_qc_license     TEXT
) RETURNS TABLE (release_id UUID, released_count INT, released_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  v_id    UUID;
  v_at    TIMESTAMPTZ;
  v_count INT;
  v_me    RECORD;
  v_path  JSONB;
BEGIN
  IF NOT public.is_senior_staff() THEN
    RAISE EXCEPTION 'Only a Senior MedTech can release reports';
  END IF;
  IF coalesce(btrim(p_encoder_id), '') = '' OR coalesce(btrim(p_qc_id), '') = '' THEN
    RAISE EXCEPTION 'Both medical technologists are required';
  END IF;
  IF p_encoder_id = p_qc_id THEN
    RAISE EXCEPTION 'The encoder and the quality checker must be different people';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.test_results WHERE id = ANY (p_result_ids) AND status = 'approved') THEN
    RAISE EXCEPTION 'Nothing to release: the results are not approved, or were already released. Refresh the page.';
  END IF;

  SELECT id, full_name INTO v_me FROM public.users WHERE id = public.my_user_id();
  SELECT jsonb_build_object('name', pathologist_name, 'license', pathologist_license,
                            'image', pathologist_signature, 'file', pathologist_signature_file)
    INTO v_path FROM public.lab_settings WHERE id = 1;

  INSERT INTO public.report_releases (released_by, released_by_id, signatories)
  VALUES (v_me.full_name, v_me.id, jsonb_build_object(
    'encoder',     public.signer_snapshot(p_encoder_id, p_encoder_name, p_encoder_license),
    'qc',          public.signer_snapshot(p_qc_id, p_qc_name, p_qc_license),
    'pathologist', v_path))
  RETURNING report_releases.id, report_releases.released_at INTO v_id, v_at;

  PERFORM set_config('cognilab.releasing', 'on', true);
  UPDATE public.test_results t
     SET status = 'released', release_id = v_id
   WHERE t.id = ANY (p_result_ids) AND t.status = 'approved';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  PERFORM set_config('cognilab.releasing', 'off', true);

  UPDATE public.report_releases SET result_count = v_count WHERE id = v_id;
  RETURN QUERY SELECT v_id, v_count, v_at;
END $$;

REVOKE ALL ON FUNCTION public.release_report(UUID[], TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.release_report(UUID[], TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- ── Doctor portal signatories (replaces 014): the signed snapshot when there is
--    one, otherwise the current details. Same visibility rules as before.
DROP FUNCTION IF EXISTS public.doctor_report_signatories(UUID[]);
CREATE FUNCTION public.doctor_report_signatories(result_ids UUID[])
RETURNS TABLE (kind TEXT, display_name TEXT, license_no TEXT, signature_file TEXT, signature_image TEXT, signed_at TIMESTAMPTZ)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  v_ids UUID[];
  v_rel RECORD;
BEGIN
  IF public.my_doctor_id() IS NULL THEN RETURN; END IF;

  -- Released results of the signed-in doctor's COMPLETED requests only
  v_ids := ARRAY(
    SELECT r.id FROM public.test_results r
    WHERE r.id = ANY (result_ids)
      AND r.status = 'released'
      AND (r.test_request_id IS NULL
           OR EXISTS (SELECT 1 FROM public.test_requests q WHERE q.id = r.test_request_id AND q.status = 'completed'))
      AND (   r.test_request_id IN (SELECT public.doctor_request_ids())
           OR r.patient_id      IN (SELECT public.doctor_patient_ids())
           OR (r.patient_id IS NULL AND r.patient_name IN (SELECT public.doctor_patient_names()))));
  IF coalesce(array_length(v_ids, 1), 0) = 0 THEN RETURN; END IF;

  -- Signed snapshot (newest release among those results)
  SELECT rr.id, rr.released_at, rr.signatories INTO v_rel
  FROM public.report_releases rr
  WHERE rr.id IN (SELECT r.release_id FROM public.test_results r WHERE r.id = ANY (v_ids) AND r.release_id IS NOT NULL)
  ORDER BY rr.released_at DESC LIMIT 1;

  IF v_rel.id IS NOT NULL THEN
    RETURN QUERY
      SELECT k.k, v_rel.signatories -> k.k ->> 'name', v_rel.signatories -> k.k ->> 'license',
             v_rel.signatories -> k.k ->> 'file', v_rel.signatories -> k.k ->> 'image', v_rel.released_at
      FROM unnest(ARRAY['encoder', 'qc', 'pathologist']) AS k(k)
      WHERE v_rel.signatories ? k.k;
    RETURN;
  END IF;

  -- Released before signed releases existed: current details
  RETURN QUERY
  WITH visible AS (
    SELECT r.id, r.created_by, r.created_at, r.test_request_id
    FROM public.test_results r WHERE r.id = ANY (v_ids)
  ),
  encoder AS (
    SELECT coalesce(nullif(trim(v.created_by), ''), nullif(trim(q.created_by), '')) AS who
    FROM visible v LEFT JOIN public.test_requests q ON q.id = v.test_request_id
    WHERE coalesce(nullif(trim(v.created_by), ''), nullif(trim(q.created_by), '')) IS NOT NULL
    ORDER BY v.created_at DESC NULLS LAST LIMIT 1
  ),
  checker AS (
    SELECT qc.checked_by_id, qc.checked_by FROM public.quality_checks qc
    WHERE qc.test_result_id IN (SELECT id FROM visible)
    ORDER BY qc.created_at DESC NULLS LAST LIMIT 1
  )
  SELECT 'encoder'::TEXT, coalesce(u.signatory_name, e.who)::TEXT, u.license_no::TEXT, u.signature_file::TEXT,
         (SELECT s.image_data FROM public.user_signatures s WHERE s.user_id = u.id), NULL::TIMESTAMPTZ
  FROM encoder e
  LEFT JOIN LATERAL (
    SELECT x.id, x.signatory_name, x.license_no, x.signature_file FROM public.users x
    WHERE x.role IN ('member', 'senior_medtech')
      AND (lower(x.full_name) = lower(e.who) OR lower(x.email) = lower(e.who) OR x.id::text = e.who)
    LIMIT 1
  ) u ON true
  UNION ALL
  SELECT 'qc'::TEXT, coalesce(u.signatory_name, c.checked_by)::TEXT, u.license_no::TEXT, u.signature_file::TEXT,
         (SELECT s.image_data FROM public.user_signatures s WHERE s.user_id = u.id), NULL::TIMESTAMPTZ
  FROM checker c
  LEFT JOIN LATERAL (
    SELECT x.id, x.signatory_name, x.license_no, x.signature_file FROM public.users x
    WHERE x.id = c.checked_by_id OR (c.checked_by_id IS NULL AND lower(x.full_name) = lower(c.checked_by))
    LIMIT 1
  ) u ON true
  UNION ALL
  SELECT 'pathologist'::TEXT, l.pathologist_name, l.pathologist_license, l.pathologist_signature_file,
         l.pathologist_signature, NULL::TIMESTAMPTZ
  FROM public.lab_settings l WHERE l.id = 1;
END $$;

REVOKE ALL ON FUNCTION public.doctor_report_signatories(UUID[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.doctor_report_signatories(UUID[]) TO authenticated;
