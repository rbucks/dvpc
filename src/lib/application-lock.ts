import { and, eq } from "drizzle-orm";
import { applications, cycles } from "@/db/schema";
import type { Tx } from "@/lib/tenant-admins";

/**
 * Reads an entry and its cycle for a change, holding both until the transaction ends.
 * Check status, phase and deadline against these rows: nobody can promote, withdraw or
 * reassign the entry, or move the cycle to another phase, before the write commits.
 */
export async function lockApplication(tx: Tx, tenantId: string, id: string) {
  const [app] = await tx
    .select()
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenantId)))
    .for("update");
  if (!app) return null;
  const [cycle] = await tx
    .select()
    .from(cycles)
    .where(eq(cycles.id, app.cycleId))
    .for("share");
  return cycle ? { app, cycle } : null;
}
