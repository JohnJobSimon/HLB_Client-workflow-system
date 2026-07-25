-- Row-Level Security + auth.users -> public.users sync.
--
-- Access model (per brief section 2/5):
--   employee              -> sees/updates only assignments (and their client/
--                            stages/documents) where they are the assignee
--   supervisor / manager  -> sees/updates everything within their own division
--
-- public.users.id is always auth.users.id (no independent identity). New users
-- are provisioned by a manager via supabase.auth.admin.inviteUserByEmail with
-- user_metadata = { role, division_id } — the trigger below reads that
-- metadata to create the matching public.users row. There is no public
-- self-signup, so role/division_id are always supplied by whoever invites.

-- ---------------------------------------------------------------------------
-- Helper functions (SECURITY DEFINER so RLS on "users" doesn't recurse when
-- other tables' policies look up the caller's role/division).
-- ---------------------------------------------------------------------------
create or replace function public.current_user_role()
returns "Role"
language sql
stable
security definer
set search_path = public
as $$
  select role from public.users where id = auth.uid()::text;
$$;

create or replace function public.current_user_division()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select division_id from public.users where id = auth.uid()::text;
$$;

create or replace function public.is_manager_or_supervisor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_user_role() in ('manager', 'supervisor');
$$;

-- ---------------------------------------------------------------------------
-- auth.users -> public.users sync trigger
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.users (id, email, name, role, division_id)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', new.email),
    coalesce((new.raw_user_meta_data->>'role')::"Role", 'employee'),
    new.raw_user_meta_data->>'division_id'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- Enable RLS
-- ---------------------------------------------------------------------------
alter table public.divisions enable row level security;
alter table public.users enable row level security;
alter table public.clients enable row level security;
alter table public.services enable row level security;
alter table public.stage_templates enable row level security;
alter table public.assignments enable row level security;
alter table public.stages enable row level security;
alter table public.documents enable row level security;

-- ---------------------------------------------------------------------------
-- divisions — reference data, readable by any authenticated user
-- ---------------------------------------------------------------------------
create policy "divisions_select_authenticated" on public.divisions
  for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- users — see your own row, or every row in your division if you manage it
-- ---------------------------------------------------------------------------
create policy "users_select_self" on public.users
  for select to authenticated
  using (id = auth.uid()::text);

create policy "users_select_division_for_managers" on public.users
  for select to authenticated
  using (public.is_manager_or_supervisor() and division_id = public.current_user_division());

-- ---------------------------------------------------------------------------
-- services / stage_templates — catalog data, readable by any authenticated user
-- ---------------------------------------------------------------------------
create policy "services_select_authenticated" on public.services
  for select to authenticated using (true);

create policy "stage_templates_select_authenticated" on public.stage_templates
  for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- clients — own division only; managers/supervisors can write, employees
-- can only see clients they have an assignment for
-- ---------------------------------------------------------------------------
create policy "clients_select_division" on public.clients
  for select to authenticated
  using (
    division_id = public.current_user_division()
    and (
      public.is_manager_or_supervisor()
      or exists (
        select 1 from public.assignments a
        where a.client_id = clients.id and a.employee_id = auth.uid()::text
      )
    )
  );

create policy "clients_write_managers" on public.clients
  for all to authenticated
  using (public.is_manager_or_supervisor() and division_id = public.current_user_division())
  with check (public.is_manager_or_supervisor() and division_id = public.current_user_division());

-- ---------------------------------------------------------------------------
-- assignments — employees see/update their own; managers see/update their division
-- ---------------------------------------------------------------------------
create policy "assignments_select_own_or_division" on public.assignments
  for select to authenticated
  using (
    employee_id = auth.uid()::text
    or (
      public.is_manager_or_supervisor()
      and exists (
        select 1 from public.clients c
        where c.id = assignments.client_id and c.division_id = public.current_user_division()
      )
    )
  );

create policy "assignments_write_managers" on public.assignments
  for insert to authenticated
  with check (
    public.is_manager_or_supervisor()
    and exists (
      select 1 from public.clients c
      where c.id = assignments.client_id and c.division_id = public.current_user_division()
    )
  );

create policy "assignments_update_own_or_managers" on public.assignments
  for update to authenticated
  using (
    employee_id = auth.uid()::text
    or (
      public.is_manager_or_supervisor()
      and exists (
        select 1 from public.clients c
        where c.id = assignments.client_id and c.division_id = public.current_user_division()
      )
    )
  )
  with check (
    employee_id = auth.uid()::text
    or (
      public.is_manager_or_supervisor()
      and exists (
        select 1 from public.clients c
        where c.id = assignments.client_id and c.division_id = public.current_user_division()
      )
    )
  );

create policy "assignments_delete_managers" on public.assignments
  for delete to authenticated
  using (
    public.is_manager_or_supervisor()
    and exists (
      select 1 from public.clients c
      where c.id = assignments.client_id and c.division_id = public.current_user_division()
    )
  );

-- ---------------------------------------------------------------------------
-- stages — inherit access from the parent assignment
-- ---------------------------------------------------------------------------
create policy "stages_select_via_assignment" on public.stages
  for select to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = stages.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (
            public.is_manager_or_supervisor()
            and exists (
              select 1 from public.clients c
              where c.id = a.client_id and c.division_id = public.current_user_division()
            )
          )
        )
    )
  );

create policy "stages_update_via_assignment" on public.stages
  for update to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = stages.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (
            public.is_manager_or_supervisor()
            and exists (
              select 1 from public.clients c
              where c.id = a.client_id and c.division_id = public.current_user_division()
            )
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.assignments a
      where a.id = stages.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (
            public.is_manager_or_supervisor()
            and exists (
              select 1 from public.clients c
              where c.id = a.client_id and c.division_id = public.current_user_division()
            )
          )
        )
    )
  );

-- ---------------------------------------------------------------------------
-- documents — same shape as stages
-- ---------------------------------------------------------------------------
create policy "documents_select_via_assignment" on public.documents
  for select to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = documents.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (
            public.is_manager_or_supervisor()
            and exists (
              select 1 from public.clients c
              where c.id = a.client_id and c.division_id = public.current_user_division()
            )
          )
        )
    )
  );

create policy "documents_write_via_assignment" on public.documents
  for all to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = documents.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (
            public.is_manager_or_supervisor()
            and exists (
              select 1 from public.clients c
              where c.id = a.client_id and c.division_id = public.current_user_division()
            )
          )
        )
    )
  )
  with check (
    exists (
      select 1 from public.assignments a
      where a.id = documents.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (
            public.is_manager_or_supervisor()
            and exists (
              select 1 from public.clients c
              where c.id = a.client_id and c.division_id = public.current_user_division()
            )
          )
        )
    )
  );
