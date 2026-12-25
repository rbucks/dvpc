import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { judgeRecusals, judgeScores, screeningAssignments, screeningScores } from "@/db/schema";
import {
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileAllowed } from "@/lib/access";
import { lockApplication } from "@/lib/application-lock";
import { JUDGING_CLOSED } from "@/lib/domain/judging";
import { carriedRecusalId } from "@/lib/recusals";
import { readJson } from "@/lib/request-body";

export const runtime = "nodejs";

const recuseSchema = z.object({
  reason: z.string().min(3).max(500),
});

/**
 * A screener steps back from one entry, and any score they gave it is deleted. It holds for
 * the final too, so this includes a score they gave it as a judge.
 */
export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string; assignmentId: string }> }
) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { user } = caller;

  const { tenant: slug, assignmentId } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  let parsed: z.infer<typeof recuseSchema>;
  try {
    parsed = recuseSchema.parse(body);
  } catch {
    return NextResponse.json(
      { error: "Please provide a brief conflict-of-interest reason." },
      { status: 400 }
    );
  }

  const [assignment] = await db
    .select({
      cycleId: screeningAssignments.cycleId,
      applicationId: screeningAssignments.applicationId,
    })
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

  const result = await whileAllowed(
    caller,
    { tenantId: tenant.id, cycleId: assignment.cycleId },
    (current) => current.isScreener,
    async (tx) => {
      // Held so that a final score is either saved before this and deleted, or refused.
      const locked = await lockApplication(tx, tenant.id, assignment.applicationId);
      if (!locked) return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
      const finalScore = and(
        eq(judgeScores.applicationId, assignment.applicationId),
        eq(judgeScores.judgeUserId, user.id)
      );
      if (locked.cycle.resultsPublished) {
        const [given] = await tx.select({ id: judgeScores.id }).from(judgeScores).where(finalScore);
        if (given) return NextResponse.json(JUDGING_CLOSED, { status: 409 });
      }
      const [updated] = await tx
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
      await tx
        .delete(screeningScores)
        .where(eq(screeningScores.assignmentId, assignmentId));
      const deleted = await tx.delete(judgeScores).where(finalScore).returning();
      if (deleted.some((d) => !d.isDraft && d.submittedAt !== null)) {
        await tx
          .insert(judgeRecusals)
          .values({
            id: carriedRecusalId(assignmentId),
            tenantId: tenant.id,
            cycleId: updated.cycleId,
            applicationId: updated.applicationId,
            judgeUserId: user.id,
            reason: updated.recusalReason ?? "",
            removedScore: true,
          })
          .onConflictDoUpdate({
            target: [judgeRecusals.applicationId, judgeRecusals.judgeUserId],
            set: { removedScore: true },
          });
      }
      return { ok: true, assignment: updated };
    }
  );
  return result instanceof NextResponse ? result : NextResponse.json(result);
}
