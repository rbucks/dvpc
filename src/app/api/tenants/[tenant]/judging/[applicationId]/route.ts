import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles, judgeScores } from "@/db/schema";
import {
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { validateAndSumRubricScores } from "@/lib/domain/rubric";
import { newId } from "@/lib/id";

export const runtime = "nodejs";

const judgeScoreSchema = z.object({
  scores: z.record(z.string(), z.union([z.number(), z.string(), z.null()])),
  notes: z.string().max(4000).optional().nullable(),
  submit: z.boolean().optional().default(false),
});

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ tenant: string; applicationId: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug, applicationId } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const [app] = await db
    .select({
      id: applications.id,
      cycleId: applications.cycleId,
      status: applications.status,
    })
    .from(applications)
    .where(
      and(
        eq(applications.id, applicationId),
        eq(applications.tenantId, tenant.id)
      )
    )
    .limit(1);

  if (!app || app.status !== "finalist") {
    return NextResponse.json({ error: "Finalist not found" }, { status: 404 });
  }

  const roles = await getTenantUserRoles(user, tenant.id, app.cycleId);
  if (!roles.isJudge && !roles.isAdmin) {
    return NextResponse.json(
      { error: "Judge access required." },
      { status: 403 }
    );
  }

  const [cycle] = await db
    .select()
    .from(cycles)
    .where(eq(cycles.id, app.cycleId))
    .limit(1);
  if (!cycle) return NextResponse.json({ error: "Cycle not found" }, { status: 404 });

  let parsed: z.infer<typeof judgeScoreSchema>;
  try {
    parsed = judgeScoreSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid score payload." }, { status: 400 });
  }

  const validation = validateAndSumRubricScores(
    cycle.finalRubric,
    parsed.scores,
    parsed.submit
  );
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const now = new Date();
  const [existing] = await db
    .select()
    .from(judgeScores)
    .where(
      and(
        eq(judgeScores.cycleId, cycle.id),
        eq(judgeScores.applicationId, app.id),
        eq(judgeScores.judgeUserId, user.id)
      )
    )
    .limit(1);

  let saved;
  if (existing) {
    [saved] = await db
      .update(judgeScores)
      .set({
        scores: validation.normalized,
        totalScore: validation.totalScore,
        notes: parsed.notes ?? existing.notes,
        isDraft: !parsed.submit,
        submittedAt: parsed.submit ? now : existing.submittedAt,
        updatedAt: now,
      })
      .where(eq(judgeScores.id, existing.id))
      .returning();
  } else {
    [saved] = await db
      .insert(judgeScores)
      .values({
        id: newId("js"),
        tenantId: tenant.id,
        cycleId: cycle.id,
        applicationId: app.id,
        judgeUserId: user.id,
        scores: validation.normalized,
        totalScore: validation.totalScore,
        notes: parsed.notes ?? null,
        isDraft: !parsed.submit,
        submittedAt: parsed.submit ? now : null,
        updatedAt: now,
      })
      .returning();
  }

  return NextResponse.json({ score: saved });
}
