import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, cycles, judgeScores } from "@/db/schema";
import {
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileAllowed } from "@/lib/access";
import { lockApplication } from "@/lib/application-lock";
import { readJson } from "@/lib/request-body";
import { JUDGING_CLOSED } from "@/lib/domain/judging";
import { validateAndSumRubricScores } from "@/lib/domain/rubric";
import { newId } from "@/lib/id";
import { findRecusals } from "@/lib/recusals";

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
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { user } = caller;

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
  // An organizer can look at the scoring card, but a score counts only from a judge. If it
  // were saved anyway, they would think it did.
  if (!roles.isJudge) {
    return NextResponse.json(
      {
        error: roles.isAdmin
          ? "Only judges can score. Add yourself to the roster as a judge first."
          : "Judge access required.",
      },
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
    parsed = judgeScoreSchema.parse(body);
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

  const result = await whileAllowed(
    caller,
    { tenantId: tenant.id, cycleId: app.cycleId },
    (current) => current.isJudge,
    async (tx) => {
      const locked = await lockApplication(tx, tenant.id, app.id);
      if (locked?.app.status !== "finalist") {
        return NextResponse.json({ error: "Finalist not found" }, { status: 404 });
      }
      if (locked.cycle.resultsPublished) {
        return NextResponse.json(JUDGING_CLOSED, { status: 409 });
      }
      const recusal = (await findRecusals(app.cycleId, user.id, tx)).find(
        (r) => r.applicationId === app.id
      );
      if (recusal) {
        const when = recusal.fromScreening ? " as a screener" : "";
        return NextResponse.json(
          { error: `You recused yourself from this team${when}, so you cannot score it.` },
          { status: 400 }
        );
      }
      const now = new Date();
      const [existing] = await tx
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

      const isSubmitted = Boolean(existing && !existing.isDraft && existing.submittedAt);
      const written = {
        scores: validation.normalized,
        totalScore: validation.totalScore,
        notes: parsed.notes ?? existing?.draft?.notes ?? existing?.notes ?? null,
      };
      // A draft never replaces a submitted score. That one counts until the next submit.
      const change =
        isSubmitted && !parsed.submit
          ? { draft: written, updatedAt: now }
          : {
              ...written,
              isDraft: !parsed.submit,
              submittedAt: parsed.submit ? now : null,
              draft: null,
              updatedAt: now,
            };
      const [saved] = existing
        ? await tx
            .update(judgeScores)
            .set(change)
            .where(eq(judgeScores.id, existing.id))
            .returning()
        : await tx
            .insert(judgeScores)
            .values({
              ...written,
              id: newId("js"),
              tenantId: tenant.id,
              cycleId: cycle.id,
              applicationId: app.id,
              judgeUserId: user.id,
              isDraft: !parsed.submit,
              submittedAt: parsed.submit ? now : null,
              updatedAt: now,
            })
            .returning();
      return { score: saved };
    }
  );
  return result instanceof NextResponse ? result : NextResponse.json(result);
}
