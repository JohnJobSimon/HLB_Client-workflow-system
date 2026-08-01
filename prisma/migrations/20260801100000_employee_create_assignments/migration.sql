-- Let an employee create their own assignments.
--
-- Until now only a manager or supervisor could create an assignment. This
-- opens it to any employee, for themselves, on a client that is already
-- onboarded. Managers/supervisors keep exactly what they had: they may assign
-- to anyone in their division, onboarded or not.
--
-- WHY THIS IS A MIGRATION AND NOT JUST AN APP-CODE CHECK.
--
-- The working assumption when this was requested was that RLS already allowed
-- it and only an INSERT-time check in the action was needed. That was tested
-- against the real database rather than read off the policy text, and it does
-- not hold. Employee A, inserting an assignment for *themselves* on a client
-- they already work on, was refused three separate times:
--
--   1. assignments_write_managers  — `42501 new row violates row-level
--      security policy for table "assignments"`. It required
--      is_manager_or_supervisor() outright.
--   2. stages_insert_managers      — the same 42501 on "stages". Assignment
--      creation generates the stage rows in the same transaction, so even with
--      (1) fixed the whole transaction would still roll back. Two independent
--      blockers, and fixing either alone fixes nothing.
--   3. clients_select_division     — an employee could not even SEE a client
--      they had no assignment for. Demonstrated with a throwaway onboarded
--      client in that employee's own division: invisible. Without this one, an
--      employee can only ever add work to a client someone already gave them.
--
-- All three are widened below. Every predicate stays scoped to the caller's
-- own division, and every cross-table lookup goes through a SECURITY DEFINER
-- function — reading an RLS-protected table directly from a policy is what
-- caused the recursion fixed in 20260724103000.
--
-- ROLLBACK SAFETY (README, "Rolling back"). Each new policy is strictly wider
-- than the one it replaces: everything a manager could do before, a manager can
-- still do, with the same predicate. So the previous deployment — which only
-- ever inserts as a manager — keeps working unchanged against a database
-- carrying these policies, and promoting an older Vercel build needs no
-- database change. Nothing is dropped that shipped code reads; policy names are
-- not referenced anywhere in the app.

-- ---------------------------------------------------------------------------
-- helper: is this client onboarded?
-- ---------------------------------------------------------------------------
-- Same shape and reason as client_division_id() next to it: the assignments
-- policy needs a column from `clients`, and clients is itself RLS-protected.
-- SECURITY DEFINER runs as the owner, so the lookup cannot recurse back into
-- the clients policy — and cannot be affected by whether the caller happens to
-- be able to see that client, which is a different question from whether the
-- client is onboarded.
create or replace function public.client_is_onboarded(p_client_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select onboarding_approved from public.clients where id = p_client_id), false);
$$;

-- ---------------------------------------------------------------------------
-- clients: an employee may also see onboarded clients in their division
-- ---------------------------------------------------------------------------
-- The employee_has_assignment_for_client() branch is KEPT, not replaced. An
-- employee can be assigned to a client whose onboarding was never approved
-- (the brief makes onboarding an approval step, not a hard block), and they can
-- see that client today. Dropping the branch in favour of `onboarding_approved`
-- alone would take that away and break a page they currently use.
drop policy "clients_select_division" on public.clients;
create policy "clients_select_division" on public.clients
  for select to authenticated
  using (
    division_id = public.current_user_division()
    and (
      public.is_manager_or_supervisor()
      or onboarding_approved
      or public.employee_has_assignment_for_client(clients.id)
    )
  );

-- ---------------------------------------------------------------------------
-- assignments: insert — managers as before, employees for themselves only
-- ---------------------------------------------------------------------------
-- The `employee_id = auth.uid()` branch is the self-assign rule, and it lives
-- here as well as in createAssignment on purpose. The app check exists to give
-- a readable message; this one is what actually decides, and it holds even if
-- the action is bypassed or a future caller forgets the check.
--
-- The onboarding requirement applies ONLY to the employee branch. Managers
-- could always create an assignment for a client mid-onboarding — the form
-- warns rather than blocks — and changing that here would be an unrelated
-- restriction smuggled into this migration.
drop policy "assignments_write_managers" on public.assignments;
create policy "assignments_insert_self_or_managers" on public.assignments
  for insert to authenticated
  with check (
    public.client_division_id(client_id) = public.current_user_division()
    and (
      public.is_manager_or_supervisor()
      or (
        employee_id = auth.uid()::text
        and public.client_is_onboarded(client_id)
      )
    )
  );

-- ---------------------------------------------------------------------------
-- stages: insert — follows whoever is allowed to create the assignment
-- ---------------------------------------------------------------------------
-- This policy's whole job is to mirror "who may create an assignment", because
-- the stages are generated from the service template inside that same
-- transaction. It was written manager-only for the same reason the assignments
-- policy was, and has to move with it or assignment creation half-succeeds and
-- rolls back.
--
-- The EXISTS reads public.assignments, which is RLS-protected, and that is
-- fine here (it is what the previous version did too): the row was just
-- inserted by this transaction and assignments_select_own_or_division makes it
-- visible to its own employee. The explicit employee_id check is kept anyway
-- rather than leaned on implicitly — a security predicate should say what it
-- means.
drop policy "stages_insert_managers" on public.stages;
create policy "stages_insert_own_or_managers" on public.stages
  for insert to authenticated
  with check (
    exists (
      select 1 from public.assignments a
      where a.id = stages.assignment_id
        and public.client_division_id(a.client_id) = public.current_user_division()
        and (
          public.is_manager_or_supervisor()
          or a.employee_id = auth.uid()::text
        )
    )
  );
