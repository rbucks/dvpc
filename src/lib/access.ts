import { NextResponse } from "next/server";
import { and, asc, eq, gt, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { cycleRoles, schoolOptions, session, tenantMemberships, tenants, user } from "@/db/schema";
import {
  getTenantUserRoles,
  ownActiveRoles,
  type AppUser,
  type Caller,
  type TenantRow,
} from "@/lib/session";
import type { Tx } from "@/lib/tenant-admins";

/*
 * Access is checked twice for every write. A route reads the whole request body, then
 * checks who is asking so it can answer quickly, then makes its change inside one of the
 * functions below. They check again in the same transaction as the change, holding the
 * rows that taking access away has to change. So a removal either waits for the change to
 * finish, or finishes first and the change is refused.
 *
 * LOCK ORDER. Every transaction in the app takes row locks in this order and skips what
 * it does not need. Keep to it, or two requests can deadlock:
 *
 *   0. school_options   the whole table, only to edit the list of schools
 *   1. session          key share here; deleted when someone loses their sessions
 *   2. account          only the auth code (auth-database.ts, auth.ts)
 *   3. user             share, or no key update when the change is to the account itself
 *   4. phone codes
 *   5. tenants          only roster changes and school settings
 *   6. cycle_roles      in id order
 *   7. tenant_memberships
 *   8. applications     in id order (application-lock.ts)
 *   9. cycles           in id order
 *  10. everything that belongs to an application: members, assignments, scores,
 *                       judge recusals, votes, deck uploads
 *
 * Revoking all access deletes sessions again after the account row. Those can only be
 * sessions that a sign-in added meanwhile, and nothing here waits for an account row.
 *
 * Inside a transaction use only `tx`. Asking the pool for a second connection while
 * holding locks can hang the app. Send email and store files outside transactions.
 */

const signInAgain = () =>
  NextResponse.json({ error: "Please sign in again." }, { status: 401 });
const forbidden = () => NextResponse.json({ error: "Forbidden" }, { status: 403 });

/** Holds the caller's session and account. Returns the account as it is now, or null. */
async function lockCaller(
  tx: Tx,
  caller: Caller,
  strength: "share" | "no key update"
): Promise<AppUser | null> {
  const [alive] = await tx
    .select({ id: session.id })
    .from(session)
    .where(
      and(
        eq(session.id, caller.sessionId),
        eq(session.userId, caller.user.id),
        gt(session.expiresAt, new Date())
      )
    )
    .for("key share");
  if (!alive) return null;
  const [row] = await tx
    .select()
    .from(user)
    .where(eq(user.id, caller.user.id))
    .for(strength);
  return row ?? null;
}

/**
 * Makes a change that belongs to the caller's own account, if they are still signed in.
 * Pass "own account" when the change is to the user row or phone codes.
 */
export async function whileSignedIn<T>(
  caller: Caller,
  write: (tx: Tx, current: AppUser) => Promise<T>,
  changes: "own account" | "other rows" = "other rows"
): Promise<T | NextResponse> {
  return db.transaction(async (tx) => {
    const strength = changes === "own account" ? "no key update" : "share";
    const current = await lockCaller(tx, caller, strength);
    return current ? write(tx, current) : signInAgain();
  });
}

type Roles = Awaited<ReturnType<typeof getTenantUserRoles>>;

/** Makes a change that needs a role in a school, if the caller still has that role. */
export async function whileAllowed<T>(
  caller: Caller,
  scope: { tenantId: string; cycleId: string | null | undefined },
  allowed: (roles: Roles) => boolean,
  write: (tx: Tx, roles: Roles) => Promise<T>
): Promise<T | NextResponse> {
  return db.transaction(async (tx) => {
    const current = await lockCaller(tx, caller, "share");
    if (!current) return signInAgain();
    const roles = await lockRoles(tx, current, scope, "share");
    return allowed(roles) ? write(tx, roles) : forbidden();
  });
}

/**
 * Makes an organizer's change to the school itself or its roster. The school row is held,
 * so these run one at a time: two admins removing each other cannot deadlock, and neither
 * can act after the other has removed them.
 *
 * `target` is every roster entry being changed: the one asked for, and any invites that
 * go with it. They are locked together with the caller's own.
 */
export async function whileSchoolAdmin<T>(
  caller: Caller,
  scope: { tenantId: string; cycleId: string | null | undefined },
  opts: { target?: SQL; changesDomain?: boolean },
  write: (tx: Tx, roles: Roles, tenant: TenantRow) => Promise<T>
): Promise<T | NextResponse> {
  return db.transaction(async (tx) => {
    const current = await lockCaller(tx, caller, "share");
    if (!current) return signInAgain();
    const [tenant] = await tx
      .select()
      .from(tenants)
      .where(eq(tenants.id, scope.tenantId))
      // The domain is a unique column, and Postgres needs the stronger lock to change it.
      .for(opts.changesDomain && current.isSuperAdmin ? "update" : "no key update");
    if (!tenant) return forbidden();
    const roles = await lockRoles(tx, current, scope, "update", opts.target);
    return roles.isAdmin ? write(tx, roles, tenant) : forbidden();
  });
}

/** Makes a platform super-admin's change, if the caller still is one. */
export async function whileSuperAdmin<T>(
  caller: Caller,
  write: (tx: Tx) => Promise<T>
): Promise<T | NextResponse> {
  return db.transaction(async (tx) => {
    const current = await lockCaller(tx, caller, "share");
    if (!current) return signInAgain();
    return current.emailVerified && current.isSuperAdmin ? write(tx) : forbidden();
  });
}

/**
 * Makes a super-admin's change to the list of schools. The list is held first, so these run
 * one at a time. A rename changes other people's accounts, and two super-admins who each
 * held their own account and then wanted the other's would deadlock. Reading the list
 * never waits.
 */
export async function whileEditingSchools<T>(
  caller: Caller,
  write: (tx: Tx) => Promise<T>
): Promise<T | NextResponse> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`LOCK TABLE ${schoolOptions} IN SHARE ROW EXCLUSIVE MODE`);
    const current = await lockCaller(tx, caller, "no key update");
    if (!current) return signInAgain();
    return current.emailVerified && current.isSuperAdmin ? write(tx) : forbidden();
  });
}

/** Holds the rows that give the caller a role, then reads the roles again. */
async function lockRoles(
  tx: Tx,
  current: AppUser,
  { tenantId, cycleId }: { tenantId: string; cycleId: string | null | undefined },
  strength: "share" | "update",
  target?: SQL
): Promise<Roles> {
  // A super-admin's access rests on the user row, which is already held.
  const own = current.isSuperAdmin
    ? undefined
    : ownActiveRoles(current, tenantId, cycleId);
  if (own || target) {
    await tx
      .select({ id: cycleRoles.id })
      .from(cycleRoles)
      .where(or(own, target))
      .orderBy(asc(cycleRoles.id))
      .for(strength);
  }
  if (!current.isSuperAdmin) {
    await tx
      .select({ id: tenantMemberships.id })
      .from(tenantMemberships)
      .where(
        and(
          eq(tenantMemberships.tenantId, tenantId),
          eq(tenantMemberships.userId, current.id)
        )
      )
      .for(strength);
  }
  return getTenantUserRoles(current, tenantId, cycleId, tx);
}
