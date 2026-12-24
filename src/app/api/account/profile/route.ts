import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { user as userTable } from "@/db/schema";
import { getCurrentUser } from "@/lib/session";

export const runtime = "nodejs";

const profileSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  city: z.string().max(120).optional().nullable(),
  defaultCollege: z.string().max(160).optional().nullable(),
  enrollmentType: z
    .enum(["credit", "dual_enrollment", "non_credit"])
    .optional()
    .nullable(),
  clearPhone: z.boolean().optional(),
});

export async function PATCH(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let parsed: z.infer<typeof profileSchema>;
  try {
    parsed = profileSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid profile data." }, { status: 400 });
  }

  const updates: Partial<typeof userTable.$inferInsert> = {
    updatedAt: new Date(),
  };

  if (parsed.name !== undefined) updates.name = parsed.name.trim();
  if (parsed.city !== undefined) updates.city = parsed.city?.trim() || null;
  if (parsed.defaultCollege !== undefined)
    updates.defaultCollege = parsed.defaultCollege?.trim() || null;
  if (parsed.enrollmentType !== undefined)
    updates.enrollmentType = parsed.enrollmentType || null;

  if (parsed.clearPhone) {
    updates.phoneNumber = null;
    updates.phoneNumberVerified = false;
    updates.phoneVerifiedAt = null;
  }

  const [updated] = await db
    .update(userTable)
    .set(updates)
    .where(eq(userTable.id, user.id))
    .returning();

  return NextResponse.json({ user: updated });
}
