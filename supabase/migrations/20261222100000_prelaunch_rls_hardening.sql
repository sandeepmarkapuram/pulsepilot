-- Pre-launch hardening: tenant isolation, privilege-escalation guards, org timezone, duplicate/overlap guards.
-- Live schema notes: org column is organization_id; "announcements" == flash_news; attendance == attendance_logs.
-- SECURITY DEFINER RPCs run as the table owner (current_user = postgres); direct client writes run as
-- 'authenticated'. Guard triggers key off current_user so the RPCs / service_role are unaffected.

---------------------------------------------------------------------------------------------------
-- 0. Helpers
---------------------------------------------------------------------------------------------------
alter function public.current_user_org_id() set search_path = public;
alter function public.is_current_user_admin() set search_path = public;
alter function public.is_platform_super_admin() set search_path = public;

create or replace function public.pp_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select lower(role) in ('hr_admin','admin','org_admin','super_admin')
                   from team_members where id = auth.uid() and is_active), false)
$$;
create or replace function public.pp_is_manager_or_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select lower(role) in ('hr_admin','admin','org_admin','super_admin','hr_manager','manager','team_lead')
                   from team_members where id = auth.uid() and is_active), false)
$$;
revoke all on function public.pp_is_admin(), public.pp_is_manager_or_admin() from public, anon;
grant execute on function public.pp_is_admin(), public.pp_is_manager_or_admin() to authenticated, service_role;

---------------------------------------------------------------------------------------------------
-- 1. Org timezone (default Asia/Kolkata; existing rows get the default, nothing else changes)
---------------------------------------------------------------------------------------------------
alter table public.organizations add column if not exists timezone text not null default 'Asia/Kolkata';

create or replace function public.validate_org_timezone() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from pg_timezone_names where name = new.timezone) then
    raise exception 'Invalid time zone: %', new.timezone;
  end if;
  return new;
end $$;
drop trigger if exists trg_validate_org_timezone on public.organizations;
create trigger trg_validate_org_timezone before insert or update of timezone on public.organizations
  for each row execute function public.validate_org_timezone();

-- "Today" in the organization's own time zone (not UTC CURRENT_DATE).
create or replace function public.org_today(p_org uuid default null) returns date
language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce(
    (select o.timezone from organizations o where o.id = coalesce(p_org, public.current_user_org_id())),
    'Asia/Kolkata'))::date
$$;
revoke all on function public.org_today(uuid) from public, anon;
grant execute on function public.org_today(uuid) to authenticated, service_role;

alter table public.attendance_logs alter column work_date set default public.org_today();

---------------------------------------------------------------------------------------------------
-- 2. Cross-tenant leak: team_leaves_between() had no organization filter
---------------------------------------------------------------------------------------------------
create or replace function public.team_leaves_between(p_from date, p_to date)
returns table(id uuid, user_id uuid, employee_id uuid, employee_name text, leave_type text,
              start_date date, end_date date, days_count numeric, status text)
language sql stable security definer set search_path = public as $$
  select lr.id, tm.auth_user_id, lr.employee_id, coalesce(tm.full_name, tm.email, 'Employee'),
         lr.leave_type, lr.start_date, lr.end_date, lr.days_count, lr.status
  from public.leave_requests lr
  left join public.team_members tm on tm.id = lr.employee_id
  where lr.organization_id = public.current_user_org_id()
    and lower(lr.status) = 'approved'
    and lr.start_date <= p_to and lr.end_date >= p_from
  order by lr.start_date asc;
$$;
revoke all on function public.team_leaves_between(date, date) from public, anon;
grant execute on function public.team_leaves_between(date, date) to authenticated, service_role;

---------------------------------------------------------------------------------------------------
-- 3. Table privileges: no anon access, no TRUNCATE/REFERENCES/TRIGGER (TRUNCATE bypasses RLS)
---------------------------------------------------------------------------------------------------
revoke all on public.team_members, public.leave_requests, public.comp_off_requests, public.attendance_logs,
  public.attendance_regularization_requests, public.appreciations, public.flash_news, public.notifications
  from anon;
revoke truncate, references, trigger on public.team_members, public.leave_requests, public.comp_off_requests,
  public.attendance_logs, public.attendance_regularization_requests, public.appreciations, public.flash_news,
  public.notifications from authenticated;
-- Request/decision tables and appreciations are immutable from the client; decisions go through RPCs.
revoke update, delete on public.leave_requests, public.comp_off_requests,
  public.attendance_regularization_requests, public.appreciations from authenticated;
revoke delete on public.attendance_logs, public.notifications from authenticated;
-- Notifications: clients may only flip is_read.
revoke update on public.notifications from authenticated;
grant update (is_read) on public.notifications to authenticated;

---------------------------------------------------------------------------------------------------
-- 4. RLS policies (replace the blanket "ALL ... org_id only" policies)
---------------------------------------------------------------------------------------------------
-- team_members
drop policy if exists org_isolation_team_members on public.team_members;
create policy tm_select on public.team_members for select to authenticated
  using (organization_id = public.current_user_org_id() or id = auth.uid() or public.is_platform_super_admin());
