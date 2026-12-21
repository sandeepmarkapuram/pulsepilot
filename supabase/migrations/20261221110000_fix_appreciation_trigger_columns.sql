-- Production appreciations uses sender_id / receiver_id / category (not from_user / to_user / kind).
create or replace function public.notify_appreciation() returns trigger
language plpgsql security definer set search_path = public as $$
declare from_name text;
begin
  select full_name into from_name from team_members where id = new.sender_id;
  insert into notifications (organization_id, user_id, title, message, link)
  values (new.organization_id, new.receiver_id, 'You received a high-five',
    coalesce(from_name, 'A colleague') || ' sent you a high-five: ' || left(coalesce(new.message, ''), 120), '/appreciations');
  return new;
end $$;
notify pgrst, 'reload schema';
