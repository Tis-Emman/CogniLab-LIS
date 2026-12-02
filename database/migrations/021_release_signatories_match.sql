-- ─────────────────────────────────────────────────────────────────────────────
-- CogniLab LIS — Migration 021: a report is signed by the people who did it.
-- Run after 020. Safe to re-run.
--
-- release_report() (migration 016) now also refuses a release when:
--   • the results come from more than one test request (one report = one visit);
--   • the named encoder did not encode them (test_results.created_by, which the
--     database stamps with the encoder's name when the result is saved);
--   • the named quality checker did not do their newest quality check
--     (quality_checks.checked_by_id / checked_by, also stamped by the database).
-- Older results with no recorded encoder / quality check are not blocked.
-- Nothing else changes: same parameters, same signed snapshot, same printout.
-- ─────────────────────────────────────────────────────────────────────────────

-- True when the stored "who" (a name, email or id) is this user.
CREATE OR REPLACE FUNCTION public.signer_is(p_user_id TEXT, p_who TEXT) RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id::text = p_user_id
      AND (   lower(btrim(u.full_name))                  = lower(btrim(p_who))
           OR lower(btrim(coalesce(u.signatory_name, ''))) = lower(btrim(p_who))
           OR lower(btrim(coalesce(u.email, '')))          = lower(btrim(p_who))
           OR u.id::text                                   = btrim(p_who)));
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
  v_bad   TEXT;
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

  -- One report = one visit (test request)
  IF (SELECT count(DISTINCT coalesce(t.test_request_id::text, 'none'))
        FROM public.test_results t
       WHERE t.id = ANY (p_result_ids) AND t.status = 'approved') > 1 THEN
    RAISE EXCEPTION 'These results belong to different visits. Release each visit as its own report.';
  END IF;

  -- The encoder must be the person who encoded every one of these results
  SELECT string_agg(DISTINCT t.test_name || ' (encoded by ' || t.created_by || ')', ', ') INTO v_bad
    FROM public.test_results t
   WHERE t.id = ANY (p_result_ids) AND t.status = 'approved'
     AND nullif(btrim(t.created_by), '') IS NOT NULL
     AND NOT public.signer_is(p_encoder_id, t.created_by);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'The encoder on the report must be the MedTech who encoded the results: %', v_bad;
  END IF;

  -- The quality checker must be the person who did the newest quality check of each result
  SELECT string_agg(DISTINCT x.test_name || ' (checked by ' || x.checked_by || ')', ', ') INTO v_bad
    FROM (
      SELECT DISTINCT ON (q.test_result_id) t.test_name, q.checked_by, q.checked_by_id
        FROM public.quality_checks q
        JOIN public.test_results t ON t.id::text = q.test_result_id::text
       WHERE t.id = ANY (p_result_ids) AND t.status = 'approved'
         AND (q.checked_by_id IS NOT NULL OR nullif(btrim(q.checked_by), '') IS NOT NULL)
       ORDER BY q.test_result_id, q.created_at DESC NULLS LAST
    ) x
   WHERE CASE WHEN x.checked_by_id IS NOT NULL THEN x.checked_by_id::text <> p_qc_id
              ELSE NOT public.signer_is(p_qc_id, x.checked_by) END;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'The quality checker on the report must be the MedTech who checked the results: %', v_bad;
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
REVOKE ALL ON FUNCTION public.signer_is(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.signer_is(TEXT, TEXT) TO authenticated;
