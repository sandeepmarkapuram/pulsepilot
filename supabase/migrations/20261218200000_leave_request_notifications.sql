-- Reliable manager/admin notifications for new leave requests, independent of client-side RLS.
-- Runs as SECURITY DEFINER so an employee's insert always fans out to every active manager/admin in the org.
create or replace function public.notify_leave_request()
returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text;
begin
  select full_name into emp_name from team_members where id = new.employee_id;
  insert into notifications (organization_id, user_id, title, message, link)
  select new.organization_id, m.id, 'New leave request',
         coalesce(emp_name, 'An employee') || ' requested ' || new.days_count || 'd ' || new.leave_type
           || ' leave (' || to_char(new.start_date, 'DD Mon YYYY') || ' → ' || to_char(new.end_date, 'DD Mon YYYY') || ').',
         '/leaves'
  from team_members m
  where m.organization_id = new.organization_id
    and m.is_active
    and m.id <> new.employee_id
    and lower(m.role) in ('hr_admin','admin','org_admin','super_admin','hr_manager','manager','team_lead');
  return new;
end $$;

drop trigger if exists trg_notify_leave_request on public.leave_requests;
create trigger trg_notify_leave_request
  after insert on public.leave_requests
  for each row execute function public.notify_leave_request();
