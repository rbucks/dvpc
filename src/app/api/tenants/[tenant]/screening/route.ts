import { NextRequest, NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  applications,
  applicationMembers,
  screeningAssignments,
  screeningScores,
} from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { recusedEntries, withoutDecks } from "@/lib/recusals";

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
  if (!cycle) return NextResponse.json({ assignments: [], cycle: null });

  const roles = await getTenantUserRoles(user, tenant.id, cycle.id);
  if (!roles.isScreener && !roles.isAdmin) {
    return NextResponse.json(
      { error: "You are not assigned as a screener for this cycle." },
      { status: 403 }
    );
  }

  // Screeners don't see each other's scores: return ONLY this screener's assignments and own score.
  // Never expose other screeners' scores or applicant phone numbers.
  const rows = await db
    .select({
      assignment: screeningAssignments,
      application: {
        id: applications.id,
        businessName: applications.businessName,
        summary: applications.summary,
        ideaDescription: applications.ideaDescription,
        rationale: applications.rationale,
        college: applications.college,
        enrollmentType: applications.enrollmentType,
        isExistingBusiness: applications.isExistingBusiness,
        isRepeatEntrant: applications.isRepeatEntrant,
        initialDeckUrl: applications.initialDeckUrl,
        initialDeckFilename: applications.initialDeckFilename,
        initialDeckSlideCount: applications.initialDeckSlideCount,
        externalDeckUrl: applications.externalDeckUrl,
        submittedAt: applications.submittedAt,
      },
      myScore: screeningScores,
    })
    .from(screeningAssignments)
    .innerJoin(
      applications,
      eq(screeningAssignments.applicationId, applications.id)
    )
    .leftJoin(
      screeningScores,
      eq(screeningScores.assignmentId, screeningAssignments.id)
    )
    .where(
      and(
        eq(screeningAssignments.tenantId, tenant.id),
        eq(screeningAssignments.cycleId, cycle.id),
        eq(screeningAssignments.screenerUserId, user.id)
      )
    );

  const recused = await recusedEntries(user.id, cycle.id);
  const enriched = await Promise.all(
    rows.map(async (r) => {
      const members = await db
        .select({
          fullName: applicationMembers.fullName,
          college: applicationMembers.college,
          isLead: applicationMembers.isLead,
        })
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, r.application.id));

      return {
        assignmentId: r.assignment.id,
        status: r.assignment.status,
        recusalReason: r.assignment.recusalReason,
        assignedAt: r.assignment.assignedAt,
        application: {
          ...(recused.has(r.application.id) ? withoutDecks(r.application) : r.application),
          members,
        },
        myScore: r.myScore,
      };
    })
  );

  return NextResponse.json({
    cycle: {
      id: cycle.id,
      year: cycle.year,
      title: cycle.title,
      phase: cycle.phase,
      screeningRubric: cycle.screeningRubric,
    },
    assignments: enriched,
  });
}
