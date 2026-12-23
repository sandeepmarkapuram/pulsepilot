-- Global Leave Policy configuration, pro-rata entitlement and year-end rollover.
--
-- Model (matches the existing schema):
--   * team_members.{casual,sick,earned}_leave_balance stay the LIVE remaining balance that decide_leave /
--     cancel_leave already deduct from and refund to. Nothing about those RPCs changes.
--   * leave_year_balances is the per-year ledger / audit trail: allocated, carried_forward, expired_days.
--     "used" is derived from Approved leave_requests whose start_date falls in the year, so re-running
--     apply / rollover never wipes used days and always agrees with approvals and cancellations.
--   * Live balance = GREATEST(0, allocated + carried_forward - used) for the member's LATEST ledger year.
--   * maternity/paternity/bereavement live only in leave_year_balances (no team_members column).
--   * comp_off and unpaid are not policy-driven (comp-off is earned via requests; unpaid has no quota).
--
-- Idempotent: safe to re-run.

-- ---------------------------------------------------------------- policies
create table if not exists public.leave_policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  leave_type text not null check (leave_type in ('casual','sick','earned','maternity','paternity','bereavement')),
  label text not null,
  annual_quota numeric not null default 0 check (annual_quota >= 0),
  prorate_on_join boolean not null default true,
  carry_forward_allowed boolean not null default false,
  max_carry_forward numeric not null default 0 check (max_carry_forward >= 0),
  expires_at_year_end boolean not null default true,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.team_members(id) on delete set null,
  unique (organization_id, leave_type)
);

-- Seeds the six policies for an org using the quotas previously hardcoded as team_members column defaults
-- (casual 12, sick 6, earned 15). Casual/Sick lapse fully; Earned carries up to 10 days.
create or replace function public._ensure_leave_policies(p_org uuid) returns void
language sql security definer set search_path = public as $$
  insert into leave_policies (organization_id, leave_type, label, annual_quota, prorate_on_join, carry_forward_allowed, max_carry_forward)
  values (p_org, 'casual', 'Casual Leave', 12, true, false, 0),
         (p_org, 'sick',   'Sick Leave',    6, true, false, 0),
         (p_org, 'earned', 'Earned Leave', 15, true, true, 10),
         -- event-based leaves: fixed per-year entitlement, no pro-rata, no carry-forward (admin-editable)
         (p_org, 'maternity',   'Maternity Leave',   182, false, false, 0),
         (p_org, 'paternity',   'Paternity Leave',    15, false, false, 0),
         (p_org, 'bereavement', 'Bereavement Leave',   5, false, false, 0)
  on conflict (organization_id, leave_type) do nothing;
$$;

select public._ensure_leave_policies(id) from public.organizations;

alter table public.leave_policies enable row level security;
revoke all on public.leave_policies from anon, authenticated;
grant select, insert, update, delete on public.leave_policies to authenticated;
grant all on public.leave_policies to service_role;

drop policy if exists lp_select on public.leave_policies;
create policy lp_select on public.leave_policies for select to authenticated
  using (organization_id = public.current_user_org_id() and (is_active or public.pp_is_admin()));
drop policy if exists lp_insert on public.leave_policies;
create policy lp_insert on public.leave_policies for insert to authenticated
  with check (public.pp_is_admin() and organization_id = public.current_user_org_id());
drop policy if exists lp_update on public.leave_policies;
create policy lp_update on public.leave_policies for update to authenticated
  using (public.pp_is_admin() and organization_id = public.current_user_org_id())
  with check (public.pp_is_admin() and organization_id = public.current_user_org_id());
drop policy if exists lp_delete on public.leave_policies;
create policy lp_delete on public.leave_policies for delete to authenticated
  using (public.pp_is_admin() and organization_id = public.current_user_org_id());

-- ---------------------------------------------------------------- per-year ledger
create table if not exists public.leave_year_balances (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  team_member_id uuid not null references public.team_members(id) on delete cascade,
  leave_type text not null check (leave_type in ('casual','sick','earned','maternity','paternity','bereavement')),
  year int not null,
  allocated numeric not null default 0,
  carried_forward numeric not null default 0,   -- brought IN from year-1
  expired_days numeric not null default 0,      -- forfeited at the END of this year
  updated_at timestamptz not null default now(),
  unique (team_member_id, leave_type, year)
);
create index if not exists leave_year_balances_org_year_idx on public.leave_year_balances (organization_id, year);

alter table public.leave_year_balances enable row level security;
revoke all on public.leave_year_balances from anon, authenticated;
grant select on public.leave_year_balances to authenticated;
grant all on public.leave_year_balances to service_role;
drop policy if exists lyb_select on public.leave_year_balances;
create policy lyb_select on public.leave_year_balances for select to authenticated
  using (organization_id = public.current_user_org_id() and (team_member_id = auth.uid() or public.pp_is_admin()));

