-- Wire Maternity / Paternity / Bereavement into leave_requests, decide_leave and cancel_leave.
-- These types live only in leave_year_balances (no team_members column); "used" is derived from Approved
-- leave_requests, so cancelling simply stops counting the request. Idempotent.

do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.leave_requests'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%leave_type%' loop
    execute format('alter table public.leave_requests drop constraint %I', c.conname);
  end loop;
  alter table public.leave_requests add constraint leave_requests_leave_type_check
    check (leave_type in ('Casual','Sick','Earned','Comp Off','Unpaid','Maternity','Paternity','Bereavement'));
end $$;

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
  v_year int;
  v_type text;
  v_remaining numeric;
begin
  select * into caller from team_members where id = auth.uid() and is_active;
  if not found then raise exception 'Not authorized'; end if;

  select * into r from leave_requests where id = p_id and organization_id = caller.organization_id for update;
  if not found then raise exception 'Leave request not found or not authorized'; end if;
  if lower(r.status) <> 'pending' then raise exception 'Request already decided'; end if;

  select * into emp from team_members where id = r.employee_id;

  allowed := lower(caller.role) in ('hr_admin','admin','org_admin','super_admin')
    or (emp.reporting_manager_id is not null and emp.reporting_manager_id = caller.id)
    or (emp.reporting_manager_id is null and lower(caller.role) in ('manager','hr_manager','team_lead'));
  if not allowed then raise exception 'Not authorized to decide this request'; end if;

  if r.employee_id = caller.id and (
       select count(*) from team_members m
       where m.organization_id = caller.organization_id and m.is_active
         and lower(m.role) in ('hr_admin','admin','org_admin','super_admin')) > 1
  then raise exception 'You cannot decide your own request'; end if;
  if r.employee_id = caller.id and lower(caller.role) not in ('hr_admin','admin','org_admin','super_admin')
  then raise exception 'You cannot decide your own request'; end if;

  v_type := lower(r.leave_type);
  if p_approve and v_type in ('maternity','paternity','bereavement') then
    v_year := extract(year from r.start_date)::int;
    perform _sync_member_year(r.employee_id, v_year);   -- ensure the ledger row exists (active policies only)
    select greatest(0, b.allocated + b.carried_forward - _leave_used(r.employee_id, v_type, v_year))
      into v_remaining
      from leave_year_balances b
      where b.team_member_id = r.employee_id and b.leave_type = v_type and b.year = v_year;
    if v_remaining is null then raise exception '% leave is not available for %', r.leave_type, v_year; end if;
    if r.days_count > v_remaining then
      raise exception 'Insufficient % balance (% day(s) remaining, % requested)', r.leave_type, v_remaining, r.days_count;
    end if;
  elsif p_approve and v_type <> 'unpaid' then
    col := case v_type when 'casual' then 'casual_leave_balance' when 'sick' then 'sick_leave_balance'
                       when 'earned' then 'earned_leave_balance' when 'comp off' then 'comp_off_balance' end;
    if col is null then raise exception 'Unknown leave type %', r.leave_type; end if;
    perform set_config('pulsepilot.balance_reason', 'leave_approved', true);
    perform set_config('pulsepilot.balance_ref', r.id::text, true);
    execute format('update team_members set %I = %I - $1 where id = $2 and %I >= $1', col, col, col) using r.days_count, r.employee_id;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Insufficient % balance', r.leave_type; end if;
  end if;

  update leave_requests set status = case when p_approve then 'Approved' else 'Rejected' end,
    reviewed_by = caller.id, reviewed_at = now()
  where id = p_id returning * into r;
  return r;
end $$;

create or replace function public.cancel_leave(p_leave_id uuid)
returns public.leave_requests
language plpgsql security definer set search_path = public as $$
declare
  r public.leave_requests;
  caller public.team_members;
  prev text;
  col text;
begin
  select * into caller from team_members where id = auth.uid() and is_active;
  if not found then raise exception 'Not authorized'; end if;

  select * into r from leave_requests where id = p_leave_id and organization_id = caller.organization_id for update;
  if not found or r.employee_id <> caller.id then raise exception 'Leave request not found or not authorized'; end if;

  prev := r.status;
  if prev not in ('Pending','Approved') then raise exception 'Leave cannot be cancelled'; end if;

  -- Event leaves (maternity/paternity/bereavement) and unpaid have no team_members column: "used" is derived
  -- from Approved requests, so marking this one Cancelled restores the days automatically.
  if prev = 'Approved' and lower(r.leave_type) not in ('unpaid','maternity','paternity','bereavement') then
    col := case lower(r.leave_type) when 'casual' then 'casual_leave_balance' when 'sick' then 'sick_leave_balance'
                                    when 'earned' then 'earned_leave_balance' when 'comp off' then 'comp_off_balance' end;
    if col is null then raise exception 'Unknown leave type %', r.leave_type; end if;
    perform set_config('pulsepilot.balance_reason', 'leave_cancelled', true);
    perform set_config('pulsepilot.balance_ref', r.id::text, true);
    execute format('update team_members set %I = %I + $1 where id = $2', col, col) using r.days_count, r.employee_id;
  end if;

  update leave_requests set status = 'Cancelled', cancelled_at = now() where id = p_leave_id returning * into r;

  perform public.notify_approvers(caller.organization_id, caller.id, 'Leave cancelled',
    caller.full_name || ' cancelled their ' || r.leave_type || ' leave (' || to_char(r.start_date, 'DD Mon YYYY') || ' → '
      || to_char(r.end_date, 'DD Mon YYYY') || ', ' || trim_scale(r.days_count)::text || 'd). Previous status: ' || prev || '.', '/leaves');
  return r;
end $$;

revoke all on function public.decide_leave(uuid, boolean) from public, anon;
revoke all on function public.cancel_leave(uuid) from public, anon;
grant execute on function public.decide_leave(uuid, boolean) to authenticated, service_role;
grant execute on function public.cancel_leave(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
