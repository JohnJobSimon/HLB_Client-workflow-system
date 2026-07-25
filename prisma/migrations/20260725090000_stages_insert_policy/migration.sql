-- Stages only had select/update policies. Assignment creation (Stage 2)
-- auto-generates stages from the service's StageTemplate, which needs an
-- INSERT policy — restricted to managers/supervisors of the assignment's
-- division, matching who is allowed to create assignments in the first place.
create policy "stages_insert_managers" on public.stages
  for insert to authenticated
  with check (
    exists (
      select 1 from public.assignments a
      where a.id = stages.assignment_id
        and public.is_manager_or_supervisor()
        and public.client_division_id(a.client_id) = public.current_user_division()
    )
  );