-- Allow the new audit reasons on balance logs.
alter table public.leave_balance_logs drop constraint if exists leave_balance_logs_reason_check;
alter table public.leave_balance_logs add constraint leave_balance_logs_reason_check
  check (reason in ('leave_approved','leave_cancelled','comp_off_credited','manual_adjustment','policy_applied','year_rollover'));

-- ---------------------------------------------------------------- pro-rata formula
-- FORMULA: joined before p_year-01-01  -> full annual quota
--          joined during p_year        -> quota * (12 - joining_month + 1) / 12, the JOINING MONTH COUNTS IN FULL
--                                         (no mid-month cutoff), rounded to the nearest 0.5 day
--          joined after p_year-12-31   -> 0
--          joining_date is NULL        -> full annual quota
-- e.g. quota 12, joining 15 Jul -> 6/12 * 12 = 6;  quota 15, joining 1 Oct -> 3/12 * 15 = 3.75 -> 4.0
create or replace function public.calculate_prorata_quota(p_annual_quota numeric, p_joining_date date, p_year int)
returns numeric language sql immutable set search_path = public as $$
  select case
    when p_joining_date is null or p_joining_date < make_date(p_year, 1, 1) then p_annual_quota
    when p_joining_date > make_date(p_year, 12, 31) then 0
    else round((12 - extract(month from p_joining_date)::int + 1) / 12.0 * p_annual_quota * 2) / 2
  end
$$;

-- ---------------------------------------------------------------- internals
create or replace function public._leave_used(p_member uuid, p_type text, p_year int) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(days_count), 0) from leave_requests
  where employee_id = p_member and lower(leave_type) = p_type and status = 'Approved'
    and start_date >= make_date(p_year, 1, 1) and start_date <= make_date(p_year, 12, 31)
$$;

-- Upserts the member's ledger rows for p_year from the active policies (allocated only; carried_forward and
-- expired_days are preserved) and, if p_year is the member's latest ledger year, refreshes the live balances.
create or replace function public._sync_member_year(p_member uuid, p_year int) returns void
language plpgsql security definer set search_path = public as $$
declare m public.team_members; pol public.leave_policies; v_max int;
begin
  select * into m from team_members where id = p_member;
  if not found then return; end if;
  perform _ensure_leave_policies(m.organization_id);
  for pol in select * from leave_policies where organization_id = m.organization_id and is_active loop
    insert into leave_year_balances (organization_id, team_member_id, leave_type, year, allocated)
    values (m.organization_id, m.id, pol.leave_type, p_year,
            case when pol.prorate_on_join then calculate_prorata_quota(pol.annual_quota, m.joining_date, p_year) else pol.annual_quota end)
    on conflict (team_member_id, leave_type, year)
    do update set allocated = excluded.allocated, updated_at = now();
  end loop;

  select max(year) into v_max from leave_year_balances where team_member_id = m.id;
  if p_year >= v_max then
    perform set_config('pulsepilot.balance_reason', 'policy_applied', true);
    update team_members t set
      casual_leave_balance = coalesce((select greatest(0, b.allocated + b.carried_forward - _leave_used(t.id, 'casual', p_year))
                                       from leave_year_balances b where b.team_member_id = t.id and b.leave_type = 'casual' and b.year = p_year), t.casual_leave_balance),
      sick_leave_balance   = coalesce((select greatest(0, b.allocated + b.carried_forward - _leave_used(t.id, 'sick', p_year))
                                       from leave_year_balances b where b.team_member_id = t.id and b.leave_type = 'sick' and b.year = p_year), t.sick_leave_balance),
      earned_leave_balance = coalesce((select greatest(0, b.allocated + b.carried_forward - _leave_used(t.id, 'earned', p_year))
                                       from leave_year_balances b where b.team_member_id = t.id and b.leave_type = 'earned' and b.year = p_year), t.earned_leave_balance)
    where t.id = m.id;
  end if;
end $$;

create or replace function public._leave_admin_org() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_org uuid;
begin
  if public.pp_is_admin() then
    select organization_id into v_org from team_members where id = auth.uid();
    return v_org;
  end if;
  -- service_role / SQL editor (no JWT role) may act on every org (returns NULL = all orgs)
  if coalesce(auth.role(), 'service_role') = 'service_role' then return null; end if;
  raise exception 'Not authorized';
end $$;

