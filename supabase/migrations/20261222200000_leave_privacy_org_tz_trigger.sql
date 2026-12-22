-- Follow-ups: (1) hide leave reasons from colleagues, (3) attendance notification uses organizations.timezone.
-- Colleague-facing "who's out" reads go through team_leaves_between() (no reason column).

---------------------------------------------------------------------------------------------------
-- 1. leave_requests SELECT: own rows, org admins/HR, or the employee's reporting manager.
--    Unassigned employees fall back to any manager/HR (mirrors decide_leave routing).
--    service_role bypasses RLS; platform super admins keep read access.
---------------------------------------------------------------------------------------------------
drop policy if exists lr_select on public.leave_requests;
create policy lr_select on public.leave_requests for select to authenticated
  using (
    public.is_platform_super_admin()
    or (
      organization_id = public.current_user_org_id()
      and (
        employee_id = auth.uid()
        or public.pp_is_admin()
        or exists (select 1 from public.team_members me
                   where me.id = auth.uid() and me.is_active and lower(me.role) = 'hr_manager')
        or exists (select 1 from public.team_members emp
                   where emp.id = leave_requests.employee_id
                     and (emp.reporting_manager_id = auth.uid()
                          or (emp.reporting_manager_id is null and public.pp_is_manager_or_admin())))
      )
    )
  );

---------------------------------------------------------------------------------------------------
-- 3. Attendance notification: org timezone with Asia/Kolkata fallback
---------------------------------------------------------------------------------------------------
create or replace function public.notify_attendance() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text; kind text; tz text;
begin
  if tg_op = 'INSERT' then kind := 'in';
  elsif old.check_out_at is null and new.check_out_at is not null then kind := 'out';
  else return new; end if;
  select full_name into emp_name from team_members where id = new.employee_id;
  select coalesce(o.timezone, 'Asia/Kolkata') into tz from organizations o where o.id = new.organization_id;
  tz := coalesce(tz, 'Asia/Kolkata');
  perform public.notify_approvers(new.organization_id, new.employee_id, 'Check-' || kind,
    coalesce(emp_name, 'An employee') || ' checked ' || kind || ' at '
      || to_char((case when kind = 'in' then new.check_in_at else new.check_out_at end) at time zone tz, 'HH12:MI AM') || '.', '/attendance');
  return new;
end $$;
