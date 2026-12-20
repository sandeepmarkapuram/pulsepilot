-- Manager routing for bell notifications + high-five trigger + explicit grants.

-- Optional per-employee reporting manager.
alter table public.team_members
  add column if not exists reporting_manager_id uuid references public.team_members(id) on delete set null;
create index if not exists team_members_reporting_manager_idx on public.team_members (reporting_manager_id);

-- Routing rule (p_exclude = the employee who triggered the event):
--   1. employee has an active reporting manager -> notify ONLY that manager
--   2. otherwise -> notify ALL active users with a manager role (manager / hr_manager / team_lead)
--   3. if the org has no managers at all -> fall back to admins so the event is never silently dropped
-- Managers keep approval rights (is_manager_or_admin() in decide_leave / decide_comp_off) until a reporting manager is set.
create or replace function public.notify_approvers(p_org uuid, p_exclude uuid, p_title text, p_message text, p_link text)
returns void language plpgsql security definer set search_path = public as $$
declare rm uuid; n int;
begin
  select m.id into rm from team_members e
    join team_members m on m.id = e.reporting_manager_id and m.is_active
    where e.id = p_exclude;
  if rm is not null then
    insert into notifications (organization_id, user_id, title, message, link) values (p_org, rm, p_title, p_message, p_link);
    return;
  end if;
  insert into notifications (organization_id, user_id, title, message, link)
  select p_org, m.id, p_title, p_message, p_link from team_members m
  where m.organization_id = p_org and m.is_active and m.id is distinct from p_exclude
    and lower(m.role) in ('manager','hr_manager','team_lead');
  get diagnostics n = row_count;
  if n = 0 then
    insert into notifications (organization_id, user_id, title, message, link)
    select p_org, m.id, p_title, p_message, p_link from team_members m
    where m.organization_id = p_org and m.is_active and m.id is distinct from p_exclude
      and lower(m.role) in ('hr_admin','admin','org_admin','super_admin');
  end if;
end $$;
revoke all on function public.notify_approvers(uuid, uuid, text, text, text) from public, anon, authenticated;

-- High-five -> the recipient
create or replace function public.notify_appreciation() returns trigger
language plpgsql security definer set search_path = public as $$
declare from_name text;
begin
  select full_name into from_name from team_members where id = new.from_user;
  insert into notifications (organization_id, user_id, title, message, link)
  values (new.organization_id, new.to_user, 'You received a high-five',
    coalesce(from_name, 'A colleague') || ' sent you a high-five: ' || left(coalesce(new.message, ''), 120), '/appreciations');
  return new;
end $$;
drop trigger if exists trg_notify_appreciation on public.appreciations;
create trigger trg_notify_appreciation after insert on public.appreciations
  for each row execute function public.notify_appreciation();

-- Table privileges (avoid 403 "permission denied for table notifications").
grant select, update, delete on table public.notifications to authenticated;
grant all privileges on table public.notifications to service_role;
