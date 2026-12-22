-- notifications.type is NOT NULL in production, but the BEFORE INSERT trigger only inferred it for a few titles,
-- so e.g. "Leave cancelled" / "Check-in" inserts failed. Fix: default + trigger fallback + explicit type in cancel_leave.
alter table public.notifications alter column type set default 'general';
update public.notifications set type = 'general' where type is null;

create or replace function public.notifications_apply_prefs() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.notification_preferences;
begin
  if new.type is null then
    new.type := case new.title
      when 'New leave request' then 'leave_request'
      when 'New regularization request' then 'regularization'
      when 'New announcement' then 'announcement'
      when 'Leave cancelled' then 'leave_cancelled'
    end;
  end if;
  new.type := coalesce(new.type, 'general');  -- also covers explicit NULLs
  select * into p from public.notification_preferences where user_id = new.user_id;
  if not found then return new; end if;
  if (new.type = 'leave_request' and not p.leave_requests_in_app)
     or (new.type = 'regularization' and not p.attendance_regularization_in_app)
     or (new.type = 'announcement' and not p.announcements_in_app) then
    return null;
  end if;
  return new;
end $$;

create or replace function public.cancel_leave(p_leave_id uuid)
returns public.leave_requests
language plpgsql security definer set search_path = public as $$
declare
  r public.leave_requests;
  caller public.team_members;
  prev text;
  col text;
  emp_name text;
begin
  select * into caller from team_members where id = auth.uid() and is_active;
  if not found then raise exception 'Not authorized'; end if;

  select * into r from leave_requests where id = p_leave_id and organization_id = caller.organization_id for update;
  if not found or r.employee_id <> caller.id then raise exception 'Leave request not found or not authorized'; end if;

  prev := r.status;
  if prev not in ('Pending','Approved') then raise exception 'Leave cannot be cancelled'; end if;

  -- Refund first (same columns decide_leave deducts from). Balance audit row is written by trg_log_balance_change.
  if prev = 'Approved' and lower(r.leave_type) <> 'unpaid' then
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
      || to_char(r.end_date, 'DD Mon YYYY') || ', ' || trim_scale(r.days_count)::text || 'd). Previous status: ' || prev || '.', '/leaves', 'leave_cancelled', r.id);
  return r;
end $$;

notify pgrst, 'reload schema';
