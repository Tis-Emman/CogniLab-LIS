-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 017: one format for Audit IDs (users.encryption_key).
-- Run after 016. Safe to re-run.
--
-- The "encryption key" is an ID stamped on every audit-log entry (it does not
-- encrypt anything; the app now calls it "Audit ID"). Older accounts got numbered
-- IDs (ENC_KEY_001 …), accounts made from Admin → Users got random ones.
--
--   • New users get the next number from the database: ENC_KEY_011, ENC_KEY_012 …
--     (whatever the app sends is replaced).
--   • Existing IDs are KEPT — past audit-log entries store the ID as text, so
--     changing one would cut a user off from their own history.
--   • Only users with NO ID, or sharing an ID with someone else, get a new one.
--   • IDs are unique and can't be changed afterwards.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE SEQUENCE IF NOT EXISTS public.audit_id_seq;

-- Continue after the highest numbered ID already in use (and never go backwards)
DO $$
DECLARE
  v_max  BIGINT;
  v_cur  BIGINT;
  v_used BOOLEAN;
BEGIN
  SELECT coalesce(max((substring(encryption_key FROM '^ENC_KEY_([0-9]{1,9})$'))::BIGINT), 0)
    INTO v_max FROM public.users;
  SELECT last_value, is_called INTO v_cur, v_used FROM public.audit_id_seq;
  IF NOT v_used THEN v_cur := 0; END IF;
  IF greatest(v_max, v_cur) > 0 THEN
    PERFORM setval('public.audit_id_seq', greatest(v_max, v_cur), true);
  END IF;
END $$;

-- Next free ID, e.g. ENC_KEY_011
CREATE OR REPLACE FUNCTION public.next_audit_id() RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v TEXT;
BEGIN
  LOOP
    v := 'ENC_KEY_' || lpad(nextval('public.audit_id_seq')::TEXT, 3, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.users WHERE encryption_key = v);
  END LOOP;
  RETURN v;
END $$;

CREATE OR REPLACE FUNCTION public.assign_audit_id() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.encryption_key := public.next_audit_id();      -- always from the database
  ELSIF coalesce(btrim(OLD.encryption_key), '') = '' THEN
    NEW.encryption_key := public.next_audit_id();      -- fill a missing one
  ELSE
    NEW.encryption_key := OLD.encryption_key;          -- permanent
  END IF;
  RETURN NEW;
END $$;

-- ── Fix existing rows (before the trigger, so the keep-as-is rule doesn't apply)
DROP TRIGGER IF EXISTS trg_assign_audit_id ON public.users;

-- Users without an ID
UPDATE public.users SET encryption_key = public.next_audit_id()
WHERE coalesce(btrim(encryption_key), '') = '';

-- Users sharing an ID: the first one keeps it, the others get a new one
WITH dupes AS (
  SELECT ctid, row_number() OVER (PARTITION BY encryption_key ORDER BY ctid) AS n
  FROM public.users
)
UPDATE public.users u SET encryption_key = public.next_audit_id()
FROM dupes d
WHERE u.ctid = d.ctid AND d.n > 1;

CREATE UNIQUE INDEX IF NOT EXISTS users_encryption_key_unique ON public.users (encryption_key);

CREATE TRIGGER trg_assign_audit_id
  BEFORE INSERT OR UPDATE ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.assign_audit_id();
