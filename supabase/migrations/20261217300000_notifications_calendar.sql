-- In-app notifications + team calendar helper.
create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_org_id() references organizations(id) on delete cascade,
  user_id uuid not null references team_members(id) on delete cascade,
  title text not null,
  message text,
  link text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications (user_id, created_at desc);
alter table notifications enable row level security;

drop policy if exists "notif read own" on notifications;
create policy "notif read own" on notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists "notif update own" on notifications;
create policy "notif update own" on notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "notif insert org" on notifications;
create policy "notif insert org" on notifications for insert to authenticated
  with check (organization_id = public.current_org_id()
    and exists (select 1 from team_members m where m.id = user_id and m.organization_id = public.current_org_id()));

-- Approved leaves overlapping a range, visible to every member of the org (RLS hides other people's requests).
create or replace function public.team_leaves_between(p_from date, p_to date)
returns table (employee_id uuid, full_name text, leave_type text, start_date date, end_date date)
language sql stable security definer set search_path = public as $$
  select l.employee_id, m.full_name, l.leave_type, l.start_date, l.end_date
  from leave_requests l join team_members m on m.id = l.employee_id
  where l.organization_id = public.current_org_id() and l.status = 'Approved'
    and l.start_date <= p_to and l.end_date >= p_from;
$$;
grant execute on function public.team_leaves_between(date, date) to authenticated;
