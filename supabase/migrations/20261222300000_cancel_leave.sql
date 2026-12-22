-- Self-service leave cancellation (auto-approved): owner can cancel own Pending/Approved leave.
-- Direct client UPDATEs on leave_requests stay blocked by RLS; cancellation goes only through cancel_leave().

alter table public.leave_requests add column if not exists cancelled_at timestamptz;

-- Ensure 'Cancelled' is an allowed leave status (drop whatever status CHECK exists, re-add with all four values).
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.leave_requests'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%status%' loop
    execute format('alter table public.leave_requests drop constraint %I', c.conname);
  end loop;
  alter table public.leave_requests add constraint leave_requests_status_check
    check (status in ('Pending','Approved','Rejected','Cancelled'));
end $$;

-- Allow the new audit reason.
alter table public.leave_balance_logs drop constraint if exists leave_balance_logs_reason_check;
alter table public.leave_balance_logs add constraint leave_balance_logs_reason_check
  check (reason in ('leave_approved','leave_cancelled','comp_off_credited','manual_adjustment'));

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
      || to_char(r.end_date, 'DD Mon YYYY') || ', ' || trim_scale(r.days_count)::text || 'd). Previous status: ' || prev || '.', '/leaves');
  return r;
end $$;

revoke all on function public.cancel_leave(uuid) from public, anon;
grant execute on function public.cancel_leave(uuid) to authenticated, service_role;

notify pgrst, 'reload schema';
