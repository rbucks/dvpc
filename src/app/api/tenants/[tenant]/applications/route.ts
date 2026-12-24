import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { desc, eq, and } from "drizzle-orm";
import { db } from "@/db";
import { applications, applicationMembers, cycles } from "@/db/schema";
import {
  getActiveCycleForTenant,
  getCurrentUser,
  getTenantBySlug,
  isDeadlineOpenForCycle,
  isPhoneVerifiedForTenant,
} from "@/lib/session";
import { newId } from "@/lib/id";
import { sendEmail } from "@/lib/comms";

export const runtime = "nodejs";

const memberSchema = z.object({
  fullName: z.string().min(1).max(120),
  email: z.string().email(),
  college: z.string().max(160).optional().default(""),
  isLead: z.boolean().optional().default(false),
});

const createAppSchema = z.object({
  businessName: z.string().min(1).max(160),
  summary: z.string().max(400).optional().default(""),
  ideaDescription: z.string().max(8000).optional().default(""),
  rationale: z.string().max(8000).optional().default(""),
  college: z.string().min(1).max(160),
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
        ...r.application,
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
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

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

  let parsed: z.infer<typeof createAppSchema>;
  try {
    parsed = createAppSchema.parse(await req.json());
  } catch (err) {
    return NextResponse.json(
      { error: "Please check your application fields.", details: err instanceof Error ? err.message : undefined },
      { status: 400 }
    );
  }

  if (parsed.externalDeckUrl) {
    try {
      const u = new URL(parsed.externalDeckUrl);
      if (!["http:", "https:"].includes(u.protocol)) throw new Error("bad");
    } catch {
      return NextResponse.json(
        { error: "External deck link must start with https:// or http://" },
        { status: 400 }
      );
    }
  }

  if (parsed.submit) {
    if (!parsed.summary.trim() || !parsed.ideaDescription.trim()) {
      return NextResponse.json(
        { error: "Business summary and description are required to submit." },
        { status: 400 }
      );
    }
    if (!parsed.courseEnrolledConfirmed) {
      return NextResponse.json(
        { error: "Please confirm your current course enrollment." },
        { status: 400 }
      );
    }
    if (parsed.isExistingBusiness && !parsed.underRevenueCapConfirmed) {
      return NextResponse.json(
        {
          error: `Existing businesses must confirm under $${activeCycle.existingBusinessCapUsd.toLocaleString()} in total assets or annual revenue.`,
        },
        { status: 400 }
      );
    }
    if (parsed.isRepeatEntrant && !parsed.newConceptConfirmed) {
      return NextResponse.json(
        { error: "Repeat entrants must confirm this is a different business concept." },
        { status: 400 }
      );
    }
    if (!parsed.ipAgreementConfirmed) {
      return NextResponse.json(
        { error: "Please accept the ownership & promotional-use terms." },
        { status: 400 }
      );
    }
    if (!parsed.externalDeckUrl) {
      return NextResponse.json(
        {
          error:
            "Save as draft first, then upload your PDF pitch deck (up to 15 slides) before submitting.",
        },
        { status: 400 }
      );
    }
  }

  const appId = newId("app");
  const now = new Date();
  const [created] = await db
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
      status: parsed.submit ? "submitted" : "draft",
      submittedAt: parsed.submit ? now : null,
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
  await db.insert(applicationMembers).values(
    teamList.map((m, idx) => ({
      id: newId("mem"),
      applicationId: appId,
      fullName: m.fullName.trim(),
      email: m.email.toLowerCase().trim(),
      college: m.college?.trim() || parsed.college.trim(),
      isLead: hasLead ? Boolean(m.isLead) : idx === 0,
    }))
  );

  if (parsed.submit) {
    await sendEmail({
      tenantId: tenant.id,
      to: user.email,
      subject: `Application received: ${created.businessName} (${tenant.shortName})`,
      text: `Hi ${user.name},\n\nWe received your application for "${created.businessName}" in the ${activeCycle.year} ${tenant.name}.\n\nManage your entry anytime at ${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/${tenant.slug}/dashboard.\n`,
      html: `<p>Hi ${user.name},</p><p>We received your application for <strong>${created.businessName}</strong> in the ${activeCycle.year} ${tenant.name}.</p>`,
    });
  }

  return NextResponse.json({ application: created }, { status: 201 });
}
