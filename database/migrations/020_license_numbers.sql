-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 020: PRC license numbers and expiry.
-- Run after 019. Safe to re-run.
--
-- The PRC license ("Registration No." on the PRC ID) is a 7-digit number.
--   • users.license_no is stored as the digits only (the app shows "Lic. No. 0012345").
--     Existing values like "Lic. #0008" are reduced to their digits ("0008");
--     ones that aren't 7 digits are shown as "Needs review" in Admin → Users.
--   • A NEW or CHANGED license number must be exactly 7 digits and not already
--     used by another user. Existing rows are not blocked until they're edited.
--   • users.license_expiry: when the PRC ID expires (valid 3 years, RA 8981);
--     Admin → Users warns 30 days before.
-- Reports already released keep the license text they were signed with.
-- ─────────────────────────────────────────────────────────────────────────────

ALTER TABLE public.users ADD COLUMN IF NOT EXISTS license_expiry DATE;

-- Clean up existing values first (before the rule below is switched on)
DROP TRIGGER IF EXISTS trg_guard_user_license ON public.users;

UPDATE public.users
   SET license_no = nullif(regexp_replace(license_no, '\D', '', 'g'), '')
 WHERE license_no IS NOT NULL
   AND license_no ~ '\d'
   AND license_no !~ '^\d+$';

UPDATE public.users SET license_no = NULL WHERE license_no IS NOT NULL AND btrim(license_no) = '';

CREATE OR REPLACE FUNCTION public.guard_user_license() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_other TEXT;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.license_no IS NOT DISTINCT FROM OLD.license_no THEN
    RETURN NEW;
  END IF;

  NEW.license_no := nullif(btrim(coalesce(NEW.license_no, '')), '');
  IF NEW.license_no IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.license_no !~ '^\d{7}$' THEN
    RAISE EXCEPTION 'The PRC license number must be exactly 7 digits (e.g. 0012345), not "%"', NEW.license_no;
  END IF;

  SELECT full_name INTO v_other FROM public.users
  WHERE license_no = NEW.license_no AND id IS DISTINCT FROM NEW.id
  LIMIT 1;
  IF v_other IS NOT NULL THEN
    RAISE EXCEPTION 'License No. % is already used by %', NEW.license_no, v_other;
  END IF;

  RETURN NEW;
END $$;

CREATE TRIGGER trg_guard_user_license
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_user_license();
