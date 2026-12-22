-- Notification preferences (per user, per event), typed notifications (type + entity_id) for actionable push,
-- and leave-request deep links.

-- 1. Preferences: one row per user, defaults = everything enabled (a missing row also means enabled).
create table if not exists public.notification_preferences (
  user_id uuid primary key references public.team_members(id) on delete cascade,
  leave_requests_push boolean not null default true,
  leave_requests_in_app boolean not null default true,
  attendance_regularization_push boolean not null default true,
  attendance_regularization_in_app boolean not null default true,
  announcements_push boolean not null default true,
  announcements_in_app boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.notification_preferences enable row level security;
drop policy if exists "notif prefs own" on public.notification_preferences;
create policy "notif prefs own" on public.notification_preferences for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on table public.notification_preferences to authenticated, service_role;

-- 2. Typed notifications.
alter table public.notifications add column if not exists type text;
alter table public.notifications add column if not exists entity_id uuid;

-- 3. Before insert: infer the type from the title for rows created without one (client-side inserts),
--    and drop the row when the recipient turned off in-app notifications for that event.
create or replace function public.notifications_apply_prefs() returns trigger
language plpgsql security definer set search_path = public as $$
declare p public.notification_preferences;
begin
  if new.type is null then
    new.type := case new.title
      when 'New leave request' then 'leave_request'
      when 'New regularization request' then 'regularization'
      when 'New announcement' then 'announcement'
    end;
  end if;
  if new.type is null then return new; end if;
  select * into p from public.notification_preferences where user_id = new.user_id;
  if not found then return new; end if;
  if (new.type = 'leave_request' and not p.leave_requests_in_app)
     or (new.type = 'regularization' and not p.attendance_regularization_in_app)
     or (new.type = 'announcement' and not p.announcements_in_app) then
    return null;
  end if;
  return new;
end $$;
drop trigger if exists trg_notifications_apply_prefs on public.notifications;
create trigger trg_notifications_apply_prefs before insert on public.notifications
  for each row execute function public.notifications_apply_prefs();

-- 4. notify_approvers gains optional type / entity (existing 5-arg callers keep working).
drop function if exists public.notify_approvers(uuid, uuid, text, text, text);
create or replace function public.notify_approvers(p_org uuid, p_exclude uuid, p_title text, p_message text, p_link text,
  p_type text default null, p_entity uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare rm uuid; n int;
begin
  select m.id into rm from team_members e
    join team_members m on m.id = e.reporting_manager_id and m.is_active
    where e.id = p_exclude;
  if rm is not null then
    insert into notifications (organization_id, user_id, title, message, link, type, entity_id) values (p_org, rm, p_title, p_message, p_link, p_type, p_entity);
    return;
  end if;
  insert into notifications (organization_id, user_id, title, message, link, type, entity_id)
  select p_org, m.id, p_title, p_message, p_link, p_type, p_entity from team_members m
  where m.organization_id = p_org and m.is_active and m.id is distinct from p_exclude
    and lower(m.role) in ('manager','hr_manager','team_lead');
  get diagnostics n = row_count;
  if n = 0 then
    insert into notifications (organization_id, user_id, title, message, link, type, entity_id)
    select p_org, m.id, p_title, p_message, p_link, p_type, p_entity from team_members m
    where m.organization_id = p_org and m.is_active and m.id is distinct from p_exclude
      and lower(m.role) in ('hr_admin','admin','org_admin','super_admin');
  end if;
end $$;
revoke all on function public.notify_approvers(uuid, uuid, text, text, text, text, uuid) from public, anon, authenticated;

-- 5. Leave request notification: typed + deep link to the exact request.
create or replace function public.notify_leave_request() returns trigger
language plpgsql security definer set search_path = public as $$
declare emp_name text;
begin
  select full_name into emp_name from team_members where id = new.employee_id;
  perform public.notify_approvers(new.organization_id, new.employee_id, 'New leave request',
    coalesce(emp_name, 'An employee') || ' requested ' || trim_scale(new.days_count)::text || 'd ' || new.leave_type || ' leave ('
      || to_char(new.start_date, 'DD Mon YYYY') || ' → ' || to_char(new.end_date, 'DD Mon YYYY') || ').',
    '/leaves?leave=' || new.id, 'leave_request', new.id);
  return new;
end $$;

-- 6. Announcements are typed too.
create or replace function public.notify_flash_news() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into notifications (organization_id, user_id, title, message, link, type, entity_id)
  select new.organization_id, m.id, 'New announcement', new.title, '/', 'announcement', new.id
  from team_members m
  where m.organization_id = new.organization_id and m.is_active and m.id is distinct from new.created_by;
  return new;
end $$;

notify pgrst, 'reload schema';
