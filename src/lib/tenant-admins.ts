import { and, desc, eq, inArray, isNull, ne, notInArray, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { cycleRoles, cycles, tenantMemberships, user } from "@/db/schema";

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type AdminRole = Pick<
  typeof cycleRoles.$inferSelect,
  "tenantId" | "cycleId" | "userId" | "invitedEmail" | "role"
>;

async function activeCycleId(tx: Tx, tenantId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: cycles.id })
    .from(cycles)
    .where(eq(cycles.tenantId, tenantId))
    .orderBy(desc(cycles.isActive), desc(cycles.year))
    .limit(1);
  return row?.id ?? null;
}

/**
 * An admin of the active cycle is also a tenant admin, so they keep access when the
 * school rolls to a new cycle. An invite to a past cycle grants that cycle only;
 * otherwise an old invite could bring back an admin who has since been removed.
 */
export async function grantTenantAdmin(tx: Tx, role: AdminRole): Promise<void> {
  if (role.role !== "admin" || !role.userId) return;
  if ((await activeCycleId(tx, role.tenantId)) !== role.cycleId) return;
  await tx
    .insert(tenantMemberships)
    .values({
      id: `tm_${role.tenantId}_${role.userId}`,
      tenantId: role.tenantId,
      userId: role.userId,
      role: "tenant_admin",
    })
    .onConflictDoUpdate({
      target: [tenantMemberships.tenantId, tenantMemberships.userId],
      set: { role: "tenant_admin" },
    });
}

/** The admin in this roster entry: the account that accepted it, or if none has, the one with its address. */
function adminOf(entryId: string) {
  const entry = alias(cycleRoles, "entry");
  return db
    .select({ id: user.id })
    .from(user)
    .innerJoin(entry, or(eq(entry.userId, user.id), and(isNull(entry.userId), eq(entry.invitedEmail, user.email))))
    .where(and(eq(entry.id, entryId), eq(entry.role, "admin")));
}

/**
 * The invites in this school, for any role and year, that nobody has accepted yet and that
 * were sent by the admin in this roster entry.
 */
export function pendingInvitesSentBy(entryId: string, tenantId: string): SQL {
  return and(
    eq(cycleRoles.tenantId, tenantId),
    isNull(cycleRoles.userId),
    inArray(cycleRoles.invitedBy, adminOf(entryId)),
    ne(cycleRoles.id, entryId)
  )!;
}

/** Those invites, for the organizer to read before removing or deactivating the admin. */
export async function listInvitesSentBy(entryId: string, tenantId: string) {
  return db
    .select({ email: cycleRoles.invitedEmail, role: cycleRoles.role, year: cycles.year })
    .from(cycleRoles)
    .innerJoin(cycles, eq(cycles.id, cycleRoles.cycleId))
    .where(pendingInvitesSentBy(entryId, tenantId))
    .orderBy(desc(cycles.year), cycleRoles.invitedEmail, cycleRoles.role);
}

/**
 * Cancels those invites, so an admin who is being removed leaves no way back in. Call it
 * before the entry itself changes, with the invites already locked.
 */
export async function cancelInvitesSentBy(tx: Tx, entryId: string, tenantId: string) {
  return tx
    .delete(cycleRoles)
    .where(pendingInvitesSentBy(entryId, tenantId))
    .returning({
      email: cycleRoles.invitedEmail,
      displayName: cycleRoles.displayName,
      role: cycleRoles.role,
    });
}

/**
 * The people this admin invited who are admins of this school now, so the organizer can
 * check them. Call it before the entry itself changes.
 */
export async function adminsInvitedBy(tx: Tx, entryId: string, tenantId: string) {
  return tx
    .selectDistinct({ name: user.name, email: user.email })
    .from(cycleRoles)
    .innerJoin(user, eq(user.id, cycleRoles.userId))
    .where(
      and(
        eq(cycleRoles.tenantId, tenantId),
        eq(cycleRoles.role, "admin"),
        eq(cycleRoles.isActive, true),
        inArray(cycleRoles.invitedBy, adminOf(entryId)),
        notInArray(cycleRoles.userId, adminOf(entryId))
      )
    )
    .orderBy(user.email);
}

/**
 * Call after an admin's roster entry was deleted or deactivated. Without this the
 * membership alone would keep full admin access. It stays only if the person has
 * another live admin entry in the active cycle.
 */
export async function revokeTenantAdmin(tx: Tx, role: AdminRole): Promise<void> {
  if (role.role !== "admin") return;

  let userId = role.userId;
  if (!userId) {
    const [account] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, role.invitedEmail))
      .limit(1);
    userId = account?.id ?? null;
  }
  if (!userId) return;

  const current = await activeCycleId(tx, role.tenantId);
  if (current) {
    const [other] = await tx
      .select({ id: cycleRoles.id })
      .from(cycleRoles)
      .where(
        and(
          eq(cycleRoles.cycleId, current),
          eq(cycleRoles.userId, userId),
          eq(cycleRoles.role, "admin"),
          eq(cycleRoles.isActive, true)
        )
      )
      .limit(1);
    if (other) return;
  }

  await tx
    .delete(tenantMemberships)
    .where(
      and(
        eq(tenantMemberships.tenantId, role.tenantId),
        eq(tenantMemberships.userId, userId)
      )
    );
}
