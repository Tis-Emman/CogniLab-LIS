-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 022: renaming a patient keeps the middle name.
-- Run after 021. Safe to re-run.
--
-- propagate_patient_name (migration 012) copied a renamed patient's name onto
-- their requests, results, bills, specimens and QC records as "First Last",
-- which dropped the middle name. It now writes "First Middle Last" (the same
-- format the app uses) and also runs when only the middle name changes.
-- Existing records are not rewritten; the app matches them with or without
-- the middle name.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.propagate_patient_name() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE full_name TEXT := regexp_replace(btrim(
  coalesce(btrim(NEW.first_name), '') || ' ' ||
  coalesce(btrim(NEW.middle_name), '') || ' ' ||
  coalesce(btrim(NEW.last_name), '')), '\s+', ' ', 'g');
BEGIN
  IF NEW.first_name  IS DISTINCT FROM OLD.first_name
  OR NEW.middle_name IS DISTINCT FROM OLD.middle_name
  OR NEW.last_name   IS DISTINCT FROM OLD.last_name THEN
    UPDATE public.test_requests     SET patient_name = full_name WHERE patient_id = NEW.id;
    UPDATE public.test_results      SET patient_name = full_name WHERE patient_id = NEW.id;
    UPDATE public.billing           SET patient_name = full_name WHERE patient_id = NEW.id;
    UPDATE public.specimen_tracking SET patient_name = full_name WHERE patient_id = NEW.id;
    UPDATE public.quality_checks    SET patient_name = full_name
     WHERE test_result_id IN (SELECT id FROM public.test_results WHERE patient_id = NEW.id);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_propagate_patient_name ON public.patients;
CREATE TRIGGER trg_propagate_patient_name AFTER UPDATE ON public.patients
  FOR EACH ROW EXECUTE FUNCTION public.propagate_patient_name();
