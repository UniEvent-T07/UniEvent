-- Run using psql as the migration owner with -v api_role=<existing dedicated login>.
-- The password is provisioned separately and is never embedded in this file.
\set ON_ERROR_STOP on
BEGIN;
SELECT set_config('unievent.api_role', :'api_role', true);
DO $body$
DECLARE
  api_name text := current_setting('unievent.api_role');
  item record;
  demo record;
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = api_name
    AND rolcanlogin AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb)
    OR api_name IN ('anon', 'authenticated', 'service_role') THEN
    RAISE EXCEPTION 'Use a dedicated, unprivileged API login';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated')
    AND pg_has_role(oid, api_name, 'MEMBER')) THEN
    RAISE EXCEPTION 'Client roles must not inherit the API role';
  END IF;
  IF EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')
    AND pg_has_role(api_name, c.relowner, 'MEMBER')) THEN
    RAISE EXCEPTION 'API role must not own or inherit ownership of application tables';
  END IF;
  EXECUTE format('GRANT USAGE ON SCHEMA public TO %I', api_name);
  FOR item IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='r'
    AND c.relname = ANY (ARRAY['users','sessions','role_assignments','audit_logs','organisations','events','review_snapshots','review_rounds','review_decisions','ticket_types','reservations','allocations','payment_receipts','payment_exceptions','external_refunds','payment_anomaly_evidences','policy_review_records','tickets','ticket_email_dispatches','attendance_records','login_attempts','demo_runs'])
  LOOP
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid=format('public.%I',item.relname)::regclass) THEN
      RAISE EXCEPTION 'Apply all RLS migrations before configuring the API role';
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO %I', item.relname, api_name);
    EXECUTE format('DROP POLICY IF EXISTS unievent_api_access ON public.%I', item.relname);
    EXECUTE format('CREATE POLICY unievent_api_access ON public.%I TO %I USING (true) WITH CHECK (true)', item.relname, api_name);
  END LOOP;
  -- Session creation crosses from the primary connection to active demo.users.
  FOR demo IN SELECT id,schema_name FROM public.demo_runs WHERE active FOR SHARE
  LOOP
    IF demo.id !~ '^[a-f0-9]{32}$' OR demo.schema_name <> 'unievent_demo_' || demo.id THEN
      RAISE EXCEPTION 'Invalid active demo schema';
    END IF;
    EXECUTE format('GRANT USAGE ON SCHEMA %I TO %I', demo.schema_name, api_name);
    EXECUTE format('GRANT SELECT (id,status,email_verified_at), UPDATE (id) ON %I.users TO %I', demo.schema_name, api_name);
    EXECUTE format('DROP POLICY IF EXISTS unievent_session_read ON %I.users', demo.schema_name);
    EXECUTE format('DROP POLICY IF EXISTS unievent_session_lock ON %I.users', demo.schema_name);
    EXECUTE format('CREATE POLICY unievent_session_read ON %I.users FOR SELECT TO %I USING (id IN (SELECT id FROM public.users WHERE demo_slot BETWEEN 1 AND 6))', demo.schema_name, api_name);
    EXECUTE format('CREATE POLICY unievent_session_lock ON %I.users FOR UPDATE TO %I USING (id IN (SELECT id FROM public.users WHERE demo_slot BETWEEN 1 AND 6)) WITH CHECK (false)', demo.schema_name, api_name);
  END LOOP;
  EXECUTE format('REVOKE ALL ON public.audit_logs FROM %I', api_name);
  EXECUTE format('GRANT SELECT, INSERT ON public.audit_logs TO %I', api_name);
  IF has_table_privilege(api_name,'public.audit_logs','UPDATE')
    OR has_any_column_privilege(api_name,'public.audit_logs','UPDATE')
    OR has_table_privilege(api_name,'public.audit_logs','DELETE')
    OR has_table_privilege(api_name,'public.audit_logs','TRUNCATE')
    OR has_table_privilege(api_name,'public.audit_logs','TRIGGER') THEN
    RAISE EXCEPTION 'Inherited privileges still allow audit changes. Remove those grants before retrying';
  END IF;
END
$body$;
COMMIT;
