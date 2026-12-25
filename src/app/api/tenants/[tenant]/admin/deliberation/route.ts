import { NextRequest, NextResponse } from "next/server";
import { and, asc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  applications,
  audienceVotes,
  cycleRoles,
  judgeRecusals,
  judgeScores,
  user as userTable,
} from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import {
  computeFinalLeaderboard,
  computePeoplesChoiceTally,
  entryName,
  findMissingScores,
  findRemovedScores,
  findUncountedScores,
  judgesWithRemoved,
  onePerAccount,
} from "@/lib/domain/judging";

export const runtime = "nodejs";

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
  if (!cycle) return NextResponse.json({ leaderboard: [], judges: [], missingScores: [], removedScores: [], uncountedScores: [], peoplesChoice: { totalVotes: 0, rows: [], savedWinnerId: null } });

  const roles = await getTenantUserRoles(user, tenant.id, cycle.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const finalists = await db
    .select({
      id: applications.id,
      businessName: applications.businessName,
      pitchOrder: applications.pitchOrder,
      awardRank: applications.awardRank,
      isPeoplesChoiceWinner: applications.isPeoplesChoiceWinner,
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

  const judgeRoleRows = await db
    .select()
    .from(cycleRoles)
    .where(
      and(
        eq(cycleRoles.tenantId, tenant.id),
        eq(cycleRoles.cycleId, cycle.id),
        eq(cycleRoles.role, "judge"),
        eq(cycleRoles.isActive, true)
      )
    );

  const judgeEntries = onePerAccount(judgeRoleRows);
  const activeJudges = judgeEntries.flatMap((j) =>
    j.userId
      ? [{
          userId: j.userId,
          name: entryName(j),
          otherEntries: j.others.map((o) => `${entryName(o)} (${o.invitedEmail})`),
        }]
      : []
  );

  const rawScores = await db
    .select({ score: judgeScores, name: userTable.name, email: userTable.email })
    .from(judgeScores)
    .innerJoin(userTable, eq(userTable.id, judgeScores.judgeUserId))
    .where(
      and(
        eq(judgeScores.tenantId, tenant.id),
        eq(judgeScores.cycleId, cycle.id)
      )
    );

  const finalistIds = new Set(finalists.map((f) => f.id));
  const scores = rawScores
    .filter(({ score }) => finalistIds.has(score.applicationId))
    .map(({ score: s, name, email }) => ({
      account: `${name} (${email})`,
      applicationId: s.applicationId,
      judgeUserId: s.judgeUserId,
      judgeName: s.judgeName,
      scores: s.scores,
      totalScore: s.totalScore,
      notes: s.notes,
      isDraft: s.isDraft,
      submittedAt: s.submittedAt ? s.submittedAt.toISOString() : null,
    }));
  const judges = judgesWithRemoved(activeJudges, scores);
  const uncountedScores = findUncountedScores(finalists, judges, scores);
  const recusalRows = await db
    .select({ recusal: judgeRecusals, accountName: userTable.name })
    .from(judgeRecusals)
    .innerJoin(userTable, eq(userTable.id, judgeRecusals.judgeUserId))
    .where(eq(judgeRecusals.cycleId, cycle.id));
  const recusals = recusalRows.map((r) => r.recusal);
  const removedScores = findRemovedScores(
    finalists,
    recusalRows.map(({ recusal, accountName }) => ({
      ...recusal,
      // Someone no longer on the panel has only their account's name.
      judge: judges.find((j) => j.userId === recusal.judgeUserId)?.name ?? accountName,
    }))
  );
  const leaderboard = computeFinalLeaderboard(
    finalists,
    judges,
    scores,
    cycle.finalRubric,
    recusals
  );
  const missingScores = findMissingScores(
    finalists,
    judgeEntries.map((j) => ({
      userId: j.userId,
      name: entryName(j),
      isStandIn: j.isStandIn,
    })),
    scores,
    recusals
  );

  // Separate People's Choice tally
  const voteCounts = await db
    .select({
      applicationId: audienceVotes.applicationId,
      count: sql<number>`count(*)::int`,
    })
    .from(audienceVotes)
    .where(
      and(
        eq(audienceVotes.tenantId, tenant.id),
        eq(audienceVotes.cycleId, cycle.id)
      )
    )
    .groupBy(audienceVotes.applicationId);

  const voteMap: Record<string, number> = {};
  for (const v of voteCounts) {
    voteMap[v.applicationId] = v.count;
  }

  const peoplesChoice = {
    ...computePeoplesChoiceTally(finalists, voteMap),
    savedWinnerId: finalists.find((f) => f.isPeoplesChoiceWinner)?.id ?? null,
  };

  return NextResponse.json({
    cycle: {
      id: cycle.id,
      year: cycle.year,
      peoplesChoiceOpen: cycle.peoplesChoiceOpen,
      resultsPublished: cycle.resultsPublished,
      finalRubric: cycle.finalRubric,
    },
    judges,
    leaderboard,
    missingScores,
    removedScores,
    uncountedScores,
    peoplesChoice,
  });
}
