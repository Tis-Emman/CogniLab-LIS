-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 019: no "Undo payment" once lab work has started.
-- Run after 018. Safe to re-run. Replaces the billing guard from migration 009.
--
-- Undo (paid -> unpaid) is only for fixing a payment entered by mistake, before
-- anything happened in the lab. It is refused when:
--   • the bill's specimen has moved past "Pending Accession" (collection started,
--     collected, received or tested), or
--   • any result (any status) exists for the same test request and section.
-- Paid bills still can't be deleted (unchanged from 009).
-- IDs are compared as text (some columns are TEXT in the live database).
-- The server / SQL editor (service role) is not affected.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.guard_billing() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'authenticated' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'paid' THEN
      RAISE EXCEPTION 'Paid bills cannot be deleted';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'paid' AND NEW.status IS DISTINCT FROM 'paid' THEN
    IF EXISTS (
      SELECT 1 FROM public.specimen_tracking s
      WHERE s.billing_id::text = OLD.id::text
        AND coalesce(s.status, 'pending_accession') <> 'pending_accession'
    ) THEN
      RAISE EXCEPTION 'The specimen for this test was already collected, so the payment can''t be undone. Lab work has started.';
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.test_results r
      WHERE upper(btrim(coalesce(r.section, ''))) = upper(btrim(coalesce(OLD.section, '')))
        AND (   (OLD.test_request_id IS NOT NULL AND r.test_request_id::text = OLD.test_request_id::text)
             OR (OLD.test_request_id IS NULL AND OLD.patient_id IS NOT NULL AND r.patient_id::text = OLD.patient_id::text))
    ) THEN
      RAISE EXCEPTION 'A result is already encoded for this test, so the payment can''t be undone. Lab work has started.';
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_billing ON public.billing;
CREATE TRIGGER trg_guard_billing BEFORE UPDATE OR DELETE ON public.billing
  FOR EACH ROW EXECUTE FUNCTION public.guard_billing();
