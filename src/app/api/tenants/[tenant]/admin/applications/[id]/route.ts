import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  applications,
  applicationMembers,
  screeningAssignments,
  screeningScores,
  user as userTable,
} from "@/db/schema";
import {
  getCaller,
  getCurrentUser,
  getTenantBySlug,
  getTenantUserRoles,
} from "@/lib/session";
import { whileAllowed } from "@/lib/access";
import { readJson } from "@/lib/request-body";
import { validateDeadlineOverrideInput } from "@/lib/domain/admin";

export const runtime = "nodejs";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string; id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug, id } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const [row] = await db
    .select({
      application: applications,
      leadName: userTable.name,
      leadEmail: userTable.email,
      leadPhone: userTable.phoneNumber,
      leadPhoneVerified: userTable.phoneNumberVerified,
    })
    .from(applications)
    .innerJoin(userTable, eq(applications.leadUserId, userTable.id))
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenant.id)))
    .limit(1);

  if (!row) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  const roles = await getTenantUserRoles(user, tenant.id, row.application.cycleId);
  if (!roles.isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const [members, screeningRows] = await Promise.all([
    db
      .select()
      .from(applicationMembers)
      .where(eq(applicationMembers.applicationId, row.application.id)),
    db
      .select({
        assignmentId: screeningAssignments.id,
        screenerName: userTable.name,
        screenerEmail: userTable.email,
        assignmentStatus: screeningAssignments.status,
        recusalReason: screeningAssignments.recusalReason,
        totalScore: screeningScores.totalScore,
        scores: screeningScores.scores,
        notes: screeningScores.notes,
        applicantFeedback: screeningScores.applicantFeedback,
        isDraft: screeningScores.isDraft,
        submittedAt: screeningScores.submittedAt,
      })
      .from(screeningAssignments)
      .innerJoin(userTable, eq(screeningAssignments.screenerUserId, userTable.id))
      .leftJoin(
        screeningScores,
        eq(screeningScores.assignmentId, screeningAssignments.id)
      )
      .where(eq(screeningAssignments.applicationId, row.application.id)),
  ]);

  return NextResponse.json({
    application: {
      ...row.application,
      leadName: row.leadName,
      leadEmail: row.leadEmail,
      leadPhone: row.leadPhone,
      leadPhoneVerified: row.leadPhoneVerified,
      members,
      screeningReviews: screeningRows,
    },
  });
}

const patchAdminAppSchema = z.object({
  deadlineOverrideUntil: z.string().nullable(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ tenant: string; id: string }> }
) {
  const body = await readJson(req);
  const caller = await getCaller();
  if (!caller) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { tenant: slug, id } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const [existing] = await db
    .select({ id: applications.id, cycleId: applications.cycleId })
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.tenantId, tenant.id)))
    .limit(1);

  if (!existing) {
    return NextResponse.json({ error: "Application not found" }, { status: 404 });
  }

  const roles = await getTenantUserRoles(caller.user, tenant.id, existing.cycleId);
  if (!roles.isAdmin) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let parsed: z.infer<typeof patchAdminAppSchema>;
  try {
    parsed = patchAdminAppSchema.parse(body);
  } catch {
    return NextResponse.json(
      { error: "Invalid deadline override payload." },
      { status: 400 }
    );
  }

  const dateCheck = validateDeadlineOverrideInput(parsed.deadlineOverrideUntil);
  if (!dateCheck.ok) {
    return NextResponse.json({ error: dateCheck.error }, { status: 400 });
  }

  const result = await whileAllowed(
    caller,
    { tenantId: tenant.id, cycleId: existing.cycleId },
    (current) => current.isAdmin,
    async (tx) => {
      const [updated] = await tx
        .update(applications)
        .set({
          deadlineOverrideUntil: dateCheck.value,
          updatedAt: new Date(),
        })
        .where(and(eq(applications.id, id), eq(applications.tenantId, tenant.id)))
        .returning();
      return { application: updated };
    }
  );
  return result instanceof NextResponse ? result : NextResponse.json(result);
}
