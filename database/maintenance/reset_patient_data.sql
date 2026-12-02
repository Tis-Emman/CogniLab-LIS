-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — RESET PATIENT DATA (maintenance script, NOT a migration)
--
-- !! PERMANENT. There is no undo. Back up first (Supabase → Database → Backups,
-- !! or export the tables as CSV) if you might need any of this data again.
--
-- DELETES everything about patients and the work done on them:
--   patients, test_requests, specimen_tracking, test_results, quality_checks,
--   billing, report_releases (signed releases), doctor_notes, audit_logs
--
-- KEEPS the accounts and setup:
--   users (Admin, MedTechs, Senior MedTechs, doctor logins), doctors,
--   user_signatures, lab_settings (pathologist), test_prices,
--   Supabase Auth logins, and every user's Audit ID
--
-- How to run: Supabase → SQL Editor. Run STEP 1 first to see what will go.
-- Then run STEP 2. It is all-or-nothing: if anything fails, nothing is deleted.
-- ─────────────────────────────────────────────────────────────────────────────


-- ── STEP 1: preview (changes nothing) ───────────────────────────────────────
SELECT 'patients'          AS table_name, count(*) AS rows_to_delete FROM public.patients
UNION ALL SELECT 'test_requests',     count(*) FROM public.test_requests
UNION ALL SELECT 'specimen_tracking', count(*) FROM public.specimen_tracking
UNION ALL SELECT 'test_results',      count(*) FROM public.test_results
UNION ALL SELECT 'quality_checks',    count(*) FROM public.quality_checks
UNION ALL SELECT 'billing',           count(*) FROM public.billing
UNION ALL SELECT 'report_releases',   count(*) FROM public.report_releases
UNION ALL SELECT 'doctor_notes',      count(*) FROM public.doctor_notes
UNION ALL SELECT 'audit_logs',        count(*) FROM public.audit_logs
UNION ALL SELECT '-- kept: users',    count(*) FROM public.users
UNION ALL SELECT '-- kept: doctors',  count(*) FROM public.doctors;


-- ── STEP 2: delete ──────────────────────────────────────────────────────────
-- TRUNCATE empties the tables in one go. It skips the per-row delete guards
-- (paid bills, released results, QC records), which is intended for a full reset.
-- No CASCADE: if some other table still points at these, it stops with an error
-- instead of silently emptying that table too.
BEGIN;

TRUNCATE TABLE
  public.doctor_notes,
  public.quality_checks,
  public.test_results,
  public.report_releases,
  public.specimen_tracking,
  public.billing,
  public.test_requests,
  public.patients,
  public.audit_logs
RESTART IDENTITY;

COMMIT;

-- Check: all nine should now be 0, and users/doctors unchanged.
-- (Run STEP 1 again.)
