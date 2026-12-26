import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, and } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, cycles } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCaller,
  getCurrentUser,
  getTenantBySlug,
  isDeadlineOpenForCycle,
  isPhoneVerifiedForTenant,
} from "@/lib/session";
import { whileSignedIn } from "@/lib/access";
import { newId } from "@/lib/id";
import { readJson } from "@/lib/request-body";
import { hideDraftAwards } from "@/lib/domain/results";
import {
  validateApplicationSubmission,
  zodIssuesToFieldErrors,
} from "@/lib/domain/application";

export const runtime = "nodejs";

const memberSchema = z.object({
  fullName: z.string().min(1, "Team member name is required.").max(120),
  email: z.string().email("Enter a valid email address."),
  college: z.string().max(160).optional().default(""),
  isLead: z.boolean().optional().default(false),
});

const createAppSchema = z.object({
  businessName: z
    .string()
    .min(1, "Business or project name is required.")
    .max(160, "Business name must be 160 characters or fewer."),
  summary: z
    .string()
    .max(400, "Summary must be 400 characters or fewer.")
    .optional()
    .default(""),
  ideaDescription: z
    .string()
    .max(8000, "Description must be 8,000 characters or fewer.")
    .optional()
    .default(""),
  rationale: z
    .string()
    .max(8000, "Rationale must be 8,000 characters or fewer.")
    .optional()
    .default(""),
  // May be empty in a draft. Submitting checks it.
  college: z.string().max(160),
  enrollmentType: z.enum(["credit", "dual_enrollment", "non_credit"]),
  courseEnrolledConfirmed: z.boolean().optional().default(false),
  isExistingBusiness: z.boolean().optional().default(false),
  underRevenueCapConfirmed: z.boolean().optional().default(false),
  isRepeatEntrant: z.boolean().optional().default(false),
  newConceptConfirmed: z.boolean().optional().default(false),
  ipAgreementConfirmed: z.boolean().optional().default(false),
  externalDeckUrl: z.string().max(500).optional().nullable(),
  members: z.array(memberSchema).max(5).optional().default([]),
  submit: z.boolean().optional().default(false),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) {
    return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
  }

  const rows = await db
    .select({
      application: applications,
      cycleYear: cycles.year,
      cycleSlug: cycles.slug,
      cyclePhase: cycles.phase,
      resultsPublished: cycles.resultsPublished,
    })
    .from(applications)
    .innerJoin(cycles, eq(applications.cycleId, cycles.id))
    .where(
      and(
        eq(applications.tenantId, tenant.id),
        eq(applications.leadUserId, user.id)
      )
    )
    .orderBy(desc(applications.updatedAt));

  const result = await Promise.all(
    rows.map(async (r) => {
      const members = await db
        .select()
        .from(applicationMembers)
        .where(eq(applicationMembers.applicationId, r.application.id));
      return {
        ...hideDraftAwards(r.application, r.resultsPublished),
        cycleYear: r.cycleYear,
        cycleSlug: r.cycleSlug,
        cyclePhase: r.cyclePhase,
        members,
      };
    })
  );

  return NextResponse.json({
    applications: result,
    phoneVerified: isPhoneVerifiedForTenant(user, tenant),
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ tenant: string }> }
) {
  const rawBody = await readJson(req);
  const caller = await getCaller();
  if (!caller) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }
  const { user } = caller;

  const { tenant: slug } = await context.params;
  const tenant = await getTenantBySlug(slug);
  if (!tenant) {
    return NextResponse.json({ error: "Tenant not found" }, { status: 404 });
  }

  // HARD server-side phone OTP gate
  if (!isPhoneVerifiedForTenant(user, tenant)) {
    return NextResponse.json(
      {
        error:
          "You must verify your mobile phone number via SMS code before creating an application.",
        code: "PHONE_VERIFICATION_REQUIRED",
      },
      { status: 403 }
    );
  }

  const activeCycle = await getActiveCycleForTenant(tenant.id);
  if (!activeCycle) {
    return NextResponse.json(
      { error: "No active competition cycle found." },
      { status: 400 }
    );
  }

  if (!isDeadlineOpenForCycle(activeCycle)) {
    return NextResponse.json(
      { error: "Applications are currently closed for this cycle." },
      { status: 403 }
    );
  }

  const parseResult = createAppSchema.safeParse(rawBody);
  if (!parseResult.success) {
    const formatted = zodIssuesToFieldErrors(parseResult.error.issues);
    return NextResponse.json(formatted, { status: 400 });
  }
  const parsed = parseResult.data;

  if (parsed.externalDeckUrl) {
    try {
      const u = new URL(parsed.externalDeckUrl);
      if (!["http:", "https:"].includes(u.protocol)) throw new Error("bad");
    } catch {
      return NextResponse.json(
        {
          error: "External deck link must start with https:// or http://",
          fieldErrors: {
            externalDeckUrl:
              "External deck link must start with https:// or http://",
          },
        },
        { status: 400 }
      );
    }
  }

  // Submitting always requires an uploaded, server-validated PDF deck (<= maxSlides).
  // External deck links are strictly optional and cannot bypass the PDF check.
  if (parsed.submit) {
    const check = validateApplicationSubmission({
      businessName: parsed.businessName,
      summary: parsed.summary,
      ideaDescription: parsed.ideaDescription,
      rationale: parsed.rationale,
      college: parsed.college,
      courseEnrolledConfirmed: parsed.courseEnrolledConfirmed,
      isExistingBusiness: parsed.isExistingBusiness,
      underRevenueCapConfirmed: parsed.underRevenueCapConfirmed,
      isRepeatEntrant: parsed.isRepeatEntrant,
      newConceptConfirmed: parsed.newConceptConfirmed,
      ipAgreementConfirmed: parsed.ipAgreementConfirmed,
      initialDeckUrl: null,
      externalDeckUrl: parsed.externalDeckUrl,
      maxSlides: activeCycle.maxSlides,
      existingBusinessCapUsd: activeCycle.existingBusinessCapUsd,
    });
    if (!check.ok) {
      return NextResponse.json(
        { error: check.error, fieldErrors: check.fieldErrors },
        { status: 400 }
      );
    }
  }

  const created = await whileSignedIn(caller, async (tx) => {
    // Hold the cycle so it cannot close between this check and the insert.
    const [cycle] = await tx
      .select()
      .from(cycles)
      .where(eq(cycles.id, activeCycle.id))
      .for("share");
    if (
      !cycle ||
      cycle.isActive !== activeCycle.isActive ||
      !isDeadlineOpenForCycle(cycle)
    ) {
      return null;
    }

    const appId = newId("app");
    const [created] = await tx
      .insert(applications)
      .values({
        id: appId,
        tenantId: tenant.id,
        cycleId: activeCycle.id,
        leadUserId: user.id,
        businessName: parsed.businessName.trim(),
        summary: parsed.summary.trim(),
        ideaDescription: parsed.ideaDescription.trim(),
        rationale: parsed.rationale.trim(),
        college: parsed.college.trim(),
        enrollmentType: parsed.enrollmentType,
        courseEnrolledConfirmed: parsed.courseEnrolledConfirmed,
        isExistingBusiness: parsed.isExistingBusiness,
        underRevenueCapConfirmed: parsed.underRevenueCapConfirmed,
        isRepeatEntrant: parsed.isRepeatEntrant,
        newConceptConfirmed: parsed.newConceptConfirmed,
        ipAgreementConfirmed: parsed.ipAgreementConfirmed,
        externalDeckUrl: parsed.externalDeckUrl?.trim() || null,
        status: "draft",
        submittedAt: null,
      })
      .returning();

    const teamList =
      parsed.members.length > 0
        ? parsed.members.slice(0, activeCycle.maxTeamSize)
        : [
            {
              fullName: user.name,
              email: user.email,
              college: parsed.college,
              isLead: true,
            },
          ];

    // Ensure lead is always flagged
    const hasLead = teamList.some((m) => m.isLead);
    await tx.insert(applicationMembers).values(
      teamList.map((m, idx) => ({
        id: newId("mem"),
        applicationId: appId,
        fullName: m.fullName.trim(),
        email: m.email.toLowerCase().trim(),
        college: m.college?.trim() || parsed.college.trim(),
        isLead: hasLead ? Boolean(m.isLead) : idx === 0,
      }))
    );

    return created;
  });
  if (created instanceof NextResponse) return created;
  if (!created) {
    return NextResponse.json(
      { error: "Applications are currently closed for this cycle." },
      { status: 403 }
    );
  }

  return NextResponse.json({ application: hideDraftAwards(created, false) }, { status: 201 });
}
