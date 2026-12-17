-- Attendance regularization requests, approved by Manager-role employees.
create table if not exists attendance_regularization_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.current_org_id() references organizations(id) on delete cascade,
  employee_id uuid not null default auth.uid() references team_members(id) on delete cascade,
  attendance_log_id uuid references attendance_logs(id) on delete set null,
  work_date date not null,
  requested_check_in_at timestamptz,
  requested_check_out_at timestamptz,
  reason text not null,
  status text not null default 'Pending' check (status in ('Pending','Approved','Rejected')),
  reviewed_by uuid references team_members(id) on delete set null,
  reviewed_at timestamptz,
  reviewer_notes text,
  created_at timestamptz not null default now(),
  check (requested_check_out_at is null or requested_check_in_at is null or requested_check_out_at >= requested_check_in_at)
);
create index if not exists att_reg_org_idx on attendance_regularization_requests (organization_id);
create unique index if not exists att_reg_one_pending on attendance_regularization_requests (employee_id, work_date) where status = 'Pending';
alter table attendance_regularization_requests enable row level security;

create or replace function public.is_manager_role() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('hr_manager','manager','team_lead') from team_members where id = auth.uid() and is_active), false)
$$;

drop policy if exists "reg read" on attendance_regularization_requests;
create policy "reg read" on attendance_regularization_requests for select to authenticated
  using (organization_id = public.current_org_id() and (employee_id = auth.uid() or public.is_manager_or_admin()));
drop policy if exists "reg insert own" on attendance_regularization_requests;
create policy "reg insert own" on attendance_regularization_requests for insert to authenticated
  with check (employee_id = auth.uid() and organization_id = public.current_org_id() and status = 'Pending');

-- Approve/reject; approval upserts the attendance log atomically (managers cannot write others' logs via RLS).
create or replace function public.decide_regularization(p_id uuid, p_approve boolean, p_notes text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r attendance_regularization_requests; hrs numeric;
begin
  if not public.is_manager_role() then raise exception 'Not allowed'; end if;
  select * into r from attendance_regularization_requests where id = p_id and organization_id = public.current_org_id() for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'Pending' then raise exception 'Request already decided'; end if;
  if r.employee_id = auth.uid() then raise exception 'You cannot decide your own request'; end if;
  if p_approve then
    if r.requested_check_in_at is null then raise exception 'Request has no check-in time'; end if;
    hrs := case when r.requested_check_out_at is null then null
                else round(extract(epoch from (r.requested_check_out_at - r.requested_check_in_at)) / 3600.0, 2) end;
    insert into attendance_logs (organization_id, employee_id, work_date, check_in_at, check_out_at, total_hours, status)
    values (r.organization_id, r.employee_id, r.work_date, r.requested_check_in_at, r.requested_check_out_at, hrs, 'Present')
    on conflict (employee_id, work_date) do update
      set check_in_at = excluded.check_in_at, check_out_at = excluded.check_out_at,
          total_hours = excluded.total_hours, status = 'Present';
  end if;
  update attendance_regularization_requests
    set status = case when p_approve then 'Approved' else 'Rejected' end,
        reviewed_by = auth.uid(), reviewed_at = now(), reviewer_notes = nullif(trim(p_notes), '')
    where id = p_id;
end $$;
grant execute on function public.decide_regularization(uuid, boolean, text) to authenticated;
