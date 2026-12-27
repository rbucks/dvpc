import { NextRequest, NextResponse } from "next/server";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  applications,
  applicationMembers,
  cycleRoles,
  screeningAssignments,
  screeningScores,
  user as userTable,
} from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import {
  computeScreeningLeaderboard,
  countsTowardReviews,
} from "@/lib/domain/screening";
import { decisionEmailState } from "@/lib/domain/decision-email";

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
  if (!cycle) return NextResponse.json({ rows: [], cycle: null });

  const roles = await getTenantUserRoles(user, tenant.id, cycle.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const appRows = await db
    .select({
      id: applications.id,
      businessName: applications.businessName,
      college: applications.college,
      status: applications.status,
      pitchOrder: applications.pitchOrder,
      alternateOrder: applications.alternateOrder,
      decisionEmail: applications.decisionEmail,
      leadName: userTable.name,
      leadEmail: userTable.email,
      leadPhone: userTable.phoneNumber,
    })
    .from(applications)
    .innerJoin(userTable, eq(applications.leadUserId, userTable.id))
    .where(
      and(
        eq(applications.tenantId, tenant.id),
        eq(applications.cycleId, cycle.id),
        ne(applications.status, "draft")
      )
    );

  const assignRows = await db
    .select({
      assignmentId: screeningAssignments.id,
      applicationId: screeningAssignments.applicationId,
      screenerUserId: screeningAssignments.screenerUserId,
      screenerName: userTable.name,
      status: screeningAssignments.status,
      totalScore: screeningScores.totalScore,
      scores: screeningScores.scores,
      notes: screeningScores.notes,
      isDraft: screeningScores.isDraft,
      submittedAt: screeningScores.submittedAt,
    })
    .from(screeningAssignments)
    .innerJoin(userTable, eq(screeningAssignments.screenerUserId, userTable.id))
    .leftJoin(
      screeningScores,
      eq(screeningScores.assignmentId, screeningAssignments.id)
    )
    .where(
      and(
        eq(screeningAssignments.tenantId, tenant.id),
        eq(screeningAssignments.cycleId, cycle.id)
      )
    );

  const activeScreeners = await db
    .select({ userId: cycleRoles.userId })
    .from(cycleRoles)
    .where(
      and(
        eq(cycleRoles.cycleId, cycle.id),
        eq(cycleRoles.role, "screener"),
        eq(cycleRoles.isActive, true)
      )
    );
  const activeIds = new Set(activeScreeners.flatMap((r) => r.userId ?? []));

  const inputApps = await Promise.all(
    appRows.map(async ({ decisionEmail, ...a }) => {
      const mems = await db
        .select()
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, a.id));

      const appAssignments = assignRows.filter(
        (ar) => ar.applicationId === a.id
      );
      const submittedScores = appAssignments
        .filter(
          (ar) =>
            ar.status === "assigned" &&
            ar.isDraft === false &&
            ar.totalScore !== null
        )
        .map((ar) => ({
          assignmentId: ar.assignmentId,
          screenerUserId: ar.screenerUserId,
          screenerName: ar.screenerName,
          totalScore: ar.totalScore!,
          scores: ar.scores ?? {},
          notes: ar.notes ?? null,
          submittedAt: ar.submittedAt ? ar.submittedAt.toISOString() : null,
        }));

      return {
        ...a,
        emailState: decisionEmailState({ status: a.status, decisionEmail }),
        teamEmails: mems.map((m) => m.email),
        teamNames: mems.map((m) => m.fullName),
        submittedScores,
        assignedCount: appAssignments.filter((ar) =>
          countsTowardReviews(
            { ...ar, completed: ar.isDraft === false },
            activeIds
          )
        ).length,
        recusedCount: appAssignments.filter((ar) => ar.status === "recused")
          .length,
      };
    })
  );

  const leaderboard = computeScreeningLeaderboard(
    inputApps,
    cycle.maxFinalists,
    10
  );

  return NextResponse.json({
    leaderboard,
    maxFinalists: cycle.maxFinalists,
    cyclePhase: cycle.phase,
  });
}
