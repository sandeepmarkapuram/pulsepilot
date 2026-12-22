import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase, invokeFn } from '../lib/supabase';
import { tierOf } from '../lib/roles';
import { setOrgTz } from '../lib/dates';
import type { Profile, Tier } from '../lib/types';

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  orgName: string;
  tier: Tier;
  isAdmin: boolean;
  isManager: boolean; // Manager or Admin
  /** True while the user arrived through a password-recovery email link. */
  recovering: boolean;
  accessError: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  sendReset: (email: string) => Promise<void>;
  setRecoveredPassword: (password: string) => Promise<void>;
  completeForcedReset: (password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [orgName, setOrgName] = useState('');
  const [loading, setLoading] = useState(true);
  const [recovering, setRecovering] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);

  const loadProfile = useCallback(async (userId: string) => {
    const { data, error } = await supabase.from('team_members').select('*').eq('id', userId).maybeSingle();
    if (error || !data) {
      setProfile(null);
      setAccessError(error?.message ?? 'No team profile exists for this account. Ask your admin to invite you.');
      return;
    }
    const p = data as Profile;
    if (!p.is_active) {
      setProfile(null);
      setAccessError('This account has been deactivated. Contact your admin.');
      await supabase.auth.signOut();
      return;
    }
    const { data: org } = await supabase.from('organizations').select('name, timezone').eq('id', p.organization_id).maybeSingle();
    setOrgName(String(org?.name ?? ''));
    setOrgTz(org?.timezone as string | null | undefined);
    setAccessError(null);
    setProfile(p);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const { data: sub } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      if (!next) {
        setProfile(null);
        setOrgName('');
        setLoading(false);
        return;
      }
      if (event === 'TOKEN_REFRESHED') return;
      // supabase-js forbids awaiting other supabase calls inside this callback.
      setTimeout(() => {
        void loadProfile(next.user.id).finally(() => { if (!cancelled) setLoading(false); });
      }, 0);
    });
    return () => { cancelled = true; sub.subscription.unsubscribe(); };
  }, [loadProfile]);

  const value = useMemo<AuthState>(() => {
    const tier = tierOf(profile?.role);
    return {
      loading, session, profile, orgName, tier, recovering, accessError,
      isAdmin: tier === 'admin',
      isManager: tier !== 'employee',
      signIn: async (email, password) => {
        setAccessError(null);
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw new Error(error.message);
      },
      sendReset: async (email) => {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
        if (error) throw new Error(error.message);
      },
      setRecoveredPassword: async (password) => {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw new Error(error.message);
        if (session) await invokeFn('complete-password-reset', { newPassword: password }).catch(() => undefined);
        setRecovering(false);
        if (session) await loadProfile(session.user.id);
      },
      completeForcedReset: async (password) => {
        // Shared RecruPilot endpoint: updates the auth password and clears must_reset_password.
        await invokeFn('complete-password-reset', { newPassword: password });
        if (session) await loadProfile(session.user.id);
      },
      signOut: async () => { await supabase.auth.signOut(); },
      refreshProfile: async () => { if (session) await loadProfile(session.user.id); },
    };
  }, [loading, session, profile, orgName, recovering, accessError, loadProfile]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
