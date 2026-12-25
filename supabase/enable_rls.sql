-- Run once in Supabase: SQL Editor > New query > paste > Run. Re-run after adding tables (or after `migrate`).
--
-- WHY: Supabase exposes every table in the `public` schema through its REST API. Django talks to the database
-- directly as a privileged role, so it never needs that REST access. Turning on Row Level Security with NO policies
-- makes the REST API return nothing for these tables, so nobody can read accounts, usage or provider settings
-- with the public anon key. Django is unaffected (it connects with a role that bypasses RLS).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- Check: every row should show rowsecurity = true
SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;
