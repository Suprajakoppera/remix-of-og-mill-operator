CREATE OR REPLACE FUNCTION public.is_staff(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id)
$$;
REVOKE EXECUTE ON FUNCTION public.is_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_staff(uuid) TO authenticated, service_role;

-- Every always-true rule for signed-in users now requires an Owner-assigned role.
DO $$
DECLARE
  r record;
  stmt text;
  chk constant text := '(select public.is_staff((select auth.uid())))';
BEGIN
  FOR r IN
    SELECT tablename, policyname, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
      AND roles = ARRAY['authenticated']::name[]
      AND (qual = 'true' OR with_check = 'true')
  LOOP
    stmt := format('ALTER POLICY %I ON public.%I', r.policyname, r.tablename);
    IF r.qual = 'true' THEN
      stmt := stmt || ' USING (' || chk || ')';
    END IF;
    IF r.with_check = 'true' THEN
      stmt := stmt || ' WITH CHECK (' || chk || ')';
    END IF;
    EXECUTE stmt;
  END LOOP;
END $$;

-- Roles: own rows only (the Owner keeps full access through ur_mgr).
ALTER POLICY ur_sel ON public.user_roles USING (user_id = (select auth.uid()));

-- Batch history: append-only for staff.
DROP POLICY IF EXISTS batch_audit_log_write_all ON public.batch_audit_log;
CREATE POLICY batch_audit_log_insert_staff ON public.batch_audit_log
  FOR INSERT TO authenticated
  WITH CHECK ((select public.is_staff((select auth.uid()))));

-- Analysis records: creator or Owner may delete.
ALTER POLICY analysis_records_delete_auth ON public.analysis_records
  USING (created_by = (select auth.uid()) OR (select public.is_owner((select auth.uid()))));

-- Files
DROP POLICY IF EXISTS godown_photos_auth_read ON storage.objects;
DROP POLICY IF EXISTS godown_photos_auth_insert ON storage.objects;
DROP POLICY IF EXISTS godown_photos_auth_update ON storage.objects;
DROP POLICY IF EXISTS godown_photos_auth_delete ON storage.objects;
DROP POLICY IF EXISTS payment_proofs_auth_read ON storage.objects;
DROP POLICY IF EXISTS payment_proofs_auth_insert ON storage.objects;
DROP POLICY IF EXISTS payment_proofs_auth_update ON storage.objects;

CREATE POLICY godown_photos_staff_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'godown-photos' AND (select public.is_staff((select auth.uid()))));
CREATE POLICY godown_photos_staff_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'godown-photos' AND owner_id = (select auth.uid())::text
              AND (select public.is_staff((select auth.uid()))));
CREATE POLICY godown_photos_uploader_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'godown-photos' AND (owner_id = (select auth.uid())::text OR (select public.is_owner((select auth.uid())))))
  WITH CHECK (bucket_id = 'godown-photos' AND (owner_id = (select auth.uid())::text OR (select public.is_owner((select auth.uid())))));
CREATE POLICY godown_photos_uploader_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'godown-photos' AND (owner_id = (select auth.uid())::text OR (select public.is_owner((select auth.uid())))));

CREATE POLICY payment_proofs_staff_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'payment-proofs' AND (select public.is_staff((select auth.uid()))));
CREATE POLICY payment_proofs_staff_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'payment-proofs' AND owner_id = (select auth.uid())::text
              AND (select public.is_staff((select auth.uid()))));
CREATE POLICY payment_proofs_uploader_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'payment-proofs' AND (owner_id = (select auth.uid())::text OR (select public.is_owner((select auth.uid())))))
  WITH CHECK (bucket_id = 'payment-proofs' AND (owner_id = (select auth.uid())::text OR (select public.is_owner((select auth.uid())))));

-- Master reset: server-only. The app's server confirms the Owner, then calls it.
DO $$
DECLARE
  def text;
  patched text;
BEGIN
  def := pg_get_functiondef('public.master_reset()'::regprocedure);
  patched := replace(def,
    'IF NOT public.is_owner(auth.uid()) THEN',
    'IF coalesce(auth.role(), '''') <> ''service_role'' AND NOT public.is_owner(auth.uid()) THEN');
  IF patched = def THEN
    RAISE EXCEPTION 'master_reset owner check not found';
  END IF;
  EXECUTE patched;
END $$;
REVOKE EXECUTE ON FUNCTION public.master_reset() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.master_reset() TO service_role;