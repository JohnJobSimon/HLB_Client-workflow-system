-- Supabase's default privileges only grant REFERENCES/TRIGGER/TRUNCATE to the
-- "authenticated" role on tables created outside the dashboard's table
-- editor (e.g. via Prisma migrations). RLS policies filter *rows*, but the
-- role still needs baseline table privileges to attempt the query at all.
grant usage on schema public to authenticated;

grant select, insert, update, delete on
  public.divisions,
  public.users,
  public.clients,
  public.services,
  public.stage_templates,
  public.assignments,
  public.stages,
  public.documents
to authenticated;

-- Keep future tables in sync automatically.
alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
