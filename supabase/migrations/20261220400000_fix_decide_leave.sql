-- decide_leave: server-side authorization, idempotency and balance deduction.
-- Matches production schema: leave_requests(days_count, reviewed_by, reviewed_at), team_members(*_balance, reporting_manager_id).
-- Return type (leave_requests) is unchanged so the frontend keeps working.
create or replace function public.decide_leave(p_id uuid, p_approve boolean)
returns public.leave_requests
language plpgsql security definer set search_path = public as $$
declare
  r public.leave_requests;
  caller public.team_members;
  emp public.team_members;
  col text;
  n int;
  allowed boolean;
begin
  select * into caller from team_members where id = auth.uid() and is_active;
  if not found then raise exception 'Not authorized'; end if;

  select * into r from leave_requests where id = p_id and organization_id = caller.organization_id for update;
  if not found then raise exception 'Leave request not found or not authorized'; end if;
  if lower(r.status) <> 'pending' then raise exception 'Request already decided'; end if;

  select * into emp from team_members where id = r.employee_id;

  -- Same rule as the bell routing: reporting manager if assigned, otherwise any manager-role user; admins always.
  allowed := lower(caller.role) in ('hr_admin','admin','org_admin','super_admin')
    or (emp.reporting_manager_id is not null and emp.reporting_manager_id = caller.id)
    or (emp.reporting_manager_id is null and lower(caller.role) in ('manager','hr_manager','team_lead'));
  if not allowed then raise exception 'Not authorized to decide this request'; end if;

  -- Self-approval only for the sole active admin of the org.
  if r.employee_id = caller.id and (
       select count(*) from team_members m
       where m.organization_id = caller.organization_id and m.is_active
         and lower(m.role) in ('hr_admin','admin','org_admin','super_admin')) > 1
  then raise exception 'You cannot decide your own request'; end if;
  if r.employee_id = caller.id and lower(caller.role) not in ('hr_admin','admin','org_admin','super_admin')
  then raise exception 'You cannot decide your own request'; end if;

  if p_approve and lower(r.leave_type) not in ('unpaid') then
    col := case lower(r.leave_type) when 'casual' then 'casual_leave_balance' when 'sick' then 'sick_leave_balance'
                                    when 'earned' then 'earned_leave_balance' when 'comp off' then 'comp_off_balance' end;
    if col is null then raise exception 'Unknown leave type %', r.leave_type; end if;
    execute format('update team_members set %I = %I - $1 where id = $2 and %I >= $1', col, col, col) using r.days_count, r.employee_id;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Insufficient % balance', r.leave_type; end if;
  end if;

  update leave_requests set status = case when p_approve then 'Approved' else 'Rejected' end,
    reviewed_by = caller.id, reviewed_at = now()
  where id = p_id returning * into r;
  return r;
end $$;

revoke all on function public.decide_leave(uuid, boolean) from public, anon;
grant execute on function public.decide_leave(uuid, boolean) to authenticated, service_role;
