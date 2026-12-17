-- PulsePilot: attendance, leave, comp-off, holidays, announcements, appreciations.
-- Runs against the SAME database as RecruPilot (reuses organizations, team_members, current_org_id()).

alter table team_members
  add column if not exists date_of_birth date,
  add column if not exists joining_date date,
  add column if not exists casual_leave_balance numeric not null default 12,
  add column if not exists sick_leave_balance numeric not null default 6,
  add column if not exists earned_leave_balance numeric not null default 15,
  add column if not exists comp_off_balance numeric not null default 0;

-- Tier helpers (Admin: hr_admin/admin/org_admin/super_admin; Manager: hr_manager/manager/team_lead).
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('hr_admin','admin','org_admin','super_admin') from team_members where id = auth.uid() and is_active), false)
$$;
create or replace function public.is_manager_or_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('hr_admin','admin','org_admin','super_admin','hr_manager','manager','team_lead') from team_members where id = auth.uid() and is_active), false)
$$;

alter table team_members drop constraint if exists team_members_role_check;
alter table team_members add constraint team_members_role_check
  check (role in ('super_admin','admin','org_admin','hr_admin','hr_manager','manager','team_lead','recruiter','employee'));

-- Admins may maintain employee HR fields (dates, balances) inside their own organization.
drop policy if exists "admins update members" on team_members;
create policy "admins update members" on team_members for update to authenticated
  using (public.is_admin() and organization_id = public.current_org_id())
  with check (public.is_admin() and organization_id = public.current_org_id());

