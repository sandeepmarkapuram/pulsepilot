-- Server-side notification triggers (SECURITY DEFINER) so client-side RLS can never drop a notification.
-- Recipient column: notifications.user_id = team_members.id (= auth.uid()), which is exactly what the
-- Notification Bell selects (.eq('user_id', profile.id)) and what the Realtime filter uses.

-- Helper: fan a notification out to active managers/admins of an org (optionally excluding one member).
create or replace function public.notify_approvers(p_org uuid, p_exclude uuid, p_title text, p_message text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into notifications (organization_id, user_id, title, message, link)
  select p_org, m.id, p_title, p_message, p_link
  from team_members m
  where m.organization_id = p_org and m.is_active
    and (p_exclude is null or m.id <> p_exclude)
    and lower(m.role) in ('hr_admin','admin','org_admin','super_admin','hr_manager','manager','team_lead');
$$;
revoke all on function public.notify_approvers(uuid, uuid, text, text, text) from public, anon, authenticated;

-- Leave applied
create or replace function public.notify_leave_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text;
begin
  select full_name into emp_name from team_members where id = new.employee_id;
  perform public.notify_approvers(new.organization_id, new.employee_id, 'New leave request',
    coalesce(emp_name, 'An employee') || ' requested ' || new.days_count || 'd ' || new.leave_type || ' leave ('
      || to_char(new.start_date, 'DD Mon YYYY') || ' → ' || to_char(new.end_date, 'DD Mon YYYY') || ').', '/leaves');
  return new;
end $$;
drop trigger if exists trg_notify_leave_request on public.leave_requests;
create trigger trg_notify_leave_request after insert on public.leave_requests
  for each row execute function public.notify_leave_request();

-- Leave approved / rejected
create or replace function public.notify_leave_decision() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status in ('Approved','Rejected') then
    insert into notifications (organization_id, user_id, title, message, link)
    values (new.organization_id, new.employee_id, 'Leave request ' || lower(new.status),
      'Your ' || new.leave_type || ' leave (' || to_char(new.start_date, 'DD Mon YYYY') || ' → ' || to_char(new.end_date, 'DD Mon YYYY')
        || ') was ' || lower(new.status) || '.', '/leaves');
  end if;
  return new;
end $$;
drop trigger if exists trg_notify_leave_decision on public.leave_requests;
create trigger trg_notify_leave_decision after update of status on public.leave_requests
  for each row execute function public.notify_leave_decision();

-- Comp-off applied
create or replace function public.notify_comp_off_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text;
begin
  select full_name into emp_name from team_members where id = new.employee_id;
  perform public.notify_approvers(new.organization_id, new.employee_id, 'New comp-off request',
    coalesce(emp_name, 'An employee') || ' requested comp-off for ' || to_char(new.worked_date, 'DD Mon YYYY') || '.', '/comp-off');
  return new;
end $$;
drop trigger if exists trg_notify_comp_off_request on public.comp_off_requests;
create trigger trg_notify_comp_off_request after insert on public.comp_off_requests
  for each row execute function public.notify_comp_off_request();

-- Comp-off approved / rejected
create or replace function public.notify_comp_off_decision() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status and new.status in ('Approved','Rejected') then
    insert into notifications (organization_id, user_id, title, message, link)
    values (new.organization_id, new.employee_id, 'Comp-off request ' || lower(new.status),
      'Your comp-off request for ' || to_char(new.worked_date, 'DD Mon YYYY') || ' was ' || lower(new.status) || '.', '/comp-off');
  end if;
  return new;
end $$;
drop trigger if exists trg_notify_comp_off_decision on public.comp_off_requests;
create trigger trg_notify_comp_off_decision after update of status on public.comp_off_requests
  for each row execute function public.notify_comp_off_decision();

-- Check-in / check-out
create or replace function public.notify_attendance() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text; kind text;
begin
  if tg_op = 'INSERT' then kind := 'in';
  elsif old.check_out_at is null and new.check_out_at is not null then kind := 'out';
  else return new; end if;
  select full_name into emp_name from team_members where id = new.employee_id;
  perform public.notify_approvers(new.organization_id, new.employee_id, 'Check-' || kind,
    coalesce(emp_name, 'An employee') || ' checked ' || kind || ' at '
      || to_char((case when kind = 'in' then new.check_in_at else new.check_out_at end) at time zone 'Asia/Kolkata', 'HH12:MI AM') || '.', '/attendance');
  return new;
end $$;
drop trigger if exists trg_notify_attendance on public.attendance_logs;
create trigger trg_notify_attendance after insert or update of check_out_at on public.attendance_logs
  for each row execute function public.notify_attendance();

-- Announcement / flash news -> all other active members
create or replace function public.notify_flash_news() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (organization_id, user_id, title, message, link)
  select new.organization_id, m.id, 'New announcement', new.title, '/'
  from team_members m
  where m.organization_id = new.organization_id and m.is_active and m.id is distinct from new.created_by;
  return new;
end $$;
drop trigger if exists trg_notify_flash_news on public.flash_news;
create trigger trg_notify_flash_news after insert on public.flash_news
  for each row execute function public.notify_flash_news();

-- Realtime must publish notifications for the bell/toast to update instantly.
do $$ begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- ONE-TIME BACKFILL (run manually in the Supabase SQL Editor):
-- notifies managers/admins about currently Pending leaves that have no notification yet.
--
-- insert into notifications (organization_id, user_id, title, message, link)
-- select l.organization_id, m.id, 'New leave request',
--        coalesce(e.full_name, 'An employee') || ' requested ' || l.days_count || 'd ' || l.leave_type || ' leave ('
--          || to_char(l.start_date, 'DD Mon YYYY') || ' → ' || to_char(l.end_date, 'DD Mon YYYY') || ').', '/leaves'
-- from leave_requests l
-- join team_members e on e.id = l.employee_id
-- join team_members m on m.organization_id = l.organization_id and m.is_active and m.id <> l.employee_id
--      and lower(m.role) in ('hr_admin','admin','org_admin','super_admin','hr_manager','manager','team_lead')
-- where l.status = 'Pending'
--   and not exists (select 1 from notifications n
--                   where n.user_id = m.id and n.title = 'New leave request' and not n.is_read
--                     and n.message like coalesce(e.full_name, 'An employee') || ' requested%'
--                     and n.message like '%' || to_char(l.start_date, 'DD Mon YYYY') || '%');
