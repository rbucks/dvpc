import { headers } from "next/headers";
import { eq, and, or, asc, desc, isNotNull, isNull, ne } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { db } from "@/db";
import {
  tenants,
  tenantMemberships,
  cycles,
  cycleRoles,
  session as sessionTable,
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
import { findLostAccess } from "@/lib/lost-access";
import { PHONE_CODES_ON } from "@/lib/phone-codes";
import { grantTenantAdmin, type Tx } from "@/lib/tenant-admins";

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

/** Who is asking, and the session they are asking with. */
export interface Caller {
  user: AppUser;
  sessionId: string;
}

export async function getCurrentUser(): Promise<AppUser | null> {
  return (await getCaller())?.user ?? null;
}

/** Routes that write need the session too: they check it again (see access.ts). */
export async function getCaller(): Promise<Caller | null> {
  const session = await getServerSession();
  if (!session?.user?.id) return null;

  // Read the account and the session together. An owner proving their address deletes
  // older sessions before the account becomes verified, so a request that was already
  // under way cannot pair an old session with the newly verified account.
  const [found] = await db
    .select({ user: userTable })
    .from(userTable)
    .innerJoin(sessionTable, eq(sessionTable.userId, userTable.id))
    .where(eq(sessionTable.id, session.session.id))
    .limit(1);

  if (!found) return null;
  const row = found.user;
  const sessionId = session.session.id;

  // Invites and super-admin are granted by email address, so they count only
  // once this account has proven it controls that address.
  if (!row.emailVerified) {
    return { user: { ...row, isSuperAdmin: false }, sessionId };
  }

  await bindPendingInvitesForUser(row);

  return { user: row, sessionId };
}

/** For the notice above every page: what the link that opened this session removed. */
export async function getLostAccess() {
  const session = await getServerSession();
  if (!session) return null;
  // A page must open without the notice if this fails.
  const lost = await findLostAccess(session.session).catch(() => null);
  return lost && { email: session.user.email, ...lost };
}

/** Addresses are stored and compared in this form everywhere. */
export const normalEmail = (email: string) => email.toLowerCase().trim();

/**
 * An entry nobody has accepted belongs to the invited address. Once an account has accepted
 * it, it belongs to that account alone. An unaccepted admin invite counts only if we know
 * who sent it: without that, removing the sender could not cancel it.
 */
const unaccepted = (email: string) =>
  and(
    eq(cycleRoles.invitedEmail, normalEmail(email)),
    isNull(cycleRoles.userId),
    or(ne(cycleRoles.role, "admin"), isNotNull(cycleRoles.invitedBy))
  );

/** Attaches pending invites for a verified user's own address to their account. */
export async function bindPendingInvitesForUser(
  user: Pick<AppUser, "id" | "email" | "emailVerified">
): Promise<void> {
  if (!user.emailVerified) return;
  const userId = user.id;
  const claimable = and(unaccepted(user.email), eq(cycleRoles.isActive, true));
  const [pending] = await db
    .select({ id: cycleRoles.id })
    .from(cycleRoles)
    .where(claimable)
    .limit(1);
  if (!pending) return;

  await db.transaction(async (tx) => {
    // Lock in the order given in access.ts, then claim whatever is still unclaimed.
    await tx
      .select({ id: cycleRoles.id })
      .from(cycleRoles)
      .where(claimable)
      .orderBy(asc(cycleRoles.id))
      .for("update");
    const claimed = await tx
      .update(cycleRoles)
      .set({ userId, acceptedAt: new Date(), inviteEmail: null })
      .where(claimable)
      .returning();
    claimed.sort((a, b) => (a.tenantId < b.tenantId ? -1 : 1));
    for (const role of claimed) await grantTenantAdmin(tx, role);
  });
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

/** The active roster entries in a school that belong to this person. */
export function ownActiveRoles(
  user: Pick<AppUser, "id" | "email">,
  tenantId: string,
  cycleId?: string | null
) {
  return and(
    eq(cycleRoles.tenantId, tenantId),
    eq(cycleRoles.isActive, true),
    ...(cycleId ? [eq(cycleRoles.cycleId, cycleId)] : []),
    or(eq(cycleRoles.userId, user.id), unaccepted(user.email))
  );
}

export async function getTenantUserRoles(
  user: AppUser,
  tenantId: string,
  cycleId?: string | null,
  client: typeof db | Tx = db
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

  const [membership] = await client
    .select()
    .from(tenantMemberships)
    .where(
      and(
        eq(tenantMemberships.tenantId, tenantId),
        eq(tenantMemberships.userId, user.id)
      )
    )
    .limit(1);

  const roleRows = await client
    .select()
    .from(cycleRoles)
    .where(ownActiveRoles(user, tenantId, cycleId));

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

/** Whether applicants to this school must confirm a phone number with a code. */
export const asksForPhoneCode = (tenant: TenantRow) =>
  PHONE_CODES_ON && tenant.requirePhoneVerification;

export function isPhoneVerifiedForTenant(
  u: AppUser,
  tenant: TenantRow
): boolean {
  if (!asksForPhoneCode(tenant)) return true;
  return Boolean(u.phoneNumber && u.phoneNumberVerified);
}

export function isDeadlineOpenForCycle(
  cycle: CycleRow,
  overrideUntil?: Date | null,
  at?: Date
): boolean {
  return isDeadlineOpenForCycleDomain(cycle, overrideUntil, at);
}
