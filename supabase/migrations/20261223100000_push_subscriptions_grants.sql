-- push_subscriptions was created without explicit grants; RLS policy "push own" still scopes rows per user.
GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.push_subscriptions
  TO authenticated, service_role;
