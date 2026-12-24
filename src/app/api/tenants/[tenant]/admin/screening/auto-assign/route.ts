import { NextRequest, NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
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
  getCaller,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileAllowed } from "@/lib/access";
import { lockApplications } from "@/lib/application-lock";
import { readJson } from "@/lib/request-body";
import { computeBalancedAssignments } from "@/lib/domain/screening";
import { newId } from "@/lib/id";

export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const cycle = await getActiveCycleForTenant(tenant.id);
  if (!cycle) return NextResponse.json({ error: "No active cycle." }, { status: 400 });

  const roles = await getTenantUserRoles(caller.user, tenant.id, cycle.id);
  if (!roles.isAdmin) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const target = (body as { targetPerApplication?: unknown } | null)?.targetPerApplication;
  const targetPerApplication =
    typeof target === "number" ? Math.min(5, Math.max(1, target)) : 2;

  const submittedApps = await db
    .select({
      id: applications.id,
      leadEmail: userTable.email,
    })
    .from(applications)
    .innerJoin(userTable, eq(applications.leadUserId, userTable.id))
    .where(
      and(
        eq(applications.tenantId, tenant.id),
        eq(applications.cycleId, cycle.id),
        inArray(applications.status, ["submitted", "under_review"])
      )
    );

  const screenerRoles = await db
    .select({
      userId: cycleRoles.userId,
      email: cycleRoles.invitedEmail,
    })
    .from(cycleRoles)
    .where(
      and(
        eq(cycleRoles.tenantId, tenant.id),
        eq(cycleRoles.cycleId, cycle.id),
        eq(cycleRoles.role, "screener"),
        eq(cycleRoles.isActive, true)
      )
    );

  const activeScreeners = screenerRoles
    .filter((r): r is { userId: string; email: string } => Boolean(r.userId))
    .map((r) => ({ userId: r.userId, email: r.email }));

  if (activeScreeners.length === 0) {
    return NextResponse.json(
      {
        error:
          "No active screeners with accepted accounts found. Invite screeners first.",
      },
      { status: 400 }
    );
  }

  const appWithTeams = await Promise.all(
    submittedApps.map(async (a) => {
      const mems = await db
        .select({ email: applicationMembers.email })
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, a.id));
      return {
        id: a.id,
        leadEmail: a.leadEmail,
        teamEmails: mems.map((m) => m.email),
      };
    })
  );

  const existingRows = await db
    .select({
      applicationId: screeningAssignments.applicationId,
      screenerUserId: screeningAssignments.screenerUserId,
      status: screeningAssignments.status,
      isDraft: screeningScores.isDraft,
    })
    .from(screeningAssignments)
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

  const existing = existingRows.map(({ isDraft, ...row }) => ({
    ...row,
    completed: isDraft === false,
  }));

  const proposed = computeBalancedAssignments(
    appWithTeams,
    activeScreeners,
    existing,
    targetPerApplication
  );

  const createdCount = await whileAllowed(
    caller,
    { tenantId: tenant.id, cycleId: cycle.id },
    (current) => current.isAdmin,
    async (tx) => {
      const appIds = Array.from(new Set(proposed.map((p) => p.applicationId)));
      if (appIds.length === 0) return 0;
      // Hold the entries first, in the same order as awards and pitch order do. Adding an
      // assignment holds its entry too, so doing that first could deadlock with them.
      const entries = await lockApplications(tx, cycle.id, inArray(applications.id, appIds));
      const open = new Set(
        entries
          .filter((e) => e.status === "submitted" || e.status === "under_review")
          .map((e) => e.id)
      );
      const rows = proposed.filter((p) => open.has(p.applicationId));
      if (rows.length === 0) return 0;
      const created = await tx
        .insert(screeningAssignments)
        .values(
          rows.map((p) => ({
            id: newId("sa"),
            tenantId: tenant.id,
            cycleId: cycle.id,
            applicationId: p.applicationId,
            screenerUserId: p.screenerUserId,
            status: "assigned" as const,
          }))
        )
        .onConflictDoNothing()
        .returning({ id: screeningAssignments.id });
      await tx
        .update(applications)
        .set({ status: "under_review", updatedAt: new Date() })
        .where(
          and(
            inArray(applications.id, Array.from(open)),
            eq(applications.status, "submitted")
          )
        );
      return created.length;
    }
  );
  if (createdCount instanceof NextResponse) return createdCount;

  return NextResponse.json({
    ok: true,
    createdCount,
    screenerCount: activeScreeners.length,
    applicationCount: submittedApps.length,
  });
}
