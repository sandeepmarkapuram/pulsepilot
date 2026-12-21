-- decide_comp_off / decide_regularization: production-schema versions with the same authorization as decide_leave.
-- comp_off_requests(days_earned, reviewed_by, reviewed_at); attendance_regularization_requests(requested_*_at NOT NULL, reviewer_notes).
drop function if exists public.decide_comp_off(uuid, boolean);
drop function if exists public.decide_regularization(uuid, boolean, text);

create or replace function public.decide_comp_off(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.comp_off_requests; caller public.team_members; emp public.team_members; allowed boolean;
begin
  select * into caller from team_members where id = auth.uid() and is_active;
  if not found then raise exception 'Not authorized'; end if;
  select * into r from comp_off_requests where id = p_id and organization_id = caller.organization_id for update;
  if not found then raise exception 'Comp-off request not found or not authorized'; end if;
  if lower(r.status) <> 'pending' then raise exception 'Request already decided'; end if;
  select * into emp from team_members where id = r.employee_id;

  allowed := lower(caller.role) in ('hr_admin','admin','org_admin','super_admin')
    or (emp.reporting_manager_id is not null and emp.reporting_manager_id = caller.id)
    or (emp.reporting_manager_id is null and lower(caller.role) in ('manager','hr_manager','team_lead'));
  if not allowed then raise exception 'Not authorized to decide this request'; end if;

  if r.employee_id = caller.id and (
       lower(caller.role) not in ('hr_admin','admin','org_admin','super_admin')
       or (select count(*) from team_members m where m.organization_id = caller.organization_id and m.is_active
             and lower(m.role) in ('hr_admin','admin','org_admin','super_admin')) > 1)
  then raise exception 'You cannot decide your own request'; end if;

  if p_approve then
    update team_members set comp_off_balance = comp_off_balance + r.days_earned where id = r.employee_id;
  end if;
  update comp_off_requests set status = case when p_approve then 'Approved' else 'Rejected' end,
    reviewed_by = caller.id, reviewed_at = now() where id = p_id;
end $$;

create or replace function public.decide_regularization(p_id uuid, p_approve boolean, p_notes text default null) returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.attendance_regularization_requests; caller public.team_members; emp public.team_members;
  allowed boolean; hrs numeric;
begin
  select * into caller from team_members where id = auth.uid() and is_active;
  if not found then raise exception 'Not authorized'; end if;
  select * into r from attendance_regularization_requests where id = p_id and organization_id = caller.organization_id for update;
  if not found then raise exception 'Regularization request not found or not authorized'; end if;
  if lower(r.status) <> 'pending' then raise exception 'Request already decided'; end if;
  select * into emp from team_members where id = r.employee_id;

  allowed := lower(caller.role) in ('hr_admin','admin','org_admin','super_admin')
    or (emp.reporting_manager_id is not null and emp.reporting_manager_id = caller.id)
    or (emp.reporting_manager_id is null and lower(caller.role) in ('manager','hr_manager','team_lead'));
  if not allowed then raise exception 'Not authorized to decide this request'; end if;

  if r.employee_id = caller.id and (
       lower(caller.role) not in ('hr_admin','admin','org_admin','super_admin')
       or (select count(*) from team_members m where m.organization_id = caller.organization_id and m.is_active
             and lower(m.role) in ('hr_admin','admin','org_admin','super_admin')) > 1)
  then raise exception 'You cannot decide your own request'; end if;

  if p_approve then
    hrs := round(extract(epoch from (r.requested_check_out_at - r.requested_check_in_at)) / 3600.0, 2);
    insert into attendance_logs (organization_id, employee_id, work_date, check_in_at, check_out_at, total_hours, status)
    values (r.organization_id, r.employee_id, r.work_date, r.requested_check_in_at, r.requested_check_out_at, hrs, 'Present')
    on conflict (employee_id, work_date) do update
      set check_in_at = excluded.check_in_at, check_out_at = excluded.check_out_at,
          total_hours = excluded.total_hours, status = 'Present';
  end if;
  update attendance_regularization_requests
    set status = case when p_approve then 'Approved' else 'Rejected' end,
        reviewed_by = caller.id, reviewed_at = now(), reviewer_notes = nullif(trim(p_notes), '')
    where id = p_id;
end $$;

revoke all on function public.decide_comp_off(uuid, boolean) from public, anon;
revoke all on function public.decide_regularization(uuid, boolean, text) from public, anon;
grant execute on function public.decide_comp_off(uuid, boolean) to authenticated, service_role;
grant execute on function public.decide_regularization(uuid, boolean, text) to authenticated, service_role;

notify pgrst, 'reload schema';
