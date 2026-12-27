import { NextRequest, NextResponse } from "next/server";
import { eq, max, sql } from "drizzle-orm";
import { z } from "zod";
import { schoolOptions, user } from "@/db/schema";
import { whileEditingSchools } from "@/lib/access";
import { cleanSchoolName, MAX_SCHOOL_LENGTH } from "@/lib/domain/schools";
import { newId } from "@/lib/id";
import { readJson } from "@/lib/request-body";
import { countOtherAccounts, listSchoolEntries } from "@/lib/schools";
import { getCaller } from "@/lib/session";
import type { Tx } from "@/lib/tenant-admins";

export const runtime = "nodejs";

const addSchema = z.object({ name: z.string() });
const changeSchema = z.discriminatedUnion("action", [
  // `from` is the name the admin was looking at, so nobody renames an entry unseen.
  z.object({ action: z.literal("rename"), id: z.string(), from: z.string(), name: z.string() }),
  z.object({ action: z.literal("move"), id: z.string(), direction: z.enum(["up", "down"]) }),
  z.object({ action: z.literal("use"), id: z.string(), isActive: z.boolean() }),
]);

const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });
const badName = () =>
  refuse(`Please enter a school name of up to ${MAX_SCHOOL_LENGTH} characters.`, 400);

/** Upper and lower case do not make a different school. */
async function sameName(tx: Tx, name: string) {
  const [row] = await tx
    .select()
    .from(schoolOptions)
    .where(sql`lower(${schoolOptions.name}) = lower(${name})`);
  return row;
}
const taken = (row: { isActive: boolean }) =>
  refuse(
    row.isActive
      ? "That school is already on the list."
      : "That school is already on the list, but out of use. Put it back in use instead.",
    409
  );

const wholeList = async (tx: Tx) => ({
  schools: await listSchoolEntries(tx),
  otherAccounts: await countOtherAccounts(tx),
});

async function superAdmin() {
  const caller = await getCaller();
  return caller?.user.isSuperAdmin ? caller : null;
}

export async function POST(req: NextRequest) {
  const parsed = addSchema.safeParse(await readJson(req));
  const caller = await superAdmin();
  if (!caller) return refuse("Super-admin required.", 403);
  const name = parsed.success ? cleanSchoolName(parsed.data.name) : null;
  if (!name) return badName();

  return whileEditingSchools(caller, async (tx) => {
    const existing = await sameName(tx, name);
    if (existing) return taken(existing);
    const [last] = await tx.select({ order: max(schoolOptions.sortOrder) }).from(schoolOptions);
    await tx
      .insert(schoolOptions)
      .values({ id: newId("school"), name, sortOrder: (last.order ?? 0) + 1 });
    return NextResponse.json(await wholeList(tx), { status: 201 });
  });
}

export async function PATCH(req: NextRequest) {
  const parsed = changeSchema.safeParse(await readJson(req));
  const caller = await superAdmin();
  if (!caller) return refuse("Super-admin required.", 403);
  if (!parsed.success) return refuse("Invalid change.", 400);
  const change = parsed.data;

  return whileEditingSchools(caller, async (tx) => {
    const entries = await listSchoolEntries(tx);
    const at = entries.findIndex((e) => e.id === change.id);
    const entry = entries[at];
    if (!entry) return refuse("That school is not on the list.", 404);
    const set = (id: string, values: Partial<typeof schoolOptions.$inferInsert>) =>
      tx
        .update(schoolOptions)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(schoolOptions.id, id));

    if (change.action === "use") {
      await set(entry.id, { isActive: change.isActive });
    } else if (change.action === "move") {
      const to = at + (change.direction === "up" ? -1 : 1);
      if (entries[to]) {
        [entries[at], entries[to]] = [entries[to], entries[at]];
        for (const [i, e] of entries.entries()) await set(e.id, { sortOrder: i + 1 });
      }
    } else {
      const name = cleanSchoolName(change.name);
      if (!name) return badName();
      if (entry.name !== change.from) {
        return refuse(
          `Someone else has renamed this school to "${entry.name}". Reload the page and look again.`,
          409
        );
      }
      const existing = await sameName(tx, name);
      if (existing && existing.id !== entry.id) return taken(existing);
      await set(entry.id, { name });
      await tx
        .update(user)
        .set({ defaultCollege: name })
        .where(eq(user.defaultCollege, entry.name));
    }
    return NextResponse.json(await wholeList(tx));
  });
}
