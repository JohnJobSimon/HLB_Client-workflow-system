-- Soft delete ("trash") for clients and assignments.
--
-- Deleting is reversible: the row gets a deleted_at stamp, disappears from
-- every list, and is restored or removed for good from /trash. Nothing a single
-- click can reach destroys a client's history — which matters here because
-- deleting a client cascades to its assignments, stages and documents.
--
-- Who may delete is enforced in the database, not only in the action:
--
--   clients      Already covered. clients_write_managers is FOR ALL, limited to
--                managers/supervisors of the row's own division, so both
--                stamping deleted_at (UPDATE) and purging (DELETE) are
--                restricted by it.
--
--   assignments  Not covered, and cannot be by a policy alone.
--                assignments_update_own_or_managers deliberately lets the
--                assigned employee update their own row — that is what stage
--                work needs — and a policy cannot tell "changed the due date"
--                from "set deleted_at", because USING sees the old row and
--                WITH CHECK sees the new one, never both at once. A trigger
--                sees both, so the trigger below is what makes moving an
--                assignment to the trash (or restoring it) a manager's act.
--                assignments_delete_managers already restricts the purge.
--
-- Hiding trashed rows from ordinary lists is a filter in the read queries, not
-- a policy: /trash has to read exactly the rows every other page hides, so
-- "deleted" is a state the queries select on, while "who may delete" stays an
-- access rule and lives here.

alter table public.clients     add column deleted_at timestamp(3);
alter table public.assignments add column deleted_at timestamp(3);

create or replace function public.enforce_assignment_delete_privilege()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.deleted_at is distinct from old.deleted_at
     and not public.is_manager_or_supervisor() then
    raise exception 'Only a manager or supervisor can move an assignment to the trash or restore it'
      using errcode = 'insufficient_privilege';
  end if;

  return new;
end;
$$;

drop trigger if exists assignments_soft_delete_privilege on public.assignments;
create trigger assignments_soft_delete_privilege
  before update on public.assignments
  for each row execute function public.enforce_assignment_delete_privilege();
