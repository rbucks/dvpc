import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { screeningAssignments, screeningScores } from "@/db/schema";
import {
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";

export const runtime = "nodejs";

const recuseSchema = z.object({
  reason: z.string().min(3).max(500),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string; assignmentId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug, assignmentId } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  let parsed: z.infer<typeof recuseSchema>;
  try {
    parsed = recuseSchema.parse(await req.json());
  } catch {
    return NextResponse.json(
      { error: "Please provide a brief conflict-of-interest reason." },
      { status: 400 }
    );
  }

  const [assignment] = await db
    .select({ cycleId: screeningAssignments.cycleId })
    .from(screeningAssignments)
    .where(
      and(
        eq(screeningAssignments.id, assignmentId),
        eq(screeningAssignments.tenantId, tenant.id),
        eq(screeningAssignments.screenerUserId, user.id)
      )
    )
    .limit(1);
  if (!assignment) {
    return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
  }

  // Holding an assignment is not enough: the screener may have been removed since.
  const roles = await getTenantUserRoles(user, tenant.id, assignment.cycleId);
  if (!roles.isScreener) {
    return NextResponse.json(
      { error: "You are not a screener for this cycle." },
      { status: 403 }
    );
  }

  const [updated] = await db
    .update(screeningAssignments)
    .set({ status: "recused", recusalReason: parsed.reason.trim() })
    .where(
      and(
        eq(screeningAssignments.id, assignmentId),
        eq(screeningAssignments.tenantId, tenant.id),
        eq(screeningAssignments.screenerUserId, user.id)
      )
    )
    .returning();

  if (!updated) {
    return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
  }

  await db
    .delete(screeningScores)
    .where(eq(screeningScores.assignmentId, assignmentId));

  return NextResponse.json({ ok: true, assignment: updated });
}
