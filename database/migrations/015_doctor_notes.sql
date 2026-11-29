-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 015: Doctor's Notes on test requests.
-- Run after 014. Safe to re-run.
--
-- A doctor can add Findings, Notes, Remarks and Recommendations to the test
-- requests of THEIR OWN patients (the same requests they can see in the portal).
--
-- Who can see what
--   Doctor     : only the notes they wrote; add / edit / delete only their own,
--                and only on their own requests.
--   Lab staff  : read-only, and only notes NOT marked private (e.g. "please
--                repeat potassium, sample may be hemolyzed").
--   Admin      : no access to note content.
--   Other doctors / not signed in : nothing.
--
-- The doctor, patient and timestamps are filled in by the database (trigger),
-- so they can't be faked from the browser. Notes never change results.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.doctor_notes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  test_request_id UUID NOT NULL REFERENCES public.test_requests(id) ON DELETE CASCADE,
  patient_id      UUID,
  patient_name    TEXT,
  doctor_id       UUID NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
  doctor_name     TEXT NOT NULL DEFAULT '',
  kind            TEXT NOT NULL CHECK (kind IN ('finding', 'note', 'remark', 'recommendation')),
  body            TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  is_private      BOOLEAN NOT NULL DEFAULT false,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_doctor_notes_request ON public.doctor_notes (test_request_id);
CREATE INDEX IF NOT EXISTS idx_doctor_notes_doctor  ON public.doctor_notes (doctor_id);
CREATE INDEX IF NOT EXISTS idx_doctor_notes_patient ON public.doctor_notes (patient_id);

-- ── Fill in who / which patient / when on the server ────────────────────────
CREATE OR REPLACE FUNCTION public.doctor_notes_stamp() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_doctor UUID := public.my_doctor_id();
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_doctor IS NOT NULL THEN
      NEW.doctor_id := v_doctor;          -- always the signed-in doctor
    END IF;
    NEW.created_at := now();
  ELSE
    -- The request, author and creation time never change
    NEW.test_request_id := OLD.test_request_id;
    NEW.doctor_id       := OLD.doctor_id;
    NEW.created_at      := OLD.created_at;
  END IF;

  NEW.body       := btrim(NEW.body);
  NEW.updated_at := now();
  SELECT d.full_name INTO NEW.doctor_name FROM public.doctors d WHERE d.id = NEW.doctor_id;
  NEW.doctor_name := coalesce(NEW.doctor_name, '');
  SELECT tr.patient_id, tr.patient_name INTO NEW.patient_id, NEW.patient_name
  FROM public.test_requests tr WHERE tr.id = NEW.test_request_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_doctor_notes_stamp ON public.doctor_notes;
CREATE TRIGGER trg_doctor_notes_stamp
  BEFORE INSERT OR UPDATE ON public.doctor_notes
  FOR EACH ROW EXECUTE FUNCTION public.doctor_notes_stamp();

-- ── Row Level Security ───────────────────────────────────────────────────────
ALTER TABLE public.doctor_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS doctor_notes_doctor_read   ON public.doctor_notes;
DROP POLICY IF EXISTS doctor_notes_doctor_insert ON public.doctor_notes;
DROP POLICY IF EXISTS doctor_notes_doctor_update ON public.doctor_notes;
DROP POLICY IF EXISTS doctor_notes_doctor_delete ON public.doctor_notes;
DROP POLICY IF EXISTS doctor_notes_staff_read    ON public.doctor_notes;

-- Doctor: own notes only, on own requests only
CREATE POLICY doctor_notes_doctor_read ON public.doctor_notes FOR SELECT TO authenticated
  USING (public.my_doctor_id() IS NOT NULL AND doctor_id = public.my_doctor_id());

CREATE POLICY doctor_notes_doctor_insert ON public.doctor_notes FOR INSERT TO authenticated
  WITH CHECK (
    public.my_doctor_id() IS NOT NULL
    AND doctor_id = public.my_doctor_id()
    AND test_request_id IN (SELECT public.doctor_request_ids())
  );

CREATE POLICY doctor_notes_doctor_update ON public.doctor_notes FOR UPDATE TO authenticated
  USING (public.my_doctor_id() IS NOT NULL AND doctor_id = public.my_doctor_id())
  WITH CHECK (
    doctor_id = public.my_doctor_id()
    AND test_request_id IN (SELECT public.doctor_request_ids())
  );

CREATE POLICY doctor_notes_doctor_delete ON public.doctor_notes FOR DELETE TO authenticated
  USING (public.my_doctor_id() IS NOT NULL AND doctor_id = public.my_doctor_id());

-- Lab staff: read-only, shared notes only
CREATE POLICY doctor_notes_staff_read ON public.doctor_notes FOR SELECT TO authenticated
  USING (public.is_lab_staff() AND NOT is_private);

REVOKE ALL ON public.doctor_notes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.doctor_notes TO authenticated;
