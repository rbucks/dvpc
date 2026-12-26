import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { user as userTable } from "@/db/schema";
import { whileSignedIn } from "@/lib/access";
import { cleanName, MAX_NAME_LENGTH } from "@/lib/domain/names";
import { parseOptionalPhone } from "@/lib/domain/phone";
import { SCHOOL_NOT_LISTED } from "@/lib/domain/schools";
import { clearPhone } from "@/lib/phone-lock";
import { readJson } from "@/lib/request-body";
import { isListedSchool } from "@/lib/schools";
import { getCaller } from "@/lib/session";

export const runtime = "nodejs";

const profileSchema = z.object({
  name: z.string().min(1).max(MAX_NAME_LENGTH).optional(),
  city: z.string().max(120).optional().nullable(),
  defaultCollege: z.string().optional().nullable(),
  enrollmentType: z
    .enum(["credit", "dual_enrollment", "non_credit"])
    .optional()
    .nullable(),
  phoneNumber: z.string().nullable().optional(),
});

export async function PATCH(req: NextRequest) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let parsed: z.infer<typeof profileSchema>;
  try {
    parsed = profileSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid profile data." }, { status: 400 });
  }

  const updates: Partial<typeof userTable.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (parsed.name !== undefined) {
    const name = cleanName(parsed.name);
    if (!name) return NextResponse.json({ error: "Please enter your name." }, { status: 400 });
    updates.name = name;
  }
  if (parsed.city !== undefined) updates.city = parsed.city?.trim() || null;
  if (parsed.enrollmentType !== undefined)
    updates.enrollmentType = parsed.enrollmentType || null;

  let phone: string | null | undefined;
  if (parsed.phoneNumber !== undefined) {
    const read = parseOptionalPhone(parsed.phoneNumber);
    if ("error" in read) return NextResponse.json({ error: read.error }, { status: 400 });
    phone = read.number;
  }

  const result = await whileSignedIn(
    caller,
    async (tx, current) => {
      // Someone may keep a school that is not, or no longer, on the list.
      const school = parsed.defaultCollege === undefined ? undefined : parsed.defaultCollege || null;
      if (school !== undefined && school !== current.defaultCollege) {
        if (school !== null && !(await isListedSchool(school, tx))) {
          return NextResponse.json({ error: SCHOOL_NOT_LISTED }, { status: 400 });
        }
        updates.defaultCollege = school;
      }
      // A new number is one nobody has confirmed. The same number keeps its mark.
      if (phone !== undefined && phone !== current.phoneNumber) {
        await clearPhone(tx, current.id);
        updates.phoneNumber = phone;
      }
      const [updated] = await tx
        .update(userTable)
        .set(updates)
        .where(eq(userTable.id, caller.user.id))
        .returning();
      return { user: updated };
    },
    "own account"
  );
  return result instanceof NextResponse ? result : NextResponse.json(result);
}