create policy tm_update on public.team_members for update to authenticated
  using (public.is_platform_super_admin()
         or (organization_id = public.current_user_org_id() and (id = auth.uid() or public.pp_is_admin())))
  with check (public.is_platform_super_admin()
         or (organization_id = public.current_user_org_id() and (id = auth.uid() or public.pp_is_admin())));
create policy tm_insert on public.team_members for insert to authenticated
  with check (public.is_platform_super_admin()
         or (organization_id = public.current_user_org_id() and public.pp_is_admin()));
create policy tm_delete on public.team_members for delete to authenticated
  using (public.is_platform_super_admin()
         or (organization_id = public.current_user_org_id() and public.pp_is_admin() and id <> auth.uid()));

-- leave_requests / comp_off_requests / attendance_regularization_requests
drop policy if exists org_isolation_leaves on public.leave_requests;
drop policy if exists org_isolation_comp_off on public.comp_off_requests;
drop policy if exists org_isolation_regularization on public.attendance_regularization_requests;

-- Leave stays org-readable: the "who's out" digest reads teammates' leave directly.
create policy lr_select on public.leave_requests for select to authenticated
  using (organization_id = public.current_user_org_id());
create policy lr_insert on public.leave_requests for insert to authenticated
  with check (organization_id = public.current_user_org_id() and employee_id = auth.uid() and status = 'Pending');

create policy co_select on public.comp_off_requests for select to authenticated
  using (organization_id = public.current_user_org_id() and (employee_id = auth.uid() or public.pp_is_manager_or_admin()));
create policy co_insert on public.comp_off_requests for insert to authenticated
  with check (organization_id = public.current_user_org_id() and employee_id = auth.uid() and status = 'Pending');

create policy reg_select on public.attendance_regularization_requests for select to authenticated
  using (organization_id = public.current_user_org_id() and (employee_id = auth.uid() or public.pp_is_manager_or_admin()));
create policy reg_insert on public.attendance_regularization_requests for insert to authenticated
  with check (organization_id = public.current_user_org_id() and employee_id = auth.uid() and status = 'Pending');

-- attendance_logs: org-readable; employees write only their own; admins may correct any row in their org.
drop policy if exists org_isolation_attendance on public.attendance_logs;
create policy att_select on public.attendance_logs for select to authenticated
  using (organization_id = public.current_user_org_id());
create policy att_insert on public.attendance_logs for insert to authenticated
  with check (organization_id = public.current_user_org_id() and employee_id = auth.uid());
create policy att_update on public.attendance_logs for update to authenticated
  using (organization_id = public.current_user_org_id() and (employee_id = auth.uid() or public.pp_is_admin()))
  with check (organization_id = public.current_user_org_id() and (employee_id = auth.uid() or public.pp_is_admin()));

-- appreciations: sender must be the caller, receiver must be a different member of the same org.
drop policy if exists org_isolation_appreciations on public.appreciations;
create policy appr_select on public.appreciations for select to authenticated
  using (organization_id = public.current_user_org_id());
create policy appr_insert on public.appreciations for insert to authenticated
  with check (organization_id = public.current_user_org_id() and sender_id = auth.uid() and receiver_id <> auth.uid()
    and exists (select 1 from public.team_members m where m.id = receiver_id and m.organization_id = public.current_user_org_id()));

-- flash_news (announcements): same semantics, now explicitly authenticated-only and split by command.
drop policy if exists flash_news_admin_write on public.flash_news;
drop policy if exists flash_news_select_org on public.flash_news;
create policy fn_select on public.flash_news for select to authenticated
  using (organization_id = public.current_user_org_id());
create policy fn_insert on public.flash_news for insert to authenticated
  with check (organization_id = public.current_user_org_id() and public.pp_is_admin());
create policy fn_update on public.flash_news for update to authenticated
  using (organization_id = public.current_user_org_id() and public.pp_is_admin())
  with check (organization_id = public.current_user_org_id() and public.pp_is_admin());
create policy fn_delete on public.flash_news for delete to authenticated
  using (organization_id = public.current_user_org_id() and public.pp_is_admin());

-- notifications: own rows only; inserts (server-side normally) may only target members of the caller's org.
drop policy if exists "Authenticated users can insert org notifications" on public.notifications;
drop policy if exists "Users can read own notifications" on public.notifications;
drop policy if exists "Users can update own notifications" on public.notifications;
create policy notif_select on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notif_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy notif_insert on public.notifications for insert to authenticated
  with check (organization_id = public.current_user_org_id()
    and exists (select 1 from public.team_members m where m.id = user_id and m.organization_id = public.current_user_org_id()));

