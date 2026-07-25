-- Fixes "infinite recursion detected in policy for relation clients":
-- clients' SELECT policy checked assignments (RLS-protected) for a matching
-- row, and assignments' policy checked clients (RLS-protected) right back.
-- SECURITY DEFINER functions run as the function owner (bypasses RLS), so
-- routing these cross-table checks through them breaks the cycle — same
-- technique already used for current_user_role()/current_user_division().

create or replace function public.employee_has_assignment_for_client(p_client_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.assignments a
    where a.client_id = p_client_id and a.employee_id = auth.uid()::text
  );
$$;

create or replace function public.client_division_id(p_client_id text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select division_id from public.clients where id = p_client_id;
$$;

-- ---------------------------------------------------------------------------
-- clients: use the definer function instead of an EXISTS on assignments
-- ---------------------------------------------------------------------------
drop policy "clients_select_division" on public.clients;
create policy "clients_select_division" on public.clients
  for select to authenticated
  using (
    division_id = public.current_user_division()
    and (
      public.is_manager_or_supervisor()
      or public.employee_has_assignment_for_client(clients.id)
    )
  );

-- ---------------------------------------------------------------------------
-- assignments: use client_division_id() instead of an EXISTS on clients
-- ---------------------------------------------------------------------------
drop policy "assignments_select_own_or_division" on public.assignments;
create policy "assignments_select_own_or_division" on public.assignments
  for select to authenticated
  using (
    employee_id = auth.uid()::text
    or (public.is_manager_or_supervisor() and public.client_division_id(client_id) = public.current_user_division())
  );

drop policy "assignments_write_managers" on public.assignments;
create policy "assignments_write_managers" on public.assignments
  for insert to authenticated
  with check (
    public.is_manager_or_supervisor()
    and public.client_division_id(client_id) = public.current_user_division()
  );

drop policy "assignments_update_own_or_managers" on public.assignments;
create policy "assignments_update_own_or_managers" on public.assignments
  for update to authenticated
  using (
    employee_id = auth.uid()::text
    or (public.is_manager_or_supervisor() and public.client_division_id(client_id) = public.current_user_division())
  )
  with check (
    employee_id = auth.uid()::text
    or (public.is_manager_or_supervisor() and public.client_division_id(client_id) = public.current_user_division())
  );

drop policy "assignments_delete_managers" on public.assignments;
create policy "assignments_delete_managers" on public.assignments
  for delete to authenticated
  using (
    public.is_manager_or_supervisor()
    and public.client_division_id(client_id) = public.current_user_division()
  );

-- ---------------------------------------------------------------------------
-- stages / documents: their EXISTS on assignments joined to clients — swap
-- the clients EXISTS for the definer function too
-- ---------------------------------------------------------------------------
drop policy "stages_select_via_assignment" on public.stages;
create policy "stages_select_via_assignment" on public.stages
  for select to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = stages.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (public.is_manager_or_supervisor() and public.client_division_id(a.client_id) = public.current_user_division())
        )
    )
  );

drop policy "stages_update_via_assignment" on public.stages;
create policy "stages_update_via_assignment" on public.stages
  for update to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = stages.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (public.is_manager_or_supervisor() and public.client_division_id(a.client_id) = public.current_user_division())
        )
    )
  )
  with check (
    exists (
      select 1 from public.assignments a
      where a.id = stages.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (public.is_manager_or_supervisor() and public.client_division_id(a.client_id) = public.current_user_division())
        )
    )
  );

drop policy "documents_select_via_assignment" on public.documents;
create policy "documents_select_via_assignment" on public.documents
  for select to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = documents.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (public.is_manager_or_supervisor() and public.client_division_id(a.client_id) = public.current_user_division())
        )
    )
  );

drop policy "documents_write_via_assignment" on public.documents;
create policy "documents_write_via_assignment" on public.documents
  for all to authenticated
  using (
    exists (
      select 1 from public.assignments a
      where a.id = documents.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (public.is_manager_or_supervisor() and public.client_division_id(a.client_id) = public.current_user_division())
        )
    )
  )
  with check (
    exists (
      select 1 from public.assignments a
      where a.id = documents.assignment_id
        and (
          a.employee_id = auth.uid()::text
          or (public.is_manager_or_supervisor() and public.client_division_id(a.client_id) = public.current_user_division())
        )
    )
  );
