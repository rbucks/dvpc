import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { schoolOptions, user } from "@/db/schema";
import type { Tx } from "@/lib/tenant-admins";

/*
 * The one list behind "School / campus" at sign-up and on the account page. It is not the
 * list of colleges in the application form: each competition has its own (tenants.colleges).
 *
 * An account stores the school's name, not a reference. So an entry taken out of use, or a
 * text from before there was a list, stays on the account as it is. Renaming an entry
 * renames it on the accounts too (see /api/platform/schools).
 */

const inOrder = [asc(schoolOptions.sortOrder), asc(schoolOptions.id)];

/** The schools people can choose now. */
export async function listSchools(): Promise<string[]> {
  const rows = await db
    .select({ name: schoolOptions.name })
    .from(schoolOptions)
    .where(eq(schoolOptions.isActive, true))
    .orderBy(...inOrder);
  return rows.map((r) => r.name);
}

export async function isListedSchool(name: unknown, on: typeof db | Tx = db): Promise<boolean> {
  if (typeof name !== "string") return false;
  const [row] = await on
    .select({ id: schoolOptions.id })
    .from(schoolOptions)
    .where(and(eq(schoolOptions.name, name), eq(schoolOptions.isActive, true)));
  return Boolean(row);
}

export interface SchoolEntry {
  id: string;
  name: string;
  isActive: boolean;
  accounts: number;
}

/** Every entry, with how many accounts have it. For super-admins only. */
export async function listSchoolEntries(on: typeof db | Tx = db): Promise<SchoolEntry[]> {
  return on
    .select({
      id: schoolOptions.id,
      name: schoolOptions.name,
      isActive: schoolOptions.isActive,
      accounts: sql<number>`count(${user.id})::int`,
    })
    .from(schoolOptions)
    .leftJoin(user, eq(user.defaultCollege, schoolOptions.name))
    .groupBy(schoolOptions.id)
    .orderBy(...inOrder);
}

export interface OtherAccounts {
  /** No school chosen. */
  none: number;
  /** A text that is not an entry, from before there was a list. */
  unlisted: number;
}

/** The accounts that no entry counts. */
export async function countOtherAccounts(on: typeof db | Tx = db): Promise<OtherAccounts> {
  const empty = sql`coalesce(${user.defaultCollege}, '') = ''`;
  const [row] = await on
    .select({
      none: sql<number>`(count(*) filter (where ${empty}))::int`,
      unlisted: sql<number>`(count(*) filter (where not ${empty}))::int`,
    })
    .from(user)
    .leftJoin(schoolOptions, eq(user.defaultCollege, schoolOptions.name))
    .where(isNull(schoolOptions.id));
  return row;
}
