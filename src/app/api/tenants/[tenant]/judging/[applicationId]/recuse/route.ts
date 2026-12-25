import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, judgeRecusals, judgeScores } from "@/db/schema";
import { getCaller, getTenantBySlug, getTenantUserRoles } from "@/lib/session";
import { whileAllowed } from "@/lib/access";
import { lockApplication } from "@/lib/application-lock";
import { newId } from "@/lib/id";
import { readJson } from "@/lib/request-body";
import { JUDGING_CLOSED } from "@/lib/domain/judging";

export const runtime = "nodejs";

const recuseSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

const notFound = () => NextResponse.json({ error: "Finalist not found" }, { status: 404 });

/** A judge steps back from one team. As with screeners, any score they gave it is deleted. */
export async function POST(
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
    .select({ id: applications.id, cycleId: applications.cycleId, status: applications.status })
    .from(applications)
    .where(and(eq(applications.id, applicationId), eq(applications.tenantId, tenant.id)))
    .limit(1);
  if (app?.status !== "finalist") return notFound();

  const roles = await getTenantUserRoles(user, tenant.id, app.cycleId);
  if (!roles.isJudge) {
    return NextResponse.json({ error: "Judge access required." }, { status: 403 });
  }

  const parsed = recuseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please provide a brief conflict-of-interest reason." },
      { status: 400 }
    );
  }
  const { reason } = parsed.data;

  const result = await whileAllowed(
    caller,
    { tenantId: tenant.id, cycleId: app.cycleId },
    (current) => current.isJudge,
    async (tx) => {
      const locked = await lockApplication(tx, tenant.id, app.id);
      if (locked?.app.status !== "finalist") return notFound();
      if (locked.cycle.resultsPublished) {
        return NextResponse.json(JUDGING_CLOSED, { status: 409 });
      }
      const deleted = await tx
        .delete(judgeScores)
        .where(and(eq(judgeScores.applicationId, app.id), eq(judgeScores.judgeUserId, user.id)))
        .returning();
      const removedScore = deleted.some((d) => !d.isDraft && d.submittedAt !== null);
      await tx
        .insert(judgeRecusals)
        .values({
          id: newId("jr"),
          tenantId: tenant.id,
          cycleId: app.cycleId,
          applicationId: app.id,
          judgeUserId: user.id,
          reason,
          removedScore,
        })
        .onConflictDoUpdate({
          target: [judgeRecusals.applicationId, judgeRecusals.judgeUserId],
          // Recusing again changes the reason, not what the first time did. The new id makes
          // it their own if a screening recusal had left it (see carriedRecusalId).
          set: { id: newId("jr"), reason, ...(removedScore && { removedScore }) },
        });
      return { ok: true };
    }
  );
  return result instanceof NextResponse ? result : NextResponse.json(result);
}
