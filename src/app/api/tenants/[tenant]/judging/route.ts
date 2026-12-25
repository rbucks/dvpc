import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, judgeScores } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { findRecusals, withoutDecks } from "@/lib/recusals";

export const runtime = "nodejs";

/**
 * STRICTLY ISOLATED FROM ROUND 1:
 * This endpoint never shows anything from screening, except this judge's own recusals: they
 * hold for the final too.
 * All finalists start the live final at zero.
 */
export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) return NextResponse.json({ finalists: [], cycle: null });

  const roles = await getTenantUserRoles(user, tenant.id, cycle.id);
  if (!roles.isJudge && !roles.isAdmin) {
    return NextResponse.json(
      { error: "You are not assigned as a judge for this cycle." },
      { status: 403 }
    );
  }

  const finalistRows = await db
    .select({
      id: applications.id,
      businessName: applications.businessName,
      summary: applications.summary,
      college: applications.college,
      pitchOrder: applications.pitchOrder,
      finalDeckUrl: applications.finalDeckUrl,
      initialDeckUrl: applications.initialDeckUrl,
      externalDeckUrl: applications.externalDeckUrl,
      youtubeVideoUrl: applications.youtubeVideoUrl,
      finalistConfirmed: applications.finalistConfirmed,
    })
    .from(applications)
    .where(
      and(
        eq(applications.tenantId, tenant.id),
        eq(applications.cycleId, cycle.id),
        eq(applications.status, "finalist")
      )
    )
    .orderBy(asc(applications.pitchOrder), asc(applications.businessName));

  const myScores = await db
    .select()
    .from(judgeScores)
    .where(
      and(
        eq(judgeScores.tenantId, tenant.id),
        eq(judgeScores.cycleId, cycle.id),
        eq(judgeScores.judgeUserId, user.id)
      )
    );
  const scoreMap = new Map(myScores.map((s) => [s.applicationId, s]));
  // Only the judge's own recusals. Nothing else from screening is read here.
  const recusals = new Map((await findRecusals(cycle.id, user.id)).map((r) => [r.applicationId, r]));

  const finalists = await Promise.all(
    finalistRows.map(async (f, idx) => {
      const members = await db
        .select({
          fullName: applicationMembers.fullName,
          college: applicationMembers.college,
          isLead: applicationMembers.isLead,
        })
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, f.id));
      const recusal = recusals.get(f.id);
      const decks = recusal ? withoutDecks(f) : f;

      return {
        id: f.id,
        businessName: f.businessName,
        summary: f.summary,
        college: f.college,
        pitchOrder: f.pitchOrder ?? idx + 1,
        deckUrl: decks.finalDeckUrl || decks.initialDeckUrl || null,
        externalDeckUrl: decks.externalDeckUrl,
        deckHidden: Boolean(recusal),
        youtubeVideoUrl: f.youtubeVideoUrl,
        members,
        recusalReason: recusal?.reason ?? null,
        recusedAsScreener: recusal?.fromScreening ?? false,
        myScore: recusal ? null : (scoreMap.get(f.id) ?? null),
      };
    })
  );

  return NextResponse.json({
    cycle: {
      id: cycle.id,
      year: cycle.year,
      title: cycle.title,
      phase: cycle.phase,
      resultsPublished: cycle.resultsPublished,
      venue: cycle.venue,
      pitchFormatLabel: cycle.pitchFormatLabel,
      finalRubric: cycle.finalRubric,
    },
    finalists,
  });
}
