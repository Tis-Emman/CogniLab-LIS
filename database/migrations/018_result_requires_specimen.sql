-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 018: a result needs a received specimen.
-- Run after 017. Safe to re-run.
--
-- A new test result can only be saved once a specimen for the same test request
-- and laboratory section has reached the lab in Specimen Tracking
-- ("Sample Received" or "Test Complete"). Results without a specimen can't be
-- encoded anymore (chain of custody).
--
-- • Results already in the database are not touched.
-- • Older results that have no test request are matched by patient instead.
-- • The server / SQL editor (service role) is not affected.
-- (IDs are compared as text: specimen_tracking stores them as TEXT in some setups.)
-- ─────────────────────────────────────────────────────────────────────────────

DROP FUNCTION IF EXISTS public.result_has_received_specimen(UUID, UUID, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.result_has_received_specimen(
  p_request_id TEXT, p_patient_id TEXT, p_patient_name TEXT, p_section TEXT
) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.specimen_tracking s
    WHERE s.status IN ('sample_received', 'test_complete')
      AND upper(btrim(coalesce(s.section, ''))) = upper(btrim(coalesce(p_section, '')))
      AND (
            -- same test request
            (p_request_id IS NOT NULL AND s.test_request_id::text = p_request_id)
            -- otherwise the same patient, when the result or the (older) specimen has no request link
         OR ((p_request_id IS NULL OR s.test_request_id IS NULL) AND (
               (p_patient_id IS NOT NULL AND s.patient_id::text = p_patient_id)
            OR ((p_patient_id IS NULL OR s.patient_id IS NULL)
                AND lower(btrim(coalesce(s.patient_name, ''))) = lower(btrim(coalesce(p_patient_name, ''))))))
      )
  )
$$;

CREATE OR REPLACE FUNCTION public.guard_result_specimen() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.role() = 'authenticated'
     AND NOT public.result_has_received_specimen(NEW.test_request_id::text, NEW.patient_id::text, NEW.patient_name::text, NEW.section::text) THEN
    RAISE EXCEPTION 'The % specimen for this request has not been received in the lab yet. Mark it "Sample Received" in Specimen Tracking first.',
      coalesce(nullif(btrim(NEW.section), ''), 'test');
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_result_specimen ON public.test_results;
CREATE TRIGGER trg_guard_result_specimen
  BEFORE INSERT ON public.test_results
  FOR EACH ROW EXECUTE FUNCTION public.guard_result_specimen();

GRANT EXECUTE ON FUNCTION public.result_has_received_specimen(TEXT, TEXT, TEXT, TEXT) TO authenticated;
