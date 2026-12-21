-- Balance audit trail. A single AFTER UPDATE trigger on team_members records every balance change in the
-- same transaction, so it covers decide_leave, decide_comp_off, admin edits and service_role writes alike.
-- The RPCs tag the change (reason + reference) via transaction-local settings; untagged changes are
-- recorded as 'manual_adjustment'.
create table if not exists public.leave_balance_logs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  team_member_id uuid not null references public.team_members(id) on delete cascade,
  balance_type text not null check (balance_type in ('casual','sick','earned','comp_off')),
  delta numeric not null,
  previous_balance numeric not null,
  new_balance numeric not null,
  reason text not null check (reason in ('leave_approved','comp_off_credited','manual_adjustment')),
  reference_id uuid,
  changed_by uuid references public.team_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists leave_balance_logs_member_idx on public.leave_balance_logs (org_id, team_member_id, created_at desc);

alter table public.leave_balance_logs enable row level security;
revoke all on public.leave_balance_logs from anon, authenticated;
grant select on public.leave_balance_logs to authenticated;
grant all on public.leave_balance_logs to service_role;

create policy lbl_select on public.leave_balance_logs for select to authenticated
  using (org_id = public.current_user_org_id() and (
    team_member_id = auth.uid()
    or exists (select 1 from public.team_members c where c.id = auth.uid() and c.is_active
               and lower(c.role) in ('org_admin','admin','hr_admin','super_admin','hr_manager'))));

create or replace function public.log_balance_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  reason text := coalesce(nullif(current_setting('pulsepilot.balance_reason', true), ''), 'manual_adjustment');
  ref uuid := nullif(current_setting('pulsepilot.balance_ref', true), '')::uuid;
  v_type text; v_old numeric; v_new numeric;
begin
  for v_type, v_old, v_new in
    select * from (values
      ('casual',   old.casual_leave_balance, new.casual_leave_balance),
      ('sick',     old.sick_leave_balance,   new.sick_leave_balance),
      ('earned',   old.earned_leave_balance, new.earned_leave_balance),
      ('comp_off', old.comp_off_balance,     new.comp_off_balance)) v(bt, ob, nb)
  loop
    if v_old is distinct from v_new then
      insert into leave_balance_logs (org_id, team_member_id, balance_type, delta, previous_balance, new_balance, reason, reference_id, changed_by)
      values (new.organization_id, new.id, v_type, v_new - v_old, v_old, v_new, reason, ref, auth.uid());
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists trg_log_balance_change on public.team_members;
create trigger trg_log_balance_change after update of casual_leave_balance, sick_leave_balance, earned_leave_balance, comp_off_balance
  on public.team_members for each row execute function public.log_balance_change();

-- decide_leave / decide_comp_off: unchanged logic (row lock, 'Request already decided', authz) plus audit tagging.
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

  if p_approve and lower(r.leave_type) not in ('unpaid') then
    col := case lower(r.leave_type) when 'casual' then 'casual_leave_balance' when 'sick' then 'sick_leave_balance'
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
    perform set_config('pulsepilot.balance_reason', 'comp_off_credited', true);
    perform set_config('pulsepilot.balance_ref', r.id::text, true);
    update team_members set comp_off_balance = comp_off_balance + r.days_earned where id = r.employee_id;
  end if;
  update comp_off_requests set status = case when p_approve then 'Approved' else 'Rejected' end,
    reviewed_by = caller.id, reviewed_at = now() where id = p_id;
end $$;

revoke all on function public.decide_leave(uuid, boolean) from public, anon;
revoke all on function public.decide_comp_off(uuid, boolean) from public, anon;
grant execute on function public.decide_leave(uuid, boolean) to authenticated, service_role;
grant execute on function public.decide_comp_off(uuid, boolean) to authenticated, service_role;

notify pgrst, 'reload schema';
