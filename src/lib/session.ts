import { headers } from "next/headers";
import { eq, and, or, desc, isNull } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import {
  tenants,
  tenantMemberships,
  cycles,
  cycleRoles,
  user as userTable,
} from "@/db/schema";
import {
  isDeadlineOpenForCycle as isDeadlineOpenForCycleDomain,
  getCycleApplicationWindowStatus,
  isFinalistActionLocked,
} from "@/lib/domain/cycle";
import {
  extractTenantSlugFromNextUrl,
  isValidTenantSlug,
  matchTenantSlugByCustomDomain,
} from "@/lib/domain/tenant";

export { getCycleApplicationWindowStatus, isFinalistActionLocked };

export type AppUser = typeof userTable.$inferSelect;
export type TenantRow = typeof tenants.$inferSelect;
export type CycleRow = typeof cycles.$inferSelect;

export async function getServerSession() {
  try {
    const hdrs = await headers();
    return await auth.api.getSession({ headers: hdrs });
  } catch {
    return null;
  }
}

export async function getCurrentUser(): Promise<AppUser | null> {
  const session = await getServerSession();
  if (!session?.user?.id) return null;

  const [row] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.id, session.user.id))
    .limit(1);

  if (!row) return null;

  // Invites and super-admin are granted by email address, so they count only
  // once this account has proven it controls that address.
  if (!row.emailVerified) return { ...row, isSuperAdmin: false };

  await bindPendingInvitesForUser(row);

  return row;
}

/** Attaches pending invites for a verified user's own address to their account. */
export async function bindPendingInvitesForUser(
  user: Pick<AppUser, "id" | "email" | "emailVerified">
): Promise<void> {
  if (!user.emailVerified) return;
  const userId = user.id;
  const normalized = user.email.toLowerCase().trim();
  const pending = await db
    .select()
    .from(cycleRoles)
    .where(
      and(
        eq(cycleRoles.invitedEmail, normalized),
        isNull(cycleRoles.userId)
      )
    );

  if (pending.length === 0) return;

  for (const inv of pending) {
    await db
      .update(cycleRoles)
      .set({ userId, acceptedAt: new Date() })
      .where(eq(cycleRoles.id, inv.id));

    if (inv.role === "admin") {
      await db
        .insert(tenantMemberships)
        .values({
          id: `tm_${inv.tenantId}_${userId}`.slice(0, 48),
          tenantId: inv.tenantId,
          userId,
          role: "tenant_admin",
        })
        .onConflictDoNothing();
    }
  }
}

export async function getTenantBySlug(slug: string): Promise<TenantRow | null> {
  const [row] = await db
    .select()
    .from(tenants)
    .where(eq(tenants.slug, slug.toLowerCase()))
    .limit(1);
  return row ?? null;
}

/**
 * Resolves a tenant from explicit `?tenant=`, a `next=/<slug>/...` path,
 * or the incoming request's custom domain header. Returns `null` when
 * unscoped so shared auth/account pages fall back to neutral platform branding.
 */
export async function resolveTenantFromContext(opts?: {
  tenantParam?: string | null;
  nextUrl?: string | null;
}): Promise<TenantRow | null> {
  const explicit = opts?.tenantParam?.trim().toLowerCase();
  if (explicit && isValidTenantSlug(explicit)) {
    const t = await getTenantBySlug(explicit);
    if (t) return t;
  }

  const fromNext = extractTenantSlugFromNextUrl(opts?.nextUrl);
  if (fromNext) {
    const t = await getTenantBySlug(fromNext);
    if (t) return t;
  }

  try {
    const hdrs = await headers();
    const host = hdrs.get("x-forwarded-host") || hdrs.get("host");
    if (host) {
      const allTenants = await db
        .select({ slug: tenants.slug, customDomain: tenants.customDomain })
        .from(tenants);
      const matched = matchTenantSlugByCustomDomain(host, allTenants);
      if (matched) {
        return await getTenantBySlug(matched);
      }
    }
  } catch {
    // headers() unavailable outside request context
  }

  return null;
}

export async function getActiveCycleForTenant(
  tenantId: string
): Promise<CycleRow | null> {
  const [active] = await db
    .select()
    .from(cycles)
    .where(and(eq(cycles.tenantId, tenantId), eq(cycles.isActive, true)))
    .limit(1);

  if (active) return active;

  const [latest] = await db
    .select()
    .from(cycles)
    .where(eq(cycles.tenantId, tenantId))
    .orderBy(desc(cycles.year))
    .limit(1);

  return latest ?? null;
}

export async function getTenantUserRoles(
  user: AppUser,
  tenantId: string,
  cycleId?: string | null
): Promise<{
  isSuperAdmin: boolean;
  isTenantAdmin: boolean;
  isScreener: boolean;
  isJudge: boolean;
  isAdmin: boolean;
  cycleRolesList: (typeof cycleRoles.$inferSelect)[];
}> {
  if (!user.emailVerified) {
    return {
      isSuperAdmin: false,
      isTenantAdmin: false,
      isScreener: false,
      isJudge: false,
      isAdmin: false,
      cycleRolesList: [],
    };
  }

  const [membership] = await db
    .select()
    .from(tenantMemberships)
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.userId, user.id)
      )
    )
    .limit(1);

  const normalizedEmail = user.email.toLowerCase().trim();
  const roleRows = await db
    .select()
    .from(cycleRoles)
    .where(
      and(
        eq(cycleRoles.tenantId, tenantId),
        eq(cycleRoles.isActive, true),
        ...(cycleId ? [eq(cycleRoles.cycleId, cycleId)] : []),
        or(
          eq(cycleRoles.userId, user.id),
          eq(cycleRoles.invitedEmail, normalizedEmail)
        )
      )
    );

  const isTenantAdmin = membership?.role === "tenant_admin";
  const isCycleAdmin = roleRows.some((r) => r.role === "admin");
  const isScreener = roleRows.some((r) => r.role === "screener");
  const isJudge = roleRows.some((r) => r.role === "judge");
  const isAdmin = user.isSuperAdmin || isTenantAdmin || isCycleAdmin;

  return {
    isSuperAdmin: user.isSuperAdmin,
    isTenantAdmin,
    isScreener,
    isJudge,
    isAdmin,
    cycleRolesList: roleRows,
  };
}

export function isPhoneVerifiedForTenant(
  u: AppUser,
  tenant: TenantRow
): boolean {
  if (!tenant.requirePhoneVerification) return true;
  return Boolean(u.phoneNumber && u.phoneNumberVerified);
}

export function isDeadlineOpenForCycle(
  cycle: CycleRow,
  overrideUntil?: Date | null
): boolean {
  return isDeadlineOpenForCycleDomain(cycle, overrideUntil);
}
