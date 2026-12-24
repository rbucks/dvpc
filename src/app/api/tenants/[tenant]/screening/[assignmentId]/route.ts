import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  cycles,
  screeningAssignments,
  screeningScores,
} from "@/db/schema";
import {
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileAllowed } from "@/lib/access";
import { readJson } from "@/lib/request-body";
import { validateAndSumRubricScores } from "@/lib/domain/rubric";
import { newId } from "@/lib/id";

export const runtime = "nodejs";

const saveScoreSchema = z.object({
  scores: z.record(z.string(), z.union([z.number(), z.string(), z.null()])),
  notes: z.string().max(4000).optional().nullable(),
  applicantFeedback: z.string().max(4000).optional().nullable(),
  submit: z.boolean().optional().default(false),
});

const recusedResponse = () =>
  NextResponse.json({ error: "Cannot score a recused assignment." }, { status: 400 });

export async function PUT(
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

  const [assignment] = await db
    .select()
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
  if (assignment.status === "recused") return recusedResponse();

  const [cycle] = await db
    .select()
    .from(cycles)
    .where(eq(cycles.id, assignment.cycleId))
    .limit(1);
  if (!cycle) return NextResponse.json({ error: "Cycle not found" }, { status: 404 });

  let parsed: z.infer<typeof saveScoreSchema>;
  try {
    parsed = saveScoreSchema.parse(body);
  } catch {
    return NextResponse.json({ error: "Invalid score payload." }, { status: 400 });
  }

  const validation = validateAndSumRubricScores(
    cycle.screeningRubric,
    parsed.scores,
    parsed.submit
  );
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const result = await whileAllowed(
    caller,
    { tenantId: tenant.id, cycleId: assignment.cycleId },
    (roles) => roles.isScreener,
    async (tx) => {
      const [current] = await tx
        .select({ status: screeningAssignments.status })
        .from(screeningAssignments)
        .where(eq(screeningAssignments.id, assignment.id))
        .for("no key update");
      if (!current) {
        return NextResponse.json({ error: "Assignment not found" }, { status: 404 });
      }
      if (current.status === "recused") return recusedResponse();
      const now = new Date();
      const [existing] = await tx
        .select()
        .from(screeningScores)
        .where(eq(screeningScores.assignmentId, assignment.id))
        .limit(1);

      let saved;
      if (existing) {
        [saved] = await tx
          .update(screeningScores)
          .set({
            scores: validation.normalized,
            totalScore: validation.totalScore,
            notes: parsed.notes ?? existing.notes,
            applicantFeedback:
              parsed.applicantFeedback ?? existing.applicantFeedback,
            isDraft: !parsed.submit,
            submittedAt: parsed.submit ? now : existing.submittedAt,
            updatedAt: now,
          })
          .where(eq(screeningScores.id, existing.id))
          .returning();
      } else {
        [saved] = await tx
          .insert(screeningScores)
          .values({
            id: newId("sc"),
            assignmentId: assignment.id,
            scores: validation.normalized,
            totalScore: validation.totalScore,
            notes: parsed.notes ?? null,
            applicantFeedback: parsed.applicantFeedback ?? null,
            isDraft: !parsed.submit,
            submittedAt: parsed.submit ? now : null,
            updatedAt: now,
          })
          .returning();
      }
      return { score: saved };
    }
  );
  return result instanceof NextResponse ? result : NextResponse.json(result);
}