---------------------------------------------------------------------------------------------------
-- 5. team_members: block self-privilege escalation (BEFORE UPDATE guard)
--    Allowed through: service_role, postgres/definer RPCs (current_user not authenticated/anon).
--    Protected columns need an in-org admin; tenant/identity columns need a platform super admin.
---------------------------------------------------------------------------------------------------
create or replace function public.guard_team_member_protected_columns() returns trigger
language plpgsql set search_path = public as $$
declare is_super boolean; is_adm boolean;
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  is_super := public.is_platform_super_admin();
  is_adm := public.pp_is_admin();

  if (new.organization_id is distinct from old.organization_id
      or new.is_super_admin is distinct from old.is_super_admin
      or new.auth_user_id is distinct from old.auth_user_id) and not is_super then
    raise exception 'Not allowed to change organization, super-admin flag or auth identity' using errcode = '42501';
  end if;

  if (new.role is distinct from old.role
      or new.casual_leave_balance is distinct from old.casual_leave_balance
      or new.sick_leave_balance is distinct from old.sick_leave_balance
      or new.earned_leave_balance is distinct from old.earned_leave_balance
      or new.comp_off_balance is distinct from old.comp_off_balance
      or new.reporting_manager_id is distinct from old.reporting_manager_id
      or new.is_active is distinct from old.is_active
      or new.allowed_apps is distinct from old.allowed_apps
      or new.email is distinct from old.email) and not (is_adm or is_super) then
    raise exception 'Not allowed to change role, balances, manager, status, apps or email' using errcode = '42501';
  end if;

  if new.role is distinct from old.role and lower(new.role) = 'super_admin' and not is_super then
    raise exception 'Only a platform super admin can grant super_admin' using errcode = '42501';
  end if;
  if new.reporting_manager_id is not null and new.reporting_manager_id is distinct from old.reporting_manager_id
     and not exists (select 1 from team_members m where m.id = new.reporting_manager_id and m.organization_id = new.organization_id) then
    raise exception 'Reporting manager must belong to the same organization' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_team_member_protected on public.team_members;
create trigger trg_guard_team_member_protected before update on public.team_members
  for each row execute function public.guard_team_member_protected_columns();

-- Inserts by admins must not mint platform super admins or foreign-org rows.
create or replace function public.guard_team_member_insert() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if (coalesce(new.is_super_admin, false) or lower(new.role) = 'super_admin') and not public.is_platform_super_admin() then
    raise exception 'Only a platform super admin can create super admins' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_team_member_insert on public.team_members;
create trigger trg_guard_team_member_insert before insert on public.team_members
  for each row execute function public.guard_team_member_insert();

---------------------------------------------------------------------------------------------------
-- 6. attendance_logs: server-derived dates, immutable identity/check-in, double check-in guard
--    (UNIQUE (employee_id, work_date) already exists as attendance_logs_employee_id_work_date_key)
---------------------------------------------------------------------------------------------------
create or replace function public.guard_attendance_write() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user not in ('authenticated', 'anon') then return new; end if;
  if tg_op = 'INSERT' then
    -- Never trust the client clock/date: derive both from the server and the org time zone.
    new.check_in_at := now();
    new.work_date := public.org_today(new.organization_id);
  else
    if not public.pp_is_admin() and (
         new.employee_id is distinct from old.employee_id
         or new.organization_id is distinct from old.organization_id
         or new.work_date is distinct from old.work_date
         or new.check_in_at is distinct from old.check_in_at) then
      raise exception 'Only check-out fields can be changed' using errcode = '42501';
    end if;
    if new.check_out_at is not null and new.check_out_at < new.check_in_at then
      raise exception 'Check-out cannot be before check-in';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_attendance_write on public.attendance_logs;
create trigger trg_guard_attendance_write before insert or update on public.attendance_logs
  for each row execute function public.guard_attendance_write();

---------------------------------------------------------------------------------------------------
-- 7. leave_requests: reject overlapping Pending/Approved ranges for the same employee.
--    Existing (already overlapping) rows are untouched; Pending -> Approved/Rejected is not re-checked.
---------------------------------------------------------------------------------------------------
create or replace function public.guard_leave_overlap() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.status not in ('Pending', 'Approved') then return new; end if;
  if tg_op = 'UPDATE'
     and new.start_date = old.start_date and new.end_date = old.end_date
     and (old.status in ('Pending', 'Approved')) then
    return new;
  end if;
  -- Serialize concurrent submissions for the same employee.
  perform pg_advisory_xact_lock(hashtextextended('leave:' || new.employee_id::text, 0));
  if exists (select 1 from leave_requests o
             where o.employee_id = new.employee_id and o.id <> new.id
               and o.status in ('Pending', 'Approved')
               and o.start_date <= new.end_date and o.end_date >= new.start_date) then
    raise exception 'You already have a pending or approved leave request overlapping these dates' using errcode = '23P01';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_leave_overlap on public.leave_requests;
create trigger trg_guard_leave_overlap before insert or update of status, start_date, end_date on public.leave_requests
  for each row execute function public.guard_leave_overlap();

create index if not exists leave_requests_employee_dates_idx on public.leave_requests (employee_id, start_date, end_date);

notify pgrst, 'reload schema';
