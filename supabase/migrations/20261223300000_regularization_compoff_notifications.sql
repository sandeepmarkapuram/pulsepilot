-- Regularization + comp-off notifications.
-- Root cause (regularization): the client inserted into public.notifications, but `authenticated` has no INSERT grant
-- (see 20261220200000), so the insert failed silently. Fix: server-side AFTER INSERT triggers (like leave requests).
-- Comp-off: re-create its trigger with an explicit type / entity_id.

-- 1. Preference trigger: map the new 'attendance_regularization' type (legacy 'regularization' kept).
create or replace function public.notifications_apply_prefs() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.notification_preferences;
begin
  if new.type is null then
    new.type := case new.title
      when 'New leave request' then 'leave_request'
      when 'New regularization request' then 'attendance_regularization'
      when 'New comp-off request' then 'comp_off_request'
      when 'New announcement' then 'announcement'
      when 'Leave cancelled' then 'leave_cancelled'
    end;
  end if;
  new.type := coalesce(new.type, 'general');
  select * into p from public.notification_preferences where user_id = new.user_id;
  if not found then return new; end if;
  if (new.type = 'leave_request' and not p.leave_requests_in_app)
     or (new.type in ('attendance_regularization', 'regularization') and not p.attendance_regularization_in_app)
     or (new.type = 'announcement' and not p.announcements_in_app) then
    return null;
  end if;
  return new;
end $$;

-- 2. Regularization request -> approvers (manager routing via notify_approvers).
create or replace function public.notify_regularization_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text;
begin
  select full_name into emp_name from team_members where id = new.employee_id;
  perform public.notify_approvers(new.organization_id, new.employee_id, 'New regularization request',
    coalesce(emp_name, 'An employee') || ' requested attendance regularization for ' || to_char(new.work_date, 'DD Mon YYYY') || '.',
    '/attendance', 'attendance_regularization', new.id);
  return new;
end $$;
drop trigger if exists trg_notify_regularization_request on public.attendance_regularization_requests;
create trigger trg_notify_regularization_request after insert on public.attendance_regularization_requests
  for each row execute function public.notify_regularization_request();

-- 3. Comp-off request -> approvers, typed.
create or replace function public.notify_comp_off_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text;
begin
  select full_name into emp_name from team_members where id = new.employee_id;
  perform public.notify_approvers(new.organization_id, new.employee_id, 'New comp-off request',
    coalesce(emp_name, 'An employee') || ' requested comp-off for ' || to_char(new.worked_date, 'DD Mon YYYY') || '.',
    '/comp-off', 'comp_off_request', new.id);
  return new;
end $$;
drop trigger if exists trg_notify_comp_off_request on public.comp_off_requests;
create trigger trg_notify_comp_off_request after insert on public.comp_off_requests
  for each row execute function public.notify_comp_off_request();

notify pgrst, 'reload schema';
