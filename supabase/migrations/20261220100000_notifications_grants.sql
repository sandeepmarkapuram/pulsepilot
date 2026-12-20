-- Table-level privileges for notifications (RLS policies alone are not enough;
-- without GRANTs PostgREST returns 403 "permission denied for table notifications").
grant select, update, delete on table public.notifications to authenticated;
grant all privileges on table public.notifications to service_role;
