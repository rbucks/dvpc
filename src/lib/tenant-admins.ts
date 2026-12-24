import { and, desc, eq } from "drizzle-orm";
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