-- ---------------------------------------------------------------- apply policy
create or replace function public.apply_global_leave_policy(p_year int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_org uuid := public._leave_admin_org(); r record; n int := 0;
begin
  for r in select id, organization_id from team_members where is_active and (v_org is null or organization_id = v_org) loop
    perform _sync_member_year(r.id, p_year);
    n := n + 1;
  end loop;
  return jsonb_build_object('year', p_year, 'employees_updated', n);
end $$;

-- New employees (and joining-date changes, which the invite flow sets right after insert) get their
-- pro-rata balance for the current year automatically.
create or replace function public.trg_member_leave_init() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.is_active then perform _sync_member_year(new.id, extract(year from current_date)::int); end if;
  return null;
end $$;
drop trigger if exists trg_member_leave_init on public.team_members;
create trigger trg_member_leave_init after insert or update of joining_date on public.team_members
  for each row execute function public.trg_member_leave_init();

-- ---------------------------------------------------------------- year-end rollover
-- remaining = GREATEST(0, allocated + carried_forward - used)
-- carry_forward_allowed = false         -> carry 0, expired = remaining
-- carry_forward_allowed = true          -> carry LEAST(remaining, max_carry_forward), expired = remainder
-- expires_at_year_end   = false         -> nothing lapses: the whole remaining balance carries
create or replace function public.run_year_end_leave_rollover(p_from_year int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_org uuid := public._leave_admin_org();
  v_to int := p_from_year + 1;
  m record; pol public.leave_policies; b public.leave_year_balances;
  v_remaining numeric; v_carry numeric; v_exp numeric;
  n int := 0; v_total_carry numeric := 0; v_total_exp numeric := 0;
  v_by jsonb := '{}'::jsonb; v_prev jsonb;
begin
  for m in select * from team_members where is_active and (v_org is null or organization_id = v_org) loop
    perform _ensure_leave_policies(m.organization_id);
    perform set_config('pulsepilot.balance_reason', 'year_rollover', true);
    for pol in select * from leave_policies where organization_id = m.organization_id and is_active loop
      -- make sure the closing year has a ledger row
      insert into leave_year_balances (organization_id, team_member_id, leave_type, year, allocated)
      values (m.organization_id, m.id, pol.leave_type, p_from_year,
              case when pol.prorate_on_join then calculate_prorata_quota(pol.annual_quota, m.joining_date, p_from_year) else pol.annual_quota end)
      on conflict (team_member_id, leave_type, year) do nothing;
      select * into b from leave_year_balances where team_member_id = m.id and leave_type = pol.leave_type and year = p_from_year;

      v_remaining := greatest(0, b.allocated + b.carried_forward - _leave_used(m.id, pol.leave_type, p_from_year));
      if not pol.expires_at_year_end then v_carry := v_remaining;
      elsif pol.carry_forward_allowed then v_carry := least(v_remaining, coalesce(pol.max_carry_forward, 0));
      else v_carry := 0; end if;
      v_exp := v_remaining - v_carry;

      update leave_year_balances set expired_days = v_exp, updated_at = now() where id = b.id;
      insert into leave_year_balances (organization_id, team_member_id, leave_type, year, allocated, carried_forward)
      values (m.organization_id, m.id, pol.leave_type, v_to,
              case when pol.prorate_on_join then calculate_prorata_quota(pol.annual_quota, m.joining_date, v_to) else pol.annual_quota end, v_carry)
      on conflict (team_member_id, leave_type, year)
      do update set allocated = excluded.allocated, carried_forward = excluded.carried_forward, updated_at = now();

      v_total_carry := v_total_carry + v_carry; v_total_exp := v_total_exp + v_exp;
      v_prev := coalesce(v_by -> pol.leave_type, '{"carried":0,"expired":0}'::jsonb);
      v_by := v_by || jsonb_build_object(pol.leave_type, jsonb_build_object(
        'carried', (v_prev ->> 'carried')::numeric + v_carry, 'expired', (v_prev ->> 'expired')::numeric + v_exp));
    end loop;
    perform _sync_member_year(m.id, v_to);   -- live balances now reflect the new year
    n := n + 1;
  end loop;
  return jsonb_build_object('from_year', p_from_year, 'to_year', v_to, 'employees', n,
                            'carried_forward', v_total_carry, 'expired', v_total_exp, 'by_type', v_by);
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.calculate_prorata_quota(numeric, date, int) from public, anon;
revoke all on function public.apply_global_leave_policy(int) from public, anon;
revoke all on function public.run_year_end_leave_rollover(int) from public, anon;
revoke all on function public._ensure_leave_policies(uuid) from public, anon, authenticated;
revoke all on function public._sync_member_year(uuid, int) from public, anon, authenticated;
revoke all on function public._leave_used(uuid, text, int) from public, anon, authenticated;
revoke all on function public._leave_admin_org() from public, anon, authenticated;
grant execute on function public.calculate_prorata_quota(numeric, date, int) to authenticated, service_role;
grant execute on function public.apply_global_leave_policy(int) to authenticated, service_role;
grant execute on function public.run_year_end_leave_rollover(int) to authenticated, service_role;
grant execute on function public._ensure_leave_policies(uuid), public._sync_member_year(uuid, int),
  public._leave_used(uuid, text, int), public._leave_admin_org() to service_role;

-- Admin UI helper: seeds missing policies for the caller's org (idempotent).
create or replace function public.ensure_leave_policies() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.pp_is_admin() then raise exception 'Not authorized'; end if;
  perform _ensure_leave_policies((select organization_id from team_members where id = auth.uid()));
end $$;
revoke all on function public.ensure_leave_policies() from public, anon;
grant execute on function public.ensure_leave_policies() to authenticated, service_role;

notify pgrst, 'reload schema';
