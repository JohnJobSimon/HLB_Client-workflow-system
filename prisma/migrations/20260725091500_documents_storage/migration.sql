-- Supabase Storage bucket for uploaded client documents (brief section 3/5).
-- Objects are stored at "<assignment_id>/<filename>" so RLS policies can key
-- off the assignment the same way the "documents" table policies do.
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false)
on conflict (id) do nothing;

create or replace function public.assignment_employee_id(p_assignment_id text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select employee_id from public.assignments where id = p_assignment_id;
$$;

create or replace function public.assignment_client_division(p_assignment_id text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select public.client_division_id(client_id) from public.assignments where id = p_assignment_id;
$$;

create policy "documents_storage_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'documents'
    and (
      public.assignment_employee_id((storage.foldername(name))[1]) = auth.uid()::text
      or (
        public.is_manager_or_supervisor()
        and public.assignment_client_division((storage.foldername(name))[1]) = public.current_user_division()
      )
    )
  );

create policy "documents_storage_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (
      public.assignment_employee_id((storage.foldername(name))[1]) = auth.uid()::text
      or (
        public.is_manager_or_supervisor()
        and public.assignment_client_division((storage.foldername(name))[1]) = public.current_user_division()
      )
    )
  );

create policy "documents_storage_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'documents'
    and (
      public.assignment_employee_id((storage.foldername(name))[1]) = auth.uid()::text
      or (
        public.is_manager_or_supervisor()
        and public.assignment_client_division((storage.foldername(name))[1]) = public.current_user_division()
      )
    )
  );