create table if not exists attendance_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_org_id() references organizations(id) on delete cascade,
  employee_id uuid not null default auth.uid() references team_members(id) on delete cascade,
  work_date date not null default current_date,
  check_in_at timestamptz not null default now(),
  check_out_at timestamptz,
  total_hours numeric(5,2),
  status text not null default 'Present' check (status in ('Present','Half Day','Late','Absent','On Leave','Weekend Work')),
  unique (employee_id, work_date)
);
create table if not exists leave_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_org_id() references organizations(id) on delete cascade,
  employee_id uuid not null default auth.uid() references team_members(id) on delete cascade,
  leave_type text not null check (leave_type in ('Casual','Sick','Earned','Comp Off','Unpaid')),
  start_date date not null,
  end_date date not null check (end_date >= start_date),
  days numeric not null check (days > 0),
  reason text,
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected','Cancelled')),
  decided_by uuid references team_members(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists comp_off_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_org_id() references organizations(id) on delete cascade,
  employee_id uuid not null default auth.uid() references team_members(id) on delete cascade,
  worked_date date not null,
  reason text,
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  decided_by uuid references team_members(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists holiday_calendar (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_org_id() references organizations(id) on delete cascade,
  holiday_date date not null,
  name text not null,
  description text,
  unique (organization_id, holiday_date)
);
create table if not exists flash_news (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_org_id() references organizations(id) on delete cascade,
  title text not null,
  body text,
  is_active boolean not null default true,
  created_by uuid default auth.uid() references team_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists appreciations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_org_id() references organizations(id) on delete cascade,
  from_user uuid not null default auth.uid() references team_members(id) on delete cascade,
  to_user uuid not null references team_members(id) on delete cascade,
  kind text not null check (kind in ('high_five','teamwork','innovation','customer_hero','ownership')),
  message text not null,
  created_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['attendance_logs','leave_requests','comp_off_requests','holiday_calendar','flash_news','appreciations']
  loop
    execute format('create index if not exists %I on %I (organization_id)', t || '_org_idx', t);
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- attendance: everyone in the org reads (managers need it); users write only their own rows.
drop policy if exists "att read" on attendance_logs;
create policy "att read" on attendance_logs for select to authenticated using (organization_id = public.current_org_id());
drop policy if exists "att insert own" on attendance_logs;
create policy "att insert own" on attendance_logs for insert to authenticated
  with check (employee_id = auth.uid() and organization_id = public.current_org_id());
drop policy if exists "att update own" on attendance_logs;
create policy "att update own" on attendance_logs for update to authenticated
  using (employee_id = auth.uid()) with check (employee_id = auth.uid() and organization_id = public.current_org_id());

-- requests: own rows + managers/admins see all in org; status changes go through the RPCs below.
do $$
declare t text;
begin
  foreach t in array array['leave_requests','comp_off_requests']
  loop
    execute format('drop policy if exists "req read" on %I', t);
    execute format('create policy "req read" on %I for select to authenticated using (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_manager_or_admin()))', t);
    execute format('drop policy if exists "req insert own" on %I', t);
    execute format($p$create policy "req insert own" on %I for insert to authenticated with check (employee_id = auth.uid() and organization_id = public.current_org_id() and status = 'Pending')$p$, t);
  end loop;
end $$;

drop policy if exists "hol read" on holiday_calendar;
create policy "hol read" on holiday_calendar for select to authenticated using (organization_id = public.current_org_id());
drop policy if exists "hol write" on holiday_calendar;
create policy "hol write" on holiday_calendar for all to authenticated
  using (organization_id = public.current_org_id() and public.is_manager_or_admin())
  with check (organization_id = public.current_org_id() and public.is_manager_or_admin());

drop policy if exists "news read" on flash_news;
create policy "news read" on flash_news for select to authenticated using (organization_id = public.current_org_id());
drop policy if exists "news write" on flash_news;
create policy "news write" on flash_news for all to authenticated
  using (organization_id = public.current_org_id() and public.is_manager_or_admin())
  with check (organization_id = public.current_org_id() and public.is_manager_or_admin());

drop policy if exists "appr read" on appreciations;
create policy "appr read" on appreciations for select to authenticated using (organization_id = public.current_org_id());
drop policy if exists "appr insert" on appreciations;
create policy "appr insert" on appreciations for insert to authenticated
  with check (from_user = auth.uid() and organization_id = public.current_org_id() and to_user <> auth.uid()
    and exists (select 1 from team_members m where m.id = to_user and m.organization_id = public.current_org_id()));

-- Approve / reject leave; deducts the matching balance atomically.
create or replace function public.decide_leave(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r leave_requests; col text; n int;
begin
  if not public.is_manager_or_admin() then raise exception 'Not allowed'; end if;
  select * into r from leave_requests where id = p_id and organization_id = public.current_org_id() for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'Pending' then raise exception 'Request already decided'; end if;
  if r.employee_id = auth.uid() and not public.is_admin() then raise exception 'You cannot decide your own request'; end if;
  if p_approve and r.leave_type <> 'Unpaid' then
    col := case r.leave_type when 'Casual' then 'casual_leave_balance' when 'Sick' then 'sick_leave_balance'
                             when 'Earned' then 'earned_leave_balance' else 'comp_off_balance' end;
    execute format('update team_members set %I = %I - $1 where id = $2 and %I >= $1', col, col, col) using r.days, r.employee_id;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Insufficient % balance', r.leave_type; end if;
  end if;
  update leave_requests set status = case when p_approve then 'Approved' else 'Rejected' end,
    decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;

create or replace function public.decide_comp_off(p_id uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare r comp_off_requests;
begin
  if not public.is_manager_or_admin() then raise exception 'Not allowed'; end if;
  select * into r from comp_off_requests where id = p_id and organization_id = public.current_org_id() for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'Pending' then raise exception 'Request already decided'; end if;
  if r.employee_id = auth.uid() and not public.is_admin() then raise exception 'You cannot decide your own request'; end if;
  if p_approve then update team_members set comp_off_balance = comp_off_balance + 1 where id = r.employee_id; end if;
  update comp_off_requests set status = case when p_approve then 'Approved' else 'Rejected' end,
    decided_by = auth.uid(), decided_at = now() where id = p_id;
end $$;
grant execute on function public.decide_leave(uuid, boolean), public.decide_comp_off(uuid, boolean) to authenticated;
