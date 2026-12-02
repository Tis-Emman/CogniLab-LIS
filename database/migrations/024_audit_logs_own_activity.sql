-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 024: who may read the audit log.
-- Run after 023. Safe to re-run.
--
-- Before: every MedTech and Senior MedTech could read everyone's audit-log
-- entries (Access History), which name patients ("previewed the lab report of …").
-- Now (least privilege, Data Privacy Act RA 10173):
--   Admin                      : reads every entry (Admin → Audit Log).
--   MedTech / Senior MedTech /
--   Doctor                     : reads only their OWN entries (My Activity).
--   Nobody                     : can edit or delete entries (unchanged: there is
--                                no UPDATE or DELETE policy).
--
-- New entries are stamped by the database with the signed-in user's id, name
-- and Audit ID, so nobody can write an entry under someone else's name.
-- The server / SQL editor (service role) is not affected.
-- ─────────────────────────────────────────────────────────────────────────────

-- ── Read: admin all, everyone else only their own ───────────────────────────
DROP POLICY IF EXISTS audit_read     ON public.audit_logs;
DROP POLICY IF EXISTS audit_read_own ON public.audit_logs;

CREATE POLICY audit_read ON public.audit_logs FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR user_id::text = public.my_user_id()::text
  );

-- ── Write: the entry is always under the signed-in user ──────────────────────
CREATE OR REPLACE FUNCTION public.audit_logs_stamp() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id   UUID;
  v_name TEXT;
  v_key  TEXT;
BEGIN
  -- Only app users are stamped; the service role (server, SQL editor) is left as is
  IF coalesce(auth.role(), '') <> 'authenticated' THEN
    RETURN NEW;
  END IF;

  SELECT u.id, u.full_name, u.encryption_key
    INTO v_id, v_name, v_key
    FROM public.users u
   WHERE lower(u.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
   LIMIT 1;

  IF v_id IS NOT NULL THEN
    NEW.user_id        := v_id;
    NEW.user_name      := coalesce(nullif(btrim(v_name), ''), NEW.user_name);
    NEW.encryption_key := coalesce(nullif(btrim(v_key), ''), NEW.encryption_key);
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_audit_logs_stamp ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_stamp BEFORE INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.audit_logs_stamp();
