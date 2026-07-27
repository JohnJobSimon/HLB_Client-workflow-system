-- Adds the missing UPDATE policy on the "documents" bucket.
--
-- The original documents_storage migration created select/insert/delete but no
-- update. uploadDocumentFile() calls upload(..., { upsert: true }), and an
-- upsert over an object that already exists is an UPDATE on storage.objects —
-- so replacing a file failed for every user, every time, surfacing the raw
-- "new row violates row-level security policy" in the UI. A first upload
-- (INSERT) worked, which is why this went unnoticed until the multi-user RLS
-- test uploaded to the same path twice.
--
-- The predicate is identical to the other three policies: you may touch an
-- object under "<assignment_id>/..." if you are the assignment's employee, or a
-- manager/supervisor of the client's division.
--
-- USING governs which existing rows may be updated; WITH CHECK governs the row
-- as it will be after the update. Both are required — USING alone would let a
-- caller rename an object they can see into a folder they cannot.

create policy "documents_storage_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'documents'
    and (
      public.assignment_employee_id((storage.foldername(name))[1]) = auth.uid()::text
      or (
        public.is_manager_or_supervisor()
        and public.assignment_client_division((storage.foldername(name))[1]) = public.current_user_division()
      )
    )
  )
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
