/**
 * Permanent Super Admin emails that are NEVER blocked by subscription tiers,
 * usage quotas, device locks, or OWNER_EMAIL / VITE_OWNER_EMAIL overrides.
 * Single source of truth shared between frontend and backend.
 */
export const SUPER_ADMIN_EMAILS: readonly string[] = [
  'hnk786@gmail.com',
  'info@muslimoney.com',
  'info@ethicalgrowthhub.com',
];

export const PRIMARY_SUPER_ADMIN_EMAIL = SUPER_ADMIN_EMAILS[0];

const SUPER_ADMIN_EMAIL_SET = new Set<string>(
  SUPER_ADMIN_EMAILS.map((e) => e.trim().toLowerCase())
);

export function isSuperAdminEmail(email: string | undefined | null): boolean {
  const clean = (email ?? '').trim().toLowerCase();
  return clean.length > 0 && SUPER_ADMIN_EMAIL_SET.has(clean);
}
