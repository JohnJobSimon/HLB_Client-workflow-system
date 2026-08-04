-- Employee management: lifecycle state on public.users so the firm can invite,
-- suspend, reactivate and remove staff from inside the app instead of the
-- Supabase dashboard.
--
-- Shape of the change, and why each part is where it is:
--
--   status        invited -> active -> suspended. "invited" means the auth
--                 account exists and the email has gone out but nobody has
--                 signed in yet; the flip to active happens on first successful
--                 login (src/lib/login-record.ts), not by anyone clicking
--                 anything. Defaulted to 'active' so every user that predates
--                 this migration keeps working — they are, by definition,
--                 people who already signed in.
--
--   deleted_at    Removal is a soft delete, like clients and assignments. It
--                 has to be: assignments.employee_id is a foreign key to this
--                 table, so hard-deleting somebody who has ever been assigned
--                 work would either orphan that history or cascade it away.
--                 The app refuses removal while *active* assignments exist and
--                 soft-deletes otherwise, which keeps completed work attributable.
--
--   invited_by    Who sent the invitation. ON DELETE SET NULL rather than
--                 CASCADE — a manager leaving the firm must not delete the
--                 records of everyone they hired.
--
-- Rollback safety (README, "Rolling back"): every column is nullable or
-- defaulted and nothing is renamed or dropped, so the previous deployment runs
-- unchanged against a database carrying them.

create type "EmployeeStatus" as enum ('invited', 'active', 'suspended');

alter table public.users
  add column status         "EmployeeStatus" not null default 'active',
  add column phone          text,
  add column invited_by     text,
  add column invited_at     timestamp(3),
  add column last_login_at  timestamp(3),
  add column deleted_at     timestamp(3);

alter table public.users
  add constraint users_invited_by_fkey
  foreign key (invited_by) references public.users(id) on delete set null;

create index users_status_idx on public.users (status);

-- ---------------------------------------------------------------------------
-- Sync trigger: carry the new profile fields across from the invite metadata.
--
-- This is still the only thing that creates a public.users row. The invite path
-- calls Supabase's admin API with user_metadata, Supabase inserts into
-- auth.users, and this trigger copies the metadata into the profile — so there
-- is no window where an auth account exists without a profile, and no second
-- write from the app to race with.
--
-- status defaults to 'invited' here rather than 'active': from now on every new
-- account arrives by invitation and has not been signed into yet. (The column
-- default above is 'active' and applies only to the backfill of existing rows.)
--
-- The division check below is the one piece of authorisation that could not be
-- a policy. Creating an employee is not an INSERT the app performs — it is a
-- consequence of Supabase's admin API creating an auth.users row, and this
-- trigger is SECURITY DEFINER, so RLS is not consulted anywhere along that
-- path. Without the check, a manager who tampered with the division field on
-- the invite form would place a new account in a division they have no rights
-- over, and no policy would ever see it. Tying the new row's division to the
-- inviter's own puts that rule in the database next to every other one.
--
-- Rows created without an invited_by (the seed scripts, and any account made by
-- hand in the Supabase dashboard) are unaffected — there is no inviter to
-- constrain them against.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invited_by       text := nullif(new.raw_user_meta_data->>'invited_by', '');
  v_division_id      text := new.raw_user_meta_data->>'division_id';
  v_inviter_division text;
  v_inviter_role     "Role";
begin
  if v_invited_by is not null then
    select division_id, role
      into v_inviter_division, v_inviter_role
      from public.users
     where id = v_invited_by;

    if v_inviter_division is null then
      raise exception 'Unknown inviter'
        using errcode = 'insufficient_privilege';
    end if;

    if v_inviter_role not in ('manager', 'supervisor') then
      raise exception 'Only a manager or supervisor can invite an employee'
        using errcode = 'insufficient_privilege';
    end if;

    if v_inviter_division is distinct from v_division_id then
      raise exception 'An invitation must place the new account in the inviter''s own division'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  insert into public.users (
    id, email, name, role, division_id, phone, status, invited_by, invited_at
  )
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'name', new.email),
    coalesce((new.raw_user_meta_data->>'role')::"Role", 'employee'),
    v_division_id,
    nullif(new.raw_user_meta_data->>'phone', ''),
    coalesce((new.raw_user_meta_data->>'status')::"EmployeeStatus", 'invited'),
    v_invited_by,
    now()
  );
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who may write a users row.
--
-- Until now this table had SELECT policies only, so nothing in the app could
-- write it at all and every account was made by hand in the Supabase dashboard.
-- Managers and supervisors may now update profiles in their own division.
--
-- No INSERT policy on purpose: rows are created by the SECURITY DEFINER trigger
-- above, as a consequence of an auth account being created. Letting the app
-- insert profiles directly would allow a profile with no login behind it.
--
-- No DELETE policy on purpose either: removal is the soft delete described at
-- the top, which is an UPDATE. Nothing in the app hard-deletes a user.
--
-- Note what the two clauses do together: USING sees the row as it was and
-- WITH CHECK sees it as it will be, so requiring division_id = the caller's own
-- division in both means a manager can neither reach into another division nor
-- move somebody out of theirs.
-- ---------------------------------------------------------------------------
create policy "users_update_managers" on public.users
  for update to authenticated
  using (public.is_manager_or_supervisor() and division_id = public.current_user_division())
  with check (public.is_manager_or_supervisor() and division_id = public.current_user_division());

-- ---------------------------------------------------------------------------
-- The escalation guard.
--
-- The policy above deliberately covers the caller's own row too — a manager's
-- row is in their own division. On its own that would let a manager edit their
-- own role, suspend themselves out of the system, or (with a second manager's
-- row) quietly rewrite the org chart. A policy cannot express "any row except
-- your own, for these columns" because it never sees the old and new row
-- together; a trigger does. Same reasoning, and same shape, as
-- enforce_assignment_delete_privilege in 20260727120000.
--
-- auth.uid() is null when a statement runs as the table owner (the seed
-- scripts, migrations, the login recorder), so `new.id = auth.uid()::text`
-- is null there and the guard stands aside — it constrains signed-in callers
-- only, which is exactly who it is for.
-- ---------------------------------------------------------------------------
create or replace function public.enforce_user_self_edit_limits()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.id = auth.uid()::text then
    if new.role is distinct from old.role then
      raise exception 'You cannot change your own role'
        using errcode = 'insufficient_privilege';
    end if;

    if new.division_id is distinct from old.division_id then
      raise exception 'You cannot change your own division'
        using errcode = 'insufficient_privilege';
    end if;

    if new.status is distinct from old.status then
      raise exception 'You cannot change your own account status'
        using errcode = 'insufficient_privilege';
    end if;

    if new.deleted_at is distinct from old.deleted_at then
      raise exception 'You cannot remove your own account'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists users_self_edit_limits on public.users;
create trigger users_self_edit_limits
  before update on public.users
  for each row execute function public.enforce_user_self_edit_limits();
