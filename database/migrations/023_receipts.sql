-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 023: receipts (one payment, one OR, many tests).
-- Run after 022. Safe to re-run.
--
-- Before: every test was its own bill, paid one by one, each with a typed OR no.
-- Now a payment is a RECEIPT that covers any number of the patient's unpaid
-- bills (one request or several), under one Official Receipt number:
--   • receipts: OR no. (required, unique), patient, cashier, subtotal,
--     discount (Senior Citizen RA 9994 / PWD RA 10754: 20%, with ID no.),
--     total, amount received, change. Voided receipts are kept, never deleted.
--   • billing.receipt_id links each paid bill to its receipt;
--     billing.discount_amount is that bill's share of the discount
--     (amount - discount_amount = what was actually collected).
--   • record_payment(): pays the bills, creates their specimens
--     (Specimen Tracking), all in one transaction.
--   • void_receipt(): reverses a whole receipt, only while no lab work has
--     started (same rule as migration 019), and keeps the receipt as VOIDED.
--   • A bill paid through a receipt can only be reversed by voiding the receipt.
--   • Discount ID checks (see discount_id_check below):
--       PWD: NCDA Administrative Order No. 001, s. 2021 number RR-PPMM-BBB-NNNNNNN
--            (region, province + city/municipality PSGC codes, barangay, 7-digit
--            sequence). Older cards with a 3- or 5-digit sequence are accepted and
--            zero-padded to 7, as DOH advises. Stored in the standard form.
--       Senior Citizen: OSCA numbers have no national format (each city or
--            municipality assigns its own), so the number is checked loosely and
--            the issuing city/municipality is required. The patient must be 60 or
--            older on the payment date when the birthdate is on file.
-- Bills paid before this migration (no receipt) keep working as before.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.receipts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  or_number        TEXT NOT NULL,
  patient_id       TEXT,
  patient_name     TEXT NOT NULL,
  subtotal         NUMERIC(12,2) NOT NULL,
  discount_type    TEXT NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'senior', 'pwd')),
  discount_id_no   TEXT,
  discount_issued_by TEXT,
  discount_amount  NUMERIC(12,2) NOT NULL DEFAULT 0,
  total            NUMERIC(12,2) NOT NULL,
  amount_received  NUMERIC(12,2) NOT NULL,
  change_due       NUMERIC(12,2) NOT NULL DEFAULT 0,
  item_count       INT NOT NULL DEFAULT 0,
  received_by      TEXT,
  received_by_id   UUID,
  paid_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  voided_at        TIMESTAMPTZ,
  voided_by        TEXT,
  void_reason      TEXT
);
-- One OR number = one receipt (case/space-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS receipts_or_number_uq ON public.receipts (lower(btrim(or_number)));

ALTER TABLE public.receipts ADD COLUMN IF NOT EXISTS discount_issued_by TEXT;
ALTER TABLE public.billing ADD COLUMN IF NOT EXISTS receipt_id UUID REFERENCES public.receipts(id);
ALTER TABLE public.billing ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(12,2);

GRANT SELECT ON public.receipts TO authenticated;
ALTER TABLE public.receipts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS receipts_read ON public.receipts;
CREATE POLICY receipts_read ON public.receipts FOR SELECT
  USING (public.is_lab_staff() OR public.is_admin());
-- No insert/update/delete policies: receipts change only through the functions below.

-- ── Billing guard (replaces 019): adds the receipt rules ─────────────────────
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

  -- Receipt-paid bills change only through record_payment / void_receipt
  IF coalesce(current_setting('cognilab.receipts', true), 'off') <> 'on' THEN
    IF OLD.receipt_id IS NOT NULL AND (NEW.status IS DISTINCT FROM OLD.status
        OR NEW.receipt_id IS DISTINCT FROM OLD.receipt_id
        OR NEW.or_number IS DISTINCT FROM OLD.or_number
        OR NEW.amount IS DISTINCT FROM OLD.amount) THEN
      RAISE EXCEPTION 'This bill is part of receipt OR #%. Void the receipt in Billing instead.', OLD.or_number;
    END IF;
    IF NEW.receipt_id IS DISTINCT FROM OLD.receipt_id THEN
      RAISE EXCEPTION 'Receipts are created only by receiving a payment in Billing';
    END IF;
  END IF;

  IF OLD.status = 'paid' AND NEW.status IS DISTINCT FROM 'paid' THEN
    IF EXISTS (
      SELECT 1 FROM public.specimen_tracking s
      WHERE s.billing_id::text = OLD.id::text
        AND coalesce(s.status, 'pending_accession') <> 'pending_accession'
    ) THEN
      RAISE EXCEPTION 'The specimen for % was already collected, so the payment can''t be undone. Lab work has started.', OLD.test_name;
    END IF;

    IF EXISTS (
      SELECT 1 FROM public.test_results r
      WHERE upper(btrim(coalesce(r.section, ''))) = upper(btrim(coalesce(OLD.section, '')))
        AND (   (OLD.test_request_id IS NOT NULL AND r.test_request_id::text = OLD.test_request_id::text)
             OR (OLD.test_request_id IS NULL AND OLD.patient_id IS NOT NULL AND r.patient_id::text = OLD.patient_id::text))
    ) THEN
      RAISE EXCEPTION 'A result is already encoded for %, so the payment can''t be undone. Lab work has started.', OLD.test_name;
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_guard_billing ON public.billing;
CREATE TRIGGER trg_guard_billing BEFORE UPDATE OR DELETE ON public.billing
  FOR EACH ROW EXECUTE FUNCTION public.guard_billing();

-- ── Discount ID check: returns the ID in its stored form, or raises ──────────
CREATE OR REPLACE FUNCTION public.discount_id_check(p_type TEXT, p_id TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v TEXT := upper(regexp_replace(btrim(coalesce(p_id, '')), '\s+', ' ', 'g'));
  m TEXT[];
BEGIN
  IF p_type = 'pwd' THEN
    m := regexp_match(v, '^(\d{2})[ -]*(\d{4})[ -]*(\d{3})[ -]*(\d{7}|\d{5}|\d{3})$');
    IF m IS NULL THEN
      RAISE EXCEPTION 'PWD ID No. must follow the NCDA format RR-PPMM-BBB-NNNNNNN (e.g. 03-5402-013-0000001)';
    END IF;
    RETURN m[1] || '-' || m[2] || '-' || m[3] || '-' || lpad(m[4], 7, '0');
  ELSIF p_type = 'senior' THEN
    IF v !~ '^[A-Z0-9][A-Z0-9 /-]{1,28}[A-Z0-9]$' OR v !~ '\d' THEN
      RAISE EXCEPTION 'Senior Citizen ID No. should be 3-30 letters or digits (dashes, slashes and spaces allowed) and contain a number';
    END IF;
    RETURN v;
  END IF;
  RETURN NULL;
END $$;

-- ── Receive a payment: one receipt for several bills ─────────────────────────
DROP FUNCTION IF EXISTS public.record_payment(UUID[], TEXT, TEXT, TEXT, NUMERIC);
DROP FUNCTION IF EXISTS public.record_payment(UUID[], TEXT, TEXT, TEXT, TEXT, NUMERIC);
CREATE FUNCTION public.record_payment(
  p_billing_ids     UUID[],
  p_or_number       TEXT,
  p_discount_type   TEXT,
  p_discount_id_no  TEXT,
  p_discount_issued_by TEXT,
  p_amount_received NUMERIC
) RETURNS TABLE (receipt_id UUID, or_number TEXT, subtotal NUMERIC, discount_amount NUMERIC, total NUMERIC, change_due NUMERIC, item_count INT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  v_or       TEXT := btrim(coalesce(p_or_number, ''));
  v_type     TEXT := lower(coalesce(nullif(btrim(p_discount_type), ''), 'none'));
  v_n        INT;
  v_found    INT;
  v_unpaid   INT;
  v_patients INT;
  v_sub      NUMERIC(12,2);
  v_disc     NUMERIC(12,2) := 0;
  v_total    NUMERIC(12,2);
  v_me       RECORD;
  v_first    RECORD;
  v_id       UUID;
  v_idno     TEXT;
  v_issuer   TEXT := nullif(btrim(coalesce(p_discount_issued_by, '')), '');
  v_birth    DATE;
BEGIN
  IF NOT (public.is_lab_staff() OR public.is_admin()) THEN
    RAISE EXCEPTION 'Only laboratory staff can receive payments';
  END IF;
  v_n := coalesce(array_length(p_billing_ids, 1), 0);
  IF v_n = 0 THEN
    RAISE EXCEPTION 'Choose at least one bill to pay';
  END IF;
  IF v_or = '' THEN
    RAISE EXCEPTION 'The Official Receipt (OR) number is required';
  END IF;
  IF EXISTS (SELECT 1 FROM public.receipts r WHERE lower(btrim(r.or_number)) = lower(v_or))
     OR EXISTS (SELECT 1 FROM public.billing b WHERE b.receipt_id IS NULL AND lower(btrim(coalesce(b.or_number, ''))) = lower(v_or)) THEN
    RAISE EXCEPTION 'OR #% was already used. Each payment needs its own OR number.', v_or;
  END IF;
  IF v_type NOT IN ('none', 'senior', 'pwd') THEN
    RAISE EXCEPTION 'Unknown discount type "%"', p_discount_type;
  END IF;
  IF v_type <> 'none' AND coalesce(btrim(p_discount_id_no), '') = '' THEN
    RAISE EXCEPTION 'Enter the Senior Citizen / PWD ID number for the discount';
  END IF;
  v_idno := public.discount_id_check(v_type, p_discount_id_no);
  IF v_type = 'senior' AND (v_issuer IS NULL OR length(v_issuer) < 2) THEN
    RAISE EXCEPTION 'Enter the city/municipality that issued the Senior Citizen ID';
  END IF;
  IF v_type <> 'senior' THEN v_issuer := NULL; END IF;

  -- Lock the bills, then check them
  PERFORM 1 FROM public.billing b WHERE b.id = ANY (p_billing_ids) FOR UPDATE;
  SELECT count(*), count(*) FILTER (WHERE coalesce(b.status, 'unpaid') <> 'paid'),
         count(DISTINCT coalesce(b.patient_id::text, lower(btrim(b.patient_name)))),
         coalesce(sum(b.amount), 0)
    INTO v_found, v_unpaid, v_patients, v_sub
    FROM public.billing b WHERE b.id = ANY (p_billing_ids);
  IF v_found <> v_n THEN
    RAISE EXCEPTION 'Some of these bills no longer exist. Refresh the page.';
  END IF;
  IF v_unpaid <> v_n THEN
    RAISE EXCEPTION 'Some of these bills are already paid. Refresh the page.';
  END IF;
  IF v_patients > 1 THEN
    RAISE EXCEPTION 'A receipt covers one patient. These bills belong to different patients.';
  END IF;

  IF v_type <> 'none' THEN
    SELECT coalesce(sum(round(b.amount * 0.20, 2)), 0) INTO v_disc
      FROM public.billing b WHERE b.id = ANY (p_billing_ids);
  END IF;
  v_total := v_sub - v_disc;
  IF coalesce(p_amount_received, 0) < v_total THEN
    RAISE EXCEPTION 'Amount received (₱%) is less than the total due (₱%)', coalesce(p_amount_received, 0), v_total;
  END IF;

  SELECT id, full_name INTO v_me FROM public.users
   WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) LIMIT 1;
  SELECT b.patient_id::text AS pid, b.patient_name INTO v_first
    FROM public.billing b WHERE b.id = ANY (p_billing_ids) LIMIT 1;

  -- Senior Citizen discount: 60 or older on the payment date (RA 9994), when the birthdate is known
  IF v_type = 'senior' AND v_first.pid IS NOT NULL THEN
    BEGIN
      SELECT nullif(btrim(p.birthdate::text), '')::date INTO v_birth
        FROM public.patients p WHERE p.id::text = v_first.pid LIMIT 1;
    EXCEPTION WHEN others THEN v_birth := NULL;  -- unreadable birthdate: not checked
    END;
    IF v_birth IS NOT NULL AND v_birth > ((now() AT TIME ZONE 'Asia/Manila')::date - INTERVAL '60 years') THEN
      RAISE EXCEPTION 'The Senior Citizen discount is for patients 60 or older. This patient''s birthdate on file is %.', to_char(v_birth, 'Mon DD, YYYY');
    END IF;
  END IF;

  INSERT INTO public.receipts (or_number, patient_id, patient_name, subtotal, discount_type, discount_id_no, discount_issued_by,
                               discount_amount, total, amount_received, change_due, item_count, received_by, received_by_id)
  VALUES (v_or, v_first.pid, v_first.patient_name, v_sub, v_type, v_idno, v_issuer,
          v_disc, v_total, p_amount_received, p_amount_received - v_total, v_n, v_me.full_name, v_me.id)
  RETURNING id INTO v_id;

  PERFORM set_config('cognilab.receipts', 'on', true);
  UPDATE public.billing b
     SET status = 'paid', or_number = v_or, date_paid = now(), receipt_id = v_id,
         discount_amount = CASE WHEN v_type = 'none' THEN NULL ELSE round(b.amount * 0.20, 2) END,
         updated_at = now()
   WHERE b.id = ANY (p_billing_ids);
  PERFORM set_config('cognilab.receipts', 'off', true);

  -- Paid tests appear in Specimen Tracking (same as paying one bill before)
  INSERT INTO public.specimen_tracking (patient_name, test_name, section, billing_id, patient_id, test_request_id, status)
  SELECT b.patient_name, b.test_name, b.section, b.id, b.patient_id, b.test_request_id, 'pending_accession'
    FROM public.billing b
   WHERE b.id = ANY (p_billing_ids)
     AND NOT EXISTS (SELECT 1 FROM public.specimen_tracking s WHERE s.billing_id::text = b.id::text);

  RETURN QUERY SELECT v_id, v_or, v_sub::NUMERIC, v_disc::NUMERIC, v_total::NUMERIC, (p_amount_received - v_total)::NUMERIC, v_n;
END $$;

-- ── Void a receipt (a payment entered by mistake, before lab work starts) ────
DROP FUNCTION IF EXISTS public.void_receipt(UUID, TEXT);
CREATE FUNCTION public.void_receipt(p_receipt_id UUID, p_reason TEXT)
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_rec RECORD;
  v_me  RECORD;
  v_n   INT;
  v_ids TEXT[];
BEGIN
  IF NOT (public.is_lab_staff() OR public.is_admin()) THEN
    RAISE EXCEPTION 'Only laboratory staff can void receipts';
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Give a reason for voiding the receipt';
  END IF;
  SELECT * INTO v_rec FROM public.receipts WHERE id = p_receipt_id FOR UPDATE;
  IF v_rec.id IS NULL THEN
    RAISE EXCEPTION 'Receipt not found';
  END IF;
  IF v_rec.voided_at IS NOT NULL THEN
    RAISE EXCEPTION 'OR #% is already voided', v_rec.or_number;
  END IF;

  SELECT full_name INTO v_me FROM public.users
   WHERE lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')) LIMIT 1;
  v_ids := ARRAY(SELECT b.id::text FROM public.billing b WHERE b.receipt_id = p_receipt_id);

  -- The billing guard refuses the whole void if lab work started on any item
  PERFORM set_config('cognilab.receipts', 'on', true);
  UPDATE public.billing
     SET status = 'unpaid', or_number = NULL, date_paid = NULL, receipt_id = NULL,
         discount_amount = NULL, updated_at = now()
   WHERE receipt_id = p_receipt_id;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM set_config('cognilab.receipts', 'off', true);

  -- Their specimens were never collected (the guard above made sure), so remove them
  DELETE FROM public.specimen_tracking s
   WHERE coalesce(s.status, 'pending_accession') = 'pending_accession'
     AND s.billing_id::text = ANY (v_ids);

  UPDATE public.receipts
     SET voided_at = now(), voided_by = v_me.full_name, void_reason = btrim(p_reason)
   WHERE id = p_receipt_id;
  RETURN v_n;
END $$;

REVOKE ALL ON FUNCTION public.record_payment(UUID[], TEXT, TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_payment(UUID[], TEXT, TEXT, TEXT, TEXT, NUMERIC) TO authenticated;
REVOKE ALL ON FUNCTION public.void_receipt(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.void_receipt(UUID, TEXT) TO authenticated;
