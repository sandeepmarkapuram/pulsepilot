-- days_count is numeric(4,1): render "1d" instead of "1.0d" in the leave-request bell message.
create or replace function public.notify_leave_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text;
begin
  select full_name into emp_name from team_members where id = new.employee_id;
  perform public.notify_approvers(new.organization_id, new.employee_id, 'New leave request',
    coalesce(emp_name, 'An employee') || ' requested ' || trim_scale(new.days_count)::text || 'd ' || new.leave_type || ' leave ('
      || to_char(new.start_date, 'DD Mon YYYY') || ' → ' || to_char(new.end_date, 'DD Mon YYYY') || ').', '/leaves');
  return new;
end $$;
