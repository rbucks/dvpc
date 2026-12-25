import { and, asc, eq, type SQL } from "drizzle-orm";
import { applications, cycles } from "@/db/schema";
import type { Tx } from "@/lib/tenant-admins";

/**
 * Reads an entry and its cycle for a change, holding both until the transaction ends.
 * Check status, phase and deadline against these rows: nobody can promote, withdraw or
 * reassign the entry, or move the cycle to another phase, before the write commits.
 *
 * "No key update" still keeps out every other change to the entry. Unlike a full lock it
 * lets another request add a row that refers to the entry, such as a screener assignment.
 */
export async function lockApplication(tx: Tx, tenantId: string, id: string) {
  const [app] = await tx
    .select()
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenantId)))
    .for("no key update");
  if (!app) return null;
  const [cycle] = await tx
    .select()
    .from(cycles)
    .where(eq(cycles.id, app.cycleId))
    .for("share");
  return cycle ? { app, cycle } : null;
}

/**
 * Locks several entries of one cycle, always in id order so two callers cannot deadlock.
 * Uses the same row locks as lockApplication. If a cycle is locked too, lock it after.
 * The order for the whole app is in access.ts.
 */
export async function lockApplications(tx: Tx, cycleId: string, which?: SQL) {
  return tx
    .select()
    .from(applications)
    .where(and(eq(applications.cycleId, cycleId), which))
    .orderBy(asc(applications.id))
    .for("no key update");
}
