import type { Tier } from './types';

/** Maps any stored role onto the three PulsePilot tiers (shared with RecruPilot). */
export function tierOf(role: string | null | undefined): Tier {
  switch (role) {
    case 'hr_admin': case 'admin': case 'org_admin': case 'super_admin': return 'admin';
    case 'hr_manager': case 'manager': case 'team_lead': return 'manager';
    default: return 'employee';
  }
}
export const TIER_LABEL: Record<Tier, string> = { admin: 'Admin', manager: 'Manager', employee: 'Employee' };
/** Stored role written when an Admin invites someone at a given tier (RecruPilot-compatible values). */
export const INVITE_ROLE: Record<Tier, string> = { admin: 'hr_admin', manager: 'hr_manager', employee: 'recruiter' };

/** True for Manager-role employees (approvers for leaves and attendance regularizations). */
export const isManagerRole = (role: string | null | undefined): boolean =>
  role === 'manager' || role === 'hr_manager' || role === 'team_lead' || role === 'Manager';

/** Approvers for leave and regularization queues: Managers and org admins (matches DB RLS). */
export const isApproverRole = (role: string | null | undefined): boolean => isManagerRole(role) || isAdminRole(role);

/** True only for Admin-tier roles (same set as the DB is_admin() helper). */
export const isAdminRole = (role: string | null | undefined): boolean =>
  role === 'admin' || role === 'hr_admin' || role === 'org_admin' || role === 'super_admin' || role === 'Admin';

/** Admin-tier users always have access; others need the app in allowed_apps. Missing/empty list = allowed (backward compatible). */
export function hasAppAccess(p: { role: string; allowed_apps?: string[] | null } | null | undefined, app: 'pulsepilot' | 'recrupilot'): boolean {
  if (!p) return false;
  if (tierOf(p.role) === 'admin') return true;
  const apps = p.allowed_apps;
  if (!Array.isArray(apps) || apps.length === 0) return true;
  return apps.includes(app);
}
