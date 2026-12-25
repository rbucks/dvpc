import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, judgeRecusals, judgeScores } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { recusedEntries, withoutDecks } from "@/lib/recusals";

export const runtime = "nodejs";

/**
 * STRICTLY ISOLATED FROM ROUND 1:
 * This endpoint never shows anything from screening. It only asks whether this judge had
 * recused themselves from a team as a screener, to keep its deck from them.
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
  const recusals = await db
    .select()
    .from(judgeRecusals)
    .where(and(eq(judgeRecusals.cycleId, cycle.id), eq(judgeRecusals.judgeUserId, user.id)));
  const recusalMap = new Map(recusals.map((r) => [r.applicationId, r.reason]));

  // Only which teams they stepped back from, so that no screening result is read here.
  const recused = await recusedEntries(user.id, cycle.id);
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
      const decks = recused.has(f.id) ? withoutDecks(f) : f;

      return {
        id: f.id,
        businessName: f.businessName,
        summary: f.summary,
        college: f.college,
        pitchOrder: f.pitchOrder ?? idx + 1,
        deckUrl: decks.finalDeckUrl || decks.initialDeckUrl || null,
        externalDeckUrl: decks.externalDeckUrl,
        deckHidden: recused.has(f.id),
        youtubeVideoUrl: f.youtubeVideoUrl,
        members,
        recusalReason: recusalMap.get(f.id) ?? null,
        myScore: scoreMap.get(f.id) ?? null,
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
